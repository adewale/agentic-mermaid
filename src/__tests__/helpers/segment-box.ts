import type { Rectangle } from '../../shared/rectangle.ts'
import type { Point } from '../../types.ts'

/** Whether an axis-aligned segment enters a box's interior; touching its border does not. */
export function segmentEntersBox(a: Point, b: Point, box: Rectangle): boolean {
  return a.x === b.x ? a.x > box.x && a.x < box.right && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.bottom : a.y > box.y && a.y < box.bottom && Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.right
}
