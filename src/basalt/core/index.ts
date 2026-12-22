import type { BoxRole, GeometryUnit, GeometryView, PointRole, PrimitiveRef, QueryBand, SpatialIndex, SpatialQueryScope } from './geometry.ts'

type Kind = PrimitiveRef['kind']
interface Bounds { x: number; y: number; right: number; bottom: number }
interface Cell { x: number; y: number; rows: Set<Row> }
interface Grid { size: number; columns: Map<number, Map<number, Cell>>; rows: Map<number, Map<number, Cell>> }
interface Layer { levels: Map<number, Grid>; unbounded: Set<Row>; rounding: Set<Row> }
interface Row extends Bounds { visited?: object; ref: PrimitiveRef; layer: Layer; grid?: Grid; cells: Cell[]; start?: number; count?: number }
const kinds: readonly Kind[] = ['box', 'point', 'path', 'ellipse']
const order: Record<Kind, number> = { box: 0, point: 1, path: 2, ellipse: 3 }

/** Kind/role-scoped sparse grids. A primitive occupies every cell its bounds
 * overlap, at a power-of-two scale that keeps large frames out of fine cells.
 * Bounds remain the original Float64 operands; cells only find candidates.
 */
export function createSpatialIndex<Unit extends GeometryUnit>(geometry: GeometryView<Unit>): SpatialIndex<Unit> {
  if (geometry.spatialIndex) return geometry.spatialIndex
  let revision = -1
  const rows: Record<Kind, Array<Row | undefined>> = { box: [], point: [], path: [], ellipse: [] }
  const byKind: Record<Kind, Set<Layer>> = { box: new Set(), point: new Set(), path: new Set(), ellipse: new Set() }
  const emptyPaths = new Set<number>()
  const layers = new Map<string, Layer>(), pointPaths = new Map<number, Set<number>>()
  const layer = (kind: Kind, role?: BoxRole | PointRole): Layer => {
    const key = role === undefined ? kind : `${kind}:${role}`
    let value = layers.get(key)
    if (!value) { value = { levels: new Map(), unbounded: new Set(), rounding: new Set() }; layers.set(key, value); byKind[kind].add(value) }
    return value
  }
  const remove = (row: Row): void => {
    row.layer.unbounded.delete(row); row.layer.rounding.delete(row)
    const grid = row.grid
    if (grid) for (const cell of row.cells) {
      cell.rows.delete(row)
      if (!cell.rows.size) {
        const column = grid.columns.get(cell.x)!
        column.delete(cell.y); if (!column.size) grid.columns.delete(cell.x)
        const line = grid.rows.get(cell.y)!
        line.delete(cell.x); if (!line.size) grid.rows.delete(cell.y)
      }
    }
    row.cells.length = 0; row.grid = undefined
  }
  const place = (kind: Kind, at: number, bounds: Bounds | undefined, role?: BoxRole | PointRole, roundTrip = true): void => {
    let row = rows[kind][at]
    if (row) remove(row)
    if (!bounds) { rows[kind][at] = undefined; return }
    const target = layer(kind, role)
    if (!row) row = { ref: { kind, index: at }, layer: target, cells: [], ...bounds }
    else { row.layer = target; row.x = bounds.x; row.y = bounds.y; row.right = bounds.right; row.bottom = bounds.bottom }
    rows[kind][at] = row
    if (!roundTrip) target.rounding.add(row)
    const { x, y, right, bottom } = bounds
    if (![x, y, right, bottom].every(Number.isFinite)) { target.unbounded.add(row); return }
    const span = Math.max(right - x, bottom - y), magnitude = Math.max(Math.abs(x), Math.abs(y), Math.abs(right), Math.abs(bottom))
    // The second term keeps cell indices exact integers even near MAX_VALUE.
    const exponent = Math.min(1023, Math.max(6, Math.ceil(Math.log2(span)), Math.floor(Math.log2(magnitude)) - 48))
    let grid = target.levels.get(exponent)
    if (!grid) { grid = { size: 2 ** exponent, columns: new Map(), rows: new Map() }; target.levels.set(exponent, grid) }
    row.grid = grid
    const x0 = Math.floor(x / grid.size), x1 = Math.floor(right / grid.size), y0 = Math.floor(y / grid.size), y1 = Math.floor(bottom / grid.size)
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      let column = grid.columns.get(cx)
      if (!column) { column = new Map(); grid.columns.set(cx, column) }
      let cell = column.get(cy)
      if (!cell) { cell = { x: cx, y: cy, rows: new Set() }; column.set(cy, cell)
        let line = grid.rows.get(cy)
        if (!line) { line = new Map(); grid.rows.set(cy, line) }
        line.set(cx, cell) }
      cell.rows.add(row); row.cells.push(cell)
    }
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
    for (const kind of kinds) byKind[kind].clear()
    for (const kind of kinds) rows[kind].length = 0
    for (let at = 0; at < geometry.boxes.length; at++) update('box', at)
    for (let at = 0; at < geometry.points.length; at++) update('point', at)
    for (let at = 0; at < geometry.paths.length; at++) update('path', at)
    for (let at = 0; at < geometry.ellipses.length; at++) update('ellipse', at)
    revision = geometry.revision
  }
  synchronize()
  const selectedLayers = (scope?: SpatialQueryScope): Iterable<Layer> => {
    if (!scope) return layers.values()
    if (scope.role !== undefined) { const value = layers.get(`${scope.kind}:${scope.role}`); return value ? [value] : [] }
    return byKind[scope.kind]
  }
  const index: SpatialIndex<Unit> = {
    unit: geometry.unit, get revision() { return revision }, synchronize, update,
    emptyPaths() { synchronize(); return emptyPaths.values() },
    boxesRoundTrip(role: BoxRole): boolean { synchronize(); return !layers.get(`box:${role}`)?.rounding.size },
    query(band: QueryBand, contact: 'interior' | 'touching', scope?: SpatialQueryScope): PrimitiveRef[] {
      synchronize()
      const found: PrimitiveRef[] = [], traversal = {}
      const accept = (row: Row): void => {
        if (row.visited === traversal) return
        row.visited = traversal
        const overlaps = contact === 'interior'
          ? band.x < row.right && row.x < band.right && band.y < row.bottom && row.y < band.bottom
          : band.x <= row.right && row.x <= band.right && band.y <= row.bottom && row.y <= band.bottom
        if (overlaps) found.push(row.ref)
      }
      for (const target of selectedLayers(scope)) {
        for (const row of target.unbounded) accept(row)
        for (const grid of target.levels.values()) {
          const x0 = Math.floor(band.x / grid.size), x1 = Math.floor(band.right / grid.size), y0 = Math.floor(band.y / grid.size), y1 = Math.floor(band.bottom / grid.size)
          const visitCells = (outer: Map<number, Map<number, Cell>>, lo: number, hi: number, innerLo: number, innerHi: number): void => {
            const innerLength = innerHi - innerLo + 1, safeInner = Number.isSafeInteger(innerLo) && Number.isSafeInteger(innerHi)
            const visitLine = (line: Map<number, Cell>): void => {
              if (innerLength <= line.size && safeInner) {
                for (let at = innerLo; at <= innerHi; at++) { const cell = line.get(at); if (cell) for (const row of cell.rows) accept(row) }
              } else for (const [at, cell] of line) if (innerLo <= at && at <= innerHi) for (const row of cell.rows) accept(row)
            }
            if (hi - lo + 1 <= outer.size && Number.isSafeInteger(lo) && Number.isSafeInteger(hi)) {
              for (let at = lo; at <= hi; at++) { const line = outer.get(at); if (line) visitLine(line) }
            } else for (const [at, line] of outer) if (lo <= at && at <= hi) visitLine(line)
          }
          if (Math.min(x1 - x0 + 1, grid.columns.size) <= Math.min(y1 - y0 + 1, grid.rows.size)) visitCells(grid.columns, x0, x1, y0, y1)
          else visitCells(grid.rows, y0, y1, x0, x1)
        }
      }
      return found.sort((a, b) => order[a.kind] - order[b.kind] || a.index - b.index)
    },
  }
  geometry.spatialIndex = index
  return index
}
