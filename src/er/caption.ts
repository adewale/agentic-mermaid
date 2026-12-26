import type { Point } from '../types.ts'

/** The caption centre the family layout settled for a relationship; undefined
 * when it draws no caption. Layout finishing, projection and paint read it
 * here, so a layout that lacks one is refused alike by all three. */
export function finalErCaption(label: string, pointCount: number, center: Readonly<Point> | undefined): Readonly<Point> | undefined {
  if (!label || pointCount < 2) return undefined
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y)) throw new Error('ER_LABEL_LAYOUT_MISSING: use the complete built-in family layout artifact')
  return center
}
