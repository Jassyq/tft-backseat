import { describe, expect, it } from 'vitest'
import stat from '../../data/static/set19.json'
import meta from '../../data/metatft/comp_paths.json'
import { type Branch, copiesHeld, pathFit, projectGold, scoreBranches, xpGoldToLevel } from '../src/engine/branches.ts'
import { buildComps, planFromStyle } from '../src/engine/comps.ts'
import { constants as c } from '../src/engine/data.ts'
import type { GameState, MetaData, StaticData } from '../src/engine/types.ts'

const S = stat as unknown as StaticData
const M = meta as unknown as MetaData
const { comps, problems } = buildComps(S, M)
const byName = new Map(S.units.map((u) => [u.name, u]))
const id = (n: string) => byName.get(n)!.id
const cost = (i: string) => S.units.find((u) => u.id === i)!.cost
const input = { c, stat: S, comps }

const base: GameState = {
  stage: '3-2', level: 6, gold: 30, hp: 70, streak: 0, units: [], components: [], items: [], augments: [], mode: 'top4',
}
const own = (n: string, star: 1 | 2 | 3 = 1) => ({ id: id(n), star, items: [] })
const get = (bs: Branch[], name: string) => bs.find((b) => b.name === name)

describe('comp loader', () => {
  it('resolves every unit name in the MetaTFT capture', () => {
    expect(problems).toEqual([])
    expect(comps).toHaveLength(15)
  })
  it('takes the carry from the comp name', () => {
    const carries = Object.fromEntries(comps.map((x) => [x.name, x.carryName]))
    expect(carries['Classical Thresh']).toBe('Thresh')
    expect(carries['Heartsteel Sett']).toBe('Sett')
    expect(carries['Trickshot Vayne']).toBe('Vayne')
  })
  it('reads the plan from MetaTFT style', () => {
    const find = (n: string) => M.comps.find((x) => x.name === n)!
    expect(planFromStyle(find('Classical Thresh'))).toMatchObject({ plan: 'fast8', rollLevel: 8 })
    expect(planFromStyle(find('Heartsteel Sett'))).toMatchObject({ plan: 'reroll', rollLevel: 5 })
    expect(planFromStyle(find('Slayer Viego'))).toMatchObject({ plan: 'reroll', rollLevel: 7 })
    expect(planFromStyle({ ...find('Juggernaut Vayne'), style: 'Standard' })).toMatchObject({ plan: 'standard', rollLevel: 8 })
  })
  it('marks unlockable carries', () => {
    expect(comps.find((x) => x.name === 'Swiftstriker Kayle')!.carryUnlockable).toBe(true)
    expect(comps.find((x) => x.name === 'Classical Thresh')!.carryUnlockable).toBe(true)
  })
})

describe('gold projection (hand-checked)', () => {
  it('adds early-round income from the table: 1-4 with 0 gold to 2-1 is +4', () => {
    expect(projectGold(c, { ...base, stage: '1-4', gold: 0 }, '2-1')).toEqual({ gold: 4, rounds: 1 })
  })
  it('adds 5 base income plus interest each round: 2-1 with 10 gold to 2-3 is 10 -> 16 -> 22', () => {
    expect(projectGold(c, { ...base, stage: '2-1', gold: 10 }, '2-3')).toEqual({ gold: 22, rounds: 2 })
  })
  it('caps interest at 5', () => {
    expect(projectGold(c, { ...base, stage: '3-1', gold: 100 }, '3-2').gold).toBe(110)
  })
  it('rolls over into the next stage after 7 rounds', () => {
    expect(projectGold(c, { ...base, stage: '2-7', gold: 0 }, '3-1')).toEqual({ gold: 5, rounds: 1 })
  })
  it('does nothing when the spike is already behind', () => {
    expect(projectGold(c, { ...base, stage: '4-1', gold: 50 }, '3-2')).toEqual({ gold: 50, rounds: 0 })
  })
})

