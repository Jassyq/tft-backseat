// Augment advisor. Riot's Set 19 matches have no augment field, so there are no outcome statistics to
// rank augments with. This ranks by two things that are not invented:
//   1. MetaTFT's expert tier list (S to D). An opinion from a named source, with no sample size.
//   2. What the augment's own text gives right now (gold, named free units), applied to the player's
//      state and re-scored by the same odds model as the branches. Effects that cannot be read from the
//      text (items, random units, per-round income, combat buffs) are listed as not modelled, never as 0.

import { scoreBranches, type Branch, type BranchInput } from './branches.ts'
import { MIN_SHOWN_DELTA } from './config.ts'
import type { GameState, StaticTrait, StaticUnit } from './types.ts'
import type { Why } from './why.ts'

export type Tier = 'S' | 'A' | 'B' | 'C' | 'D'
export const TIER_ORDER: Tier[] = ['S', 'A', 'B', 'C', 'D']

export type StaticAugment = {
  id: string
  name: string
  tier: string // rarity: silver | gold | prismatic
  stages?: string[]
  tags?: string[]
  desc?: string
  offerable?: boolean
}

/** data/processed/augment_tiers.json */
export type TierTable = {
  source: string
  kind: string
  collected: string
  by_id: Record<string, { tier: Tier }>
}

export type Effects = {
  /** Gold gained (negative = lost) once, now. Null when the text has none or it recurs. */
  gold: number | null
  /** The text pays or costs gold every round, which is not modelled. */
  recurringGold: boolean
  /** Units the text names as given for free (ids). */
  freeUnits: string[]
  /** Trait names the text names an emblem for. */
  emblems: string[]
}

const RECURRING = /\b(every|each) (player combat )?round\b|\bper round\b|\bfor the rest of the game\b|\bnow and every\b|\bevery carousel\b|\beach carousel\b/i
const CONDITIONAL = /\b(chance|when|whenever|if|steal|drop|drops|per|for every|for each|after)\b/i

/** Gold the augment gives or takes right now, read from its text. Conservative: unclear text gives null. */
export function goldEffect(desc: string): { gold: number | null; recurring: boolean } {
  if (RECURRING.test(desc)) return { gold: null, recurring: /\bgold\b/i.test(desc) }
  let total = 0
  let found = false
  for (const sentence of desc.split(/(?<=[.!])\s+/)) {
    const lose = /\blose (\d+) gold\b/i.exec(sentence)
    if (lose) {
      total -= Number(lose[1])
      found = true
      continue
    }
    if (!/^\s*gain\b/i.test(sentence) || CONDITIONAL.test(sentence)) continue
    for (const m of sentence.matchAll(/\b(\d+) gold\b(?! of)/gi)) {
      total += Number(m[1])
      found = true
    }
  }
  return { gold: found ? total : null, recurring: false }
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Units the text hands over by name ("Gain ... and a Camille"). Names must match a Set 19 unit exactly. */
export function freeUnits(desc: string, units: StaticUnit[]): string[] {
  const found: string[] = []
  // Longest names first so "Miss Fortune" is not read as another unit's name.
  for (const u of [...units].sort((a, b) => b.name.length - a.name.length)) {
    if (new RegExp(`\\b(?:a|an) ${escapeRe(u.name)}(?![\\w'])`, 'i').test(desc)) found.push(u.id)
  }
  return found
}

export function emblemTraits(desc: string, traits: StaticTrait[]): string[] {
  return traits.filter((t) => t.type !== 'unique' && new RegExp(`\\b${escapeRe(t.name)} Emblem\\b`, 'i').test(desc)).map((t) => t.name)
}

export function effectsOf(a: StaticAugment, units: StaticUnit[], traits: StaticTrait[]): Effects {
  const desc = a.desc ?? ''
  const g = goldEffect(desc)
  return { gold: g.gold, recurringGold: g.recurring, freeUnits: freeUnits(desc, units), emblems: emblemTraits(desc, traits) }
}

export type Alignment = { branch: string; trait: string; units: number; rank: number }
/** Path fit of a branch before and after a free unit is added; `rank` is where the branch stands now (1 = best). */
export type FitChange = { branch: string; from: number; to: number; rank: number }

export type AugmentAdvice = {
  id: string
  name: string
  rarity: string
  /** MetaTFT's expert tier, when the list has one for this augment. */
  tier?: Tier
  /** 1 = best. Tied tiers share no rank: ties are broken by `delta`, then name. */
  rank: number
  /** Change in the best branch's expected chance if the modelled effects are applied; null when nothing could be modelled. */
  delta: number | null
  /** Change in the average expected chance of the best three branches (how much it helps while the plan is still open). */
  deltaOpen: number | null
  effects: Effects
  /** What was applied to the state to get `delta`. */
  applied: string[]
  /** What the text says that is not modelled. */
  notModelled: string[]
  alignment: Alignment[]
  /** Branches whose path fit rises most because of a free unit. Path fit is a ranking input, not part of `delta`. */
  fitChanges: FitChange[]
  notes: string[]
  why: Why
}

export type AugmentInput = {
  branch: BranchInput
  units: StaticUnit[]
  traits: StaticTrait[]
  tiers: TierTable
}

function mean(xs: number[]) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0
}

