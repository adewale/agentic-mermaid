import { drawnStateNoteLeader } from '../../../state-note-connector.ts'
import { readCachedFinalGraphProgram } from '../../../experimental/position-cache.ts'
import { finalGraphProgramFields } from '../../../layout/positioned-values.ts'
import { createIdentityTable } from '../../core/ids.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import { transferConstructedBundleRoute } from '../../../layout/bundle-routes.ts'
import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import type { RouteTitle } from './title.ts'
import { observeRouteStage } from './observation.ts'
import { retainGraphProductionSource } from '../source-inputs.ts'
import { expandJunctionRoutes, type JunctionContraction } from '../../../layout/junction-contraction.ts'
import { graphEdgePresentation, joinLayoutSegments, type EdgeSegment } from '../../../layout/passes/elk-edges.ts'
import type { MarginInfo } from '../../../layout/geometry.ts'
import { graphTextBlock } from '../../../graph-text.ts'
import { captureRouteLaneInputs, type RouteLaneInputs, type RouteLaneNode, type RouteLaneGroup, type RouteProducerAccess, type RoutePresentationOwnData } from './lane-inputs.ts'
import { retainConstructedGeometryRoutes, hasConstructedGeometryRoute, constructedGeometryBeforeRewrite, retainConstructedGeometryAfterRewrite, checkpointConstructedGeometry, reindexConstructedGeometryRoute, type BundleRouteGeometry } from '../../../layout/bundle-routes.ts'
import { bindLayoutRouteEligibility, ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { routePointBends, routePointStraight } from '../../../layout/route-values.ts'
import type { GraphPlacementInputObservation } from '../../../layout-engine.ts'
import type { MermaidGraph, MermaidNode, MermaidSubgraph, PositionedEdge, StateNoteSpec } from '../../../types.ts'
import type { resolveNodeInlineStyle } from '../../../color-resolver.ts'
import { isImmutablePixelTextPart, isRetainedPixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { isImmutableDisplayTextPart, resolveLabelContent, type LabelContent } from '../../../shared/display-text.ts'
import type { LayoutAuthoredGraph } from '../../../layout/certification.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { Rectangle } from '../../../shared/rectangle.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { createSpatialIndex } from '../../core/index.ts'
import type { GeometryView, GeometrySlab, SpatialIndex, GeometryCheckpoint } from '../../core/geometry.ts'
import type { DirectPlacement } from '../place/direct.ts'
import type { DensePlacementTopology } from '../place/topology.ts'
import type { IdentityEntry, IdentityTable } from '../../core/tables.ts'

/** Pure observation of a constructor-created literal, never an admission API.
 * Callers of addEdge cannot supply this snapshot or enroll an arbitrary value. */
function createdPresentationOwnData(presentation: RouteEdge['presentation']): RoutePresentationOwnData | undefined {
  if (Object.isExtensible(presentation)) return undefined
  const keys = Reflect.ownKeys(presentation), enumerable: PropertyKey[] = [], fields: Array<Readonly<{ key: PropertyKey; value: unknown }>> = []
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(presentation, key)
    if (!field || !('value' in field) || field.configurable || field.writable) return undefined
    if (field.enumerable) enumerable.push(key)
    fields.push(Object.freeze({ key, value: field.value }))
  }
  return Object.freeze({ presentation, keys: Object.freeze(keys), enumerable: Object.freeze(enumerable), fields: Object.freeze(fields) })
}
interface RouteEdgeGuard {
  (): void
  presentationOwnData(): RoutePresentationOwnData | undefined
  replaceCertificate(edge: RouteEdge, certificate: RouteEdge['presentation']['routeCertificate']): void
  copyPresentation(edge: RouteEdge): void
}

export type RoutingSetup = GraphPlacementInputObservation['routing']
export interface RouteNode { readonly placed: number; readonly owner: number; readonly box: number; readonly source: Readonly<MermaidNode>; readonly labelBlock: PixelTextBlock; readonly inlineStyle?: ReturnType<typeof resolveNodeInlineStyle>; readonly classNames?: readonly string[]; readonly iconFallbackBlock?: PixelTextBlock }
export interface RouteGroup { readonly placed: number; readonly owner: number; readonly box: number; readonly source: Readonly<MermaidSubgraph>; readonly labelBlock: PixelTextBlock; readonly headerHeight: number; readonly children: readonly number[]; readonly inlineStyle?: ReturnType<typeof resolveNodeInlineStyle> }
export interface RouteEdge {
  readonly sourceIndex: number
  /** Actual source field-write presence; unrelated to anchor geometry. */
  readonly labelPositionPresent: boolean
  readonly owner: number
  readonly from: number
  readonly to: number
  readonly path: number
  readonly label?: number
  readonly presentation: ReturnType<typeof graphEdgePresentation> & Pick<PositionedEdge, 'routeCertificate'>
  readonly labelBlock?: PixelTextBlock
  readonly segments: readonly number[]
}
export interface RouteCheckpoint { readonly geometry: GeometryCheckpoint; readonly start: number }
/** Attached notes have their own authored roster; they are not graph edges or
 * participants in the pre-contract graph-route metrics. Coordinates live only
 * in their owned slab rows. Target ownership is a relation, not a parent. */
export interface RouteNote {
  readonly sourceIndex: number
  readonly source: Readonly<StateNoteSpec>
  readonly owner: number
  readonly targetOwner: number
  readonly targetKind: 'node' | 'group'
  readonly box: number
  readonly textBlock: PixelTextBlock
  readonly across?: true
  readonly textAnchor?: number
  readonly leader?: number
}

export interface RouteLayoutNode {
  readonly owner: number
  readonly box: number
  readonly source: Readonly<Pick<MermaidNode, 'id' | 'shape' | 'semanticShape' | 'borders'>>
  readonly inlineStyle?: Readonly<Record<string, string>>
}
export interface RouteLayoutEdge {
  readonly owner: number
  readonly from: number
  readonly to: number
  readonly path: number
  readonly sourceIndex: number
  readonly presentation: Readonly<Pick<RouteEdge['presentation'], 'id' | 'source' | 'target' | 'edgeIndex' | 'style' | 'label'>>
  /** Original constructor-owned immutable preparation, never remeasured here. */
  readonly labelBlock?: PixelTextBlock
  /** Current private text-anchor handle; row replacements/rollback stay live. */
  readonly label?: number
  /** Only resolved source inline stroke-width, not a complete paint style. */
  readonly inlineStrokeWidth?: string
  /** Live producer claim, never an independently verified layout fact. */
  readonly routeCertificate?: RouteEdge['presentation']['routeCertificate']
}
export interface RouteLayoutInputs {
  readonly geometry: GeometryView<'raw-pixel'>
  readonly index: SpatialIndex<'raw-pixel'>
  readonly identities: readonly IdentityEntry[]
  readonly nodes: readonly RouteLayoutNode[]
  readonly edges: readonly RouteLayoutEdge[]
  /** Actual resolved request line width; missing is not defaulted by readers. */
  readonly lineWidth?: number
}
/** Notes are a separate authored relation, not part of graph-route metrics.
 * Rows/handles remain live through the constructor journal; no geometry copy
 * or earlier measurement-execution attestation is provided here. */
export interface RouteNoteInputs {
  readonly geometry: GeometryView<'raw-pixel'>
  readonly identities: readonly IdentityEntry[]
  readonly authored: readonly Readonly<{ sourceIndex: number; owner: number; source: Readonly<StateNoteSpec> }>[]
  readonly notes: readonly RouteNote[]
  verify(): void
}
/** Actual final-layout metadata, never a glyph/profile or paint attestation. */
export interface RouteFinalNode extends RouteLaneNode {
  readonly source: Readonly<Pick<MermaidNode, 'id' | 'label' | 'labelContent' | 'shape' | 'semanticShape' | 'borders'>>
}
export interface RouteFinalGroup extends RouteLaneGroup {
  readonly label: string
  readonly labelContent?: LabelContent
}
export type RouteFinalStyle = RouteLaneInputs['style'] & Pick<ResolvedRenderStyle, 'nodeTextTransform' | 'groupTextTransform' | 'groupHeaderFontSize' | 'groupLabelPaddingX'>
export interface RouteFinalInputs extends Omit<RouteLaneInputs, 'nodes' | 'groups' | 'style'> {
  readonly nodes: readonly RouteFinalNode[]
  readonly groups: readonly RouteFinalGroup[]
  readonly authored: LayoutAuthoredGraph
  readonly style: Readonly<RouteFinalStyle>
  readonly notes: RouteNoteInputs
}
/** Actual drawing columns/rows and the constructor's append journal. This
 * capability does not grant layout/lane eligibility or final certification. */
export interface RouteDrawingInputs {
  readonly geometry: GeometrySlab<'raw-pixel'>
  readonly identities: IdentityTable
  readonly nodes: readonly (Pick<RouteNode, 'owner' | 'box' | 'labelBlock' | 'inlineStyle' | 'classNames' | 'iconFallbackBlock'> & { readonly source: Readonly<Pick<MermaidNode, 'id' | 'label' | 'labelContent' | 'shape' | 'semanticShape' | 'borders' | 'floatingNoteId' | 'href' | 'icon' | 'image' | 'imageFrame' | 'iconForm'>> })[]
  readonly groups: readonly (Pick<RouteGroup, 'owner' | 'box' | 'children' | 'labelBlock' | 'headerHeight' | 'inlineStyle'> & { readonly source: Readonly<Pick<MermaidSubgraph, 'id' | 'label' | 'labelContent' | 'concurrencyRegion' | 'headerMinHeight' | 'titleOffset'>> })[]
  readonly edges: readonly Pick<RouteEdge, 'owner' | 'from' | 'to' | 'path' | 'label' | 'labelPositionPresent' | 'presentation' | 'labelBlock'>[]
  readonly notes: readonly Omit<RouteNote, 'sourceIndex'>[]
  point(at: number): { x: number; y: number }
  transferConstruction(at: number, target: object): void
  verify(): void
  withJournal<T>(run: () => T): T
}
const layoutReaders = new WeakMap<object, { layout?(): RouteLayoutInputs; notes?(): RouteNoteInputs; final?(): RouteFinalInputs; drawing(): RouteDrawingInputs }>()
/** Only an existing constructor entry can issue drawing access. Final-only
 * cache consumers never acquire the general route readers by resemblance. */
export function readRouteDrawingInputs(value: unknown): RouteDrawingInputs {
  const read = value !== null && typeof value === 'object' ? layoutReaders.get(value) : undefined
  if (!read) throw new TypeError('Graph drawing requires its actual constructor source')
  return read.drawing()
}
/** A constructor-owned numeric read boundary, not a structural certificate. */
export function readRouteLayoutInputs(value: unknown): RouteLayoutInputs {
  const read = value !== null && typeof value === 'object' ? layoutReaders.get(value) : undefined
  if (!read?.layout) throw new TypeError('Layout checking requires authentic RouteStorage')
  return read.layout()
}
/** Read the original constructor's private note/source roster. Replaceable
 * public arrays and same-index foreign rows cannot publish these facts. */
export function readRouteNoteInputs(value: unknown): RouteNoteInputs {
  const read = value !== null && typeof value === 'object' ? layoutReaders.get(value) : undefined
  if (!read?.notes) throw new TypeError('Note drawing requires authentic RouteStorage')
  return read.notes()
}
/** The constructor's complete final source facts. Unsupported final meaning
 * never upgrades a partial/lane check or disables their independent readers. */
export function readRouteFinalInputs(value: unknown): RouteFinalInputs {
  const read = value !== null && typeof value === 'object' ? layoutReaders.get(value) : undefined
  if (!read?.final) throw new TypeError('Final layout checking requires authentic RouteStorage')
  return read.final()
}
const laneReaders = new WeakMap<object, { read(): RouteLaneInputs; readonly producer: RouteProducerAccess }>()
/** Complete lane facts require the actual constructor publication seal. */
export function readRouteLaneInputs(value: unknown): RouteLaneInputs {
  const read = value !== null && typeof value === 'object' ? laneReaders.get(value) : undefined
  if (!read) throw new TypeError('Lane checking requires authentic RouteStorage')
  return read.read()
}
/** Internal producer authority captures the constructor functions, never
 * replaceable public methods or mutable witnesses on the readonly lane view. */
export function readRouteProducerAccess(value: unknown): RouteProducerAccess {
  const entry = value !== null && typeof value === 'object' ? laneReaders.get(value) : undefined
  if (!entry) throw new TypeError('Route production requires authentic RouteStorage')
  entry.read()
  return entry.producer
}
function changedLayoutInputs(): never { throw new TypeError('Route layout source or storage references changed') }
interface ResolvedDataField { readonly owner?: object; readonly value: unknown; readonly present: boolean }
/** Resolve ordinary Get's first defining descriptor without executing it. */
function resolveDataField(value: object, key: PropertyKey): ResolvedDataField {
  let owner: object | null = value
  const seen = new Set<object>()
  while (owner !== null) {
    if (seen.has(owner)) changedLayoutInputs()
    seen.add(owner)
    const field = Object.getOwnPropertyDescriptor(owner, key)
    if (field) {
      if (!('value' in field)) changedLayoutInputs()
      return { owner, value: field.value, present: true }
    }
    owner = Object.getPrototypeOf(owner)
  }
  return { value: undefined, present: false }
}
/** Capture only admitted data fields; inherited getters cannot impersonate
 * absent optional facts. Style key sets include hidden own string fields. */
function retainDataFields(value: object, keys: readonly PropertyKey[], exactKeys = false): () => void {
  const prototype = Object.getPrototypeOf(value), fields = keys.map(key => [key, resolveDataField(value, key)] as const)
  const ownKeys = exactKeys ? new Set(Object.getOwnPropertyNames(value)) : undefined, enumerableKeys = exactKeys ? new Set(Object.keys(value)) : undefined
  return () => {
    if (Object.getPrototypeOf(value) !== prototype) changedLayoutInputs()
    if (ownKeys && enumerableKeys) {
      const actualOwn = Object.getOwnPropertyNames(value), actualEnumerable = Object.keys(value)
      if (actualOwn.length !== ownKeys.size || actualOwn.some(key => !ownKeys.has(key)) || actualEnumerable.length !== enumerableKeys.size || actualEnumerable.some(key => !enumerableKeys.has(key))) changedLayoutInputs()
    }
    for (const [key, field] of fields) {
      if (field.owner === value) {
        // The admitted own slot still needs its live descriptor. Its owner is
        // fixed by this lookup, without allocating another resolution walk.
        const actual = Object.getOwnPropertyDescriptor(value, key)
        if (!actual || !('value' in actual) || actual.value !== field.value) changedLayoutInputs()
        continue
      }
      const actual = resolveDataField(value, key)
      if (actual.present !== field.present || actual.owner !== field.owner || actual.value !== field.value) changedLayoutInputs()
    }
  }
}
export { resolveDataField as resolveRouteDataField, retainDataFields as retainRouteDataFields }

/** Geometry lives here, never behind PositionedGraph-shaped getters. Metadata
 * keeps source owners and prepared blocks separate from mutable slab rows. */
export interface RouteJunctionInput {
  readonly authored: MermaidGraph
  readonly contraction: JunctionContraction
  readonly owners: readonly number[]
}
export function createRouteStorage(placement: DirectPlacement, topology: DensePlacementTopology, graph: MermaidGraph, setup: RoutingSetup, junction?: RouteJunctionInput) {
  if (junction) retainDataFields(junction, ['authored', 'contraction', 'owners'])()
  const pendingJunction = junction ? Object.freeze({ authored: junction.authored, contraction: junction.contraction, owners: Object.freeze([...junction.owners]) }) : undefined
  const verifyJunctionSource = pendingJunction ? retainGraphProductionSource(pendingJunction.authored) : undefined
  // Identity interning is intentionally outside all geometry attempts. A
  // missing anchor can retain its authored semantic identity without rows.
  // Resolve the actual consumed Get without invoking authored accessors.
  // Unsupported note facts do not disable the established partial reader.
  let noteSources: StateNoteSpec[] = [], noteError: unknown
  const noteGuards: Array<() => void> = []
  try {
    const field = resolveDataField(graph, 'stateNotes')
    noteGuards.push(retainDataFields(graph, ['stateNotes']))
    if (field.value !== undefined) {
      if (!Array.isArray(field.value)) throw new TypeError('Note source roster is unavailable')
      const values = field.value
      const length = resolveDataField(values, 'length').value
      if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) throw new TypeError('Note source roster is unavailable')
      const keys: PropertyKey[] = [...Object.getOwnPropertyNames(values), 'length', Symbol.iterator]
      if (resolveDataField(values, Symbol.iterator).value !== Array.prototype[Symbol.iterator]) throw new TypeError('Note source iteration is unavailable')
      for (let at = 0; at < length; at++) {
        keys.push(String(at))
        const source = resolveDataField(values, String(at)).value
        if (!source || typeof source !== 'object') throw new TypeError('Note source is unavailable')
        const id = resolveDataField(source, 'id').value, target = resolveDataField(source, 'target').value, side = resolveDataField(source, 'side').value, text = resolveDataField(source, 'text').value, content = resolveDataField(source, 'textContent').value
        if (typeof id !== 'string' || typeof target !== 'string' || side !== 'left' && side !== 'right' || typeof text !== 'string') throw new TypeError('Note source is unavailable')
        noteGuards.push(retainDataFields(source, ['id', 'target', 'side', 'text', 'textContent']))
        if (content !== undefined) {
          if (!content || typeof content !== 'object' || typeof resolveDataField(content, 'value').value !== 'string') throw new TypeError('Note text source is unavailable')
          const authored = resolveDataField(content, 'authored').value
          if (authored !== undefined && typeof authored !== 'string') throw new TypeError('Note text source is unavailable')
          noteGuards.push(retainDataFields(content, ['value', 'authored', 'prepared']))
        }
      }
      noteGuards.push(retainDataFields(values, keys, true))
      noteSources = values
    }
  } catch (error) { noteError = error }
  const verifyNoteSources = (): void => {
    if (noteError !== undefined) throw noteError
    for (const keep of noteGuards) keep()
  }
  const noteOwners = Object.freeze(noteError === undefined ? Array.from({ length: noteSources.length }, (_, at) => placement.identities.intern({ id: noteSources[at]!.id, role: 'note' })) : [])

  const geometry = createGeometrySlab('raw-pixel', placement.identities)
  const old = placement.geometry
  for (let at = 0; at < old.boxes.owner.length; at++) geometry.appendBox({ owner: old.boxes.owner[at]!, role: old.boxes.role[at]!, x: old.boxes.x[at]! / 128, y: old.boxes.y[at]! / 128, width: old.boxes.width[at]! / 128, height: old.boxes.height[at]! / 128, right: old.boxes.right[at]! / 128, bottom: old.boxes.bottom[at]! / 128 })
  const portPoints = Object.freeze(placement.ports.map(port => geometry.appendPoint({ owner: old.points.owner[port.point]!, role: 'port', x: old.points.x[port.point]! / 128, y: old.points.y[port.point]! / 128 })))
  const index = createSpatialIndex(geometry), groupRoots: number[] = [], notes: RouteNote[] = []
  let nodes: RouteNode[] = [], groups: RouteGroup[] = [], edges: RouteEdge[] = []
  let bundleTokens: object[] = [], bundleMembers = new Set<number>()
  let generation = Object.freeze({}), junctionPublished = false
  const currentGeneration = (expected: object): void => { if (generation !== expected) throw new TypeError('Route publication generation changed') }
  const generationView = <T extends object>(value: T): T => { const expected = generation; return new Proxy(Object.freeze(value), { get(target, key, receiver) { currentGeneration(expected); return Reflect.get(target, key, receiver) } }) }
  let laneSealed = false, sealedLanes: RouteLaneInputs | undefined, laneError: unknown
  let sealedFinal: RouteFinalInputs | undefined, finalError: unknown
  let layoutNodes: RouteLayoutNode[] = [], layoutEdges: RouteLayoutEdge[] = []
  let nodeGuards: Array<() => void> = [], edgeGuards: RouteEdgeGuard[] = []
  let verifyGraph = retainDataFields(graph, ['nodes', 'edges']), graphNodes = graph.nodes, graphEdges = graph.edges
  const verifySetupStyle = retainDataFields(setup, ['style']), setupStyle = setup.style, verifyLineWidth = retainDataFields(setupStyle, ['lineWidth'])
  const sourceLineWidth = setupStyle.lineWidth, lineWidth = typeof sourceLineWidth === 'number' && Number.isFinite(sourceLineWidth) ? sourceLineWidth : undefined
  const captureNode = (row: RouteNode): void => {
    const source = row.source, style = row.inlineStyle, verifySource = retainDataFields(source, ['id', 'shape', 'semanticShape', 'borders'])
    // ShapeRoutingInput reads rx/ry through Get, including hidden/inherited
    // values. Keep all own data too without spread's getter/enumeration gap.
    let verifyStyle: (() => void) | undefined, copiedStyle: Readonly<Record<string, string>> | undefined
    if (style) {
      const styleKeys = [...new Set([...Object.getOwnPropertyNames(style), 'rx', 'ry'])], copiedFields: Array<readonly [string, string]> = []
      verifyStyle = retainDataFields(style, styleKeys, true)
      for (const key of styleKeys) {
        const field = resolveDataField(style, key)
        if (field.value !== undefined) {
          if (typeof field.value !== 'string') changedLayoutInputs()
          copiedFields.push([key, field.value])
        }
      }
      copiedStyle = Object.freeze(Object.fromEntries(copiedFields))
    }
    const read: RouteLayoutNode = Object.freeze({ owner: row.owner, box: row.box, source: Object.freeze({ id: source.id, shape: source.shape, semanticShape: source.semanticShape, borders: source.borders }), ...(copiedStyle ? { inlineStyle: copiedStyle } : {}) })
    const at = layoutNodes.length
    nodeGuards.push(() => {
      verifySource(); verifyStyle?.()
      if (nodes[at] !== row || Map.prototype.get.call(graphNodes, source.id) !== source || geometry.boxes.owner[row.box] !== row.owner
        || placement.nodes[row.placed]?.owner !== row.owner || placement.nodes[row.placed]?.box !== row.box || placement.identities.entries[row.owner]?.id !== source.id) changedLayoutInputs()
    })
    layoutNodes.push(read)
  }
  const captureEdge = (row: RouteEdge, createdOwnData?: RoutePresentationOwnData): void => {
    const source = graphEdges[row.sourceIndex], presentation = row.presentation
    if (!source) changedLayoutInputs()
    const keys = ['id', 'source', 'target', 'edgeIndex', 'style', 'label', 'inlineStyle'] as const
    const fieldsFor = (data: RoutePresentationOwnData): readonly (ResolvedDataField | undefined)[] => keys.map(key => {
      const field = data.fields.find(field => field.key === key)
      return field ? { owner: data.presentation, value: field.value, present: true } : undefined
    })
    // Only an actual initial constructor birth can shorten the ORIGINAL
    // presentation guard. Later private copies cannot upgrade unknown input.
    const beforeOwn = createdOwnData && createdOwnData.presentation === presentation ? fieldsFor(createdOwnData) : undefined
    const verifySource = retainDataFields(source, ['id', 'source', 'target', 'style', 'label']), verifyPresentation = retainDataFields(presentation, keys.filter((_, at) => !beforeOwn?.[at]))
    const inlineStyle = presentation.inlineStyle, verifyStroke = inlineStyle && retainDataFields(inlineStyle, ['stroke-width'])
    const inlineStrokeWidth = inlineStyle?.['stroke-width']
    if (inlineStrokeWidth !== undefined && typeof inlineStrokeWidth !== 'string') changedLayoutInputs()
    const block = row.labelBlock
    let labelBlock: PixelTextBlock | undefined
    if (block && isImmutablePixelTextPart(block) && isRetainedPixelText(block)) {
      // Transferable retention alone cannot turn a frozen caller copy (or
      // another immutable text part) into an actual prepared pixel block.
      const unit = Object.getOwnPropertyDescriptor(block, 'unit'), width = Object.getOwnPropertyDescriptor(block, 'width'), height = Object.getOwnPropertyDescriptor(block, 'height')
      if (unit && 'value' in unit && unit.value === 'px' && width && 'value' in width && typeof width.value === 'number' && Number.isFinite(width.value) && width.value >= 0
        && height && 'value' in height && typeof height.value === 'number' && Number.isFinite(height.value) && height.value >= 0) labelBlock = block
    }
    const at = layoutEdges.length, occurrence = bundleTokens[at]
    const currentLabel = (): number | undefined => {
      const actual = edges[at]
      // This existing private token only prevents a stale getter surviving
      // append/rollback ABA; it is not a bundle or route proof.
      if (!actual || bundleTokens[at] !== occurrence || actual.owner !== row.owner || actual.path !== row.path || actual.sourceIndex !== row.sourceIndex || actual.labelBlock !== block) changedLayoutInputs()
      const label = actual.label
      if (label !== undefined && (!Number.isSafeInteger(label) || geometry.points.active[label] !== 1 || geometry.points.owner[label] !== row.owner || geometry.points.role[label] !== 'text-anchor')) changedLayoutInputs()
      return label
    }
    const read: RouteLayoutEdge = Object.freeze({ owner: row.owner, from: row.from, to: row.to, path: row.path, sourceIndex: row.sourceIndex,
      presentation: Object.freeze({ id: presentation.id, source: presentation.source, target: presentation.target, edgeIndex: presentation.edgeIndex, style: presentation.style, label: presentation.label }),
      ...(labelBlock ? { labelBlock } : {}), get label() { return currentLabel() }, ...(inlineStrokeWidth !== undefined ? { inlineStrokeWidth } : {}),
      get routeCertificate() {
        currentLabel()
        const field = resolveDataField(edges[at]!.presentation, 'routeCertificate')
        // Descriptor admission does not execute an authored accessor. This is
        // the exact current typed producer value, not a new proof authority.
        return field.value as RouteEdge['presentation']['routeCertificate']
      },
    })
    let ownData = createdOwnData, checkedOwn = createdOwnData, currentOwn = beforeOwn
    const verify = () => {
      verifySource(); verifyPresentation(); verifyStroke?.()
      const actual = edges[at], identity = placement.identities.entries[row.owner]
      if (!actual || graphEdges[row.sourceIndex] !== source || actual.owner !== row.owner || actual.from !== row.from || actual.to !== row.to || actual.path !== row.path || actual.sourceIndex !== row.sourceIndex
        || geometry.paths.owner[row.path] !== row.owner || identity?.from !== row.from || identity.to !== row.to) changedLayoutInputs()
      // Label/certificate edits replace rows and may replace the presentation;
      // all immutable occurrence fields still have to match their add boundary.
      const current = ownData?.presentation === actual.presentation ? ownData : undefined
      if (checkedOwn !== current) { checkedOwn = current; currentOwn = current ? fieldsFor(current) : undefined }
      for (const [index, key] of keys.entries()) {
        const before = beforeOwn?.[index] ?? resolveDataField(presentation, key), field = currentOwn?.[index] ?? resolveDataField(actual.presentation, key)
        const owner = before.owner === presentation ? actual.presentation : before.owner
        if (Object.getPrototypeOf(actual.presentation) !== Object.getPrototypeOf(presentation) || field.present !== before.present || field.owner !== owner || field.value !== before.value) changedLayoutInputs()
      }
      currentLabel()
    }
    const expectedGeneration = generation
    edgeGuards.push(Object.assign(verify, {
      presentationOwnData(): RoutePresentationOwnData | undefined {
        if (!ownData || ownData.presentation !== edges[at]?.presentation) return undefined
        currentGeneration(expectedGeneration); currentLabel()
        return ownData
      },
      replaceCertificate(edge: RouteEdge, certificate: RouteEdge['presentation']['routeCertificate']): void {
        const previous = ownData?.presentation === edge.presentation ? ownData : undefined
        remember(() => { edges[at] = edge; ownData = previous })
        let literal!: RouteEdge['presentation'], value!: RouteEdge
        edges[at] = Object.freeze(value = { ...edge, presentation: Object.freeze(literal = { ...edge.presentation, routeCertificate: certificate }) })
        ownData = edges[at] === value && value.presentation === literal ? createdPresentationOwnData(literal) : undefined
      },
      copyPresentation(edge: RouteEdge): void {
        const previous = ownData?.presentation === edge.presentation ? ownData : undefined
        let literal!: RouteEdge['presentation'], value!: RouteEdge
        const presentation = Object.freeze(literal = { ...edge.presentation })
        remember(() => { edges[at] = edge; ownData = previous })
        edges[at] = Object.freeze(value = { ...edge, presentation })
        ownData = edges[at] === value && presentation === literal ? createdPresentationOwnData(literal) : undefined
      },
    }))
    layoutEdges.push(read)
  }
  const reject = (): never => { throw new TypeError('Route metadata roster is read-only') }
  const roster = <T>(values: T[]): readonly T[] => new Proxy(values, { set: reject, defineProperty: reject, deleteProperty: reject, setPrototypeOf: reject, preventExtensions: reject })
  const journal: Array<() => void> = [], frames: RouteCheckpoint[] = []
  let bends = 0, straight = 0
  const addContributions = (visible: boolean, count: number, sign: 1 | -1): void => { if (visible) { bends += sign * routePointBends(count); straight += sign * routePointStraight(count) } }
  const remember = (undo: () => void): void => { if (frames.length) journal.push(undo) }
  // Only the own-anchor/own-vertex relation exists in this producer closure.
  // These tags contain reference decisions, never coordinates or old geometry.
  // A fresh version object on every publication cannot ABA after rollback.
  type SourceVertex = { readonly path: number; version: object; vertex: number }
  type SourcePath = { readonly version: object; readonly vertices: readonly SourceVertex[]; readonly reference: object; readonly pointReferences: readonly object[] }
  const sourcePaths = new Map<number, SourcePath>(), sourceAnchors = new Map<number, SourceVertex>()
  const sourceReads = new WeakMap<object, SourceVertex>()
  const arrayReads = new WeakMap<object, object>(), pointReads = new WeakMap<object, object>(), anchorReferences = new Map<number, object>()
  const reference = (reads: WeakMap<object, object>, value: object): object => {
    let token = reads.get(value)
    if (!token) { token = Object.freeze({}); reads.set(value, token) }
    return token
  }
  const anchorReference = (row: number, token: object | undefined): void => {
    const before = anchorReferences.get(row)
    if (before === token) return
    remember(() => { if (before) anchorReferences.set(row, before); else anchorReferences.delete(row) })
    if (token) anchorReferences.set(row, token); else anchorReferences.delete(row)
  }
  const sourcePath = (path: number, value: SourcePath | undefined): void => {
    const before = sourcePaths.get(path)
    remember(() => { if (before) sourcePaths.set(path, before); else sourcePaths.delete(path) })
    if (value) sourcePaths.set(path, value); else sourcePaths.delete(path)
  }
  const sourceAnchor = (row: number, value: SourceVertex | undefined): void => {
    const before = sourceAnchors.get(row)
    if (before === value) return
    remember(() => { if (before) sourceAnchors.set(row, before); else sourceAnchors.delete(row) })
    if (value) sourceAnchors.set(row, value); else sourceAnchors.delete(row)
  }
  const publishSourcePath = (path: number, values: readonly { x: number; y: number }[]): void => {
    const version = Object.freeze({})
    const vertices = values.map((value, vertex) => {
      const origin = sourceReads.get(value)
      return origin?.path === path ? origin : { path, version, vertex }
    })
    sourcePath(path, { version, vertices, reference: reference(arrayReads, values), pointReferences: Object.freeze(values.map(value => reference(pointReads, value))) })
    values.forEach((value, vertex) => {
      const origin = vertices[vertex]!, beforeVersion = origin.version, beforeVertex = origin.vertex
      if (beforeVersion !== version || beforeVertex !== vertex) {
        remember(() => { origin.version = beforeVersion; origin.vertex = beforeVertex })
        origin.version = version; origin.vertex = vertex
      }
      // Fresh scratch tags may survive a discarded proposal weakly: membership
      // in the restored version, not a physical row number, admits a borrow.
      sourceReads.set(value, origin)
    })
  }
  const sourceAnchorVertex = (at: number): number | undefined => {
    const edge = edges[at]!, origin = edge.label === undefined ? undefined : sourceAnchors.get(edge.label), current = sourcePaths.get(edge.path)
    return origin && current && origin.path === edge.path && origin.version === current.version && current.vertices[origin.vertex] === origin ? origin.vertex : undefined
  }
  const box = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]!, right: geometry.boxes.right[at]!, bottom: geometry.boxes.bottom[at]! })
  const point = (at: number) => {
    const value = { x: geometry.points.x[at]!, y: geometry.points.y[at]! }, origin = sourceAnchors.get(at)
    if (origin) sourceReads.set(value, origin)
    const token = anchorReferences.get(at)
    if (token) pointReads.set(value, token)
    return value
  }
  const pathPoints = (at: number) => {
    const start = geometry.paths.pointStart[at]!, count = geometry.paths.pointCount[at]!
    const values = Array.from({ length: count }, (_, i) => {
      const value = point(start + i), origin = sourcePaths.get(at)?.vertices[i]
      if (origin) sourceReads.set(value, origin)
      const token = sourcePaths.get(at)?.pointReferences[i]
      if (token) pointReads.set(value, token)
      return value
    })
    const token = sourcePaths.get(at)?.reference
    if (token) arrayReads.set(values, token)
    return values
  }
  const writePath = (owner: number, values: readonly { x: number; y: number }[]): number => {
    const pointStart = geometry.points.owner.length
    for (const value of values) geometry.appendPoint({ owner, role: 'route', x: value.x, y: value.y })
    const input = { owner, pointStart, pointCount: values.length }
    return geometry.appendPath(input)
  }
  const bundleJustifiesBends = (at: number): boolean => bundleMembers.has(at) && hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path))
  const bendContribution = (at: number): number => edges[at]!.presentation.style === 'invisible' || bundleJustifiesBends(at) ? 0 : routePointBends(geometry.paths.pointCount[edges[at]!.path]!)
  const eligibility = bindLayoutRouteEligibility(geometry, setup.style)
  // Private copies and the authored expansion each publish a fresh actual
  // unregistered source roster. Eligibility remains a live context query.
  let sourceRoster: readonly number[] | undefined
  const ownsInputs = (style: typeof setup.style): boolean => sourceRoster === undefined ? eligibility(style) : ownsLayoutRouteInputs(sourceRoster, style)
  const sourceReferences = (at: number): Readonly<{ points: object; vertices: readonly object[]; label?: object }> => {
    const edge = edges[at]
    if (!edge) throw new RangeError('Unknown source route occurrence')
    return Object.freeze({ points: sourcePaths.get(edge.path)!.reference, vertices: sourcePaths.get(edge.path)!.pointReferences,
      ...(edge.label === undefined ? {} : { label: anchorReferences.get(edge.label) }) })
  }
  const hasConstructed = (at: number): boolean => hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path))
  const appendEdge = (value: Omit<RouteEdge, 'path' | 'label' | 'labelPositionPresent'>, points: readonly { x: number; y: number }[], label?: { x: number; y: number }, ownData?: RoutePresentationOwnData): number => {
    const at = edges.length, pointCount = points.length, path = writePath(value.owner, points)
    const anchor = label ? geometry.appendPoint({ owner: value.owner, role: 'text-anchor', ...label }) : undefined
    publishSourcePath(path, points)
    if (anchor !== undefined && label) { sourceAnchor(anchor, sourceReads.get(label)); anchorReference(anchor, reference(pointReads, label)) }
    const visible = value.presentation.style !== 'invisible'
    addContributions(visible, pointCount, 1)
    remember(() => { edges.length = at; layoutEdges.length = at; edgeGuards.length = at; bundleTokens.length = at; bundleMembers.delete(at); addContributions(visible, pointCount, -1) })
    bundleTokens.push(Object.freeze({}))
    const row = Object.freeze({ ...value, path, labelPositionPresent: true, ...(anchor !== undefined ? { label: anchor } : {}) })
    captureEdge(row, ownData); edges.push(row); return at
  }
  const storage = {
    /** Complete metadata capture at the real authored-route publication.
     * Unknown complete facts do not disable the established partial reader. */
    sealLaneInputs(): void {
      if (laneSealed) throw new TypeError('Route lane metadata is already sealed')
      laneSealed = true
      try {
        const expected = generation
        const direction = resolveDataField(graph, 'direction'), keepDirection = retainDataFields(graph, ['direction']), mergeEdges = resolveDataField(setup, 'mergeEdges'), keepMergeEdges = retainDataFields(setup, ['mergeEdges'])
        if (typeof mergeEdges.value !== 'boolean') throw new TypeError('Complete route merge policy is unavailable')
        const base = readRouteLayoutInputs(storage)
        sealedLanes = captureRouteLaneInputs({ base, graph, nodes, edges, groups, roots: groupRoots,
          style: setupStyle, direction: direction.value as MermaidGraph['direction'], mergeEdges: mergeEdges.value, data: resolveDataField, retain: retainDataFields,
          verifyBase() { currentGeneration(expected); readRouteLayoutInputs(storage); keepDirection(); keepMergeEdges() },
          presentationOwnData(at) { currentGeneration(expected); return edgeGuards[at]!.presentationOwnData() },
          point(at) { currentGeneration(expected); return point(at) },
          pathPoints(at) { currentGeneration(expected); return pathPoints(at) },
          sourceReferences(at) { currentGeneration(expected); return sourceReferences(at) },
          hasConstructed(at) { currentGeneration(expected); return hasConstructed(at) },
          isBundled(at) { currentGeneration(expected); return bundleMembers.has(at) },
          ownsInputs() { currentGeneration(expected); return ownsInputs(setupStyle) },
        })
      } catch (error) { laneError = error }
      try {
        if (!sealedLanes) throw laneError ?? new TypeError('Complete final route facts are unavailable')
        sealedFinal = captureFinalInputs(sealedLanes)
      } catch (error) { finalError = error }
    },
    ownsLayoutInputs: (): boolean => ownsInputs(storage.setup.style),
    placement, topology, graph, setup, geometry, index, portPoints,
    nodes: roster(nodes), groups: roster(groups), groupRoots: roster(groupRoots), edges: roster(edges), notes: roster(notes),
    box, point, pathPoints,
    sourceAnchorVertex,
    /** Coordinate-free identities of the actual source array/anchor values.
     * Publication epochs and geometry revision do not establish these facts. */
    sourceReferences,
    /** Actual source private-copy boundary. Conditional publication keeps the
     * old route generation or old anchor reference independently. */
    beginSourceValueCopy() {
      const before = edges.map(edge => ({ path: edge.path, route: sourcePaths.get(edge.path)!, label: edge.label, anchor: edge.label === undefined ? undefined : sourceAnchors.get(edge.label), anchorReference: edge.label === undefined ? undefined : anchorReferences.get(edge.label) }))
      for (const row of before) {
        const version = Object.freeze({})
        sourcePath(row.path, { version, vertices: row.route.vertices.map((_, vertex) => ({ path: row.path, version, vertex })), reference: Object.freeze({}), pointReferences: Object.freeze(row.route.vertices.map(() => Object.freeze({}))) })
        if (row.label !== undefined) { sourceAnchor(row.label, undefined); anchorReference(row.label, Object.freeze({})) }
      }
      return { publish(pointsChanged: (at: number) => boolean, labelChanged: (at: number) => boolean) {
        before.forEach((row, at) => {
          if (!pointsChanged(at)) sourcePath(row.path, row.route)
          const label = edges[at]!.label
          if (!labelChanged(at) && label !== undefined) { sourceAnchor(label, row.anchor); anchorReference(label, row.anchorReference) }
        })
      } }
    },
    /** Capture only decisions genuinely produced inside a private trial.
     * Replaying a full source candidate owns fresh live reference versions. */
    captureSourceAnchorDecisions() {
      const decisions = edges.map((_, at) => sourceAnchorVertex(at))
      return () => {
        for (const [at, vertex] of decisions.entries()) if (vertex !== undefined && (edges[at]?.label === undefined || !sourcePaths.get(edges[at]!.path)?.vertices[vertex])) throw new Error('Source anchor decision no longer fits its published path')
        decisions.forEach((vertex, at) => {
          const edge = edges[at]!
          if (edge.label !== undefined) {
            sourceAnchor(edge.label, vertex === undefined ? undefined : sourcePaths.get(edge.path)!.vertices[vertex])
            if (vertex !== undefined) anchorReference(edge.label, sourcePaths.get(edge.path)!.pointReferences[vertex])
          }
        })
      }
    },
    get preContractMetrics() { return Object.freeze({ bends, straight }) },
    addNode(value: RouteNode): void {
      const at = nodes.length, row = Object.freeze(value)
      captureNode(row); nodes.push(row)
      remember(() => { nodes.length = at; layoutNodes.length = at; nodeGuards.length = at })
    },
    addGroup(value: RouteGroup, parent?: number): number { const at = groups.length; groups.push(Object.freeze(value)); if (parent === undefined) groupRoots.push(at); return at },
    addNote(sourceIndex: number, targetKind: 'node' | 'group', targetOwner: number, frame: Rectangle, textBlock: PixelTextBlock, across: boolean): number {
      verifyNoteSources()
      const source = noteSources[sourceIndex], owner = noteOwners[sourceIndex], target = placement.identities.entries[targetOwner]
      if (!Number.isSafeInteger(sourceIndex) || !source || owner === undefined || notes.some(note => note.sourceIndex === sourceIndex)) throw new RangeError('Unknown or repeated authored note')
      if (!target || target.role !== targetKind || target.id !== source.target) throw new TypeError('Note target does not match its actual anchor owner')
      if (!isRetainedPixelText(textBlock) || !isImmutablePixelTextPart(textBlock)) throw new TypeError('Note requires its retained immutable prepared block')
      const at = notes.length, box = geometry.appendBox({ owner, role: 'region', ...frame })
      notes.push(Object.freeze({ sourceIndex, source, owner, targetOwner, targetKind, box, textBlock, ...(across ? { across: true as const } : {}) }))
      remember(() => { notes.length = at })
      return at
    },
    setNoteBox(at: number, frame: Rectangle): void {
      const note = notes[at]
      if (!note) throw new RangeError('Unknown note row')
      geometry.setBox(note.box, { owner: note.owner, role: 'region', ...frame })
    },
    setNoteAnchor(at: number, value: { x: number; y: number }): void {
      const note = notes[at]
      if (!note) throw new RangeError('Unknown note row')
      if (note.textAnchor !== undefined) { geometry.setPoint(note.textAnchor, { owner: note.owner, role: 'text-anchor', ...value }); return }
      const textAnchor = geometry.appendPoint({ owner: note.owner, role: 'text-anchor', ...value })
      remember(() => { notes[at] = note })
      notes[at] = Object.freeze({ ...note, textAnchor })
    },
    setNoteLeader(at: number, values: readonly { x: number; y: number }[] | undefined): void {
      const note = notes[at]
      if (!note) throw new RangeError('Unknown note row')
      if (values?.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) throw new RangeError('Note leader coordinates must be finite')
      if (note.leader !== undefined) {
        geometry.replacePathPoints(note.leader, note.owner, values ?? [])
        if (values) return
        const { leader: _leader, ...rest } = note
        remember(() => { notes[at] = note }); notes[at] = Object.freeze(rest)
        return
      }
      if (!values) return
      const leader = writePath(note.owner, values)
      remember(() => { notes[at] = note }); notes[at] = Object.freeze({ ...note, leader })
    },
    addEdge(value: Omit<RouteEdge, 'path' | 'label' | 'labelPositionPresent'>, points: readonly { x: number; y: number }[], label?: { x: number; y: number }): number {
      return appendEdge(value, points, label)
    },
    /** Actual initial source-row construction. No caller presentation or
     * immutable-fact input is accepted by this constructor path. */
    extractSourceEdge(sourceIndex: number, row: { owner: number; parts: EdgeSegment[]; handles: number[] }, margins: MarginInfo | undefined, marginEdgeIndex: number): number {
      let literal!: RouteEdge['presentation']
      const presentation = Object.freeze(literal = graphEdgePresentation(graph, sourceIndex)), route = joinLayoutSegments(row.parts, Boolean(presentation.label), margins, marginEdgeIndex)
      if (route.rerouted) marginEdgeIndex++
      const identity = placement.identities.entries[row.owner]!
      if (identity.from === undefined || identity.to === undefined) throw new Error('Source route requires explicit semantic endpoint owners')
      const labelBlock = presentation.label === undefined ? undefined : graphTextBlock(resolveLabelContent(presentation.label, presentation.labelContent), storage.setup.style, 'edge')
      appendEdge({ sourceIndex, owner: row.owner, from: identity.from, to: identity.to, presentation, labelBlock, segments: Object.freeze(row.handles) }, route.points, route.labelPosition, presentation === literal ? createdPresentationOwnData(literal) : undefined)
      return marginEdgeIndex
    },
    /** A claim from the actual route producer. Auditors still prove current
     * geometry; retain the exact object and ordinary field insertion order. */
    setRouteCertificate(at: number, certificate: NonNullable<RouteEdge['presentation']['routeCertificate']>): void {
      const edge = edges[at]
      if (!edge) throw new RangeError('Unknown route occurrence')
      if (Object.hasOwn(edge.presentation, 'routeCertificate') && edge.presentation.routeCertificate === certificate) return
      edgeGuards[at]!.replaceCertificate(edge, certificate)
    },
    clearRouteCertificate(at: number): void {
      const edge = edges[at]!
      if (Object.hasOwn(edge.presentation, 'routeCertificate') && edge.presentation.routeCertificate === undefined) return
      edgeGuards[at]!.replaceCertificate(edge, undefined)
    },
    isBundled: (at: number): boolean => bundleMembers.has(at),
    hasConstructedBundle: hasConstructed,
    retainBundles(values: readonly number[]): void {
      if (values.some(at => !Number.isSafeInteger(at) || at < 0 || at >= edges.length)) throw new RangeError('Unknown bundle route')
      const unique = [...new Set(values)], records = unique.map(at => checkpointConstructedGeometry(bundleTokens[at]!)), prior = unique.map(at => bundleMembers.has(at)), before = unique.reduce((sum, at) => sum + bendContribution(at), 0)
      retainConstructedGeometryRoutes(values, at => edges[at]!.presentation, at => pathPoints(edges[at]!.path), at => bundleTokens[at]!, bundleMembers)
      const delta = unique.reduce((sum, at) => sum + bendContribution(at), 0) - before
      bends += delta
      remember(() => { for (const undo of records) undo(); for (const [i, at] of unique.entries()) if (prior[i]) bundleMembers.add(at); else bundleMembers.delete(at); bends -= delta })
    },
    bundleBeforeRewrite(at: number): BundleRouteGeometry | undefined { return constructedGeometryBeforeRewrite(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path)) },
    retainBundleAfterRewrite(at: number, before: BundleRouteGeometry | undefined): void {
      const undo = checkpointConstructedGeometry(bundleTokens[at]!), oldBends = bendContribution(at)
      retainConstructedGeometryAfterRewrite(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path), before)
      const delta = bendContribution(at) - oldBends; bends += delta
      remember(() => { undo(); bends -= delta })
    },
    setRoute(at: number, values: readonly { x: number; y: number }[]): void {
      const edge = edges[at]!, count = geometry.paths.pointCount[edge.path]!, nextCount = values.length
      const beforeBends = bendContribution(at), visible = edge.presentation.style !== 'invisible'
      geometry.replacePathPoints(edge.path, edge.owner, values)
      publishSourcePath(edge.path, values)
      const bendDelta = bendContribution(at) - beforeBends, straightDelta = visible ? routePointStraight(nextCount) - routePointStraight(count) : 0
      if (bendDelta || straightDelta) {
        bends += bendDelta; straight += straightDelta
        remember(() => { bends -= bendDelta; straight -= straightDelta })
      }
      // Pre-certificate bends use the existing member + current construction
      // evidence conjunction. A uniform translation retains it; an interior
      // edit loses it until an explicitly preserving rewrite renews it.
    },
    setLabel(at: number, value: { x: number; y: number } | undefined): void {
      const edge = edges[at]!
      if (value && edge.label !== undefined) { geometry.setPoint(edge.label, { owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y }); sourceAnchor(edge.label, sourceReads.get(value)); anchorReference(edge.label, reference(pointReads, value)); return }
      if (value && edge.label === undefined) {
        const label = geometry.appendPoint({ owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y })
        sourceAnchor(label, sourceReads.get(value)); anchorReference(label, reference(pointReads, value))
        remember(() => { edges[at] = edge })
        edges[at] = Object.freeze({ ...edge, label, labelPositionPresent: true }); return
      }
      if (!value && edge.label === undefined) {
        if (!edge.labelPositionPresent) { remember(() => { edges[at] = edge }); edges[at] = Object.freeze({ ...edge, labelPositionPresent: true }) }
        return
      }
      throw new Error('Label removal requires active primitive storage')
    },
    translateBox(at: number, dx: number, dy: number): void {
      const before = box(at)
      geometry.setBox(at, { owner: geometry.boxes.owner[at]!, role: geometry.boxes.role[at]!, ...before, x: before.x + dx, y: before.y + dy, right: before.right + dx, bottom: before.bottom + dy })
    },
    checkpoint(): RouteCheckpoint { const frame = { geometry: geometry.checkpoint(), start: journal.length }; frames.push(frame); return frame },
    commit(frame: RouteCheckpoint): void { if (frames.at(-1) !== frame) throw new Error('Route checkpoint must close in LIFO order'); geometry.commit(frame.geometry); frames.pop(); if (!frames.length) journal.length = 0 },
    rollback(frame: RouteCheckpoint): void { if (frames.at(-1) !== frame) throw new Error('Route checkpoint must close in LIFO order'); geometry.rollback(frame.geometry); frames.pop(); for (let at = journal.length - 1; at >= frame.start; at--) journal[at]!(); journal.length = frame.start },
  }
  const readonlyGeometry: GeometryView<'raw-pixel'> = Object.freeze({ identity: geometry.identity, unit: geometry.unit, get revision() { return geometry.revision }, boxes: geometry.boxes, points: geometry.points, paths: geometry.paths, ellipses: geometry.ellipses })
  const layoutView = (): RouteLayoutInputs => generationView({ geometry: readonlyGeometry, index, identities: placement.identities.entries, nodes: roster(layoutNodes), edges: roster(layoutEdges), ...(lineWidth !== undefined ? { lineWidth } : {}) })
  let inputs = layoutView()
  let verifyStorage = retainDataFields(storage, ['geometry', 'index', 'placement', 'topology', 'graph', 'setup', 'nodes', 'groups', 'groupRoots', 'edges', 'portPoints'])
  const readLayout = (): RouteLayoutInputs => {
    verifyStorage(); verifyGraph(); verifySetupStyle(); verifyLineWidth()
    if (nodes.length !== layoutNodes.length || edges.length !== layoutEdges.length) changedLayoutInputs()
    for (const verify of nodeGuards) verify()
    for (const verify of edgeGuards) verify()
    return inputs
  }
  const keepPublicNotes = retainDataFields(storage, ['notes'])
  const authoredNotes = Object.freeze(noteError === undefined ? Array.from({ length: noteSources.length }, (_, sourceIndex) => Object.freeze({ sourceIndex, owner: noteOwners[sourceIndex]!, source: noteSources[sourceIndex]! })) : [])
  const verifyNotes = (): void => {
    readLayout(); verifyNoteSources(); keepPublicNotes()
    const seen = new Set<number>()
    for (const row of notes) {
      const declaration = authoredNotes[row.sourceIndex], target = placement.identities.entries[row.targetOwner]
      if (!declaration || seen.has(row.sourceIndex) || row.source !== declaration.source || row.owner !== declaration.owner || placement.identities.entries[row.owner]?.role !== 'note' || placement.identities.entries[row.owner]?.id !== declaration.source.id || !target || target.role !== row.targetKind || target.id !== declaration.source.target || geometry.boxes.owner[row.box] !== row.owner || geometry.boxes.role[row.box] !== 'region' || !isRetainedPixelText(row.textBlock) || !isImmutablePixelTextPart(row.textBlock)) changedLayoutInputs()
      if (row.textAnchor !== undefined && (geometry.points.active[row.textAnchor] !== 1 || geometry.points.owner[row.textAnchor] !== row.owner || geometry.points.role[row.textAnchor] !== 'text-anchor')) changedLayoutInputs()
      if (row.leader !== undefined) {
        const start = geometry.paths.pointStart[row.leader], count = geometry.paths.pointCount[row.leader]
        if (geometry.paths.owner[row.leader] !== row.owner || start === undefined || count === undefined) changedLayoutInputs()
        for (let at = start; at < start + count; at++) if (geometry.points.active[at] !== 1 || geometry.points.owner[at] !== row.owner || geometry.points.role[at] !== 'route') changedLayoutInputs()
      }
      seen.add(row.sourceIndex)
    }
  }
  const noteView = (): RouteNoteInputs => {
    const expected = generation
    return generationView({ geometry: readonlyGeometry, identities: placement.identities.entries, authored: authoredNotes, notes: storage.notes, verify() { currentGeneration(expected); verifyNotes() } })
  }
  let noteInputs = noteView()
  const captureFinalInputs = (lane: RouteLaneInputs): RouteFinalInputs => {
    const guards: Array<() => void> = [retainDataFields(graph, ['nodes', 'edges', 'subgraphs'])]
    const unknown = (): never => { throw new TypeError('Complete final layout facts are unavailable or changed') }
    const array = (values: unknown, methods: readonly ('forEach' | 'filter')[] = []): readonly unknown[] => {
      if (!Array.isArray(values)) return unknown()
      const keys: PropertyKey[] = [...Reflect.ownKeys(values), Symbol.iterator, ...methods, ...(methods.includes('filter') ? ['constructor'] : [])]
      if (resolveDataField(values, Symbol.iterator).value !== Array.prototype[Symbol.iterator]) return unknown()
      for (const method of methods) if (resolveDataField(values, method).value !== Array.prototype[method]) return unknown()
      if (methods.includes('filter') && resolveDataField(values, 'constructor').value !== Array) return unknown()
      const length = resolveDataField(values, 'length').value
      if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return unknown()
      for (let at = 0; at < length; at++) { keys.push(String(at)); resolveDataField(values, String(at)) }
      guards.push(retainDataFields(values, keys, true))
      return values
    }
    const content = (value: LabelContent | undefined): void => {
      if (value === undefined) return
      if (!value || typeof value !== 'object') return unknown()
      guards.push(retainDataFields(value, ['value', 'authored', 'prepared']))
      const text = resolveDataField(value, 'value').value, authored = resolveDataField(value, 'authored').value, prepared = resolveDataField(value, 'prepared').value
      if (typeof text !== 'string' || authored !== undefined && typeof authored !== 'string' || !prepared || typeof prepared !== 'object' || !isImmutableDisplayTextPart(prepared)) return unknown()
    }
    const block = (value: PixelTextBlock | undefined): void => {
      if (value === undefined) return
      if (!value || typeof value !== 'object' || !isImmutablePixelTextPart(value) || !isRetainedPixelText(value)) return unknown()
      const unit = Object.getOwnPropertyDescriptor(value, 'unit'), width = Object.getOwnPropertyDescriptor(value, 'width'), height = Object.getOwnPropertyDescriptor(value, 'height'), prepared = Object.getOwnPropertyDescriptor(value, 'prepared')
      if (!unit || !('value' in unit) || unit.value !== 'px' || !width || !('value' in width) || typeof width.value !== 'number' || !Number.isFinite(width.value) || !height || !('value' in height) || typeof height.value !== 'number' || !Number.isFinite(height.value) || !prepared || !('value' in prepared) || !prepared.value || typeof prepared.value !== 'object' || !isImmutableDisplayTextPart(prepared.value)) return unknown()
    }
    // Only built-in Map operations may read this parser-owned roster.
    // Verify identities/order as well as values; equal-size edits are not stable.
    const authoredNodes = resolveDataField(graph, 'nodes').value
    if (authoredNodes !== graphNodes || !(authoredNodes instanceof Map)) return unknown()
    const mapMethods = ['get', 'has', 'keys', 'entries', Symbol.iterator] as const
    for (const key of mapMethods) if (resolveDataField(authoredNodes, key).value !== Map.prototype[key]) return unknown()
    guards.push(retainDataFields(authoredNodes, mapMethods))
    const entries: Array<readonly [string, MermaidNode]> = Array.from(Map.prototype.entries.call(graphNodes))
    guards.push(() => {
      let at = 0
      for (const [key, value] of Map.prototype.entries.call(graphNodes)) {
        const original = entries[at++]
        if (!original || key !== original[0] || value !== original[1]) unknown()
      }
      if (at !== entries.length) unknown()
    })
    for (const [id, source] of entries) {
      if (typeof id !== 'string' || !source || typeof source !== 'object') return unknown()
      guards.push(retainDataFields(source, ['label', 'labelContent']))
      if (typeof source.label !== 'string') return unknown()
      content(source.labelContent)
    }
    const authoredEdges = resolveDataField(graph, 'edges').value
    if (authoredEdges !== graphEdges) return unknown()
    array(authoredEdges, ['forEach'])
    for (const source of graphEdges) {
      if (!source || typeof source !== 'object') return unknown()
      guards.push(retainDataFields(source, ['id', 'source', 'target', 'label', 'labelContent', 'style', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker']))
      if (typeof source.source !== 'string' || typeof source.target !== 'string' || source.id !== undefined && typeof source.id !== 'string' || source.label !== undefined && typeof source.label !== 'string') return unknown()
      content(source.labelContent)
    }
    const authoredGroups = new Map<string, MermaidSubgraph>(), visiting = new Set<MermaidSubgraph>()
    const visit = (values: readonly MermaidSubgraph[]): void => {
      array(values)
      for (const source of values) {
        if (!source || typeof source !== 'object' || visiting.has(source)) return unknown()
        visiting.add(source)
        guards.push(retainDataFields(source, ['id', 'label', 'labelContent', 'nodeIds', 'children']))
        if (typeof source.id !== 'string' || typeof source.label !== 'string') return unknown()
        content(source.labelContent)
        const members = array(source.nodeIds, ['filter'])
        for (const member of members) if (typeof member !== 'string') return unknown()
        authoredGroups.set(source.id, source); visit(source.children); visiting.delete(source)
      }
    }
    const sourceGroups = resolveDataField(graph, 'subgraphs').value
    if (!Array.isArray(sourceGroups)) return unknown()
    visit(graph.subgraphs)
    const finalNodes = Object.freeze(nodes.map((row, at): RouteFinalNode => {
      const source = row.source, sealed = lane.nodes[at]
      if (!sealed || sealed.owner !== row.owner || sealed.box !== row.box || Map.prototype.get.call(graphNodes, sealed.source.id) !== source) return unknown()
      guards.push(retainDataFields(source, ['id', 'label', 'labelContent', 'labelBlock']))
      if (typeof source.label !== 'string') return unknown()
      content(source.labelContent); block(row.labelBlock)
      return Object.freeze({ owner: sealed.owner, box: sealed.box, source: Object.freeze({ ...sealed.source, label: source.label, ...(source.labelContent ? { labelContent: source.labelContent } : {}) }),
        ...(row.labelBlock !== undefined ? { labelBlock: row.labelBlock } : {}), ...(sealed.inlineStyle ? { inlineStyle: sealed.inlineStyle } : {}),
      })
    }))
    const finalGroups = Object.freeze(groups.map((row, at): RouteFinalGroup => {
      const source = row.source, sealed = lane.groups[at]
      if (!sealed || sealed.owner !== row.owner || sealed.box !== row.box || authoredGroups.get(sealed.id) !== source) return unknown()
      guards.push(retainDataFields(source, ['id', 'label', 'labelContent']))
      if (typeof source.label !== 'string') return unknown()
      content(source.labelContent); block(row.labelBlock)
      return Object.freeze({ ...sealed, label: source.label, ...(source.labelContent ? { labelContent: source.labelContent } : {}) })
    }))
    for (const row of edges) block(row.labelBlock)
    const finalStyleKeys = ['nodeTextTransform', 'groupTextTransform', 'groupHeaderFontSize', 'groupLabelPaddingX'] as const
    guards.push(retainDataFields(setupStyle, finalStyleKeys))
    for (const key of ['nodeTextTransform', 'groupTextTransform'] as const) {
      const value = resolveDataField(setupStyle, key).value
      if (value !== undefined && value !== 'uppercase' && value !== 'lowercase' && value !== 'capitalize') return unknown()
    }
    for (const key of ['groupHeaderFontSize', 'groupLabelPaddingX'] as const) { const value = resolveDataField(setupStyle, key).value; if (typeof value !== 'number' || !Number.isFinite(value)) return unknown() }
    const verify = () => { lane.verify(); verifyNotes(); for (const keep of guards) keep() }
    verify()
    return Object.freeze({ ...lane, nodes: finalNodes, groups: finalGroups, style: setupStyle, authored: graph, notes: noteInputs, verify })
  }
  layoutReaders.set(storage, { layout: readLayout, notes() { verifyNotes(); return noteInputs }, final() {
    if (!sealedFinal) throw finalError ?? new TypeError('Complete final route facts are not sealed')
    sealedFinal.verify(); return sealedFinal
  }, drawing() {
    readLayout(); verifyNotes()
    const expected = generation, nodeRows = roster(nodes), groupRows = roster(groups), edgeRows = roster(edges), noteRows = roster(notes)
    const verify = () => { currentGeneration(expected); readLayout(); verifyNotes() }
    return Object.freeze<RouteDrawingInputs>({ geometry, identities: placement.identities, nodes: nodeRows, groups: groupRows, edges: edgeRows, notes: noteRows,
      point(at) { currentGeneration(expected); return point(at) }, verify,
      transferConstruction(at, target) {
        verify()
        const row = edges[at]
        if (!row || edgeRows[at] !== row || !bundleTokens[at]) throw new TypeError('Drawing construction requires its current route occurrence')
        if (hasConstructed(at)) transferConstructedBundleRoute(bundleTokens[at]!, target)
      },
      withJournal<T>(run: () => T): T {
        currentGeneration(expected)
        const frame = producer.checkpoint()
        try { const result = run(); producer.commit(frame); return result } catch (error) { producer.rollback(frame); throw error }
      },
    })
  } })
  // The internal contracted roster is consumed exactly once, after routing
  // and its canvas. Only handles/metadata survive the publication; geometry
  // remains in this slab, with removed route ranges explicitly retired.
  const publishJunctionExpansion = (): void => {
    if (!pendingJunction || junctionPublished || pendingJunction.contraction.graph !== graph) throw new TypeError('No pending genuine junction publication')
    if (frames.length) throw new TypeError('Junction publication cannot cross a route checkpoint')
    readRouteLaneInputs(storage).verify(); keepPublicNotes(); verifyJunctionSource?.()
    const { authored, contraction, owners } = pendingJunction
    if (owners.length !== authored.edges.length) throw new TypeError('Junction publication requires every authored occurrence owner')
    for (const [at, source] of authored.edges.entries()) {
      const identity = placement.identities.entries[owners[at]!]
      const from = placement.identities.find(source.source, 'group') ?? placement.identities.find(source.source, 'node')
      const to = placement.identities.find(source.target, 'group') ?? placement.identities.find(source.target, 'node')
      if (!identity || identity.role !== 'edge' || identity.from !== from || identity.to !== to) throw new TypeError('Junction authored endpoint ownership changed')
    }
    const frame = producer.checkpoint(), before = {
      graph, graphNodes, graphEdges, verifyGraph, nodes, groups, edges, bundleTokens, bundleMembers,
      layoutNodes, layoutEdges, nodeGuards, edgeGuards, generation, inputs, noteInputs, verifyStorage,
      sealedLanes, laneSealed, laneError, sealedFinal, finalError, bends, straight, publishedProducer, sourceRoster,
    }
    let closed = false
    remember(() => {
      graph = before.graph; graphNodes = before.graphNodes; graphEdges = before.graphEdges; verifyGraph = before.verifyGraph
      nodes = before.nodes; groups = before.groups; edges = before.edges; bundleTokens = before.bundleTokens; bundleMembers = before.bundleMembers
      layoutNodes = before.layoutNodes; layoutEdges = before.layoutEdges; nodeGuards = before.nodeGuards; edgeGuards = before.edgeGuards
      generation = before.generation; inputs = before.inputs; noteInputs = before.noteInputs; verifyStorage = before.verifyStorage
      sealedLanes = before.sealedLanes; laneSealed = before.laneSealed; laneError = before.laneError; sealedFinal = before.sealedFinal; finalError = before.finalError
      bends = before.bends; straight = before.straight; publishedProducer = before.publishedProducer; sourceRoster = before.sourceRoster
      storage.graph = graph
      // Restore the original public roster identities, not new proxies.
      storage.nodes = publicBefore.nodes; storage.groups = publicBefore.groups; storage.edges = publicBefore.edges
    })
    const publicBefore = { nodes: storage.nodes, groups: storage.groups, edges: storage.edges }
    try {
      const junctions = new Set(contraction.blocks.map(block => block.junction)), originalGroups = new Map<string, MermaidSubgraph>()
      const visit = (values: readonly MermaidSubgraph[]): void => { for (const group of values) { originalGroups.set(group.id, group); visit(group.children) } }
      visit(authored.subgraphs)
      const oldTokens = new Map(before.edges.map((edge, at) => [edge, before.bundleTokens[at]!])), tokens = new Map<RouteEdge, { token: object; ownData?: RoutePresentationOwnData; createdRow?: RouteEdge; createdPresentation?: RouteEdge['presentation'] }>()
      const memberRows = new Set(before.edges.filter((_, at) => before.bundleMembers.has(at))), fans: Array<readonly RouteEdge[]> = []
      const expanded = expandJunctionRoutes<RouteEdge>(contraction, {
        edges: before.edges, index: edge => edge.presentation.edgeIndex, points: edge => pathPoints(edge.path), claim: edge => edge.presentation.routeCertificate,
        kept(edge, at) {
          const token = oldTokens.get(edge)!, witness = constructedGeometryBeforeRewrite(token, edge.presentation, pathPoints(edge.path))
          let literal!: RouteEdge['presentation'], value!: RouteEdge
          const presentation = Object.freeze(literal = { ...edge.presentation, ...graphEdgePresentation(authored, at), ...(edge.presentation.routeCertificate ? { routeCertificate: { ...edge.presentation.routeCertificate, edgeIndex: at } } : {}) })
          const owner = owners[at]!, identity = placement.identities.entries[owner]!
          if (owner !== edge.owner || geometry.paths.owner[edge.path] !== owner) throw new TypeError('Kept junction route changed its actual owner')
          const row = Object.freeze(value = { ...edge, owner, from: identity.from!, to: identity.to!, sourceIndex: at, presentation })
          tokens.set(row, { token, ownData: row === value && presentation === literal ? createdPresentationOwnData(literal) : undefined })
          if (memberRows.has(edge)) memberRows.add(row)
          const undo = checkpointConstructedGeometry(token); remember(undo)
          reindexConstructedGeometryRoute(token, presentation, witness)
          return row
        },
        joined(at, points) {
          const owner = owners[at]!, identity = placement.identities.entries[owner]!, path = writePath(owner, points)
          publishSourcePath(path, points)
          const route = contraction.routes[at]!
          if (typeof route === 'number') throw new TypeError('Joined route requires its actual two source occurrences')
          const collector = before.edges.find(edge => edge.sourceIndex === route[0]), distributor = before.edges.find(edge => edge.sourceIndex === route[1])
          const row: RouteEdge = { sourceIndex: at, labelPositionPresent: false, owner, from: identity.from!, to: identity.to!, path,
            presentation: graphEdgePresentation(authored, at), segments: Object.freeze([...(collector?.segments ?? []), ...(distributor?.segments ?? [])]) }
          tokens.set(row, { token: Object.freeze({}), createdRow: row, createdPresentation: row.presentation })
          return row
        },
        setClaim(edge, certificate) {
          edge.presentation.routeCertificate = certificate; Object.freeze(edge.presentation); Object.freeze(edge)
          const created = tokens.get(edge)!
          if (created.createdRow === edge && created.createdPresentation === edge.presentation) created.ownData = createdPresentationOwnData(edge.presentation)
        },
        source: edge => edge.presentation.source,
        retain(values) { for (const fan of values) if (fan.length >= 2) fans.push(fan) },
      })
      const keptPaths = new Set(expanded.map(edge => edge.path))
      for (const edge of before.edges) if (!keptPaths.has(edge.path)) geometry.replacePathPoints(edge.path, edge.owner, [])
      graph = authored; graphNodes = authored.nodes; graphEdges = authored.edges; verifyGraph = retainDataFields(graph, ['nodes', 'edges'])
      nodes = before.nodes.filter(row => !junctions.has(row.source.id))
      groups = before.groups.map(row => { const source = originalGroups.get(row.source.id); if (!source) throw new TypeError('Expanded group has no authored source'); return Object.freeze({ ...row, source }) })
      edges = expanded
      sourceRoster = Object.freeze(edges.map((_, at) => at))
      bundleTokens = expanded.map(row => tokens.get(row)!.token); bundleMembers = new Set(expanded.flatMap((row, at) => memberRows.has(row) ? [at] : []))
      bends = 0; straight = 0
      for (const [at, edge] of edges.entries()) { addContributions(edge.presentation.style !== 'invisible', geometry.paths.pointCount[edge.path]!, 1); if (bundleJustifiesBends(at) && edge.presentation.style !== 'invisible') bends -= routePointBends(geometry.paths.pointCount[edge.path]!) }
      const indices = new Map(edges.map((edge, at) => [edge, at]))
      for (const fan of fans) retainBundles(fan.map(row => indices.get(row)!))
      generation = Object.freeze({})
      layoutNodes = []; layoutEdges = []; nodeGuards = []; edgeGuards = []
      for (const row of nodes) captureNode(row)
      for (const row of edges) captureEdge(row, tokens.get(row)?.ownData)
      storage.graph = graph; storage.nodes = roster(nodes); storage.groups = roster(groups); storage.edges = roster(edges)
      inputs = layoutView(); noteInputs = noteView()
      verifyStorage = retainDataFields(storage, ['geometry', 'index', 'placement', 'topology', 'graph', 'setup', 'nodes', 'groups', 'groupRoots', 'edges', 'portPoints'])
      laneSealed = false; sealedLanes = undefined; laneError = undefined; sealedFinal = undefined; finalError = undefined
      producerSeal()
      readRouteLaneInputs(storage).verify(); keepPublicNotes(); verifyJunctionSource?.()
      publishedProducer = generationProducer()
      observeRouteStage('expandJunctionLayout', storage)
      producer.commit(frame); junctionPublished = true; closed = true
    } finally { if (!closed) producer.rollback(frame) }
  }
  const producerSeal = storage.sealLaneInputs, retainBundles = storage.retainBundles
  const producer: RouteProducerAccess = Object.freeze({ publishJunctionExpansion, setRoute: storage.setRoute, setLabel: storage.setLabel, setRouteCertificate: storage.setRouteCertificate, clearRouteCertificate: storage.clearRouteCertificate,
    bundleBeforeRewrite: storage.bundleBeforeRewrite, retainBundleAfterRewrite: storage.retainBundleAfterRewrite,
    beginSourceValueCopy: storage.beginSourceValueCopy, captureSourceAnchorDecisions: storage.captureSourceAnchorDecisions,
    checkpoint: storage.checkpoint, commit: storage.commit, rollback: storage.rollback,
    withPointCopy<T>(run: () => T, stage?: () => void): T {
      const input = readRouteLaneInputs(storage), witnesses = edges.map((_, at) => producer.bundleBeforeRewrite(at))
      const frame = producer.checkpoint(), previous = sourceRoster
      const synchronous = <Value>(callback: () => Value): Value => {
        const value = callback()
        if (value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function') {
          void Promise.resolve(value).catch(() => {})
          throw new TypeError('Private route copies must be synchronous')
        }
        return value
      }
      try {
        if (stage) synchronous(stage)
        input.verify()
        sourceRoster = Object.freeze(edges.map((_, at) => at))
        // This is the source's metadata spread, not another geometry model.
        // Points are copied below through their genuine reference decisions;
        // label values/absence and prepared blocks keep their original refs.
        for (const [at, edge] of edges.entries()) {
          edgeGuards[at]!.copyPresentation(edge)
        }
        producer.beginSourceValueCopy().publish(() => true, () => false)
        for (const [at, witness] of witnesses.entries()) producer.retainBundleAfterRewrite(at, witness)
        input.verify()
        return synchronous(run)
      } finally {
        try {
          // A failed producer may leave its private recovery frame open. Only
          // unwind children of this scope; the caller's earlier writes stay.
          while (frames.at(-1) !== frame && frames.includes(frame)) producer.rollback(frames.at(-1)!)
          if (frames.at(-1) === frame) producer.rollback(frame)
        } finally { sourceRoster = previous }
      }
    },
  })
  const generationProducer = (): RouteProducerAccess => {
    const expected = generation, check = () => currentGeneration(expected)
    return Object.freeze<RouteProducerAccess>({
      publishJunctionExpansion() { check(); producer.publishJunctionExpansion() },
      setRoute(at, values) { check(); producer.setRoute(at, values) },
      setLabel(at, value) { check(); producer.setLabel(at, value) },
      setRouteCertificate(at, value) { check(); producer.setRouteCertificate(at, value) },
      clearRouteCertificate(at) { check(); producer.clearRouteCertificate(at) },
      bundleBeforeRewrite(at) { check(); return producer.bundleBeforeRewrite(at) },
      retainBundleAfterRewrite(at, value) { check(); producer.retainBundleAfterRewrite(at, value) },
      beginSourceValueCopy() { check(); const value = producer.beginSourceValueCopy(); return { publish(points, labels) { check(); value.publish(points, labels) } } },
      captureSourceAnchorDecisions() { check(); const value = producer.captureSourceAnchorDecisions(); return () => { check(); value() } },
      withPointCopy<T>(run: () => T, stage?: () => void): T { check(); return producer.withPointCopy(run, stage) },
      checkpoint() { check(); return producer.checkpoint() },
      commit(frame) { check(); producer.commit(frame) },
      rollback(frame) { check(); producer.rollback(frame) },
    })
  }
  let publishedProducer = generationProducer()
  laneReaders.set(storage, {
    read() {
      if (!sealedLanes) throw laneError ?? new TypeError('Complete route lane facts are not sealed')
      sealedLanes.verify(); return sealedLanes
    },
    get producer() { return publishedProducer },
  })
  return storage
}
export type RouteStorage = ReturnType<typeof createRouteStorage>

/** Fresh drawing-only columns from a live original cache operation. This is
 * neither placement nor RouteStorage: it has no route/final/lane reader. */
export function restoreCachedRouteDrawing(operation: object, request: ResolvedRenderRequest) {
  const program = readCachedFinalGraphProgram(operation, request), fields = finalGraphProgramFields(program)
  const required = (at: number, key: string): number => { const value = fields.reference(at, key); if (value === undefined) throw new TypeError(`Final source field ${key} is unavailable`); return value }
  const result = required(fields.root, 'result'), graph = required(result, 'positioned'), projection = required(fields.root, 'projection')
  const identities = createIdentityTable(request.source.originalText), geometry = createGeometrySlab('raw-pixel', identities)
  const owner = Object.freeze({}), roots: number[] = [], groups: RouteDrawingInputs['groups'][number][] = [], nodes: RouteDrawingInputs['nodes'][number][] = [], edges: RouteDrawingInputs['edges'][number][] = [], notes: RouteDrawingInputs['notes'][number][] = []
  const rootsField = required(graph, 'groups'), nodeFields = fields.list(required(graph, 'nodes')), edgeFields = fields.list(required(graph, 'edges'))
  const projectedNodes = fields.list(required(projection, 'nodes')), nodeParents = new Map(projectedNodes.map(at => [fields.string(at, 'id'), fields.scalar(at, 'parentId')]))
  const groupIds = new Map<string, number>(), nodeIds = new Map<string, number>()
  const frame = (at: number, semanticOwner: number, role: 'node' | 'group' | 'region') => geometry.appendBox({ owner: semanticOwner, role, ...rectangleFromSize(fields.number(at, 'x'), fields.number(at, 'y'), fields.number(at, 'width'), fields.number(at, 'height')) })
  const block = (at: number, key: string, optional = false): PixelTextBlock | undefined => {
    const value = fields.value(at, key) as PixelTextBlock
    if (value === undefined && optional) return undefined
    if (!isRetainedPixelText(value) || !isImmutablePixelTextPart(value)) throw new TypeError('Final source requires its genuine immutable preparation')
    return value
  }
  const selected = (at: number, keys: readonly string[]) => Object.freeze(Object.fromEntries(keys.filter(key => fields.field(at, key) !== undefined).map(key => [key, fields.value(at, key)])))
  const addGroup = (at: number, parent?: number): number => {
    const id = fields.string(at, 'id'), semanticOwner = identities.intern({ id, role: 'group', ...(parent !== undefined ? { parent } : {}) }), reference = groups.length, children: number[] = []
    if (groupIds.has(id)) throw new TypeError('Final source has duplicate groups')
    groupIds.set(id, semanticOwner)
    const source = selected(at, ['id', 'label', 'labelContent', 'concurrencyRegion', 'headerMinHeight', 'titleOffset', 'poolLane', 'sideHeader']) as RouteDrawingInputs['groups'][number]['source']
    groups.push(Object.freeze({ owner: semanticOwner, box: frame(at, semanticOwner, 'group'), source, labelBlock: block(at, 'labelBlock')!, headerHeight: fields.number(at, 'headerHeight'), children,
      inlineStyle: fields.value(at, 'inlineStyle') as RouteGroup['inlineStyle'] }))
    for (const child of fields.list(required(at, 'children'))) children.push(addGroup(child, semanticOwner))
    Object.freeze(children); return reference
  }
  for (const at of fields.list(rootsField)) roots.push(addGroup(at))
  for (const at of nodeFields) {
    const id = fields.string(at, 'id'), parentId = nodeParents.get(id), parent = typeof parentId === 'string' ? groupIds.get(parentId) : undefined
    if (parentId !== undefined && parent === undefined || nodeIds.has(id)) throw new TypeError('Final node parent is unavailable')
    const classNames = fields.value(at, 'classNames') as readonly string[] | undefined
    const semanticOwner = identities.intern({ id, role: 'node', ...(parent !== undefined ? { parent } : {}), ...(classNames ? { classNames } : {}) })
    nodeIds.set(id, semanticOwner)
    nodes.push(Object.freeze({ owner: semanticOwner, box: frame(at, semanticOwner, 'node'), source: selected(at, ['id', 'label', 'labelContent', 'shape', 'semanticShape', 'borders', 'floatingNoteId', 'href', 'icon', 'image', 'imageFrame', 'iconForm']) as RouteDrawingInputs['nodes'][number]['source'],
      labelBlock: block(at, 'labelBlock')!, iconFallbackBlock: block(at, 'iconFallbackBlock', true), inlineStyle: fields.value(at, 'inlineStyle') as RouteNode['inlineStyle'], classNames }))
  }
  const path = (at: number, semanticOwner: number): number => {
    const points = fields.list(at), start = geometry.points.owner.length
    for (const point of points) geometry.appendPoint({ owner: semanticOwner, role: 'route', x: fields.number(point, 'x'), y: fields.number(point, 'y') })
    return geometry.appendPath({ owner: semanticOwner, pointStart: start, pointCount: points.length })
  }
  const constructions: object[] = []
  for (const at of edgeFields) {
    const source = fields.string(at, 'source'), target = fields.string(at, 'target'), from = groupIds.get(source) ?? nodeIds.get(source), to = groupIds.get(target) ?? nodeIds.get(target)
    if (from === undefined || to === undefined) throw new TypeError('Final edge endpoint is unavailable')
    const index = edges.length, semanticOwner = identities.intern({ id: `final-route:${index}`, role: 'edge', from, to })
    const presentation = selected(at, ['source', 'target', 'id', 'edgeIndex', 'label', 'labelContent', 'style', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker', 'curve', 'animate', 'animation', 'inlineStyle', 'classNames', 'routeCertificate']) as RouteEdge['presentation']
    const anchor = fields.reference(at, 'labelPosition'), label = anchor === undefined ? undefined : geometry.appendPoint({ owner: semanticOwner, role: 'text-anchor', x: fields.number(anchor, 'x'), y: fields.number(anchor, 'y') })
    edges.push(Object.freeze({ owner: semanticOwner, from, to, labelPositionPresent: fields.field(at, 'labelPosition') !== undefined, path: path(required(at, 'points'), semanticOwner), ...(label !== undefined ? { label } : {}), presentation, labelBlock: block(at, 'labelBlock', true) }))
    const token = Object.freeze({}); transferConstructedBundleRoute(program.witnesses[at]!, token); constructions.push(token)
  }
  const noteFields = fields.reference(graph, 'notes')
  for (const at of noteFields === undefined ? [] : fields.list(noteFields)) {
    const id = fields.string(at, 'id'), target = fields.string(at, 'target'), targetOwner = nodeIds.get(target) ?? groupIds.get(target), targetKind = nodeIds.has(target) ? 'node' : 'group'
    if (targetOwner === undefined) throw new TypeError('Final note target is unavailable')
    const noteOwner = identities.intern({ id, role: 'note' }), box = frame(at, noteOwner, 'region')
    const source = selected(at, ['id', 'target', 'side', 'text', 'textContent']) as RouteNote['source']
    notes.push(Object.freeze({ source, owner: noteOwner, targetOwner, targetKind, box, textBlock: block(at, 'textBlock')!, ...(fields.scalar(at, 'across') === true ? { across: true as const } : {}),
      textAnchor: geometry.appendPoint({ owner: noteOwner, role: 'text-anchor', x: geometry.boxes.x[box]! + geometry.boxes.width[box]! / 2, y: geometry.boxes.y[box]! + geometry.boxes.height[box]! / 2 }) }))
  }
  const box = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]! })
  for (const [at, note] of notes.entries()) {
    const target = note.targetKind === 'node' ? nodes.find(row => row.owner === note.targetOwner) : groups.find(row => row.owner === note.targetOwner)
    if (!target) throw new TypeError('Final note target frame is unavailable')
    const leader = drawnStateNoteLeader({ ...box(note.box), side: note.source.side, across: note.across }, box(target.box), visit => {
      for (const node of nodes) if (node.source.id !== note.source.target) visit(box(node.box))
      for (const group of groups) if (group.source.id !== note.source.target) visit(box(group.box))
      for (const other of notes) if (other !== note && other.source.id !== note.source.target) visit(box(other.box))
    })
    if (leader) { const start = geometry.points.owner.length; for (const point of leader) geometry.appendPoint({ owner: note.owner, role: 'route', ...point }); notes[at] = Object.freeze({ ...note, leader: geometry.appendPath({ owner: note.owner, pointStart: start, pointCount: leader.length }) }) }
  }
  const canvasOwner = identities.intern({ id: 'final-canvas', role: 'chrome' }), canvas = geometry.appendBox({ owner: canvasOwner, role: 'region', ...rectangleFromSize(0, 0, fields.number(graph, 'width'), fields.number(graph, 'height')) })
  let title: RouteTitle | undefined
  const titleField = fields.reference(graph, 'title')
  if (titleField !== undefined) {
    const titleOwner = identities.intern({ id: 'diagram-title', role: 'title' }), anchor = geometry.appendPoint({ owner: titleOwner, role: 'text-anchor', x: fields.number(titleField, 'x'), y: fields.number(titleField, 'y') })
    title = Object.freeze({ owner: titleOwner, anchor, canvas, text: fields.string(titleField, 'text'), block: block(titleField, 'block')! })
  }
  Object.freeze(nodes); Object.freeze(groups); Object.freeze(edges); Object.freeze(notes); Object.freeze(roots)
  // The entry authorizes construction, not the lifetime of the consumer.
  // Its private rows/metadata now belong to this fresh slab. Eviction or the
  // request callback ending does not invalidate already-written output.
  const verify = () => {
    for (const row of nodes) if (geometry.boxes.owner[row.box] !== row.owner || geometry.boxes.role[row.box] !== 'node' || identities.entries[row.owner]?.id !== row.source.id) throw new TypeError('Final node drawing association changed')
    for (const row of groups) if (geometry.boxes.owner[row.box] !== row.owner || geometry.boxes.role[row.box] !== 'group' || identities.entries[row.owner]?.id !== row.source.id) throw new TypeError('Final group drawing association changed')
    for (const row of edges) {
      if (geometry.paths.owner[row.path] !== row.owner || identities.entries[row.owner]?.from !== row.from || identities.entries[row.owner]?.to !== row.to) throw new TypeError('Final edge drawing association changed')
      const start = geometry.paths.pointStart[row.path]!, count = geometry.paths.pointCount[row.path]!
      for (let at = start; at < start + count; at++) if (geometry.points.owner[at] !== row.owner || geometry.points.role[at] !== 'route' || geometry.points.active[at] !== 1) throw new TypeError('Final route points changed ownership')
      if (row.label !== undefined && (geometry.points.owner[row.label] !== row.owner || geometry.points.role[row.label] !== 'text-anchor' || geometry.points.active[row.label] !== 1)) throw new TypeError('Final label changed ownership')
    }
    for (const row of notes) if (geometry.boxes.owner[row.box] !== row.owner || geometry.boxes.role[row.box] !== 'region') throw new TypeError('Final note drawing association changed')
  }
  const drawing: RouteDrawingInputs = Object.freeze<RouteDrawingInputs>({ geometry, identities, nodes, groups, edges, notes,
    point(at) { return { x: geometry.points.x[at]!, y: geometry.points.y[at]! } }, verify,
    transferConstruction(at, target) {
      verify(); const edge = edges[at]
      if (!edge || !constructions[at]) throw new TypeError('Final drawing construction requires its route occurrence')
      const start = geometry.paths.pointStart[edge.path]!, count = geometry.paths.pointCount[edge.path]!
      if (hasConstructedGeometryRoute(constructions[at]!, edge.presentation, Array.from({ length: count }, (_, index) => drawing.point(start + index)))) transferConstructedBundleRoute(constructions[at]!, target)
    },
    withJournal<T>(run: () => T): T { verify(); const checkpoint = geometry.checkpoint(); try { const result = run(); geometry.commit(checkpoint); return result } catch (error) { geometry.rollback(checkpoint); throw error } },
  })
  layoutReaders.set(owner, { drawing() { verify(); return drawing } })
  return Object.freeze({ owner, canvas, title, groupRoots: roots, hasConstructed(at: number) {
    verify(); const edge = edges[at]; if (!edge) return false
    const start = geometry.paths.pointStart[edge.path]!, count = geometry.paths.pointCount[edge.path]!
    return hasConstructedGeometryRoute(constructions[at]!, edge.presentation, Array.from({ length: count }, (_, index) => drawing.point(start + index)))
  } })
}
