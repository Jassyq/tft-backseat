"""Do Riot and MetaTFT agree, and does combining them predict held-out games better than Riot alone?

Writes data/processed/source_agreement.json:
  * rank agreement between sources and between regions (a source that disagrees with itself across
    regions is noisy; one that agrees with itself but not with the other source is measuring something else),
  * held-out log loss of five predictors of a comp's top-4 / win rate,
  * the same with the Riot training data cut down to N matches, which is the situation right after a
    patch or for a new comp.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import polars as pl

from . import reconcile
from .tables import estimate_m_binary, shrink
from .train import is_test

ROOT = Path(__file__).resolve().parents[3]
OUTCOMES = ("top4", "win")
THIN_SIZES = (30, 100, 300, 1000)
SEEDS = 20


def spearman(a: list[float], b: list[float]) -> float | None:
    if len(a) < 4:
        return None
    ra, rb = np.argsort(np.argsort(a)), np.argsort(np.argsort(b))
    if ra.std() == 0 or rb.std() == 0:
        return None
    return round(float(np.corrcoef(ra, rb)[0, 1]), 3)


def _clip(p: float) -> float:
    return min(0.999, max(0.001, p))


def _logloss(test: dict[str, tuple[int, int]], pred: dict[str, float]) -> float:
    tot = n = 0
    for c, (k, m) in test.items():
        p = _clip(pred[c])
        tot += -(k * math.log(p) + (m - k) * math.log(1 - p))
        n += m
    return tot / n


def predictors(
    train: dict[str, tuple[int, int]],
    meta: dict[str, float],
    comps: list[str],
    calibration: dict | None = None,
) -> dict[str, dict[str, float]]:
    ks = sum(k for k, _ in train.values())
    ns = sum(n for _, n in train.values())
    grand = ks / ns
    m = estimate_m_binary([(k, n, grand) for k, n in train.values() if n > 0])
    fitted = reconcile.fit(train, meta)
    out = {
        "grand_mean": {c: grand for c in comps},
        "riot_shrunk": {c: shrink(train.get(c, (0, 0))[0], train.get(c, (0, 0))[1], grand, m) for c in comps},
        "metatft_raw": {c: meta[c] for c in comps},
    }
    if fitted["status"] == "ok":
        out["combined"] = {c: reconcile.predict_from(fitted, c, *train.get(c, (0, 0)), meta[c]) for c in comps}
    else:
        out["combined"] = out["riot_shrunk"]
    if calibration is not None and calibration.get("status") == "ok":
        # calibration (a, b, tau) carried over from a fit on more data; only the per-comp weights use today's counts
        out["combined_carried_calibration"] = {c: reconcile.predict_from(calibration, c, *train.get(c, (0, 0)), meta[c]) for c in comps}
    return out


def counts(rows: pl.DataFrame, outcome: str) -> dict[str, tuple[int, int]]:
    g = rows.group_by("comp").agg(pl.col(outcome).sum().alias("k"), pl.len().alias("n"))
    return {r["comp"]: (int(r["k"]), int(r["n"])) for r in g.iter_rows(named=True)}


def run(rows: pl.DataFrame, meta_stats: dict[str, dict]) -> dict:
    rows = rows.filter(pl.col("comp") != "other")
    comps = sorted(set(rows["comp"].unique()) & set(meta_stats))
    rows = rows.filter(pl.col("comp").is_in(comps))
    out: dict = {"comps": comps, "agreement": {}, "heldout": {}, "thin_data": {}}

    for oc in OUTCOMES:
        meta = {c: meta_stats[c][oc] for c in comps}
        by_region = {}
        for plat in ("na1", "kr"):
            sub = counts(rows.filter(pl.col("platform") == plat), oc)
            by_region[plat] = {c: k / n for c, (k, n) in sub.items() if n >= 50}
        rates = [k / n for k, n in counts(rows, oc).values()]
        both = [c for c in comps if c in by_region["na1"] and c in by_region["kr"]]
        out["agreement"][oc] = {
            "na_vs_kr_spearman": spearman([by_region["na1"][c] for c in both], [by_region["kr"][c] for c in both]),
            "metatft_vs_na_spearman": spearman([by_region["na1"][c] for c in both], [meta[c] for c in both]),
            "metatft_vs_kr_spearman": spearman([by_region["kr"][c] for c in both], [meta[c] for c in both]),
            "metatft_spread": round(max(meta.values()) - min(meta.values()), 4),
            "riot_spread": round(max(rates) - min(rates), 4),
        }

        mids = rows["match_id"].to_list()
        test_mask = np.array([is_test(m) for m in mids])
        train_df, test_df = rows.filter(pl.Series(~test_mask)), rows.filter(pl.Series(test_mask))
        test_counts = counts(test_df, oc)
        tcomps = [c for c in comps if c in test_counts]
        full_fit = reconcile.fit(counts(train_df, oc), meta)
        pred = predictors(counts(train_df, oc), meta, comps)
        out["heldout"][oc] = {name: round(_logloss({c: test_counts[c] for c in tcomps}, p), 5) for name, p in pred.items()}

        # thin data: train on a random N matches, test on the same held-out boards
        match_ids = train_df["match_id"].unique().to_list()
        rng = np.random.default_rng(0)
        thin: dict = {}
        for size in THIN_SIZES:
            acc: dict[str, list[float]] = {}
            for _ in range(SEEDS):
                pick = set(rng.choice(match_ids, size=min(size, len(match_ids)), replace=False).tolist())
                sub = train_df.filter(pl.col("match_id").is_in(pick))
                for name, p in predictors(counts(sub, oc), meta, comps, full_fit).items():
                    acc.setdefault(name, []).append(_logloss({c: test_counts[c] for c in tcomps}, p))
            thin[str(size)] = {k: round(float(np.mean(v)), 5) for k, v in acc.items()}
        out["thin_data"][oc] = thin
        out["heldout"][oc]["fit"] = {k: v for k, v in full_fit.items() if k != "comps"}
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--rows", type=Path, default=ROOT / "data/processed/rows.parquet")
    ap.add_argument("--labeled", type=Path, default=ROOT / "data/processed/labeled.parquet")
    ap.add_argument("--meta", type=Path, default=ROOT / "data/metatft/comp_paths.json")
    ap.add_argument("--out", type=Path, default=ROOT / "data/processed/source_agreement.json")
    a = ap.parse_args()
    # rows.parquet is row-aligned with labeled.parquet (tables.py builds it in order); borrow the platform column
    rows = pl.read_parquet(a.rows).with_columns(pl.read_parquet(a.labeled)["platform"].alias("platform"))
    meta_stats = {c["id"]: c["stats"] for c in json.loads(a.meta.read_text())["comps"]}
    result = run(rows, meta_stats)
    a.out.write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps({k: result[k] for k in ("agreement", "heldout", "thin_data")}, indent=1))


if __name__ == "__main__":
    main()
