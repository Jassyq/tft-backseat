import { useState } from 'react'
import type { GameState } from '../engine/types.ts'

type Props = { state: GameState; set: (patch: Partial<GameState>) => void; next: () => void }

function Num({ id, label, value, onChange, min, max, tone }: { id: string; label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; tone?: string }) {
  return (
    <label className={`chip field ${tone ?? ''}`} htmlFor={id}>
      <span className="dim">{label}</span>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          const v = e.target.valueAsNumber
          if (!Number.isNaN(v)) onChange(v)
        }}
        onFocus={(e) => e.target.select()}
      />
    </label>
  )
}

function StageField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  return (
    <label className="chip field strong" htmlFor="f-stage">
      <input
        id="f-stage"
        className="stage"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => onCommit(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        onFocus={(e) => e.target.select()}
        aria-label="Stage"
      />
    </label>
  )
}

export default function StatusStrip({ state, set, next }: Props) {
  const streakLabel = state.streak > 0 ? 'W' : state.streak < 0 ? 'L' : ''
  return (
    <div className="strip" role="group" aria-label="Game status">
      <StageField key={state.stage} value={state.stage} onCommit={(stage) => set({ stage })} />
      <button className="chip btn" onClick={next} title="Next round (n)" aria-label="Next round">
        +1
      </button>
      <Num id="f-level" label="Lv" value={state.level} min={1} max={11} onChange={(level) => set({ level })} />
      <Num id="f-xp" label="xp" value={state.xp ?? 0} min={0} onChange={(xp) => set({ xp })} />
      <Num id="f-gold" label="g" value={state.gold} min={0} tone="gold" onChange={(gold) => set({ gold })} />
      <Num id="f-hp" label="HP" value={state.hp} min={0} max={100} onChange={(hp) => set({ hp })} />
      <label className="chip field green" htmlFor="f-streak" title="Streak: positive for wins, negative for losses">
        <span className="dim">{streakLabel || 'streak'}</span>
        <input
          id="f-streak"
          type="number"
          value={Math.abs(state.streak)}
          min={0}
          onChange={(e) => {
            const v = e.target.valueAsNumber
            if (!Number.isNaN(v)) set({ streak: state.streak < 0 ? -v : v })
          }}
          onFocus={(e) => e.target.select()}
        />
      </label>
      <button className="chip btn" onClick={() => set({ streak: -state.streak })} title="Flip win and loss streak" aria-label="Flip streak">
        ±
      </button>
      <span className="grow" />
      <div className="seg" role="group" aria-label="Goal">
        <button className={state.mode === 'top4' ? 'on' : ''} onClick={() => set({ mode: 'top4' })}>
          Top 4
        </button>
        <button className={state.mode === 'first' ? 'on' : ''} onClick={() => set({ mode: 'first' })}>
          1st
        </button>
      </div>
    </div>
  )
}
