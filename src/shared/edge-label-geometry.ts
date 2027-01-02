import { LABEL_PILL_PADDING } from './edge-label-constants.ts'
export { LABEL_PILL_PADDING } from './edge-label-constants.ts'
import type { Point, PositionedEdge } from '../types.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { resolveLabelContent } from './display-text.ts'
import { ARROW_HEAD } from '../styles.ts'
import { graphEdgeStrokeWidth, markersFixed } from './edge-ink.ts'
import { rectangleFromSize, type Rectangle } from './rectangle.ts'

export const LABEL_HALO_RADIUS = 4

/** Opaque paint outside the pill, shared by placement and drawing. */
export function labelHaloExtension(edge: Pick<PositionedEdge, 'style'>, lineWidth: number): number {
  return Math.max(4, lineWidth * (edge.style === 'thick' ? 2 : 1) * 2)
}

/** Width of an edge's painted line. */
export function edgeStrokeWidth(edge: Pick<PositionedEdge, 'style' | 'inlineStyle'>, lineWidth: number): number {
  const authored = Number.parseFloat(edge.inlineStyle?.['stroke-width'] ?? '')
  return Number.isFinite(authored) && authored > 0 ? authored : lineWidth * (edge.style === 'thick' ? 2 : 1)
}

/** Gap left between a caption's halo and its own line's stroke when the
 * caption sits beside the line. */
export const CAPTION_BESIDE_GAP = 0.5

/** Where a caption that does not sit on its run sits instead, centre to run:
 * half its pill across the run (`across`), its halo, half the line's stroke
 * and CAPTION_BESIDE_GAP. The opaque halo knocks out whatever line passes
 * under it, so a caption either sits on its run, the run passing under its
 * text and knocked out evenly about it, or this far beside it, the line
 * whole along its halo. Anywhere between, the halo cuts a strip out of its
 * own line beside the text, which reads as a gap in the route (official
 * UseCase #1's «include»). */
export function captionBesideOffset(edge: Pick<PositionedEdge, 'style' | 'inlineStyle'>, lineWidth: number, across: number): number {
  return across / 2 + labelHaloExtension(edge, lineWidth) + edgeStrokeWidth(edge, lineWidth) / 2 + CAPTION_BESIDE_GAP
}

/** How far across its run a caption seated on it may sit: the run still
 * passes under the middle half of its text (at least within a pixel of its
 * centre). Farther, toward the text's edge, the halo's strip of knocked-out
 * line reads as a gap beside the text. */
export function captionOnRunOffset(across: number): number {
  return Math.max(1, across / 4)
}

/** captionOnRunOffset, with room for float noise in a seat placed there. */
export function captionOnRunReach(across: number): number {
  return captionOnRunOffset(across) + CAPTION_ON_RUN_TOLERANCE
}
const CAPTION_ON_RUN_TOLERANCE = 0.01

/** Whether a caption at `point` sits on one of its route's orthogonal runs
 * (captionOnRunReach), so the halo knocks the line out behind the text
 * rather than in a strip beside it. A symmetric fan's emitter shifts one of
 * two wide captions a few pixels across its run so they clear each other;
 * the run still passes under the text. */
export function captionCentredOnRun(point: Point, block: { width: number; height: number }, route: readonly Point[]): boolean {
  return route.some((b, i) => {
    const a = route[i - 1]
    if (!a) return false
    // A run is level or vertical to within float noise (Choice --> Queue's
    // ends differ by 1e-14 in y after the closer).
    if (Math.abs(a.x - b.x) < CAPTION_ON_RUN_TOLERANCE) return Math.abs(point.x - a.x) <= captionOnRunReach(block.width) && (point.y - a.y) * (point.y - b.y) <= 0
    return Math.abs(a.y - b.y) < CAPTION_ON_RUN_TOLERANCE && Math.abs(point.y - a.y) <= captionOnRunReach(block.height) && (point.x - a.x) * (point.x - b.x) <= 0
  })
}

