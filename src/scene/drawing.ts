import type { GroupLanePathProgram, GroupLaneFrame } from './group-lane-path.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import type { CuratedIconPath } from '../shared/curated-icon-programs.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import type { EdgeMarker, EdgeStyle, NodeShape, PositionedDiagram, PositionedEdge, PositionedGroup, PositionedStateNote, Point, FlowchartImageFrame, RenderContext } from '../types.ts'
import type { ConnectorDirection, MarkerDescriptor, SceneDoc, SceneNode, ScenePoint, SemanticChannels, GroupMark } from './ir.ts'
import * as marks from './marks.ts'
import type { ConnectorPathCommands } from './connector-geometry.ts'
import type { DiagramColors } from '../theme.ts'
import type { diamondDrawingVertices, DocumentNodePathOperands, NumericSemanticNodePathOutline } from '../shape-outline.ts'
import type { MarkPaint } from './ir.ts'
import type { graphGroupHeader } from '../graph-group-header.ts'

/** Actual initial direct-drawing header field program, before invoking the
 * producer. Accounting visits this same program without making a Scene or a
 * spare header record; the default path materializes its required header. */
export function visitDrawingHeaderFields(family: string, width: number, height: number, colors: DiagramColors, transparent: boolean, write: marks.MarkFieldWrite): void {
  write('family', family); write('width', width); write('height', height); write('colors', colors); write('transparent', transparent)
}
export function drawingHeaderFields(family: string, width: number, height: number, colors: DiagramColors, transparent: boolean): Omit<SceneDoc, 'parts'> {
  const header = {} as Omit<SceneDoc, 'parts'>
  visitDrawingHeaderFields(family, width, height, colors, transparent, (key, value) => Object.defineProperty(header, key, { value, enumerable: true, configurable: true, writable: true }))
  return header
}

export type GraphRectangleGeometryProgram = (write: (key: 'kind' | 'x' | 'y' | 'width' | 'height' | 'rx' | 'ry', value: 'rect' | number) => void) => void
export type GraphDiamondGeometryProgram = (write: (key: 'kind' | 'points', value: 'polygon' | ReturnType<typeof diamondDrawingVertices>) => void) => void

/** The original normalized shell fields. Open/close slots refer to the
 * actual constructor-owned group emission; they are strings in the legacy
 * adapter and opaque owned handles in the direct counter. */
export type GraphGroupFieldProgram = (<S, C>(open: S, close: S, children: C, write: marks.MarkFieldWrite) => void) & {
  /** Exact constructor fields used by this source shell programme. */
  readonly paintContext?: Readonly<Pick<GroupMark, 'transform' | 'paint' | 'visibility'>>
}

/** One lowering program, with a consumer selected before any marks are built. */
export interface DrawingDocument<T> extends Omit<SceneDoc, 'parts'> { parts: T[] }
/** Recipe of the existing common document shell. No custom CSS, overrides or
 * caller-supplied markup: consumers compile the shared theme/font resources.
 */
export type CommonDocumentRecipe = Readonly<Omit<Parameters<typeof marks.documentOpen>[0], 'extraCss' | 'maxWidth'>>
/** The ordinary rectangle producer keeps source metadata separate from its
 * frame. A direct factory can retain that frame reference as an existing slab
 * box; the default factory constructs the same legacy primitive. */
export interface GraphRectangleNodeFactory<T, Frame> {
  frame(reference: Frame): Readonly<{ x: number; y: number; width: number; height: number }>
  rectangle(marks: DrawingFactory<T>, reference: Frame, fields: Readonly<{ id: string; role: 'node'; rx: number; ry: number; paint: MarkPaint }>, geometry: GraphRectangleGeometryProgram): T
}
/** Closed ordinary diamond producer; vertices are derived paint operands,
 * while the frame reference remains the original semantic body. */
export interface GraphDiamondNodeFactory<T, Frame> {
  frame(reference: Frame): Readonly<{ x: number; y: number; width: number; height: number }>
  diamond(marks: DrawingFactory<T>, reference: Frame, fields: Readonly<{ id: string; role: 'node'; vertices: ReturnType<typeof diamondDrawingVertices>; paint: MarkPaint }>, geometry: GraphDiamondGeometryProgram): T
}
/** Existing outline constructor fields for the closed classic numeric cohort.
 * The selected consumer refuses paths/artwork and admits only its actual
 * primitive/compound source programs, never an arbitrary geometry extension. */
