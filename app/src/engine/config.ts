// Tunable engine weights. These are model hyperparameters, not game facts: they are tuned on the
// golden scenarios (tests/golden) and never shown to the player as numbers.

export const WEIGHTS = {
  /** Added to the expected outcome per unit of path fit (0..1). */
  pathFit: 0.1,
  /** Added per unit of item fit (0..1) when a comp has core-item data. */
  itemFit: 0.05,
} as const

/** Number of players in a lobby: a top 4 is 4/8 and a win is 1/8 for an average player. */
export const LOBBY_SIZE = 8

/** Gold confidence levels the UI shows. */
export const CONFIDENCE_LEVELS = [0.5, 0.8, 0.95] as const

/** Buy at most this many "next" units in a suggestion. */
export const MAX_BUY_NEXT = 4
