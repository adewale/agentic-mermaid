import { refuse } from './graph-presentation.ts'
export { readRecordedGraphConnectorPaint, readRecordedGraphEmissionWork } from './graph-paint-work.ts'
import type { GraphCompoundChildCount, Command, Route, Operation, Marker, ConnectorToken, LabelToken, GraphHandle, GraphToken, BandPath, BandToken, ChildHandle, GraphRecordingInput, NoteLeader, PendingSemanticPath, PendingSemanticGeometry, PendingSemanticFields, PendingImagePath, PendingImageChildren, PendingGraphItem, GraphWrapper, GraphSurface, GraphGeometrySignatureField, GraphLabelObligation, GraphEvent, RecordedGraphDocument, LabelGroup, RecordedGraphConnectors, SourceConnectorReference, GraphCreationPaintWork, GraphSourcePaintOccurrence, GraphSourcePaintProgram, } from './graph-records.ts'
export type { GraphCompoundChildCount, GraphWrapper, DocumentNodePathRefs, GraphSurface, GraphGeometrySignatureField, GraphCompoundOccurrence, GraphLabelObligation, GraphEvent, RecordedGraphDocument, RecordedGraphConnectors, WrittenMarkerElement, WrittenMarkerDefinition, WrittenMarkerBinding, WrittenGraphConnectors, GraphSourceConnectorRead, GraphCreationPaintWork, GraphSourcePaintOccurrence, GraphSourcePaintProgram, GraphSourceEmissionWork } from './graph-records.ts'
import type { CachedFinalGraphProgram } from '../../experimental/position-cache.ts'
import { groupLanePathData, mapGroupLanePathProgram, type GroupLanePathProgram, type GroupLaneFrame } from '../../scene/group-lane-path.ts'
import { projectedNodeLabelPoint, retainedLabelGeometry } from '../../agent/layout-to-rendered.ts'
import type { PaintLabelVisitor } from '../../scene/paint-certification.ts'
import { directPaintGroupContext, sceneGroupOpacity, type DirectPaintGroupRead } from '../../scene/inspection.ts'
import { transformMatrix, } from '../../scene/transforms.ts'
import { assertBackendConformance } from '../../scene/backend.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { visitConnectorTerminalProjectionFields } from '../../scene/connector-terminal.ts'
import { shouldDeferConnectorTerminalProjection, withDeferredTerminalProjections, payDeferredTerminalProjection } from '../../scene/deferred-terminal-projection.ts'
import { connectorPathContours, readConnectorContour, visitProjectedConnectorPoints, visitConnectorPolylineGeometryFields } from '../../scene/connector-geometry.ts'
import { semanticChildId } from '../../scene/identity.ts'
import { resolveMindmapIconArtwork } from '../../mindmap/icons.ts'
import { semanticPathProgramKind, type SemanticNodePathProgram } from '../../shape-outline.ts'
import { mapSemanticPathProgram } from './semantic-path.ts'
import { lowerGraphConnectorDrawing, lowerGraphDrawing, plainRectangleChildIds, connectorLabelSceneId, graphEdgeLabelChildIds, graphNodeHasLabel, graphHeaderBandFields, graphStateNoteLeaderFields, isClassicNumericNodeShape, isOrdinaryImageNode, isUnknownIconNode, isKnownIconNode, isClassicNumericNodeBody, isNumericGraphNodeBody, isSemanticPathNodeBody, graphNodeBodyUsesSourceFrame, type GraphNodeDrawingMetadata, graphGroupChildIds } from '../../renderer.ts'
import { isSafeActionHref } from '../../output-security.ts'
import { visitDrawingHeaderFields, drawingHeaderFields, } from '../../scene/drawing.ts'
import { createPaintWork, readDirectPaintHeader, reserveDirectPaintGroup, MAX_OCCLUSION_OPERATIONS, } from '../../scene/direct-paint-emission.ts'
import { SCENE_VALIDATION_LIMITS } from '../../scene/scene-validation-core.ts'
import { phaseACompatibilityCharge, payPhaseACompatibilityCharge, phaseAFields, phaseAData, phaseARoster, phaseARecord, phaseAProjectedPoints } from './phase-a-work.ts'
import { normalizeConnectorSource, visitConnectorMarkFields, writtenPoint, visitPathGeometryFields, visitDocumentStackGeometryFields, visitShapeMarkFields, visitTextMarkFields, visitDocumentOpenFields, visitDefinitionsFields, visitDocumentCloseFields, type MarkFieldWrite, } from '../../scene/marks.ts'
import type { DrawingFactory, GraphConnectorRecipe, GraphConnectorSourceProgram, GraphConnectorGeometryProgram, CommonDocumentRecipe, GraphEdgeLabelGroupRecipe, GraphHeaderBandRecipe, GraphMarkerDefinitionsRecipe, GraphDocumentNodePathRecipe, GraphNodeGroupRecipe, GraphSubgraphGroupRecipe, GraphEdgeDrawingFactory, GraphDiamondNodeFactory, GraphRectangleGeometryProgram, GraphDiamondGeometryProgram, GraphNumericNodeFactory, GraphSemanticPathNodeFactory, GraphImageNodeFactory, GraphIconFallbackNodeFactory, GraphKnownIconNodeFactory, GraphGroupDrawingFactory, GraphGroupFieldProgram, GraphStateNoteDrawingFactory, GraphStateNoteGroupRecipe, } from '../../scene/drawing.ts'
import type { Geometry, MarkerDescriptor, MarkPaint, SceneOwner, SceneDoc, ConnectorContourSemantics, } from '../../scene/ir.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { createLeafPaintList, type LeafOperation, } from './leaves.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { type DiagramColors } from '../../theme.ts'
import type { PositionedGraph, RenderContext } from '../../types.ts'
import { prepareRouteRectangleDrawing, prepareProjectedRouteRectangleDrawing, prepareCachedRouteRectangleDrawing, prepareFinalRouteRectangleDrawing, lowerRouteRectangleDrawing, type FinalRouteDrawingData, type RouteRectangleDrawing } from './route-graph-source.ts'
import { type RouteStorage } from '../graph/route/model.ts'
import type { RouteTitle } from '../graph/route/title.ts'
import { applyRouteTitle, type RouteTitleProjection } from '../graph/route/title.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { graphGroupHeader } from '../../graph-group-header.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import type { IdentityTable } from '../core/tables.ts'
import { writeFinalGraphSvg, type WrittenGraphDocument } from './graph-document.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createGeometrySlab } from '../core/slab.ts'
import type { IdentityEntry } from '../core/tables.ts'
import { captureCommonHeader, compileCommonHeaderSource, type CompiledCommonHeader } from './common-header.ts'

function compoundCount(count: number): GraphCompoundChildCount { switch (count) { case 1: case 2: case 3: case 4: case 5: case 6: case 7: return count; default: return refuse() } }

function sourceGeometrySignatureFields(geometry: Geometry): readonly GraphGeometrySignatureField[] {
  const fields: GraphGeometrySignatureField[] = []
  for (const field of Object.keys(geometry)) switch (field) {
    case 'kind': case 'd': case 'points': case 'x': case 'y': case 'width': case 'height': case 'cx': case 'cy': case 'r': case 'rx': case 'ry': case 'x1': case 'y1': case 'x2': case 'y2': fields.push(field); break
    default: refuse()
  }
  return (fields)
}
function sourcePathSignatureFields(operation: object): readonly GraphGeometrySignatureField[] {
  const fields: GraphGeometrySignatureField[] = []
  visitPathGeometryFields(operation, key => { fields.push(key) })
  return (fields)
}














function matchesDrawingIdentity(old: IdentityEntry, entry: IdentityEntry): boolean {
  return old.parent === entry.parent && old.from === entry.from && old.to === entry.to && old.source === entry.source && (old.classNames === undefined && entry.classNames === undefined || old.classNames !== undefined && entry.classNames !== undefined && old.classNames.length === entry.classNames.length && old.classNames.every((name, at) => name === entry.classNames![at]))
}
function predeclareRouteDrawing(identities: IdentityTable, input: RouteRectangleDrawing): void {
  const planned: IdentityEntry[] = []
  for (const node of input.nodes) {
    const ids = plainRectangleChildIds(node.metadata.id)
    planned.push({ id: ids.shape, role: 'node', parent: node.owner })
    if (isUnknownIconNode(node.metadata) || isKnownIconNode(node.metadata)) planned.push({ id: `node:${node.metadata.id}:icon`, role: 'icon', parent: node.owner })
    if (isKnownIconNode(node.metadata)) for (const child of resolveMindmapIconArtwork(node.metadata.icon!)!.programs.keys()) planned.push({ id: semanticChildId(`node:${node.metadata.id}:icon`, 'path', child), role: 'icon', parent: node.owner })
    if (graphNodeHasLabel(node.metadata)) planned.push({ id: ids.label, role: 'label', parent: node.owner })
  }
  for (const group of input.groups) {
    if (group.metadata.concurrencyRegion) continue
    const ids = graphGroupChildIds(group.metadata.id), paint = group.metadata.inlineStyle
    if (group.metadata.poolLane) { planned.push({ id: ids.frame, role: 'group', parent: group.owner }, { id: ids.header, role: 'group-header', parent: group.owner }, { id: ids.outline, role: 'group', parent: group.owner }, { id: ids.label, role: 'group-header', parent: group.owner }); continue }
    const styleHeader = !input.appearance.stateVisual, authoredFill = styleHeader && paint?.fill !== undefined
    const separateBorder = styleHeader && (paint?.stroke !== undefined || paint?.['stroke-width'] !== undefined || paint?.['stroke-dasharray'] !== undefined) && !authoredFill
    planned.push({ id: ids.frame, role: 'group', parent: group.owner }, { id: ids.label, role: 'group-header', parent: group.owner })
    if (!authoredFill) planned.push({ id: ids.header, role: 'group-header', parent: group.owner })
    if (separateBorder) planned.push({ id: ids.outline, role: 'group', parent: group.owner })
    if (authoredFill || separateBorder) planned.push({ id: ids.divider, role: 'group-header', parent: group.owner })
    const regions = group.children.filter(at => input.groups[at]!.metadata.concurrencyRegion).length
    for (let at = 0; at < regions - 1; at++) planned.push({ id: ids.separator(at), role: 'group', parent: group.owner, classNames: ['region-separator'] })
  }
  for (const note of input.notes) {
    const id = `state-note:${note.metadata.id}`
    planned.push({ id: `${id}:rect`, role: 'note', parent: note.owner }, { id: `${id}:text`, role: 'label', parent: note.owner })
    // The genuine final title shift can change a conditional leader through
    // Float64 boundary arithmetic; reserve this concrete source child before
    // the outer geometry journal, whether it is currently drawn or omitted.
    planned.push({ id: `${id}:connector`, role: 'edge', parent: note.owner, from: note.targetOwner, to: note.owner })
  }
  for (const occurrence of input.occurrences) {
    const edge = input.edges[occurrence.reference]!, row = input.source.edges[occurrence.reference]!
    if (!edge.metadata.label) continue
    const id = connectorLabelSceneId(occurrence.sceneId), children = graphEdgeLabelChildIds(id)
    planned.push({ id, role: 'edge-label', from: row.from, to: row.to, classNames: ['edge-label'] },
      { id: children.halo, role: 'chrome', parent: row.owner, classNames: ['edge-label-halo'] }, { id: children.pill, role: 'chrome', parent: row.owner }, { id: children.text, role: 'label', parent: row.owner })
  }
  if (frontmatterTitle(input.request.source.frontmatter) !== undefined) planned.push({ id: 'diagram-title', role: 'title' })
  const unique = new Map<string, IdentityEntry>()
  for (const entry of planned) {
    const key = JSON.stringify([entry.id, entry.role]), index = identities.find(entry.id, entry.role), prior = index === undefined ? unique.get(key) : identities.entries[index]
    if (prior && !matchesDrawingIdentity(prior, entry)) throw new TypeError('Drawing diagnostic identity conflicts with an existing semantic owner')
    unique.set(key, entry)
  }
  for (const entry of unique.values()) identities.intern(entry)
}


function only(value: object, keys: readonly string[]): void { if (Object.keys(value).some(key => !keys.includes(key))) refuse() }



/** The actual closed marker programmes; numeric/XML safety belongs to emission. */
function admitMarker(marker: MarkerDescriptor): asserts marker is Marker {
  const geometry = marker.geometry
  if (marker.orient !== 'auto' || !(marker.shape === 'arrow' && geometry?.kind === 'polygon' && geometry.points.length === 3
    || marker.shape === 'circle' && geometry?.kind === 'circle'
    || marker.shape === 'cross' && geometry?.kind === 'compound' && geometry.children.length === 2 && geometry.children.every(child => child.kind === 'line'))) refuse()
}

/** Record the actual shared final-order graph edge loop. This consumer requests
 * exact commands at their producer, never interprets d or flattened samples.
 * Optional companion labels invoke the same later halo/pill/text producer.
 */
