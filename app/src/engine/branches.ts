// Branch scoring: for each candidate comp, how well the player's board fits, whether its key unit
// is reachable, and the expected outcome. Pure functions; data comes in as arguments.

import { CONFIDENCE_LEVELS, LOBBY_SIZE, MAX_BUY_NEXT, WEIGHTS } from './config.ts'
import { CONSTANTS_PATH, type Constants, copiesPerChampion, oddsRow, roundsInStage } from './constants.ts'
import { goldForConfidence, poolCounts, probabilityOfCopies } from './odds.ts'
import { parseStage } from './stage.ts'
import type { Comp, GameState, StaticData, StaticUnit } from './types.ts'
import type { Why } from './why.ts'

const COPIES_FOR_STAR = { 1: 1, 2: 3, 3: 9 } as const

export type Reach = {
  /** P(finding the missing copies of the carry by the spike), or null when not rollable. */
  value: number | null
  carry: string
  targetStar: 2 | 3
  copiesHeld: number
  copiesNeeded: number
  rollLevel: number
  /** Gold projected to be available for rolling at the spike. */
  budget: number
  roundsToSpike: number
  /** Gold needed for each confidence level in CONFIDENCE_LEVELS (null when out of reach). */
  goldFor: Record<string, number | null>
  needsUnlock: boolean
  why: Why
}

export type Branch = {
  compId: string
  name: string
  /** Expected outcome shown to the player: P(top 4) or P(win), blending reach with the lobby average. */
  expected: number
  /** Ranking value: expected plus fit adjustments. Not shown as a probability. */
  score: number
  pathFit: number
  itemFit: number | null
  reach: Reach
  /** Units on the next level's board that the player does not hold yet. */
  missing: string[]
  /** Units on the current level's board to buy now, most expensive first. */
  buyNext: string[]
  /** Core item components still needed. Empty until a source supplies per-comp core items. */
  buildNext: string[]
  /** Where the data sources disagree about this branch. */
  conflicts: string[]
  why: Why
}

export type Prediction = { p: number; sources: string[]; fallbackLevel: string; n?: number; conflict?: string; place?: number }
/** Swappable: the trained model plugs in here later; until then the MetaTFT comp averages are used. */
export type PredictFn = (comp: Comp, state: GameState) => Prediction

/**
 * Comp-only prediction. With tables loaded it uses the reconciled Riot + MetaTFT rate: MetaTFT's top-4
 * rates do not track Riot's (rank correlation about -0.3) and predict held-out games worse than the
 * overall mean, so the reconciliation fits a zero weight on them, while its win rates agree with Riot's.
 * Without tables it falls back to MetaTFT's published rates and says so.
 */
export const baselinePredict: PredictFn = (comp, state) => {
  const key = state.mode === 'top4' ? 'top4' : 'win'
  const r = comp.outcome?.[key]
  if (r) {
    return {
      p: r.combined,
      sources: ['riot:tables.json', 'metatft:comp_paths.json'],
      fallbackLevel: `comp only (Riot ${comp.outcome!.n} boards, reconciled with MetaTFT; no augment or component conditioning yet)`,
      n: comp.outcome!.n,
      conflict: r.disagree
        ? `Riot (${(r.riot * 100).toFixed(1)}%) and MetaTFT-based expectation (${(r.prior * 100).toFixed(1)}%) disagree for ${comp.name}; showing the Riot-weighted blend.`
        : undefined,
    }
  }
  return {
    p: state.mode === 'top4' ? comp.stats.top4 : comp.stats.win,
    sources: ['metatft:comp_paths.json'],
    fallbackLevel: 'comp only (MetaTFT public averages only; Riot tables not loaded)',
  }
}

export function copiesHeld(state: GameState, unitId: string): number {
  let n = 0
  for (const u of state.units) if (u.id === unitId) n += COPIES_FOR_STAR[u.star]
  return n
}

function heldIds(state: GameState): Set<string> {
  return new Set(state.units.map((u) => u.id))
}

function boardForLevel(comp: Comp, level: number): string[] {
  if (level >= 8) return comp.finalUnits
  const lv = Math.min(7, Math.max(4, level))
  return comp.boards[lv] ?? comp.finalUnits
}

/** Cost-weighted share of the comp's board at the player's level that the player already holds. */
export function pathFit(comp: Comp, state: GameState, cost: (id: string) => number): number {
  const board = boardForLevel(comp, state.level)
  if (board.length === 0) return 0
  const held = heldIds(state)
  let have = 0
  let total = 0
  for (const id of board) {
    const w = cost(id)
    total += w
    if (held.has(id)) have += w
  }
  return total === 0 ? 0 : have / total
}

type RoundTick = { stage: number; round: number }
function nextRound(c: Constants, t: RoundTick): RoundTick {
  return t.round >= roundsInStage(c, t.stage) ? { stage: t.stage + 1, round: 1 } : { stage: t.stage, round: t.round + 1 }
}

/**
 * Gold on hand when the spike round arrives, if nothing is spent on the way (levelling is subtracted
 * separately). Win and streak gold are ignored, so this is a floor.
 */
