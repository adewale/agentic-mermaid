import { tryParseCssColor } from '../shared/color-math.ts'
import type { ConnectorMark, Geometry, MarkPaint, SceneDoc, SceneNode, SceneOwner, SceneRole, SceneTransform, ShapeMark, TextMark } from './ir.ts'
import { connectorInlineLabelVisualBounds, geometryBounds, nodePaintBounds, shapePaintBounds, transformedBounds, connectorStrokeHasJoins, connectorMarkerPaintRegions, unmeasuredTextLine, type ConnectorMarkerPaintRegion, type TypedPathSegment } from './bounds.ts'
import { composeMatrices, IDENTITY_MATRIX, transformMatrix, transformPoint, type AffineMatrix } from './transforms.ts'
import { sceneNodeSerialization } from './serialization.ts'
import { assertInertGroup } from './group-emission.ts'
import type { Point2D } from '../shared/transformed-bounds.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import type { PaintPathRingSegments } from './paint-certification.ts'
import type { SketchPaintEvidence, SketchPaintLeaf } from './sketch-evidence.ts'
import { conditionalPaint } from './paint-viewport.ts'
import { hasDomSvgIdentityRole, inlineLabelDataId } from './identity.ts'

export interface ScenePaintPrimitive {
  readonly key: string
  readonly id: string
  /** The data-id the written SVG names this primitive by, when that is not
   * `id`: an authored edge's own id, say. Findings report it. */
  readonly name?: string
  readonly role: SceneRole
  readonly kind: SceneNode['kind']
  readonly owner: SceneOwner
  readonly ancestors: readonly SceneOwner[]
  readonly order: number
  readonly coverage: 'measured' | 'unmeasured' | 'non-painting'
  readonly bounds?: Rectangle
  readonly reason?: string
  readonly visibility?: 'conditional'
  /** Opacity the enclosing groups composite this primitive with, when below 1. */
  readonly groupOpacity?: number
  readonly text?: {
    readonly source: string
    readonly displayed: string
    readonly measurement: 'prepared' | 'fallback' | 'unavailable'
    readonly fontFamily?: string
  }
}

/** `name` for a primitive whose written data-id differs from its mark id:
 * the writers put its identity's id there when that role carries one. */
export function writtenName(node: { readonly id: string; readonly identity?: { readonly id: string; readonly role: SceneRole } }): { readonly name?: string } {
  return node.identity && node.identity.id !== node.id && hasDomSvgIdentityRole(node.identity.role) ? { name: node.identity.id } : UNNAMED
}
const UNNAMED: { readonly name?: string } = Object.freeze({})

/** The name a finding gives each primitive id: the data-id the written SVG
 * names it by, when that names it alone. Where the SVG gives two primitives
 * one data-id, both keep their mark ids, which tell them apart. */
export function paintFindingNames(inspection: Pick<ScenePaintGeometryInspection, 'primitives'>): (id: string) => string {
  let names: Map<string, string> | undefined
  return id => {
    if (!names) {
      const holders = new Map<string, Set<string>>()
      for (const { id, name } of inspection.primitives) {
        const shown = name ?? id, ids = holders.get(shown)
        if (ids) ids.add(id)
        else holders.set(shown, new Set([id]))
      }
      names = new Map()
      for (const { id, name } of inspection.primitives) if (name !== undefined && holders.get(name)!.size === 1) names.set(id, name)
    }
    return names.get(id) ?? id
  }
}

export interface ScenePaintInspection {
  readonly version: 1
  readonly family: string
  readonly bounds: { readonly width: number; readonly height: number }
  readonly primitives: readonly ScenePaintPrimitive[]
  readonly coverage: {
    readonly measured: number
    readonly unmeasured: number
    readonly nonPainting: number
    readonly preparedText: number
    readonly fallbackText: number
  }
}

/** Geometry needed for mandatory paint safety, without the retained text
 * read-back strings used only by inspection consumers. */
export type ScenePaintGeometry = Omit<ScenePaintPrimitive, 'text'> & {
  readonly text?: Pick<NonNullable<ScenePaintPrimitive['text']>, 'measurement'>
}
export type ScenePaintGeometryInspection = Omit<ScenePaintInspection, 'primitives'> & {
  readonly primitives: readonly ScenePaintGeometry[]
}

