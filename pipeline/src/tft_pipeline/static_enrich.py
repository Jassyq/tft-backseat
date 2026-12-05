"""Build the full Set 19 static snapshot: Data Dragon ids + TFT Flow detail + Riot cross-checks.

Why: Community Dragon has no Set 19 yet and Data Dragon lacks trait membership/breakpoints,
item recipes and augment tiers. TFT Flow's public Set 19 pages have them. Nothing is trusted on
one source: every merge is cross-checked and the result is written to
data/static/set19_validation.json.

Cross-checks
  units       Data Dragon (id, name, cost) vs TFT Flow (name, cost): names and costs must agree.
  membership  TFT Flow champion pages vs TFT Flow trait pages (two independent views).
  breakpoints trait-page breakpoints vs what Riot match data shows (tier_total, and the lowest
              num_units seen at each tier_current).
  items       every item id seen on Riot boards must exist in our item list.
  recipes     TFT Flow `from:` component ids vs the older name-join from Community Dragon.
  augments    tiers from TFT Flow (cross-checked by hand against tftactics.gg, see notes).

Usage (from pipeline/):  uv run tft-enrich     # fetches slowly, caches HTML in data/raw/tftflow/
"""

from __future__ import annotations

import argparse
import html as htmllib
import json
import re
import sys
import time
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

import httpx

from .static_data import DDRAGON, OUT_DIR, REPO_ROOT, _dd_icon, fetch_ddragon

FLOW = "https://tftflow.com"
RAW_CACHE = REPO_ROOT / "data" / "raw" / "tftflow"
USER_AGENT = "tft-backseat-pipeline (student project; low volume, cached)"
THROTTLE_S = 1.5

INDEX_PAGES = {
    "champions": "/champions/set19",
    "traits": "/traits/set19",
    "augments": "/augments/set19",
    "items": "/items/set19",
}

ITEM_KIND = {
    "Craftable": "completed",
    "Component": "component",
    "Radiant": "radiant",
    "Artifact": "artifact",
    "Emblem": "emblem",
    "Consumables": "consumable",
    "Support": "support",
    "Ionic Spark": "ionic_spark",
    "Gu Feng": "gu_feng",
    "Bard": "bard",
    "Other": "other",
}


# ------------------------------------------------------------------- parsing


def _text_lines(page: str) -> list[str]:
    page = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", page, flags=re.S)
    text = htmllib.unescape(re.sub(r"<[^>]+>", "\n", page))
    return [x.strip() for x in text.split("\n") if x.strip()]


def parse_index(page: str) -> list[dict[str, Any]]:
    """TFT Flow embeds a search index (`{"placeholder":...,"entries":[...]}`) in each list page."""
    m = re.search(r'<script[^>]*>(\{"placeholder".*?)</script>', page, re.S)
    if not m:
        raise ValueError("no embedded index found (page layout changed?)")
    return json.loads(m.group(1))["entries"]


_BP = re.compile(r"\((\d+)\)?|(\d+)\)")


def parse_trait_page(page: str) -> dict[str, Any]:
    """Description plus breakpoint effects. A breakpoint is `prismatic` when it follows a
    'Quest completed' / 'Quest obtained' marker (quest-gated Prismatic tier)."""
    lines = _text_lines(page)
    i = lines.index("Return to Set 19 Traits")
    stops = ("Champions", "Breakpoints and Comps", "Recommended Comps", "Leave a Reply")
    j = min(lines.index(s, i) for s in stops if s in lines[i:])
    seg = lines[i + 1 : j]
    body = seg[2:] if len(seg) > 1 and seg[1] == seg[0] else seg[1:]
    desc: list[str] = []
    effects: list[dict[str, Any]] = []
    prismatic = False
    k = 0
    while k < len(body):
        tok = body[k]
        m = _BP.fullmatch(tok)
        if m:
            n = int(m.group(1) or m.group(2))
            k += 1
            if k < len(body) and body[k] == ")":
                k += 1
            txt: list[str] = []
            while k < len(body) and not _BP.fullmatch(body[k]) and not body[k].startswith("Quest "):
                txt.append(body[k])
                k += 1
            effects.append(
                {"min_units": n, "prismatic": prismatic, "text": " ".join(txt).replace(" , ", ", ")}
            )
            prismatic = False
        elif tok in ("Quest completed", "Quest obtained"):
            prismatic = True
            k += 1
        elif tok == "Quest not completed":
            prismatic = False
            k += 1
        else:
            if not effects:
                desc.append(tok)
            k += 1
    return {"desc": " ".join(desc), "effects": effects}