describe('XP cost (hand-checked)', () => {
  it('level 4 to 5 is 10 XP = 12 gold in 4-gold buys', () => {
    expect(xpGoldToLevel(c, { ...base, level: 4 }, 5, 0)).toBe(12)
  })
  it('free XP over two rounds (2 each) leaves 6 XP = 8 gold', () => {
    expect(xpGoldToLevel(c, { ...base, level: 4 }, 5, 2)).toBe(8)
  })
  it('XP already on the bar counts', () => {
    expect(xpGoldToLevel(c, { ...base, level: 4, xp: 8 }, 5, 0)).toBe(4)
  })
  it('level 6 to 8 is 36 + 60 = 96 XP = 96 gold', () => {
    expect(xpGoldToLevel(c, { ...base, level: 6 }, 8, 0)).toBe(96)
  })
  it('a level with no XP cost is not modelled', () => {
    expect(xpGoldToLevel(c, { ...base, level: 10 }, 11, 0)).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('copies and path fit', () => {
  it('counts a 2-star as 3 copies and a 3-star as 9', () => {
    const st = { ...base, units: [own('Thresh'), own('Thresh', 2), own('Thresh', 3)] }
    expect(copiesHeld(st, id('Thresh'))).toBe(1 + 3 + 9)
  })
  it('is 0 with an empty board and 1 with the whole level board', () => {
    const jhin = comps.find((x) => x.name === 'Classical Thresh')!
    expect(pathFit(jhin, base, cost)).toBe(0)
    const full = { ...base, level: 6, units: jhin.boards[6].map((u) => ({ id: u, star: 1 as const, items: [] })) }
    expect(pathFit(jhin, full, cost)).toBe(1)
  })
  it('weights by cost: holding the one expensive unit beats holding the cheap ones', () => {
    const jhin = comps.find((x) => x.name === 'Classical Thresh')!
    const board = jhin.boards[6]
    const costs = board.map(cost)
    const hi = board[costs.indexOf(Math.max(...costs))]
    const lo = board[costs.indexOf(Math.min(...costs))]
    if (cost(hi) === cost(lo)) return
    const a = pathFit(jhin, { ...base, units: [{ id: hi, star: 1, items: [] }] }, cost)
    const b = pathFit(jhin, { ...base, units: [{ id: lo, star: 1, items: [] }] }, cost)
    expect(a).toBeGreaterThan(b)
  })
})

describe('branch scoring', () => {
  it('returns three ranked branches, each with a why', () => {
    const bs = scoreBranches(input, base)
    expect(bs).toHaveLength(3)
    expect(bs[0].score).toBeGreaterThanOrEqual(bs[1].score)
    expect(bs[1].score).toBeGreaterThanOrEqual(bs[2].score)
    for (const b of bs) {
      expect(b.why.summary.length).toBeGreaterThan(10)
      expect(b.why.sources).toContain('metatft:comp_paths.json')
      expect(b.expected).toBeGreaterThanOrEqual(0)
      expect(b.expected).toBeLessThanOrEqual(1)
    }
  })
  it('holding more copies of the carry raises its reach', () => {
    const st = { ...base, stage: '4-2', level: 8 }
    const none = get(scoreBranches(input, st, 15), 'Classical Thresh')!
    const some = get(scoreBranches(input, { ...st, units: [own('Thresh'), own('Thresh')] }, 15), 'Classical Thresh')!
    expect(some.reach.value!).toBeGreaterThan(none.reach.value!)
  })
  it('copies seen elsewhere lower the reach', () => {
    const st = { ...base, stage: '4-2', level: 8, units: [own('Thresh')] }
    const clean = get(scoreBranches(input, st, 15), 'Classical Thresh')!
    const crowded = get(scoreBranches(input, { ...st, seenElsewhere: { [id('Thresh')]: 6 } }, 15), 'Classical Thresh')!
    expect(crowded.reach.value!).toBeLessThan(clean.reach.value!)
  })
  it('a 2-star carry on the board means nothing more to find: reach 1 and expected = predicted', () => {
    const st = { ...base, units: [own('Thresh', 2)] }
    const jhin = get(scoreBranches({ ...input, predict: () => ({ p: 0.6, sources: ['t'], fallbackLevel: 'test' }) }, st, 15), 'Classical Thresh')!
    expect(jhin.reach.value).toBe(1)
    expect(jhin.expected).toBeCloseTo(0.6, 10)
  })
  it('blends toward the lobby average when the carry is only partly reachable (4/8 for top 4, 1/8 for a win)', () => {
    const noGold = { ...base, stage: '4-2', gold: 20, level: 8 }
    const p = () => ({ p: 0.7, sources: ['t'], fallbackLevel: 'test' })
    const t4 = get(scoreBranches({ ...input, predict: p }, noGold, 15), 'Classical Thresh')!
    expect(t4.expected).toBeGreaterThan(0.5)
    expect(t4.expected).toBeLessThan(0.7)
    const first = get(scoreBranches({ ...input, predict: p }, { ...noGold, mode: 'first' }, 15), 'Classical Thresh')!
    expect(first.expected).toBeGreaterThan(0.125)
    expect(first.expected).toBeLessThan(0.7)
  })
  it('flags unlockable carries until the player marks them unlocked', () => {
    const locked = get(scoreBranches(input, base, 15), 'Swiftstriker Kayle')!
    expect(locked.reach.needsUnlock).toBe(true)
    expect(locked.reach.why.fallback).toMatch(/unlock/)
    expect(locked.why.unverified).toBe(true)
    const open = get(scoreBranches(input, { ...base, unlocked: [id('Kayle')] }, 15), 'Swiftstriker Kayle')!
    expect(open.reach.needsUnlock).toBe(false)
  })
  it('treats an unlockable carry the player already holds as unlocked', () => {
    const held = { ...base, units: [...base.units, { id: id('Kayle'), star: 1 as const }] }
    const b = get(scoreBranches(input, held, 15), 'Swiftstriker Kayle')!
    expect(b.reach.needsUnlock).toBe(false)
  })
  it('asks for seen-elsewhere counts when the carry is marked contested', () => {
    const b = get(scoreBranches(input, { ...base, contested: [id('Thresh')] }, 15), 'Classical Thresh')!
    expect(b.reach.why.fallback).toMatch(/contested/)
  })
  it('suggests units to buy now that the shop can show at this level, most expensive first', () => {
    const b = get(scoreBranches(input, { ...base, level: 5 }, 15), 'Classical Thresh')!
    expect(b.buyNext.length).toBeGreaterThan(0)
    const costs = b.buyNext.map(cost)
    expect([...costs].sort((x, y) => y - x)).toEqual(costs)
    expect(b.buyNext.every((u) => !base.units.some((o) => o.id === u))).toBe(true)
  })
  it('gives gold needed for 50/80/95% and they increase', () => {
    const b = get(scoreBranches(input, { ...base, stage: '3-2', gold: 0 }, 15), 'Classical Thresh')!
    const g = b.reach.goldFor
    expect(g['0.5']!).toBeLessThan(g['0.8']!)
    expect(g['0.8']!).toBeLessThan(g['0.95']!)
  })
  it('does not leave itemFit scored while no per-comp item data exists', () => {
    expect(scoreBranches(input, base)[0].itemFit).toBeNull()
  })
  it('scores all comps within one frame (16 ms)', () => {
    scoreBranches(input, base, 15) // warm up
    const t0 = performance.now()
    scoreBranches(input, base, 15)
    expect(performance.now() - t0).toBeLessThan(16)
  })
})

import tablesJson from '../../data/processed/tables.json'
import type { TablesData } from '../src/engine/types.ts'

describe('reconciled Riot + MetaTFT predictions', () => {
  const tables = tablesJson as unknown as TablesData
  const withTables = buildComps(S, M, tables).comps
  const inputT = { c, stat: S, comps: withTables }
  const sett = (st: GameState, i = inputT) => get(scoreBranches(i, st, 15), 'Heartsteel Sett')!

  it('uses the reconciled rate, not MetaTFT top 4, in top-4 mode', () => {
    const comp = withTables.find((x) => x.name === 'Heartsteel Sett')!
    const want = tables.comps[comp.id].reconciled!.top4!.combined
    expect(comp.outcome!.top4!.combined).toBe(want)
    const b = sett({ ...base, units: [own('Sett', 3)], stage: '3-2', level: 5 })
    expect(b.why.numbers.predicted).toBe(want)
    expect(want).not.toBe(comp.stats.top4)
  })
  it('uses the win-rate reconciliation in first mode', () => {
    const comp = withTables.find((x) => x.name === 'Heartsteel Sett')!
    const b = sett({ ...base, mode: 'first', units: [own('Sett', 3)], level: 5 })
    expect(b.why.numbers.predicted).toBe(comp.outcome!.win!.combined)
  })
  it('names both sources and the Riot sample size', () => {
    const b = sett({ ...base, level: 5 })
    expect(b.why.sources).toEqual(expect.arrayContaining(['riot:tables.json', 'metatft:comp_paths.json']))
    expect(b.why.n).toBeGreaterThan(100)
    expect(b.why.fallback).toMatch(/reconciled/)
  })
  it('falls back to MetaTFT rates, and says so, when tables are not loaded', () => {
    const b = get(scoreBranches(input, { ...base, level: 5 }, 15), 'Heartsteel Sett')!
    expect(b.why.fallback).toMatch(/Riot tables not loaded/)
    expect(b.why.n).toBeUndefined()
  })
  it('surfaces a disagreement between the sources on the branch', () => {
    const forced = withTables.map((x) =>
      x.name === 'Heartsteel Sett' ? { ...x, outcome: { n: 400, top4: { ...x.outcome!.top4!, disagree: true } } } : x,
    )
    const b = sett({ ...base, level: 5 }, { ...inputT, comps: forced })
    expect(b.conflicts.join(' ')).toMatch(/disagree/)
  })
})
