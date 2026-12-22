import { groupLanePathData, mapGroupLanePathProgram, type GroupLanePathProgram, type GroupLaneFrame } from '../../scene/group-lane-path.ts'
import type { PaintBoundsScalar } from '../../scene/bounds.ts'
import { projectedNodeLabelPoint, retainedLabelGeometry } from '../../agent/layout-to-rendered.ts'
import type { PaintLabelVisitor } from '../../scene/paint-certification.ts'
import { directPaintGroupContext, sceneGroupOpacity, type DirectPaintGroupRead } from '../../scene/inspection.ts'
import { transformMatrix, type AffineMatrix } from '../../scene/transforms.ts'
import { visitGraphConnectorPathLiteral } from './connector-literal.ts'
import { visitMarkerResource, visitMarkerTagParts, visitMarkerCloseParts, visitMarkerResourceRosterParts } from '../../scene/marker-resources.ts'
import { scanSvgStartTags } from '../../svg-structure.ts'
import { assertBackendConformance } from '../../scene/backend.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { visitConnectorTerminalProjectionFields } from '../../scene/connector-terminal.ts'
import { shouldDeferConnectorTerminalProjection, withDeferredTerminalProjections, payDeferredTerminalProjection } from '../../scene/deferred-terminal-projection.ts'
import { connectorPathContours, readConnectorContour, visitProjectedConnectorPoints, visitConnectorPolylineGeometryFields } from '../../scene/connector-geometry.ts'
import { semanticChildId } from '../../scene/identity.ts'
import { resolveMindmapIconArtwork } from '../../mindmap/icons.ts'
import type { CuratedIconPath } from '../../shared/curated-icon-programs.ts'
import { semanticPathProgramKind, type SemanticNodePathProgram } from '../../shape-outline.ts'
import { mapSemanticPathProgram } from './semantic-path.ts'
import { escapeAttr, escapeDisplayAttr } from '../../multiline-utils.ts'
import { lowerGraphConnectorDrawing, lowerGraphDrawing, plainRectangleChildIds, connectorLabelSceneId, graphEdgeLabelChildIds, graphNodeHasLabel, graphHeaderBandFields, graphStateNoteLeaderFields, isClassicNumericNodeShape, isOrdinaryImageNode, isUnknownIconNode, isKnownIconNode, isClassicNumericNodeBody, isNumericGraphNodeBody, isSemanticPathNodeBody, graphNodeBodyUsesSourceFrame, type GraphNodeDrawingMetadata, graphGroupChildIds } from '../../renderer.ts'
import { isSafeActionHref } from '../../output-security.ts'
import { relationAccessibility } from '../../scene/accessibility.ts'
import { visitDrawingHeaderFields, drawingHeaderFields, visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import { createPaintWork, readDirectPaintHeader, reserveDirectPaintParts, readDirectPaintPart, reserveDirectPaintGroup, MAX_OCCLUSION_OPERATIONS, reserveDirectPaintOccurrence, retainDirectPaintMarkerReferences, captureDirectPaintDefinitions, verifyDirectPaintMarkerResources, sameDirectPaintData, type DirectPaintDefinitionTag } from '../../scene/direct-paint-emission.ts'
import { SCENE_VALIDATION_LIMITS } from '../../scene/scene-validation-core.ts'
import { payOwnedDrawingFields, payOwnedDrawingData, payOwnedDrawingRoster, payOwnedDrawingRecord, payOwnedProjectedPoints } from '../../scene/owned-data.ts'
import { normalizeConnectorSource, visitConnectorMarkFields, writtenPoint, visitPathGeometryFields, visitDocumentStackGeometryFields, visitShapeMarkFields, visitTextMarkFields, visitDocumentOpenFields, visitDefinitionsFields, visitDocumentCloseFields, type MarkFieldWrite, type ShapeMarkFields } from '../../scene/marks.ts'
import type { DrawingFactory, GraphConnectorRecipe, GraphConnectorSourceProgram, GraphConnectorGeometryProgram, CommonDocumentRecipe, GraphEdgeLabelGroupRecipe, GraphHeaderBandRecipe, GraphMarkerDefinitionsRecipe, GraphDocumentNodePathRecipe, GraphNodeGroupRecipe, GraphSubgraphGroupRecipe, GraphEdgeDrawingFactory, GraphDiamondNodeFactory, GraphRectangleGeometryProgram, GraphDiamondGeometryProgram, GraphNumericNodeFactory, GraphNumericNodeRecipe, GraphSemanticPathNodeRecipe, GraphSemanticPathNodeFactory, GraphImageNodeFactory, GraphIconFallbackNodeFactory, GraphKnownIconNodeFactory, GraphKnownIconArtworkRecipe, GraphImagePlaceholderRecipe, GraphGroupDrawingFactory, GraphGroupFieldProgram, GraphStateNoteDrawingFactory, GraphStateNoteGroupRecipe, GraphStateNoteLeaderRecipe } from '../../scene/drawing.ts'
import type { Geometry, MarkerDescriptor, MarkPaint, SceneOwner, SceneDoc, ConnectorContourSemantics, ConnectorMark } from '../../scene/ir.ts'
import { indentLines } from '../../scene/serialization.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { captureLeafPaint, createLeafPaintList, createLiveLeafPaintList, assertLeafPaintListCurrent, writeLeaves, type LeafPaint, type LeafOperation, type LeafPaintList, type WrittenLeaves } from './leaves.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import { buildShadowDefs, createCommonPaletteCssResolver, type DiagramColors } from '../../theme.ts'
import type { PositionedGraph, RenderContext } from '../../types.ts'
import type { GeometryView } from '../core/geometry.ts'
import { prepareRouteRectangleDrawing, prepareProjectedRouteRectangleDrawing, prepareCachedRouteRectangleDrawing, lowerRouteRectangleDrawing, type RouteRectangleDrawing } from './route-graph-source.ts'
import { readRouteProducerAccess, type RouteStorage } from '../graph/route/model.ts'
import type { RouteTitle } from '../graph/route/title.ts'
import { applyRouteTitle, readProjectedRouteTitle, type RouteTitleProjection } from '../graph/route/title.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { graphGroupHeader } from '../../graph-group-header.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import type { IdentityTable } from '../core/tables.ts'
import { writeFinalGraphSvg, type WrittenGraphDocument } from './graph-document.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createGeometrySlab } from '../core/slab.ts'
import type { IdentityEntry } from '../core/tables.ts'
import { captureCommonHeader, compileCommonHeaderSource, type CompiledCommonHeader } from './common-header.ts'

export type GraphCompoundChildCount = 1 | 2 | 3 | 4 | 5 | 6 | 7
function compoundCount(count: number): GraphCompoundChildCount { switch (count) { case 1: case 2: case 3: case 4: case 5: case 6: case 7: return count; default: return refuse() } }

function sourceGeometrySignatureFields(geometry: Geometry): readonly GraphGeometrySignatureField[] {
  const fields: GraphGeometrySignatureField[] = []
  for (const field of Object.keys(geometry)) switch (field) {
    case 'kind': case 'd': case 'points': case 'x': case 'y': case 'width': case 'height': case 'cx': case 'cy': case 'r': case 'rx': case 'ry': case 'x1': case 'y1': case 'x2': case 'y2': fields.push(field); break
    default: refuse()
  }
  return Object.freeze(fields)
}
function sourcePathSignatureFields(operation: object): readonly GraphGeometrySignatureField[] {
  const fields: GraphGeometrySignatureField[] = []
  visitPathGeometryFields(operation, key => { fields.push(key) })
  return Object.freeze(fields)
}

type Command = Readonly<{ kind: 'line'; end: number }> | Readonly<{ kind: 'quadratic'; control: number; end: number }> | Readonly<{ kind: 'cubic'; control1: number; control2: number; end: number }>
type Route = Readonly<{ kind: 'polyline'; points: readonly number[] }> | Readonly<{ kind: 'path'; syntax: 'rounded' | 'cubic'; start: number; commands: readonly Command[] }>
type Metadata = Omit<GraphConnectorRecipe, 'geometry' | 'stroke' | 'markers' | 'classNames'> & { readonly classNames: readonly string[] }
interface Operation { readonly identity: number; readonly sourcePath?: number; readonly metadata: Metadata; readonly route: Route; readonly stroke?: GraphConnectorRecipe['stroke']; readonly markerStart?: string; readonly markerEnd?: string }
type MarkerGeometry = Readonly<{ kind: 'polygon'; points: readonly Readonly<{ x: number; y: number }>[] }> | Readonly<{ kind: 'circle'; cx: number; cy: number; r: number }> | Readonly<{ kind: 'compound'; lines: readonly Readonly<{ x1: number; y1: number; x2: number; y2: number }>[] }>
interface Marker { readonly id: string; readonly declaredShape: 'arrow' | 'circle' | 'cross'; readonly width: number; readonly height: number; readonly refX: number; readonly refY: number; readonly units?: 'strokeWidth' | 'userSpaceOnUse'; readonly geometry: MarkerGeometry; readonly paint: Readonly<MarkPaint> }
type ConnectorToken = Readonly<{ kind: 'connector'; index: number }>
type LabelToken = { kind: 'shape'; fields: Parameters<DrawingFactory<never>['shape']>[0] } | { kind: 'text'; fields: Parameters<DrawingFactory<never>['text']>[0] }
type GraphHandle = Readonly<{ kind: 'graph-ref' }>
type GraphToken = LabelToken | ConnectorToken | GraphHandle
type BandPath = Readonly<{ kind: 'path'; recipe: GraphHeaderBandRecipe }>
type BandToken = { kind: 'band'; path: BandPath }
type ChildHandle = Readonly<{ handle: GraphHandle; indent: number }>
type BoundGraphLeaf = Readonly<{ owner: number; id: string; role: IdentityEntry['role']; paint: LeafPaint; className?: string }> &
  (Readonly<{ kind: 'rect'; box: number; rx: number; ry: number }> | Readonly<{ kind: 'prepared-text'; point: number; block: PixelTextBlock; anchor: 'start' | 'middle' | 'end'; edgeReference?: number }>)
type GraphRecordingInput = Readonly<{ kind: 'positioned'; context: RenderContext<PositionedGraph> }> | Readonly<{ kind: 'route'; drawing: RouteRectangleDrawing }>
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
interface NoteLeader { readonly owner: number; readonly identity: number; readonly path: number; readonly sourceBox: number; readonly targetOwner: number; readonly targetKind: 'node' | 'group'; readonly id: string; readonly from: string; readonly to: string; readonly paint: GraphStateNoteLeaderRecipe['paint'] }
type PendingSemanticPath = Readonly<{ kind: 'path'; program: SemanticNodePathProgram<Readonly<{ x: number; y: number }>> }>
type PendingSemanticGeometry = PendingSemanticPath | Readonly<{ kind: 'compound'; children: readonly [PendingSemanticPath, PendingSemanticPath, PendingSemanticPath] }>
type PendingSemanticFields = Omit<GraphSemanticPathNodeRecipe, 'geometry'> & { readonly geometry: PendingSemanticGeometry }
type PendingImagePath = Readonly<{ kind: 'path'; vertices: GraphImagePlaceholderRecipe['landscape'] }>
type PendingImageChildren = readonly [
  Readonly<{ node: Readonly<ShapeMarkFields<Extract<Geometry, { kind: 'rect' }>>>; indent: 0 }>,
  Readonly<{ node: Readonly<ShapeMarkFields<Extract<Geometry, { kind: 'circle' }>>>; indent: 0 }>,
  Readonly<{ node: Readonly<ShapeMarkFields<PendingImagePath>>; indent: 0 }>,
]
type PendingGraphItem = Readonly<{ sourceCapture?: boolean; sourceContext?: DirectPaintGroupRead; sourceGroupCaptured?: boolean }> & (
  | { kind: 'leaf'; token: LabelToken }
  | { kind: 'bound-leaf'; leaf: BoundGraphLeaf }
  | { kind: 'bound-note'; reference: number; token: LabelToken }
  | { kind: 'note-leader'; reference: number; operation: NoteLeader }
  | { kind: 'note-group'; metadata: Omit<GraphStateNoteGroupRecipe<never>, 'children'>; children: readonly ChildHandle[] }
  | { kind: 'bound-group-path'; owner: number; box: number; id: string; role: IdentityEntry['role']; paint: LeafPaint; program: GroupLanePathProgram<number> }
  | { kind: 'bound-group'; owner: number; box: number; token: LabelToken | BandToken; sourceBody: 'full-frame' | 'derived' }
  | { kind: 'bound-outline'; owner: number; box: number; fields: GraphNumericNodeRecipe; sourceBody: 'full-frame' | 'derived' }
  | { kind: 'bound-diamond'; owner: number; box: number; id: string; vertices: readonly Readonly<{ x: number; y: number }>[]; paint: LeafPaint }
  | { kind: 'band'; path: BandPath }
  | { kind: 'document-path'; metadata: GraphDocumentNodePathRecipe }
  | { kind: 'bound-icon'; owner: number; box: number; fields: Parameters<DrawingFactory<never>['text']>[0] }
  | { kind: 'bound-glyph'; owner: number; box: number; id: string; geometry: Readonly<{ kind: 'path'; d: CuratedIconPath }>; paint: LeafPaint; pose: GraphKnownIconArtworkRecipe }
  | { kind: 'glyph-group'; owner: number; box: number; recipe: GraphKnownIconArtworkRecipe; children: readonly ChildHandle[] }
  | { kind: 'bound-image'; owner: number; box: number; recipe: Pick<GraphImagePlaceholderRecipe, 'id' | 'source' | 'imageFrame'>; children: PendingImageChildren; sourceChildCaptures?: readonly [boolean | undefined, boolean | undefined, boolean | undefined] }
  | { kind: 'bound-semantic-path'; owner: number; box: number; fields: PendingSemanticFields }
  | { kind: 'connector'; metadata: GraphConnectorRecipe }
  | { kind: 'bound-connector'; token: ConnectorToken; reference: number }
  | { kind: 'node-group'; metadata: Omit<GraphNodeGroupRecipe<never>, 'children' | 'labelChild' | 'frameChild'>; children: readonly ChildHandle[]; labelChild?: GraphHandle; frameChild?: GraphHandle }
  | { kind: 'subgraph-group'; metadata: Omit<GraphSubgraphGroupRecipe<never>, 'children'>; children: readonly ChildHandle[] }
  | { kind: 'edge-label-group'; metadata: Omit<GraphEdgeLabelGroupRecipe<never>, 'children' | 'connector'>; connector: GraphHandle; children: readonly ChildHandle[] }
  | { kind: 'header' } | { kind: 'defs' } | { kind: 'close' }
)
export type GraphWrapper = Readonly<{
  kind: 'node' | 'note' | 'subgraph' | 'concurrency-region' | 'edge-label' | 'image' | 'icon'; owner: number; diagnosticId: string; publicId?: string;
  icon?: Readonly<{ source: string; box: number }>;
  image?: Readonly<{ source: string; width: number; height: number; pos: 't' | 'b'; constraint: 'on' | 'off' }>; className?: string; label?: string; shape?: string; semanticShape?: string; href?: string; floatingNoteId?: string; parentId?: string; from?: string; to?: string; target?: string; side?: 'left' | 'right'; sourceChannels?: Readonly<{ status: 'start' | 'end' }>
}>
/** Fixed official Document command operands, each referencing a point row. */
export interface DocumentNodePathRefs {
  readonly kind: 'document-path'
  readonly start: number
  readonly topRight: number
  readonly rightShoulder: number
  readonly firstControl: number
  readonly middle: number
  readonly secondControl: number
  readonly leftShoulder: number
}
export type GraphSurface = Readonly<{ owner: number; identity?: number; paint: LeafPaint; className?: string; sourceBox?: number; diagnosticIdentity?: Readonly<{ id: string; role: string }>; sourceSolidFill?: true; compound?: Readonly<{ childIndex: number; childCount: GraphCompoundChildCount }> }> &
  (Readonly<{ kind: 'group-lane-path'; program: GroupLanePathProgram<number> }> | Readonly<{ kind: 'curated-icon'; program: CuratedIconPath; pose: number }> | Readonly<{ kind: 'image-landscape'; vertices: readonly [number, number, number, number, number] }> | Readonly<{ kind: 'semantic-path'; program: SemanticNodePathProgram<number> }> | DocumentNodePathRefs | Readonly<{ kind: 'line'; start: number; end: number }> | Readonly<{ kind: 'top-band'; box: number; radius: number }> | Readonly<{ kind: 'circle' | 'ellipse'; ellipse: number }> | Readonly<{ kind: 'polygon'; path: number }>)
export type GraphGeometrySignatureField = 'kind' | 'd' | 'points' | PaintBoundsScalar
export interface GraphCompoundOccurrence { readonly sourceGeometryFields: readonly GraphGeometrySignatureField[]; readonly sourceChildPaints?: readonly LeafPaint[]; readonly diagnosticIdentity: Readonly<{ id: string; role: string }>; readonly childIndex: number; readonly childCount: GraphCompoundChildCount; /** Original whole-shape policy paint; never an emitted child-paint claim. */ readonly sourcePaint: LeafPaint }
/** Compound occurrence grouping is source custody, not a new SVG wrapper. */
export interface GraphLabelObligation {
  readonly id: string
  readonly frame: 'node'
  /** Raw semantic declaration and primary placement, distinct from written geometry. */
  readonly declaredAvailable: Readonly<{ x: number; y: number; width: number; height: number }>
  readonly declaredPlacement: Readonly<{ x: number; y: number }>
  /** Same leaf observation/slab as the text; absent for an unproved frame. */
  readonly availableOperation?: number
}
export type GraphEvent = Readonly<{ indent: number; inline?: true; noteLeader?: true; sourceBox?: number; sourceSolidFill?: true; compound?: GraphCompoundOccurrence; labelObligation?: GraphLabelObligation }> & (Readonly<{ kind: 'open'; wrapper: GraphWrapper }> | Readonly<{ kind: 'close' }> | Readonly<{ kind: 'defs' }> | Readonly<{ kind: 'leaf' | 'surface' | 'connector'; index: number }>)
export interface RecordedGraphDocument extends RecordedGraphConnectors {
  readonly header: CommonDocumentRecipe
  readonly labelList: LeafPaintList<'raw-pixel'>
  readonly events: readonly GraphEvent[]
  readonly surfaces: readonly GraphSurface[]
}
interface LabelGroup {
  /** Source diagnostic ownership, not DOM identity: edge-label emits neither data-id nor data-role. */
  readonly owner: number
  readonly id: string
  readonly connectorSceneId: string
  /** Source join to the actual connector selection, not the label's DOM id. */
  readonly connectorPublicId: string
  readonly from: string
  readonly to: string
  readonly label: string
  readonly first: number
  readonly count: number
}
export interface RecordedGraphConnectors {
  readonly geometry: GeometryView<'raw-pixel'>
  readonly identities: readonly IdentityEntry[]
  readonly operations: readonly Operation[]
  /** Note-owned actual leaders are not members of the graph-edge roster. */
  readonly noteLeaders: readonly NoteLeader[]
  readonly markers: readonly Marker[]
  readonly colors: Readonly<DiagramColors>
  readonly labelList?: LeafPaintList<'raw-pixel'>
  readonly labelGroups: readonly LabelGroup[]
}
// These are emitted attribute absences, not computed CSS or inherited paint.
const MARKER_ELEMENT_ABSENCE = Object.freeze({ transform: 'absent', style: 'absent', className: 'absent', opacity: 'absent', fillOpacity: 'absent', strokeOpacity: 'absent', filter: 'absent', display: 'absent', visibility: 'absent', clipPath: 'absent', mask: 'absent', vectorEffect: 'absent', paintOrder: 'absent', strokeDasharray: 'absent', strokeDashoffset: 'absent', strokeMiterlimit: 'absent' } as const)
const MARKER_CONTAINER_ABSENCE = Object.freeze({ ...MARKER_ELEMENT_ABSENCE, viewBox: 'absent', preserveAspectRatio: 'absent', overflow: 'absent', fill: 'absent', stroke: 'absent', strokeWidth: 'absent', strokeLinecap: 'absent', strokeLinejoin: 'absent' } as const)
const CONNECTOR_OWN_ABSENCE = Object.freeze({ transform: 'absent', style: 'absent', opacity: 'absent', fillOpacity: 'absent', strokeOpacity: 'absent', filter: 'absent', display: 'absent', visibility: 'absent', clipPath: 'absent', mask: 'absent', vectorEffect: 'absent', paintOrder: 'absent', strokeLinecap: 'absent', strokeLinejoin: 'absent', strokeMiterlimit: 'absent', strokeDashoffset: 'absent', markerMid: 'absent' } as const)
type WrittenMarkerPaint = Readonly<Pick<MarkPaint, 'fill' | 'stroke' | 'strokeWidth' | 'strokeLinecap' | 'strokeLinejoin'>>
export interface WrittenMarkerElement {
  readonly geometry: Readonly<{ kind: 'polygon'; points: readonly Readonly<{ x: number; y: number }>[] }> | Readonly<{ kind: 'circle'; cx: number; cy: number; r: number }> | Readonly<{ kind: 'line'; x1: number; y1: number; x2: number; y2: number }>
  readonly paint: WrittenMarkerPaint
  readonly ownAttributes: typeof MARKER_ELEMENT_ABSENCE & Readonly<{ fill?: 'absent'; stroke?: 'absent'; strokeWidth?: 'absent'; strokeLinecap?: 'absent'; strokeLinejoin?: 'absent' }>
}
export interface WrittenMarkerDefinition {
  readonly id: string
  /** Source semantic selector only; actual geometry and paint are below. */
  readonly declaredShape: 'arrow' | 'circle' | 'cross'
  /** Actual serialized numeric operands in the resource's local frame. */
  readonly width: number
  readonly height: number
  readonly refX: number
  readonly refY: number
  readonly orient: 'auto'
  readonly coordinateSpace: 'marker-local'
  /** Omission is retained separately from the SVG markerUnits default. */
  readonly units: Readonly<{ attribute?: 'strokeWidth' | 'userSpaceOnUse'; effective: 'strokeWidth' | 'userSpaceOnUse' }>
  readonly ownAttributes: typeof MARKER_CONTAINER_ABSENCE
  readonly elements: readonly WrittenMarkerElement[]
}
export interface WrittenMarkerBinding { readonly definition: number; readonly id: string }
export interface WrittenGraphConnectors {
  readonly definitions: string
  readonly connectors: readonly string[]
  /** Companion groups follow all connector leaves, matching current paint order. */
  readonly labels: readonly string[]
  readonly labelLeaves?: WrittenLeaves
  readonly labelGroups: readonly LabelGroup[]
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly observation: Readonly<{
    geometry: GeometryView<'raw-pixel'>
    operations: readonly Readonly<{ diagnosticId: string; declaredOwner: number; sourceKind?: 'state-note-leader'; pathData?: string; targetOwner?: number; targetKind?: 'node' | 'group'; written: boolean; sourcePath?: number; className?: string; fill?: 'none'; ownAttributes?: typeof CONNECTOR_OWN_ABSENCE; markerStartBinding?: WrittenMarkerBinding; markerEndBinding?: WrittenMarkerBinding; publicIdentity?: Readonly<{ id: string; role: 'edge'; from: string; to: string }>; route?: Route; stroke?: Readonly<{ color: string; width: string; numericWidth: number; dash?: string }>; markerStart?: string; markerEnd?: string }>[]
    resourceIds: readonly string[]
    boundary: 'backend' | 'final'
    markerDefinitions: readonly WrittenMarkerDefinition[]
  }>
  readonly limitations: readonly string[]
}
export type GraphSourceConnectorRead = Readonly<Pick<ConnectorMark, 'lineStyle' | 'endpoints' | 'stroke' | 'markers' | 'labels'>> & Readonly<{ route: Readonly<{ closed: boolean; contours: readonly Readonly<Pick<ConnectorContourSemantics, 'closed' | 'startTangent' | 'endTangent'>>[] }> }>
interface SourceConnectorReference { readonly read: GraphSourceConnectorRead; readonly labelCount: number; readonly markers: { readonly start?: MarkerDescriptor; readonly mid: readonly MarkerDescriptor[]; readonly end?: MarkerDescriptor }; readonly captured: boolean | undefined }
interface SourceMarkerLiteral { readonly id: string; readonly characters: number; readonly trimmedCharacters: number; readonly tags: readonly DirectPaintDefinitionTag<SourceMarkerLiteral>[] }
interface SourceDefinitionsLiteral { readonly characters: number; tags(): Iterable<DirectPaintDefinitionTag<SourceMarkerLiteral>> }
interface OwnedGraphRecord { readonly kind: 'record'; readonly resources: ReadonlyMap<string, MarkerDescriptor>; readonly connectors: ReadonlyMap<object, SourceConnectorReference>; readonly finalHeader?: Omit<SceneDoc, 'parts'>; readonly initialHeader?: Omit<SceneDoc, 'parts'> }
interface SourceOriginalLimit { readonly kind: 'path-data-length'; readonly operation: number; readonly characters: number; readonly maximum: number }
interface OwnedGraphComponents { readonly kind: 'components'; readonly recorded: RecordedGraphConnectors; readonly definitions: SourceDefinitionsLiteral; readonly markerLiterals: ReadonlyMap<MarkerDescriptor, SourceMarkerLiteral>; readonly emission: { value?: GraphSourceEmissionWork }; readonly outsideOriginalLimits: readonly SourceOriginalLimit[] }
// Extend the existing drawing authority; no independent output/proof registry.
const owned = new WeakMap<object, OwnedGraphRecord | OwnedGraphComponents>()
/** Actual charged source field visits so far. Full prefix/resource/occurrence
 * accounting is deliberately unfinished; this cannot authorize a paint pass. */
export interface GraphCreationPaintWork {
  readonly scope: 'partial-source-creation'
  readonly operations: number
  readonly exhausted: boolean
  readonly complete: false
  readonly initialHeaderCaptured: boolean
  /** Failure/uncertainty in the attempted source captures; completeness is separate. */
  readonly uncertain: boolean
}
/** One original factory leaf, which may write several concrete children.
 * Header/definitions/close retain their nonpainting positions. Event spans
 * reference this recording only; they are not inferred paint or ink coverage. */
export interface GraphSourcePaintOccurrence {
  readonly key: string
  readonly order: number
  readonly id: string
  readonly role: SceneOwner['role']
  readonly kind: 'shape' | 'text' | 'connector' | 'document'
  readonly element?: 'open' | 'definitions' | 'close'
  readonly owner: Readonly<SceneOwner>
  readonly ancestors: readonly Readonly<SceneOwner>[]
  readonly context: Readonly<{ parentMatrix?: AffineMatrix; groupOpacity: number; conditional?: true }>
  readonly eventStart: number
  readonly eventEnd: number
  /** Actual own leaf snapshot outcome; absent means this source seam is unfinished. */
  readonly sourceCapture?: boolean | undefined
}
export interface GraphSourcePaintProgram {
  readonly header: CompiledCommonHeader
  readonly capturedHeader?: ReturnType<typeof readDirectPaintHeader>
  readonly occurrences: readonly GraphSourcePaintOccurrence[]
  /** Original node-label declarations on actual source handles, in source order. */
  readonly visitLabels?: PaintLabelVisitor
}
const ownedDocuments = new WeakMap<object, Readonly<{ work: GraphCreationPaintWork; program: GraphSourcePaintProgram }>>()
function recordedPaintInputs(value: unknown) {
  if (!isRecordedGraphDocument(value)) throw new TypeError('Source paint inputs require their recorded graph document')
  const inputs = ownedDocuments.get(value)
  if (!inputs) throw new TypeError('Recorded graph has no source paint inputs')
  assertRecordedGraphSource(value)
  return inputs
}
export function readRecordedGraphPaintWork(value: unknown): GraphCreationPaintWork { return recordedPaintInputs(value).work }
export function readRecordedGraphPaintProgram(value: unknown): GraphSourcePaintProgram { return recordedPaintInputs(value).program }
/** Actual normalizer fields bound to the exact constructor-owned operation.
 * Geometry stays in that operation's source/written columns, never this view. */
export function readRecordedGraphConnectorPaint(value: RecordedGraphDocument, event: GraphEvent): GraphSourceConnectorRead | undefined {
  assertRecordedGraphSource(value)
  if (event.kind !== 'connector' || !value.events.includes(event)) throw new TypeError('Connector paint requires its actual source event')
  const authority = owned.get(value)
  if (authority?.kind !== 'record') throw new TypeError('Connector source authority is missing')
  const operation = event.noteLeader ? value.noteLeaders[event.index] : value.operations[event.index]
  return operation && authority.connectors.get(operation)?.read
}
function refuse(): never { throw new TypeError('Unsupported graph connector or marker presentation') }
function only(value: object, keys: readonly string[]): void { if (Object.keys(value).some(key => !keys.includes(key))) refuse() }
function text(value: string): string { if (typeof value !== 'string' || xmlCarriableText(value) !== value) refuse(); return value }
function finite(value: number, nonnegative = false): number { if (!Number.isFinite(value) || nonnegative && value < 0) refuse(); return value }
function paint(input: MarkPaint): Readonly<MarkPaint> {
  only(input, ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin'])
  for (const color of [input.fill, input.stroke]) if (color !== undefined && safeCssPaint(color) === undefined) refuse()
  if (input.strokeWidth !== undefined && (cssPixelLength(input.strokeWidth) === undefined || cssPixelLength(input.strokeWidth)! < 0)) refuse()
  if (input.strokeLinecap !== undefined && input.strokeLinecap !== 'round') refuse()
  if (input.strokeLinejoin !== undefined && input.strokeLinejoin !== 'round') refuse()
  return Object.freeze({ ...input })
}
function captureMarker(marker: MarkerDescriptor): Marker {
  only(marker, ['id', 'shape', 'size', 'ref', 'geometry', 'paint', 'units', 'orient'])
  if (!marker.size || !marker.ref || !marker.geometry || marker.orient !== 'auto') refuse()
  const declaredShape = marker.shape
  if (declaredShape !== 'arrow' && declaredShape !== 'circle' && declaredShape !== 'cross') refuse()
  only(marker.size, ['width', 'height']); only(marker.ref, ['x', 'y'])
  const width = finite(marker.size.width, true), height = finite(marker.size.height, true)
  if (!width || !height || marker.units !== undefined && marker.units !== 'strokeWidth' && marker.units !== 'userSpaceOnUse') refuse()
  const geometry = marker.geometry
  let captured: MarkerGeometry
  if (marker.shape === 'arrow' && geometry.kind === 'polygon') {
    only(geometry, ['kind', 'points'])
    if (geometry.points.length !== 3) refuse()
    captured = Object.freeze({ kind: 'polygon', points: Object.freeze(geometry.points.map(point => { only(point, ['x', 'y']); return Object.freeze({ x: finite(point.x), y: finite(point.y) }) })) })
  } else if (marker.shape === 'circle' && geometry.kind === 'circle') {
    only(geometry, ['kind', 'cx', 'cy', 'r'])
    captured = Object.freeze({ kind: 'circle', cx: finite(geometry.cx), cy: finite(geometry.cy), r: finite(geometry.r, true) })
  } else if (marker.shape === 'cross' && geometry.kind === 'compound') {
    only(geometry, ['kind', 'children'])
    if (geometry.children.length !== 2) refuse()
    captured = Object.freeze({ kind: 'compound', lines: Object.freeze(geometry.children.map(line => {
      if (line.kind !== 'line') refuse()
      only(line, ['kind', 'x1', 'y1', 'x2', 'y2'])
      return Object.freeze({ x1: finite(line.x1), y1: finite(line.y1), x2: finite(line.x2), y2: finite(line.y2) })
    })) })
  } else refuse()
  return Object.freeze({ id: text(marker.id), declaredShape, width, height, refX: finite(marker.ref.x), refY: finite(marker.ref.y), ...(marker.units ? { units: marker.units } : {}), geometry: captured, paint: paint(marker.paint ?? {}) })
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
  let initialHeaderCaptured = false, sourceUncertain = false
  let capturedHeader: ReturnType<typeof readDirectPaintHeader> | undefined
  if (native && options.document) {
    try {
      payOwnedDrawingFields(write => visitDrawingHeaderFields(resolvedRenderExecutionPlanOf(native.request).family.id, width, height, native.colors, transparent, write), sourceWork.pay)
      initialHeaderCaptured = true
    } catch { sourceUncertain = true }
  }
  const sourceFields = (program: (write: MarkFieldWrite) => void, field?: Parameters<typeof payOwnedDrawingFields>[3], retain = true): boolean | undefined => {
    if (!native || !options.document) return undefined
    try {
      payOwnedDrawingFields(program, sourceWork.pay, 0, field)
      if (retain && !sourceWork.pay()) sourceUncertain = true // actual retained fragment
      return true
    } catch { sourceUncertain = true; return false }
  }
  const sourceParts = (items: readonly unknown[]): void => {
    if (!native || !options.document) return
    try {
      const length = reserveDirectPaintParts(items, SCENE_VALIDATION_LIMITS.maxNodes, sourceWork.pay, () => { sourceUncertain = true })
      if (length !== undefined) for (let at = 0; at < length; at++) readDirectPaintPart(items, at, () => { sourceUncertain = true })
    } catch { sourceUncertain = true }
  }
  const sourceShapeFields = (fields: Readonly<{ id: string; role: 'node'; paint: MarkPaint }>, reference: Readonly<{ kind: 'rect' | 'polygon' }>, geometry: GraphRectangleGeometryProgram | GraphDiamondGeometryProgram): boolean | undefined => {
    return sourceFields(write => visitShapeMarkFields({ id: fields.id, role: fields.role, geometry: reference, paint: fields.paint }, write),
      (key, value, depth) => { if (key === 'geometry') payOwnedDrawingFields(geometry, sourceWork.pay, depth); else payOwnedDrawingData(value, sourceWork.pay, depth) })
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
  const connectorTokens = new WeakMap<ConnectorToken, Operation>()
  const pendingConnectors = new WeakMap<object, ConnectorToken>()
  const graphHandles = new WeakMap<GraphHandle, number>()
  const pending: PendingGraphItem[] = []
  const events: GraphEvent[] = [], surfaces: GraphSurface[] = [], noteLeaders: NoteLeader[] = [], sourceOccurrences: GraphSourcePaintOccurrence[] = []
  const textIndices = new Map<PixelTextBlock, number>()
  const nodeShapes = new Map<number, string>(), verticalCylinders = new Set<number>(), documentNodes = new Set<number>(), decoratedRectangles = new Map<number, 2 | 3>()
  let header: CommonDocumentRecipe | undefined, compiledHeader: CompiledCommonHeader | undefined
  const sourceConnectorReferences = new Map<object, SourceConnectorReference>()
  let finalSourceHeader: Omit<SceneDoc, 'parts'> | undefined
  const operations: Operation[] = [], markers: Marker[] = [], originalMarkers = new Map<string, MarkerDescriptor>()
  let colors: Readonly<DiagramColors> | undefined
  const sourcePointRefs = new WeakMap<object, number>()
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
    only(recipe, ['id', 'markerResources', 'colors'])
    if (recipe.id !== 'defs') refuse()
    colors = header?.colors ?? captureCommonHeader({ id: 'prelude', width, height, colors: recipe.colors, font: recipe.colors.font ?? 'Inter', transparent, hasMonoFont: false }).colors
    for (const resource of recipe.markerResources) {
      if (originalMarkers.has(resource.id)) refuse()
      markers.push(captureMarker(resource)); originalMarkers.set(resource.id, resource)
    }
    return null
  }
  const connector = (recipe: GraphConnectorRecipe, bound?: Readonly<{ owner: number; path: number }>): ConnectorToken => {
    only(recipe, ['id', 'publicId', 'from', 'to', 'direction', 'style', 'classNames', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker', 'label', 'accessibleLabel', 'curve', 'animation', 'geometry', 'stroke', 'markers'])
    for (const value of [recipe.id, recipe.publicId, recipe.from, recipe.to, recipe.label, recipe.accessibleLabel, recipe.curve, recipe.animation]) if (value !== undefined) text(value)
    if (!['solid', 'dotted', 'thick', 'invisible'].includes(recipe.style) || !['forward', 'reverse', 'bidirectional', 'undirected', 'self'].includes(recipe.direction)) refuse()
    for (const className of recipe.classNames) if (!/^[A-Za-z0-9_-]+$/.test(className)) refuse()
    const from = identities.find(recipe.from, endpointRoles.get(recipe.from) ?? 'node') ?? identities.intern({ id: recipe.from, role: endpointRoles.get(recipe.from) ?? 'node' }), to = identities.find(recipe.to, endpointRoles.get(recipe.to) ?? 'node') ?? identities.intern({ id: recipe.to, role: endpointRoles.get(recipe.to) ?? 'node' })
    const identity = bound ? bound.owner : identities.intern({ id: recipe.publicId, role: 'edge', from, to, ...(recipe.classNames.length ? { classNames: recipe.classNames } : {}) })
    if (bound && (identities.entries[identity]?.role !== 'edge' || identities.entries[identity]?.from !== from || identities.entries[identity]?.to !== to || slab.paths.owner[bound.path] !== identity)) refuse()
    const { geometry, stroke, markers: resources, ...metadata } = recipe
    let route: Route
    if (geometry.kind === 'polyline') {
      only(geometry, ['kind', 'points'])
      route = Object.freeze({ kind: 'polyline', points: Object.freeze(geometry.points.map(p => point(p, identity))) })
    } else if (geometry.kind === 'path') {
      only(geometry, ['kind', 'commands']); only(geometry.commands, ['syntax', 'start', 'segments'])
      const commands = geometry.commands
      if (commands.syntax !== 'rounded' && commands.syntax !== 'cubic') refuse()
      const start = point(commands.start, identity)
      const recorded = commands.segments.map((segment): Command => {
        if (segment.kind === 'line' && commands.syntax === 'rounded') { only(segment, ['kind', 'end']); return Object.freeze({ kind: 'line', end: point(segment.end, identity) }) }
        if (segment.kind === 'quadratic' && commands.syntax === 'rounded') { only(segment, ['kind', 'control', 'end']); return Object.freeze({ kind: 'quadratic', control: point(segment.control, identity, true), end: point(segment.end, identity) }) }
        if (segment.kind === 'cubic' && commands.syntax === 'cubic') { only(segment, ['kind', 'control1', 'control2', 'end']); return Object.freeze({ kind: 'cubic', control1: point(segment.control1, identity, true), control2: point(segment.control2, identity, true), end: point(segment.end, identity) }) }
        return refuse()
      })
      route = Object.freeze({ kind: 'path', syntax: commands.syntax, start, commands: Object.freeze(recorded) })
    } else return refuse()
    if (stroke) {
      only(stroke, ['color', 'width', 'dash'])
      if (safeCssPaint(stroke.color) === undefined || cssPixelLength(stroke.width) === undefined || cssPixelLength(stroke.width)! < 0) refuse()
      if (stroke.dash !== undefined && !/^(?:4 4|8 4)$/.test(stroke.dash)) refuse()
    }
    if (recipe.style === 'invisible' ? stroke !== undefined || resources !== undefined : !stroke) refuse()
    if (resources) only(resources, ['start', 'end'])
    for (const marker of [resources?.start, resources?.end]) if (marker && originalMarkers.get(marker.id) !== marker) throw new TypeError('Connector marker does not belong to its definitions')
    operations.push(Object.freeze({ identity, ...(bound ? { sourcePath: bound.path } : {}), metadata: Object.freeze({ ...metadata, classNames: Object.freeze([...metadata.classNames]) }), route, ...(stroke ? { stroke: Object.freeze({ ...stroke }) } : {}), ...(resources?.start ? { markerStart: resources.start.id } : {}), ...(resources?.end ? { markerEnd: resources.end.id } : {}) }))
    const token = Object.freeze({ kind: 'connector' as const, index: operations.length - 1 })
    connectorTokens.set(token, operations.at(-1)!)
    return token
  }
  const appendLeaf = (token: LabelToken | BandToken, owner: number, compound?: Readonly<{ childIndex: number; childCount: GraphCompoundChildCount }>, sourceBox?: number): Readonly<{ kind: 'leaf' | 'surface'; index: number }> => {
    if (token.kind === 'band') {
      const recipe = token.path.recipe
      only(recipe, ['id', 'x', 'y', 'width', 'height', 'radius', 'side', 'paint'])
      if (recipe.side !== undefined) refuse()
      const identity = identities.intern({ id: text(recipe.id), role: 'group-header', parent: owner })
      const box = slab.appendBox({ owner, role: 'group', ...rectangleFromSize(recipe.x, recipe.y, recipe.width, recipe.height) })
      surfaces.push(Object.freeze({ kind: 'top-band', owner, identity, ...(sourceBox !== undefined ? { sourceBox } : {}), box, radius: finite(recipe.radius, true), paint: captureLeafPaint(recipe.paint) }))
      return { kind: 'surface', index: surfaces.length - 1 }
    }
    const fields = token.fields
    for (const field of ['visibility', 'conditionalPaint', 'surfaceFragment', 'overlapGroup', 'channels', 'transform', 'childPaints']) if ((fields as unknown as Record<string, unknown>)[field] !== undefined) refuse()
    if (fields.owner && (fields.owner.id !== identities.entries[owner]!.id || fields.owner.role !== identities.entries[owner]!.role)) refuse()
    const attributes = fields.attributes
    if (attributes) only(attributes, ['className'])
    if (fields.identity !== undefined) refuse()
    const identity = identities.intern({ id: text(fields.id), role: fields.role, ...(attributes?.className ? { classNames: attributes.className.split(' ') } : {}), ...(identities.entries[owner]!.id !== fields.id || identities.entries[owner]!.role !== fields.role ? { parent: owner } : {}) })
    if (token.kind === 'shape' && token.fields.solidFill !== undefined && (!options.document || token.fields.solidFill !== true || !(['state-start', 'state-end', 'state-fork', 'state-join'].includes(nodeShapes.get(owner) ?? '') || nativePrograms.has(sourceBox ?? -1) && ['fork', 'f-circ', 'fr-circ'].includes(nativePrograms.get(sourceBox ?? -1)!.semanticShape ?? '')))) refuse()
    const base = { owner, ...(compound?.childIndex ? {} : { identity }), diagnosticIdentity: { id: fields.id, role: fields.role }, ...(attributes?.className && !compound?.childIndex ? { className: attributes.className } : {}), paint: fields.paint }
    if (token.kind === 'shape') {
      const geometry = token.fields.geometry
      if (options.document && (geometry.kind === 'circle' || geometry.kind === 'ellipse' || geometry.kind === 'polygon')) {
        const metadata = { owner, ...(sourceBox !== undefined ? { sourceBox } : {}), ...(compound?.childIndex ? {} : { identity }), diagnosticIdentity: Object.freeze({ id: fields.id, role: fields.role }), paint: captureLeafPaint(fields.paint), ...(attributes?.className && !compound?.childIndex ? { className: attributes.className } : {}), ...(token.fields.solidFill ? { sourceSolidFill: true as const } : {}), ...(compound ? { compound: Object.freeze({ ...compound }) } : {}) }
        if (geometry.kind === 'polygon') {
          only(geometry, ['kind', 'points'])
          if (geometry.points.length < 3) refuse()
          const pointStart = slab.points.x.length
          for (const vertex of geometry.points) { only(vertex, ['x', 'y']); slab.appendPoint({ owner, role: 'shape-vertex', x: vertex.x, y: vertex.y }) }
          const path = slab.appendPath({ owner, pointStart, pointCount: geometry.points.length })
          surfaces.push(Object.freeze({ ...metadata, kind: 'polygon', path }))
        } else {
          only(geometry, geometry.kind === 'circle' ? ['kind', 'cx', 'cy', 'r'] : ['kind', 'cx', 'cy', 'rx', 'ry'])
          const rx = geometry.kind === 'circle' ? geometry.r : geometry.rx, ry = geometry.kind === 'circle' ? geometry.r : geometry.ry
          const ellipse = slab.appendEllipse({ owner, cx: geometry.cx, cy: geometry.cy, rx, ry })
          surfaces.push(Object.freeze({ ...metadata, kind: geometry.kind, ellipse }))
        }
        return { kind: 'surface', index: surfaces.length - 1 }
      }
      if (geometry.kind === 'line' && options.document) {
        only(geometry, ['kind', 'x1', 'y1', 'x2', 'y2'])
        const vertex = (x: number, y: number) => sourceBox === undefined ? point({ x, y }, owner) : slab.appendPoint({ owner, role: 'shape-vertex', x, y })
        const start = vertex(geometry.x1, geometry.y1), end = vertex(geometry.x2, geometry.y2)
        surfaces.push(Object.freeze({ kind: 'line', owner, ...(sourceBox !== undefined ? { sourceBox } : {}), ...(compound?.childIndex ? {} : { identity }), diagnosticIdentity: Object.freeze({ id: fields.id, role: fields.role }), ...(compound ? { compound: Object.freeze({ ...compound }) } : {}), start, end, paint: captureLeafPaint(fields.paint), ...(attributes?.className && !compound?.childIndex ? { className: text(attributes.className) } : {}) }))
        return { kind: 'surface', index: surfaces.length - 1 }
      }
      if (geometry.kind !== 'rect') refuse()
      only(geometry, ['kind', 'x', 'y', 'width', 'height', 'rx', 'ry'])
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
    only(recipe, ['id', 'connectorSceneId', 'connector', 'from', 'to', 'label', 'children'])
    for (const value of [recipe.id, recipe.connectorSceneId, recipe.from, recipe.to, recipe.label]) text(value)
    const connectorOp = recipe.connector?.kind === 'connector' ? connectorTokens.get(recipe.connector) : undefined
    if (!connectorOp || connectorOp.metadata.id !== recipe.connectorSceneId || connectorOp.metadata.from !== recipe.from || connectorOp.metadata.to !== recipe.to) throw new TypeError('Companion label does not belong to this connector drawing')
    const from = identities.find(recipe.from, endpointRoles.get(recipe.from) ?? 'node')!, to = identities.find(recipe.to, endpointRoles.get(recipe.to) ?? 'node')!
    const owner = identities.intern({ id: recipe.id, role: 'edge-label', from, to, classNames: ['edge-label'] })
    const first = labelOperations.length
    for (const child of recipe.children) {
      if (child.indent !== 2 || !child.node || child.node.kind !== 'shape' && child.node.kind !== 'text') refuse()
      appendLeaf(child.node, owner)
    }
    labelGroups.push(Object.freeze({ owner, id: recipe.id, connectorSceneId: recipe.connectorSceneId, connectorPublicId: connectorOp.metadata.publicId, from: recipe.from, to: recipe.to, label: recipe.label, first, count: labelOperations.length - first }))
    return null
  }
  const storePending = (item: PendingGraphItem): GraphHandle => {
    const handle = Object.freeze({ kind: 'graph-ref' as const })
    graphHandles.set(handle, pending.length); pending.push(item)
    return handle
  }
  const requireHandle = (token: GraphToken | null): GraphHandle => {
    if (!token || token.kind !== 'graph-ref' || !graphHandles.has(token)) throw new TypeError('Graph handle does not belong to this request')
    return token
  }
  const readPending = (handle: GraphHandle): PendingGraphItem => {
    const index = graphHandles.get(handle)
    if (index === undefined) throw new TypeError('Graph handle does not belong to this request')
    return pending[index]!
  }
  const childHandles = (children: readonly { node: GraphToken | null; indent: number }[]): readonly ChildHandle[] => children.map(child => {
    if (!Number.isSafeInteger(child.indent) || child.indent < 0) refuse()
    return { handle: requireHandle(child.node), indent: child.indent }
  })
  const emptyShellChildren = Object.freeze([])
  const sourceGroup = (handle: GraphHandle, source: GraphGroupFieldProgram | undefined, children: readonly unknown[]): void => {
    if (!native || !options.document) return
    sourceParts(children)
    if (!source) { sourceUncertain = true; return }
    const captured = sourceFields(write => source(handle, handle, emptyShellChildren, write), (key, value, depth) => {
      if (key === 'open' || key === 'close') {
        // These scalar string slots are the actual immutable owned group
        // operation, not a dummy SVG string or a caller-provided cost.
        if (value !== handle || !graphHandles.has(handle)) refuse()
      } else payOwnedDrawingData(value, sourceWork.pay, depth)
    }, false)
    const groupReserved = captured && reserveDirectPaintGroup(sourceWork.pay)
    if (captured && !groupReserved) sourceUncertain = true
    if (!sourceWork.pay()) sourceUncertain = true
    const context = source.paintContext
    if (!context) sourceUncertain = true
    const at = graphHandles.get(handle)!
    pending[at] = { ...pending[at]!, sourceGroupCaptured: captured === true, sourceContext: Object.freeze({ matrix: groupReserved && context?.transform ? Object.freeze(transformMatrix(context.transform)) : undefined, opacity: sceneGroupOpacity(captured ? context?.paint?.opacity : undefined), conditional: !captured || context?.visibility === 'conditional' }) }
  }
  type AtomicNodeGeometry = Exclude<Geometry, { kind: 'compound' | 'path' | 'polyline' }>
  const captureAtomicNodeGeometry = (geometry: Geometry): AtomicNodeGeometry => {
    if (geometry.kind === 'polygon') {
      only(geometry, ['kind', 'points'])
      const points = geometry.points.map(vertex => { only(vertex, ['x', 'y']); return Object.freeze({ x: vertex.x, y: vertex.y }) }); Object.freeze(points)
      return Object.freeze({ kind: 'polygon', points })
    }
    if (geometry.kind !== 'rect' && geometry.kind !== 'line' && geometry.kind !== 'circle' && geometry.kind !== 'ellipse') refuse()
    only(geometry, geometry.kind === 'rect' ? ['kind', 'x', 'y', 'width', 'height', 'rx', 'ry'] : geometry.kind === 'line' ? ['kind', 'x1', 'y1', 'x2', 'y2'] : geometry.kind === 'circle' ? ['kind', 'cx', 'cy', 'r'] : ['kind', 'cx', 'cy', 'rx', 'ry'])
    return Object.freeze({ ...geometry })
  }
  const captureNodeGeometry = (geometry: Geometry): Geometry => {
    if (geometry.kind !== 'compound') return captureAtomicNodeGeometry(geometry)
    only(geometry, ['kind', 'children'])
    const children = geometry.children
    const decoratedRect = children.length === 2 && children[0]!.kind === 'rect' && children[1]!.kind === 'line'
    const circlePair = children.length === 2 && children.every(child => child.kind === 'circle')
    // Only these producer layouts are retained; mixed cases are also joined
    // to their declared source shape below, so other compounds still refuse.
    const subroutine = children.length === 3 && children[0]!.kind === 'rect' && children[1]!.kind === 'line' && children[2]!.kind === 'line'
    const cylinder = children.length === 5 && children[0]!.kind === 'ellipse' && children[1]!.kind === 'rect' && children[2]!.kind === 'line' && children[3]!.kind === 'line' && children[4]!.kind === 'ellipse'
    if (!circlePair && !decoratedRect && !subroutine && !cylinder) refuse()
    const captured = children.map(captureAtomicNodeGeometry); Object.freeze(captured)
    return Object.freeze({ kind: 'compound', children: captured })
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
    const children = geometry.children.map(captureAtomicNodeGeometry); Object.freeze(children)
    return Object.freeze({ kind: 'compound', children })
  }
  const primitive = (token: LabelToken, groupRotation = false): GraphToken => {
    if (!options.document) return token
    const fields = token.fields
    // Only this request's closed numeric shape/prepared-text fields are retained;
    // no Scene node or caller attribute bag enters the pending registry.
    for (const key of ['visibility', 'conditionalPaint', 'surfaceFragment', 'overlapGroup', 'channels', ...(groupRotation ? [] : ['transform'])]) if ((fields as unknown as Record<string, unknown>)[key] !== undefined) refuse()
    if (fields.identity !== undefined) refuse()
    if (fields.attributes) only(fields.attributes, ['className'])
    const common = { id: text(fields.id), role: fields.role, paint: captureLeafPaint(fields.paint), ...(fields.owner ? { owner: Object.freeze({ ...fields.owner }) } : {}), ...(fields.attributes ? { attributes: Object.freeze({ ...fields.attributes }) } : {}) }
    if (token.kind === 'shape') {
      const original = token.fields, geometry = captureNodeGeometry(original.geometry)
      if (original.solidFill !== undefined && original.solidFill !== true) refuse()
      if (original.childPaints && (geometry.kind !== 'compound' || original.childPaints.length !== geometry.children.length)) refuse()
      const childPaints = original.childPaints?.map(value => captureLeafPaint(value)); if (childPaints) Object.freeze(childPaints)
      const sourceCapture = sourceFields(write => visitShapeMarkFields(original, write))
      return storePending({ sourceCapture, kind: 'leaf', token: { kind: 'shape', fields: { ...common, geometry, ...(original.solidFill ? { solidFill: true } : {}), ...(childPaints ? { childPaints } : {}) } } })
    }
    const f = token.fields
    for (const key of ['pageFill', 'baselineShift', 'dominantBaseline', 'fontStyle', 'textDecoration', 'spans']) if ((f as unknown as Record<string, unknown>)[key] !== undefined) refuse()
    if (!f.block) refuse()
    if (native) { finite(f.x); finite(f.y); if (!['start', 'middle', 'end'].includes(f.anchor)) refuse(); for (const key of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (f[key] !== undefined && f[key] !== f.block[key]) refuse() }
    const sourceCapture = sourceFields(write => visitTextMarkFields(f, write))
    return storePending({ sourceCapture, kind: 'leaf', token: { kind: 'text', fields: { ...common, text: f.text, block: f.block, x: f.x, y: f.y, fontSize: f.fontSize, fontWeight: f.fontWeight, letterSpacing: f.letterSpacing, anchor: f.anchor, ...(groupRotation && f.transform ? { transform: Object.freeze({ ...f.transform }) } : {}) } } })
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
        only(recipe, ['id', 'role', 'geometry', 'paint'])
        const geometry = recipe.geometry
        only(geometry, ['kind', 'start', 'topRight', 'rightShoulder', 'firstControl', 'middle', 'secondControl', 'leftShoulder'])
        if (recipe.role !== 'node' || geometry.kind !== 'document-path') refuse()
        const vertex = (value: Readonly<{ x: number; y: number }>) => { only(value, ['x', 'y']); return Object.freeze({ x: finite(value.x), y: finite(value.y) }) }
        return storePending({ kind: 'document-path', metadata: { id: text(recipe.id), role: 'node', paint: captureLeafPaint(recipe.paint), geometry: Object.freeze({ kind: 'document-path', start: vertex(geometry.start), topRight: vertex(geometry.topRight), rightShoulder: vertex(geometry.rightShoulder), firstControl: vertex(geometry.firstControl), middle: vertex(geometry.middle), secondControl: vertex(geometry.secondControl), leftShoulder: vertex(geometry.leftShoulder) }) } })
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
          payOwnedDrawingData(recipe, sourceWork.pay)
          capturedHeader = readDirectPaintHeader({ family: resolvedRenderExecutionPlanOf(native.request).family.id, width: recipe.width, height: recipe.height, colors: recipe.colors, transparent: recipe.transparent },
            sourceHeader.source.characters, () => sourceHeader.source.root, undefined, sourceWork, () => { sourceUncertain = true })
          payOwnedDrawingFields(write => visitDocumentOpenFields(recipe, write), sourceWork.pay)
          sourceCapture = true
          sourceWork.pay()
        } catch { sourceUncertain = true }
        return storePending({ kind: 'header', sourceCapture })
      },
      graphNodeGroup: (recipe: GraphNodeGroupRecipe<GraphToken | null>, source?: GraphGroupFieldProgram) => {
        if (recipe.shape === 'state-note') refuse()
        const { children, labelChild, frameChild, labelObligation, ...rest } = recipe
        const metadata = { ...rest, ...(labelObligation ? { labelObligation: Object.freeze({ id: text(labelObligation.id), frame: labelObligation.frame, available: Object.freeze({ ...labelObligation.available }) }) } : {}) }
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
        const paint = captureLeafPaint(recipe.paint)
        if (paint.fill === undefined || paint.stroke === undefined) refuse()
        const path: BandPath = Object.freeze({ kind: 'path', recipe: Object.freeze({ ...recipe, paint: Object.freeze({ ...paint, fill: paint.fill, stroke: paint.stroke }) }) })
        const sourceCapture = sourceFields(write => visitShapeMarkFields(graphHeaderBandFields(recipe, path), write), (key, value, depth) => {
          if (key !== 'geometry') { payOwnedDrawingData(value, sourceWork.pay, depth); return }
          if (value !== path) refuse()
          payOwnedDrawingFields(write => visitPathGeometryFields(path, write), sourceWork.pay, depth, (key, value, childDepth) => { if (key === 'd') { if (value !== path) refuse() } else payOwnedDrawingData(value, sourceWork.pay, childDepth) })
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
      const leaf = Object.freeze({ kind: 'rect' as const, owner, box: at, id: text(fields.id), role: fields.role, rx: finite(fields.rx, true), ry: finite(fields.ry, true), paint: captureLeafPaint(fields.paint) })
      const sourceCapture = sourceShapeFields(fields, leaf, geometry)
      return storePending({ kind: 'bound-leaf', leaf, sourceCapture })
    },
  }
  const semanticPaths: GraphSemanticPathNodeFactory<GraphToken | null, number> = {
    frame: rectangles.frame,
    path(marks, at, fields) {
      const owner = nativeBoxes.get(at), node = nativePrograms.get(at)
      if (!native || marks !== factory || owner === undefined || !node || !isSemanticPathNodeBody(node) || slab.boxes.owner[at] !== owner || fields.role !== 'node' || fields.geometry.kind !== semanticPathProgramKind(node.semanticShape)) refuse()
      const vertex = (value: Readonly<{ x: number; y: number }>) => { only(value, ['x', 'y']); return Object.freeze({ x: finite(value.x), y: finite(value.y) }) }
      const program = fields.geometry
      const path = (program: SemanticNodePathProgram<Readonly<{ x: number; y: number }>>): PendingSemanticPath => Object.freeze({ kind: 'path', program: mapSemanticPathProgram(program, vertex, vertex, value => finite(value, true)) })
      // This IS the closed pending paint operation consumed by flatten below.
      // Scalar d slots reference it; no disposable geometry is made for fees.
      const geometry: PendingSemanticGeometry = program.kind === 'document-stack-paths'
        ? Object.freeze({ kind: 'compound', children: Object.freeze([path(program.sheets[0]), path(program.sheets[1]), path(program.sheets[2])] as const) }) : path(program)
      const paint = captureLeafPaint(fields.paint), childPaints = fields.childPaints?.map(captureLeafPaint)
      if (program.kind === 'document-stack-paths' ? childPaints?.length !== 3 : childPaints !== undefined) refuse()
      const captured: PendingSemanticFields = Object.freeze({ id: text(fields.id), role: 'node', geometry, paint, ...(childPaints ? { childPaints: Object.freeze(childPaints) } : {}) })
      const readPath = (operation: PendingSemanticPath, depth: number): void => {
        payOwnedDrawingFields(write => visitPathGeometryFields(operation, write), sourceWork.pay, depth, (key, value, childDepth) => {
          if (key === 'd') { if (value !== operation) refuse() }
          else payOwnedDrawingData(value, sourceWork.pay, childDepth)
        })
      }
      const sourceCapture = sourceFields(write => visitShapeMarkFields({ id: fields.id, role: fields.role, geometry, paint: fields.paint, ...(fields.childPaints ? { childPaints: fields.childPaints } : {}) }, write), (key, value, depth) => {
        if (key !== 'geometry') { payOwnedDrawingData(value, sourceWork.pay, depth); return }
        if (value !== geometry) refuse()
        if (geometry.kind === 'path') readPath(geometry, depth)
        else payOwnedDrawingFields(write => visitDocumentStackGeometryFields(geometry.children, write), sourceWork.pay, depth, (key, value, childDepth) => {
          if (key !== 'children') { payOwnedDrawingData(value, sourceWork.pay, childDepth); return }
          if (value !== geometry.children) refuse()
          payOwnedDrawingRoster(geometry.children, sourceWork.pay, childDepth, (child, atDepth) => {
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
      const vertex = (value: Readonly<{ x: number; y: number }>) => { only(value, ['x', 'y']); return Object.freeze({ x: finite(value.x), y: finite(value.y) }) }
      const frame = recipe.frame, sun = recipe.sun
      only(frame, ['x', 'y', 'width', 'height', 'right', 'bottom']); only(sun, ['cx', 'cy', 'r'])
      const landscape = recipe.landscape, ink = captureLeafPaint({ fill: recipe.ink }).fill
      if (ink === undefined || recipe.children.length !== 3) refuse()
      const materialize = <G extends Geometry>(fields: (write: MarkFieldWrite) => void): G => {
        const value = {} as G
        fields((key, field) => Object.defineProperty(value, key, { value: field, enumerable: true, configurable: true, writable: true }))
        return value
      }
      const body = materialize<Extract<Geometry, { kind: 'rect' }>>(program.frameGeometry), sunGeometry = materialize<Extract<Geometry, { kind: 'circle' }>>(program.sunGeometry)
      only(body, ['kind', 'x', 'y', 'width', 'height', 'rx']); only(sunGeometry, ['kind', 'cx', 'cy', 'r'])
      if (body.kind !== 'rect' || body.rx !== 2 || body.x !== frame.x || body.y !== frame.y || body.width !== frame.width || body.height !== frame.height || sunGeometry.kind !== 'circle' || sunGeometry.cx !== sun.cx || sunGeometry.cy !== sun.cy || sunGeometry.r !== sun.r) refuse()
      finite(body.x); finite(body.y); finite(body.width, true); finite(body.height, true); finite(sunGeometry.cx); finite(sunGeometry.cy); finite(sunGeometry.r, true)
      Object.freeze(body); Object.freeze(sunGeometry)
      const path: PendingImagePath = Object.freeze({ kind: 'path', vertices: Object.freeze([vertex(landscape[0]), vertex(landscape[1]), vertex(landscape[2]), vertex(landscape[3]), vertex(landscape[4])] as const) })
      const frameFields = program.children[0](body), sunFields = program.children[1](sunGeometry), pathFields = program.children[2](path)
      const children: PendingImageChildren = Object.freeze([Object.freeze({ node: Object.freeze(frameFields), indent: 0 as const }), Object.freeze({ node: Object.freeze(sunFields), indent: 0 as const }), Object.freeze({ node: Object.freeze(pathFields), indent: 0 as const })] as const)
      for (const [index, child] of children.entries()) {
        const fields = child.node, identity = recipe.children[index]
        if (!identity || fields.id !== identity.id || fields.role !== identity.role || fields.role !== 'icon' || fields.owner?.id !== node.id || fields.owner.role !== 'node') refuse()
        captureLeafPaint(fields.paint)
      }
      const frameCapture = sourceFields(write => visitShapeMarkFields(frameFields, write))
      const sunCapture = sourceFields(write => visitShapeMarkFields(sunFields, write))
      const pathCapture = sourceFields(write => visitShapeMarkFields(pathFields, write), (key, value, depth) => {
        if (key !== 'geometry') { payOwnedDrawingData(value, sourceWork.pay, depth); return }
        if (value !== path) refuse()
        payOwnedDrawingFields(write => program.landscapeGeometry(path, write), sourceWork.pay, depth, (key, value, childDepth) => {
          if (key === 'd') { if (value !== path) refuse() }
          else payOwnedDrawingData(value, sourceWork.pay, childDepth)
        })
      })
      const handle = storePending({ kind: 'bound-image', owner, box: at, recipe: Object.freeze({ id: text(recipe.id), source: text(recipe.source), imageFrame: recipe.imageFrame }), children, sourceChildCaptures: Object.freeze([frameCapture, sunCapture, pathCapture] as const) })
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
      for (const value of [recipe.x, recipe.y, recipe.scale, recipe.size]) finite(value)
      if (recipe.scale < 0 || recipe.size < 0) refuse()
      const captured = Object.freeze({ ...recipe, children: Object.freeze(recipe.children.map((child, index) => { only(child, ['id', 'role']); if (child.id !== semanticChildId(recipe.id, 'path', index) || child.role !== 'icon') refuse(); return Object.freeze({ id: text(child.id), role: child.role }) })), programs: Object.freeze([...recipe.programs]), ink: text(recipe.ink) })
      let count = 0
      return source<GraphToken | null, GraphHandle>({
        shape(fields) {
          const program = captured.programs[count], child = captured.children[count++]
          if (!program || !child || fields.id !== child.id || fields.role !== 'icon' || fields.geometry.kind !== 'path' || fields.geometry.d !== program || fields.owner?.id !== node.id || fields.owner.role !== 'node') refuse()
          const geometry = fields.geometry, paint = captureLeafPaint(fields.paint)
          if (fields.paint.fill !== captured.ink || fields.paint.stroke !== captured.ink || fields.paint.strokeWidth !== '0.8') refuse()
          const sourceCapture = sourceFields(write => visitShapeMarkFields(fields, write), (key, value, depth) => {
            if (key !== 'geometry') { payOwnedDrawingData(value, sourceWork.pay, depth); return }
            if (value !== geometry) refuse()
            payOwnedDrawingFields(write => visitPathGeometryFields(geometry, write), sourceWork.pay, depth, (key, value, childDepth) => { if (key === 'd') { if (value !== geometry) refuse() } else payOwnedDrawingData(value, sourceWork.pay, childDepth) })
          })
          return storePending({ kind: 'bound-glyph', owner, box: at, id: fields.id, geometry, paint, pose: captured, sourceCapture })
        },
        group(fields) {
          if (count !== captured.programs.length || fields.id !== captured.id || fields.role !== 'icon' || fields.join !== '' || fields.owner?.id !== node.id || fields.owner.role !== 'node') refuse()
          const children = childHandles(fields.children), handle = storePending({ kind: 'glyph-group', owner, box: at, recipe: captured, children })
          sourceGroup(handle, groupSource, fields.children)
          return handle
        },
      }, Object.freeze({ kind: 'graph-ref' as const }), Object.freeze({ kind: 'graph-ref' as const }))
    },
  }
  const icons: GraphIconFallbackNodeFactory<GraphToken | null, number> = {
    frame: images.frame, body: images.body, path: images.path,
    fallback(marks, at, fields) {
      const owner = nativeBoxes.get(at), node = nativePrograms.get(at)
      if (!native || marks !== factory || owner === undefined || !node || !isUnknownIconNode(node) || fields.id !== `node:${node.id}:icon` || fields.role !== 'icon' || fields.owner?.id !== node.id || fields.owner.role !== 'node' || fields.block !== node.iconFallbackBlock || !fields.block || fields.text !== fields.block.prepared.source || fields.fontSize !== 10 || fields.baselineShift !== 0 || fields.anchor !== 'middle' || fields.attributes?.className !== 'flowchart-icon-fallback' || fields.attributes.data?.icon !== node.icon) refuse()
      only(fields, ['id', 'role', 'owner', 'text', 'block', 'x', 'y', 'fontSize', 'anchor', 'paint', 'baselineShift', 'attributes'])
      only(fields.owner, ['id', 'role']); only(fields.attributes, ['className', 'data']); only(fields.attributes.data!, ['icon'])
      const sourceCapture = sourceFields(write => visitTextMarkFields(fields, write))
      return storePending({ sourceCapture, kind: 'bound-icon', owner, box: at, fields: Object.freeze({ ...fields, x: finite(fields.x), y: finite(fields.y), owner: Object.freeze({ id: text(fields.owner.id), role: fields.owner.role }), attributes: Object.freeze({ className: fields.attributes.className, data: Object.freeze({ icon: text(node.icon!) }) }), paint: captureLeafPaint(fields.paint) }) })
    },
  }
  const diamonds = {
    frame: rectangles.frame,
    diamond(marks: DrawingFactory<GraphToken | null>, at: number, fields: Parameters<GraphDiamondNodeFactory<GraphToken | null, number>['diamond']>[2], geometry: GraphDiamondGeometryProgram): GraphToken {
      const owner = nativeBoxes.get(at)
      if (!native || marks !== factory || owner === undefined || slab.boxes.owner[at] !== owner || !nativeDiamondBoxes.has(at) || fields.vertices.length !== 4) refuse()
      const vertices = Object.freeze(fields.vertices.map(vertex => Object.freeze({ x: finite(vertex.x), y: finite(vertex.y) })))
      const handle = storePending({ kind: 'bound-diamond', owner, box: at, id: text(fields.id), vertices, paint: captureLeafPaint(fields.paint) })
      const sourceCapture = sourceShapeFields(fields, Object.freeze({ kind: 'polygon' as const, reference: handle }), geometry)
      pending[graphHandles.get(handle)!] = { ...readPending(handle), sourceCapture }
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
      const childPaints = fields.childPaints?.map(paint => captureLeafPaint(paint))
      if (childPaints && (geometry.kind !== 'compound' || geometry.children.length !== childPaints.length)) refuse()
      const sourceCapture = sourceFields(write => visitShapeMarkFields(fields, write))
      return storePending({ sourceCapture, kind: 'bound-outline', owner, box: at, sourceBody, fields: Object.freeze({ id: text(fields.id), role: 'node', geometry, paint: captureLeafPaint(fields.paint), ...(childPaints ? { childPaints: Object.freeze(childPaints) } : {}), ...(fields.solidFill ? { solidFill: true } : {}) }) })
    },
  }
  const groupRow = (reference: number) => native?.groups[reference] ?? refuse()
  const bindGroup = (reference: number, value: GraphToken | null, sourceBody: 'full-frame' | 'derived'): GraphToken => {
    const row = groupRow(reference), handle = requireHandle(value), index = graphHandles.get(handle)!, item = pending[index]!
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
          for (const n of [value.x, value.y, value.width, value.height]) finite(n)
          if (value.width < 0 || value.height < 0) refuse()
          return slab.appendBox({ owner: row.owner, role: 'group', ...rectangleFromSize(value.x, value.y, value.width, value.height) })
        }
        const mapped = mapGroupLanePathProgram(path, frame, value => slab.appendBox({ owner: row.owner, role: 'group', ...value }))
        const program: GroupLanePathProgram<number> = mapped.kind === 'side-band' ? mapped : Object.freeze({ ...mapped, corners: Object.freeze({ ...mapped.corners }), ...(mapped.kind === 'pool-lane-outline' ? { metadata: Object.freeze({ ...(row.metadata.poolLane ? { poolLane: row.metadata.poolLane } : {}), ...(row.metadata.sideHeader ? { sideHeader: row.metadata.sideHeader } : {}) }) } : {}) })
        return storePending({ sourceCapture, kind: 'bound-group-path', owner: row.owner, box: row.box, id: text(fields.id), role: fields.role, paint: captureLeafPaint(fields.paint), program })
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
        const row = groupRow(reference), handle = requireHandle(value), index = graphHandles.get(handle)!, item = pending[index]!
        if (item.kind !== 'band' || row.metadata.sideHeader?.side !== recipe.side) refuse()
        const frame = slab.appendBox({ owner: row.owner, role: 'group', ...rectangleFromSize(recipe.x, recipe.y, recipe.width, recipe.height) })
        pending[index] = { ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }), kind: 'bound-group-path', owner: row.owner, box: row.box, id: recipe.id, role: 'group-header', paint: captureLeafPaint(recipe.paint), program: Object.freeze({ kind: 'side-band', frame, radius: recipe.radius, side: recipe.side }) }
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
      payOwnedDrawingFields(write => geometryProgram(operation, operation, write), sourceWork.pay, depth, (key, value, childDepth) => {
        if (key === 'd') { if (value !== operation) refuse() }
        else if (key === 'points') { if (value !== operation) refuse(); payOwnedProjectedPoints(count, samples, sourceWork.pay, childDepth) }
        else payOwnedDrawingData(value, sourceWork.pay, childDepth)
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
      payOwnedDrawingRecord(value, sourceWork.pay, depth, (field, childDepth, key) => {
        if (key === 'geometry') { if (field !== operation) refuse(); readGeometry(childDepth) }
        else payOwnedDrawingData(field, sourceWork.pay, childDepth)
      })
    }
    const captured = sourceFields(write => visitConnectorMarkFields(fields, endpoints, relationship, route, stroke, markerStart, midMarkers, markerEnd, labels, hit, identity, accessibility, (key, value) => write(key, key === 'terminalProjection' && !deferred ? operation : value)), (key, value, depth) => {
      if (key === 'terminalProjection' && !deferred) {
        if (value !== operation) refuse()
        payOwnedDrawingFields(write => { for (const [field, value] of terminalFields) write(field, value) }, sourceWork.pay, depth, (field, value, childDepth) => {
          if (field === 'geometry') { if (value !== operation) refuse(); readGeometry(childDepth) }
          else if (field === 'hit') { if (!value || typeof value !== 'object') refuse(); readGeometryRecord(value, childDepth) }
          else payOwnedDrawingData(value, sourceWork.pay, childDepth)
        })
      } else if (key === 'route' || key === 'hit') {
        if (value !== route && value !== hit) refuse()
        readGeometryRecord(value as object, depth)
      } else payOwnedDrawingData(value, sourceWork.pay, depth)
    }, false)
    if (captured && deferred && !payDeferredTerminalProjection(sourceWork.pay)) sourceUncertain = true
    if (!sourceWork.pay()) sourceUncertain = true
    // Retain only the original declaration/paint fields consumed by the full
    // checker. Routed endpoint coordinates remain solely in the operation;
    // companion anchors likewise remain in the source anchor column.
    const endpoint = (anchor: typeof endpoints.start) => { if (!anchor) return undefined; const { point: _point, ...declaration } = anchor; return Object.freeze(declaration) }
    const endpointFields = Object.freeze({ from: endpoints.from, to: endpoints.to, ...(endpoints.start ? { start: endpoint(endpoints.start) } : {}), ...(endpoints.end ? { end: endpoint(endpoints.end) } : {}) })
    const labelFields = Object.freeze(labels.map(label => { const { anchor: _anchor, ...fields } = label; return Object.freeze(fields) }))
    const contourFields = Object.freeze(route.contours.map(contour => Object.freeze({ closed: contour.closed, ...(contour.startTangent ? { startTangent: contour.startTangent } : {}), ...(contour.endTangent ? { endTangent: contour.endTangent } : {}) })))
    sourceConnectorReferences.set(operation, Object.freeze({ read: Object.freeze({ lineStyle: fields.lineStyle, endpoints: endpointFields, stroke, markers: Object.freeze({ ...(markerStart ? { start: markerStart } : {}), mid: midMarkers, ...(markerEnd ? { end: markerEnd } : {}) }), labels: labelFields, route: Object.freeze({ closed: route.closed, contours: contourFields }) }), labelCount: labels.length, markers: Object.freeze({ ...(markerStart ? { start: markerStart } : {}), mid: midMarkers, ...(markerEnd ? { end: markerEnd } : {}) }), captured }))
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
      pending[graphHandles.get(token)!] = { ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }), kind: 'bound-note', reference, token: item.token }; return token
    },
    text(marks, reference, fields) {
      const note = noteRow(reference), row = native!.noteInputs.notes[reference]!
      if (marks !== factory || fields.role !== 'label' || fields.id !== `state-note:${note.metadata.id}:text` || fields.block !== row.textBlock || fields.anchor !== 'middle' || row.textAnchor === undefined || fields.x !== slab.points.x[row.textAnchor] || fields.y !== slab.points.y[row.textAnchor]) refuse()
      const token = requireHandle(factory.text(fields)), item = readPending(token)
      if (item.kind !== 'leaf' || item.token.kind !== 'text') refuse()
      pending[graphHandles.get(token)!] = { ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }), kind: 'bound-note', reference, token: item.token }; return token
    },
    leader(marks, reference, recipe) {
      const note = noteRow(reference), row = native!.noteInputs.notes[reference]!
      only(recipe, ['id', 'from', 'to', 'targetRole', 'points', 'paint'])
      if (marks !== factory || row.leader === undefined || recipe.id !== `state-note:${note.metadata.id}:connector` || recipe.from !== note.metadata.target || recipe.to !== `state-note:${note.metadata.id}` || recipe.targetRole !== note.targetKind || recipe.paint.strokeDasharray !== '4 3') refuse()
      const start = slab.paths.pointStart[row.leader]!, count = slab.paths.pointCount[row.leader]!
      if (recipe.points.length !== count || recipe.points.some((p, at) => sourcePointRefs.get(p) !== start + at)) refuse()
      const identity = identities.find(recipe.id, 'edge')
      if (identity === undefined) refuse()
      const operation: NoteLeader = Object.freeze({ owner: note.owner, identity, path: row.leader, sourceBox: note.box, targetOwner: note.targetOwner, targetKind: note.targetKind, id: recipe.id, from: recipe.from, to: recipe.to, paint: Object.freeze({ ...recipe.paint }) })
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
      pendingConnectors.set(handle, token)
      return handle
    },
    text(marks, reference, fields) {
      const row = native?.source.edges[reference]
      if (marks !== factory || !row || fields.block !== row.labelBlock || !fields.block || fields.anchor !== 'middle') refuse()
      const anchor = row.label
      if (anchor !== undefined && (fields.x !== slab.points.x[anchor] || fields.y !== slab.points.y[anchor])) refuse()
      const point = anchor ?? slab.appendPoint({ owner: row.owner, role: 'text-anchor', x: finite(fields.x), y: finite(fields.y) })
      const sourceCapture = sourceFields(write => visitTextMarkFields(fields, write))
      return storePending({ sourceCapture, kind: 'bound-leaf', leaf: Object.freeze({ kind: 'prepared-text', owner: row.owner, id: text(fields.id), role: fields.role, block: fields.block, point, anchor: 'middle', paint: captureLeafPaint(fields.paint), edgeReference: reference }) })
    },
  }
  const boundTitle = (title: RouteTitle, fields: Parameters<DrawingFactory<GraphToken | null>['text']>[0]): GraphToken => {
    if (!native || title !== native.title || fields.id !== 'diagram-title' || fields.role !== 'title' || fields.block !== title.block || fields.text !== title.text || fields.x !== slab.points.x[title.anchor] || fields.y !== slab.points.y[title.anchor] || fields.anchor !== 'middle') refuse()
    if (fields.attributes) only(fields.attributes, ['className'])
    for (const key of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (fields[key] !== undefined && fields[key] !== title.block[key]) refuse()
    const sourceCapture = sourceFields(write => visitTextMarkFields(fields, write))
    return storePending({ sourceCapture, kind: 'bound-leaf', leaf: Object.freeze({ kind: 'prepared-text', owner: title.owner, id: fields.id, role: fields.role, point: title.anchor, block: title.block, anchor: fields.anchor, paint: captureLeafPaint(fields.paint), ...(fields.attributes?.className ? { className: text(fields.attributes.className) } : {}) }) })
  }
  const record = () => {
  if (!options.document) {
    if (!legacy) refuse()
    lowerGraphConnectorDrawing(factory, legacy, { visualLabels: options.visualLabels })
  } else {
    const document = legacy ? lowerGraphDrawing(factory, legacy) : native ? lowerRouteRectangleDrawing(factory, rectangles, diamonds, numerics, semanticPaths, images, icons, knownIcons, groupFactory, noteFactory, edgeFactory, boundTitle, native) : refuse()
    finalSourceHeader = Object.freeze(drawingHeaderFields(document.family, document.width, document.height, document.colors, document.transparent))
    sourceParts(document.parts)
    if (readPending(requireHandle(document.parts[0]!)).kind !== 'header' || readPending(requireHandle(document.parts.at(-1)!)).kind !== 'close') refuse()
    if (native) {
      native.source.verify()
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
          for (const value of [recipe.id, recipe.publicId, recipe.label, recipe.href, recipe.floatingNoteId]) if (value !== undefined) text(value)
          if (recipe.href && !isSafeActionHref(recipe.href)) refuse()
          for (const child of item.children) validate(child.handle, actual)
          return
        }
        if (item.kind === 'bound-connector') {
          const row = native.source.edges[item.reference], op = connectorTokens.get(item.token)
          if (owner !== undefined || !row || !op || op.identity !== row.owner || op.sourcePath !== row.path) refuse()
          return
        }
        if (item.kind === 'edge-label-group') {
          const token = pendingConnectors.get(item.connector), op = token && connectorTokens.get(token)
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
        for (const value of [recipe.id, recipe.publicId]) text(value)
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
        case 'bound-connector': { const metadata = connectorTokens.get(item.token)!.metadata; return { kind: 'connector', id: metadata.id, role: 'edge', identity: { id: metadata.publicId, role: 'edge' } } }
        case 'node-group': case 'note-group': case 'subgraph-group': case 'edge-label-group': case 'bound-image': case 'glyph-group': return undefined
      }
    }
    const sourceGroups: DirectPaintGroupRead[] = [], sourceContexts: Readonly<ReturnType<typeof directPaintGroupContext>>[] = []
    const emptySourceContext = Object.freeze(directPaintGroupContext([]))
    const pushSourceGroup = (group: DirectPaintGroupRead): void => {
      sourceGroups.push(group)
      const context = directPaintGroupContext(sourceGroups)
      if (context.parentMatrix) Object.freeze(context.parentMatrix)
      sourceContexts.push(Object.freeze(context))
    }
    const popSourceGroup = (): void => { sourceGroups.pop(); sourceContexts.pop() }
    const sourceOccurrence = (leaf: SourceLeaf, key: string, ancestors: readonly Readonly<SceneOwner>[], eventStart: number, eventEnd: number): void => {
      const owner = leaf.owner ?? ancestors.at(-1) ?? leaf.identity ?? { id: leaf.id, role: leaf.role }
      const context = sourceContexts.at(-1) ?? emptySourceContext
      sourceOccurrences.push(Object.freeze({ context: Object.freeze(context), kind: leaf.kind, id: leaf.id, role: leaf.role, ...(leaf.element ? { element: leaf.element } : {}),
        key, order: sourceOccurrences.length, ...(leaf.sourceCapture === undefined ? {} : { sourceCapture: leaf.sourceCapture }), owner: Object.freeze({ id: owner.id, role: owner.role }), ancestors, eventStart, eventEnd }))
    }
    const emptySourceAncestors: readonly Readonly<SceneOwner>[] = Object.freeze([])
    const flatten = (handle: GraphHandle, key: string, indent = 0, owner?: number, ancestors = emptySourceAncestors): void => {
      const item = readPending(handle), eventStart = events.length
      flattenItem(handle, item, key, indent, owner, ancestors, eventStart)
      const leaf = sourceLeaf(item)
      if (leaf) sourceOccurrence({ ...leaf, ...(item.sourceCapture === undefined ? {} : { sourceCapture: item.sourceCapture }) }, key, ancestors, eventStart, events.length)
    }
    const flattenItem = (handle: GraphHandle, item: PendingGraphItem, key: string, indent: number, owner: number | undefined, ancestors: readonly Readonly<SceneOwner>[], eventStart: number): void => {
      if (item.kind === 'header' || item.kind === 'close') return
      if (item.kind === 'defs') { events.push(Object.freeze({ kind: 'defs', indent })); return }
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
          labelOperations.push({ kind: 'prepared-text', owner: note.owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'point', index: anchor }, text: textIndex, anchor: fields.anchor, paint: captureLeafPaint(fields.paint) })
          event = { kind: 'leaf', index: labelOperations.length - 1 }
        }
        events.push(Object.freeze({ ...event, indent, sourceBox: note.box })); return
      }
      if (item.kind === 'note-leader') {
        const note = noteRow(item.reference), row = native!.noteInputs.notes[item.reference]!, operation = item.operation
        if (owner !== note.owner || row.leader === undefined || operation.path !== row.leader || operation.owner !== note.owner || identities.entries[operation.identity]?.id !== operation.id) refuse()
        noteLeaders.push(operation)
        events.push(Object.freeze({ kind: 'connector', index: noteLeaders.length - 1, noteLeader: true, sourceBox: note.box, indent })); return
      }
      if (item.kind === 'bound-group-path') {
        if (owner !== item.owner || nativeGroupBoxes.get(item.box) !== owner) refuse()
        const identity = identities.find(item.id, item.role) ?? refuse()
        surfaces.push(Object.freeze({ kind: 'group-lane-path', owner, sourceBox: item.box, identity, diagnosticIdentity: Object.freeze({ id: item.id, role: item.role }), program: item.program, paint: item.paint }))
        events.push(Object.freeze({ kind: 'surface', index: surfaces.length - 1, indent, sourceBox: item.box })); return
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
          labelOperations.push({ kind: 'prepared-text', owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'point', index: point }, text: textIndex, anchor: fields.anchor, rotation: -90, paint: captureLeafPaint(fields.paint) })
          event = { kind: 'leaf', index: labelOperations.length - 1 }
        } else if (item.sourceBody === 'full-frame') {
          if (token.kind !== 'shape' || token.fields.geometry.kind !== 'rect') refuse()
          const geometry = token.fields.geometry, fields = token.fields
          if (geometry.x !== slab.boxes.x[item.box] || geometry.y !== slab.boxes.y[item.box] || geometry.width !== slab.boxes.width[item.box] || geometry.height !== slab.boxes.height[item.box]) refuse()
          const identity = identities.find(fields.id, fields.role)
          if (identity === undefined) refuse()
          labelOperations.push({ kind: 'rect', owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'box', index: item.box }, paint: captureLeafPaint(fields.paint), ...(geometry.rx !== undefined ? { rx: geometry.rx } : {}), ...(geometry.ry !== undefined ? { ry: geometry.ry } : {}) })
          event = { kind: 'leaf', index: labelOperations.length - 1 }
        } else event = appendLeaf(token, owner, undefined, item.box)
        events.push(Object.freeze({ ...event, indent, sourceBox: item.box })); return
      }
      if (item.kind === 'bound-outline') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const fields = item.fields, geometry = fields.geometry
        const pieces = geometry.kind === 'compound' ? geometry.children : [geometry]
        const childCount = compoundCount(pieces.length), sourcePaint = captureLeafPaint(fields.paint)
        for (const [childIndex, piece] of pieces.entries()) {
          const compound = geometry.kind === 'compound' ? Object.freeze({ diagnosticIdentity: Object.freeze({ id: fields.id, role: fields.role }), childIndex, childCount, sourcePaint, sourceGeometryFields: sourceGeometrySignatureFields(piece), ...(fields.childPaints ? { sourceChildPaints: fields.childPaints } : {}) }) : undefined
          let event: Readonly<{ kind: 'leaf' | 'surface'; index: number }>
          if (childIndex === 0 && item.sourceBody === 'full-frame') {
            // Source provenance selects reuse; equality only rejects drift.
            if (piece.kind !== 'rect' || piece.x !== slab.boxes.x[item.box] || piece.y !== slab.boxes.y[item.box] || piece.width !== slab.boxes.width[item.box] || piece.height !== slab.boxes.height[item.box]) refuse()
            const identity = identities.find(fields.id, fields.role)
            if (identity === undefined) refuse()
            labelOperations.push({ kind: 'rect', owner: item.owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'box', index: item.box }, paint: captureLeafPaint(fields.childPaints?.[childIndex] ?? fields.paint), ...(piece.rx !== undefined ? { rx: piece.rx } : {}), ...(piece.ry !== undefined ? { ry: piece.ry } : {}) })
            event = { kind: 'leaf', index: labelOperations.length - 1 }
          } else {
            event = appendLeaf({ kind: 'shape', fields: { id: fields.id, role: fields.role, geometry: piece, paint: fields.childPaints?.[childIndex] ?? fields.paint, ...(fields.solidFill ? { solidFill: true } : {}) } }, item.owner, compound, item.box)
          }
          events.push(Object.freeze({ ...event, indent, sourceBox: item.box, ...(fields.solidFill ? { sourceSolidFill: true as const } : {}), ...(compound ? { compound } : {}) }))
        }
        return
      }
      if (item.kind === 'bound-diamond') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const identity = identities.find(item.id, 'node')
        if (identity === undefined) refuse()
        const pointStart = slab.points.x.length
        for (const vertex of item.vertices) slab.appendPoint({ owner: item.owner, role: 'shape-vertex', x: vertex.x, y: vertex.y })
        const path = slab.appendPath({ owner: item.owner, pointStart, pointCount: 4 })
        surfaces.push(Object.freeze({ kind: 'polygon', owner: item.owner, identity, sourceBox: item.box, path, diagnosticIdentity: Object.freeze({ id: item.id, role: 'node' }), paint: item.paint }))
        events.push(Object.freeze({ kind: 'surface', index: surfaces.length - 1, indent, sourceBox: item.box })); return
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
        events.push(Object.freeze({ kind: 'leaf', index, indent })); return
      }
      if (item.kind === 'glyph-group') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const recipe = item.recipe, pose = slab.appendBox({ owner, role: 'region', ...rectangleFromSize(recipe.x, recipe.y, recipe.size, recipe.size) })
        const wrapper: GraphWrapper = Object.freeze({ kind: 'icon', owner, diagnosticId: recipe.id, className: 'flowchart-icon', icon: Object.freeze({ source: recipe.icon, box: pose }) })
        events.push(Object.freeze({ kind: 'open', wrapper, indent, sourceBox: item.box }))
        const childAncestors = Object.freeze([...ancestors, Object.freeze({ id: recipe.id, role: 'icon' as const })])
        if (item.sourceContext) pushSourceGroup(item.sourceContext)
        for (const [index, child] of item.children.entries()) {
          const glyph = readPending(child.handle)
          if (glyph.kind !== 'bound-glyph' || glyph.owner !== owner || glyph.pose !== recipe) refuse()
          const eventStart = events.length
          const identity = identities.find(glyph.id, 'icon')
          if (identity === undefined) refuse()
          surfaces.push(Object.freeze({ kind: 'curated-icon', owner, identity, sourceBox: item.box, diagnosticIdentity: Object.freeze({ id: glyph.id, role: 'icon' }), paint: glyph.paint, program: glyph.geometry.d, pose }))
          events.push(Object.freeze({ kind: 'surface', index: surfaces.length - 1, indent, inline: true, sourceBox: item.box }))
          sourceOccurrence({ kind: 'shape', id: glyph.id, role: 'icon', owner: identities.entries[owner]!, ...(glyph.sourceCapture === undefined ? {} : { sourceCapture: glyph.sourceCapture }) }, `${key}.${index}`, childAncestors, eventStart, events.length)
        }
        if (item.sourceContext) popSourceGroup()
        events.push(Object.freeze({ kind: 'close', indent, inline: true, sourceBox: item.box })); return
      }
      if (item.kind === 'bound-icon') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const fields = item.fields, block = fields.block!, identity = identities.find(fields.id, fields.role)
        if (identity === undefined) refuse()
        const point = slab.appendPoint({ owner: item.owner, role: 'text-anchor', x: fields.x, y: fields.y })
        let textIndex = textIndices.get(block)
        if (textIndex === undefined) { textIndex = texts.length; texts.push(block); textIndices.set(block, textIndex) }
        labelOperations.push({ kind: 'prepared-text', owner: item.owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, primitive: { kind: 'point', index: point }, text: textIndex, anchor: fields.anchor, paint: captureLeafPaint(fields.paint), className: 'flowchart-icon-fallback', baselineShift: 0, dataIcon: fields.attributes!.data!.icon })
        const index = labelOperations.length - 1
        leafByHandle.set(handle, index); eventByLeaf.set(index, events.length)
        events.push(Object.freeze({ kind: 'leaf', index, indent })); return
      }
      if (item.kind === 'bound-image') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const recipe = item.recipe, frame = recipe.imageFrame, imageOwner = item.owner
        const wrapper: GraphWrapper = Object.freeze({ kind: 'image', owner: imageOwner, diagnosticId: recipe.id, className: 'flowchart-image-placeholder', image: Object.freeze({ source: recipe.source, width: frame.width, height: frame.height, pos: frame.pos, constraint: frame.constraint }) })
        events.push(Object.freeze({ kind: 'open', wrapper, indent, sourceBox: item.box }))
        const frameFields = item.children[0].node, sunFields = item.children[1].node, pathFields = item.children[2].node
        const body = appendLeaf({ kind: 'shape', fields: frameFields }, imageOwner, undefined, item.box)
        events.push(Object.freeze({ ...body, indent, inline: true, sourceBox: item.box }))
        const sun = appendLeaf({ kind: 'shape', fields: sunFields }, imageOwner, undefined, item.box)
        events.push(Object.freeze({ ...sun, indent, inline: true, sourceBox: item.box }))
        const vertex = (value: Readonly<{ x: number; y: number }>) => slab.appendPoint({ owner: imageOwner, role: 'shape-vertex', x: value.x, y: value.y }), v = pathFields.geometry.vertices
        surfaces.push(Object.freeze({ kind: 'image-landscape', owner: imageOwner, identity: identities.intern({ id: pathFields.id, role: pathFields.role, parent: imageOwner }), diagnosticIdentity: Object.freeze({ id: pathFields.id, role: pathFields.role }), sourceBox: item.box, paint: captureLeafPaint(pathFields.paint), vertices: Object.freeze([vertex(v[0]), vertex(v[1]), vertex(v[2]), vertex(v[3]), vertex(v[4])] as const) }))
        events.push(Object.freeze({ kind: 'surface', index: surfaces.length - 1, indent, inline: true, sourceBox: item.box }), Object.freeze({ kind: 'close', indent, inline: true, sourceBox: item.box }))
        const imageAncestors = Object.freeze([...ancestors, Object.freeze({ id: recipe.id, role: 'icon' as const })]), semanticOwner = identities.entries[imageOwner]!
        if (item.sourceContext) pushSourceGroup(item.sourceContext)
        for (const [at, child] of item.children.entries()) sourceOccurrence({ kind: 'shape', id: child.node.id, role: child.node.role, owner: semanticOwner, ...(item.sourceChildCaptures ? { sourceCapture: item.sourceChildCaptures[at] } : {}) }, `${key}.${at}`, imageAncestors, eventStart + 1 + at, eventStart + 2 + at)
        if (item.sourceContext) popSourceGroup()
        return
      }
      if (item.kind === 'bound-semantic-path') {
        if (owner !== item.owner || nativeBoxes.get(item.box) !== owner) refuse()
        const pathOwner = owner, fields = item.fields, geometry = fields.geometry, sourcePaint = captureLeafPaint(fields.paint)
        const append = (program: SemanticNodePathProgram<Readonly<{ x: number; y: number }>>, childIndex?: number): void => {
          const identity = identities.intern({ id: fields.id, role: 'node', parent: pathOwner }), compound = childIndex === undefined ? undefined : Object.freeze({ diagnosticIdentity: Object.freeze({ id: fields.id, role: fields.role }), childIndex, childCount: 3 as const, sourcePaint, sourceGeometryFields: sourcePathSignatureFields(program), ...(fields.childPaints ? { sourceChildPaints: fields.childPaints } : {}) })
          const vertex = (value: Readonly<{ x: number; y: number }>) => slab.appendPoint({ owner: pathOwner, role: 'shape-vertex', x: value.x, y: value.y })
          const refs = mapSemanticPathProgram(program, vertex, value => point(value, pathOwner, true))
          surfaces.push(Object.freeze({ kind: 'semantic-path', owner: pathOwner, sourceBox: item.box, ...(childIndex ? {} : { identity }), diagnosticIdentity: Object.freeze({ id: fields.id, role: fields.role }), paint: childIndex === undefined ? sourcePaint : fields.childPaints![childIndex]!, program: refs, ...(compound ? { compound } : {}) }))
          events.push(Object.freeze({ kind: 'surface', index: surfaces.length - 1, indent, sourceBox: item.box, ...(compound ? { compound } : {}) }))
        }
        if (geometry.kind === 'compound') for (const [at, path] of geometry.children.entries()) append(path.program, at)
        else append(geometry.program)
        return
      }
      if (item.kind === 'bound-connector') {
        events.push(Object.freeze({ kind: 'connector', index: item.token.index, indent })); return
      }
      if (item.kind === 'connector') {
        const actual = connector(item.metadata); pendingConnectors.set(handle, actual)
        events.push(Object.freeze({ kind: 'connector', index: actual.index, indent })); return
      }
      if (item.kind === 'document-path') {
        if (owner === undefined || !documentNodes.has(owner)) throw new TypeError('Document path requires its declared document node owner')
        const documentOwner = owner, recipe = item.metadata, geometry = recipe.geometry
        const identity = identities.intern({ id: recipe.id, role: recipe.role, parent: documentOwner })
        const vertex = (value: Readonly<{ x: number; y: number }>) => slab.appendPoint({ owner: documentOwner, role: 'shape-vertex', x: value.x, y: value.y })
        const surface: GraphSurface = Object.freeze({ kind: 'document-path', owner, identity, diagnosticIdentity: Object.freeze({ id: recipe.id, role: recipe.role }), paint: recipe.paint, start: vertex(geometry.start), topRight: vertex(geometry.topRight), rightShoulder: vertex(geometry.rightShoulder), firstControl: point(geometry.firstControl, owner, true), middle: vertex(geometry.middle), secondControl: point(geometry.secondControl, owner, true), leftShoulder: vertex(geometry.leftShoulder) })
        surfaces.push(surface); events.push(Object.freeze({ kind: 'surface', index: surfaces.length - 1, indent })); return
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
          const childCount = geometry.children.length === 2 ? 2 : geometry.children.length === 3 ? 3 : 5, sourcePaint = captureLeafPaint(fields.paint)
          if (childCount === 2 && geometry.children[0]!.kind === 'rect' && decoratedRectangles.get(owner) !== 2) throw new TypeError('Only the declared decorated rectangle admits this two-child compound')
          if (childCount === 3 && nodeShapes.get(owner) !== 'subroutine' && decoratedRectangles.get(owner) !== 3) throw new TypeError('Only the actual subroutine or window-pane producer admits this three-child compound')
          if (childCount === 5 && !verticalCylinders.has(owner)) throw new TypeError('Only the actual vertical cylinder producer admits this five-child compound')
          for (const [childIndex, child] of geometry.children.entries()) {
            const { childPaints, ...common } = fields
            const piece: LabelToken = { kind: 'shape', fields: { ...common, geometry: child, paint: childPaints?.[childIndex] ?? fields.paint } }
            const compound = Object.freeze({ diagnosticIdentity: Object.freeze({ id: fields.id, role: fields.role }), childIndex, childCount, sourcePaint, sourceGeometryFields: sourceGeometrySignatureFields(child), ...(fields.childPaints ? { sourceChildPaints: fields.childPaints } : {}) })
            events.push(Object.freeze({ ...appendLeaf(piece, owner, compound), indent, compound }))
          }
        } else {
          const event = appendLeaf(token, owner)
          if (event.kind === 'leaf') { leafByHandle.set(handle, event.index); eventByLeaf.set(event.index, events.length) }
          events.push(Object.freeze({ ...event, indent }))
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
          for (const value of Object.values(declaration.available)) finite(value)
          if (declaration.available.width < 0 || declaration.available.height < 0) refuse()
          const frame = item.frameChild && item.children.filter(child => child.handle === item.frameChild).length === 1 ? item.frameChild : undefined
          obligations.push({ label: item.labelChild, ...(frame ? { frame } : {}), owner: identities.find(recipe.publicId, recipe.role)!, declaration })
        }
        if (!/^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/.test(recipe.className)) refuse()
        const status = recipe.channels?.status
        if (recipe.channels && (Object.keys(recipe.channels).some(key => key !== 'status') || !(recipe.shape === 'state-start' && status === 'start' || recipe.shape === 'state-end' && status === 'end'))) refuse()
        for (const value of [recipe.label, recipe.shape, recipe.semanticShape, recipe.href, recipe.floatingNoteId]) if (value !== undefined) text(value)
        if (recipe.href && !isSafeActionHref(recipe.href)) refuse()
        wrapper = Object.freeze({ kind: recipe.role, owner: identities.find(recipe.publicId, recipe.role)!, diagnosticId: recipe.id, publicId: recipe.publicId, className: recipe.className, label: recipe.label, shape: recipe.shape, ...(status === 'start' || status === 'end' ? { sourceChannels: Object.freeze({ status }) } : {}), ...(recipe.semanticShape ? { semanticShape: recipe.semanticShape } : {}), ...(recipe.href ? { href: recipe.href } : {}), ...(recipe.floatingNoteId !== undefined ? { floatingNoteId: recipe.floatingNoteId } : {}) })
      } else if (item.kind === 'note-group') {
        const recipe = item.metadata, owner = nativeNoteOwners.get(recipe.publicId)
        if (owner === undefined) refuse()
        wrapper = Object.freeze({ kind: 'note', owner, diagnosticId: text(recipe.id), publicId: text(recipe.publicId), className: 'state-note', target: text(recipe.target), side: recipe.side })
      } else if (item.kind === 'subgraph-group') {
        const recipe = item.metadata
        if (recipe.label !== undefined) text(recipe.label)
        if (recipe.parentId !== undefined) text(recipe.parentId)
        wrapper = Object.freeze({ kind: recipe.kind, owner: identities.find(recipe.publicId, 'group')!, diagnosticId: recipe.id, publicId: recipe.publicId, ...(recipe.label !== undefined ? { label: recipe.label } : {}), ...(recipe.parentId ? { parentId: recipe.parentId } : {}) })
      } else {
        const recipe = item.metadata, actual = pendingConnectors.get(item.connector)
        if (!actual || !connectorTokens.has(actual)) throw new TypeError('Companion connector token is not owned by this graph document')
        const op = connectorTokens.get(actual)!
        if (op.metadata.id !== recipe.connectorSceneId || op.metadata.from !== recipe.from || op.metadata.to !== recipe.to) refuse()
        const from = identities.find(recipe.from, endpointRoles.get(recipe.from) ?? 'node')!, to = identities.find(recipe.to, endpointRoles.get(recipe.to) ?? 'node')!
        childOwner = native ? op.identity : undefined
        wrapper = Object.freeze({ kind: 'edge-label', owner: identities.intern({ id: recipe.id, role: 'edge-label', from, to, classNames: ['edge-label'] }), diagnosticId: text(recipe.id), label: text(recipe.label), from: recipe.from, to: recipe.to })
      }
      events.push(Object.freeze({ kind: 'open', wrapper, indent }))
      const sourceIdentity: Readonly<SceneOwner> = Object.freeze({ id: item.sourceGroupCaptured === false ? wrapper.diagnosticId : wrapper.publicId ?? wrapper.diagnosticId, role: wrapper.kind === 'subgraph' || wrapper.kind === 'concurrency-region' ? 'group' : wrapper.kind === 'image' ? 'icon' : wrapper.kind })
      const childAncestors = Object.freeze([...ancestors, sourceIdentity])
      if (item.sourceContext) pushSourceGroup(item.sourceContext)
      for (const [at, child] of item.children.entries()) flatten(child.handle, `${key}.${at}`, indent + child.indent, childOwner ?? wrapper.owner, childAncestors)
      if (item.sourceContext) popSourceGroup()
      events.push(Object.freeze({ kind: 'close', indent }))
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
      const obligation: GraphLabelObligation = Object.freeze({ id: binding.declaration.id, frame: 'node', declaredAvailable: declared, declaredPlacement: Object.freeze({ x: label.token.fields.x, y: label.token.fields.y }), ...(availableOperation !== undefined ? { availableOperation } : {}) })
      const eventIndex = eventByLeaf.get(labelIndex)!
      events[eventIndex] = Object.freeze({ ...events[eventIndex]!, labelObligation: obligation })
    }
    // No pending topology or raw recipe is exposed by the sealed request.
    pending.length = 0
  }
  if (!colors) refuse()
  if (native) native.verify()
  const labelList = options.visualLabels ? (native ? createLiveLeafPaintList(slab, identities, texts, labelOperations) : createLeafPaintList(slab, identities, texts, labelOperations)) : undefined
  const sourceGeometry = labelList ? labelList.geometry : native ? refuse() : slab.snapshot()
  const result = Object.freeze({ geometry: sourceGeometry, identities: labelList?.identities ?? Object.freeze([...identities.entries]), operations: Object.freeze(operations), noteLeaders: Object.freeze(noteLeaders), markers: Object.freeze(markers), colors, ...(labelList ? { labelList } : {}), labelGroups: Object.freeze(labelGroups), ...(options.document ? { header: header!, events: Object.freeze(events), surfaces: Object.freeze(surfaces) } : {}) })
  owned.set(result, Object.freeze({ kind: 'record', resources: originalMarkers, connectors: sourceConnectorReferences, ...(finalSourceHeader ? { finalHeader: finalSourceHeader } : {}), ...(native && options.document ? { initialHeader: Object.freeze(drawingHeaderFields(resolvedRenderExecutionPlanOf(native.request).family.id, width, height, native.colors, transparent)) } : {}) }))
  if (native) nativeRecords.set(result, native)
  if (options.document) {
    if (!compiledHeader) refuse()
    const visitLabels: PaintLabelVisitor | undefined = native ? visit => {
      assertRecordedGraphSource(result)
      const frame = (row: RouteRectangleDrawing['nodes'][number]) => ({ x: slab.boxes.x[row.box]!, y: slab.boxes.y[row.box]!, width: slab.boxes.width[row.box]!, height: slab.boxes.height[row.box]!, shape: row.metadata.shape, semanticShape: row.metadata.semanticShape, borders: row.metadata.borders, inlineStyle: row.metadata.inlineStyle })
      for (const row of native.nodes) {
        if (!row.metadata.label.trim()) continue
        const at = projectedNodeLabelPoint({ nodeFrame: frame, nodeBlock: node => node.metadata.labelBlock, image: node => node.metadata.image, icon: node => node.metadata.icon, imageFrame: node => node.metadata.imageFrame }, row)
        const fields = retainedLabelGeometry(row.metadata.labelBlock, at.x, at.y, frame(row))
        visit(row.metadata.id, fields.labelBounds, fields.labelContainer)
      }
      assertRecordedGraphSource(result)
    } : undefined
    ownedDocuments.set(result, Object.freeze({ work: Object.freeze({ scope: 'partial-source-creation', operations: sourceWork.operations, exhausted: sourceWork.exhausted, complete: false, initialHeaderCaptured, uncertain: sourceUncertain }),
      program: Object.freeze({ header: compiledHeader, ...(capturedHeader ? { capturedHeader } : {}), occurrences: Object.freeze(sourceOccurrences), ...(visitLabels ? { visitLabels } : {}) }) }))
  }
  return result
  }
  return native ? native.source.withJournal(() => withDeferredTerminalProjections(record)) : record()
}

