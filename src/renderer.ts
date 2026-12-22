import { connectorPolylineGeometry, visitConnectorPolylineGeometryFields, visitConnectorPathGeometryFields } from './scene/connector-geometry.ts'
import { pathGeometry, visitPathGeometryFields, collectNodePathLiteral, imageLandscapePathLiteral } from './scene/node-path-literals.ts'
import { visitGroupMarkFields, drawPathArtworkProgram, type MarkFieldWrite, type ConnectorSourceFields } from './scene/marks.ts'
import { semanticChildId, type SvgSemanticIdentity } from './scene/identity.ts'
import type { SceneOwner, SceneRole, Geometry, MarkPaint } from './scene/ir.ts'
import type { PixelTextBlock } from './shared/prepared-text.ts'
import { FLOWCHART_V11_SHAPES } from './flowchart-shapes.ts'
import type { ShapeRoutingInput } from './shape-outline.ts'
import { sceneLowering, visitGraphMarkerDefinitionsParts, type DrawingFactory, type DrawingDocument, type GraphNodeGroupRecipe, type GraphGroupFieldProgram, type GraphHeaderBandRecipe, type GraphConnectorRecipe, type GraphConnectorSourceProgram, type GraphConnectorGeometryProgram, type GraphRectangleNodeFactory, type GraphDiamondNodeFactory, type GraphRectangleGeometryProgram, type GraphDiamondGeometryProgram, type GraphNumericNodeFactory, type GraphSemanticPathNodeFactory, type GraphImageNodeFactory, type GraphIconFallbackNodeFactory, type GraphKnownIconNodeFactory, type GraphKnownIconArtworkRecipe, type GraphKnownIconArtworkProgram, type GraphImagePlaceholderRecipe, type GraphImagePlaceholderSourceProgram, type GraphImageChildFields, type GraphNumericNodeRecipe, type GraphGroupDrawingFactory, type GraphStateNoteDrawingFactory, type GraphStateNoteLeaderRecipe, type GraphEdgeDrawingFactory } from './scene/drawing.ts'
import { prepareDisplayText, resolveLabelContent } from './shared/display-text.ts'
import { graphTextBlock } from './graph-text.ts'
import { flowchartImagePlacement } from './flowchart-image.ts'
import { graphGroupHeader } from './graph-group-header.ts'
import type { PositionedGraph, PositionedNode, PositionedEdge, PositionedGroup, PositionedStateNote, NodeShape, Point, RenderContext, RenderOptions } from './types.ts'
import type { DiagramColors } from './theme.ts'
import { compositeCssColor, toHex } from './shared/color-math.ts'
import { svgOpenTag, buildStyleBlock, buildShadowDefs, resolvedColorValue } from './theme.ts'
import { STROKE_WIDTHS, FLOWCHART_DOTTED_DASH, resolveRenderStyle, diagramTitleFields } from './styles.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import { displayText, escapeAttr, escapeDisplayAttr } from './multiline-utils.ts'
import { authoredStrokeDasharray } from './graph-shape-style.ts'
import { sideRoundedRectPath, topRoundedRectPath } from './scene/svg-writer.ts'
import { contrastTextColor, resolveInlineNodeTextColor, toneOnFill } from './color-resolver.ts'
import type { ConnectorLabelDescriptor, MarkAttributes, MarkerDescriptor, SemanticChannels } from './scene/ir.ts'
import { sanitizeDisplayLines } from './shared/text-controls.ts'
import { iconFallbackToken } from './shared/icon-fallback.ts'
import { DefaultBackend } from './scene/backend.ts'
import type { ResolvedStateVisualConfig } from './state/config.ts'
import { resolveMindmapIcon, resolveMindmapIconArtwork, type MindmapIconGlyph } from './mindmap/icons.ts'
import { serializeMarkerResources } from './scene/marker-resources.ts'
import { backedOffMarker, flowchartMarkerResources, graphEdgeSymbolBackoffFromRoute, markerIdPrefix, markerSuffix, graphEdgePathCommands, graphEdgePathProjection } from './graph-connectors.ts'
export { compactSvg, namespaceSvgIds } from './svg-postprocess.ts'
import { labelOutsideShape, shapeLabelCenter, rectangleLabelCenter } from './shape-label-room.ts'
import { noteOutline } from './note-outline.ts'
import { diamondDrawingVertices, documentNodeOutline, semanticNodePathOutline, isSemanticPathShape, rectangleDrawingRadii, rectangleShapeRadius, shapeSurfacePaint, applyShapeStrokeDash, paintsNodeFill, pointOnRoutingBoundary, shapeOutline } from './shape-outline.ts'
import { LABEL_HALO_RADIUS, labelHaloExtension, labelHaloRectangle, pillRectangle } from './shared/edge-label-geometry.ts'
import { calculatePathMidpoint } from './layout/geometry.ts'
import { drawnStateNoteConnector } from './state-note-connector.ts'
import type { Rectangle } from './shared/rectangle.ts'
import { arrowheadDirection } from './shared/relation-direction.ts'

// ============================================================================
// SVG renderer — converts a PositionedGraph into an SVG string.
//
// One typed lowering draws direct crisp fragments or the Scene tree consumed
// by styled backends, verification and inspection. Both use the same primitive
// fields and writers without re-parsing SVG.
//
// Renders back-to-front: groups → edges → arrow heads → edge labels → nodes.
//
// All colors are referenced via CSS custom properties (var(--_xxx)) defined
// in the <style> block. The caller provides bg/fg (+ optional enrichment
// colors) via DiagramColors, which are set as inline CSS variables on the
// <svg> tag. See src/theme.ts for the full variable system.
//
// Style spec:
// - All corners rx=0 ry=0 (sharp)
// - Stroke widths: outer box 1px, inner box 0.75px, connectors 0.75px
// - Arrow heads: filled triangles, 8px wide × 4.8px tall
// - Dashed edges: stroke-dasharray="4 4"
// - Font: Inter with weight per element type
// ============================================================================

/**
 * Render a positioned graph as an SVG string.
 *
 * @param colors - DiagramColors with bg/fg and optional enrichment variables.
 *                 These are set as CSS custom properties on the <svg> tag.
 *                 All element colors reference derived --_xxx variables.
 * @param transparent - If true, renders with transparent background.
 */
export function renderSvg(
  ctx: RenderContext<PositionedGraph>,
): string {
  return DefaultBackend.render(lowerGraphScene(ctx), { seed: 0 })
}

/** Shared producer appearance selection for the full graph and node subproducer. */
export function graphDrawingAppearance(ctx: Pick<RenderContext<PositionedGraph>, 'colors' | 'resolved'>) {
  const { colors, resolved } = ctx, options = resolved.renderOptions
  const stateVisual = (resolved.familyAppearance as { visual?: ResolvedStateVisualConfig } | undefined)?.visual
    ?? (options as RenderOptions & { stateVisual?: ResolvedStateVisualConfig }).stateVisual
  return { font: colors.font ?? 'Inter', transparent: options.transparent ?? false, stateVisual,
    style: resolveRenderStyle(options, stateVisual?.styleDefaults, resolved.styleFace) }
}

/** The original shell field schema over this producer's actual identity.
 * Created only for the selected typed consumer, with immutable operation
 * references replacing its scalar open/close slots during accounting. */
function graphGroupFieldProgram(id: string, role: SceneRole, identity: SvgSemanticIdentity, channels?: SemanticChannels, owner?: SceneOwner, join = '\n', transform?: Parameters<typeof visitGroupMarkFields>[0]['transform']): GraphGroupFieldProgram {
  if (identity.classNames) Object.freeze(identity.classNames)
  Object.freeze(identity)
  const fields = Object.freeze({ id, role, channels, ...(transform ? { transform } : {}) }), subject = Object.freeze(owner ?? { id: identity.id, role: identity.role })
  const program: GraphGroupFieldProgram = (open, close, children, write) => visitGroupMarkFields(fields, open, close, children, join, identity, subject, undefined, write)
  return Object.freeze(Object.assign(program, { paintContext: Object.freeze({ ...(transform ? { transform } : {}) }) }))
}

/** The actual common header, independent of any positioned graph carrier. */
export function drawGraphDocumentHeader<T>(marks: DrawingFactory<T>, width: number, height: number, colors: DiagramColors, font: string, transparent: boolean): T {
  const header = { id: 'prelude', width, height, colors, transparent, font, hasMonoFont: false }
  return marks.graphDocumentOpen ? marks.graphDocumentOpen(header) : marks.documentOpen(header,
    svgOpenTag(width, height, colors, transparent) + '\n' + buildStyleBlock(font, false, colors.shadow, colors.embedFontImport),
  )
}

/**
 * Draw a positioned graph in canonical mark order for the selected consumer.
 */
export function lowerGraphDrawing<T>(
  marks: DrawingFactory<T>,
  ctx: RenderContext<PositionedGraph>,
  composition?: { surfaces?: boolean; edgeLabels?: boolean; beforeEdges?: () => T[] },
): DrawingDocument<T> {
  const { positioned: graph, colors, resolved } = ctx
  const options = resolved.renderOptions
  const { font, transparent, stateVisual, style } = graphDrawingAppearance(ctx)
  const parts: T[] = []

  // SVG root with CSS variables + style block + defs
  parts.push(drawGraphDocumentHeader(marks, graph.width, graph.height, colors, font, transparent))
  const resources = graphConnectorResources(graph, style, Boolean(marks.graphConnector))
  parts.push(drawGraphMarkerDefinitions(marks, resources.markerResources, colors))

  // 0. The diagram's frontmatter title, in the band layout reserved above.
  if (graph.title) parts.push(marks.text(diagramTitleFields(graph.title, style)))

  // 1. Subgraph backgrounds (group rectangles with header bands)
  // Every second Swimlane lane's body is tinted, so a long lane reads along
  // its length; the pool's first and last lanes round its outer corners.
  if (composition?.surfaces !== false && graph.groups.length > 0) {
    parts.push(...drawGraphGroupsFromSource<T, PositionedGroup>(marks, graph.groups, positionedGroupFactory, style, colors, !stateVisual, transparent))
  }

  if (composition?.beforeEdges) parts.push(...composition.beforeEdges())

  // 2. Edges (polylines — rendered behind nodes)
  // Each edge is a <polyline> with semantic data-* attributes. Its authored
  // edge id is its identity, unless a node or subgraph has that id too
  // (`A A@--> B`, which Mermaid accepts): that edge keeps its generated one.
  const { edgeSceneIds, edgeTokens } = drawGraphConnectors(marks, graph, style, resources, parts)

  // 3. Edge labels (positioned at midpoint of edge)
  // Each label is wrapped in <g class="edge-label">
  if (composition?.edgeLabels !== false) drawGraphEdgeLabels(marks, graph, font, style, edgeSceneIds, edgeTokens, parts)

  // 4. Nodes (shape + label wrapped in <g class="node">)
  for (const node of composition?.surfaces === false ? [] : graph.nodes) {
    parts.push(renderNode(marks, node, font, style, colors, options.security !== 'strict'))
  }

  // 5. State-diagram notes (placed by the layout pass on their declared side)
  for (const note of graph.notes ?? []) {
    const anchor = graph.nodes.some(node => node.id === note.target) ? 'node' : 'group'
    const connector = drawnStateNoteConnector(graph, note)
    parts.push(renderStateNoteFromSource<T, PositionedStateNote>(marks, positionedStateNoteFactory, note, font, style, connector ? { points: connector, role: anchor } : undefined))
  }

  parts.push(marks.documentClose())

  return { family: 'flowchart', width: graph.width, height: graph.height, colors, transparent, parts }
}

