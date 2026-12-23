import type { CachedFinalGraphProgram } from '../../experimental/position-cache.ts'



import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { type ResolvedRenderRequest } from '../../render-contract.ts'

import { graphDrawingAppearance, drawGraphDocumentHeader, drawGraphMarkerDefinitions, drawGraphGroupsFromSource, renderStateNoteFromSource, graphConnectorResourcesFromSource, drawGraphConnectorsFromSource, drawGraphEdgeLabelsFromSource, graphEdgeOccurrences, isOrdinaryRectangularNode, isOrdinaryDiamondNode, isClassicNumericNode, isNumericSemanticNode, isSemanticPathNode, isUnknownIconNode, isKnownIconNode, renderKnownIconNode, renderUnknownIconNode, renderOrdinaryImageNode, renderSemanticPathNode, renderNumericSemanticNode, renderClassicNumericNode, renderOrdinaryRectangularNode, renderOrdinaryDiamondNode, type GraphNodeDrawingMetadata } from '../../renderer.ts'
import { diagramTitleFields } from '../../styles.ts'
import { SCENE_VALIDATION_LIMITS, SceneValidationError } from '../../scene/scene-validation-core.ts'
import type { DrawingFactory, DrawingDocument, GraphRectangleNodeFactory, GraphDiamondNodeFactory, GraphNumericNodeFactory, GraphSemanticPathNodeFactory, GraphImageNodeFactory, GraphIconFallbackNodeFactory, GraphKnownIconNodeFactory, GraphGroupDrawingFactory, GraphGroupDrawingMetadata, GraphStateNoteDrawingFactory, GraphStateNoteDrawingMetadata, GraphEdgeDrawingFactory, GraphEdgeDrawingMetadata } from '../../scene/drawing.ts'







import { restoreCachedRouteDrawing, type RouteDrawingInputs, type RouteStorage } from '../graph/route/model.ts'
import { type RouteTitleProjection, type RouteTitle } from '../graph/route/title.ts'



export interface RouteRectangleDrawing {
  source: RouteDrawingInputs
  canvas: number
  request: ResolvedRenderRequest
  title?: RouteTitle
  nodes: Array<{ owner: number; box: number; metadata: GraphNodeDrawingMetadata }>
  groups: Array<{ reference: number; owner: number; box: number; metadata: GraphGroupDrawingMetadata; children: readonly number[] }>
  groupRoots: readonly number[]
  noteInputs: { notes: RouteDrawingInputs['notes'] }
  notes: Array<{ reference: number; owner: number; box: number; targetOwner: number; targetKind: 'node' | 'group'; metadata: GraphStateNoteDrawingMetadata }>
  edges: Array<{ reference: number; owner: number; metadata: GraphEdgeDrawingMetadata }>
  occurrences: ReturnType<typeof graphEdgeOccurrences<number>>
  appearance: ReturnType<typeof graphDrawingAppearance>
  colors: ResolvedRenderRequest['appearance']['colors']
}

function prepareDrawingNodes(source: RouteDrawingInputs) {
  return source.nodes.map(row => {
    const { id, label, shape, semanticShape, borders, icon, image, imageFrame, href, floatingNoteId } = row.source
    const { inlineStyle, classNames } = row
    const metadata: GraphNodeDrawingMetadata = { id, label, shape, ...(semanticShape !== undefined ? { semanticShape } : {}), ...(borders !== undefined ? { borders } : {}), labelBlock: row.labelBlock,
      ...(icon !== undefined ? { icon, iconFallbackBlock: row.iconFallbackBlock } : {}), ...(image !== undefined ? { image } : {}), ...(imageFrame !== undefined ? { imageFrame } : {}),
      ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(href ? { href } : {}), ...(floatingNoteId !== undefined ? { floatingNoteId } : {}) }
    return { owner: row.owner, box: row.box, metadata }
  })
}
function prepareDrawingGroupMetadata(row: RouteDrawingInputs['groups'][number]): GraphGroupDrawingMetadata {
  const source = row.source, inlineStyle = row.inlineStyle
  return { id: source.id, label: source.label, labelBlock: row.labelBlock, headerHeight: row.headerHeight,
    ...(source.concurrencyRegion ? { concurrencyRegion: true } : {}), ...(inlineStyle ? { inlineStyle } : {}),
    ...(source.poolLane ? { poolLane: source.poolLane } : {}), ...(source.sideHeader ? { sideHeader: source.sideHeader } : {}) }
}
/** A connector's hit stroke is max(6, its width), read as `parseFloat` reads
 * the authored length. The current pipeline's Scene admission refuses one past
 * the Scene extent; Basalt refuses the same input, before any drawing is kept. */
