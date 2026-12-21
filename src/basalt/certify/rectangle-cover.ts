import type { Rectangle } from '../../shared/rectangle.ts'

/** The caller must establish opaque artwork and nonempty target ink. This
 * predicate compares only their conservative rectangles.
 * Matching the current paint certifier, full cover has no overlap tolerance.
 */
export function rectangleContains(interior: Rectangle, target: Rectangle): boolean {
  return interior.x <= target.x && interior.y <= target.y && interior.right >= target.right && interior.bottom >= target.bottom
}