export type GraphNumericNodeRecipe = Readonly<Pick<Parameters<typeof marks.shape>[0], 'id' | 'role' | 'geometry' | 'paint' | 'childPaints' | 'solidFill'>>
export interface GraphNumericNodeFactory<T, Frame> {
  frame(reference: Frame): Readonly<{ x: number; y: number; width: number; height: number }>
  /** The source program declares whether its first/only rectangle IS the
   * whole body. Equal operands alone cannot authorize original-frame reuse. */
  outline(marks: DrawingFactory<T>, reference: Frame, fields: GraphNumericNodeRecipe, sourceBody: 'full-frame' | 'derived'): T
}
/** Source declarations are independent of routed numeric values and paint
 * ownership. The direct consumer supplies concrete current edge handles. */
export type GraphEdgeDrawingMetadata = Readonly<Pick<PositionedEdge, 'id' | 'source' | 'target' | 'label' | 'labelContent' | 'style' | 'hasArrowStart' | 'hasArrowEnd' | 'startMarker' | 'endMarker' | 'curve' | 'animate' | 'animation' | 'inlineStyle'>> & { readonly classNames?: readonly string[] }
/** Exact original graph definitions wrapper. The optional shadow is supplied
 * only by the legitimate shared theme builder, not a caller SVG override. */
export function visitGraphMarkerDefinitionsParts<R, S>(resources: R, shadow: S | undefined, literal: (part: string, tag?: { readonly name: 'defs'; readonly attributes: readonly [] }) => void, resource: (value: R) => void, shadowPart: (value: S) => void): void {
  literal('<defs>', { name: 'defs', attributes: [] }); literal('\n'); resource(resources)
  if (shadow !== undefined) { literal('\n'); shadowPart(shadow) }
  literal('\n'); literal('</defs>')
}
export type GraphConnectorGeometryProgram = <D, P>(d: D, points: P, write: marks.MarkFieldWrite) => void
export type GraphConnectorSourceProgram = <G>(geometry: G, contours?: readonly import('./ir.ts').ConnectorContourSemantics[]) => marks.ConnectorSourceFields<G>
export interface GraphEdgeDrawingFactory<T, Ref> {
  metadata(reference: Ref): GraphEdgeDrawingMetadata
  /** Numeric scratch for the existing command/backoff/midpoint kernels only;
   * it is never retained as an alternative source geometry store. */
  points(reference: Ref): Point[]
  /** Original command endpoints which reuse a source route vertex. Derived
   * endpoints and all curve controls remain their actual new paint operands. */
  sourcePoint?(reference: Ref, segment: number | undefined, index: number): void
  anchor(reference: Ref): Point | undefined
  block(reference: Ref): PixelTextBlock | undefined
  connector(marks: DrawingFactory<T>, reference: Ref, recipe: GraphConnectorRecipe, source: GraphConnectorSourceProgram, geometry: GraphConnectorGeometryProgram): T
  text(marks: DrawingFactory<T>, reference: Ref, fields: Parameters<DrawingFactory<T>['text']>[0]): T
}

