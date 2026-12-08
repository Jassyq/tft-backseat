import { compById, itemName, unitCost, unitIcon, unitName } from '../data.ts'
import Icon from './Icon.tsx'
import type { Branch } from '../engine/branches.ts'
import type { Action } from './logic.ts'
import { n1, pct, thousands } from './format.ts'

type Props = {
  branches: Branch[]
  mode: 'top4' | 'first'
  dispatch: (a: Action) => void
  carryOf: (compId: string) => string
  /** The comp the player follows, and its branch when it is not already among `branches`. */
  plan?: string
  planBranch?: Branch
  /** Unit ids the player holds, to show which of a comp's champions are still missing. */
  held: Set<string>
}

function Board({ compId, held }: { compId: string; held: Set<string> }) {
  const comp = compById(compId)
  if (!comp) return null
  return (
    <div className="tiles board" aria-label={`${comp.name} final board`}>
      {comp.finalUnits.map((id) => (
        <Icon key={id} src={unitIcon(id)} name={unitName(id)} cost={unitCost(id)} size="sm" missing={!held.has(id)} caption={unitName(id)} />
      ))}
    </div>
  )
}

export default function BranchList({ branches, mode, dispatch, carryOf, plan, planBranch, held }: Props) {
  const goal = mode === 'top4' ? 'Top 4' : 'Win'
  return (
    <section aria-label="Branches">
      {[...branches, ...(planBranch && !branches.some((b) => b.compId === planBranch.compId) ? [planBranch] : [])].map((b, i) => {
        const following = b.compId === plan
        const follow = following ? (
          <button className="tag follow on" onClick={() => dispatch({ type: 'follow', id: null })} title="Stop following this plan">
            following
          </button>
        ) : (
          <button className="tag follow" onClick={() => dispatch({ type: 'follow', id: b.compId })} title="Follow this comp: the advice, checkpoints and pivot alerts will be about it">
            follow
          </button>
        )
        const n = b.why.n
        const lowN = n !== undefined && n < 100
        const tags = (
          <>
            {b.reach.needsUnlock && (
              <button className="tag warn-tag" onClick={() => dispatch({ type: 'toggleUnlocked', id: carryOf(b.compId) })} title="Mark this unit as unlocked in your game">
                needs unlock
              </button>
            )}
            {b.conflicts.length > 0 && <span className="tag warn-tag" title={b.conflicts[0]}>sources disagree</span>}
            {lowN && <span className="tag warn-tag">low n</span>}
          </>
        )
        if (i > 0)
          return (
            <div key={b.compId} className={`branch ${following ? 'followed' : ''}`} title="Ranked by expected % plus a small path-fit bonus, so a higher % can sit lower">
              <div className="small-row">
                <span className="dim">{i < branches.length ? i + 1 : 'plan'}</span>
                <span className="name2">{b.name}</span>
                {follow}
                {tags}
                <span className="grow" />
                <span>
                  {goal} {pct(b.expected)}
                </span>
                <span className="dim">{n !== undefined ? `n=${thousands(n)}` : 'MetaTFT only'}</span>
              </div>
              <Board compId={b.compId} held={held} />
            </div>
          )
        const predicted = b.why.numbers.predicted as number
        const place = b.why.numbers.expectedPlace as number | undefined
        return (
          <div key={b.compId} className={`branch top ${following ? 'followed' : ''}`}>
            <div className="head">
              <span className="dim">1</span>
              <span className="name">{b.name}</span>
              {follow}
              {tags}
              <span className="grow" />
              <span className="big good">
                {goal} {pct(b.expected)}
              </span>
              <span className="dim">{n !== undefined ? `n=${thousands(n)}` : 'MetaTFT only'}</span>
            </div>
            <div className="stats dim">
              <span>if built {pct(predicted)}</span>
              <span>reach {pct(b.reach.value)}</span>
              {place !== undefined && <span>avg place {n1(place)}</span>}
            </div>
            <Board compId={b.compId} held={held} />
            <div className="pathrow dim">
              <span>Path fit</span>
              <div className="bar" role="progressbar" aria-valuenow={Math.round(b.pathFit * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div style={{ width: `${Math.round(b.pathFit * 100)}%` }} />
              </div>
              <span>{pct(b.pathFit)}</span>
            </div>
            <div className="lists">
              {b.buyNext.length > 0 && (
                <span>
                  <span className="dim">Buy</span> {b.buyNext.map(unitName).join(', ')}
                </span>
              )}
              {b.buildNext.length > 0 && (
                <span>
                  <span className="dim">Need</span> {b.buildNext.map(itemName).join(', ')}
                </span>
              )}
              {b.buyNext.length === 0 && b.buildNext.length === 0 && <span className="dim">Nothing missing for this level.</span>}
            </div>
            <div className="why dim">{b.why.fallback}</div>
          </div>
        )
      })}
    </section>
  )
}
