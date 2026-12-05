from tft_pipeline.static_enrich import _BP, parse_index, parse_trait_page


def page(*lines: str) -> str:
    body = "".join(f"<div>{x}</div>" for x in lines)
    return f"<html><body><div>Return to Set 19 Traits</div>{body}<div>Leave a Reply</div></body></html>"


def test_breakpoint_tokens_both_formats():
    assert _BP.fullmatch("(3").group(1) == "3"
    assert _BP.fullmatch("(2)").group(1) == "2"
    assert _BP.fullmatch("5)").group(2) == "5"
    assert _BP.fullmatch("12%") is None
    assert _BP.fullmatch("5") is None


def test_parse_trait_page_split_paren_format_and_quest_prismatic():
    p = page(
        "K/DA", "K/DA", "Songs.",
        "(3", ")", "POP/STARS: cheaper.",
        "(15", ")", "FIRESTARTER: damage.",
        "Quest obtained",
        "(21", ")", "GIRLS: 4-star.",
        "Champions",
    )
    r = parse_trait_page(p)
    assert r["desc"] == "Songs."
    assert [(e["min_units"], e["prismatic"]) for e in r["effects"]] == [(3, False), (15, False), (21, True)]
    assert r["effects"][0]["text"] == "POP/STARS: cheaper."


def test_parse_trait_page_same_units_prismatic_variant():
    p = page(
        "Pentakill", "Pentakill", "Members gain AD.",
        "(3)", "15%", ", 2 enemies",
        "(7)", "Quest not completed", "35%",
        "Quest completed", "(7)", "MOSH PIT",
        "Champions",
    )
    eff = parse_trait_page(p)["effects"]
    assert [(e["min_units"], e["prismatic"]) for e in eff] == [(3, False), (7, False), (7, True)]
    assert eff[0]["text"] == "15%, 2 enemies"


def test_parse_trait_page_no_breakpoints_for_unique():
    r = parse_trait_page(page("8-Bit", "8-Bit", "Keep score.", "Current Score: 0", "Champions"))
    assert r["effects"] == [] and r["desc"].startswith("Keep score.")


def test_parse_index_reads_embedded_json():
    html = '<script>{"placeholder":"x","entries":[{"id":"/a/b","name":"A","facets":{},"terms":[]}]}</script>'
    assert parse_index(html)[0]["name"] == "A"


def _img(group, full):
    return {"full": full, "icon": full, "group": group}


def _fixture():
    dd = {
        "champion": {"version": "16.23.1", "data": {
            "a": {"id": "DA_Zed19", "name": "Zed", "cost": 2, "image": _img("tft-champion", "z.png")},
            "b": {"id": "DA_Kai19", "name": "Kai", "cost": 1, "image": _img("tft-champion", "k.png")}}},
        "trait": {"data": {
            "a": {"id": "DA_Shadow19", "name": "Shadow", "image": _img("tft-trait", "s.png")},
            "b": {"id": "DA_Kai19_Unique", "name": "Kai Unique", "image": _img("tft-trait", "k.png")}}},
        "item": {"data": {
            "a": {"id": "DA_Component_Bow", "name": "Recurve Bow", "image": _img("tft-item", "b.png")},
            "b": {"id": "DA_GS", "name": "Giant Slayer", "image": _img("tft-item", "g.png")}}},
        "augments": {"data": {"a": {"id": "DA_19_Rich", "name": "Rich", "description": "d", "image": _img("tft-augment", "r.png")}}},
    }
    flow = {
        "champions": [
            {"id": "/champions/set19/zed", "name": "Zed", "facets": {"cost": ["2"]}, "terms": ["trait:DA_Shadow19", "flag:carry"]},
            {"id": "/champions/set19/kai", "name": "Kai", "facets": {"cost": ["1"]}, "terms": ["trait:DA_Kai19_Unique", "flag:unlock"]}],
        "traits": [
            {"id": "/traits/set19/shadow", "name": "Shadow", "facets": {"type": ["origins"]}, "terms": ["champ:DA_Zed19"]},
            {"id": "/traits/set19/kai-unique", "name": "Kai Unique", "facets": {"type": ["unique"]}, "terms": ["champ:DA_Kai19"]}],
        "items": [
            {"id": "/items/set19/gs", "name": "Giant Slayer", "facets": {"category": ["Craftable"]}, "terms": ["from:DA_Component_Bow"]}],
        "augments": [{"id": "/augments/set19/rich", "name": "Rich", "facets": {"category": ["Gold"], "stage": ["3-2"], "tag": ["Econ"]}, "terms": []}],
        "trait_pages": {
            "shadow": page("Shadow", "Shadow", "Dark.", "(2)", "10%", "(4)", "20%", "Champions"),
            "kai-unique": page("Kai Unique", "Kai Unique", "Solo.", "Champions"),
        },
    }
    return dd, flow