/** The current graph node's semantic wrapper, projected before serialization. */
export interface GraphNodeGroupRecipe<T> {
  readonly id: string
  readonly publicId: string
  readonly role: 'node' | 'note'
  readonly className: string
  readonly label: string
  readonly shape: NodeShape
  readonly semanticShape?: string
  readonly href?: string
  readonly floatingNoteId?: string
  readonly channels?: SemanticChannels
  /** Exact primary label and frame children, not an owner/text-name heuristic. */
  readonly labelChild?: T
  readonly frameChild?: T
  /** Existing projection's semantic whole-node frame; never paint/ink evidence. */
  readonly labelObligation?: Readonly<{ id: string; frame: 'node'; available: Readonly<{ x: number; y: number; width: number; height: number }> }>
  readonly children: readonly { node: T; indent: number }[]
}
/** Current companion-label wrapper around halo, pill and prepared text. */
export interface GraphEdgeLabelGroupRecipe<T> {
  readonly id: string
  readonly connectorSceneId: string
  readonly connector: T
  readonly from: string
  readonly to: string
  readonly label: string
  readonly children: readonly { node: T; indent: number }[]
}
/** Existing group program inputs, separated from its frame and hierarchy. */
export type GraphGroupDrawingMetadata = Readonly<Pick<PositionedGroup, 'id' | 'label' | 'labelContent' | 'labelBlock' | 'headerHeight' | 'concurrencyRegion' | 'inlineStyle' | 'sideHeader' | 'poolLane'>>
export interface GraphGroupDrawingFactory<T, Ref> {
  metadata(reference: Ref): GraphGroupDrawingMetadata
  frame(reference: Ref): Readonly<{ x: number; y: number; width: number; height: number }>
  children(reference: Ref): readonly Ref[]
  header(reference: Ref, style: Parameters<typeof graphGroupHeader>[1]): ReturnType<typeof graphGroupHeader>
  shape(marks: DrawingFactory<T>, reference: Ref, fields: Parameters<typeof marks.shape>[0], sourceBody: 'full-frame' | 'derived', path?: GroupLanePathProgram<GroupLaneFrame, Rectangle>): T
  text(marks: DrawingFactory<T>, reference: Ref, fields: Parameters<typeof marks.text>[0]): T
  band(marks: DrawingFactory<T>, reference: Ref, recipe: GraphHeaderBandRecipe): T
}
/** The existing attached-State-note program, with its frame and genuine
 * drawing handles supplied by the selected consumer. */
export type GraphStateNoteDrawingMetadata = Readonly<Pick<PositionedStateNote, 'id' | 'target' | 'side' | 'text' | 'textContent' | 'textBlock'>>
export interface GraphStateNoteLeaderRecipe {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly targetRole: 'node' | 'group'
  readonly points: Point[]
  readonly paint: Readonly<{ stroke: string; strokeWidth: string; strokeDasharray: '4 3' }>
}
export interface GraphStateNoteDrawingFactory<T, Ref> {
  metadata(reference: Ref): GraphStateNoteDrawingMetadata
  frame(reference: Ref): Readonly<{ x: number; y: number; width: number; height: number }>
  anchor(reference: Ref): Point
  shape(marks: DrawingFactory<T>, reference: Ref, fields: Parameters<typeof marks.shape>[0]): T
  text(marks: DrawingFactory<T>, reference: Ref, fields: Parameters<typeof marks.text>[0]): T
  leader(marks: DrawingFactory<T>, reference: Ref, recipe: GraphStateNoteLeaderRecipe): T
}
export interface GraphStateNoteGroupRecipe<T> {
  readonly id: string
  readonly publicId: string
  readonly target: string
  readonly side: 'left' | 'right'
  readonly children: readonly { node: T; indent: number }[]
}
/** Existing ordinary/concurrency subgraph wrapper; no opaque markup. */
export interface GraphSubgraphGroupRecipe<T> {
  readonly kind: 'subgraph' | 'concurrency-region'
  readonly id: string
  readonly publicId: string
  readonly label?: string
  readonly parentId?: string
  readonly poolLane: boolean
  readonly sideHeader: boolean
  readonly children: readonly { node: T; indent: number }[]
}
export interface GraphHeaderBandRecipe {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly radius: number
  readonly side?: 'left' | 'right'
  readonly paint: Readonly<{ fill: string; stroke: string; strokeWidth?: string; strokeDasharray?: string }>
}
/** Official Document node geometry selected before its old d serialization. */
export interface GraphDocumentNodePathRecipe {
  readonly id: string
  readonly role: 'node'
  readonly geometry: DocumentNodePathOperands
  readonly paint: Readonly<MarkPaint>
}
/** Closed source program on one actual frame; no arbitrary path command API. */
export interface GraphSemanticPathNodeRecipe extends NumericSemanticNodePathOutline { readonly id: string; readonly role: 'node' }
export interface GraphSemanticPathNodeFactory<T, Frame> {
  frame(reference: Frame): Readonly<{ x: number; y: number; width: number; height: number }>
  path(marks: DrawingFactory<T>, reference: Frame, fields: GraphSemanticPathNodeRecipe): T
}
/** The original image calls: three concrete child field programs, then their
 * one source wrapper. Opaque d slots are actual closed pending operations. */
