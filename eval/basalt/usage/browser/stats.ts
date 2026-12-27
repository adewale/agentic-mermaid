// Seeded order and bootstrap intervals. A table is [unit][round]: units are
// diagrams or edit sequences, rounds are the interleaved repetitions. The
// bootstrap resamples both, keeping an arm and its comparator paired by round.

export function rng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffle<T>(values: readonly T[], random: () => number): T[] {
  const out = [...values]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

export function median(values: readonly number[]): number {
  if (!values.length) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function quantile(values: readonly number[], q: number): number {
  if (!values.length) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!
}

const geomean = (values: readonly number[]) => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length)

export interface Estimate { point: number; lo: number; hi: number; n: number }

type Table = readonly (readonly number[])[]
const pick = (row: readonly number[], rounds: readonly number[]) => rounds.map(r => row[r]!)

function bootstrap(units: number, rounds: number, statistic: (units: readonly number[], rounds: readonly number[]) => number, iterations: number, seed: number): Estimate {
  const all = (n: number) => Array.from({ length: n }, (_, i) => i)
  const point = statistic(all(units), all(rounds))
  if (!units || !rounds) return { point: Number.NaN, lo: Number.NaN, hi: Number.NaN, n: units }
  const random = rng(seed), draws: number[] = []
  for (let i = 0; i < iterations; i++) {
    const u = Array.from({ length: units }, () => Math.floor(random() * units))
    const r = Array.from({ length: rounds }, () => Math.floor(random() * rounds))
    draws.push(statistic(u, r))
  }
  return { point, lo: quantile(draws, 0.025), hi: quantile(draws, 0.975), n: units }
}

/** Median over units of each unit's median over rounds. */
export function absolute(table: Table, iterations: number, seed: number): Estimate {
  const rounds = table[0]?.length ?? 0
  return bootstrap(table.length, rounds, (u, r) => median(u.map(i => median(pick(table[i]!, r)))), iterations, seed)
}

/** Geometric mean over units of arm/base, each a median over the same rounds. */
export function ratio(arm: Table, base: Table, iterations: number, seed: number): Estimate {
  const rounds = arm[0]?.length ?? 0
  return bootstrap(arm.length, rounds, (u, r) => geomean(u.map(i => median(pick(arm[i]!, r)) / median(pick(base[i]!, r)))), iterations, seed)
}