export function projectGold(c: Constants, state: GameState, spike: string | undefined): { gold: number; rounds: number } {
  const from = parseStage(state.stage)
  const to = spike ? parseStage(spike) : null
  if (!from || !to) return { gold: state.gold, rounds: 0 }
  let gold = state.gold
  let rounds = 0
  let t: RoundTick = { stage: from.stage, round: from.round }
  const { gold_per_10_held, max } = c.economy.interest
  while ((t.stage < to.stage || (t.stage === to.stage && t.round < to.round)) && rounds < 200) {
    t = nextRound(c, t)
    const income = c.economy.base_income.early_rounds[`${t.stage}-${t.round}`] ?? c.economy.base_income.value
    gold += income + Math.min(max, Math.floor(gold / 10) * gold_per_10_held)
    rounds++
  }
  return { gold, rounds }
}

/** Gold spent on XP to get from the current level to `target`, after free XP over `rounds`. */
export function xpGoldToLevel(c: Constants, state: GameState, target: number, rounds: number): number {
  let xp = 0
  for (let l = state.level + 1; l <= target; l++) {
    const need = c.xp.xp_to_reach_level_from_previous[String(l)]
    if (need === undefined) return Number.POSITIVE_INFINITY // level without an XP cost: not modelled
    xp += need
  }
  xp = Math.max(0, xp - (state.xp ?? 0) - c.xp.free_xp_per_round.value * rounds)
  return Math.ceil(xp / c.xp.buy_xp.xp) * c.xp.buy_xp.gold
}

/** The stretch of the game where the comp rolls: from its roll level's spot on MetaTFT's path to the next level-up. */
export function rollWindow(comp: Comp): { start: string | undefined; end: string | undefined } {
  const start = spikeStage(comp)
  return { start, end: comp.levelling[comp.rollLevel + 1] ?? start }
}

function spikeStage(comp: Comp): string | undefined {
  if (comp.levelling[comp.rollLevel]) return comp.levelling[comp.rollLevel]
  const lower = Object.keys(comp.levelling).map(Number).filter((l) => l <= comp.rollLevel).sort((a, b) => b - a)
  return lower.length ? comp.levelling[lower[0]] : undefined
}

export function computeReach(c: Constants, state: GameState, comp: Comp, units: Map<string, StaticUnit>): Reach {
  const carry = units.get(comp.carry)
  const targetStar: 2 | 3 = comp.plan === 'reroll' ? 3 : 2
  const held = copiesHeld(state, comp.carry)
  const needed = Math.max(0, COPIES_FOR_STAR[targetStar] - held)
  const spike = spikeStage(comp)
  // Rolling runs from the spike until the comp's next level-up (MetaTFT's path), so that is the
  // window whose income funds the rolls. Levelling to the roll level is paid first.
  const rollEnd = comp.levelling[comp.rollLevel + 1] ?? spike
  const toSpike = projectGold(c, state, spike)
  const { gold: projected, rounds } = projectGold(c, state, rollEnd)
  const rollLevel = Math.max(comp.rollLevel, state.level)
  const xpGold = xpGoldToLevel(c, state, rollLevel, toSpike.rounds)
  const budget = Math.max(0, Math.floor(projected - (Number.isFinite(xpGold) ? xpGold : 0)))
  // Holding a copy proves the unit is already unlocked.
  const needsUnlock = !!carry?.unlockable && held === 0 && !(state.unlocked ?? []).includes(comp.carry)
  const base = {
    carry: comp.carry,
    targetStar,
    copiesHeld: held,
    copiesNeeded: needed,
    rollLevel,
    budget,
    roundsToSpike: rounds,
    needsUnlock,
  }
  const why: Why = {
    summary:
      `Chance to find ${needed} more ${comp.carryName} (to ${targetStar}-star) while at level ${rollLevel} (${spike ?? 'now'} to ${rollEnd ?? 'now'}): ` +
      `gold projected at ${projected} by ${rollEnd ?? 'now'} (no win or streak gold; assumes the gold above XP all goes to rolling for it), minus ${Number.isFinite(xpGold) ? xpGold : 'n/a'} on XP to level ${rollLevel}.`,
    sources: [`${CONSTANTS_PATH}:shop_odds_pct`, `${CONSTANTS_PATH}:pool`, `${CONSTANTS_PATH}:economy`, `${CONSTANTS_PATH}:xp`, 'metatft:levelling'],
    numbers: { copiesHeld: held, copiesNeeded: needed, rollLevel, projectedGold: projected, xpGold: Number.isFinite(xpGold) ? xpGold : -1, budget, rounds },
    unverified: !c.rounds_per_stage.verified || needsUnlock,
  }
  const empty: Record<string, number | null> = {}
  for (const q of CONFIDENCE_LEVELS) empty[String(q)] = null
  if (!carry || carry.cost < 1 || carry.cost > 5 || !oddsRow(c, rollLevel)) {
    why.fallback = 'carry is not rollable at this level'
    return { ...base, value: null, goldFor: empty, why }
  }
  if (needed === 0) {
    const zero: Record<string, number | null> = {}
    for (const q of CONFIDENCE_LEVELS) zero[String(q)] = 0
    return { ...base, value: 1, goldFor: zero, why }
  }
  // Copies of the carry and of its cost tier that are out of the pool.
  const seen = state.seenElsewhere ?? {}
  const targetOut = held + (seen[comp.carry] ?? 0)
  let costOut = targetOut
  for (const [id, u] of units) {
    if (id === comp.carry || u.cost !== carry.cost) continue
    costOut += copiesHeld(state, id) + (seen[id] ?? 0)
  }
  const pool = poolCounts(c, carry.cost, targetOut, costOut)
  const target = { level: rollLevel, cost: carry.cost, ...pool }
  const p = probabilityOfCopies(c, target, needed, budget)
  const goldFor: Record<string, number | null> = {}
  for (const q of CONFIDENCE_LEVELS) goldFor[String(q)] = goldForConfidence(c, target, needed, q).value
  if (needsUnlock) {
    why.fallback = 'carry is unlockable and not marked unlocked: odds assume a normal draw once unlocked (unlock weighting is unverified)'
  }
  if ((state.contested ?? []).includes(comp.carry) && seen[comp.carry] === undefined) {
    why.fallback = (why.fallback ? why.fallback + '; ' : '') + 'carry marked contested: enter copies seen elsewhere to quantify it'
  }
  why.numbers.copiesOutOfPool = targetOut
  why.numbers.costTierOut = costOut
  return { ...base, value: p.value, goldFor, why }
}

