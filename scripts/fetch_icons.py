"""Download champion and item icons from Riot Data Dragon into app/public/icons (standard library only).

The URLs come from data/static/set19.json. The app bundles the files so it makes no network calls during play.
Run from the repo root:  python3 scripts/fetch_icons.py
"""
import json
import ssl
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "app" / "public" / "icons"
KINDS = {"component", "completed", "emblem"}


def targets():
    s = json.loads((ROOT / "data" / "static" / "set19.json").read_text())
    for u in s["units"]:
        yield u["icon"], OUT / "u" / f"{u['id']}.png"
    for i in s["items"]:
        if i.get("kind") in KINDS and i.get("icon"):
            yield i["icon"], OUT / "i" / f"{i['id']}.png"


def fetch(job):
    url, dest = job
    if not url.startswith("https://ddragon.leagueoflegends.com/"):
        return f"skipped {url}"
    if dest.exists():
        return None
    dest.parent.mkdir(parents=True, exist_ok=True)
    ctx = ssl.create_default_context()
    try:
        import certifi  # macOS python.org builds ship without a CA bundle

        ctx = ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        pass
    with urllib.request.urlopen(url, timeout=30, context=ctx) as r:
        body = r.read()
    if body[:8] != b"\x89PNG\r\n\x1a\n":
        return f"not a PNG: {url}"
    dest.write_bytes(body)
    return None


if __name__ == "__main__":
    jobs = list(targets())
    with ThreadPoolExecutor(6) as ex:
        problems = [p for p in ex.map(fetch, jobs) if p]
    print(f"{len(jobs) - len(problems)} of {len(jobs)} icons in {OUT.relative_to(ROOT)}")
    for p in problems:
        print(p)
    sys.exit(1 if problems else 0)
