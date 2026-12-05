import { useState } from 'react'
import { unitName } from '../data.ts'
import type { Pivot } from '../engine/pivot.ts'
import type { Action } from './logic.ts'
import { pct } from './format.ts'

export default function PivotBanner({ pivot, dispatch }: { pivot: Pivot; dispatch: (a: Action) => void }) {
  const [open, setOpen] = useState(false)
  const names = (ids: string[]) => ids.map(unitName).join(', ')
  return (
    <section className="pivot" aria-label="Pivot suggestion">
      <div className="label">PIVOT?</div>
      <div className="pivot-line">
        <strong>{pivot.to.name}</strong> has scored {(pivot.margin * 100).toFixed(1)} points above your plan, {pivot.from.name}, on {pivot.streak} updates in a row.
      </div>
      <div className="pivot-lists">
        {pivot.buy.length > 0 && (
          <span>
            <span className="dim">Buy</span> {names(pivot.buy)}
          </span>
        )}
        {pivot.sell.length > 0 && (
          <span>
            <span className="dim">Sell</span> {names(pivot.sell)}
          </span>
        )}
        {pivot.keep.length > 0 && (
          <span>
            <span className="dim">Keep</span> {names(pivot.keep)}
          </span>
        )}
      </div>
      <div className="pivot-actions">
        <button className="chip btn on" onClick={() => dispatch({ type: 'follow', id: pivot.to.compId })}>
          Switch to {pivot.to.name}
        </button>
        <button className="chip btn" onClick={() => dispatch({ type: 'dismissPivot' })}>
          Not now
        </button>
        <button className="linklike" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Hide why' : 'Why'}
        </button>
      </div>
      {open && (
        <div className="whybox">
          <div>
            Expected: {pivot.to.name} {pct(pivot.to.expected)} against {pivot.from.name} {pct(pivot.from.expected)}. Path fit {pct(pivot.to.pathFit)} against {pct(pivot.from.pathFit)}. Reach {pct(pivot.to.reach.value ?? 0)} against {pct(pivot.from.reach.value ?? 0)}.
          </div>
          <div className="dim">Sources: {pivot.why.sources.join(' · ')}</div>
          <div className="dim">
            The score includes a path-fit bonus, so the cost of leaving a built board is already counted. {pivot.why.fallback}.
          </div>
        </div>
      )}
    </section>
  )
}
