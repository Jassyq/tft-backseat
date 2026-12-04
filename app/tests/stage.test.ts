import { describe, expect, it } from 'vitest'
import { compareStages, parseStage } from '../src/engine/stage'

describe('parseStage', () => {
  it('parses stage-round strings', () => {
    expect(parseStage('3-2')).toEqual({ stage: 3, round: 2 })
    expect(parseStage(' 4-1 ')).toEqual({ stage: 4, round: 1 })
  })
  it('rejects junk', () => {
    expect(parseStage('')).toBeNull()
    expect(parseStage('3')).toBeNull()
    expect(parseStage('a-b')).toBeNull()
  })
})

describe('compareStages', () => {
  it('orders by stage then round', () => {
    expect(compareStages('2-5', '3-1')!).toBeLessThan(0)
    expect(compareStages('4-2', '4-2')).toBe(0)
    expect(compareStages('5-1', '4-7')!).toBeGreaterThan(0)
  })
  it('returns null on bad input', () => {
    expect(compareStages('x', '3-1')).toBeNull()
  })
})
