// Action advisor: level, roll, or save. Combines the top branch's levelling path with the rules and
// the odds model, and says when they disagree.

import type { Branch } from './branches.ts'
import { copiesHeld, projectGold, xpGoldToLevel } from './branches.ts'
import { CONSTANTS_PATH, type Constants, oddsRow } from './constants.ts'
import { goldForConfidence, poolCounts, probabilityOfCopies } from './odds.ts'
import type { Rule } from './rules.ts'
import { compareStages } from './stage.ts'
import type { Comp, GameState, StaticData } from './types.ts'
import type { Why } from './why.ts'

export type Action = 'level' | 'roll' | 'save'

export type Advice = {
  action: Action
  headline: string
  /** Short reasons, each tied to a rule id or to the odds model. */
  reasons: { text: string; ruleId?: string }[]
  /** Places where two inputs disagree; the advice already picked a side. */
  conflicts: string[]
  /** For `roll`: gold to spend and the chance it finds the missing carry copies. */
  roll?: { gold: number; chance: number; copiesNeeded: number }
  why: Why
}

export type AdvisorOptions = {
  /** The player's own "low HP" line. There is no sourced default, so the HP rule applies only when set. */
  lowHpAt?: number
}

export type AdvisorInput = {
  c: Constants
  stat: StaticData
  comps: Comp[]
  rules: Map<string, Rule>
}

function interestOf(c: Constants, gold: number): number {
  return Math.min(c.economy.interest.max, Math.floor(gold / 10) * c.economy.interest.gold_per_10_held)
}

/** Gold per fast-8 break-even: level first when gold >= ratio x gold to level (4-cost odds). */
export function pushRatio(c: Constants, level: number): number | null {
  const a = oddsRow(c, level)
  const b = oddsRow(c, level + 1)
  if (!a || !b || b[3] <= a[3]) return null
  return b[3] / (b[3] - a[3])
}

