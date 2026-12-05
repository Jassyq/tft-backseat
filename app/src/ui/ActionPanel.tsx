import { useState } from 'react'
import type { Advice } from '../engine/advisor.ts'
import type { Branch } from '../engine/branches.ts'

type Props = { advice: Advice; branch: Branch; checkpoint: { level: number; at: string } | null }

export default function ActionPanel({ advice, branch, checkpoint }: Props) {
  const [open, setOpen] = useState(false)
  const sub = advice.reasons[0]?.text
  return (
    <section className="action" aria-live="polite">
      <div className="label">NEXT</div>
      <button className="headline" onClick={() => setOpen(!open)} aria-expanded={open} title="Click for the reasoning">
        {advice.headline}
      </button>
      {sub && <div className="sub">{sub}</div>}
      {advice.conflicts.map((c) => (
        <div key={c} className="warn">
          {c}
        </div>
      ))}
      {open && (
        <div className="whybox">
          <ul>
            {advice.reasons.map((r) => (
              <li key={r.text}>
                {r.text}
                {r.ruleId && <span className="dim"> [rule: {r.ruleId}]</span>}
              </li>
            ))}
          </ul>
          <div className="dim">
            Sources: {advice.why.sources.join(' · ')}
            {advice.why.unverified && ' · includes rules or constants not yet verified on Set 19'}
          </div>
          <div className="dim">
            Numbers: {Object.entries(advice.why.numbers).map(([k, v]) => `${k} ${typeof v === 'number' ? Math.round(v * 100) / 100 : v}`).join(' · ')}
          </div>
          <div className="dim">Based on {branch.name}. {branch.reach.why.summary}</div>
        </div>
      )}
      <div className="meta dim">
        {checkpoint ? <span>Next on path: level {checkpoint.level} at {checkpoint.at}</span> : <span>Past the end of this comp's path</span>}
        <span>Gold figures assume no win or streak gold</span>
      </div>
    </section>
  )
}