export interface GraphImagePlaceholderSourceProgram {
  readonly frameGeometry: (write: marks.MarkFieldWrite) => void
  readonly sunGeometry: (write: marks.MarkFieldWrite) => void
  readonly landscapeGeometry: <D>(d: D, write: marks.MarkFieldWrite) => void
  readonly children: readonly [GraphImageChildFields, GraphImageChildFields, GraphImageChildFields]
  readonly group: GraphGroupFieldProgram
}
export type GraphImageChildFields = <G extends marks.ShapeFieldGeometry>(geometry: G) => marks.ShapeMarkFields<G>
/** The actual inert image-placeholder source program, never an image fetch. */
export interface GraphImagePlaceholderRecipe {
  readonly id: string
  /** Original three shape calls, in source order; not one compound mark. */
  readonly children: readonly [Readonly<{ id: string; role: 'icon' }>, Readonly<{ id: string; role: 'icon' }>, Readonly<{ id: string; role: 'icon' }>]
  readonly source: string
  readonly imageFrame: Readonly<FlowchartImageFrame>
  readonly frame: Readonly<{ x: number; y: number; width: number; height: number }>
  readonly sun: Readonly<{ cx: number; cy: number; r: number }>
  readonly landscape: readonly [Readonly<Point>, Readonly<Point>, Readonly<Point>, Readonly<Point>, Readonly<Point>]
  readonly ink: string
}
export interface GraphImageNodeFactory<T, Frame> extends GraphSemanticPathNodeFactory<T, Frame> {
  frame(reference: Frame): Readonly<{ x: number; y: number; width: number; height: number }>
  body(marks: DrawingFactory<T>, reference: Frame, fields: GraphNumericNodeRecipe, sourceBody: 'full-frame' | 'derived'): T
  placeholder(marks: DrawingFactory<T>, reference: Frame, recipe: GraphImagePlaceholderRecipe, source: GraphImagePlaceholderSourceProgram): T
}
/** One actual source text call for an unresolved icon, never artwork. */
export interface GraphIconFallbackNodeFactory<T, Frame> extends Pick<GraphImageNodeFactory<T, Frame>, 'frame' | 'body' | 'path'> {
  fallback(marks: DrawingFactory<T>, reference: Frame, fields: marks.TextMarkFields): T
}
/** Existing curated artwork selected by the source resolver, with its raw
 * source transform operands. Commands are compiled offline, never parsed here. */
export interface GraphKnownIconArtworkRecipe {
  readonly id: string
  readonly icon: string
  readonly programs: readonly CuratedIconPath[]
  readonly children: readonly Readonly<{ id: string; role: 'icon' }>[]
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly size: number
  readonly ink: string
}
export type GraphKnownIconArtworkProgram = <T, Slot>(factory: marks.PathArtworkProgramFactory<CuratedIconPath, Slot, T, T>, open: Slot, close: Slot) => T
export interface GraphKnownIconNodeFactory<T, Frame> extends Pick<GraphImageNodeFactory<T, Frame>, 'frame' | 'body' | 'path'> {
  artwork(marks: DrawingFactory<T>, reference: Frame, recipe: GraphKnownIconArtworkRecipe, source: GraphKnownIconArtworkProgram, groupSource: GraphGroupFieldProgram): T
}
/** Actual graph resources and final-order edge metadata; no raw SVG/attrs. */
export interface GraphMarkerDefinitionsRecipe {
  readonly id: 'defs'
  readonly markerResources: readonly MarkerDescriptor[]
  readonly colors: DiagramColors
}
export interface GraphConnectorRecipe {
  readonly id: string
  readonly publicId: string
  readonly from: string
  readonly to: string
  readonly direction: ConnectorDirection
  readonly style: EdgeStyle
  readonly classNames: readonly string[]
  readonly hasArrowStart: boolean
  readonly hasArrowEnd: boolean
  readonly startMarker?: EdgeMarker
  readonly endMarker?: EdgeMarker
  readonly label?: string
  readonly accessibleLabel?: string
  readonly curve?: string
  readonly animation?: string
  readonly geometry: Readonly<{ kind: 'polyline'; points: readonly ScenePoint[] }> | Readonly<{ kind: 'path'; commands: ConnectorPathCommands }>
  readonly stroke?: Readonly<{ color: string; width: string; dash?: string }>
  readonly markers?: Readonly<{ start?: MarkerDescriptor; end?: MarkerDescriptor }>
}
export type OrderedGroupFields = Omit<Parameters<typeof marks.group>[0], 'children'>
export type ChildIndent = 'all' | 'leaves' | 'first'
export function childIndent(mode: ChildIndent, index: number, nested: boolean): number {
  return (mode === 'first' ? index === 0 : mode !== 'leaves' || !nested) ? 2 : 0
}

