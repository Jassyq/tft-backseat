"""Combine Riot and MetaTFT comp outcome rates, letting the data decide how far each is trusted.

Model (random-effects meta-regression, one outcome at a time):
    Riot rate of comp c      ~ Normal(theta_c, se_c^2)        se_c from the comp's own n
    theta_c (true comp rate) ~ Normal(a + b * metatft_c, tau^2)

MetaTFT enters as a covariate in the prior for each comp, not as a second measurement of the same
number: the two sources measure different populations (different ranks, windows and comp detection),
and a covariate with slope b only helps as far as MetaTFT's ordering matches Riot's. b is fitted and
clamped at 0, because a negative slope between two sources of the same comps is not something to build on.
When b = 0 this reduces to ordinary shrinkage toward the mean of the listed comps; when MetaTFT is
informative it pulls thin comps toward where MetaTFT says they sit. Either way a comp with a lot of
Riot data keeps its own rate, and `z` flags comps where the sources disagree.
"""

from __future__ import annotations

import math

DISAGREE_Z = 2.0
TAU2_FLOOR = 1e-6


def _wls(x: list[float], y: list[float], w: list[float], use_slope: bool) -> tuple[float, float]:
    sw = sum(w)
    if not use_slope:
        return sum(wi * yi for wi, yi in zip(w, y)) / sw, 0.0
    mx = sum(wi * xi for wi, xi in zip(w, x)) / sw
    my = sum(wi * yi for wi, yi in zip(w, y)) / sw
    sxx = sum(wi * (xi - mx) ** 2 for wi, xi in zip(w, x))
    if sxx <= 1e-15:
        return my, 0.0
    b = sum(wi * (xi - mx) * (yi - my) for wi, xi, yi in zip(w, x, y)) / sxx
    return my - b * mx, b


def fit(riot: dict[str, tuple[int, int]], meta: dict[str, float]) -> dict:
    """riot: comp -> (successes, n). meta: comp -> MetaTFT rate. Returns parameters and per-comp results."""
    ids = [c for c in sorted(riot) if c in meta and riot[c][1] > 0]
    g = len(ids)
    if g < 4:
        return {"status": "too_few_comps", "comps": {}}
    n = [riot[c][1] for c in ids]
    p = [riot[c][0] / riot[c][1] for c in ids]
    x = [meta[c] for c in ids]
    p0 = sum(riot[c][0] for c in ids) / sum(n)
    se2 = [max(p0 * (1 - p0), 1e-9) / ni for ni in n]  # pooled variance: steadier than p(1-p) at small n

    def solve(use_slope: bool) -> tuple[float, float, float]:
        tau2 = 0.001
        a = b = 0.0
        for _ in range(50):
            w = [1 / (s + tau2) for s in se2]
            a, b = _wls(x, p, w, use_slope)
            resid2 = sum((pi - (a + b * xi)) ** 2 for pi, xi in zip(p, x))
            dof = g - (2 if use_slope else 1)
            new = max(TAU2_FLOOR, (resid2 - sum(se2)) / dof)
            if abs(new - tau2) < 1e-10:
                tau2 = new
                break
            tau2 = new
        return a, b, tau2

    a, b, tau2 = solve(True)
    slope_raw = b
    if b < 0:
        a, b, tau2 = solve(False)

    comps = {}
    for c, pi, xi, s in zip(ids, p, x, se2):
        mu = a + b * xi
        w_riot = (1 / s) / (1 / s + 1 / tau2)
        comps[c] = {
            "riot": round(pi, 4),
            "prior": round(mu, 4),
            "combined": round(w_riot * pi + (1 - w_riot) * mu, 4),
            "weight_riot": round(w_riot, 3),
            "z": round((pi - mu) / math.sqrt(s + tau2), 2),
            "disagree": abs((pi - mu) / math.sqrt(s + tau2)) >= DISAGREE_Z,
        }
    return {
        "status": "ok",
        "p0": round(p0, 6),
        "intercept": round(a, 4),
        "slope": round(b, 4),
        "slope_before_clamp": round(slope_raw, 4),
        "tau": round(math.sqrt(tau2), 4),
        "comps": comps,
    }


def predict_from(fitted: dict, comp: str, riot_k: int, riot_n: int, meta_x: float) -> float:
    """Combined rate for a comp using already-fitted parameters (for held-out backtests)."""
    a, b, tau = fitted["intercept"], fitted["slope"], fitted["tau"]
    if riot_n == 0:
        return a + b * meta_x
    p0 = fitted.get("p0", 0.5)
    s = max(p0 * (1 - p0), 1e-9) / riot_n
    mu = a + b * meta_x
    w = (1 / s) / (1 / s + 1 / max(tau * tau, TAU2_FLOOR))
    return w * (riot_k / riot_n) + (1 - w) * mu