/** Only fields consumed by final paint certification, never a retained Scene tree. */
export type DirectConnectorPaintSource = Pick<ConnectorMark, 'kind' | 'lineStyle' | 'endpoints' | 'route' | 'stroke' | 'markers' | 'transform'>
export type DirectPaintSource = Pick<ShapeMark, 'kind' | 'geometry' | 'paint' | 'childPaints' | 'transform' | 'overlapGroup'>
  | DirectConnectorPaintSource | Pick<TextMark, 'kind' | 'paint'> | { readonly kind: 'document' }
/** Geometry access for the existing full paint predicates. These handles
 * retain source operations, not another coordinate model. Scalar methods read
 * the actual authority; points are borrowed or algorithm-local working data. */
export type PaintPathRead = Readonly<{ kind: 'legacy'; d: string }> | Readonly<{
  kind: 'owned'
  signature: string
  moveCount: number
  bounds(): Rectangle | undefined
  segments(visit: (segment: TypedPathSegment) => boolean, work: () => boolean): boolean
  subpaths(visit: (start: Point2D, joined: boolean, segments: PaintPathRingSegments) => boolean, work: () => boolean): boolean
}>
interface PaintGeometryCommon {
  bounds(): Rectangle | undefined
  outline(): readonly (number | string | undefined)[]
  paintedBounds(paint: MarkPaint, transform?: SceneTransform): Rectangle | undefined
}
export type PaintGeometryRead = PaintGeometryCommon & (
  | Readonly<{ kind: 'rect'; x(): number; y(): number; width(): number; height(): number; rx(): number | undefined; ry(): number | undefined }>
  | Readonly<{ kind: 'circle'; cx(): number; cy(): number; r(): number }>
  | Readonly<{ kind: 'ellipse'; cx(): number; cy(): number; rx(): number; ry(): number }>
  | Readonly<{ kind: 'line'; x1(): number; y1(): number; x2(): number; y2(): number }>
  | Readonly<{ kind: 'polygon'; points(): readonly Point2D[] }>
  | Readonly<{ kind: 'polyline'; points(): readonly Point2D[] }>
  | Readonly<{ kind: 'path'; path(): PaintPathRead }>
  | Readonly<{ kind: 'compound'; children: readonly PaintGeometryRead[] }>
)
export type ShapePaintRead = Omit<Extract<DirectPaintSource, { kind: 'shape' }>, 'geometry'> & {
  readonly geometry: PaintGeometryRead
  /** Each piece's painted envelope in world coordinates, which a written
   * drawing records once from the numbers it wrote; the checker reads these
   * rather than deriving them again. */
  readonly pieceEnvelopes?: readonly (Rectangle | undefined)[]
}
export type PaintConnectorGeometryRead = Extract<PaintGeometryRead, { kind: 'line' | 'polyline' | 'path' }>
export type ConnectorPaintRead = Omit<DirectConnectorPaintSource, 'route'> & {
  readonly route: Pick<DirectConnectorPaintSource['route'], 'closed'> & { readonly geometry: PaintConnectorGeometryRead }
  hasJoins(): boolean
  /** A written drawing returns the regions it recorded, already placed in
   * world coordinates, and ignores `parent`. */
  markerRegions(parent?: SceneTransform): readonly ConnectorMarkerPaintRegion[]
}
export type DirectPaintReadSource = ShapePaintRead | ConnectorPaintRead | Exclude<DirectPaintSource, { kind: 'shape' | 'connector' }>