/** Source-owned resource selection shared by full graph and connector slice. */
function graphMarkerRequests(style: ResolvedRenderStyle) {
  const customStrokeColors = new Set<string>()
  const fixedMarkerColors = new Set<string | undefined>()
  if (style.edgeStrokeColor) customStrokeColors.add(style.edgeStrokeColor)
  return { customStrokeColors, fixedMarkerColors }
}
/** Real zero-edge resource branch; no fabricated empty graph is required. */
export function graphMarkersWithoutEdges(style: ResolvedRenderStyle): readonly MarkerDescriptor[] {
  const { customStrokeColors, fixedMarkerColors } = graphMarkerRequests(style)
  return flowchartMarkerResources(customStrokeColors, fixedMarkerColors, false, false)
}
export function graphConnectorResourcesFromSource<T, Ref>(references: readonly Ref[], source: GraphEdgeDrawingFactory<T, Ref>, nodeAt: (id: string) => ShapeRoutingInput | undefined, style: ResolvedRenderStyle, endpointOnly = false) {
  // Per-color arrow markers for edges with custom stroke via linkStyle
  const { customStrokeColors, fixedMarkerColors } = graphMarkerRequests(style)
  let needsCircle = false
  let needsCross = false
  for (const reference of references) {
    const edge = source.metadata(reference)
    if (edge.inlineStyle?.stroke) customStrokeColors.add(edge.inlineStyle.stroke)
    if (edge.inlineStyle?.['stroke-width']) fixedMarkerColors.add(edge.inlineStyle.stroke ?? style.edgeStrokeColor)
    if (edge.startMarker === 'circle' || edge.endMarker === 'circle') needsCircle = true
    if (edge.startMarker === 'cross' || edge.endMarker === 'cross') needsCross = true
  }
  const baseMarkerResources = flowchartMarkerResources(customStrokeColors, fixedMarkerColors, needsCircle, needsCross)
  // A circle or cross end whose node would hide part of it moves back along
  // its route until it is whole; each distance has a resource of its own.
  const symbolBackoffs = new Map<Ref, { start: number; end: number }>()
  if (needsCircle || needsCross) for (const reference of references) {
    const edge = source.metadata(reference)
    if (edge.style === 'invisible') continue
    const points = source.points(reference)
    if (points.length < 2) continue
    const backoff = graphEdgeSymbolBackoffFromRoute(edge, points, style, nodeAt, endpointOnly)
    if (backoff.start > 0 || backoff.end > 0) symbolBackoffs.set(reference, backoff)
  }
  const backedOff = new Map<string, MarkerDescriptor>()
  for (const [reference, backoff] of symbolBackoffs) for (const position of ['start', 'end'] as const) {
    if (backoff[position] <= 0) continue
    const edge = source.metadata(reference)
    const base = baseMarkerResources.find(marker => marker.id === edgeMarkerId(edge, position, style))
    if (!base) continue
    const variant = backedOffMarker(base, position, backoff[position], edge.style === 'thick' ? style.lineWidth * 2 : style.lineWidth)
    backedOff.set(variant.id, variant)
  }
  const markerResources = [...baseMarkerResources, ...backedOff.values()]
  return { markerResources, symbolBackoffs }
}
const positionedEdgeFactory = {
  metadata: (edge: PositionedEdge) => edge, points: (edge: PositionedEdge) => edge.points, anchor: (edge: PositionedEdge) => edge.labelPosition, block: (edge: PositionedEdge) => edge.labelBlock,
  connector<T>(marks: DrawingFactory<T>, _edge: PositionedEdge, recipe: GraphConnectorRecipe): T { return marks.graphConnector!(recipe) },
  text<T>(marks: DrawingFactory<T>, _edge: PositionedEdge, fields: Parameters<DrawingFactory<T>['text']>[0]): T { return marks.text(fields) },
}
function graphConnectorResources(graph: PositionedGraph, style: ResolvedRenderStyle, endpointOnly = false) {
  const nodesById = new Map(graph.nodes.map(node => [node.id, node]))
  return graphConnectorResourcesFromSource(graph.edges, positionedEdgeFactory, id => nodesById.get(id), style, endpointOnly)
}
export function drawGraphMarkerDefinitions<T>(marks: DrawingFactory<T>, markerResources: readonly MarkerDescriptor[], colors: DiagramColors): T {
  if (marks.graphMarkerDefinitions) return marks.graphMarkerDefinitions({ id: 'defs', markerResources, colors })
  const shadow = buildShadowDefs(colors)
  let svg = ''
  visitGraphMarkerDefinitionsParts(serializeMarkerResources(markerResources), shadow || undefined, part => { svg += part }, part => { svg += part }, part => { svg += part })
  return marks.definitions({ id: 'defs', markerResources }, svg)
}
/** Existing final draw-order identity allocation, shared before paint writes. */
export function graphEdgeOccurrences<Ref>(references: readonly Ref[], metadata: (reference: Ref) => ReturnType<GraphEdgeDrawingFactory<never, Ref>['metadata']>, pointCount: (reference: Ref) => number, nodeAndGroupIds: ReadonlySet<string>) {
  const edgeOccurrence = new Map<string, number>()
  const result: Array<{ reference: Ref; sceneId: string; publicId: string }> = []
  for (const reference of references) {
    const edge = metadata(reference)
    if (pointCount(reference) < 2) continue
    const pairKey = `${edge.source}->${edge.target}`, k = edgeOccurrence.get(pairKey) ?? 0
    edgeOccurrence.set(pairKey, k + 1)
    const sceneId = `edge:${pairKey}#${k}`
    result.push({ reference, sceneId, publicId: edge.id !== undefined && !nodeAndGroupIds.has(edge.id) ? edge.id : sceneId })
  }
  return result
}
export function drawGraphConnectorsFromSource<T, Ref>(marks: DrawingFactory<T>, references: readonly Ref[], source: GraphEdgeDrawingFactory<T, Ref>, nodeAndGroupIds: ReadonlySet<string>, style: ResolvedRenderStyle, resources: ReturnType<typeof graphConnectorResourcesFromSource<T, Ref>>, parts: T[] = [], occurrences: readonly ReturnType<typeof graphEdgeOccurrences<Ref>>[number][] = graphEdgeOccurrences(references, reference => source.metadata(reference), reference => source.points(reference).length, nodeAndGroupIds)) {
  const edgeSceneIds = new Map<Ref, string>()
  const edgeTokens = marks.graphEdgeLabelGroup ? new Map<Ref, T>() : undefined
  for (const { reference, sceneId, publicId: identity } of occurrences) {
    edgeSceneIds.set(reference, sceneId)
    const token = renderGraphEdge(marks, source, reference, style, sceneId, identity, resources.markerResources, resources.symbolBackoffs.get(reference))
    parts.push(token)
    edgeTokens?.set(reference, token)
  }
  return { parts, edgeSceneIds, edgeTokens }
}
/** Same actual later label pass as the full graph drawing. */
export function drawGraphEdgeLabelsFromSource<T, Ref>(marks: DrawingFactory<T>, references: readonly Ref[], source: GraphEdgeDrawingFactory<T, Ref>, font: string, style: ResolvedRenderStyle, edgeSceneIds: ReadonlyMap<Ref, string>, edgeTokens: ReadonlyMap<Ref, T> | undefined, parts: T[] = []): T[] {
  for (const reference of references) {
    const edge = source.metadata(reference), connectorSceneId = edgeSceneIds.get(reference)
    if (edge.label && connectorSceneId) parts.push(renderGraphEdgeLabel(marks, source, reference, font, style, connectorLabelSceneId(connectorSceneId), connectorSceneId, edgeTokens?.get(reference)))
  }
  return parts
}
function drawGraphConnectors<T>(marks: DrawingFactory<T>, graph: PositionedGraph, style: ResolvedRenderStyle, resources: ReturnType<typeof graphConnectorResources>, parts: T[] = []) {
  const nodeAndGroupIds = new Set(graph.nodes.map(node => node.id))
  const addGroupIds = (groups: readonly PositionedGroup[]): void => groups.forEach(group => { nodeAndGroupIds.add(group.id); addGroupIds(group.children) })
  addGroupIds(graph.groups)
  return drawGraphConnectorsFromSource<T, PositionedEdge>(marks, graph.edges, positionedEdgeFactory, nodeAndGroupIds, style, resources, parts)
}
function drawGraphEdgeLabels<T>(marks: DrawingFactory<T>, graph: PositionedGraph, font: string, style: ResolvedRenderStyle, edgeSceneIds: ReadonlyMap<PositionedEdge, string>, edgeTokens: ReadonlyMap<PositionedEdge, T> | undefined, parts: T[] = []): T[] {
  return drawGraphEdgeLabelsFromSource<T, PositionedEdge>(marks, graph.edges, positionedEdgeFactory, font, style, edgeSceneIds, edgeTokens, parts)
}
export function lowerGraphConnectorDrawing<T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedGraph>, options: Readonly<{ visualLabels?: boolean }> = {}) {
  const { font, style } = graphDrawingAppearance(ctx)
  const resources = graphConnectorResources(ctx.positioned, style, Boolean(marks.graphConnector))
  const definitions = drawGraphMarkerDefinitions(marks, resources.markerResources, ctx.colors)
  const drawing = drawGraphConnectors(marks, ctx.positioned, style, resources)
  return { definitions, ...drawing, labels: options.visualLabels ? drawGraphEdgeLabels(marks, ctx.positioned, font, style, drawing.edgeSceneIds, drawing.edgeTokens) : [] }
}

// ============================================================================
// Group rendering (subgraph backgrounds)
// ============================================================================

interface GroupDrawingContext {
  style: ResolvedRenderStyle
  colors: DiagramColors
  styleHeader: boolean
  backdrop?: string
}

function groupSurface(fill: string, colors: DiagramColors, backdrop?: string): string | undefined {
  if (fill === 'none') return backdrop
  const composite = compositeCssColor(resolvedColorValue(fill, colors) ?? fill, backdrop ?? '')
  return composite ? toHex(...composite) : undefined
}

/** Actual group diagnostic children, distinct from semantic/public owners. */
export function graphGroupChildIds(id: string) {
  return { frame: `group-rect:${id}`, header: `group-header:${id}`, outline: `group-outline:${id}`, divider: `group-divider:${id}`, label: `group-label:${id}`, separator: (index: number) => `region-separator:${id}:${index}` }
}
/** Original group-header Shape constructor input, shared with the closed
 * pending path operation without constructing its compatibility d string. */