function recordGraph(input: GraphRecordingInput, source: string, options: Readonly<{ visualLabels: boolean; document?: boolean }>): RecordedGraphConnectors | RecordedGraphDocument {
  only(options, ['visualLabels', 'document'])
  if (typeof options.visualLabels !== 'boolean') throw new TypeError('Graph connector visual-label selection must be explicit')
  const legacy = input.kind === 'positioned' ? input.context : undefined, native = input.kind === 'route' ? input.drawing : undefined
  const identities = native ? native.source.identities : createIdentityTable(source), slab = native ? native.source.geometry : createGeometrySlab('raw-pixel', identities)
  const width = legacy ? legacy.positioned.width : native ? slab.boxes.width[native.canvas]! : refuse(), height = legacy ? legacy.positioned.height : native ? slab.boxes.height[native.canvas]! : refuse()
  const transparent = legacy ? legacy.resolved.renderOptions.transparent ?? false : native ? native.appearance.transparent : refuse()
  // The original direct drawer snapshots this header before invoking the
  // producer. Reuse its actual field program at that same point, preserving
  // the original colors object/presence rather than a normalized palette copy.
  const sourceWork = createPaintWork(MAX_OCCLUSION_OPERATIONS)
  let creationPay = sourceWork.pay
  const captureCharge = (program: () => void): boolean => {
    const charge = phaseACompatibilityCharge(pay => {
      const prior = creationPay; creationPay = pay
      try { program() } finally { creationPay = prior }
    })
    return payPhaseACompatibilityCharge(charge, sourceWork.pay)
  }
  let initialHeaderCaptured = false, sourceUncertain = false
  let capturedHeader: ReturnType<typeof readDirectPaintHeader> | undefined
  if (native && options.document) {
    try {
      initialHeaderCaptured = captureCharge(() => phaseAFields(write => visitDrawingHeaderFields(resolvedRenderExecutionPlanOf(native.request).family.id, width, height, native.colors, transparent, write), creationPay))
      if (!initialHeaderCaptured) sourceUncertain = true
    } catch { sourceUncertain = true }
  }
  const sourceFields = (program: (write: MarkFieldWrite) => void, field?: Parameters<typeof phaseAFields>[3], retain = true): boolean | undefined => {
    if (!native || !options.document) return undefined
    try {
      if (!captureCharge(() => phaseAFields(program, creationPay, 0, field))) { sourceUncertain = true; return false }
      if (retain && !sourceWork.pay()) sourceUncertain = true // actual retained fragment
      return true
    } catch { sourceUncertain = true; return false }
  }
  const sourceParts = (items: readonly unknown[]): void => {
    if (!native || !options.document) return
    try {
      const charge = phaseACompatibilityCharge(pay => { pay(); if (items.length > SCENE_VALIDATION_LIMITS.maxNodes) throw new RangeError('Direct drawing contains too many emitted nodes'); pay(items.length * 4) })
      if (!payPhaseACompatibilityCharge(charge, sourceWork.pay)) sourceUncertain = true
    } catch { sourceUncertain = true }
  }
  const sourceShapeFields = (fields: Readonly<{ id: string; role: 'node'; paint: MarkPaint }>, reference: Readonly<{ kind: 'rect' | 'polygon' }>, geometry: GraphRectangleGeometryProgram | GraphDiamondGeometryProgram): boolean | undefined => {
    return sourceFields(write => visitShapeMarkFields({ id: fields.id, role: fields.role, geometry: reference, paint: fields.paint }, write),
      (key, value, depth) => { if (key === 'geometry') phaseAFields(geometry, creationPay, depth); else phaseAData(value, creationPay, depth) })
  }
  const endpointRoles = new Map<string, 'node' | 'group'>()
  if (legacy) {
    for (const node of legacy.positioned.nodes) endpointRoles.set(node.id, 'node')
    const visitGroups = (groups: PositionedGraph['groups']): void => { for (const group of groups) { endpointRoles.set(group.id, 'group'); visitGroups(group.children) } }
    visitGroups(legacy.positioned.groups)
  } else if (native) {
    for (const node of native.nodes) endpointRoles.set(node.metadata.id, 'node')
    for (const group of native.groups) endpointRoles.set(group.metadata.id, 'group')
  }
  const nativeOwners = new Map(native?.nodes.map(node => [node.metadata.id, node.owner]) ?? []), nativeBoxes = new Map(native?.nodes.map(node => [node.box, node.owner]) ?? [])
  const nativeGroupOwners = new Map(native?.groups.map(group => [group.metadata.id, group.owner]) ?? []), nativeGroupBoxes = new Map(native?.groups.map(group => [group.box, group.owner]) ?? [])
  const nativeNoteOwners = new Map(native?.notes.map(note => [note.metadata.id, note.owner]) ?? [])
  const nativeBlocks = new Map(native?.nodes.map(node => [node.owner, node.metadata.labelBlock]) ?? [])
  const nativePrograms = new Map(native?.nodes.map(node => [node.box, node.metadata]) ?? []), nativeMetadata = new Map(native?.nodes.map(node => [node.owner, node.metadata]) ?? [])
  const nativeDiamondBoxes = new Set(native?.nodes.filter(node => node.metadata.shape === 'diamond').map(node => node.box) ?? [])
  const labelGroups: LabelGroup[] = [], labelOperations: LeafOperation[] = [], texts: PixelTextBlock[] = []
  const pending: PendingGraphItem[] = []
  const events: GraphEvent[] = [], surfaces: GraphSurface[] = [], noteLeaders: NoteLeader[] = [], sourceOccurrences: GraphSourcePaintOccurrence[] = []
  const textIndices = new Map<PixelTextBlock, number>()
  const nodeShapes = new Map<number, string>(), verticalCylinders = new Set<number>(), documentNodes = new Set<number>(), decoratedRectangles = new Map<number, 2 | 3>()
  let header: CommonDocumentRecipe | undefined, compiledHeader: CompiledCommonHeader | undefined
  const sourceConnectorReferences = new Map<object, SourceConnectorReference>()
  let finalSourceHeader: Omit<SceneDoc, 'parts'> | undefined
  const operations: Operation[] = [], markers: Marker[] = [], originalMarkers = new Map<string, MarkerDescriptor>()
  let colors: Readonly<DiagramColors> | undefined
  const sourcePointRefs = new Map<object, number>()
  const point = (value: { x: number; y: number }, owner: number, control = false): number => {
    const source = native && !control ? sourcePointRefs.get(value) : undefined
    if (source !== undefined) {
      if (slab.points.owner[source] !== owner || slab.points.active[source] !== 1 || slab.points.role[source] !== 'route') refuse()
      return source
    }
    return slab.appendPoint({ owner, role: control ? 'curve-control' : 'route', x: value.x, y: value.y })
  }
  const definitions = (recipe: GraphMarkerDefinitionsRecipe): null => {
    if (colors) refuse()

    if (recipe.id !== 'defs') refuse()
    colors = header?.colors ?? captureCommonHeader({ id: 'prelude', width, height, colors: recipe.colors, font: recipe.colors.font ?? 'Inter', transparent, hasMonoFont: false }).colors
    for (const resource of recipe.markerResources) {
      if (originalMarkers.has(resource.id)) refuse()
      admitMarker(resource); markers.push(resource); originalMarkers.set(resource.id, resource)
    }
    return null
  }
  const connector = (recipe: GraphConnectorRecipe, bound?: Readonly<{ owner: number; path: number }>): ConnectorToken => {

    if (!['solid', 'dotted', 'thick', 'invisible'].includes(recipe.style) || !['forward', 'reverse', 'bidirectional', 'undirected', 'self'].includes(recipe.direction)) refuse()
    for (const className of recipe.classNames) if (!/^[A-Za-z0-9_-]+$/.test(className)) refuse()
    const from = identities.find(recipe.from, endpointRoles.get(recipe.from) ?? 'node') ?? identities.intern({ id: recipe.from, role: endpointRoles.get(recipe.from) ?? 'node' }), to = identities.find(recipe.to, endpointRoles.get(recipe.to) ?? 'node') ?? identities.intern({ id: recipe.to, role: endpointRoles.get(recipe.to) ?? 'node' })
    const identity = bound ? bound.owner : identities.intern({ id: recipe.publicId, role: 'edge', from, to, ...(recipe.classNames.length ? { classNames: recipe.classNames } : {}) })
    if (bound && (identities.entries[identity]?.role !== 'edge' || identities.entries[identity]?.from !== from || identities.entries[identity]?.to !== to || slab.paths.owner[bound.path] !== identity)) refuse()
    const { geometry, stroke, markers: resources, ...metadata } = recipe
    let route: Route
    if (geometry.kind === 'polyline') {

      route = ({ kind: 'polyline', points: (geometry.points.map(p => point(p, identity))) })
    } else if (geometry.kind === 'path') {

      const commands = geometry.commands
      if (commands.syntax !== 'rounded' && commands.syntax !== 'cubic') refuse()
      const start = point(commands.start, identity)
      const recorded = commands.segments.map((segment): Command => {
        if (segment.kind === 'line' && commands.syntax === 'rounded') {  return ({ kind: 'line', end: point(segment.end, identity) }) }
        if (segment.kind === 'quadratic' && commands.syntax === 'rounded') {  return ({ kind: 'quadratic', control: point(segment.control, identity, true), end: point(segment.end, identity) }) }
        if (segment.kind === 'cubic' && commands.syntax === 'cubic') {  return ({ kind: 'cubic', control1: point(segment.control1, identity, true), control2: point(segment.control2, identity, true), end: point(segment.end, identity) }) }
        return refuse()
      })
      route = ({ kind: 'path', syntax: commands.syntax, start, commands: (recorded) })
    } else return refuse()
    if (stroke) {

      if (safeCssPaint(stroke.color) === undefined || cssPixelLength(stroke.width) === undefined || cssPixelLength(stroke.width)! < 0) refuse()
      if (stroke.dash !== undefined && !/^(?:4 4|8 4)$/.test(stroke.dash)) refuse()
    }
    if (recipe.style === 'invisible' ? stroke !== undefined || resources !== undefined : !stroke) refuse()
    if (resources) ;
    for (const marker of [resources?.start, resources?.end]) if (marker && originalMarkers.get(marker.id) !== marker) throw new TypeError('Connector marker does not belong to its definitions')
    operations.push(({ identity, ...(bound ? { sourcePath: bound.path } : {}), metadata: ({ ...metadata, classNames: metadata.classNames }), route, ...(stroke ? { stroke } : {}), ...(resources?.start ? { markerStart: resources.start.id } : {}), ...(resources?.end ? { markerEnd: resources.end.id } : {}) }))
    const token = ({ kind: 'connector' as const, index: operations.length - 1 })
    return token
  }
  const appendLeaf = (token: LabelToken | BandToken, owner: number, compound?: Readonly<{ childIndex: number; childCount: GraphCompoundChildCount }>, sourceBox?: number): Readonly<{ kind: 'leaf' | 'surface'; index: number }> => {
    if (token.kind === 'band') {
      const recipe = token.path.recipe

      if (recipe.side !== undefined) refuse()
      const identity = identities.intern({ id: recipe.id, role: 'group-header', parent: owner })
      const box = slab.appendBox({ owner, role: 'group', ...rectangleFromSize(recipe.x, recipe.y, recipe.width, recipe.height) })
      surfaces.push(({ kind: 'top-band', owner, identity, ...(sourceBox !== undefined ? { sourceBox } : {}), box, radius: recipe.radius, paint: recipe.paint }))
      return { kind: 'surface', index: surfaces.length - 1 }
    }
    const fields = token.fields
    for (const field of ['visibility', 'conditionalPaint', 'surfaceFragment', 'overlapGroup', 'channels', 'transform', 'childPaints']) if ((fields as unknown as Record<string, unknown>)[field] !== undefined) refuse()
    if (fields.owner && (fields.owner.id !== identities.entries[owner]!.id || fields.owner.role !== identities.entries[owner]!.role)) refuse()
    const attributes = fields.attributes
    if (attributes) ;
    if (fields.identity !== undefined) refuse()
    const identity = identities.intern({ id: fields.id, role: fields.role, ...(attributes?.className ? { classNames: attributes.className.split(' ') } : {}), ...(identities.entries[owner]!.id !== fields.id || identities.entries[owner]!.role !== fields.role ? { parent: owner } : {}) })
    if (token.kind === 'shape' && token.fields.solidFill !== undefined && (!options.document || token.fields.solidFill !== true || !(['state-start', 'state-end', 'state-fork', 'state-join'].includes(nodeShapes.get(owner) ?? '') || nativePrograms.has(sourceBox ?? -1) && ['fork', 'f-circ', 'fr-circ'].includes(nativePrograms.get(sourceBox ?? -1)!.semanticShape ?? '')))) refuse()
    const base = { owner, ...(compound?.childIndex ? {} : { identity }), diagnosticIdentity: { id: fields.id, role: fields.role }, ...(attributes?.className && !compound?.childIndex ? { className: attributes.className } : {}), paint: fields.paint }
    if (token.kind === 'shape') {
      const geometry = token.fields.geometry
      if (options.document && (geometry.kind === 'circle' || geometry.kind === 'ellipse' || geometry.kind === 'polygon')) {
        const metadata = { owner, ...(sourceBox !== undefined ? { sourceBox } : {}), ...(compound?.childIndex ? {} : { identity }), diagnosticIdentity: ({ id: fields.id, role: fields.role }), paint: fields.paint, ...(attributes?.className && !compound?.childIndex ? { className: attributes.className } : {}), ...(token.fields.solidFill ? { sourceSolidFill: true as const } : {}), ...(compound ? { compound: ({ ...compound }) } : {}) }
        if (geometry.kind === 'polygon') {

          if (geometry.points.length < 3) refuse()
          const pointStart = slab.points.length
          for (const vertex of geometry.points) {  slab.appendPoint({ owner, role: 'shape-vertex', x: vertex.x, y: vertex.y }) }
          const path = slab.appendPath({ owner, pointStart, pointCount: geometry.points.length })
          surfaces.push(({ ...metadata, kind: 'polygon', path }))
        } else {

          const rx = geometry.kind === 'circle' ? geometry.r : geometry.rx, ry = geometry.kind === 'circle' ? geometry.r : geometry.ry
          const ellipse = slab.appendEllipse({ owner, cx: geometry.cx, cy: geometry.cy, rx, ry })
          surfaces.push(({ ...metadata, kind: geometry.kind, ellipse }))
        }
        return { kind: 'surface', index: surfaces.length - 1 }
      }
      if (geometry.kind === 'line' && options.document) {

        const vertex = (x: number, y: number) => sourceBox === undefined ? point({ x, y }, owner) : slab.appendPoint({ owner, role: 'shape-vertex', x, y })
        const start = vertex(geometry.x1, geometry.y1), end = vertex(geometry.x2, geometry.y2)
        surfaces.push(({ kind: 'line', owner, ...(sourceBox !== undefined ? { sourceBox } : {}), ...(compound?.childIndex ? {} : { identity }), diagnosticIdentity: ({ id: fields.id, role: fields.role }), ...(compound ? { compound: ({ ...compound }) } : {}), start, end, paint: fields.paint, ...(attributes?.className && !compound?.childIndex ? { className: attributes.className } : {}) }))
        return { kind: 'surface', index: surfaces.length - 1 }
      }
      if (geometry.kind !== 'rect') refuse()

      const index = slab.appendBox({ owner, role: identities.entries[owner]!.role === 'group' ? 'group' : identities.entries[owner]!.role === 'node' ? 'node' : 'label', ...rectangleFromSize(geometry.x, geometry.y, geometry.width, geometry.height) })
      labelOperations.push({ ...base, kind: 'rect', primitive: { kind: 'box', index }, ...(geometry.rx !== undefined ? { rx: geometry.rx } : {}), ...(geometry.ry !== undefined ? { ry: geometry.ry } : {}) })
    } else {
      const fields = token.fields, block = fields.block
      for (const field of ['pageFill', 'baselineShift', 'dominantBaseline', 'fontStyle', 'textDecoration', 'spans']) if ((fields as unknown as Record<string, unknown>)[field] !== undefined) refuse()
      if (!block) refuse()
      for (const key of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (fields[key] !== undefined && fields[key] !== block[key]) refuse()
      const index = slab.appendPoint({ owner, role: 'text-anchor', x: fields.x, y: fields.y })
      let textIndex = textIndices.get(block)
      if (textIndex === undefined) { textIndex = texts.length; texts.push(block); textIndices.set(block, textIndex) }
      labelOperations.push({ ...base, kind: 'prepared-text', primitive: { kind: 'point', index }, text: textIndex, anchor: fields.anchor })
    }
    return { kind: 'leaf', index: labelOperations.length - 1 }
  }
  const labelGroup = (recipe: GraphEdgeLabelGroupRecipe<LabelToken | ConnectorToken | null>): null => {

    const connectorOp = recipe.connector?.kind === 'connector' ? operations[recipe.connector.index] : undefined
    if (!connectorOp || connectorOp.metadata.id !== recipe.connectorSceneId || connectorOp.metadata.from !== recipe.from || connectorOp.metadata.to !== recipe.to) throw new TypeError('Companion label does not belong to this connector drawing')
    const from = identities.find(recipe.from, endpointRoles.get(recipe.from) ?? 'node')!, to = identities.find(recipe.to, endpointRoles.get(recipe.to) ?? 'node')!
    const owner = identities.intern({ id: recipe.id, role: 'edge-label', from, to, classNames: ['edge-label'] })
    const first = labelOperations.length
    for (const child of recipe.children) {
      if (child.indent !== 2 || !child.node || child.node.kind !== 'shape' && child.node.kind !== 'text') refuse()
      appendLeaf(child.node, owner)
    }
    labelGroups.push(({ owner, id: recipe.id, connectorSceneId: recipe.connectorSceneId, connectorPublicId: connectorOp.metadata.publicId, from: recipe.from, to: recipe.to, label: recipe.label, first, count: labelOperations.length - first }))
    return null
  }
  const storePending = (item: PendingGraphItem): GraphHandle => {
    const handle: GraphHandle = { kind: 'graph-ref', index: pending.length }
    pending.push(item)
    return handle
  }
  const requireHandle = (token: GraphToken | null): GraphHandle => {
    if (!token || token.kind !== 'graph-ref') throw new TypeError('Graph handle does not belong to this request')
    return token
  }
  const readPending = (handle: GraphHandle): PendingGraphItem => {
    return pending[handle.index]!
  }
  const childHandles = (children: readonly { node: GraphToken | null; indent: number }[]): readonly ChildHandle[] => children.map(child => {
    if (!Number.isSafeInteger(child.indent) || child.indent < 0) refuse()
    return { handle: requireHandle(child.node), indent: child.indent }
  })
  const emptyShellChildren: readonly never[] = []
  const sourceGroup = (handle: GraphHandle, source: GraphGroupFieldProgram | undefined, children: readonly unknown[]): void => {
    if (!native || !options.document) return
    sourceParts(children)
    if (!source) { sourceUncertain = true; return }
    const captured = sourceFields(write => source(handle, handle, emptyShellChildren, write), (key, value, depth) => {
      if (key === 'open' || key === 'close') {
        // These scalar string slots are the actual immutable owned group
        // operation, not a dummy SVG string or a caller-provided cost.
      } else phaseAData(value, creationPay, depth)
    }, false)
    const groupReserved = captured && reserveDirectPaintGroup(creationPay)
    if (captured && !groupReserved) sourceUncertain = true
    if (!creationPay()) sourceUncertain = true
    const context = source.paintContext
    if (!context) sourceUncertain = true
    const at = handle.index
    pending[at] = { ...pending[at]!, sourceGroupCaptured: captured === true, sourceContext: ({ matrix: groupReserved && context?.transform ? (transformMatrix(context.transform)) : undefined, opacity: sceneGroupOpacity(captured ? context?.paint?.opacity : undefined), conditional: !captured || context?.visibility === 'conditional' }) }
  }
  type AtomicNodeGeometry = Exclude<Geometry, { kind: 'compound' | 'path' | 'polyline' }>
  const captureAtomicNodeGeometry = (geometry: Geometry): AtomicNodeGeometry => {
    if (geometry.kind === 'polygon') return geometry
    if (geometry.kind !== 'rect' && geometry.kind !== 'line' && geometry.kind !== 'circle' && geometry.kind !== 'ellipse') refuse()

    return geometry
  }
  const captureNodeGeometry = (geometry: Geometry): Geometry => {
    if (geometry.kind !== 'compound') return captureAtomicNodeGeometry(geometry)

    const children = geometry.children
    const decoratedRect = children.length === 2 && children[0]!.kind === 'rect' && children[1]!.kind === 'line'
    const circlePair = children.length === 2 && children.every(child => child.kind === 'circle')
    // Only these producer layouts are retained; mixed cases are also joined
    // to their declared source shape below, so other compounds still refuse.
    const subroutine = children.length === 3 && children[0]!.kind === 'rect' && children[1]!.kind === 'line' && children[2]!.kind === 'line'
    const cylinder = children.length === 5 && children[0]!.kind === 'ellipse' && children[1]!.kind === 'rect' && children[2]!.kind === 'line' && children[3]!.kind === 'line' && children[4]!.kind === 'ellipse'
    if (!circlePair && !decoratedRect && !subroutine && !cylinder) refuse()
    return geometry
  }
  const captureNumericSourceGeometry = (geometry: Geometry, node: GraphNodeDrawingMetadata): Geometry => {
    if (isClassicNumericNodeBody(node)) return captureNodeGeometry(geometry)
    if (!isNumericGraphNodeBody(node)) refuse()
    const partial = node.shape === 'rectangle' && (node.semanticShape === undefined || node.semanticShape === 'rect') && node.borders !== undefined && !['l', 'r', 't', 'b'].every(side => node.borders!.includes(side))
    let expected: readonly string[] | undefined
    if (partial) expected = ['rect', ...['l', 'r', 't', 'b'].filter(side => node.borders!.includes(side)).map(() => 'line')]
    else switch (node.semanticShape) {
      case 'datastore': expected = ['line', 'line']; break
      case 'cyl': case 'h-cyl': expected = ['ellipse', 'rect', 'line', 'line', 'ellipse']; break
      case 'lin-cyl': expected = ['ellipse', 'rect', 'line', 'line', 'ellipse', 'rect', 'ellipse']; break
      case 'curv-trap': expected = ['ellipse', 'polygon', 'line', 'line', 'line', 'line']; break
      case 'div-rect': case 'lin-rect': expected = ['rect', 'line']; break
      case 'fr-rect': case 'win-pane': expected = ['rect', 'line', 'line']; break
      case 'dbl-circ': case 'fr-circ': expected = ['circle', 'circle']; break
      case 'st-rect': expected = ['rect', 'rect']; break
      case 'cross-circ': expected = ['circle', 'line', 'line']; break
      case 'tag-rect': expected = ['rect', 'polygon']; break
    }
    if (!expected) return captureAtomicNodeGeometry(geometry)
    if (geometry.kind !== 'compound' || geometry.children.length !== expected.length || geometry.children.some((child, at) => child.kind !== expected![at])) refuse()
    compoundCount(geometry.children.length)
    return geometry
  }
  const primitive = (token: LabelToken, groupRotation = false): GraphToken => {
    if (!options.document) return token
    const fields = token.fields
    // Only this request's closed numeric shape/prepared-text fields are retained;
    // no Scene node or caller attribute bag enters the pending registry.
    for (const key of ['visibility', 'conditionalPaint', 'surfaceFragment', 'overlapGroup', 'channels', ...(groupRotation ? [] : ['transform'])]) if ((fields as unknown as Record<string, unknown>)[key] !== undefined) refuse()
    if (fields.identity !== undefined) refuse()
    if (fields.attributes) ;
    const common = { id: fields.id, role: fields.role, paint: fields.paint, ...(fields.owner ? { owner: ({ ...fields.owner }) } : {}), ...(fields.attributes ? { attributes: ({ ...fields.attributes }) } : {}) }
    if (token.kind === 'shape') {
      const original = token.fields, geometry = captureNodeGeometry(original.geometry)
      if (original.solidFill !== undefined && original.solidFill !== true) refuse()
      if (original.childPaints && (geometry.kind !== 'compound' || original.childPaints.length !== geometry.children.length)) refuse()
      const childPaints = original.childPaints
      const sourceCapture = sourceFields(write => visitShapeMarkFields(original, write))
      return storePending({ sourceCapture, kind: 'leaf', token: { kind: 'shape', fields: { ...common, geometry, ...(original.solidFill ? { solidFill: true } : {}), ...(childPaints ? { childPaints } : {}) } } })
    }
    const f = token.fields
    for (const key of ['pageFill', 'baselineShift', 'dominantBaseline', 'fontStyle', 'textDecoration', 'spans']) if ((f as unknown as Record<string, unknown>)[key] !== undefined) refuse()
    if (!f.block) refuse()
    if (native) {   if (!['start', 'middle', 'end'].includes(f.anchor)) refuse(); for (const key of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (f[key] !== undefined && f[key] !== f.block[key]) refuse() }
    const sourceCapture = sourceFields(write => visitTextMarkFields(f, write))
    return storePending({ sourceCapture, kind: 'leaf', token: { kind: 'text', fields: { ...common, text: f.text, block: f.block, x: f.x, y: f.y, fontSize: f.fontSize, fontWeight: f.fontWeight, letterSpacing: f.letterSpacing, anchor: f.anchor, ...(groupRotation && f.transform ? { transform: ({ ...f.transform }) } : {}) } } })
  }
  const factory: DrawingFactory<GraphToken | null> = { graphMarkerDefinitions: recipe => { definitions(recipe); const sourceCapture = sourceFields(write => visitDefinitionsFields({ id: recipe.id, markerResources: recipe.markerResources }, write)); return options.document ? storePending({ kind: 'defs', sourceCapture }) : null },
    graphConnector: recipe => options.document ? storePending({ kind: 'connector', metadata: recipe }) : connector(recipe),
    graphEdgeLabelGroup: (recipe, source) => {
      if (!options.document) return labelGroup(recipe as GraphEdgeLabelGroupRecipe<LabelToken | ConnectorToken | null>)
      const { children, connector: sourceConnector, ...metadata } = recipe
      const handle = storePending({ kind: 'edge-label-group', metadata, connector: requireHandle(sourceConnector), children: childHandles(children) })
      sourceGroup(handle, source, children); return handle
    },
    shape: fields => primitive({ kind: 'shape', fields }), text: fields => primitive({ kind: 'text', fields }),
    connector: refuse, group: refuse, pathArtwork: refuse, documentOpen: refuse, documentContent: refuse, documentText: refuse, definitions: refuse,
    documentClose: () => { if (!options.document) refuse(); const sourceCapture = sourceFields(visitDocumentCloseFields); return storePending({ kind: 'close', sourceCapture }) },
    ...(options.document ? {
      graphDocumentNodePath: (recipe: GraphDocumentNodePathRecipe) => {

        const geometry = recipe.geometry

        if (recipe.role !== 'node' || geometry.kind !== 'document-path') refuse()
        const vertex = (value: Readonly<{ x: number; y: number }>) => {  return ({ x: value.x, y: value.y }) }
        return storePending({ kind: 'document-path', metadata: { id: recipe.id, role: 'node', paint: recipe.paint, geometry: ({ kind: 'document-path', start: vertex(geometry.start), topRight: vertex(geometry.topRight), rightShoulder: vertex(geometry.rightShoulder), firstControl: vertex(geometry.firstControl), middle: vertex(geometry.middle), secondControl: vertex(geometry.secondControl), leftShoulder: vertex(geometry.leftShoulder) }) } })
      },
      graphDocumentOpen: (recipe: CommonDocumentRecipe) => {
        if (header) refuse()
        header = captureCommonHeader(recipe)
        // The actual root/style operands are prepared once, before later paint
        // calls, and retained for BOTH backend/final emission. No spare SVG tag
        // or CSS serialization is built just to account its original prefix.
        const sourceHeader = compileCommonHeaderSource(header)
        compiledHeader = sourceHeader
        let sourceCapture: boolean | undefined = native ? false : undefined
        if (native) try {
          if (!captureCharge(() => phaseAData(recipe, creationPay))) throw new RangeError('Phase A capture exhausted')
          capturedHeader = readDirectPaintHeader({ family: resolvedRenderExecutionPlanOf(native.request).family.id, width: recipe.width, height: recipe.height, colors: recipe.colors, transparent: recipe.transparent },
            sourceHeader.source.characters, () => sourceHeader.source.root, undefined, sourceWork, () => { sourceUncertain = true })
          if (!captureCharge(() => phaseAFields(write => visitDocumentOpenFields(recipe, write), creationPay))) throw new RangeError('Phase A capture exhausted')
          sourceCapture = true
          creationPay()
        } catch { sourceUncertain = true }
        return storePending({ kind: 'header', sourceCapture })
      },
      graphNodeGroup: (recipe: GraphNodeGroupRecipe<GraphToken | null>, source?: GraphGroupFieldProgram) => {
        if (recipe.shape === 'state-note') refuse()
        const { children, labelChild, frameChild, labelObligation, ...rest } = recipe
        const metadata = { ...rest, ...(labelObligation ? { labelObligation: ({ id: labelObligation.id, frame: labelObligation.frame, available: ({ ...labelObligation.available }) }) } : {}) }
        const handle = storePending({ kind: 'node-group', metadata, children: childHandles(children), ...(labelChild !== undefined ? { labelChild: requireHandle(labelChild) } : {}), ...(frameChild !== undefined ? { frameChild: requireHandle(frameChild) } : {}) })
        sourceGroup(handle, source, children); return handle
      },
      graphStateNoteGroup: (recipe: GraphStateNoteGroupRecipe<GraphToken | null>, source?: GraphGroupFieldProgram) => {
        if (!native) refuse()
        const { children, ...metadata } = recipe
        const handle = storePending({ kind: 'note-group', metadata, children: childHandles(children) })
        sourceGroup(handle, source, children); return handle
      },
      graphSubgraphGroup: (recipe: GraphSubgraphGroupRecipe<GraphToken | null>, source?: GraphGroupFieldProgram) => {
        const { children, ...metadata } = recipe
        const handle = storePending({ kind: 'subgraph-group', metadata, children: childHandles(children) })
        sourceGroup(handle, source, children); return handle
      },
      graphHeaderBand: (recipe: GraphHeaderBandRecipe) => {
        const paint = recipe.paint
        if (paint.fill === undefined || paint.stroke === undefined) refuse()
        const path: BandPath = ({ kind: 'path', recipe: ({ ...recipe, paint: ({ ...paint, fill: paint.fill, stroke: paint.stroke }) }) })
        const sourceCapture = sourceFields(write => visitShapeMarkFields(graphHeaderBandFields(recipe, path), write), (key, value, depth) => {
          if (key !== 'geometry') { phaseAData(value, creationPay, depth); return }
          if (value !== path) refuse()
          phaseAFields(write => visitPathGeometryFields(path, write), creationPay, depth, (key, value, childDepth) => { if (key === 'd') { if (value !== path) refuse() } else phaseAData(value, creationPay, childDepth) })
        })
        return storePending({ kind: 'band', path, sourceCapture })
      },
    } : {}),
  }
  const rectangles = {
    frame: (at: number) => ({ x: slab.boxes.x[at]!, y: slab.boxes.y[at]!, width: slab.boxes.width[at]!, height: slab.boxes.height[at]! }),
    rectangle(marks: DrawingFactory<GraphToken | null>, at: number, fields: Readonly<{ id: string; role: 'node'; rx: number; ry: number; paint: MarkPaint }>, geometry: GraphRectangleGeometryProgram): GraphToken {
      const owner = nativeBoxes.get(at)
      if (!native || marks !== factory || owner === undefined || slab.boxes.owner[at] !== owner) refuse()
      const leaf = ({ kind: 'rect' as const, owner, box: at, id: fields.id, role: fields.role, rx: fields.rx, ry: fields.ry, paint: fields.paint })
      const sourceCapture = sourceShapeFields(fields, leaf, geometry)
      return storePending({ kind: 'bound-leaf', leaf, sourceCapture })
    },
  }
  const semanticPaths: GraphSemanticPathNodeFactory<GraphToken | null, number> = {
    frame: rectangles.frame,
    path(marks, at, fields) {
      const owner = nativeBoxes.get(at), node = nativePrograms.get(at)
      if (!native || marks !== factory || owner === undefined || !node || !isSemanticPathNodeBody(node) || slab.boxes.owner[at] !== owner || fields.role !== 'node' || fields.geometry.kind !== semanticPathProgramKind(node.semanticShape)) refuse()
      const vertex = (value: Readonly<{ x: number; y: number }>) => {  return ({ x: value.x, y: value.y }) }
      const program = fields.geometry
      const path = (program: SemanticNodePathProgram<Readonly<{ x: number; y: number }>>): PendingSemanticPath => ({ kind: 'path', program: mapSemanticPathProgram(program, vertex, vertex, value => value) })
      // This IS the closed pending paint operation consumed by flatten below.
      // Scalar d slots reference it; no disposable geometry is made for fees.
      const geometry: PendingSemanticGeometry = program.kind === 'document-stack-paths'
        ? ({ kind: 'compound', children: ([path(program.sheets[0]), path(program.sheets[1]), path(program.sheets[2])] as const) }) : path(program)
      const paint = fields.paint, childPaints = fields.childPaints
      if (program.kind === 'document-stack-paths' ? childPaints?.length !== 3 : childPaints !== undefined) refuse()
      const captured: PendingSemanticFields = ({ id: fields.id, role: 'node', geometry, paint, ...(childPaints ? { childPaints: (childPaints) } : {}) })
      const readPath = (operation: PendingSemanticPath, depth: number): void => {
        phaseAFields(write => visitPathGeometryFields(operation, write), creationPay, depth, (key, value, childDepth) => {
          if (key === 'd') { if (value !== operation) refuse() }
          else phaseAData(value, creationPay, childDepth)
        })
      }
      const sourceCapture = sourceFields(write => visitShapeMarkFields({ id: fields.id, role: fields.role, geometry, paint: fields.paint, ...(fields.childPaints ? { childPaints: fields.childPaints } : {}) }, write), (key, value, depth) => {
        if (key !== 'geometry') { phaseAData(value, creationPay, depth); return }
        if (value !== geometry) refuse()
        if (geometry.kind === 'path') readPath(geometry, depth)
        else phaseAFields(write => visitDocumentStackGeometryFields(geometry.children, write), creationPay, depth, (key, value, childDepth) => {
          if (key !== 'children') { phaseAData(value, creationPay, childDepth); return }
          if (value !== geometry.children) refuse()
          phaseARoster(geometry.children, creationPay, childDepth, (child, atDepth) => {
            const operation = geometry.children.find(operation => operation === child)
            if (!operation) refuse()
            readPath(operation, atDepth)
          })
        })
      })
      return storePending({ kind: 'bound-semantic-path', owner, box: at, fields: captured, sourceCapture })
    },
  }
  const images: GraphImageNodeFactory<GraphToken | null, number> = {
    frame: rectangles.frame,
    body(marks, at, fields, sourceBody) { return numerics.outline(marks, at, fields, sourceBody) },
    path: semanticPaths.path,
    placeholder(marks, at, recipe, program) {
      const owner = nativeBoxes.get(at), node = nativePrograms.get(at)
      if (!native || marks !== factory || owner === undefined || !node || !isOrdinaryImageNode(node) || recipe.id !== `node:${node.id}:image` || recipe.source !== node.image || recipe.imageFrame !== node.imageFrame || recipe.landscape.length !== 5) refuse()
      const vertex = (value: Readonly<{ x: number; y: number }>) => {  return ({ x: value.x, y: value.y }) }
      const frame = recipe.frame, sun = recipe.sun

      const landscape = recipe.landscape, ink = { fill: recipe.ink }.fill
      if (ink === undefined || recipe.children.length !== 3) refuse()
      const materialize = <G extends Geometry>(fields: (write: MarkFieldWrite) => void): G => {
        const value = {} as G
        fields((key, field) => Object.defineProperty(value, key, { value: field, enumerable: true, configurable: true, writable: true }))
        return value
      }
      const body = materialize<Extract<Geometry, { kind: 'rect' }>>(program.frameGeometry), sunGeometry = materialize<Extract<Geometry, { kind: 'circle' }>>(program.sunGeometry)

      if (body.kind !== 'rect' || body.rx !== 2 || body.x !== frame.x || body.y !== frame.y || body.width !== frame.width || body.height !== frame.height || sunGeometry.kind !== 'circle' || sunGeometry.cx !== sun.cx || sunGeometry.cy !== sun.cy || sunGeometry.r !== sun.r) refuse()

      const path: PendingImagePath = ({ kind: 'path', vertices: ([vertex(landscape[0]), vertex(landscape[1]), vertex(landscape[2]), vertex(landscape[3]), vertex(landscape[4])] as const) })
      const frameFields = program.children[0](body), sunFields = program.children[1](sunGeometry), pathFields = program.children[2](path)
      const children: PendingImageChildren = ([({ node: (frameFields), indent: 0 as const }), ({ node: (sunFields), indent: 0 as const }), ({ node: (pathFields), indent: 0 as const })] as const)
      for (const [index, child] of children.entries()) {
        const fields = child.node, identity = recipe.children[index]
        if (!identity || fields.id !== identity.id || fields.role !== identity.role || fields.role !== 'icon' || fields.owner?.id !== node.id || fields.owner.role !== 'node') refuse()
        fields.paint
      }
      const frameCapture = sourceFields(write => visitShapeMarkFields(frameFields, write))
      const sunCapture = sourceFields(write => visitShapeMarkFields(sunFields, write))
      const pathCapture = sourceFields(write => visitShapeMarkFields(pathFields, write), (key, value, depth) => {
        if (key !== 'geometry') { phaseAData(value, creationPay, depth); return }
        if (value !== path) refuse()
        phaseAFields(write => program.landscapeGeometry(path, write), creationPay, depth, (key, value, childDepth) => {
          if (key === 'd') { if (value !== path) refuse() }
          else phaseAData(value, creationPay, childDepth)
        })
      })
      const handle = storePending({ kind: 'bound-image', owner, box: at, recipe: ({ id: recipe.id, source: recipe.source, imageFrame: recipe.imageFrame }), children, sourceChildCaptures: ([frameCapture, sunCapture, pathCapture] as const) })
      sourceGroup(handle, program.group, children)
      return handle
    },
  }
  const knownIcons: GraphKnownIconNodeFactory<GraphToken | null, number> = {
    frame: images.frame, body: images.body, path: images.path,
    artwork(marks, at, recipe, source, groupSource) {
      const owner = nativeBoxes.get(at), node = nativePrograms.get(at)
      if (!native || marks !== factory || owner === undefined || !node || !isKnownIconNode(node) || slab.boxes.owner[at] !== owner || recipe.id !== `node:${node.id}:icon` || recipe.icon !== node.icon || recipe.scale !== recipe.size / 24) refuse()
      const selected = resolveMindmapIconArtwork(node.icon!)
      if (!selected || recipe.programs.length !== selected.programs.length || recipe.programs.some((program, at) => program !== selected.programs[at]) || recipe.children.length !== recipe.programs.length) refuse()
      for (const value of [recipe.x, recipe.y, recipe.scale, recipe.size]) ;
      if (recipe.scale < 0 || recipe.size < 0) refuse()
      const captured = ({ ...recipe, children: (recipe.children.map((child, index) => {  if (child.id !== semanticChildId(recipe.id, 'path', index) || child.role !== 'icon') refuse(); return ({ id: child.id, role: child.role }) })), programs: ([...recipe.programs]), ink: recipe.ink })
      let count = 0
      return source<GraphToken | null, undefined>({
        shape(fields) {
          const program = captured.programs[count], child = captured.children[count++]
          if (!program || !child || fields.id !== child.id || fields.role !== 'icon' || fields.geometry.kind !== 'path' || fields.geometry.d !== program || fields.owner?.id !== node.id || fields.owner.role !== 'node') refuse()
          const geometry = fields.geometry, paint = fields.paint
          if (fields.paint.fill !== captured.ink || fields.paint.stroke !== captured.ink || fields.paint.strokeWidth !== '0.8') refuse()
          const sourceCapture = sourceFields(write => visitShapeMarkFields(fields, write), (key, value, depth) => {
            if (key !== 'geometry') { phaseAData(value, creationPay, depth); return }
            if (value !== geometry) refuse()
            phaseAFields(write => visitPathGeometryFields(geometry, write), creationPay, depth, (key, value, childDepth) => { if (key === 'd') { if (value !== geometry) refuse() } else phaseAData(value, creationPay, childDepth) })
          })
          return storePending({ kind: 'bound-glyph', owner, box: at, id: fields.id, geometry, paint, pose: captured, sourceCapture })
        },
        group(fields) {
          if (count !== captured.programs.length || fields.id !== captured.id || fields.role !== 'icon' || fields.join !== '' || fields.owner?.id !== node.id || fields.owner.role !== 'node') refuse()
          const children = childHandles(fields.children), handle = storePending({ kind: 'glyph-group', owner, box: at, recipe: captured, children })
          sourceGroup(handle, groupSource, fields.children)
          return handle
        },
      }, undefined, undefined)
    },
  }
  const icons: GraphIconFallbackNodeFactory<GraphToken | null, number> = {
    frame: images.frame, body: images.body, path: images.path,
    fallback(marks, at, fields) {
      const owner = nativeBoxes.get(at), node = nativePrograms.get(at)
      if (!native || marks !== factory || owner === undefined || !node || !isUnknownIconNode(node) || fields.id !== `node:${node.id}:icon` || fields.role !== 'icon' || fields.owner?.id !== node.id || fields.owner.role !== 'node' || fields.block !== node.iconFallbackBlock || !fields.block || fields.text !== fields.block.prepared.source || fields.fontSize !== 10 || fields.baselineShift !== 0 || fields.anchor !== 'middle' || fields.attributes?.className !== 'flowchart-icon-fallback' || fields.attributes.data?.icon !== node.icon) refuse()

      const sourceCapture = sourceFields(write => visitTextMarkFields(fields, write))
      return storePending({ sourceCapture, kind: 'bound-icon', owner, box: at, fields: ({ ...fields, x: fields.x, y: fields.y, owner: ({ id: fields.owner.id, role: fields.owner.role }), attributes: ({ className: fields.attributes.className, data: ({ icon: node.icon! }) }), paint: fields.paint }) })
    },
  }
  const diamonds = {
    frame: rectangles.frame,
    diamond(marks: DrawingFactory<GraphToken | null>, at: number, fields: Parameters<GraphDiamondNodeFactory<GraphToken | null, number>['diamond']>[2], geometry: GraphDiamondGeometryProgram): GraphToken {
      const owner = nativeBoxes.get(at)
      if (!native || marks !== factory || owner === undefined || slab.boxes.owner[at] !== owner || !nativeDiamondBoxes.has(at) || fields.vertices.length !== 4) refuse()
      const vertices = (fields.vertices.map(vertex => ({ x: vertex.x, y: vertex.y })))
      const handle = storePending({ kind: 'bound-diamond', owner, box: at, id: fields.id, vertices, paint: fields.paint })
      const sourceCapture = sourceShapeFields(fields, ({ kind: 'polygon' as const }), geometry)
      pending[handle.index] = { ...readPending(handle), sourceCapture }
      return handle
    },
  }
  const numerics: GraphNumericNodeFactory<GraphToken | null, number> = {
    frame: rectangles.frame,
    outline(marks, at, fields, sourceBody) {
      const owner = nativeBoxes.get(at), node = nativePrograms.get(at)
      if (!native || marks !== factory || owner === undefined || !node || !isNumericGraphNodeBody(node) || slab.boxes.owner[at] !== owner || fields.role !== 'node') refuse()
      const expectedBody = graphNodeBodyUsesSourceFrame(node) ? 'full-frame' : 'derived'
      if (sourceBody !== expectedBody) refuse()
      const geometry = captureNumericSourceGeometry(fields.geometry, node)
      const childPaints = fields.childPaints?.map(paint => paint)
      if (childPaints && (geometry.kind !== 'compound' || geometry.children.length !== childPaints.length)) refuse()
      const sourceCapture = sourceFields(write => visitShapeMarkFields(fields, write))
      return storePending({ sourceCapture, kind: 'bound-outline', owner, box: at, sourceBody, fields: ({ id: fields.id, role: 'node', geometry, paint: fields.paint, ...(childPaints ? { childPaints: (childPaints) } : {}), ...(fields.solidFill ? { solidFill: true } : {}) }) })
    },
  }
  const groupRow = (reference: number) => native?.groups[reference] ?? refuse()
  const bindGroup = (reference: number, value: GraphToken | null, sourceBody: 'full-frame' | 'derived'): GraphToken => {
    const row = groupRow(reference), handle = requireHandle(value), index = handle.index, item = pending[index]!
    if (slab.boxes.owner[row.box] !== row.owner || item.kind !== 'leaf' && item.kind !== 'band') refuse()
    pending[index] = { ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }), kind: 'bound-group', owner: row.owner, box: row.box, sourceBody, token: item.kind === 'leaf' ? item.token : { kind: 'band', path: item.path } }
    return handle
  }
  const groupFactory: GraphGroupDrawingFactory<GraphToken | null, number> = {
    metadata: reference => groupRow(reference).metadata,
    frame(reference) { const at = groupRow(reference).box; return { x: slab.boxes.x[at]!, y: slab.boxes.y[at]!, width: slab.boxes.width[at]!, height: slab.boxes.height[at]! } },
    children: reference => groupRow(reference).children,
    header(reference, style) {
      const row = groupRow(reference), frame = groupFactory.frame(reference), metadata = row.metadata
      return graphGroupHeader({ ...frame, label: metadata.label, labelBlock: metadata.labelBlock, headerHeight: metadata.headerHeight, sideHeader: metadata.sideHeader }, style)
    },
    shape(marks, reference, fields, sourceBody, path) {
      const row = groupRow(reference)
      if (marks !== factory || fields.owner && (fields.owner.id !== row.metadata.id || fields.owner.role !== 'group')) refuse()
      if (path) {
        if (sourceBody !== 'derived' || fields.geometry.kind !== 'path' || fields.geometry.d !== groupLanePathData(path) || !row.metadata.poolLane && !row.metadata.sideHeader) refuse()
        const sourceCapture = sourceFields(write => visitShapeMarkFields(fields, write))
        const frame = (value: GroupLaneFrame): number => {
          for (const n of [value.x, value.y, value.width, value.height]) ;
          if (value.width < 0 || value.height < 0) refuse()
          return slab.appendBox({ owner: row.owner, role: 'group', ...rectangleFromSize(value.x, value.y, value.width, value.height) })
        }
        const mapped = mapGroupLanePathProgram(path, frame, value => slab.appendBox({ owner: row.owner, role: 'group', ...value }))
        const program: GroupLanePathProgram<number> = mapped.kind === 'side-band' ? mapped : ({ ...mapped, corners: ({ ...mapped.corners }), ...(mapped.kind === 'pool-lane-outline' ? { metadata: ({ ...(row.metadata.poolLane ? { poolLane: row.metadata.poolLane } : {}), ...(row.metadata.sideHeader ? { sideHeader: row.metadata.sideHeader } : {}) }) } : {}) })
        return storePending({ sourceCapture, kind: 'bound-group-path', owner: row.owner, box: row.box, id: fields.id, role: fields.role, paint: fields.paint, program })
      }
      if (fields.geometry.kind !== 'rect' && fields.geometry.kind !== 'line') refuse()
      return bindGroup(reference, factory.shape(fields), sourceBody)
    },
    text(marks, reference, fields) {
      const row = groupRow(reference), transform = fields.transform
      if (marks !== factory || fields.block !== row.metadata.labelBlock || fields.role !== 'group-header') refuse()
      if (transform && (!row.metadata.sideHeader || transform.kind !== 'rotate' || transform.angle !== -90 || transform.cx !== fields.x || transform.cy !== fields.y)) refuse()
      return bindGroup(reference, transform ? primitive({ kind: 'text', fields }, true) : factory.text(fields), 'derived')
    },
    band(marks, reference, recipe) {
      if (marks !== factory || !factory.graphHeaderBand) refuse()
      const value = factory.graphHeaderBand(recipe)
      if (recipe.side !== undefined) {
        const row = groupRow(reference), handle = requireHandle(value), index = handle.index, item = pending[index]!
        if (item.kind !== 'band' || row.metadata.sideHeader?.side !== recipe.side) refuse()
        const frame = slab.appendBox({ owner: row.owner, role: 'group', ...rectangleFromSize(recipe.x, recipe.y, recipe.width, recipe.height) })
        pending[index] = { ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }), kind: 'bound-group-path', owner: row.owner, box: row.box, id: recipe.id, role: 'group-header', paint: recipe.paint, program: ({ kind: 'side-band', frame, radius: recipe.radius, side: recipe.side }) }
        return handle
      }
      return bindGroup(reference, value, 'derived')
    },
  }
  const accountSourceConnector = <G extends object>(
    operation: G, kind: 'polyline' | 'path',
    samples: (visit: (point: Readonly<{ x: number; y: number }>) => boolean, reverse?: boolean) => boolean,
    provided: () => readonly ConnectorContourSemantics[] | undefined, hasCurves: () => boolean,
    sourceProgram: GraphConnectorSourceProgram, geometryProgram: GraphConnectorGeometryProgram,
  ): void => {
    let count = 0, first: Readonly<{ x: number; y: number }> | undefined, last: Readonly<{ x: number; y: number }> | undefined
    samples(point => { first ??= point; last = point; count++; return true })
    const contours = () => {
      const contour = readConnectorContour({
        first: () => first, last: () => last, closed: () => false, scalarLine: () => false,
        pairs(reverse, visit, proceed = true) {
          if (!proceed) return
          let previous: Readonly<{ x: number; y: number }> | undefined
          samples(point => { const keep = !previous || (reverse ? visit(point, previous) : visit(previous, point)); previous = point; return keep }, reverse)
        },
      })
      return contour ? [contour] : []
    }
    const input = sourceProgram(operation, provided())
    const normalized = normalizeConnectorSource(input, {
      topology(fields) {
        if (fields.route?.closed === true) throw new TypeError(`Connector "${fields.id}" ${kind === 'path' ? 'SVG close commands disagree with typed closed-contour semantics' : 'closed route topology requires path geometry'}`)
        return false
      },
      midMarkerId() { if (input.markers?.mid?.length) refuse(); return undefined },
      endpoints() { return { ...(first ? { start: { point: { ...first } } } : {}), ...(last ? { end: { point: { ...last } } } : {}) } },
      contours,
      hasCurves,
    })
    const readGeometry = (depth: number): void => {
      phaseAFields(write => geometryProgram(operation, operation, write), creationPay, depth, (key, value, childDepth) => {
        if (key === 'd') { if (value !== operation) refuse() }
        else if (key === 'points') { if (value !== operation) refuse(); phaseAProjectedPoints(count, samples, creationPay, childDepth) }
        else phaseAData(value, creationPay, childDepth)
      })
    }
    const { fields, endpoints, relationship, route, stroke, markerStart, midMarkers, markerEnd, labels, hit, identity, accessibility } = normalized
    const terminalInput = {
      geometry: fields.geometry, lineStyle: fields.lineStyle, endpoints, relationship, route, stroke,
      markers: { ...(markerStart ? { start: markerStart } : {}), mid: midMarkers, ...(markerEnd ? { end: markerEnd } : {}) },
      labels, hit, ...(fields.transform ? { transform: fields.transform } : {}), additionalDiagnostics: fields.terminalProjection?.diagnostics,
    }
    const deferred = shouldDeferConnectorTerminalProjection(terminalInput, () => kind)
    // Only original constructor field references are buffered, in their
    // source evaluation order. Geometry slots retain the emitted operation;
    // no terminal Scene or alternate sample/geometry record is constructed.
    const terminalFields = new Map<PropertyKey, unknown>()
    if (!deferred) visitConnectorTerminalProjectionFields(terminalInput, {
      kind: () => kind,
      endpoints: () => ({ starts: first ? [{ point: { ...first }, contourIndex: 0 }] : [], ends: last ? [{ point: { ...last }, contourIndex: 0 }] : [] }),
      midpoints: () => { if (midMarkers.length) refuse(); return [] },
    }, false, (key, value) => terminalFields.set(key, value))
    const readGeometryRecord = (value: object, depth: number): void => {
      phaseARecord(value, creationPay, depth, (field, childDepth, key) => {
        if (key === 'geometry') { if (field !== operation) refuse(); readGeometry(childDepth) }
        else phaseAData(field, creationPay, childDepth)
      })
    }
    const captured = sourceFields(write => visitConnectorMarkFields(fields, endpoints, relationship, route, stroke, markerStart, midMarkers, markerEnd, labels, hit, identity, accessibility, (key, value) => write(key, key === 'terminalProjection' && !deferred ? operation : value)), (key, value, depth) => {
      if (key === 'terminalProjection' && !deferred) {
        if (value !== operation) refuse()
        phaseAFields(write => { for (const [field, value] of terminalFields) write(field, value) }, creationPay, depth, (field, value, childDepth) => {
          if (field === 'geometry') { if (value !== operation) refuse(); readGeometry(childDepth) }
          else if (field === 'hit') { if (!value || typeof value !== 'object') refuse(); readGeometryRecord(value, childDepth) }
          else phaseAData(value, creationPay, childDepth)
        })
      } else if (key === 'route' || key === 'hit') {
        if (value !== route && value !== hit) refuse()
        readGeometryRecord(value as object, depth)
      } else phaseAData(value, creationPay, depth)
    }, false)
    if (captured && deferred && !payDeferredTerminalProjection(creationPay)) sourceUncertain = true
    if (!creationPay()) sourceUncertain = true
    // Retain only the original declaration/paint fields consumed by the full
    // checker. Routed endpoint coordinates remain solely in the operation;
    // companion anchors likewise remain in the source anchor column.
    const endpoint = (anchor: typeof endpoints.start) => { if (!anchor) return undefined; const { point: _point, ...declaration } = anchor; return (declaration) }
    const endpointFields = ({ from: endpoints.from, to: endpoints.to, ...(endpoints.start ? { start: endpoint(endpoints.start) } : {}), ...(endpoints.end ? { end: endpoint(endpoints.end) } : {}) })
    const labelFields = (labels.map(label => { const { anchor: _anchor, ...fields } = label; return (fields) }))
    const contourFields = (route.contours.map(contour => ({ closed: contour.closed, ...(contour.startTangent ? { startTangent: contour.startTangent } : {}), ...(contour.endTangent ? { endTangent: contour.endTangent } : {}) })))
    sourceConnectorReferences.set(operation, ({ read: ({ lineStyle: fields.lineStyle, endpoints: endpointFields, stroke, markers: ({ ...(markerStart ? { start: markerStart } : {}), mid: midMarkers, ...(markerEnd ? { end: markerEnd } : {}) }), labels: labelFields, route: ({ closed: route.closed, contours: contourFields }) }), labelCount: labels.length, markers: ({ ...(markerStart ? { start: markerStart } : {}), mid: midMarkers, ...(markerEnd ? { end: markerEnd } : {}) }), captured }))
  }
  const noteRow = (reference: number) => native?.notes.find(note => note.reference === reference) ?? refuse()
  const noteFactory: GraphStateNoteDrawingFactory<GraphToken | null, number> & { connection(reference: number): { points: Array<{ x: number; y: number }>; role: 'node' | 'group' } | undefined } = {
    metadata: reference => noteRow(reference).metadata,
    frame(reference) { const at = noteRow(reference).box; return { x: slab.boxes.x[at]!, y: slab.boxes.y[at]!, width: slab.boxes.width[at]!, height: slab.boxes.height[at]! } },
    anchor(reference) { const at = native!.noteInputs.notes[reference]!.textAnchor; if (at === undefined) refuse(); return { x: slab.points.x[at]!, y: slab.points.y[at]! } },
    connection(reference) {
      const note = noteRow(reference), row = native!.noteInputs.notes[reference]!, path = row.leader
      if (path === undefined) return undefined
      const start = slab.paths.pointStart[path]!, count = slab.paths.pointCount[path]!, points: Array<{ x: number; y: number }> = []
      for (let at = start; at < start + count; at++) { const p = { x: slab.points.x[at]!, y: slab.points.y[at]! }; sourcePointRefs.set(p, at); points.push(p) }
      return { points, role: note.targetKind }
    },
    shape(marks, reference, fields) {
      const note = noteRow(reference)
      if (marks !== factory || fields.role !== 'note' || fields.id !== `state-note:${note.metadata.id}:rect` || fields.geometry.kind !== 'polygon' || fields.geometry.points.length !== 5) refuse()
      const token = requireHandle(factory.shape(fields)), item = readPending(token)
      if (item.kind !== 'leaf' || item.token.kind !== 'shape') refuse()
      pending[token.index] = { ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }), kind: 'bound-note', reference, token: item.token }; return token
    },
    text(marks, reference, fields) {
      const note = noteRow(reference), row = native!.noteInputs.notes[reference]!
      if (marks !== factory || fields.role !== 'label' || fields.id !== `state-note:${note.metadata.id}:text` || fields.block !== row.textBlock || fields.anchor !== 'middle' || row.textAnchor === undefined || fields.x !== slab.points.x[row.textAnchor] || fields.y !== slab.points.y[row.textAnchor]) refuse()
      const token = requireHandle(factory.text(fields)), item = readPending(token)
      if (item.kind !== 'leaf' || item.token.kind !== 'text') refuse()
      pending[token.index] = { ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }), kind: 'bound-note', reference, token: item.token }; return token
    },
    leader(marks, reference, recipe) {
      const note = noteRow(reference), row = native!.noteInputs.notes[reference]!

      if (marks !== factory || row.leader === undefined || recipe.id !== `state-note:${note.metadata.id}:connector` || recipe.from !== note.metadata.target || recipe.to !== `state-note:${note.metadata.id}` || recipe.targetRole !== note.targetKind || recipe.paint.strokeDasharray !== '4 3') refuse()
      const start = slab.paths.pointStart[row.leader]!, count = slab.paths.pointCount[row.leader]!
      if (recipe.points.length !== count || recipe.points.some((p, at) => sourcePointRefs.get(p) !== start + at)) refuse()
      const identity = identities.find(recipe.id, 'edge')
      if (identity === undefined) refuse()
      const operation: NoteLeader = ({ owner: note.owner, identity, path: row.leader, sourceBox: note.box, targetOwner: note.targetOwner, targetKind: note.targetKind, id: recipe.id, from: recipe.from, to: recipe.to, paint: ({ ...recipe.paint }) })
      accountSourceConnector(operation, 'polyline', (visit, reverse = false) => {
        if (reverse) { for (let at = recipe.points.length - 1; at >= 0; at--) if (!visit(writtenPoint(recipe.points[at]!))) return false }
        else for (const point of recipe.points) if (!visit(writtenPoint(point))) return false
        return true
      }, () => undefined, () => false, geometry => graphStateNoteLeaderFields(recipe, geometry), (_d, points, write) => visitConnectorPolylineGeometryFields(points, write))
      return storePending({ kind: 'note-leader', reference, operation })
    },
  }
  const edgeFactory: GraphEdgeDrawingFactory<GraphToken | null, number> = {
    metadata: reference => native?.edges[reference]?.metadata ?? refuse(),
    points(reference) {
      const row = native?.source.edges[reference]
      if (!row) refuse()
      const start = slab.paths.pointStart[row.path]!, count = slab.paths.pointCount[row.path]!, values: Array<{ x: number; y: number }> = []
      for (let at = start; at < start + count; at++) { const value = { x: slab.points.x[at]!, y: slab.points.y[at]! }; sourcePointRefs.set(value, at); values.push(value) }
      return values
    },
    anchor: reference => { const row = native?.source.edges[reference]; if (!row) refuse(); return row.label === undefined ? undefined : native!.source.point(row.label) },
    block: reference => native?.source.edges[reference]?.labelBlock,
    connector(marks, reference, recipe, sourceProgram, geometryProgram) {
      const row = native?.source.edges[reference], occurrence = native?.occurrences.find(value => value.reference === reference)
      if (marks !== factory || !row || !occurrence || recipe.id !== occurrence.sceneId || recipe.publicId !== occurrence.publicId) refuse()
      if (recipe.geometry.kind === 'polyline') {
        const start = slab.paths.pointStart[row.path]!, count = slab.paths.pointCount[row.path]!
        if (recipe.geometry.points.length !== count || recipe.geometry.points.some((value, at) => sourcePointRefs.get(value) !== start + at)) refuse()
      }
      const token = connector(recipe, { owner: row.owner, path: row.path }), handle = storePending({ kind: 'bound-connector', token, reference })
      const operation = operations[token.index]!
      // Read the same original producer's samples; retain no geometry mirror.
      const samples = (visit: (point: Readonly<{ x: number; y: number }>) => boolean, reverse = false): boolean => {
        if (recipe.geometry.kind === 'polyline') {
          if (reverse) { for (let at = recipe.geometry.points.length - 1; at >= 0; at--) if (!visit(writtenPoint(recipe.geometry.points[at]!))) return false }
          else for (const point of recipe.geometry.points) if (!visit(writtenPoint(point))) return false
          return true
        }
        const commands = recipe.geometry.commands
        return visitProjectedConnectorPoints(commands.start, commands.segments, point => visit(writtenPoint(point)), .5, reverse)
      }
      accountSourceConnector(operation, recipe.geometry.kind, samples, () => recipe.geometry.kind === 'path' ? connectorPathContours(recipe.geometry.commands.start, recipe.geometry.commands.segments).map(contour => ({ ...contour, start: writtenPoint(contour.start), end: writtenPoint(contour.end) })) : undefined, () => recipe.geometry.kind === 'path' && recipe.geometry.commands.segments.some(segment => segment.kind !== 'line'), sourceProgram, geometryProgram)
      handle.connector = token
      return handle
    },
    text(marks, reference, fields) {
      const row = native?.source.edges[reference]
      if (marks !== factory || !row || fields.block !== row.labelBlock || !fields.block || fields.anchor !== 'middle') refuse()
      const anchor = row.label
      if (anchor !== undefined && (fields.x !== slab.points.x[anchor] || fields.y !== slab.points.y[anchor])) refuse()
      const point = anchor ?? slab.appendPoint({ owner: row.owner, role: 'text-anchor', x: fields.x, y: fields.y })
      const sourceCapture = sourceFields(write => visitTextMarkFields(fields, write))
      return storePending({ sourceCapture, kind: 'bound-leaf', leaf: ({ kind: 'prepared-text', owner: row.owner, id: fields.id, role: fields.role, block: fields.block, point, anchor: 'middle', paint: fields.paint, edgeReference: reference }) })
    },
  }
  const boundTitle = (title: RouteTitle, fields: Parameters<DrawingFactory<GraphToken | null>['text']>[0]): GraphToken => {
    if (!native || title !== native.title || fields.id !== 'diagram-title' || fields.role !== 'title' || fields.block !== title.block || fields.text !== title.text || fields.x !== slab.points.x[title.anchor] || fields.y !== slab.points.y[title.anchor] || fields.anchor !== 'middle') refuse()
    if (fields.attributes) ;
    for (const key of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (fields[key] !== undefined && fields[key] !== title.block[key]) refuse()
    const sourceCapture = sourceFields(write => visitTextMarkFields(fields, write))
    return storePending({ sourceCapture, kind: 'bound-leaf', leaf: ({ kind: 'prepared-text', owner: title.owner, id: fields.id, role: fields.role, point: title.anchor, block: title.block, anchor: fields.anchor, paint: fields.paint, ...(fields.attributes?.className ? { className: fields.attributes.className } : {}) }) })
  }
  const record = () => {
  if (!options.document) {
    if (!legacy) refuse()
    lowerGraphConnectorDrawing(factory, legacy, { visualLabels: options.visualLabels })
  } else {
    const document = legacy ? lowerGraphDrawing(factory, legacy) : native ? lowerRouteRectangleDrawing(factory, rectangles, diamonds, numerics, semanticPaths, images, icons, knownIcons, groupFactory, noteFactory, edgeFactory, boundTitle, native) : refuse()
    finalSourceHeader = (drawingHeaderFields(document.family, document.width, document.height, document.colors, document.transparent))
    sourceParts(document.parts)
    if (readPending(requireHandle(document.parts[0]!)).kind !== 'header' || readPending(requireHandle(document.parts.at(-1)!)).kind !== 'close') refuse()
    if (native) {
      const planned = new Map<string, IdentityEntry>()
      const identity = (id: string, role: IdentityEntry['role'], owner: number, className?: string): void => {
        const entry: IdentityEntry = { id, role, ...(className ? { classNames: className.split(' ') } : {}), ...(identities.entries[owner]!.id !== id || identities.entries[owner]!.role !== role ? { parent: owner } : {}) }
        const key = JSON.stringify([id, role]), prior = identities.find(id, role), old = prior === undefined ? planned.get(key) : identities.entries[prior]
        if (old && !matchesDrawingIdentity(old, entry)) throw new TypeError('Drawing diagnostic identity conflicts with an existing semantic owner')
        planned.set(key, entry)
      }
      const validate = (handle: GraphHandle, owner?: number): void => {
        const item = readPending(handle)
        if (item.kind === 'header' || item.kind === 'defs' || item.kind === 'close') return
        if (item.kind === 'note-group') {
          const note = native.notes.find(note => note.metadata.id === item.metadata.publicId)
          if (owner !== undefined || !note || item.metadata.id !== `state-note:${note.metadata.id}` || item.metadata.target !== note.metadata.target || item.metadata.side !== note.metadata.side) refuse()
          for (const child of item.children) validate(child.handle, note.owner)
          return
        }
        if (item.kind === 'bound-note' || item.kind === 'note-leader') {
          const note = noteRow(item.reference)
          if (owner !== note.owner) refuse()
          if (item.kind === 'bound-note') { identity(item.token.fields.id, item.token.fields.role, note.owner); return }
          const expected: IdentityEntry = { id: item.operation.id, role: 'edge', parent: note.owner, from: note.targetOwner, to: note.owner }, index = identities.find(item.operation.id, 'edge')
          if (index === undefined || !matchesDrawingIdentity(identities.entries[index]!, expected)) refuse()
          return
        }
        if (item.kind === 'subgraph-group') {
          const actual = nativeGroupOwners.get(item.metadata.publicId)
          if (actual === undefined || identities.entries[actual]?.parent !== owner) refuse()
          const row = native!.groups.find(group => group.owner === actual) ?? refuse()
          if (item.metadata.poolLane !== Boolean(row.metadata.poolLane) || item.metadata.sideHeader !== Boolean(row.metadata.sideHeader)) refuse()
          if (item.metadata.parentId !== (owner === undefined ? undefined : identities.entries[owner]?.id)) refuse()
          for (const child of item.children) validate(child.handle, actual)
          return
        }
        if (item.kind === 'bound-group-path') {
          if (owner !== item.owner || nativeGroupBoxes.get(item.box) !== owner) refuse()
          identity(item.id, item.role, owner); return
        }
        if (item.kind === 'bound-group') {
          if (owner !== item.owner || nativeGroupBoxes.get(item.box) !== owner) refuse()
          const token = item.token, fields = token.kind === 'band' ? token.path.recipe : token.fields
          identity(fields.id, token.kind === 'band' ? 'group-header' : token.fields.role, owner, token.kind !== 'band' ? token.fields.attributes?.className : undefined)
          return
        }
        if (item.kind === 'node-group') {
          const recipe = item.metadata, actual = nativeOwners.get(recipe.publicId)
          if (owner !== undefined || actual === undefined || recipe.role !== 'node' || !isClassicNumericNodeShape(recipe.shape) || recipe.semanticShape !== nativeMetadata.get(actual)?.semanticShape || !/^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/.test(recipe.className)) refuse()

          if (recipe.href && !isSafeActionHref(recipe.href)) refuse()
          for (const child of item.children) validate(child.handle, actual)
          return
        }
        if (item.kind === 'bound-connector') {
          const row = native.source.edges[item.reference], op = operations[item.token.index]
          if (owner !== undefined || !row || !op || op.identity !== row.owner || op.sourcePath !== row.path) refuse()
          return
        }
        if (item.kind === 'edge-label-group') {
          const token = item.connector.connector, op = token && operations[token.index]
          if (owner !== undefined || !op || op.metadata.id !== item.metadata.connectorSceneId || op.metadata.from !== item.metadata.from || op.metadata.to !== item.metadata.to) refuse()
          for (const child of item.children) validate(child.handle, op.identity)
          return
        }
        if (item.kind === 'glyph-group') {
          if (owner !== item.owner || nativeBoxes.get(item.box) !== owner || !isKnownIconNode(nativePrograms.get(item.box)!)) refuse()
          identity(item.recipe.id, 'icon', owner)
          for (const child of item.children) validate(child.handle, owner)
          return
        }
        if (item.kind === 'bound-glyph') {
          if (owner !== item.owner || nativeBoxes.get(item.box) !== owner || !isKnownIconNode(nativePrograms.get(item.box)!)) refuse()
          identity(item.id, 'icon', owner); return
        }
        if (item.kind === 'bound-icon') {
          if (owner !== item.owner || nativeBoxes.get(item.box) !== owner || !isUnknownIconNode(nativePrograms.get(item.box)!)) refuse()
          identity(item.fields.id, item.fields.role, item.owner); return
        }
        if (item.kind === 'bound-image') {
          if (owner !== item.owner || nativeBoxes.get(item.box) !== owner || !isOrdinaryImageNode(nativePrograms.get(item.box)!)) refuse()
          identity(item.recipe.id, 'icon', item.owner)
          for (const child of item.children) identity(child.node.id, child.node.role, item.owner)
          return
        }
        if (item.kind === 'bound-semantic-path') {
          if (owner !== item.owner || nativeBoxes.get(item.box) !== owner || slab.boxes.owner[item.box] !== owner || !isSemanticPathNodeBody(nativePrograms.get(item.box)!)) refuse()
          identity(item.fields.id, 'node', item.owner); return
        }
        if (item.kind === 'bound-outline') {
          if (owner !== item.owner || nativeBoxes.get(item.box) !== owner || slab.boxes.owner[item.box] !== owner || !nativePrograms.has(item.box) || !isNumericGraphNodeBody(nativePrograms.get(item.box)!)) refuse()
          identity(item.fields.id, 'node', item.owner); return
        }
        if (item.kind === 'bound-diamond') {
          if (owner !== item.owner || nativeBoxes.get(item.box) !== owner || slab.boxes.owner[item.box] !== owner || !nativeDiamondBoxes.has(item.box)) refuse()
          identity(item.id, 'node', item.owner); return
        }
        if (item.kind === 'bound-leaf') {
          const leaf = item.leaf
          if (leaf.kind === 'prepared-text') {
            if (leaf.edgeReference !== undefined) {
              const row = native.source.edges[leaf.edgeReference]
              if (!row || owner !== row.owner || leaf.owner !== row.owner || leaf.block !== row.labelBlock || row.label !== undefined && leaf.point !== row.label) refuse()
              identity(leaf.id, leaf.role, leaf.owner)
            } else if (owner !== undefined || !native.title || leaf.owner !== native.title.owner || leaf.point !== native.title.anchor || leaf.block !== native.title.block) refuse()
            return
          }
          if (owner !== leaf.owner || nativeBoxes.get(leaf.box) !== owner) refuse()
          identity(leaf.id, leaf.role, leaf.owner); return
        }
        if (item.kind !== 'leaf' || owner === undefined) refuse()
        if (item.token.kind === 'shape') {
          if (identities.entries[owner]?.role !== 'edge' || item.token.fields.geometry.kind !== 'rect' || item.token.fields.attributes?.className !== undefined && item.token.fields.attributes.className !== 'edge-label-halo') refuse()
        } else if (item.token.fields.attributes !== undefined || identities.entries[owner]?.role === 'node' && item.token.fields.block !== nativeBlocks.get(owner)) refuse()
        identity(item.token.fields.id, item.token.fields.role, owner, item.token.fields.attributes?.className)
      }
      for (const token of document.parts) validate(requireHandle(token))
      for (const entry of planned.values()) identities.intern(entry)
    }
    const declare = (handle: GraphHandle, parent?: number): void => {
      const item = readPending(handle)
      if (item.kind === 'note-group') { const owner = nativeNoteOwners.get(item.metadata.publicId); if (owner === undefined) refuse(); for (const child of item.children) declare(child.handle, owner); return }
      if (item.kind === 'node-group' || item.kind === 'subgraph-group') {
        const recipe = item.metadata

        const role = item.kind === 'node-group' ? item.metadata.role : 'group'
        const classNames = item.kind === 'node-group' ? item.metadata.className.split(' ') : [item.metadata.kind === 'subgraph' ? 'subgraph' : 'concurrency-region']
        const owner = native ? (item.kind === 'node-group' ? nativeOwners : nativeGroupOwners).get(recipe.publicId) ?? refuse() : identities.intern({ id: recipe.publicId, role, ...(parent !== undefined ? { parent } : {}), classNames })
        if (item.kind === 'node-group') {
          nodeShapes.set(owner, item.metadata.shape)
          if (item.metadata.semanticShape === 'doc') documentNodes.add(owner)
          if (item.metadata.semanticShape === 'div-rect' || item.metadata.semanticShape === 'lin-rect') decoratedRectangles.set(owner, 2)
          else if (item.metadata.semanticShape === 'win-pane') decoratedRectangles.set(owner, 3)
          if (item.metadata.shape === 'cylinder' && (item.metadata.semanticShape === undefined || item.metadata.semanticShape === 'cyl')) verticalCylinders.add(owner)
        }
        for (const child of item.children) declare(child.handle, owner)
      }
    }
    for (const token of document.parts) declare(requireHandle(token))
    const leafByHandle = new Map<GraphHandle, number>(), eventByLeaf = new Map<number, number>(), obligations: Array<{ label: GraphHandle; frame?: GraphHandle; owner: number; declaration: NonNullable<GraphNodeGroupRecipe<never>['labelObligation']> }> = []
    type SourceLeaf = Pick<GraphSourcePaintOccurrence, 'id' | 'role' | 'kind' | 'element' | 'sourceCapture'> & { owner?: Readonly<SceneOwner>; identity?: Readonly<SceneOwner> }
    const sourceDocument = (program: (write: MarkFieldWrite) => void): SourceLeaf => {
      let id: unknown, role: unknown, kind: unknown, element: unknown
      program((key, value) => { if (key === 'id') id = value; else if (key === 'role') role = value; else if (key === 'kind') kind = value; else if (key === 'element') element = value })
      if (typeof id !== 'string' || kind !== 'document' || role !== 'prelude' && role !== 'defs' && role !== 'chrome' || element !== 'open' && element !== 'definitions' && element !== 'close') refuse()
      return { kind, id, role, element }
    }
    const sourceLeaf = (item: PendingGraphItem): SourceLeaf | undefined => {
      switch (item.kind) {
        case 'header': return sourceDocument(write => visitDocumentOpenFields(header!, write))
        case 'defs': return sourceDocument(write => visitDefinitionsFields({ id: 'defs' }, write))
        case 'close': return sourceDocument(visitDocumentCloseFields)
        case 'leaf': case 'bound-note': return { kind: item.token.kind, id: item.token.fields.id, role: item.token.fields.role, owner: item.token.fields.owner }
        case 'bound-group-path': return { kind: 'shape', id: item.id, role: item.role }
        case 'bound-group': return item.token.kind === 'band' ? { kind: 'shape', id: item.token.path.recipe.id, role: 'group-header' } : { kind: item.token.kind, id: item.token.fields.id, role: item.token.fields.role, owner: item.token.fields.owner }
        case 'bound-glyph': return { kind: 'shape', id: item.id, role: 'icon', owner: { id: identities.entries[item.owner]!.id, role: 'node' } }
        case 'bound-icon': return { kind: 'text', id: item.fields.id, role: item.fields.role, owner: item.fields.owner }
        case 'bound-leaf': return { kind: item.leaf.kind === 'prepared-text' ? 'text' : 'shape', id: item.leaf.id, role: item.leaf.role }
        case 'bound-outline': case 'bound-semantic-path': return { kind: 'shape', id: item.fields.id, role: item.fields.role }
        case 'bound-diamond': return { kind: 'shape', id: item.id, role: 'node' }
        case 'band': return { kind: 'shape', id: item.path.recipe.id, role: 'group-header' }
        case 'document-path': return { kind: 'shape', id: item.metadata.id, role: item.metadata.role }
        case 'note-leader': return { kind: 'connector', id: item.operation.id, role: 'edge' }
        case 'connector': return { kind: 'connector', id: item.metadata.id, role: 'edge', identity: { id: item.metadata.publicId, role: 'edge' } }
        case 'bound-connector': { const metadata = operations[item.token.index]!.metadata; return { kind: 'connector', id: metadata.id, role: 'edge', identity: { id: metadata.publicId, role: 'edge' } } }
        case 'node-group': case 'note-group': case 'subgraph-group': case 'edge-label-group': case 'bound-image': case 'glyph-group': return undefined
      }
    }
    const sourceGroups: DirectPaintGroupRead[] = [], sourceContexts: Readonly<ReturnType<typeof directPaintGroupContext>>[] = []
    const emptySourceContext = (directPaintGroupContext([]))
    const pushSourceGroup = (group: DirectPaintGroupRead): void => {
      sourceGroups.push(group)
      const context = directPaintGroupContext(sourceGroups)
      sourceContexts.push((context))
    }
    const popSourceGroup = (): void => { sourceGroups.pop(); sourceContexts.pop() }
    const sourceOccurrence = (leaf: SourceLeaf, key: string, ancestors: readonly Readonly<SceneOwner>[], eventStart: number, eventEnd: number): void => {
      const owner = leaf.owner ?? ancestors.at(-1) ?? leaf.identity ?? { id: leaf.id, role: leaf.role }
      const context = sourceContexts.at(-1) ?? emptySourceContext
      sourceOccurrences.push(({ context: (context), kind: leaf.kind, id: leaf.id, role: leaf.role, ...(leaf.element ? { element: leaf.element } : {}),
        key, order: sourceOccurrences.length, ...(leaf.sourceCapture === undefined ? {} : { sourceCapture: leaf.sourceCapture }), owner: ({ id: owner.id, role: owner.role }), ancestors, eventStart, eventEnd }))
    }
    const emptySourceAncestors: readonly Readonly<SceneOwner>[] = ([])
    const flatten = (handle: GraphHandle, key: string, indent = 0, owner?: number, ancestors = emptySourceAncestors): void => {
      const item = readPending(handle), eventStart = events.length
      flattenItem(handle, item, key, indent, owner, ancestors, eventStart)
      const leaf = sourceLeaf(item)
      if (leaf) sourceOccurrence({ ...leaf, ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }) }, key, ancestors, eventStart, events.length)
    }
    const flattenItem = (handle: GraphHandle, item: PendingGraphItem, key: string, indent: number, owner: number | undefined, ancestors: readonly Readonly<SceneOwner>[], eventStart: number): void => {
      if (item.kind === 'header' || item.kind === 'close') return
      if (item.kind === 'defs') { events.push(({ kind: 'defs', indent })); return }
      if (item.kind === 'bound-note') {
        const note = noteRow(item.reference), row = native!.noteInputs.notes[item.reference]!
        if (owner !== note.owner) refuse()
        let event: Readonly<{ kind: 'leaf' | 'surface'; index: number }>
        if (item.token.kind === 'shape') event = appendLeaf(item.token, note.owner, undefined, note.box)
        else {
          const fields = item.token.fields, anchor = row.textAnchor, block = fields.block
          if (anchor === undefined || block !== row.textBlock || !block || fields.x !== slab.points.x[anchor] || fields.y !== slab.points.y[anchor]) refuse()
          let textIndex = textIndices.get(block)
          if (textIndex === undefined) { textIndex = texts.length; texts.push(block); textIndices.set(block, textIndex) }
          const identity = identities.find(fields.id, fields.role)
          if (identity === undefined) refuse()
          labelOperations.push({ kind: 'prepared-text', owner: note.owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'point', index: anchor }, text: textIndex, anchor: fields.anchor, paint: fields.paint })
          event = { kind: 'leaf', index: labelOperations.length - 1 }
        }
        events.push(({ ...event, indent, sourceBox: note.box })); return
      }
      if (item.kind === 'note-leader') {
        const note = noteRow(item.reference), row = native!.noteInputs.notes[item.reference]!, operation = item.operation
        if (owner !== note.owner || row.leader === undefined || operation.path !== row.leader || operation.owner !== note.owner || identities.entries[operation.identity]?.id !== operation.id) refuse()
        noteLeaders.push(operation)
        events.push(({ kind: 'connector', index: noteLeaders.length - 1, noteLeader: true, sourceBox: note.box, indent })); return
      }
      if (item.kind === 'bound-group-path') {
        if (owner !== item.owner || nativeGroupBoxes.get(item.box) !== owner) refuse()
        const identity = identities.find(item.id, item.role) ?? refuse()
        surfaces.push(({ kind: 'group-lane-path', owner, sourceBox: item.box, identity, diagnosticIdentity: ({ id: item.id, role: item.role }), program: item.program, paint: item.paint }))
        events.push(({ kind: 'surface', index: surfaces.length - 1, indent, sourceBox: item.box })); return
      }
      if (item.kind === 'bound-group') {
        if (owner !== item.owner || nativeGroupBoxes.get(item.box) !== owner) refuse()
        const token = item.token
        let event: Readonly<{ kind: 'leaf' | 'surface'; index: number }>
        if (token.kind === 'text' && token.fields.transform) {
          const fields = token.fields, transform = fields.transform!
          if (transform.kind !== 'rotate' || transform.angle !== -90 || transform.cx !== fields.x || transform.cy !== fields.y || !fields.block) refuse()
          const identity = identities.find(fields.id, fields.role) ?? refuse()
          const point = slab.appendPoint({ owner, role: 'text-anchor', x: fields.x, y: fields.y })
          let textIndex = textIndices.get(fields.block)
          if (textIndex === undefined) { textIndex = texts.length; texts.push(fields.block); textIndices.set(fields.block, textIndex) }
          labelOperations.push({ kind: 'prepared-text', owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'point', index: point }, text: textIndex, anchor: fields.anchor, rotation: -90, paint: fields.paint })
          event = { kind: 'leaf', index: labelOperations.length - 1 }
        } else if (item.sourceBody === 'full-frame') {
          if (token.kind !== 'shape' || token.fields.geometry.kind !== 'rect') refuse()
          const geometry = token.fields.geometry, fields = token.fields
          if (geometry.x !== slab.boxes.x[item.box] || geometry.y !== slab.boxes.y[item.box] || geometry.width !== slab.boxes.width[item.box] || geometry.height !== slab.boxes.height[item.box]) refuse()
          const identity = identities.find(fields.id, fields.role)
          if (identity === undefined) refuse()
          labelOperations.push({ kind: 'rect', owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'box', index: item.box }, paint: fields.paint, ...(geometry.rx !== undefined ? { rx: geometry.rx } : {}), ...(geometry.ry !== undefined ? { ry: geometry.ry } : {}) })
          event = { kind: 'leaf', index: labelOperations.length - 1 }
        } else event = appendLeaf(token, owner, undefined, item.box)
        events.push(({ ...event, indent, sourceBox: item.box })); return
      }
      if (item.kind === 'bound-outline') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const fields = item.fields, geometry = fields.geometry
        const pieces = geometry.kind === 'compound' ? geometry.children : [geometry]
        const childCount = compoundCount(pieces.length), sourcePaint = fields.paint
        for (const [childIndex, piece] of pieces.entries()) {
          const compound = geometry.kind === 'compound' ? ({ diagnosticIdentity: ({ id: fields.id, role: fields.role }), childIndex, childCount, sourcePaint, sourceGeometryFields: sourceGeometrySignatureFields(piece), ...(fields.childPaints ? { sourceChildPaints: fields.childPaints } : {}) }) : undefined
          let event: Readonly<{ kind: 'leaf' | 'surface'; index: number }>
          if (childIndex === 0 && item.sourceBody === 'full-frame') {
            // Source provenance selects reuse; equality only rejects drift.
            if (piece.kind !== 'rect' || piece.x !== slab.boxes.x[item.box] || piece.y !== slab.boxes.y[item.box] || piece.width !== slab.boxes.width[item.box] || piece.height !== slab.boxes.height[item.box]) refuse()
            const identity = identities.find(fields.id, fields.role)
            if (identity === undefined) refuse()
            labelOperations.push({ kind: 'rect', owner: item.owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'box', index: item.box }, paint: fields.childPaints?.[childIndex] ?? fields.paint, ...(piece.rx !== undefined ? { rx: piece.rx } : {}), ...(piece.ry !== undefined ? { ry: piece.ry } : {}) })
            event = { kind: 'leaf', index: labelOperations.length - 1 }
          } else {
            event = appendLeaf({ kind: 'shape', fields: { id: fields.id, role: fields.role, geometry: piece, paint: fields.childPaints?.[childIndex] ?? fields.paint, ...(fields.solidFill ? { solidFill: true } : {}) } }, item.owner, compound, item.box)
          }
          events.push(({ ...event, indent, sourceBox: item.box, ...(fields.solidFill ? { sourceSolidFill: true as const } : {}), ...(compound ? { compound } : {}) }))
        }
        return
      }
      if (item.kind === 'bound-diamond') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const identity = identities.find(item.id, 'node')
        if (identity === undefined) refuse()
        const pointStart = slab.points.length
        for (const vertex of item.vertices) slab.appendPoint({ owner: item.owner, role: 'shape-vertex', x: vertex.x, y: vertex.y })
        const path = slab.appendPath({ owner: item.owner, pointStart, pointCount: 4 })
        surfaces.push(({ kind: 'polygon', owner: item.owner, identity, sourceBox: item.box, path, diagnosticIdentity: ({ id: item.id, role: 'node' }), paint: item.paint }))
        events.push(({ kind: 'surface', index: surfaces.length - 1, indent, sourceBox: item.box })); return
      }
      if (item.kind === 'bound-leaf') {
        const leaf = item.leaf, identity = identities.find(leaf.id, leaf.role)
        if (identity === undefined) refuse()
        const base = { owner: leaf.owner, identity, diagnosticIdentity: { id: leaf.id, role: leaf.role }, paint: leaf.paint, ...(leaf.className ? { className: leaf.className } : {}) }
        if (leaf.kind === 'rect') labelOperations.push({ ...base, kind: 'rect', primitive: { kind: 'box', index: leaf.box }, rx: leaf.rx, ry: leaf.ry })
        else {
          let textIndex = textIndices.get(leaf.block)
          if (textIndex === undefined) { textIndex = texts.length; texts.push(leaf.block); textIndices.set(leaf.block, textIndex) }
          labelOperations.push({ ...base, kind: 'prepared-text', primitive: { kind: 'point', index: leaf.point }, text: textIndex, anchor: leaf.anchor })
        }
        const index = labelOperations.length - 1
        leafByHandle.set(handle, index); eventByLeaf.set(index, events.length)
        events.push(({ kind: 'leaf', index, indent })); return
      }
      if (item.kind === 'glyph-group') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const recipe = item.recipe, pose = slab.appendBox({ owner, role: 'region', ...rectangleFromSize(recipe.x, recipe.y, recipe.size, recipe.size) })
        const wrapper: GraphWrapper = ({ kind: 'icon', owner, diagnosticId: recipe.id, className: 'flowchart-icon', icon: ({ source: recipe.icon, box: pose }) })
        events.push(({ kind: 'open', wrapper, indent, sourceBox: item.box }))
        const childAncestors = ([...ancestors, ({ id: recipe.id, role: 'icon' as const })])
        if (item.sourceContext) pushSourceGroup(item.sourceContext)
        for (const [index, child] of item.children.entries()) {
          const glyph = readPending(child.handle)
          if (glyph.kind !== 'bound-glyph' || glyph.owner !== owner || glyph.pose !== recipe) refuse()
          const eventStart = events.length
          const identity = identities.find(glyph.id, 'icon')
          if (identity === undefined) refuse()
          surfaces.push(({ kind: 'curated-icon', owner, identity, sourceBox: item.box, diagnosticIdentity: ({ id: glyph.id, role: 'icon' }), paint: glyph.paint, program: glyph.geometry.d, pose }))
          events.push(({ kind: 'surface', index: surfaces.length - 1, indent, inline: true, sourceBox: item.box }))
          sourceOccurrence({ kind: 'shape', id: glyph.id, role: 'icon', owner: identities.entries[owner]!, ...(glyph.sourceCapture === undefined ? {} : { sourceCapture: glyph.sourceCapture }) }, `${key}.${index}`, childAncestors, eventStart, events.length)
        }
        if (item.sourceContext) popSourceGroup()
        events.push(({ kind: 'close', indent, inline: true, sourceBox: item.box })); return
      }
      if (item.kind === 'bound-icon') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const fields = item.fields, block = fields.block!, identity = identities.find(fields.id, fields.role)
        if (identity === undefined) refuse()
        const point = slab.appendPoint({ owner: item.owner, role: 'text-anchor', x: fields.x, y: fields.y })
        let textIndex = textIndices.get(block)
        if (textIndex === undefined) { textIndex = texts.length; texts.push(block); textIndices.set(block, textIndex) }
        labelOperations.push({ kind: 'prepared-text', owner: item.owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'point', index: point }, text: textIndex, anchor: fields.anchor, paint: fields.paint, className: 'flowchart-icon-fallback', baselineShift: 0, dataIcon: fields.attributes!.data!.icon })
        const index = labelOperations.length - 1
        leafByHandle.set(handle, index); eventByLeaf.set(index, events.length)
        events.push(({ kind: 'leaf', index, indent })); return
      }
      if (item.kind === 'bound-image') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const recipe = item.recipe, frame = recipe.imageFrame, imageOwner = item.owner
        const wrapper: GraphWrapper = ({ kind: 'image', owner: imageOwner, diagnosticId: recipe.id, className: 'flowchart-image-placeholder', image: ({ source: recipe.source, width: frame.width, height: frame.height, pos: frame.pos, constraint: frame.constraint }) })
        events.push(({ kind: 'open', wrapper, indent, sourceBox: item.box }))
        const frameFields = item.children[0].node, sunFields = item.children[1].node, pathFields = item.children[2].node
        const body = appendLeaf({ kind: 'shape', fields: frameFields }, imageOwner, undefined, item.box)
        events.push(({ ...body, indent, inline: true, sourceBox: item.box }))
        const sun = appendLeaf({ kind: 'shape', fields: sunFields }, imageOwner, undefined, item.box)
        events.push(({ ...sun, indent, inline: true, sourceBox: item.box }))
        const vertex = (value: Readonly<{ x: number; y: number }>) => slab.appendPoint({ owner: imageOwner, role: 'shape-vertex', x: value.x, y: value.y }), v = pathFields.geometry.vertices
        surfaces.push(({ kind: 'image-landscape', owner: imageOwner, identity: identities.intern({ id: pathFields.id, role: pathFields.role, parent: imageOwner }), diagnosticIdentity: ({ id: pathFields.id, role: pathFields.role }), sourceBox: item.box, paint: pathFields.paint, vertices: ([vertex(v[0]), vertex(v[1]), vertex(v[2]), vertex(v[3]), vertex(v[4])] as const) }))
        events.push(({ kind: 'surface', index: surfaces.length - 1, indent, inline: true, sourceBox: item.box }), ({ kind: 'close', indent, inline: true, sourceBox: item.box }))
        const imageAncestors = ([...ancestors, ({ id: recipe.id, role: 'icon' as const })]), semanticOwner = identities.entries[imageOwner]!
        if (item.sourceContext) pushSourceGroup(item.sourceContext)
        for (const [at, child] of item.children.entries()) sourceOccurrence({ kind: 'shape', id: child.node.id, role: child.node.role, owner: semanticOwner, ...(item.sourceChildCaptures ? { sourceCapture: item.sourceChildCaptures[at] } : {}) }, `${key}.${at}`, imageAncestors, eventStart + 1 + at, eventStart + 2 + at)
        if (item.sourceContext) popSourceGroup()
        return
      }
      if (item.kind === 'bound-semantic-path') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const pathOwner = owner, fields = item.fields, geometry = fields.geometry, sourcePaint = fields.paint
        const append = (program: SemanticNodePathProgram<Readonly<{ x: number; y: number }>>, childIndex?: number): void => {
          const identity = identities.intern({ id: fields.id, role: 'node', parent: pathOwner }), compound = childIndex === undefined ? undefined : ({ diagnosticIdentity: ({ id: fields.id, role: fields.role }), childIndex, childCount: 3 as const, sourcePaint, sourceGeometryFields: sourcePathSignatureFields(program), ...(fields.childPaints ? { sourceChildPaints: fields.childPaints } : {}) })
          const vertex = (value: Readonly<{ x: number; y: number }>) => slab.appendPoint({ owner: pathOwner, role: 'shape-vertex', x: value.x, y: value.y })
          const refs = mapSemanticPathProgram(program, vertex, value => point(value, pathOwner, true))
          surfaces.push(({ kind: 'semantic-path', owner: pathOwner, sourceBox: item.box, ...(childIndex ? {} : { identity }), diagnosticIdentity: ({ id: fields.id, role: fields.role }), paint: childIndex === undefined ? sourcePaint : fields.childPaints![childIndex]!, program: refs, ...(compound ? { compound } : {}) }))
          events.push(({ kind: 'surface', index: surfaces.length - 1, indent, sourceBox: item.box, ...(compound ? { compound } : {}) }))
        }
        if (geometry.kind === 'compound') for (const [at, path] of geometry.children.entries()) append(path.program, at)
        else append(geometry.program)
        return
      }
      if (item.kind === 'bound-connector') {
        events.push(({ kind: 'connector', index: item.token.index, indent })); return
      }
      if (item.kind === 'connector') {
        const actual = connector(item.metadata); handle.connector = actual
        events.push(({ kind: 'connector', index: actual.index, indent })); return
      }
      if (item.kind === 'document-path') {
        if (owner === undefined || !documentNodes.has(owner)) throw new TypeError('Document path requires its declared document node owner')
        const documentOwner = owner, recipe = item.metadata, geometry = recipe.geometry
        const identity = identities.intern({ id: recipe.id, role: recipe.role, parent: documentOwner })
        const vertex = (value: Readonly<{ x: number; y: number }>) => slab.appendPoint({ owner: documentOwner, role: 'shape-vertex', x: value.x, y: value.y })
        const surface: GraphSurface = ({ kind: 'document-path', owner, identity, diagnosticIdentity: ({ id: recipe.id, role: recipe.role }), paint: recipe.paint, start: vertex(geometry.start), topRight: vertex(geometry.topRight), rightShoulder: vertex(geometry.rightShoulder), firstControl: point(geometry.firstControl, owner, true), middle: vertex(geometry.middle), secondControl: point(geometry.secondControl, owner, true), leftShoulder: vertex(geometry.leftShoulder) })
        surfaces.push(surface); events.push(({ kind: 'surface', index: surfaces.length - 1, indent })); return
      }
      if (item.kind === 'leaf' || item.kind === 'band') {
        const token = item.kind === 'leaf' ? item.token : { kind: 'band' as const, path: item.path }
        if (owner === undefined) {
          if (token.kind === 'band') refuse()
          owner = identities.intern({ id: token.fields.id, role: token.fields.role, ...(token.fields.attributes?.className ? { classNames: token.fields.attributes.className.split(' ') } : {}) })
        }
        if (token.kind === 'shape' && token.fields.geometry.kind === 'compound') {
          const fields = token.fields, geometry = token.fields.geometry
          if (geometry.kind !== 'compound') refuse()
          const childCount: 2 | 3 | 5 = geometry.children.length === 2 ? 2 : geometry.children.length === 3 ? 3 : 5, sourcePaint = fields.paint
          if (childCount === 2 && geometry.children[0]!.kind === 'rect' && decoratedRectangles.get(owner) !== 2) throw new TypeError('Only the declared decorated rectangle admits this two-child compound')
          if (childCount === 3 && nodeShapes.get(owner) !== 'subroutine' && decoratedRectangles.get(owner) !== 3) throw new TypeError('Only the actual subroutine or window-pane producer admits this three-child compound')
          if (childCount === 5 && !verticalCylinders.has(owner)) throw new TypeError('Only the actual vertical cylinder producer admits this five-child compound')
          for (const [childIndex, child] of geometry.children.entries()) {
            const { childPaints, ...common } = fields
            const piece: LabelToken = { kind: 'shape', fields: { ...common, geometry: child, paint: childPaints?.[childIndex] ?? fields.paint } }
            const compound = ({ diagnosticIdentity: ({ id: fields.id, role: fields.role }), childIndex, childCount, sourcePaint, sourceGeometryFields: sourceGeometrySignatureFields(child), ...(fields.childPaints ? { sourceChildPaints: fields.childPaints } : {}) })
            events.push(({ ...appendLeaf(piece, owner, compound), indent, compound }))
          }
        } else {
          const event = appendLeaf(token, owner)
          if (event.kind === 'leaf') { leafByHandle.set(handle, event.index); eventByLeaf.set(event.index, events.length) }
          events.push(({ ...event, indent }))
        }
        return
      }
      if (item.kind === 'bound-glyph') throw new TypeError('Owned glyph children require their actual artwork group')
      let wrapper: GraphWrapper, childOwner: number | undefined
      if (item.kind === 'node-group') {
        const recipe = item.metadata
        if (recipe.labelObligation && item.labelChild) {
          const declaration = recipe.labelObligation, label = readPending(item.labelChild)
          if (declaration.id !== recipe.publicId || declaration.frame !== 'node' || !recipe.label.trim()
            || item.children.filter(child => child.handle === item.labelChild).length !== 1
            || label.kind !== 'leaf' || label.token.kind !== 'text') throw new TypeError('Node label obligation requires its unique actual prepared-text child')
          for (const value of Object.values(declaration.available)) ;
          if (declaration.available.width < 0 || declaration.available.height < 0) refuse()
          const frame = item.frameChild && item.children.filter(child => child.handle === item.frameChild).length === 1 ? item.frameChild : undefined
          obligations.push({ label: item.labelChild, ...(frame ? { frame } : {}), owner: identities.find(recipe.publicId, recipe.role)!, declaration })
        }
        if (!/^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/.test(recipe.className)) refuse()
        const status = recipe.channels?.status
        if (recipe.channels && (Object.keys(recipe.channels).some(key => key !== 'status') || !(recipe.shape === 'state-start' && status === 'start' || recipe.shape === 'state-end' && status === 'end'))) refuse()

        if (recipe.href && !isSafeActionHref(recipe.href)) refuse()
        wrapper = ({ kind: recipe.role, owner: identities.find(recipe.publicId, recipe.role)!, diagnosticId: recipe.id, publicId: recipe.publicId, className: recipe.className, label: recipe.label, shape: recipe.shape, ...(status === 'start' || status === 'end' ? { sourceChannels: ({ status }) } : {}), ...(recipe.semanticShape ? { semanticShape: recipe.semanticShape } : {}), ...(recipe.href ? { href: recipe.href } : {}), ...(recipe.floatingNoteId !== undefined ? { floatingNoteId: recipe.floatingNoteId } : {}) })
      } else if (item.kind === 'note-group') {
        const recipe = item.metadata, owner = nativeNoteOwners.get(recipe.publicId)
        if (owner === undefined) refuse()
        wrapper = ({ kind: 'note', owner, diagnosticId: recipe.id, publicId: recipe.publicId, className: 'state-note', target: recipe.target, side: recipe.side })
      } else if (item.kind === 'subgraph-group') {
        const recipe = item.metadata
        if (recipe.label !== undefined) ;
        if (recipe.parentId !== undefined) ;
        wrapper = ({ kind: recipe.kind, owner: identities.find(recipe.publicId, 'group')!, diagnosticId: recipe.id, publicId: recipe.publicId, ...(recipe.label !== undefined ? { label: recipe.label } : {}), ...(recipe.parentId ? { parentId: recipe.parentId } : {}) })
      } else {
        const recipe = item.metadata, actual = item.connector.connector
        const op = operations[actual!.index]!
        if (op.metadata.id !== recipe.connectorSceneId || op.metadata.from !== recipe.from || op.metadata.to !== recipe.to) refuse()
        const from = identities.find(recipe.from, endpointRoles.get(recipe.from) ?? 'node')!, to = identities.find(recipe.to, endpointRoles.get(recipe.to) ?? 'node')!
        childOwner = native ? op.identity : undefined
        wrapper = ({ kind: 'edge-label', owner: identities.intern({ id: recipe.id, role: 'edge-label', from, to, classNames: ['edge-label'] }), diagnosticId: recipe.id, label: recipe.label, from: recipe.from, to: recipe.to })
      }
      events.push(({ kind: 'open', wrapper, indent }))
      const sourceIdentity: Readonly<SceneOwner> = ({ id: item.sourceGroupCaptured === false ? wrapper.diagnosticId : wrapper.publicId ?? wrapper.diagnosticId, role: wrapper.kind === 'subgraph' || wrapper.kind === 'concurrency-region' ? 'group' : wrapper.kind === 'image' ? 'icon' : wrapper.kind })
      const childAncestors = ([...ancestors, sourceIdentity])
      if (item.sourceContext) pushSourceGroup(item.sourceContext)
      for (const [at, child] of item.children.entries()) flatten(child.handle, `${key}.${at}`, indent + child.indent, childOwner ?? wrapper.owner, childAncestors)
      if (item.sourceContext) popSourceGroup()
      events.push(({ kind: 'close', indent }))
    }
    for (const [at, token] of document.parts.entries()) flatten(requireHandle(token), `scene.${at}`)
    for (const binding of obligations) {
      const labelIndex = leafByHandle.get(binding.label), label = readPending(binding.label)
      if (labelIndex === undefined || label.kind !== 'leaf' || label.token.kind !== 'text') continue
      const frame = binding.frame && readPending(binding.frame), frameIndex = binding.frame && leafByHandle.get(binding.frame), declared = binding.declaration.available
      const geometry = frame?.kind === 'leaf' && frame.token.kind === 'shape' ? frame.token.fields.geometry : undefined
      const sourceMatches = frame?.kind === 'bound-leaf' && frame.leaf.kind === 'rect' ? slab.boxes.x[frame.leaf.box] === declared.x && slab.boxes.y[frame.leaf.box] === declared.y && slab.boxes.width[frame.leaf.box] === declared.width && slab.boxes.height[frame.leaf.box] === declared.height : geometry?.kind === 'rect' && geometry.x === declared.x && geometry.y === declared.y && geometry.width === declared.width && geometry.height === declared.height
      const operation = frameIndex === undefined ? undefined : labelOperations[frameIndex]
      const availableOperation = sourceMatches && operation?.kind === 'rect' && operation.owner === binding.owner && labelOperations[labelIndex]!.owner === binding.owner ? frameIndex : undefined
      const obligation: GraphLabelObligation = ({ id: binding.declaration.id, frame: 'node', declaredAvailable: declared, declaredPlacement: ({ x: label.token.fields.x, y: label.token.fields.y }), ...(availableOperation !== undefined ? { availableOperation } : {}) })
      const eventIndex = eventByLeaf.get(labelIndex)!
      events[eventIndex] = ({ ...events[eventIndex]!, labelObligation: obligation })
    }
    // No pending topology or raw recipe is exposed by the sealed request.
    pending.length = 0
  }
  if (!colors) refuse()
  const labelList = options.visualLabels ? createLeafPaintList(slab, identities, texts, labelOperations) : undefined
  const sourceGeometry = labelList ? labelList.geometry : slab
  const result = ({ data: { kind: 'record' as const, resources: originalMarkers, connectors: sourceConnectorReferences, ...(finalSourceHeader ? { finalHeader: finalSourceHeader } : {}), ...(native && options.document ? { initialHeader: (drawingHeaderFields(resolvedRenderExecutionPlanOf(native.request).family.id, width, height, native.colors, transparent)) } : {}) }, drawing: native, paint: undefined as { work: GraphCreationPaintWork; program: GraphSourcePaintProgram } | undefined, geometry: sourceGeometry, identities: identities.entries, operations: (operations), noteLeaders: (noteLeaders), markers: (markers), colors, ...(labelList ? { labelList } : {}), labelGroups: (labelGroups), ...(options.document ? { header: header!, events: (events), surfaces: (surfaces) } : {}) })
  if (options.document) {
    if (!compiledHeader) refuse()
    const visitLabels: PaintLabelVisitor | undefined = native ? visit => {
      const frame = (row: RouteRectangleDrawing['nodes'][number]) => ({ x: slab.boxes.x[row.box]!, y: slab.boxes.y[row.box]!, width: slab.boxes.width[row.box]!, height: slab.boxes.height[row.box]!, shape: row.metadata.shape, semanticShape: row.metadata.semanticShape, borders: row.metadata.borders, inlineStyle: row.metadata.inlineStyle })
      for (const row of native.nodes) {
        if (!row.metadata.label.trim()) continue
        const at = projectedNodeLabelPoint({ nodeFrame: frame, nodeBlock: node => node.metadata.labelBlock, image: node => node.metadata.image, icon: node => node.metadata.icon, imageFrame: node => node.metadata.imageFrame }, row)
        const fields = retainedLabelGeometry(row.metadata.labelBlock, at.x, at.y, frame(row))
        visit(row.metadata.id, fields.labelBounds, fields.labelContainer)
      }
    } : undefined
    result.paint = ({ work: ({ scope: 'partial-source-creation', operations: sourceWork.operations, exhausted: sourceWork.exhausted, complete: false, initialHeaderCaptured, uncertain: sourceUncertain }),
      program: ({ header: compiledHeader, ...(capturedHeader ? { capturedHeader } : {}), occurrences: (sourceOccurrences), ...(visitLabels ? { visitLabels } : {}) }) })
  }
  return result
  }
  return native ? native.source.withJournal(() => withDeferredTerminalProjections(record)) : record()
}


