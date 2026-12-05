// Pivot detector. A pivot is a departure from a plan the player chose to follow, so there is nothing to detect
// until `state.plan` is set. Another branch has to beat the followed plan's score by PIVOT_MARGIN on PIVOT_UPDATES
// consecutive updates before it is suggested, so a lucky shop does not flip the plan. Scores include a path-fit
// bonus, which is how the cost of leaving a half-built board enters the comparison.

import type { Branch } from './branches.ts'
import { PIVOT_MARGIN, PIVOT_UPDATES } from './config.ts'
import type { Comp, GameState, PivotMemory } from './types.ts'
import type { Why } from './why.ts'

export const freshPivot: PivotMemory = { challenger: null, streak: 0, sig: '', dismissed: false }

/** What counts as a new update: a different round, board or component pile. Edits to gold, HP and the like do not. */
export function boardSignature(state: GameState): string {
  const units = state.units.map((u) => `${u.id}:${u.star}`).sort().join(',')
  return `${state.stage}|${units}|${[...state.components].sort().join(',')}`
}

function best(branches: Branch[], exceptId: string): Branch | undefined {
  let top: Branch | undefined
  for (const b of branches) if (b.compId !== exceptId && (!top || b.score > top.score)) top = b
  return top
}

/** Fold the current state into the memory. Pure: returns the new memory, or the same object when nothing changed. */
export function observePivot(state: GameState, branches: Branch[]): PivotMemory | undefined {
  const prev = state.pivot
  if (!state.plan) return prev
  const plan = branches.find((b) => b.compId === state.plan)
  const mem = prev ?? freshPivot
  const sig = boardSignature(state)
  const next = plan ? best(branches, plan.compId) : undefined
  const beats = !!plan && !!next && next.score - plan.score >= PIVOT_MARGIN
  let out: PivotMemory
  if (!beats || !next) {
    out = { challenger: null, streak: 0, sig, dismissed: false }
  } else if (mem.challenger !== next.compId) {
    out = { challenger: next.compId, streak: 1, sig, dismissed: false }
  } else if (mem.sig !== sig) {
    out = { challenger: next.compId, streak: mem.streak + 1, sig, dismissed: mem.dismissed }
  } else {
    out = mem
  }
  return prev && prev.challenger === out.challenger && prev.streak === out.streak && prev.sig === out.sig && prev.dismissed === out.dismissed ? prev : out
}

export type Pivot = {
  from: Branch
  to: Branch
  /** Score gap (to minus from), in the same units as the branch score. */
  margin: number
  streak: number
  /** Units to buy now for the new plan. */
  buy: string[]
  /** Held units that belong to the old plan's final board but not the new one's. */
  sell: string[]
  /** Held units that stay useful because both final boards use them. */
  keep: string[]
  why: Why
}

export function pivotSuggestion(state: GameState, branches: Branch[], comps: Comp[]): Pivot | null {
  const mem = state.pivot
  if (!state.plan || !mem || !mem.challenger || mem.dismissed || mem.streak < PIVOT_UPDATES) return null
  const from = branches.find((b) => b.compId === state.plan)
  const to = branches.find((b) => b.compId === mem.challenger)
  const fromComp = comps.find((c) => c.id === state.plan)
  const toComp = comps.find((c) => c.id === mem.challenger)
  if (!from || !to || !fromComp || !toComp) return null
  const margin = to.score - from.score
  if (margin < PIVOT_MARGIN) return null
  const held = new Set(state.units.map((u) => u.id))
  const target = new Set(toComp.finalUnits)
  const sell = fromComp.finalUnits.filter((id) => held.has(id) && !target.has(id))
  const keep = toComp.finalUnits.filter((id) => held.has(id))
  return {
    from,
    to,
    margin,
    streak: mem.streak,
    buy: to.buyNext,
    sell,
    keep,
    why: {
      summary: `${to.name} has scored ${(margin * 100).toFixed(1)} points above ${from.name} on ${mem.streak} updates in a row.`,
      sources: ['engine:scoreBranches', 'data/metatft/comp_paths.json'],
      numbers: {
        margin,
        marginNeeded: PIVOT_MARGIN,
        updates: mem.streak,
        updatesNeeded: PIVOT_UPDATES,
        planExpected: from.expected,
        challengerExpected: to.expected,
        planPathFit: from.pathFit,
        challengerPathFit: to.pathFit,
        planReach: from.reach.value ?? 0,
        challengerReach: to.reach.value ?? 0,
      },
      fallback: 'margin and update count are engine parameters: the golden scenarios allow margins from 0.01 to 0.12 but do not choose within it',
      unverified: true,
    },
  }
}
