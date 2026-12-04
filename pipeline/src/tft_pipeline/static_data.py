"""Community Dragon -> data/static/set<N>.json.

Usage:
    uv run tft-static                 # fetch latest, extract Set 19 (PLAN.md default)
    uv run tft-static --set 17        # extract another set (useful to test the extractor)
    uv run tft-static --input f.json  # use a local copy instead of downloading

If the requested set is not in the file (Community Dragon lags new sets by days), the command
exits with an error listing the sets that are present. It never substitutes another set.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path
from typing import Any

import httpx

CDRAGON_URL = "https://raw.communitydragon.org/latest/cdragon/tft/en_us.json"
ASSET_BASE = "https://raw.communitydragon.org/latest/game/"
DEFAULT_SET = 19
DDRAGON = "https://ddragon.leagueoflegends.com"
REPO_ROOT = Path(__file__).resolve().parents[3]
OUT_DIR = REPO_ROOT / "data" / "static"

_TIER_BY_ICON_SUFFIX = {"i": "silver", "ii": "gold", "iii": "prismatic"}


class SetNotFound(Exception):
    pass


def icon_url(path: str | None) -> str | None:
    """Community Dragon stores `assets/.../x.tex`; the served file is lowercase `.png`."""
    if not path:
        return None
    return ASSET_BASE + re.sub(r"\.(tex|dds)$", ".png", path.lower())


def available_sets(raw: dict[str, Any]) -> list[str]:
    return sorted(
        {s["mutator"] for s in raw.get("setData", []) if re.fullmatch(r"TFTSet\d+", s["mutator"])}
    )


def pick_set(raw: dict[str, Any], number: int) -> dict[str, Any]:
    mutator = f"TFTSet{number}"
    for s in raw.get("setData", []):
        if s.get("mutator") == mutator:
            return s
    have = ", ".join(available_sets(raw)) or "none"
    raise SetNotFound(f"{mutator} is not in this Community Dragon file. Sets present: {have}.")


def _augment_tier(icon: str | None) -> str | None:
    """Tier from the icon file suffix (-i/-ii/-iii). Not every augment has one: then None."""
    if not icon:
        return None
    m = re.search(r"[-_](iii|ii|i)\.(?:tex|dds|png)$", icon.lower())
    return _TIER_BY_ICON_SUFFIX[m.group(1)] if m else None


def _item_kind(api: str, composition: list[str], component_ids: set[str]) -> str:
    low = api.lower()
    if api in component_ids:
        return "component"
    if "emblem" in low:
        return "emblem"
    if "artifact" in low:
        return "artifact"
    if len(composition) == 2:
        return "completed"
    return "other"


def extract(raw: dict[str, Any], number: int) -> dict[str, Any]:
    """Pure function: raw Community Dragon JSON -> app-ready set snapshot."""
    s = pick_set(raw, number)
    item_index = {i["apiName"]: i for i in raw.get("items", [])}
    prefix = f"TFT{number}_"

    units = [
        {
            "id": c["apiName"],
            "name": c["name"],
            "cost": c["cost"],
            "traits": c.get("traits", []),
            "icon": icon_url(c.get("squareIcon") or c.get("icon")),
        }
        for c in s["champions"]
        if c["apiName"].startswith(prefix)
    ]
    units.sort(key=lambda u: (u["cost"], u["name"]))

    traits = []
    for t in s["traits"]:
        traits.append(
            {
                "id": t["apiName"],
                "name": t["name"],
                "icon": icon_url(t.get("icon")),
                # `style` is Community Dragon's numeric tier style, kept raw (names unverified).
                "breakpoints": [
                    {"min": e["minUnits"], "max": e["maxUnits"], "style": e["style"]}
                    for e in t.get("effects", [])
                ],
            }
        )
    traits.sort(key=lambda t: t["name"])

    # Components are whatever appears in some recipe, so no component list is hard-coded.
    component_ids = {
        x for i in item_index.values() for x in (i.get("composition") or [])
    }
    items = []
    for api in s["items"]:
        it = item_index.get(api)
        if not it or it.get("isAugment"):
            continue
        comp = it.get("composition") or []
        items.append(
            {
                "id": api,
                "name": it.get("name") or api,
                "kind": _item_kind(api, comp, component_ids),
                "recipe": comp if len(comp) == 2 else [],
                "icon": icon_url(it.get("icon")),
            }
        )
    # Keep this set's items plus the shared TFT_Item_* / DA_Component_* base items.
    items = [
        i
        for i in items
        if i["id"].startswith((prefix, "TFT_Item_", "DA_Component_"))
    ]
    items.sort(key=lambda i: (i["kind"], i["name"]))

    augments = []
    for api in s["augments"]:
        it = item_index.get(api)
        if not it or not api.startswith((prefix, "TFT_Augment_")):
            continue
        augments.append(
            {
                "id": api,
                "name": it.get("name") or api,
                "tier": _augment_tier(it.get("icon")),
                "desc": it.get("desc"),
                "icon": icon_url(it.get("icon")),
            }
        )
    augments.sort(key=lambda a: a["name"])

    return {
        "meta": {
            "set": number,
            "mutator": s["mutator"],
            "set_name": s.get("name"),
            "source": CDRAGON_URL,
            "extracted": date.today().isoformat(),
            "counts": {
                "units": len(units),
                "traits": len(traits),
                "items": len(items),
                "augments": len(augments),
            },
            "notes": [
                "trait breakpoint `style` is Community Dragon's raw numeric style",
                "augment tier comes from the icon suffix; null when the icon has none",
            ],
        },
        "units": units,
        "traits": traits,
        "items": items,
        "augments": augments,
    }


def _dd_icon(version: str, image: dict[str, str], prefer: str = "full") -> str:
    return f"{DDRAGON}/cdn/{version}/img/{image['group']}/{image.get(prefer) or image['full']}"


def extract_ddragon(
    champion: dict[str, Any],
    trait: dict[str, Any],
    item: dict[str, Any],
    augments: dict[str, Any],
    number: int,
    recipes_from: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Data Dragon snapshot. Used when Community Dragon has not published the set yet.

    Data Dragon gives names, costs and ids (matching the Riot match ids, e.g. DA_Gnar19), but
    NO trait membership/breakpoints, NO item recipes and NO augment tiers. Recipes can be
    joined by item name from a Community Dragon file (`recipes_from`, an older set that
    contains the standard items); that join is flagged unverified.
    """
    version = champion["version"]
    suffix = str(number)

    units = [
        {
            "id": c["id"],
            "name": c["name"],
            "cost": c["cost"],
            "traits": None,  # not in Data Dragon
            "icon": _dd_icon(version, c["image"], "icon"),
        }
        for c in champion["data"].values()
        if suffix in c["id"]
    ]
    units.sort(key=lambda u: (u["cost"], u["name"]))

    traits = [
        {"id": t["id"], "name": t["name"], "icon": _dd_icon(version, t["image"]), "breakpoints": None}
        for t in trait["data"].values()
        if suffix in t["id"]
    ]
    traits.sort(key=lambda t: t["name"])

    by_name: dict[str, dict[str, Any]] = {}
    component_names: set[str] = set()
    if recipes_from:
        cd = {i["apiName"]: i for i in recipes_from.get("items", [])}
        for i in cd.values():
            comp = i.get("composition") or []
            if len(comp) == 2 and i.get("name"):
                by_name[i["name"]] = {"recipe_names": [cd[c]["name"] for c in comp if c in cd]}
            component_names.update(cd[c]["name"] for c in comp if c in cd and cd[c].get("name"))

    items = []
    for it in item["data"].values():
        iid, name = it["id"], it["name"]
        low = iid.lower()
        recipe = by_name.get(name, {}).get("recipe_names")
        if "radiant" in low:
            kind = "radiant"
        elif "emblem" in low:
            kind = "emblem"
        elif "artifact" in low:
            kind = "artifact"
        elif name in component_names:
            kind = "component"
        elif recipe and len(recipe) == 2:
            kind = "completed"
        else:
            kind = "unknown"
        items.append(
            {
                "id": iid,
                "name": name,
                "kind": kind,
                "recipe_names": recipe if kind == "completed" else None,
                "icon": _dd_icon(version, it["image"]),
            }
        )
    items.sort(key=lambda i: (i["kind"], i["name"]))

    augs = [
        {
            "id": a["id"],
            "name": a["name"],
            "tier": None,  # not in Data Dragon
            "desc": a.get("description"),
            "icon": _dd_icon(version, a["image"]),
        }
        for a in augments["data"].values()
        if f"DA_{suffix}_" in a["id"]
    ]
    augs.sort(key=lambda a: a["name"])

    return {
        "meta": {
            "set": number,
            "source": f"{DDRAGON}/cdn/{version}/data/en_US/tft-*.json",
            "ddragon_version": version,
            "extracted": date.today().isoformat(),
            "counts": {
                "units": len(units),
                "traits": len(traits),
                "items": len(items),
                "augments": len(augs),
            },
            "notes": [
                "Data Dragon has no trait membership or breakpoints: units[].traits and traits[].breakpoints are null",
                "Data Dragon has no augment tiers: augments[].tier is null",
                "item recipes are joined by item NAME from Community Dragon's standard items "
                "(unverified for Set 19; kind 'unknown' where no match)",
                "Riot match data does not include augments for Set 19; see PLAN.md",
            ],
            "recipes_verified": False,
        },
        "units": units,
        "traits": traits,
        "items": items,
        "augments": augs,
    }