/** The actual current-order connector slice; explicit visual label selection. */
export function recordGraphConnectors(context: RenderContext<PositionedGraph>, source: string, options: Readonly<{ visualLabels: boolean }>): RecordedGraphConnectors { only(options, ['visualLabels']); return recordGraph({ kind: 'positioned', context }, source, { visualLabels: options.visualLabels }) }
/** Entire admitted drawing, one producer invocation and one request store. */
export function recordGraphDocument(context: RenderContext<PositionedGraph>, source: string): RecordedGraphDocument { return recordGraph({ kind: 'positioned', context }, source, { visualLabels: true, document: true }) as RecordedGraphDocument }
/** The original selected backend proves its writer before actual drawing.
 * The report owns its once-only conformance execution and failure lifetime. */
function assertDrawingBackendConformance(request: ResolvedRenderRequest): void {
  const plan = resolvedRenderExecutionPlanOf(request)
  withTextMeasurementExecution(plan.textMeasurement, () => {
    if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
  })
}
/** Authentic same-slab source boundary. Caller-owned stores or structural
 * PositionedGraph projections cannot select geometry or identity context. */
function constructRouteGraphDocument(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, boundary: 'record', afterTitle?: (title: RouteTitle | undefined) => void): RecordedGraphDocument
function constructRouteGraphDocument(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, boundary: 'final', afterTitle?: (title: RouteTitle | undefined) => void): WrittenGraphDocument
function constructRouteGraphDocument(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, boundary: 'record' | 'final', afterTitle?: (title: RouteTitle | undefined) => void): RecordedGraphDocument | WrittenGraphDocument {
  const prepared = prepareRouteRectangleDrawing(state, canvas, request)
  predeclareRouteDrawing(state.placement.identities, prepared)
  const checkpoint = state.checkpoint()
  try {
    const title = applyRouteTitle(state, canvas, request)
        afterTitle?.(title)
    if (boundary === 'final') assertDrawingBackendConformance(request)
    const result = finishRouteGraphDrawing(prepared, request, boundary, title)
        state.commit(checkpoint)
    return result
  } catch (error) {
    state.rollback(checkpoint)
    throw error
  }
}
/** Shared original final drawing work; projection stays in its source owner. */
function finishRouteGraphDrawing(prepared: RouteRectangleDrawing, request: ResolvedRenderRequest, boundary: 'record', title: RouteTitle | undefined): RecordedGraphDocument
function finishRouteGraphDrawing(prepared: RouteRectangleDrawing, request: ResolvedRenderRequest, boundary: 'final', title: RouteTitle | undefined): WrittenGraphDocument
function finishRouteGraphDrawing(prepared: RouteRectangleDrawing, request: ResolvedRenderRequest, boundary: 'record' | 'final', title: RouteTitle | undefined): RecordedGraphDocument | WrittenGraphDocument
function finishRouteGraphDrawing(prepared: RouteRectangleDrawing, request: ResolvedRenderRequest, boundary: 'record' | 'final', title: RouteTitle | undefined): RecordedGraphDocument | WrittenGraphDocument {
  const drawing: RouteRectangleDrawing = ({ ...prepared, ...(title ? { title } : {}) })
  const recorded = recordGraph({ kind: 'route', drawing }, request.source.originalText, { visualLabels: true, document: true }) as RecordedGraphDocument
  return boundary === 'record' ? recorded : writeFinalGraphSvg(recorded, { idPrefix: request.renderOptions.idPrefix, compact: request.renderOptions.compact, pageBackdrop: request.appearance.styled && request.appearance.style !== undefined, title: request.source.accessibility.title, description: request.source.accessibility.descr })
}

