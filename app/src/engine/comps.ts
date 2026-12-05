// Turn the MetaTFT capture plus the static unit table into engine-ready comps.

import type { Comp, MetaComp, MetaData, Plan, StaticData, TablesData } from './types.ts'

/** "Seraphine (Superstar)" -> "Seraphine". */
function cleanName(n: string): string {
  return n.replace(/\s*\(.*\)\s*$/, '').trim()
}

/**
 * MetaTFT style strings seen so far: "Fast 8", "Standard", "lvl 5", "lvl 6", "lvl 7".
 * "lvl N" is a reroll at level N; "Fast 8" rolls at 8; "Standard" rolls at 8 or its final level if lower.
 */
export function planFromStyle(m: MetaComp): { plan: Plan; rollLevel: number; basis: string } {
  const lvl = /^lvl\s*(\d+)$/i.exec(m.style.trim())
  if (lvl) return { plan: 'reroll', rollLevel: Number(lvl[1]), basis: `style "${m.style}"` }
  if (/^fast\s*8$/i.test(m.style.trim())) return { plan: 'fast8', rollLevel: 8, basis: `style "${m.style}"` }
  const dist = Object.entries(m.final_level_dist).sort((a, b) => b[1] - a[1])
  const top = dist.length ? Number(dist[0][0]) : 8
  // The final level says where the comp ends, not where it first rolls for its carry. Rolling for a
  // 4-cost carry starts at 8, so a standard comp is capped there. Assumption, not a MetaTFT field.
  const rollLevel = Math.min(top, 8)
  return { plan: 'standard', rollLevel, basis: `most common final level is ${top}; rolling window capped at level 8` }
}

/**
 * The carry is the unit named last in the comp's name ("Classical Jhin" -> Jhin). If that name is
 * not a unit, fall back to the most expensive unit on the final board.
 */
export function resolveCarry(m: MetaComp, byName: Map<string, { id: string; cost: number; unlockable: boolean; name: string }>) {
  const last = m.name.trim().split(/\s+/).pop() ?? ''
  const hit = byName.get(last)
  if (hit) return hit
  const finals = m.final_units.map((n) => byName.get(cleanName(n))).filter((u) => u !== undefined)
  finals.sort((a, b) => b.cost - a.cost)
  return finals[0]
}

export function buildComps(stat: StaticData, meta: MetaData, tables?: TablesData): { comps: Comp[]; problems: string[] } {
  const byName = new Map(stat.units.map((u) => [u.name, u]))
  const problems: string[] = []
  const resolve = (names: string[], where: string): string[] => {
    const ids: string[] = []
    for (const n of names) {
      const u = byName.get(cleanName(n))
      if (u) ids.push(u.id)
      else problems.push(`${where}: unknown unit "${n}"`)
    }
    return ids
  }
  const comps: Comp[] = []
  for (const m of meta.comps) {
    const carry = resolveCarry(m, byName)
    if (!carry) {
      problems.push(`${m.id}: no carry found`)
      continue
    }
    const { plan, rollLevel } = planFromStyle(m)
    const boards: Record<number, string[]> = {}
    for (const [lv, b] of Object.entries(m.early_boards)) boards[Number(lv)] = resolve(b.units, `${m.id} L${lv}`)
    comps.push({
      id: m.id,
      name: m.name,
      tier: m.tier,
      style: m.style,
      plan,
      rollLevel,
      carry: carry.id,
      carryName: carry.name,
      carryCost: carry.cost,
      carryUnlockable: carry.unlockable,
      finalUnits: resolve(m.final_units, `${m.id} final`),
      boards,
      levelling: Object.fromEntries(Object.entries(m.levelling).map(([l, s]) => [Number(l), s])),
      stats: m.stats,
      coreItems: m.core_items,
      outcome: tables?.comps[m.id]?.reconciled
        ? { n: tables.comps[m.id].n, top4: tables.comps[m.id].reconciled?.top4, win: tables.comps[m.id].reconciled?.win }
        : undefined,
    })
  }
  return { comps, problems }
}
