import { useMemo, useRef, useState } from 'react'
import { S, components, itemName, unitCost, unitName } from '../data.ts'
import type { GameState } from '../engine/types.ts'
import { type Action, type Hit, search } from './logic.ts'

type Props = {
  state: GameState
  dispatch: (a: Action) => void
  augMode: boolean
  selected: number | null
  select: (i: number | null) => void
  carry?: string
  inputRef: React.RefObject<HTMLInputElement | null>
  paletteOpen: boolean
  setPaletteOpen: (v: boolean) => void
}

export default function AddBar({ state, dispatch, augMode, selected, select, carry, inputRef, paletteOpen, setPaletteOpen }: Props) {
  const [q, setQ] = useState('')
  const [cursor, setCursor] = useState(0)
  const hits = useMemo(() => search(S, q), [q])
  const listRef = useRef<HTMLUListElement>(null)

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

  return (
    <div className="addbar">
      <div className="search">
        <span className="dim" aria-hidden="true">
          ⌕
        </span>
        <input
          ref={inputRef}
          value={q}
          placeholder={augMode ? 'add an offered augment' : 'add a unit, item or augment'}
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
        <ul className="hits" ref={listRef} role="listbox">
          {hits.map((h, i) => (
            <li key={`${h.kind}-${h.id}`} role="option" aria-selected={i === cursor} className={i === cursor ? 'on' : ''} onMouseDown={() => pick(h)}>
              <span>
                {h.name}
                {h.star ? ` ${'★'.repeat(h.star)}` : ''}
              </span>
              <span className="dim">{h.detail}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="chips" aria-label="Your units">
        {state.units.length === 0 && <span className="dim">No units yet. Type a name and press Enter; "vayne 2" adds a 2-star.</span>}
        {state.units.map((u, i) => (
          <button
            key={`${u.id}-${i}`}
            className={`chip unit cost${unitCost(u.id)} ${selected === i ? 'sel' : ''} ${u.id === carry ? 'carry' : ''}`}
            onClick={() => select(selected === i ? null : i)}
            aria-pressed={selected === i}
            title="Select, then press 1, 2 or 3 for stars, Delete to remove"
          >
            {unitName(u.id)} <span className="star">{'★'.repeat(u.star)}</span>
            {u.id === carry && <span className="tag">carry</span>}
          </button>
        ))}
      </div>

      <div className="row small">
        <span className="dim">Components</span>
        {state.components.map((id, i) => (
          <button key={`${id}-${i}`} className="chip tiny" onClick={() => dispatch({ type: 'removeComponent', index: i })} title="Remove">
            {itemName(id)}
          </button>
        ))}
        {state.items.map((id, i) => (
          <button key={`${id}-${i}`} className="chip tiny item" onClick={() => dispatch({ type: 'set', patch: { items: state.items.filter((_, j) => j !== i) } })} title="Remove">
            {itemName(id)}
          </button>
        ))}
        <button className="chip tiny dashed" onClick={() => setPaletteOpen(!paletteOpen)} aria-expanded={paletteOpen} title="Component palette (c)">
          {paletteOpen ? '×' : '+'}
        </button>
      </div>
      {paletteOpen && (
        <div className="palette" role="group" aria-label="Component palette">
          {components.map((c) => (
            <button key={c.id} className="chip tiny" onClick={() => dispatch({ type: 'addComponent', id: c.id })}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      <div className="row small">
        <span className="dim">Augments</span>
        {state.augments.length === 0 && <span className="chip tiny dashed dim">none taken</span>}
        {state.augments.map((id) => (
          <button key={id} className="chip tiny" onClick={() => dispatch({ type: 'removeAugment', id })} title="Remove">
            {S.augments.find((a) => a.id === id)?.name ?? id}
          </button>
        ))}
      </div>
    </div>
  )
}
