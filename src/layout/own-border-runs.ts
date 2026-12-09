import type { NodeShape, Point } from '../types.ts'
import { onShapeOutline } from '../layout-rubric.ts'

/** Route clearance and the shortest run beside a border that counts, as in
 * routeClearanceFindings (src/route-clearance.ts). */
const BORDER_CLEARANCE = 4, BORDER_RUN = 6

/** One end of a route: a node's box and shape, or a group frame. */
export interface OwnBorderBox { id: string; x: number; y: number; width: number; height: number; shape?: NodeShape; group?: boolean }

/** Whether a route has a run along one of its own ends' borders, other than
 * the shaft that enters or leaves it. routeClearanceFindings judges the
 * borders a route does not attach to and its terminal shafts, so a route that
 * arrives on its target's top, runs along it, wraps the corner and enters the
 * side (official block.md#0 in accessible-high-contrast: C --> D along D's
 * top for 276px) reads as part of D's outline unseen. Outside a node, or on
 * either side of a group frame. A node's side counts only where its outline
 * is drawn (official stateDiagram.md#13's routes run just below a choice
 * diamond's box, far from its sloped faces). The quality scorer and the
 * corpus audit report this as edge-along-own-border; the endpoint repair
 * refuses a seat that makes one. */
export function runsAlongOwnBorder(path: readonly Point[], from: OwnBorderBox | undefined, to: OwnBorderBox | undefined): boolean {
  if (path.length < 3) return false
  const last = path.length - 1
  return ([[from, 1], [to, last]] as const).some(([box, shaft]) => box !== undefined && path.some((b, i) => {
    if (i === 0 || i === shaft) return false
    const a = path[i - 1]!, horizontal = Math.abs(a.y - b.y) <= 0.01
    if (horizontal === (Math.abs(a.x - b.x) <= 0.01)) return false
    const along = horizontal ? 'x' : 'y', across = horizontal ? 'y' : 'x'
    const start = horizontal ? box.x : box.y, end = start + (horizontal ? box.width : box.height)
    const lo = horizontal ? box.y : box.x, hi = lo + (horizontal ? box.height : box.width), at = a[across]
    const run = Math.min(Math.max(a[along], b[along]), end) - Math.max(Math.min(a[along], b[along]), start)
    const gap = at <= lo ? lo - at : at >= hi ? at - hi : box.group ? Math.min(at - lo, hi - at) : Infinity
    if (!(run > BORDER_RUN && gap < BORDER_CLEARANCE)) return false
    if (box.group || !box.shape) return true
    const middle = (Math.max(Math.min(a[along], b[along]), start) + Math.min(Math.max(a[along], b[along]), end)) / 2
    const side = at - lo < hi - at ? lo : hi
    const node = { id: box.id, label: box.id, shape: box.shape, x: box.x, y: box.y, width: box.width, height: box.height }
    return onShapeOutline(node, horizontal ? { x: middle, y: side } : { x: side, y: middle })
  }))
}
