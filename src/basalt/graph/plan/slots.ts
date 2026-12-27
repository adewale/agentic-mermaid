/** A gap track is constrained by OPEN excluded intervals. Two touching
 * obstacles leave one legal coordinate at the common endpoint. Keep the
 * original candidate order (including ties from the ends of nested bands)
 * while replacing a linear membership test per candidate by a binary search.
 * A tiny roster needs no sort. */
export function freeSlots(blocked: readonly (readonly [number, number])[]): (x: number) => boolean {
  if (!blocked.length) return everywhere
  if (blocked.length < 8 || blocked.some(([a, b]) => Number.isNaN(a) || Number.isNaN(b))) {
    return x => {
      for (const [a, b] of blocked) if (!(x <= a || x >= b)) return false
      return true
    }
  }
  const bands: number[] = []
  for (const [a, b] of blocked.slice().sort((x, y) => x[0] - y[0])) {
    if (b <= a) continue
    const last = bands.length - 1
    if (last < 0 || a >= bands[last]!) bands.push(a, b)
    else if (b > bands[last]!) bands[last] = b
  }
  return x => {
    if (Number.isNaN(x)) return false
    let lo = 0, hi = bands.length / 2
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (bands[2 * mid]! < x) lo = mid + 1
      else hi = mid
    }
    return lo === 0 || x >= bands[2 * lo - 1]!
  }
}
function everywhere(): boolean { return true }

/** Independent jogs must not acquire the same track depth merely because
 * their cross-axis spans are disjoint. Split only at a full pitch of air.
 * Runs on an accepted bus stay together. The assignment below uses existing
 * order inside each island, and still sees every fixed obstacle. */
export function independentTracks<T extends { lo: number; hi: number; bus?: number }>(pieces: T[], pitch: number): T[][] {
  if (pieces.length < 2) return [pieces]
  const ordered = pieces.slice().sort((a, b) => a.lo - b.lo)
  const reach = new Map<number, number>()
  for (const p of ordered) if (p.bus !== undefined) reach.set(p.bus, Math.max(reach.get(p.bus) ?? -Infinity, p.hi))
  const cuts: number[] = []
  let end = Infinity
  for (const [i, p] of ordered.entries()) {
    if (p.lo > end + pitch) cuts.push(p.lo)
    const hi = p.bus === undefined ? p.hi : reach.get(p.bus)!
    end = i ? Math.max(end, hi) : hi
  }
  if (!cuts.length) return [pieces]
  const parts: T[][] = Array.from({ length: cuts.length + 1 }, () => [])
  for (const p of pieces) {
    let lo = 0, hi = cuts.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (cuts[mid]! <= p.lo) lo = mid + 1
      else hi = mid
    }
    parts[lo]!.push(p)
  }
  return parts
}