export interface GraphSourceEmissionWork {
  readonly scope: 'partial-source-emission'
  readonly operations: number
  readonly exhausted: boolean
  readonly uncertain: boolean
  readonly complete: false
  readonly missingCaptureFacts: number
  /** Positive existing-limit findings only; an empty list is not admission. */
  readonly outsideOriginalLimits: readonly SourceOriginalLimit[]
  /** Original capture/reservation outcomes, not ink or final-byte proof. */
  readonly observations: readonly Readonly<{ key: string; captured: boolean | undefined; observed: boolean | undefined }>[]
  readonly header: Omit<SceneDoc, 'parts'>
}
/** Continue the original allowance after creation, with actual source header,
 * logical occurrences and emitted resource programs. This remains a partial
 * accounting boundary until every producer and full checker is qualified. */
export function readRecordedGraphEmissionWork(recorded: RecordedGraphDocument, components: WrittenGraphConnectors): GraphSourceEmissionWork {
  assertRecordedGraphSource(recorded)
  const source = owned.get(recorded), emitted = owned.get(components), input = recordedPaintInputs(recorded)
  if (source?.kind !== 'record' || emitted?.kind !== 'components' || emitted.recorded !== recorded) throw new TypeError('Graph source emission requires its actual written components')
  if (emitted.emission.value) return emitted.emission.value
  const retain = (value: GraphSourceEmissionWork): GraphSourceEmissionWork => { emitted.emission.value = value; return value }
  if (!source.initialHeader || emitted.outsideOriginalLimits.length) {
    // The low-level positioned adapter has no source-capture prefix. An
    // operand beyond an actual original limit also has no whole-source paint
    // receipt. Neither context can manufacture admission from partial fees.
    return retain(Object.freeze({ scope: 'partial-source-emission', operations: input.work.operations, exhausted: input.work.exhausted, uncertain: true, complete: false, missingCaptureFacts: input.program.occurrences.length + 1, outsideOriginalLimits: emitted.outsideOriginalLimits,
      header: Object.freeze(drawingHeaderFields(source.finalHeader?.family ?? 'flowchart', Number(formatSvgNumber(recorded.header.width)), Number(formatSvgNumber(recorded.header.height)), recorded.header.colors, recorded.header.transparent)),
      observations: Object.freeze(input.program.occurrences.map(occurrence => Object.freeze({ key: occurrence.key, captured: undefined, observed: undefined }))) }))
  }
  const work = createPaintWork(MAX_OCCLUSION_OPERATIONS, input.work)
  let uncertain = input.work.uncertain || !input.work.initialHeaderCaptured, missingCaptureFacts = 0
  const unknown = () => { uncertain = true }
  const finalHeader = source.finalHeader
  let capturedFinal = false
  if (finalHeader) try { payOwnedDrawingData(finalHeader, work.pay); capturedFinal = true } catch { unknown() }
  else { unknown(); missingCaptureFacts++ }
  const captured = input.program.capturedHeader ?? (input.work.initialHeaderCaptured ? source.initialHeader : undefined)
    ?? Object.freeze({ ...(source.initialHeader ?? drawingHeaderFields('flowchart', recorded.header.width, recorded.header.height, recorded.header.colors, recorded.header.transparent)), colors: Object.freeze({ bg: 'none', fg: 'none' }) })
  const header = Object.freeze({ ...captured, family: capturedFinal && finalHeader ? finalHeader.family : source.initialHeader?.family ?? 'flowchart' })
  if (!capturedFinal || !finalHeader || !sameDirectPaintData({ ...finalHeader, width: Number(formatSvgNumber(finalHeader.width)), height: Number(formatSvgNumber(finalHeader.height)) }, header, work.pay, true)) unknown()
  const references: MarkerDescriptor[] = [], resources = new Map<string, SourceMarkerLiteral | undefined>()
  const observations: Array<GraphSourceEmissionWork['observations'][number]> = []
  for (const occurrence of input.program.occurrences) {
    if (occurrence.kind === 'connector') {
      const event = recorded.events[occurrence.eventStart]
      const operation = event?.kind === 'connector' ? event.noteLeader ? recorded.noteLeaders[event.index] : recorded.operations[event.index] : undefined
      const fields = operation && source.connectors.get(operation)
      if (!fields || fields.captured === undefined) { missingCaptureFacts++; unknown(); observations.push(Object.freeze({ key: occurrence.key, captured: undefined, observed: undefined })); continue }
      if (!fields.captured || !reserveDirectPaintOccurrence(fields.labelCount, work.pay)) { observations.push(Object.freeze({ key: occurrence.key, captured: fields.captured, observed: false })); continue }
      retainDirectPaintMarkerReferences({ start: () => fields.markers.start, mid: () => fields.markers.mid, end: () => fields.markers.end }, references, work.pay)
      observations.push(Object.freeze({ key: occurrence.key, captured: true, observed: !work.exhausted }))
    } else {
      if (occurrence.sourceCapture === undefined) { missingCaptureFacts++; unknown(); observations.push(Object.freeze({ key: occurrence.key, captured: undefined, observed: undefined })); continue }
      if (!occurrence.sourceCapture || !reserveDirectPaintOccurrence(0, work.pay)) { observations.push(Object.freeze({ key: occurrence.key, captured: occurrence.sourceCapture, observed: false })); continue }
      if (occurrence.kind === 'document' && occurrence.element === 'definitions') captureDirectPaintDefinitions(emitted.definitions, resources, work.pay, unknown)
      observations.push(Object.freeze({ key: occurrence.key, captured: true, observed: !work.exhausted }))
    }
  }
  verifyDirectPaintMarkerResources(references, resources, work.pay, MAX_OCCLUSION_OPERATIONS, true, unknown, {
    expected(marker) { const value = emitted.markerLiterals.get(marker); if (!value) throw new TypeError('Source marker was not emitted by this definition program'); return value },
    characters: expected => expected.trimmedCharacters,
    same: (actual, expected) => actual === expected,
  })
  assertRecordedGraphSource(recorded)
  return retain(Object.freeze({ scope: 'partial-source-emission', operations: work.operations, exhausted: work.exhausted, uncertain, complete: false, missingCaptureFacts, outsideOriginalLimits: emitted.outsideOriginalLimits, observations: Object.freeze(observations), header }))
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
    prepared.verify()
    afterTitle?.(title)
    if (boundary === 'final') { assertDrawingBackendConformance(request); prepared.verify() }
    const result = finishRouteGraphDrawing(prepared, request, boundary, title)
    prepared.verify()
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
  const drawing: RouteRectangleDrawing = Object.freeze({ ...prepared, ...(title ? { title } : {}) })
  const recorded = recordGraph({ kind: 'route', drawing }, request.source.originalText, { visualLabels: true, document: true }) as RecordedGraphDocument
  return boundary === 'record' ? recorded : writeFinalGraphSvg(recorded, { idPrefix: request.renderOptions.idPrefix, compact: request.renderOptions.compact, pageBackdrop: request.appearance.styled && request.appearance.style !== undefined, title: request.source.accessibility.title, description: request.source.accessibility.descr })
}

