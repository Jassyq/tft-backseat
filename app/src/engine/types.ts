// Engine inputs. Pure data, no React.

export type OwnedUnit = { id: string; star: 1 | 2 | 3; items: string[] }

export type GameState = {
  stage: string // "3-2"
  level: number
  xp?: number
  gold: number
  hp: number
  /** +3 = three wins in a row, -2 = two losses. */
  streak: number
  /** Board and bench. */
  units: OwnedUnit[]
  /** Unbuilt components held. */
  components: string[]
  /** Completed items not on a unit. */
  items: string[]
  augments: string[]
  offered?: string[]
  /** Units the player marked as contested. */
  contested?: string[]
  /** Copies of a unit seen on other boards, by unit id (the player enters these). */
  seenElsewhere?: Record<string, number>
  /** Unlockable units the player has unlocked this game. */
  unlocked?: string[]
  mode: 'top4' | 'first'
  /** Comp id the player has chosen to follow. Pivots are measured against it. */
  plan?: string
  /** What the pivot detector has seen so far (see pivot.ts). */
  pivot?: PivotMemory
}

/** Hysteresis memory for the pivot detector: who has been beating the plan, and for how many updates. */
export type PivotMemory = { challenger: string | null; streak: number; sig: string; dismissed: boolean }

/** The slice of data/static/set19.json the engine reads. */
export type StaticUnit = { id: string; name: string; cost: number; traits: string[]; unlockable: boolean }
export type StaticItem = { id: string; name?: string; kind?: string; recipe: string[] | null }
export type StaticTrait = { id: string; name: string; type?: string; breakpoints?: number[]; members?: string[] }
export type StaticData = { units: StaticUnit[]; items?: StaticItem[]; traits?: StaticTrait[] }

/** data/metatft/comp_paths.json */
export type MetaComp = {
  id: string
  name: string
  tier: string
  style: string
  final_units: string[]
  early_boards: Record<string, { units: string[]; round_wr: number }>
  levelling: Record<string, string>
  final_level_dist: Record<string, number>
  stats: { avg_place: number; top4: number; win: number; pick_rate: number }
  /** Core items by component, if a data source supplies them. Not in the MetaTFT capture yet. */
  core_items?: string[]
}
export type MetaData = { patch: string; comps: MetaComp[] }

/** The slice of data/processed/tables.json the engine reads: Riot and MetaTFT outcome rates reconciled per comp. */
export type Reconciled = { riot: number; prior: number; combined: number; weight_riot: number; z: number; disagree: boolean }
type Cell = { n: number }
export type TablesData = {
  comps: Record<
    string,
    { n: number; avg_place_shrunk?: number; reconciled?: Partial<Record<'top4' | 'win', Reconciled>> }
  >
  /** The comp's most common carry items, most common first. */
  core_items?: Record<string, string[]>
  comp_carry_star?: Record<string, Record<string, Cell>>
  comp_core_item_count?: Record<string, Record<string, Cell>>
}

/** data/processed/model.json: linear heads over named features. */
export type LinearHead = { intercept: number; weights: number[] }
export type ModelData = {
  features: string[]
  comp_ids: string[]
  top4: LinearHead
  win: LinearHead
  place: LinearHead
  comp_feature_means: Record<string, { carry_star2: number; carry_star3: number; core_items: number }>
  /** Average model output over each comp's own boards (probabilities for top4 and win, placement for place). */
  comp_mean_prediction: Record<'top4' | 'win' | 'place', Record<string, number>>
}

export type Plan = 'reroll' | 'fast8' | 'standard'

/** A comp with its unit names resolved to ids and its roll plan derived from MetaTFT's style. */
export type Comp = {
  id: string
  name: string
  tier: string
  style: string
  plan: Plan
  /** Level at which this comp does its main rolling, from the style or the final level distribution. */
  rollLevel: number
  carry: string // unit id
  carryName: string
  carryCost: number
  carryUnlockable: boolean
  finalUnits: string[] // ids
  boards: Record<number, string[]> // level 4..7 -> ids; 8+ uses finalUnits
  levelling: Record<number, string>
  stats: MetaComp['stats']
  coreItems?: string[]
  /** Reconciled Riot + MetaTFT outcome rates and the Riot sample size, when tables are loaded. */
  outcome?: { n: number; top4?: Reconciled; win?: Reconciled }
}
