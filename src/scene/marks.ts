export { visitPathGeometryFields, visitDocumentStackGeometryFields, pathGeometry, documentStackGeometry } from './path-geometry-fields.ts'
import { sanitizeDisplayLines } from '../shared/text-controls.ts'
// ============================================================================
// Mark constructors — the only way family lowerings build scene nodes.
//
// Shape, text and connector marks are semantic fields only: the backend's
// writer (svg-writer.ts) draws each one from those fields, so what paint
// certification reads is what the SVG shows. Groups keep an inert open tag
// (hooks and their typed transform) and compose their children; document
// marks carry opaque SVG the fields cannot describe (preludes, definitions,
// family document content).
// ============================================================================

import type {
  ConnectorContourSemantics, ConnectorDash, ConnectorEndpointAnchor, ConnectorEndpoints, ConnectorGeometry,
  ConnectorHitGeometry, ConnectorLabelDescriptor, ConnectorMark, ConnectorRelationship,
  ConnectorRoute, ConnectorStroke, ConnectorTerminalProjection, DocumentMark, GroupMark,
  Geometry, LinearGradientDescriptor, MarkAttributes, MarkPaint, MarkerDescriptor,
  SceneNode, ScenePoint, SceneOwner, SceneRole, SceneTransform, SemanticChannels, ShapeMark, TextMark,
} from './ir.ts'
import type { DiagramColors } from '../theme.ts'
import type { SvgSemanticIdentity } from './identity.ts'
import { ensureSvgIdentity, semanticChildId, semanticIdentityForSvg } from './identity.ts'
import { relationAccessibility } from './accessibility.ts'
import { displayText, escapeAttr, escapeXml } from '../multiline-utils.ts'
import { resolveLabelContent } from '../shared/display-text-reading.ts'
import type { LabelDisplay } from '../multiline-utils.ts'
import { preparePixelText, type PixelTextBlock } from '../shared/prepared-text.ts'
import {
  connectorContourSemantics,
  connectorGeometryHasCurves,
  connectorMidpoints,
  connectorSubpaths,
  pathMoveCount,
  sameConnectorPoint,
} from './connector-contours.ts'
import { connectorInlineLabelText, pathBounds } from './bounds.ts'
import { connectorPathContours, type ConnectorPathProjectionSegment } from './connector-geometry.ts'
import { setConnectorTerminalProjection, copyDeferredTerminalProjection, deferredTerminalProjectionInput } from './deferred-terminal-projection.ts'
import type { parseSvgTransform } from './transforms.ts'
import { assertInertGroup } from './group-emission.ts'
import {
  admitWritableSceneNode,
  attachSceneNodeSerialization,
  canonicalizeSceneNodeSerialization,
  hasSceneNodeSerialization,
  transferSceneNodeSerialization,
} from './serialization.ts'
import { MARK_CLASS_TOKENS, MARK_DATA_KEY, WRITER_OWNED_DATA_KEYS } from './svg-writer.ts'
import { LINE_HEIGHT_RATIO } from '../text-metrics.ts'
import { preparedTextLayout } from './text-layout.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../shared/svg-number.ts'
import { FLOWCHART_DOTTED_DASH } from '../styles.ts'

// A drawn shape or connector holds the numbers its element is written with.
// The writer spells a long decimal tail at twelve significant digits; the
// drawing factories (`writtenMarks`, and the direct writer through the same
// field functions) hand the constructors that same value, so every proof
// over a family's Scene geometry is a proof over the written SVG and no
// reader compares a raw number with its spelling. Spelling a written value
// again changes nothing, so the SVG bytes are those it always had. A
// connector holds its stroke width and its markers' numbers as written, and
// turns its markers along its written route. Text keeps its raw anchor: the
// writer derives each fragment's position from it, and paint certification
// reads text through padded glyph boxes. The
// constructors themselves keep what they are given: an external Scene or a
// hand-built mark may still hold a raw value, and certification reads it as
// such.
const writtenNumber = (value: number): number => {
  const spelled = formatSvgNumber(value)
  return spelled === String(value) ? value : Number(spelled)
}
export function writtenPoint<P extends { x: number; y: number }>(point: P): P {
  const x = writtenNumber(point.x), y = writtenNumber(point.y)
  return x === point.x && y === point.y ? point : { ...point, x, y }
}
function writtenPoints<P extends { x: number; y: number }>(points: P[]): P[] {
  const out = points.map(writtenPoint)
  return out.every((point, index) => point === points[index]) ? points : out
}
function writtenGeometry(geometry: Geometry): Geometry {
  switch (geometry.kind) {
    case 'rect': {
      const { x, y, width, height, rx, ry } = geometry
      const next = { ...geometry, x: writtenNumber(x), y: writtenNumber(y), width: writtenNumber(width), height: writtenNumber(height),
        ...(rx !== undefined ? { rx: writtenNumber(rx) } : {}), ...(ry !== undefined ? { ry: writtenNumber(ry) } : {}) }
      return next.x === x && next.y === y && next.width === width && next.height === height && next.rx === rx && next.ry === ry ? geometry : next
    }
    case 'circle': {
      const next = { ...geometry, cx: writtenNumber(geometry.cx), cy: writtenNumber(geometry.cy), r: writtenNumber(geometry.r) }
      return next.cx === geometry.cx && next.cy === geometry.cy && next.r === geometry.r ? geometry : next
    }
    case 'ellipse': {
      const next = { ...geometry, cx: writtenNumber(geometry.cx), cy: writtenNumber(geometry.cy), rx: writtenNumber(geometry.rx), ry: writtenNumber(geometry.ry) }
      return next.cx === geometry.cx && next.cy === geometry.cy && next.rx === geometry.rx && next.ry === geometry.ry ? geometry : next
    }
    case 'line': return writtenLine(geometry)
    case 'polygon': case 'polyline': {
      const points = writtenPoints(geometry.points)
      return points === geometry.points ? geometry : { ...geometry, points }
    }
    case 'path': {
      const d = formatSvgNumericAttribute('d', geometry.d)
      return d === geometry.d ? geometry : { ...geometry, d }
    }
    case 'compound': {
      const children = geometry.children.map(writtenGeometry)
      return children.every((child, index) => child === geometry.children[index]) ? geometry : { ...geometry, children }
    }
  }
}
function writtenLine<L extends { x1: number; y1: number; x2: number; y2: number }>(line: L): L {
  const next = { ...line, x1: writtenNumber(line.x1), y1: writtenNumber(line.y1), x2: writtenNumber(line.x2), y2: writtenNumber(line.y2) }
  return next.x1 === line.x1 && next.y1 === line.y1 && next.x2 === line.x2 && next.y2 === line.y2 ? line : next
}
function writtenConnectorGeometry(geometry: ConnectorGeometry): ConnectorGeometry {
  if (geometry.kind === 'line') return writtenLine(geometry)
  if (geometry.kind === 'polyline') {
    const points = writtenPoints(geometry.points)
    return points === geometry.points ? geometry : { ...geometry, points }
  }
  const d = formatSvgNumericAttribute('d', geometry.d)
  const points = writtenPoints(geometry.points)
  const subpaths = geometry.subpaths?.map(subpath => {
    const sub = writtenPoints(subpath.points)
    return sub === subpath.points ? subpath : { ...subpath, points: sub }
  })
  const markerMidpoints = geometry.markerMidpoints && writtenPoints(geometry.markerMidpoints)
  return d === geometry.d && points === geometry.points && markerMidpoints === geometry.markerMidpoints
    && (subpaths ?? []).every((subpath, index) => subpath === geometry.subpaths![index])
    ? geometry
    : { ...geometry, d, points, ...(subpaths ? { subpaths } : {}), ...(markerMidpoints ? { markerMidpoints } : {}) }
}
function writtenTransform(transform: SceneTransform | undefined): SceneTransform | undefined {
  if (!transform) return transform
  if (transform.kind === 'rotate') {
    const next = { ...transform, angle: writtenNumber(transform.angle), cx: writtenNumber(transform.cx), cy: writtenNumber(transform.cy) }
    return next.angle === transform.angle && next.cx === transform.cx && next.cy === transform.cy ? transform : next
  }
  const next = { ...transform, a: writtenNumber(transform.a), b: writtenNumber(transform.b), c: writtenNumber(transform.c), d: writtenNumber(transform.d), e: writtenNumber(transform.e), f: writtenNumber(transform.f) }
  return (['a', 'b', 'c', 'd', 'e', 'f'] as const).every(key => next[key] === transform[key]) ? transform : next
}
function writtenEndpoints(endpoints: ConnectorEndpoints | undefined): ConnectorEndpoints | undefined {
  if (!endpoints) return endpoints
  const at = (anchor: ConnectorEndpointAnchor | undefined) => {
    const point = anchor?.point && writtenPoint(anchor.point)
    return point === anchor?.point ? anchor : { ...anchor, point }
  }
  const start = at(endpoints.start), end = at(endpoints.end)
  return start === endpoints.start && end === endpoints.end ? endpoints : { ...endpoints, ...(start ? { start } : {}), ...(end ? { end } : {}) }
}