def fetch_ddragon(client: httpx.Client, version: str | None = None) -> tuple[dict[str, Any], ...]:
    if version is None:
        version = client.get(f"{DDRAGON}/api/versions.json").raise_for_status().json()[0]
    out = []
    for name in ("tft-champion", "tft-trait", "tft-item", "tft-augments"):
        r = client.get(f"{DDRAGON}/cdn/{version}/data/en_US/{name}.json")
        out.append(r.raise_for_status().json())
    return tuple(out)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Export a TFT set snapshot from Community Dragon.")
    p.add_argument("--set", type=int, default=DEFAULT_SET, dest="number")
    p.add_argument("--input", type=Path, help="local en_us.json instead of downloading")
    p.add_argument("--url", default=CDRAGON_URL)
    p.add_argument(
        "--source",
        choices=["cdragon", "ddragon"],
        default="cdragon",
        help="ddragon: Riot Data Dragon (has Set 19 before Community Dragon; thinner data)",
    )
    p.add_argument("--ddragon-version", help="default: newest in versions.json")
    p.add_argument("--recipes-set", type=int, default=17, help="ddragon mode: CDragon set whose recipes to join")
    p.add_argument("--out", type=Path, default=OUT_DIR)
    args = p.parse_args(argv)

    try:
        if args.source == "ddragon":
            with httpx.Client(timeout=120, follow_redirects=True) as client:
                champ, trait, item, aug = fetch_ddragon(client, args.ddragon_version)
                if args.input:
                    raw = json.loads(args.input.read_text())
                else:
                    raw = client.get(args.url).raise_for_status().json()
            snap = extract_ddragon(champ, trait, item, aug, args.number, recipes_from=raw)
            snap["meta"]["recipes_from_cdragon_set"] = args.recipes_set
        else:
            if args.input:
                raw = json.loads(args.input.read_text())
            else:
                r = httpx.get(args.url, timeout=120, follow_redirects=True)
                r.raise_for_status()
                raw = r.json()
            snap = extract(raw, args.number)
    except SetNotFound as e:
        print(f"error: {e}", file=sys.stderr)
        return 1

    args.out.mkdir(parents=True, exist_ok=True)
    path = args.out / f"set{args.number}.json"
    path.write_text(json.dumps(snap, indent=1, ensure_ascii=False) + "\n")
    print(f"wrote {path} {snap['meta']['counts']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
