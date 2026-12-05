"""Placement models: top-4 (logistic), win (logistic) and expected placement (ridge).

Features are limited to what the engine can state about a planned board at run time: the comp,
the carry's star level and how many of the comp's core items sit on the carry. The final level is
deliberately NOT a feature: it is mostly a consequence of surviving, so using it would let the model
"predict" placement from an outcome. Carry stars and items share a milder form of that bias, which
the backtest page states.

Split is by match (no leakage between players of one game); 20% held out.
"""

from __future__ import annotations

import argparse
import json
import math
import zlib
from pathlib import Path

import numpy as np
import polars as pl
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.model_selection import GroupKFold

from .label_comps import OTHER

ROOT = Path(__file__).resolve().parents[3]
C_GRID = (0.1, 0.3, 1.0, 3.0, 10.0, 30.0)
ALPHA_GRID = (0.1, 1.0, 10.0, 100.0, 1000.0)
HOLDOUT_MOD = 5  # match hash % 5 == 0 -> test (20%)


def is_test(match_id: str) -> bool:
    return zlib.crc32(match_id.encode()) % HOLDOUT_MOD == 0


# How the carry's core items enter the model: "comp" (own slope per comp), "global" (one shared slope) or "none".
# Held-out log loss for top 4 was 0.6652 / 0.6657 / 0.6662 for comp / global / none, and the shared slope came out
# negative (-0.08): holding the popular carry items does not help predict placement beyond the carry's star level.
# Items are kept out of the model; the engine still reports item readiness as build guidance.
ITEM_MODE = "none"


def feature_names(comp_ids: list[str], item_mode: str | None = None) -> list[str]:
    item_mode = item_mode or ITEM_MODE
    names = [f"comp={c}" for c in comp_ids]
    names += ["carry_star2", "carry_star3"]
    if item_mode in ("global", "comp"):
        names += ["core_items"]
    if item_mode == "comp":
        names += [f"core_items*comp={c}" for c in comp_ids if c != OTHER]
    # the star effect differs a lot by comp (a 1-star Jhin is a lost game; a 1-star Sett is not), so give each comp its own
    names += [f"carry_star2*comp={c}" for c in comp_ids if c != OTHER]
    names += [f"carry_star3*comp={c}" for c in comp_ids if c != OTHER]
    return names


def featurize(rows: list[dict], comp_ids: list[str], item_mode: str | None = None) -> np.ndarray:
    names = feature_names(comp_ids, item_mode)
    col = {n: i for i, n in enumerate(names)}
    X = np.zeros((len(rows), len(names)))
    for r, row in enumerate(rows):
        X[r, col[f"comp={row['comp']}"]] = 1.0
        X[r, col["carry_star2"]] = float(row["carry_star"] == 2)
        X[r, col["carry_star3"]] = float(row["carry_star"] == 3)
        if "core_items" in col:
            X[r, col["core_items"]] = row["core_items"]
        if row["comp"] != OTHER:
            if f"core_items*comp={row['comp']}" in col:
                X[r, col[f"core_items*comp={row['comp']}"]] = row["core_items"]
            X[r, col[f"carry_star2*comp={row['comp']}"]] = float(row["carry_star"] == 2)
            X[r, col[f"carry_star3*comp={row['comp']}"]] = float(row["carry_star"] == 3)
    return X


def comp_feature_means(rows: list[dict], comp_ids: list[str]) -> dict[str, dict[str, float]]:
    """Average carry-star indicators and core-item count per comp: the 'typical board' the engine measures a plan against."""
    out = {}
    for c in comp_ids:
        rs = [r for r in rows if r["comp"] == c]
        if rs:
            out[c] = {
                "carry_star2": round(sum(r["carry_star"] == 2 for r in rs) / len(rs), 4),
                "carry_star3": round(sum(r["carry_star"] == 3 for r in rs) / len(rs), 4),
                "core_items": round(sum(r["core_items"] for r in rs) / len(rs), 4),
            }
    return out


def calibration(y: np.ndarray, p: np.ndarray, bins: int = 10) -> list[dict]:
    out = []
    edges = np.linspace(0, 1, bins + 1)
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (p >= lo) & ((p < hi) if hi < 1 else (p <= hi))
        if m.sum():
            out.append({"lo": round(float(lo), 2), "hi": round(float(hi), 2), "n": int(m.sum()), "predicted": round(float(p[m].mean()), 4), "observed": round(float(y[m].mean()), 4)})
    return out


def _cv_pick_logistic(X, y, groups):
    best = (math.inf, C_GRID[0])
    for C in C_GRID:
        losses = []
        for tr, va in GroupKFold(n_splits=3).split(X, y, groups):
            m = LogisticRegression(C=C, max_iter=2000).fit(X[tr], y[tr])
            losses.append(log_loss(y[va], m.predict_proba(X[va])[:, 1], labels=[0, 1]))
        best = min(best, (float(np.mean(losses)), C))
    return best[1]


def _cv_pick_ridge(X, y, groups):
    best = (math.inf, ALPHA_GRID[0])
    for a in ALPHA_GRID:
        errs = []
        for tr, va in GroupKFold(n_splits=3).split(X, y, groups):
            m = Ridge(alpha=a).fit(X[tr], y[tr])
            errs.append(float(np.mean(np.abs(m.predict(X[va]) - y[va]))))
        best = min(best, (float(np.mean(errs)), a))
    return best[1]


