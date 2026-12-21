import type { GeometryUnit, GeometryView, PrimitiveRef, QueryBand, SpatialIndex } from './geometry.ts'

interface Bounds { readonly x: number; readonly y: number; readonly right: number; readonly bottom: number }
interface Row { readonly ref: PrimitiveRef; readonly bounds: Bounds }

/** Correctness-first uniform grid, rebuilt only when its slab revision changes.
 * Each primitive is stored once by its minimum corner. Query bands expand by
 * the largest primitive span IN BUCKETS before exact bounds filtering. This
 * keeps storage linear even for overlapping container frames; a large frame
 * can make a query visit all buckets. No incremental-performance claim yet.
 */
export function createSpatialIndex<Unit extends GeometryUnit>(geometry: GeometryView<Unit>): SpatialIndex<Unit> {
  let revision = -1, rows: Row[] = [], divisions = 1, maxSpanX = 0, maxSpanY = 0
  let extent: Bounds = { x: 0, y: 0, right: 0, bottom: 0 }
  const buckets = new Map<number, number[]>()
  const bucket = (value: number, min: number, max: number): number => {
    if (value <= min || min === max) return 0
    if (value >= max) return divisions - 1
    const span = max - min
    // Halving only the overflow case keeps normalization finite without
    // underflowing tiny, otherwise representable coordinate differences.
    const ratio = Number.isFinite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2)
    return Math.min(divisions - 1, Math.max(0, Math.floor(ratio * divisions)))
  }
  const xBucket = (x: number): number => bucket(x, extent.x, extent.right)
  const yBucket = (y: number): number => bucket(y, extent.y, extent.bottom)
  const synchronize = (): void => {
    if (revision === geometry.revision) return
    const next: Row[] = []
    for (let i = 0; i < geometry.boxes.owner.length; i++) next.push({ ref: Object.freeze({ kind: 'box', index: i }), bounds: { x: geometry.boxes.x[i]!, y: geometry.boxes.y[i]!, right: geometry.boxes.right[i]!, bottom: geometry.boxes.bottom[i]! } })
    for (let i = 0; i < geometry.points.owner.length; i++) {
      if (geometry.points.active[i] !== 1) continue
      const x = geometry.points.x[i]!, y = geometry.points.y[i]!
      next.push({ ref: Object.freeze({ kind: 'point', index: i }), bounds: { x, y, right: x, bottom: y } })
    }
    for (let i = 0; i < geometry.paths.owner.length; i++) {
      const start = geometry.paths.pointStart[i]!, count = geometry.paths.pointCount[i]!
      if (!count) continue
      let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
      for (let at = start; at < start + count; at++) {
        if (geometry.points.active[at] !== 1) throw new RangeError('Path references a retired point')
        const px = geometry.points.x[at]!, py = geometry.points.y[at]!
        x = Math.min(x, px); y = Math.min(y, py); right = Math.max(right, px); bottom = Math.max(bottom, py)
      }
      next.push({ ref: Object.freeze({ kind: 'path', index: i }), bounds: { x, y, right, bottom } })
    }
    // Preserve existing box/point/path result order; the new kind follows.
    for (let i = 0; i < geometry.ellipses.owner.length; i++) {
      const ellipse = geometry.ellipses
      next.push({ ref: Object.freeze({ kind: 'ellipse', index: i }), bounds: { x: ellipse.cx[i]! - ellipse.rx[i]!, y: ellipse.cy[i]! - ellipse.ry[i]!, right: ellipse.cx[i]! + ellipse.rx[i]!, bottom: ellipse.cy[i]! + ellipse.ry[i]! } })
    }
    rows = next
    divisions = Math.max(1, Math.ceil(Math.sqrt(rows.length)))
    extent = rows.reduce<Bounds>((all, row) => ({ x: Math.min(all.x, row.bounds.x), y: Math.min(all.y, row.bounds.y), right: Math.max(all.right, row.bounds.right), bottom: Math.max(all.bottom, row.bounds.bottom) }), { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity })
    maxSpanX = 0; maxSpanY = 0; buckets.clear()
    rows.forEach((row, ordinal) => {
      const x = xBucket(row.bounds.x), y = yBucket(row.bounds.y)
      maxSpanX = Math.max(maxSpanX, xBucket(row.bounds.right) - x)
      maxSpanY = Math.max(maxSpanY, yBucket(row.bounds.bottom) - y)
      const key = y * divisions + x
      let entries = buckets.get(key)
      if (!entries) { entries = []; buckets.set(key, entries) }
      entries.push(ordinal)
    })
    revision = geometry.revision
  }
  synchronize()
  return Object.freeze({
    unit: geometry.unit,
    get revision() { return revision },
    synchronize,
    query(band: QueryBand, contact: 'interior' | 'touching'): readonly PrimitiveRef[] {
      for (const value of [band.x, band.y, band.width, band.height, band.right, band.bottom]) if (!Number.isFinite(value)) throw new RangeError('Query band must be finite')
      if (band.width < 0 || band.height < 0 || band.right < band.x || band.bottom < band.y) throw new RangeError('Query band must have ordered extents')
      if (contact !== 'interior' && contact !== 'touching') throw new TypeError('Unknown query contact rule')
      synchronize()
      const found: number[] = []
      const x0 = Math.max(0, xBucket(band.x) - maxSpanX), x1 = xBucket(band.right)
      const y0 = Math.max(0, yBucket(band.y) - maxSpanY), y1 = yBucket(band.bottom)
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (const ordinal of buckets.get(y * divisions + x) ?? []) {
        const b = rows[ordinal]!.bounds
        const overlaps = contact === 'interior'
          ? band.x < b.right && b.x < band.right && band.y < b.bottom && b.y < band.bottom
          : band.x <= b.right && b.x <= band.right && band.y <= b.bottom && b.y <= band.bottom
        if (overlaps) found.push(ordinal)
      }
      found.sort((a, b) => a - b)
      return Object.freeze(found.map(ordinal => rows[ordinal]!.ref))
    },
  })
}
