// Basalt's marker paint: the marker resources one drawing needs, chosen from
// its edges' declarations, the symbol ends moved back off the node they would
// otherwise hide, and the definitions element that carries them. The shared
// marker kernels (resource shapes, identifiers, symbol backoff) are called on
// Basalt's own edge rows; nothing here reads a positioned graph.
import { backedOffMarker, flowchartMarkerResources, graphEdgeSymbolBackoffFromRoute, markerIdPrefix, markerSuffix } from '../../graph-connectors.ts'
import type { GraphEdgeDrawingFactory, GraphEdgeDrawingMetadata } from '../../scene/drawing.ts'
import type { MarkerDescriptor, MarkPaint } from '../../scene/ir.ts'
import { writtenPoint, writtenShapeFields } from '../../scene/marks.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import type { DiagramColors } from '../../theme.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import type { BasaltMarks } from './marks.ts'
import { BasaltInvariantError } from '../invariant-error.ts'
import { graphEdgeStrokeColor, markersFixed } from '../../shared/edge-ink.ts'

export type SymbolBackoff = Readonly<{ start: number; end: number }>
/** The drawing's marker resources, in definition order, and each symbol end's
 * backoff by edge reference. */
export interface ConnectorMarkers {
  readonly resources: readonly MarkerDescriptor[]
  readonly byId: ReadonlyMap<string, MarkerDescriptor>
  readonly backoffs: ReadonlyMap<number, SymbolBackoff>
}

/** The shared resource an edge end draws, before any symbol backoff: its kind,
 * then its custom stroke colour and fixed width. */
export function edgeMarkerId(edge: Pick<GraphEdgeDrawingMetadata, 'startMarker' | 'endMarker' | 'inlineStyle'>, position: 'start' | 'end', style: Pick<ResolvedRenderStyle, 'edgeStrokeColor'>): string {
  const color = graphEdgeStrokeColor(edge, style)
  const suffix = `${color ? `-${markerSuffix(color)}` : ''}${markersFixed(edge) ? '-fixed' : ''}`
  const prefix = markerIdPrefix((position === 'start' ? edge.startMarker : edge.endMarker) ?? 'arrow')
  return `${prefix}${position === 'start' ? '-start' : ''}${suffix}`
}

/** Per-colour arrow markers for every authored edge stroke, circle and cross
 * markers only when an edge declares one, and a moved-back variant for each
 * symbol end whose node would hide part of it. Endpoints read only their
 * routing shape (`nodeAt`). */
export function connectorMarkers(references: readonly number[], edges: Pick<GraphEdgeDrawingFactory<unknown, number>, 'metadata' | 'points'>, nodeAt: (id: string) => ShapeRoutingInput | undefined, style: ResolvedRenderStyle): ConnectorMarkers {
  const colors = new Set<string>(), fixedColors = new Set<string | undefined>()
  if (style.edgeStrokeColor) colors.add(style.edgeStrokeColor)
  let needsCircle = false, needsCross = false
  for (const reference of references) {
    const edge = edges.metadata(reference)
    const color = graphEdgeStrokeColor(edge, style)
    if (color) colors.add(color)
    if (markersFixed(edge)) fixedColors.add(color)
    if (edge.startMarker === 'circle' || edge.endMarker === 'circle') needsCircle = true
    if (edge.startMarker === 'cross' || edge.endMarker === 'cross') needsCross = true
  }
  const shared = flowchartMarkerResources(colors, fixedColors, needsCircle, needsCross)
  const byId = new Map<string, MarkerDescriptor>()
  for (const marker of shared) if (!byId.has(marker.id)) byId.set(marker.id, marker)
  const backoffs = new Map<number, SymbolBackoff>()
  if (needsCircle || needsCross) for (const reference of references) {
    const edge = edges.metadata(reference)
    if (edge.style === 'invisible') continue
    const points = edges.points(reference)
    if (points.length < 2) continue
    const backoff = graphEdgeSymbolBackoffFromRoute(edge, points, style, nodeAt, true)
    if (backoff.start > 0 || backoff.end > 0) backoffs.set(reference, backoff)
  }
  // Each distance has a resource of its own, after every shared resource; the
  // last edge to name a variant decides it, in its first edge's place.
  const variants = new Map<string, MarkerDescriptor>()
  for (const [reference, backoff] of backoffs) for (const position of ['start', 'end'] as const) {
    if (backoff[position] <= 0) continue
    const edge = edges.metadata(reference), base = byId.get(edgeMarkerId(edge, position, style))
    if (!base) continue
    const variant = backedOffMarker(base, position, backoff[position], edge.style === 'thick' ? style.lineWidth * 2 : style.lineWidth)
    variants.set(variant.id, variant)
  }
  for (const [id, variant] of variants) byId.set(id, variant)
  return { resources: [...shared, ...variants.values()], byId, backoffs }
}

