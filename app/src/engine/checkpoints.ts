// Next checkpoints: the predictable moments ahead on the followed plan's path. Everything here is read from data:
// augment stages from the static augment list, level-ups and the rolling window from MetaTFT's path, gold from the
// constants and the branch's own reach numbers. Carousels are not listed because no source for their rounds is in
// data/constants.json.

import { projectGold, rollWindow, xpGoldToLevel, type Branch } from './branches.ts'
import { CONFIDENCE_LEVELS } from './config.ts'
import type { Constants } from './constants.ts'
import { compareStages } from './stage.ts'
import type { Comp, GameState } from './types.ts'
import type { Why } from './why.ts'

export type Checkpoint = {
  at: string
  kind: 'augment' | 'level' | 'roll'
  title: string
  detail: string
  /** True when the moment is this very stage. */
  now: boolean
  why: Why
}

export type CheckpointInput = { c: Constants; comp: Comp; branch: Branch; augmentStages: string[] }

/** The stages augments are offered at, from the static augment list (each augment lists its stages). */
export function augmentStagesOf(augments: { stages?: string[]; offerable?: boolean }[]): string[] {
  const all = new Set<string>()
  for (const a of augments) if (a.offerable !== false) for (const s of a.stages ?? []) all.add(s)
  return [...all].sort((x, y) => compareStages(x, y) ?? 0)
}

const after = (stage: string, now: string) => (compareStages(stage, now) ?? -1) >= 0

export function nextCheckpoints(input: CheckpointInput, state: GameState, limit = 3): Checkpoint[] {
  const { c, comp, branch, augmentStages } = input
  const out: Checkpoint[] = []

  // Augments: one offer per stage, in order. The slots already taken are the first ones.
  augmentStages.forEach((at, slot) => {
    if (slot < state.augments.length || !after(at, state.stage)) return
    out.push({
      at,
      kind: 'augment',
      title: `Augment offer at ${at}`,
      detail: (state.offered ?? []).length ? 'Open augment mode (a) to compare the ones you were offered.' : 'Enter the three offered augments in augment mode (a) to compare them.',
      now: at === state.stage,
      why: { summary: `Augments are offered at ${augmentStages.join(', ')}.`, sources: ['data/static/set19.json:augments.stages'], numbers: { slot: slot + 1 } },
    })
  })

  // Level-ups on MetaTFT's path for this comp that are still ahead of both the stage and the player's level.
  for (const [lv, at] of Object.entries(comp.levelling)) {
    const level = Number(lv)
    if (level <= state.level || !after(at, state.stage)) continue
    const rounds = projectGold(c, state, at).rounds
    const gold = xpGoldToLevel(c, state, level, rounds)
    out.push({
      at,
      kind: 'level',
      title: `Level ${level} at ${at}`,
      detail: Number.isFinite(gold)
        ? `${gold} gold of XP to buy by then (free XP over ${rounds} rounds counted), against ${state.gold} gold now.`
        : 'XP cost for this level is not in the constants.',
      now: at === state.stage,
      why: {
        summary: `${comp.name}'s MetaTFT path reaches level ${level} at ${at}.`,
        sources: ['data/metatft/comp_paths.json:levelling', 'data/constants.json:xp'],
        numbers: { level, rounds, xpGold: Number.isFinite(gold) ? gold : 'unknown', gold: state.gold },
      },
    })
  }

  // The rolling window: when the comp starts spending its gold on the shop, and what that gold can find.
  const { start, end } = rollWindow(comp)
  if (start && end && (after(start, state.stage) || after(end, state.stage))) {
    const r = branch.reach
    const eightyKey = String(CONFIDENCE_LEVELS[1])
    const need = r.goldFor[eightyKey]
    const open = !after(start, state.stage) || start === state.stage
    const at = open ? state.stage : start
    out.push({
      at,
      kind: 'roll',
      title: open ? `Rolling window for ${comp.carryName} is open until ${end}` : `Start rolling for ${comp.carryName} at ${start}`,
      detail:
        r.value === null
          ? 'This comp is not rollable from here.'
          : r.copiesNeeded === 0
            ? `You already hold enough ${comp.carryName} for the target star; about ${r.budget} gold is projected for the rest of the board.`
            : `About ${r.budget} gold projected for rolling; ${need === null || need === undefined ? 'the target is out of reach' : `${need} gold gives 80% to find the ${r.copiesNeeded} missing ${comp.carryName}`}.`,
      now: open,
      why: { ...r.why, summary: `${comp.name} rolls from ${start} to ${end} on MetaTFT's path. ${r.why.summary}` },
    })
  }

  return out.sort((x, y) => (compareStages(x.at, y.at) ?? 0) || x.kind.localeCompare(y.kind)).slice(0, limit)
}