export function writtenShapeFields<F extends { geometry: Geometry; transform?: SceneTransform }>(fields: F): F {
  const geometry = writtenGeometry(fields.geometry), transform = writtenTransform(fields.transform)
  return geometry === fields.geometry && transform === fields.transform ? fields : { ...fields, geometry, ...(transform ? { transform } : {}) }
}
/** A paint's numeric attributes as written; its colours stay as the source
 * names them, and the certificate reads them through the palette. */
const PAINT_NUMBERS = { strokeWidth: 'stroke-width', strokeDasharray: 'stroke-dasharray', strokeDashoffset: 'stroke-dashoffset', strokeMiterlimit: 'stroke-miterlimit', opacity: 'opacity', fillOpacity: 'fill-opacity', strokeOpacity: 'stroke-opacity' } as const
function writtenPaint(paint: MarkPaint): MarkPaint {
  let next: MarkPaint | undefined
  for (const [field, name] of Object.entries(PAINT_NUMBERS) as [keyof typeof PAINT_NUMBERS, string][]) {
    const value = paint[field]
    if (value === undefined) continue
    const spelled = formatSvgNumericAttribute(name, value)
    if (spelled !== value) (next ??= { ...paint })[field] = spelled
  }
  return next ?? paint
}
const writtenMarkers = new WeakMap<MarkerDescriptor, MarkerDescriptor>()
/** A marker resource as its definition is written: every number the writer
 * spells at twelve significant digits holds that spelling. The same source
 * descriptor gives the same written one, so readers that key on a
 * descriptor's identity still share their work. */
export function writtenMarker(marker: MarkerDescriptor): MarkerDescriptor {
  const known = writtenMarkers.get(marker)
  if (known) return known
  const geometry = marker.geometry && writtenGeometry(marker.geometry)
  const size = marker.size && writtenDimensions(marker.size), ref = marker.ref && writtenPoint(marker.ref)
  const viewBox = marker.viewBox && writtenBox(marker.viewBox)
  const paint = marker.paint && writtenPaint(marker.paint)
  const written = geometry === marker.geometry && size === marker.size && ref === marker.ref && viewBox === marker.viewBox && paint === marker.paint ? marker
    : { ...marker, ...(geometry ? { geometry } : {}), ...(size ? { size } : {}), ...(ref ? { ref } : {}), ...(viewBox ? { viewBox } : {}), ...(paint ? { paint } : {}) }
  writtenMarkers.set(marker, written)
  if (written !== marker) writtenMarkers.set(written, written)
  return written
}
function writtenDimensions<S extends { width: number; height: number }>(size: S): S {
  const width = writtenNumber(size.width), height = writtenNumber(size.height)
  return width === size.width && height === size.height ? size : { ...size, width, height }
}
function writtenBox<B extends { x: number; y: number; width: number; height: number }>(box: B): B {
  const point = writtenPoint(box), size = writtenDimensions(box)
  return point === box && size === box ? box : { ...box, x: point.x, y: point.y, width: size.width, height: size.height }
}
function writtenStroke(stroke: NonNullable<ConnectorFields['stroke']>): NonNullable<ConnectorFields['stroke']> {
  const width = typeof stroke.width === 'string' ? formatSvgNumericAttribute('stroke-width', stroke.width) : stroke.width === undefined ? undefined : writtenNumber(stroke.width)
  const dash = stroke.dash && writtenDash(stroke.dash)
  return width === stroke.width && dash === stroke.dash ? stroke : { ...stroke, ...(width !== undefined ? { width } : {}), ...(dash ? { dash } : {}) }
}
function writtenDash(dash: ConnectorDash): ConnectorDash {
  const array = typeof dash.array === 'string' ? formatSvgNumericAttribute('stroke-dasharray', dash.array) : dash.array.every(value => writtenNumber(value) === value) ? dash.array : dash.array.map(writtenNumber)
  const offset = typeof dash.offset === 'string' ? formatSvgNumericAttribute('stroke-dashoffset', dash.offset) : dash.offset === undefined ? undefined : writtenNumber(dash.offset)
  return array === dash.array && offset === dash.offset ? dash : { ...dash, array, ...(offset !== undefined ? { offset } : {}) }
}
/** A written path's endpoint directions, from its own operands. SVG turns a
 * marker along the path it draws, so a direction the source derived from its
 * raw operands is the drawn one only when the written operands agree. Only an
 * absolute or relative M, L, H, V, Q, C path with one subpath is read. */
