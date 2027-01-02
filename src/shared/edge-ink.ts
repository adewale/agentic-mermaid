// What a Flowchart link puts on the page. The SVG painter draws a
// link's line and end markers in the link's stroke (authored by linkStyle or
// a class, else the style's) and its caption beside the route, hidden line or
// not. Every surface takes these three decisions from here and draws them
// with its own geometry, so a terminal never draws an arrow the SVG hides or
// drops a caption the SVG shows.

import type { PositionedEdge } from '../types.ts'
import { tryParseCssColor } from './color-math.ts'
import { STROKE_WIDTHS } from '../styles.ts'

/** The style fields a link's stroke falls back to. */
export interface GraphEdgeStrokeStyle {
  readonly edgeStrokeColor?: string
  readonly lineWidth?: number
}

/** The colour a link's stroke and end markers are drawn in: the authored one
 * (linkStyle or a class), else the style's; undefined leaves the theme's line
 * colour, whose markers are the shared default ones. */
export function graphEdgeStrokeColor(edge: Pick<PositionedEdge, 'inlineStyle'>, style: Pick<GraphEdgeStrokeStyle, 'edgeStrokeColor'>): string | undefined {
  return edge.inlineStyle?.stroke ?? style.edgeStrokeColor
}

/** A link's stroke width: the authored one, else the style's line width
 * (doubled for a thick link). Routing measures it for invisible links too. */
export function graphEdgeStrokeWidth(edge: Pick<PositionedEdge, 'style' | 'inlineStyle'>, style: Pick<GraphEdgeStrokeStyle, 'lineWidth'>): string {
  const lineWidth = style.lineWidth ?? STROKE_WIDTHS.connector
  return edge.inlineStyle?.['stroke-width'] ?? String(edge.style === 'thick' ? lineWidth * 2 : lineWidth)
}

/** Whether a link's end markers are drawn at a fixed size in user space: an
 * authored stroke width selects the fixed marker resources, so the marker does
 * not scale with (or vanish at) that width. Otherwise markers scale with the
 * stroke width. */
export function markersFixed(edge: Pick<PositionedEdge, 'inlineStyle'>): boolean {
  return !!edge.inlineStyle?.['stroke-width']
}

/** The stroke the SVG painter writes for a link; an invisible link (`~~~`) has none. */
export function graphEdgeStroke(edge: Pick<PositionedEdge, 'style' | 'inlineStyle'>, style: GraphEdgeStrokeStyle): { color: string; width: string } | undefined {
  if (edge.style === 'invisible') return undefined
  return { color: graphEdgeStrokeColor(edge, style) ?? 'var(--_line)', width: graphEdgeStrokeWidth(edge, style) }
}

/** Whether a link's line, its end markers and its caption are drawn. */
export interface GraphEdgeInk {
  readonly line: boolean
  readonly markers: boolean
  readonly caption: boolean
}

/** A paint that puts colour down: not `none`, `transparent` or zero alpha.
 * A value no parser reads (a theme variable) is taken to paint. */
function paints(color: string): boolean {
  if (color.trim().toLowerCase() === 'none') return false
  const parsed = tryParseCssColor(color)
  return parsed === null || parsed[3] > 0
}

export function graphEdgeInk(edge: Pick<PositionedEdge, 'style' | 'inlineStyle' | 'label'>, style: GraphEdgeStrokeStyle = {}): GraphEdgeInk {
  const stroke = graphEdgeStroke(edge, style)
  const coloured = stroke !== undefined && paints(stroke.color)
  const zeroWidth = stroke !== undefined && Number.parseFloat(stroke.width) === 0
  return {
    line: coloured && !zeroWidth,
    // Markers take the stroke's colour; unless fixed, they scale with its
    // width, so a zero width leaves none.
    markers: coloured && (markersFixed(edge) || !zeroWidth),
    caption: !!edge.label,
  }
}