/** Painted length of an endpoint marker along its shaft. Marker units scale
 * the head with the carrier stroke; an authored stroke width selects the
 * fixed user-space head. */
export function edgeMarkerLength(edge: Pick<PositionedEdge, 'style' | 'inlineStyle'>, lineWidth: number): number {
  return markersFixed(edge) ? ARROW_HEAD.width : ARROW_HEAD.width * Number(graphEdgeStrokeWidth(edge, { lineWidth }))
}

/** Line left visible between painted pieces that meet along an edge: a
 * label's halo and the endpoint it labels, or a marker and the corner before
 * it. The label then reads as part of its line, and the marker sits on it. */
export const VISIBLE_SHAFT = 4

/** Minimum gap between a pill and one of its own endpoint nodes: the opaque
 * halo, the marker painted at that end, and a visible run of the line. */
export function labelEndpointClearance(edge: Pick<PositionedEdge, 'style' | 'inlineStyle' | 'hasArrowStart' | 'hasArrowEnd'>, lineWidth: number, end: 'start' | 'end'): number {
  const marked = end === 'start' ? edge.hasArrowStart : edge.hasArrowEnd
  return labelHaloExtension(edge, lineWidth) + (marked ? edgeMarkerLength(edge, lineWidth) : 0) + VISIBLE_SHAFT
}

export function pillRectangle(cx: number, cy: number, metrics: { width: number; height: number }): Rectangle {
  const w = metrics.width + 2 * LABEL_PILL_PADDING
  const h = metrics.height + 2 * LABEL_PILL_PADDING
  return rectangleFromSize(cx - w / 2, cy - h / 2, w, h)
}

/** The knockout painted above graph connectors. Its SVG corners are circular. */
export function labelHaloRectangle(pill: Rectangle, extension: number): Rectangle {
  return rectangleFromSize(pill.x - extension, pill.y - extension, pill.width + 2 * extension, pill.height + 2 * extension)
}

/** A round rectangle is its inset core swept by a disk. The two painted
 * interiors intersect exactly when the stroke box comes within one radius. */
export function labelHaloMeetsShaft(halo: Rectangle, shaft: Rectangle): boolean {
  const r = LABEL_HALO_RADIUS
  const dx = Math.max(halo.x + r - shaft.right, shaft.x - (halo.right - r), 0)
  const dy = Math.max(halo.y + r - shaft.bottom, shaft.y - (halo.bottom - r), 0)
  return dx * dx + dy * dy < r * r
}

export function labelRectangle(edge: Pick<PositionedEdge, 'label' | 'labelContent' | 'labelBlock' | 'labelPosition'>, style: Parameters<typeof graphEdgeTextBlock>[1]): Rectangle | null {
  if (!edge.label || !edge.labelPosition) return null
  const block = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label, edge.labelContent), style)
  return pillRectangle(edge.labelPosition.x, edge.labelPosition.y, block)
}

export const LABEL_INTERIOR_TOLERANCE = 0.5

/** Clip a segment against the open, slightly inset pill body. */
export function segmentEntersLabelRectangle(a: Point, b: Point, rect: Rectangle): boolean {
  const left = rect.x + LABEL_INTERIOR_TOLERANCE, right = rect.right - LABEL_INTERIOR_TOLERANCE
  const top = rect.y + LABEL_INTERIOR_TOLERANCE, bottom = rect.bottom - LABEL_INTERIOR_TOLERANCE
  const dx = b.x - a.x, dy = b.y - a.y
  if (dx === 0) return dy !== 0 && a.x > left && a.x < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom
  if (dy === 0) return a.y > top && a.y < bottom && Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right
  const x0 = (left - a.x) / dx, x1 = (right - a.x) / dx
  const y0 = (top - a.y) / dy, y1 = (bottom - a.y) / dy
  return Math.max(0, Math.min(x0, x1), Math.min(y0, y1)) < Math.min(1, Math.max(x0, x1), Math.max(y0, y1))
}