export function graphHeaderBandFields<G extends { readonly kind: 'path' }>(recipe: GraphHeaderBandRecipe, geometry: G) {
  return { id: recipe.id, role: 'group-header' as const, geometry, paint: recipe.paint }
}
const positionedGroupFactory = {
  metadata: (group: PositionedGroup) => group,
  frame: (group: PositionedGroup) => group,
  children: (group: PositionedGroup) => group.children,
  header: graphGroupHeader,
  shape<T>(marks: DrawingFactory<T>, _group: PositionedGroup, fields: Parameters<DrawingFactory<T>['shape']>[0]): T { return marks.shape(fields) },
  text<T>(marks: DrawingFactory<T>, _group: PositionedGroup, fields: Parameters<DrawingFactory<T>['text']>[0]): T { return marks.text(fields) },
  band<T>(marks: DrawingFactory<T>, _group: PositionedGroup, recipe: Parameters<GraphGroupDrawingFactory<T, PositionedGroup>['band']>[2]): T {
    if (marks.graphHeaderBand) return marks.graphHeaderBand(recipe)
    const d = recipe.side ? sideRoundedRectPath(recipe.x, recipe.y, recipe.width, recipe.height, recipe.radius, recipe.side) : topRoundedRectPath(recipe.x, recipe.y, recipe.width, recipe.height, recipe.radius)
    return marks.shape(graphHeaderBandFields(recipe, pathGeometry(d)))
  },
}
/** Whole existing group program, preserving root order and inherited backdrop. */
export function drawGraphGroupsFromSource<T, Ref>(marks: DrawingFactory<T>, roots: readonly Ref[], access: GraphGroupDrawingFactory<T, Ref>, style: ResolvedRenderStyle, colors: DiagramColors, styleHeader: boolean, transparent: boolean): T[] {
  const context = { style, colors, styleHeader, backdrop: transparent ? undefined : groupSurface(colors.bg, colors) }
  return roots.map((reference, index) => {
    const group = access.metadata(reference)
    const pool = group.poolLane && { tinted: index % 2 === 1, corners: poolLaneCorners(group, index === 0, !group.poolLane.openSide) }
    return renderGroupFromSource(marks, access, reference, context, undefined, pool)
  })
}
function renderGroupFromSource<T, Ref>(marks: DrawingFactory<T>, access: GraphGroupDrawingFactory<T, Ref>, reference: Ref, context: GroupDrawingContext, parentId?: string, poolLane?: PoolLanePaint): T {
  const group = access.metadata(reference), frame = access.frame(reference), childRefs = access.children(reference)
  const { style, colors, styleHeader, backdrop } = context
  const ids = graphGroupChildIds(group.id)
  const shape = (fields: Parameters<DrawingFactory<T>['shape']>[0], sourceBody: 'full-frame' | 'derived' = 'derived'): T => access.shape(marks, reference, fields, sourceBody)
  // Concurrency regions (plan §State 2c) draw no box/header of their own —
  // the parent composite draws dashed separators between them instead. Nested
  // composites inside a region still render normally.
  if (group.concurrencyRegion) {
    if (marks.graphSubgraphGroup) return marks.graphSubgraphGroup({ kind: 'concurrency-region', id: `group:${group.id}`, publicId: group.id, ...(parentId ? { parentId } : {}), poolLane: false, sideHeader: false, children: childRefs.map(child => ({ indent: 0, node: renderGroupFromSource(marks, access, child, context, group.id) })) }, graphGroupFieldProgram(`group:${group.id}`, 'group', { id: group.id, role: 'group', classNames: ['concurrency-region'] }))
    return marks.group({
      id: `group:${group.id}`,
      role: 'group',
      open: `<g class="concurrency-region" data-id="${escapeAttr(group.id)}"${parentId ? ` data-parent-id="${escapeAttr(parentId)}"` : ''}>`,
      close: '</g>',
      children: childRefs.map(child => ({ indent: 0, node: renderGroupFromSource(marks, access, child, context, group.id) })),
    })
  }

  const { block: headerBlock, band, title, angle } = access.header(reference, style)
  const headerHeight = band.height
  const children: Array<{ node: T; indent: number }> = []

  // Opening <g> with semantic attributes for subgraph identification
  // data-id: original Mermaid subgraph ID
  // data-label: display label (may differ from ID)
  const open = marks.graphSubgraphGroup ? undefined :
    `<g class="subgraph" data-id="${escapeAttr(group.id)}" data-region="subgraph" data-label="${escapeDisplayAttr(group.label)}"${parentId ? ` data-parent-id="${escapeAttr(parentId)}"` : ''}>`

  // Group paint is local to these marks. The State composite header keeps its
  // own fill. A Swimlane pool lane fills its body and band only: its outline
  // is drawn once, below, so lanes tiling one pool share single divider
  // lines. Its dividers meet square; only the pool's outer corners take the
  // look's group corner radius.
  const paint = group.inlineStyle
  const pool = group.poolLane ? poolLane ?? { tinted: false, corners: NO_CORNERS } : undefined
  const radius = pool ? 0 : style.groupCornerRadius
  const poolRadius = pool ? clampedPoolRadius(frame, Boolean(group.sideHeader), band, style.groupCornerRadius) : 0
  // A tinted lane's body lies halfway between the body and the title band
  // paints; a lane the author fills keeps their fill. An author stroke or
  // text colour names no fill, so it leaves the tint alone.
  const bodyFill = style.groupFillColor ?? 'var(--_group-fill)', headerFill = style.groupHeaderFillColor ?? 'var(--_group-hdr)'
  const tint = !!pool?.tinted && !paint?.fill && ![bodyFill, headerFill].some(fill => fill === 'none' || fill === 'transparent')
  const rectFill = paint?.fill ?? (tint ? `color-mix(in srgb, ${headerFill} 50%, ${bodyFill})` : bodyFill)
  const rectStroke = paint?.stroke ?? style.groupBorderColor ?? 'var(--_node-stroke)'
  const rectStrokeWidth = paint?.['stroke-width'] ?? String(style.groupLineWidth)
  const border = { stroke: rectStroke, strokeWidth: rectStrokeWidth, strokeDasharray: styleHeader ? authoredStrokeDasharray(paint?.['stroke-dasharray']) ?? undefined : undefined }
  const authoredFill = styleHeader && paint?.fill !== undefined
  let surface: string | undefined
  if (pool) {
    children.push({ indent: 2, node: shape({
      id: ids.frame, role: 'group',
      geometry: poolRadius > 0 && hasCorner(pool.corners)
        ? { kind: 'path', d: cornerRoundedRectPath(frame.x, frame.y, frame.width, frame.height, poolRadius, pool.corners) }
        : { kind: 'rect', x: frame.x, y: frame.y, width: frame.width, height: frame.height, rx: 0, ry: 0 },
      paint: { fill: rectFill, stroke: 'none' },
    }) })
    children.push({ indent: 2, node: shape({
      id: ids.header, role: 'group-header',
      geometry: { kind: 'path', d: cornerRoundedRectPath(band.x, band.y, band.width, band.height, poolRadius, bandCorners(group, pool.corners)) },
      paint: { fill: headerFill, stroke: 'none' },
    }) })
    children.push({ indent: 2, node: shape({
      id: ids.outline, role: 'group',
      geometry: { kind: 'path', d: poolLaneOutline(frame, group, band, poolRadius, pool.corners) },
      paint: { fill: 'none', ...border },
    }) })
    if (childRefs.length) surface = groupSurface(rectFill, colors, backdrop)
  } else {
    const rect = { kind: 'rect' as const, x: frame.x, y: frame.y, width: frame.width, height: frame.height, rx: radius, ry: radius }
    const authoredBorder = styleHeader && (paint?.stroke !== undefined || paint?.['stroke-width'] !== undefined || paint?.['stroke-dasharray'] !== undefined)
    // A distinct header fill must be drawn before a shared authored perimeter.
    // Painting coincident strokes or translucent fills twice changes their ink.
    const separateBorder = authoredBorder && !authoredFill
    children.push({ indent: 2, node: shape({
      id: ids.frame, role: 'group', geometry: rect,
      paint: separateBorder ? { fill: rectFill, stroke: 'none' } : { fill: rectFill, ...border },
    }, 'full-frame') })
    if (!authoredFill) {
      const headerPaint = { fill: headerFill, ...(separateBorder ? { stroke: 'none' } : border) }
      children.push({ indent: 2, node: access.band(marks, reference, { id: ids.header, x: group.sideHeader ? band.x : frame.x, y: group.sideHeader ? band.y : frame.y, width: group.sideHeader ? band.width : frame.width, height: group.sideHeader ? band.height : headerHeight, radius, ...(group.sideHeader ? { side: group.sideHeader.side } : {}), paint: headerPaint }) })
    }
    if (separateBorder) children.push({ indent: 2, node: shape({
      id: ids.outline, role: 'group', owner: { id: group.id, role: 'group' }, geometry: rect, paint: { fill: 'none', ...border },
    }, 'full-frame') })
    if ((authoredFill || separateBorder) && !group.sideHeader) {
      const y = frame.y + headerHeight
      const rx = Math.min(rect.rx, rect.width / 2), ry = Math.min(rect.ry, rect.height / 2)
      const left = rx > 0 && ry > 0
        ? pointOnRoutingBoundary({ ...rect, rx, ry }, 'W', y)?.x ?? rect.x
        : rect.x
      children.push({ indent: 2, node: shape({
        id: ids.divider, role: 'group-header',
        geometry: { kind: 'line', x1: left, y1: y, x2: rect.x + rect.width - (left - rect.x), y2: y }, paint: border,
      }) })
    }
    surface = (authoredFill || childRefs.length) ? groupSurface(rectFill, colors, backdrop) : undefined
  }

  // Header label (supports multi-line via <br> tags)
  const headerText = headerBlock.text
  const headerTone = style.groupTextColor ?? 'var(--_text-sec)'
  // A pool lane's title sits on its header strip, not on its (authored) body.
  const headerTextColor = paint?.color ?? (authoredFill && surface && !pool ? contrastTextColor(surface) : undefined) ?? headerTone
  // A turned title (a side band's) is centred on its painted box and turned
  // about that centre, so its outline is exactly `title`.
  const centre = { x: title.x + title.width / 2, y: title.y + title.height / 2 }
  children.push({
    indent: 2,
    node: access.text(marks, reference, {
      id: ids.label,
      role: 'group-header',
      text: headerText, block: headerBlock,
      x: angle ? centre.x : title.x,
      y: centre.y,
      fontSize: style.groupHeaderFontSize,
      anchor: angle ? 'middle' : 'start',
      paint: { fill: headerTextColor },
      ...(angle ? { transform: { kind: 'rotate' as const, angle, cx: centre.x, cy: centre.y } } : {}),
    }),
  })

  // Dashed separators between concurrency regions (`--`): one line in each
  // gap between adjacent region boxes, spanning the composite's inner extent.
  for (const sep of regionSeparators(reference, access, headerHeight)) {
    children.push({
      indent: 2,
      node: shape({
        id: ids.separator(sep.index),
        role: 'group',
        geometry: { kind: 'line', x1: sep.x1, y1: sep.y1, x2: sep.x2, y2: sep.y2 },
        paint: { stroke: rectStroke, strokeWidth: String(style.groupLineWidth), strokeDasharray: '6 4' },
        attributes: { className: 'region-separator' },
      }),
    })
  }

  // Render nested groups recursively (inside this group)
  for (const child of childRefs) {
    children.push({ indent: 0, node: renderGroupFromSource(marks, access, child, { ...context, backdrop: surface }, group.id) })
  }

  if (marks.graphSubgraphGroup) return marks.graphSubgraphGroup({ kind: 'subgraph', id: `group:${group.id}`, publicId: group.id, label: group.label, ...(parentId ? { parentId } : {}), poolLane: Boolean(group.poolLane), sideHeader: Boolean(group.sideHeader), children }, !group.poolLane && !group.sideHeader ? graphGroupFieldProgram(`group:${group.id}`, 'group', { id: group.id, role: 'group', classNames: ['subgraph'] }) : undefined)
  return marks.group({
    id: `group:${group.id}`,
    role: 'group',
    open: open!,
    close: '</g>',
    children,
  })
}

interface Corners { readonly tl: boolean; readonly tr: boolean; readonly br: boolean; readonly bl: boolean }
interface PoolLanePaint { readonly tinted: boolean; readonly corners: Corners }
const NO_CORNERS: Corners = { tl: false, tr: false, br: false, bl: false }
const hasCorner = (c: Corners) => c.tl || c.tr || c.br || c.bl

/** The pool's outer corners a lane holds. Lanes titled at their side stack
 *  down the pool, so its first lane holds the top corners and its last the
 *  bottom ones; lanes titled across the top sit side by side. */
function poolLaneCorners(group: Pick<PositionedGroup, 'sideHeader'>, first: boolean, last: boolean): Corners {
  return group.sideHeader
    ? { tl: first, tr: first, br: last, bl: last }
    : { tl: first, tr: last, br: last, bl: first }
}

/** The lane's corners its title band shares: the band's outer side. */
function bandCorners(group: Pick<PositionedGroup, 'sideHeader'>, c: Corners): Corners {
  const side = group.sideHeader?.side
  return side === 'left' ? { ...NO_CORNERS, tl: c.tl, bl: c.bl } : side === 'right' ? { ...NO_CORNERS, tr: c.tr, br: c.br } : { ...NO_CORNERS, tl: c.tl, tr: c.tr }
}

