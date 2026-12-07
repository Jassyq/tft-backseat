// Tunable engine weights. These are model hyperparameters, not game facts: they are tuned on the
// golden scenarios (tests/golden) and never shown to the player as numbers.

export const WEIGHTS = {
  /** Added to the expected outcome per unit of path fit (0..1). */
  pathFit: 0.15,
  /**
   * Item fit is reported (buildNext) but not scored: on held-out Riot boards the carry's popular items do not
   * improve the placement model, and their fitted effect is slightly negative. See train.py ITEM_MODE.
   */
  itemFit: 0,
} as const

/** Number of players in a lobby: a top 4 is 4/8 and a win is 1/8 for an average player. */
export const LOBBY_SIZE = 8

/** Gold confidence levels the UI shows. */
export const CONFIDENCE_LEVELS = [0.5, 0.8, 0.95] as const

/** Buy at most this many "next" units in a suggestion. */
export const MAX_BUY_NEXT = 4

/** A (comp, star, items) cell needs at least this many Riot boards before the model's effect is trusted; below it the ladder drops a condition. */
export const MIN_CELL_N = 30

/**
 * An augment that is lower in MetaTFT's tiers is flagged when it adds at least this much (a probability, so 0.01 = one
 * point) more to the player's top branch than the leading augment. A display threshold, not a model parameter.
 */
export const MIN_SHOWN_DELTA = 0.01

/**
 * Pivot hysteresis. These are tunable engine parameters, not game facts, and are not fitted to data (the golden
 * scenarios in tests/scenarios only bracket the margin: 0.01 to 0.12 keeps all of them, see PLAN 8.2): another branch must beat the followed plan's score by this much...
 */
export const PIVOT_MARGIN = 0.03
/** ...on this many consecutive updates (updates that change the stage, units or components) before a pivot is suggested. */
export const PIVOT_UPDATES = 2
