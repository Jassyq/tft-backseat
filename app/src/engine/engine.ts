// Wires the data files into a ready-to-use BranchInput. The only function the UI needs to call at load.

import type { BranchInput } from './branches.ts'
import { buildComps } from './comps.ts'
import type { Constants } from './constants.ts'
import { compileModel, coreItemStatus } from './model.ts'
import { createTrainedPredict } from './trained.ts'
import type { MetaData, ModelData, StaticData, StaticItem, TablesData } from './types.ts'

export type EngineData = { c: Constants; stat: StaticData; meta: MetaData; tables: TablesData; model: ModelData }

export function createEngine(d: EngineData): { input: BranchInput; problems: string[] } {
  const { comps, problems } = buildComps(d.stat, d.meta, d.tables)
  const items = new Map<string, StaticItem>((d.stat.items ?? []).map((i) => [i.id, i]))
  const predict = createTrainedPredict(compileModel(d.model), d.tables)
  const itemStatus: BranchInput['itemStatus'] = (comp, state) => {
    const core = d.tables.core_items?.[comp.id]
    if (!core || core.length === 0) return null
    const s = coreItemStatus(core, state, items)
    return { fit: s.ready / s.core.length, missingComponents: s.missingComponents }
  }
  return { input: { c: d.c, stat: d.stat, comps, predict, itemStatus }, problems }
}
