// Golden scenarios: hand-made game states with the call a player would make. See tests/scenarios/README.md.
// A scenario runs through the same code path as the app (the session reducer, then the engine), and each
// expectation is compared with what the engine says.
import { adviseAugments } from '../src/engine/augments.ts'
import { advise } from '../src/engine/advisor.ts'
import { nextCheckpoints } from '../src/engine/checkpoints.ts'
import { pivotSuggestion } from '../src/engine/pivot.ts'
import type { GameState } from '../src/engine/types.ts'
import { augment, augmentStages, augmentTiers, constants, engine, rules, S } from '../src/data.ts'
import { evaluate, sessionReducer } from '../src/session.ts'
import { initialState } from '../src/ui/logic.ts'

export type ScenarioState = {
  stage: string
  level: number
  xp?: number
  gold: number
  hp: number
  streak?: number
  /** "Vayne 2" is a 2-star Vayne; no number means 1-star. */
  units?: string[]
  components?: string[]
  augments?: string[]
  offered?: string[]
  mode?: 'top4' | 'first'
}

export type Expect = {
  action?: 'level' | 'roll' | 'save'
  top_branch_in?: string[]
  top_branch_not?: string[]
  /** "none" or the comp the pivot detector should suggest. */
  pivot?: string
  first_checkpoint?: 'augment' | 'level' | 'roll'
  first_augment_in?: string[]
  first_augment_not?: string[]
}

export type Scenario = {
  id: string
  title: string
  /** proposed = drafted for the player to review; approved = the player agrees with the expectation. */
  status: 'proposed' | 'approved'
  player_says: string
  basis: string[]
  /** Comp the player follows (by name). */
  follow?: string
  /** The player's own "low HP" line, for scenarios that test it. */
  low_hp_at?: number
  /** Earlier updates in the same game, as changes to `state`, oldest first. They feed the pivot detector. */
  history?: Partial<ScenarioState>[]
  state: ScenarioState
  expect: Expect
  /** Set when the engine is known to disagree with an expectation. The test then requires the disagreement to remain. */
  known_gap?: string
}

const unitByName = new Map(S.units.map((u) => [u.name, u.id]))
const compByName = new Map(engine.input.comps.map((c) => [c.name, c.id]))
const componentByName = new Map((S.items ?? []).filter((i) => i.kind === 'component' && i.name).map((i) => [i.name!, i.id]))

function need<T>(m: Map<string, T>, name: string, what: string): T {
  const v = m.get(name)
  if (v === undefined) throw new Error(`unknown ${what} "${name}"`)
  return v
}

function toState(s: ScenarioState): Partial<GameState> {
  const units = (s.units ?? []).map((u) => {
    const m = /^(.*?)\s+([123])$/.exec(u)
    const name = m ? m[1] : u
    return { id: need(unitByName, name, 'unit'), star: (m ? Number(m[2]) : 1) as 1 | 2 | 3, items: [] }
  })
  const aug = (n: string) => {
    const hit = S.augments.find((a) => a.name === n && (a.stages ?? []).includes(s.stage)) ?? S.augments.find((a) => a.name === n)
    if (!hit) throw new Error(`unknown augment "${n}"`)
    return hit.id
  }
  return {
    stage: s.stage,
    level: s.level,
    xp: s.xp ?? 0,
    gold: s.gold,
    hp: s.hp,
    streak: s.streak ?? 0,
    units,
    components: (s.components ?? []).map((n) => need(componentByName, n, 'component')),
    augments: (s.augments ?? []).map(aug),
    offered: (s.offered ?? []).map(aug),
    mode: s.mode ?? 'top4',
  }
}

export type Outcome = {
  action: string
  headline: string
  topBranches: string[]
  focus: string
  pivot: string
  firstCheckpoint?: string
  augmentOrder?: string[]
  margin?: number
}

export function run(s: Scenario): Outcome {
  let state: GameState = { ...initialState }
  const plan = s.follow ? need(compByName, s.follow, 'comp') : undefined
  if (plan) state = { ...state, plan }
  for (const patch of [...(s.history ?? []).map((h) => ({ ...s.state, ...h })), s.state]) {
    state = sessionReducer(state, { type: 'set', patch: toState(patch) })
  }
  const all = evaluate(state)
  const planBranch = plan ? all.find((b) => b.compId === plan) : undefined
  const focus = planBranch ?? all[0]
  const comp = engine.input.comps.find((c) => c.id === focus.compId)!
  const advice = advise({ c: constants, stat: S, comps: engine.input.comps, rules }, state, focus, s.low_hp_at ? { lowHpAt: s.low_hp_at } : {})
  const pivot = plan ? pivotSuggestion(state, all, engine.input.comps) : null
  const cps = nextCheckpoints({ c: constants, comp, branch: focus, augmentStages }, state, 3)
  const offered = (state.offered ?? []).map((id) => augment(id)).filter((a): a is NonNullable<typeof a> => !!a)
  const augs = offered.length ? adviseAugments({ branch: engine.input, units: S.units, traits: S.traits ?? [], tiers: augmentTiers }, state, offered) : undefined
  return {
    action: advice.action,
    headline: advice.headline,
    topBranches: all.slice(0, 3).map((b) => b.name),
    focus: focus.name,
    pivot: pivot ? pivot.to.name : 'none',
    firstCheckpoint: cps[0]?.kind,
    augmentOrder: augs?.map((a) => a.name),
    margin: pivot?.margin,
  }
}

/** What differs between the expectation and the engine, as readable lines. Empty means they agree. */
export function mismatches(s: Scenario, o: Outcome): string[] {
  const e = s.expect
  const out: string[] = []
  if (e.action && e.action !== o.action) out.push(`action: expected ${e.action}, engine says ${o.action} ("${o.headline}")`)
  if (e.top_branch_in && !e.top_branch_in.includes(o.topBranches[0])) out.push(`top branch: expected one of ${e.top_branch_in.join(' / ')}, engine ranks ${o.topBranches.join(', ')}`)
  if (e.top_branch_not && e.top_branch_not.includes(o.topBranches[0])) out.push(`top branch: ${o.topBranches[0]} should not be first`)
  if (e.pivot && e.pivot !== o.pivot) out.push(`pivot: expected ${e.pivot}, engine says ${o.pivot}`)
  if (e.first_checkpoint && e.first_checkpoint !== o.firstCheckpoint) out.push(`first checkpoint: expected ${e.first_checkpoint}, engine says ${o.firstCheckpoint}`)
  if (e.first_augment_in && !(o.augmentOrder && e.first_augment_in.includes(o.augmentOrder[0]))) out.push(`first augment: expected one of ${e.first_augment_in.join(' / ')}, engine ranks ${o.augmentOrder?.join(', ')}`)
  if (e.first_augment_not && o.augmentOrder && e.first_augment_not.includes(o.augmentOrder[0])) out.push(`first augment: ${o.augmentOrder[0]} should not be first`)
  return out
}
