import json

import httpx
import pytest

from tft_pipeline.riot_collect import (
    Config,
    KeyRejected,
    RateLimiter,
    RiotClient,
    collect,
    ladder_puuids,
    load_key,
)

KEY = "RGAPI-test-secret-key"


def make_match(mid: str, set_number: int = 19, queue: int = 1100, when: int = 1_796_400_000_000) -> dict:
    return {
        "metadata": {"match_id": mid},
        "info": {"tft_set_number": set_number, "queue_id": queue, "game_datetime": when, "participants": []},
    }


class FakeRiot:
    """Routes the three endpoints we use. Records every request path."""

    def __init__(self, matches: dict[str, dict], players=("p1", "p2"), entry_players=()):
        self.matches = matches
        self.players = players
        self.entry_players = entry_players
        self.paths: list[str] = []
        self.keys: list[str | None] = []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.paths.append(req.url.path)
        self.keys.append(req.headers.get("X-Riot-Token"))
        p = req.url.path
        if p.startswith("/tft/league/v1/challenger"):
            entries = [{"puuid": u, "leaguePoints": 100 - i} for i, u in enumerate(self.players)]
            return httpx.Response(200, json={"entries": entries})
        if "/tft/league/v1/entries/" in p:
            # Only DIAMOND/I page 1 has players; everything else is empty (end of pages).
            if p.endswith("/DIAMOND/I") and req.url.params.get("page") == "1":
                return httpx.Response(200, json=[{"puuid": u, "leaguePoints": 50} for u in self.entry_players])
            return httpx.Response(200, json=[])
        if "/tft/league/v1/" in p:
            return httpx.Response(200, json={"entries": []})
        if p.endswith("/ids"):
            return httpx.Response(200, json=list(self.matches))
        mid = p.rsplit("/", 1)[1]
        return httpx.Response(200, json=self.matches[mid]) if mid in self.matches else httpx.Response(404)


def make_client(handler, sleeps=None):
    sleeps = sleeps if sleeps is not None else []
    sleep = sleeps.append
    return RiotClient(KEY, transport=httpx.MockTransport(handler), limiter=RateLimiter(sleep=sleep), sleep=sleep)


def cfg(tmp_path, **kw):
    return Config(platforms=("na1",), raw_dir=tmp_path, log=lambda s: None, **kw)


def test_collect_saves_only_set_and_queue_matches(tmp_path):
    riot = FakeRiot({"NA1_1": make_match("NA1_1"), "NA1_2": make_match("NA1_2", set_number=17), "NA1_3": make_match("NA1_3", queue=1090)})
    stats = collect(make_client(riot), cfg(tmp_path))
    assert stats["kept"] == 1 and stats["rejected"] == 2
    assert [p.name for p in (tmp_path / "na1").glob("*.json")] == ["NA1_1.json"]
    assert set((tmp_path / "na1" / "_rejected.txt").read_text().split()) == {"NA1_2", "NA1_3"}


def test_matches_are_deduplicated_across_players(tmp_path):
    riot = FakeRiot({"NA1_1": make_match("NA1_1")})  # both players list the same match
    collect(make_client(riot), cfg(tmp_path))
    assert sum(p.endswith("/NA1_1") for p in riot.paths) == 1


def test_resume_does_not_refetch(tmp_path):
    riot = FakeRiot({"NA1_1": make_match("NA1_1"), "NA1_2": make_match("NA1_2", set_number=17)})
    collect(make_client(riot), cfg(tmp_path))
    riot2 = FakeRiot(riot.matches)
    stats = collect(make_client(riot2), cfg(tmp_path))
    assert stats["kept"] == 0
    assert not [p for p in riot2.paths if "/matches/" in p]  # no ids, no match detail calls
    assert all(k == KEY for k in riot2.keys)


def test_max_matches_stops_early(tmp_path):
    riot = FakeRiot({f"NA1_{i}": make_match(f"NA1_{i}") for i in range(5)})
    stats = collect(make_client(riot), cfg(tmp_path, max_matches=2))
    assert stats["kept"] == 2


def test_stops_cleanly_on_expired_key(tmp_path):
    def handler(req):
        return httpx.Response(403)

    with pytest.raises(KeyRejected) as e:
        collect(make_client(handler), cfg(tmp_path))
    assert "Regenerate" in str(e.value) and KEY not in str(e.value)


def test_429_honors_retry_after():
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429, headers={"Retry-After": "7"})
        return httpx.Response(200, json={"ok": True})

    sleeps: list[float] = []
    assert make_client(handler, sleeps).get("na1", "/x") == {"ok": True}
    assert 7.0 in sleeps


def test_5xx_is_retried_with_backoff():
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        return httpx.Response(503) if calls["n"] < 3 else httpx.Response(200, json=[1])

    sleeps: list[float] = []
    assert make_client(handler, sleeps).get("na1", "/x") == [1]
    assert sleeps == [1, 2]


def test_rate_limiter_enforces_both_windows():
    t = {"now": 0.0}
    slept: list[float] = []

    def sleep(s):
        slept.append(s)
        t["now"] += s

    rl = RateLimiter(rules=((2, 1.0), (3, 10.0)), clock=lambda: t["now"], sleep=sleep)
    for _ in range(2):
        rl.acquire()
    assert slept == []
    rl.acquire()  # third inside 1s: waits for the 1s window
    assert slept and abs(sum(slept) - 1.0) < 1e-9
    rl.acquire()
    rl.acquire()  # 5th request: 10s window allows 3 -> must wait until t >= 10
    assert t["now"] >= 10.0


def test_load_key_prefers_env_then_file(tmp_path, monkeypatch):
    envfile = tmp_path / ".env"
    envfile.write_text("RIOT_API_KEY='from-file'\n")
    monkeypatch.delenv("RIOT_API_KEY", raising=False)
    assert load_key(envfile) == "from-file"
    monkeypatch.setenv("RIOT_API_KEY", "from-env")
    assert load_key(envfile) == "from-env"
    monkeypatch.delenv("RIOT_API_KEY")
    assert load_key(tmp_path / "missing") is None


def test_ladder_falls_through_empty_apex_to_entries_and_stops_paging():
    riot = FakeRiot({}, players=(), entry_players=("e1", "e2", "e1"))
    got = list(ladder_puuids(make_client(riot), "na1", tiers=("DIAMOND",)))
    assert got == ["e1", "e2"]  # deduplicated
    pages = [p for p in riot.paths if p.endswith("/DIAMOND/I")]
    assert len(pages) == 2  # page 1 had players, page 2 was empty -> stop


def test_since_filters_by_game_datetime_not_game_version(tmp_path):
    old = make_match("NA1_old", when=1_700_000_000_000)
    new = make_match("NA1_new", when=1_796_400_000_000)
    new["info"]["game_version"] = "?"
    riot = FakeRiot({"NA1_old": old, "NA1_new": new})
    stats = collect(make_client(riot), cfg(tmp_path, since=1_796_000_000))
    assert stats["kept"] == 1
    assert (tmp_path / "na1" / "NA1_new.json").exists()