/** The look's group radius, no larger than the lane or its band allows. */
function clampedPoolRadius(group: Pick<PositionedGroup, 'width' | 'height'>, sideHeader: boolean, band: Rectangle, radius: number): number {
  const bandDepth = sideHeader ? band.width : band.height
  return Math.max(0, Math.min(radius, group.width / 2, group.height / 2, bandDepth))
}

/** A rectangle whose named corners are rounded by `r`, the others square. */
function cornerRoundedRectPath(x: number, y: number, width: number, height: number, r: number, c: Corners): string {
  const x1 = x + width, y1 = y + height
  const tl = c.tl ? r : 0, tr = c.tr ? r : 0, br = c.br ? r : 0, bl = c.bl ? r : 0
  if (tl + tr + br + bl === 0) return `M${x},${y} H${x1} V${y1} H${x} Z`
  return [
    `M${x + tl},${y}`, `H${x1 - tr}`, tr ? `A${tr},${tr} 0 0 1 ${x1},${y + tr}` : '',
    `V${y1 - br}`, br ? `A${br},${br} 0 0 1 ${x1 - br},${y1}` : '',
    `H${x + bl}`, bl ? `A${bl},${bl} 0 0 1 ${x},${y1 - bl}` : '',
    `V${y + tl}`, tl ? `A${tl},${tl} 0 0 1 ${x + tl},${y}` : '', 'Z',
  ].filter(Boolean).join(' ')
}

/** A pool lane's outline: its leading edge and sides, its far edge only where
 *  no later lane draws it as their shared divider, and its title band's inner
 *  edge. The pool's outer corners it holds are rounded by `r`. */
function poolLaneOutline(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>, metadata: Pick<PositionedGroup, 'poolLane' | 'sideHeader'>, band: Rectangle, r: number, c: Corners): string {
  const { x, y } = group, x1 = x + group.width, y1 = y + group.height
  const open = metadata.poolLane?.openSide
  const tl = c.tl ? r : 0, tr = c.tr ? r : 0, bl = c.bl ? r : 0
  const arc = (radius: number, sweep: 0 | 1, toX: number, toY: number) => radius ? ` A${radius},${radius} 0 0 ${sweep} ${toX},${toY}` : ''
  // A lane that leaves its far edge open holds no corner on that edge.
  const frame = open === 'bottom'
    ? `M${x},${y1} V${y + tl}${arc(tl, 1, x + tl, y)} H${x1 - tr}${arc(tr, 1, x1, y + tr)} V${y1}`
    : open === 'right'
    ? `M${x1},${y} H${x + tl}${arc(tl, 0, x, y + tl)} V${y1 - bl}${arc(bl, 0, x + bl, y1)} H${x1}`
    : cornerRoundedRectPath(x, y, group.width, group.height, r, c)
  const side = metadata.sideHeader?.side
  const inner = side === 'left' ? `M${band.right},${y} V${y1}` : side === 'right' ? `M${band.x},${y} V${y1}` : `M${x},${y + band.height} H${x1}`
  return `${frame} ${inner}`
}

/** The shared marker resource an edge end draws, before any symbol backoff:
 * its kind, then its custom stroke colour and fixed width. */
function edgeMarkerId(edge: Pick<PositionedEdge, 'startMarker' | 'endMarker' | 'inlineStyle'>, position: 'start' | 'end', style: Pick<ResolvedRenderStyle, 'edgeStrokeColor'>): string {
  const color = edge.inlineStyle?.stroke ?? style.edgeStrokeColor
  const suffix = `${color ? `-${markerSuffix(color)}` : ''}${edge.inlineStyle?.['stroke-width'] ? '-fixed' : ''}`
  const prefix = markerIdPrefix((position === 'start' ? edge.startMarker : edge.endMarker) ?? 'arrow')
  return `${prefix}${position === 'start' ? '-start' : ''}${suffix}`
}

interface RegionSeparator { index: number; x1: number; y1: number; x2: number; y2: number }

/** Separator lines between adjacent concurrency regions of a composite. The
 *  arrangement axis is derived from the region boxes themselves (side-by-side
 *  regions get vertical separators; stacked regions horizontal ones), so the
 *  invariant "the separator sits between the region boxes" holds whatever the
 *  compound packing chose. */
function regionSeparators<T, Ref>(reference: Ref, access: GraphGroupDrawingFactory<T, Ref>, headerHeight: number): RegionSeparator[] {
  const group = access.frame(reference), regions = access.children(reference).filter(child => access.metadata(child).concurrencyRegion)
  if (regions.length < 2) return []
  const spread = (lo: (g: Ref) => number): number =>
    Math.max(...regions.map(lo)) - Math.min(...regions.map(lo))
  const sideBySide = spread(g => { const frame = access.frame(g); return frame.x + frame.width / 2 }) >= spread(g => { const frame = access.frame(g); return frame.y + frame.height / 2 })
  const sorted = [...regions].sort((a, b) => sideBySide ? access.frame(a).x - access.frame(b).x : access.frame(a).y - access.frame(b).y)
  const inset = 4
  const out: RegionSeparator[] = []
  for (let i = 1; i < sorted.length; i++) {
    const prev = access.frame(sorted[i - 1]!), next = access.frame(sorted[i]!)
    if (sideBySide) {
      const x = (prev.x + prev.width + next.x) / 2
      out.push({ index: i - 1, x1: x, y1: group.y + headerHeight + inset, x2: x, y2: group.y + group.height - inset })
    } else {
      const y = (prev.y + prev.height + next.y) / 2
      out.push({ index: i - 1, x1: group.x + inset, y1: y, x2: group.x + group.width - inset, y2: y })
    }
  }
  return out
}

// ============================================================================
// State-note rendering (plan §State 1) — a bordered annotation box anchored
// on the declared side of its state by placeStateNotes.
// ============================================================================

/** Original conditional note-leader constructor input. Both consumers use
 * the same declared endpoints, owner roles, dash and diagnostic identity. */
export function graphStateNoteLeaderFields<G>(recipe: GraphStateNoteLeaderRecipe, geometry: G): ConnectorSourceFields<G> {
  return {
    id: recipe.id, role: 'edge', geometry, lineStyle: 'dashed', paint: recipe.paint,
    endpoints: { from: recipe.from, to: recipe.to, start: { owner: { id: recipe.from, role: recipe.targetRole } }, end: { owner: { id: recipe.to, role: 'note' } } },
    attributes: { className: 'state-note-connector' },
  }
}
const positionedStateNoteFactory = {
  metadata: (note: PositionedStateNote) => note,
  frame: (note: PositionedStateNote) => note,
  anchor: (note: PositionedStateNote) => ({ x: note.x + note.width / 2, y: note.y + note.height / 2 }),
  shape<T>(marks: DrawingFactory<T>, _note: PositionedStateNote, fields: Parameters<DrawingFactory<T>['shape']>[0]): T { return marks.shape(fields) },
  text<T>(marks: DrawingFactory<T>, _note: PositionedStateNote, fields: Parameters<DrawingFactory<T>['text']>[0]): T { return marks.text(fields) },
  leader<T>(marks: DrawingFactory<T>, _note: PositionedStateNote, recipe: GraphStateNoteLeaderRecipe): T {
    return marks.connector(graphStateNoteLeaderFields(recipe, connectorPolylineGeometry(recipe.points)))
  },
}

/** Whole original State-note drawing program. Derived fold vertices and
 * existing prepared text/leader authority are selected before serialization. */
export function renderStateNoteFromSource<T, Ref>(marks: DrawingFactory<T>, source: GraphStateNoteDrawingFactory<T, Ref>, reference: Ref, font: string, style: ResolvedRenderStyle, connector?: { points: Point[]; role: 'node' | 'group' }): T {
  void font
  const note = source.metadata(reference), { x, y, width: w, height: h } = source.frame(reference)
  const rawFill = style.groupHeaderFillColor ?? 'var(--_group-hdr)'
  const rawStroke = style.groupBorderColor ?? 'var(--_node-stroke)'
  const rawTextColor = style.edgeTextColor ?? 'var(--_text-sec)'
  const textBlock = note.textBlock ?? graphTextBlock(resolveLabelContent(note.text, note.textContent), style, 'note')
  const displayText = textBlock.text, sceneId = `state-note:${note.id}`
  const children: Array<{ indent: number; node: T }> = []
  if (connector) children.push({ indent: 2, node: source.leader(marks, reference, { id: `${sceneId}:connector`, from: note.target, to: sceneId, targetRole: connector.role, points: connector.points, paint: { stroke: rawStroke, strokeWidth: String(STROKE_WIDTHS.innerBox), strokeDasharray: '4 3' } }) })
  children.push({ indent: 2, node: source.shape(marks, reference, { id: `${sceneId}:rect`, role: 'note', geometry: { kind: 'polygon', points: noteOutline(x, y, w, h) }, paint: { fill: rawFill, stroke: rawStroke, strokeWidth: String(STROKE_WIDTHS.innerBox) } }) })
  const anchor = source.anchor(reference)
  children.push({ indent: 2, node: source.text(marks, reference, { id: `${sceneId}:text`, role: 'label', text: displayText, block: textBlock, x: anchor.x, y: anchor.y, fontSize: style.edgeLabelFontSize, anchor: 'middle', paint: { fill: rawTextColor } }) })
  if (marks.graphStateNoteGroup) return marks.graphStateNoteGroup({ id: sceneId, publicId: note.id, target: note.target, side: note.side, children }, graphGroupFieldProgram(sceneId, 'note', { id: note.id, role: 'note', classNames: ['state-note'] }))
  return marks.group({ id: sceneId, role: 'note', open: `<g class="state-note" data-id="${escapeAttr(note.id)}" data-target="${escapeAttr(note.target)}" data-side="${note.side}">`, close: '</g>', children })
}

// ============================================================================
// Edge rendering
// ============================================================================

