// Typed view of data/constants.json. The engine takes a Constants value so tests can inject their own.

export type Constants = {
  shop_odds_pct: {
    slots_per_shop: { value: number }
    by_level: Record<string, { cost_1_to_5: number[]; verified: boolean }>
  }
  pool: {
    copies_per_champion_by_cost: Record<string, number>
    unique_champions_by_cost_from_set19_json: Record<string, number>
  }
  xp: {
    xp_to_reach_level_from_previous: Record<string, number>
    buy_xp: { gold: number; xp: number }
    free_xp_per_round: { value: number }
  }
  economy: {
    reroll_cost: { value: number }
    interest: { gold_per_10_held: number; max: number }
  }
}

export const CONSTANTS_PATH = 'data/constants.json'

/** Shop odds for a level as probabilities for costs 1..5, or null when the level has no row. */
export function oddsRow(c: Constants, level: number): number[] | null {
  const row = c.shop_odds_pct.by_level[String(level)]
  return row ? row.cost_1_to_5.map((p) => p / 100) : null
}

export function copiesPerChampion(c: Constants, cost: number): number {
  const n = c.pool.copies_per_champion_by_cost[String(cost)]
  if (n === undefined) throw new Error(`no pool size for cost ${cost}`)
  return n
}

export function uniqueChampions(c: Constants, cost: number): number {
  const n = c.pool.unique_champions_by_cost_from_set19_json[String(cost)]
  if (n === undefined) throw new Error(`no champion count for cost ${cost}`)
  return n
}

/** Total copies of a cost tier when nobody holds anything. */
export function costPoolSize(c: Constants, cost: number): number {
  return copiesPerChampion(c, cost) * uniqueChampions(c, cost)
}

export function levelIsVerified(c: Constants, level: number): boolean {
  return c.shop_odds_pct.by_level[String(level)]?.verified === true
}
