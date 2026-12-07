import { describe, expect, it } from 'vitest'
import stat from '../../data/static/set19.json'
import meta from '../../data/metatft/comp_paths.json'
import tiersJson from '../../data/processed/augment_tiers.json'
import { adviseAugments, effectsOf, emblemTraits, freeUnits, goldEffect, type StaticAugment, type TierTable } from '../src/engine/augments.ts'
import { buildComps } from '../src/engine/comps.ts'
import { constants as c } from '../src/engine/data.ts'
import type { GameState, MetaData, StaticData } from '../src/engine/types.ts'

const raw = stat as unknown as StaticData & { augments: (Omit<StaticAugment, 'id'> & { id?: string })[] }
const S = raw
const augments: StaticAugment[] = raw.augments.map((a) => ({ ...a, id: a.id || `name:${a.name}` }))
const units = S.units
const traits = S.traits ?? []
const { comps } = buildComps(S, meta as unknown as MetaData)
const tiers = tiersJson as unknown as TierTable
const input = { branch: { c, stat: S, comps }, units, traits, tiers }
const aug = (name: string, stage?: string) => augments.find((a) => a.name === name && (!stage || a.stages?.includes(stage)))!
const state: GameState = { stage: '2-1', level: 4, gold: 10, hp: 100, streak: 0, units: [], components: [], items: [], augments: [], mode: 'top4' }

describe('reading gold from augment text', () => {
  it('reads a plain gain', () => expect(goldEffect('Gain 24 Gold. Your next augment is one tier lower.').gold).toBe(24))
  it('reads gold inside a list', () => expect(goldEffect('Gain 3 random components, 2 gold, and 1 Reforger.').gold).toBe(2))
  it('reads a cost', () => expect(goldEffect('Gain a random Gold Augment, but lose 5 gold.').gold).toBe(-5))
  it('does not count gold spent on random champions', () => expect(goldEffect('Gain 12 gold of random champions.').gold).toBeNull())
  it('does not model income that recurs', () => {
    expect(goldEffect('Gain 7 gold now and every round for the rest of the game.')).toEqual({ gold: null, recurring: true })
    expect(goldEffect('Every round for the rest of the game, gain 2 gold.').recurring).toBe(true)
  })
  it('ignores conditional gold', () => expect(goldEffect('When you win combat, each surviving champion has a 5% chance to drop 1 gold.').gold).toBeNull())
})

describe('reading units and emblems from augment text', () => {
  it('finds the unit a crown hands over, including names with apostrophes', () => {
    const camille = units.find((u) => u.name === 'Camille')!.id
    expect(freeUnits('Gain a Slayer Emblem, a Titan\'s Resolve, and a Camille.', units)).toEqual([camille])
    expect(freeUnits("Gain a Heartsteel Emblem, a Sparring Gloves, and a K'Sante.", units)).toEqual([units.find((u) => u.name === "K'Sante")!.id])
  })
  it('does not read plain nouns as units', () => expect(freeUnits('Gain a Training Dummy with a Thief\'s Gloves.', units)).toEqual([]))
  it('finds the emblem trait', () => expect(emblemTraits('Gain a Slayer Emblem, a Titan\'s Resolve, and a Camille.', traits)).toEqual(['Slayer']))
  it('parses every static augment without throwing', () => {
    let gold = 0
    for (const a of augments) if (effectsOf(a, units, traits).gold !== null) gold++
    expect(gold).toBeGreaterThan(50)
  })
})

describe('augment advisor', () => {
  const offered = [aug('Advanced Loan', '2-1'), aug('Slayer Crown'), aug('Rolling For Days')]
  const advice = adviseAugments(input, state, offered)
  const byName = (n: string) => advice.find((a) => a.name === n)!

  it('ranks by MetaTFT tier first', () => {
    expect(advice.map((a) => a.tier)).toEqual(['S', 'B', 'B'])
    const order = advice.map((a) => 'SABCD'.indexOf(a.tier ?? 'Z'))
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(advice[0].rank).toBe(1)
  })
  it('puts an augment with no tier last', () => {
    const none = adviseAugments(input, state, [aug('Gain 21 Gold'), aug('Rolling For Days')])
    expect(none[none.length - 1].tier).toBeUndefined()
    expect(none[none.length - 1].notes.join(' ')).toMatch(/no tier/i)
  })
  it('applies gold to the plan and never reports a loss for a gain', () => {
    const loan = byName('Advanced Loan')
    expect(loan.applied).toEqual(['+24 gold'])
    expect(loan.delta).not.toBeNull()
    expect(loan.delta!).toBeGreaterThanOrEqual(0)
  })
  it('reports a cost as a loss and notes the part it cannot value', () => {
    const [box] = adviseAugments(input, { ...state, gold: 30 }, [aug('Blind Box', '2-1')])
    expect(box.delta!).toBeLessThanOrEqual(0)
    expect(box.applied).toEqual(['-5 gold'])
  })
  it('applies a named free unit and shows trait fit for the emblem', () => {
    const crown = byName('Slayer Crown')
    expect(crown.applied).toContain('1 free unit')
    expect(crown.alignment.some((a) => a.trait === 'Slayer')).toBe(true)
    expect(crown.notModelled.join(' ')).toMatch(/emblem/)
  })
  it('says nothing was modelled instead of reporting zero', () => {
    const [x] = adviseAugments(input, state, [aug('Rolling For Days')])
    expect(x.delta).toBeNull()
    expect(x.deltaOpen).toBeNull()
  })
  it('flags a lower tier that helps the best branch more than the leader', () => {
    const [lead, other] = adviseAugments(input, state, [aug('Rolling For Days'), aug('Advanced Loan', '2-1')], { minShownDelta: 0.001 })
    expect(lead.name).toBe('Rolling For Days')
    expect(other.notes.join(' ')).toMatch(/Lower tier than Rolling For Days/)
    const quiet = adviseAugments(input, state, [aug('Rolling For Days'), aug('Advanced Loan', '2-1')])
    expect(quiet[1].notes.join(' ')).not.toMatch(/Lower tier/)
  })
  it('shows the path-fit gain of a free unit on the branches it belongs to', () => {
    // Camille is on Slayer Viego's level 5 board, so score the crown at level 5.
    const crown = adviseAugments(input, { ...state, level: 5 }, offered).find((a) => a.name === 'Slayer Crown')!
    expect(crown.fitChanges.length).toBeGreaterThan(0)
    for (const f of crown.fitChanges) expect(f.to).toBeGreaterThan(f.from)
  })
  it('gives every output a why with sources and an honest fallback', () => {
    for (const a of advice) {
      expect(a.why.sources).toContain('data/static/set19.json:augments')
      expect(a.why.fallback).toMatch(/no augment data|no tier/)
      expect(a.why.n).toBeUndefined()
      expect(a.why.unverified).toBe(true)
    }
  })
  it('notes when the augment is not usually offered at this stage', () => {
    const late = aug('Advanced Loan', '2-1')
    const [a] = adviseAugments(input, { ...state, stage: '4-2' }, [late])
    expect(a.notes.join(' ')).toMatch(/Usually offered at 2-1/)
  })
})
