import { drawnStateNoteLeader } from '../../state-note-connector.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { isImmutableDisplayTextPart, type LabelContent } from '../../shared/display-text.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import { graphDrawingAppearance, drawGraphDocumentHeader, drawGraphMarkerDefinitions, drawGraphGroupsFromSource, renderStateNoteFromSource, graphConnectorResourcesFromSource, drawGraphConnectorsFromSource, drawGraphEdgeLabelsFromSource, graphEdgeOccurrences, graphNodeShapePaint, graphNodeTextInk, isOrdinaryRectangularNode, isOrdinaryDiamondNode, isClassicNumericNodeShape, isClassicNumericNode, isNumericSemanticNode, isSemanticPathNode, isOrdinaryImageNode, isUnknownIconNode, isKnownIconNode, graphIconMediaSelected, renderKnownIconNode, renderUnknownIconNode, renderOrdinaryImageNode, renderSemanticPathNode, renderNumericSemanticNode, renderClassicNumericNode, renderOrdinaryRectangularNode, renderOrdinaryDiamondNode, type GraphNodeDrawingMetadata } from '../../renderer.ts'
import { diagramTitleFields } from '../../styles.ts'
import type { DrawingFactory, DrawingDocument, GraphRectangleNodeFactory, GraphDiamondNodeFactory, GraphNumericNodeFactory, GraphSemanticPathNodeFactory, GraphImageNodeFactory, GraphIconFallbackNodeFactory, GraphKnownIconNodeFactory, GraphGroupDrawingFactory, GraphGroupDrawingMetadata, GraphStateNoteDrawingFactory, GraphStateNoteDrawingMetadata, GraphEdgeDrawingFactory, GraphEdgeDrawingMetadata } from '../../scene/drawing.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { isSafeActionHref } from '../../output-security.ts'
import { isImmutablePixelTextPart, isRetainedPixelText, type PixelTextBlock } from '../../shared/prepared-text.ts'
import { iconFallbackToken } from '../../shared/icon-fallback.ts'
import { safeCssFontFamily } from '../../shared/css-font.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import { readRouteLayoutInputs, readRouteLaneInputs, readRouteNoteInputs, readRouteDrawingInputs, restoreCachedRouteDrawing, type RouteDrawingInputs, type RouteNoteInputs, type RouteStorage } from '../graph/route/model.ts'
import { readProjectedRouteTitle, type RouteTitle } from '../graph/route/title.ts'
import { slabUsesIdentityTable } from '../core/slab.ts'
import { captureLeafPaint } from './leaves.ts'

