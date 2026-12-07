import { describe, expect, it } from 'vitest'
import rulesText from '../../data/rules.yaml?raw'
import stat from '../../data/static/set19.json'
import meta from '../../data/metatft/comp_paths.json'
import { advise, pushRatio } from '../src/engine/advisor.ts'
import { scoreBranches } from '../src/engine/branches.ts'
import { buildComps } from '../src/engine/comps.ts'
import { constants as c } from '../src/engine/data.ts'
import { parseRules, ruleIndex } from '../src/engine/rules.ts'
import type { GameState, MetaData, StaticData } from '../src/engine/types.ts'

const S = stat as unknown as StaticData
const { comps } = buildComps(S, meta as unknown as MetaData)
const rules = ruleIndex(parseRules(rulesText))
const input = { c, stat: S, comps, rules }
const id = (n: string) => S.units.find((u) => u.name === n)!.id

const base: GameState = {
  stage: '4-2', level: 7, gold: 70, hp: 70, streak: 0, units: [], components: [], items: [], augments: [], mode: 'top4',
}
const branchFor = (state: GameState, name: string) => scoreBranches({ c, stat: S, comps }, state, 15).find((b) => b.name === name)!
const adviseFor = (state: GameState, name: string, opts = {}) => advise(input, state, branchFor(state, name), opts)

describe('rules file', () => {
  it('loads and indexes every rule', () => {
    expect(rules.size).toBe(23)
    expect(rules.get('fast8_push_threshold')!.status.kind).toBe('derived')
  })
})

describe('push break-even', () => {
  it('is 1.5x from level 7 to 8 for 4-costs (30 / (30 - 10))', () => {
    expect(pushRatio(c, 7)).toBe(1.5)
  })
  it('is 11x from level 8 to 9 (33 / (33 - 30)), so pushing to 9 for 4-costs rarely pays', () => {
    expect(pushRatio(c, 8)).toBeCloseTo(11, 10)
  })
  it('is null where the odds are missing', () => {
    expect(pushRatio(c, 11)).toBeNull()
  })
})

