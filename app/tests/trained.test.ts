import { describe, expect, it } from 'vitest'
import stat from '../../data/static/set19.json'
import meta from '../../data/metatft/comp_paths.json'
import modelJson from '../../data/processed/model.json'
import tablesJson from '../../data/processed/tables.json'
import { scoreBranches } from '../src/engine/branches.ts'
import { constants as c } from '../src/engine/data.ts'
import { createEngine } from '../src/engine/engine.ts'
import { compileModel, coreItemStatus, delta, logit, score, sigmoid, starScenario } from '../src/engine/model.ts'
import type { GameState, MetaData, ModelData, StaticData, StaticItem, TablesData } from '../src/engine/types.ts'

const S = stat as unknown as StaticData
const T = tablesJson as unknown as TablesData
const MODEL = modelJson as unknown as ModelData
const engine = createEngine({ c, stat: S, meta: meta as unknown as MetaData, tables: T, model: MODEL })
const base: GameState = {
  stage: '3-2', level: 8, gold: 40, hp: 70, streak: 0, units: [], components: [], items: [], augments: [], mode: 'top4',
}
const get = (st: GameState, name: string, input = engine.input) => scoreBranches(input, st, 15).find((b) => b.name === name)!

describe('model arithmetic (hand-checked)', () => {
  const tiny: ModelData = {
    features: ['comp=a', 'carry_star2', 'carry_star3', 'core_items', 'core_items*comp=a', 'carry_star2*comp=a', 'carry_star3*comp=a'],
    comp_ids: ['a'],
    top4: { intercept: 0.1, weights: [0.2, 1.0, 2.0, -0.1, 0.3, -0.5, 0.0] },
    win: { intercept: 0, weights: [0, 0, 0, 0, 0, 0, 0] },
    place: { intercept: 4, weights: [0, -1, -2, 0, 0, 0, 0] },
    comp_feature_means: { a: { carry_star2: 0.8, carry_star3: 0.1, core_items: 1.0 } },
    comp_mean_prediction: { top4: { a: 0.7 }, win: { a: 0.1 }, place: { a: 4.2 } },
  }
  const m = compileModel(tiny)
  it('sums the active weights: 0.1 + 0.2 + 1.0 + 2(-0.1) + 2(0.3) - 0.5 = 1.2', () => {
    expect(score(m, 'top4', 'a', starScenario(2, 2))).toBeCloseTo(1.2, 10)
  })
  it('measures a plan against the comp\'s average prediction: 1.2 - logit(0.7)', () => {
    expect(delta(m, 'top4', 'a', starScenario(2, 2))).toBeCloseTo(1.2 - Math.log(0.7 / 0.3), 10)
  })
  it('measures placement against the average placement: score 4 - 1 - ... in places', () => {
    // place head: intercept 4, star2 -1: a 2-star board scores 3; the comp averages 4.2
    expect(delta(m, 'place', 'a', starScenario(2, 0))).toBeCloseTo(3 - 4.2, 10)
  })
  it('a comp the model has no average for gets no delta', () => {
    expect(delta(m, 'top4', 'zzz', starScenario(2, 2))).toBeNull()
  })
  it('ignores features it does not have (unknown comps contribute only shared terms)', () => {
    expect(score(m, 'top4', 'zzz', starScenario(2, 0))).toBeCloseTo(0.1 + 1.0, 10)
  })
  it('sigmoid and logit are inverses', () => {
    expect(sigmoid(logit(0.37))).toBeCloseTo(0.37, 12)
    expect(sigmoid(0)).toBe(0.5)
  })
})