def binary_metrics(y: np.ndarray, p: np.ndarray, base: np.ndarray, comp_base: np.ndarray) -> dict:
    def block(q: np.ndarray) -> dict:
        q = np.clip(q, 1e-6, 1 - 1e-6)
        return {"log_loss": round(float(log_loss(y, q, labels=[0, 1])), 5), "brier": round(float(brier_score_loss(y, q)), 5), "auc": round(float(roc_auc_score(y, q)), 4)}

    return {"model": block(p), "baseline_overall_mean": block(base), "baseline_comp_average": block(comp_base)}


def train(rows: list[dict], comp_ids: list[str], patch: str, item_mode: str | None = None) -> tuple[dict, dict]:
    X = featurize(rows, comp_ids, item_mode)
    mid = [r["match_id"] for r in rows]
    test = np.array([is_test(m) for m in mid])
    groups = np.array([zlib.crc32(m.encode()) for m in mid])
    y_top4 = np.array([r["top4"] for r in rows])
    y_win = np.array([r["win"] for r in rows])
    y_pl = np.array([r["placement"] for r in rows], dtype=float)
    comps = np.array([r["comp"] for r in rows])
    tr, te = ~test, test

    # comp-average baselines from the training split only
    def comp_mean(y):
        means = {c: y[tr & (comps == c)].mean() for c in comp_ids if (tr & (comps == c)).any()}
        return np.array([means.get(c, y[tr].mean()) for c in comps])

    model, backtest = {"patch": patch, "features": feature_names(comp_ids, item_mode), "comp_ids": comp_ids, "item_mode": item_mode or ITEM_MODE}, {}
    for name, y in (("top4", y_top4), ("win", y_win)):
        C = _cv_pick_logistic(X[tr], y[tr], groups[tr])
        m = LogisticRegression(C=C, max_iter=5000).fit(X[tr], y[tr])
        p = m.predict_proba(X[te])[:, 1]
        base = np.full(te.sum(), y[tr].mean())
        backtest[name] = {"C": C, **binary_metrics(y[te], p, base, comp_mean(y)[te])}
        if name == "top4":
            backtest["top4_calibration"] = calibration(y[te], p)
        final = LogisticRegression(C=C, max_iter=5000).fit(X, y)  # refit on all data for export
        model[name] = {"type": "logistic", "intercept": float(final.intercept_[0]), "weights": [float(w) for w in final.coef_[0]]}

    a = _cv_pick_ridge(X[tr], y_pl[tr], groups[tr])
    r = Ridge(alpha=a).fit(X[tr], y_pl[tr])
    pred = r.predict(X[te])
    base_mae = float(np.mean(np.abs(y_pl[te] - y_pl[tr].mean())))
    comp_mae = float(np.mean(np.abs(y_pl[te] - comp_mean(y_pl)[te])))
    backtest["place"] = {"alpha": a, "mae_model": round(float(np.mean(np.abs(y_pl[te] - pred))), 4), "mae_baseline_overall_mean": round(base_mae, 4), "mae_baseline_comp_average": round(comp_mae, 4)}
    final = Ridge(alpha=a).fit(X, y_pl)
    model["place"] = {"type": "ridge", "intercept": float(final.intercept_), "weights": [float(w) for w in final.coef_]}

    # Average model prediction per comp over that comp's own boards. The engine measures a plan against this,
    # not against the model's score at the average board: the mean of probabilities is not the probability of the mean.
    probs = {"top4": model["top4"], "win": model["win"]}
    mean_pred: dict[str, dict[str, float]] = {"top4": {}, "win": {}, "place": {}}
    for c in comp_ids:
        mask = comps == c
        if not mask.any():
            continue
        for k, head in probs.items():
            z = X[mask] @ np.array(head["weights"]) + head["intercept"]
            mean_pred[k][c] = round(float(np.mean(1 / (1 + np.exp(-z)))), 5)
        mean_pred["place"][c] = round(float(np.mean(X[mask] @ np.array(model["place"]["weights"]) + model["place"]["intercept"])), 4)
    model["comp_mean_prediction"] = mean_pred

    backtest["split"] = {"train_rows": int(tr.sum()), "test_rows": int(te.sum()), "train_matches": len({m for m, t in zip(mid, test) if not t}), "test_matches": len({m for m, t in zip(mid, test) if t}), "by": "match"}
    backtest["caveat"] = (
        "Final boards only: carry star and items are partly consequences of surviving, so the model "
        "measures association with placement, not the effect of a decision. Final level is excluded for the same reason."
    )
    return model, backtest


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--rows", type=Path, default=ROOT / "data/processed/rows.parquet")
    ap.add_argument("--tables", type=Path, default=ROOT / "data/processed/tables.json")
    ap.add_argument("--model-out", type=Path, default=ROOT / "data/processed/model.json")
    ap.add_argument("--backtest-out", type=Path, default=ROOT / "data/processed/backtest.json")
    a = ap.parse_args()
    tables = json.loads(a.tables.read_text())
    rows = pl.read_parquet(a.rows).to_dicts()
    comp_ids = sorted(tables["comps"])
    model, backtest = train(rows, comp_ids, tables["meta"]["patch"])
    model["trained_on"] = tables["meta"]
    model["comp_feature_means"] = comp_feature_means(rows, comp_ids)
    a.model_out.write_text(json.dumps(model, indent=1) + "\n")
    a.backtest_out.write_text(json.dumps(backtest, indent=1) + "\n")
    print(json.dumps({k: backtest[k] for k in ("top4", "win", "place", "split")}, indent=1))


if __name__ == "__main__":
    main()
