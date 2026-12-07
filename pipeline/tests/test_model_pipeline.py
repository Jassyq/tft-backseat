"""Tests for features, comp labelling, tables and the trainer, on small hand-checked inputs."""

import json
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from tft_pipeline import export, features, label_comps, tables, train

DATA = Path(__file__).resolve().parents[2] / "data"


# ---------- features ----------

ITEMS = {
    "DA_Sword": {"id": "DA_Sword", "kind": "completed", "recipe": ["DA_Component_Bow", "DA_Component_Rod"]},
    "DA_Emblem": {"id": "DA_Emblem", "kind": "emblem", "recipe": None},
}


def test_decompose_items_splits_completed_and_keeps_the_rest():
    out = features.decompose_items(["DA_Sword", "DA_Emblem", "DA_Mystery"], ITEMS)
    assert out == ["DA_Component_Bow", "DA_Component_Rod", "DA_Emblem", "DA_Mystery"]


def _match(set_no=19, queue=1100):
    return {
        "metadata": {"match_id": "NA1_1"},
        "info": {
            "tft_set_number": set_no,
            "queue_id": queue,
            "game_datetime": 5,
            "participants": [
                {
                    "puuid": "secret",
                    "placement": 3,
                    "level": 8,
                    "gold_left": 1,
                    "last_round": 30,
                    "units": [{"character_id": "DA_A", "tier": 2, "itemNames": ["DA_Sword"]}],
                    "traits": [{"name": "T1", "num_units": 2, "tier_current": 1, "tier_total": 3}, {"name": "T2", "num_units": 1, "tier_current": 0, "tier_total": 3}],
                }
            ],
        },
    }


def test_parse_match_builds_a_row_without_player_identifiers():
    rows = features.parse_match(_match(), "na1", ITEMS, {"DA_A": 4})
    assert len(rows) == 1
    r = rows[0]
    assert r["placement"] == 3 and r["units"][0]["cost"] == 4 and r["units"][0]["star"] == 2
    assert [t["id"] for t in r["traits"]] == ["T1"]  # inactive trait dropped
    assert r["components"] == ["DA_Component_Bow", "DA_Component_Rod"]
    assert "puuid" not in r and "secret" not in json.dumps(r)


@pytest.mark.parametrize("kw", [{"set_no": 18}, {"queue": 1090}])
def test_parse_match_rejects_other_sets_and_queues(kw):
    assert features.parse_match(_match(**kw), "na1", ITEMS, {}) == []


# ---------- comp labelling ----------

COMP = label_comps.Comp("c1", "Test Jhin", "A", frozenset({"A", "B"}), "Fast 8")
COST = {"A": 4, "B": 2, "C": 1}


def test_weighted_jaccard_hand_checked():
    # carry A weighs 4 + 2 = 6, B 2, C 1: intersection 6, union 9
    assert label_comps.weighted_jaccard({"A", "C"}, COMP, COST) == pytest.approx(6 / 9)


def test_board_without_the_carry_is_other():
    assert label_comps.label_board({"B", "C"}, [COMP], COST, 0.1) == (label_comps.OTHER, 0.0, 0.0)


def test_threshold_decides_the_label():
    assert label_comps.label_board({"A", "C"}, [COMP], COST, 0.6)[0] == "c1"
    assert label_comps.label_board({"A", "C"}, [COMP], COST, 0.7)[0] == label_comps.OTHER


def test_board_style():
    assert label_comps.board_style(7, [{"star": 3, "cost": 2}]) == "reroll"
    assert label_comps.board_style(9, [{"star": 2, "cost": 4}]) == "high_level"
    assert label_comps.board_style(8, [{"star": 2, "cost": 4}]) == "standard"
    assert label_comps.board_style(9, [{"star": 3, "cost": 4}]) == "high_level"  # 3-star 4-cost is not a reroll


def test_real_metatft_comps_load_with_carries_on_their_final_boards():
    comps = label_comps.load_comps(DATA / "metatft/comp_paths.json", DATA / "static/set19.json")
    assert len(comps) == 15
    assert all(c.carry in c.units for c in comps)


# ---------- empirical Bayes ----------

def test_shrink_is_a_weighted_average_of_the_cell_and_its_parent():
    assert tables.shrink(8, 10, 0.5, 10) == pytest.approx(0.65)
    assert tables.shrink(0, 0, 0.3, 10) == pytest.approx(0.3)  # no data: the parent


def test_m_is_large_when_cells_look_like_pure_noise():
    cells = [(50, 100, 0.5), (50, 100, 0.5)]
    assert tables.estimate_m_binary(cells) == tables.M_MAX