/** The winning viewport trial already performed its actual title phase.
 * Only this operation can continue; drawing and conformance are still unpaid. */
export function writeProjectedRouteGraphSvg(operation: RouteTitleProjection, request: ResolvedRenderRequest): WrittenGraphDocument {
  const projected = operation, prepared = prepareProjectedRouteRectangleDrawing(operation, request)
  predeclareRouteDrawing(projected.state.placement.identities, prepared)
  const producer = (projected.state), checkpoint = producer.checkpoint()
  try {
    assertDrawingBackendConformance(request)
        const written = finishRouteGraphDrawing(prepared, request, 'final', projected.title)
        producer.commit(checkpoint)
    return written
  } catch (error) { producer.rollback(checkpoint); throw error }
}

export function recordRouteGraphDocument(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RecordedGraphDocument {
  return constructRouteGraphDocument(state, canvas, request, 'record')
}
/** Actual request finishing runs before the title/paint journal is published.
 * Output retains its independent unverified paint and viewport limitations. */
export function writeRouteGraphSvg(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): WrittenGraphDocument {
  return constructRouteGraphDocument(state, canvas, request, 'final')
}
/** Internal selected-request join. This observes the title actually projected
 * by this coordinator; it accepts no caller title, skip flag or receipt. A
 * callback alone does not certify layout: only the closed candidate entry
 * attaches its genuine pre-append decision to the separate written output. */
export function writeRouteGraphSvgWithTitleCheck(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, afterTitle: (title: RouteTitle | undefined) => void): WrittenGraphDocument {
  return constructRouteGraphDocument(state, canvas, request, 'final', afterTitle)
}
/** Internal warm continuation. The original cache operation supplies both
 * final geometry and its checked title. Standalone title admission is intact. */
export function writeCachedRouteGraphSvg(operation: CachedFinalGraphProgram, request: ResolvedRenderRequest) {
  return writeFinalRouteDrawing(prepareCachedRouteRectangleDrawing(operation, request), request)
}
/** The real final-only producer has already completed its title phase. */
export function writeFinalRouteGraphSvg(input: FinalRouteDrawingData, request: ResolvedRenderRequest) {
  return writeFinalRouteDrawing(prepareFinalRouteRectangleDrawing(input, request), request)
}
function writeFinalRouteDrawing(prepared: RouteRectangleDrawing, request: ResolvedRenderRequest) {
  assertDrawingBackendConformance(request)
    predeclareRouteDrawing(prepared.source.identities, prepared)
  return prepared.source.withJournal(() => {
        const source = ({ identity: prepared.source.geometry.identity, revision: prepared.source.geometry.revision })
    const recorded = recordGraph({ kind: 'route', drawing: prepared }, request.source.originalText, { visualLabels: true, document: true }) as RecordedGraphDocument
    const output = writeFinalGraphSvg(recorded, { idPrefix: request.renderOptions.idPrefix, compact: request.renderOptions.compact, pageBackdrop: request.appearance.styled && request.appearance.style !== undefined, title: request.source.accessibility.title, description: request.source.accessibility.descr })
        return ({ output, source })
  })
}
export { writeGraphConnectors } from './connector-writer.ts'