function geometryRead(geometry: ConnectorMark['route']['geometry']): PaintConnectorGeometryRead
function geometryRead(geometry: Geometry): PaintGeometryRead
function geometryRead(geometry: Geometry): PaintGeometryRead {
  const common: PaintGeometryCommon = {
    bounds: () => geometryBounds(geometry),
    outline: () => {
      switch (geometry.kind) {
        case 'rect': return ['rect', geometry.x, geometry.y, geometry.width, geometry.height, geometry.rx, geometry.ry]
        case 'circle': return ['circle', geometry.cx, geometry.cy, geometry.r]
        case 'ellipse': return ['ellipse', geometry.cx, geometry.cy, geometry.rx, geometry.ry]
        case 'line': return ['line', geometry.x1, geometry.y1, geometry.x2, geometry.y2]
        case 'path': return ['path', geometry.d]
        default: return [geometry.kind, JSON.stringify(geometry)]
      }
    },
    paintedBounds: (paint, transform) => shapePaintBounds(geometry, paint, undefined, undefined, transform),
  }
  switch (geometry.kind) {
    case 'rect': return { ...common, kind: 'rect', x: () => geometry.x, y: () => geometry.y, width: () => geometry.width, height: () => geometry.height, rx: () => geometry.rx, ry: () => geometry.ry }
    case 'circle': return { ...common, kind: 'circle', cx: () => geometry.cx, cy: () => geometry.cy, r: () => geometry.r }
    case 'ellipse': return { ...common, kind: 'ellipse', cx: () => geometry.cx, cy: () => geometry.cy, rx: () => geometry.rx, ry: () => geometry.ry }
    case 'line': return { ...common, kind: 'line', x1: () => geometry.x1, y1: () => geometry.y1, x2: () => geometry.x2, y2: () => geometry.y2 }
    case 'polygon': return { ...common, kind: 'polygon', points: () => geometry.points }
    case 'polyline': return { ...common, kind: 'polyline', points: () => geometry.points }
    case 'path': return { ...common, kind: 'path', path: (): PaintPathRead => ({ kind: 'legacy', d: geometry.d }) }
    case 'compound': return { ...common, kind: 'compound', children: geometry.children.map(geometryRead) }
  }
}
/** Preserve the existing connector controller behind explicit reads. The
 * legacy adapter borrows its actual route; a written operation binding supplies
 * corresponding source-owned scalar/command and marker-placement reads. */
export function connectorPaintRead(source: DirectConnectorPaintSource): ConnectorPaintRead {
  return { kind: 'connector', lineStyle: source.lineStyle, endpoints: source.endpoints,
    route: { geometry: geometryRead(source.route.geometry), closed: source.route.closed },
    stroke: source.stroke, markers: source.markers, ...(source.transform ? { transform: source.transform } : {}),
    hasJoins: () => connectorStrokeHasJoins(source.route),
    markerRegions: (parent?: SceneTransform) => connectorMarkerPaintRegions(source, parent),
  }
}
// Source and world transform have exactly the lifetime of this occurrence.
// Direct inspection retains only the reduced paint fields, never a Scene node.
interface PrimitiveEvidence {
  readonly direct?: DirectPaintSource
  reads?: DirectPaintReadSource
  readonly node?: Exclude<SceneNode, { kind: 'group' }>
  readonly matrix: AffineMatrix
  readonly untransformed: boolean
}
const evidence = new WeakMap<ScenePaintGeometry, PrimitiveEvidence>()
/** Same written text occurrence and owner, with the occupied band formed
 * from the emitted cursor instead of the prepared source placement. */
export function withWrittenTextBounds(primitive: ScenePaintGeometry, bounds: Rectangle, own: Rectangle | undefined): ScenePaintGeometry {
  const binding = evidence.get(primitive)!
  const written = { ...primitive, bounds }
  evidence.set(written, binding)
  if (own) retainTurnedPaintOutline(written, binding.matrix, own)
  return written
}

export function paintPrimitiveSource(primitive: ScenePaintGeometry): DirectPaintSource | undefined {
  const entry = evidence.get(primitive)
  return entry?.direct ?? entry?.node
}

/** Compatibility source reader. Direct slab bindings supply their own original
 * operation handles through the same private occurrence evidence entry. */
export function paintPrimitiveReadSource(primitive: ScenePaintGeometry): DirectPaintReadSource | undefined {
  const entry = evidence.get(primitive)
  if (!entry) return undefined
  if (entry.reads) return entry.reads
  const source = entry.direct ?? entry.node
  if (!source) return undefined
  entry.reads = source.kind === 'shape' ? { kind: 'shape', geometry: geometryRead(source.geometry), paint: source.paint, ...(source.childPaints ? { childPaints: source.childPaints } : {}), ...(source.transform ? { transform: source.transform } : {}), ...(source.overlapGroup !== undefined ? { overlapGroup: source.overlapGroup } : {}) } : source.kind === 'connector' ? connectorPaintRead(source) : source
  return entry.reads
}

const IDENTITY_PAINT_MATRIX: AffineMatrix = Object.freeze([1, 0, 0, 1, 0, 0])
export function scenePrimitiveMatrix(primitive: ScenePaintGeometry): AffineMatrix | undefined { return evidence.get(primitive)?.matrix }
const turnedOutlines = new WeakMap<ScenePaintGeometry, readonly Point2D[]>()
/** The exact convex outline of a turned (rotated or sheared) text or shape:
 * its own painted box, stroke included, carried by its world matrix. Its
 * `bounds` are that outline's axis-aligned box, which overfills it. Absent
 * for axis-aligned primitives, whose bounds are already that box. */
