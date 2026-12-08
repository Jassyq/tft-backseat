// Loads the data files once and builds the engine. The app does no network calls: everything is bundled.
import rulesText from '../../data/rules.yaml?raw'
import meta from '../../data/metatft/comp_paths.json'
import modelJson from '../../data/processed/model.json'
import procMeta from '../../data/processed/meta.json'
import augmentTiersJson from '../../data/processed/augment_tiers.json'
import tablesJson from '../../data/processed/tables.json'
import stat from '../../data/static/set19.json'
import { constants } from './engine/data.ts'
import type { TierTable } from './engine/augments.ts'
import { augmentStagesOf } from './engine/checkpoints.ts'
import { createEngine } from './engine/engine.ts'
import { parseRules, ruleIndex } from './engine/rules.ts'
import type { MetaData, ModelData, StaticData, TablesData } from './engine/types.ts'

type RawAugment = { id?: string | null; name: string; tier: string; stages?: string[]; tags?: string[]; desc?: string; offerable?: boolean }
export type Augment = Omit<RawAugment, 'id'> & { id: string }
const rawStat = stat as unknown as StaticData & { augments: RawAugment[] }
// A few augments have no Riot id in the static snapshot; they are keyed by name (same rule as the pipeline).
export const S = { ...rawStat, augments: rawStat.augments.map((a): Augment => ({ ...a, id: a.id || `name:${a.name}` })) }
export const engine = createEngine({
  c: constants,
  stat: S,
  meta: meta as unknown as MetaData,
  tables: tablesJson as unknown as TablesData,
  model: modelJson as unknown as ModelData,
})
export const rules = ruleIndex(parseRules(rulesText))
export const dataInfo = procMeta as { matches: number; patch: string }
export const metaInfo = meta as unknown as { patch: string; rank_filter?: string; window?: string }

const unitById = new Map(S.units.map((u) => [u.id, u]))
const itemById = new Map((S.items ?? []).map((i) => [i.id, i]))
const augById = new Map(S.augments.map((a) => [a.id, a]))
export const unitName = (id: string) => unitById.get(id)?.name ?? id
export const unitCost = (id: string) => unitById.get(id)?.cost ?? 1
export const itemName = (id: string) => itemById.get(id)?.name ?? id
export const augment = (id: string) => augById.get(id)
export const components = (S.items ?? []).filter((i) => i.kind === 'component')
// Icons are bundled from Riot Data Dragon by scripts/fetch_icons.py (no network calls during play).
const ICONS = `${import.meta.env.BASE_URL}icons`
export const unitIcon = (id: string) => `${ICONS}/u/${id}.png`
export const itemIcon = (id: string) => `${ICONS}/i/${id}.png`
export const compById = (id: string) => engine.input.comps.find((c) => c.id === id)
export { constants }

export const augmentTiers = augmentTiersJson as unknown as TierTable
export const augmentStages = augmentStagesOf(S.augments)
