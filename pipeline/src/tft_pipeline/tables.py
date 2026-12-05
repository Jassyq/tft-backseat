"""Conditional outcome tables with empirical-Bayes shrinkage and `n` on every cell.

Every cell is shrunk toward its parent cell (a comp-level cell toward the overall mean, a
comp x level cell toward its comp, and so on) by a strength `m` estimated from the data itself,
so thin cells lean on their parent instead of reporting noise. Augment tables are not built:
Riot's Set 19 match data has no augments (see PLAN.md section 13).
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path

import polars as pl

from . import reconcile
from .label_comps import OTHER

ROOT = Path(__file__).resolve().parents[3]
M_MIN, M_MAX = 2.0, 2000.0
MIN_CORE_SHARE = 0.15
MIN_CORE_N = 30
CORE_ITEM_COUNT = 3  # core items per comp used by the model and the item table
KEPT_ITEM_KINDS = {"completed", "radiant", "artifact"}


# ---------- empirical Bayes ----------

def estimate_m_binary(cells: list[tuple[float, int, float]]) -> float:
    """cells: (successes, n, parent rate). Beta-binomial method of moments, clamped."""
    num = sum(n * (k / n - pi) ** 2 - pi * (1 - pi) for k, n, pi in cells if n > 0)
    den = sum(n for _, n, _ in cells if n > 0)
    if den == 0:
        return M_MAX
    tau2 = num / den
    mean_var = sum(pi * (1 - pi) for _, n, pi in cells if n > 0) / max(1, sum(1 for _, n, _ in cells if n > 0))
    if tau2 <= 1e-12:
        return M_MAX
    return min(M_MAX, max(M_MIN, mean_var / tau2 - 1))


def estimate_m_mean(cells: list[tuple[float, int, float]], sigma2: float) -> float:
    """cells: (sum of values, n, parent mean). Normal-normal method of moments, clamped."""
    num = sum(n * (s / n - mu) ** 2 - sigma2 for s, n, mu in cells if n > 0)
    den = sum(n for _, n, _ in cells if n > 0)
    if den == 0:
        return M_MAX
    tau2 = num / den
    if tau2 <= 1e-12:
        return M_MAX
    return min(M_MAX, max(M_MIN, sigma2 / tau2))


def shrink(total: float, n: int, parent: float, m: float) -> float:
    return (total + m * parent) / (n + m)


# ---------- extraction ----------

def carry_info(units: list[dict], carry_id: str, kinds: dict[str, str]) -> tuple[int, list[str]]:
    """(star of the carry, its completed items), or (0, []) when the carry is absent."""
    for u in units:
        if u["id"] == carry_id:
            return u["star"], sorted(i for i in u["items"] if kinds.get(i) in KEPT_ITEM_KINDS)
    return 0, []


def core_items_by_comp(rows: list[dict]) -> dict[str, list[dict]]:
    """Most common carry items per comp: share of that comp's boards carrying the item."""
    per_comp: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        per_comp[r["comp"]].append(r)
    out: dict[str, list[dict]] = {}
    for comp, rs in per_comp.items():
        counts: dict[str, int] = defaultdict(int)
        for r in rs:
            for it in set(r["carry_items"]):
                counts[it] += 1
        ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
        out[comp] = [
            {"item": it, "n": c, "share": c / len(rs)}
            for it, c in ranked
            if c >= MIN_CORE_N and c / len(rs) >= MIN_CORE_SHARE
        ][: CORE_ITEM_COUNT + 2]
    return out


def prepare(df: pl.DataFrame, comp_carry: dict[str, str], item_kinds: dict[str, str]) -> list[dict]:
    rows = []
    for r in df.iter_rows(named=True):
        comp = r["comp"]
        star, items = carry_info(r["units"], comp_carry[comp], item_kinds) if comp != OTHER else (0, [])
        rows.append(
            {
                "match_id": r["match_id"],
                "comp": comp,
                "style": r["style"],
                "level": r["level"],
                "placement": r["placement"],
                "top4": int(r["placement"] <= 4),
                "win": int(r["placement"] == 1),
                "carry_star": star,
                "carry_items": items,
            }
        )
    return rows