/** How much of the comp's core item set the player has or can build, and what components are still needed. */
export type ItemStatusFn = (comp: Comp, state: GameState) => { fit: number; missingComponents: string[] } | null

export type BranchInput = {
  c: Constants
  stat: StaticData
  comps: Comp[]
  predict?: PredictFn
  itemStatus?: ItemStatusFn
}

export function scoreBranches(input: BranchInput, state: GameState, top = 3): Branch[] {
  const { c, stat, comps } = input
  const predict = input.predict ?? baselinePredict
  const units = new Map(stat.units.map((u) => [u.id, u]))
  const cost = (id: string) => units.get(id)?.cost ?? 1
  const floor = (state.mode === 'top4' ? 4 : 1) / LOBBY_SIZE
  const held = heldIds(state)
  const out: Branch[] = []
  for (const comp of comps) {
    const reach = computeReach(c, state, comp, units)
    const pred = predict(comp, state)
    const r = reach.value ?? 0
    const expected = r * pred.p + (1 - r) * floor
    const fit = pathFit(comp, state, cost)
    const items = input.itemStatus?.(comp, state) ?? null
    const itemFit = items ? items.fit : null
    const score = expected + WEIGHTS.pathFit * fit + (itemFit === null ? 0 : WEIGHTS.itemFit * itemFit)
    const next = boardForLevel(comp, state.level + 1).filter((id) => !held.has(id))
    const nowBoard = boardForLevel(comp, state.level).filter((id) => !held.has(id))
    const buyable = state.level >= 1 ? (oddsRow(c, state.level) ?? []) : []
    const buyNext = nowBoard
      .filter((id) => (buyable[cost(id) - 1] ?? 0) > 0)
      .sort((a, b) => cost(b) - cost(a))
      .slice(0, MAX_BUY_NEXT)
    out.push({
      compId: comp.id,
      name: comp.name,
      expected,
      score,
      pathFit: fit,
      itemFit,
      reach,
      missing: next,
      buyNext,
      buildNext: items ? [...new Set(items.missingComponents)] : [],
      conflicts: pred.conflict ? [pred.conflict] : [],
      why: {
        summary:
          `${comp.name}: ${Math.round(pred.p * 1000) / 10}% ${state.mode === 'top4' ? 'top 4' : 'win'} if its board comes together ` +
          `(${pred.fallbackLevel}), blended with the lobby average ${Math.round(floor * 1000) / 10}% by the chance of reaching it.`,
        sources: [...pred.sources, ...reach.why.sources],
        numbers: {
          predicted: pred.p,
          reach: reach.value ?? -1,
          lobbyAverage: floor,
          pathFit: fit,
          rollLevel: reach.rollLevel,
          copiesPerChampion: carryCopies(c, comp, units),
          comp_top4: comp.stats.top4,
          comp_win: comp.stats.win,
          ...(pred.place !== undefined ? { expectedPlace: pred.place } : {}),
          ...(itemFit !== null ? { itemFit } : {}),
        },
        n: pred.n,
        fallback: pred.fallbackLevel,
        unverified: reach.why.unverified,
      },
    })
  }
  out.sort((a, b) => b.score - a.score)
  return out.slice(0, top)
}

function carryCopies(c: Constants, comp: Comp, units: Map<string, StaticUnit>): number {
  const u = units.get(comp.carry)
  return u && u.cost >= 1 && u.cost <= 7 ? copiesPerChampion(c, u.cost) : 0
}
