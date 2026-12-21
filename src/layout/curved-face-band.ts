// The stretch of a curved face where a marked end may sit. A marked end that
// meets a curved outline along an orthogonal run must lie within
// MAX_ARRIVAL_ANGLE of the outline's normal (shape-clipping's approach rule);
// on a curve the angle grows with the end's distance from the face's middle,
// so the ends that meet the rule fill one band about the middle. Producers
// that seat marked ends along a face seat them inside this band, so the rule
// holds where they put the end, without a later repair.

import { MAX_ARRIVAL_ANGLE } from '../shape-clipping.ts'
import { shapeRoutingProfile } from '../shape-outline.ts'
import type { ShapeRoutingInput } from '../shape-outline.ts'

/** Seats keep this many degrees inside the arrival angle, so rounding a seat
 * to the outline cannot carry it past the rule. */
export const ARRIVAL_ANGLE_MARGIN = 2

const SLOPE = Math.tan((MAX_ARRIVAL_ANGLE - ARRIVAL_ANGLE_MARGIN) * Math.PI / 180)

/** On an ellipse of half-axes `along` (the face's own axis) and `across`, an
 * orthogonal run at a fraction t of `along` from the face's middle meets the
 * outline at atan((across/along)·t/√(1−t²)) from its normal. The largest t
 * within the seating angle. */
function ellipseFraction(along: number, across: number): number {
  const slope = SLOPE * along / across
  return slope / Math.hypot(1, slope)
}

/** The band, as [lo, hi] along the face, where an orthogonal run meeting
 * `node`'s `side` (the run travels across the face, the band runs along it:
 * y for E and W, x for N and S) meets the real outline within the seating
 * angle. Undefined where the outline makes no angle claim on that face:
 * straight faces (rectangles, rounded rectangles, polygons) and envelopes,
 * where every seat on the face is admissible. */
export function curvedFaceBand(node: ShapeRoutingInput, side: 'N' | 'E' | 'S' | 'W'): readonly [number, number] | undefined {
  const boundary = shapeRoutingProfile(node).boundary
  const flank = side === 'E' || side === 'W'
  if (boundary.kind === 'ellipse') {
    const half = flank ? boundary.ry * ellipseFraction(boundary.ry, boundary.rx) : boundary.rx * ellipseFraction(boundary.rx, boundary.ry)
    const middle = flank ? boundary.cy : boundary.cx
    return [middle - half, middle + half]
  }
  if (boundary.kind === 'stadium') {
    // A horizontal capsule: round ends of radius r, a straight core between.
    const angle = (MAX_ARRIVAL_ANGLE - ARRIVAL_ANGLE_MARGIN) * Math.PI / 180, cap = boundary.radius * Math.sin(angle)
    const half = flank ? cap : boundary.halfWidth - boundary.radius + cap
    const middle = flank ? boundary.cy : boundary.cx
    return [middle - half, middle + half]
  }
  if (boundary.kind === 'cylinder') {
    // Straight sides between two elliptical caps of half-axes width/2 and capRadiusY.
    const rx = boundary.width / 2, ry = boundary.capRadiusY
    if (!flank) {
      const half = rx * ellipseFraction(rx, ry)
      return [boundary.cx - half, boundary.cx + half]
    }
    const into = ry * ellipseFraction(ry, rx)
    return [boundary.y + ry - into, boundary.y + boundary.height - ry + into]
  }
  return undefined
}