def test_m_is_small_when_cells_differ_far_more_than_noise():
    cells = [(100, 100, 0.5), (0, 100, 0.5)]
    assert tables.estimate_m_binary(cells) == tables.M_MIN


def test_mean_prior_strength_is_clamped():
    assert tables.estimate_m_mean([(450.0, 100, 4.5)], sigma2=5.25) == tables.M_MAX


def test_core_items_need_enough_boards_and_share():
    rows = [{"comp": "c", "carry_items": ["X"]} for _ in range(40)] + [{"comp": "c", "carry_items": ["Y"]} for _ in range(5)]
    got = tables.core_items_by_comp(rows)["c"]
    assert [g["item"] for g in got] == ["X"]  # Y is under both the count and share floors
    assert got[0]["share"] == pytest.approx(40 / 45)


def test_carry_info_keeps_only_real_items():
    units = [{"id": "A", "star": 2, "items": ["DA_Sword", "DA_Emblem", "DA_Junk"]}]
    kinds = {"DA_Sword": "completed", "DA_Emblem": "emblem"}
    assert tables.carry_info(units, "A", kinds) == (2, ["DA_Sword"])
    assert tables.carry_info(units, "Z", kinds) == (0, [])


def _rows(n=400, seed=0):
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        comp = "c1" if i % 2 else "other"
        place = int(rng.integers(1, 9))
        out.append(
            {"match_id": f"m{i // 8}", "comp": comp, "style": "standard", "level": 8, "placement": place,
             "top4": int(place <= 4), "win": int(place == 1), "carry_star": 2 if comp == "c1" else 0,
             "carry_items": [], "core_items": 0}
        )
    return out


def test_tables_overall_top4_is_half_when_every_place_appears_equally():
    rows = [{**r, "placement": (i % 8) + 1, "top4": int((i % 8) + 1 <= 4), "win": int(i % 8 == 0)} for i, r in enumerate(_rows(800))]
    t = tables.build_tables(rows)
    assert t["overall"]["top4"] == 0.5 and t["overall"]["win"] == 0.125 and t["overall"]["place"] == 4.5
    assert t["augments"]["status"] == "unavailable"
    for cell in t["comps"].values():
        assert cell["n"] > 0 and 0 <= cell["top4_shrunk"] <= 1


# ---------- training ----------

def test_holdout_is_by_match_and_about_a_fifth():
    ids = [f"NA1_{i}" for i in range(5000)]
    share = sum(train.is_test(i) for i in ids) / len(ids)
    assert 0.17 < share < 0.23
    assert all(train.is_test(i) == train.is_test(i) for i in ids[:10])


def test_featurize_marks_comp_stars_and_interactions():
    names = train.feature_names(["c1", "other"], "comp")
    X = train.featurize([{"comp": "c1", "carry_star": 2, "core_items": 2}], ["c1", "other"], "comp")
    col = {n: i for i, n in enumerate(names)}
    assert X[0, col["comp=c1"]] == 1 and X[0, col["comp=other"]] == 0
    assert X[0, col["carry_star2"]] == 1 and X[0, col["carry_star3"]] == 0
    assert X[0, col["core_items"]] == 2 and X[0, col["core_items*comp=c1"]] == 2
    assert X[0, col["carry_star2*comp=c1"]] == 1 and X[0, col["carry_star3*comp=c1"]] == 0
    assert "core_items*comp=other" not in names  # no core items for unlabelled boards
    assert "carry_star2*comp=other" not in names


def test_default_model_leaves_core_items_out():
    assert not any("core_items" in n for n in train.feature_names(["c1", "other"]))
    assert train.ITEM_MODE == "none"


def test_train_runs_and_exports_a_weight_per_feature():
    model, bt = train.train(_rows(), ["c1", "other"], "19.1b")
    n = len(model["features"])
    for k in ("top4", "win", "place"):
        assert len(model[k]["weights"]) == n
    assert bt["split"]["train_rows"] + bt["split"]["test_rows"] == 400
    assert "final level" in bt["caveat"].lower()
    mp = model["comp_mean_prediction"]
    assert set(mp) == {"top4", "win", "place"} and 0 < mp["top4"]["c1"] < 1 and 1 < mp["place"]["c1"] < 8
    m = train.comp_feature_means(_rows(), ["c1", "other"])
    assert m["c1"]["carry_star2"] == 1.0 and m["other"]["carry_star2"] == 0.0


# ---------- committed outputs ----------

@pytest.mark.parametrize("name", ["tables.json", "model.json", "backtest.json", "meta.json"])
def test_processed_outputs_exist_and_fit_the_app_budget(name):
    p = DATA / "processed" / name
    assert p.exists()
    assert sum((DATA / "processed" / f).stat().st_size for f in export.APP_FILES) < export.APP_BUDGET_BYTES
    json.loads(p.read_text())


