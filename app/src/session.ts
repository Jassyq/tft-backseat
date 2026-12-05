// Connects the reducer to the engine: after each action the pivot detector looks at the new state, so the
// hysteresis memory (how many updates in a row another branch has led) lives in the saved game state.
import { constants, engine } from './data.ts'
import { scoreBranches, type Branch } from './engine/branches.ts'
import { observePivot } from './engine/pivot.ts'
import type { GameState } from './engine/types.ts'
import { reduce, type Action } from './ui/logic.ts'

const cache = new WeakMap<GameState, Branch[]>()

/** Every branch scored for this state (ten comps, about a millisecond each). Cached by state identity. */
export function evaluate(state: GameState): Branch[] {
  let hit = cache.get(state)
  if (!hit) {
    hit = scoreBranches(engine.input, state, engine.input.comps.length)
    cache.set(state, hit)
  }
  return hit
}

export function sessionReducer(state: GameState, action: Action): GameState {
  const next = reduce(state, action)
  if (!next.plan || action.type === 'dismissPivot') return next
  const memory = observePivot(next, evaluate(next))
  if (memory === next.pivot) return next
  const out = { ...next, pivot: memory }
  cache.set(out, evaluate(next))
  return out
}

export { constants }
