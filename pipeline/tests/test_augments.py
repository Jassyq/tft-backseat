import json
from pathlib import Path

import pytest

from tft_pipeline import augments

ROOT = Path(__file__).resolve().parents[2]
STATIC = json.loads((ROOT / "data/static/set19.json").read_text())
RAW = json.loads((ROOT / "data/metatft/augment_tiers.json").read_text())
OUT = json.loads((ROOT / "data/processed/augment_tiers.json").read_text())


def aug(name, tier="gold", id_=None):
    return {"id": id_ or name, "name": name, "tier": tier}


def test_unique_names_get_their_tier():
    res = augments.match([{"name": "Rolling For Days", "tier": "S"}], [aug("Rolling For Days")])
    assert res["by_id"]["Rolling For Days"]["tier"] == "S"


def test_repeated_name_with_one_tier_is_assigned_to_all():
    rows = [{"name": "Blind Box II", "tier": "A"}] * 2
    res = augments.match(rows, [aug("Blind Box II", id_="a"), aug("Blind Box II", id_="b")])
    assert {k: v["tier"] for k, v in res["by_id"].items()} == {"a": "A", "b": "A"}


def test_repeated_name_with_conflicting_tiers_is_ambiguous_not_guessed():
    rows = [{"name": "Blind Box", "tier": t} for t in "BCC"]
    res = augments.match(rows, [aug("Blind Box", id_=str(i)) for i in range(3)])
    assert res["by_id"] == {}
    assert len(res["ambiguous"]) == 3


def test_case_matters_when_names_differ_only_in_case():
    rows = [{"name": "TONS of Stats!", "tier": "A"}, {"name": "Tons of Stats!", "tier": "B"}]
    res = augments.match(rows, [aug("TONS of Stats!", id_="pris"), aug("Tons of Stats!", id_="gold")])
    assert res["by_id"]["pris"]["tier"] == "A" and res["by_id"]["gold"]["tier"] == "B"


def test_unknown_tier_is_rejected():
    with pytest.raises(ValueError):
        augments.build({"source": "", "credit": "", "kind": "", "collected": "", "rows": [{"name": "x", "tier": "Z"}]}, {"augments": []})


def test_committed_output_matches_a_fresh_build():
    fresh = augments.build(RAW, STATIC)
    assert fresh == OUT


def test_every_tiered_id_exists_and_unmatched_names_are_reported():
    ids = {augments.augment_id(a) for a in STATIC["augments"]}
    assert set(OUT["by_id"]) <= ids
    assert OUT["matched"] == len(OUT["by_id"])
    assert all(v["tier"] in augments.TIERS for v in OUT["by_id"].values())
    # Nothing the page lists is silently dropped.
    names = {r["name"] for r in RAW["rows"]}
    matched_names = {a["name"] for a in STATIC["augments"] if augments.augment_id(a) in OUT["by_id"] or augments.augment_id(a) in {x["id"] for x in OUT["ambiguous"]}}
    assert names <= matched_names | set(OUT["unmatched_metatft"])
