// Pure UI logic: game-state reducer, persistence, search and checkpoints. No React imports, so it is tested directly.

import type { Constants } from '../engine/constants.ts'
import { roundsInStage } from '../engine/constants.ts'
import { compareStages, parseStage } from '../engine/stage.ts'
import type { Comp, GameState, OwnedUnit, StaticData } from '../engine/types.ts'

export const STORAGE_KEY = 'tft-backseat-state-v1'
export const MAX_LEVEL = 11

export const initialState: GameState = {
  stage: '2-1',
  level: 4,
  xp: 0,
  gold: 0,
  hp: 100,
  streak: 0,
  units: [],
  components: [],
  items: [],
  augments: [],
  offered: [],
  contested: [],
  seenElsewhere: {},
  unlocked: [],
  mode: 'top4',
}

export type Action =
  | { type: 'set'; patch: Partial<GameState> }
  | { type: 'addUnit'; id: string; star?: 1 | 2 | 3 }
  | { type: 'setStar'; index: number; star: 1 | 2 | 3 }
  | { type: 'removeUnit'; index: number }
  | { type: 'addComponent'; id: string }
  | { type: 'removeComponent'; index: number }
  | { type: 'addOffered'; id: string }
  | { type: 'takeAugment'; id: string }
  | { type: 'removeAugment'; id: string }
  | { type: 'toggleUnlocked'; id: string }
  | { type: 'nextStage'; c: Constants }
  | { type: 'follow'; id: string | null }
  | { type: 'dismissPivot' }
  | { type: 'reset' }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** Three copies of a unit at the same star merge into one copy a star up (TFT's rule), up to 3-star. */
export function mergeUnits(units: OwnedUnit[]): OwnedUnit[] {
  const out = units.map((u) => ({ ...u, items: [...u.items] }))
  for (let star = 1 as 1 | 2; star <= 2; star = (star + 1) as 1 | 2) {
    const byId = new Map<string, number[]>()
    out.forEach((u, i) => {
      if (u.star === star) byId.set(u.id, [...(byId.get(u.id) ?? []), i])
    })
    const drop = new Set<number>()
    for (const idxs of byId.values()) {
      while (idxs.length >= 3) {
        const [a, b, c] = idxs.splice(0, 3)
        out[a].star = (star + 1) as 2 | 3
        out[a].items = [...out[a].items, ...out[b].items, ...out[c].items]
        drop.add(b)
        drop.add(c)
      }
    }
    if (drop.size) return mergeUnits(out.filter((_, i) => !drop.has(i)))
  }
  return out
}

export function nextStage(c: Constants, stage: string): string {
  const s = parseStage(stage)
  if (!s) return stage
  return s.round >= roundsInStage(c, s.stage) ? `${s.stage + 1}-1` : `${s.stage}-${s.round + 1}`
}

export function reduce(state: GameState, a: Action): GameState {
  switch (a.type) {
    case 'set': {
      const next = { ...state, ...a.patch }
      next.level = clamp(Math.round(next.level), 1, MAX_LEVEL)
      next.gold = Math.max(0, Math.round(next.gold))
      next.hp = clamp(Math.round(next.hp), 0, 100)
      next.xp = Math.max(0, Math.round(next.xp ?? 0))
      next.streak = clamp(Math.round(next.streak), -20, 20)
      if (!parseStage(next.stage)) next.stage = state.stage
      return next
    }
    case 'addUnit':
      return { ...state, units: mergeUnits([...state.units, { id: a.id, star: a.star ?? 1, items: [] }]) }
    case 'setStar':
      return { ...state, units: state.units.map((u, i) => (i === a.index ? { ...u, star: a.star } : u)) }
    case 'removeUnit':
      return { ...state, units: state.units.filter((_, i) => i !== a.index) }
    case 'addComponent':
      return { ...state, components: [...state.components, a.id] }
    case 'removeComponent':
      return { ...state, components: state.components.filter((_, i) => i !== a.index) }
    case 'addOffered':
      return (state.offered ?? []).includes(a.id) ? state : { ...state, offered: [...(state.offered ?? []), a.id] }
    case 'takeAugment':
      return { ...state, augments: [...state.augments, a.id], offered: [] }
    case 'removeAugment':
      return { ...state, augments: state.augments.filter((x) => x !== a.id), offered: (state.offered ?? []).filter((x) => x !== a.id) }
    case 'toggleUnlocked': {
      const cur = state.unlocked ?? []
      return { ...state, unlocked: cur.includes(a.id) ? cur.filter((x) => x !== a.id) : [...cur, a.id] }
    }
    case 'nextStage':
      return { ...state, stage: nextStage(a.c, state.stage) }
    case 'follow': {
      const { plan: _plan, pivot: _pivot, ...rest } = state
      return a.id ? { ...rest, plan: a.id } : rest
    }
    case 'dismissPivot':
      return state.pivot ? { ...state, pivot: { ...state.pivot, dismissed: true } } : state
    case 'reset':
      return { ...initialState, mode: state.mode }
  }
}

// ---------- persistence (never throws) ----------

export function loadState(storage: Pick<Storage, 'getItem'> | undefined): GameState {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    if (!raw) return initialState
    const v = JSON.parse(raw)
    if (typeof v !== 'object' || v === null || !parseStage(String(v.stage)) || !Array.isArray(v.units)) return initialState
    return { ...initialState, ...v }
  } catch {
    return initialState
  }
}