export interface RouteRectangleDrawing {
  readonly source: RouteDrawingInputs
  readonly canvas: number
  readonly request: ResolvedRenderRequest
  readonly title?: RouteTitle
  readonly nodes: readonly Readonly<{ owner: number; box: number; metadata: GraphNodeDrawingMetadata }>[]
  readonly groups: readonly Readonly<{ reference: number; owner: number; box: number; metadata: GraphGroupDrawingMetadata; children: readonly number[] }>[]
  readonly groupRoots: readonly number[]
  readonly noteInputs: Readonly<{ notes: RouteDrawingInputs['notes']; verify(): void }>
  readonly notes: readonly Readonly<{ reference: number; owner: number; box: number; targetOwner: number; targetKind: 'node' | 'group'; metadata: GraphStateNoteDrawingMetadata }>[]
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


/** Common closed node admission over genuine constructor columns. Cold
 * placement/authored correspondence remains in its original preflight. */
function prepareDrawingNodes(source: RouteDrawingInputs, family: string, security: ResolvedRenderRequest['renderOptions']['security'], appearance: ReturnType<typeof graphDrawingAppearance>, colors: ResolvedRenderRequest['appearance']['colors'], capture: (value: object, key: string) => unknown) {
  const ids = new Set<string>(), frames = new Set<number>()
  const boxes = source.geometry.boxes, identities = source.identities
  const nodes = source.nodes.map(row => {
    const source = capture(row, 'source')
    if (!source || typeof source !== 'object') refused()
    const id = string(capture(source, 'id')), label = string(capture(source, 'label')), shape = capture(source, 'shape')
    const semanticShape = optionalString(capture(source, 'semanticShape')), borders = optionalString(capture(source, 'borders'))
    const icon = optionalString(capture(source, 'icon')), rawImage = capture(source, 'image')
    // The original renderer never writes image when a truthy icon wins.
    // Retain that captured field as raw data, not an emitted XML attribute.
    if (rawImage !== undefined && typeof rawImage !== 'string') refused()
    const image = graphIconMediaSelected(icon) ? rawImage : optionalString(rawImage), rawImageFrame = capture(source, 'imageFrame')
    let imageFrame: GraphNodeDrawingMetadata['imageFrame']
    if (rawImageFrame !== undefined) {
      if (!rawImageFrame || typeof rawImageFrame !== 'object') refused()
      const width = capture(rawImageFrame, 'width'), height = capture(rawImageFrame, 'height'), pos = capture(rawImageFrame, 'pos'), constraint = capture(rawImageFrame, 'constraint')
      if (typeof width !== 'number' || !Number.isFinite(width) || width < 0 || typeof height !== 'number' || !Number.isFinite(height) || height < 0 || pos !== 't' && pos !== 'b' || constraint !== 'on' && constraint !== 'off') refused()
      imageFrame = Object.freeze({ width, height, pos, constraint })
    }
    if (!isClassicNumericNodeShape(shape) || family === 'flowchart' && shape.startsWith('state-') || family === 'state' && shape !== 'rectangle' && shape !== 'rounded' && !shape.startsWith('state-') || family === 'state' && semanticShape !== undefined) refused()
    if (ids.has(id) || frames.has(row.box) || boxes.owner[row.box] !== row.owner || boxes.role[row.box] !== 'node' || identities.entries[row.owner]?.id !== id || identities.entries[row.owner]?.role !== 'node') refused()
    ids.add(id); frames.add(row.box)
    const rawStyle = capture(row, 'inlineStyle')
    if (rawStyle !== undefined && (!rawStyle || typeof rawStyle !== 'object')) refused()
    const inlineStyle = rawStyle ? Object.freeze(Object.fromEntries(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'color', 'rx', 'ry'].flatMap(key => { const value = optionalString(capture(rawStyle, key)); return value === undefined ? [] : [[key, value]] }))) : undefined
    const rawClasses = capture(row, 'classNames')
    if (rawClasses !== undefined && !Array.isArray(rawClasses)) refused()
    const classNames = rawClasses ? Object.freeze(Array.from({ length: Number(capture(rawClasses, 'length')) }, (_, at) => string(capture(rawClasses, String(at))))) : undefined
    const href = optionalString(capture(source, 'href')), floatingNoteId = optionalString(capture(source, 'floatingNoteId'))
    if (href && security !== 'strict' && !isSafeActionHref(href)) refused()
    const block = row.labelBlock
    if (!isRetainedPixelText(block) || !isImmutablePixelTextPart(block) || block.fontSize !== appearance.style.nodeLabelFontSize || block.fontFamily && safeCssFontFamily(block.fontFamily) === undefined) refused()
    if (!Number.isFinite(boxes.x[row.box]! + boxes.width[row.box]! / 2) || !Number.isFinite(boxes.y[row.box]! + boxes.height[row.box]! / 2)) refused()
    const iconFallbackBlock = (icon !== undefined ? capture(row, 'iconFallbackBlock') : undefined) as PixelTextBlock
    if (icon !== undefined && !isKnownIconNode({ shape, semanticShape, icon, image, imageFrame, borders }) && (!isRetainedPixelText(iconFallbackBlock) || !isImmutablePixelTextPart(iconFallbackBlock) || iconFallbackBlock.fontSize !== 10 || iconFallbackBlock.fontWeight !== 400 || iconFallbackBlock.prepared.source !== iconFallbackToken(icon) || iconFallbackBlock.fontFamily && safeCssFontFamily(iconFallbackBlock.fontFamily) === undefined)) refused()
    const metadata: GraphNodeDrawingMetadata = Object.freeze({ id, label, shape, ...(semanticShape !== undefined ? { semanticShape } : {}), ...(borders !== undefined ? { borders } : {}), labelBlock: block, ...(icon !== undefined ? { icon, iconFallbackBlock: isRetainedPixelText(iconFallbackBlock) ? iconFallbackBlock : undefined } : {}), ...(image !== undefined ? { image } : {}), ...(imageFrame !== undefined ? { imageFrame } : {}), ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(href ? { href } : {}), ...(floatingNoteId !== undefined ? { floatingNoteId } : {}) })
    if (!isClassicNumericNode(metadata) && !isNumericSemanticNode(metadata) && !isSemanticPathNode(metadata) && !isOrdinaryImageNode(metadata) && !isUnknownIconNode(metadata) && !isKnownIconNode(metadata)) refused()
    captureLeafPaint(graphNodeShapePaint(inlineStyle, appearance.style))
    if (safeCssPaint(graphNodeTextInk(metadata, appearance.style, colors)) === undefined) refused()
    return Object.freeze({ owner: row.owner, box: row.box, metadata })
  })
  return { nodes, frames }
}


