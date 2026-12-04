# CLAUDE.md: working rules for this repo

Read HANDOFF.md (context from the planning chat) and PLAN.md (the build spec, source of truth
for scope, schema, and schedule) before starting any task.

## Rules
- Every number shown to the user must come from data (`data/processed`, `data/metatft`,
  `data/static`) or from `data/rules.yaml` / `data/constants.json` with a `source`. Never
  invent stats, odds, thresholds, or comp names.
- Every engine output carries a `why` (sources, key numbers, `n`, fallback level).
- Game constants are data, not code. If a constant is unverified, mark `verified: false`.
- The engine (`app/src/engine/`) is pure TypeScript with no React imports and has tests.
- No runtime backend and no network calls during play; heavy work stays in the pipeline.
- Respect the MetaTFT permission conditions in `docs/credits.md`; credit MetaTFT wherever
  their data appears.
- Commit small and often with clear messages (the class grades an organic history).
- Python work uses `uv` (`uv run`, `uv add`). Run `uv run pytest` and `npm test` before commits
  that touch the pipeline or engine.
- When data and rules disagree, surface the conflict instead of hiding it.

## Riot API key
- Never ask Jason to paste the key into chat. Never print, log, or commit it.
- Ask for it only when `riot_collect.py` is ready for real requests; Jason writes it into
  `.env` himself. Verify `.env` is gitignored first.
- `data/raw/` is never committed.
- The collector respects rate limits (20/s, 100 per 2 min), honors `Retry-After`, is
  resumable, and stops cleanly on 401/403 with instructions to regenerate the key.