def test_processed_tables_are_consistent_with_the_model():
    t = json.loads((DATA / "processed/tables.json").read_text())
    m = json.loads((DATA / "processed/model.json").read_text())
    assert t["overall"]["top4"] == 0.5
    assert set(m["comp_ids"]) == set(t["comps"])
    assert len(m["top4"]["weights"]) == len(m["features"])
    assert t["overall"]["n"] == t["meta"]["participants"]


# ---------- reconciling Riot and MetaTFT ----------

from tft_pipeline import reconcile, source_agreement  # noqa: E402


def _riot(rates, n=10000):
    return {f"c{i}": (round(r * n), n) for i, r in enumerate(rates)}


def test_spearman_is_one_for_same_order_and_minus_one_for_reversed():
    assert source_agreement.spearman([1, 2, 3, 4], [10, 20, 30, 40]) == 1.0
    assert source_agreement.spearman([1, 2, 3, 4], [4, 3, 2, 1]) == -1.0
    assert source_agreement.spearman([1, 2], [1, 2]) is None  # too few comps to say


def test_negative_slope_is_clamped_to_zero_so_metatft_adds_only_a_level():
    riot = _riot([0.40, 0.45, 0.50, 0.55, 0.60])
    meta = {f"c{i}": x for i, x in enumerate([0.60, 0.55, 0.50, 0.45, 0.40])}  # reversed order
    f = reconcile.fit(riot, meta)
    assert f["slope"] == 0.0 and f["slope_before_clamp"] < 0
    assert f["intercept"] == pytest.approx(0.50, abs=0.01)


def test_informative_metatft_gets_a_positive_slope_and_pulls_thin_comps():
    xs = [0.10, 0.12, 0.14, 0.16, 0.18, 0.20]
    riot = _riot([0.02 + 0.9 * x for x in xs])
    riot["c5"] = (round((0.02 + 0.9 * 0.20) * 20), 20)  # a thin comp
    meta = {f"c{i}": x for i, x in enumerate(xs)}
    f = reconcile.fit(riot, meta)
    assert f["slope"] == pytest.approx(0.9, abs=0.05)
    # the line fits perfectly, so the prior is trusted; the thin comp leans on it even more than a data-rich one
    assert f["comps"]["c5"]["weight_riot"] < f["comps"]["c0"]["weight_riot"]
    assert f["comps"]["c5"]["combined"] == pytest.approx(f["comps"]["c5"]["prior"], abs=0.005)


def test_a_comp_far_from_the_line_is_flagged_as_disagreeing():
    xs = [0.50 + 0.002 * i for i in range(12)]
    rates = [0.50 + 0.002 * i for i in range(12)]
    rates[3] = 0.35  # one comp the sources disagree about
    f = reconcile.fit(_riot(rates), {f"c{i}": x for i, x in enumerate(xs)})
    assert f["comps"]["c3"]["disagree"] is True
    assert sum(v["disagree"] for v in f["comps"].values()) == 1


def test_too_few_comps_is_reported_not_guessed():
    assert reconcile.fit(_riot([0.5, 0.6, 0.4]), {"c0": 0.5, "c1": 0.6, "c2": 0.4})["status"] == "too_few_comps"


def test_prediction_with_no_riot_data_is_the_metatft_prior():
    fitted = {"intercept": 0.1, "slope": 0.5, "tau": 0.02, "p0": 0.2}
    assert reconcile.predict_from(fitted, "x", 0, 0, 0.30) == pytest.approx(0.25)


def test_committed_agreement_report_has_both_outcomes_and_combined_is_no_worse_than_ignoring_the_comp():
    r = json.loads((DATA / "processed/source_agreement.json").read_text())
    for oc in ("top4", "win"):
        assert {"na_vs_kr_spearman", "metatft_vs_na_spearman"} <= set(r["agreement"][oc])
        assert r["heldout"][oc]["combined"] <= r["heldout"][oc]["grand_mean"]
    assert set(r["thin_data"]["win"]) == {"30", "100", "300", "1000"}


def test_committed_tables_carry_reconciled_rates_for_every_metatft_comp():
    t = json.loads((DATA / "processed/tables.json").read_text())
    assert set(t["reconciliation"]) == {"top4", "win"}
    labelled = [k for k in t["comps"] if k != "other"]
    assert len(labelled) == 15
    for k in labelled:
        for oc in ("top4", "win"):
            assert 0 <= t["comps"][k]["reconciled"][oc]["combined"] <= 1