/** The best expected chance across all branches, and the average of the best three (how open the plan is). */
function outlook(branches: Branch[]): { best: number; open: number } {
  const e = branches.map((b) => b.expected).sort((a, b) => b - a)
  return { best: e[0] ?? 0, open: mean(e.slice(0, 3)) }
}

function apply(state: GameState, fx: Effects): { state: GameState; applied: string[] } {
  const applied: string[] = []
  let next = state
  if (fx.gold !== null && fx.gold !== 0) {
    next = { ...next, gold: Math.max(0, next.gold + fx.gold) }
    applied.push(`${fx.gold > 0 ? '+' : ''}${fx.gold} gold`)
  }
  if (fx.freeUnits.length) {
    next = { ...next, units: [...next.units, ...fx.freeUnits.map((id) => ({ id, star: 1 as const, items: [] }))] }
    applied.push(`${fx.freeUnits.length} free unit${fx.freeUnits.length > 1 ? 's' : ''}`)
  }
  return { state: next, applied }
}

function notModelledOf(a: StaticAugment, fx: Effects): string[] {
  const out: string[] = []
  if (fx.recurringGold) out.push('gold every round')
  const desc = a.desc ?? ''
  if (/\b(component|item|artifact|anvil|reforger|remover)s?\b/i.test(desc)) out.push('items and components (item fit is not scored)')
  if (/\bgain (an? )?\d*-cost\b|\brandom (champion|unit)s?\b|\bgold of random champions\b/i.test(desc)) out.push('random units')
  if (fx.emblems.length) out.push(`${fx.emblems.join(', ')} emblem (shown as trait fit only)`)
  if (/\b(health|armor|magic resist|attack damage|ability power|attack speed|damage amp|durability|mana)\b/i.test(desc)) out.push('combat stats')
  return out
}

const SHOW_BRANCHES = 3

function traitAlignment(fx: Effects, ranked: Branch[], input: AugmentInput): Alignment[] {
  if (!fx.emblems.length) return []
  const traitByName = new Map(input.traits.map((t) => [t.name, t]))
  const unitTraits = new Map(input.units.map((u) => [u.id, u.traits]))
  const comps = new Map(input.branch.comps.map((c) => [c.id, c]))
  const out: Alignment[] = []
  ranked.forEach((b, i) => {
    const comp = comps.get(b.compId)
    if (!comp) return
    for (const name of fx.emblems) {
      const t = traitByName.get(name)
      if (!t) continue
      const units = comp.finalUnits.filter((id) => unitTraits.get(id)?.includes(t.id)).length
      if (units > 0) out.push({ branch: b.name, trait: name, units, rank: i + 1 })
    }
  })
  return out.sort((a, b) => b.units - a.units || a.rank - b.rank).slice(0, SHOW_BRANCHES)
}

