# TFT Backseat: Build Plan

A data-backed "backseat coach" for Teamfight Tactics (Set 19, patch 19.x). The player enters
what they have (units, items/components, augments, gold, level, HP, streak) in a compact
window next to the game. The engine keeps a live game plan: the closest high-performing
branch they can actually reach, what to buy and build next, whether to level, roll, or save,
which augment to take, and when to pivot. Every recommendation comes from data or a named
rule and explains itself.

DSC 190 final project, option **web**. Due **Wed Dec 9, 2026** (late deadline Thu Dec 10).

---

## 0. Principles (non-negotiable)

1. **Every recommendation traces to a source.** Either data (Riot match data, MetaTFT comp
   paths, Community Dragon set data) or a rule in `data/rules.yaml` with a `source` field.
   No invented numbers anywhere in code, data, or UI copy.
2. **Every recommendation explains itself.** Each output carries a short "why": the rule or
   statistic that triggered it, the key numbers, and the sample size `n`.
3. **Reachable beats ideal.** Branches are ranked by the player's *expected outcome from their
   current state* (strength x reachability), never by raw comp win rate alone.
4. **Honest under uncertainty.** Show `n`. When the data for an exact situation is thin,
   back off to broader conditions (see 6.7). When data and rules disagree, say so.
5. **It advises, it does not play.** No game-client access, no memory reading, no overlays,
   no automation. The player enters everything manually.
6. **Fast to update, easy to read.** Adding a unit takes about 2 seconds from the keyboard.
   The main recommendation is readable at a glance from the side of a game window.
7. **Constants are data, not code.** Shop odds, pool sizes, XP costs, interest, streak gold,
   and thresholds live in `data/rules.yaml` / `data/constants.json` so a balance patch is a
   data change.

---

## 1. Class requirements checklist

- [ ] Solves a non-trivial problem (in-game decision support backed by data and probability).
- [ ] Public GitHub repo with an **organic commit history** (many small commits, see 10).
- [ ] **GitHub Pages page** that covers: what the tool is and the problem it solves; how to
      use it with examples **and screenshots**; a link to the repo; a link to the app.
- [ ] Web app **deployed and reachable until final grades are submitted**. It runs entirely
      in the browser and is hosted on GitHub Pages (no server, nothing to keep alive).
- [ ] No login required.
- [ ] `submission.txt` on Gradescope:
      ```
      option: web
      repo: https://github.com/Jassyq/tft-backseat
      page: https://jassyq.github.io/tft-backseat/
      app: https://jassyq.github.io/tft-backseat/app/
      ```
      (Adjust the names if the repo is renamed.)
- [ ] Riot legal boilerplate on the page and in the app footer: "TFT Backseat isn't endorsed by
      Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially
      involved in producing or managing Riot Games properties. Riot Games, and all associated
      properties are trademarks or registered trademarks of Riot Games, Inc."
- [ ] Credit MetaTFT on the page and in the app wherever their comp-path data is shown, per
      the permission Jason received (keep a copy of the permission note in `docs/credits.md`).

---

## 2. Tech stack