export function scenePrimitiveTurnedOutline(primitive: ScenePaintGeometry): readonly Point2D[] | undefined { return turnedOutlines.get(primitive) }
/** Absence of transforms, rather than cancellation of composed matrices. */
export function scenePrimitiveUntransformed(primitive: ScenePaintGeometry): boolean { return evidence.get(primitive)?.untransformed ?? false }

export function scenePrimitiveSource(primitive: ScenePaintGeometry): SceneNode | undefined {
  return evidence.get(primitive)?.node
}

function finite(box: Rectangle): boolean {
  return [box.x, box.right, box.y, box.bottom].every(Number.isFinite) && box.x <= box.right && box.y <= box.bottom
}

function absentPaint(value: string | undefined): boolean {
  return value === 'none' || value === 'transparent' || !!value && tryParseCssColor(value)?.[3] === 0
}

/** SVG clamps each group's numeric opacity before compositing. Dynamic CSS
 * stays unknown; treating it as the omitted default would invent opaque ink. */
export function sceneGroupOpacity(value: string | undefined): number {
  if (value === undefined) return 1
  const text = value.trim()
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return Number.NaN
  const opacity = Number(text)
  return Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : Number.NaN
}

export function multiplySceneOpacity(left: number, right: number): number {
  return left === 0 || right === 0 ? 0 : left * right
}
export function textPaints(hasText: boolean, paint: MarkPaint): boolean {
  return hasText && Number(paint.opacity ?? 1) !== 0 && (!absentPaint(paint.fill) || paint.stroke !== undefined && !absentPaint(paint.stroke) && Number.parseFloat(paint.strokeWidth ?? '1') !== 0)
}

/** The existing shape non-painting predicate over source paint fields. */
export function shapePaints(paint: MarkPaint): boolean {
  return !((paint.opacity !== undefined && Number(paint.opacity) === 0)
    || absentPaint(paint.fill) && (paint.stroke === undefined || absentPaint(paint.stroke)))
}

/** A representative paint for inspection display. Compound fill coverage and
 * opacity must be checked per emitted child; this is not their union proof. */
export function shapeSurfacePaint(node: Pick<ShapeMark, 'paint' | 'childPaints'>): MarkPaint {
  return node.childPaints?.find(paint => !absentPaint(paint.fill) && Number(paint.opacity ?? 1) !== 0) ?? node.paint
}

function nonPainting(node: SceneNode): boolean {
  if (node.kind === 'document') return node.element !== 'content' || node.nonPaint !== undefined || sceneNodeSerialization(node).trim() === ''
  if (node.kind === 'text') return !textPaints(hasDisplayedText(node.block, node.text), node.paint)
  if (node.kind === 'connector') return node.lineStyle === 'invisible'
  if (node.kind === 'shape') {
    if (node.conditionalPaint) return false
    return [node.paint, ...node.childPaints ?? []].every(paint => !shapePaints(paint))
  }
  return false
}

/** Inspect the actual lowered primitives, retaining paint order and ownership.
 * Bounds are conservative occupied regions, not a claim of pixel-exact ink.
 * Opaque content and missing geometry remain explicit missing evidence.
 */
export function inspectScenePrimitives(scene: SceneDoc): ScenePaintInspection {
  return inspectScene(scene, (text, block, includeFont) => ({
    source: block?.prepared.source ?? text,
    displayed: block ? block.lineBlocks.map(line => line.runs.map(run => run.text).join('')).join('\n') : text,
    ...(includeFont && block?.fontFamily ? { fontFamily: block.fontFamily } : {}),
  })) as ScenePaintInspection
}

export function inspectScenePaintGeometry(scene: SceneDoc): ScenePaintGeometryInspection {
  return inspectScene(scene)
}

function hasDisplayedText(block: Extract<SceneNode, { kind: 'text' }>['block'], text: string): boolean {
  return block ? block.lineBlocks.some(line => line.runs.some(run => run.text.trim() !== '')) : text.trim() !== ''
}

type TextDetails = (text: string, block: Extract<SceneNode, { kind: 'text' }>['block'], includeFont?: true) => Omit<NonNullable<ScenePaintPrimitive['text']>, 'measurement'>

/** A direct drawing supplies leaves and the inherited group context explicitly.
 * Leaves must already pass the drawing factory's bounded admission. No group
 * or SceneDoc is built or retained by this API. */
