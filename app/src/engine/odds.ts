// Roll odds: chance of finding copies of one champion, with pool depletion, as a function of gold.
//
// Model (documented so the `why` can state it):
//   * A shop has `slots` slots (5). Each slot first picks a cost by the level's odds, then a champion
//     of that cost uniformly among the copies still in the pool (Riot does not publish how a slot
//     picks within a cost; TFTSense and others assume equally likely copies).
//   * Slots within one shop are treated as independent draws from the pool as it stands when you
//     roll (a small approximation: the pool shrinks by at most 4 copies inside one shop).
//   * Between shops the pool is exact: every copy you buy leaves the pool.
//   * Each roll costs `reroll` gold. You buy every target copy you see, up to the copies you still
//     need and the gold you still have. Buying costs `cost` gold per copy.
//   * The shop you already see is not counted; the model starts from your next reroll.

import {
  type Constants,
  CONSTANTS_PATH,
  copiesPerChampion,
  costPoolSize,
  levelIsVerified,
  oddsRow,
} from './constants.ts'
import type { Estimate, Why } from './why.ts'

export type RollTarget = {
  level: number
  /** Cost tier of the target champion, 1 to 5. */
  cost: number
  /** Copies of the target still in the pool (not held by anyone). */
  targetRemaining: number
  /** Copies of every champion of that cost still in the pool, target included. */
  costPoolRemaining: number
}

/** Pool counts from what is known to be out of the pool. */
export function poolCounts(
  c: Constants,
  cost: number,
  targetOut: number,
  costOut: number,
): { targetRemaining: number; costPoolRemaining: number } {
  const targetRemaining = Math.max(0, copiesPerChampion(c, cost) - targetOut)
  const costPoolRemaining = Math.max(targetRemaining, costPoolSize(c, cost) - costOut)
  return { targetRemaining, costPoolRemaining }
}

/** Probability that one shop slot shows the target. */
export function slotProbability(c: Constants, t: RollTarget): number {
  const row = oddsRow(c, t.level)
  if (!row) throw new Error(`no shop odds for level ${t.level}`)
  if (t.cost < 1 || t.cost > 5) throw new Error(`cost ${t.cost} is not shop-rollable`)
  if (t.targetRemaining <= 0 || t.costPoolRemaining <= 0) return 0
  return row[t.cost - 1] * (t.targetRemaining / t.costPoolRemaining)
}

/** P(at least one copy of the target in one fresh shop). */
export function shopHitProbability(c: Constants, t: RollTarget): number {
  const p = slotProbability(c, t)
  return 1 - Math.pow(1 - p, c.shop_odds_pct.slots_per_shop.value)
}

function binomialPmf(n: number, p: number): number[] {
  const out: number[] = []
  let coef = 1
  for (let k = 0; k <= n; k++) {
    out.push(coef * Math.pow(p, k) * Math.pow(1 - p, n - k))
    coef = (coef * (n - k)) / (k + 1)
  }
  return out
}

/**
 * P(finding `need` copies) for every gold budget 0..maxGold in one backward pass.
 * V[g] is the chance of reaching `need` copies when starting with g gold and no copies yet.
 */
export function reachCurve(
  c: Constants,
  t: RollTarget,
  need: number,
  maxGold: number,
  opts: RollOptions = {},
): Float64Array {
  const reroll = c.economy.reroll_cost.value
  const slots = c.shop_odds_pct.slots_per_shop.value
  const buyCost = opts.buyCost ?? t.cost
  const N = Math.max(0, Math.min(need, t.targetRemaining))
  const G = Math.max(0, Math.floor(maxGold))
  // V[k][g]: success probability holding k copies and g gold. Depends only on smaller g.
  const V: Float64Array[] = Array.from({ length: N + 1 }, () => new Float64Array(G + 1))
  V[N].fill(1)
  // Shop distribution given k copies already bought (the pool has shrunk by k).
  const pmfs = Array.from({ length: N }, (_, k) =>
    binomialPmf(slots, slotProbability(c, { ...t, targetRemaining: t.targetRemaining - k, costPoolRemaining: t.costPoolRemaining - k })),
  )
  for (let g = reroll; g <= G; g++) {
    const afterRoll = g - reroll
    const canBuy = Math.floor(afterRoll / buyCost)
    for (let k = N - 1; k >= 0; k--) {
      const pmf = pmfs[k]
      let v = 0
      for (let seen = 0; seen < pmf.length; seen++) {
        const bought = Math.min(seen, N - k, canBuy)
        v += pmf[seen] * V[k + bought][afterRoll - bought * buyCost]
      }
      V[k][g] = v
    }
  }
  return V[0]
}

