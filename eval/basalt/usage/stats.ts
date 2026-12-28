// Seeded statistics for the real-usage benchmark: medians, geometric means and
// bootstrap 95% intervals that resample diagrams and, within a diagram, the
// process (round) each arm's value came from.

export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

export function quantile(values: readonly number[], q: number): number {
  if (!values.length) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const at = (sorted.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at)
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo)
}
export const median = (values: readonly number[]) => quantile(values, 0.5)
export const geomean = (values: readonly number[]) => values.length ? Math.exp(values.reduce((s, v) => s + Math.log(Math.max(v, 1e-6)), 0) / values.length) : Number.NaN
export const sum = (values: readonly number[]) => values.reduce((s, v) => s + v, 0)

export interface Interval { value: number; lo: number; hi: number; n: number }

/** Per item, one value per process (round). Point: the statistic of the
 * per-item medians. Interval: resample items, and for each a random process. */
export function itemBootstrap(values: readonly (readonly number[])[], statistic: (xs: number[]) => number, seed: number, draws = 2000): Interval {
  const items = values.filter(v => v.length)
  const value = statistic(items.map(v => median(v)))
  if (items.length < 2) return { value, lo: Number.NaN, hi: Number.NaN, n: items.length }
  const random = rng(seed), out: number[] = []
  for (let b = 0; b < draws; b++) {
    const xs: number[] = []
    for (let i = 0; i < items.length; i++) { const item = items[Math.floor(random() * items.length)]!; xs.push(item[Math.floor(random() * item.length)]!) }
    out.push(statistic(xs))
  }
  return { value, lo: quantile(out, 0.025), hi: quantile(out, 0.975), n: items.length }
}

/** Geometric-mean ratio B/A over paired items (each arm: one value per
 * process), with an interval resampling items and each arm's process. */
export function ratioBootstrap(a: readonly (readonly number[])[], b: readonly (readonly number[])[], seed: number, draws = 2000): Interval {
  const pairs = a.map((x, i) => [x, b[i]!] as const).filter(([x, y]) => x.length && y?.length)
  const logRatio = (x: number, y: number) => Math.log(Math.max(y, 1e-6)) - Math.log(Math.max(x, 1e-6))
  const value = pairs.length ? Math.exp(pairs.reduce((s, [x, y]) => s + logRatio(median(x), median(y)), 0) / pairs.length) : Number.NaN
  if (pairs.length < 2) return { value, lo: Number.NaN, hi: Number.NaN, n: pairs.length }
  const random = rng(seed), out: number[] = []
  for (let d = 0; d < draws; d++) {
    let s = 0
    for (let i = 0; i < pairs.length; i++) {
      const [x, y] = pairs[Math.floor(random() * pairs.length)]!
      s += logRatio(x[Math.floor(random() * x.length)]!, y[Math.floor(random() * y.length)]!)
    }
    out.push(Math.exp(s / pairs.length))
  }
  return { value, lo: quantile(out, 0.025), hi: quantile(out, 0.975), n: pairs.length }
}

/** Ratio of sums B/A over paired items, same resampling. */
export function sumRatioBootstrap(a: readonly (readonly number[])[], b: readonly (readonly number[])[], seed: number, draws = 2000): Interval {
  const pairs = a.map((x, i) => [x, b[i]!] as const).filter(([x, y]) => x.length && y?.length)
  const value = sum(pairs.map(([, y]) => median(y))) / sum(pairs.map(([x]) => median(x)))
  if (pairs.length < 2) return { value, lo: Number.NaN, hi: Number.NaN, n: pairs.length }
  const random = rng(seed), out: number[] = []
  for (let d = 0; d < draws; d++) {
    let sa = 0, sb = 0
    for (let i = 0; i < pairs.length; i++) {
      const [x, y] = pairs[Math.floor(random() * pairs.length)]!
      sa += x[Math.floor(random() * x.length)]!
      sb += y[Math.floor(random() * y.length)]!
    }
    out.push(sb / sa)
  }
  return { value, lo: quantile(out, 0.025), hi: quantile(out, 0.975), n: pairs.length }
}

export const fmt = (x: number, digits = 2) => Number.isFinite(x) ? (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(digits)) : '—'
export const fmtInterval = (i: Interval, digits = 2) => Number.isFinite(i.lo) ? `${fmt(i.value, digits)} [${fmt(i.lo, digits)}, ${fmt(i.hi, digits)}]` : fmt(i.value, digits)
