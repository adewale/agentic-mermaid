import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { isImmutableDisplayTextPart, type LabelContent } from '../../shared/display-text.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import { graphDrawingAppearance, drawGraphDocumentHeader, drawGraphMarkerDefinitions, graphConnectorResourcesFromSource, drawGraphConnectorsFromSource, drawGraphEdgeLabelsFromSource, graphEdgeOccurrences, graphNodeShapePaint, graphNodeTextInk, isOrdinaryRectangularNode, isOrdinaryDiamondNode, isClassicNumericNodeShape, isClassicNumericNode, renderClassicNumericNode, renderOrdinaryRectangularNode, renderOrdinaryDiamondNode, type GraphNodeDrawingMetadata } from '../../renderer.ts'
import { diagramTitleFields } from '../../styles.ts'
import type { DrawingFactory, DrawingDocument, GraphRectangleNodeFactory, GraphDiamondNodeFactory, GraphNumericNodeFactory, GraphEdgeDrawingFactory, GraphEdgeDrawingMetadata } from '../../scene/drawing.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { isSafeActionHref } from '../../output-security.ts'
import { isImmutablePixelTextPart, isRetainedPixelText } from '../../shared/prepared-text.ts'
import { safeCssFontFamily } from '../../shared/css-font.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import { readRouteLayoutInputs, type RouteStorage } from '../graph/route/model.ts'
import type { RouteTitle } from '../graph/route/title.ts'
import { slabUsesIdentityTable } from '../core/slab.ts'
import { captureLeafPaint } from './leaves.ts'

export interface RouteRectangleDrawing {
  readonly state: RouteStorage
  readonly canvas: number
  readonly request: ResolvedRenderRequest
  readonly title?: RouteTitle
  readonly nodes: readonly Readonly<{ owner: number; box: number; metadata: GraphNodeDrawingMetadata }>[]
  readonly edges: readonly Readonly<{ reference: number; owner: number; metadata: GraphEdgeDrawingMetadata }>[]
  readonly occurrences: readonly ReturnType<typeof graphEdgeOccurrences<number>>[number][]
  readonly appearance: ReturnType<typeof graphDrawingAppearance>
  readonly colors: ResolvedRenderRequest['appearance']['colors']
  /** Recheck concrete source facts after a host measurement callback. */
  readonly verify: () => void
}
function refused(): never { throw new TypeError('Direct graph writer supports only empty or flat classic numeric nodes and a projected title') }
/** Data reads cannot execute an authored metadata accessor. These are only
 * the concrete source fields consumed by this closed paint producer. */
function dataField(value: object, key: string): Readonly<{ owner?: object; present: boolean; value: unknown }> {
  const seen = new Set<object>()
  for (let owner: object | null = value; owner !== null; owner = Object.getPrototypeOf(owner)) {
    if (seen.has(owner)) refused()
    seen.add(owner)
    const field = Object.getOwnPropertyDescriptor(owner, key)
    if (field) { if (!('value' in field)) refused(); return { owner, present: true, value: field.value } }
  }
  return { present: false, value: undefined }
}
function string(value: unknown): string {
  if (typeof value !== 'string' || xmlCarriableText(value) !== value) refused()
  return value
}
function optionalString(value: unknown): string | undefined { return value === undefined ? undefined : string(value) }

/** Validate the entire admitted roster before any drawing identities or paint
 * rows are written. The original authentic state alone supplies slab/table.
 * Supplied request authenticity does not attest prior measurement pairing. */
