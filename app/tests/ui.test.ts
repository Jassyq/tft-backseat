import { describe, expect, it } from 'vitest'
import stat from '../../data/static/set19.json'
import meta from '../../data/metatft/comp_paths.json'
import { buildComps } from '../src/engine/comps.ts'
import { constants as c } from '../src/engine/data.ts'
import type { MetaData, StaticData } from '../src/engine/types.ts'
import { STORAGE_KEY, initialState, loadState, matchScore, mergeUnits, nextCheckpoint, nextStage, parseQuery, reduce, saveState, search } from '../src/ui/logic.ts'

const S = stat as unknown as StaticData
const id = (n: string) => S.units.find((u) => u.name === n)!.id

describe('reducer', () => {
  it('merges three 1-star copies into one 2-star, keeping their items', () => {
    let s = initialState
    for (let i = 0; i < 3; i++) s = reduce(s, { type: 'addUnit', id: id('Vayne') })
    expect(s.units).toHaveLength(1)
    expect(s.units[0].star).toBe(2)
  })
  it('merges again: nine copies make a 3-star', () => {
    let s = initialState
    for (let i = 0; i < 9; i++) s = reduce(s, { type: 'addUnit', id: id('Vayne') })
    expect(s.units.map((u) => u.star)).toEqual([3])
  })
  it('does not merge different units or two copies', () => {
    const u = mergeUnits([{ id: 'a', star: 1, items: [] }, { id: 'a', star: 1, items: [] }, { id: 'b', star: 1, items: [] }])
    expect(u).toHaveLength(3)
  })
  it('adds a unit at the requested star without merging', () => {
    const s = reduce(initialState, { type: 'addUnit', id: id('Jhin'), star: 2 })
    expect(s.units[0].star).toBe(2)
  })
  it('clamps typed numbers and ignores an invalid stage', () => {
    const s = reduce(initialState, { type: 'set', patch: { level: 40, gold: -5, hp: 250, stage: 'nope', streak: 99 } })
    expect(s).toMatchObject({ level: 11, gold: 0, hp: 100, stage: '2-1', streak: 20 })
  })
  it('steps the stage, rolling into the next stage after the last round', () => {
    expect(nextStage(c, '2-1')).toBe('2-2')
    expect(nextStage(c, '2-7')).toBe('3-1')
    expect(nextStage(c, '1-4')).toBe('2-1')
    expect(nextStage(c, 'bad')).toBe('bad')
  })
  it('taking an augment clears the offered list', () => {
    let s = reduce(initialState, { type: 'addOffered', id: 'A' })
    s = reduce(s, { type: 'addOffered', id: 'B' })
    s = reduce(s, { type: 'addOffered', id: 'A' })
    expect(s.offered).toEqual(['A', 'B'])
    s = reduce(s, { type: 'takeAugment', id: 'B' })
    expect(s.augments).toEqual(['B'])
    expect(s.offered).toEqual([])
  })
  it('keeps the mode on reset', () => {
    const s = reduce({ ...initialState, mode: 'first', gold: 50 }, { type: 'reset' })
    expect(s.mode).toBe('first')
    expect(s.gold).toBe(0)
  })
})

describe('persistence', () => {
  it('round-trips and never throws on bad data', () => {
    const mem: Record<string, string> = {}
    const store = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => void (mem[k] = v) }
    saveState(store, { ...initialState, gold: 42 })
    expect(loadState(store).gold).toBe(42)
    mem[STORAGE_KEY] = '{not json'
    expect(loadState(store)).toEqual(initialState)
    mem[STORAGE_KEY] = JSON.stringify({ stage: 'zz', units: [] })
    expect(loadState(store)).toEqual(initialState)
  })
  it('survives storage that throws or is missing', () => {
    const bad = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('full') } }
    expect(loadState(bad)).toEqual(initialState)
    expect(() => saveState(bad, initialState)).not.toThrow()
    expect(loadState(undefined)).toEqual(initialState)
  })
})

describe('search', () => {
  it('ranks exact and prefix matches first', () => {
    expect(matchScore('vayne', 'Vayne')).toBe(100)
    expect(matchScore('vay', 'Vayne')).toBeGreaterThan(matchScore('ayn', 'Vayne'))
    expect(matchScore('xyz', 'Vayne')).toBe(0)
  })
  it('matches letters in order for fuzzy typing', () => {
    expect(matchScore('vyn', 'Vayne')).toBeGreaterThan(0)
  })
  it('reads a trailing digit as a star level', () => {
    expect(parseQuery('vayne 2')).toEqual({ text: 'vayne', star: 2 })
    expect(parseQuery('vayne')).toEqual({ text: 'vayne' })
    expect(parseQuery('2')).toEqual({ text: '2' })
  })
  it('finds a unit with its star and a component by name', () => {
    const hits = search(S as never, 'vayne 2')
    expect(hits[0]).toMatchObject({ kind: 'unit', name: 'Vayne', star: 2 })
    expect(search(S as never, 'recurve')[0]).toMatchObject({ kind: 'item', detail: 'component' })
  })
  it('finds augments and hides ones that cannot be offered', () => {
    const aug = (S as unknown as { augments: { name: string; offerable: boolean }[] }).augments
    const hidden = aug.find((a) => a.offerable === false)
    if (hidden) expect(search(S as never, hidden.name).some((h) => h.name === hidden.name && h.kind === 'augment')).toBe(false)
    const shown = aug.find((a) => a.offerable !== false)!
    expect(search(S as never, shown.name).some((h) => h.kind === 'augment')).toBe(true)
  })
  it('returns nothing for an empty query', () => {
    expect(search(S as never, '  ')).toEqual([])
  })
})

describe('next checkpoint', () => {
  const comp = buildComps(S, meta as unknown as MetaData).comps.find((x) => x.id === 'trickshot_vayne')!
  it('is the next level-up on the path that is still ahead', () => {
    expect(nextCheckpoint(comp, '3-6')).toEqual({ level: 8, at: '4-2' })
    expect(nextCheckpoint(comp, '4-2')).toEqual({ level: 9, at: '5-3' })
    // a player already above the path's level skips its earlier checkpoints
    expect(nextCheckpoint(comp, '2-1', 8)).toEqual({ level: 9, at: '5-3' })
  })
  it('is null once past the whole path', () => {
    expect(nextCheckpoint(comp, '7-1')).toBeNull()
  })
})

describe('following a plan', () => {
  it('sets the plan and clears the pivot memory', () => {
    const s = { ...initialState, plan: 'a', pivot: { challenger: 'b', streak: 2, sig: 'x', dismissed: false } }
    expect(reduce(s, { type: 'follow', id: 'c' })).toMatchObject({ plan: 'c' })
    expect(reduce(s, { type: 'follow', id: 'c' }).pivot).toBeUndefined()
  })
  it('unfollows with a null id', () => {
    const s = reduce(initialState, { type: 'follow', id: 'a' })
    const out = reduce(s, { type: 'follow', id: null })
    expect(out.plan).toBeUndefined()
    expect(out.pivot).toBeUndefined()
  })
  it('dismisses a pivot suggestion', () => {
    const s = { ...initialState, plan: 'a', pivot: { challenger: 'b', streak: 2, sig: 'x', dismissed: false } }
    expect(reduce(s, { type: 'dismissPivot' }).pivot?.dismissed).toBe(true)
    expect(reduce(initialState, { type: 'dismissPivot' })).toBe(initialState)
  })
  it('a new game clears the plan', () => {
    expect(reduce({ ...initialState, plan: 'a' }, { type: 'reset' }).plan).toBeUndefined()
  })
})

