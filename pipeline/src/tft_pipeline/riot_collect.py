"""Riot API collector: ladder -> match IDs -> match JSON in data/raw/.

Usage (from the pipeline/ folder):
    uv run tft-collect --probe                 # fetch ~5 matches, print augment lists, then stop
    uv run tft-collect --max-matches 3000      # real collection (resumable)

The key is read from the RIOT_API_KEY environment variable or from <repo>/.env. It is only ever
sent in the X-Riot-Token header and is never printed or logged.

Resumable: every kept match is written to data/raw/<platform>/<matchId>.json; matches that
fail the set/queue filter are listed in data/raw/<platform>/_rejected.txt; finished players in
_players_done.txt. Re-running skips all of those. On 401/403 it stops cleanly (exit code 2).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import deque
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import islice
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parents[3]
RAW_DIR = REPO_ROOT / "data" / "raw"

# platform host -> regional host (tft-match-v1 is served from regional hosts)
REGION_OF_PLATFORM = {"na1": "americas", "kr": "asia", "euw1": "europe"}
LADDER_TIERS = ("challenger", "grandmaster", "master")
# Right after a ladder reset the apex tiers are empty, so also seed from these tiers
# (tft-league-v1 /entries/{tier}/{division}), highest first. MetaTFT's filter is Platinum+.
DEFAULT_TIERS = ("DIAMOND", "EMERALD", "PLATINUM")
DIVISIONS = ("I", "II", "III", "IV")
MAX_PAGES = 5  # per division

# Riot dev key limits: 20 requests/second and 100 requests per 2 minutes. We stay one under.
PER_SECOND = 19
PER_TWO_MIN = 99

# TFT ranked queue id. Verify against real matches with --probe (it prints the queue ids seen).
RANKED_QUEUE_ID = 1100

KEY_REJECTED_MSG = (
    "Riot rejected the API key (HTTP {status}). Key expired. Regenerate it at "
    "developer.riotgames.com, update .env, and rerun. Progress so far is saved in data/raw/."
)


class KeyRejected(Exception):
    def __init__(self, status: int):
        super().__init__(KEY_REJECTED_MSG.format(status=status))
        self.status = status


class RiotError(Exception):
    pass


# ---------------------------------------------------------------- key loading


def load_key(env_path: Path | None = None) -> str | None:
    """RIOT_API_KEY from the environment, else from <repo>/.env. Never printed."""
    key = os.environ.get("RIOT_API_KEY", "").strip()
    if key:
        return key
    path = env_path or REPO_ROOT / ".env"
    if path.exists():
        for line in path.read_text().splitlines():
            line = line.strip()
            if line.startswith("RIOT_API_KEY="):
                val = line.split("=", 1)[1].strip().strip("'\"")
                if val:
                    return val
    return None


# --------------------------------------------------------------- rate limiter


class RateLimiter:
    """Sliding-window limiter over several (max_requests, window_seconds) rules."""

    def __init__(
        self,
        rules: tuple[tuple[int, float], ...] = ((PER_SECOND, 1.0), (PER_TWO_MIN, 120.0)),
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self.rules = rules
        self.clock = clock
        self.sleep = sleep
        self._stamps: list[deque[float]] = [deque() for _ in rules]

    def acquire(self) -> None:
        while True:
            now = self.clock()
            wait = 0.0
            for (limit, window), stamps in zip(self.rules, self._stamps, strict=True):
                while stamps and stamps[0] <= now - window:
                    stamps.popleft()
                if len(stamps) >= limit:
                    wait = max(wait, stamps[0] + window - now)
            if wait <= 0:
                for stamps in self._stamps:
                    stamps.append(now)
                return
            self.sleep(wait)

    def penalize(self, seconds: float) -> None:
        """Server told us to back off: block everything for that long."""
        self.sleep(seconds)


# --------------------------------------------------------------------- client


class RiotClient:
    def __init__(
        self,
        key: str,
        *,
        transport: httpx.BaseTransport | None = None,
        limiter: RateLimiter | None = None,
        sleep: Callable[[float], None] = time.sleep,
        max_retries: int = 6,
    ):
        self._key = key
        self.http = httpx.Client(transport=transport, timeout=30)
        self.limiter = limiter or RateLimiter(sleep=sleep)
        self.sleep = sleep
        self.max_retries = max_retries
        self.requests = 0

    def get(self, host: str, path: str, params: dict[str, Any] | None = None) -> Any | None:
        """GET JSON. Returns None on 404. Raises KeyRejected on 401/403."""
        url = f"https://{host}.api.riotgames.com{path}"
        for attempt in range(self.max_retries):
            self.limiter.acquire()
            self.requests += 1
            try:
                resp = self.http.get(url, params=params, headers={"X-Riot-Token": self._key})
            except httpx.TransportError:
                self.sleep(min(2**attempt, 30))
                continue
            if resp.status_code == 200:
                return resp.json()
            if resp.status_code == 404:
                return None
            if resp.status_code in (401, 403):
                raise KeyRejected(resp.status_code)
            if resp.status_code == 429:
                retry_after = resp.headers.get("Retry-After")
                self.limiter.penalize(float(retry_after) if retry_after else min(2**attempt, 120))
                continue
            if resp.status_code >= 500:
                self.sleep(min(2**attempt, 30))
                continue
            raise RiotError(f"HTTP {resp.status_code} for {path}")
        raise RiotError(f"gave up after {self.max_retries} attempts: {path}")


# ----------------------------------------------------------------- collection


@dataclass
class Config:
    platforms: tuple[str, ...] = ("na1", "kr", "euw1")
    tiers: tuple[str, ...] = DEFAULT_TIERS
    tft_set: int = 19
    queue_id: int = RANKED_QUEUE_ID
    since: int | None = None  # epoch seconds; only matches after this
    per_player: int = 20
    max_players: int | None = None  # per platform
    max_matches: int | None = None  # kept matches this run, total
    raw_dir: Path = RAW_DIR
    log: Callable[[str], None] = field(default=lambda s: print(s, flush=True))


def _read_lines(path: Path) -> set[str]:
    return set(path.read_text().split()) if path.exists() else set()


def _append(path: Path, line: str) -> None:
    with path.open("a") as f:
        f.write(line + "\n")


def ladder_puuids(
    client: RiotClient, platform: str, tiers: tuple[str, ...] = DEFAULT_TIERS
) -> Iterator[str]:
    """Lazily yield PUUIDs: the apex ladders first (empty right after a ladder reset), then
    each division of `tiers` page by page. Best LP first within a page. Deduplicated."""
    seen: set[str] = set()

    def fresh(entries: list[dict[str, Any]]) -> Iterator[str]:
        for e in sorted(entries, key=lambda e: e.get("leaguePoints", 0), reverse=True):
            p = e.get("puuid")
            if p and p not in seen:
                seen.add(p)
                yield p

    for apex in LADDER_TIERS:
        data = client.get(platform, f"/tft/league/v1/{apex}")
        yield from fresh((data or {}).get("entries", []))
    for tier in tiers:
        for division in DIVISIONS:
            for page in range(1, MAX_PAGES + 1):
                entries = client.get(
                    platform, f"/tft/league/v1/entries/{tier}/{division}", {"page": page}
                )
                if not entries:
                    break
                yield from fresh(entries)


def keep_match(match: dict[str, Any], cfg: Config) -> bool:
    """Set + queue + not older than --since. game_version is "?" in Set 19, so it is not used."""
    info = match.get("info", {})
    if info.get("tft_set_number") != cfg.tft_set or info.get("queue_id") != cfg.queue_id:
        return False
    if cfg.since and info.get("game_datetime", 0) < cfg.since * 1000:
        return False
    return True


def collect(client: RiotClient, cfg: Config) -> dict[str, int]:
    """Run the collection. Returns counters. Raises KeyRejected to the caller."""
    stats = {"kept": 0, "rejected": 0, "skipped_existing": 0, "players": 0}
    for platform in cfg.platforms:
        region = REGION_OF_PLATFORM[platform]
        pdir = cfg.raw_dir / platform
        pdir.mkdir(parents=True, exist_ok=True)
        rejected_file = pdir / "_rejected.txt"
        done_file = pdir / "_players_done.txt"
        rejected = _read_lines(rejected_file)
        done = _read_lines(done_file)
        seen = {p.stem for p in pdir.glob("*.json")} | rejected

        puuids = islice(ladder_puuids(client, platform, cfg.tiers), cfg.max_players)
        cfg.log(f"[{platform}] seeding from ladder; {len(done)} players already done")

        for puuid in puuids:
            if puuid in done:
                continue
            params: dict[str, Any] = {"start": 0, "count": cfg.per_player}
            if cfg.since:
                params["startTime"] = cfg.since
            ids = client.get(region, f"/tft/match/v1/matches/by-puuid/{puuid}/ids", params) or []
            for mid in ids:
                if mid in seen:
                    stats["skipped_existing"] += 1
                    continue
                match = client.get(region, f"/tft/match/v1/matches/{mid}")
                seen.add(mid)
                if match is None:
                    continue
                if keep_match(match, cfg):
                    (pdir / f"{mid}.json").write_text(json.dumps(match))
                    stats["kept"] += 1
                else:
                    _append(rejected_file, mid)
                    stats["rejected"] += 1
                if cfg.max_matches is not None and stats["kept"] >= cfg.max_matches:
                    cfg.log(f"reached --max-matches {cfg.max_matches}")
                    return stats
            _append(done_file, puuid)
            stats["players"] += 1
            if stats["players"] % 10 == 0:
                cfg.log(
                    f"[{platform}] players {stats['players']}  kept {stats['kept']}  "
                    f"rejected {stats['rejected']}  requests {client.requests}"
                )
    return stats


def probe(client: RiotClient, cfg: Config, n: int = 5) -> list[dict[str, Any]]:
    """Fetch n recent matches with NO set/queue filter, save them under raw/_probe/, and return
    them so the augment order and the queue id can be inspected."""
    platform = cfg.platforms[0]
    region = REGION_OF_PLATFORM[platform]
    out_dir = cfg.raw_dir / "_probe"
    out_dir.mkdir(parents=True, exist_ok=True)
    matches: list[dict[str, Any]] = []
    for puuid in islice(ladder_puuids(client, platform), 20):
        ids = client.get(region, f"/tft/match/v1/matches/by-puuid/{puuid}/ids", {"count": 3}) or []
        for mid in ids:
            if any(m["metadata"]["match_id"] == mid for m in matches):
                continue
            m = client.get(region, f"/tft/match/v1/matches/{mid}")
            if m:
                (out_dir / f"{mid}.json").write_text(json.dumps(m))
                matches.append(m)
            if len(matches) >= n:
                return matches
    return matches


def describe_probe(matches: list[dict[str, Any]]) -> Iterator[str]:
    for m in matches:
        info = m["info"]
        yield (
            f"{m['metadata']['match_id']}  set={info.get('tft_set_number')} "
            f"queue={info.get('queue_id')} version={info.get('game_version', '')[:40]!r}"
        )
        for p in sorted(info["participants"], key=lambda p: p["placement"]):
            yield f"  place {p['placement']}  lvl {p['level']}  augments {p.get('augments')}"


# ------------------------------------------------------------------------ CLI


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Collect TFT match data from the Riot API.")
    ap.add_argument("--platforms", nargs="+", default=["na1", "kr", "euw1"], choices=list(REGION_OF_PLATFORM))
    ap.add_argument("--set", type=int, default=19, dest="tft_set")
    ap.add_argument("--queue-id", type=int, default=RANKED_QUEUE_ID)
    ap.add_argument("--tiers", nargs="+", default=list(DEFAULT_TIERS), help="entries/{tier}/{division} seeds")
    ap.add_argument("--since", default="2026-12-02", help="only matches after this UTC date (Set 19 launch)")
    ap.add_argument("--per-player", type=int, default=20)
    ap.add_argument("--max-players", type=int, help="per platform")
    ap.add_argument("--max-matches", type=int)
    ap.add_argument("--probe", action="store_true", help="fetch ~5 unfiltered matches and print augments")
    args = ap.parse_args(argv)

    key = load_key()
    if not key:
        print(
            "No RIOT_API_KEY found. Create .env from .env.example and put your key there "
            "(do not paste it anywhere else).",
            file=sys.stderr,
        )
        return 1

    since = None
    if args.since:
        since = int(datetime.fromisoformat(args.since).replace(tzinfo=UTC).timestamp())
    cfg = Config(
        platforms=tuple(args.platforms),
        tiers=tuple(t.upper() for t in args.tiers),
        tft_set=args.tft_set,
        queue_id=args.queue_id,
        since=since,
        per_player=args.per_player,
        max_players=args.max_players,
        max_matches=args.max_matches,
    )
    client = RiotClient(key)
    try:
        if args.probe:
            for line in describe_probe(probe(client, cfg)):
                print(line)
            return 0
        stats = collect(client, cfg)
    except KeyRejected as e:
        print(f"\n{e}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print("\ninterrupted; progress is saved, rerun to resume.")
        return 130
    print(f"done: {stats}  requests={client.requests}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
