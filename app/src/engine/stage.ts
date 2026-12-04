// Stage strings look like "3-2" (stage 3, round 2). Pure helpers, no React.

export type Stage = { stage: number; round: number }

export function parseStage(s: string): Stage | null {
  const m = /^(\d+)-(\d+)$/.exec(s.trim())
  if (!m) return null
  return { stage: Number(m[1]), round: Number(m[2]) }
}

/** Orderable key: stage 3 round 2 -> 302. */
export function stageKey(s: Stage): number {
  return s.stage * 100 + s.round
}

export function compareStages(a: string, b: string): number | null {
  const pa = parseStage(a)
  const pb = parseStage(b)
  if (!pa || !pb) return null
  return stageKey(pa) - stageKey(pb)
}
