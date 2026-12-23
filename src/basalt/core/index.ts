import type { BoxRole, GeometrySlab, GeometryUnit, SpatialIndex } from './geometry.ts'

/** The index of a slab's boxes and paths: box columns are scanned in place and
 * each path keeps its bounds, taken again when the slab reports a write. */
export function createSpatialIndex<Unit extends GeometryUnit>(geometry: GeometrySlab<Unit>): SpatialIndex {
  if (geometry.spatialIndex) return geometry.spatialIndex
  const { boxes, points, paths } = geometry
  // Path bounds by row. An empty path's are NaN, which touch no band.
  const px: number[] = [], py: number[] = [], pright: number[] = [], pbottom: number[] = []
  const empty = new Set<number>()
  const pathChanged = (at: number): void => {
    if (at >= paths.length) { empty.delete(at); return }
    const start = paths.pointStart[at]!, count = paths.pointCount[at]!
    if (!count) { empty.add(at); px[at] = py[at] = pright[at] = pbottom[at] = NaN; return }
    empty.delete(at)
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
    for (let point = start; point < start + count; point++) {
      const vx = points.x[point]!, vy = points.y[point]!
      x = Math.min(x, vx); y = Math.min(y, vy); right = Math.max(right, vx); bottom = Math.max(bottom, vy)
    }
    px[at] = x; py[at] = y; pright[at] = right; pbottom[at] = bottom
  }
  for (let at = 0; at < paths.length; at++) pathChanged(at)
  // Roles with a box whose edges do not round-trip, read again after a box write.
  const rounding = new Set<BoxRole>()
  let roundingRevision = -1
  const index: SpatialIndex = {
    pathChanged,
    emptyPaths: () => empty.values(),
    boxesRoundTrip(role) {
      if (roundingRevision !== geometry.boxRevision) {
        roundingRevision = geometry.boxRevision; rounding.clear()
        for (let at = 0; at < boxes.length; at++) if (boxes.x[at]! + boxes.width[at]! !== boxes.right[at]! || boxes.y[at]! + boxes.height[at]! !== boxes.bottom[at]!) rounding.add(boxes.role[at]!)
      }
      return !rounding.has(role)
    },
    boxesTouching(band, role) {
      const found: number[] = [], { x: bx, y: by, right: bright, bottom: bbottom } = band, { length, x, y, right, bottom } = boxes
      for (let at = 0; at < length; at++) if (bx <= right[at]! && x[at]! <= bright && by <= bottom[at]! && y[at]! <= bbottom && (role === undefined || boxes.role[at] === role)) found.push(at)
      return found
    },
    pathsTouching(band) {
      const found: number[] = [], { x: bx, y: by, right: bright, bottom: bbottom } = band, { length } = paths
      for (let at = 0; at < length; at++) if (bx <= pright[at]! && px[at]! <= bright && by <= pbottom[at]! && py[at]! <= bbottom) found.push(at)
      return found
    },
  }
  geometry.spatialIndex = index
  return index
}
