// One rule for "this box lies inside that frame" and one for "this run passes
// through that box", read by every layer that checks geometry against a frame:
// certification, the family rubric (and so audit:ugly), verify's GROUP_BREACH
// checks, the Gantt geometry check and the group-header rule. Each caller
// names its slack instead of carrying its own copy of the comparison, so the
// layers cannot disagree about the same drawing.

import { rectangleFromSize, type Rectangle } from './rectangle.ts'

/** Floating-point roundoff of geometry a producer retains exactly. */
export const PRODUCER_ROUNDOFF = 1e-6
/** Slack for rendered-layout coordinates, which are rounded for output. */
export const RENDERED_ROUNDING = 0.5

/** Which extent must lie inside: the whole box, the box along x only (bands
 * whose height is not guaranteed), or the box's centre (plot marks). */
export type ContainmentAxes = 'both' | 'x' | 'center'

export function frameContains(frame: Rectangle, box: Rectangle, slack: number, axes: ContainmentAxes = 'both'): boolean {
  if (axes === 'center') {
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    return cx >= frame.x - slack && cx <= frame.right + slack && cy >= frame.y - slack && cy <= frame.bottom + slack
  }
  const xInside = box.x >= frame.x - slack && box.right <= frame.right + slack
  return axes === 'x' ? xInside : xInside && box.y >= frame.y - slack && box.bottom <= frame.bottom + slack
}

/** A positioned rect (width/height) as a frame box. */
export const rectangleFromBox = (box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }): Rectangle =>
  rectangleFromSize(box.x, box.y, box.width, box.height)

/** Whether the run from (ax, ay) to (bx, by) passes through the open interior
 * of `box` shrunk by `inset` on every side. Touching or running along the
 * outline does not count. Liang-Barsky clipping, so diagonal runs are exact. */
export function segmentEntersBox(ax: number, ay: number, bx: number, by: number, box: Rectangle, inset = 0): boolean {
  let low = 0, high = 1
  for (const [start, delta, min, max] of [[ax, bx - ax, box.x + inset, box.right - inset], [ay, by - ay, box.y + inset, box.bottom - inset]] as const) {
    if (delta === 0) { if (start <= min || start >= max) return false; continue }
    const first = (min - start) / delta, last = (max - start) / delta
    low = Math.max(low, Math.min(first, last)); high = Math.min(high, Math.max(first, last))
    if (low >= high) return false
  }
  return low < high
}
