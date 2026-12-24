import { paintMetadataInputsStable } from '../shared/paint-metadata.ts'
export { paintMetadataInputsStable } from '../shared/paint-metadata.ts'
import { isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { crossesHeaderBesideTitle } from '../graph-group-header.ts'
/** Shared sufficient written paint supports. This is optional placement
 * admission, never a paint certificate or a new geometric exception. */
import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../types.ts'
import type { Geometry, MarkPaint } from '../scene/ir.ts'
import { inflateRectangle, rectangleFromEdges, rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../shared/svg-number.ts'
import { graphEdgePathProjection, type GraphRouteInput } from '../graph-connectors.ts'
import { expandSceneBounds, paintedStrokeExtent, visitTypedPathSegments } from '../scene/bounds.ts'
import { ownsLayoutRouteInputs, routeMarkerPaintRegions } from './route-marker-clearance.ts'
import { tryParseCssColor } from '../shared/color-math.ts'
import { pillMeetsGeometryGroupFrame } from './label-conflicts.ts'
import { labelRectangle, labelHaloExtension, labelHaloMeetsShaft, labelHaloRectangle } from '../shared/edge-label-geometry.ts'
import { MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES, type LabelMetricsStyle } from './route-geometry.ts'
import { recordRevision, sameRevision, type RecordRevision } from '../shared/record-revision.ts'
export type GraphPaintEdge = GraphRouteInput & Pick<PositionedEdge, 'animate' | 'label' | 'labelContent' | 'labelBlock' | 'labelPosition'>
export type GraphPaintStyle = LabelMetricsStyle & { nodeLineWidth?: number; cornerRadius?: number; nodeFillColor?: string; nodeBorderColor?: string }
// An optional move needs a sufficient separator, and boxesMeet's error term
// already covers the renderer's decimal emission, so body and header ink is
// measured on layout numbers. A route's points still need their written
// values here: whether a segment is axis-aligned (and so has the
// orthogonal-shaft ink model) is decided on the coordinates the renderer
// emits, and two raw coordinates that differ only past twelve significant
// digits are written as one.
const writtenPoint = (point: Point): Point => ({ x: Number(formatSvgNumber(point.x)), y: Number(formatSvgNumber(point.y)) })
export const finiteBox = (box: Rectangle | undefined): box is Rectangle => !!box && [box.x, box.y, box.right, box.bottom].every(Number.isFinite) && box.x <= box.right && box.y <= box.bottom
export const boxesMeet = (a: Rectangle, b: Rectangle): boolean => {
  // Preserve the incoming conservative arithmetic/serialization separator.
  const error = (Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.right) + Math.abs(a.bottom) + Math.abs(b.x) + Math.abs(b.y) + Math.abs(b.right) + Math.abs(b.bottom)) * 1e-10 + 1e-9
  return !Number.isFinite(error) || a.x < b.right + error && b.x < a.right + error && a.y < b.bottom + error && b.y < a.bottom + error
}

function shaftPaint(edge: GraphPaintEdge, style: GraphPaintStyle): MarkPaint {
  return { stroke: edge.inlineStyle?.stroke ?? style.edgeStrokeColor ?? 'var(--_line)',
    strokeWidth: formatSvgNumericAttribute('stroke-width', edge.inlineStyle?.['stroke-width'] ?? String((style.lineWidth ?? 1) * (edge.style === 'thick' ? 2 : 1))) }
}

/** Occupied paint on a continuous orthogonal shaft. SVG butt caps end at the
 * terminal coordinate; a right-angle miter fills the half-width square at
 * its vertex. Unresolved widths, curved and dashed paths have no such model. */
/** Whether a written shaft of a route along `points` meets a group's header
 * band paint other than by the one admitted crossing: a vertical shaft of a
 * route entering or leaving the group, edge to edge beside the title
 * (crossesHeaderBesideTitle). Placement admission reads this for every
 * staged shaft. */
export function shaftBreaksHeader(shaft: Rectangle, band: Rectangle, group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock'>, points: readonly Point[], style: object): boolean {
  return boxesMeet(shaft, band) && !(shaft.right - shaft.x < shaft.bottom - shaft.y && points.length > 1
    && crossesHeaderBesideTitle(group, points[0]!, points.at(-1)!, (shaft.x + shaft.right) / 2, shaft.y, shaft.bottom, style))
}

export function orthogonalShaftInk(edge: GraphPaintEdge, style: GraphPaintStyle): Rectangle[] | undefined {
  if (edge.style === 'invisible') return []
  if (edge.curve || style.edgeBendRadius || edge.animate || edge.style === 'dotted') return undefined
  const color = edge.inlineStyle?.stroke ?? style.edgeStrokeColor
  if (color && color !== 'none' && color !== 'transparent' && !tryParseCssColor(color)) return undefined
  const half = paintedStrokeExtent(shaftPaint(edge, style), false)
  if (half === undefined) return undefined
  const boxes: Rectangle[] = []
  if (half === 0 || edge.points.length < 2) return boxes
  let a = writtenPoint(edge.points[0]!), previousVertical: boolean | undefined
  if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) return undefined
  for (let i = 1; i < edge.points.length; i++) {
    const b = writtenPoint(edge.points[i]!)
    if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) return undefined
    if (a.x === b.x && a.y === b.y) continue
    const vertical = a.x === b.x
    if (!vertical && a.y !== b.y) return undefined
    if (previousVertical !== undefined && previousVertical !== vertical) {
      boxes.push(rectangleFromEdges(a.x - half, a.y - half, a.x + half, a.y + half))
    }
    boxes.push(vertical ? rectangleFromEdges(a.x - half, Math.min(a.y, b.y), a.x + half, Math.max(a.y, b.y))
      : rectangleFromEdges(Math.min(a.x, b.x), a.y - half, Math.max(a.x, b.x), a.y + half))
    a = b
    previousVertical = vertical
  }
  return boxes
}

