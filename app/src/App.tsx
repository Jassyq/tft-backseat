import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { advise } from './engine/advisor.ts'
import { nextCheckpoints } from './engine/checkpoints.ts'
import { pivotSuggestion } from './engine/pivot.ts'
import { evaluate, sessionReducer } from './session.ts'
import { augmentStages, constants, dataInfo, engine, metaInfo, rules, S } from './data.ts'
import ActionPanel from './ui/ActionPanel.tsx'
import AddBar from './ui/AddBar.tsx'
import AugmentPanel from './ui/AugmentPanel.tsx'
import BranchList from './ui/BranchList.tsx'
import StatusStrip from './ui/StatusStrip.tsx'
import PivotBanner from './ui/PivotBanner.tsx'
import { loadState, saveState } from './ui/logic.ts'
import { thousands } from './ui/format.ts'

const HELP: [string, string][] = [
  ['/', 'add a unit, item or augment'],
  ['Enter', 'confirm the first match (arrows pick another)'],
  ['1 2 3', 'set the selected unit to 1, 2 or 3 stars'],
  ['Delete', 'remove the selected unit'],
  ['g h l', 'edit gold, HP, level'],
  ['s', 'edit the streak count'],
  ['n', 'next round'],
  ['t', 'toggle Top 4 / 1st'],
  ['c', 'jump to components'],
  ['a', 'augment mode'],
  ['?', 'this help'],
  ['Esc', 'leave a box or close this'],
]

const FIELD_KEYS: Record<string, string> = { g: 'f-gold', h: 'f-hp', l: 'f-level', s: 'f-streak' }

export default function App() {
  const [state, dispatch] = useReducer(sessionReducer, undefined, () =>
    // An empty patch lets the pivot detector look at a saved game on load without counting it as a new update.
    sessionReducer(loadState(typeof localStorage === 'undefined' ? undefined : localStorage), { type: 'set', patch: {} }),
  )
  const [selected, setSelected] = useState<number | null>(null)
  const [augMode, setAugMode] = useState(false)
  const [help, setHelp] = useState(false)
  const addRef = useRef<HTMLInputElement>(null)

  useEffect(() => saveState(typeof localStorage === 'undefined' ? undefined : localStorage, state), [state])

  const result = useMemo(() => {
    const all = evaluate(state)
    const planBranch = state.plan ? all.find((b) => b.compId === state.plan) : undefined
    const branches = all.slice(0, 3)
    const focus = planBranch ?? all[0]
    const comp = focus ? engine.input.comps.find((c) => c.id === focus.compId) : undefined
    const advice = focus ? advise({ c: constants, stat: S, comps: engine.input.comps, rules }, state, focus) : null
    const checkpoints = focus && comp ? nextCheckpoints({ c: constants, comp, branch: focus, augmentStages }, state, 3) : []
    const pivot = planBranch ? pivotSuggestion(state, all, engine.input.comps) : null
    return { branches, planBranch, focus, advice, checkpoints, pivot }
  }, [state])

  const topComp = engine.input.comps.find((c) => c.id === result.focus?.compId)
  const carryOf = (id: string) => engine.input.comps.find((c) => c.id === id)?.carry ?? ''

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'
      if (e.key === 'Escape') {
        if (help) setHelp(false)
        else if (typing) t.blur()
        else setSelected(null)
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key
      if (k === '/') {
        e.preventDefault()
        addRef.current?.focus()
      } else if (k === '?') setHelp((h) => !h)
      else if (k === 't') dispatch({ type: 'set', patch: { mode: state.mode === 'top4' ? 'first' : 'top4' } })
      else if (k === 'n') dispatch({ type: 'nextStage', c: constants })
      else if (k === 'a') setAugMode((v) => !v)
      else if (k === 'c') (document.querySelector('#components button') as HTMLButtonElement | null)?.focus()
      else if (FIELD_KEYS[k]) {
        e.preventDefault()
        document.getElementById(FIELD_KEYS[k])?.focus()
      }
      else if ((k === '1' || k === '2' || k === '3') && selected !== null) dispatch({ type: 'setStar', index: selected, star: Number(k) as 1 | 2 | 3 })
      else if ((k === 'Delete' || k === 'Backspace') && selected !== null) {
        dispatch({ type: 'removeUnit', index: selected })
        setSelected(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [help, selected, state.mode])

  return (
    <div className="app">
      <header className="apphead">
        <span className="brand">TFT Backseat</span>
        <span className="dim">Set 19 coach</span>
      </header>
      <h2 className="sec-title top">Game</h2>
      <StatusStrip state={state} set={(patch) => dispatch({ type: 'set', patch })} next={() => dispatch({ type: 'nextStage', c: constants })} />
      <AddBar
        state={state}
        dispatch={dispatch}
        augMode={augMode}
        selected={selected}
        select={setSelected}
        carry={topComp?.carry}
        inputRef={addRef}
        setAugMode={setAugMode}
      />
      <div className="modebar">
        <span className="dim">Results below update as you enter things.</span>
        <span className="grow" />
        <button className="chip btn" onClick={() => setHelp(!help)} title="Keyboard (?)">
          ?
        </button>
        <button
          className="chip btn"
          onClick={() => {
            if (confirm('Start a new game? This clears the board.')) {
              dispatch({ type: 'reset' })
              setSelected(null)
            }
          }}
        >
          New game
        </button>
      </div>

      {help && (
        <section className="help" aria-label="Keyboard">
          {HELP.map(([k, v]) => (
            <div key={k}>
              <kbd>{k}</kbd> <span>{v}</span>
            </div>
          ))}
        </section>
      )}

      {augMode ? (
        <AugmentPanel state={state} dispatch={dispatch} />
      ) : result.advice && result.focus ? (
        <>
          <h2 className="sec-title">What to do now</h2>
          <ActionPanel advice={result.advice} branch={result.focus} checkpoints={result.checkpoints} />
          {result.pivot && <PivotBanner pivot={result.pivot} dispatch={dispatch} />}
          <h2 className="sec-title">
            Best matches<span className="hint">solid = you have it, faded = still to find</span>
          </h2>
          <BranchList
            held={new Set(state.units.map((u) => u.id))}
            branches={result.branches}
            mode={state.mode}
            dispatch={dispatch}
            carryOf={carryOf}
            plan={result.planBranch ? state.plan : undefined}
            planBranch={result.planBranch}
          />
        </>
      ) : null}

      <footer className="foot dim">
        <div className="keys">
          <span>/ add</span>
          <span>1 2 3 stars</span>
          <span>g gold</span>
          <span>t goal</span>
          <span>? keys</span>
        </div>
        <div>
          Data: {thousands(dataInfo.matches)} Riot ranked matches (Platinum to Diamond, patch {dataInfo.patch}) and comp paths from{' '}
          <a href="https://www.metatft.com" target="_blank" rel="noreferrer">
            MetaTFT
          </a>{' '}
          (patch {metaInfo.patch}). Static set data and icons: Riot Data Dragon and TFT Flow.
        </div>
        <div>
          TFT Backseat isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all
          associated properties are trademarks or registered trademarks of Riot Games, Inc.
        </div>
      </footer>
    </div>
  )
}
