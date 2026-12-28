// Bootstrap intervals over the browser harness's tables, on the Node
// harness's seeded generator and order statistics (../stats.ts). A table is
// [unit][round]: units are diagrams or edit sequences, rounds are the
// interleaved repetitions. The bootstrap resamples both, keeping an arm and
// its comparator paired by round.

import { geomean, median, quantile, rng } from '../stats.ts'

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