function renderGraphEdge<T, Ref>(
  marks: DrawingFactory<T>,
  source: GraphEdgeDrawingFactory<T, Ref>,
  reference: Ref,
  style: ResolvedRenderStyle,
  sceneId: string,
  identityId: string,
  markerResources: readonly MarkerDescriptor[],
  symbolBackoff?: { start: number; end: number },
): T {
  const edge = source.metadata(reference), points = source.points(reference), anchor = source.anchor(reference)
  const lineStyle = edge.style === 'dotted' ? 'dotted'
    : edge.style === 'thick' ? 'thick'
    : edge.style === 'invisible' ? 'invisible'
    : 'solid'
  const labelSceneId = connectorLabelSceneId(sceneId)
  const labelAnchor = anchor ?? calculatePathMidpoint(points)
  const labelTextColor = style.edgeTextColor ?? 'var(--_text-sec)'
  const labelPlan = edge.label ? prepareDisplayText(resolveLabelContent(edge.label, edge.labelContent)) : undefined
  const labels = (): readonly ConnectorLabelDescriptor[] => edge.label ? [{
    id: `${sceneId}:label`,
    text: edge.label,
    textContent: { value: edge.label, prepared: labelPlan! },
    anchor: labelAnchor,
    paint: { fill: labelTextColor },
    fontSize: style.edgeLabelFontSize,
    textAnchor: 'middle',
    visual: { kind: 'companion', markId: `${labelSceneId}:text` },
  }] : []
  const authoredClassNames = (edge.classNames ?? [])
    .map(name => name.replace(/[^A-Za-z0-9_-]/g, ''))
    .filter(Boolean)
  const direction = edge.source === edge.target ? 'self' : arrowheadDirection(edge.hasArrowStart, edge.hasArrowEnd)
  const connectorSemantics = () => ({
    identity: { id: identityId, ...(authoredClassNames.length ? { classNames: authoredClassNames } : {}) },
    endpoints: { from: edge.source, to: edge.target },
    relationship: {
      kind: 'flowchart-edge',
      direction,
    },
    route: {
      ownership: 'layout',
      bendRadius: style.edgeBendRadius,
      labelAnchors: anchor ? [anchor] : [],
    },
    labels: labels(),
  } as const)
  const typedSemantics = marks.graphConnector ? (): Omit<GraphConnectorRecipe, 'geometry' | 'stroke' | 'markers'> => ({
    id: sceneId, publicId: identityId, from: edge.source, to: edge.target,
    direction, style: edge.style, classNames: authoredClassNames,
    hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd,
    ...(edge.hasArrowStart ? { startMarker: edge.startMarker ?? 'arrow' } : {}),
    ...(edge.hasArrowEnd ? { endMarker: edge.endMarker ?? 'arrow' } : {}),
    ...(edge.label ? { label: sanitizeDisplayLines(edge.label), accessibleLabel: displayText(labelPlan!, 'literal') } : {}),
    ...(edge.curve ? { curve: edge.curve } : {}), ...(edge.animate ? { animation: edge.animation ?? 'slow' } : {}),
  }) : undefined
  // Invisible links (~~~) shape the layout but draw no stroke or markers.
  if (edge.style === 'invisible') {
    const sourceFields: GraphConnectorSourceProgram = geometry => ({ id: sceneId, role: 'edge', geometry, lineStyle: 'invisible', paint: {}, ...connectorSemantics() })
    if (marks.graphConnector) return source.connector(marks, reference, { ...typedSemantics!(), geometry: { kind: 'polyline', points: points } }, sourceFields, (_d, points, write) => visitConnectorPolylineGeometryFields(points, write))
    return marks.connector(sourceFields(connectorPolylineGeometry(points)))
  }

  const pathCommands = marks.graphConnector ? graphEdgePathCommands({ points, style: edge.style, inlineStyle: edge.inlineStyle, curve: edge.curve, hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker }, style) : undefined
  const pathProjection = marks.graphConnector ? undefined : graphEdgePathProjection({ points, style: edge.style, inlineStyle: edge.inlineStyle, curve: edge.curve, hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker }, style)
  // Section A output is static and active SVG is rejected in every security
  // mode. Preserve authored animation intent as typed metadata plus a stable
  // dashed projection; a future motion layer can consume the same metadata.
  const effectiveDashArray = edge.style === 'dotted'
    ? `${FLOWCHART_DOTTED_DASH.dash} ${FLOWCHART_DOTTED_DASH.gap}`
    : edge.animate ? '8 4' : undefined
  const baseStrokeWidth = edge.style === 'thick' ? style.lineWidth * 2 : style.lineWidth
  const markerColor = edge.inlineStyle?.stroke ?? style.edgeStrokeColor

  // Color-specific markers when the edge has a custom stroke from linkStyle;
  // a symbol end moved back off its node has its own (graphEdgeSymbolBackoff).
  const resource = (position: 'start' | 'end'): MarkerDescriptor => {
    const back = symbolBackoff?.[position] ?? 0
    const id = `${edgeMarkerId(edge, position, style)}${back > 0 ? `-back${Math.round(back * 100)}` : ''}`
    const marker = markerResources.find(candidate => candidate.id === id)
    if (!marker) throw new Error(`Missing marker resource "${id}"`)
    return marker
  }
  const endMarker = edge.hasArrowEnd ? resource('end') : undefined
  const startMarker = edge.hasArrowStart ? resource('start') : undefined

  // Inspection hooks: the authored classes, and data-* attributes for the
  // edge style, arrow presence and markers, the label, curve and animation.
  // Identity (data-id from an authored v11.6 edge ID, data-from/data-to) comes
  // from the connector's typed identity.

  const paint = {
    stroke: markerColor ?? 'var(--_line)',
    strokeWidth: edge.inlineStyle?.['stroke-width'] ?? String(baseStrokeWidth),
    ...(effectiveDashArray ? { strokeDasharray: effectiveDashArray } : {}),
  }

  const legacySemantics = marks.graphConnector ? undefined : connectorSemantics()
  const attributes: MarkAttributes = {
    className: ['edge', ...authoredClassNames].join(' '),
    data: {
      style: edge.style,
      'arrow-start': String(edge.hasArrowStart),
      'arrow-end': String(edge.hasArrowEnd),
      ...(edge.hasArrowStart ? { 'marker-start': edge.startMarker ?? 'arrow' } : {}),
      ...(edge.hasArrowEnd ? { 'marker-end': edge.endMarker ?? 'arrow' } : {}),
      ...(edge.label ? { label: sanitizeDisplayLines(edge.label) } : {}),
      ...(edge.curve ? { curve: edge.curve } : {}),
      ...(edge.animate ? { animate: 'true', animation: edge.animation ?? 'slow' } : {}),
    },
  }


  const geometryFields: GraphConnectorGeometryProgram = (d, points, write) => pathCommands ? visitConnectorPathGeometryFields(d, points, write) : visitConnectorPolylineGeometryFields(points, write)
  const sourceFields: GraphConnectorSourceProgram = (geometry, contours) => {
    const semantics = legacySemantics ?? connectorSemantics()
    return { id: sceneId, role: 'edge', geometry, lineStyle, paint,
      markers: { ...(startMarker ? { start: startMarker } : {}), mid: [], ...(endMarker ? { end: endMarker } : {}) },
      ...semantics, ...(contours ? { route: { ...semantics.route, contours } } : {}), attributes }
  }
  if (marks.graphConnector) {
    return source.connector(marks, reference, { ...typedSemantics!(),
      geometry: pathCommands ? { kind: 'path', commands: pathCommands } : { kind: 'polyline', points: points },
      stroke: { color: paint.stroke, width: paint.strokeWidth, ...(paint.strokeDasharray ? { dash: paint.strokeDasharray } : {}) },
      markers: { ...(startMarker ? { start: startMarker } : {}), ...(endMarker ? { end: endMarker } : {}) },
    }, sourceFields, geometryFields)
  }


  if (style.edgeBendRadius > 0 || edge.curve) {
    if (!pathProjection) throw new Error(`Missing path projection for flowchart edge "${sceneId}"`)
    return marks.connector(sourceFields(pathProjection.geometry, pathProjection.contours))
  }
  return marks.connector(sourceFields(connectorPolylineGeometry(points)))
}

export function connectorLabelSceneId(connectorSceneId: string): string {
  return connectorSceneId.startsWith('edge:')
    ? `edge-label:${connectorSceneId.slice('edge:'.length)}`
    : `${connectorSceneId}:label`
}

export function graphEdgeLabelChildIds(sceneId: string) {
  return { halo: `${sceneId}:halo`, pill: `${sceneId}:pill`, text: `${sceneId}:text` }
}
function renderGraphEdgeLabel<T, Ref>(marks: DrawingFactory<T>, source: GraphEdgeDrawingFactory<T, Ref>, reference: Ref, font: string, style: ResolvedRenderStyle, sceneId: string, connectorSceneId: string, connector: T | undefined): T {
  const edge = source.metadata(reference)
  // Use layout-computed label position when available (layout-aware, avoids collisions).
  // Fall back to geometric midpoint of the edge polyline.
  const mid = source.anchor(reference) ?? calculatePathMidpoint(source.points(reference))
  const block = source.block(reference) ?? graphTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style, 'edge')
  const label = block.text, ids = graphEdgeLabelChildIds(sceneId)
  const inner = pillRectangle(mid.x, mid.y, block)
  const outer = labelHaloRectangle(inner, labelHaloExtension(edge, style.lineWidth))
  const halo = marks.shape({
    id: ids.halo,
    role: 'chrome',
    geometry: { kind: 'rect', x: outer.x, y: outer.y, width: outer.width, height: outer.height, rx: LABEL_HALO_RADIUS, ry: LABEL_HALO_RADIUS },
    paint: { fill: 'var(--bg)', stroke: 'none' },
    attributes: { className: 'edge-label-halo' },
  })

  // Wrap in <g class="edge-label"> with reference to the edge it belongs to
  // The label's pill: the text's own band plus padding.
  const pill = marks.shape({
    id: ids.pill,
    role: 'chrome',
    geometry: { kind: 'rect', x: inner.x, y: inner.y, width: inner.width, height: inner.height, rx: 2, ry: 2 },
    paint: { fill: 'var(--bg)', stroke: 'var(--_inner-stroke)', strokeWidth: '1' },
  })
  const labelTextColor = style.edgeTextColor ?? 'var(--_text-sec)'
  const content = source.text(marks, reference, {
    id: ids.text,
    role: 'label',
    text: label, block,
    x: mid.x,
    y: mid.y,
    fontSize: style.edgeLabelFontSize,
    anchor: 'middle',
    paint: { fill: labelTextColor },
  })

  if (marks.graphEdgeLabelGroup) return marks.graphEdgeLabelGroup({ id: sceneId, connectorSceneId, connector: connector as T,
    from: edge.source, to: edge.target, label: edge.label!,
    children: [{ indent: 2, node: halo }, { indent: 2, node: pill }, { indent: 2, node: content }],
  }, graphGroupFieldProgram(sceneId, 'edge-label', { id: sceneId, role: 'edge-label', from: edge.source, to: edge.target, classNames: ['edge-label'] }))
  // Semantic wrapper: links label to its edge via data-from/data-to
  return marks.group({
    id: sceneId,
    role: 'edge-label',
    open: `<g class="edge-label" data-from="${escapeAttr(edge.source)}" data-to="${escapeAttr(edge.target)}" data-label="${escapeDisplayAttr(edge.label!)}">`,
    close: '</g>',
    children: [
      { indent: 2, node: halo },
      { indent: 2, node: pill },
      { indent: 2, node: content },
    ],
  })
}

// ============================================================================
// Node rendering
// ============================================================================

/**
 * Render a complete node: shape + label wrapped in a semantic <g> element.
 *
 * The group includes data attributes for:
 * - data-id: original Mermaid node ID (for edge matching)
 * - data-label: display label text
 * - data-shape: shape type (rectangle, diamond, circle, etc.)
 */
export type GraphNodeDrawingMetadata = Pick<PositionedNode, 'id' | 'label' | 'labelContent' | 'labelBlock' | 'shape' | 'semanticShape' | 'borders' | 'inlineStyle' | 'href' | 'floatingNoteId' | 'icon' | 'iconFallbackBlock' | 'image' | 'imageFrame'> & { readonly classNames?: readonly string[] }

