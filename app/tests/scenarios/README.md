# Golden scenarios

Hand-made game states with the call the player would make. They are the check that the engine's advice looks
like a person's, and the only place the untuned settings (pivot margin, path-fit weight) are tested.

## Format

One JSON file per scenario, `NN-short-name.json`:

| field | meaning |
|---|---|
| `id`, `title` | file name without `.json`; the call in one line |
| `status` | `proposed` (drafted by Claude) or `approved` (Jason agrees this is the right call) |
| `player_says` | the call, in the player's words |
| `basis` | rule ids from `data/rules.yaml`, MetaTFT paths or data files the call rests on |
| `state` | `stage`, `level`, `xp`, `gold`, `hp`, `streak`, `units` (`"Vayne 2"` = 2-star), `components`, `augments`, `offered` (names) |
| `follow` | comp name the player has chosen to follow (needed for pivots) |
| `history` | earlier updates (patches over `state`, oldest first), so the pivot detector sees more than one round |
| `low_hp_at` | the player's own low-HP line, when the scenario uses it |
| `expect` | any of `action`, `top_branch_in`, `top_branch_not`, `pivot` (`none` or a comp), `first_checkpoint`, `first_augment_in`, `first_augment_not` |
| `known_gap` | set when the engine disagrees and the expectation stays as the player stated it; the note says why |

## Running

```bash
npm test                                         # every scenario must agree, or carry a known_gap that still differs
GOLDEN_WRITE=1 npx vitest run tests/golden.test.ts   # rewrite REVIEW.md
SWEEP=1 npx vitest run tests/sweep.test.ts           # move one engine setting at a time and list scenarios that change
```

`REVIEW.md` has one row per scenario: the state, what the player says, what the engine says and whether they agree.

## Approving

Read `REVIEW.md`. For each row either leave it, change `expect`, or set `"status": "approved"`. A scenario that
the engine fails should never be edited to match the engine: record the difference in `known_gap` and decide
separately whether the engine or the expectation is wrong.
