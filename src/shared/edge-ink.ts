// What a Flowchart link puts on the page. The SVG painter draws a
// link's line in the link's stroke (authored by linkStyle or a class, else
// the Style's, else the theme's line colour), its end markers in the link's
// colour or else the theme's arrow colour, and its caption beside the route,
// hidden line or not. Every surface takes these three decisions from here and
// draws them with its own geometry; a surface that passes the SVG's paint
// resolution (GraphEdgeInkStyle.resolvePaint) never draws an arrow the SVG
// hides or drops a caption the SVG shows. Opacity, display and visibility are
// not read: a link they hide is drawn whole everywhere. Other families'
// terminals read the marker decision alone (graphMarkerInk), from the paint
// their SVG heads take.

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

/** The paint of a link's end markers when no colour is authored or styled:
 * the theme's arrow colour, not its line colour. */
export const GRAPH_EDGE_DEFAULT_MARKER_PAINT = 'var(--_arrow)'

/** The unstyled arrowhead paint of a family that draws its heads in the line
 * colour (Use Case, Event Modeling): the theme's arrow colour once one is set
 * (`arrowheadColor`, or a theme's accent), else the line colour. */
export function lineArrowheadPaint(colors: { readonly accent?: string }): string {
  return colors.accent === undefined ? 'var(--_line)' : GRAPH_EDGE_DEFAULT_MARKER_PAINT
}

/** What the ink decision reads besides the link: the stroke fallbacks, the
 * family's unstyled marker paint (default GRAPH_EDGE_DEFAULT_MARKER_PAINT),
 * and how the SVG resolves a paint's theme variables (`var(--_line)`) to the
 * colour it writes. Without a resolver, a theme variable is taken to paint. */
export interface GraphEdgeInkStyle extends GraphEdgeStrokeStyle {
  readonly markerPaint?: string
  readonly resolvePaint?: (paint: string) => string | undefined
}

/** A paint that puts colour down: not `none`, `transparent` or zero alpha.
 * A value no parser reads (a theme variable) is taken to paint. */
function paints(color: string): boolean {
  if (color.trim().toLowerCase() === 'none') return false
  const parsed = tryParseCssColor(color)
  return parsed === null || parsed[3] > 0
}

/** Whether end markers put colour down: markers take the link's own colour
 * (`color`), else the style's edge colour, else the family's unstyled marker
 * paint. A marker's background fill is not ink. */
export function graphMarkerInk(style: GraphEdgeInkStyle = {}, color?: string): boolean {
  const paint = color ?? style.edgeStrokeColor ?? style.markerPaint ?? GRAPH_EDGE_DEFAULT_MARKER_PAINT
  return paints(style.resolvePaint?.(paint) ?? paint)
}

export function graphEdgeInk(edge: Pick<PositionedEdge, 'style' | 'inlineStyle' | 'label'>, style: GraphEdgeInkStyle = {}): GraphEdgeInk {
  const caption = !!edge.label
  const stroke = graphEdgeStroke(edge, style)
  if (!stroke) return { line: false, markers: false, caption }
  const painted = (paint: string) => paints(style.resolvePaint?.(paint) ?? paint)
  const zeroWidth = Number.parseFloat(stroke.width) === 0
  return {
    line: painted(stroke.color) && !zeroWidth,
    // Markers take the link's own colour, else the theme's arrow colour;
    // unless fixed, they scale with the stroke width, so a zero width leaves
    // none.
    markers: graphMarkerInk(style, edge.inlineStyle?.stroke) && (markersFixed(edge) || !zeroWidth),
    caption,
  }
}
