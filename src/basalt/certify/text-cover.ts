import type { Rectangle } from '../../shared/rectangle.ts'

/** The caller must establish an opaque interior and an occupied text band.
 * Matching the current paint certifier, full cover has no overlap tolerance.
 */
export function rectangleCoversText(interior: Rectangle, occupied: Rectangle): boolean {
  return interior.x <= occupied.x && interior.y <= occupied.y && interior.right >= occupied.right && interior.bottom >= occupied.bottom
}
