// Runtime for data/processed/model.json and the core-item readiness check.
//
// The model is fitted on Riot final boards. At run time it is used as a *delta*: how much a plan
// (carry star, core items on the carry) moves the odds relative to the typical board of that comp.
// The comp's own level comes from the reconciled Riot + MetaTFT rate, so MetaTFT's win-rate
// information is not thrown away by a model that only saw Riot.

import type { GameState, LinearHead, ModelData, StaticItem } from './types.ts'

export type Kind = 'top4' | 'win' | 'place'
export type Scenario = { star2: number; star3: number; coreItems: number }

export type CompiledModel = { data: ModelData; index: Map<string, number> }

export function compileModel(data: ModelData): CompiledModel {
  return { data, index: new Map(data.features.map((f, i) => [f, i])) }
}

/** Linear score of a scenario for one comp. Features the model does not have (e.g. for "other") contribute 0. */
export function score(m: CompiledModel, kind: Kind, comp: string, s: Scenario): number {
  const head: LinearHead = m.data[kind]
  const w = (name: string) => {
    const i = m.index.get(name)
    return i === undefined ? 0 : head.weights[i]
  }
  return (
    head.intercept +
    w(`comp=${comp}`) +
    s.star2 * w('carry_star2') +
    s.star3 * w('carry_star3') +
    s.coreItems * w('core_items') +
    s.coreItems * w(`core_items*comp=${comp}`) +
    s.star2 * w(`carry_star2*comp=${comp}`) +
    s.star3 * w(`carry_star3*comp=${comp}`)
  )
}

/** The comp's typical board, as a scenario. */
export function typicalScenario(m: CompiledModel, comp: string): Scenario | null {
  const t = m.data.comp_feature_means[comp]
  return t ? { star2: t.carry_star2, star3: t.carry_star3, coreItems: t.core_items } : null
}

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
export const logit = (p: number) => Math.log(p / (1 - p))

export function starScenario(star: number, coreItems: number): Scenario {
  return { star2: star === 2 ? 1 : 0, star3: star === 3 ? 1 : 0, coreItems }
}

/**
 * How far the scenario sits from the average board of the comp, in the model's own units (log-odds for
 * top4 and win, places for place). The average is the mean of the model's outputs over the comp's boards,
 * so applying this shift to the comp's rate reproduces that rate on an average board.
 */
export function delta(m: CompiledModel, kind: Kind, comp: string, s: Scenario): number | null {
  const mean = m.data.comp_mean_prediction[kind][comp]
  if (mean === undefined) return null
  return score(m, kind, comp, s) - (kind === 'place' ? mean : logit(mean))
}

// ---------- core items ----------

export type CoreItemStatus = {
  core: string[]
  have: string[]
  buildable: string[]
  missing: string[]
  /** Components still needed for the core items that are neither held nor buildable. */
  missingComponents: string[]
  /** Core items held or buildable now. */
  ready: number
}

const CORE_COUNT = 3

/**
 * Which of the comp's core items the player holds, could build from held components, or still lacks.
 * Components are consumed as items are matched, in core-item order, so one component never counts twice.
 */
export function coreItemStatus(core: string[], state: GameState, items: Map<string, StaticItem>): CoreItemStatus {
  const wanted = core.slice(0, CORE_COUNT)
  const owned = new Map<string, number>()
  const bump = (m: Map<string, number>, k: string, d = 1) => m.set(k, (m.get(k) ?? 0) + d)
  for (const u of state.units) for (const it of u.items) bump(owned, it)
  for (const it of state.items) bump(owned, it)
  const pool = new Map<string, number>()
  for (const c of state.components) bump(pool, c)

  const have: string[] = []
  const buildable: string[] = []
  const missing: string[] = []
  const missingComponents: string[] = []
  for (const id of wanted) {
    if ((owned.get(id) ?? 0) > 0) {
      bump(owned, id, -1)
      have.push(id)
      continue
    }
    const recipe = items.get(id)?.recipe
    if (recipe && recipe.length === 2) {
      // count each component by how many copies the recipe needs (an item can use two of the same)
      const need = new Map<string, number>()
      for (const comp of recipe) bump(need, comp)
      const lacking: string[] = []
      for (const [comp, n] of need) {
        const have = pool.get(comp) ?? 0
        for (let i = 0; i < n - have; i++) lacking.push(comp)
      }
      if (lacking.length === 0) {
        for (const comp of recipe) bump(pool, comp, -1)
        buildable.push(id)
        continue
      }
      // take what is held so it is not offered to a later item; list only what is lacking
      for (const [comp, n] of need) bump(pool, comp, -Math.min(n, pool.get(comp) ?? 0))
      missingComponents.push(...lacking)
    }
    missing.push(id)
  }
  return { core: wanted, have, buildable, missing, missingComponents, ready: have.length + buildable.length }
}
