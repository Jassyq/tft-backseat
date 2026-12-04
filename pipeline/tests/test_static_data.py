import pytest

from tft_pipeline.static_data import SetNotFound, extract, icon_url

RAW = {
    "items": [
        {"apiName": "TFT_Item_BFSword", "name": "B.F. Sword", "composition": [], "icon": "assets/a/bf.tex", "isAugment": False},
        {"apiName": "TFT_Item_RecurveBow", "name": "Recurve Bow", "composition": [], "icon": "assets/a/bow.tex", "isAugment": False},
        {"apiName": "TFT_Item_Spatula", "name": "Spatula", "composition": [], "icon": "assets/a/sp.tex", "isAugment": False},
        {"apiName": "TFT_Item_MadredsBloodrazor", "name": "Giant Slayer", "composition": ["TFT_Item_BFSword", "TFT_Item_RecurveBow"], "icon": "assets/a/gs.tex", "isAugment": False},
        {"apiName": "TFT99_Item_FooEmblem", "name": "Foo Emblem", "composition": ["TFT_Item_Spatula", "TFT_Item_BFSword"], "icon": "assets/a/e.tex", "isAugment": False},
        {"apiName": "TFT99_Augment_Rich-ii", "name": "Rich", "composition": [], "icon": "assets/augments/rich-ii.tex", "desc": "gold", "isAugment": True},
        {"apiName": "TFT99_Augment_NoTier", "name": "NoTier", "composition": [], "icon": "assets/augments/notier.tex", "desc": "x", "isAugment": True},
        {"apiName": "TFT10_Augment_Old", "name": "Old", "composition": [], "icon": "assets/augments/old-i.tex", "desc": "x", "isAugment": True},
    ],
    "setData": [
        {
            "mutator": "TFTSet99",
            "name": "Test",
            "number": 99,
            "champions": [
                {"apiName": "TFT99_Zed", "name": "Zed", "cost": 2, "traits": ["Shadow"], "squareIcon": "assets/c/zed.TEX"},
                {"apiName": "TFT_Dummy", "name": "Dummy", "cost": 1, "traits": []},
            ],
            "traits": [
                {"apiName": "TFT99_Shadow", "name": "Shadow", "icon": "assets/t/s.tex", "effects": [{"minUnits": 2, "maxUnits": 3, "style": 1}, {"minUnits": 4, "maxUnits": 25000, "style": 3}]}
            ],
            "items": ["TFT_Item_BFSword", "TFT_Item_RecurveBow", "TFT_Item_Spatula", "TFT_Item_MadredsBloodrazor", "TFT99_Item_FooEmblem"],
            "augments": ["TFT99_Augment_Rich-ii", "TFT99_Augment_NoTier", "TFT10_Augment_Old"],
        }
    ],
}


def test_extract_units_drops_non_set_units():
    snap = extract(RAW, 99)
    assert [u["id"] for u in snap["units"]] == ["TFT99_Zed"]
    assert snap["units"][0]["icon"].endswith("/assets/c/zed.png")


def test_extract_traits_keep_raw_breakpoints():
    snap = extract(RAW, 99)
    assert snap["traits"][0]["breakpoints"][1] == {"min": 4, "max": 25000, "style": 3}


def test_items_are_classified_from_recipes():
    kinds = {i["id"]: i["kind"] for i in extract(RAW, 99)["items"]}
    assert kinds["TFT_Item_BFSword"] == "component"
    assert kinds["TFT_Item_MadredsBloodrazor"] == "completed"
    assert kinds["TFT99_Item_FooEmblem"] == "emblem"
    recipes = {i["id"]: i["recipe"] for i in extract(RAW, 99)["items"]}
    assert recipes["TFT_Item_MadredsBloodrazor"] == ["TFT_Item_BFSword", "TFT_Item_RecurveBow"]


def test_augments_filtered_and_tiered():
    augs = {a["id"]: a["tier"] for a in extract(RAW, 99)["augments"]}
    assert augs == {"TFT99_Augment_Rich-ii": "gold", "TFT99_Augment_NoTier": None}


def test_missing_set_names_available_sets():
    with pytest.raises(SetNotFound) as e:
        extract(RAW, 19)
    assert "TFTSet99" in str(e.value)


def test_icon_url_none():
    assert icon_url(None) is None
