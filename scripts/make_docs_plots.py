"""Draw the landing-page plots (static SVG) from the committed JSON in data/processed.

    python3 scripts/make_docs_plots.py        # standard library only

Numbers are read from backtest.json and tables.json; nothing is typed in by hand.
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROC = ROOT / "data" / "processed"
OUT = ROOT / "docs" / "img"

BG, PANEL, GRID, TEXT, DIM = "#14161b", "#191c22", "#2a2e37", "#e8eaed", "#8b919c"
GREEN, GOLD, BLUE, AMBER = "#6fd0a4", "#f2c14e", "#8fb0e8", "#e0b45a"
FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif"
MIN_BIN_N = 30  # calibration bins thinner than this are not drawn


def svg(width: int, height: int, body: str, title: str, desc: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" role="img" '
        f'aria-labelledby="t d" font-family="{FONT}" font-size="12">'
        f'<title id="t">{title}</title><desc id="d">{desc}</desc>'
        f'<rect width="{width}" height="{height}" fill="{BG}"/>{body}</svg>'
    )


def text(x, y, s, fill=TEXT, size=12, anchor="start", weight="400") -> str:
    return f'<text x="{x}" y="{y}" fill="{fill}" font-size="{size}" text-anchor="{anchor}" font-weight="{weight}">{s}</text>'


def calibration(bt: dict) -> str:
    bins = [b for b in bt["top4_calibration"] if b["n"] >= MIN_BIN_N]
    skipped = sum(b["n"] for b in bt["top4_calibration"] if b["n"] < MIN_BIN_N)
    w, h, l, r, t, b_ = 520, 420, 56, 20, 46, 54
    pw, ph = w - l - r, h - t - b_
    lo, hi = 0.1, 0.75

    def X(v):
        return l + (v - lo) / (hi - lo) * pw

    def Y(v):
        return t + ph - (v - lo) / (hi - lo) * ph

    g = []
    for v in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7):
        g.append(f'<line x1="{l}" x2="{l + pw}" y1="{Y(v):.1f}" y2="{Y(v):.1f}" stroke="{GRID}"/>')
        g.append(text(l - 8, Y(v) + 4, f"{int(v * 100)}%", DIM, 11, "end"))
        g.append(f'<line x1="{X(v):.1f}" x2="{X(v):.1f}" y1="{t}" y2="{t + ph}" stroke="{GRID}"/>')
        g.append(text(X(v), t + ph + 18, f"{int(v * 100)}%", DIM, 11, "middle"))
    g.append(f'<line x1="{X(lo)}" y1="{Y(lo)}" x2="{X(hi)}" y2="{Y(hi)}" stroke="{DIM}" stroke-dasharray="4 4"/>')
    g.append(text(X(0.62), Y(0.665), "perfect calibration", DIM, 11))
    for b in bins:
        rad = 4 + min(10, b["n"] ** 0.5 / 6)
        g.append(f'<circle cx="{X(b["predicted"]):.1f}" cy="{Y(b["observed"]):.1f}" r="{rad:.1f}" fill="{GREEN}" fill-opacity="0.75" stroke="{GREEN}"/>')
    g.append(text(l + pw / 2, h - 14, "Predicted Top 4 chance (held-out matches)", DIM, 12, "middle"))
    g.append(f'<text transform="translate(16 {t + ph / 2}) rotate(-90)" fill="{DIM}" font-size="12" text-anchor="middle">Observed Top 4 rate</text>')
    g.append(text(l, 24, "Calibration on held-out matches", TEXT, 14, "start", "600"))
    g.append(text(l, 40, f"Dot area grows with boards in the bin. {skipped} boards in bins under {MIN_BIN_N} are not drawn.", DIM, 11))
    return svg(w, h, "".join(g), "Top 4 calibration", "Predicted versus observed Top 4 rate for the trained model on held-out matches.")


def model_vs_baselines(bt: dict) -> str:
    rows = [
        ("Same guess for every board", bt["top4"]["baseline_overall_mean"]["log_loss"], DIM),
        ("Average of the board's comp", bt["top4"]["baseline_comp_average"]["log_loss"], BLUE),
        ("TFT Backseat model", bt["top4"]["model"]["log_loss"], GREEN),
    ]
    w, h, l, r, t = 520, 210, 190, 70, 64
    lo, hi = 0.64, 0.70
    pw = w - l - r
    g = [text(16, 24, "Top 4 log loss on held-out matches (lower is better)", TEXT, 14, "start", "600")]
    g.append(text(16, 42, f"{bt['split']['test_matches']} test matches, split by match so no game is in both sets.", DIM, 11))
    for i, (label, v, col) in enumerate(rows):
        y = t + i * 44
        bw = (v - lo) / (hi - lo) * pw
        g.append(text(l - 10, y + 17, label, TEXT, 12, "end"))
        g.append(f'<rect x="{l}" y="{y}" width="{bw:.1f}" height="26" rx="4" fill="{col}" fill-opacity="0.85"/>')
        g.append(text(l + bw + 8, y + 17, f"{v:.4f}", TEXT, 12))
    g.append(text(l, h - 12, f"Axis starts at {lo}, not zero, so the gaps are visible.", DIM, 11))
    return svg(w, h, "".join(g), "Model versus baselines", "Held-out Top 4 log loss for two baselines and the trained model.")


def sources(tables: dict) -> str:
    comps = []
    for cid, c in tables["comps"].items():
        mt = c.get("metatft", {}).get("top4")
        if mt is None:
            continue
        comps.append((cid.replace("_", " ").title(), c["top4"], mt, c["n"]))
    comps.sort(key=lambda x: x[2])
    w, l, r, t = 520, 150, 30, 70
    h = t + len(comps) * 28 + 56
    lo, hi = 0.35, 0.65
    pw = w - l - r

    def X(v):
        return l + (v - lo) / (hi - lo) * pw

    g = [text(16, 24, "Top 4 rate by comp: Riot boards vs MetaTFT", TEXT, 14, "start", "600")]
    g.append(text(16, 42, "Sorted by MetaTFT. The two sources do not rank these comps alike.", DIM, 11))
    for v in (0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65):
        g.append(f'<line x1="{X(v):.1f}" x2="{X(v):.1f}" y1="{t - 10}" y2="{h - 50}" stroke="{GRID}"/>')
        g.append(text(X(v), h - 34, f"{int(round(v * 100))}%", DIM, 11, "middle"))
    for i, (name, riot, mt, n) in enumerate(comps):
        y = t + i * 28 + 6
        g.append(text(l - 10, y + 4, name, TEXT, 12, "end"))
        g.append(f'<line x1="{X(riot):.1f}" x2="{X(mt):.1f}" y1="{y}" y2="{y}" stroke="{DIM}"/>')
        g.append(f'<circle cx="{X(riot):.1f}" cy="{y}" r="5" fill="{GREEN}"/>')
        g.append(f'<circle cx="{X(mt):.1f}" cy="{y}" r="5" fill="{GOLD}"/>')
    g.append(f'<circle cx="{l}" cy="{h - 6}" r="4" fill="{GREEN}"/>' + text(l + 10, h - 2, "Riot (labelled boards)", DIM, 11))
    g.append(f'<circle cx="{l + 170}" cy="{h - 6}" r="4" fill="{GOLD}"/>' + text(l + 180, h - 2, "MetaTFT", DIM, 11))
    return svg(w, h, "".join(g), "Riot versus MetaTFT Top 4 rates", "Per-comp Top 4 rate from Riot boards and from MetaTFT.")


def main() -> None:
    bt = json.loads((PROC / "backtest.json").read_text())
    tables = json.loads((PROC / "tables.json").read_text())
    OUT.mkdir(parents=True, exist_ok=True)
    for name, body in (
        ("calibration.svg", calibration(bt)),
        ("model-vs-baselines.svg", model_vs_baselines(bt)),
        ("sources.svg", sources(tables)),
    ):
        (OUT / name).write_text(body)
        print("wrote", OUT / name)


if __name__ == "__main__":
    main()