function prepareDrawingGroupMetadata(row: RouteDrawingInputs['groups'][number], id: string, label: string, concurrencyRegion: unknown, appearance: ReturnType<typeof graphDrawingAppearance>, capture: (value: object, key: string) => unknown): GraphGroupDrawingMetadata {
    const rawStyle = capture(row, 'inlineStyle')
    if (rawStyle !== undefined && (!rawStyle || typeof rawStyle !== 'object')) refused()
    const inlineStyle = rawStyle ? Object.freeze(Object.fromEntries(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'color'].flatMap(key => { const value = optionalString(capture(rawStyle, key)); return value === undefined ? [] : [[key, value]] }))) : undefined
    const rawPool = capture(row.source, 'poolLane'), rawSide = capture(row.source, 'sideHeader')
    let poolLane: GraphGroupDrawingMetadata['poolLane'], sideHeader: GraphGroupDrawingMetadata['sideHeader']
    if (rawPool !== undefined) {
      if (!rawPool || typeof rawPool !== 'object') refused()
      const openSide = capture(rawPool, 'openSide')
      if (openSide !== undefined && openSide !== 'bottom' && openSide !== 'right') refused()
      poolLane = Object.freeze({ ...(openSide !== undefined ? { openSide } : {}) })
    }
    if (rawSide !== undefined) {
      if (!rawSide || typeof rawSide !== 'object') refused()
      const side = capture(rawSide, 'side'), width = capture(rawSide, 'width')
      if (side !== 'left' && side !== 'right' || typeof width !== 'number' || !Number.isFinite(width) || width < 0) refused()
      sideHeader = Object.freeze({ side, width })
    }
    const block = row.labelBlock
    if (!isRetainedPixelText(block) || !isImmutablePixelTextPart(block) || block.fontSize !== appearance.style.groupHeaderFontSize || block.fontFamily && safeCssFontFamily(block.fontFamily) === undefined || !Number.isFinite(row.headerHeight) || row.headerHeight < 0) refused()
    for (const value of [inlineStyle?.color, inlineStyle?.fill, inlineStyle?.stroke, appearance.style.groupFillColor, appearance.style.groupHeaderFillColor, appearance.style.groupBorderColor, appearance.style.groupTextColor]) if (value !== undefined && safeCssPaint(value) === undefined) refused()
    captureLeafPaint({ fill: inlineStyle?.fill ?? appearance.style.groupFillColor ?? 'var(--_group-fill)', stroke: inlineStyle?.stroke ?? appearance.style.groupBorderColor ?? 'var(--_node-stroke)', strokeWidth: inlineStyle?.['stroke-width'] ?? String(appearance.style.groupLineWidth) })
    return Object.freeze({ id, label, labelBlock: block, headerHeight: row.headerHeight, ...(concurrencyRegion ? { concurrencyRegion: true as const } : {}), ...(inlineStyle ? { inlineStyle } : {}), ...(poolLane ? { poolLane } : {}), ...(sideHeader ? { sideHeader } : {}) })
}


