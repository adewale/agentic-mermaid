// One rule for "this box lies inside that frame", read by every layer that
// checks group membership geometrically: certification, the family rubric,
// verify's GROUP_BREACH checks and the Gantt geometry check. Each caller names
// its slack instead of carrying its own copy of the comparison, so the layers
// cannot disagree about the same drawing.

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