def test_build_merges_and_cross_checks_against_riot():
    from tft_pipeline.static_enrich import build

    dd, flow = _fixture()
    obs = {
        "DA_Shadow19": {"tier_total": {2}, "min_units": {1: 2, 2: 4}, "n": 9},
        "DA_Kai19_Unique": {"tier_total": {1}, "min_units": {1: 1}, "n": 3},
    }
    seen = {"units": {"DA_Zed19", "DA_Kai19"}, "items": {"DA_GS"}}
    snap, rep = build(dd, flow, None, obs, seen)
    assert rep["problems"] == []
    shadow = next(t for t in snap["traits"] if t["name"] == "Shadow")
    assert shadow["breakpoints"] == [2, 4] and shadow["members"] == ["DA_Zed19"]
    assert shadow["checked_against_riot"] == "agree"
    unique = next(t for t in snap["traits"] if t["type"] == "unique")
    assert unique["breakpoints"] == [1]
    gs = snap["items"][0]
    assert gs["recipe"] == ["DA_Component_Bow", "DA_Component_Bow"]  # single from: means X + X
    assert snap["augments"][0]["tier"] == "gold" and snap["augments"][0]["desc"] == "d"


def test_build_reports_breakpoint_disagreement_with_riot():
    from tft_pipeline.static_enrich import build

    dd, flow = _fixture()
    obs = {"DA_Shadow19": {"tier_total": {2}, "min_units": {1: 2, 2: 5}, "n": 9}}
    _, rep = build(dd, flow, None, obs, None)
    assert any("Shadow" in p for p in rep["problems"])


def test_build_flags_ids_seen_on_riot_boards_but_missing():
    from tft_pipeline.static_enrich import build

    dd, flow = _fixture()
    _, rep = build(dd, flow, None, None, {"units": {"DA_Zed19", "DA_Ghost19"}, "items": set()})
    assert any("DA_Ghost19" in p for p in rep["problems"])


def test_second_source_tiers_handles_slash_names():
    from tft_pipeline.static_enrich import second_source_tiers

    lines = ["x", "3", "4 Time", "Silver", "Rich", "Gold", "Rich", "Prismatic"]
    got = second_source_tiers(lines, ["3/4 Time", "Rich", "Missing"])
    assert got == {"3/4 Time": ["Silver"], "Rich": ["Gold", "Prismatic"]}


def test_parse_augment_page_description():
    from tft_pipeline.static_enrich import parse_augment_page

    p = (
        "<div>Return to Set 19 Augments</div><div>Crit Rune</div><div>Crit Rune</div><div>Offered on:</div>"
        "<div>2-1</div><div>3-2</div><div>Econ</div><div>Gain 8 gold.</div><div>Your team gains 1% crit.</div>"
        "<div>Other Versions</div>"
    )
    assert parse_augment_page(p)["desc"] == "Gain 8 gold. Your team gains 1% crit."