describe('level, roll or save', () => {
  it('levels to 8 when gold is at least 1.5x the XP cost (100 vs 60 gold)', () => {
    const a = adviseFor({ ...base, gold: 100 }, 'Classical Thresh')
    expect(a.action).toBe('level')
    expect(a.reasons.some((r) => r.ruleId === 'fast8_push_threshold')).toBe(true)
  })
  it('holds below the break-even and names the conflict with the path (70 gold vs 60 to level)', () => {
    const a = adviseFor({ ...base, gold: 70 }, 'Classical Thresh')
    expect(a.action).toBe('save')
    expect(a.conflicts.join(' ')).toMatch(/break-even/)
    expect(a.reasons.some((r) => r.ruleId === 'fast8_short_of_threshold_hold')).toBe(true)
  })
  it('rolls at level 8 and reports the odds for the gold it spends', () => {
    const a = adviseFor({ ...base, level: 8, gold: 40 }, 'Classical Thresh')
    expect(a.action).toBe('roll')
    expect(a.roll!.gold).toBe(40)
    expect(a.roll!.chance).toBeGreaterThan(0)
    expect(a.roll!.chance).toBeLessThan(1)
    expect(a.reasons.map((r) => r.text).join(' ')).toMatch(/80% would take about/)
  })
  it('saves when the carry is already 2-star', () => {
    const a = adviseFor({ ...base, level: 8, gold: 50, units: [{ id: id('Thresh'), star: 2, items: [] }] }, 'Classical Thresh')
    expect(a.action).toBe('save')
    expect(a.headline).toMatch(/already at 2-star/)
  })
  it('levels, citing the reroll rule, once a reroll carry is 3-star and the level is affordable', () => {
    const st = { ...base, stage: '3-6', level: 5, gold: 60, units: [{ id: id('Sett'), star: 3 as const, items: [] }] }
    const a = adviseFor(st, 'Heartsteel Sett')
    expect(a.action).toBe('level')
    expect(a.reasons.some((r) => r.ruleId === 'reroll_three_star_hit_level_up')).toBe(true)
  })
  it('keeps saving a 3-star reroll carry when the level is not affordable', () => {
    const st = { ...base, stage: '3-6', level: 5, gold: 2, units: [{ id: id('Sett'), star: 3 as const, items: [] }] }
    expect(adviseFor(st, 'Heartsteel Sett').action).toBe('save')
  })
  it('follows the path to the next level even when the carry is done (no more copies to find)', () => {
    // Jhin is 2-star at level 7; the MetaTFT path says level 8 at 4-2 and 100 gold pays for it.
    const a = adviseFor({ ...base, gold: 100, units: [{ id: id('Thresh'), star: 2, items: [] }] }, 'Classical Thresh')
    expect(a.action).toBe('level')
    expect(a.headline).toMatch(/path says level 8 at 4-2/)
  })
  describe('spare gold once the carry is done', () => {
    const jhin = [{ id: id('Thresh'), star: 2 as const, items: [] }]
    it('keeps what a later level-up on the path costs and rolls the rest', () => {
      // Level 10 is due at 7-1 and costs 68, more than the 50 interest cap.
      const a = adviseFor({ ...base, stage: '6-1', level: 9, gold: 130, units: jhin }, 'Classical Thresh')
      expect(a.action).toBe('roll')
      expect(a.headline).toMatch(/Spend 62 gold on upgrades and keep 68/)
      expect(a.roll).toBeUndefined()
    })
    it('keeps 50 when the path has no later level-up', () => {
      // Renegade Aurora's path ends at level 9.
      const units = [{ id: id('Aurora'), star: 2 as const, items: [] }]
      const a = adviseFor({ ...base, stage: '7-1', level: 9, gold: 130, units }, 'Renegade Aurora')
      expect(a.headline).toMatch(/Spend 80 gold on upgrades and keep 50/)
    })
    it('rolls at the low-HP line even though there are no carry copies left to find', () => {
      const a = adviseFor({ ...base, level: 8, hp: 20, gold: 40, units: jhin }, 'Classical Thresh', { lowHpAt: 30 })
      expect(a.action).toBe('roll')
      expect(a.reasons.some((r) => r.ruleId === 'low_hp_roll_earlier')).toBe(true)
    })
    it('still saves at 50 gold or less', () => {
      expect(adviseFor({ ...base, stage: '6-1', level: 9, gold: 50, units: jhin }, 'Classical Thresh').action).toBe('save')
    })
  })
  it('slow rolls only the gold above 50 for a reroll comp at its level', () => {
    const st = { ...base, stage: '3-2', level: 5, gold: 80 }
    const a = adviseFor(st, 'Heartsteel Sett')
    expect(a.action).toBe('roll')
    expect(a.roll!.gold).toBe(30)
    expect(a.reasons.some((r) => r.ruleId === 'slow_roll_above_fifty')).toBe(true)
  })
  it('holds a reroll comp that is under 50 gold', () => {
    const a = adviseFor({ ...base, stage: '3-2', level: 5, gold: 45 }, 'Heartsteel Sett')
    expect(a.action).toBe('save')
  })
  it('levels on schedule early: MetaTFT path says level 5 at 2-5', () => {
    const a = adviseFor({ ...base, stage: '2-5', level: 4, gold: 30 }, 'Classical Thresh')
    expect(a.action).toBe('level')
    expect(a.headline).toMatch(/2-5/)
  })
  it('saves before the scheduled round and cites interest', () => {
    const a = adviseFor({ ...base, stage: '2-3', level: 4, gold: 30 }, 'Classical Thresh')
    expect(a.action).toBe('save')
    expect(a.reasons.some((r) => r.ruleId === 'interest_stay_on_the_ten')).toBe(true)
  })
  it('warns when levelling costs an interest tier', () => {
    // 30 gold, level 4 -> 5 costs 12: 30 -> 18 drops interest from 3 to 1.
    const a = adviseFor({ ...base, stage: '2-5', level: 4, gold: 30 }, 'Classical Thresh')
    expect(a.reasons.map((r) => r.text).join(' ')).toMatch(/-2 gold per round/)
  })
})

describe('HP conflict', () => {
  const st: GameState = { ...base, stage: '3-2', level: 6, gold: 40, hp: 25 }
  it('does not apply without a player-set low-HP line (no sourced default)', () => {
    expect(adviseFor(st, 'Classical Thresh').reasons.some((r) => r.ruleId === 'low_hp_roll_earlier')).toBe(false)
  })
  it('rolls early when HP is under the line, and shows the disagreement', () => {
    const a = adviseFor(st, 'Classical Thresh', { lowHpAt: 30 })
    expect(a.action).toBe('roll')
    expect(a.conflicts.join(' ')).toMatch(/HP 25/)
    expect(a.reasons.some((r) => r.ruleId === 'low_hp_roll_earlier')).toBe(true)
  })
  it('stays quiet when HP is above the line', () => {
    expect(adviseFor({ ...st, hp: 60 }, 'Classical Thresh', { lowHpAt: 30 }).action).not.toBe('roll')
  })
})

describe('why', () => {
  it('lists rule and data sources and flags unverified rules', () => {
    const a = adviseFor({ ...base, gold: 70 }, 'Classical Thresh')
    expect(a.why.sources.some((s) => s.startsWith('rule:'))).toBe(true)
    expect(a.why.sources).toContain('metatft:levelling')
    expect(a.why.numbers.gold).toBe(70)
  })
})
