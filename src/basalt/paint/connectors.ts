// Basalt's connector paint operations: each drawn edge's identity in final
// draw order, its connector (an invisible route, or a stroked path or polyline
// with its markers) and its companion label (halo, pill and text inside the
// label's semantic wrapper). The shared kernels (route path commands, label
// pill and halo geometry, display text, connector field visitors) are called
// on Basalt's own edge rows; nothing here reads a positioned graph or the old
// edge painters.
import { graphEdgePathCommands } from '../../graph-connectors.ts'
import { graphTextBlock } from '../../graph-text.ts'
import { calculatePathMidpoint } from '../../layout/geometry.ts'
import type { GraphConnectorRecipe, GraphEdgeDrawingFactory, GraphEdgeDrawingMetadata } from '../../scene/drawing.ts'
import { displayText } from '../../multiline-utils.ts'
import { prepareDisplayText, resolveLabelContent } from '../../shared/display-text.ts'
import { LABEL_HALO_RADIUS, labelHaloExtension, labelHaloRectangle, pillRectangle } from '../../shared/edge-label-geometry.ts'
import { arrowheadDirection } from '../../shared/relation-direction.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { FLOWCHART_DOTTED_DASH, type ResolvedRenderStyle } from '../../styles.ts'
import { edgeMarker, type ConnectorMarkers } from './markers.ts'
import type { BasaltMarks } from './marks.ts'
import { groupFieldProgram } from './nodes.ts'

// The writer reads a straight or orthogonal route from the winning path
// itself. Only a curved connector needs projected drawing commands.
export type ConnectorWrite = Omit<GraphConnectorRecipe, 'geometry'> & {
  readonly commands?: ReturnType<typeof graphEdgePathCommands>
}
export type ConnectorSource<T> = Pick<GraphEdgeDrawingFactory<T, number>, 'metadata' | 'points' | 'anchor' | 'block' | 'text'> & {
  connector(reference: number, recipe: ConnectorWrite): T
}
/** One drawn edge: its row, its diagnostic id and its public id. */
export interface ConnectorOccurrence { readonly reference: number; readonly sceneId: string; readonly publicId: string }

/** Edges with a route of at least two points, in draw order. The k-th edge
 * between one ordered pair is `edge:A->B#k`; the public id is the authored
 * edge id unless a node or group already holds it (`A A@--> B`). */
export function connectorOccurrences(references: readonly number[], metadata: (reference: number) => GraphEdgeDrawingMetadata, pointCount: (reference: number) => number, nodeAndGroupIds: ReadonlySet<string>): ConnectorOccurrence[] {
  const seen = new Map<string, number>(), result: ConnectorOccurrence[] = []
  for (const reference of references) {
    if (pointCount(reference) < 2) continue
    const edge = metadata(reference), pair = `${edge.source}->${edge.target}`, k = seen.get(pair) ?? 0
    seen.set(pair, k + 1)
    const sceneId = `edge:${pair}#${k}`
    result.push({ reference, sceneId, publicId: edge.id !== undefined && !nodeAndGroupIds.has(edge.id) ? edge.id : sceneId })
  }
  return result
}

/** The label wrapper's diagnostic id for a connector's. */
export function connectorLabelId(connectorSceneId: string): string {
  return connectorSceneId.startsWith('edge:') ? `edge-label:${connectorSceneId.slice('edge:'.length)}` : `${connectorSceneId}:label`
}
export function connectorLabelChildIds(labelId: string) {
  return { halo: `${labelId}:halo`, pill: `${labelId}:pill`, text: `${labelId}:text` }
}

/** Paint one edge's connector. Authored class names are reduced to CSS
 * identifier characters; an invisible link draws no stroke and no markers. */
