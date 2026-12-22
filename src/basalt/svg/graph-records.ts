import type { PhaseAMarkerCharge } from './phase-a-work.ts'
import type { GroupLanePathProgram } from '../../scene/group-lane-path.ts'
import type { PaintBoundsScalar } from '../../scene/bounds.ts'
import type { PaintLabelVisitor } from '../../scene/paint-certification.ts'
import type { DirectPaintGroupRead } from '../../scene/inspection.ts'
import type { AffineMatrix } from '../../scene/transforms.ts'
import type { CuratedIconPath } from '../../shared/curated-icon-programs.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import type { readDirectPaintHeader, DirectPaintDefinitionTag } from '../../scene/direct-paint-emission.ts'
import type { ShapeMarkFields } from '../../scene/marks.ts'
import type { DrawingFactory, GraphConnectorRecipe, CommonDocumentRecipe, GraphEdgeLabelGroupRecipe, GraphHeaderBandRecipe, GraphDocumentNodePathRecipe, GraphNodeGroupRecipe, GraphSubgraphGroupRecipe, GraphNumericNodeRecipe, GraphSemanticPathNodeRecipe, GraphKnownIconArtworkRecipe, GraphImagePlaceholderRecipe, GraphStateNoteGroupRecipe, GraphStateNoteLeaderRecipe } from '../../scene/drawing.ts'
import type { Geometry, MarkerDescriptor, MarkPaint, SceneOwner, SceneDoc, ConnectorContourSemantics, ConnectorMark } from '../../scene/ir.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import type { LeafPaint, LeafPaintList, WrittenLeaves } from './leaves.ts'
import type { DiagramColors } from '../../theme.ts'
import type { GeometryView, GeometrySlab } from '../core/geometry.ts'
import type { RouteRectangleDrawing } from './route-graph-source.ts'
import type { IdentityEntry } from '../core/tables.ts'
import type { CompiledCommonHeader } from './common-header.ts'

/** Closed recording/emission operands, shared without copied geometry. */
export type GraphCompoundChildCount = 1 | 2 | 3 | 4 | 5 | 6 | 7

export type Command = Readonly<{ kind: 'line'; end: number }> | Readonly<{ kind: 'quadratic'; control: number; end: number }> | Readonly<{ kind: 'cubic'; control1: number; control2: number; end: number }>

export type Route = Readonly<{ kind: 'polyline'; points: readonly number[] }> | Readonly<{ kind: 'path'; syntax: 'rounded' | 'cubic'; start: number; commands: readonly Command[] }>

export type Metadata = Omit<GraphConnectorRecipe, 'geometry' | 'stroke' | 'markers' | 'classNames'> & { readonly classNames: readonly string[] }

export interface Operation { readonly identity: number; readonly sourcePath?: number; readonly metadata: Metadata; readonly route: Route; readonly stroke?: GraphConnectorRecipe['stroke']; readonly markerStart?: string; readonly markerEnd?: string }

export type Marker = MarkerDescriptor & Readonly<{ shape: 'arrow' | 'circle' | 'cross' }>

export type ConnectorToken = Readonly<{ kind: 'connector'; index: number }>

export type LabelToken = { kind: 'shape'; fields: Parameters<DrawingFactory<never>['shape']>[0] } | { kind: 'text'; fields: Parameters<DrawingFactory<never>['text']>[0] }

export type GraphHandle = { kind: 'graph-ref'; index: number; connector?: ConnectorToken }

export type GraphToken = LabelToken | ConnectorToken | GraphHandle

export type BandPath = Readonly<{ kind: 'path'; recipe: GraphHeaderBandRecipe }>

export type BandToken = { kind: 'band'; path: BandPath }

export type ChildHandle = Readonly<{ handle: GraphHandle; indent: number }>

export type BoundGraphLeaf = Readonly<{ owner: number; id: string; role: IdentityEntry['role']; paint: LeafPaint; className?: string }> &
  (Readonly<{ kind: 'rect'; box: number; rx: number; ry: number }> | Readonly<{ kind: 'prepared-text'; point: number; block: PixelTextBlock; anchor: 'start' | 'middle' | 'end'; edgeReference?: number }>)


export interface NoteLeader { readonly owner: number; readonly identity: number; readonly path: number; readonly sourceBox: number; readonly targetOwner: number; readonly targetKind: 'node' | 'group'; readonly id: string; readonly from: string; readonly to: string; readonly paint: GraphStateNoteLeaderRecipe['paint'] }

export type PendingSemanticPath = Readonly<{ kind: 'path'; program: SemanticNodePathProgram<Readonly<{ x: number; y: number }>> }>

export type PendingSemanticGeometry = PendingSemanticPath | Readonly<{ kind: 'compound'; children: readonly [PendingSemanticPath, PendingSemanticPath, PendingSemanticPath] }>

export type PendingSemanticFields = Omit<GraphSemanticPathNodeRecipe, 'geometry'> & { readonly geometry: PendingSemanticGeometry }

export type PendingImagePath = Readonly<{ kind: 'path'; vertices: GraphImagePlaceholderRecipe['landscape'] }>

export type PendingImageChildren = readonly [
  Readonly<{ node: Readonly<ShapeMarkFields<Extract<Geometry, { kind: 'rect' }>>>; indent: 0 }>,
  Readonly<{ node: Readonly<ShapeMarkFields<Extract<Geometry, { kind: 'circle' }>>>; indent: 0 }>,
  Readonly<{ node: Readonly<ShapeMarkFields<PendingImagePath>>; indent: 0 }>,
]