export type ClassicNumericNodeShape = Exclude<NodeShape, 'service' | 'state-note'>
const CLASSIC_NUMERIC_NODE_SHAPES: ReadonlySet<string> = new Set(['rectangle', 'rounded', 'diamond', 'stadium', 'circle', 'ellipse', 'doublecircle', 'hexagon', 'cylinder', 'asymmetric', 'trapezoid', 'trapezoid-alt', 'lean-r', 'lean-l', 'subroutine', 'state-start', 'state-end', 'state-fork', 'state-join', 'state-choice', 'state-history'])
export function isClassicNumericNodeShape(value: unknown): value is ClassicNumericNodeShape {
  return typeof value === 'string' && CLASSIC_NUMERIC_NODE_SHAPES.has(value)
}
/** This source cohort has no semantic/media or partial-frame program. */
export function isClassicNumericNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders' | 'icon' | 'image' | 'imageFrame'>): boolean {
  return classicNumericBodyKind(node) && node.icon === undefined && node.image === undefined && node.imageFrame === undefined && completeRectangleBorders(node)
}
function classicNumericBodyKind(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape'>): boolean { return isClassicNumericNodeShape(node.shape) && node.semanticShape === undefined }
function completeRectangleBorders(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'borders'>): boolean { return node.shape !== 'rectangle' || node.borders === undefined || ['l', 'r', 't', 'b'].every(side => node.borders!.includes(side)) }
export function isClassicNumericNodeBody(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders'>): boolean { return classicNumericBodyKind(node) && completeRectangleBorders(node) }
/** Only source programs already yielding numeric primitives. Canonical
 * mappings come from the parser's table; no authored alias is normalized here. */
const NUMERIC_SEMANTIC_PROGRAMS: ReadonlySet<string> = new Set([
  'rect', 'rounded', 'stadium', 'cyl', 'diam', 'hex', 'lean-r', 'lean-l', 'trap-b', 'trap-t', 'circle', 'dbl-circ', 'fr-rect', 'odd',
  'bang', 'notch-rect', 'hourglass', 'bolt', 'datastore', 'h-cyl', 'lin-cyl', 'curv-trap', 'div-rect', 'tri', 'fork', 'win-pane', 'f-circ', 'lin-rect', 'sl-rect', 'fr-circ', 'notch-pent', 'flip-tri', 'st-rect', 'sm-circ', 'cross-circ', 'tag-rect',
])
export function isNumericSemanticNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders' | 'icon' | 'image' | 'imageFrame'>): boolean {
  if (node.icon !== undefined || node.image !== undefined || node.imageFrame !== undefined) return false
  return isNumericSemanticNodeBody(node)
}
export function isNumericSemanticNodeBody(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders'>): boolean {
  if (node.semanticShape !== undefined) return NUMERIC_SEMANTIC_PROGRAMS.has(node.semanticShape) && FLOWCHART_V11_SHAPES[node.semanticShape]?.geometry === node.shape
  return node.shape === 'rectangle' && node.borders !== undefined && !['l', 'r', 't', 'b'].every(side => node.borders!.includes(side))
}
export function isSemanticPathNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'icon' | 'image' | 'imageFrame'>): boolean {
  return node.icon === undefined && node.image === undefined && node.imageFrame === undefined && isSemanticPathNodeBody(node)
}
export function isSemanticPathNodeBody(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape'>): boolean {
  return isSemanticPathShape(node.semanticShape) && FLOWCHART_V11_SHAPES[node.semanticShape!]?.geometry === node.shape
}
/** Body and media are independent source programs. This delegates to the
 * existing closed body authorities; no media-free metadata copy is made. */
export function isNumericGraphNodeBody(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders'>): boolean {
  return isClassicNumericNodeBody(node) || isNumericSemanticNodeBody(node) || (node.semanticShape === 'icon' || node.semanticShape === 'image') && ['rectangle', 'rounded', 'circle'].includes(node.shape) && (node.shape !== 'rectangle' || node.borders === undefined || ['l', 'r', 't', 'b'].every(side => node.borders!.includes(side)))
}
function isSupportedGraphNodeBody(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders'>): boolean { return isNumericGraphNodeBody(node) || isSemanticPathNodeBody(node) }
/** Image media keeps the actual independently selected source body. */

export function isOrdinaryImageNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'icon' | 'image' | 'imageFrame' | 'borders'>): boolean {
  return node.icon === undefined && typeof node.image === 'string' && node.image.length > 0 && node.imageFrame !== undefined && isSupportedGraphNodeBody(node)
}
/** Original icon-before-image choice; pass the actual source reading so the
 * default adapter keeps its existing Get order and never reads ignored image. */
export function graphIconMediaSelected(icon: GraphNodeDrawingMetadata['icon']): boolean { return Boolean(icon) }
/** Current media bodies can retain either semantic spelling after successive
 * metadata declarations. The actual captured frame is never re-derived here. */
function isCurrentIconMediaNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'icon' | 'image' | 'imageFrame' | 'borders'>): boolean {
  return typeof node.icon === 'string' && graphIconMediaSelected(node.icon) && node.imageFrame !== undefined && isSupportedGraphNodeBody(node)
}
/** The unresolved icon's existing prepared-text program, including ignored
 * image metadata and the genuine frame selected by declaration order. */
export function isUnknownIconNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'icon' | 'image' | 'imageFrame' | 'borders'>): boolean {
  return isCurrentIconMediaNode(node) && !resolveMindmapIcon(node.icon!)
}
/** Same source media selection, with its actual curated artwork. */
export function isKnownIconNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'icon' | 'image' | 'imageFrame' | 'borders'>): boolean {
  return isCurrentIconMediaNode(node) && !!resolveMindmapIconArtwork(node.icon!)
}
/** Source provenance, never a coordinate-equality rule. Semantic symbol and
 * cylinder/stack bodies remain derived even when Float64 makes them coincide. */
export function numericNodeUsesSourceFrame(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape'>): boolean {
  return node.semanticShape === undefined
    ? ['rectangle', 'rounded', 'stadium', 'state-fork', 'state-join', 'subroutine'].includes(node.shape)
    : ['rect', 'rounded', 'stadium', 'fr-rect', 'div-rect', 'win-pane', 'lin-rect', 'tag-rect'].includes(node.semanticShape)
}
/** Preserve original full-frame media rectangles; explicit body programs
 * retain their existing source-frame provenance. */
export function graphNodeBodyUsesSourceFrame(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape'>): boolean {
  return node.semanticShape === 'icon' || node.semanticShape === 'image' ? node.shape === 'rectangle' || node.shape === 'rounded' : numericNodeUsesSourceFrame(node)
}
/** Actual source omission: history keeps H/H*, and named pseudostates keep
 * authored display labels, while unnamed terminals/bars/choices have none. */
export function graphNodeHasLabel(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'label'>): boolean {
  return !!node.label || !['state-start', 'state-end', 'state-fork', 'state-join', 'state-choice'].includes(node.shape)
}

/** Closed ordinary rectangle pair. Semantic/media/partial-border producers
 * still select their existing independent geometry programs. */
export function isOrdinaryRectangularNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders' | 'icon' | 'image' | 'imageFrame'>): node is Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders' | 'icon' | 'image' | 'imageFrame'> & { shape: 'rectangle' | 'rounded' } {
  return (node.shape === 'rectangle' || node.shape === 'rounded') && node.semanticShape === undefined && node.icon === undefined && node.image === undefined && node.imageFrame === undefined
    && (node.borders === undefined || ['l', 'r', 't', 'b'].every(side => node.borders!.includes(side)))
}
/** Classic decision diamond only; semantic/media programs retain their own authority. */
export function isOrdinaryDiamondNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'icon' | 'image' | 'imageFrame'>): boolean {
  return node.shape === 'diamond' && node.semanticShape === undefined && node.icon === undefined && node.image === undefined && node.imageFrame === undefined
}
/** Compatibility admission remains plain-rectangle only. */
export function isPlainRectangleNode(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'borders' | 'icon' | 'image' | 'imageFrame'>): boolean {
  return node.shape === 'rectangle' && isOrdinaryRectangularNode(node)
}
/** Field presence/order of these actual two source geometry programs. The
 * producer owns this traversal; scalar expressions and their grouping remain
 * the existing frame/vertex authority. No consumer supplies field schemas. */
function rectangleGeometryProgram(frame: Readonly<{ x: number; y: number; width: number; height: number }>, rx: number, ry: number): GraphRectangleGeometryProgram {
  return write => { write('kind', 'rect'); write('x', frame.x); write('y', frame.y); write('width', frame.width); write('height', frame.height); write('rx', rx); write('ry', ry) }
}
function diamondGeometryProgram(vertices: ReturnType<typeof diamondDrawingVertices>): GraphDiamondGeometryProgram {
  return write => { write('kind', 'polygon'); write('points', vertices) }
}
const positionedRectangleFactory = {
  frame: (node: PositionedNode) => node,
  rectangle<T>(marks: DrawingFactory<T>, _node: PositionedNode, fields: Parameters<GraphRectangleNodeFactory<T, PositionedNode>['rectangle']>[2], program: GraphRectangleGeometryProgram): T {
    const geometry = {} as Extract<Parameters<DrawingFactory<T>['shape']>[0]['geometry'], { kind: 'rect' }>
    program((key, value) => Object.defineProperty(geometry, key, { value, enumerable: true, configurable: true, writable: true }))
    return marks.shape({ id: fields.id, role: fields.role, geometry, paint: fields.paint })
  },
}
const positionedDiamondFactory = {
  frame: (node: PositionedNode) => node,
  diamond<T>(marks: DrawingFactory<T>, _node: PositionedNode, fields: Parameters<GraphDiamondNodeFactory<T, PositionedNode>['diamond']>[2], program: GraphDiamondGeometryProgram): T {
    const geometry = {} as Extract<Parameters<DrawingFactory<T>['shape']>[0]['geometry'], { kind: 'polygon' }>
    program((key, value) => Object.defineProperty(geometry, key, { value, enumerable: true, configurable: true, writable: true }))
    return marks.shape({ id: fields.id, role: fields.role, geometry, paint: fields.paint })
  },
}
const positionedNumericFactory = {
  frame: (node: PositionedNode) => node,
  outline<T>(marks: DrawingFactory<T>, _node: PositionedNode, fields: GraphNumericNodeRecipe): T { return marks.shape(fields) },
}
/** The actual child diagnostic spellings used by this source producer. */
export function plainRectangleChildIds(id: string): { shape: string; label: string } {
  return { shape: `node-shape:${id}`, label: `node-label:${id}` }
}

/** Same source paint/text/wrapper program for original frames or slab handles.
 * Metadata never acquires coordinates and the direct factory need not build a
 * discarded primitive or a PositionedNode to select its existing rectangle. */
export function renderPlainRectangleNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphRectangleNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isPlainRectangleNode(node)) throw new TypeError('Plain rectangle producer requires its closed source subset')
  return renderOrdinaryRectangularNode<T, Frame>(marks, factory, reference, node, style, colors, includeInteraction)
}

/** Actual pair paint/label/wrapper authority over either source frame kind. */
export function renderOrdinaryRectangularNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphRectangleNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isOrdinaryRectangularNode(node)) throw new TypeError('Rectangle pair producer requires its closed source subset')
  const frame = factory.frame(reference), paint = nodeShapePaint(node.inlineStyle, style), selectedPaint = shapeSurfacePaint(paint)
  if (paint.strokeDasharray !== undefined) applyShapeStrokeDash(selectedPaint, paint.strokeDasharray)
  const radii = rectangleDrawingRadii(node.inlineStyle, frame.width, frame.height, rectangleShapeRadius(node.shape, style.cornerRadius))
  const ids = plainRectangleChildIds(node.id)
  const shape = factory.rectangle(marks, reference, { id: ids.shape, role: 'node', rx: radii.rx, ry: radii.ry, paint: selectedPaint }, rectangleGeometryProgram(frame, radii.rx, radii.ry))
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction)
}

