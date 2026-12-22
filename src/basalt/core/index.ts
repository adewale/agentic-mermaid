import type { BoxRole, GeometryUnit, GeometryView, PointRole, PrimitiveRef, QueryBand, SpatialIndex, SpatialQueryScope } from './geometry.ts'

type Kind = PrimitiveRef['kind']
interface Bounds { x: number; y: number; right: number; bottom: number }
interface Layer { rounding: Set<Row> }
interface Row extends Bounds { ref: PrimitiveRef; layer: Layer; start?: number; count?: number }
const kinds: readonly Kind[] = ['box', 'point', 'path', 'ellipse']

/** Exact primitive bounds, scanned in kind and row order. Mutations retain
 * path membership and producer round-trip facts independently of queries. */
export function createSpatialIndex<Unit extends GeometryUnit>(geometry: GeometryView<Unit>): SpatialIndex<Unit> {
  if (geometry.spatialIndex) return geometry.spatialIndex
  let revision = -1
  const rows: Record<Kind, Array<Row | undefined>> = { box: [], point: [], path: [], ellipse: [] }
  const emptyPaths = new Set<number>()
  const layers = new Map<string, Layer>(), pointPaths = new Map<number, Set<number>>()
  const layer = (kind: Kind, role?: BoxRole | PointRole): Layer => {
    const key = role === undefined ? kind : `${kind}:${role}`
    let value = layers.get(key)
    if (!value) { value = { rounding: new Set() }; layers.set(key, value) }
    return value
  }
  const remove = (row: Row): void => { row.layer.rounding.delete(row) }
  const place = (kind: Kind, at: number, bounds: Bounds | undefined, role?: BoxRole | PointRole, roundTrip = true): void => {
    let row = rows[kind][at]
    if (row) remove(row)
    if (!bounds) { rows[kind][at] = undefined; return }
    const target = layer(kind, role)
    if (!row) row = { ref: { kind, index: at }, layer: target, ...bounds }
    else { row.layer = target; row.x = bounds.x; row.y = bounds.y; row.right = bounds.right; row.bottom = bounds.bottom }
    rows[kind][at] = row
    if (!roundTrip) target.rounding.add(row)
  }
  const pointBounds = (at: number): Bounds | undefined => {
    if (at >= geometry.points.length || geometry.points.active[at] !== 1) return undefined
    const x = geometry.points.x[at]!, y = geometry.points.y[at]!
    return { x, y, right: x, bottom: y }
  }
  const pathBounds = (at: number): Bounds | undefined => {
    if (at >= geometry.paths.length) return undefined
    const start = geometry.paths.pointStart[at]!, count = geometry.paths.pointCount[at]!
    if (!count) return undefined
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
    for (let point = start; point < start + count; point++) {
      const px = geometry.points.x[point]!, py = geometry.points.y[point]!
      x = Math.min(x, px); y = Math.min(y, py); right = Math.max(right, px); bottom = Math.max(bottom, py)
    }
    return { x, y, right, bottom }
  }
  const updatePathBounds = (at: number): void => {
    const before = rows.path[at], start = before?.start, count = before?.count
    place('path', at, pathBounds(at))
    const row = rows.path[at]
    if (row) { row.start = start; row.count = count }
  }
  const updatePath = (at: number): void => {
    if (at < geometry.paths.length && geometry.paths.pointCount[at] === 0) emptyPaths.add(at)
    else emptyPaths.delete(at)
    const old = rows.path[at], touched = new Set<number>(), affected = new Set<number>()
    if (old?.start !== undefined) for (let point = old.start; point < old.start + old.count!; point++) {
      const peers = pointPaths.get(point)
      peers?.delete(at); if (!peers?.size) pointPaths.delete(point)
      touched.add(point)
    }
    const start = geometry.paths.pointStart[at]!, count = at < geometry.paths.length ? geometry.paths.pointCount[at]! : 0
    for (let point = start; point < start + count; point++) {
      let peers = pointPaths.get(point)
      if (!peers) { peers = new Set(); pointPaths.set(point, peers) }
      peers.add(at); touched.add(point)
    }
    place('path', at, pathBounds(at))
    const row = rows.path[at]
    if (row) { row.start = start; row.count = count }
    for (const point of touched) {
      place('point', point, pointBounds(point), geometry.points.role[point])
      for (const peer of pointPaths.get(point) ?? []) if (peer !== at) affected.add(peer)
    }
    for (const peer of affected) updatePathBounds(peer)
  }
  const update = (kind?: Kind, at = 0): void => {
    if (kind === 'box') {
      const b = geometry.boxes
      place(kind, at, at < b.length ? { x: b.x[at]!, y: b.y[at]!, right: b.right[at]!, bottom: b.bottom[at]! } : undefined, b.role[at], b.x[at]! + b.width[at]! === b.right[at]! && b.y[at]! + b.height[at]! === b.bottom[at]!)
    } else if (kind === 'ellipse') {
      const e = geometry.ellipses
      place(kind, at, at < e.length ? { x: e.cx[at]! - e.rx[at]!, y: e.cy[at]! - e.ry[at]!, right: e.cx[at]! + e.rx[at]!, bottom: e.cy[at]! + e.ry[at]! } : undefined)
    } else if (kind === 'point') {
      place(kind, at, pointBounds(at), geometry.points.role[at])
      for (const path of pointPaths.get(at) ?? []) updatePathBounds(path)
    } else if (kind === 'path') updatePath(at)
    revision = geometry.revision
  }
  const synchronize = (): void => {
    if (revision === geometry.revision) return
    layers.clear(); pointPaths.clear(); emptyPaths.clear()
    for (const kind of kinds) rows[kind].length = 0
    for (let at = 0; at < geometry.boxes.length; at++) update('box', at)
    for (let at = 0; at < geometry.points.length; at++) update('point', at)
    for (let at = 0; at < geometry.paths.length; at++) update('path', at)
    for (let at = 0; at < geometry.ellipses.length; at++) update('ellipse', at)
    revision = geometry.revision
  }
  synchronize()
  const index: SpatialIndex<Unit> = {
    unit: geometry.unit, get revision() { return revision }, synchronize, update,
    emptyPaths() { synchronize(); return emptyPaths.values() },
    boxesRoundTrip(role: BoxRole): boolean { synchronize(); return !layers.get(`box:${role}`)?.rounding.size },
    query(band: QueryBand, contact: 'interior' | 'touching', scope?: SpatialQueryScope): PrimitiveRef[] {
      synchronize()
      const found: PrimitiveRef[] = []
      const selected = scope?.role === undefined ? undefined : layers.get(`${scope.kind}:${scope.role}`)
      for (const kind of kinds) {
        if (scope && kind !== scope.kind) continue
        for (const row of rows[kind]) {
          if (!row || scope?.role !== undefined && row.layer !== selected) continue
          const overlaps = contact === 'interior'
            ? band.x < row.right && row.x < band.right && band.y < row.bottom && row.y < band.bottom
            : band.x <= row.right && row.x <= band.right && band.y <= row.bottom && row.y <= band.bottom
          if (overlaps) found.push(row.ref)
        }
      }
      return found
    },
  }
  geometry.spatialIndex = index
  return index
}