export function paintConnector<T>(edges: ConnectorSource<T>, occurrence: ConnectorOccurrence, style: ResolvedRenderStyle, markers: ConnectorMarkers): T {
  const { reference, sceneId, publicId } = occurrence
  const edge = edges.metadata(reference)
  const labelPlan = edge.label ? prepareDisplayText(resolveLabelContent(edge.label, edge.labelContent)) : undefined
  const classNames = edge.classNames?.map(name => name.replace(/[^A-Za-z0-9_-]/g, '')).filter(Boolean) ?? []
  const direction = edge.source === edge.target ? 'self' : arrowheadDirection(edge.hasArrowStart, edge.hasArrowEnd)
  const visible = edge.style !== 'invisible'
  const commands = visible && (edge.curve || (style.edgeBendRadius ?? 0) > 0)
    ? graphEdgePathCommands({ points: edges.points(reference), style: edge.style, inlineStyle: edge.inlineStyle, curve: edge.curve, hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker }, style) : undefined
  const end = visible && edge.hasArrowEnd ? edgeMarker(markers, edge, reference, 'end', style) : undefined
  const start = visible && edge.hasArrowStart ? edgeMarker(markers, edge, reference, 'start', style) : undefined
  return edges.connector(reference, {
    id: sceneId, publicId, from: edge.source, to: edge.target, direction, style: edge.style, classNames,
    hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd,
    startMarker: edge.hasArrowStart ? edge.startMarker ?? 'arrow' : undefined,
    endMarker: edge.hasArrowEnd ? edge.endMarker ?? 'arrow' : undefined,
    label: edge.label ? sanitizeDisplayLines(edge.label) : undefined,
    accessibleLabel: labelPlan ? displayText(labelPlan, 'literal') : undefined,
    curve: edge.curve || undefined, animation: edge.animate ? edge.animation ?? 'slow' : undefined,
    commands,
    stroke: visible ? {
      color: edge.inlineStyle?.stroke ?? style.edgeStrokeColor ?? 'var(--_line)',
      width: edge.inlineStyle?.['stroke-width'] ?? String(edge.style === 'thick' ? style.lineWidth * 2 : style.lineWidth),
      dash: edge.style === 'dotted' ? `${FLOWCHART_DOTTED_DASH.dash} ${FLOWCHART_DOTTED_DASH.gap}` : edge.animate ? '8 4' : undefined,
    } : undefined,
    markers: visible ? { start, end } : undefined,
  })
}

/** Paint one labelled edge's label at its layout anchor (else the route's
 * midpoint): a page-coloured halo, the pill around the text's own band, and
 * the text, in the label's wrapper bound to `connector`. */
export function paintConnectorLabel<T>(marks: BasaltMarks<T>, edges: ConnectorSource<T>, occurrence: ConnectorOccurrence, style: ResolvedRenderStyle, connector: T): T {
  const reference = occurrence.reference, edge = edges.metadata(reference), id = connectorLabelId(occurrence.sceneId), ids = connectorLabelChildIds(id)
  const mid = edges.anchor(reference) ?? calculatePathMidpoint(edges.points(reference))
  const block = edges.block(reference) ?? graphTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style, 'edge')
  const inner = pillRectangle(mid.x, mid.y, block), outer = labelHaloRectangle(inner, labelHaloExtension(edge, style.lineWidth))
  const halo = marks.shape({ id: ids.halo, role: 'chrome', geometry: { kind: 'rect', x: outer.x, y: outer.y, width: outer.width, height: outer.height, rx: LABEL_HALO_RADIUS, ry: LABEL_HALO_RADIUS }, paint: { fill: 'var(--bg)', stroke: 'none' }, attributes: { className: 'edge-label-halo' } })
  const pill = marks.shape({ id: ids.pill, role: 'chrome', geometry: { kind: 'rect', x: inner.x, y: inner.y, width: inner.width, height: inner.height, rx: 2, ry: 2 }, paint: { fill: 'var(--bg)', stroke: 'var(--_inner-stroke)', strokeWidth: '1' } })
  const text = edges.text(marks, reference, { id: ids.text, role: 'label', text: block.text, block, x: mid.x, y: mid.y, fontSize: style.edgeLabelFontSize, anchor: 'middle', paint: { fill: style.edgeTextColor ?? 'var(--_text-sec)' } })
  return marks.graphEdgeLabelGroup({ id, connectorSceneId: occurrence.sceneId, connector, from: edge.source, to: edge.target, label: edge.label!,
    children: [{ indent: 2, node: halo }, { indent: 2, node: pill }, { indent: 2, node: text }],
  }, groupFieldProgram(id, 'edge-label', { id, role: 'edge-label', from: edge.source, to: edge.target, classNames: ['edge-label'] }))
}

/** Every drawn edge's connector, then every labelled edge's label, appended
 * to `parts` in that order. */
export function paintConnectors<T>(marks: BasaltMarks<T>, edges: ConnectorSource<T>, occurrences: readonly ConnectorOccurrence[], style: ResolvedRenderStyle, markers: ConnectorMarkers, parts: T[]): void {
  const connectors: T[] = []
  for (const occurrence of occurrences) { const token = paintConnector(edges, occurrence, style, markers); connectors.push(token); parts.push(token) }
  occurrences.forEach((occurrence, at) => { if (edges.metadata(occurrence.reference).label) parts.push(paintConnectorLabel(marks, edges, occurrence, style, connectors[at]!)) })
}
