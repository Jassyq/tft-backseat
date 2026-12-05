// Loads data/rules.yaml. Rule text (why, source) is shown to the player, so it stays in the data file.
import { parse } from 'yaml'

export type Rule = {
  id: string
  when: Record<string, unknown>
  then: Record<string, unknown>
  why: string
  source: string[]
  status: { kind: 'fact' | 'derived' | 'guideline'; set_checked: number; verified: boolean; note?: string }
}
export type RulesDoc = { meta: Record<string, unknown>; sources: Record<string, string>; rules: Rule[] }

export function parseRules(text: string): RulesDoc {
  return parse(text) as RulesDoc
}

export function ruleIndex(doc: RulesDoc): Map<string, Rule> {
  return new Map(doc.rules.map((r) => [r.id, r]))
}
