import { useMemo, useState } from 'react'
import { adviseAugments, type AugmentAdvice } from '../engine/augments.ts'
import type { GameState } from '../engine/types.ts'
import { augment, augmentTiers, engine, S, unitName } from '../data.ts'
import type { Action } from './logic.ts'
import { pct } from './format.ts'

const pts = (d: number) => `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)}`

function Card({ a, first, dispatch }: { a: AugmentAdvice; first: boolean; dispatch: (x: Action) => void }) {
  const [open, setOpen] = useState(false)
  const info = augment(a.id)
  return (
    <div className={`augcard ${first ? 'lead' : ''}`}>
      <div className="head">
        <span className="dim">{a.rank}</span>
        <span className="name">{a.name}</span>
        {a.tier ? (
          <span className={`tier tier-${a.tier}`} title="MetaTFT expert tier (an opinion, not match statistics)">
            {a.tier}
          </span>
        ) : (
          <span className="tag warn-tag">no tier</span>
        )}
        <span className="tag">{a.rarity}</span>
        <span className="grow" />
        <button className="chip btn" onClick={() => dispatch({ type: 'takeAugment', id: a.id })}>
          Take
        </button>
        <button className="chip btn" onClick={() => dispatch({ type: 'removeAugment', id: a.id })} aria-label={`Remove ${a.name}`}>
          ×
        </button>
      </div>
      {info?.desc && <div className="dim desc">{info.desc}</div>}
      <div className="effects">
        {a.delta === null ? (
          <div className="dim">Nothing in its text could be applied to your plan, so no change is shown.</div>
        ) : Math.abs(a.delta) < 0.0005 && Math.abs(a.deltaOpen ?? 0) < 0.0005 ? (
          <div className="dim">No change to the chance of your best branches ({a.applied.join(' and ')}); see fit below.</div>
        ) : (
          <div>
            <strong className={a.delta >= 0 ? 'good' : 'bad'}>{pts(a.delta)} pts</strong> to your best branch, {pts(a.deltaOpen ?? 0)} to the best three
            <span className="dim"> ({a.applied.join(' and ')})</span>
          </div>
        )}
        {a.fitChanges.map((f) => (
          <div key={f.branch}>
            <span className="dim">Fit</span> {f.branch} (now #{f.rank}) path fit {pct(f.from)} → {pct(f.to)}
          </div>
        ))}
        {a.alignment.map((x) => (
          <div key={x.branch + x.trait}>
            <span className="dim">Trait</span> {x.trait} is on {x.units} units of {x.branch} (now #{x.rank})
          </div>
        ))}
        {a.notModelled.length > 0 && <div className="dim">Not modelled: {a.notModelled.join('; ')}.</div>}
        {a.notes.map((n) => (
          <div key={n} className="warn-line">
            {n}
          </div>
        ))}
      </div>
      <button className="linklike" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide why' : 'Why'}
      </button>
      {open && (
        <div className="whybox">
          <div>{a.why.summary}</div>
          <div className="dim">Sources: {a.why.sources.join(' · ')}</div>
          <div className="dim">
            Numbers:{' '}
            {Object.entries(a.why.numbers)
              .map(([k, v]) => `${k} ${typeof v === 'number' ? Math.round(v * 1000) / 1000 : v}`)
              .join(' · ')}
          </div>
          <div className="dim">{a.why.fallback}</div>
          {a.effects.freeUnits.length > 0 && <div className="dim">Free units read from its text: {a.effects.freeUnits.map(unitName).join(', ')}</div>}
        </div>
      )}
    </div>
  )
}

export default function AugmentPanel({ state, dispatch }: { state: GameState; dispatch: (a: Action) => void }) {
  const offered = state.offered ?? []
  const advice = useMemo(() => {
    const picked = (state.offered ?? []).map((id) => augment(id)).filter((a): a is NonNullable<typeof a> => !!a)
    return adviseAugments({ branch: engine.input, units: S.units, traits: S.traits ?? [], tiers: augmentTiers }, state, picked)
  }, [state])
  const best = advice[0]
  return (
    <section className="augpanel" aria-label="Augment mode">
      {best && (
        <div className="action augment-head">
          <div className="label">NEXT</div>
          <div className="headline static">Take {best.name}.</div>
          <div className="sub">
            {best.tier ? `MetaTFT's tier list puts it at ${best.tier}.` : 'MetaTFT has no tier for any of these.'}{' '}
            {advice.length > 1 ? 'Ranked by tier, then by what its text adds to your plan.' : ''}
          </div>
        </div>
      )}
      <div className="notice dim">
        There is no outcome data for augments: Riot's Set 19 matches don't record them. Rank comes from the{' '}
        <a href="https://www.metatft.com/augments" target="_blank" rel="noreferrer">
          MetaTFT
        </a>{' '}
        expert tier list (an opinion, collected {augmentTiers.collected}, no sample size). Points show what the augment's text does to
        your best branch's chance when scored by the same odds model as the plan.
      </div>
      {offered.length === 0 && <div className="empty dim">No augments offered. Type up to three in the box above.</div>}
      {advice.map((a, i) => (
        <Card key={a.id} a={a} first={i === 0} dispatch={dispatch} />
      ))}
    </section>
  )
}