export function adviseAugments(
  input: AugmentInput,
  state: GameState,
  offered: StaticAugment[],
  opts: { minShownDelta?: number } = {},
): AugmentAdvice[] {
  const minShown = opts.minShownDelta ?? MIN_SHOWN_DELTA
  const all = input.branch.comps.length
  const base = scoreBranches(input.branch, state, all)
  const before = outlook(base)
  const baseTop = before.best

  const rows = offered.map((a) => {
    const fx = effectsOf(a, input.units, input.traits)
    const { state: next, applied } = apply(state, fx)
    const scoredNext = applied.length ? scoreBranches(input.branch, next, all) : base
    const after = outlook(scoredNext)
    const fitChanges: FitChange[] = (fx.freeUnits.length
      ? base.flatMap((b, i) => {
          const n = scoredNext.find((x) => x.compId === b.compId)
          return n && n.pathFit > b.pathFit + 1e-9 ? [{ branch: b.name, from: b.pathFit, to: n.pathFit, rank: i + 1 }] : []
        })
      : []
    )
      .sort((x, y) => y.to - y.from - (x.to - x.from) || x.rank - y.rank)
      .slice(0, SHOW_BRANCHES)
    const delta = applied.length ? after.best - before.best : null
    const deltaOpen = applied.length ? after.open - before.open : null
    const tier = input.tiers.by_id[a.id]?.tier
    const notes: string[] = []
    if (a.stages?.length && !a.stages.includes(state.stage)) notes.push(`Usually offered at ${a.stages.join(' or ')}, not ${state.stage}.`)
    if (!tier) notes.push('MetaTFT has no tier for this augment.')
    const alignment = traitAlignment(fx, base, input)
    const notModelled = notModelledOf(a, fx)
    const why: Why = {
      summary: `${a.name}: ${tier ? `MetaTFT expert tier ${tier}` : 'no MetaTFT tier'}${
        delta === null ? '; nothing in its text could be applied to your plan' : `; applying ${applied.join(' and ')} moves your best branch by ${(delta * 100).toFixed(1)} points`
      }.`,
      sources: [
        ...(tier ? [`data/metatft/augment_tiers.json (collected ${input.tiers.collected})`] : []),
        'data/static/set19.json:augments',
        ...(applied.length ? ['engine:scoreBranches re-run with the effect applied'] : []),
      ],
      numbers: {
        ...(tier ? { tier } : {}),
        ...(delta !== null ? { delta, deltaOpen: deltaOpen ?? 0 } : {}),
        ...(fx.gold !== null ? { gold: fx.gold } : {}),
        baselineBest: baseTop,
      },
      fallback: tier
        ? 'expert tier only: Riot Set 19 matches have no augment data, so there is no outcome sample (n)'
        : 'no tier and no outcome data',
      unverified: true,
    }
    return { a, tier, delta, deltaOpen, fx, applied, notModelled, alignment, fitChanges, notes, why }
  })

  const ord = (t?: Tier) => (t ? TIER_ORDER.indexOf(t) : TIER_ORDER.length)
  rows.sort((x, y) => ord(x.tier) - ord(y.tier) || (y.delta ?? 0) - (x.delta ?? 0) || x.a.name.localeCompare(y.a.name))

  const out: AugmentAdvice[] = rows.map((r, i) => ({
    id: r.a.id,
    name: r.a.name,
    rarity: r.a.tier,
    tier: r.tier,
    rank: i + 1,
    delta: r.delta,
    deltaOpen: r.deltaOpen,
    effects: r.fx,
    applied: r.applied,
    notModelled: r.notModelled,
    alignment: r.alignment,
    fitChanges: r.fitChanges,
    notes: r.notes,
    why: r.why,
  }))
  // Surface a disagreement between the two inputs instead of hiding it.
  const lead = out[0]
  for (const o of out.slice(1)) {
    if (lead && o.delta !== null && (o.delta - (lead.delta ?? 0)) >= minShown && ord(o.tier) > ord(lead.tier)) {
      o.notes.push(`Lower tier than ${lead.name}, but it adds more to your best branch (${((o.delta - (lead.delta ?? 0)) * 100).toFixed(1)} points).`)
    }
  }
  return out
}