function admitEdgeStrokeWidth(reference: number, width: string | undefined): void {
  if (width === undefined) return
  const parsed = parseFloat(width)
  if (Number.isFinite(parsed) && parsed > SCENE_VALIDATION_LIMITS.maxExtent) throw new SceneValidationError([{ code: 'SCENE_BOUNDS', path: `edges[${reference}].hit.strokeWidth`, message: `must not exceed ${SCENE_VALIDATION_LIMITS.maxExtent} user units` }])
}
function prepareDrawingEdgeMetadata(row: RouteDrawingInputs['edges'][number], reference: number): GraphEdgeDrawingMetadata {
  const { id, source, target, label, style, hasArrowStart, hasArrowEnd, startMarker, endMarker, curve, animate, animation, inlineStyle, classNames, labelContent } = row.presentation
  admitEdgeStrokeWidth(reference, inlineStyle?.['stroke-width'])
  return { id, source, target, label, style, hasArrowStart, hasArrowEnd, startMarker, endMarker, curve, animate, animation,
    ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(labelContent ? { labelContent } : {}) }
}
function prepareDrawing(source: RouteDrawingInputs, groupRoots: readonly number[], canvas: number, request: ResolvedRenderRequest, title?: RouteTitle): RouteRectangleDrawing {
  const context = effectiveFamilyLayoutContext(request), colors = request.appearance.colors, appearance = graphDrawingAppearance({ colors, resolved: context })
  const nodes = prepareDrawingNodes(source)
  const groups = source.groups.map((row, reference) => ({ reference, owner: row.owner, box: row.box, metadata: prepareDrawingGroupMetadata(row), children: row.children }))
  const notes = source.notes.map((row, reference) => ({ reference, owner: row.owner, box: row.box, targetOwner: row.targetOwner, targetKind: row.targetKind,
    metadata: { id: row.source.id, target: row.source.target, side: row.source.side, text: row.source.text, textBlock: row.textBlock } }))
  const edges = source.edges.map((row, reference) => ({ reference, owner: row.owner, metadata: prepareDrawingEdgeMetadata(row, reference) }))
  const occurrences = graphEdgeOccurrences(edges.map(edge => edge.reference), reference => edges[reference]!.metadata, reference => source.geometry.paths.pointCount[source.edges[reference]!.path]!, new Set([...nodes.map(node => node.metadata.id), ...groups.map(group => group.metadata.id)]))
  return { source, canvas, request, ...(title ? { title } : {}), nodes, groups, groupRoots, noteInputs: { notes: source.notes }, notes, edges, occurrences, appearance, colors }
}
export function prepareRouteRectangleDrawing(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RouteRectangleDrawing {
  return prepareDrawing(state.drawing, state.groupRoots, canvas, request)
}
export function prepareProjectedRouteRectangleDrawing(operation: RouteTitleProjection, request: ResolvedRenderRequest): RouteRectangleDrawing {
  return prepareDrawing(operation.state.drawing, operation.state.groupRoots, operation.canvas, request, operation.title)
}
export interface FinalRouteDrawingData {
  readonly drawing: RouteDrawingInputs
  readonly groupRoots: readonly number[]
  readonly canvas: number
  readonly title?: RouteTitle
}
export function prepareFinalRouteRectangleDrawing(input: FinalRouteDrawingData, request: ResolvedRenderRequest): RouteRectangleDrawing {
  return prepareDrawing(input.drawing, input.groupRoots, input.canvas, request, input.title)
}
export function prepareCachedRouteRectangleDrawing(operation: CachedFinalGraphProgram, request: ResolvedRenderRequest): RouteRectangleDrawing {
  const restored = restoreCachedRouteDrawing(operation, request)
  return prepareFinalRouteRectangleDrawing({ drawing: restored.owner.drawing, groupRoots: restored.groupRoots, canvas: restored.canvas, title: restored.title }, request)
}

/** One genuine source program over numeric frame references. No legacy graph
 * or node is materialized, and all prepared blocks retain their exact identity. */
export function lowerRouteRectangleDrawing<T>(marks: DrawingFactory<T>, rectangles: GraphRectangleNodeFactory<T, number>, diamonds: GraphDiamondNodeFactory<T, number>, numerics: GraphNumericNodeFactory<T, number>, paths: GraphSemanticPathNodeFactory<T, number>, images: GraphImageNodeFactory<T, number>, icons: GraphIconFallbackNodeFactory<T, number>, knownIcons: GraphKnownIconNodeFactory<T, number>, groups: GraphGroupDrawingFactory<T, number>, notes: GraphStateNoteDrawingFactory<T, number> & { connection(reference: number): { points: Array<{ x: number; y: number }>; role: 'node' | 'group' } | undefined }, edges: GraphEdgeDrawingFactory<T, number>, boundTitle: (title: RouteTitle, fields: Parameters<DrawingFactory<T>['text']>[0]) => T, input: RouteRectangleDrawing): DrawingDocument<T> {
  const { source, canvas, appearance, colors } = input, { style, font, transparent } = appearance
  const width = source.geometry.boxes.width[canvas]!, height = source.geometry.boxes.height[canvas]!
  const references = input.edges.map(edge => edge.reference), nodesById = new Map(input.nodes.map(node => [node.metadata.id, node]))
  const resources = graphConnectorResourcesFromSource(references, edges, id => {
    const node = nodesById.get(id)
    if (!node) return undefined
    const boxes = source.geometry.boxes, at = node.box
    // Authenticated source columns, including producer-owned corners. A
    // replaceable convenience method cannot supply marker placement geometry.
    return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]!, right: boxes.right[at]!, bottom: boxes.bottom[at]!, shape: node.metadata.shape, semanticShape: node.metadata.semanticShape, borders: node.metadata.borders, inlineStyle: node.metadata.inlineStyle }
  }, style, true)
  const parts = [drawGraphDocumentHeader(marks, width, height, colors, font, transparent), drawGraphMarkerDefinitions(marks, resources.markerResources, colors)]
  if (input.title) {
    const title = input.title, point = source.point(title.anchor)
    parts.push(boundTitle(title, diagramTitleFields({ text: title.text, block: title.block, x: point.x, y: point.y }, style)))
  }
  parts.push(...drawGraphGroupsFromSource(marks, input.groupRoots, groups, style, colors, !appearance.stateVisual, transparent))
  const connectors = drawGraphConnectorsFromSource(marks, references, edges, new Set([...nodesById.keys(), ...input.groups.map(group => group.metadata.id)]), style, resources, parts, input.occurrences)
  drawGraphEdgeLabelsFromSource(marks, references, edges, font, style, connectors.edgeSceneIds, connectors.edgeTokens, parts)
  for (const node of input.nodes) parts.push(isOrdinaryDiamondNode(node.metadata)
    ? renderOrdinaryDiamondNode(marks, diamonds, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict')
    : isOrdinaryRectangularNode(node.metadata) ? renderOrdinaryRectangularNode(marks, rectangles, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict')
    : isClassicNumericNode(node.metadata) ? renderClassicNumericNode(marks, numerics, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict') : isNumericSemanticNode(node.metadata) ? renderNumericSemanticNode(marks, numerics, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict') : isSemanticPathNode(node.metadata) ? renderSemanticPathNode(marks, paths, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict') : isKnownIconNode(node.metadata) ? renderKnownIconNode(marks, knownIcons, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict') : isUnknownIconNode(node.metadata) ? renderUnknownIconNode(marks, icons, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict') : renderOrdinaryImageNode(marks, images, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict'))
  for (const note of input.notes) parts.push(renderStateNoteFromSource<T, number>(marks, notes, note.reference, font, style, notes.connection(note.reference)))
  parts.push(marks.documentClose())
  return { family: 'flowchart', width, height, colors, transparent, parts }
}