| Part | Choice | Why |
|---|---|---|
| Web app | Vite + React + TypeScript | Fast to build, static output for GitHub Pages |
| Styling | Plain CSS modules or Tailwind (agent's choice, keep it small) | Compact, dense layout |
| Engine | Pure TypeScript modules in `app/src/engine/`, no React imports | Unit-testable, fast |
| Tests (app) | Vitest | Engine scenarios and math |
| Data pipeline | Python 3.12, managed with **uv** (`pipeline/`); polars or DuckDB for processing | Course tooling; reproducible; fast |
| Model | v1: regularized linear/logistic model exported as JSON weights. Stretch: gradient boosting | Explainable and trivially runnable in the browser |
| Tests (pipeline) | pytest (mypy optional) | Course tooling |
| Deploy | GitHub Actions: build Vite, publish to Pages | Course tooling (A5) |

---

## 2.1 App type and performance architecture

**App type:** a static web app that runs entirely in the browser, hosted on GitHub Pages, and
installable as a **PWA** (Chrome "Install app") so it opens in its own window that sits next
to the game. No runtime backend, no server round trips, no login, nothing to keep alive.

**Rule: all heavy work happens offline in the pipeline; the browser only does lookups and
small arithmetic.**

| Work | Where | Cost |
|---|---|---|
| Riot collection | Pipeline, on Jason's Mac | Hours (rate-limit bound); never at runtime |
| Feature extraction, labels, tables | Pipeline (polars or DuckDB) | Seconds |
| Model training + backtest | Pipeline (scikit-learn, linear/logistic) | Seconds |
| Branch scoring per update | Browser | ~30 comps x sparse dot product: microseconds |
| Roll odds | Browser | Markov chain over at most 10 states, memoized: microseconds |
| Rules evaluation | Browser | A few dozen condition checks: microseconds |

**Performance targets:** each update (add unit, change gold, etc.) recomputes and renders in
**under 16 ms** (one frame); first load under 1 s on a normal connection; instant reloads
afterward (service worker cache, works offline).

**Methods:**
- Precompute everything that does not depend on the live game state: conditional tables,
  model weights, per-comp unit sets, item recipe lookups, per-comp core-item component needs.
- Integer IDs for units, items, traits, augments (map names to IDs once at load).
- Unit sets as **bitmasks** (`Uint32Array` or `BigInt`) so path-fit similarity is a few
  bitwise AND/OR + popcount operations per comp.
- Linear model at runtime: sparse feature indices, so each prediction is a short dot product.
  No neural nets, no LLM calls, no network calls during play.
- Memoize roll-odds results by (level, cost, copies held, copies out, gold).
- Incremental recompute: only rescore what a change affects; debounce typing by about 50 ms.
- Run the engine in a **Web Worker** if any update ever exceeds 8 ms, so typing never stutters.
- Keep app data under about 2 MB of JSON (gzip on Pages), loaded once at startup.
- Light UI: memoized React components, no heavy chart libraries in the play view (charts only
  on the landing page).

---

## 3. Repository layout

```
tft-backseat/
  PLAN.md                 # this file
  CLAUDE.md               # agent working rules (short)
  README.md
  docs/                   # GitHub Pages landing page (index.md or index.html + screenshots/)
    credits.md
  app/                    # Vite app, built into the Pages site under /app/
    src/
      engine/             # pure TS: state, scoring, odds, rules, advisors, explanations
      ui/                 # React components
      data/               # generated JSON copied from /data at build time
    tests/
  pipeline/               # uv project
    pyproject.toml
    src/tft_pipeline/
      static_data.py      # Community Dragon -> data/static/
      riot_collect.py     # Riot API collector (runs on Jason's Mac)
      features.py         # match JSON -> participant rows
      label_comps.py      # final board -> comp label
      tables.py           # conditional tables with smoothing
      train.py            # placement model + backtest
      export.py           # write app-ready JSON
    tests/
  data/
    rules.yaml            # fundamentals, each with a source
    constants.json        # shop odds, pool sizes, XP, interest, streak gold (each sourced)
    static/               # set data snapshot (committed)
    metatft/              # comp paths (committed only if the permission covers it)
    processed/            # tables.json, model.json, backtest.json (committed)
    raw/                  # raw match JSON (gitignored, never committed)
  .github/workflows/pages.yml
  .env.example            # RIOT_API_KEY=  (real .env is gitignored)
```

---

## 4. Data sources

### 4.1 Static set data: Community Dragon
- Source: `https://raw.communitydragon.org/latest/cdragon/tft/en_us.json` (verify the path and
  the Set 19 key inside the file).
- Extract to `data/static/set19.json`:
  - units: `apiName`, display name, cost, traits, icon path
  - traits: breakpoints and the tier names for each breakpoint
  - items: completed items with their two-component **recipes**, components, emblems,
    artifacts/special items flagged separately
  - augments: `apiName`, name, tier (silver/gold/prismatic), description
- Snapshot it and commit it. Refresh with `uv run tft-static`.
- Icons: reference Community Dragon asset URLs; do not bundle Riot art beyond what is needed.

### 4.2 Riot match data: training rows
- Runs **on Jason's Mac** with his dev key in `.env` (`RIOT_API_KEY`). Never commit the key,
  never print it in logs.
- Flow: ladder (`tft-league-v1` challenger, grandmaster, master) for NA, KR, EUW, then each
  player's match IDs (`tft-match-v1` by PUUID, ranked queue, since the Set 19 launch), then
  match details. Deduplicate match IDs across players.
- Rate limiting: dev key limits are 20 requests/second and 100 requests per 2 minutes.
  Implement a token-bucket limiter, honor `Retry-After` on 429, and back off on 5xx.
- **Resumable:** write each match to `data/raw/{region}/{matchId}.json` and skip ones already
  on disk. The dev key expires every 24 hours, so the script must stop cleanly on 401/403 and
  continue from where it left off after Jason pastes a new key.
- Filter to Set 19 / patch 19.x ranked games only.
- Target: 3,000+ matches to start (about 24,000 participant rows). More as time allows.
- **Verify first:** whether `augments` in each participant is in pick order (2-1, 3-2, 4-2).
  Check a sample against known games or the tier pattern. If the order is not reliable, treat
  augments as an unordered set and say so on the page.

### 4.3 MetaTFT comp paths (permission granted to Jason)
- Public comp pages (`metatft.com/comps`, expand each comp) show, per comp: name, style
  (e.g. Fast 8, lvl 5 reroll), difficulty, final units, **early boards at levels 4/5/6/7 with
  round win rate**, levelling path (stage per level), final level distribution, carousel
  priority, avg placement, top-4 rate, win rate, pick rate.
- Collect by reading the pages in the browser (low volume, no hammering). Record the patch,
  rank filter, and date collected.
- Schema `data/metatft/comp_paths.json`:
  ```json
  {
    "patch": "19.1b", "rank_filter": "Platinum+", "collected": "2026-12-05",
    "comps": [{
      "id": "classical_jhin", "name": "Classical Jhin", "style": "Fast 8",
      "difficulty": "Medium", "final_units": ["Jhin", "Thresh", "..."],
      "early_boards": {
        "4": {"units": ["Katarina", "Nasus", "Renata Glasc", "Samira"], "round_wr": 0.488},
        "5": {"units": ["..."], "round_wr": 0.660},
        "6": {"units": ["..."], "round_wr": 0.331},
        "7": {"units": ["..."], "round_wr": 0.571}
      },
      "levelling": {"4": "2-2", "5": "2-5", "6": "3-2", "7": "3-6", "8": "4-2", "9": "5-3"},
      "final_level_dist": {"7": 0.010, "8": 0.339, "9": 0.510, "10": 0.141},
      "carousel_priority": ["..."],
      "stats": {"avg_place": 4.23, "top4": 0.547, "win": 0.150, "pick_rate": 0.82}
    }]
  }
  ```
- Follow whatever conditions the permission set (credit, linking, whether the JSON may be
  committed). If it may not be committed, load it from a local file during development and
  ship only what the permission allows.
- **Fallback if this data is unavailable:** hand-written expert lines in the same schema
  (no stats, `source: "expert"`), so the engine code does not change.

### 4.4 Rules and constants
- `data/constants.json`: interest (1 gold per 10 saved, max 5), streak gold by streak length,
  XP costs and XP per level, **shop odds per level for Set 19**, **champion pool size per
  cost for Set 19**. Every value has a `source` and `verified: true|false`.
- **Must verify from the patch 19.1 notes or the game before relying on them:** Set 19 shop
  odds, pool sizes, XP table, streak gold, and any Set 19 mechanic that changes economy.
  Unverified values show a warning badge in the UI.
- `data/rules.yaml`: the fundamentals as conditions, each with `id`, `when`, `then`, `why`,
  `source`. Starting set (standard lines, adjust per comp style):
  - Standard levelling: 4 at 2-1 (optional, if win-streaking), 5 at 2-5 (optional) or by
    Krugs 2-7 at the latest, 6 at 3-2, 7 at 4-1, 8 at 4-2 to 5-1, 9 at 5-x/6-1.
  - Reroll lines: 1-cost carry, stay level 4/5 and roll down at 3-1 (keep about 20 gold);
    2-cost carry, roll at 4-1 if not 3-starred; 3-cost carry, spike at 5-1.
  - Gold floors after a roll-down (e.g. keep 10+ after a 4-1 roll; arrive at 8 with about 30).
  - Streak decision at 2-3: won, aim to keep winning; lost, aim for two more losses.
  - HP is a resource: rules that lower roll thresholds at low HP.
  - Per-comp levelling from MetaTFT overrides the generic line when a branch is chosen.
  - Sources: Mobalytics standard levelling and economy guides, esports.gg leveling guide,
    and others as cited in the file.

---

## 5. Pipeline: processing and model

### 5.1 Features (`features.py`)
One row per participant: `match_id`, `region`, `patch`, `placement`, `level`, `last_round`,
`gold_left`, `augments` (ordered if verified), `units` (id, star, items), `traits` (active
tier), `components` (each completed item decomposed into its two components using the recipes;
emblems, artifacts, and special items kept as separate tokens).

### 5.2 Comp labels (`label_comps.py`)
Assign each final board to the nearest MetaTFT comp by **weighted Jaccard** on units (weight
by cost and by carry status) plus trait overlap. Below a similarity threshold, label it
`other`. Report label coverage. Also derive a `style` label from the board itself: a 3-star
1-, 2-, or 3-cost carry means reroll; level 9 with several 4- and 5-costs means fast 8/9.

### 5.3 Conditional tables (`tables.py`)
With empirical-Bayes shrinkage toward the comp's overall mean, and `n` on every cell:
- comp outcome by augment (and by augment slot if order is verified)
- comp outcome by component holdings
- augment pairs (2-1 augment x 3-2 augment) outcome
- comp frequency given augment, given components (for "where do players with X end up")

### 5.4 Placement model (`train.py`)
- Target: top-4 probability (logistic) and expected placement (linear/ordinal). Mode toggle
  in the UI chooses which one ranks branches ("play for top 4" vs "play for 1st"; for 1st,
  also fit a win-probability model).
- Features: comp label, augments, comp x augment interactions (sparse), component counts,
  comp x component interactions for core items, final level. L2-regularized.
- Split by **match** (no leakage between players of the same game). Hold out 20%.
- Backtest metrics: placement MAE, top-4 AUC/log-loss, calibration plot; compare against a
  baseline (comp average only). Write `data/processed/backtest.json` and plots for the page.
- Export `model.json`: feature index, weights, intercepts, and the patch it was trained on.

### 5.5 Export (`export.py`)
`tables.json`, `model.json`, `backtest.json`, plus a small `meta.json` (patch, match count,
regions, date). Copy into `app/src/data/` at build time.

---

## 6. Engine (TypeScript, pure functions)

### 6.1 Game state
```ts
type GameState = {
  stage: string;            // "3-2"
  level: number; xp?: number;
  gold: number; hp: number;
  streak: number;           // +3 = 3 wins, -2 = 2 losses
  units: { id: string; star: 1 | 2 | 3; items: string[] }[];   // board + bench
  components: string[];     // unbuilt components held
  items: string[];          // completed items not on a unit
  augments: string[];       // taken, in order
  offered?: string[];       // augment options currently shown
  contested?: string[];     // units the player marked as contested
  mode: "top4" | "first";
};
```
Persist to `localStorage` (wrapped in try/catch). "New game" resets it.

### 6.2 Branch scoring
For each candidate comp `c`:
- **pathFit**: similarity between the player's current units/traits and `c`'s early board at
  the player's current level (and the next level up). Also report `missing`: the units still
  needed for the next board.
- **itemFit**: share of `c`'s core items buildable from held components and items, and which
  components are still missing.
- **predicted**: the model's top-4 probability (or win probability / expected placement) for
  `c`'s final board **with the player's actual augments and components**.
- **reach**: probability of finding `c`'s key units by its spike stage, from the odds model
  (6.3), given gold, level, and copies held; reduced if units are marked contested.
- **score** = predicted outcome x reach, adjusted by pathFit and itemFit. Weights live in
  config and are tuned on golden scenarios (8.2). The display is the expected outcome, not
  the raw score.
Return the top 3 branches with `missing`, `buyNext`, `buildNext`, and explanations.

### 6.3 Roll odds
Markov-chain hit probability for a target unit (or set of acceptable units) given level,
gold, copies held, copies out of the pool (the player can enter "copies seen elsewhere"),
per-slot shop odds by level, and pool sizes. Also a "gold needed for 50/80/95%" helper.

### 6.4 Action advisor: level, roll, or save
Inputs: state, top branch's levelling path, rules, odds. Output one primary action plus a
reason, e.g. "Level to 6. Branch path: level 6 at 3-2. You have 32 gold and 70 HP; rolling
now gives 18% to 2-star Samira." Surface conflicts ("rule says save; HP 24 says roll").

### 6.5 Augment advisor
For each offered augment, re-score branches as if it were taken. Rank by
(a) improvement to the best branch's expected outcome and
(b) **flexibility**: expected best outcome across the top-k branches (a soft max), so an
augment that keeps several good branches open scores well when the plan is undecided.
Show `n` for each augment-comp estimate and fall back per 6.7.

### 6.6 Pivot detector and next checkpoint
- Pivot: suggest switching when another branch beats the current one by a margin for two
  consecutive updates (hysteresis, so the plan does not flip-flop). Show what to buy and sell.
- Next checkpoint: the next key moment (augment at 2-1, 3-2, 4-2; levelling spikes at 3-2,
  4-1, 4-2; carousels) with what to do there, from the branch path and rules.

### 6.7 Fallback ladder
If the exact condition has `n` below a threshold, drop the weakest condition and retry:
augment slot, then augment, then components, then comp only, then style only. Show which
level of the ladder was used.

### 6.8 Explanations
Every engine output includes `why: { text, sources: ["riot"|"metatft"|"rule:<id>"|"odds"],
numbers: {...}, n?: number, fallbackLevel?: number }`. The UI renders these in short form.

---

## 7. UI: layout for one screen, side by side with the game

Target width 420 to 480 px, full height, dark theme, game in borderless windowed mode next to
it. Three zones: **status** (top), **input** (middle), **plan** (bottom, largest). The
recommendation text is the largest type on screen.

```
+--------------------------------------------------+
| 3-2  Lv6 (2/24)  32g  HP70  W3  [Top4|1st]        |  status strip, all editable
+--------------------------------------------------+
| > add unit...                    [type + Enter]   |  quick add (focus with /)
| Katarina** Nasus* Renata* Samira** K'Sante*       |  unit chips: stars, click to edit
| Comp: [Sword][Bow][Belt][Tear]   Items: [IE]      |  component palette, click to add
| Aug: [Aug 2-1] [ - ] [ - ]   Offered: [+]         |  augments taken / offered
+--------------------------------------------------+
|  NEXT: Level to 6 now, keep 30+ gold              |  primary action, biggest text
|  why: path L6 at 3-2 | 32g | HP70 | rule:std-lvl6 |  one-line why, small
+--------------------------------------------------+
|  BRANCH 1  Classical Jhin       Top4 61%  n=812   |
|  Path  L4 ok  L5 ok  L6 2 away  L7 ...            |  progress along the comp path
|  Buy:  Galio, Lucian       Build: Sword+Bow > IE   |
|  BRANCH 2  Choreographer Ahri   Top4 55%  n=640   |  backups, compact
|  BRANCH 3  Juggernaut Vayne     Top4 52%  n=410   |
+--------------------------------------------------+
|  PIVOT? (shown only when triggered)               |
|  CHECKPOINT  3-2 augment: take econ or Jhin item  |
+--------------------------------------------------+
```

**Augment mode** (when offered augments are entered): the plan zone swaps to three ranked
cards, each with the expected change, the best branch it leads to, flexibility, and `n`.

**Keyboard map** (all actions reachable without the mouse):
`/` add unit, `Enter` confirm, `1` `2` `3` set stars on the selected unit, `Del` remove,
`c` components palette, `a` augment mode, `g` gold, `h` HP, `l` level, `s` streak,
`n` next stage, `t` toggle Top4/1st, `x` mark contested, `?` help, `Esc` back.
Fuzzy search on unit, item, and augment names. Typing a number after `g`/`h` sets the value.

**Readability rules:** one primary action at a time; secondary details dimmed; confidence
shown by `n` and a subtle color, not by long text; no scrolling needed for the primary
action and branch 1 at 1080p height. Recompute on every change in under 50 ms.

---

## 8. Testing

### 8.1 Unit tests
- Odds model against hand-checked cases (single slot, multi-roll, pool depletion).
- Component decomposition and item-fit logic.
- Fallback ladder behavior with thin data.
- Rules engine: each rule fires on its conditions only.

### 8.2 Golden scenarios
`app/tests/scenarios/*.json`: 15 to 20 hand-made game states (early, mid, late; strong and
weak; high and low HP; reroll and fast 8) with the recommendation Jason (as the player) agrees
with. The engine must match these or the test explains the difference. Use them to tune 6.2
weights.

**Status (Dec 5): 19 scenarios drafted, all `"status": "proposed"`.** Each has `player_says` (the call in the
player's words), `basis` (rule ids or data it rests on), a state, and `expect`. `tests/golden.test.ts` runs them
and writes `tests/scenarios/REVIEW.md`, one row per scenario with the engine's answer next to the expectation.
Jason approves or changes each one (flip `status` to `approved`, or edit `expect`); until then they are drafts, not
ground truth.
- 15 agree with the engine. 4 differ and are recorded as `known_gap` (the test fails if the engine starts to agree,
  so the note cannot go stale): 05 (a 0.5-point ranking tie between Viego and Sett that the data decides against the
  player) and 08 (the player pushes a round before MetaTFT's median level time; `push_when_winning_with_spare_gold` is
  an unverified guideline and is not implemented).
- **Dec 7 refresh.** MetaTFT's comps were re-read (2.37M analysed, up from 373k; patch still 19.1b): now every S and A
  tier comp, 15 after dropping K/DA Lillia, which shares K/DA Gragas's board. K/DA Neeko is gone and Classical Jhin is
  now named Classical Thresh. Same 4,215 Riot matches relabelled: coverage 53% to 70%, held-out Top 4 AUC 0.597 to
  0.614, win AUC 0.589 to 0.636. Two more scenarios differ since (02, 03: Slayer Viego now ranks first).
- **Final data (Dec 7 evening):** 4,500 more matches (1,500 each from NA, KR, EUW), 8,715 in all. Coverage 72%,
  held-out Top 4 AUC 0.611 and win AUC 0.633, essentially the same as before the pull.
- **Sweep re-run after the refresh:** the margin range (0.01 to 0.12) and the update count are unchanged.
  `WEIGHTS.pathFit` below 0.1 still breaks 3 to 4 scenarios; at 0.15 and above the three ranking gaps (02, 03, 05) would
  all agree and nothing else changes. Jason chose 0.15 on Dec 7, so 02, 03 and 05 now agree and 18 of the 19
  scenarios match the engine (08 still differs). This replaces the pathFit figures and gap counts around it.
- Scenarios 09 and 10 used to differ: with the carry done the engine saved even at 22 HP or 130 gold. It now keeps only
  what interest (50) or the next level on the path needs and spends the rest, or all of it at the low-HP line. It
  gives no roll odds there, because the odds model only counts copies of the carry.
- The scenarios found one engine bug, fixed in `advisor.ts`: with the carry done, the advice said "follow the path"
  but never levelled, and ignored `reroll_three_star_hit_level_up`.
- **Sensitivity** (`tests/sweep.test.ts`, run with `SWEEP=1`; moves one setting and counts scenarios that change):
  `PIVOT_MARGIN` keeps all 19 scenarios from 0.01 to 0.12 (0 and 0.005 break the near-tie scenario 19, 0.2 breaks 11),
  so 0.03 sits inside the range the scenarios allow, but they do not narrow it. `PIVOT_UPDATES`: 1 breaks 12 (one
  round flips the plan) and 3 or more break 11, but both scenarios were built with exactly one extra round, so that
  is by construction, not evidence. `WEIGHTS.pathFit`: 0 breaks 6 scenarios and 0.05 breaks 4, so the path-fit term is
  needed (lower bound about 0.1); from 0.15 up only scenario 05 changes, in the player's favour, which is one
  near-tie and not enough to move the weight. **No setting was changed.** With 19 drafts by one author and none
  approved, the weights stay at their reasoned values until Jason has approved the scenarios.

### 8.3 Pipeline tests
pytest for feature extraction and labeling on a few saved sample matches (anonymized fixtures
committed; raw data stays gitignored).

---

## 9. Deployment and the GitHub Pages page

- `.github/workflows/pages.yml`: on push to `main`, build the Vite app with base `/tft-backseat/app/`,
  assemble `docs/` (landing page) plus `app/dist` into the Pages artifact, deploy.
- Landing page (`docs/`) sections:
  1. What it is and the problem it solves (two or three sentences, then a screenshot)
  2. How to use it: side-by-side setup, entering units, reading the plan, augment mode,
     keyboard map, with screenshots and a worked example game
  3. How it works: data sources (Riot, MetaTFT credit, Community Dragon), rules, odds,
     model, and the **backtest results** with plots
  4. Limits: manual input, end-of-game training data, patch freshness, Set 19 constants status
  5. Links: **open the app**, the GitHub repo
  6. Riot legal boilerplate and credits

---

## 10. Commit strategy

Small commits at each meaningful step, with clear messages, e.g.
`pipeline: add Community Dragon static data export`,
`engine: add Markov roll odds with pool depletion`,
`ui: add status strip with keyboard editing`.
Aim for 30+ commits across the week. Never commit `.env`, raw match data, or API keys.

---

## 11. Schedule (Fri Dec 4 to Wed Dec 9)

| Day | Build | Jason |
|---|---|---|
| Fri 12/4 | Repo scaffold, uv pipeline skeleton, Vite app skeleton, Pages workflow deploying a placeholder, static data export, riot_collect.py | Create the repo; get a dev key |
| Sat 12/5 | Verify Set 19 constants; rules.yaml; odds model + tests; collect MetaTFT comp paths; features + labels on first matches | Run the collector (leave it running, refresh key when it expires) |
| Sun 12/6 | Engine: state, branch scoring, action advisor, explanations; UI: status strip, quick add, chips, palette, plan zone | Play-test the input speed |
| Mon 12/7 | Tables + model + backtest; augment advisor; pivot + checkpoints; fallback ladder; golden scenarios | Write/approve golden scenarios |
| Tue 12/8 | Polish UI and keyboard map; landing page with screenshots and backtest; README | Review the page |
| Wed 12/9 | Final checks (links, Pages up, no secrets in history), submit `submission.txt` | Submit |

**Cut order if behind:** pivot hysteresis polish, augment pairs table, 1st-place mode, win
model. **Never cut:** explanations with sources, odds model, deployed app, Pages page.

---

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Set 19 is new, so data is thin | Shrinkage, fallback ladder, show `n`; keep collecting through Monday |
| Augment order not reliable | Treat as a set; say so on the page |
| Set 19 constants unverified | Warning badge; verify from 19.1 notes before Sunday |
| Mid-week balance patch (19.2 scheduled Dec 15, after the deadline) | Constants are data; re-run export |
| MetaTFT data unavailable or restricted | Expert-lines fallback in the same schema |
| Dev key expiry mid-collection | Resumable collector that stops cleanly on 401/403 |

---

## 13. Open items to verify before relying on them

- [ ] Community Dragon URL and Set 19 key
- [ ] Set 19 shop odds, pool sizes, XP table, streak gold (patch 19.1 notes)
- [ ] Augment order in `tft-match-v1` participants
- [x] League entries return PUUIDs directly (`tft-league-v1` LeagueItem has `puuid`), so no summoner lookup is needed
- Riot APIs used (development key only; no personal/production key needed because the app never calls Riot at runtime):
  `tft-league-v1` (`/tft/league/v1/challenger`, `/grandmaster`, `/master`, platform hosts na1/kr/euw1)
  and `tft-match-v1` (`/tft/match/v1/matches/by-puuid/{puuid}/ids`, `/tft/match/v1/matches/{matchId}`,
  regional hosts americas/asia/europe)
- [ ] Exact conditions of the MetaTFT permission (credit text, committing the JSON)

### Findings from the first real data probe (Fri Dec 4)

- [x] Riot match data confirmed: `tft_set_number == 19`, `queue_id == 1100` (ranked), `game_datetime`
      in epoch ms. `game_version` is `"?"`, so filter by `game_datetime`, not by version.
- [x] **Participants have no `augments` field in Set 19** (checked 5 matches, the word appears
      nowhere in the JSON). Riot-based augment tables, the comp x augment model and the
      data-driven augment ranking (6.5) are **not possible from Riot data**. Augment advice has
      to come from MetaTFT numbers or named rules. State this on the landing page.
- [x] Apex ladders (challenger/grandmaster/master) are empty after the Dec 2 reset. The collector
      seeds from `tft-league-v1/entries/{DIAMOND,EMERALD,PLATINUM}/{I..IV}` instead (Platinum+
      matches MetaTFT's rank filter). Match samples therefore skew lower than the plan's Master+.
- [x] Community Dragon `latest`/`pbe` had no Set 19 on Dec 4, and Riot Data Dragon (`16.23.1`)
      has ids, names, costs and augment text but no trait membership/breakpoints, recipes or
      augment tiers. `uv run tft-enrich` merges Data Dragon with TFT Flow's public Set 19 pages and
      cross-checks the result (see `data/static/set19_validation.json`): 94/94 units agree on
      name and cost, 50/50 traits agree between champion pages and trait pages, 49/49 traits with
      Riot data have breakpoints that match Riot's `tier_total` and per-tier unit counts, all 36
      non-emblem recipes match an independent Community Dragon source, and every unit, item and
      trait id seen on Riot boards exists in the snapshot. Remaining soft spots: 12 augments and 3
      non-combat items have no Data Dragon id (names and tiers only), Mystical Instrument has no
      Riot data (it cannot be fielded), 3 combat-irrelevant items have no id, and 12 augments
      Data Dragon lacks take their text from TFT Flow (7 of them, Pyramid Scheme levels 2-8,
      are copies handed to opponents and flagged `offerable: false`). Augment tiers: 338 names
      match tftactics.gg, 0 conflict, 19 are not listed there (flagged per augment).
      Re-run `uv run tft-static` when Community Dragon publishes Set 19.

### Soft spots re-verified (Fri Dec 4, evening)

- Level 7 shop odds are **16/30/43/10/1**: four Set 19 sites and TFT Flow's Set 18 table agree;
  the lone 19/30/40/10/1 (TFT Analytics) and tftactics.gg's 19/30/35/10/1 (labelled Set 14) were outvoted.
- XP: level 8 is 60 (19.1 notes: +4 over Set 18's 56); levels 9 and 10 stay 68 (unchanged in the notes,
  same in Set 18's table and the wiki). Level 11 has shop odds but no XP source, so it is not modelled.
- Economy (income 2/2/3/4 then 5, interest 1 per 10 up to 5, streak 1/2/3 at 3-4/5/6+, win +1, reroll 2,
  buy XP 4 for 4, free 2 XP, 5-slot shop) is confirmed by several independent guides, and the streak table
  by Riot's own patch 14.1 notes. The 19.1 notes list no change to any of it.
- Still unverified: the unlockable-unit shop weighting (single detailed source; the engine does not use it).


### Pipeline results (Fri Dec 4, evening): first full run
`uv run tft-refresh` rebuilds features, labels, tables, model and export from `data/raw/` in about 8 s
(collection stays separate). First run: 3,085 matches, 24,680 participants (NA, KR, a little EUW).

- **Labels:** 52% of boards match one of the 10 MetaTFT comps at threshold 0.30 (weighted Jaccard, carry
  required); the rest are `other`. Coverage by threshold is printed by `tft-label`. More MetaTFT comps
  would raise coverage.
- **Riot vs MetaTFT comp stats disagree:** on Platinum to Diamond boards the labelled comps top-4 between
  37% and 58%, against MetaTFT's 52% to 57% (Platinum+, 3 days). MetaTFT's stats are about boards its own
  detector assigns, and our sample is a different rank band, so the two should not be mixed in one table.
  Heartsteel Sett is the extreme (Riot 37%, n=319 vs MetaTFT 56.5%): a reroll comp whose label also catches
  boards that stalled. The app shows both and names the source.
- **Survivorship:** final level and carry stars are partly consequences of living longer. Final level is
  excluded from the model; carry stars and items stay and the caveat is written into `backtest.json`.
- **Core items per comp** now come from Riot carry boards (`tables.json: core_items`, with n and lift), which
  fills the itemFit gap that the MetaTFT capture left.
- **Model:** top-4 AUC 0.583 vs 0.52 for the comp-average baseline (held-out, split by match); placement MAE
  1.92 vs 1.99. A modest improvement, not a strong predictor. Augment tables are not built (no augment field).

### Reconciling Riot and MetaTFT (Fri Dec 4, night)
Question: the two sources disagree on comp top-4 rates; can they be combined? Findings (4,215 matches):
- **Riot agrees with itself:** NA vs KR comp ranking has Spearman 0.88 (top 4) and 0.79 (win). The Riot
  signal is stable across regions, so the disagreement is not Riot noise.
- **MetaTFT top-4 rates carry almost no ranking information:** they span 0.524 to 0.565 across the ten comps
  (Riot spans 0.20) and correlate negatively with Riot (about -0.3). As a predictor of held-out Riot boards
  they score worse than the overall mean (log loss 0.6949 vs 0.6927). Not explained by board completeness
  (the sign holds at every similarity cutoff) or by carry star (3-star Sett is still 38% top 4).
- **MetaTFT win rates do agree with Riot:** Spearman 0.88 (NA) and 0.77 (KR); used alone they predict held-out
  boards about as well as Riot's own shrunk rates (0.3502 vs 0.3492).
- **Method (`reconcile.py`):** MetaTFT enters as a covariate in the empirical-Bayes prior for each comp
  (random-effects meta-regression). The slope is fitted and clamped at 0. Result: top 4 gets slope 0 (MetaTFT
  contributes nothing but the mean of the listed comps); win gets slope 1.13 (MetaTFT's ordering is used).
  Each comp's weight on its own Riot data grows with n. `z` flags comps where the sources disagree.
- **Backtest (`source_agreement.json`):** the combined estimate is the best or tied with the best predictor on held-out
  games for both outcomes. With the Riot data cut to 30 matches, carrying the calibration over from a larger
  fit (win: 0.3498 vs 0.3594 for Riot alone) beats refitting on the thin data. That carry-over is not wired in
  yet: it matters after a patch resets the sample, not for this project's final run.
- **Not testable yet:** whether the gap is a rank-band difference (Riot sample is Platinum to Diamond;
  MetaTFT is Platinum+). The collector does not store each player's tier; adding it would test that.
- **In the engine:** `baselinePredict` now uses the reconciled rate (and names both sources, `n`, and any
  disagreement) instead of MetaTFT's published top 4, which would have ranked branches on near-noise.

### Model in the engine (Fri Dec 4, night)
- **Runtime:** `model.ts` (feature scoring, core-item readiness), `trained.ts` (prediction + fallback ladder),
  `engine.ts` (`createEngine` wires the data files). The model is used as a shift on the reconciled comp rate:
  shift = model score for the plan minus the comp's *average model output* (stored as `comp_mean_prediction`).
  Measuring against the score at the average board instead overstated plans (Trickshot Vayne 2-star came out at
  77% against 64% observed): the mean of probabilities is not the probability of the mean.
- **Per-comp star effects:** a shared star effect forced Sett to look like Jhin. Comp x star interactions fixed that
  and improved held-out log loss (top 4: 0.6673 to 0.6652).
- **Core items are out of the model:** held-out top-4 log loss was 0.6652 (own slope per comp), 0.6657 (shared
  slope), 0.6662 (none), and the shared slope was negative (-0.08). Holding the popular carry items does not help
  predict placement beyond the carry's star level. Item readiness stays as build guidance (`itemFit`, `buildNext`)
  and is not scored (`WEIGHTS.itemFit = 0`).
- **Ladder:** comp x carry star when that cell has at least 30 Riot boards, else the reconciled comp rate alone;
  the rung and its n are in every `why`.
- **Bug found by tests:** an item built from two copies of one component was counted buildable with one copy.

### Augment advisor (Sat Dec 5)
- **No outcome data.** Riot Set 19 participants have no augment field, so the comp x augment model in 6.5 cannot be
  built. The advisor ranks on two inputs that are not invented: MetaTFT's expert tier list, and effects read
  from the augment's own text, re-scored by the branch model.
- **Tier list (`data/metatft/augment_tiers.json`):** 360 rows (S 15, A 112, B 173, C 53, D 7) read once from the
  Table view of metatft.com/augments. It is an opinion with no sample size; the UI and page say so. The pipeline
  step `tft-augments` matches names to Set 19 ids: 342 augments get a tier, 3 "Blind Box" rows are ambiguous
  (B, C, C on the page) and get none, 15 MetaTFT names are not in the static data (not enterable), 12 static
  augments have no tier. Augments with no Riot id are keyed `name:<Name>` in pipeline and app.
- **Effects read from text:** gold now (`Gain 24 Gold`, `lose 5 gold`; not conditional, not recurring), free
  units by exact name (`and a Camille`), emblem trait. Applied to the state and scored with the same odds model:
  `delta` = change in the best branch's expected chance, `deltaOpen` = change in the mean of the best three.
  Gold effects come out small (0.3 to 2.6 points). A free unit moves path fit, not `delta`, so path fit and trait fit
  are shown separately. Everything else in the text is listed as not modelled, never as zero.
- **Order:** tier first, then `delta`, then name. A lower tier that beats the leader by `MIN_SHOWN_DELTA`
  (1 point, a display threshold) on the best branch is flagged. Every output carries a `why` with the fallback
  "expert tier only ... no outcome sample (n)".
- **Open:** recurring income (Royalties, Money Monsoon) could be added to projected gold; the 15 missing names
  need a source with ids; the Blind Box rows need the stage filter (not captured).

### Pivot and checkpoints (Sat Dec 5, evening)
- **Follow a plan.** A pivot is a departure from a commitment, so `GameState.plan` (a comp id) is set by the
  player (`follow` on a branch card). Without it there is no pivot, and advice and checkpoints use the top branch.
  Advice, checkpoints and pivots are about the followed comp even when it is not in the top three (it is pinned).
- **Detector (`pivot.ts`):** another branch's score must exceed the plan's by `PIVOT_MARGIN` (0.03) on
  `PIVOT_UPDATES` (2) consecutive updates. An update is a change of stage, units or components
  (`boardSignature`); edits to gold or HP re-check the margin without adding to the count. A different challenger
  restarts the count, losing the lead resets it, and "Not now" holds until the lead disappears. Using `score`
  (which includes the path-fit bonus) puts the cost of leaving a built board into the comparison. Output: buy
  (challenger's `buyNext`), keep (held units on its final board), sell (held units only on the old plan's final
  board). The memory lives in the saved game state; `session.ts` runs the detector after every action.
- **Both numbers are only bracketed.** The margin and update count are hyperparameters with no outcome data behind
  them. The golden scenarios (8.2) allow a margin from 0.01 to 0.12 and do not choose within it; 0.03 stays. The
  update count of 2 is the simplest value that does not flip on one round, not a fitted one.
- **Checkpoints (`checkpoints.ts`):** augment offers (stages read from the static augment list, slots already
  taken skipped), level-ups from MetaTFT's path still ahead of the stage and level (XP gold to buy by then, free XP
  counted), and the rolling window (reach numbers from the branch). No carousels: `constants.json` has no source.
- **Open:** the 16.9-point margin in the demo shows how lopsided an empty followed plan looks; a "plan is dead"
  state (carry copies contested, from `seenElsewhere`) is not wired into the pivot.
