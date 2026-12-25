// The C4 boundary header title rule, shared by Basalt's C4 routing and paint
// and the positioned C4 view.

/** Where a boundary's header title is drawn: start-anchored `padding` in
 * from the left, as graph group headers draw theirs (graph-group-header.ts),
 * or end-anchored `padding` in from the right for a `right` alignment. A
 * centred title would cover the middle of a single child's top face, where
 * its straight entry crosses the header; beside a start-anchored title the
 * right of the band stays free in one piece. */
export function c4BoundaryTitleAnchor(frame: { x: number; width: number }, alignment: 'left' | 'right' | undefined, padding: number): { x: number; anchor: 'start' | 'end' } {
  return alignment === 'right' ? { x: frame.x + frame.width - padding, anchor: 'end' } : { x: frame.x + padding, anchor: 'start' }
}
/** The x span of a boundary's header title (c4BoundaryTitleAnchor). */
export function c4BoundaryTitleSpan(frame: { x: number; width: number }, titleWidth: number, alignment: 'left' | 'right' | undefined, padding: number): readonly [number, number] {
  const { x, anchor } = c4BoundaryTitleAnchor(frame, alignment, padding), lo = anchor === 'start' ? x : x - titleWidth
  return [lo, lo + titleWidth]
}