export function prepareRouteRectangleDrawing(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RouteRectangleDrawing {
  const inputs = readRouteLayoutInputs(state), plan = resolvedRenderExecutionPlanOf(request)
  if ((plan.family.id !== 'flowchart' && plan.family.id !== 'state') || request.output !== 'svg' || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) refused()
  if (request.source.originalText !== state.placement.identities.source || !slabUsesIdentityTable(state.geometry, state.placement.identities) || inputs.geometry.identity !== state.geometry.identity) refused()
  if (state.groups.length || state.groupRoots.length || state.graph.subgraphs.length || state.notes.length || state.graph.stateNotes?.length || state.nodes.length !== state.graph.nodes.size) refused()
  const root = state.placement.nodes[state.placement.root], boxes = state.geometry.boxes
  if (!root || canvas === root.box || boxes.owner[canvas] !== root.owner || boxes.role[canvas] !== 'region') refused()
  for (let at = 0; at < boxes.owner.length; at++) if (at !== root.box && at !== canvas && boxes.owner[at] === root.owner && boxes.role[at] === 'region') refused()
  const context = effectiveFamilyLayoutContext(request), colors = request.appearance.colors, appearance = graphDrawingAppearance({ colors, resolved: context })
  for (const key of Object.keys(appearance.style) as Array<keyof typeof appearance.style>) if (!Object.is(appearance.style[key], state.setup.style[key])) refused()
  if (context.renderOptions.padding !== undefined && context.renderOptions.padding !== state.setup.layoutPadding) refused()
  const sourceTitle = frontmatterTitle(request.source.frontmatter)
  if (sourceTitle !== undefined && (appearance.style.groupFont && safeCssFontFamily(appearance.style.groupFont) === undefined || appearance.style.groupTextColor !== undefined && safeCssPaint(appearance.style.groupTextColor) === undefined)) refused()
  const priorTitle = state.placement.identities.find('diagram-title', 'title')
  if (priorTitle !== undefined) for (let at = 0; at < state.geometry.points.owner.length; at++) if (state.geometry.points.active[at] && state.geometry.points.owner[at] === priorTitle && state.geometry.points.role[at] === 'text-anchor') throw new TypeError('Direct graph writer requires an untitled final canvas')
  const guards: Array<() => void> = []
  const capture = (value: object, key: string): unknown => { const expected = dataField(value, key); guards.push(() => { const actual = dataField(value, key); if (actual.owner !== expected.owner || actual.present !== expected.present || !Object.is(actual.value, expected.value)) refused() }); return expected.value }
  const sourceCount = state.nodes.length, edgeCount = state.edges.length, sourceEdgeCount = state.graph.edges.length
  const ids = new Set<string>(), frames = new Set<number>()
  const nodes = state.nodes.map(row => {
    const source = capture(row, 'source')
    if (!source || typeof source !== 'object') refused()
    const id = string(capture(source, 'id')), label = string(capture(source, 'label')), shape = capture(source, 'shape')
    const semanticShape = optionalString(capture(source, 'semanticShape')), borders = optionalString(capture(source, 'borders'))
    if (!isClassicNumericNodeShape(shape) || plan.family.id === 'flowchart' && shape.startsWith('state-') || plan.family.id === 'state' && shape !== 'rectangle' && shape !== 'rounded' && !shape.startsWith('state-') || semanticShape !== undefined || capture(source, 'icon') !== undefined || capture(source, 'image') !== undefined || capture(source, 'imageFrame') !== undefined) refused()
    if (ids.has(id) || frames.has(row.box) || boxes.owner[row.box] !== row.owner || boxes.role[row.box] !== 'node' || state.placement.identities.entries[row.owner]?.id !== id || state.placement.identities.entries[row.owner]?.role !== 'node') refused()
    ids.add(id); frames.add(row.box)
    const rawStyle = capture(row, 'inlineStyle')
    if (rawStyle !== undefined && (!rawStyle || typeof rawStyle !== 'object')) refused()
    const inlineStyle = rawStyle ? Object.freeze(Object.fromEntries(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'color', 'rx', 'ry'].flatMap(key => { const value = optionalString(capture(rawStyle, key)); return value === undefined ? [] : [[key, value]] }))) : undefined
    const rawClasses = capture(row, 'classNames')
    if (rawClasses !== undefined && !Array.isArray(rawClasses)) refused()
    const classNames = rawClasses ? Object.freeze(Array.from({ length: Number(capture(rawClasses, 'length')) }, (_, at) => string(capture(rawClasses, String(at))))) : undefined
    const href = optionalString(capture(source, 'href')), floatingNoteId = optionalString(capture(source, 'floatingNoteId'))
    if (href && context.renderOptions.security !== 'strict' && !isSafeActionHref(href)) refused()
    const block = row.labelBlock
    if (!isRetainedPixelText(block) || !isImmutablePixelTextPart(block) || block.fontSize !== appearance.style.nodeLabelFontSize || block.fontFamily && safeCssFontFamily(block.fontFamily) === undefined) refused()
    if (!Number.isFinite(boxes.x[row.box]! + boxes.width[row.box]! / 2) || !Number.isFinite(boxes.y[row.box]! + boxes.height[row.box]! / 2)) refused()
    const metadata: GraphNodeDrawingMetadata = Object.freeze({ id, label, shape, ...(borders !== undefined ? { borders } : {}), labelBlock: block, ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(href ? { href } : {}), ...(floatingNoteId !== undefined ? { floatingNoteId } : {}) })
    if (!isClassicNumericNode(metadata)) refused()
    captureLeafPaint(graphNodeShapePaint(inlineStyle, appearance.style))
    if (safeCssPaint(graphNodeTextInk(metadata, appearance.style, colors)) === undefined) refused()
    return Object.freeze({ owner: row.owner, box: row.box, metadata })
  })
  const edges = state.edges.map((row, reference) => {
    const declared = state.placement.identities.entries[row.owner]
    if (!declared || declared.role !== 'edge' || declared.from !== row.from || declared.to !== row.to) refused()
    const presentation = row.presentation
    const id = optionalString(capture(presentation, 'id')), source = string(capture(presentation, 'source')), target = string(capture(presentation, 'target'))
    const label = optionalString(capture(presentation, 'label')), curve = optionalString(capture(presentation, 'curve')), animation = optionalString(capture(presentation, 'animation'))
    if (animation !== undefined && animation !== 'fast' && animation !== 'slow') refused()
    const style = capture(presentation, 'style'), hasArrowStart = capture(presentation, 'hasArrowStart'), hasArrowEnd = capture(presentation, 'hasArrowEnd'), animate = capture(presentation, 'animate')
    if (style !== 'solid' && style !== 'dotted' && style !== 'thick' && style !== 'invisible') refused()
    if (typeof hasArrowStart !== 'boolean' || typeof hasArrowEnd !== 'boolean' || animate !== undefined && typeof animate !== 'boolean') refused()
    const startMarker = capture(presentation, 'startMarker'), endMarker = capture(presentation, 'endMarker')
    if (startMarker !== undefined && startMarker !== 'arrow' && startMarker !== 'circle' && startMarker !== 'cross') refused()
    if (endMarker !== undefined && endMarker !== 'arrow' && endMarker !== 'circle' && endMarker !== 'cross') refused()
    if (state.placement.identities.entries[row.from]?.id !== source || state.placement.identities.entries[row.to]?.id !== target || !nodes.some(node => node.owner === row.from) || !nodes.some(node => node.owner === row.to)) refused()
    const rawStyle = capture(presentation, 'inlineStyle')
    if (rawStyle !== undefined && (!rawStyle || typeof rawStyle !== 'object')) refused()
    const inlineStyle = rawStyle ? Object.freeze(Object.fromEntries(['stroke', 'stroke-width'].flatMap(key => { const value = optionalString(capture(rawStyle, key)); return value === undefined ? [] : [[key, value]] }))) : undefined
    const classes = capture(presentation, 'classNames')
    if (classes !== undefined && !Array.isArray(classes)) refused()
    const classNames = classes ? Object.freeze(Array.from({ length: Number(capture(classes, 'length')) }, (_, at) => string(capture(classes, String(at))))) : undefined
    capture(presentation, 'labelContent')
    const content = presentation.labelContent
    let labelContent: LabelContent | undefined
    if (content !== undefined) {
      if (!content || typeof content !== 'object') refused()
      string(capture(content, 'value')); optionalString(capture(content, 'authored')); capture(content, 'prepared')
      const prepared = content.prepared
      if (!prepared || typeof prepared !== 'object' || !isImmutableDisplayTextPart(prepared) || typeof prepared.source !== 'string' || !['literal', 'formatted'].includes(prepared.display) || !Array.isArray(prepared.lines) || !Array.isArray(prepared.lineStarts)) refused()
      labelContent = content
    }
    const metadata: GraphEdgeDrawingMetadata = Object.freeze({ id, source, target, label, style, hasArrowStart, hasArrowEnd, startMarker, endMarker, curve, animate, animation, ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(labelContent ? { labelContent } : {}) })
    if (metadata.inlineStyle?.stroke && safeCssPaint(metadata.inlineStyle.stroke) === undefined) refused()
    if (metadata.style !== 'invisible') {
      const width = metadata.inlineStyle?.['stroke-width'] ?? String(metadata.style === 'thick' ? appearance.style.lineWidth * 2 : appearance.style.lineWidth)
      if (safeCssPaint(metadata.inlineStyle?.stroke ?? appearance.style.edgeStrokeColor ?? 'var(--_line)') === undefined || cssPixelLength(width) === undefined || cssPixelLength(width)! < 0) refused()
    }
    if (metadata.label && safeCssPaint(appearance.style.edgeTextColor ?? 'var(--_text-sec)') === undefined) refused()
    if (metadata.label && (!row.labelBlock || !isRetainedPixelText(row.labelBlock) || !isImmutablePixelTextPart(row.labelBlock) || row.labelBlock.fontSize !== appearance.style.edgeLabelFontSize)) refused()
    const block = row.labelBlock
    guards.push(() => {
      const current = state.edges[reference]
      if (!current || current.owner !== row.owner || current.from !== row.from || current.to !== row.to || current.sourceIndex !== row.sourceIndex || current.presentation !== presentation || current.labelBlock !== block || state.geometry.paths.owner[current.path] !== row.owner) refused()
      const start = state.geometry.paths.pointStart[current.path]!, count = state.geometry.paths.pointCount[current.path]!
      for (let at = start; at < start + count; at++) if (state.geometry.points.active[at] !== 1 || state.geometry.points.owner[at] !== row.owner || state.geometry.points.role[at] !== 'route') refused()
      if (current.label !== undefined && (state.geometry.points.active[current.label] !== 1 || state.geometry.points.owner[current.label] !== row.owner || state.geometry.points.role[current.label] !== 'text-anchor')) refused()
    })
    return Object.freeze({ reference, owner: row.owner, metadata })
  })
  const occurrences = graphEdgeOccurrences(edges.map(edge => edge.reference), reference => edges[reference]!.metadata, reference => state.geometry.paths.pointCount[state.edges[reference]!.path]!, new Set(nodes.map(node => node.metadata.id)))
  const nodeOwners = new Set(nodes.map(node => node.owner))
  for (let at = 0; at < state.geometry.points.owner.length; at++) if (state.geometry.points.active[at] && state.geometry.points.role[at] === 'text-anchor' && nodeOwners.has(state.geometry.points.owner[at]!)) throw new TypeError('Direct graph paint was already recorded; roll back that phase before retrying')
  const verify = (): void => {
    readRouteLayoutInputs(state)
    if (state.nodes.length !== sourceCount || state.graph.nodes.size !== sourceCount || state.edges.length !== edgeCount || state.graph.edges.length !== sourceEdgeCount || state.groups.length || state.groupRoots.length || state.graph.subgraphs.length || state.notes.length || state.graph.stateNotes?.length || frontmatterTitle(request.source.frontmatter) !== sourceTitle) refused()
    for (const node of nodes) if (boxes.owner[node.box] !== node.owner || boxes.role[node.box] !== 'node' || state.placement.identities.entries[node.owner]?.id !== node.metadata.id || state.placement.identities.entries[node.owner]?.role !== 'node') refused()
    for (const guard of guards) guard()
  }
  verify()
  return Object.freeze({ state, canvas, request, nodes: Object.freeze(nodes), edges: Object.freeze(edges), occurrences: Object.freeze(occurrences), appearance, colors, verify })
}

