# TFT Backseat

A backseat coach for Teamfight Tactics Set 19 (patch 19.1b). You type in your units, item
components, gold and level; it ranks the comps you can still reach, says whether to level, roll or
save, and shows the sources and numbers behind every call. It is a static web app: it runs entirely in
the browser, with no login and no server.

- **App:** https://jassyq.github.io/tft-backseat/app/
- **Project page** (usage with screenshots, how it works, results, limits): https://jassyq.github.io/tft-backseat/
- **Repo:** https://github.com/Jassyq/tft-backseat

Built for DSC 190 (UC San Diego). TFT Backseat isn't endorsed by Riot Games and doesn't reflect the
views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games
properties. Riot Games, and all associated properties are trademarks or registered trademarks of
Riot Games, Inc.

## What it does

- **Branch ranking.** For each of 15 Set 19 comps it estimates the chance you assemble the board
  with your current level and gold (odds model with exact pool depletion), mixes it with how the comp
  performs when built, and ranks by *reachable*, not ideal.
- **Action advice.** Level, roll or save, from rules in `data/rules.yaml`, MetaTFT's level timing and the
  odds model.
- **Plan, pivots, checkpoints.** Follow a comp and the app tracks it: the next augment offer, level-ups and
  rolling window on its path, and a pivot suggestion (what to buy, keep, sell) when another comp beats it by a
  margin on two updates in a row. The margin is an engine setting (`config.ts`) that the golden scenarios bracket (1 to 12 points) but do not fit.
- **Augment advisor.** Ranks the augments you are offered by MetaTFT's expert tier list (an opinion with no
  sample size, since Riot's Set 19 match data has no augment field), breaks ties by what the augment's
  text does to your plan (gold and named free units, re-scored by the odds model), and lists everything
  it could not model.
- **A `why` on every output:** sources, key numbers, sample size `n`, and which fallback rung the
  number stands on.

The screen is laid out top to bottom: game status, your champions, components, items and augments (with Riot's icons), then what to do now and the best matching comps, each showing which of its champions you have.

Keyboard: `/` add, `1 2 3` stars, `Delete` remove, `g h l s` edit gold/HP/level/streak, `n` next round,
`t` toggle Top 4 / 1st, `c` jump to components, `a` augment mode, `?` help.

## Run it

Requires Node 22+ for the app and [uv](https://docs.astral.sh/uv/) for the Python pipeline.

```bash
cd app
npm ci
npm run dev      # http://localhost:5173/tft-backseat/app/
npm test         # engine and UI-logic tests (Vitest)
npm run lint
npm run build    # type-check and build into app/dist
```

```bash
cd pipeline
uv sync
uv run pytest
uv run tft-refresh   # rebuild tables, model and app data from data/raw (about 10 s)
```

`data/raw/` (Riot match JSON) is not committed. The processed files the app reads are:
`data/processed/{tables,model,backtest,meta}.json`, `data/static/set19.json`,
`data/metatft/comp_paths.json`, `data/processed/augment_tiers.json`, `data/constants.json` and `data/rules.yaml`.
`uv run tft-augments` rebuilds the augment tiers from `data/metatft/augment_tiers.json`.

### Collecting new match data

The collector needs a Riot API key. Copy `.env.example` to `.env` (git-ignored), put your key in
`RIOT_API_KEY=` yourself, then:

```bash
cd pipeline
uv run tft-collect --platforms na1 kr euw1 --since 2026-12-02
uv run tft-refresh
```

It respects Riot's rate limits (20 per second, 100 per 2 minutes), honours `Retry-After`, resumes where it
stopped, and stops cleanly with instructions if the key is rejected. The key is never printed, logged
or committed.

## Layout

```
app/                  Vite + React + TypeScript app (base path /tft-backseat/app/)
  src/engine/         pure TypeScript engine: odds, comps, branch scoring, advisor, trained model
  src/ui/             React components and the tested pure logic behind them (logic.ts)
  tests/              Vitest tests for engine and UI logic; tests/scenarios = golden game states (REVIEW.md)
  scripts/screenshots.mjs   regenerates docs/screenshots with headless Chrome
pipeline/             Python (uv): collect, features, comp labels, tables, reconciliation, model, export
  src/tft_pipeline/
data/
  constants.json      shop odds, pools, XP, economy: each value with sources and a `verified` flag
  rules.yaml          23 level/roll/save rules: when, then, why, source, status
  static/             Set 19 units, traits, items, augments, and their cross-check report
  metatft/            MetaTFT comp paths (patch 19.1b)
  processed/          tables, trained model, backtest and source-agreement results
docs/                 GitHub Pages landing page, screenshots, plots, credits
scripts/make_docs_plots.py   redraws docs/img plots from data/processed (standard library only)
PLAN.md               build spec, and the log of what was found along the way
```

The engine has no React imports and does no network calls; the app makes none during play.

## How the numbers are made

1. **Collect:** ranked Set 19 matches (8,715 matches, 69,720 final boards from NA, KR and EUW,
   Platinum to Diamond ladders, 2 to 8 December 2026).
2. **Label:** each board is matched to one of 15 MetaTFT comps by a weighted overlap of units,
   carry required (72% of boards match).
3. **Tables:** per-comp Top 4, win and placement, shrunk toward the mean (empirical Bayes), reconciled with
   MetaTFT's published rates by a random-effects regression. On Top 4 the two sources disagree
   (rank correlation about 0.2), so Riot leads there; on win rate they agree (0.89 to 0.90).
4. **Model:** logistic (Top 4, win) and ridge (placement) on comp and carry-star interactions, evaluated on
   held-out matches split by match: Top 4 log loss 0.6615 against 0.6919 (comp average) and 0.6932
   (constant). Details and plots are on the project page.
5. **Export:** about 65 KB of JSON for the app, checked against a 2 MB budget.

The data are final boards, so the model measures association with placement, not the effect of a
decision. Nothing here has been tested against games played by following the advice.

## Known gaps

Augment advice has no outcome data behind it (expert tier plus gold and free-unit effects only), pivot margin is only bracketed by 19 draft scenarios, item fit is not scored, 15 comps only, constants for rounds
per stage and unlockable units are unverified for Set 19, and the written terms of the MetaTFT permission
are still to be recorded in `docs/credits.md`. See the Limits section of the project page and `PLAN.md`.

## Credits

Match data from the Riot Games API. Static data from Riot Data Dragon and TFT Flow. Comp definitions,
level timing and published rates from [MetaTFT](https://www.metatft.com). Constants and rule sources are
listed in [docs/credits.md](docs/credits.md).
