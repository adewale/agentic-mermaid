import type { BoxRole, GeometryUnit, GeometryView, PointRole, PrimitiveRef, QueryBand, SpatialIndex, SpatialQueryScope } from './geometry.ts'

type Kind = PrimitiveRef['kind']
interface Bounds { x: number; y: number; right: number; bottom: number }
interface Layer { rounding: Set<number> }
/** One kind's rows as columns, by primitive index. A row is present while
 * its primitive has bounds; `start` and `count` keep a path's point
 * membership as last indexed. A query scans these numbers in index order
 * without visiting an object per row. */
interface Rows {
  length: number
  readonly present: number[]
  readonly x: number[]; readonly y: number[]; readonly right: number[]; readonly bottom: number[]
  readonly layer: Array<Layer | undefined>
  readonly ref: PrimitiveRef[]
  readonly start: Array<number | undefined>; readonly count: Array<number | undefined>
}
const kinds: readonly Kind[] = ['box', 'point', 'path', 'ellipse']
const createRows = (): Rows => ({ length: 0, present: [], x: [], y: [], right: [], bottom: [], layer: [], ref: [], start: [], count: [] })
const clearRows = (table: Rows): void => {
  table.length = 0
  for (const column of [table.present, table.x, table.y, table.right, table.bottom, table.layer, table.ref, table.start, table.count]) column.length = 0
}

/** Exact primitive bounds, scanned in kind and row order. Mutations retain
 * path membership and producer round-trip facts independently of queries. */
export function createSpatialIndex<Unit extends GeometryUnit>(geometry: GeometryView<Unit>): SpatialIndex<Unit> {
  if (geometry.spatialIndex) return geometry.spatialIndex
  let revision = -1
  const rows: Record<Kind, Rows> = { box: createRows(), point: createRows(), path: createRows(), ellipse: createRows() }
  const emptyPaths = new Set<number>()
  // One layer per kind and role, looked up without building a key string:
  // every point a route stage or the writer appends is placed here.
  const layers: Record<Kind, Map<string | undefined, Layer>> = { box: new Map(), point: new Map(), path: new Map(), ellipse: new Map() }
  const pointPaths = new Map<number, Set<number>>()
  // Scratch for updatePath, which neither recurses nor calls out.
  const touched = new Set<number>(), affected = new Set<number>()
  const layer = (kind: Kind, role?: BoxRole | PointRole): Layer => {
    const byRole = layers[kind]
    let value = byRole.get(role)
    if (!value) { value = { rounding: new Set() }; byRole.set(role, value) }
    return value
  }
  const place = (kind: Kind, at: number, bounds: Bounds | undefined, role?: BoxRole | PointRole, roundTrip = true): void => {
    const table = rows[kind]
    while (table.length <= at) {
      const i = table.length++
      table.present.push(0); table.x.push(0); table.y.push(0); table.right.push(0); table.bottom.push(0)
      table.layer.push(undefined); table.ref.push({ kind, index: i }); table.start.push(undefined); table.count.push(undefined)
    }
    if (table.present[at]) table.layer[at]!.rounding.delete(at)
    if (!bounds) { table.present[at] = 0; table.layer[at] = undefined; table.start[at] = undefined; table.count[at] = undefined; return }
    const target = layer(kind, role)
    table.present[at] = 1; table.layer[at] = target
    table.x[at] = bounds.x; table.y[at] = bounds.y; table.right[at] = bounds.right; table.bottom[at] = bounds.bottom
    if (!roundTrip) target.rounding.add(at)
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
  const paths = rows.path
  const updatePathBounds = (at: number): void => {
    const start = paths.present[at] ? paths.start[at] : undefined, count = paths.present[at] ? paths.count[at] : undefined
    place('path', at, pathBounds(at))
    if (paths.present[at]) { paths.start[at] = start; paths.count[at] = count }
  }
  const updatePath = (at: number): void => {
    if (at < geometry.paths.length && geometry.paths.pointCount[at] === 0) emptyPaths.add(at)
    else emptyPaths.delete(at)
    touched.clear(); affected.clear()
    const oldStart = at < paths.length && paths.present[at] ? paths.start[at] : undefined
    if (oldStart !== undefined) for (let point = oldStart, end = oldStart + paths.count[at]!; point < end; point++) {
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
    if (paths.present[at]) { paths.start[at] = start; paths.count[at] = count }
    for (const point of touched) {
      place('point', point, pointBounds(point), geometry.points.role[point])
      const peers = pointPaths.get(point)
      if (peers) for (const peer of peers) if (peer !== at) affected.add(peer)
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
      const peers = pointPaths.get(at)
      if (peers) for (const path of peers) updatePathBounds(path)
    } else if (kind === 'path') updatePath(at)
    revision = geometry.revision
  }
  const synchronize = (): void => {
    if (revision === geometry.revision) return
    for (const kind of kinds) { layers[kind].clear(); clearRows(rows[kind]) }
    pointPaths.clear(); emptyPaths.clear()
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
    boxesRoundTrip(role: BoxRole): boolean { synchronize(); return !layers.box.get(role)?.rounding.size },
    query(band: QueryBand, contact: 'interior' | 'touching', scope?: SpatialQueryScope): PrimitiveRef[] {
      synchronize()
      const found: PrimitiveRef[] = []
      const scoped = scope?.role !== undefined, selected = scoped ? layers[scope.kind].get(scope.role) : undefined
      const bx = band.x, by = band.y, bright = band.right, bbottom = band.bottom, interior = contact === 'interior'
      for (const kind of kinds) {
        if (scope && kind !== scope.kind) continue
        const { length, present, x, y, right, bottom, layer: layerOf, ref } = rows[kind]
        for (let at = 0; at < length; at++) {
          if (!present[at] || scoped && layerOf[at] !== selected) continue
          const overlaps = interior
            ? bx < right[at]! && x[at]! < bright && by < bottom[at]! && y[at]! < bbottom
            : bx <= right[at]! && x[at]! <= bright && by <= bottom[at]! && y[at]! <= bbottom
          if (overlaps) found.push(ref[at]!)
        }
      }
      return found
    },
  }
  geometry.spatialIndex = index
  return index
}
