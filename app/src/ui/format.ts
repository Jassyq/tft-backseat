export const pct = (p: number | null | undefined, digits = 0) => (p === null || p === undefined ? '–' : `${(p * 100).toFixed(digits)}%`)
export const n1 = (x: number | undefined) => (x === undefined ? '–' : x.toFixed(2))
export const thousands = (n: number) => n.toLocaleString('en-US')