# ---------- cells ----------

class Cell:
    __slots__ = ("n", "top4", "win", "place")

    def __init__(self) -> None:
        self.n = self.top4 = self.win = self.place = 0

    def add(self, r: dict) -> None:
        self.n += 1
        self.top4 += r["top4"]
        self.win += r["win"]
        self.place += r["placement"]


def group(rows: list[dict], key) -> dict:
    cells: dict = defaultdict(Cell)
    for r in rows:
        cells[key(r)].add(r)
    return cells


class Prior:
    """Parent rates and shrinkage strengths for one table family."""

    def __init__(self, cells: dict, parent_of, parent_vals: dict, sigma2: float) -> None:
        pt = [(c.top4, c.n, parent_of(k)["top4"]) for k, c in cells.items()]
        pw = [(c.win, c.n, parent_of(k)["win"]) for k, c in cells.items()]
        pp = [(c.place, c.n, parent_of(k)["place"]) for k, c in cells.items()]
        self.m_top4 = estimate_m_binary(pt)
        self.m_win = estimate_m_binary(pw)
        self.m_place = estimate_m_mean(pp, sigma2)
        self.parent_of = parent_of

    def render(self, k, c: Cell) -> dict:
        par = self.parent_of(k)
        return {
            "n": c.n,
            "top4": round(c.top4 / c.n, 4),
            "top4_shrunk": round(shrink(c.top4, c.n, par["top4"], self.m_top4), 4),
            "win_shrunk": round(shrink(c.win, c.n, par["win"], self.m_win), 4),
            "avg_place": round(c.place / c.n, 3),
            "avg_place_shrunk": round(shrink(c.place, c.n, par["place"], self.m_place), 3),
        }

    def strengths(self) -> dict:
        return {"top4": round(self.m_top4, 1), "win": round(self.m_win, 1), "place": round(self.m_place, 1)}


def rates(c: Cell) -> dict:
    return {"top4": c.top4 / c.n, "win": c.win / c.n, "place": c.place / c.n}


