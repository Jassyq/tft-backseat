import { describe, expect, it } from 'vitest'
import stat from '../../data/static/set19.json'
import meta from '../../data/metatft/comp_paths.json'
import { type Branch, scoreBranches } from '../src/engine/branches.ts'
import { augmentStagesOf, nextCheckpoints } from '../src/engine/checkpoints.ts'
import { buildComps } from '../src/engine/comps.ts'
import { PIVOT_MARGIN, PIVOT_UPDATES } from '../src/engine/config.ts'
import { constants as c } from '../src/engine/data.ts'
import { boardSignature, observePivot, pivotSuggestion } from '../src/engine/pivot.ts'
import type { GameState, MetaData, StaticData } from '../src/engine/types.ts'

const S = stat as unknown as StaticData & { augments: { stages?: string[]; offerable?: boolean }[] }
const { comps } = buildComps(S, meta as unknown as MetaData)
const input = { c, stat: S, comps }
const id = (n: string) => S.units.find((u) => u.name === n)!.id
const own = (n: string, star: 1 | 2 | 3 = 1) => ({ id: id(n), star, items: [] })
const compId = (n: string) => comps.find((x) => x.name === n)!.id
const all = (s: GameState): Branch[] => scoreBranches(input, s, comps.length)

const base: GameState = { stage: '4-2', level: 8, xp: 0, gold: 40, hp: 70, streak: 0, units: [], components: [], items: [], augments: [], mode: 'top4' }
// A board that is clearly Trickshot Vayne, followed while the player's plan is Slayer Viego.
const vayne = [own('Vayne', 2), own('Draven', 2), own('Gnar', 2), own('Olaf'), own('Braum')]
const following: GameState = { ...base, plan: compId('Slayer Viego'), units: vayne }

describe('pivot detector', () => {
  it('has nothing to detect until the player follows a plan', () => {
    expect(observePivot({ ...base, units: vayne }, all({ ...base, units: vayne }))).toBeUndefined()
  })
  it('does not suggest on the first update, only after the margin holds for PIVOT_UPDATES updates', () => {
    const b1 = all(following)
    const winner = [...b1].sort((a, b) => b.score - a.score)[0]
    expect(winner.compId).not.toBe(following.plan) // the scenario really has a better branch
    expect(winner.score - b1.find((b) => b.compId === following.plan)!.score).toBeGreaterThanOrEqual(PIVOT_MARGIN)
    const m1 = observePivot(following, b1)!
    expect(m1).toMatchObject({ challenger: winner.compId, streak: 1 })
    expect(pivotSuggestion({ ...following, pivot: m1 }, b1, comps)).toBeNull()
    // The next update (a new round) with the margin still there reaches the threshold.
    const s2: GameState = { ...following, stage: '4-3', pivot: m1 }
    const m2 = observePivot(s2, all(s2))!
    expect(m2.streak).toBe(PIVOT_UPDATES)
    const pivot = pivotSuggestion({ ...s2, pivot: m2 }, all(s2), comps)!
    expect(pivot.to.compId).toBe(winner.compId)
    expect(pivot.from.compId).toBe(following.plan)
    expect(pivot.margin).toBeGreaterThanOrEqual(PIVOT_MARGIN)
    expect(pivot.why.sources.length).toBeGreaterThan(0)
  })
  it('does not count edits that leave the round, board and components alone', () => {
    const m1 = observePivot(following, all(following))!
    const edited: GameState = { ...following, gold: 55, hp: 50, pivot: m1 }
    expect(boardSignature(edited)).toBe(boardSignature(following))
    expect(observePivot(edited, all(edited))!.streak).toBe(1)
  })
  it('resets when the plan catches up, so one good shop does not flip the plan', () => {
    const m1 = observePivot(following, all(following))!
    // The player finds the followed comp's carry copies and the challenger stops beating it.
    const recovered: GameState = { ...following, stage: '4-3', pivot: m1, units: [...vayne, own('Viego', 3), own('Camille', 2), own('Katarina', 2), own('Kayn', 2), own('Amumu', 2), own('Briar', 2), own('Yasuo', 2), own('Yone', 2)] }
    const m = observePivot(recovered, all(recovered))!
    expect(m.streak).toBeLessThan(2)
  })
  it('restarts the count when a different branch becomes the challenger', () => {
    const m = observePivot({ ...following, stage: '4-3', pivot: { challenger: 'someone_else', streak: 5, sig: 'x', dismissed: false } }, all({ ...following, stage: '4-3' }))!
    expect(m.streak).toBe(1)
  })
  it('stays quiet after the player dismisses it, and re-arms once the lead disappears', () => {
    const s2: GameState = { ...following, stage: '4-3' }
    const m1 = observePivot(following, all(following))!
    const m2 = observePivot({ ...s2, pivot: m1 }, all(s2))!
    expect(pivotSuggestion({ ...s2, pivot: { ...m2, dismissed: true } }, all(s2), comps)).toBeNull()
    const s3: GameState = { ...s2, stage: '4-4', pivot: { ...m2, dismissed: true } }
    expect(observePivot(s3, all(s3))!.dismissed).toBe(true) // same challenger still ahead
    const calm: GameState = { ...base, plan: compId('Trickshot Vayne'), units: vayne, stage: '4-4', pivot: { ...m2, dismissed: true } }
    expect(observePivot(calm, all(calm))).toMatchObject({ challenger: null, streak: 0, dismissed: false })
  })
  it('says what to buy, keep and sell', () => {
    const s: GameState = { ...following, stage: '4-3', units: [...vayne, own('Viego', 1)] }
    const m = observePivot({ ...s, pivot: { challenger: null, streak: 0, sig: '', dismissed: false } }, all(s))!
    const m2 = observePivot({ ...s, stage: '4-4', pivot: m }, all({ ...s, stage: '4-4' }))!
    const p = pivotSuggestion({ ...s, stage: '4-4', pivot: m2 }, all({ ...s, stage: '4-4' }), comps)!
    expect(p.sell).toContain(id('Viego'))
    expect(p.keep).toContain(id('Vayne'))
    expect(p.buy.every((u) => !p.keep.includes(u))).toBe(true)
  })
})