export interface DirectPaintEntry {
  readonly node: Exclude<SceneNode, { kind: 'group' }>
  readonly key?: string
  readonly parentMatrix?: AffineMatrix
  readonly ancestors?: readonly SceneOwner[]
  readonly owner?: SceneOwner
  readonly conditional?: boolean
  readonly groupOpacity?: number
}
/** `colors.font` names the document face, which text paint bounds enclose. */
export type PaintInspectionHeader = Pick<SceneDoc, 'family' | 'width' | 'height'> & { readonly colors?: Readonly<Partial<SceneDoc['colors']>> }

const emptyAncestors: readonly SceneOwner[] = Object.freeze([])

function ownerSnapshot(owner: SceneOwner): SceneOwner {
  return { id: owner.id, role: owner.role }
}

/** An occurrence owns one inert ancestry snapshot, shared by its leaves. */
export function directPaintAncestors(parent: readonly SceneOwner[] | undefined, owner: SceneOwner): readonly SceneOwner[] {
  const snapshot = ownerSnapshot(owner)
  return [...parent ?? emptyAncestors, snapshot]
}

export interface DirectPaintGroupRead {
  readonly matrix: AffineMatrix | undefined
  readonly opacity: number
  readonly conditional: boolean
}
/** Original bottom-up group reduction, including identity compositions. */
export function directPaintGroupContext(groups: readonly DirectPaintGroupRead[]) {
  let parentMatrix: AffineMatrix | undefined
  let groupOpacity = 1
  let conditional: true | undefined
  for (let depth = groups.length - 1; depth >= 0; depth--) {
    const group = groups[depth]!
    if (group.matrix !== undefined || parentMatrix !== undefined) {
      parentMatrix = composeMatrices(group.matrix ?? IDENTITY_MATRIX, parentMatrix ?? IDENTITY_MATRIX)
    }
    groupOpacity = multiplySceneOpacity(group.opacity, groupOpacity)
    if (group.conditional) conditional = true
  }
  return { parentMatrix, groupOpacity, conditional }
}
/** Preserve the source's transform Get sites as well as matrix association. */
export function directPaintOccurrenceMatrix(parent: AffineMatrix | undefined, transform: () => SceneTransform | undefined): AffineMatrix {
  return !parent && !transform() ? IDENTITY_PAINT_MATRIX : composeMatrices(parent ?? IDENTITY_MATRIX, transformMatrix(transform()))
}

/** Original parent decision, including an identity parent for own transforms. */
export function directPaintParentTransform(parent: AffineMatrix | undefined, transform: () => SceneTransform | undefined): SceneTransform | undefined {
  const [a, b, c, d, e, f] = parent ?? IDENTITY_MATRIX
  return parent || transform() ? { kind: 'matrix', a, b, c, d, e, f } : undefined
}

export function retainTurnedPaintOutline(primitive: ScenePaintGeometry, matrix: AffineMatrix, own: Rectangle | undefined): void {
  if (own && finite(own)) turnedOutlines.set(primitive, [{ x: own.x, y: own.y }, { x: own.right, y: own.y }, { x: own.right, y: own.bottom }, { x: own.x, y: own.bottom }].map(point => transformPoint(point, matrix)))
}

/** Feed direct occurrences directly without allocating intermediate entries. */
export function createOwnedDirectPaintRecorder(header: PaintInspectionHeader) {
  const recorder = createPaintRecorder(header, undefined, true)
  return {
    /** `conditional`: the leaf's group paints conditionally. `uncaptured`:
     * the leaf's capture failed; it is written all the same, and the
     * certificate does not check it. */
    leaf(node: DirectPaintEntry['node'], key: string, parentMatrix?: AffineMatrix, ancestors: readonly SceneOwner[] = emptyAncestors, conditional = false, groupOpacity = 1, owner?: SceneOwner, uncaptured = false) {
      recorder.leaf(node, key, parentMatrix, ancestors, conditional, groupOpacity, owner, undefined, uncaptured)
    },
    finish: recorder.finish,
    /** The primitives recorded so far, in order; a leaf may record more than one. */
    primitives: recorder.primitives,
  }
}

export function inspectDirectPaintGeometry(header: PaintInspectionHeader, entries: Iterable<DirectPaintEntry>): ScenePaintGeometryInspection {
  const recorder = createPaintRecorder(header, undefined, true)
  let index = 0
  for (const entry of entries) {
    const ancestors = entry.ancestors === undefined ? emptyAncestors : Array.from(entry.ancestors, ownerSnapshot)
    recorder.leaf(entry.node, entry.key ?? `native.${index}`, entry.parentMatrix, ancestors, entry.conditional ?? false, entry.groupOpacity ?? 1, entry.owner)
    index++
  }
  return recorder.finish()
}

