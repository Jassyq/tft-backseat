// The trained prediction: reconciled comp rate, moved by what the model says about the plan.
// Falls down a ladder when the evidence for a condition is thin (PLAN.md 6.7).

import { MIN_CELL_N } from './config.ts'
import { baselinePredict, type PredictFn, type Prediction } from './branches.ts'
import { type CompiledModel, delta, logit, sigmoid, starScenario } from './model.ts'
import type { Comp, TablesData } from './types.ts'

/** Carry star the plan aims for: reroll comps want 3-star, the rest 2-star. */
export function targetStar(comp: Comp): 2 | 3 {
  return comp.plan === 'reroll' ? 3 : 2
}

export type Rung = 'comp x star' | 'comp only'

/**
 * Ladder (PLAN.md 6.7): use the model's carry-star effect when that star cell has enough Riot boards, otherwise
 * fall back to the reconciled comp rate alone. Core items are not a rung: they do not improve the model (train.py).
 */
export function createTrainedPredict(model: CompiledModel, tables: TablesData): PredictFn {
  return (comp, state): Prediction => {
    const kind = state.mode === 'top4' ? 'top4' : 'win'
    const base = baselinePredict(comp, state)
    const reconciled = comp.outcome?.[kind]
    const star = targetStar(comp)
    const starN = tables.comp_carry_star?.[comp.id]?.[String(star)]?.n ?? 0
    const hasMean = model.data.comp_mean_prediction[kind][comp.id] !== undefined

    if (!hasMean || starN < MIN_CELL_N) {
      return { ...base, fallbackLevel: `${base.fallbackLevel}; ladder: comp only (only ${starN} boards with a ${star}-star carry)` }
    }
    const scenario = starScenario(star, 0)
    const d = delta(model, kind, comp.id, scenario)!
    const p = sigmoid(logit(reconciled ? reconciled.combined : base.p) + d)
    const place = delta(model, 'place', comp.id, scenario)
    const compPlace = tables.comps[comp.id]?.avg_place_shrunk
    return {
      p,
      sources: [...base.sources, 'riot:model.json'],
      n: starN,
      conflict: base.conflict,
      place: place !== null && compPlace !== undefined ? compPlace + place : undefined,
      fallbackLevel: `comp x star (n=${starN}): reconciled comp rate shifted by ${d >= 0 ? '+' : ''}${d.toFixed(2)} logit for a ${star}-star carry`,
    }
  }
}