export type PendingGraphItem = Readonly<{ sourceCapture?: boolean; sourceContext?: DirectPaintGroupRead; sourceGroupCaptured?: boolean }> & (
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
  paint: { work: GraphCreationPaintWork; program: GraphSourcePaintProgram }
  readonly header: CommonDocumentRecipe
  readonly labelList: LeafPaintList<'raw-pixel'>
  readonly events: readonly GraphEvent[]
  readonly surfaces: readonly GraphSurface[]
}

export interface LabelGroup {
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
  data: OwnedGraphRecord
  drawing?: RouteRectangleDrawing
  paint?: { work: GraphCreationPaintWork; program: GraphSourcePaintProgram }
  readonly geometry: GeometrySlab<'raw-pixel'>
  readonly identities: readonly IdentityEntry[]
  readonly operations: readonly Operation[]
  /** Note-owned actual leaders are not members of the graph-edge roster. */
  readonly noteLeaders: readonly NoteLeader[]
  readonly markers: readonly Marker[]
  readonly colors: Readonly<DiagramColors>
  readonly labelList?: LeafPaintList<'raw-pixel'>
  readonly labelGroups: readonly LabelGroup[]
}

export const MARKER_ELEMENT_ABSENCE = ({ transform: 'absent', style: 'absent', className: 'absent', opacity: 'absent', fillOpacity: 'absent', strokeOpacity: 'absent', filter: 'absent', display: 'absent', visibility: 'absent', clipPath: 'absent', mask: 'absent', vectorEffect: 'absent', paintOrder: 'absent', strokeDasharray: 'absent', strokeDashoffset: 'absent', strokeMiterlimit: 'absent' } as const)

export const MARKER_CONTAINER_ABSENCE = ({ ...MARKER_ELEMENT_ABSENCE, viewBox: 'absent', preserveAspectRatio: 'absent', overflow: 'absent', fill: 'absent', stroke: 'absent', strokeWidth: 'absent', strokeLinecap: 'absent', strokeLinejoin: 'absent' } as const)

export const CONNECTOR_OWN_ABSENCE = ({ transform: 'absent', style: 'absent', opacity: 'absent', fillOpacity: 'absent', strokeOpacity: 'absent', filter: 'absent', display: 'absent', visibility: 'absent', clipPath: 'absent', mask: 'absent', vectorEffect: 'absent', paintOrder: 'absent', strokeLinecap: 'absent', strokeLinejoin: 'absent', strokeMiterlimit: 'absent', strokeDashoffset: 'absent', markerMid: 'absent' } as const)

export type WrittenMarkerPaint = Readonly<Pick<MarkPaint, 'fill' | 'stroke' | 'strokeWidth' | 'strokeLinecap' | 'strokeLinejoin'>>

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
  readonly backend?: Readonly<{ definitions: string; connectors: readonly string[]; labels: readonly string[] }>
  readonly xmlValid: boolean
  emission: OwnedGraphComponents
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

export interface SourceConnectorReference { readonly read: GraphSourceConnectorRead; readonly labelCount: number; readonly markers: { readonly start?: MarkerDescriptor; readonly mid: readonly MarkerDescriptor[]; readonly end?: MarkerDescriptor }; readonly captured: boolean | undefined }

export interface SourceMarkerLiteral { readonly phaseA: PhaseAMarkerCharge; readonly id: string; readonly characters: number; readonly trimmedCharacters: number; readonly tags: readonly DirectPaintDefinitionTag<SourceMarkerLiteral>[] }

export interface SourceDefinitionsLiteral { readonly characters: number; tags(): Iterable<DirectPaintDefinitionTag<SourceMarkerLiteral>> }

export interface OwnedGraphRecord { readonly kind: 'record'; readonly resources: ReadonlyMap<string, MarkerDescriptor>; readonly connectors: ReadonlyMap<object, SourceConnectorReference>; readonly finalHeader?: Omit<SceneDoc, 'parts'>; readonly initialHeader?: Omit<SceneDoc, 'parts'> }

export interface SourceOriginalLimit { readonly kind: 'path-data-length'; readonly operation: number; readonly characters: number; readonly maximum: number }

export interface OwnedGraphComponents { readonly kind: 'components'; readonly recorded: RecordedGraphConnectors; readonly definitions: SourceDefinitionsLiteral; readonly markerLiterals: ReadonlyMap<MarkerDescriptor, SourceMarkerLiteral>; readonly emission: { value?: GraphSourceEmissionWork }; readonly outsideOriginalLimits: readonly SourceOriginalLimit[] }

export interface GraphCreationPaintWork {
  readonly scope: 'partial-source-creation'
  readonly operations: number
  readonly exhausted: boolean
  readonly complete: false
  readonly initialHeaderCaptured: boolean
  /** Failure/uncertainty in the attempted source captures; completeness is separate. */
  readonly uncertain: boolean
}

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
  /** Original request-selected capture accounting, separate from emitted ink. */
  readonly workModel: 'direct-emission' | 'retained-scene'
  readonly header: CompiledCommonHeader
  readonly capturedHeader?: ReturnType<typeof readDirectPaintHeader>
  readonly occurrences: readonly GraphSourcePaintOccurrence[]
  /** Original node-label declarations on actual source handles, in source order. */
  readonly visitLabels?: PaintLabelVisitor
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