// Keep the projection in step with orthogonalShaftInk and shaftPaint.
// A staged route can differ from edge.points. Even a frozen points array
// may contain mutable coordinates.
function shaftRevision(edge: GraphPaintEdge, points: readonly Point[], style: GraphPaintStyle) {
  const xy: number[] = []
  for (const point of points) xy.push(point.x, point.y)
  return { points, xy, paint: edge.style, curve: edge.curve, animate: edge.animate,
    stroke: edge.inlineStyle?.stroke, width: edge.inlineStyle?.['stroke-width'],
    radius: style.edgeBendRadius, color: style.edgeStrokeColor, line: style.lineWidth }
}

function sameShaft(prior: ReturnType<typeof shaftRevision>, edge: GraphPaintEdge, style: GraphPaintStyle, points = prior.points): boolean {
  if (prior.paint !== edge.style || prior.curve !== edge.curve || prior.animate !== edge.animate
    || prior.stroke !== edge.inlineStyle?.stroke || prior.width !== edge.inlineStyle?.['stroke-width']
    || prior.radius !== style.edgeBendRadius || prior.color !== style.edgeStrokeColor || prior.line !== style.lineWidth
    || prior.xy.length !== 2 * points.length) return false
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!
    if (!Object.is(prior.xy[2 * i], point.x) || !Object.is(prior.xy[2 * i + 1], point.y)) return false
  }
  return true
}

type Shaft<Reference, Anchor, Revision> = ReturnType<typeof shaftRevision> & {
  reference: Reference
  ink?: Rectangle[]
  revision?: Revision
  anchor?: Anchor
  certificate?: PositionedEdge['routeCertificate']
  hasCertificate: boolean
}

const shaftWork = (edge: GraphPaintEdge, points: readonly Point[]) => 16 + 16 * points.length + 4 * (edge.inlineStyle?.['stroke-width']?.length ?? 0)

/** Caller-owned inputs are measured live. The two layout finishers replace
 * only routes, anchors and certificates. Preserve their original budget misses
 * even for changes that don't affect ink. With an arbitrary payment callback
 * keep the complete charge validator. */
export function labelShafts(edges: readonly PositionedEdge[], style: GraphPaintStyle, pay?: (units: number) => boolean, writes?: 'route-finishing') {
  return labelGeometryShafts({ read: (edge: PositionedEdge) => edge, owned: () => ownsLayoutRouteInputs(edges, style),
    pointsReference: (_edge, points) => points, anchorReference: edge => edge.labelPosition,
    hasCertificate: edge => 'routeCertificate' in edge,
    revision: edge => recordRevision(edge, 'points'), sameRevision: (revision, edge) => sameRevision(revision, edge, 'points'),
  }, style, pay, writes)
}

/** Geometry and source reference decisions have separate owners. An opaque
 * publication token must distinguish same-coordinate replacements and roll
 * back with its real producer; it is never inferred from numeric equality. */
