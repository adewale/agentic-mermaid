import type { TerminalBounds } from './terminal-document.ts'

/** Search needs occupied cells and their current extent, not diagram nodes. */
export interface PathOccupancy {
  has(key: string): boolean
  /** For integer grid coordinates, the numeric form must agree with `has("x,y")`. */
  hasCell?(x: number, y: number): boolean
  readonly extent: Readonly<{ maxX: number; maxY: number }>
}

/** Sparse occupancy retaining Map's payload contract for graph layout. Bounds
 * follow insertion, deletion and clearing, including temporary reservations. */
export class OccupancyMap<T = true> extends Map<string, T> implements PathOccupancy {
  private columns = new Map<number, number>()
  private rows = new Map<number, number>()
  private limits: Readonly<{ maxX: number; maxY: number }> = Object.freeze({ maxX: 0, maxY: 0 })
  /** Numeric mirror of in-range keys, so search avoids building strings. */
  private cells = new Set<number>()
  private outOfRange = 0

  constructor(entries?: Iterable<readonly [string, T]>) {
    super()
    if (entries) for (const [key, value] of entries) this.set(key, value)
  }

  get extent(): Readonly<{ maxX: number; maxY: number }> { return this.limits }

  override set(key: string, value: T): this {
    if (!this.has(key)) {
      const [x, y] = coordinates(key)
      if (inRange(x, y)) this.cells.add(cellKey(x, y))
      else this.outOfRange++
      this.columns.set(x, (this.columns.get(x) ?? 0) + 1)
      this.rows.set(y, (this.rows.get(y) ?? 0) + 1)
      if (x > this.limits.maxX || y > this.limits.maxY) this.limits = Object.freeze({ maxX: Math.max(this.limits.maxX, x), maxY: Math.max(this.limits.maxY, y) })
    }
    return super.set(key, value)
  }

  override delete(key: string): boolean {
    if (!super.delete(key)) return false
    const [x, y] = coordinates(key)
    if (inRange(x, y)) this.cells.delete(cellKey(x, y))
    else this.outOfRange--
    const remove = (counts: Map<number, number>, coordinate: number): void => {
      const count = counts.get(coordinate)!
      if (count === 1) counts.delete(coordinate)
      else counts.set(coordinate, count - 1)
    }
    remove(this.columns, x); remove(this.rows, y)
    const maxX = x === this.limits.maxX && !this.columns.has(x) ? maximum(this.columns) : this.limits.maxX
    const maxY = y === this.limits.maxY && !this.rows.has(y) ? maximum(this.rows) : this.limits.maxY
    if (maxX !== this.limits.maxX || maxY !== this.limits.maxY) this.limits = Object.freeze({ maxX, maxY })
    return true
  }

  hasCell(x: number, y: number): boolean {
    return inRange(x, y) ? this.cells.has(cellKey(x, y)) : this.outOfRange > 0 && this.has(`${x},${y}`)
  }

  override clear(): void {
    super.clear(); this.columns.clear(); this.rows.clear(); this.cells.clear(); this.outOfRange = 0
    this.limits = Object.freeze({ maxX: 0, maxY: 0 })
  }
}

const INVALID_COORDINATES = 'Occupancy keys must be integer x,y coordinates'
const CELL_SPAN = 2 ** 26
const inRange = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < CELL_SPAN && y < CELL_SPAN
const cellKey = (x: number, y: number): number => x * CELL_SPAN + y

/** Fixed geometry needs no payload or per-axis deletion counts. Keep one
 * key per cell, including the string fallback outside the packed range. */
export function fixedObstacles(boxes: readonly TerminalBounds[], points: readonly { x: number; y: number }[] = []): Required<PathOccupancy> {
  const cells = new Set<number | string>()
  let maxX = 0, maxY = 0
  const add = (x: number, y: number): void => {
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) throw new RangeError(INVALID_COORDINATES)
    cells.add(inRange(x, y) ? cellKey(x, y) : `${x},${y}`)
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
  }
  for (const box of boxes) {
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) add(x, y)
  }
  for (const point of points) add(point.x, point.y)
  const hasCell = (x: number, y: number): boolean => cells.has(inRange(x, y) ? cellKey(x, y) : `${x},${y}`)
  return {
    extent: Object.freeze({ maxX, maxY }),
    hasCell,
    has(key) {
      const pair = parseCoordinates(key)
      return pair !== undefined && hasCell(pair[0], pair[1])
    },
  }
}

/** A live view: a temporary reservation may extend the search, then
 * shrink it again, without ever removing an overlapping fixed cell. */
export function combinedOccupancy(a: Required<PathOccupancy>, b: Required<PathOccupancy>): Required<PathOccupancy> {
  return {
    get extent() {
      const left = a.extent, right = b.extent
      return { maxX: Math.max(left.maxX, right.maxX), maxY: Math.max(left.maxY, right.maxY) }
    },
    has: key => a.has(key) || b.has(key),
    hasCell: (x, y) => a.hasCell(x, y) || b.hasCell(x, y),
  }
}

function parseCoordinates(key: string): readonly [number, number] | undefined {
  const comma = key.indexOf(','), x = Number(key.slice(0, comma)), y = Number(key.slice(comma + 1))
  if (comma < 1 || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || key !== `${x},${y}`) return undefined
  return [x, y]
}

function coordinates(key: string): readonly [number, number] {
  const pair = parseCoordinates(key)
  if (!pair) throw new RangeError(INVALID_COORDINATES)
  return pair
}

function maximum(counts: ReadonlyMap<number, number>): number {
  let maximum = 0
  for (const coordinate of counts.keys()) maximum = Math.max(maximum, coordinate)
  return maximum
}

/** Legacy callers may supply an ordinary Map; built-in layouts retain bounds. */
export function pathOccupancy(cells: PathOccupancy | ReadonlyMap<string, unknown>): PathOccupancy {
  if ('extent' in cells) return cells
  let maxX = 0, maxY = 0
  for (const key of cells.keys()) { const [x, y] = coordinates(key); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
  return { has: key => cells.has(key), extent: { maxX, maxY } }
}
