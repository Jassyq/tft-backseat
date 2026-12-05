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
