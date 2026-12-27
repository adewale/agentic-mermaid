import { ARRIVAL_SLOT_PITCH, MIN_ARRIVAL_SLOT_PITCH } from '../../../layout/terminal-assignment.ts'

/** Project a fixed-order run onto one free interval. Subtracting the pitch
 * turns the separation inequalities into monotonicity. Adjacent violating
 * blocks coalesce at their least-squares mean, then a common bound clips
 * all the means. After ordering, each end enters and leaves the stack once. */
function projectRun(preferred: readonly number[], seats: number[], start: number, stop: number, low: number, high: number) {
  if (stop <= start) return
  const width = stop - start - 1
  const pitch = width ? Math.min(ARRIVAL_SLOT_PITCH, (high - low) / width) : 0
  const sums: number[] = [], sizes: number[] = []
  for (let i = start; i < stop; i++) {
    let sum = preferred[i]! - (i - start) * pitch, size = 1
    while (sums.length && sums[sums.length - 1]! * size > sum * sizes[sizes.length - 1]!) {
      sum += sums.pop()!
      size += sizes.pop()!
    }
    sums.push(sum)
    sizes.push(size)
  }
  let i = start
  for (let b = 0; b < sums.length; b++) {
    const mean = Math.max(low, Math.min(high - width * pitch, sums[b]! / sizes[b]!))
    for (let n = sizes[b]!; n > 0; n--, i++) seats[i] = mean + (i - start) * pitch
  }
}

/** Independent ends in approach order, with fixed straight runs and accepted
 * trunks as barriers. Every variable gets a private seat. A lack of capacity
 * declines the face instead of granting permission to share an arrowhead.
 * The cut between runs follows approach order subject to room on both sides.
 * For these cuts the projection is optimal at the chosen pitch. */
export function fitTerminalSide(preferred: readonly number[], approaches: readonly number[], held: readonly number[], lo: number, hi: number, heldRanks?: readonly number[]): number[] | undefined {
  const n = preferred.length, pitch = MIN_ARRIVAL_SLOT_PITCH
  if (!n) return []
  if (hi - lo < (n - 1) * pitch) return undefined
  const seats: number[] = []
  if (!held.length) {
    projectRun(preferred, seats, 0, n, lo, hi)
    return seats
  }
  const barriers = held.slice().sort((a, b) => a - b)
  const runs: Array<{ low: number; high: number; limit: number; capacity: number }> = []
  let low = lo, remaining = 0
  for (let k = 0; k <= barriers.length; k++) {
    const barrier = barriers[k] ?? Infinity, high = Math.min(hi, barrier - pitch)
    const limit = heldRanks ? heldRanks[k] ?? Infinity : barrier
    if (low <= high) {
      const capacity = 1 + Math.floor((high - low) / pitch)
      runs.push({ low, high, limit, capacity })
      remaining += capacity
    }
    low = Math.max(low, barrier + pitch)
  }
  if (remaining < n) return undefined
  let start = 0
  for (const run of runs) {
    if (start === n) break
    remaining -= run.capacity
    let stop = start
    while (stop < n && stop - start < run.capacity && approaches[stop]! <= run.limit) stop++
    stop = Math.max(stop, n - remaining)
    projectRun(preferred, seats, start, stop, run.low, run.high)
    start = stop
  }
  return seats
}
