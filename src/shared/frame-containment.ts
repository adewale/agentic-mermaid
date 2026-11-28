// One rule for "this box lies inside that frame" and one for "this run passes
// through that box", read by every layer that checks geometry against a frame:
// certification, the family rubric (and so audit:ugly), verify's GROUP_BREACH
// checks, the Gantt geometry check and the group-header rule. Each caller
// names its slack instead of carrying its own copy of the comparison, so the
// layers cannot disagree about the same drawing.

export interface FrameBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** Floating-point roundoff of geometry a producer retains exactly. */
export const PRODUCER_ROUNDOFF = 1e-6
/** Slack for rendered-layout coordinates, which are rounded for output. */
export const RENDERED_ROUNDING = 0.5

/** Which extent must lie inside: the whole box, the box along x only (bands
 * whose height is not guaranteed), or the box's centre (plot marks). */
export type ContainmentAxes = 'both' | 'x' | 'center'

export function frameContains(frame: FrameBox, box: FrameBox, slack: number, axes: ContainmentAxes = 'both'): boolean {
  if (axes === 'center') {
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2
    return cx >= frame.x - slack && cx <= frame.x + frame.w + slack && cy >= frame.y - slack && cy <= frame.y + frame.h + slack
  }
  const xInside = box.x >= frame.x - slack && box.x + box.w <= frame.x + frame.w + slack
  return axes === 'x' ? xInside : xInside && box.y >= frame.y - slack && box.y + box.h <= frame.y + frame.h + slack
}

/** A positioned rect (width/height) as a frame box. */
export const sizedBox = (rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }): FrameBox =>
  ({ x: rect.x, y: rect.y, w: rect.width, h: rect.height })

/** Whether the run from (ax, ay) to (bx, by) passes through the open interior
 * of `box` shrunk by `inset` on every side. Touching or running along the
 * outline does not count. Liang-Barsky clipping, so diagonal runs are exact. */
export function segmentEntersBox(ax: number, ay: number, bx: number, by: number, box: FrameBox, inset = 0): boolean {
  let low = 0, high = 1
  for (const [start, delta, min, max] of [[ax, bx - ax, box.x + inset, box.x + box.w - inset], [ay, by - ay, box.y + inset, box.y + box.h - inset]] as const) {
    if (delta === 0) { if (start <= min || start >= max) return false; continue }
    const first = (min - start) / delta, last = (max - start) / delta
    low = Math.max(low, Math.min(first, last)); high = Math.min(high, Math.max(first, last))
    if (low >= high) return false
  }
  return low < high
}