/** The winning viewport trial already performed its actual title phase.
 * Only this operation can continue; drawing and conformance are still unpaid. */
export function writeProjectedRouteGraphSvg(operation: RouteTitleProjection, request: ResolvedRenderRequest): WrittenGraphDocument {
  if (arguments.length !== 2) throw new TypeError('Projected graph finishing accepts only its actual title operation and request')
  const projected = readProjectedRouteTitle(operation, request), prepared = prepareProjectedRouteRectangleDrawing(operation, request)
  predeclareRouteDrawing(projected.state.placement.identities, prepared)
  const producer = readRouteProducerAccess(projected.state), checkpoint = producer.checkpoint()
  try {
    assertDrawingBackendConformance(request)
    readProjectedRouteTitle(operation, request)
    prepared.verify()
    const written = finishRouteGraphDrawing(prepared, request, 'final', projected.title)
    prepared.verify()
    producer.commit(checkpoint)
    return written
  } catch (error) { producer.rollback(checkpoint); throw error }
}

export function recordRouteGraphDocument(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RecordedGraphDocument {
  if (arguments.length !== 3) throw new TypeError('Direct graph writer does not accept a caller title recipe')
  return constructRouteGraphDocument(state, canvas, request, 'record')
}
/** Actual request finishing runs before the title/paint journal is published.
 * Output retains its independent unverified paint and viewport limitations. */
export function writeRouteGraphSvg(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): WrittenGraphDocument {
  if (arguments.length !== 3) throw new TypeError('Direct graph writer does not accept a caller title recipe')
  return constructRouteGraphDocument(state, canvas, request, 'final')
}
/** Internal selected-request join. This observes the title actually projected
 * by this coordinator; it accepts no caller title, skip flag or receipt. A
 * callback alone does not certify layout: only the closed candidate entry
 * attaches its genuine pre-append decision to the separate written output. */
export function writeRouteGraphSvgWithTitleCheck(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, afterTitle: (title: RouteTitle | undefined) => void): WrittenGraphDocument {
  if (arguments.length !== 4 || typeof afterTitle !== 'function') throw new TypeError('Selected graph finishing requires its actual title check')
  return constructRouteGraphDocument(state, canvas, request, 'final', afterTitle)
}
/** Internal warm continuation. The original cache operation supplies both
 * final geometry and its checked title. Standalone title admission is intact. */
export function writeCachedRouteGraphSvg(operation: object, request: ResolvedRenderRequest) {
  const prepared = prepareCachedRouteRectangleDrawing(operation, request)
  assertDrawingBackendConformance(request)
  prepared.verify()
  predeclareRouteDrawing(prepared.source.identities, prepared)
  return prepared.source.withJournal(() => {
    prepared.verify()
    const source = Object.freeze({ identity: prepared.source.geometry.identity, revision: prepared.source.geometry.revision })
    const recorded = recordGraph({ kind: 'route', drawing: prepared }, request.source.originalText, { visualLabels: true, document: true }) as RecordedGraphDocument
    const output = writeFinalGraphSvg(recorded, { idPrefix: request.renderOptions.idPrefix, compact: request.renderOptions.compact, pageBackdrop: request.appearance.styled && request.appearance.style !== undefined, title: request.source.accessibility.title, description: request.source.accessibility.descr })
    prepared.verify()
    return Object.freeze({ output, source })
  })
}
const nativeRecords = new WeakMap<object, RouteRectangleDrawing>()
/** A borrowed native record is valid only at its captured live revision. */
export function assertRecordedGraphSource(recorded: RecordedGraphConnectors): void {
  if (owned.get(recorded)?.kind !== 'record') throw new TypeError('Graph connector writer requires its recorded drawing')
  if (recorded.labelList) assertLeafPaintListCurrent(recorded.labelList)
  nativeRecords.get(recorded)?.verify()
  if (recorded.labelList) assertLeafPaintListCurrent(recorded.labelList)
}
/** The actual retained request of a direct source record, never caller metadata. */
export function readRecordedGraphRequest(recorded: RecordedGraphDocument): ResolvedRenderRequest {
  assertRecordedGraphSource(recorded)
  const native = nativeRecords.get(recorded)
  if (!native) throw new TypeError('Final graph output requires its genuine direct request')
  return native.request
}

/** Actual RAW whole-producer return, distinct from its formatted paint header. */
export function readRecordedGraphDrawingHeader(recorded: RecordedGraphDocument): Omit<SceneDoc, 'parts'> {
  assertRecordedGraphSource(recorded)
  const record = owned.get(recorded)
  if (!nativeRecords.has(recorded) || record?.kind !== 'record' || !record.finalHeader) throw new TypeError('Final graph output requires its genuine raw drawing header')
  return record.finalHeader
}

/** Scope of the original joined producer, never inferred from emitted kinds. */
export function hasOriginalViewportRouteSource(recorded: RecordedGraphDocument): boolean {
  assertRecordedGraphSource(recorded)
  // The authentic original drawing admits only the closed classic source
  // programs and ordinary top-header/concurrency hierarchy. Event kinds are
  // not used to infer a source cohort or partial-envelope completeness.
  return nativeRecords.has(recorded)
}

export function isRecordedGraphDocument(value: unknown): value is RecordedGraphDocument {
  if (value === null || typeof value !== 'object' || !ownedDocuments.has(value)) return false
  try { assertRecordedGraphSource(value as RecordedGraphDocument); return true } catch { return false }
}

/** Independent typed connector + marker emission. No Scene construction, raw d
 * admission, SVG reparsing or old whole-document finishing is used. */
export function writeGraphConnectors(recorded: RecordedGraphConnectors, options: Readonly<{ idPrefix?: string; compact?: boolean; boundary?: 'backend' | 'final' }> = {}): WrittenGraphConnectors {
  assertRecordedGraphSource(recorded)
  only(options, ['idPrefix', 'compact', 'boundary'])
  const prefix = options.idPrefix ?? '', compact = options.compact ?? false, final = options.boundary !== 'backend'
  if (options.boundary !== undefined && options.boundary !== 'backend' && options.boundary !== 'final') refuse()
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean') refuse()
  const resourceId = (id: string): string => id.startsWith(prefix) ? id : prefix + id
  const colors = createCommonPaletteCssResolver(recorded.colors), output: string[] = []
  const identities = { source: '', entries: recorded.identities, find: () => undefined, intern: (): never => { throw new Error('Written connector identities are fixed') } }
  const written = createGeometrySlab('raw-pixel', identities)
  const observations: Array<WrittenGraphConnectors['observation']['operations'][number]> = []
  const attributeValue = (name: string, value: string | number): string => {
    if (final && (name === 'fill' || name === 'stroke')) { value = colors.attribute(String(value)) ?? value; if (safeCssPaint(String(value)) === undefined) refuse() }
    return typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)
  }
  const attribute = (name: string, value: string | number): string => ` ${name}="${escapeAttr(attributeValue(name, value))}"`
  const markerValue = (name: string, value: string | number): string => final ? attributeValue(name, value) : String(value)
  const outsideOriginalLimits: SourceOriginalLimit[] = []
  const markerDefinitions: WrittenMarkerDefinition[] = [], markerBindings = new Map<string, WrittenMarkerBinding>()
  const newline = compact ? '' : '\n', outer = compact ? '' : '  ', inner = compact ? '' : '    '
  const sourceRecord = owned.get(recorded)
  if (sourceRecord?.kind !== 'record') refuse()
  const markerLiterals = new Map<MarkerDescriptor, SourceMarkerLiteral>()
  const resources = recorded.markers.map(marker => {
    const original = sourceRecord.resources.get(marker.id)
    if (!original) refuse()
    const id = resourceId(marker.id), numbers: Record<string, number> = {}
    const sourceTags: DirectPaintDefinitionTag<SourceMarkerLiteral>[] = []
    let sourceCharacters = 0, trimmedCharacters = 0, sourceMarker: SourceMarkerLiteral | undefined
    type Attribute = Readonly<{ name: string; emitted: string; source(write: (part: string) => void): void; points?: readonly Readonly<{ x: number; y: number }>[] }>
    const attribute = (name: string, value: string | number): Attribute => {
      const emitted = markerValue(name, name === 'id' ? resourceId(String(value)) : value)
      if (typeof value === 'number') numbers[name] = Number(emitted)
      const source = `${name}="${escapeAttr(String(value))}"`
      return { name, emitted, source: write => write(source) }
    }
    const facts: WrittenMarkerElement[] = []
    const line = (tag: 'marker' | 'polygon' | 'circle' | 'line', attrs: readonly Attribute[], indent: string, closed: boolean): string => {
      let svg = ''
      visitMarkerTagParts(tag, attrs, indent, closed, (part, indentation) => {
        sourceCharacters += part.length; if (!indentation) trimmedCharacters += part.length
        svg += indentation && compact ? '' : part
      }, attr => {
        attr.source(part => { sourceCharacters += part.length; trimmedCharacters += part.length })
        svg += `${attr.name}="${escapeAttr(attr.emitted)}"`
      })
      sourceTags.push(Object.freeze({ name: tag, attributeCount: attrs.length, marker() {
        if (tag !== 'marker' || !sourceMarker) refuse()
        return { id: marker.id, ended: true, bytes: () => sourceMarker! }
      } }))
      return svg
    }
    const lines = visitMarkerResource(original, {}, {
      attribute, number: attribute,
      points(program) {
        const points = program((x, y) => ({ x: markerValue('x', x), y: markerValue('y', y), sourceX: String(x), sourceY: String(y) }))
        return { name: 'points', emitted: points.map(point => `${point.x} ${point.y}`).join(', '), points: Object.freeze(points.map(point => Object.freeze({ x: Number(point.x), y: Number(point.y) }))), source(write: (part: string) => void) {
          write('points="')
          for (const [at, point] of points.entries()) { if (at) write(', '); write(point.sourceX); write(' '); write(point.sourceY) }
          write('"')
        } }
      },
      open(attrs, indent) { return line('marker', attrs, indent, false) },
      element(tag, geometry, paint, indent) {
        if (tag !== 'polygon' && tag !== 'circle' && tag !== 'line') refuse()
        const writtenPaint: { fill?: string; stroke?: string; strokeWidth?: string; strokeLinecap?: 'round'; strokeLinejoin?: 'round' } = {}
        for (const attr of paint) {
          if (attr.name === 'fill') writtenPaint.fill = attr.emitted
          else if (attr.name === 'stroke') writtenPaint.stroke = attr.emitted
          else if (attr.name === 'stroke-width') writtenPaint.strokeWidth = attr.emitted
          else if (attr.name === 'stroke-linecap' || attr.name === 'stroke-linejoin') {
            if (attr.emitted !== 'round') refuse()
            if (attr.name === 'stroke-linecap') writtenPaint.strokeLinecap = attr.emitted; else writtenPaint.strokeLinejoin = attr.emitted
          } else refuse()
        }
        Object.freeze(writtenPaint)
        const ownAttributes = Object.freeze({ ...MARKER_ELEMENT_ABSENCE, ...(writtenPaint.fill === undefined ? { fill: 'absent' as const } : {}), ...(writtenPaint.stroke === undefined ? { stroke: 'absent' as const } : {}), ...(writtenPaint.strokeWidth === undefined ? { strokeWidth: 'absent' as const } : {}), ...(writtenPaint.strokeLinecap === undefined ? { strokeLinecap: 'absent' as const } : {}), ...(writtenPaint.strokeLinejoin === undefined ? { strokeLinejoin: 'absent' as const } : {}) })
        let observed: WrittenMarkerElement['geometry']
        if (tag === 'polygon') { const points = geometry[0]?.points; if (!points) refuse(); observed = Object.freeze({ kind: 'polygon', points }) }
        else if (tag === 'circle') observed = Object.freeze({ kind: 'circle', cx: numbers.cx!, cy: numbers.cy!, r: numbers.r! })
        else observed = Object.freeze({ kind: 'line', x1: numbers.x1!, y1: numbers.y1!, x2: numbers.x2!, y2: numbers.y2! })
        const svg = line(tag, [...geometry, ...paint], indent, true)
        facts.push(Object.freeze({ geometry: observed, paint: writtenPaint, ownAttributes }))
        return svg
      },
      close(indent) { let svg = ''; visitMarkerCloseParts(indent, (part, indentation) => { sourceCharacters += part.length; if (!indentation) trimmedCharacters += part.length; svg += indentation && compact ? '' : part }); return svg },
    })
    // Source and required output share these original join events. Source
    // counts retain original whitespace even when final compaction removes it.
    let svg = ''; visitMarkerResourceRosterParts(lines, part => { sourceCharacters += part.length; trimmedCharacters += part.length; svg += compact ? '' : part }, value => { svg += value })
    sourceMarker = Object.freeze({ id: marker.id, characters: sourceCharacters, trimmedCharacters, tags: Object.freeze(sourceTags) })
    markerLiterals.set(original, sourceMarker)
    const definition = markerDefinitions.length
    markerDefinitions.push(Object.freeze({ id, declaredShape: marker.declaredShape, width: numbers.markerWidth!, height: numbers.markerHeight!, refX: numbers.refX!, refY: numbers.refY!, orient: 'auto', coordinateSpace: 'marker-local', units: Object.freeze({ ...(marker.units ? { attribute: marker.units } : {}), effective: marker.units ?? 'strokeWidth' }), ownAttributes: MARKER_CONTAINER_ABSENCE, elements: Object.freeze(facts) }))
    markerBindings.set(marker.id, Object.freeze({ definition, id }))
    return { svg, source: sourceMarker }
  })
  const sourceShadow = buildShadowDefs(recorded.colors), shadow = sourceShadow.replace('id="bm-shadow"', `id="${resourceId('bm-shadow')}"`)
  const actualShadow = compact ? shadow.trimStart().replace(/\n\s*/g, '') : shadow
  let definitions = '', definitionCharacters = 0
  const definitionTags: DirectPaintDefinitionTag<SourceMarkerLiteral>[] = []
  visitGraphMarkerDefinitionsParts(resources, sourceShadow ? { source: sourceShadow, actual: actualShadow } : undefined, (part, tag) => {
    definitionCharacters += part.length; definitions += compact && part === '\n' ? '' : part
    if (tag) definitionTags.push(Object.freeze({ name: tag.name, attributeCount: tag.attributes.length, marker: refuse }))
  }, group => visitMarkerResourceRosterParts(group, part => { definitionCharacters += part.length; definitions += compact ? '' : part }, resource => { definitionCharacters += resource.source.characters; definitionTags.push(...resource.source.tags); definitions += resource.svg }), value => { definitionCharacters += value.source.length; definitions += value.actual })
  const sourceDefinitions: SourceDefinitionsLiteral = Object.freeze({ characters: definitionCharacters, *tags() {
    yield* definitionTags
    // Only the actual trusted filter fragment is read lexically; no geometry
    // or candidate path is parsed. The original character reservation precedes
    // this same existing start-tag scan.
    if (sourceShadow) for (const tag of scanSvgStartTags(sourceShadow)) yield Object.freeze({ name: tag.name, attributeCount: tag.attributes.length, marker: refuse })
  } })
  for (const op of recorded.operations) {
    const meta = op.metadata
    if (meta.style === 'invisible') { output.push(''); observations.push(Object.freeze({ diagnosticId: meta.id, declaredOwner: op.identity, ...(op.sourcePath !== undefined ? { sourcePath: op.sourcePath } : {}), written: false })); continue }
    const pointRefs = new Map<number, number>()
    const point = (index: number, delimiter: ',' | ' '): string => {
      const x = formatSvgNumber(recorded.geometry.points.x[index]!), y = formatSvgNumber(recorded.geometry.points.y[index]!)
      if (!pointRefs.has(index)) pointRefs.set(index, written.appendPoint({ owner: op.identity, role: recorded.geometry.points.role[index]!, x: Number(x), y: Number(y) }))
      return x + delimiter + y
    }
    let value: string, route: Route
    if (op.route.kind === 'polyline') {
      value = op.route.points.map(index => point(index, ',')).join(' ')
      route = Object.freeze({ kind: 'polyline', points: Object.freeze(op.route.points.map(index => pointRefs.get(index)!)) })
    } else {
      const path = op.route
      value = ''
      visitGraphConnectorPathLiteral(path, (index, delimiter) => { value += point(index, delimiter) }, part => { value += part })
      route = Object.freeze({ kind: 'path', syntax: path.syntax, start: pointRefs.get(path.start)!, commands: Object.freeze(path.commands.map((command): Command => command.kind === 'line' ? Object.freeze({ kind: 'line', end: pointRefs.get(command.end)! }) : command.kind === 'quadratic' ? Object.freeze({ kind: 'quadratic', control: pointRefs.get(command.control)!, end: pointRefs.get(command.end)! }) : Object.freeze({ kind: 'cubic', control1: pointRefs.get(command.control1)!, control2: pointRefs.get(command.control2)!, end: pointRefs.get(command.end)! }))) })
    }
    if (op.route.kind === 'path' && value.length > SCENE_VALIDATION_LIMITS.maxTextLength) outsideOriginalLimits.push(Object.freeze({ kind: 'path-data-length', operation: observations.length, characters: value.length, maximum: SCENE_VALIDATION_LIMITS.maxTextLength }))
    const className = ['edge', ...meta.classNames].join(' ')
    let svg = `<${op.route.kind}` + attribute('class', className) + attribute('data-style', meta.style) + attribute('data-arrow-start', String(meta.hasArrowStart)) + attribute('data-arrow-end', String(meta.hasArrowEnd))
    if (meta.hasArrowStart) svg += attribute('data-marker-start', meta.startMarker!)
    if (meta.hasArrowEnd) svg += attribute('data-marker-end', meta.endMarker!)
    if (meta.label) svg += attribute('data-label', meta.label)
    if (meta.curve) svg += attribute('data-curve', meta.curve)
    if (meta.animation) svg += attribute('data-animate', 'true') + attribute('data-animation', meta.animation)
    svg += attribute(op.route.kind === 'path' ? 'd' : 'points', value) + attribute('fill', 'none') + attribute('stroke', op.stroke!.color) + attribute('stroke-width', op.stroke!.width)
    if (op.stroke!.dash) svg += attribute('stroke-dasharray', op.stroke!.dash)
    const binding = (sourceId: string): WrittenMarkerBinding => {
      const value = markerBindings.get(sourceId)
      if (!value) throw new TypeError('Connector marker has no emitted definition')
      return value
    }
    const markerStartBinding = op.markerStart ? binding(op.markerStart) : undefined, markerEndBinding = op.markerEnd ? binding(op.markerEnd) : undefined
    if (markerStartBinding) svg += attribute('marker-start', `url(#${markerStartBinding.id})`)
    if (markerEndBinding) svg += attribute('marker-end', `url(#${markerEndBinding.id})`)
    svg += attribute('data-relationship', 'flowchart-edge') + attribute('data-direction', meta.direction) + attribute('data-id', meta.publicId) + attribute('data-role', 'edge') + attribute('data-from', meta.from) + attribute('data-to', meta.to)
    const accessibility = relationAccessibility({ id: meta.publicId, role: 'edge', from: meta.from, to: meta.to }, meta.accessibleLabel, meta.direction)!
    svg += attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label) + ' />'
    output.push(svg)
    const width = formatSvgNumericAttribute('stroke-width', op.stroke!.width), color = final ? colors.attribute(op.stroke!.color) ?? op.stroke!.color : op.stroke!.color
    observations.push(Object.freeze({ diagnosticId: meta.id, declaredOwner: op.identity, ...(op.sourcePath !== undefined ? { sourcePath: op.sourcePath } : {}), written: true, ...(op.route.kind === 'path' ? { pathData: formatSvgNumericAttribute('d', value) } : {}), className, fill: 'none', ownAttributes: CONNECTOR_OWN_ABSENCE, publicIdentity: Object.freeze({ id: meta.publicId, role: 'edge', from: meta.from, to: meta.to }), route, stroke: Object.freeze({ color, width, numericWidth: cssPixelLength(width)!, ...(op.stroke!.dash ? { dash: formatSvgNumericAttribute('stroke-dasharray', op.stroke!.dash) } : {}) }), ...(markerStartBinding ? { markerStart: markerStartBinding.id, markerStartBinding } : {}), ...(markerEndBinding ? { markerEnd: markerEndBinding.id, markerEndBinding } : {}) }))
  }
  for (const op of recorded.noteLeaders) {
    const view = recorded.geometry, start = view.paths.pointStart[op.path], count = view.paths.pointCount[op.path]
    if (start === undefined || count === undefined || count < 2 || view.paths.owner[op.path] !== op.owner || recorded.identities[op.owner]?.role !== 'note' || recorded.identities[op.identity]?.id !== op.id) throw new TypeError('Invalid actual note-owned leader')
    const points: string[] = [], refs: number[] = []
    for (let at = start; at < start + count; at++) {
      if (view.points.owner[at] !== op.owner || view.points.active[at] !== 1 || view.points.role[at] !== 'route') throw new TypeError('Note leader requires its current owned route points')
      const x = formatSvgNumber(view.points.x[at]!), y = formatSvgNumber(view.points.y[at]!)
      points.push(x + ',' + y); refs.push(written.appendPoint({ owner: op.owner, role: 'route', x: Number(x), y: Number(y) }))
    }
    let svg = '<polyline' + attribute('class', 'state-note-connector') + attribute('points', points.join(' ')) + attribute('fill', 'none') + attribute('stroke', op.paint.stroke) + attribute('stroke-width', op.paint.strokeWidth) + attribute('stroke-dasharray', op.paint.strokeDasharray)
    svg += attribute('data-relationship', 'edge') + attribute('data-direction', op.from === op.to ? 'self' : 'undirected') + attribute('data-id', op.id) + attribute('data-role', 'edge') + attribute('data-from', op.from) + attribute('data-to', op.to)
    const accessibility = relationAccessibility({ id: op.id, role: 'edge', from: op.from, to: op.to })!
    svg += attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label) + ' />'
    output.push(svg)
    const width = formatSvgNumericAttribute('stroke-width', op.paint.strokeWidth), color = final ? colors.attribute(op.paint.stroke) ?? op.paint.stroke : op.paint.stroke
    observations.push(Object.freeze({ diagnosticId: op.id, sourceKind: 'state-note-leader', declaredOwner: op.owner, targetOwner: op.targetOwner, targetKind: op.targetKind, sourcePath: op.path, written: true, className: 'state-note-connector', fill: 'none', ownAttributes: CONNECTOR_OWN_ABSENCE, publicIdentity: Object.freeze({ id: op.id, role: 'edge', from: op.from, to: op.to }), route: Object.freeze({ kind: 'polyline', points: Object.freeze(refs) }), stroke: Object.freeze({ color, width, numericWidth: cssPixelLength(width)!, dash: '4 3' }) }))
  }
  const labelLeaves = recorded.labelList ? writeLeaves(recorded.labelList, final ? recorded.colors : undefined) : undefined
  const labels = recorded.labelGroups.map(group => {
    let pending = `<g class="edge-label" data-from="${escapeAttr(group.from)}" data-to="${escapeAttr(group.to)}" data-label="${escapeDisplayAttr(group.label)}">`
    const chunks: string[] = [], structural = (value: string): string => compact ? value.replace(/>\s*\r?\n\s*</g, '><') : value
    for (let index = group.first; index < group.first + group.count; index++) {
      const value = indentLines(labelLeaves!.leaves[index]!, 2).slice(2)
      pending += '\n  '
      if (recorded.labelList!.operations[index]!.kind === 'prepared-text') { chunks.push(structural(pending), value); pending = '' }
      else pending += value
    }
    pending += '\n</g>'
    chunks.push(structural(pending))
    return chunks.join('')
  })
  assertRecordedGraphSource(recorded)
  const result = Object.freeze({ definitions, connectors: Object.freeze(output), labels: Object.freeze(labels), ...(labelLeaves ? { labelLeaves } : {}), labelGroups: recorded.labelGroups, source: Object.freeze({ identity: recorded.geometry.identity, revision: recorded.geometry.revision }), observation: Object.freeze({ boundary: final ? 'final' : 'backend', markerDefinitions: Object.freeze(markerDefinitions), geometry: written.snapshot(), operations: Object.freeze(observations), resourceIds: Object.freeze([...recorded.markers.map(marker => resourceId(marker.id)), ...(shadow ? [resourceId('bm-shadow')] : [])]) }), limitations: Object.freeze(['Connector leaves, typed marker definitions and optionally selected visual companion-label groups; no graph document shell, node/group surfaces or public output selection.', 'Written route commands retain actual formatted endpoints and separate off-curve controls. No curve/marker ink, CSS visibility, glyph, viewport or whole-output security certification is claimed.']) })
  owned.set(result, Object.freeze({ kind: 'components', recorded, definitions: sourceDefinitions, markerLiterals, emission: {}, outsideOriginalLimits: Object.freeze(outsideOriginalLimits) }))
  return result
}