/** One paint program, two group consumers. The ordinary Scene adapter retains
 * each child and its indentation. An ordered writer has already written the
 * child when add is called, so retains nothing. */
export function beginPaintGroup<T>(factory: DrawingFactory<T>, fields: OrderedGroupFields, mode: ChildIndent = 'all') {
  const ordered = factory.orderedGroups
  if (ordered) {
    ordered.begin(fields, mode)
    return { add(_node: T, _nested = false) {}, end: ordered.end }
  }
  const children: { node: T; indent: number }[] = []
  return {
    add(node: T, nested = false) { children.push({ node, indent: childIndent(mode, children.length, nested) }) },
    end: () => factory.group({ ...fields, children }),
  }
}

export type DrawingFactory<T> = {
  [K in 'shape' | 'text' | 'connector' | 'documentOpen' | 'documentContent' | 'documentText' | 'definitions' | 'documentClose']: (...args: Parameters<typeof marks[K]>) => T
} & {
  orderedGroups?: { begin(fields: OrderedGroupFields, mode: ChildIndent): void; end(): T }
  commonDocumentOpen?(recipe: CommonDocumentRecipe): T
  graphDocumentOpen?(recipe: CommonDocumentRecipe): T
  graphSubgraphGroup?(recipe: GraphSubgraphGroupRecipe<T>, source?: GraphGroupFieldProgram): T
  graphStateNoteGroup?(recipe: GraphStateNoteGroupRecipe<T>, source?: GraphGroupFieldProgram): T
  graphHeaderBand?(recipe: GraphHeaderBandRecipe): T
  graphDocumentNodePath?(recipe: GraphDocumentNodePathRecipe): T
  graphNodeGroup?(recipe: GraphNodeGroupRecipe<T>, source?: GraphGroupFieldProgram): T
  graphEdgeLabelGroup?(recipe: GraphEdgeLabelGroupRecipe<T>, source?: GraphGroupFieldProgram): T
  graphMarkerDefinitions?(recipe: GraphMarkerDefinitionsRecipe): T
  graphConnector?(recipe: GraphConnectorRecipe): T
  group(fields: Omit<Parameters<typeof marks.group>[0], 'children'> & { children: Array<{ node: T; indent: number }> }): T
  pathArtwork(fields: Parameters<typeof marks.pathArtwork>[0]): T
}
export type DrawingProducer<P extends PositionedDiagram = PositionedDiagram> = <T>(factory: DrawingFactory<T>, context: RenderContext<P>) => DrawingDocument<T>
const originalLowerings = new WeakSet<object>()
export function isOriginalSceneLowering(lower: object | undefined): boolean { return !!lower && originalLowerings.has(lower) }
/** Only the known type-erasure adapter may transfer constructor ownership;
 * general direct-capability inheritance must not authorize scene finalization. */
export function adaptOwnedSceneLowering<T extends object>(source: object, target: T): T {
  if (originalLowerings.has(source)) originalLowerings.add(target)
  return target
}
// A lowering's drawing producer is installed once, when the lowering is
// made or adapted, and never replaced.
const directDrawings = new WeakMap<object, DrawingProducer>()

export function sceneLowering<P extends PositionedDiagram>(draw: DrawingProducer<P>): (context: RenderContext<P>) => SceneDoc {
  const lower = (context: RenderContext<P>): SceneDoc => draw<SceneNode>(marks.writtenMarks, context)
  originalLowerings.add(lower)
  directDrawings.set(lower, draw as DrawingProducer)
  return lower
}

/** Keep the private direct capability when adapting a typed built-in hook.
 * The target is a new lowering: one that already has a producer keeps it. */
export function inheritDirectDrawing<T extends object>(source: object, target: T): T {
  const drawing = directDrawings.get(source)
  if (drawing) {
    if (directDrawings.has(target)) throw new Error('A lowering keeps the drawing producer it was installed with')
    directDrawings.set(target, drawing)
  }
  return target
}
export function directDrawingOf(lower: object | undefined): DrawingProducer | undefined {
  return lower && directDrawings.get(lower)
}