/** Same four-point source geometry without constructing a discarded Scene primitive. */
export function renderOrdinaryDiamondNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphDiamondNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isOrdinaryDiamondNode(node)) throw new TypeError('Diamond producer requires its closed source subset')
  const frame = factory.frame(reference), centre = rectangleLabelCenter(frame.x, frame.y, frame.width, frame.height)
  const paint = nodeShapePaint(node.inlineStyle, style), selectedPaint = shapeSurfacePaint(paint)
  if (paint.strokeDasharray !== undefined) applyShapeStrokeDash(selectedPaint, paint.strokeDasharray)
  const vertices = diamondDrawingVertices(centre.x, centre.y, frame.width, frame.height)
  const shape = factory.diamond(marks, reference, { id: plainRectangleChildIds(node.id).shape, role: 'node', vertices, paint: selectedPaint }, diamondGeometryProgram(vertices))
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction)
}
/** One existing numeric outline program over exact source frame fields. */
export function renderClassicNumericNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphNumericNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isClassicNumericNode(node)) throw new TypeError('Classic numeric producer requires its closed source cohort')
  const frame = factory.frame(reference)
  const fields = nodeOutlineFields({ x: frame.x, y: frame.y, width: frame.width, height: frame.height, shape: node.shape, borders: node.borders, inlineStyle: node.inlineStyle }, node.id, style)
  // These source branches explicitly draw the whole body as their first/only
  // rectangle. Cylinder's inset body is derived even if Float64 operands coincide.
  const sourceBody = numericNodeUsesSourceFrame(node) ? 'full-frame' : 'derived'
  const shape = factory.outline(marks, reference, fields, sourceBody)
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction)
}
/** The closed numeric semantic/partial-border source programs. */
export function renderNumericSemanticNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphNumericNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isNumericSemanticNode(node)) throw new TypeError('Numeric semantic producer requires its closed source cohort')
  const frame = factory.frame(reference)
  const fields = nodeOutlineFields({ x: frame.x, y: frame.y, width: frame.width, height: frame.height, shape: node.shape, semanticShape: node.semanticShape, borders: node.borders, inlineStyle: node.inlineStyle }, node.id, style)
  const shape = factory.outline(marks, reference, fields, numericNodeUsesSourceFrame(node) ? 'full-frame' : 'derived')
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction)
}
/** Complete original semantic path program on a constructor-owned frame. */
export function renderSemanticPathNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphSemanticPathNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isSemanticPathNode(node)) throw new TypeError('Semantic path producer requires its closed source cohort')
  const frame = factory.frame(reference), selected = semanticNodePathOutline({ ...frame, shape: node.shape, semanticShape: node.semanticShape, inlineStyle: node.inlineStyle, borders: node.borders }, nodeShapePaint(node.inlineStyle, style), true)
  if (!selected) throw new TypeError('Missing semantic path source program')
  const shape = factory.path(marks, reference, { id: plainRectangleChildIds(node.id).shape, role: 'node', ...selected })
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction)
}
function drawGraphNodeBody<T>(node: ShapeRoutingInput, id: string, style: ResolvedRenderStyle, paint: ReturnType<typeof nodeShapePaint>, body: (fields: GraphNumericNodeRecipe) => T, path?: (fields: Parameters<GraphSemanticPathNodeFactory<T, never>['path']>[2]) => T): T {
  if (path && isSemanticPathNodeBody(node)) {
    const selected = semanticNodePathOutline(node, paint, true)
    if (!selected) throw new TypeError('Missing source body path program')
    return path({ id: plainRectangleChildIds(id).shape, role: 'node', ...selected })
  }
  return body(nodeOutlineFields(node, id, style, paint))
}
function renderMediaNodeBody<T, Frame>(marks: DrawingFactory<T>, factory: Pick<GraphImageNodeFactory<T, Frame>, 'frame' | 'body' | 'path'>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle) {
  const frame = factory.frame(reference)
  const shape = drawGraphNodeBody({ ...frame, shape: node.shape, semanticShape: node.semanticShape, inlineStyle: node.inlineStyle, borders: node.borders }, node.id, style, nodeShapePaint(node.inlineStyle, style), fields => factory.body(marks, reference, fields, graphNodeBodyUsesSourceFrame(node) ? 'full-frame' : 'derived'), fields => factory.path(marks, reference, fields))
  return { frame, shape }
}
/** Complete image node uses the original media placement for its main label. */
export function renderOrdinaryImageNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphImageNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isOrdinaryImageNode(node) || !node.image || !node.imageFrame || !node.labelBlock) throw new TypeError('Image source requires its original frame and prepared block')
  const { frame, shape } = renderMediaNodeBody(marks, factory, reference, node, style)
  const placement = flowchartImagePlacement(frame, node.imageFrame, node.labelBlock), centre = { x: frame.x + frame.width / 2, y: placement.labelCenterY }, image = node.image, imageFrame = node.imageFrame, block = node.labelBlock
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction, centre, ink => drawImagePlaceholder(marks, node.id, image, imageFrame, block, frame, ink, (recipe, source) => factory.placeholder(marks, reference, recipe, source)))
}
/** Same source body/media/main-label program with the genuine fallback block. */
export function renderUnknownIconNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphIconFallbackNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isUnknownIconNode(node) || !node.imageFrame || !node.labelBlock || !node.iconFallbackBlock) throw new TypeError('Unknown icon source requires its original frame and prepared blocks')
  const { frame, shape } = renderMediaNodeBody(marks, factory, reference, node, style)
  const area = flowchartImagePlacement(frame, node.imageFrame, node.labelBlock), size = Math.min(area.image.width, area.image.height)
  const cx = area.image.x + area.image.width / 2, y = area.image.y + (area.image.height - size) / 2
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction, { x: frame.x + frame.width / 2, y: area.labelCenterY }, ink => factory.fallback(marks, reference, iconFallbackFields(node, cx, y, size, true, ink)))
}
/** Original body/media/main-label program with source-owned glyph events. */
export function renderKnownIconNode<T, Frame>(marks: DrawingFactory<T>, factory: GraphKnownIconNodeFactory<T, Frame>, reference: Frame, node: GraphNodeDrawingMetadata, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (!isKnownIconNode(node) || !node.icon || !node.imageFrame || !node.labelBlock) throw new TypeError('Known icon source requires its original frame and prepared block')
  const selected = resolveMindmapIconArtwork(node.icon)
  if (!selected) throw new TypeError('Missing curated icon source program')
  const { frame, shape } = renderMediaNodeBody(marks, factory, reference, node, style)
  const area = flowchartImagePlacement(frame, node.imageFrame, node.labelBlock), size = Math.min(area.image.width, area.image.height)
  const cx = area.image.x + area.image.width / 2, y = area.image.y + (area.image.height - size) / 2
  return renderFrameNodeLabel(marks, node, frame, shape, style, colors, includeInteraction, { x: frame.x + frame.width / 2, y: area.labelCenterY }, ink => drawFlowchartIcon(marks, node, cx, y, size, ink, selected.glyph, (recipe, source, group) => factory.artwork(marks, reference, recipe, source, group), selected.programs))
}
function iconFallbackFields(node: Pick<GraphNodeDrawingMetadata, 'id' | 'icon' | 'iconFallbackBlock'>, cx: number, y: number, size: number, hasArea: boolean, ink: string): Parameters<DrawingFactory<never>['text']>[0] {
  const token = iconFallbackToken(node.icon!)
  return { id: `node:${node.id}:icon`, role: 'icon', owner: { id: node.id, role: 'node' }, text: token,
    block: node.iconFallbackBlock,
    // The token's line is centred in the area (its baseline 0.35em below).
    x: cx, y: hasArea ? y + size / 2 + 10 * 0.35 : y + size / 2, fontSize: 10, anchor: 'middle', paint: { fill: ink }, baselineShift: 0,
    attributes: { className: 'flowchart-icon-fallback', data: { icon: node.icon! } } }
}
function renderFrameNodeLabel<T>(marks: DrawingFactory<T>, node: GraphNodeDrawingMetadata, frame: Readonly<{ x: number; y: number; width: number; height: number }>, shape: T, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean, labelCentre?: Readonly<{ x: number; y: number }>, media?: (ink: string) => T): T {
  const ink = nodeTextInk(node, style, colors)
  let label: T | null = null
  if (graphNodeHasLabel(node)) {
    const block = node.labelBlock ?? graphTextBlock(resolveLabelContent(node.label, node.labelContent), style, 'node')
    const centre = labelCentre ?? (node.semanticShape === undefined ? rectangleLabelCenter(frame.x, frame.y, frame.width, frame.height) : shapeLabelCenter({ ...frame, semanticShape: node.semanticShape }, block))
    label = marks.text({ id: plainRectangleChildIds(node.id).label, role: 'label', text: block.text, block, x: centre.x, y: centre.y, fontSize: style.nodeLabelFontSize, anchor: 'middle', paint: { fill: ink } })
  }
  return renderNodeGroup(marks, node, frame, shape, label, ink, style, includeInteraction, undefined, media ? () => media(ink) : undefined)
}

export function renderNode<T>(marks: DrawingFactory<T>, node: PositionedNode, font: string, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  if (isOrdinaryRectangularNode(node)) return renderOrdinaryRectangularNode<T, PositionedNode>(marks, positionedRectangleFactory, node, node, style, colors, includeInteraction)
  if (isOrdinaryDiamondNode(node)) return renderOrdinaryDiamondNode<T, PositionedNode>(marks, positionedDiamondFactory, node, node, style, colors, includeInteraction)
  if (isClassicNumericNode(node)) return renderClassicNumericNode<T, PositionedNode>(marks, positionedNumericFactory, node, node, style, colors, includeInteraction)
  if (isNumericSemanticNode(node)) return renderNumericSemanticNode<T, PositionedNode>(marks, positionedNumericFactory, node, node, style, colors, includeInteraction)
  const shape = renderNodeShape(marks, node, style)
  const ink = nodeTextInk(node, style, colors)
  const label = renderNodeLabel(marks, node, font, style, ink)
  return renderNodeGroup(marks, node, node, shape, label, ink, style, includeInteraction, node)
}
function renderNodeGroup<T>(marks: DrawingFactory<T>, node: GraphNodeDrawingMetadata, frame: Readonly<{ x: number; y: number; width: number; height: number }>, shape: T, label: T | null, ink: string, style: ResolvedRenderStyle, includeInteraction: boolean, mediaNode?: PositionedNode, mediaSource?: () => T): T {
  // Combine shape and label inside a semantic group
  // This enables reliable node identification without heuristics
  // #81: append user-assigned Mermaid class names so external stylesheets can
  // target semantic node classes (e.g. `.hot { ... }`). Sanitize to valid CSS
  // identifier chars; structural `node` class always comes first.
  const userClasses = (node.classNames ?? [])
    .map(c => c.replace(/[^A-Za-z0-9_-]/g, ''))
    .filter(Boolean)
  const classAttr = ['node', ...(node.shape === 'state-note' ? ['state-note'] : []), ...userClasses].join(' ')
  const channels: SemanticChannels | undefined =
    node.shape === 'state-start' ? { status: 'start' } :
    node.shape === 'state-end' ? { status: 'end' } :
    undefined

  const children: Array<{ node: T; indent: number }> = [{ indent: 2, node: shape }]
  const media = mediaSource ? mediaSource() : mediaNode ? renderFlowchartMedia(marks, mediaNode, ink, style) : null
  if (media) children.push({ indent: 2, node: media })
  if (label) {
    children.push({ indent: 2, node: label })
  }
  const semantic = node.semanticShape || undefined
  const href = includeInteraction && node.href ? node.href : undefined
  const floatingNoteId = node.floatingNoteId
  if (marks.graphNodeGroup) {
    const recipe: GraphNodeGroupRecipe<T> = {
      id: `node:${node.id}`, publicId: node.id, role: node.shape === 'state-note' ? 'note' : 'node',
      className: classAttr, label: node.label, shape: node.shape,
      ...(semantic ? { semanticShape: semantic } : {}), ...(href ? { href } : {}),
      ...(floatingNoteId !== undefined ? { floatingNoteId } : {}), children, channels,
      ...(label && node.label.trim() ? { labelChild: label, frameChild: shape, labelObligation: { id: node.id, frame: 'node', available: { x: frame.x, y: frame.y, width: frame.width, height: frame.height } } } : {}),
    }
    return marks.graphNodeGroup(recipe, graphGroupFieldProgram(recipe.id, recipe.role, { id: recipe.publicId, role: recipe.role, classNames: classAttr.split(' ') }, channels))
  }
  // data-semantic-shape names the Mermaid v11 `@{ shape }` id when the drawn
  // geometry is a mapping of it, so agents can explain the semantic shape
  // even when the geometry is approximate (repo #44).
  const semanticShape = semantic ? ` data-semantic-shape="${escapeAttr(semantic)}"` : ''
  const interaction = href ? ` data-href="${escapeAttr(href)}" role="link" tabindex="0"` : ''
  const floatingNote = floatingNoteId === undefined ? '' : ` data-floating-note-id="${escapeAttr(floatingNoteId)}"`
  return marks.group({
    id: `node:${node.id}`,
    role: node.shape === 'state-note' ? 'note' : 'node',
    open: `<g class="${classAttr}" data-id="${escapeAttr(node.id)}" data-label="${escapeDisplayAttr(node.label)}" data-shape="${node.shape}"${semanticShape}${interaction}${floatingNote}>`,
    close: '</g>',
    children,
    channels,
  })
}

