import { augment } from '../data.ts'
import type { GameState } from '../engine/types.ts'
import type { Action } from './logic.ts'

export default function AugmentPanel({ state, dispatch }: { state: GameState; dispatch: (a: Action) => void }) {
  const offered = state.offered ?? []
  return (
    <section className="augpanel" aria-label="Augment mode">
      <div className="notice dim">
        Augment ranking is not available yet. Riot's Set 19 match data has no augments, so there are no results to rank
        them by. Tier and tags below come from TFT Flow's public pages. Type an offered augment in the box above.
      </div>
      {offered.length === 0 && <div className="empty dim">No augments offered. Add up to three.</div>}
      {offered.map((id) => {
        const a = augment(id)
        return (
          <div key={id} className="augcard">
            <div className="head">
              <span className="name">{a?.name ?? id}</span>
              <span className="tag">{a?.tier}</span>
              <span className="grow" />
              <button className="chip btn" onClick={() => dispatch({ type: 'takeAugment', id })}>
                Take
              </button>
              <button className="chip btn" onClick={() => dispatch({ type: 'removeAugment', id })} aria-label="Remove">
                ×
              </button>
            </div>
            {a?.desc && <div className="dim desc">{a.desc}</div>}
            {a?.tags && a.tags.length > 0 && <div className="dim">{a.tags.join(' · ')}</div>}
          </div>
        )
      })}
    </section>
  )
}