function directPaintSource(node: Exclude<SceneNode, { kind: 'group' }>): DirectPaintSource {
  switch (node.kind) {
    case 'shape': return { kind: node.kind, geometry: node.geometry, paint: node.paint, ...(node.childPaints ? { childPaints: node.childPaints } : {}), ...(node.transform ? { transform: node.transform } : {}), ...(node.overlapGroup !== undefined ? { overlapGroup: node.overlapGroup } : {}) }
    case 'connector': return { kind: node.kind, lineStyle: node.lineStyle, endpoints: node.endpoints, route: node.route, stroke: node.stroke, markers: node.markers, ...(node.transform ? { transform: node.transform } : {}) }
    case 'text': return { kind: node.kind, paint: node.paint }
    case 'document': return { kind: node.kind }
  }
}

/** One occurrence collector for legacy leaves and actual written reads. */
export function createPaintOccurrenceRecorder(header: PaintInspectionHeader) {
  const primitives: ScenePaintGeometry[] = []
  const coverage = { measured: 0, unmeasured: 0, nonPainting: 0, preparedText: 0, fallbackText: 0 }
  const retain = (primitive: ScenePaintGeometry, binding: PrimitiveEvidence, text: () => 'prepared' | 'fallback' | undefined): ScenePaintGeometry => {
    evidence.set(primitive, binding)
    primitives.push(primitive)
    if (primitive.coverage === 'non-painting') coverage.nonPainting++
    else if (primitive.coverage === 'measured') coverage.measured++
    else coverage.unmeasured++
    const measurement = text()
    if (measurement === 'prepared') coverage.preparedText++
    else if (measurement === 'fallback') coverage.fallbackText++
    return primitive
  }
  return { primitives, retain, finish: (): ScenePaintGeometryInspection => ({ version: 1, family: header.family, bounds: { width: header.width, height: header.height }, primitives, coverage }) }
}

export interface UnmeasuredPaintText {
  readonly id: string
  readonly text: string
  readonly reason: string
}
const unmeasuredTexts = new WeakMap<ScenePaintGeometryInspection, readonly UnmeasuredPaintText[]>()
/** Painted text the writer draws without a fitted advance outside the
 * measured domain (unmeasuredTextLine), in paint order: its bounds are only
 * the class estimate, so a proof that reads them cannot pass. */
export function unmeasuredPaintText(inspection: ScenePaintGeometryInspection): readonly UnmeasuredPaintText[] {
  return unmeasuredTexts.get(inspection) ?? []
}
/** Record the unmeasured text a reader found outside this module's recorders
 * (Basalt's written-paint read), for withUnmeasuredText. */
export function retainUnmeasuredPaintText(inspection: ScenePaintGeometryInspection, texts: readonly UnmeasuredPaintText[]): void {
  if (texts.length) unmeasuredTexts.set(inspection, texts)
}

/** A leaf occurrence's paint bounds, as its primitive records them. */
function leafPaintBounds(node: Exclude<SceneNode, { kind: 'group' }>, parent: AffineMatrix | undefined, groupOpacity: number, documentFont: string | undefined) {
  const hidden = groupOpacity === 0 || nonPainting(node)
  const parentTransform = directPaintParentTransform(parent, () => node.transform)
  const bounds = hidden ? undefined : nodePaintBounds(node, parentTransform, documentFont)
  return { hidden, bounds, measured: !!bounds && finite(bounds) }
}

/** An inline connector label's paint bounds under its connector's matrix. */
function inlineLabelPaintBounds(label: ConnectorMark['labels'][number], matrix: AffineMatrix, groupOpacity: number) {
  const paint = { ...label.paint, ...(label.halo ? { stroke: label.halo.color ?? 'var(--bg)', strokeWidth: String(label.halo.width) } : {}) }
  const hidden = groupOpacity === 0 || !textPaints(hasDisplayedText(label.block, label.text), paint)
  const local = hidden ? undefined : connectorInlineLabelVisualBounds(label)
  const [la, lb, lc, ld, le, lf] = matrix
  const bounds = local && transformedBounds(local, { kind: 'matrix', a: la, b: lb, c: lc, d: ld, e: le, f: lf })
  return { hidden, bounds, measured: !!bounds && finite(bounds) }
}