_STAGE = re.compile(r"\d-\d")
_AUG_TAGS = {"Econ", "Item", "Trait", "Emblem", "Combat"}


def parse_augment_page(page: str) -> dict[str, Any]:
    """Description text from a TFT Flow augment page (used when Data Dragon lacks the augment)."""
    lines = _text_lines(page)
    i = lines.index("Return to Set 19 Augments")
    stops = ("Result:", "Other Versions", "Recommended Comps", "Leave a Reply")
    j = min(lines.index(s, i) for s in stops if s in lines[i:])
    seg = lines[i + 1 : j]
    k = 0
    while k < len(seg) and (seg[k] == seg[0] or seg[k] == "Offered on:" or _STAGE.fullmatch(seg[k]) or seg[k] in _AUG_TAGS):
        k += 1
    return {"desc": " ".join(seg[k:])}


_TIERS = {"Silver", "Gold", "Prismatic"}


def second_source_tiers(lines: list[str], names: list[str]) -> dict[str, list[str]]:
    """From the tftactics.gg augment page text: tiers listed right after each augment name.
    Names containing '/' are rendered on two lines there, so they are matched as two lines."""
    found: dict[str, list[str]] = {}
    for name in names:
        parts = name.split("/")
        hits = []
        for k in range(len(lines) - len(parts)):
            if lines[k : k + len(parts)] == parts and lines[k + len(parts)] in _TIERS:
                hits.append(lines[k + len(parts)])
        if hits:
            found[name] = hits
    return found


# Pyramid Scheme hands opponents a weaker copy of itself ("Level 2".."Level 8"); these are never
# offered in an augment choice (TFT Flow page text: "give them a weaker copy of this augment").
_NOT_OFFERABLE = re.compile(r"Pyramid Scheme, Level \d+")


# ------------------------------------------------------------- Riot cross-check


def observed_traits(raw_dir: Path) -> dict[str, dict[str, Any]]:
    """From collected Riot matches: per trait id, the tier_total values seen and the lowest
    num_units seen at each tier_current >= 1."""
    out: dict[str, dict[str, Any]] = {}
    for f in raw_dir.glob("*/[A-Z]*.json"):
        match = json.loads(f.read_text())
        for p in match["info"]["participants"]:
            for t in p["traits"]:
                o = out.setdefault(t["name"], {"tier_total": set(), "min_units": {}, "n": 0})
                o["n"] += 1
                o["tier_total"].add(t["tier_total"])
                tc = t["tier_current"]
                if tc >= 1:
                    o["min_units"][tc] = min(o["min_units"].get(tc, 99), t["num_units"])
    return out


def observed_ids(raw_dir: Path) -> dict[str, set[str]]:
    units: set[str] = set()
    items: set[str] = set()
    for f in raw_dir.glob("*/[A-Z]*.json"):
        match = json.loads(f.read_text())
        for p in match["info"]["participants"]:
            for u in p["units"]:
                units.add(u["character_id"])
                items.update(u.get("itemNames", []))
    return {"units": units, "items": items}


# ------------------------------------------------------------------------ merge


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