/** One genuine source program over numeric frame references. No legacy graph
 * or node is materialized, and all prepared blocks retain their exact identity. */
export function lowerRouteRectangleDrawing<T>(marks: DrawingFactory<T>, rectangles: GraphRectangleNodeFactory<T, number>, diamonds: GraphDiamondNodeFactory<T, number>, numerics: GraphNumericNodeFactory<T, number>, edges: GraphEdgeDrawingFactory<T, number>, boundTitle: (title: RouteTitle, fields: Parameters<DrawingFactory<T>['text']>[0]) => T, input: RouteRectangleDrawing): DrawingDocument<T> {
  const { state, canvas, appearance, colors } = input, { style, font, transparent } = appearance
  input.verify()
  const width = state.geometry.boxes.width[canvas]!, height = state.geometry.boxes.height[canvas]!
  const references = input.edges.map(edge => edge.reference), nodesById = new Map(input.nodes.map(node => [node.metadata.id, node]))
  const resources = graphConnectorResourcesFromSource(references, edges, id => {
    const node = nodesById.get(id)
    if (!node) return undefined
    const boxes = state.geometry.boxes, at = node.box
    // Authenticated source columns, including producer-owned corners. A
    // replaceable convenience method cannot supply marker placement geometry.
    return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]!, right: boxes.right[at]!, bottom: boxes.bottom[at]!, shape: node.metadata.shape, semanticShape: node.metadata.semanticShape, borders: node.metadata.borders, inlineStyle: node.metadata.inlineStyle }
  }, style, true)
  const parts = [drawGraphDocumentHeader(marks, width, height, colors, font, transparent), drawGraphMarkerDefinitions(marks, resources.markerResources, colors)]
  if (input.title) {
    const title = input.title, point = state.point(title.anchor)
    parts.push(boundTitle(title, diagramTitleFields({ text: title.text, block: title.block, x: point.x, y: point.y }, style)))
  }
  const connectors = drawGraphConnectorsFromSource(marks, references, edges, new Set(nodesById.keys()), style, resources, parts, input.occurrences)
  drawGraphEdgeLabelsFromSource(marks, references, edges, font, style, connectors.edgeSceneIds, connectors.edgeTokens, parts)
  for (const node of input.nodes) parts.push(isOrdinaryDiamondNode(node.metadata)
    ? renderOrdinaryDiamondNode(marks, diamonds, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict')
    : isOrdinaryRectangularNode(node.metadata) ? renderOrdinaryRectangularNode(marks, rectangles, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict')
    : renderClassicNumericNode(marks, numerics, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict'))
  parts.push(marks.documentClose())
  return { family: 'flowchart', width, height, colors, transparent, parts }
}
