"""Write data/processed/meta.json and check the files the app loads stay small."""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path

import polars as pl

ROOT = Path(__file__).resolve().parents[3]
APP_FILES = ("tables.json", "model.json", "backtest.json", "meta.json")
APP_BUDGET_BYTES = 2 * 1024 * 1024  # PLAN.md: app data under about 2 MB


def build_meta(labeled: pl.DataFrame, tables: dict, threshold: float) -> dict:
    n = labeled.height
    labelled = labeled.filter(pl.col("comp") != "other").height
    return {
        "patch": tables["meta"]["patch"],
        "matches": labeled["match_id"].n_unique(),
        "participants": n,
        "platforms": {k: v for k, v in labeled.group_by("platform").len().iter_rows()},
        "first_game": datetime.fromtimestamp(labeled["game_datetime"].min() / 1000, UTC).isoformat(),
        "last_game": datetime.fromtimestamp(labeled["game_datetime"].max() / 1000, UTC).isoformat(),
        "label_threshold": threshold,
        "label_coverage": round(labelled / n, 4) if n else 0.0,
        "generated": datetime.now(UTC).isoformat(timespec="seconds"),
        "ranks": "Platinum to Diamond ladders (collector seeds); not representative of all ranks",
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--processed", type=Path, default=ROOT / "data/processed")
    ap.add_argument("--threshold", type=float, default=0.30)
    a = ap.parse_args()
    tables = json.loads((a.processed / "tables.json").read_text())
    meta = build_meta(pl.read_parquet(a.processed / "labeled.parquet"), tables, a.threshold)
    (a.processed / "meta.json").write_text(json.dumps(meta, indent=1) + "\n")
    total = sum((a.processed / f).stat().st_size for f in APP_FILES)
    print(f"app data {total / 1024:.0f} KB of {APP_BUDGET_BYTES // 1024} KB budget")
    if total > APP_BUDGET_BYTES:
        raise SystemExit("app data over budget")


if __name__ == "__main__":
    main()
