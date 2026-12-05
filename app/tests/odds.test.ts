import { describe, expect, it } from 'vitest'
import type { Constants } from '../src/engine/constants.ts'
import { constants as c } from '../src/engine/data.ts'
import {
  copiesDistribution,
  expectedSeenPer10Rolls,
  goldForConfidence,
  poolCounts,
  probabilityOfCopies,
  shopHitProbability,
  slotProbability,
  type RollTarget,
} from '../src/engine/odds.ts'

// A fresh pool for a 4-cost at level 8: 10 copies of the target, 22 four-costs x 10 = 220 copies.
const fresh4: RollTarget = { level: 8, cost: 4, targetRemaining: 10, costPoolRemaining: 220 }

describe('pool counts', () => {
  it('fresh 4-cost pool is 10 copies of 220', () => {
    expect(poolCounts(c, 4, 0, 0)).toEqual({ targetRemaining: 10, costPoolRemaining: 220 })
  })
  it('subtracts copies that are out', () => {
    expect(poolCounts(c, 4, 2, 12)).toEqual({ targetRemaining: 8, costPoolRemaining: 208 })
  })
  it('never goes negative', () => {
    expect(poolCounts(c, 4, 99, 999).targetRemaining).toBe(0)
  })
})

describe('single-slot and shop probabilities (hand-checked)', () => {
  // level 8 4-cost odds are 30%; p = 0.30 * 10/220 = 0.0136364
  it('slot probability = level odds x target share of the cost pool', () => {
    expect(slotProbability(c, fresh4)).toBeCloseTo(0.3 * (10 / 220), 10)
  })
  it('shop hit = 1 - (1 - p)^5, about 6.63%', () => {
    const p = 0.3 * (10 / 220)
    expect(shopHitProbability(c, fresh4)).toBeCloseTo(1 - Math.pow(1 - p, 5), 10)
    expect(shopHitProbability(c, fresh4)).toBeCloseTo(0.0663, 3)
  })
  it('level 7 shows a 4-cost a third as often as level 8 (10% vs 30%)', () => {
    const at7 = slotProbability(c, { ...fresh4, level: 7 })
    expect(at7 / slotProbability(c, fresh4)).toBeCloseTo(1 / 3, 10)
  })
  it('a cost that cannot appear at the level has probability 0', () => {
    expect(slotProbability(c, { ...fresh4, level: 3 })).toBe(0)
  })
  it('fewer copies left means lower odds', () => {
    const thin = { ...fresh4, targetRemaining: 5, costPoolRemaining: 215 }
    expect(slotProbability(c, thin)).toBeLessThan(slotProbability(c, fresh4))
  })
  it('a level with no odds row throws', () => {
    expect(() => slotProbability(c, { ...fresh4, level: 12 })).toThrow()
  })
  it('copies seen per 10 rolls = 10 x 5 x p (0.682 at level 8, 0.227 at level 7)', () => {
    expect(expectedSeenPer10Rolls(c, fresh4)).toBeCloseTo(50 * 0.3 * (10 / 220), 10)
    expect(expectedSeenPer10Rolls(c, { ...fresh4, level: 7 })).toBeCloseTo(50 * 0.1 * (10 / 220), 10)
  })
})

