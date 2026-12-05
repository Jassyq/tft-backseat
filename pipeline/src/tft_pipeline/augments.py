"""Match MetaTFT's augment tier list to the Set 19 augment ids.

Input:  data/metatft/augment_tiers.json (names and S-D tiers, transcribed from the public page)
        data/static/set19.json          (augment ids, names, rarity)
Output: data/processed/augment_tiers.json (id -> tier, plus everything that did not match)

MetaTFT's list is an expert opinion, not match statistics, and its rows carry only a name. Names
repeat (the three rarities of "Blind Box"), so a name is matched only when it identifies one tier:
if the rows sharing a name disagree on tier and several augments share that name, none of them gets
a tier and they are listed as ambiguous instead of guessed.
"""

from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
TIERS = ("S", "A", "B", "C", "D")


def augment_id(a: dict) -> str:
    """The app's id for an augment. A few have no Riot id in the static snapshot; they are keyed by name."""
    return a.get("id") or f"name:{a['name']}"


def _norm(name: str) -> str:
    return re.sub(r"[^a-z0-9+]", "", name.lower())


def match(rows: list[dict], augments: list[dict]) -> dict:
    augments = [{**a, "id": augment_id(a)} for a in augments]
    exact: dict[str, list[str]] = defaultdict(list)
    folded: dict[str, list[str]] = defaultdict(list)
    for r in rows:
        exact[r["name"]].append(r["tier"])
        folded[_norm(r["name"])].append(r["tier"])
    same_name = defaultdict(int)
    for a in augments:
        same_name[a["name"]] += 1
    folded_static = defaultdict(int)
    for a in augments:
        folded_static[_norm(a["name"])] += 1

    by_id: dict[str, dict] = {}
    ambiguous: list[dict] = []
    untiered: list[str] = []
    used_rows: set[str] = set()
    for a in augments:
        name = a["name"]
        cands = exact.get(name)
        how = "name"
        if not cands:
            f = folded.get(_norm(name))
            # Case or punctuation differences only count when it is one row for one augment.
            if f and len(f) == 1 and folded_static[_norm(name)] == 1:
                cands, how = f, "name, ignoring case"
        if not cands:
            untiered.append(a["id"])
            continue
        used_rows.add(_norm(name))
        if len(set(cands)) == 1:
            by_id[a["id"]] = {"tier": cands[0], "matched_by": how}
        elif same_name[name] == len(cands):
            ambiguous.append({"id": a["id"], "name": name, "tiers_on_page": sorted(cands)})
        else:
            untiered.append(a["id"])
    unmatched = sorted({r["name"] for r in rows if _norm(r["name"]) not in used_rows})
    return {"by_id": by_id, "ambiguous": ambiguous, "untiered_static": untiered, "unmatched_metatft": unmatched}


def build(raw: dict, static: dict) -> dict:
    rows = raw["rows"]
    bad = [r for r in rows if r["tier"] not in TIERS]
    if bad:
        raise ValueError(f"unknown tiers: {bad[:3]}")
    res = match(rows, static["augments"])
    return {
        "source": raw["source"],
        "credit": raw["credit"],
        "kind": raw["kind"],
        "collected": raw["collected"],
        "rows": len(rows),
        "matched": len(res["by_id"]),
        **res,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--raw", type=Path, default=ROOT / "data/metatft/augment_tiers.json")
    ap.add_argument("--static", type=Path, default=ROOT / "data/static/set19.json")
    ap.add_argument("--out", type=Path, default=ROOT / "data/processed/augment_tiers.json")
    a = ap.parse_args()
    out = build(json.loads(a.raw.read_text()), json.loads(a.static.read_text()))
    a.out.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    print(f"{out['rows']} rows, {out['matched']} augments tiered, {len(out['ambiguous'])} ambiguous, "
          f"{len(out['unmatched_metatft'])} MetaTFT names not in the static data, "
          f"{len(out['untiered_static'])} static augments with no tier -> {a.out}")


if __name__ == "__main__":
    main()