def build(
    dd: dict[str, dict[str, Any]],
    flow: dict[str, Any],
    recipes_from: dict[str, Any] | None,
    observed: dict[str, dict[str, Any]] | None,
    seen: dict[str, set[str]] | None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """dd = {"champion","trait","item","augments"} raw Data Dragon files.
    flow = {"champions","traits","augments","items": index entries, "trait_pages": {slug: html}}.
    Returns (snapshot, validation_report)."""
    version = dd["champion"]["version"]
    report: dict[str, Any] = {"generated": date.today().isoformat(), "checks": {}, "problems": []}
    problems: list[str] = report["problems"]

    # --- traits: Data Dragon id <-> name
    trait_by_name = {t["name"]: t for t in dd["trait"]["data"].values()}

    # --- units
    flow_champs = flow["champions"]
    dd_units = [c for c in dd["champion"]["data"].values()]
    flow_by_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c in flow_champs:
        flow_by_name[c["name"]].append(c)
    units: list[dict[str, Any]] = []
    members_from_champs: dict[str, set[str]] = defaultdict(set)
    flow_unit_for_dd: dict[str, dict[str, Any]] = {}
    for u in dd_units:
        cands = flow_by_name.get(u["name"], [])
        if len(cands) > 1:
            cands = [c for c in cands if _norm(c["id"].rsplit("/", 1)[1]) in _norm(u["id"])]
        if len(cands) != 1:
            problems.append(f"unit {u['id']}: {len(cands)} TFT Flow matches")
            continue
        fc = cands[0]
        if str(u["cost"]) != fc["facets"]["cost"][0]:
            problems.append(f"unit {u['id']}: cost {u['cost']} vs {fc['facets']['cost'][0]}")
        flow_unit_for_dd[u["id"]] = fc
        tids = [x[6:] for x in fc["terms"] if x.startswith("trait:")]
        for t in tids:
            members_from_champs[t].add(u["id"])
        units.append(
            {
                "id": u["id"],
                "name": u["name"],
                "cost": u["cost"],
                "traits": tids,
                "unlockable": "flag:unlock" in fc["terms"],
                "comp_carry": "flag:carry" in fc["terms"],
                "icon": _dd_icon(version, u["image"], "icon"),
            }
        )
    units.sort(key=lambda u: (u["cost"], u["name"], u["id"]))
    report["checks"]["units"] = {
        "data_dragon": len(dd_units),
        "tft_flow": len(flow_champs),
        "matched_with_equal_cost": len(units),
    }

    # --- traits
    obs = observed or {}
    traits: list[dict[str, Any]] = []
    member_checks = {"agree": 0, "disagree": 0}
    bp_checks = {"agree": 0, "disagree": 0, "no_riot_data": 0}
    for e in flow["traits"]:
        name = e["name"]
        dt = trait_by_name.get(name)
        if not dt:
            problems.append(f"trait {name}: not in Data Dragon")
            continue
        tid = dt["id"]
        page = parse_trait_page(flow["trait_pages"][e["id"].rsplit("/", 1)[1]])
        # membership: champion pages vs trait page index
        a = members_from_champs.get(tid, set())
        b = {x[6:] for x in e["terms"] if x.startswith("champ:")}
        if a == b:
            member_checks["agree"] += 1
        else:
            member_checks["disagree"] += 1
            problems.append(f"trait {name}: membership differs {sorted(a ^ b)}")
        effects = page["effects"]
        normal = sorted({x["min_units"] for x in effects if not x["prismatic"]})
        prism = sorted({x["min_units"] for x in effects if x["prismatic"]})
        o = obs.get(tid)
        status = "no_riot_data"
        if o and effects:
            totals_ok = o["tier_total"] == {len(effects)}
            # Riot tiers count prismatic variants too; compare the tiers Riot has actually shown.
            ordered = [x["min_units"] for x in effects]
            tiers_ok = all(
                tier - 1 < len(ordered) and ordered[tier - 1] == mu
                for tier, mu in o["min_units"].items()
            )
            status = "agree" if totals_ok and tiers_ok else "disagree"
            if status == "disagree":
                problems.append(
                    f"trait {name}: page {ordered} vs Riot tier_total {sorted(o['tier_total'])} "
                    f"min_units {dict(sorted(o['min_units'].items()))}"
                )
        elif o and not effects and o["tier_total"] == {1} and o["min_units"].get(1) == 1:
            normal, status = [1], "agree"  # unique trait: one tier at 1 unit, seen in Riot data
        bp_checks[status if status in bp_checks else "no_riot_data"] += 1
        traits.append(
            {
                "id": tid,
                "name": name,
                "type": e["facets"]["type"][0],
                "desc": page["desc"],
                "breakpoints": normal or None,
                "prismatic_breakpoints": prism,
                "effects": effects,
                "members": sorted(a),
                "checked_against_riot": status,
                "riot_n": o["n"] if o else 0,
                "icon": _dd_icon(version, dt["image"]),
            }
        )
    traits.sort(key=lambda t: t["name"])
    report["checks"]["trait_membership_champion_pages_vs_trait_pages"] = member_checks
    report["checks"]["trait_breakpoints_vs_riot_match_data"] = bp_checks

    # --- items
    di_by_name = {i["name"]: i for i in dd["item"]["data"].values()}
    cd_recipes: dict[str, list[str]] = {}
    if recipes_from:
        cd = {i["apiName"]: i for i in recipes_from.get("items", [])}
        for i in cd.values():
            comp = i.get("composition") or []
            if len(comp) == 2 and i.get("name"):
                cd_recipes[i["name"]] = sorted(cd[c]["name"] for c in comp if c in cd)
    dd_id_to_name = {i["id"]: i["name"] for i in dd["item"]["data"].values()}
    items: list[dict[str, Any]] = []
    recipe_cmp = {"agree": 0, "disagree": 0, "no_cdragon_recipe": 0}
    for e in flow["items"]:
        cat = e["facets"]["category"][0]
        di = di_by_name.get(e["name"])
        frm = [x[5:] for x in e["terms"] if x.startswith("from:")]
        if len(frm) == 1:  # TFT Flow lists a repeated component once ("from:X" for X + X)
            frm = frm * 2
        trait_t = next((x[6:] for x in e["terms"] if x.startswith("trait:")), None)
        item_id, id_source = (di["id"], "data_dragon") if di else (None, None)
        if not di and cat == "Emblem" and trait_t and seen and f"{trait_t}_Emblem" in seen["items"]:
            item_id, id_source = f"{trait_t}_Emblem", "riot_match_data"
        if frm and cat != "Emblem":  # emblem recipes change every set; Set 17 is no reference
            names = sorted(dd_id_to_name.get(x, x).lower() for x in frm)
            ref = cd_recipes.get(e["name"])
            if ref is None:
                recipe_cmp["no_cdragon_recipe"] += 1
            elif sorted(r.lower() for r in ref) == names:
                recipe_cmp["agree"] += 1
            else:
                recipe_cmp["disagree"] += 1
                problems.append(f"recipe {e['name']}: flow {names} vs cdragon {ref}")
        items.append(
            {
                "id": item_id,
                "id_source": id_source,
                "name": e["name"],
                "category": cat,
                "kind": ITEM_KIND.get(cat, "other"),
                "recipe": frm or None,
                "trait": trait_t,
                "icon": _dd_icon(version, di["image"]) if di else None,
            }
        )
    items.sort(key=lambda i: (i["kind"], i["name"]))
    report["checks"]["recipes_tft_flow_vs_community_dragon_set17_by_name"] = recipe_cmp
    item_ids = {i["id"] for i in items if i["id"]}
    report["checks"]["items"] = {
        "tft_flow": len(flow["items"]),
        "with_id": len(item_ids),
        "without_id": [i["name"] for i in items if not i["id"]],
    }

    # --- augments
    da_by_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for a in dd["augments"]["data"].values():
        da_by_name[a["name"]].append(a)
    augments: list[dict[str, Any]] = []
    no_dd: list[str] = []
    used: dict[str, int] = defaultdict(int)
    aug_pages = flow.get("augment_pages", {})
    second = second_source_tiers(flow["tftactics_lines"], [e["name"] for e in flow["augments"]]) if flow.get("tftactics_lines") else {}
    tier_cmp = {"agree": 0, "disagree": 0, "not_listed": 0}
    for e in flow["augments"]:
        cands = da_by_name.get(e["name"], [])
        pick = cands[used[e["name"]]] if used[e["name"]] < len(cands) else None
        used[e["name"]] += 1
        tier = e["facets"]["category"][0]
        desc, desc_source = (pick.get("description"), "data_dragon") if pick else (None, None)
        if not pick:
            no_dd.append(e["name"])
            slug = e["id"].rsplit("/", 1)[1]
            if slug in aug_pages:
                desc, desc_source = parse_augment_page(aug_pages[slug])["desc"], "tft_flow"
        st = second.get(e["name"])
        if st is None:
            tier_cmp["not_listed"] += 1
        elif tier in st:
            tier_cmp["agree"] += 1
        else:
            tier_cmp["disagree"] += 1
            problems.append(f"augment {e['name']}: tier {tier} vs tftactics {st}")
        augments.append(
            {
                "id": pick["id"] if pick else None,
                "name": e["name"],
                "tier": tier.lower(),
                "tier_confirmed_by_second_source": st is not None and tier in st,
                "stages": e["facets"]["stage"],
                "tags": [x.lower() for x in e["facets"]["tag"]],
                "desc": desc,
                "desc_source": desc_source,
                "offerable": not _NOT_OFFERABLE.fullmatch(e["name"]),
                "icon": _dd_icon(version, pick["image"]) if pick else None,
            }
        )
    augments.sort(key=lambda a: (a["tier"], a["name"]))
    report["checks"]["augments"] = {
        "tft_flow": len(flow["augments"]),
        "data_dragon": len(dd["augments"]["data"]),
        "tft_flow_without_data_dragon_id": no_dd,
        "without_description": [a["name"] for a in augments if not a["desc"]],
        "not_offerable": [a["name"] for a in augments if not a["offerable"]],
        "by_tier": {k: sum(1 for a in augments if a["tier"] == k) for k in ("silver", "gold", "prismatic")},
    }
    report["checks"]["augment_tiers_tft_flow_vs_tftactics_gg"] = tier_cmp
    report["checks"]["augment_tiers_not_listed_on_tftactics"] = [a["name"] for a in augments if not a["tier_confirmed_by_second_source"]]

    # --- Riot id coverage
    if seen:
        unit_ids = {u["id"] for u in units}
        trait_ids = {t["id"] for t in traits}
        miss_units = sorted(seen["units"] - unit_ids)
        miss_items = sorted(seen["items"] - item_ids)
        report["checks"]["riot_ids_missing_from_snapshot"] = {
            "units": miss_units,
            "items": miss_items,
            "traits": sorted(set(obs) - trait_ids),
        }
        for kind, miss in (("unit", miss_units), ("item", miss_items)):
            if miss:
                problems.append(f"{kind} ids on Riot boards but not in snapshot: {miss}")

    snapshot = {
        "meta": {
            "set": 19,
            "ddragon_version": version,
            "extracted": date.today().isoformat(),
            "sources": {
                "ids_names_costs_descriptions": f"{DDRAGON}/cdn/{version}/data/en_US/tft-*.json",
                "membership_breakpoints_recipes_augment_tiers": f"{FLOW}/*/set19",
                "cross_check": "Riot tft-match-v1 (trait tiers, unit and item ids), tftactics.gg (augment tiers)",
            },
            "counts": {
                "units": len(units),
                "traits": len(traits),
                "items": len(items),
                "augments": len(augments),
            },
            "notes": [
                "breakpoints = normal tiers; prismatic_breakpoints = quest-gated Prismatic tiers "
                "(shown on TFT Flow after 'Quest completed/obtained').",
                "unique traits: breakpoints [1] is inferred from Riot (tier_total 1, min units 1).",
                "True Damage has A-side and B-side effects; effects[] lists both.",
                "augment tiers come from TFT Flow; each augment carries tier_confirmed_by_second_source "
                "(tftactics.gg). Augments Data Dragon lacks (it is an older build) take their text from TFT Flow.",
                "offerable false: Pyramid Scheme levels 2-8 are copies handed to opponents, not shop choices.",
                "see set19_validation.json for every cross-check and any remaining problems",
            ],
        },
        "units": units,
        "traits": traits,
        "items": items,
        "augments": augments,
    }
    return snapshot, report


# --------------------------------------------------------------------- fetching


def fetch_flow(cache: Path, client: httpx.Client, sleep=time.sleep) -> dict[str, Any]:
    """Fetch the 4 index pages and every trait page, once, into `cache` (polite throttle)."""
    cache.mkdir(parents=True, exist_ok=True)

    def get(path: str) -> str:
        f = cache / (path.strip("/").replace("/", "__") + ".html")
        if f.exists() and f.stat().st_size > 10_000:
            return f.read_text(errors="ignore")
        r = client.get(FLOW + path)
        r.raise_for_status()
        f.write_text(r.text)
        sleep(THROTTLE_S)
        return r.text

    flow: dict[str, Any] = {k: parse_index(get(p)) for k, p in INDEX_PAGES.items()}
    flow["trait_pages"] = {
        e["id"].rsplit("/", 1)[1]: get(e["id"]) for e in flow["traits"]
    }
    flow["_get"] = get
    return flow


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Merge Data Dragon + TFT Flow into data/static/set19.json")
    ap.add_argument("--cdragon-input", type=Path, help="local Community Dragon en_US.json for recipe cross-check")
    ap.add_argument("--raw", type=Path, default=REPO_ROOT / "data" / "raw")
    ap.add_argument("--out", type=Path, default=OUT_DIR)
    args = ap.parse_args(argv)

    headers = {"User-Agent": USER_AGENT}
    with httpx.Client(timeout=60, follow_redirects=True, headers=headers) as client:
        champ, trait, item, aug = fetch_ddragon(client)
        flow = fetch_flow(RAW_CACHE, client)
        get = flow.pop("_get")
        dd_aug_names = {a["name"] for a in aug["data"].values()}
        flow["augment_pages"] = {
            e["id"].rsplit("/", 1)[1]: get(e["id"]) for e in flow["augments"] if e["name"] not in dd_aug_names
        }
        tga = RAW_CACHE / "tftactics_augments.html"
        if not tga.exists():
            r = client.get("https://tftactics.gg/db/augments")
            r.raise_for_status()
            tga.write_text(r.text)
        flow["tftactics_lines"] = _text_lines(tga.read_text(errors="ignore"))
        cd = None
        if args.cdragon_input:
            cd = json.loads(args.cdragon_input.read_text())
        else:
            cd = client.get("https://raw.communitydragon.org/latest/cdragon/tft/en_us.json").json()
    dd = {"champion": champ, "trait": trait, "item": item, "augments": aug}
    obs = observed_traits(args.raw)
    seen = observed_ids(args.raw)
    snap, report = build(dd, flow, cd, obs, seen)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "set19.json").write_text(json.dumps(snap, indent=1, ensure_ascii=False) + "\n")
    (args.out / "set19_validation.json").write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")
    print(json.dumps(snap["meta"]["counts"]), f"problems: {len(report['problems'])}")
    for p in report["problems"][:40]:
        print(" -", p)
    return 0 if not report["problems"] else 3


if __name__ == "__main__":
    sys.exit(main())