def build_tables(rows: list[dict], metatft: dict[str, dict] | None = None) -> dict:
    total = Cell()
    for r in rows:
        total.add(r)
    overall = rates(total)
    mean_p = overall["place"]
    sigma2 = sum((r["placement"] - mean_p) ** 2 for r in rows) / max(1, len(rows) - 1)

    # comp table, parent = overall
    comp_cells = group(rows, lambda r: r["comp"])
    comp_prior = Prior(comp_cells, lambda k: overall, {}, sigma2)
    comps = {}
    for k, c in comp_cells.items():
        entry = comp_prior.render(k, c)
        if metatft and k in metatft:
            entry["metatft"] = metatft[k]
        comps[k] = entry
    comp_rates = {k: {"top4": comps[k]["top4_shrunk"], "win": comps[k]["win_shrunk"], "place": comps[k]["avg_place_shrunk"]} for k in comps}

    def child_table(keyf, parent_comp_of):
        cells = group([r for r in rows if r["comp"] != OTHER], keyf)
        pri = Prior(cells, lambda k: comp_rates[parent_comp_of(k)], {}, sigma2)
        out: dict = defaultdict(dict)
        for k, c in sorted(cells.items(), key=lambda kv: str(kv[0])):
            out[k[0]][str(k[1])] = pri.render(k, c)
        return dict(out), pri.strengths()

    comp_level, m_level = child_table(lambda r: (r["comp"], r["level"]), lambda k: k[0])
    comp_star, m_star = child_table(lambda r: (r["comp"], r["carry_star"]), lambda k: k[0])

    core = core_items_by_comp([r for r in rows if r["comp"] != OTHER])
    core_names = {k: [x["item"] for x in v[:CORE_ITEM_COUNT]] for k, v in core.items()}
    for r in rows:
        r["core_items"] = len(set(r["carry_items"]) & set(core_names.get(r["comp"], []))) if r["comp"] != OTHER else 0
    comp_core, m_core = child_table(lambda r: (r["comp"], r["core_items"]), lambda k: k[0])

    # per-item lift inside a comp
    items_out: dict[str, list] = {}
    for comp, lst in core.items():
        crs = [r for r in rows if r["comp"] == comp]
        base = comp_rates[comp]
        entries = []
        for x in lst:
            w, wo = Cell(), Cell()
            for r in crs:
                (w if x["item"] in r["carry_items"] else wo).add(r)
            if w.n and wo.n:
                entries.append(
                    {
                        "item": x["item"],
                        "share": round(x["share"], 4),
                        "n_with": w.n,
                        "n_without": wo.n,
                        "top4_with": round(w.top4 / w.n, 4),
                        "top4_without": round(wo.top4 / wo.n, 4),
                        "top4_with_shrunk": round(shrink(w.top4, w.n, base["top4"], m_core["top4"]), 4),
                        "top4_without_shrunk": round(shrink(wo.top4, wo.n, base["top4"], m_core["top4"]), 4),
                    }
                )
        items_out[comp] = entries

    style_cells = group(rows, lambda r: r["style"])
    style_prior = Prior(style_cells, lambda k: overall, {}, sigma2)
    styles = {k: style_prior.render(k, c) for k, c in style_cells.items()}

    reconciled = {}
    if metatft:
        for oc in ("top4", "win"):
            counts = {k: (getattr(c, oc), c.n) for k, c in comp_cells.items() if k != OTHER}
            meta_x = {k: v[oc] for k, v in metatft.items() if oc in v}
            fit = reconcile.fit(counts, meta_x)
            reconciled[oc] = {k: v for k, v in fit.items() if k != "comps"}
            for comp, entry in fit["comps"].items():
                comps[comp].setdefault("reconciled", {})[oc] = entry

    return {
        "reconciliation": reconciled,
        "overall": {"n": total.n, **{k: round(v, 4) for k, v in overall.items()}},
        "prior_strength": {"comp": comp_prior.strengths(), "comp_level": m_level, "comp_carry_star": m_star, "comp_core_items": m_core, "style": style_prior.strengths()},
        "comps": comps,
        "comp_level": comp_level,
        "comp_carry_star": comp_star,
        "comp_core_item_count": comp_core,
        "core_items": core_names,
        "core_item_stats": items_out,
        "style": styles,
        "augments": {"status": "unavailable", "reason": "Riot Set 19 match data has no augment field; use MetaTFT or rules."},
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--in", dest="inp", type=Path, default=ROOT / "data/processed/labeled.parquet")
    ap.add_argument("--static", type=Path, default=ROOT / "data/static/set19.json")
    ap.add_argument("--meta", type=Path, default=ROOT / "data/metatft/comp_paths.json")
    ap.add_argument("--out", type=Path, default=ROOT / "data/processed/tables.json")
    ap.add_argument("--rows-out", type=Path, default=ROOT / "data/processed/rows.parquet")
    a = ap.parse_args()
    from .label_comps import load_comps

    static = json.loads(a.static.read_text())
    kinds = {i["id"]: i["kind"] for i in static["items"]}
    comps = load_comps(a.meta, a.static)
    comp_carry = {c.id: c.carry for c in comps}
    meta = json.loads(a.meta.read_text())
    mt = {c["id"]: {"top4": c["stats"]["top4"], "win": c["stats"]["win"], "avg_place": c["stats"]["avg_place"]} for c in meta["comps"]}
    df = pl.read_parquet(a.inp)
    rows = prepare(df, comp_carry, kinds)
    tables = build_tables(rows, mt)
    tables["meta"] = {"patch": meta["patch"], "matches": df["match_id"].n_unique(), "participants": df.height}
    a.out.write_text(json.dumps(tables, indent=1, ensure_ascii=False) + "\n")
    pl.DataFrame(
        [{k: v for k, v in r.items()} for r in rows],
        schema_overrides={"carry_items": pl.List(pl.String)},
    ).write_parquet(a.rows_out)
    print(f"tables -> {a.out}")
    print(json.dumps({"overall": tables["overall"], "prior_strength": tables["prior_strength"]}, indent=1))


if __name__ == "__main__":
    main()