function writtenPathContours(d: string): readonly ConnectorContourSemantics[] | undefined {
  let start: ScenePoint | undefined, x = 0, y = 0, ok = true
  const segments: ConnectorPathProjectionSegment[] = []
  pathBounds(d, undefined, undefined, {
    get bounds() { return start && ok ? { x, y, width: 0, height: 0, right: x, bottom: y } : undefined },
    command(command, args) {
      const upper = command.toUpperCase(), dx = command === upper ? 0 : x, dy = command === upper ? 0 : y
      const at = (i: number): ScenePoint => ({ x: args[i]! + dx, y: args[i + 1]! + dy })
      if (upper === 'M') { if (start) return ok = false; start = at(0) }
      else if (upper === 'L') segments.push({ kind: 'line', end: at(0) })
      else if (upper === 'H') segments.push({ kind: 'line', end: { x: args[0]! + dx, y } })
      else if (upper === 'V') segments.push({ kind: 'line', end: { x, y: args[0]! + dy } })
      else if (upper === 'Q') segments.push({ kind: 'quadratic', control: at(0), end: at(2) })
      else if (upper === 'C') segments.push({ kind: 'cubic', control1: at(0), control2: at(2), end: at(4) })
      else return ok = false
      const end = segments.at(-1)?.end ?? start!
      x = end.x; y = end.y
      return true
    },
  })
  return start && ok ? connectorPathContours(start, segments) : undefined
}
export function writtenConnectorFields(fields: ConnectorFields): ConnectorFields {
  const geometry = writtenConnectorGeometry(fields.geometry), transform = writtenTransform(fields.transform)
  const endpoints = writtenEndpoints(fields.endpoints)
  const paint = writtenPaint(fields.paint), stroke = fields.stroke && writtenStroke(fields.stroke)
  const marked = fields.markers, markers = marked && {
    ...(marked.start ? { start: writtenMarker(marked.start) } : {}),
    ...(marked.mid ? { mid: marked.mid.every(marker => writtenMarker(marker) === marker) ? marked.mid : marked.mid.map(writtenMarker) } : {}),
    ...(marked.end ? { end: writtenMarker(marked.end) } : {}),
  }
  const sameMarkers = !marked || markers!.start === marked.start && markers!.mid === marked.mid && markers!.end === marked.end
  // Supplied directions are the source's exact derivatives; the drawn ones
  // are the written path's. A path that does not end where the source's
  // route does (a family that writes another spelling of its route) keeps the
  // source's directions.
  const supplied = fields.route?.contours
  const spelled = supplied?.map(contour => {
    const start = writtenPoint(contour.start), end = writtenPoint(contour.end)
    return start === contour.start && end === contour.end ? contour : { ...contour, start, end }
  })
  const derived = spelled && geometry.kind === 'path' ? writtenPathContours(geometry.d) : undefined
  const contours = derived && derived.length === spelled!.length && derived.every((contour, index) => sameEnds(contour, spelled![index]!))
    ? derived.map((contour, index) => zeroLengthDirection(contour, spelled![index]!)) : spelled
  if (geometry === fields.geometry && transform === fields.transform && endpoints === fields.endpoints && paint === fields.paint && stroke === fields.stroke && sameMarkers
    && (contours ?? []).every((contour, index) => sameContour(contour, supplied![index]!))) return fields
  return { ...fields, geometry, paint, ...(stroke ? { stroke } : {}), ...(markers ? { markers } : {}), ...(endpoints ? { endpoints } : {}), ...(transform ? { transform } : {}),
    ...(contours ? { route: { ...fields.route, contours } } : {}) }
}
/** SVG turns a marker on a path of zero length along positive x
 * (https://www.w3.org/TR/SVG2/paths.html#PathDirectionality). A written path
 * has no direction of its own only when its written operands coincide; one
 * whose source had none either keeps none, as an unknown orientation. */
function zeroLengthDirection(written: ConnectorContourSemantics, source: ConnectorContourSemantics): ConnectorContourSemantics {
  if (written.startTangent || written.endTangent || !source.startTangent && !source.endTangent) return written
  return { ...written, ...(source.startTangent ? { startTangent: { x: 1, y: 0 } } : {}), ...(source.endTangent ? { endTangent: { x: 1, y: 0 } } : {}) }
}
const samePoint = (left: ScenePoint | undefined, right: ScenePoint | undefined): boolean => left === right || !!left && !!right && left.x === right.x && left.y === right.y
function sameEnds(left: ConnectorContourSemantics, right: ConnectorContourSemantics): boolean {
  return left.closed === right.closed && samePoint(left.start, right.start) && samePoint(left.end, right.end)
}
function sameContour(left: ConnectorContourSemantics, right: ConnectorContourSemantics): boolean {
  return left === right || sameEnds(left, right) && samePoint(left.startTangent, right.startTangent) && samePoint(left.endTangent, right.endTangent)
}

/** Hooks are inert by construction: class tokens and data-* values only, with
 * the keys the writer derives from typed fields reserved. */
function assertMarkAttributes(id: string, attributes: MarkAttributes | undefined): void {
  if (!attributes) return
  for (const key of Object.keys(attributes)) {
    if (key !== 'className' && key !== 'data' && key !== 'ariaHidden' && key !== 'tabIndex' && key !== 'ariaLabel') throw new TypeError(`Mark "${id}" has unknown attribute hook "${key}"`)
  }
  if (attributes.className !== undefined && !MARK_CLASS_TOKENS.test(attributes.className)) throw new TypeError(`Mark "${id}" class must be space-separated CSS tokens`)
  for (const [key, value] of Object.entries(attributes.data ?? {})) {
    if (!MARK_DATA_KEY.test(key)) throw new TypeError(`Mark "${id}" has an invalid data attribute key "${key}"`)
    if (WRITER_OWNED_DATA_KEYS.has(key)) throw new TypeError(`Mark "${id}" data-${key} belongs to its typed fields`)
    if (typeof value !== 'string') throw new TypeError(`Mark "${id}" data-${key} must be a string`)
  }
  if (attributes.ariaHidden !== undefined && attributes.ariaHidden !== true) throw new TypeError(`Mark "${id}" ariaHidden must be true when present`)
  if (attributes.tabIndex !== undefined && attributes.tabIndex !== 0) throw new TypeError(`Mark "${id}" tabIndex must be 0 when present`)
  if (attributes.ariaLabel !== undefined && typeof attributes.ariaLabel !== 'string') throw new TypeError(`Mark "${id}" ariaLabel must be a string`)
}

const groupEmission = new WeakMap<object, { open: string; opacity: string | undefined; style: boolean; matrix: ReturnType<typeof parseSvgTransform> }>()
export function retainedGroupEmission(node: object) { return groupEmission.get(node) }

/** Typed identity: the explicit public identity, or the mark id with its
 * class tokens, which is what the writer emits as data-id and class. */
function typedIdentity(fields: { id: string; role: SceneRole; identity?: Omit<SvgSemanticIdentity, 'role'> | false; attributes?: MarkAttributes }): SvgSemanticIdentity {
  if (fields.identity) return { ...fields.identity, role: fields.role }
  const classNames = fields.attributes?.className?.split(' ')
  return { id: fields.id, role: fields.role, ...(classNames ? { classNames } : {}) }
}

/** The normalized field program is shared with direct paint accounting.
 * The sink sees original values/handles, not a newly constructed Scene node. */
export type MarkFieldWrite = (key: PropertyKey, value: unknown) => void

const OBJECT_PROTOTYPE = Object.prototype
const isEnumerable = Object.prototype.propertyIsEnumerable

function collectMarkFields<T extends SceneNode>(program: (write: MarkFieldWrite) => void): T {
  // Only the existing mark constructors call this materializer. Other owned
  // consumers visit the same source program without making a Scene record.
  const result = {} as Record<PropertyKey, unknown>
  program((key, value) => {
    // Assignment makes the same writable, enumerable, configurable own data
    // property, in the same key position, unless the key is inherited from
    // Object.prototype: `__proto__` is an accessor there, and a frozen
    // prototype's data property would refuse the write. Those, and symbols,
    // are defined.
    if (typeof key === 'string' && !(key in OBJECT_PROTOTYPE)) result[key] = value
    else Object.defineProperty(result, key, { value, enumerable: true, configurable: true, writable: true })
  })
  return result as T
}
function visitSpreadFields(value: object, write: MarkFieldWrite): void {
  // Match object-spread own-key ordering, enumerability, symbol handling and
  // Get semantics. This is not authored-data admission or a getter bypass.
  // propertyIsEnumerable reads the same own property record as a descriptor
  // read, without allocating one.
  for (const key of Reflect.ownKeys(value)) if (isEnumerable.call(value, key)) write(key, Reflect.get(value, key))
}
/** The fields of `{ [excluded]: _, ...rest } = value`, read as that rest
 * copy reads them: each enumerable own key but the excluded one, at once. */