describe('core item readiness', () => {
  const items = new Map<string, StaticItem>([
    ['IE', { id: 'IE', recipe: ['Bow', 'Rod'] }],
    ['LW', { id: 'LW', recipe: ['Bow', 'Cloak'] }],
    ['DB', { id: 'DB', recipe: ['Sword', 'Sword'] }],
  ])
  const st = (over: Partial<GameState>): GameState => ({ ...base, ...over })
  it('counts an item already on a unit or held', () => {
    const r = coreItemStatus(['IE', 'LW'], st({ units: [{ id: 'u', star: 2, items: ['IE'] }], items: ['LW'] }), items)
    expect(r.have).toEqual(['IE', 'LW'])
    expect(r.ready).toBe(2)
  })
  it('counts an item buildable from held components', () => {
    const r = coreItemStatus(['IE'], st({ components: ['Bow', 'Rod'] }), items)
    expect(r.buildable).toEqual(['IE'])
    expect(r.ready).toBe(1)
  })
  it('never spends one component on two items: one Bow builds IE or LW, not both', () => {
    const r = coreItemStatus(['IE', 'LW'], st({ components: ['Bow', 'Rod', 'Cloak'] }), items)
    expect(r.buildable).toEqual(['IE'])
    expect(r.missing).toEqual(['LW'])
    expect(r.missingComponents).toEqual(['Bow']) // the Cloak is held; the Bow went to IE
  })
  it('lists only the components that are lacking', () => {
    const r = coreItemStatus(['LW'], st({ components: ['Cloak'] }), items)
    expect(r.missingComponents).toEqual(['Bow'])
  })
  it('handles an item built from two copies of the same component', () => {
    expect(coreItemStatus(['DB'], st({ components: ['Sword'] }), items).missingComponents).toEqual(['Sword'])
    expect(coreItemStatus(['DB'], st({ components: ['Sword', 'Sword'] }), items).buildable).toEqual(['DB'])
  })
  it('uses at most three core items', () => {
    expect(coreItemStatus(['IE', 'LW', 'DB', 'X'], base, items).core).toHaveLength(3)
  })
})

describe('trained prediction', () => {
  it('loads with no data problems', () => {
    expect(engine.problems).toEqual([])
  })
  it('reports the ladder rung, its n, and the model source', () => {
    const b = get(base, 'Classical Thresh')
    expect(b.why.sources).toContain('riot:model.json')
    expect(b.why.fallback).toMatch(/^comp x star \(n=\d+\)/)
    expect(b.why.n).toBeGreaterThanOrEqual(30)
  })
  it('does not move the prediction with core items (they do not help the model) but reports item fit', () => {
    const none = get(base, 'Classical Thresh')
    const core = T.core_items!['classical_thresh']
    const items = new Map(S.items!.map((i) => [i.id, i]))
    const comps = core.slice(0, 3).flatMap((id) => items.get(id)!.recipe!)
    const full = get({ ...base, components: comps }, 'Classical Thresh')
    expect(full.why.numbers.predicted).toBe(none.why.numbers.predicted)
    expect(none.itemFit).toBe(0)
    expect(full.itemFit).toBe(1)
    expect(full.buildNext).toEqual([])
  })
  it('matches the observed top-4 rate of the plan cell for the big cells (within 4 points)', () => {
    let checked = 0
    for (const comp of engine.input.comps) {
      const star = comp.plan === 'reroll' ? '3' : '2'
      const cell = T.comp_carry_star![comp.id][star]
      if (cell.n < 300) continue
      const b = get(base, comp.name)
      expect(Math.abs((b.why.numbers.predicted as number) - (cell as unknown as { top4: number }).top4)).toBeLessThan(0.04)
      checked++
    }
    expect(checked).toBeGreaterThanOrEqual(5)
  })
  it('falls down the ladder to comp only when the star cell is thin', () => {
    const thin: TablesData = JSON.parse(JSON.stringify(T))
    thin.comp_carry_star!['classical_thresh']['2'].n = 5
    const e = createEngine({ c, stat: S, meta: meta as unknown as MetaData, tables: thin, model: MODEL })
    const b = get(base, 'Classical Thresh', e.input)
    expect(b.why.fallback).toMatch(/ladder: comp only \(only 5 boards/)
    const comp = e.input.comps.find((x) => x.name === 'Classical Thresh')!
    expect(b.why.numbers.predicted).toBe(comp.outcome!.top4!.combined) // exactly the reconciled comp rate
  })
  it('uses the win model in first mode and gives an expected placement', () => {
    const t = get(base, 'Classical Thresh')
    const f = get({ ...base, mode: 'first' }, 'Classical Thresh')
    expect(f.why.numbers.predicted).not.toBe(t.why.numbers.predicted)
    expect(t.why.numbers.expectedPlace as number).toBeGreaterThan(1)
    expect(t.why.numbers.expectedPlace as number).toBeLessThan(8)
  })
  it('lists the components still needed to build the core items', () => {
    const b = get(base, 'Classical Thresh')
    expect(b.itemFit).toBe(0)
    expect(b.buildNext.length).toBeGreaterThan(0)
    expect(b.buildNext.every((id) => id.startsWith('DA_'))).toBe(true)
  })
  it('keeps scoring all comps inside one frame', () => {
    scoreBranches(engine.input, base, 15)
    const t0 = performance.now()
    scoreBranches(engine.input, base, 15)
    expect(performance.now() - t0).toBeLessThan(16)
  })
})