export interface LabelShaftGeometry<Edge, Reference, Anchor, Revision> {
  read(edge: Edge): GraphPaintEdge & Pick<PositionedEdge, 'routeCertificate'>
  owned(): boolean
  pointsReference(edge: Edge, points: readonly Point[]): Reference
  anchorReference(edge: Edge): Anchor
  hasCertificate(edge: Edge): boolean
  revision(edge: Edge): Revision
  sameRevision(revision: Revision, edge: Edge): boolean
}

export function labelGeometryShafts<Edge, Reference, Anchor, Revision>(access: LabelShaftGeometry<Edge, Reference, Anchor, Revision>, style: GraphPaintStyle, pay?: (units: number) => boolean, writes?: 'route-finishing') {
  const retained = access.owned() ? new Map<Edge, Shaft<Reference, Anchor, Revision>>() : undefined
  return (edge: Edge, points = access.read(edge).points): Rectangle[] | undefined => {
    const data = access.read(edge), reference = access.pointsReference(edge, points)
    const cache = retained && access.owned() ? retained : undefined
    const prior = cache?.get(edge)
    const paid = prior !== undefined && prior.reference === reference && (!pay || (prior.revision !== undefined ? access.sameRevision(prior.revision, edge)
      : prior.anchor === access.anchorReference(edge) && prior.certificate === data.routeCertificate && prior.hasCertificate === access.hasCertificate(edge)))
    if (paid && sameShaft(prior, data, style, points)) return prior.ink
    if (!paid && pay && !pay(shaftWork(data, points))) return undefined
    const ink = orthogonalShaftInk(points === data.points ? data : { ...data, points }, style)
    cache?.set(edge, { ...shaftRevision(data, points, style), reference, ink,
      revision: pay && !writes ? access.revision(edge) : undefined,
      anchor: access.anchorReference(edge), certificate: data.routeCertificate, hasCertificate: access.hasCertificate(edge) })
    return ink
  }
}
/** Optional movement needs a sufficient separator, not another collision
 * certifier. Unknown paint/geometry or overlapping conservative supports keep
 * the original layout; every segment and endpoint resource is retained. */
export function edgeInk(edge: GraphPaintEdge, style: GraphPaintStyle, work: () => boolean, writtenShafts?: Rectangle[]): { shafts: Rectangle[]; markers: NonNullable<ReturnType<typeof routeMarkerPaintRegions>>; label?: Rectangle } | undefined {
  if (edge.style === 'invisible') return { shafts: [], markers: [] }
  if (edge.points.length > MAX_PREFERENCE_NODES * MAX_PREFERENCE_EDGES) return undefined
  if (style.edgeBendRadius !== undefined && !(Number.isFinite(style.edgeBendRadius) && style.edgeBendRadius >= 0)) return undefined
  // renderEdge forwards these two authored fields; connector paint defaults
  // are butt caps and miter joins (limit four), owned by paintedStrokeExtent.
  const paint = shaftPaint(edge, style)
  const extent = paintedStrokeExtent(paint, edge.points.length > 2 || !!edge.curve || (style.edgeBendRadius ?? 0) > 0)
  if (extent === undefined || edge.points.length < 2) return undefined
  if ((edge.hasArrowStart || edge.hasArrowEnd) && paintedStrokeExtent({ ...paint, stroke: 'black' }, false) === undefined) return undefined
  const supports = writtenShafts ?? []
  const include = (box: Rectangle): boolean => {
    if (!work()) return false
    const support = expandSceneBounds(box, extent)
    if (!finiteBox(support)) return false
    if (extent > 0) supports.push(support)
    return true
  }
  const projection = graphEdgePathProjection(edge, style)
  if (projection) {
    if (!visitTypedPathSegments(formatSvgNumericAttribute('d', projection.geometry.d), segment => include(segment.bounds), work)) return undefined
  } else if (!writtenShafts) {
    const points = edge.points.map(writtenPoint)
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1]!, b = points[index]!
      if (!include(rectangleFromEdges(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)))) return undefined
    }
  }
  const markers = routeMarkerPaintRegions(edge, style)
  if (!markers) return undefined
  for (const marker of markers) if (!work() || !finiteBox(marker.bounds)) return undefined
  const rect = labelRectangle(edge, style)
  const halo = rect ? labelHaloExtension(edge, style.lineWidth ?? 1) : 0
  const label = rect ? inflateRectangle(rect, halo) : undefined
  if (label && !finiteBox(label)) return undefined
  return { shafts: supports, markers, ...(label ? { label } : {}) }
}


import { shapeOutline } from '../shape-outline.ts'
import { shapePaintBounds } from '../scene/bounds.ts'
import type { ShapeRoutingInput } from '../shape-outline.ts'
import { STROKE_WIDTHS } from '../styles.ts'