/** The measured paint bounds a direct leaf occurrence's primitives would
 * record (the leaf's, then each inline label's), without recording them: the
 * envelope a drawing is written with, whether or not a certificate reads its
 * primitives. */
export function directLeafPaintEnvelope(header: PaintInspectionHeader, node: DirectPaintEntry['node'], parentMatrix: AffineMatrix | undefined, groupOpacity: number, extend: (bounds: Rectangle) => void): void {
  const leaf = leafPaintBounds(node, parentMatrix, groupOpacity, header.colors?.font)
  if (leaf.measured) extend(leaf.bounds!)
  if (node.kind !== 'connector') return
  const matrix = directPaintOccurrenceMatrix(parentMatrix, () => node.transform)
  for (const label of node.labels) {
    if (label.visual?.kind !== 'inline') continue
    const inline = inlineLabelPaintBounds(label, matrix, groupOpacity)
    if (inline.measured) extend(inline.bounds!)
  }
}

function createPaintRecorder(header: PaintInspectionHeader, retainText?: TextDetails, direct = false) {
  const documentFont = header.colors?.font
  const { primitives, retain, finish: finishOccurrences } = createPaintOccurrenceRecorder(header)
  const unmeasured: UnmeasuredPaintText[] = []
  const finish = (): ScenePaintGeometryInspection => {
    const inspection = finishOccurrences()
    if (unmeasured.length) unmeasuredTexts.set(inspection, unmeasured)
    return inspection
  }
  const leaf = (node: Exclude<SceneNode, { kind: 'group' }>, key: string, parent: AffineMatrix | undefined, ancestors: readonly SceneOwner[], conditional: boolean, groupOpacity: number, explicitOwner?: SceneOwner, untransformed = parent === undefined, uncaptured = false): ScenePaintGeometry => {
    const owner = explicitOwner ?? node.owner ?? ancestors.at(-1) ?? node.identity ?? { id: node.id, role: node.role }
    const source = direct ? directPaintSource(node) : undefined
    const { hidden, bounds, measured } = leafPaintBounds(node, parent, groupOpacity, documentFont)
    const matrix = directPaintOccurrenceMatrix(parent, () => node.transform)
    const status = hidden ? 'non-painting' : measured ? 'measured' : 'unmeasured'
    const primitive: ScenePaintGeometry = {
      key, id: node.id, ...writtenName(node), kind: node.kind, role: node.role,
      // Direct-drawing ancestry holds this module's own owner snapshots; any
      // other owner is reduced to its id and role.
      owner: direct && ancestors.includes(owner) ? owner : ownerSnapshot(owner),
      ancestors,
      order: primitives.length, coverage: status,
      ...(uncaptured || conditionalPaint(node, conditional, groupOpacity) ? { visibility: 'conditional' as const } : {}),
      ...(groupOpacity < 1 ? { groupOpacity } : {}),
      ...(measured ? { bounds: bounds! } : {}),
      ...(!hidden && !measured ? { reason: node.kind === 'document' ? 'opaque-visible-content' : 'missing-paint-geometry' } : {}),
      ...(node.kind === 'text' ? { text: { measurement: node.measurement ?? 'unavailable', ...retainText?.(node.text, node.block, true) } } : {}),
    }
    // A non-scaling stroke's width is fixed after the matrix; its own-frame
    // box would misstate it, so such a primitive keeps only its bounds.
    if (measured && (matrix[1] !== 0 || matrix[2] !== 0) && (node.kind === 'text' || node.kind === 'shape') && node.paint.vectorEffect !== 'non-scaling-stroke') {
      const own = nodePaintBounds({ ...node, transform: undefined }, undefined, documentFont)
      retainTurnedPaintOutline(primitive, matrix, own)
    }
    retain(primitive, { direct: source, node: source ? undefined : node, matrix, untransformed: untransformed && !node.transform }, () => node.kind === 'text' && !hidden ? node.measurement === 'prepared' ? 'prepared' : 'fallback' : undefined)
    const line = node.kind === 'text' && !hidden ? unmeasuredTextLine(node, documentFont) : undefined
    if (line) unmeasured.push({ id: node.id, ...line })
    if (node.kind === 'connector') node.labels.forEach((label, labelIndex) => {
      if (label.visual?.kind !== 'inline') return
      const { hidden, bounds, measured } = inlineLabelPaintBounds(label, matrix, groupOpacity)
      const inline: ScenePaintGeometry = {
        key: `${key}.label.${labelIndex}`, id: label.id ?? `${node.id}:label:${labelIndex}`, ...(label.id === undefined ? { name: inlineLabelDataId(node.id, labelIndex) } : {}), kind: 'text', role: 'label',
        owner: primitive.owner, ancestors: primitive.ancestors, order: primitives.length,
        coverage: hidden ? 'non-painting' : measured ? 'measured' : 'unmeasured',
        ...(primitive.visibility ? { visibility: primitive.visibility } : {}),
        ...(groupOpacity < 1 ? { groupOpacity } : {}),
        ...(measured ? { bounds: bounds! } : !hidden ? { reason: 'missing-inline-label-geometry' } : {}),
        text: { measurement: label.block ? 'prepared' : 'fallback', ...retainText?.(label.text, label.block) },
      }
      retain(inline, { direct: source, node: source ? undefined : node, matrix, untransformed: false }, () => hidden ? undefined : label.block ? 'prepared' : 'fallback')
    })
    return primitive
  }
  return {
    leaf,
    finish,
    primitives: primitives as readonly ScenePaintGeometry[],
  }
}