function oddsWhy(c: Constants, t: RollTarget, extra: Record<string, number | string | boolean>): Why {
  const unverified = !levelIsVerified(c, t.level)
  return {
    summary:
      'Shop odds by level, then a uniform pick among the copies left in the pool; each shop has ' +
      `${c.shop_odds_pct.slots_per_shop.value} slots, and every copy you buy leaves the pool.`,
    sources: [`${CONSTANTS_PATH}:shop_odds_pct`, `${CONSTANTS_PATH}:pool`, `${CONSTANTS_PATH}:economy.reroll_cost`],
    numbers: {
      level: t.level,
      cost: t.cost,
      targetRemaining: t.targetRemaining,
      costPoolRemaining: t.costPoolRemaining,
      ...extra,
    },
    unverified,
  }
}

export type RollOptions = {
  /** Gold to buy each copy; defaults to the champion's cost. */
  buyCost?: number
}

/**
 * Distribution of copies found after spending up to `gold` (rolls plus purchases).
 * Returns P(copies found >= k) for k = 0..need.
 */
export function copiesDistribution(
  c: Constants,
  t: RollTarget,
  need: number,
  gold: number,
  opts: RollOptions = {},
): number[] {
  const reroll = c.economy.reroll_cost.value
  const slots = c.shop_odds_pct.slots_per_shop.value
  const buyCost = opts.buyCost ?? t.cost
  const G = Math.max(0, Math.floor(gold))
  const N = Math.max(0, Math.min(need, t.targetRemaining))
  // mass[g][k]: probability of having g gold left and k copies, before deciding to roll again.
  const mass: number[][] = Array.from({ length: G + 1 }, () => new Array(N + 1).fill(0))
  mass[G][0] = 1
  const done = new Array(N + 1).fill(0) // final copies when we stop (cannot roll or have enough)
  for (let g = G; g >= 0; g--) {
    for (let k = 0; k <= N; k++) {
      const m = mass[g][k]
      if (m === 0) continue
      if (k === N || g < reroll) {
        done[k] += m
        continue
      }
      const remaining = { ...t, targetRemaining: t.targetRemaining - k, costPoolRemaining: t.costPoolRemaining - k }
      const pmf = binomialPmf(slots, slotProbability(c, remaining))
      const afterRoll = g - reroll
      for (let seen = 0; seen < pmf.length; seen++) {
        const canBuy = Math.floor(afterRoll / buyCost)
        const bought = Math.min(seen, N - k, canBuy)
        mass[afterRoll - bought * buyCost][k + bought] += m * pmf[seen]
      }
    }
  }
  // cumulative P(copies >= k)
  const atLeast = new Array(N + 1).fill(0)
  let run = 0
  for (let k = N; k >= 0; k--) {
    run += done[k]
    atLeast[k] = run
  }
  return atLeast
}

/** P(finding at least `need` copies) with `gold` to spend on rolls and purchases. */
export function probabilityOfCopies(
  c: Constants,
  t: RollTarget,
  need: number,
  gold: number,
  opts: RollOptions = {},
): Estimate {
  if (need <= 0) return { value: 1, why: oddsWhy(c, t, { need, gold, note: 'nothing to find' }) }
  if (need > t.targetRemaining) {
    return {
      value: 0,
      why: oddsWhy(c, t, { need, gold, note: 'more copies needed than remain in the pool' }),
    }
  }
  const g = Math.max(0, Math.floor(gold))
  return { value: reachCurve(c, t, need, g, opts)[g], why: oddsWhy(c, t, { need, gold }) }
}

/** Smallest gold budget (rolls + purchases) that reaches `confidence`, or null within `maxGold`. */
export function goldForConfidence(
  c: Constants,
  t: RollTarget,
  need: number,
  confidence: number,
  maxGold = 400,
  opts: RollOptions = {},
): Estimate<number | null> {
  if (need <= 0) return { value: 0, why: oddsWhy(c, t, { need, confidence }) }
  if (need > t.targetRemaining) {
    return { value: null, why: oddsWhy(c, t, { need, confidence, note: 'not enough copies in the pool' }) }
  }
  const curve = reachCurve(c, t, need, maxGold, opts)
  for (let g = 0; g < curve.length; g++) {
    if (curve[g] >= confidence) return { value: g, why: oddsWhy(c, t, { need, confidence, gold: g }) }
  }
  return { value: null, why: oddsWhy(c, t, { need, confidence, maxGold }) }
}

/** Average copies of the target seen per 10 rolls at the pool as it stands (no purchases). */
export function expectedSeenPer10Rolls(c: Constants, t: RollTarget): number {
  return 10 * c.shop_odds_pct.slots_per_shop.value * slotProbability(c, t)
}
