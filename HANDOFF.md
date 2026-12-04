# HANDOFF: context from the planning chat

You (Claude Code) are continuing a planning conversation Jason had with Claude on claude.ai.
This file is that conversation's memory. Read it together with **PLAN.md** (the build spec,
source of truth) and **CLAUDE.md** (working rules). Then start at "Your first session" below.

## Who and what
- **Jason** (GitHub: `Jassyq`), 4th-year UCSD data science student. This is his **DSC 190
  (Tools of the Trade) final project**, worth 20% of the grade. Instructor: Dr. Justin Eldridge.
- **Due Wed Dec 9, 2026** (late deadline Thu Dec 10). Today is Fri Dec 4. Time is tight; favor
  a working deployed app over extra features. Follow the cut order in PLAN.md section 11.
- Course spec: `assignments/final_project/README.md` in
  `https://github.com/dsc-courses/dsc190-tools-2026-fa`. Option chosen: **web app**.
  AI agents are explicitly encouraged for this project.

## The product (agreed with Jason)
**TFT Backseat**: a backseat coach for Teamfight Tactics **Set 19 (Prismatic Tour, launched
Dec 2, 2026; current patch 19.1b)** that "plays like an almost all-knowing top player" and
advises Jason based on what he has. Decisions Jason confirmed:
- **Every recommendation comes from data or a named rule and must make sense**, with a short
  "why" and the sample size.
- **Manual input.** Jason types and clicks what he has (units, stars, components, items,
  augments, gold, level, HP, streak). No game monitoring: Riot blocks game-memory access for
  unknown third-party apps (since Oct 6, 2026), Overwolf needs approval and is Windows-only, and
  screenshot CV is out of scope this week.
- **Same computer, side by side.** Jason plays TFT in **borderless windowed** mode with the app
  in a narrow column (420 to 480 px) next to it. Not a phone app.
- **Progressive game plan, not round-by-round prompts.** The plan updates whenever he adds
  something, plus a "next checkpoint" line for predictable moments (augments 2-1/3-2/4-2,
  levelling spikes, carousels).
- **Reachable beats ideal.** Rank branches by Jason's expected outcome from his current state,
  i.e. the closest high-performing comp he can actually get to, not the top comp overall.
  Toggle: play for top 4 (default) vs play for 1st.
- **Very fast.** Static web app, no runtime backend, all heavy work offline. Each update under
  16 ms. Hosted on **GitHub Pages** (installable as a PWA). Jason asked whether Pages limits
  the tool; it does not for this design (1 GB site cap, 100 GB/month soft bandwidth).

## Data decisions (and why)
- **Riot API** (dev key only): end-of-game data per player: placement, level, final units with
  stars and items, traits, augments, gold left, last round. **No early/mid-game boards.**
  Jason knows this. Riot data is for the trained placement model and conditional tables.
- **MetaTFT** (`metatft.com/comps`): **Jason says he has permission** to use their data.
  Public comp pages (expand a comp) show early boards at levels 4/5/6/7 with round win rates,
  levelling path, final level distribution, carousel priority, avg placement/top 4/win/pick
  rate. Their separate "Early Comps" tier list is gated (MetaTFT app or Patreon). Their ToS
  (section 6.1) says site data is MetaTFT's property, so follow the permission's conditions.
  **Ask Jason for the exact permission conditions** (credit text, whether the JSON may be
  committed) and record them in `docs/credits.md`.
  MetaTFT supplies the **path structure** (early-to-mid transitions), not model training rows
  (it is aggregates: about 30 comps x 4 boards).
- **Community Dragon** for static set data (units, traits, item recipes, augments).
- **Guides** for fundamentals (levelling and econ lines); see PLAN.md 4.4.
- Example from MetaTFT on Dec 4 (patch 19.1b, Platinum+, about 358k comps): Classical Jhin
  (Fast 8), avg place 4.23, top 4 54.7%; level-4 board Katarina, Nasus, Renata Glasc, Samira
  (48.8% round WR); levelling 4@2-2, 5@2-5, 6@3-2, 7@3-6, 8@4-2, 9@5-3. Use as a schema
  sanity check only; re-collect real data.

## Riot API facts (verified during planning)
- Endpoints: `tft-league-v1` `/tft/league/v1/challenger|grandmaster|master` on platform hosts
  (`na1`, `kr`, `euw1`); entries include `puuid` directly. `tft-match-v1`
  `/tft/match/v1/matches/by-puuid/{puuid}/ids` and `/tft/match/v1/matches/{matchId}` on
  regional hosts (`americas`, `asia`, `europe`).
- Dev key: expires every 24 hours; limits 20 requests/second and 100 requests per 2 minutes.
  No personal/production key is needed because the app never calls Riot at runtime.
- Unverified: whether `augments` is in pick order. Check on real matches first.

## API key protocol (important)
- Jason already has a dev key. **Never ask him to paste it into the chat**, and never print,
  log, or commit it.
- **When to ask:** only when `riot_collect.py` is written and tested against mocks, and you
  are ready to fetch real data. At that point, ask Jason to put the key in `.env` himself:
  `echo 'RIOT_API_KEY=RGAPI-...' > .env && chmod 600 .env` (or create it from `.env.example`).
  Confirm `.env` is in `.gitignore` and does not show in `git status` before he does.
- The collector reads the key from `.env`/environment. On 401/403 it stops cleanly and tells
  Jason: "Key expired. Regenerate it at developer.riotgames.com, update .env, and rerun."
  It resumes from files already in `data/raw/`.
- If the key is ever exposed, tell Jason to click "Regenerate API Key" in the developer portal.

## Browser work
Collecting MetaTFT comp paths needs a browser. If you have browser tools in this session, use
them gently (low volume, no rapid-fire requests). If not, tell Jason; he can have Claude do it
in his claude.ai "dsc190" project chat using his Chrome, and save the result to
`data/metatft/comp_paths.json`. Until then, build against the schema in PLAN.md 4.3 with a
small expert-written sample so nothing blocks.

## Your first session
1. Confirm with Jason that the current folder is where the project should live. If it is not
   a git repo yet: `git init`, then offer to create the public GitHub repo
   `Jassyq/tft-backseat` with `gh repo create tft-backseat --public --source . --push`
   (ask before creating it; check `gh auth status` first).
2. Create `.gitignore` (`.env`, `data/raw/`, `node_modules/`, `.venv/`, `__pycache__/`,
   `app/dist/`) and `.env.example` (`RIOT_API_KEY=`). Commit PLAN.md, CLAUDE.md, HANDOFF.md.
3. Do Friday's tasks from PLAN.md section 11: uv pipeline skeleton, Vite + React + TS app
   skeleton, Pages workflow deploying a placeholder (confirm the live URL), `static_data.py`
   (verify the Community Dragon URL and Set 19 key), `riot_collect.py`. Commit after each step.
4. When the collector is ready, follow the API key protocol, fetch about 5 matches, check the
   augment order, report back, then start the full collection and leave it running.
5. Ask Jason for the MetaTFT permission conditions and the Set 19 constants check (patch 19.1
   notes: shop odds, pool sizes, XP table, streak gold).

Talk to Jason plainly and briefly. He is comfortable with code and data science, prefers
direct answers, and wants to know when a decision is his to make.
