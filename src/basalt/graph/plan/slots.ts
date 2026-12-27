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
