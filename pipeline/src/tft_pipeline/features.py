"""Raw Riot matches -> one row per participant (data/processed/participants.parquet).

Riot's Set 19 match data has final boards only: units with stars and completed items, trait tiers,
level, placement. It has no augments and no round-by-round state, so nothing here pretends to.
Player names and PUUIDs are dropped: the model does not need them and they should not be committed.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import polars as pl

ROOT = Path(__file__).resolve().parents[3]
SET_NUMBER = 19
RANKED_QUEUE = 1100


def decompose_items(item_ids: list[str], items_by_id: dict[str, dict]) -> list[str]:
    """Completed items become their two components; everything else stays one token.

    Emblems, artifacts, radiants, consumables and unknown ids are kept whole: they have no
    component recipe the player could be missing.
    """
    out: list[str] = []
    for iid in item_ids:
        recipe = (items_by_id.get(iid) or {}).get("recipe")
        if recipe and len(recipe) == 2:
            out.extend(recipe)
        else:
            out.append(iid)
    return out


def parse_match(match: dict, platform: str, items_by_id: dict[str, dict], cost_by_unit: dict[str, int]) -> list[dict]:
    """Rows for one match, or [] when it is not a Set 19 ranked game."""
    info = match.get("info", {})
    if info.get("tft_set_number") != SET_NUMBER or info.get("queue_id", info.get("queueId")) != RANKED_QUEUE:
        return []
    match_id = match.get("metadata", {}).get("match_id")
    if not match_id:
        return []
    rows = []
    for p in info.get("participants", []):
        units = []
        all_items: list[str] = []
        for u in p.get("units", []):
            uid = u.get("character_id")
            items = list(u.get("itemNames", []))
            all_items.extend(items)
            units.append({"id": uid, "cost": cost_by_unit.get(uid, 0), "star": int(u.get("tier", 1)), "items": items})
        traits = [
            {"id": t["name"], "num_units": t["num_units"], "tier": t["tier_current"], "tier_total": t["tier_total"]}
            for t in p.get("traits", [])
            if t.get("tier_current", 0) > 0
        ]
        rows.append(
            {
                "match_id": match_id,
                "platform": platform,
                "game_datetime": info.get("game_datetime"),
                "placement": p["placement"],
                "level": p["level"],
                "gold_left": p.get("gold_left", 0),
                "last_round": p.get("last_round", 0),
                "units": units,
                "traits": traits,
                "components": decompose_items(all_items, items_by_id),
            }
        )
    return rows


UNIT_T = pl.Struct({"id": pl.String, "cost": pl.Int64, "star": pl.Int64, "items": pl.List(pl.String)})
TRAIT_T = pl.Struct({"id": pl.String, "num_units": pl.Int64, "tier": pl.Int64, "tier_total": pl.Int64})
SCHEMA = {
    "match_id": pl.String,
    "platform": pl.String,
    "game_datetime": pl.Int64,
    "placement": pl.Int64,
    "level": pl.Int64,
    "gold_left": pl.Int64,
    "last_round": pl.Int64,
    "units": pl.List(UNIT_T),
    "traits": pl.List(TRAIT_T),
    "components": pl.List(pl.String),
}


def load_static(path: Path) -> tuple[dict[str, dict], dict[str, int]]:
    s = json.loads(path.read_text())
    return {i["id"]: i for i in s["items"]}, {u["id"]: u["cost"] for u in s["units"]}


def build(raw_dir: Path, static_path: Path, since_ms: int = 0) -> pl.DataFrame:
    items_by_id, cost_by_unit = load_static(static_path)
    rows: list[dict] = []
    seen: set[str] = set()
    for f in sorted(raw_dir.glob("*/*.json")):
        if f.name.startswith("_") or f.parent.name.startswith("_"):
            continue
        match = json.loads(f.read_text())
        mid = match.get("metadata", {}).get("match_id")
        if mid in seen:
            continue
        seen.add(mid)
        if match.get("info", {}).get("game_datetime", 0) < since_ms:
            continue
        rows.extend(parse_match(match, f.parent.name, items_by_id, cost_by_unit))
    return pl.DataFrame(rows, schema=SCHEMA)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--raw", type=Path, default=ROOT / "data/raw")
    ap.add_argument("--static", type=Path, default=ROOT / "data/static/set19.json")
    ap.add_argument("--out", type=Path, default=ROOT / "data/processed/participants.parquet")
    ap.add_argument("--since", default="2026-12-02", help="UTC date; earlier games are dropped")
    a = ap.parse_args()
    from datetime import UTC, datetime

    since_ms = int(datetime.fromisoformat(a.since).replace(tzinfo=UTC).timestamp() * 1000)
    df = build(a.raw, a.static, since_ms)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    df.write_parquet(a.out)
    print(f"{df['match_id'].n_unique()} matches, {df.height} participants -> {a.out}")


if __name__ == "__main__":
    main()
