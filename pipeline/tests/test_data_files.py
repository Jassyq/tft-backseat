"""Sanity tests on the committed data files (they guard hand-edited or regenerated data)."""

import json
from collections import Counter
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "data"


def load(name):
    return json.loads((DATA / name).read_text())


def test_shop_odds_rows_sum_to_100_and_levels_are_complete():
    odds = load("constants.json")["shop_odds_pct"]["by_level"]
    assert sorted(map(int, odds)) == list(range(1, 12))
    for level, row in odds.items():
        assert sum(row["cost_1_to_5"]) == 100, level


def test_pool_unique_counts_match_snapshot_units():
    consts = load("constants.json")["pool"]
    units = load("static/set19.json")["units"]
    by_cost = Counter(str(u["cost"]) for u in units)
    assert dict(by_cost) == consts["unique_champions_by_cost_per_sources"]
    assert sum(by_cost.values()) == 94


def test_every_non_unique_trait_has_members_and_breakpoints():
    s = load("static/set19.json")
    unit_ids = {u["id"] for u in s["units"]}
    for t in s["traits"]:
        assert set(t["members"]) <= unit_ids, t["name"]
        if t["type"] != "unique" and t["name"] != "Mystical Instrument":
            assert t["breakpoints"], t["name"]
            assert t["breakpoints"] == sorted(t["breakpoints"]), t["name"]


def test_validation_report_has_no_open_problems():
    assert load("static/set19_validation.json")["problems"] == []


def test_unit_traits_refer_to_known_traits():
    s = load("static/set19.json")
    trait_ids = {t["id"] for t in s["traits"]}
    for u in s["units"]:
        assert set(u["traits"]) <= trait_ids, u["id"]


def test_metatft_boards_match_levels_and_known_units():
    names = {u["name"] for u in load("static/set19.json")["units"]} | {"Seraphine (Superstar)"}
    for comp in load("metatft/comp_paths.json")["comps"]:
        for lvl, board in comp["early_boards"].items():
            assert len(board["units"]) == int(lvl), comp["name"]
            assert set(board["units"]) <= names, comp["name"]


def _resolve(root, path):
    """Resolve 'a.b.c[3]' against nested dicts/lists; raises KeyError/IndexError when absent."""
    import re

    node = root
    for part in path.split("."):
        m = re.fullmatch(r"([^\[\]]+)(?:\[(\d+)\])?", part)
        node = node[m.group(1)]
        if m.group(2) is not None:
            node = node[int(m.group(2))]
    return node


def _walk(x):
    if isinstance(x, dict):
        yield x
        for v in x.values():
            yield from _walk(v)
    elif isinstance(x, list):
        for v in x:
            yield from _walk(v)


def test_rules_have_required_fields_and_resolvable_references():
    import yaml

    rules_doc = yaml.safe_load((DATA / "rules.yaml").read_text())
    consts = load("constants.json")
    ids = [r["id"] for r in rules_doc["rules"]]
    assert len(ids) == len(set(ids))
    for r in rules_doc["rules"]:
        assert {"id", "when", "then", "why", "source", "status"} <= set(r), r["id"]
        assert r["status"]["kind"] in {"fact", "derived", "guideline"}, r["id"]
        assert isinstance(r["status"]["verified"], bool), r["id"]
        for s in r["source"]:
            if s.startswith("constants."):
                _resolve({"constants": consts}, s)
            else:
                assert s in rules_doc["sources"], (r["id"], s)
        for node in _walk(r["then"]):
            ref = node.get("from")
            if isinstance(ref, str) and ref.startswith("constants."):
                _resolve({"constants": consts}, ref)


def test_fast8_break_even_ratio_matches_constants():
    """The 1.5x rule is p8 / (p8 - p7) for 4-costs; guard it against odds edits."""
    odds = load("constants.json")["shop_odds_pct"]["by_level"]
    p7, p8 = odds["7"]["cost_1_to_5"][3], odds["8"]["cost_1_to_5"][3]
    assert p8 / (p8 - p7) == 1.5