export function saveState(storage: Pick<Storage, 'setItem'> | undefined, s: GameState): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(s))
  } catch {
    // storage full or blocked: the app still works, it just will not remember
  }
}

// ---------- search ----------

export type Hit = { kind: 'unit' | 'item' | 'augment'; id: string; name: string; detail: string; score: number; star?: 1 | 2 | 3 }

/** 0 = no match; higher is better: exact > prefix > word prefix > substring > in-order letters. */
export function matchScore(query: string, name: string): number {
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, '')
  const n = name.toLowerCase().replace(/[^a-z0-9 ]/g, '')
  const nn = n.replace(/ /g, '')
  if (!q) return 0
  if (nn === q) return 100
  if (nn.startsWith(q)) return 80 - Math.min(20, nn.length - q.length)
  if (n.split(' ').some((w) => w.startsWith(q))) return 60
  if (nn.includes(q)) return 40
  let i = 0
  for (const ch of nn) if (ch === q[i]) i++
  return i === q.length && q.length >= 2 ? 15 : 0
}

/** A trailing digit 1-3 sets the star: "vayne 2" adds a 2-star Vayne. */
export function parseQuery(raw: string): { text: string; star?: 1 | 2 | 3 } {
  const m = /^(.*?)\s*([123])$/.exec(raw.trim())
  return m && m[1].length > 0 ? { text: m[1], star: Number(m[2]) as 1 | 2 | 3 } : { text: raw.trim() }
}

export function search(stat: StaticData & { augments?: { id: string; name: string; tier: string; offerable?: boolean }[] }, raw: string, limit = 6): Hit[] {
  const { text, star } = parseQuery(raw)
  if (!text) return []
  const hits: Hit[] = []
  for (const u of stat.units) {
    const s = matchScore(text, u.name)
    if (s) hits.push({ kind: 'unit', id: u.id, name: u.name, detail: `${u.cost}-cost`, score: s + 5, star })
  }
  for (const i of stat.items ?? []) {
    if (!i.name || (i.kind !== 'component' && i.kind !== 'completed')) continue
    const s = matchScore(text, i.name)
    if (s) hits.push({ kind: 'item', id: i.id, name: i.name, detail: i.kind === 'component' ? 'component' : 'item', score: s })
  }
  for (const a of stat.augments ?? []) {
    if (a.offerable === false) continue
    const s = matchScore(text, a.name)
    if (s) hits.push({ kind: 'augment', id: a.id, name: a.name, detail: `${a.tier} augment`, score: s - 2 })
  }
  return hits.sort((x, y) => y.score - x.score || x.name.localeCompare(y.name)).slice(0, limit)
}

// ---------- checkpoints ----------

/** The next level-up on the comp's MetaTFT path that is still ahead of the current stage. */
/** Next level-up on the comp's path that is still ahead of both the stage and the player's current level. */
export function nextCheckpoint(comp: Comp, stage: string, level = 0): { level: number; at: string } | null {
  const ahead = Object.entries(comp.levelling)
    .map(([l, at]) => ({ level: Number(l), at }))
    .filter((x) => (compareStages(x.at, stage) ?? -1) > 0 && x.level > level)
    .sort((a, b) => (compareStages(a.at, b.at) ?? 0))
  return ahead[0] ?? null
}