export function advise(input: AdvisorInput, state: GameState, branch: Branch, opts: AdvisorOptions = {}): Advice {
  const { c, stat, comps, rules } = input
  const comp = comps.find((x) => x.id === branch.compId)
  if (!comp) throw new Error(`unknown comp ${branch.compId}`)
  const reasons: Advice['reasons'] = []
  const conflicts: string[] = []
  const why = (r: string) => rules.get(r)?.why ?? r
  const reroll = c.economy.reroll_cost.value
  const reach = branch.reach
  const xpNext = xpGoldToLevel(c, state, state.level + 1, 0)
  const nextLevelAt = comp.levelling[state.level + 1]
  const atOrPastNext = nextLevelAt ? (compareStages(state.stage, nextLevelAt) ?? -1) >= 0 : false
  const levelCost = Number.isFinite(xpNext) ? xpNext : null
  const interestLost =
    levelCost === null ? 0 : Math.max(0, interestOf(c, state.gold) - interestOf(c, Math.max(0, state.gold - levelCost)))

  let action: Action = 'save'
  let headline = ''

  const canRollNow = state.gold >= reroll && reach.copiesNeeded > 0 && reach.value !== null
  const atRollLevel = state.level >= reach.rollLevel
  const target = () => {
    const units = new Map(stat.units.map((u) => [u.id, u]))
    const carry = units.get(comp.carry)!
    const seen = state.seenElsewhere ?? {}
    const out = reach.copiesHeld + (seen[comp.carry] ?? 0)
    let costOut = out
    for (const [id, u] of units) {
      if (id === comp.carry || u.cost !== carry.cost) continue
      costOut += copiesHeld(state, id) + (seen[id] ?? 0)
    }
    return { level: state.level, cost: carry.cost, ...poolCounts(c, carry.cost, out, costOut) }
  }

  if (reach.copiesNeeded === 0) {
    reasons.push({ text: `You hold ${reach.copiesHeld} copies, enough for ${reach.targetStar}-star.` })
    const canLevel = levelCost !== null && state.gold >= levelCost
    if (comp.plan === 'reroll' && reach.targetStar === 3 && canLevel) {
      // The reroll is done: stop rolling and put the gold into levels (rule reroll_three_star_hit_level_up).
      action = 'level'
      headline = `${comp.carryName} is 3-star. Stop rolling and level to ${state.level + 1}.`
      reasons.push({ text: why('reroll_three_star_hit_level_up'), ruleId: 'reroll_three_star_hit_level_up' })
    } else if (atOrPastNext && canLevel) {
      action = 'level'
      headline = `${comp.carryName} is already at ${reach.targetStar}-star. Level to ${state.level + 1}: path says level ${state.level + 1} at ${nextLevelAt}.`
      reasons.push({ text: `MetaTFT median for ${comp.name}: level ${state.level + 1} at ${nextLevelAt}; it costs ${levelCost} gold.` })
    } else {
      // Nothing left to buy for the carry. Gold only needs holding for interest or for a level still ahead on the path.
      const done = `${comp.carryName} is already at ${reach.targetStar}-star.`
      const cap = c.economy.interest.max * 10
      const lowHp = opts.lowHpAt !== undefined && state.hp <= opts.lowHpAt
      const levelAhead = !!nextLevelAt && !atOrPastNext
      const keep = levelAhead && levelCost !== null ? Math.max(cap, levelCost) : cap
      const spare = lowHp ? state.gold : Math.max(0, state.gold - keep)
      if (spare >= reroll) {
        action = 'roll'
        if (lowHp) {
          headline = `Roll now: HP ${state.hp} is low. Spend gold upgrading the rest of your board.`
          reasons.push({ text: why('low_hp_roll_earlier'), ruleId: 'low_hp_roll_earlier' })
        } else {
          headline = `${done} Spend ${spare} gold on upgrades and keep ${keep}.`
          reasons.push({
            text:
              `Interest stops growing at ${cap} gold` +
              (levelAhead ? `, and level ${state.level + 1} (due ${nextLevelAt}) costs ${levelCost}.` : ', and the path has no later level-up to save for.'),
          })
        }
        reasons.push({ text: 'No roll odds here: the odds model only counts copies of the carry.' })
      } else {
        headline = levelAhead ? `${done} Save for level ${state.level + 1} at ${nextLevelAt}.` : `${done} Save gold and follow the path.`
      }
    }
  } else if (comp.plan === 'reroll' && atRollLevel) {
    // Reroll: stay at the level, spend only the gold above the interest cap.
    const keep = c.economy.interest.max * 10
    const spend = Math.max(0, state.gold - keep)
    reasons.push({ text: why('slow_roll_above_fifty'), ruleId: 'slow_roll_above_fifty' })
    if (spend >= reroll) {
      action = 'roll'
      headline = `Slow roll: spend ${spend} gold above ${keep}.`
    } else {
      headline = `Hold at ${state.gold} gold; slow roll once you are above ${keep}.`
    }
  } else if (!atRollLevel) {
    // Not at the roll level yet: level when the path says so, otherwise bank interest.
    if (state.level + 1 === reach.rollLevel && comp.carryCost >= 4 && levelCost) {
      const ratio = pushRatio(c, state.level)
      const have = state.gold / levelCost
      if (ratio !== null && have >= ratio) {
        action = 'level'
        headline = `Level to ${state.level + 1}, then roll.`
        reasons.push({ text: `${state.gold} gold is ${have.toFixed(1)}x the ${levelCost} to level (break-even ${ratio.toFixed(1)}x for 4-costs).`, ruleId: 'fast8_push_threshold' })
      } else {
        headline = `Hold: ${state.gold} gold is below ${ratio?.toFixed(1)}x the ${levelCost} to level.`
        reasons.push({ text: why('fast8_short_of_threshold_hold'), ruleId: 'fast8_short_of_threshold_hold' })
        if (atOrPastNext) conflicts.push(`MetaTFT path says level ${state.level + 1} by ${nextLevelAt}, but gold is under the push break-even.`)
      }
    } else if (atOrPastNext && levelCost !== null && state.gold >= levelCost) {
      action = 'level'
      headline = `Level to ${state.level + 1}. Path: level ${state.level + 1} at ${nextLevelAt}.`
      reasons.push({ text: `MetaTFT median for ${comp.name}: level ${state.level + 1} at ${nextLevelAt}; it costs ${levelCost} gold.` })
    } else {
      headline = nextLevelAt ? `Save. Next level-up on path: level ${state.level + 1} at ${nextLevelAt}.` : 'Save and build interest.'
      reasons.push({ text: `Holding ${state.gold} gold pays ${interestOf(c, state.gold)} interest per round.`, ruleId: 'interest_stay_on_the_ten' })
    }
  } else if (comp.carryCost <= 3 || canRollNow) {
    action = canRollNow ? 'roll' : 'save'
    headline = canRollNow ? `Roll at level ${state.level} for ${comp.carryName}.` : 'Save: not enough gold to roll.'
    if (comp.carryCost <= 3) reasons.push({ text: why('cheap_carry_dont_push'), ruleId: 'cheap_carry_dont_push' })
  } else {
    headline = 'Save: not enough gold to roll.'
  }

  // Interest cost of levelling now.
  if (action === 'level' && interestLost > 0) {
    reasons.push({ text: `Levelling drops you below an interest tier: -${interestLost} gold per round until you rebuild.`, ruleId: 'interest_stay_on_the_ten' })
  }

  // Low HP overrides: the player's own line.
  if (opts.lowHpAt !== undefined && state.hp <= opts.lowHpAt && canRollNow && action !== 'roll') {
    conflicts.push(`${headline} But HP ${state.hp} is at or below your low-HP line (${opts.lowHpAt}), and the rule says roll earlier.`)
    reasons.push({ text: why('low_hp_roll_earlier'), ruleId: 'low_hp_roll_earlier' })
    action = 'roll'
    headline = `Roll now: HP ${state.hp} is low.`
  }

  let roll: Advice['roll']
  if (action === 'roll' && reach.copiesNeeded > 0 && reach.value !== null) {
    const keep = comp.plan === 'reroll' ? c.economy.interest.max * 10 : 0
    const spend = Math.max(reroll, state.gold - keep)
    const t = target()
    const chance = oddsRowOk(c, t.level) ? probabilityOfCopies(c, t, reach.copiesNeeded, spend).value : 0
    roll = { gold: spend, chance, copiesNeeded: reach.copiesNeeded }
    const g80 = oddsRowOk(c, t.level) ? goldForConfidence(c, t, reach.copiesNeeded, 0.8).value : null
    reasons.push({
      text:
        `${spend} gold of rolls at level ${t.level} gives ${(chance * 100).toFixed(0)}% to find ${reach.copiesNeeded} more ${comp.carryName}` +
        (g80 === null ? '.' : `; 80% would take about ${g80} gold.`),
    })
  }

  const proj = projectGold(c, state, nextLevelAt)
  return {
    action,
    headline,
    reasons,
    conflicts,
    roll,
    why: {
      summary: `${comp.name} is the top branch; its MetaTFT levelling path and the rules above decide the move.`,
      sources: [
        'metatft:levelling',
        `${CONSTANTS_PATH}:shop_odds_pct`,
        ...reasons.filter((r) => r.ruleId).map((r) => `rule:${r.ruleId}`),
      ],
      numbers: {
        gold: state.gold,
        level: state.level,
        xpGoldToNextLevel: levelCost ?? -1,
        interestNow: interestOf(c, state.gold),
        projectedGoldAtNextLevelSpot: proj.gold,
      },
      unverified: reasons.some((r) => r.ruleId && !(rules.get(r.ruleId)?.status.verified ?? true)),
    },
  }
}

function oddsRowOk(c: Constants, level: number): boolean {
  return oddsRow(c, level) !== null
}