describe('checkpoints', () => {
  const stages = augmentStagesOf(S.augments)
  const comp = comps.find((x) => x.name === 'Trickshot Vayne')!
  const branch = all({ ...base, stage: '3-1', level: 6, units: vayne }).find((b) => b.compId === comp.id)!
  const at = (s: GameState, n = 6) => nextCheckpoints({ c, comp, branch, augmentStages: stages }, s, n)

  it('reads the augment stages from the static data', () => expect(stages).toEqual(['2-1', '3-2', '4-2']))
  it('lists the next augment offer for the slot not yet taken', () => {
    const cps = at({ ...base, stage: '2-5', level: 4, units: vayne })
    expect(cps.find((x) => x.kind === 'augment')?.at).toBe('3-2')
    const taken = at({ ...base, stage: '2-5', level: 4, augments: ['a'], units: vayne })
    expect(taken.find((x) => x.kind === 'augment')?.at).toBe('3-2')
    const two = at({ ...base, stage: '2-5', level: 4, augments: ['a', 'b'], units: vayne })
    expect(two.find((x) => x.kind === 'augment')?.at).toBe('4-2')
  })
  it('marks a checkpoint at the current stage as now', () => {
    const cps = at({ ...base, stage: '3-2', level: 5, augments: ['a'], units: vayne })
    expect(cps.find((x) => x.kind === 'augment')).toMatchObject({ at: '3-2', now: true })
  })
  it('only lists level-ups the player has not reached, with the XP gold to get there', () => {
    const cps = at({ ...base, stage: '3-1', level: 6, units: vayne }, 10).filter((x) => x.kind === 'level')
    expect(cps.length).toBeGreaterThan(0)
    for (const x of cps) {
      const lv = Number(/Level (\d+)/.exec(x.title)![1])
      expect(lv).toBeGreaterThan(6)
      expect(x.why.sources).toContain('data/constants.json:xp')
    }
  })
  it('is sorted by stage and cut to the limit', () => {
    const cps = at({ ...base, stage: '2-1', level: 3, units: vayne }, 4)
    expect(cps.length).toBeLessThanOrEqual(4)
    const keys = cps.map((x) => x.at)
    expect(keys).toEqual([...keys].sort((a, b) => Number(a.replace('-', '')) - Number(b.replace('-', ''))))
  })
  it('describes the rolling window from the branch reach numbers', () => {
    const roll = at({ ...base, stage: '3-1', level: 6, units: vayne }, 10).find((x) => x.kind === 'roll')!
    expect(roll.detail).toMatch(/gold/)
    expect(roll.why.sources.length).toBeGreaterThan(0)
  })
  it('does not ask for more copies when the carry is already at the target star', () => {
    const done: GameState = { ...base, stage: '4-3', level: 8, units: vayne }
    const b = all(done).find((x) => x.compId === comp.id)!
    const roll = nextCheckpoints({ c, comp, branch: b, augmentStages: stages }, done, 10).find((x) => x.kind === 'roll')!
    expect(roll.detail).toMatch(/already hold enough Vayne/)
    expect(roll.detail).not.toMatch(/0 missing/)
  })
  it('never invents a carousel', () => {
    for (const x of at({ ...base, stage: '2-1', level: 3 }, 20)) expect(x.title.toLowerCase()).not.toMatch(/carousel/)
  })
})
