// Every engine output carries a Why: where the number came from, the key inputs, and sample size.

export type Why = {
  summary: string
  /** Repo data paths or URLs the numbers came from (data/constants.json keys, data/metatft, ...). */
  sources: string[]
  /** The inputs and intermediate numbers a reader needs to check the result. */
  numbers: Record<string, number | string | boolean>
  /** Number of observations behind a data-driven number; omitted for pure arithmetic. */
  n?: number
  /** Set when a fallback level was used, and why. */
  fallback?: string
  /** True when any input comes from a constant marked verified: false. */
  unverified?: boolean
}

export type Estimate<T = number> = { value: T; why: Why }