function renderFlowchartMedia<T>(marks: DrawingFactory<T>, node: PositionedNode, ink: string, style: ResolvedRenderStyle): T | null {
  // An icon fills the square area its node reserved beside the label; a node
  // built without that area keeps the small icon at its top edge.
  const area = node.icon && node.imageFrame
    ? flowchartImagePlacement(node, node.imageFrame, node.labelBlock ?? graphTextBlock(resolveLabelContent(node.label, node.labelContent), style, 'node')).image
    : undefined
  const size = area ? Math.min(area.width, area.height) : Math.min(28, node.height * 0.4)
  const cx = area ? area.x + area.width / 2 : node.x + node.width / 2
  const y = area ? area.y + (area.height - size) / 2 : node.y + 6
  if (graphIconMediaSelected(node.icon)) {
    const glyph = resolveMindmapIcon(node.icon!)
    if (glyph) {
      return drawFlowchartIcon(marks, node, cx, y, size, ink, glyph)
    }
    return marks.text(iconFallbackFields(node, cx, y, size, Boolean(area), ink))
  }
  if (node.image && node.imageFrame) {
    const block = node.labelBlock ?? graphTextBlock(resolveLabelContent(node.label, node.labelContent), style, 'node')
    return drawImagePlaceholder(marks, node.id, node.image, node.imageFrame, block, node, ink)
  }
  return null
}

/** Shared exact icon scalars before selecting literal or numeric artwork. */
function drawFlowchartIcon<T>(marks: DrawingFactory<T>, node: Pick<GraphNodeDrawingMetadata, 'id' | 'icon'>, cx: number, y: number, size: number, ink: string, glyph: MindmapIconGlyph, typed?: (recipe: GraphKnownIconArtworkRecipe, source: GraphKnownIconArtworkProgram, group: GraphGroupFieldProgram) => T, programs?: GraphKnownIconArtworkRecipe['programs']): T {
  const scale = size / 24
  const id = `node:${node.id}:icon`
  if (typed && programs) {
    const transform = Object.freeze({ kind: 'matrix' as const, a: scale, b: 0, c: 0, d: scale, e: cx - size / 2, f: y }), owner = Object.freeze({ id: node.id, role: 'node' as const }), paint = Object.freeze({ fill: ink, stroke: ink, strokeWidth: '0.8' })
    const source: GraphKnownIconArtworkProgram = (factory, open, close) => drawPathArtworkProgram(factory, { id, paths: programs, open, transform, owner, paint }, close)
    return typed({ id, icon: node.icon!, programs, children: programs.map((_program, index) => ({ id: semanticChildId(id, 'path', index), role: 'icon' })), x: cx - size / 2, y, scale, size, ink }, source, graphGroupFieldProgram(id, 'icon', { id, role: 'icon', classNames: ['flowchart-icon'] }, undefined, owner, '', transform))
  }
  return marks.pathArtwork({ id, paths: glyph.paths,
    owner: { id: node.id, role: 'node' },
    open: `<g class="flowchart-icon" data-icon="${escapeAttr(node.icon!)}" transform="translate(${cx - size / 2} ${y}) scale(${scale})">`,
    transform: { kind: 'matrix', a: scale, b: 0, c: 0, d: scale, e: cx - size / 2, f: y },
    paint: { fill: ink, stroke: ink, strokeWidth: '0.8' },
  })
}

/** One producer for the existing placeholder's scalars, child order and
 * metadata. The selected typed branch constructs no legacy d/open strings. */
function drawImagePlaceholder<T>(marks: DrawingFactory<T>, id: string, source: string, imageFrame: NonNullable<GraphNodeDrawingMetadata['imageFrame']>, block: PixelTextBlock, frame: Readonly<{ x: number; y: number; width: number; height: number }>, ink: string, typed?: (recipe: GraphImagePlaceholderRecipe, source: GraphImagePlaceholderSourceProgram) => T): T {
  const { image: area } = flowchartImagePlacement(frame, imageFrame, block)
  const glyph = Math.min(area.width, area.height) * 0.6
  const left = area.x + (area.width - glyph) / 2, top = area.y + (area.height - glyph * 0.72) / 2
  const x0 = left + glyph * .08, y0 = top + glyph * .62, x1 = left + glyph * .36, y1 = top + glyph * .34, x2 = left + glyph * .52, y2 = top + glyph * .48, x3 = left + glyph * .7, y3 = top + glyph * .3, x4 = left + glyph * .92
  const sunX = left + glyph * .72, sunY = top + glyph * .14, sunRadius = glyph * .07
  const children = [{ id: `node:${id}:image:frame`, role: 'icon' }, { id: `node:${id}:image:sun`, role: 'icon' }, { id: `node:${id}:image:landscape`, role: 'icon' }] as const
  const owner = { id, role: 'node' as const }, imageId = `node:${id}:image`, imageClass = 'flowchart-image-placeholder'
  const framePaint = { fill: 'none', stroke: ink, strokeWidth: '1', strokeDasharray: '4 3' }, paint = { fill: 'none', stroke: ink, strokeWidth: '1.2' }
  const child = (identity: typeof children[number], paint: MarkPaint): GraphImageChildFields => geometry => ({ id: identity.id, role: identity.role, owner, geometry, paint })
  const frameFields = child(children[0], framePaint), sunFields = child(children[1], paint), landscapeFields = child(children[2], paint)
  const frameGeometry = (write: MarkFieldWrite): void => { write('kind', 'rect'); write('x', area.x); write('y', area.y); write('width', area.width); write('height', area.height); write('rx', 2) }
  const sunGeometry = (write: MarkFieldWrite): void => { write('kind', 'circle'); write('cx', sunX); write('cy', sunY); write('r', sunRadius) }
  if (typed) return typed({ id: imageId, children, source, imageFrame, frame: area, sun: { cx: sunX, cy: sunY, r: sunRadius }, landscape: [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }, { x: x4, y: y0 }], ink }, {
    frameGeometry, sunGeometry, landscapeGeometry: visitPathGeometryFields,
    children: [frameFields, sunFields, landscapeFields],
    group: graphGroupFieldProgram(imageId, 'icon', { id: imageId, role: 'icon', classNames: [imageClass] }, undefined, owner, ''),
  })
  // Materialize only the required original geometry, from the same field
  // programs the selected direct consumer visits. No Scene is made here.
  const geometry = <G extends Geometry>(program: (write: MarkFieldWrite) => void): G => {
    const value = {} as G
    program((key, field) => Object.defineProperty(value, key, { value: field, enumerable: true, configurable: true, writable: true }))
    return value
  }
  const d = collectNodePathLiteral(write => imageLandscapePathLiteral(write, String, x0, y0, x1, y1, x2, y2, x3, y3, x4, y0))
  return marks.group({ id: imageId, role: 'icon', owner,
    open: `<g class="${imageClass}" data-image-src="${escapeAttr(source)}" data-image-width="${imageFrame.width}" data-image-height="${imageFrame.height}" data-image-pos="${imageFrame.pos}" data-image-constraint="${imageFrame.constraint}">`, close: '</g>', join: '',
    children: [
      { indent: 0, node: marks.shape(frameFields(geometry<Extract<Geometry, { kind: 'rect' }>>(frameGeometry))) },
      { indent: 0, node: marks.shape(sunFields(geometry<Extract<Geometry, { kind: 'circle' }>>(sunGeometry))) },
      { indent: 0, node: marks.shape(landscapeFields(pathGeometry(d))) },
    ],
  })
}

function nodeShapePaint(inlineStyle: PositionedNode['inlineStyle'], style: ResolvedRenderStyle) {
  // Resolve fill and stroke — inline styles (from mermaid `style` directives)
  // override the CSS variable defaults. When no inline style is present, the
  // CSS variable handles theming automatically via color-mix() derivation.
  const fill = inlineStyle?.fill ?? style.nodeFillColor ?? 'var(--_node-fill)'
  const stroke = inlineStyle?.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)'
  const strokeWidth = inlineStyle?.['stroke-width'] ?? String(style.nodeLineWidth)
  return { fill, stroke, strokeWidth, strokeDasharray: authoredStrokeDasharray(inlineStyle?.['stroke-dasharray']) ?? undefined }
}

function renderNodeShape<T>(marks: DrawingFactory<T>, node: PositionedNode, style: ResolvedRenderStyle): T {
  const paint = nodeShapePaint(node.inlineStyle, style)
  if (marks.graphDocumentNodePath && node.semanticShape === 'doc') {
    const selected = documentNodeOutline(node, paint, true)
    return marks.graphDocumentNodePath({ id: `node-shape:${node.id}`, role: 'node', geometry: selected.geometry, paint: selected.paint })
  }
  return drawGraphNodeBody(node, node.id, style, paint, fields => marks.shape(fields))
}
function nodeOutlineFields(node: ShapeRoutingInput, id: string, style: ResolvedRenderStyle, paint = nodeShapePaint(node.inlineStyle, style)): GraphNumericNodeRecipe {
  const piece = shapeOutline(node, paint, style.cornerRadius)
  return { id: `node-shape:${id}`, role: node.shape === 'state-note' ? 'note' : 'node', geometry: piece.geometry, paint: piece.paint,
    ...(piece.childPaints ? { childPaints: piece.childPaints } : {}), ...(piece.solid ? { solidFill: true } : {}),
  }
}

// ============================================================================
// Node label rendering
// ============================================================================

/** The ink for a node's label and media: the author's color, black or white
 * on the author's fill, the Style's text color, or else the theme tone inked
 * for the node fill it sits on (a shape that paints no fill, or a symbol whose
 * label sits beside it, leaves its label on the page). */
function nodeTextInk(node: Pick<GraphNodeDrawingMetadata, 'shape' | 'semanticShape' | 'inlineStyle'>, style: ResolvedRenderStyle, colors: DiagramColors): string {
  const onNode = style.nodeTextColor ?? (node.inlineStyle?.fill || !paintsNodeFill(node) || labelOutsideShape(node)
    ? 'var(--_text)'
    : toneOnFill('var(--_text)', style.nodeFillColor ?? 'var(--_node-fill)', colors))
  return resolveInlineNodeTextColor(node.inlineStyle, onNode)
}

function renderNodeLabel<T>(marks: DrawingFactory<T>, node: PositionedNode, font: string, style: ResolvedRenderStyle, rawTextColor: string): T | null {
  if (!graphNodeHasLabel(node)) return null

  const block = node.labelBlock ?? graphTextBlock(resolveLabelContent(node.label, node.labelContent), style, 'node')
  const label = block.text
  const { x: cx, y: cy } = (node.image || node.icon) && node.imageFrame
    ? { x: node.x + node.width / 2, y: flowchartImagePlacement(node, node.imageFrame, block).labelCenterY }
    : shapeLabelCenter(node, block)

  return marks.text({
    id: `node-label:${node.id}`,
    role: 'label',
    text: label, block,
    x: cx,
    y: cy,
    fontSize: style.nodeLabelFontSize,
    anchor: 'middle',
    paint: { fill: rawTextColor },
  })
}

// ============================================================================
// Utilities
// ============================================================================

/**
 * Escape a string for use as an XML/HTML attribute value.
 * Escapes quotes and ampersands to prevent attribute injection.
 */

export const lowerGraphScene = sceneLowering<PositionedGraph>(lowerGraphDrawing)
export { nodeShapePaint as graphNodeShapePaint, nodeTextInk as graphNodeTextInk }