/** Unowned callers can run code from a property read or write. Optional
 * paint-based moves require plain data throughout the geometry and style. */
export function labelPaintInputsStable(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: GraphPaintStyle, pay?: (units: number) => boolean): boolean {
  if (ownsLayoutRouteInputs(edges, style)) return true
  return paintMetadataInputsStable([nodes, edges, groups, style], pay)
}

/** A settled graph proposal owns this snapshot. Labels stay live; the route
 * owner refreshes its changed shaft and markers before publishing a channel. */
/** Two straight shaft supports cross at right angles, each strictly through
 *  the other's interior. A bend's miter square is never such a support. */
function properCrossing(a: Rectangle, b: Rectangle): boolean {
  const wide = (box: Rectangle): boolean => box.right - box.x > box.bottom - box.y
  const tall = (box: Rectangle): boolean => box.bottom - box.y > box.right - box.x
  const through = (h: Rectangle, v: Rectangle): boolean => wide(h) && tall(v) && v.x > h.x && v.right < h.right && h.y > v.y && h.bottom < v.bottom
  return through(a, b) || through(b, a)
}

type LabelDrawing = { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }
type Payment = (units: number) => boolean

/** Phase A C4 compatibility: the former walk charged each visited value and
 * own key. Remove this charge at the reviewed C4 cutover. */
function c4MetadataCompatibilityUnits(roots: readonly unknown[]): number {
  const pending = [...roots], seen = new Set<object>()
  let units = 0
  while (pending.length) {
    units++
    const value = pending.pop()
    if (value === null || typeof value !== 'object' || seen.has(value)) continue
    seen.add(value)
    const keys = [...Object.getOwnPropertyNames(value), ...Object.getOwnPropertySymbols(value)]
    units += keys.length
    for (const key of keys) pending.push((value as Record<PropertyKey, unknown>)[key])
  }
  return units
}

/** Private C4 input, after terminal repair. The label policy reads detached
 * geometry and can only replace seats. The original records still carry the
 * exact alias graph (including anchors) charged by each stability walk. */
export function fixedLabelGeometry(original: LabelDrawing, originalStyle: GraphPaintStyle) {
  if (customTextMeasurementActive() || ownsLayoutRouteInputs(original.edges, originalStyle)
    || !original.edges.some(edge => edge.label && edge.labelPosition && edge.points.length >= 2)
    || original.edges.some(edge => edge.label && (!edge.labelBlock || !isImmutablePixelTextPart(edge.labelBlock)))) return undefined
  const style = Object.freeze({ ...originalStyle })
  const paintOf = (item: PositionedNode | PositionedGroup | PositionedEdge) => item.inlineStyle && Object.freeze({ ...item.inlineStyle })
  const nodes = original.nodes.map(card => Object.freeze({
    id: card.id, label: card.label, shape: card.shape, x: card.x, y: card.y, width: card.width, height: card.height, inlineStyle: paintOf(card),
  }))
  const frames = (source: PositionedGroup[]): PositionedGroup[] => {
    const groups = source.map(frame => Object.freeze({
      id: frame.id, label: frame.label, x: frame.x, y: frame.y, width: frame.width, height: frame.height,
      headerHeight: frame.headerHeight, concurrencyRegion: frame.concurrencyRegion, inlineStyle: paintOf(frame), children: frames(frame.children),
    }))
    Object.freeze(groups)
    return groups
  }
  const groups = frames(original.groups), writers = new Map<PositionedEdge, (point: Point) => void>()
  const pointOf = ({ x, y }: Point) => Object.freeze({ x, y })
  let changes = 0
  const edges = original.edges.map(owner => {
    const points = owner.points.map(pointOf)
    Object.freeze(points)
    let at = owner.labelPosition && pointOf(owner.labelPosition)
    const edge = Object.freeze({
      id: owner.id, edgeIndex: owner.edgeIndex, source: owner.source, target: owner.target, points,
      style: owner.style, inlineStyle: paintOf(owner), curve: owner.curve, animate: owner.animate,
      hasArrowStart: owner.hasArrowStart, hasArrowEnd: owner.hasArrowEnd, startMarker: owner.startMarker, endMarker: owner.endMarker,
      label: owner.label, labelBlock: owner.label ? owner.labelBlock : undefined, get labelPosition() { return at },
    })
    writers.set(edge, point => { at = pointOf(point); owner.labelPosition = point; changes++ })
    return edge
  })
  Object.freeze(nodes)
  Object.freeze(edges)
  const positioned = Object.freeze({ nodes, groups, edges })
  const compatibilityUnits = c4MetadataCompatibilityUnits([original.nodes, original.edges, original.groups, originalStyle])
  const rescue = (pay: Payment) => {
    if (!pay(compatibilityUnits)) return undefined
    const retained = new Map<PositionedEdge, Rectangle[]>()
    const shafts = (edge: PositionedEdge) => {
      if (!writers.has(edge) || !pay(shaftWork(edge, edge.points))) return undefined
      const prior = retained.get(edge)
      if (prior) return prior
      const ink = orthogonalShaftInk(edge, style)
      if (ink) {
        for (const box of ink) Object.freeze(box)
        Object.freeze(ink)
        retained.set(edge, ink)
      }
      return ink
    }
    // Rescue resets the last-coordinate cache for every subject. No staged
    // routes or channel repairs are available through this view.
    const measureClearance = () => {
      const access = labelSeatGeometry(nodes, edges, groups, style)
      const { nodes: cards, edges: routes, groups: frames } = access
      if (!pay(16) || !pay(compatibilityUnits)) return undefined
      return measureLabelGeometryPaintBody(access, cards, routes, frames, style, pay, shafts, true)?.clear
    }
    return { shafts, measureClearance }
  }
  return { positioned, style, rescue, commit: (edge: PositionedEdge, point: Point) => writers.get(edge)!(point), revision: () => changes }
}