const sketchInk = new WeakMap<ScenePaintGeometry, NonNullable<SketchPaintLeaf['ink']>>()
/** Sketched line ink: `stroke` along its geometry, or `filled` over the
 * region its geometry encloses (a freehand ribbon). */
export function scenePrimitiveSketchInk(primitive: ScenePaintGeometry): SketchPaintLeaf['ink'] {
  return sketchInk.get(primitive)
}

/** Inspect what a sketch backend painted: each Scene leaf it drew
 * differently is replaced, in place and with the leaf's own ancestry, by the
 * marks its evidence reports, and its backdrop lines lie under every part. */
export function inspectSketchedScenePaintGeometry(scene: SceneDoc, evidence: SketchPaintEvidence): ScenePaintGeometryInspection {
  const inspection = inspectScene(scene, undefined, evidence)
  sketched.add(inspection)
  return inspection
}
const sketched = new WeakSet<ScenePaintGeometryInspection>()
/** Whether any primitive of the inspection carries sketched ink. */
export function scenePaintSketched(inspection: ScenePaintGeometryInspection): boolean {
  return sketched.has(inspection)
}

function inspectScene(scene: SceneDoc, retainText?: TextDetails, evidence?: SketchPaintEvidence): ScenePaintGeometryInspection {
  const recorder = createPaintRecorder(scene, retainText)
  const record = (leaf: SketchPaintLeaf, key: string, parent: AffineMatrix | undefined, ancestors: readonly SceneOwner[], conditional: boolean, groupOpacity: number, untransformed: boolean): void => {
    const primitive = recorder.leaf(leaf.node, key, parent, ancestors, conditional, groupOpacity, undefined, untransformed)
    if (leaf.ink) sketchInk.set(primitive, leaf.ink)
  }
  evidence?.backdrop.forEach((leaf, index) => record(leaf, `backdrop.${index}`, IDENTITY_MATRIX, emptyAncestors, false, 1, true))
  const walk = (nodes: readonly SceneNode[], prefix: string, parent: AffineMatrix, ancestors: readonly SceneOwner[], conditional = false, groupOpacity = 1, untransformed = true): void => {
    nodes.forEach((node, index) => {
      const key = `${prefix}.${index}`
      if (node.kind === 'group') {
        const emitted = assertInertGroup(node)
        const own = node.identity ?? { id: node.id, role: node.role }
        walk(node.children.map(child => child.node), key, composeMatrices(parent, transformMatrix(node.transform)), [...ancestors, ownerSnapshot(own)], conditional || node.visibility === 'conditional' || emitted.style || node.paint?.fill !== undefined, multiplySceneOpacity(groupOpacity, sceneGroupOpacity(node.paint?.opacity)), untransformed && !node.transform)
      } else {
        const sketched = evidence?.leaves.get(key)
        if (sketched) sketched.forEach((leaf, index) => record(leaf, `${key}.sketch.${index}`, parent, ancestors, conditional, groupOpacity, untransformed))
        else recorder.leaf(node, key, parent, ancestors, conditional, groupOpacity, undefined, untransformed)
      }
    })
  }
  walk(scene.parts, 'scene', IDENTITY_MATRIX, emptyAncestors)
  return recorder.finish()
}
