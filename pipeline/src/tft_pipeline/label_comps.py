"""Label each final board with the nearest MetaTFT comp, plus a style label from the board itself.

Similarity is a weighted Jaccard over units: weight = unit cost, with the comp's carry counted
extra. A board must contain the comp's carry to take its label, because MetaTFT names comps by
their carry. Below the similarity threshold the board is labelled "other".
"""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path

import polars as pl

ROOT = Path(__file__).resolve().parents[3]
OTHER = "other"
CARRY_BONUS = 2  # extra weight on the carry, on top of its cost
DEFAULT_THRESHOLD = 0.30


@dataclass(frozen=True)
class Comp:
    id: str
    name: str
    carry: str  # unit id
    units: frozenset[str]  # final-board unit ids
    style: str


def _clean(name: str) -> str:
    return name.split("(")[0].strip()


def load_comps(meta_path: Path, static_path: Path) -> list[Comp]:
    meta = json.loads(meta_path.read_text())
    units = json.loads(static_path.read_text())["units"]
    by_name = {u["name"]: u for u in units}
    comps = []
    for c in meta["comps"]:
        carry = by_name.get(c["name"].split()[-1])
        final = [by_name[_clean(n)]["id"] for n in c["final_units"] if _clean(n) in by_name]
        if carry is None:  # same fallback as the engine: costliest unit on the final board
            carry = max((by_name[_clean(n)] for n in c["final_units"] if _clean(n) in by_name), key=lambda u: u["cost"])
        comps.append(Comp(c["id"], c["name"], carry["id"], frozenset(final), c["style"]))
    return comps


def weighted_jaccard(board: set[str], comp: Comp, cost: dict[str, int]) -> float:
    def w(u: str) -> int:
        return max(1, cost.get(u, 1)) + (CARRY_BONUS if u == comp.carry else 0)

    inter = sum(w(u) for u in board & comp.units)
    union = sum(w(u) for u in board | comp.units)
    return inter / union if union else 0.0


def label_board(board: set[str], comps: list[Comp], cost: dict[str, int], threshold: float) -> tuple[str, float, float]:
    """(label, best similarity, second-best similarity)."""
    scored = sorted(
        ((weighted_jaccard(board, c, cost), c.id) for c in comps if c.carry in board),
        reverse=True,
    )
    if not scored:
        return OTHER, 0.0, 0.0
    best, second = scored[0][0], (scored[1][0] if len(scored) > 1 else 0.0)
    return (scored[0][1] if best >= threshold else OTHER), best, second


def board_style(level: int, units: list[dict]) -> str:
    """reroll: a 3-star unit costing 3 or less. high_level: level 9+. standard: the rest."""
    if any(u["star"] == 3 and 0 < u["cost"] <= 3 for u in units):
        return "reroll"
    if level >= 9:
        return "high_level"
    return "standard"


def label(df: pl.DataFrame, comps: list[Comp], cost: dict[str, int], threshold: float = DEFAULT_THRESHOLD) -> pl.DataFrame:
    labels, best, second, styles = [], [], [], []
    for units, level in zip(df["units"].to_list(), df["level"].to_list()):
        ids = {u["id"] for u in units}
        lab, b, s = label_board(ids, comps, cost, threshold)
        labels.append(lab)
        best.append(b)
        second.append(s)
        styles.append(board_style(level, units))
    return df.with_columns(
        pl.Series("comp", labels),
        pl.Series("sim", best),
        pl.Series("sim_second", second),
        pl.Series("style", styles),
    )


def coverage_report(df: pl.DataFrame, comps: list[Comp], cost: dict[str, int]) -> dict:
    """Share of boards labelled at several thresholds, so the chosen threshold is a visible trade-off."""
    sims = [label_board({u["id"] for u in us}, comps, cost, 0.0)[1] for us in df["units"].to_list()]
    out = {}
    for t in (0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.50):
        out[str(t)] = round(sum(1 for s in sims if s >= t) / max(1, len(sims)), 4)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--in", dest="inp", type=Path, default=ROOT / "data/processed/participants.parquet")
    ap.add_argument("--meta", type=Path, default=ROOT / "data/metatft/comp_paths.json")
    ap.add_argument("--static", type=Path, default=ROOT / "data/static/set19.json")
    ap.add_argument("--out", type=Path, default=ROOT / "data/processed/labeled.parquet")
    ap.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD)
    a = ap.parse_args()
    comps = load_comps(a.meta, a.static)
    cost = {u["id"]: u["cost"] for u in json.loads(a.static.read_text())["units"]}
    df = label(pl.read_parquet(a.inp), comps, cost, a.threshold)
    df.write_parquet(a.out)
    print(df.group_by("comp").len().sort("len", descending=True))
    print("coverage by threshold:", coverage_report(df, comps, cost))


if __name__ == "__main__":
    main()