describe('gold accounting', () => {
  const h = shopHitProbability(c, fresh4)

  it('one roll plus one purchase (2 + 4 gold) finds a copy with the single-shop probability', () => {
    expect(probabilityOfCopies(c, fresh4, 1, 6).value).toBeCloseTo(h, 10)
  })
  it('5 gold cannot both roll and buy a 4-cost, so nothing is found', () => {
    expect(probabilityOfCopies(c, fresh4, 1, 5).value).toBe(0)
  })
  it('two rolls and a purchase (8 gold) = 1 - (1 - h)^2, since a miss leaves the pool unchanged', () => {
    expect(probabilityOfCopies(c, fresh4, 1, 8).value).toBeCloseTo(1 - Math.pow(1 - h, 2), 10)
  })
  it('two copies from 10 gold needs two in the first shop (P(X>=2) of Binomial(5, p))', () => {
    const p = slotProbability(c, fresh4)
    const px0 = Math.pow(1 - p, 5)
    const px1 = 5 * p * Math.pow(1 - p, 4)
    expect(probabilityOfCopies(c, fresh4, 2, 10).value).toBeCloseTo(1 - px0 - px1, 10)
  })
  it('needing nothing is certain; needing more than remain is impossible', () => {
    expect(probabilityOfCopies(c, fresh4, 0, 0).value).toBe(1)
    expect(probabilityOfCopies(c, { ...fresh4, targetRemaining: 2 }, 3, 500).value).toBe(0)
  })
  it('probability never decreases as gold grows', () => {
    let prev = 0
    for (let g = 0; g <= 120; g += 4) {
      const v = probabilityOfCopies(c, fresh4, 3, g).value
      expect(v).toBeGreaterThanOrEqual(prev - 1e-12)
      prev = v
    }
  })
  it('the distribution is a proper survival curve (P(>=0) = 1, non-increasing in k)', () => {
    const d = copiesDistribution(c, fresh4, 4, 80)
    expect(d[0]).toBeCloseTo(1, 10)
    for (let k = 1; k < d.length; k++) expect(d[k]).toBeLessThanOrEqual(d[k - 1] + 1e-12)
  })
})

describe('gold needed for a confidence level', () => {
  it('returns the smallest budget that reaches it', () => {
    for (const q of [0.5, 0.8, 0.95]) {
      const g = goldForConfidence(c, fresh4, 2, q).value
      expect(g).not.toBeNull()
      expect(probabilityOfCopies(c, fresh4, 2, g!).value).toBeGreaterThanOrEqual(q)
      expect(probabilityOfCopies(c, fresh4, 2, g! - 1).value).toBeLessThan(q)
    }
  })
  it('higher confidence costs more gold', () => {
    const g50 = goldForConfidence(c, fresh4, 2, 0.5).value!
    const g80 = goldForConfidence(c, fresh4, 2, 0.8).value!
    const g95 = goldForConfidence(c, fresh4, 2, 0.95).value!
    expect(g50).toBeLessThan(g80)
    expect(g80).toBeLessThan(g95)
  })
  it('rolling a 4-cost at level 8 is much cheaper than at level 7', () => {
    const at8 = goldForConfidence(c, fresh4, 2, 0.8).value!
    const at7 = goldForConfidence(c, { ...fresh4, level: 7 }, 2, 0.8).value!
    expect(at7).toBeGreaterThan(2 * at8)
  })
  it('is null when out of reach or the pool is too thin', () => {
    expect(goldForConfidence(c, fresh4, 2, 0.95, 10).value).toBeNull()
    expect(goldForConfidence(c, { ...fresh4, targetRemaining: 1 }, 2, 0.5).value).toBeNull()
  })
  it('contested pools cost more: three other players holding copies raises the gold needed', () => {
    const contested = poolCounts(c, 4, 6, 6) // 6 copies of the target out, nothing else out
    const t = { ...fresh4, ...contested }
    expect(goldForConfidence(c, t, 2, 0.8).value!).toBeGreaterThan(goldForConfidence(c, fresh4, 2, 0.8).value!)
  })
})

describe('why', () => {
  it('names its sources and the inputs', () => {
    const e = probabilityOfCopies(c, fresh4, 2, 40)
    expect(e.why.sources.some((s) => s.includes('shop_odds_pct'))).toBe(true)
    expect(e.why.numbers.level).toBe(8)
    expect(e.why.numbers.costPoolRemaining).toBe(220)
    expect(e.why.unverified).toBe(false)
  })
  it('flags unverified odds rows', () => {
    const copy: Constants = structuredClone(c)
    copy.shop_odds_pct.by_level['8'].verified = false
    expect(probabilityOfCopies(copy, fresh4, 1, 40).why.unverified).toBe(true)
  })
})

describe('speed', () => {
  it('a full gold-for-confidence search finishes well inside one frame budget', () => {
    const t0 = performance.now()
    goldForConfidence(c, fresh4, 3, 0.95)
    // PLAN.md targets updates under 16 ms; this is the heaviest single call the UI will make.
    expect(performance.now() - t0).toBeLessThan(16)
  })
})