function restFields(value: object, excluded: string): (write: MarkFieldWrite) => void {
  const keys: PropertyKey[] = [], values: unknown[] = []
  for (const key of Reflect.ownKeys(value)) {
    if (key === excluded || !isEnumerable.call(value, key)) continue
    keys.push(key)
    values.push(Reflect.get(value, key))
  }
  return write => { for (let index = 0; index < keys.length; index++) write(keys[index]!, values[index]) }
}
export type ShapeFieldGeometry = { readonly kind: Exclude<Geometry['kind'], 'compound'> } | { readonly kind: 'compound'; readonly children: readonly unknown[] }
export interface ShapeMarkFields<G extends ShapeFieldGeometry = Geometry> {
  id: string
  role: SceneRole
  /** False only for artwork owned by an enclosing semantic group; the group
   * retains the public identity while this shape retains its paint role. */
  identity?: Omit<SvgSemanticIdentity, 'role'> | false
  owner?: SceneOwner
  visibility?: 'conditional'
  geometry: G
  paint: MarkPaint
  conditionalPaint?: MarkPaint
  surfaceFragment?: boolean
  solidFill?: boolean
  overlapGroup?: string
  channels?: SemanticChannels
  transform?: SceneTransform
  attributes?: MarkAttributes
  childPaints?: readonly MarkPaint[]
}

export function shape(fields: ShapeMarkFields): ShapeMark {
  return admitWritableSceneNode(collectMarkFields<ShapeMark>(write => visitShapeMarkFields(fields, write)))
}
export function visitShapeMarkFields<G extends ShapeFieldGeometry>(fields: ShapeMarkFields<G>, write: MarkFieldWrite): void {
  assertMarkAttributes(fields.id, fields.attributes)
  if (fields.childPaints && (fields.geometry.kind !== 'compound' || fields.childPaints.length !== fields.geometry.children.length)) {
    throw new TypeError(`Shape "${fields.id}" child paints must match its compound geometry`)
  }
  if (fields.identity === false && fields.owner?.role !== fields.role) throw new TypeError(`Shape "${fields.id}" without DOM identity requires an explicit owner with the same role`)
  const identity = fields.identity === false ? undefined : typedIdentity(fields)
  const accessibility = identity ? relationAccessibility(identity, fields.attributes?.data?.label) : undefined
  if (accessibility && fields.attributes?.ariaLabel !== undefined) throw new TypeError(`Shape "${fields.id}" takes its aria-label from typed relation accessibility`)
  write('kind', 'shape')
  write('id', fields.id)
  write('role', fields.role)
  if (identity) write('identity', identity)
  if (fields.owner) write('owner', fields.owner)
  if (fields.visibility) write('visibility', fields.visibility)
  if (accessibility) write('accessibility', accessibility)
  write('geometry', fields.geometry)
  write('paint', fields.paint)
  if (fields.childPaints) write('childPaints', fields.childPaints)
  if (fields.conditionalPaint) write('conditionalPaint', fields.conditionalPaint)
  if (fields.surfaceFragment !== undefined) write('surfaceFragment', fields.surfaceFragment)
  if (fields.solidFill) write('solidFill', true)
  if (fields.overlapGroup !== undefined) write('overlapGroup', fields.overlapGroup)
  if (fields.channels) write('channels', fields.channels)
  if (fields.transform) write('transform', fields.transform)
  if (fields.attributes) write('attributes', fields.attributes)
}

export interface ConnectorFields {
  id: string
  role: SceneRole
  geometry: ConnectorGeometry
  lineStyle: ConnectorMark['lineStyle']
  paint: MarkPaint
  /** Public DOM identity when it differs from the Scene key. */
  identity?: Omit<SvgSemanticIdentity, 'role'>
  owner?: SceneOwner
  visibility?: 'conditional'
  endpoints?: ConnectorEndpoints
  relationship?: Partial<ConnectorRelationship>
  route?: Partial<Omit<ConnectorRoute, 'geometry' | 'labelAnchors'>> & {
    labelAnchors?: readonly { x: number; y: number }[]
  }
  stroke?: Partial<Omit<ConnectorStroke, 'dash'>> & { dash?: ConnectorDash }
  markers?: { start?: MarkerDescriptor; mid?: readonly MarkerDescriptor[]; end?: MarkerDescriptor }
  labels?: readonly ConnectorLabelDescriptor[]
  hit?: Partial<ConnectorHitGeometry>
  /** Optional family-specific terminal limitation additions. Semantic fields
   * are always derived from the connector itself and cannot drift. */
  terminalProjection?: Partial<Pick<ConnectorTerminalProjection, 'diagnostics'>>
  channels?: SemanticChannels
  transform?: SceneTransform
  attributes?: MarkAttributes
}

// Runtime admission is closed too: TypeScript permits extra spread properties.
const CONNECTOR_FIELDS: Record<keyof ConnectorFields, true> = {
  id: true, role: true, geometry: true, lineStyle: true, paint: true,
  identity: true, owner: true, visibility: true, endpoints: true, relationship: true, route: true, stroke: true,
  markers: true, labels: true, hit: true, terminalProjection: true, channels: true, transform: true, attributes: true,
}
const CONNECTOR_MARKER_FIELDS: Record<keyof NonNullable<ConnectorFields['markers']>, true> = { start: true, mid: true, end: true }

