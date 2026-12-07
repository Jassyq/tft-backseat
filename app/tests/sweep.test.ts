// Sensitivity sweep (not part of the normal run). Re-scores every golden scenario while one engine setting moves
// and reports which scenarios change. Run: SWEEP=1 npx vitest run tests/sweep.test.ts
import { writeFileSync } from 'node:fs'
import { describe, it, vi } from 'vitest'
import type { Scenario } from './golden.ts'

const files = import.meta.glob('./scenarios/*.json', { eager: true, import: 'default' }) as Record<string, Scenario>
const scenarios = Object.values(files).sort((a, b) => a.id.localeCompare(b.id))

type Setting = { pathFit: number; margin: number; updates: number }

async function score(set: Setting) {
  vi.resetModules()
  vi.doMock('../src/engine/config.ts', async (orig) => {
    const m = await orig<typeof import('../src/engine/config.ts')>()
    return { ...m, WEIGHTS: { ...m.WEIGHTS, pathFit: set.pathFit }, PIVOT_MARGIN: set.margin, PIVOT_UPDATES: set.updates }
  })
  const g = await import('./golden.ts')
  return scenarios.map((s) => {
    const gaps = g.mismatches(s, g.run(s))
    return { id: s.id, agrees: gaps.length === 0, known: !!s.known_gap }
  })
}

describe.skipIf(!process.env.SWEEP)('sweep', () => {
  it('writes the sweep table', async () => {
    const base: Setting = { pathFit: 0.15, margin: 0.03, updates: 2 }
    const grids: Record<string, Setting[]> = {
      pathFit: [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5].map((v) => ({ ...base, pathFit: v })),
      margin: [0, 0.005, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2].map((v) => ({ ...base, margin: v })),
      updates: [1, 2, 3, 4].map((v) => ({ ...base, updates: v })),
    }
    const out: Record<string, unknown[]> = {}
    for (const [name, list] of Object.entries(grids)) {
      out[name] = []
      for (const set of list) {
        const rows = await score(set)
        // A scenario "holds" when it still has the status it has at the shipped setting.
        out[name].push({ set, holds: rows.filter((r) => r.agrees !== r.known).length, broken: rows.filter((r) => r.agrees === r.known).map((r) => r.id), n: rows.length })
      }
    }
    writeFileSync(process.env.SWEEP_OUT ?? 'sweep.json', JSON.stringify(out, null, 1))
  })
})