/** The marker an edge end draws: its shared resource or its moved-back variant. */
export function edgeMarker(markers: ConnectorMarkers, edge: GraphEdgeDrawingMetadata, reference: number, position: 'start' | 'end', style: ResolvedRenderStyle): MarkerDescriptor {
  const back = markers.backoffs.get(reference)?.[position] ?? 0
  const id = `${edgeMarkerId(edge, position, style)}${back > 0 ? `-back${Math.round(back * 100)}` : ''}`
  const marker = markers.byId.get(id)
  if (!marker) throw new BasaltInvariantError(`Missing marker resource "${id}"`)
  return marker
}

/** The definitions element: every marker resource, and the theme's shadow. */
export function paintMarkerDefinitions<T>(marks: BasaltMarks<T>, markers: ConnectorMarkers, colors: DiagramColors): T {
  return marks.graphMarkerDefinitions({ id: 'defs', markerResources: markers.resources, colors })
}

const writtenMarkers = new WeakMap<MarkerDescriptor, MarkerDescriptor>()
/** A marker resource as its definition is written: its geometry, size,
 * reference, view box and stroke width hold the numbers the writer spells at
 * twelve significant digits. The same descriptor gives the same written one,
 * which is its own written form, so readers keyed on a descriptor's identity
 * still share their work. */
export function writtenMarker(marker: MarkerDescriptor): MarkerDescriptor {
  const known = writtenMarkers.get(marker)
  if (known) return known
  const number = (value: number): number => Number(formatSvgNumber(value))
  const geometry = marker.geometry && writtenShapeFields({ geometry: marker.geometry }).geometry
  const size = marker.size && { ...marker.size, width: number(marker.size.width), height: number(marker.size.height) }
  const ref = marker.ref && writtenPoint(marker.ref)
  const viewBox = marker.viewBox && { ...marker.viewBox, ...writtenPoint(marker.viewBox), width: number(marker.viewBox.width), height: number(marker.viewBox.height) }
  const width = marker.paint?.strokeWidth, paint: MarkPaint | undefined = width === undefined ? marker.paint : { ...marker.paint, strokeWidth: formatSvgNumericAttribute('stroke-width', width) }
  const same = geometry === marker.geometry && ref === marker.ref && paint?.strokeWidth === marker.paint?.strokeWidth
    && size?.width === marker.size?.width && size?.height === marker.size?.height
    && viewBox?.x === marker.viewBox?.x && viewBox?.y === marker.viewBox?.y && viewBox?.width === marker.viewBox?.width && viewBox?.height === marker.viewBox?.height
  const written = same ? marker : { ...marker, ...(geometry ? { geometry } : {}), ...(size ? { size } : {}), ...(ref ? { ref } : {}), ...(viewBox ? { viewBox } : {}), ...(paint ? { paint } : {}) }
  writtenMarkers.set(marker, written)
  writtenMarkers.set(written, written)
  return written
}
