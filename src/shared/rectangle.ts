// One axis-aligned rectangle for internal geometry.
//
// A rectangle stores its top-left corner, its size and its right and bottom
// edges. Build it from the numbers the producer actually has:
// `rectangleFromSize()` from a corner and size, `rectangleFromEdges()` from
// opposite edges. The other pair is derived once,
// at construction, and every reader sees the producer's exact numbers.
// Deriving `x + width` again later can round differently from a stored right
// edge, so two boxes built to touch could start to overlap.
//
// The type does not say whether its edges are open or closed. Pixel boxes and
// terminal-cell ranges both use it, and each predicate states its own boundary
// rule. Public result shapes (positioned views, `RenderedLabelBounds`,
// `SceneBox`, `PaintViewport`) keep their documented fields; convert at that
// boundary rather than widening them with `right` and `bottom`.

export interface Rectangle {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly right: number
  readonly bottom: number
}

export function rectangleFromSize(x: number, y: number, width: number, height: number): Rectangle {
  return { x, y, width, height, right: x + width, bottom: y + height }
}

export function rectangleFromEdges(left: number, top: number, right: number, bottom: number): Rectangle {
  return { x: left, y: top, width: right - left, height: bottom - top, right, bottom }
}

/** Grow (or, with a negative amount, shrink) every edge by the same amount. */
export function inflateRectangle(box: Rectangle, amount: number): Rectangle {
  return rectangleFromEdges(box.x - amount, box.y - amount, box.right + amount, box.bottom + amount)
}

/**
 * Interiors intersect. Rectangles that only share an edge do not overlap.
 * A zero-width or zero-height rectangle lying inside another does count as
 * overlapping here. The form `max(a.x, b.x) < min(a.right, b.right)` does not
 * count it, so a predicate written that way is not interchangeable with this.
 */
export function rectanglesOverlap(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom
}