function assertKnownConnectorFields(value: object, allowed: object, kind: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${kind} fields must be an object`)
  for (const key of Reflect.ownKeys(value)) {
    if (!Object.hasOwn(allowed, key)) throw new TypeError(`unknown ${kind} field "${String(key)}"`)
  }
}

function connectorGeometryEndpoints(geometry: ConnectorGeometry, closed: boolean): {
  start?: ConnectorEndpointAnchor
  end?: ConnectorEndpointAnchor
} {
  if (geometry.kind === 'line') {
    return {
      start: { point: { x: geometry.x1, y: geometry.y1 } },
      end: { point: { x: geometry.x2, y: geometry.y2 } },
    }
  }
  const subpaths = connectorSubpaths(geometry, closed)
  const start = subpaths[0]?.points[0]
  const finalContour = subpaths.at(-1)
  const end = finalContour?.closed ? finalContour.points[0] : finalContour?.points.at(-1)
  return {
    ...(start ? { start: { point: { ...start } } } : {}),
    ...(end ? { end: { point: { ...end } } } : {}),
  }
}

/** Geometry endpoints are fresh constructor data. Adopt them when there is no
 * caller override; otherwise merge while copying the caller's owner/point. */
function ownConnectorEndpoint(geometry: ConnectorEndpointAnchor | undefined, endpoint: ConnectorEndpointAnchor | undefined): ConnectorEndpointAnchor {
  return endpoint ? {
    ...geometry,
    ...endpoint,
    ...(endpoint.owner ? { owner: { ...endpoint.owner } } : {}),
    ...(endpoint.point ? { point: { ...endpoint.point } } : {}),
  } : geometry ?? {}
}

function numericStrokeWidth(width: string | number): number {
  const parsed = typeof width === 'number' ? width : parseFloat(width)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 1
}

function connectorDirection(
  endpoints: ConnectorEndpoints,
  startMarker: MarkerDescriptor | undefined,
  endMarker: MarkerDescriptor | undefined,
): ConnectorRelationship['direction'] {
  if (endpoints.from !== undefined && endpoints.from === endpoints.to) return 'self'
  if (startMarker && endMarker) return 'bidirectional'
  if (startMarker) return 'reverse'
  if (endMarker) return 'forward'
  return 'undirected'
}

function projectedMidMarkerId(id: string, geometry: ConnectorGeometry, closed: boolean, markers: readonly MarkerDescriptor[]): string | undefined {
  if (markers.length === 0) return undefined
  const interiorCount = connectorMidpoints(geometry, closed).length
  if (interiorCount === 0) {
    throw new RangeError(`Connector "${id}" has mid markers but no typed interior route points`)
  }
  if (markers.length !== 1 && markers.length !== interiorCount) {
    throw new RangeError(`Connector "${id}" mid markers must contain one repeated descriptor or one descriptor per interior route point`)
  }
  const markerIds = new Set(markers.map(marker => marker.id))
  if (markerIds.size !== 1) {
    throw new RangeError(`Connector "${id}" uses distinct mid markers that one SVG marker-mid carrier cannot represent`)
  }
  return markers[0]!.id
}

function connectorRouteTopology(fields: Pick<ConnectorFields, 'id' | 'geometry' | 'route'>): boolean {
  if (fields.geometry.kind !== 'path' && fields.route?.closed === true) {
    throw new TypeError(`Connector "${fields.id}" closed route topology requires path geometry`)
  }
  if (fields.geometry.kind === 'path') {
    const pathGeometry = fields.geometry
    const subpaths = pathGeometry.subpaths
    const moves = pathMoveCount(pathGeometry.d)
    if (moves > 1 && !subpaths) {
      throw new TypeError(`Connector "${fields.id}" path has multiple SVG subpaths but no typed subpaths`)
    }
    if (subpaths) {
      if (subpaths.length === 0 || subpaths.some(subpath => subpath.points.length < 2)) {
        throw new TypeError(`Connector "${fields.id}" typed subpaths must each contain at least two points`)
      }
      if (moves !== subpaths.length) {
        throw new TypeError(`Connector "${fields.id}" typed subpath count disagrees with SVG path moves`)
      }
      const flattened = subpaths.flatMap(subpath => subpath.points)
      if (flattened.length !== pathGeometry.points.length || flattened.some((point, index) => {
        const expected = pathGeometry.points[index]
        return !expected || expected.x !== point.x || expected.y !== point.y
      })) {
      throw new TypeError(`Connector "${fields.id}" typed subpaths disagree with the canonical point projection`)
      }
    }
  }
  const subpaths = connectorSubpaths(fields.geometry, fields.route?.closed ?? false)
  const derivedClosed = subpaths.length === 1 && subpaths[0]!.closed
  if (fields.geometry.kind === 'path' && fields.geometry.subpaths && fields.route?.closed !== undefined && fields.route.closed !== derivedClosed) {
    throw new TypeError(`Connector "${fields.id}" route.closed disagrees with typed subpath topology`)
  }
  const routeClosed = fields.geometry.kind === 'path' && fields.geometry.subpaths ? derivedClosed : fields.route?.closed ?? false
  if (fields.geometry.kind === 'path') {
    const closeCommands = fields.geometry.d.match(/[Zz]/g)?.length ?? 0
    const closedContours = fields.geometry.subpaths
      ? fields.geometry.subpaths.filter(subpath => subpath.closed).length
      : routeClosed ? 1 : 0
    if (closeCommands !== closedContours) {
      throw new TypeError(`Connector "${fields.id}" SVG close commands disagree with typed closed-contour semantics`)
    }
  }
  return routeClosed
}

export interface ConnectorConstructorGeometry<G> {
  topology(fields: Pick<ConnectorSourceFields<G>, 'id' | 'geometry' | 'route'>): boolean
  midMarkerId(id: string, closed: boolean, markers: readonly MarkerDescriptor[]): string | undefined
  endpoints(closed: boolean): { start?: ConnectorEndpointAnchor; end?: ConnectorEndpointAnchor }
  contours(closed: boolean): ConnectorContourSemantics[]
  hasCurves(): boolean
}
export type ConnectorSourceFields<G> = Omit<ConnectorFields, 'geometry' | 'hit'> & { geometry: G; hit?: Omit<NonNullable<ConnectorFields['hit']>, 'geometry'> & { geometry?: G } }
export interface ConnectorNormalizedSource<G> {
  readonly fields: ConnectorSourceFields<G>
  readonly endpoints: ConnectorEndpoints
  readonly relationship: ConnectorRelationship
  readonly route: Omit<ConnectorRoute, 'geometry'> & { geometry: G }
  readonly stroke: ConnectorStroke
  readonly markerStart: MarkerDescriptor | undefined
  readonly midMarkers: readonly MarkerDescriptor[]
  readonly markerEnd: MarkerDescriptor | undefined
  readonly labels: ConnectorLabelDescriptor[]
  readonly hit: Omit<ConnectorHitGeometry, 'geometry'> & { geometry: G }
  readonly identity: SvgSemanticIdentity
  readonly accessibility: ReturnType<typeof relationAccessibility>
}
/** Original scalar/default/validation controller. The read adapter retains
 * either actual legacy geometry or one owned operation, never a facade. */
export function normalizeConnectorSource<G>(fields: ConnectorSourceFields<G>, geometry: ConnectorConstructorGeometry<G>): ConnectorNormalizedSource<G> {
  assertKnownConnectorFields(fields, CONNECTOR_FIELDS, 'connector')
  if (fields.markers !== undefined) assertKnownConnectorFields(fields.markers, CONNECTOR_MARKER_FIELDS, 'marker')
  const routeClosed = geometry.topology(fields)
  const markerStart = fields.markers?.start
  const markerEnd = fields.markers?.end
  const midMarkers = fields.markers?.mid ?? []
  for (const marker of [markerStart, ...midMarkers, markerEnd]) {
    if (marker?.geometry?.kind === 'path' && !marker.bounds && !marker.viewBox && !marker.size) {
      throw new TypeError(`Connector "${fields.id}" path marker "${marker.id}" requires bounds, viewBox, or size`)
    }
  }
  const midMarkerId = geometry.midMarkerId(fields.id, routeClosed, midMarkers)
  const geometryEndpoints = geometry.endpoints(routeClosed)
  for (const position of ['start', 'end'] as const) {
    const supplied = fields.endpoints?.[position]?.point
    const derived = geometryEndpoints[position]?.point
    if (supplied && derived && !sameConnectorPoint(supplied, derived)) {
      throw new TypeError(`Connector "${fields.id}" endpoints.${position}.point disagrees with typed route geometry`)
    }
  }
  const endpoints: ConnectorEndpoints = {
    ...(fields.endpoints ?? {}),
    start: ownConnectorEndpoint(geometryEndpoints.start, fields.endpoints?.start),
    end: ownConnectorEndpoint(geometryEndpoints.end, fields.endpoints?.end),
  }
  const relationship: ConnectorRelationship = {
    kind: fields.relationship?.kind ?? fields.role,
    direction: fields.relationship?.direction ?? connectorDirection(endpoints, markerStart, markerEnd),
  }
  const labels = (fields.labels ?? []).map(label => {
    const input = resolveLabelContent(label.text, label.textContent)
    const text = sanitizeDisplayLines(label.text)
    return { ...label, text, ...(typeof input !== 'string' ? { textContent: { ...label.textContent!, value: text } } : {}) }
  })
  const identity: SvgSemanticIdentity = {
    id: fields.identity?.id ?? fields.id,
    role: fields.role,
    ...(fields.identity?.classNames ? { classNames: fields.identity.classNames } : {}),
    ...(fields.identity?.from ?? endpoints.from ? { from: fields.identity?.from ?? endpoints.from } : {}),
    ...(fields.identity?.to ?? endpoints.to ? { to: fields.identity?.to ?? endpoints.to } : {}),
  }
  const firstLabel = labels[0]
  const accessibleLabel = firstLabel?.visual?.kind === 'inline'
    ? connectorInlineLabelText(firstLabel).lineBlocks.map(line => line.runs.map(run => run.text).join('')).join('\n')
    : firstLabel ? displayText(resolveLabelContent(firstLabel.text, firstLabel.textContent), firstLabel.display ?? 'literal') : undefined
  const accessibility = relationAccessibility(identity, accessibleLabel, fields.relationship?.direction)
  assertMarkAttributes(fields.id, fields.attributes)
  if (accessibility && fields.attributes?.ariaLabel !== undefined) throw new TypeError(`Connector "${fields.id}" takes its aria-label from typed relation accessibility`)
  for (const [index, label] of labels.entries()) {
    if (label.visual?.kind === 'inline' && (!label.anchor || !label.paint || label.fontSize === undefined || label.textAnchor === undefined)) {
      throw new TypeError(`Connector "${fields.id}" inline label ${index + 1} requires anchor, paint, fontSize, and textAnchor`)
    }
  }

  const width = fields.stroke?.width ?? fields.paint.strokeWidth ?? '1'
  const dash = fields.stroke?.dash
    ?? (fields.paint.strokeDasharray ? {
      array: fields.paint.strokeDasharray,
      ...(fields.paint.strokeDashoffset !== undefined ? { offset: fields.paint.strokeDashoffset } : {}),
    } : fields.lineStyle === 'dashed' ? { array: '6 4' }
      : fields.lineStyle === 'dotted' ? { array: `${FLOWCHART_DOTTED_DASH.dash} ${FLOWCHART_DOTTED_DASH.gap}` }
        : undefined)
  const opacity = fields.stroke?.opacity ?? fields.paint.opacity
  const paintOrder = fields.stroke?.paintOrder ?? fields.paint.paintOrder
  const mixBlendMode = fields.stroke?.mixBlendMode
  const stroke: ConnectorStroke = {
    color: fields.stroke?.color ?? fields.paint.stroke ?? 'var(--_line)',
    width,
    ...(opacity !== undefined ? { opacity } : {}),
    ...(dash ? { dash } : {}),
    lineCap: fields.stroke?.lineCap ?? fields.paint.strokeLinecap ?? 'butt',
    lineJoin: fields.stroke?.lineJoin ?? fields.paint.strokeLinejoin ?? 'miter',
    miterLimit: fields.stroke?.miterLimit ?? Number(fields.paint.strokeMiterlimit ?? 4),
    ...(fields.stroke?.pathLength !== undefined ? { pathLength: fields.stroke.pathLength } : {}),
    ...(paintOrder !== undefined ? { paintOrder } : {}),
    ...(mixBlendMode !== undefined ? { mixBlendMode } : {}),
    nonScaling: fields.stroke?.nonScaling ?? fields.paint.vectorEffect === 'non-scaling-stroke',
    ...(fields.stroke?.encodesValue ? { encodesValue: true } : {}),
  }
  const derivedContours = geometry.contours(routeClosed)
  const suppliedContours = fields.route?.contours
  if (suppliedContours && (suppliedContours.length !== derivedContours.length || suppliedContours.some((contour, index) => {
    const derived = derivedContours[index]
    return !derived
      || contour.start.x !== derived.start.x || contour.start.y !== derived.start.y
      || contour.end.x !== derived.end.x || contour.end.y !== derived.end.y
      || contour.closed !== derived.closed
  }))) {
    throw new TypeError(`Connector "${fields.id}" route contours disagree with typed subpath endpoint topology`)
  }
  const linearGeometry = !geometry.hasCurves()
  if (linearGeometry && suppliedContours) {
    for (const [index, supplied] of suppliedContours.entries()) {
      const derived = derivedContours[index]!
      for (const field of ['startTangent', 'endTangent'] as const) {
        const actual = supplied[field]
        const expected = derived[field]
        if (actual && (!expected || !sameConnectorPoint(actual, expected, 1e-9))) {
          throw new TypeError(`Connector "${fields.id}" route.contours[${index}].${field} disagrees with linear route geometry`)
        }
      }
    }
  }
  // Fill omitted tangent fields from geometry. Curved projections retain any
  // exact derivative supplied by their lowering over the flattened chord.
  // Geometry derivation owns these fresh contour records and endpoint copies.
  // Keep them directly unless caller-supplied tangents need merging.
  const contours: ConnectorContourSemantics[] = suppliedContours ? derivedContours.map((derived, index) => {
    const supplied = suppliedContours?.[index]
    const startTangent = supplied?.startTangent ?? derived.startTangent
    const endTangent = supplied?.endTangent ?? derived.endTangent
    return {
      start: { ...derived.start },
      end: { ...derived.end },
      closed: derived.closed,
      ...(startTangent ? { startTangent } : {}),
      ...(endTangent ? { endTangent } : {}),
    }
  }) : derivedContours
  for (const contour of contours) {
    for (const tangent of [contour.startTangent, contour.endTangent]) {
      if (!tangent) continue
      const length = Math.hypot(tangent.x, tangent.y)
      if (!Number.isFinite(length) || Math.abs(length - 1) > 1e-9) {
        throw new TypeError(`Connector "${fields.id}" contour tangents must be finite unit vectors`)
      }
    }
  }
  for (const tangent of [fields.route?.startTangent, fields.route?.endTangent]) {
    if (!tangent) continue
    const length = Math.hypot(tangent.x, tangent.y)
    if (!Number.isFinite(length) || Math.abs(length - 1) > 1e-9) {
      throw new TypeError(`Connector "${fields.id}" route tangents must be finite unit vectors`)
    }
  }
  for (const [field, supplied, derived] of [
    ['startTangent', fields.route?.startTangent, contours[0]?.startTangent],
    ['endTangent', fields.route?.endTangent, contours.at(-1)?.endTangent],
  ] as const) {
    if (supplied && derived && !sameConnectorPoint(supplied, derived, 1e-9)) {
      throw new TypeError(`Connector "${fields.id}" route.${field} disagrees with its contour tangent authority`)
    }
  }
  const route: ConnectorNormalizedSource<G>['route'] = {
    geometry: fields.geometry,
    ownership: fields.route?.ownership ?? 'family',
    closed: routeClosed,
    bendRadius: fields.route?.bendRadius ?? 0,
    contours,
    ...(fields.route?.startTangent ?? contours[0]?.startTangent ? { startTangent: fields.route?.startTangent ?? contours[0]?.startTangent } : {}),
    ...(fields.route?.endTangent ?? contours.at(-1)?.endTangent ? { endTangent: fields.route?.endTangent ?? contours.at(-1)?.endTangent } : {}),
    labelAnchors: fields.route?.labelAnchors ?? labels.flatMap(label => label.anchor ? [label.anchor] : []),
  }
  if (fields.hit?.closed !== undefined && fields.hit.closed !== routeClosed) {
    throw new TypeError(`Connector "${fields.id}" hit.closed must match route.closed topology`)
  }
  const hit: ConnectorNormalizedSource<G>['hit'] = {
    geometry: fields.hit?.geometry ?? fields.geometry,
    closed: fields.hit?.closed ?? routeClosed,
    strokeWidth: fields.hit?.strokeWidth ?? Math.max(6, numericStrokeWidth(width)),
    pointerEvents: fields.hit?.pointerEvents ?? (fields.lineStyle === 'invisible' ? 'none' : 'stroke'),
  }
  return { fields, endpoints, relationship, route, stroke, markerStart, midMarkers, markerEnd, labels, hit, identity, accessibility }
}

export function connector(fields: ConnectorFields): ConnectorMark {
  const source = normalizeConnectorSource(fields, {
    topology: input => connectorRouteTopology(input),
    midMarkerId: (id, closed, markers) => projectedMidMarkerId(id, fields.geometry, closed, markers),
    endpoints: closed => connectorGeometryEndpoints(fields.geometry, closed),
    contours: closed => connectorContourSemantics(fields.geometry, closed),
    hasCurves: () => connectorGeometryHasCurves(fields.geometry),
  })
  const { endpoints, relationship, route, stroke, markerStart, midMarkers, markerEnd, labels, hit, identity, accessibility } = source
  const terminalInput = {
    geometry: fields.geometry, lineStyle: fields.lineStyle, endpoints, relationship, route, stroke,
    markers: { ...(markerStart ? { start: markerStart } : {}), mid: midMarkers, ...(markerEnd ? { end: markerEnd } : {}) },
    labels, hit, ...(fields.transform ? { transform: fields.transform } : {}), additionalDiagnostics: fields.terminalProjection?.diagnostics,
  }
  const result = collectMarkFields<ConnectorMark>(write => visitConnectorMarkFields(fields, endpoints, relationship, route, stroke, markerStart, midMarkers, markerEnd, labels, hit, identity, accessibility, write))
  setConnectorTerminalProjection(result, terminalInput)
  return admitWritableSceneNode(result)
}

/** Final normalized connector slots in their original field order. Route/hit
 * inputs are actual constructor-owned values or direct handles; this program
 * does not derive geometry, materialize terminal data or serialize a path. */
export function visitConnectorMarkFields<R, H>(
  fields: Pick<ConnectorFields, 'id' | 'role' | 'lineStyle' | 'owner' | 'visibility' | 'channels' | 'transform' | 'attributes'>,
  endpoints: ConnectorEndpoints, relationship: ConnectorRelationship, route: R, stroke: ConnectorStroke,
  markerStart: MarkerDescriptor | undefined, midMarkers: readonly MarkerDescriptor[], markerEnd: MarkerDescriptor | undefined,
  labels: readonly ConnectorLabelDescriptor[], hit: H, identity: SvgSemanticIdentity,
  accessibility: ReturnType<typeof relationAccessibility>, write: MarkFieldWrite,
): void {
  write('kind', 'connector')
  write('id', fields.id)
  write('role', fields.role)
  write('lineStyle', fields.lineStyle)
  write('endpoints', endpoints)
  write('relationship', relationship)
  write('route', route)
  write('stroke', stroke)
  write('markers', { ...(markerStart ? { start: markerStart } : {}), mid: midMarkers, ...(markerEnd ? { end: markerEnd } : {}) })
  write('labels', labels)
  write('hit', hit)
  write('terminalProjection', undefined)
  write('identity', identity)
  if (fields.owner) write('owner', fields.owner)
  if (fields.visibility) write('visibility', fields.visibility)
  if (accessibility) write('accessibility', accessibility)
  if (fields.channels) write('channels', fields.channels)
  if (fields.transform) write('transform', fields.transform)
  if (fields.attributes) write('attributes', fields.attributes)
}

export interface TextMarkFields {
  id: string
  role: SceneRole
  /** Optional public DOM identity when the bounded Scene key is internal. */
  identity?: Omit<SvgSemanticIdentity, 'role'>
  owner?: SceneOwner
  visibility?: 'conditional'
  text: string
  x: number
  y: number
  fontSize: number
  fontWeight?: number
  letterSpacing?: number
  display?: LabelDisplay
  block?: PixelTextBlock
  anchor: TextMark['anchor']
  paint: MarkPaint
  pageFill?: string
  channels?: SemanticChannels
  transform?: SceneTransform
  attributes?: MarkAttributes
  baselineShift?: number
  dominantBaseline?: TextMark['dominantBaseline']
  fontStyle?: TextMark['fontStyle']
  textDecoration?: TextMark['textDecoration']
  spans?: TextMark['spans']
}
export function text(fields: TextMarkFields): TextMark {
  return admitWritableSceneNode(collectMarkFields<TextMark>(write => visitTextMarkFields(fields, write)))
}
export function visitTextMarkFields(fields: TextMarkFields, write: MarkFieldWrite): void {
  const { block } = fields
  const semantic = restFields(fields, 'block')
  if (block) {
    for (const field of ['fontSize', 'fontWeight', 'letterSpacing'] as const) {
      if (fields[field] !== undefined && fields[field] !== block[field]) throw new TypeError(`Text "${fields.id}" ${field} differs from its retained prepared block`)
    }
  }
  assertMarkAttributes(fields.id, fields.attributes)
  const weight = fields.fontWeight ?? block?.fontWeight ?? 400
  const spacing = fields.letterSpacing ?? block?.letterSpacing ?? 0
  const display = fields.display ?? block?.prepared.display ?? 'formatted'
  const measured = block ?? preparePixelText(fields.text, { display, fontSize: fields.fontSize, fontWeight: weight, letterSpacing: spacing })
  if (fields.spans && (measured.lines.length !== 1 || fields.spans.map(span => span.text).join('') !== measured.text)) {
    throw new TypeError(`Text "${fields.id}" spans must spell its one displayed line`)
  }
  // The writer's first baseline: shift ems below y, less half the extra
  // lines, as renderMultilineText places it. Unprepared text keeps that
  // writer's nominal line height. An alphabetic line is centred 0.35em above
  // that baseline; a middle or central baseline is the line's centre, and a
  // hanging baseline its top.
  const shift = fields.baselineShift ?? 0.35
  const writtenLineHeight = block ? block.lineHeight : fields.fontSize * LINE_HEIGHT_RATIO
  const textLayout = preparedTextLayout(measured, fields.fontSize, writtenLineHeight, shift, fields.dominantBaseline)
  const identity = typedIdentity(fields)
  const accessibility = relationAccessibility(identity, fields.attributes?.data?.label)
  if (accessibility && fields.attributes?.ariaLabel !== undefined) throw new TypeError(`Text "${fields.id}" takes its aria-label from typed relation accessibility`)
  write('kind', 'text')
  semantic(write)
  write('identity', identity)
  write('accessibility', accessibility)
  write('block', measured)
  write('measurement', block ? 'prepared' : 'fallback')
  if (block) {
    write('prepared', true)
    write('preparedLines', block.lineBlocks.map(line => line.runs))
  }
  write('fontWeight', weight)
  write('letterSpacing', spacing)
  write('display', display)
  write('textLayout', textLayout)
}

export function documentContent(fields: {
  id: string
  role: SceneRole
  nonPaint?: DocumentMark['nonPaint']
  channels?: SemanticChannels
}, svg: string): DocumentMark {
  return attachSceneNodeSerialization(collectMarkFields<DocumentMark>(write => visitDocumentContentFields(fields, write)), svg)
}

export function documentText(fields: {
  id: string
  element: 'title' | 'description'
  text: string
  domId?: string
}): DocumentMark {
  const tag = fields.element === 'title' ? 'title' : 'desc'
  const idAttr = fields.domId ? ` id="${escapeAttr(fields.domId)}"` : ''
  return attachSceneNodeSerialization(
    collectMarkFields<DocumentMark>(write => visitDocumentTextFields(fields, write)),
    `<${tag}${idAttr}>${escapeXml(fields.text)}</${tag}>`,
  )
}

export function definitions(
  fields: {
    id: string
    markerResources?: readonly MarkerDescriptor[]
    gradientResources?: readonly LinearGradientDescriptor[]
  },
  crisp: string,
): DocumentMark {
  return attachSceneNodeSerialization(collectMarkFields<DocumentMark>(write => visitDefinitionsFields(fields, write)), crisp)
}

export function documentClose(): DocumentMark {
  return attachSceneNodeSerialization(collectMarkFields<DocumentMark>(visitDocumentCloseFields), '</svg>')
}

export function visitDocumentContentFields(fields: Parameters<typeof documentContent>[0], write: MarkFieldWrite): void {
  write('kind', 'document'); write('element', 'content'); visitSpreadFields(fields, write)
}
export function visitDocumentTextFields(fields: Parameters<typeof documentText>[0], write: MarkFieldWrite): void {
  write('kind', 'document'); write('role', 'chrome'); visitSpreadFields(fields, write)
}
export function visitDefinitionsFields(fields: Parameters<typeof definitions>[0], write: MarkFieldWrite): void {
  write('kind', 'document'); write('role', 'defs'); write('element', 'definitions'); visitSpreadFields(fields, write)
}
export function visitDocumentCloseFields(write: MarkFieldWrite): void {
  write('kind', 'document'); write('id', 'svg-close'); write('role', 'chrome'); write('element', 'close')
}
export function visitDocumentOpenFields(fields: Pick<Parameters<typeof documentOpen>[0], 'id'>, write: MarkFieldWrite): void {
  write('kind', 'document'); write('element', 'open'); write('id', fields.id); write('role', 'prelude')
}

export { indentLines } from './serialization.ts'

export function group(fields: {
  id: string
  role: SceneRole
  owner?: SceneOwner
  visibility?: 'conditional'
  transform?: SceneTransform
  open: string
  close: string
  children: Array<{ node: SceneNode; indent: number }>
  join?: string
  channels?: SemanticChannels
  paint?: GroupMark['paint']
}): GroupMark {
  const sourceOpen = fields.open, close = fields.close, join = fields.join ?? '\n'
  const emitted = assertInertGroup({ id: fields.id, open: sourceOpen, close, join, transform: fields.transform })
  const identity = semanticIdentityForSvg(sourceOpen, fields)
  const paint = fields.paint, opacity = paint?.opacity, fill = paint?.fill
  const cascade = paint && [
    ...(opacity !== undefined ? [`opacity="${escapeAttr(opacity)}"`] : []),
    ...(fill !== undefined ? [`fill="${escapeAttr(fill)}"`] : []),
  ].join(' ')
  const painted = cascade ? sourceOpen.replace(/^(\s*<g)\b/, `$1 ${cascade}`) : sourceOpen
  const owner = fields.owner ?? { id: identity.id, role: identity.role }
  // A mark can participate in more than one document. Ownership belongs to
  // this composition, so never mutate a caller's reusable child in place.
  const children = fields.children.map(child => {
    if (child.node.owner || child.node.kind === 'document' || child.node.kind === 'group') return child
    let node: SceneNode
    if (deferredTerminalProjectionInput(child.node)) {
      // A spread would materialize the terminal-only payload. Preserve the
      // enumerable property's position and install a getter for this copy.
      const copied: Record<string, unknown> = {}
      for (const key of Object.keys(child.node)) copied[key] = key === 'terminalProjection' ? undefined : (child.node as unknown as Record<string, unknown>)[key]
      copied.owner = owner
      node = copied as unknown as ConnectorMark
      copyDeferredTerminalProjection(child.node, node)
    } else node = { ...child.node, owner }
    if (hasSceneNodeSerialization(child.node)) transferSceneNodeSerialization(child.node, node)
    return { ...child, node }
  })
  // Relation accessibility belongs to the typed ConnectorMark. Composite
  // wrappers may carry grouping metadata, but must not create a second ARIA
  // relation beside the connector authority. The writer serializes a group
  // from its open tag, children and close tag.
  const open = canonicalizeSceneNodeSerialization(ensureSvgIdentity(painted, identity))
  const result = admitWritableSceneNode(collectMarkFields<GroupMark>(write => visitGroupMarkFields(fields, open, close, children, join, identity, owner, paint, write)))
  groupEmission.set(result, Object.freeze({ open, opacity, ...emitted, style: emitted.style || fill !== undefined }))
  return result
}

export function visitGroupMarkFields<C, S>(
  fields: Pick<GroupMark, 'id' | 'role' | 'channels' | 'visibility' | 'transform'>,
  open: S, close: S, children: C, join: string, identity: SvgSemanticIdentity,
  owner: SceneOwner, paint: GroupMark['paint'], write: MarkFieldWrite,
): void {
  write('kind', 'group')
  write('id', fields.id)
  write('role', fields.role)
  write('open', open)
  write('close', close)
  write('children', children)
  write('join', join)
  write('channels', fields.channels)
  write('identity', identity)
  write('owner', owner)
  if (fields.visibility) write('visibility', fields.visibility)
  if (fields.transform) write('transform', fields.transform)
  if (paint) write('paint', paint)
}

export function documentOpen(fields: {
  id: string
  width: number
  height: number
  colors: DiagramColors
  transparent: boolean
  font: string
  hasMonoFont: boolean
  extraCss?: string
  /** The root's `max-width` cap (`SvgOpenTagOverrides.maxWidth`), if written. */
  maxWidth?: number
}, svg: string): DocumentMark {
  return attachSceneNodeSerialization(collectMarkFields<DocumentMark>(write => visitDocumentOpenFields(fields, write)), svg)
}

/** Lower bounded, source-owned icon paths without recovering geometry from SVG.
 * Each path carries the paint; the group's open tag carries hooks and the
 * transform only. */
export type PathArtworkFields<Path = string, Slot = string> = {
  id: string
  paths: readonly Path[]
  open: Slot
  paint: MarkPaint
  transform?: SceneTransform
  owner?: SceneOwner
  channels?: SemanticChannels
  join?: string
  indent?: number
}

export function pathArtwork(fields: PathArtworkFields): GroupMark {
  return drawPathArtwork({ shape, group }, fields)
}

/** The mark constructors as a family's drawing factory: each drawn mark
 * holds its written numbers (see writtenShapeFields). */
export const writtenMarks = {
  ...{ documentOpen, documentContent, documentText, definitions, documentClose, group },
  shape: (fields: Parameters<typeof shape>[0]) => shape(writtenShapeFields(fields)),
  text,
  connector: (fields: ConnectorFields) => connector(writtenConnectorFields(fields)),
  pathArtwork: (fields: PathArtworkFields): GroupMark => drawPathArtwork({ shape: writtenMarks.shape, group }, fields),
}

/** Original artwork field program. A closed consumer supplies its actual
 * source path operation and opaque shell slots; only the compatibility sink
 * asks for literal d/open/close values. No path parser or schema copy. */
export interface PathArtworkProgramFactory<Path, Slot, T, G> {
  shape(fields: ShapeMarkFields<{ kind: 'path'; d: Path }>): T
  group(fields: Omit<Parameters<typeof group>[0], 'children' | 'open' | 'close'> & { open: Slot; close: Slot; children: Array<{ node: T; indent: number }> }): G
}
export function drawPathArtworkProgram<Path, Slot, T, G>(factory: PathArtworkProgramFactory<Path, Slot, T, G>, fields: PathArtworkFields<Path, Slot>, close: Slot): G {
  return factory.group({
    id: fields.id, role: 'icon', open: fields.open, close,
    ...(fields.transform ? { transform: fields.transform } : {}),
    ...(fields.owner ? { owner: fields.owner } : {}),
    ...(fields.channels ? { channels: fields.channels } : {}),
    join: fields.join ?? '',
    children: fields.paths.map((path, index) => ({
      indent: fields.indent ?? 0,
      node: factory.shape({ id: semanticChildId(fields.id, 'path', index), role: 'icon',
        geometry: { kind: 'path', d: path }, paint: fields.paint,
        ...(fields.owner ? { owner: fields.owner } : {}),
      }),
    })),
  })
}
/** Share icon lowering with the immediate direct-drawing writer. */
export function drawPathArtwork<T, G>(factory: {
  shape(fields: Parameters<typeof shape>[0]): T
  group(fields: Omit<Parameters<typeof group>[0], 'children'> & { children: Array<{ node: T; indent: number }> }): G
}, fields: PathArtworkFields): G {
  return drawPathArtworkProgram(factory, fields, '</g>')
}