export function labelSeatPaintContext(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: GraphPaintStyle & { groupLineWidth?: number; groupCornerRadius?: number }, pay: (units: number) => boolean, measuredShafts?: ReturnType<typeof labelShafts>, pass?: 'graph-rescue') {
  return measureLabelSeatPaint(nodes, edges, groups, style, pay, measuredShafts, pass)
}

function measureLabelSeatPaint(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: GraphPaintStyle & { groupLineWidth?: number; groupCornerRadius?: number }, pay: (units: number) => boolean, measuredShafts?: ReturnType<typeof labelShafts>, fixedInputs?: boolean | 'graph-rescue') {
  return measureLabelGeometryPaint(labelSeatGeometry(nodes, edges, groups, style), style, pay, measuredShafts, fixedInputs === 'graph-rescue' ? fixedInputs : !!fixedInputs)
}

function labelSeatGeometry(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: GraphPaintStyle): LabelPaintGeometry<PositionedNode, PositionedEdge, PositionedGroup, RecordRevision> {
  return { nodes, edges, groups, id: node => node.id, shape: node => node, edge: edge => edge,
    group: group => group, children: group => group.children,
    owned: () => ownsLayoutRouteInputs(edges, style),
    revision: edge => recordRevision(edge, 'labelPosition'), sameRevision: (revision, edge) => sameRevision(revision, edge, 'labelPosition'),
  }
}

export type LabelPaintRoute = GraphPaintEdge & Pick<PositionedEdge, 'routeCertificate' | 'source' | 'target' | 'id'>
export type LabelPaintGroup = Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock' | 'concurrencyRegion' | 'inlineStyle'>
export interface LabelPaintGeometry<Node, Edge, Group, Revision> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): LabelPaintRoute
  group(group: Group): LabelPaintGroup
  children(group: Group): readonly Group[]
  owned(): boolean
  revision(edge: Edge): Revision
  sameRevision(revision: Revision, edge: Edge): boolean
}

/** Same sufficient paint supports and finite work policy over actual handles.
 * The owner supplies stability/revision authority; a staged unregistered peer
 * roster does not acquire the execution-owned fast path. */
export function measureLabelGeometryPaint<Node, Edge, Group, Revision>(access: LabelPaintGeometry<Node, Edge, Group, Revision>, style: GraphPaintStyle & { groupLineWidth?: number; groupCornerRadius?: number }, pay: Payment, measuredShafts?: (edge: Edge, points: readonly Point[]) => Rectangle[] | undefined, fixedInputs?: boolean | 'graph-rescue') {
  const { nodes, edges, groups } = access
  if (!pay(16)) return undefined
  return measureLabelGeometryPaintBody(access, nodes, edges, groups, style, pay, measuredShafts, fixedInputs)
}

