import type { Point } from './types.ts'

/** A note's outline: a box with its top-right corner folded, the note shape
 * of every family and surface (the terminal draws the fold as `◥`). Its own
 * module, so a family that paints notes need not load every shape outline. */
export function noteOutline(x: number, y: number, w: number, h: number): Point[] {
  const fold = Math.min(12, w / 6, h / 4)
  return [{ x, y }, { x: x + w - fold, y }, { x: x + w, y: y + fold }, { x: x + w, y: y + h }, { x, y: y + h }]
}
