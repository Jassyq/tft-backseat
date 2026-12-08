import { useMemo, useState } from 'react'
import { S, components, itemIcon, itemName, unitCost, unitIcon, unitName } from '../data.ts'
import type { GameState } from '../engine/types.ts'
import Icon from './Icon.tsx'
import { type Action, type Hit, search } from './logic.ts'

type Props = {
  state: GameState
  dispatch: (a: Action) => void
  augMode: boolean
  setAugMode: (v: boolean) => void
  selected: number | null
  select: (i: number | null) => void
  carry?: string
  inputRef: React.RefObject<HTMLInputElement | null>
}

function Section({ title, hint, children, id }: { title: string; hint?: string; children: React.ReactNode; id?: string }) {
  return (
    <section className="sec" aria-label={title} id={id}>
      <h2>
        {title}
        {hint && <span className="hint">{hint}</span>}
      </h2>
      {children}
    </section>
  )
}

/** Everything the player holds: search, champions, components, items and augments, each in its own labelled area. */
export default function AddBar({ state, dispatch, augMode, setAugMode, selected, select, carry, inputRef }: Props) {
  const [q, setQ] = useState('')
  const [cursor, setCursor] = useState(0)
  const hits = useMemo(() => search(S, q), [q])
  const held = useMemo(() => {
    const m = new Map<string, number>()
    for (const id of state.components) m.set(id, (m.get(id) ?? 0) + 1)
    return m
  }, [state.components])

  const pick = (h: Hit | undefined) => {
    if (!h) return
    if (h.kind === 'unit') dispatch({ type: 'addUnit', id: h.id, star: h.star })
    else if (h.kind === 'item') {
      if (h.detail === 'component') dispatch({ type: 'addComponent', id: h.id })
      else dispatch({ type: 'set', patch: { items: [...state.items, h.id] } })
    } else if (augMode) dispatch({ type: 'addOffered', id: h.id })
    else dispatch({ type: 'set', patch: { augments: [...state.augments, h.id] } })
    setQ('')
    setCursor(0)
  }

  const sel = selected !== null ? state.units[selected] : undefined

  return (
    <>
      <div className="addbar">
        <div className="search">
          <span className="dim" aria-hidden="true">
            ⌕
          </span>
          <input
            ref={inputRef}
            value={q}
            placeholder={augMode ? 'add an offered augment' : 'add a champion, item or augment ("vayne 2" adds a 2-star)'}
            aria-label="Add a unit, item or augment"
            onChange={(e) => {
              setQ(e.target.value)
              setCursor(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') pick(hits[cursor])
              else if (e.key === 'ArrowDown') setCursor((c) => Math.min(hits.length - 1, c + 1))
              else if (e.key === 'ArrowUp') setCursor((c) => Math.max(0, c - 1))
              else if (e.key === 'Escape') {
                setQ('')
                ;(e.target as HTMLInputElement).blur()
              }
            }}
          />
          <kbd>/</kbd>
        </div>
        {hits.length > 0 && (
          <ul className="hits" role="listbox">
            {hits.map((h, i) => (
              <li key={`${h.kind}-${h.id}`} role="option" aria-selected={i === cursor} className={i === cursor ? 'on' : ''} onMouseDown={() => pick(h)}>
                <span className="hit-name">
                  {h.kind === 'unit' && <img src={unitIcon(h.id)} alt="" width={20} height={20} />}
                  {h.kind === 'item' && <img src={itemIcon(h.id)} alt="" width={20} height={20} onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />}
                  {h.name}
                  {h.star ? ` ${'★'.repeat(h.star)}` : ''}
                </span>
                <span className="dim">{h.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Section title="Your champions" hint={state.units.length ? 'click one to change stars or remove it' : undefined}>
        <div className="tiles" aria-label="Your units">
          {state.units.length === 0 && <span className="dim">None yet. Search above, or type a name and press Enter.</span>}
          {state.units.map((u, i) => (
            <button
              key={`${u.id}-${i}`}
              className={`tilebtn ${selected === i ? 'sel' : ''}`}
              onClick={() => select(selected === i ? null : i)}
              aria-pressed={selected === i}
              title="Select, then press 1, 2 or 3 for stars, Delete to remove"
            >
              <Icon
                src={unitIcon(u.id)}
                name={unitName(u.id)}
                cost={unitCost(u.id)}
                caption={
                  <>
                    <span className="star">{'★'.repeat(u.star)}</span>
                    <br />
                    {unitName(u.id)}
                    {u.id === carry && <span className="tag">carry</span>}
                  </>
                }
              />
            </button>
          ))}
        </div>
        {sel && selected !== null && (
          <div className="selbar">
            <span>{unitName(sel.id)}</span>
            {([1, 2, 3] as const).map((st) => (
              <button key={st} className={`chip btn ${sel.star === st ? 'on' : ''}`} onClick={() => dispatch({ type: 'setStar', index: selected, star: st })}>
                {'★'.repeat(st)}
              </button>
            ))}
            <button
              className="chip btn"
              onClick={() => {
                dispatch({ type: 'removeUnit', index: selected })
                select(null)
              }}
            >
              Remove
            </button>
          </div>
        )}
      </Section>

      <Section title="Your components" hint="click to add one, right-click to remove one" id="components">
        <div className="tiles" role="group" aria-label="Components">
          {components.map((c) => {
            const n = held.get(c.id) ?? 0
            return (
              <button
                key={c.id}
                className={`tilebtn ${n ? '' : 'none'}`}
                onClick={() => dispatch({ type: 'addComponent', id: c.id })}
                onContextMenu={(e) => {
                  e.preventDefault()
                  const i = state.components.indexOf(c.id)
                  if (i >= 0) dispatch({ type: 'removeComponent', index: i })
                }}
                aria-label={`${c.name ?? c.id}: ${n} held. Click to add, right-click to remove.`}
              >
                <Icon src={itemIcon(c.id)} name={c.name ?? c.id} size="sm" badge={n || undefined} caption={c.name} />
              </button>
            )
          })}
        </div>
      </Section>

      <div className="sec-row">
        <Section title="Your items" hint={state.items.length ? 'click to remove' : undefined}>
          <div className="tiles">
            {state.items.length === 0 && <span className="dim">None yet. Search to add a finished item.</span>}
            {state.items.map((id, i) => (
              <button key={`${id}-${i}`} className="tilebtn" onClick={() => dispatch({ type: 'set', patch: { items: state.items.filter((_, j) => j !== i) } })} title="Remove">
                <Icon src={itemIcon(id)} name={itemName(id)} size="sm" caption={itemName(id)} />
              </button>
            ))}
          </div>
          {state.items.length > 0 && <div className="dim small">Recorded only: item fit is not scored yet.</div>}
        </Section>
        <Section title="Your augments">
          <div className="row">
            {state.augments.length === 0 && <span className="dim">None taken.</span>}
            {state.augments.map((id) => (
              <button key={id} className="chip tiny" onClick={() => dispatch({ type: 'removeAugment', id })} title="Remove">
                {S.augments.find((a) => a.id === id)?.name ?? id} ×
              </button>
            ))}
          </div>
          <button className={`chip btn compare ${augMode ? 'on' : ''}`} onClick={() => setAugMode(!augMode)} title="Augment mode (a)">
            {augMode ? 'Back to the plan' : `Augments${(state.offered ?? []).length ? ` (${state.offered!.length})` : ''}: compare offered`}
          </button>
        </Section>
      </div>
    </>
  )
}