function measureLabelGeometryPaintBody<Node, Edge, Group, Revision>(access: LabelPaintGeometry<Node, Edge, Group, Revision>, nodes: readonly Node[], edges: readonly Edge[], groups: readonly Group[], style: GraphPaintStyle & { groupLineWidth?: number; groupCornerRadius?: number }, pay: Payment, measuredShafts?: (edge: Edge, points: readonly Point[]) => Rectangle[] | undefined, fixedInputs?: boolean | 'graph-rescue') {
  const bodies: Rectangle[] = [], headers: Rectangle[] = [], headerGroups: Group[] = []
  const routes = new Map<Edge, NonNullable<ReturnType<typeof edgeInk>>>()
  const orthogonal = new Set<Edge>()
  const owned = access.owned()
  // Graph rescue replaces only the anchor on a labelled edge. Its channel
  // repairs reroute unlabelled edges only. Keep the same last-coordinate
  // hits and charges; route shortening still needs the full revision.
  const fixedLabels = fixedInputs === 'graph-rescue' ? owned : !!fixedInputs
  type Measured = { x: number; y: number; box: Rectangle }
  const labels = new Map<Edge, Measured | Measured & { revision: Revision
    block?: PositionedEdge['labelBlock']; text?: string; paint: PositionedEdge['style']; width?: number
    points: readonly Point[]; certificate: PositionedEdge['routeCertificate'] }>()
  const geometryWork = (g: Geometry): boolean => {
    if (!pay(32)) return false
    if (g.kind === 'compound') return pay(g.children.length + 1) && g.children.every(geometryWork)
    if (g.kind === 'path') return pay(6 * g.d.length + 16)
    if (g.kind === 'polygon' || g.kind === 'polyline') return pay(g.points.length * (2 * 384 + 4) + 4)
    // The scalar shape vocabulary has at most eight numeric fields. Each
    // finite Number spelling is at most 324 characters; reserve formatting,
    // record slots and the shared bounds owner's fixed scalar visits first.
    return pay(8 * 384 + 32)
  }
  for (const at of nodes) {
    const node = access.shape(at), id = access.id(at)
    const width = node.inlineStyle?.['stroke-width'] ?? String(style.nodeLineWidth ?? STROKE_WIDTHS.innerBox)
    // Canonical shape construction has a fixed finite vocabulary; its
    // constructed fields/path are charged separately before numeric/bounds work.
    if (!pay(512 + width.length * 6 + id.length)) return undefined
    const piece = shapeOutline(node, { fill: node.inlineStyle?.fill ?? style.nodeFillColor ?? 'var(--_node-fill)', stroke: node.inlineStyle?.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)', strokeWidth: formatSvgNumericAttribute('stroke-width', width) }, style.cornerRadius)
    if (!geometryWork(piece.geometry)) return undefined
    // A label obstacle covers the full border. Dashes can remove ink from this envelope.
    const box = shapePaintBounds(piece.geometry, piece.paint, piece.childPaints)
    if (!finiteBox(box)) return undefined
    bodies.push(box)
  }
  let frames = 0
  const visit = (items: readonly Group[], depth = 0): boolean => {
    if (depth > 64 || !pay(items.length + 1)) return false
    for (const at of items) {
      const group = access.group(at)
      frames++
      const height = group.concurrencyRegion ? 0 : group.headerHeight ?? group.height
      const width = group.inlineStyle?.['stroke-width'] ?? String(style.groupLineWidth ?? STROKE_WIDTHS.innerBox)
      if (!pay(8 * 384 + width.length * 6 + 88) || !Number.isFinite(height) || height < 0 || style.groupCornerRadius !== undefined && !(Number.isFinite(style.groupCornerRadius) && style.groupCornerRadius >= 0)) return false
      if (height > 0) {
        const geometry: Geometry = { kind: 'rect', x: group.x, y: group.y, width: group.width, height }
        const paint: MarkPaint = { fill: 'black', stroke: group.inlineStyle?.stroke ?? 'black', strokeWidth: formatSvgNumericAttribute('stroke-width', width) }
        // A known sharp header has only right-angle joins, whose per-axis
        // reach is half the stroke width. Separately written rounded arcs can
        // lose tangent agreement; retain the generic miter support for those.
        let box: Rectangle | undefined
        if (style.groupCornerRadius === 0) box = shapePaintBounds(geometry, paint)
        else {
          const extent = paintedStrokeExtent(paint, true)
          const fill = shapePaintBounds(geometry, { fill: 'black', stroke: 'none' })
          if (extent === undefined || !finiteBox(fill)) return false
          box = expandSceneBounds(fill, extent)
        }
        if (!finiteBox(box)) return false
        headers.push(box)
        headerGroups.push(at)
      }
      if (!visit(access.children(at), depth + 1)) return false
    }
    return true
  }
  if (!visit(groups)) return undefined
  const refreshRoute = (owner: Edge, points = access.edge(owner).points): boolean => {
    const data = access.edge(owner), edge = points === data.points ? data : { ...data, points }
    if (edge.label && !edge.labelPosition) return false
    const width = edge.inlineStyle?.['stroke-width'] ?? ''
    const fields = edge.curve || (style.edgeBendRadius ?? 0) > 0 ? 18 : 4
    const color = edge.inlineStyle?.stroke ?? style.edgeStrokeColor ?? ''
    // Both shaft projection and markerView/factory traverse the route. Reserve
    // their independent numeric writes, contour/model slots and bounded resource
    // construction, including actual source/target/color suffix scans.
    if (!pay(2048 + edge.points.length * (fields * 384 + 32) + width.length * 8 + (edge.label?.length ?? 0) * 12 + (color.length + edge.source.length + edge.target.length + (edge.id?.length ?? 0)) * 8)) return false
    const shafts = measuredShafts?.(owner, points)
    const ink = edgeInk(edge, style, () => pay(1), shafts)
    if (!ink) return false
    if (shafts) orthogonal.add(owner)
    else orthogonal.delete(owner)
    routes.set(owner, ink)
    return true
  }
  for (const edge of edges) if (!refreshRoute(edge)) return undefined
  const label = (owner: Edge, point: Point): Rectangle | undefined => {
    const edge = access.edge(owner)
    if (!pay(4)) return undefined
    // With a prepared immutable block, labelRect reads only its two
    // dimensions and the anchor. The halo adds the stroke class and width.
    // Keep route/certificate changes as misses for the existing work ledger.
    const prior = labels.get(owner)
    if (prior && prior.x === point.x && prior.y === point.y) {
      if (!('revision' in prior)) return prior.box
      if (prior.width === style.lineWidth) {
        if (owned && prior.block && prior.block === edge.labelBlock && prior.text === edge.label && prior.paint === edge.style
          && prior.points === edge.points && prior.certificate === edge.routeCertificate) return prior.box
        if (access.sameRevision(prior.revision, owner)) return prior.box
      }
    }
    if (!pay(64 + (edge.label?.length ?? 0) * 12)) return undefined
    const rect = labelRectangle({ ...edge, labelPosition: point }, style)
    if (!rect) return undefined
    const halo = labelHaloRectangle(rect, labelHaloExtension(edge, style.lineWidth ?? 1))
    const box = rectangleFromEdges(halo.x, halo.y, halo.right, halo.bottom)
    if (!finiteBox(box) || !pay(6)) return undefined
    if (fixedLabels) labels.set(owner, { x: point.x, y: point.y, box })
    else labels.set(owner, { x: point.x, y: point.y, revision: access.revision(owner), box,
      block: edge.labelBlock && Object.isFrozen(edge.labelBlock) ? edge.labelBlock : undefined,
      text: edge.label, paint: edge.style, width: style.lineWidth, points: edge.points, certificate: edge.routeCertificate })
    return box
  }
  // A caption's halo for labelHaloMeetsShaft, sized from its cached box.
  const haloOf = (box: Rectangle): Rectangle => rectangleFromSize(box.x, box.y, box.right - box.x, box.bottom - box.y)
  const protectedHalos = (owner: Edge, blocker: Edge): Rectangle[] | undefined => {
    if (!orthogonal.has(blocker)) return undefined
    const shafts = routes.get(blocker)!.shafts, result = []
    for (const peer of edges) {
      if (!pay(1)) return undefined
      const data = access.edge(peer)
      if (!data.label) continue
      const box = label(peer, data.labelPosition!)
      if (!box) return undefined
      const halo = haloOf(box)
      if (peer === owner || !shafts.some(shaft => labelHaloMeetsShaft(halo, shaft))) result.push(halo)
    }
    return result
  }
  const hitsMarker = (box: Rectangle, ink: NonNullable<ReturnType<typeof edgeInk>>): boolean =>
    ink.markers.some(marker => !pay(1) || !finiteBox(marker.bounds) || boxesMeet(box, marker.bounds))
  const markerContact = (rect: Rectangle): boolean => {
    const box = rectangleFromEdges(rect.x, rect.y, rect.right, rect.bottom)
    for (const ink of routes.values()) if (!pay(1) || hitsMarker(box, ink)) return true
    return false
  }
  const clear = (edge: Edge, point: Point, positions: ReadonlyMap<Edge, Point>, blocked?: Set<Edge>, ignoredLabel?: Edge | ReadonlySet<Edge>): boolean => {
    const box = label(edge, point)
    if (!box) return false
    const halo = haloOf(box)
    for (const obstacle of bodies) if (!pay(1) || boxesMeet(box, obstacle)) return false
    for (const obstacle of headers) if (!pay(1) || boxesMeet(box, obstacle)) return false
    // Nor across a frame line, which the seat rule counts as a group
    // conflict: xmiksay#397's "Notify / page" was rescued off a route onto
    // zone-2's right frame.
    const pill = labelRectangle({ ...access.edge(edge), labelPosition: point }, style)
    if (!pill || !pay(frames + 1) || pillMeetsGeometryGroupFrame(pill, groups, access.group, access.children)) return false
    let labelsClear = true
    for (const other of edges) {
      if (!pay(1)) return false
      const ink = routes.get(other)!
      if (hitsMarker(box, ink)) return false
      if (other === edge) continue
      for (const shaft of ink.shafts) if (!pay(1) || (orthogonal.has(other) ? labelHaloMeetsShaft(halo, shaft) : boxesMeet(box, shaft))) return false
      if (ignoredLabel instanceof Set ? ignoredLabel.has(other) : other === ignoredLabel) continue
      const data = access.edge(other), center = positions.get(other) ?? data.labelPosition
      if (!data.label || !center) continue
      const peer = label(other, center)
      if (!peer) return false
      if (boxesMeet(box, peer)) {
        if (blocked && !blocked.has(other)) { if (!pay(1)) return false; blocked.add(other) }
        labelsClear = false
      }
    }
    return labelsClear
  }
  // A staged solid orthogonal route has one shaft per segment, interleaved
  // with its written right-angle miter supports. Only its own contact segment
  // may touch an endpoint body; stationary foreign captions and glyphs remain
  // obstacles even when the endpoint resources themselves did not move.
  // A shaft inside `retained` ink the route already painted is not new paint.
  // With `crossings`, a shaft may cross a foreign shaft properly (each passes
  // through the other's interior at right angles, away from any bend): the
  // caller has proved the route adds no crossing.
  const clearRoute = (edge: Edge, points: readonly Point[], retained: readonly Rectangle[] = [], crossings = false): boolean => {
    const ink = routes.get(edge), data = access.edge(edge)
    if (!ink || !orthogonal.has(edge) || ink.shafts.length !== 2 * points.length - 3) return false
    for (let index = 0; index < ink.shafts.length; index++) {
      const shaft = ink.shafts[index]!
      if (retained.some(box => shaft.x >= box.x - 1e-9 && shaft.y >= box.y - 1e-9 && shaft.right <= box.right + 1e-9 && shaft.bottom <= box.bottom + 1e-9)) continue
      for (const marker of ink.markers) {
        if (marker.position === 'start' && index === 0 || marker.position === 'end' && index === ink.shafts.length - 1) continue
        if (!pay(1) || !finiteBox(marker.bounds) || boxesMeet(shaft, marker.bounds)) return false
      }
      for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
        const id = access.id(nodes[nodeIndex]!)
        if (id === data.source && index === 0 || id === data.target && index === ink.shafts.length - 1) continue
        if (!pay(1) || boxesMeet(shaft, bodies[nodeIndex]!)) return false
      }
      // A shaft entering or leaving a group may cross its header band edge to
      // edge beside the title (crossesHeaderBesideTitle); any other contact
      // with header paint is refused.
      for (let h = 0; h < headers.length; h++) {
        if (!pay(1)) return false
        if (shaftBreaksHeader(shaft, headers[h]!, access.group(headerGroups[h]!), points, style)) return false
      }
      for (const peer of edges) {
        if (peer === edge) continue
        const other = routes.get(peer)!
        if (!pay(1) || hitsMarker(shaft, other)) return false
        // Aesthetic contraction requires complete separation. This also
        // protects thick parallel shafts, whose paint can overlap while
        // their distinct centerlines have no proper crossing.
        for (const support of other.shafts) if (!pay(1) || boxesMeet(shaft, support) && !(crossings && properCrossing(shaft, support))) return false
        const peerData = access.edge(peer)
        if (peerData.label) {
          const box = label(peer, peerData.labelPosition!)
          if (!box || !pay(1) || labelHaloMeetsShaft(haloOf(box), shaft)) return false
        }
      }
    }
    return true
  }
  const routeShafts = (edge: Edge): readonly Rectangle[] => routes.get(edge)?.shafts ?? []
  return { clear, clearRoute, label, refreshRoute, markerContact, protectedHalos, routeShafts }
}