function prepareDrawingEdgeMetadata(row: RouteDrawingInputs['edges'][number], identities: RouteDrawingInputs['identities'], endpointOwners: ReadonlySet<number>, appearance: ReturnType<typeof graphDrawingAppearance>, capture: (value: object, key: string) => unknown): GraphEdgeDrawingMetadata {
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
    if (identities.entries[row.from]?.id !== source || identities.entries[row.to]?.id !== target || !endpointOwners.has(row.from) || !endpointOwners.has(row.to)) refused()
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
    return metadata
}

/** Validate the entire admitted roster before any drawing identities or paint
 * rows are written. The original authentic state alone supplies slab/table.
 * Supplied request authenticity does not attest prior measurement pairing. */
export function prepareRouteRectangleDrawing(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RouteRectangleDrawing {
  return prepareRouteDrawing(state, canvas, request)
}

/** Only the actual source title operation can enter the already-titled path.
 * The ordinary writer keeps its untitled guard and never accepts a recipe. */
export function prepareProjectedRouteRectangleDrawing(operation: unknown, request: ResolvedRenderRequest): RouteRectangleDrawing {
  const projected = readProjectedRouteTitle(operation, request)
  const prepared = prepareRouteDrawing(projected.state, projected.canvas, request, projected.title)
  return Object.freeze({ ...prepared, ...(projected.title ? { title: projected.title } : {}) })
}

function prepareRouteDrawing(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, projectedTitle?: RouteTitle): RouteRectangleDrawing {
  const inputs = readRouteLayoutInputs(state), noteInputs = readRouteNoteInputs(state), plan = resolvedRenderExecutionPlanOf(request)
  if ((plan.family.id !== 'flowchart' && plan.family.id !== 'state') || request.output !== 'svg' || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) refused()
  if (request.source.originalText !== state.placement.identities.source || !slabUsesIdentityTable(state.geometry, state.placement.identities) || inputs.geometry.identity !== state.geometry.identity) refused()
  const sourceSubgraphs = state.graph.subgraphs, sourceRootCount = sourceSubgraphs.length
  const grouped = state.groups.length > 0 || state.groupRoots.length > 0 || state.graph.subgraphs.length > 0
  const lane = grouped ? readRouteLaneInputs(state) : undefined
  if (noteInputs.authored.length && plan.family.id !== 'state' || !grouped && state.nodes.length !== state.graph.nodes.size) refused()
  const root = state.placement.nodes[state.placement.root], boxes = state.geometry.boxes
  if (!root || canvas === root.box || boxes.owner[canvas] !== root.owner || boxes.role[canvas] !== 'region') refused()
  for (let at = 0; at < boxes.owner.length; at++) if (at !== root.box && at !== canvas && boxes.owner[at] === root.owner && boxes.role[at] === 'region') refused()
  const context = effectiveFamilyLayoutContext(request), colors = request.appearance.colors, appearance = graphDrawingAppearance({ colors, resolved: context })
  for (const key of Object.keys(appearance.style) as Array<keyof typeof appearance.style>) if (!Object.is(appearance.style[key], state.setup.style[key])) refused()
  if (context.renderOptions.padding !== undefined && context.renderOptions.padding !== state.setup.layoutPadding) refused()
  const sourceTitle = frontmatterTitle(request.source.frontmatter)
  if (sourceTitle !== undefined && (appearance.style.groupFont && safeCssFontFamily(appearance.style.groupFont) === undefined || appearance.style.groupTextColor !== undefined && safeCssPaint(appearance.style.groupTextColor) === undefined)) refused()
  const priorTitle = state.placement.identities.find('diagram-title', 'title')
  if (priorTitle !== undefined) for (let at = 0; at < state.geometry.points.owner.length; at++) if (state.geometry.points.active[at] && state.geometry.points.owner[at] === priorTitle && state.geometry.points.role[at] === 'text-anchor' && (projectedTitle?.owner !== priorTitle || projectedTitle.anchor !== at)) throw new TypeError('Direct graph writer requires an untitled final canvas')
  const guards: Array<() => void> = []
  const capture = (value: object, key: string): unknown => { const expected = dataField(value, key); guards.push(() => { const actual = dataField(value, key); if (actual.owner !== expected.owner || actual.present !== expected.present || !Object.is(actual.value, expected.value)) refused() }); return expected.value }
  const graphNodeCount = state.graph.nodes.size, sourceCount = state.nodes.length, edgeCount = state.edges.length, sourceEdgeCount = state.graph.edges.length
  const { nodes, frames } = prepareDrawingNodes(readRouteDrawingInputs(state), plan.family.id, context.renderOptions.security, appearance, colors, capture)
  const groupsBySourceId = new Map<string, object>()
  if (lane) {
    const sourceGroups = (values: typeof state.graph.subgraphs): void => { for (const group of values) { if (!groupsBySourceId.has(group.id)) groupsBySourceId.set(group.id, group); sourceGroups(group.children) } }
    sourceGroups(state.graph.subgraphs)
    if (lane.groups.length !== state.groups.length) refused()
  }
  const groupFrames = new Set<number>(), groupIds = new Set<string>(), placedGroups = new Set<number>()
  const groups = state.groups.map((row, reference) => {
    const sealed = lane?.groups[reference]
    if (!sealed || row.owner !== sealed.owner || row.box !== sealed.box || row.children !== sealed.children || row.labelBlock !== sealed.labelBlock || row.headerHeight !== sealed.headerHeight) refused()
    const source = capture(row, 'source')
    if (!source || typeof source !== 'object') refused()
    const id = string(capture(source, 'id')), label = string(capture(source, 'label')), concurrencyRegion = capture(source, 'concurrencyRegion')
    if (groupsBySourceId.get(id) !== source || sealed.id !== id || groupIds.has(id) || groupFrames.has(row.box) || frames.has(row.box) || placedGroups.has(row.placed) || concurrencyRegion !== undefined && concurrencyRegion !== true || concurrencyRegion !== sealed.concurrencyRegion) refused()
    for (const key of ['headerMinHeight', 'titleOffset']) capture(source, key)
    const declared = state.placement.identities.entries[row.owner], placed = state.placement.nodes[row.placed]
    if (declared?.id !== id || declared.role !== 'group' || boxes.owner[row.box] !== row.owner || boxes.role[row.box] !== 'group' || placed?.owner !== row.owner || placed.box !== row.box) refused()
    groupIds.add(id); groupFrames.add(row.box); placedGroups.add(row.placed)
    const metadata = prepareDrawingGroupMetadata(row, id, label, concurrencyRegion, appearance, capture)
    return Object.freeze({ reference, owner: row.owner, box: row.box, metadata, children: sealed.children })
  })
  const groupRoots = lane?.groupRoots ?? Object.freeze([]), visitedGroups = new Set<number>()
  const groupParents = (at: number, parent?: number): void => {
    if (!Number.isSafeInteger(at) || visitedGroups.has(at)) refused()
    const group = groups[at]
    if (!group || state.placement.identities.entries[group.owner]?.parent !== parent) refused()
    visitedGroups.add(at)
    for (const child of group.children) groupParents(child, group.owner)
  }
  for (const root of groupRoots) groupParents(root)
  if (visitedGroups.size !== groups.length || state.topology.nodes.filter(node => node.owner.kind === 'group').length !== groups.length) refused()
  const groupByPlaced = new Map(groups.map(group => [state.groups[group.reference]!.placed, group.owner]))
  for (const row of state.nodes) {
    let at = state.placement.nodes[row.placed]?.parent, parent: number | undefined
    while (at !== undefined) { parent = groupByPlaced.get(at); if (parent !== undefined) break; at = state.placement.nodes[at]?.parent }
    if (state.placement.identities.entries[row.owner]?.parent !== parent) refused()
  }
  const notes: Array<Readonly<{ reference: number; owner: number; box: number; targetOwner: number; targetKind: 'node' | 'group'; metadata: GraphStateNoteDrawingMetadata }>> = []
  for (const declaration of noteInputs.authored) {
    const source = declaration.source, id = string(capture(source, 'id')), target = string(capture(source, 'target')), text = string(capture(source, 'text')), side = capture(source, 'side')
    if (side !== 'left' && side !== 'right') refused()
    const node = nodes.find(node => node.metadata.id === target), group = node ? undefined : groups.find(group => group.metadata.id === target)
    const reference = noteInputs.notes.findIndex(row => row.sourceIndex === declaration.sourceIndex), row = noteInputs.notes[reference]
    if (!node && !group) { if (row) refused(); continue }
    const targetOwner = node?.owner ?? group!.owner, targetKind = node ? 'node' : 'group'
    if (!row || row.source !== source || row.owner !== declaration.owner || row.targetOwner !== targetOwner || row.targetKind !== targetKind || boxes.owner[row.box] !== row.owner || boxes.role[row.box] !== 'region' || state.placement.identities.entries[row.owner]?.id !== id || state.placement.identities.entries[row.owner]?.role !== 'note') refused()
    const block = row.textBlock
    if (!isRetainedPixelText(block) || !isImmutablePixelTextPart(block) || block.fontSize !== appearance.style.edgeLabelFontSize || block.fontFamily && safeCssFontFamily(block.fontFamily) === undefined) refused()
    notes.push(Object.freeze({ reference, owner: row.owner, box: row.box, targetOwner, targetKind, metadata: Object.freeze({ id, target, side, text, textBlock: block }) }))
  }
  if (notes.length !== noteInputs.notes.length || notes.some((note, at) => note.reference !== at)) refused()
  if (notes.length) {
    captureLeafPaint({ fill: appearance.style.groupHeaderFillColor ?? 'var(--_group-hdr)', stroke: appearance.style.groupBorderColor ?? 'var(--_node-stroke)', strokeWidth: '0.75' })
    if (safeCssPaint(appearance.style.edgeTextColor ?? 'var(--_text-sec)') === undefined) refused()
  }
  const noteFrame = (box: number) => ({ x: boxes.x[box]!, y: boxes.y[box]!, width: boxes.width[box]!, height: boxes.height[box]! })
  const flatGroups: number[] = []
  const flattenNotesGroup = (at: number): void => { flatGroups.push(at); for (const child of groups[at]!.children) flattenNotesGroup(child) }
  for (const root of groupRoots) flattenNotesGroup(root)
  const verifyNoteDrawing = (): void => {
    noteInputs.verify()
    for (const note of notes) {
      const row = noteInputs.notes[note.reference]
      if (!row || row.owner !== note.owner || row.box !== note.box || row.textBlock !== note.metadata.textBlock || row.targetOwner !== note.targetOwner || row.targetKind !== note.targetKind || row.textAnchor === undefined) refused()
      const frame = noteFrame(row.box), target = row.targetKind === 'node' ? nodes.find(node => node.owner === row.targetOwner) : groups.find(group => group.owner === row.targetOwner)
      if (!target || state.geometry.points.x[row.textAnchor] !== frame.x + frame.width / 2 || state.geometry.points.y[row.textAnchor] !== frame.y + frame.height / 2) refused()
      const expected = drawnStateNoteLeader({ ...frame, side: note.metadata.side, across: row.across }, noteFrame(target.box), visit => {
        for (const other of nodes) if (other.metadata.id !== note.metadata.target) visit(noteFrame(other.box))
        for (const at of flatGroups) { const other = groups[at]!; if (other.metadata.id !== note.metadata.target) visit(noteFrame(other.box)) }
        for (const other of notes) if (other.reference !== note.reference && other.metadata.id !== note.metadata.target) visit(noteFrame(other.box))
      })
      if (expected === undefined) { if (row.leader !== undefined) refused(); continue }
      if (row.leader === undefined || state.geometry.paths.pointCount[row.leader] !== expected.length) refused()
      const start = state.geometry.paths.pointStart[row.leader]!
      for (const [at, point] of expected.entries()) if (state.geometry.points.x[start + at] !== point.x || state.geometry.points.y[start + at] !== point.y) refused()
    }
  }
  verifyNoteDrawing()
  const endpointOwners = new Set([...nodes.map(node => node.owner), ...groups.map(group => group.owner)])
  const edges = state.edges.map((row, reference) => {
    const declared = state.placement.identities.entries[row.owner]
    if (!declared || declared.role !== 'edge' || declared.from !== row.from || declared.to !== row.to) refused()
    const presentation = row.presentation
    const metadata = prepareDrawingEdgeMetadata(row, state.placement.identities, endpointOwners, appearance, capture)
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
  const occurrences = graphEdgeOccurrences(edges.map(edge => edge.reference), reference => edges[reference]!.metadata, reference => state.geometry.paths.pointCount[state.edges[reference]!.path]!, new Set([...nodes.map(node => node.metadata.id), ...groups.map(group => group.metadata.id)]))
  const nodeOwners = new Set(nodes.map(node => node.owner))
  for (let at = 0; at < state.geometry.points.owner.length; at++) if (state.geometry.points.active[at] && state.geometry.points.role[at] === 'text-anchor' && nodeOwners.has(state.geometry.points.owner[at]!)) throw new TypeError('Direct graph paint was already recorded; roll back that phase before retrying')
  const verify = (): void => {
    readRouteLayoutInputs(state)
    if (state.graph.subgraphs !== sourceSubgraphs || state.graph.subgraphs.length !== sourceRootCount || state.nodes.length !== sourceCount || state.graph.nodes.size !== graphNodeCount || state.edges.length !== edgeCount || state.graph.edges.length !== sourceEdgeCount || state.groups.length !== groups.length || state.groupRoots.length !== groupRoots.length || frontmatterTitle(request.source.frontmatter) !== sourceTitle) refused()
    if (lane && readRouteLaneInputs(state) !== lane) refused()
    if (readRouteNoteInputs(state) !== noteInputs) refused()
    verifyNoteDrawing()
    for (const node of nodes) if (boxes.owner[node.box] !== node.owner || boxes.role[node.box] !== 'node' || state.placement.identities.entries[node.owner]?.id !== node.metadata.id || state.placement.identities.entries[node.owner]?.role !== 'node') refused()
    for (const guard of guards) guard()
  }
  verify()
  return Object.freeze({ source: readRouteDrawingInputs(state), canvas, request, nodes: Object.freeze(nodes), groups: Object.freeze(groups), groupRoots, noteInputs, notes: Object.freeze(notes), edges: Object.freeze(edges), occurrences: Object.freeze(occurrences), appearance, colors, verify })
}

/** The checked-final path is enrolled only through a live original cache
 * operation. The model supplies fresh semantic rows and the already-projected
 * title; no placement, title recipe or skip flag can enter this continuation. */
export function prepareCachedRouteRectangleDrawing(operation: object, request: ResolvedRenderRequest): RouteRectangleDrawing {
  const plan = resolvedRenderExecutionPlanOf(request)
  if ((plan.family.id !== 'flowchart' && plan.family.id !== 'state') || request.output !== 'svg' || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) refused()
  const restored = restoreCachedRouteDrawing(operation, request), source = readRouteDrawingInputs(restored.owner), boxes = source.geometry.boxes
  const context = effectiveFamilyLayoutContext(request), colors = request.appearance.colors, appearance = graphDrawingAppearance({ colors, resolved: context })
  const guards: Array<() => void> = []
  const capture = (value: object, key: string): unknown => { const expected = dataField(value, key); guards.push(() => { const actual = dataField(value, key); if (actual.owner !== expected.owner || actual.present !== expected.present || !Object.is(actual.value, expected.value)) refused() }); return expected.value }
  const { nodes, frames } = prepareDrawingNodes(source, plan.family.id, context.renderOptions.security, appearance, colors, capture)
  const groups = source.groups.map((row, reference) => {
    const id = string(capture(row.source, 'id')), label = string(capture(row.source, 'label')), concurrency = capture(row.source, 'concurrencyRegion')
    if (concurrency !== undefined && concurrency !== true || frames.has(row.box) || boxes.owner[row.box] !== row.owner || boxes.role[row.box] !== 'group' || source.identities.entries[row.owner]?.id !== id || source.identities.entries[row.owner]?.role !== 'group') refused()
    for (const key of ['headerMinHeight', 'titleOffset']) capture(row.source, key)
    return Object.freeze({ reference, owner: row.owner, box: row.box, metadata: prepareDrawingGroupMetadata(row, id, label, concurrency, appearance, capture), children: row.children })
  })
  const endpointOwners = new Set([...nodes.map(node => node.owner), ...groups.map(group => group.owner)])
  const edges = source.edges.map((row, reference) => {
    const identity = source.identities.entries[row.owner]
    if (!identity || identity.role !== 'edge' || identity.from !== row.from || identity.to !== row.to) refused()
    return Object.freeze({ reference, owner: row.owner, metadata: prepareDrawingEdgeMetadata(row, source.identities, endpointOwners, appearance, capture) })
  })
  if (source.notes.length && plan.family.id !== 'state') refused()
  const notes = source.notes.map((row, reference) => {
    const id = string(capture(row.source, 'id')), target = string(capture(row.source, 'target')), text = string(capture(row.source, 'text')), side = capture(row.source, 'side'), block = row.textBlock
    if (side !== 'left' && side !== 'right' || !isRetainedPixelText(block) || !isImmutablePixelTextPart(block) || block.fontSize !== appearance.style.edgeLabelFontSize || block.fontFamily && safeCssFontFamily(block.fontFamily) === undefined) refused()
    if (!endpointOwners.has(row.targetOwner) || source.identities.entries[row.targetOwner]?.id !== target || source.identities.entries[row.owner]?.id !== id || source.identities.entries[row.owner]?.role !== 'note') refused()
    return Object.freeze({ reference, owner: row.owner, box: row.box, targetOwner: row.targetOwner, targetKind: row.targetKind, metadata: Object.freeze({ id, target, side, text, textBlock: block }) })
  })
  if (notes.length) {
    captureLeafPaint({ fill: appearance.style.groupHeaderFillColor ?? 'var(--_group-hdr)', stroke: appearance.style.groupBorderColor ?? 'var(--_node-stroke)', strokeWidth: '0.75' })
    if (safeCssPaint(appearance.style.edgeTextColor ?? 'var(--_text-sec)') === undefined) refused()
  }
  const title = restored.title
  if (title && (appearance.style.groupFont && safeCssFontFamily(appearance.style.groupFont) === undefined || appearance.style.groupTextColor !== undefined && safeCssPaint(appearance.style.groupTextColor) === undefined)) refused()
  const occurrences = graphEdgeOccurrences(edges.map(edge => edge.reference), reference => edges[reference]!.metadata, reference => source.geometry.paths.pointCount[source.edges[reference]!.path]!, new Set([...nodes.map(node => node.metadata.id), ...groups.map(group => group.metadata.id)]))
  const verify = () => { source.verify(); for (const guard of guards) guard() }
  verify()
  return Object.freeze({ source, canvas: restored.canvas, request, ...(title ? { title } : {}), nodes: Object.freeze(nodes), groups: Object.freeze(groups), groupRoots: restored.groupRoots, noteInputs: Object.freeze({ notes: source.notes, verify }), notes: Object.freeze(notes), edges: Object.freeze(edges), occurrences: Object.freeze(occurrences), appearance, colors, verify })
}

/** One genuine source program over numeric frame references. No legacy graph
 * or node is materialized, and all prepared blocks retain their exact identity. */
export function lowerRouteRectangleDrawing<T>(marks: DrawingFactory<T>, rectangles: GraphRectangleNodeFactory<T, number>, diamonds: GraphDiamondNodeFactory<T, number>, numerics: GraphNumericNodeFactory<T, number>, paths: GraphSemanticPathNodeFactory<T, number>, images: GraphImageNodeFactory<T, number>, icons: GraphIconFallbackNodeFactory<T, number>, knownIcons: GraphKnownIconNodeFactory<T, number>, groups: GraphGroupDrawingFactory<T, number>, notes: GraphStateNoteDrawingFactory<T, number> & { connection(reference: number): { points: Array<{ x: number; y: number }>; role: 'node' | 'group' } | undefined }, edges: GraphEdgeDrawingFactory<T, number>, boundTitle: (title: RouteTitle, fields: Parameters<DrawingFactory<T>['text']>[0]) => T, input: RouteRectangleDrawing): DrawingDocument<T> {
  const { source, canvas, appearance, colors } = input, { style, font, transparent } = appearance
  input.verify()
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
