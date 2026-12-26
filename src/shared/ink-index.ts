import type { Rectangle } from './rectangle.ts'

// The lazy browser build inlines this file into the layout backend as a
// declaration-only leaf (scripts/build/runtime-render-contract.ts), so it may
// import types only. The box below is built exactly as `rectangleFromEdges` builds
// it, and the query is the same strict test as `rectanglesOverlap`.

export interface InkTree<T> { bounds: Rectangle; leaves?: readonly T[]; left?: InkTree<T>; right?: InkTree<T> }

/** Stable comparison and merge work must have the same ledger in every host. */
export function chargeInkSort<T>(items: T[], compare: (a: T, b: T) => number, charge: (count?: number) => void): void {
  let ordered = 1
  for (; ordered < items.length; ordered++) { charge(); if (compare(items[ordered - 1]!, items[ordered]!) > 0) break }
  if (ordered >= items.length) return
  charge(items.length)
  const middle = Math.floor(items.length / 2), left = items.slice(0, middle), right = items.slice(middle)
  chargeInkSort(left, compare, charge); chargeInkSort(right, compare, charge)
  let a = 0, b = 0
  for (let i = 0; i < items.length; i++) {
    charge()
    let takeLeft = a < left.length && b === right.length
    if (a < left.length && b < right.length) { charge(); takeLeft = !(compare(left[a]!, right[b]!) > 0) }
    items[i] = takeLeft ? left[a++]! : right[b++]!
  }
}

/** Stable in-place sort for a ledger that counts comparisons. How often
 * `Array.sort` calls its comparator changes once the engine compiles it, so a
 * comparator must never charge. Merges the runs already in order, which costs
 * about what the engine's own sort does. */
export function chargeComparisons<T>(items: T[], compare: (a: T, b: T) => number, charge: () => void): void {
  const after = (a: T, b: T): boolean => { charge(); return compare(a, b) > 0 }
  let ends: number[] = []
  for (let start = 0, end = 1; start < items.length; start = end++) {
    if (end < items.length) {
      const falling = after(items[start]!, items[end++]!)
      while (end < items.length && after(items[end - 1]!, items[end]!) === falling) end++
      if (falling) for (let a = start, b = end - 1; a < b; a++, b--) [items[a], items[b]] = [items[b]!, items[a]!]
    }
    ends.push(end)
  }
  while (ends.length > 1) {
    const from = items.slice(), merged: number[] = []
    for (let run = 0, start = 0; run < ends.length; run += 2) {
      const middle = ends[run]!, end = ends[run + 1] ?? middle
      for (let a = start, b = middle; start < end; start++) items[start] = a < middle && (b >= end || !after(from[a]!, from[b]!)) ? from[a++]! : from[b++]!
      merged.push(end)
    }
    ends = merged
  }
}

/** The caller owns these arrays and chooses its accounting and tie order. */
export function buildInkTree<T>(items: T[], bounds: (item: T) => Rectangle, charge?: (count?: number) => void, tie?: (a: T, b: T) => number): InkTree<T> | undefined {
  const build = (rows: T[], sortedAxis?: 'x' | 'y'): InkTree<T> => {
    charge?.(rows.length + 1)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const row of rows) {
      const b = bounds(row)
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y)
      x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom)
    }
    const box: Rectangle = { x: x0, y: y0, width: x1 - x0, height: y1 - y0, right: x1, bottom: y1 }
    if (rows.length <= 8) return { bounds: box, leaves: rows }
    const axis = x1 - x0 >= y1 - y0 ? 'x' : 'y'
    const compare = (a: T, b: T) => bounds(a)[axis] - bounds(b)[axis] || tie?.(a, b) || 0
    // A child keeps its parent's order while the immutable bounds use the
    // same axis and tie rule; no comparison scan or sort is needed again.
    if (axis !== sortedAxis) {
      if (charge) chargeInkSort(rows, compare, charge)
      else rows.sort(compare)
    }
    const middle = Math.floor(rows.length / 2)
    return { bounds: box, left: build(rows.slice(0, middle), axis), right: build(rows.slice(middle), axis) }
  }
  return items.length ? build(items) : undefined
}

/** Immutable broad phase for one retained geometry snapshot. Queries keep the
 * original strict intersection predicate; construction and visits share the
 * caller's existing work allowance. Sparse batches stay linear: sorting a huge
 * isolated roster for a handful of contacts costs more than those scans.
 * Rebuild after any route changes. */
export function createInkIndex<T>(items: readonly T[], bounds: (item: T) => Rectangle, charge: (count?: number) => void, expectedQueries: number): (box: Rectangle) => T[] {
  let root: InkTree<T> | undefined
  // Each level scans and sorts its rows. Only pay that construction cost for
  // batches with enough planned queries to recover the squared-depth work.
  const depth = Math.ceil(Math.log2(Math.max(2, items.length)))
  const useIndex = items.length > 8 && expectedQueries > depth * depth
  return box => {
    const found: T[] = []
    const overlaps = (b: Rectangle): boolean => {
      charge()
      return box.x < b.right && b.x < box.right && box.y < b.bottom && b.y < box.bottom
    }
    const visit = (branch: InkTree<T>): void => {
      if (!overlaps(branch.bounds)) return
      if (!branch.leaves) { visit(branch.left!); visit(branch.right!) }
      else for (const item of branch.leaves) if (overlaps(bounds(item))) found.push(item)
    }
    if (!root) {
      if (!useIndex) {
        for (const item of items) if (overlaps(bounds(item))) found.push(item)
        return found
      }
      root = buildInkTree([...items], bounds, charge)!
    }
    visit(root)
    return found
  }
}
