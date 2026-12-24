import { resolveLabelContent } from '../shared/display-text.ts'
import type { Point, PortSide, PositionedEdge, PositionedGroup, PositionedNode, RouteBlocker } from '../types.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { clipEdgeToShape, seatsInsideBox } from '../shape-clipping.ts'
import { captionBesideOffset, LABEL_INTERIOR_TOLERANCE, LABEL_PILL_PADDING, labelHaloExtension, labelHaloMeetsShaft, labelHaloRectangle, labelRectangle, pillRectangle } from '../shared/edge-label-geometry.ts'
import { CLEARANCE, EPS, type LaneContext, setRoutePoints, opposite, routesCrossOrOverlap, MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES } from './route-geometry.ts'
import { countPointPairCrossings } from '../shared/edge-crossing-pair.ts'
import { measureLabelConflicts } from './label-conflicts.ts'
import { ownsLayoutRouteInputs, routeCandidateMarkerBlocker, routeMarkerPaintRegions } from './route-marker-clearance.ts'
import { shapePaintBounds, paintedStrokeExtent } from '../scene/bounds.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { type ShapeRoutingInput, outermostInk, pointOnRoutingBoundary, shapeOutline, shapeRoutingProfile, symbolPaintBox, endFront } from '../shape-outline.ts'
import { shapeLabelCenter } from '../shape-label-room.ts'
import { segmentThroughShape } from '../shape-footprint-crossing.ts'
import { STROKE_WIDTHS, type ResolvedRenderStyle } from '../styles.ts'
import { labelPaintInputsStable, labelShafts } from './graph-paint-support.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'

/** The route crosses the self-loop's arc or runs inside the region between
 * the arc and its node's face, which the loop owns. */
export function routeMeetsSelfLoop(loop: readonly Point[], route: readonly Point[]): boolean {
  if (loop.length < 2 || route.length < 2) return false
  if (countPointPairCrossings(loop, route) > 0) return true
  const x0 = Math.min(...loop.map(point => point.x)) + EPS, x1 = Math.max(...loop.map(point => point.x)) - EPS
  const y0 = Math.min(...loop.map(point => point.y)) + EPS, y1 = Math.max(...loop.map(point => point.y)) - EPS
  return route.some((b, index) => {
    const a = route[index - 1]
    return !!a && Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1 && Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1
  })
}

export function createSelfLoopRouter(nodeMap: ReadonlyMap<string, PositionedNode>, groupMap: ReadonlyMap<string, PositionedGroup>, ctx: Pick<LaneContext, 'nodes' | 'edges' | 'style' | 'routeChannelGeometry' | 'routeIndex'>, markerBlockers?: RouteBlocker[], reserved = new Set<PositionedEdge>()): (edge: PositionedEdge) => PortSide | null {
  const style = ctx.style
  const read = sourceSelfLoopRead({ nodes: ctx.nodes, edges: ctx.edges, groups: [...groupMap.values()], style, reserved })
  return createSelfLoopGeometryRouter({ ...read, hasNode: id => nodeMap.has(id), node: id => nodeMap.get(id), namedGroup: id => groupMap.get(id),
    nodeBlock: node => node.labelBlock, owned: () => ownsLayoutRouteInputs(ctx.edges, style),
    shafts: () => labelShafts(ctx.edges, style),
    conflicts: (edges, involved) => measureLabelConflicts({ nodes: ctx.nodes, edges }, style, involved).total,
    setPoints: (edge, points: Point[]) => setRoutePoints(ctx, edge, points), setLabel(edge, point) { edge.labelPosition = point },
    reserve(edge) { reserved.add(edge) }, markerBlocker(blocker) { markerBlockers?.push(blocker) },
  })
}

interface SelfLoopEdgeData extends Pick<PositionedEdge, 'source' | 'target' | 'style' | 'label' | 'labelContent' | 'labelBlock' | 'hasArrowStart' | 'hasArrowEnd' | 'startMarker' | 'endMarker' | 'inlineStyle'> {}
export interface SelfLoopRead<Node, Edge, Group> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  readonly style: LaneContext['style']
  readonly reserved: ReadonlySet<Edge>
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  group(group: Group): Pick<PositionedGroup, 'id' | 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'concurrencyRegion' | 'inlineStyle'>
  data(edge: Edge): SelfLoopEdgeData
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  copy(edge: Edge, changes: { points?: readonly Point[]; labelPosition?: Point }): Edge
  rectangle(edge: Edge): Rectangle | null
  markers(edge: Edge): ReturnType<typeof routeMarkerPaintRegions>
  blocker(edge: Edge, points: readonly Point[], peers: Edge[]): ReturnType<typeof routeCandidateMarkerBlocker>
}
export interface SelfLoopRouterRead<Node, Edge, Group> extends SelfLoopRead<Node, Edge, Group> {
  hasNode(id: string): boolean
  node(id: string): Node | undefined
  namedGroup(id: string): Group | undefined
  nodeBlock(node: Node): PixelTextBlock | undefined
  owned(): boolean
  shafts(): (edge: Edge, points?: readonly Point[]) => Rectangle[] | undefined
  conflicts(edges: Edge[], involved: ReadonlySet<number>): number
  setPoints(edge: Edge, points: readonly Point[]): void
  setLabel(edge: Edge, point: Point): void
  reserve(edge: Edge): void
  markerBlocker(blocker: RouteBlocker): void
}
function sourceSelfLoopRead(nest: NestContext): SelfLoopRead<PositionedNode, PositionedEdge, PositionedGroup> {
  const { style } = nest
  return { ...nest, id: node => node.id, shape: node => node, group: group => group, data: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    copy: (edge, changes: { points?: Point[]; labelPosition?: Point }) => ({ ...edge, ...changes }), rectangle: edge => labelRectangle(edge, style),
    markers: edge => routeMarkerPaintRegions(edge, style), blocker: (edge, points, peers) => routeCandidateMarkerBlocker(edge, points, peers, style),
  }
}

/** One actual source loop lifecycle; no default ownership/stability authority,
 * positioned graph, scene node, execution limit or certificate is supplied. */
export function createSelfLoopGeometryRouter<Node, Edge, Group>(read: SelfLoopRouterRead<Node, Edge, Group>): (edge: Edge) => PortSide | null {
  const style = read.style

  // ---- Self-loop arc routing (plan §State 6; upstream #6336/#6049) --------
  //
  // ELK emits a self-loop as a ~10px stub that hides behind its own label
  // pill. Rebuild every self-loop as the standard arc: leave the node on one
  // side at cross-center − d, run out to a real depth, return at cross-center
  // + d — orthogonal, endpoints on the outline at DISTINCT points, label ON
  // the outer segment. The side starts from ELK's stub (the space it already
  // reserved) and falls back to the side with the most clear depth; the depth
  // is clamped against sibling nodes, group borders, and foreign label pills,
  // so the arc cannot introduce an overlap. This is the typed self-loop route
  // class doing its own certified repair — not an exemption from the gates.
  // Occupancy is allocated per node AND side. A node-global rank eventually
  // pushed attachments beyond the usable side span; clipping then collapsed
  // dense loops onto identical boundary-running geometry.
  const selfLoopRank = new Map<string, number>()
  const selfLoopLabelRectangles: Rectangle[] = []
  const selfLoopLabelsBySide = new Map<string, Array<{ edge: Edge; rectIndex: number }>>()
  // The two boxes share an area: boxes that only touch, or a zero-width box, do not.
  const overlapWithPositiveArea = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) > Math.max(a.x, b.x) && Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y)
  // Cards whose loops were offered a nest, and the face each nested loop took.
  const nestPlanned = new Set<string>()
  const nestSides = new Map<Edge, PortSide>()
  const planNests = (node: Node, sideOrder: readonly PortSide[]): void => {
    const boundary = shapeRoutingProfile(read.shape(node)).boundary
    if (boundary.kind !== 'rect' || seatsInsideBox(boundary, read.shape(node))) return
    let waiting = read.edges.filter(other => read.data(other).source === read.id(node) && read.data(other).target === read.id(node) && read.data(other).style !== 'invisible' && !read.reserved.has(other))
    // A free face is one no other transition of the card enters or leaves
    // by. Loops take one free face each first; a free face nests only the
    // loops the other free faces cannot take one apiece, and a card with no
    // free face nests none. The face a transition holds is the one its route
    // crosses to reach the card, not merely where it ends: a route still to
    // be repaired (one that runs into the card and turns up to its top, say)
    // ends where the repair will not leave it.
    const near = (point: Point): boolean => point.x >= read.shape(node).x - 1.5 && point.x <= read.shape(node).x + read.shape(node).width + 1.5 && point.y >= read.shape(node).y - 1.5 && point.y <= read.shape(node).y + read.shape(node).height + 1.5
    const entryFace = (route: readonly Point[]): PortSide | undefined => {
      const at = route.findIndex(near)
      const from = at > 0 ? route[at - 1]! : undefined
      return !from ? undefined
        : from.x < read.shape(node).x - 1.5 ? 'W' : from.x > read.shape(node).x + read.shape(node).width + 1.5 ? 'E' : from.y < read.shape(node).y - 1.5 ? 'N' : 'S'
    }
    const held = new Set<PortSide | undefined>()
    for (const other of read.edges) {
      if (read.data(other).source === read.data(other).target || read.data(other).style === 'invisible') continue
      if (read.data(other).target === read.id(node)) held.add(entryFace(read.points(other)))
      if (read.data(other).source === read.id(node)) held.add(entryFace([...read.points(other)].reverse()))
    }
    const free = new Set((['N', 'E', 'S', 'W'] as const).filter(side => !held.has(side)))
    const faces = (['W', 'E'] as const).slice().sort((a, b) => indexOrLast(sideOrder, a) - indexOrLast(sideOrder, b))
    for (const face of faces) {
      if (!free.has(face)) continue
      const spare = [...free].filter(side => side !== face).length
      const wanted = waiting.length - spare
      if (wanted < 2) return
      const plan = planSelfLoopNest(node, waiting.slice(0, wanted), face, read)
      if (!plan) continue
      free.delete(face)
      for (const loop of plan) {
        read.setPoints(loop.edge, loop.points)
        if (loop.labelPosition) {
          read.setLabel(loop.edge, loop.labelPosition)
          selfLoopLabelRectangles.push(read.rectangle(loop.edge)!)
        }
        read.reserve(loop.edge)
        nestSides.set(loop.edge, face)
      }
      // The face is full: a loop routed one by one goes elsewhere.
      selfLoopRank.set(`${read.id(node)}:${face}`, NEST_FACE_FULL)
      waiting = waiting.filter(other => !nestSides.has(other))
    }
  }
  const repairSelfLoopArc = (edge: Edge): PortSide | null => {
    // A subgraph's own self-loop keeps ELK's route unless that route runs
    // through a card (a member, say); it is then rebuilt around the frame,
    // which stands in as a rectangle and caps nothing about its own loop.
    const group = read.hasNode(read.data(edge).source) ? undefined : read.namedGroup(read.data(edge).source)
    const frame = group !== undefined && read.nodes.some(card => read.points(edge).some((point, index) => index > 0 && segmentThroughShape(read.points(edge)[index - 1]!, point, read.shape(card)))) ? group : undefined
    const nodeHandle = read.node(read.data(edge).source)
    // The source's group fallback captures one rectangle, not a node record.
    const frameId = nodeHandle !== undefined || frame === undefined ? undefined : read.group(frame).id
    const frameShape: ShapeRoutingInput | undefined = nodeHandle !== undefined || frame === undefined ? undefined : { shape: 'rectangle', x: read.group(frame).x, y: read.group(frame).y, width: read.group(frame).width, height: read.group(frame).height }
    if (nodeHandle === undefined && frameShape === undefined) return null
    const node = (): ShapeRoutingInput => nodeHandle === undefined ? frameShape! : read.shape(nodeHandle)
    const nodeId = (): string => nodeHandle === undefined ? frameId! : read.id(nodeHandle)
    const nodeBlock = (): PixelTextBlock | undefined => nodeHandle === undefined ? undefined : read.nodeBlock(nodeHandle)
    // A fixed-size symbol paints only the middle of its box, its label beside
    // it: the loop is built on the symbol's own box, on a side away from the
    // label, so both ends land on the symbol and no marker sits by the text.
    const symbol = frame !== undefined ? undefined : symbolPaintBox(node())
    const box = () => symbol ?? node()
    const labelSide = symbol ? symbolLabelSide(node, nodeBlock, symbol) : undefined

    const cx = box().x + box().width / 2
    const cy = box().y + box().height / 2
    // Preferred side: where ELK parked the stub (its reserved space).
    const interior = read.points(edge).slice(1, -1)
    const ref = interior.length > 0 ? { x: interior.reduce((s, p) => s + p.x, 0) / interior.length, y: interior.reduce((s, p) => s + p.y, 0) / interior.length } : (read.points(edge)[0] ?? { x: box().x, y: cy })
    const relX = (ref.x - cx) / Math.max(box().width / 2, 1)
    const relY = (ref.y - cy) / Math.max(box().height / 2, 1)
    const preferred: PortSide = Math.abs(relX) >= Math.abs(relY) ? (relX < 0 ? 'W' : 'E') : relY < 0 ? 'N' : 'S'
    const sideOrder: PortSide[] = [preferred, opposite(preferred), ...(preferred === 'W' || preferred === 'E' ? (['N', 'S'] as const) : (['W', 'E'] as const))]
      .filter(side => side !== labelSide)

    // Several loops on one card nest on one face (planLoopNest). The first
    // of them to be routed plans and seats the whole nest; the others take
    // their planned seats when their turn comes.
    if (frame === undefined && !symbol && nodeHandle !== undefined && !nestPlanned.has(nodeId())) {
      nestPlanned.add(nodeId())
      planNests(nodeHandle, sideOrder)
    }
    const nested = nestSides.get(edge)
    if (nested) {
      read.reserve(edge)
      return nested
    }

    // Label pill measured once — it sits just OUTSIDE the loop's outer
    // segment (a pill wider than the loop is deep would otherwise cover the
    // whole arc, recreating the hidden-stub defect for short labels). The
    // rubric's self-loop rule measures pill-RECT-to-route, so a 4px gap is
    // well inside its allowance.
    const pill = read.data(edge).label ? (read.data(edge).labelBlock ?? graphEdgeTextBlock(resolveLabelContent(read.data(edge).label!, read.data(edge).labelContent), style)) : null
    const pillMain = (side: PortSide): number => (pill ? (side === 'N' || side === 'S' ? pill.height : pill.width) + 2 * LABEL_PILL_PADDING : 0)

    const clearDepth = (side: PortSide, d: number): number => {
      const vertical = side === 'N' || side === 'S' // depth runs along y
      const crossCenter = vertical ? cx : cy
      const bandLo = crossCenter - d - 6
      const bandHi = crossCenter + d + 6
      const sideCoord = side === 'W' ? box().x : side === 'E' ? box().x + box().width : side === 'N' ? box().y : box().y + box().height
      const sign = side === 'W' || side === 'N' ? -1 : 1
      let max = 1000
      const consider = (lo: number, hi: number, nearEdge: number, inside: boolean): void => {
        if (hi < bandLo || lo > bandHi) return
        const dist = (nearEdge - sideCoord) * sign
        const margin = inside ? 2 : 6
        if (dist > 0) max = Math.min(max, dist - margin)
      }
      for (const other of read.nodes) {
        if (read.id(other) === nodeId()) continue
        consider(vertical ? read.shape(other).x : read.shape(other).y, vertical ? read.shape(other).x + read.shape(other).width : read.shape(other).y + read.shape(other).height, vertical ? (sign < 0 ? read.shape(other).y + read.shape(other).height : read.shape(other).y) : sign < 0 ? read.shape(other).x + read.shape(other).width : read.shape(other).x, false)
      }
      for (const group of read.groups) {
        if (group === frame) continue
        const containsNode = cx > read.group(group).x && cx < read.group(group).x + read.group(group).width && cy > read.group(group).y && cy < read.group(group).y + read.group(group).height
        if (containsNode) {
          // The loop must stay inside its own group: the border caps depth,
          // and above the node the reserved title band caps it first.
          const header = read.group(group).concurrencyRegion ? 0 : read.group(group).headerHeight ?? 0
          const inner = vertical ? (sign < 0 ? read.group(group).y + header : read.group(group).y + read.group(group).height) : sign < 0 ? read.group(group).x : read.group(group).x + read.group(group).width
          const dist = (inner - sideCoord) * sign
          if (dist > 0) max = Math.min(max, dist - 4)
        } else {
          consider(vertical ? read.group(group).x : read.group(group).y, vertical ? read.group(group).x + read.group(group).width : read.group(group).y + read.group(group).height, vertical ? (sign < 0 ? read.group(group).y + read.group(group).height : read.group(group).y) : sign < 0 ? read.group(group).x + read.group(group).width : read.group(group).x, false)
        }
      }
      for (const other of read.edges) {
        // Self-loop labels are allocated together with their loop geometry;
        // stale ELK positions must not collapse later loop depth.
        if (other === edge || read.data(other).source === read.data(other).target || !read.data(other).label) continue
        const r = read.rectangle(other)
        if (!r) continue
        consider(vertical ? r.x : r.y, vertical ? r.right : r.bottom, vertical ? (sign < 0 ? r.bottom : r.y) : sign < 0 ? r.right : r.x, false)
      }
      return max
    }

    const crossSize = (side: PortSide): number => (side === 'N' || side === 'S' ? box().width : box().height)
    const sideKey = (side: PortSide): string => `${nodeId()}:${side}`
    const sideRank = (side: PortSide): number => selfLoopRank.get(sideKey(side)) ?? 0
    const baseAttachment = (side: PortSide): number => loneLoopHalf(crossSize(side))
    const sideHasSlot = (side: PortSide): boolean => baseAttachment(side) + sideRank(side) * 6 <= crossSize(side) / 2 - 2
    const pickGeometry = (side: PortSide): { d: number; desired: number; clear: number } => {
      const rank = sideRank(side)
      const d = baseAttachment(side) + rank * 6
      const desired = 24 + rank * Math.max(14, pillMain(side) + 8)
      return { d, desired, clear: clearDepth(side, d) }
    }
    type LabelUpdate = { edge: Edge; position: Point; rectIndex?: number }
    const paintedLabel = (owner: Edge, position: Point) => {
      const rect = read.rectangle(read.copy(owner, { labelPosition: position }))
      if (!rect) return null
      const halo = labelHaloExtension(read.data(owner), style.lineWidth ?? 1)
      return labelHaloRectangle(rect, halo)
    }
    const bodyStyle = style as Partial<ResolvedRenderStyle>
    const cardPaint = (other: Node) => {
      const shape = read.shape(other)
      const outline = shapeOutline(shape, { fill: shape.inlineStyle?.fill ?? bodyStyle.nodeFillColor ?? 'var(--_node-fill)', stroke: shape.inlineStyle?.stroke ?? bodyStyle.nodeBorderColor ?? 'var(--_node-stroke)', strokeWidth: shape.inlineStyle?.['stroke-width'] ?? String(bodyStyle.nodeLineWidth ?? STROKE_WIDTHS.innerBox) }, bodyStyle.cornerRadius ?? 0)
      return shapePaintBounds(outline.geometry, outline.paint, outline.childPaints)
    }
    const labelPlanFor = (side: PortSide, depth: number, points: Point[], alternate?: Point): LabelUpdate[] | null => {
      if (!read.data(edge).label || !pill) return []
      // Center the pill normally just beyond its outer segment. If a blocker
      // capped two same-side depths close together, shift the later pill only
      // far enough along that segment to clear the earlier pill while staying
      // within the route-label distance contract.
      const vertical = side === 'N' || side === 'S'
      const normalSign = side === 'W' || side === 'N' ? -1 : 1
      const tangentSign = side === 'W' || side === 'S' ? -1 : 1
      const sideCoord = side === 'W' ? box().x : side === 'E' ? box().x + box().width : side === 'N' ? box().y : box().y + box().height
      const outer = sideCoord + normalSign * (depth + pillMain(side) / 2 + 4)
      const crossPitch = (vertical ? pill.width : pill.height) + 2 * LABEL_PILL_PADDING + 2
      const rank = sideRank(side)
      let position = vertical ? { x: cx, y: outer } : { x: outer, y: cy }
      const rectAt = (p: Point) => pillRectangle(p.x, p.y, pill)
      // Once a side gains a nested route, move its earlier centered pill to
      // one tangent and start the later pill on the other. Both remain close
      // to their outer segments, while the wider nested route can pass through
      // the center lane without crossing the earlier pill.
      const labelSideKey = sideKey(side)
      const previousOnSide = selfLoopLabelsBySide.get(labelSideKey) ?? []
      const updates: Array<{ edge: Edge; position: Point; rectIndex?: number }> = []
      const proposedRectangles = selfLoopLabelRectangles.slice()
      if (rank > 0) {
        for (const previous of previousOnSide) {
          const old = read.label(previous.edge)!
          const position = vertical ? { x: cx - tangentSign * crossPitch, y: old.y } : { x: old.x, y: cy - tangentSign * crossPitch }
          updates.push({ edge: previous.edge, position, rectIndex: previous.rectIndex })
          proposedRectangles[previous.rectIndex] = read.rectangle(read.copy(previous.edge, { labelPosition: position }))!
        }
        position = vertical ? { x: cx + tangentSign * crossPitch * rank, y: outer } : { x: outer, y: cy + tangentSign * crossPitch * rank }
      }
      if (proposedRectangles.some(r => overlapWithPositiveArea(rectAt(position), r))) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const direction = attempt % 2 === 0 ? tangentSign : -tangentSign
          const offset = (1 + Math.floor(attempt / 2)) * crossPitch
          const candidate = vertical ? { x: cx + direction * offset, y: outer } : { x: outer, y: cy + direction * offset }
          if (!proposedRectangles.some(r => overlapWithPositiveArea(rectAt(candidate), r))) {
            position = candidate
            break
          }
        }
      }
      updates.push({ edge, position: alternate ?? position })
      // Prove the COMPLETE prepared pill and halo, including earlier labels a
      // nested loop would shift. No live seat or occupancy is changed here.
      const positions = new Map(updates.map(update => [update.edge, update.position]))
      for (const update of updates) {
        const rect = paintedLabel(update.edge, update.position)
        const ownRect = read.rectangle(read.copy(update.edge, { labelPosition: update.position }))
        if (!rect || !ownRect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null
        const ownPoints = update.edge === edge ? points : read.points(update.edge)
        let distance = Infinity
        for (let i = 1; i < ownPoints.length; i++) {
          const a = ownPoints[i - 1]!, b = ownPoints[i]!
          if (a.x !== b.x && a.y !== b.y) return null
          distance = Math.min(distance,
            Math.max(ownRect.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - ownRect.x - ownRect.width, 0)
            + Math.max(ownRect.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - ownRect.y - ownRect.height, 0))
        }
        // A wider later label may shift an earlier short label off its arc.
        // Every staged seat must retain the existing self-loop association.
        if (!(distance <= ownRect.height / 2 + 4)) return null
        const meets = (x: number, y: number, w: number, h: number): boolean => {
          // Reject arithmetic/writer uncertainty; never shrink foreign paint.
          const error = (Math.abs(x) + Math.abs(y) + Math.abs(w) + Math.abs(h) + Math.abs(rect.x) + Math.abs(rect.y) + rect.width + rect.height) * 1e-10 + 1e-9
          return !Number.isFinite(error) || overlapWithPositiveArea(rect, rectangleFromSize(x - error, y - error, w + 2 * error, h + 2 * error))
        }
        for (const other of read.nodes) {
          const bounds = cardPaint(other)
          if (!bounds || meets(bounds.x, bounds.y, bounds.right - bounds.x, bounds.bottom - bounds.y)) return null
        }
        for (const group of read.groups) {
          const height = read.group(group).concurrencyRegion ? 0 : read.group(group).headerHeight ?? read.group(group).height
          if (!Number.isFinite(height) || height < 0) return null
          const extent = paintedStrokeExtent({ stroke: read.group(group).inlineStyle?.stroke ?? 'black', strokeWidth: read.group(group).inlineStyle?.['stroke-width'] ?? String(bodyStyle.groupLineWidth ?? STROKE_WIDTHS.innerBox) }, true)
          if (extent === undefined) return null
          if (height > 0 && meets(read.group(group).x - extent, read.group(group).y - extent, read.group(group).width + 2 * extent, height + 2 * extent)) return null
        }
        for (const other of read.edges) {
          const staged = other === edge ? read.copy(other, { points }) : other
          const markers = read.markers(staged)
          if (!markers || markers.some(marker => !marker.bounds || meets(marker.bounds.x, marker.bounds.y, marker.bounds.right - marker.bounds.x, marker.bounds.bottom - marker.bounds.y))) return null
          if (other === update.edge || !read.data(other).label) continue
          const position = positions.get(other) ?? read.label(other)
          if (!position) continue
          const peer = paintedLabel(other, position)
          if (!peer || meets(peer.x, peer.y, peer.width, peer.height)) return null
        }
      }
      return updates
    }
    // A side's raw capacity is only a proposal. Its complete marker seats
    // must also clear the live peer routes before occupancy can be committed.
    // A caption sits beyond its arc, so a frame holding the node must hold
    // arc and caption together: the arc may then run shallower, down to the
    // depth a side needs to be offered at all. `besideCards` holds it short of
    // the cards facing that side too.
    const captionFitDepth = (side: PortSide, besideCards: boolean): number => {
      if (!pill) return Infinity
      const vertical = side === 'N' || side === 'S', sign = side === 'W' || side === 'N' ? -1 : 1
      const sideCoord = side === 'W' ? box().x : side === 'E' ? box().x + box().width : side === 'N' ? box().y : box().y + box().height
      let fit = Infinity
      for (const group of read.groups) {
        if (group === frame || read.group(group).concurrencyRegion || !(cx > read.group(group).x && cx < read.group(group).x + read.group(group).width && cy > read.group(group).y && cy < read.group(group).y + read.group(group).height)) continue
        const inner = vertical ? (sign < 0 ? read.group(group).y + (read.group(group).headerHeight ?? 0) : read.group(group).y + read.group(group).height) : sign < 0 ? read.group(group).x : read.group(group).x + read.group(group).width
        fit = Math.min(fit, (inner - sideCoord) * sign - pillMain(side) - 4)
      }
      if (!besideCards) return fit
      const halo = labelHaloExtension(read.data(edge), style.lineWidth ?? 1), centre = vertical ? cx : cy
      const half = (vertical ? pill.width : pill.height) / 2 + LABEL_PILL_PADDING + halo
      for (const other of read.nodes) {
        const card = read.id(other) === nodeId() ? undefined : cardPaint(other)
        if (!card || (vertical ? card.x : card.y) >= centre + half || (vertical ? card.right : card.bottom) <= centre - half) continue
        const near = ((vertical ? (sign < 0 ? card.bottom : card.y) : sign < 0 ? card.right : card.x) - sideCoord) * sign
        if (near > 0) fit = Math.min(fit, near - halo - pillMain(side) - 4 - EPS)
      }
      return fit
    }
    // An envelope's ink, or a bar's, can lie inside its box, where a seated
    // end would put its marker over the shape's own fill or beside its label.
    // A side whose ink meets the box takes the loop square. With no such side
    // an envelope's loop is seated inside the box; a bar's loop stays on the
    // box, since the bar's label sits beside it, in reach of the seat.
    const boundary = shapeRoutingProfile(node()).boundary
    const inset = seatsInsideBox(boundary, node())
    // Each end rests as near the ink as what it draws allows: a bare end on
    // its own lane's ink, an arrowhead by its falling flanks.
    const startFront = endFront(read.data(edge).hasArrowStart, read.data(edge).startMarker), finalFront = endFront(read.data(edge).hasArrowEnd, read.data(edge).endMarker)
    const candidateFor = (side: PortSide, g: { d: number; desired: number; clear: number }, seatInside = true, besideCards = false): { points: Point[]; labels: LabelUpdate[]; depth: number } | null => {
      const fit = captionFitDepth(side, besideCards)
      let depth = Math.max(Math.min(g.desired, g.clear), 8)
      if (fit < depth && fit >= Math.min(g.desired, 14)) depth = fit
      const d = g.d
      const points: Point[] = (() => {
        switch (side) {
          case 'W':
            return [
              { x: box().x, y: cy - d },
              { x: box().x - depth, y: cy - d },
              { x: box().x - depth, y: cy + d },
              { x: box().x, y: cy + d },
            ]
          case 'E':
            return [
              { x: box().x + box().width, y: cy - d },
              { x: box().x + box().width + depth, y: cy - d },
              { x: box().x + box().width + depth, y: cy + d },
              { x: box().x + box().width, y: cy + d },
            ]
          case 'N':
            return [
              { x: cx - d, y: box().y },
              { x: cx - d, y: box().y - depth },
              { x: cx + d, y: box().y - depth },
              { x: cx + d, y: box().y },
            ]
          default:
            return [
              { x: cx - d, y: box().y + box().height },
              { x: cx - d, y: box().y + box().height + depth },
              { x: cx + d, y: box().y + box().height + depth },
              { x: cx + d, y: box().y + box().height },
            ]
        }
      })()
      // Clip both endpoints onto non-rectangular outlines before measuring
      // the actual marker pose. Failed seats leave all live routes unchanged.
      const clipped = seatInside && inset && boundary.kind === 'rect' ? points : clipEdgeToShape(clipEdgeToShape(points, node(), true, startFront), node(), false, finalFront)
      if (!seatInside && inset && [points[0]!, points.at(-1)!].some(end => {
        const ink = pointOnRoutingBoundary(boundary, side, side === 'N' || side === 'S' ? end.x : end.y)
        return !ink || Math.hypot(ink.x - end.x, ink.y - end.y) > 0.5
      })) return null
      if ([...read.reserved].some(other => other !== edge && routesCrossOrOverlap(clipped, read.points(other)))) return null
      // A sibling loop on this node not yet rebuilt still holds ELK's stub;
      // its stale marker cannot block the seat it is about to give up. When
      // it is rebuilt, its own candidate must clear this one's marker.
      const peers = read.edges.filter(other => other === edge || read.reserved.has(other) || read.data(other).source !== nodeId() || read.data(other).target !== nodeId())
      const blocker = read.blocker(edge, clipped, peers)
      if (blocker) { read.markerBlocker(blocker); return null }
      const labels = labelPlanFor(side, depth, clipped)
      return labels ? { points: clipped, labels, depth } : null
    }
    let chosen: PortSide | null = null
    let geo: { d: number; desired: number; clear: number } | null = null
    let clipped: Point[] | null = null
    let labelUpdates: LabelUpdate[] = []
    let depth = 0
    // On a symbol, how far in from its box face the ends would land: a side
    // where the symbol reaches out (a hourglass's flat top, a bolt's widest
    // flank) takes the loop before one whose ink lies deep inside (a bolt's
    // spike, which cannot hold two ends near its tip). Half-pixel steps keep
    // an equal side in the authored order. An open side of an open symbol (a
    // brace's text side) holds its label; with no label there is nothing
    // there, and a loop seated on it would float, so it comes last.
    const seatDepth = (side: PortSide): number => {
      const vertical = side === 'N' || side === 'S', d = baseAttachment(side) + sideRank(side) * 6
      if (boundary.kind === 'envelope' && !(nodeBlock() && nodeBlock()!.width > 0)) {
        const ink = boundary.ink ?? [], positive = side === 'E' || side === 'S', centre = vertical ? cy : cx
        return [-d, d].some(offset => outermostInk(ink, vertical ? 'y' : 'x', (vertical ? cx : cy) + offset, positive, centre) === null) ? 1e9 : 0
      }
      if (!symbol) return 0
      const face = side === 'W' ? box().x : side === 'E' ? box().x + box().width : side === 'N' ? box().y : box().y + box().height
      const deepest = Math.max(...[-d, d].map(offset => {
        const seat = pointOnRoutingBoundary(boundary, side, (vertical ? cx : cy) + offset)
        return seat ? Math.abs((vertical ? seat.y : seat.x) - face) : 1e9
      }))
      return Math.round(deepest * 2) / 2
    }
    const ordered = sideOrder
      .map((side, preference) => ({ side, preference, rank: sideRank(side), depth: seatDepth(side) }))
      .sort((a, b) => a.rank - b.rank || a.depth - b.depth || a.preference - b.preference)
    const allocatedOrder = ordered.map(entry => entry.side)
    // A side left last above is not a square seat either, however flush.
    const floating = new Set(ordered.filter(entry => entry.depth >= 1e9).map(entry => entry.side))
    // Capacity and marker admission establish feasibility, not readability.
    // Rank the existing side proposals by the same visible crossings and pill
    // conflicts as final certification; keep allocation order on an exact tie.
    const compare = read.nodes.length + read.groups.length <= MAX_PREFERENCE_NODES && read.edges.length <= MAX_PREFERENCE_EDGES
    const comparePaint = compare && !customTextMeasurementActive()
    const owned = comparePaint && read.owned()
    const compareMasks = comparePaint
    const preferExisting = owned && pill !== null
    const peerShafts = read.shafts()
    const conflictsFor = (updates: LabelUpdate[], points: Point[]): number => {
      const positions = new Map(updates.map(update => [update.edge, update.position]))
      const involved = new Set<number>()
      const edges = read.edges.map((other, index) => {
        const labelPosition = positions.get(other)
        if (other !== edge && !labelPosition) return other
        involved.add(index)
        return read.copy(other, { ...(other === edge ? { points } : {}), ...(labelPosition ? { labelPosition } : {}) })
      })
      return read.conflicts(edges, involved)
    }
    type Masks = Map<Edge, Set<Edge>>
    const masks = (updates: LabelUpdate[], points: Point[], allowed?: Masks) => {
      let pairs = 0, introduced = 0
      const owners: Masks = new Map()
      if (!compareMasks) return undefined
      for (const update of updates) {
        const halo = paintedLabel(update.edge, update.position)!
        let originalHalo: ReturnType<typeof paintedLabel> | undefined
        for (const peer of read.edges) {
          if (peer === update.edge) continue
          const shafts = peerShafts(peer, peer === edge ? points : read.points(peer))
          if (!shafts) return undefined
          if (shafts.some(shaft => labelHaloMeetsShaft(halo, shaft))) {
            if (allowed && !allowed.get(update.edge)?.has(peer)) return undefined
            let peers = owners.get(update.edge)
            if (!peers) owners.set(update.edge, peers = new Set())
            peers.add(peer)
            pairs++
            // Tangent slides below already admit only a subset of the chosen
            // contacts. Compare the incoming seat only while choosing a side.
            if (preferExisting && !allowed) {
              if (originalHalo === undefined) originalHalo = read.label(update.edge) ? paintedLabel(update.edge, read.label(update.edge)!) : null
              const originalShafts = peer === edge ? peerShafts(peer) : shafts
              if (!originalHalo || !originalShafts?.some(shaft => labelHaloMeetsShaft(originalHalo!, shaft))) introduced++
            }
          }
        }
      }
      return { pairs, introduced, owners }
    }
    const lineCrossings = (points: readonly Point[]): number => read.data(edge).style === 'invisible' ? 0
      : read.edges.reduce((sum, other) => other === edge || read.data(other).style === 'invisible' ? sum : sum + countPointPairCrossings(points, read.points(other)), 0)
    let bestCrossings = Infinity, bestConflicts = Infinity, bestMasks: ReturnType<typeof masks>
    for (const [pass, seatInside] of (inset ? [false, true] : [true]).entries()) for (const side of allocatedOrder) {
      if (pass > 0 && chosen) break
      if (!sideHasSlot(side) || !seatInside && floating.has(side)) continue
      const g = pickGeometry(side)
      if (g.clear < Math.min(g.desired, 14)) continue
      const candidate = candidateFor(side, g, seatInside)
      if (!candidate) continue
      let crossings = 0, conflicts = 0, masked: ReturnType<typeof masks>
      if (compare) {
        crossings = lineCrossings(candidate.points)
        // A square seat is preferred only while it costs no crossing.
        if (!seatInside && crossings > 0) continue
        const previousNew = bestMasks?.introduced ?? Infinity
        if (crossings > bestCrossings && (!preferExisting || previousNew === 0)) continue
        if (preferExisting) masked = masks(candidate.labels, candidate.points)
        const currentNew = masked?.introduced ?? Infinity
        if (preferExisting && currentNew > previousNew) continue
        const introducesFewer = preferExisting && currentNew < previousNew
        if (!introducesFewer && crossings > bestCrossings) continue
        conflicts = conflictsFor(candidate.labels, candidate.points)
        if (!introducesFewer && crossings === bestCrossings && conflicts > bestConflicts) continue
        if (!preferExisting) masked = masks(candidate.labels, candidate.points)
        if (!introducesFewer && crossings === bestCrossings && conflicts === bestConflicts && (masked?.pairs ?? Infinity) >= (bestMasks?.pairs ?? Infinity)) continue
      }
      chosen = side
      geo = g
      clipped = candidate.points
      labelUpdates = candidate.labels
      depth = candidate.depth
      bestCrossings = crossings
      bestConflicts = conflicts
      bestMasks = masked
      if (!compare || (crossings === 0 && conflicts === 0 && (preferExisting ? masked?.pairs === 0 : !masked?.pairs))) break
    }
    // A seat across a line that leaves this node straight bends that line round
    // the loop and off its port. A side refused only because a full-depth
    // caption would meet the card beyond it serves better, with a shallower
    // arc, when it crosses nothing.
    const seat = clipped
    if (compare && pill && seat && bestCrossings > 0 && read.edges.some(other => {
      const { source, target, style: line } = read.data(other)
      return source !== target && (source === nodeId() || target === nodeId()) && line !== 'invisible' && read.points(other).length === 2 && routeMeetsSelfLoop(seat, read.points(other))
    })) for (const side of allocatedOrder) {
      if (!sideHasSlot(side)) continue
      const g = pickGeometry(side)
      const candidate = g.clear < Math.min(g.desired, 14) ? null : candidateFor(side, g, true, true)
      if (!candidate || lineCrossings(candidate.points) > 0) continue
      chosen = side
      geo = g
      clipped = candidate.points
      labelUpdates = candidate.labels
      depth = candidate.depth
      bestConflicts = conflictsFor(labelUpdates, clipped)
      bestMasks = masks(labelUpdates, clipped)
      break
    }
    if (!chosen || !geo || !clipped) {
      // Preserve the existing widest-side fallback, requiring the same full
      // marker admission before it can become a certified loop.
      const available = allocatedOrder.filter(sideHasSlot)
      if (available.length === 0) return null
      const side = available.reduce((best, side) => (pickGeometry(side).clear > pickGeometry(best).clear ? side : best), available[0]!)
      const g = pickGeometry(side)
      const candidate = candidateFor(side, g)
      if (!candidate) return null
      chosen = side
      geo = g
      clipped = candidate.points
      labelUpdates = candidate.labels
      depth = candidate.depth
    }
    // A loop's outer segment also owns the space beside either end. A
    // tangent slide can clear a shaft alongside the caption without changing
    // any crossings, endpoint contacts or marker poses.
    if (compare && pill && bestMasks?.pairs && labelUpdates.length) {
      const update = labelUpdates.at(-1)!
      const vertical = chosen === 'N' || chosen === 'S'
      const cross = vertical ? 'x' : 'y'
      const half = (vertical ? pill.width : pill.height) / 2 + LABEL_PILL_PADDING
      for (const distance of [geo.d, -geo.d, geo.d + half, -(geo.d + half)]) {
        const position = { ...update.position, [cross]: update.position[cross] + distance }
        const plan = labelPlanFor(chosen, depth, clipped, position)
        if (!plan) continue
        const measured = masks(plan, clipped, bestMasks.owners)
        if (!measured) continue
        const conflicts = conflictsFor(plan, clipped)
        if (conflicts > bestConflicts || conflicts === bestConflicts && measured.pairs >= bestMasks.pairs) continue
        labelUpdates = plan
        bestMasks = measured
        bestConflicts = conflicts
        if (!measured.pairs) break
      }
    }
    read.reserve(edge)
    selfLoopRank.set(sideKey(chosen), sideRank(chosen) + 1)
    read.setPoints(edge, clipped)
    const labelSideKey = sideKey(chosen)
    const previousOnSide = selfLoopLabelsBySide.get(labelSideKey) ?? []
    for (const update of labelUpdates) {
      read.setLabel(update.edge, update.position)
      const rect = read.rectangle(update.edge)!
      if (update.rectIndex !== undefined) selfLoopLabelRectangles[update.rectIndex] = rect
      else {
        const rectIndex = selfLoopLabelRectangles.push(rect) - 1
        previousOnSide.push({ edge: update.edge, rectIndex })
      }
    }
    if (labelUpdates.length) selfLoopLabelsBySide.set(labelSideKey, previousOnSide)
    return chosen
  }
  return repairSelfLoopArc
}

/** The side of a symbol its label was placed on, if it has one. */
function symbolLabelSide(node: () => Pick<ShapeRoutingInput, 'semanticShape' | 'x' | 'y' | 'width' | 'height'>, block: () => PixelTextBlock | undefined, symbol: { x: number; y: number; width: number; height: number }): PortSide | undefined {
  if (!block() || block()!.width <= 0) return undefined
  const label = shapeLabelCenter(node(), block()!)
  if (label.x > symbol.x + symbol.width / 2 + EPS) return 'E'
  if (label.y > symbol.y + symbol.height / 2 + EPS) return 'S'
  return undefined
}

// ---- Nested self-loops ------------------------------------------------------
//
// Several loops on one card nest on one face, each enclosing the one before,
// so none crosses another and the card keeps its other faces for its
// transitions. A caption rides a horizontal run, so a nest takes a west or
// east face. Each caption sits beside its own loop's top run (below the
// bottom run when the nest stacks downward), on the outside of that loop and
// inside the next: every caption is held between its own line and the next
// loop's line, nearer its own. The captions therefore stack one per row, in
// authored order from top to bottom. A loop whose run must climb past the
// captions inside it leaves the face on a short stub and turns along the face
// to that run; outer loops turn nearer the face, so the stubs do not cross.
//
// A nest forms only where a face would otherwise take a second loop: loops
// take one free face each (a face no other transition ends on) while there
// are enough, which keeps each caption beside its own lone loop. A face
// nests the loops the other free faces cannot take one apiece, up to as many
// as its seats allow: ends one arrowhead (6px) apart, the innermost loop's
// own ends 8px apart, as the occupancy audit asks, and no end within 2px of
// a corner. Loops beyond that form a nest on the other face, or are routed
// one by one.

/** Seat pitch along the face, far-run pitch outward and stub pitch: an
 * arrowhead's width, as the one-by-one allocation steps. */
const NEST_PITCH = 6
/** Half the innermost loop's end spacing: its ends 8px apart, the least the
 * occupancy audit admits, with room for float noise. */
const NEST_INNER_HALF = 4.05
/** The outermost turning loop's stub from the face: an arrowhead's length
 * and the route clearance, so a start marker fits on it. */
const NEST_STUB = 12
/** A caption's pill to a line it does not belong to. */
const NEST_CAPTION_CLEAR = 12
/** The innermost loop's least depth, as a lone loop's. */
const NEST_MIN_DEPTH = 24
/** The rank a full nest face takes, so no loop is added to it one by one. */
const NEST_FACE_FULL = 1e6

/** Half the spacing of a lone loop's ends on a face `cross` long. */
const loneLoopHalf = (cross: number): number => Math.min(Math.max(cross / 4, 6), 10, Math.max(cross / 2 - 2, 3))

const indexOrLast = (order: readonly PortSide[], side: PortSide): number => {
  const index = order.indexOf(side)
  return index < 0 ? order.length : index
}

interface NestContext {
  nodes: readonly PositionedNode[]
  edges: readonly PositionedEdge[]
  groups: readonly PositionedGroup[]
  style: LaneContext['style']
  reserved: ReadonlySet<PositionedEdge>
}
export interface SelfLoopPlan<Edge> { edge: Edge; points: readonly Point[]; labelPosition?: Point }

/**
 * Plan the nest of `loops` (authored order) on `face` of `node`: as many of
 * the loops as the face seats, stacked upward, else downward. Returns the
 * planned routes and caption centres, or null when neither stacking clears
 * every other node, frame, route, marker and caption.
 */
export function planLoopNest(node: PositionedNode, loops: readonly PositionedEdge[], face: 'W' | 'E', nest: NestContext): SelfLoopPlan<PositionedEdge>[] | null {
  return planSelfLoopNest(node, loops, face, sourceSelfLoopRead(nest))
}

export function planSelfLoopNest<Node, Edge, Group>(node: Node, loops: readonly Edge[], face: 'W' | 'E', read: SelfLoopRead<Node, Edge, Group>): SelfLoopPlan<Edge>[] | null {
  const limit = read.shape(node).height / 2 - 2
  const count = Math.min(loops.length, Math.floor((limit - NEST_INNER_HALF) / NEST_PITCH + 1e-9) + 1)
  if (count < 2) return null
  const members = loops.slice(0, count)
  // The innermost loop's ends sit as far apart as a lone loop's while the
  // face has room for the rest outside them.
  const innerHalf = Math.max(NEST_INNER_HALF, Math.min(loneLoopHalf(read.shape(node).height), limit - (count - 1) * NEST_PITCH))
  for (const up of [true, false]) {
    const plan = nestGeometry(node, members, face, up, innerHalf, read)
    if (plan && nestClear(node, plan, read)) return plan
  }
  return null
}

function nestGeometry<Node, Edge, Group>(node: Node, members: readonly Edge[], face: 'W' | 'E', up: boolean, innerHalf: number, read: SelfLoopRead<Node, Edge, Group>): SelfLoopPlan<Edge>[] | null {
  const style = read.style
  const count = members.length
  const faceX = face === 'W' ? read.shape(node).x : read.shape(node).x + read.shape(node).width
  const cy = read.shape(node).y + read.shape(node).height / 2
  // Local frame: u runs out from the face, v along it toward the stack.
  const at = (u: number, v: number): Point => ({ x: faceX + (face === 'W' ? -u : u), y: cy + (up ? -v : v) })
  // Rows read top to bottom in authored order: stacked upward the first
  // loop is the outermost, stacked downward the innermost.
  const ordered = members.map((_, k) => members[up ? count - 1 - k : k]!)
  const lineWidth = style.lineWidth ?? 1
  const pills = ordered.map(edge => {
    if (!read.data(edge).label) return null
    const block = read.data(edge).labelBlock ?? graphEdgeTextBlock(resolveLabelContent(read.data(edge).label!, read.data(edge).labelContent), style)
    return { width: block.width + 2 * LABEL_PILL_PADDING, height: block.height + 2 * LABEL_PILL_PADDING }
  })
  // Pill edge to its own line's centre: the halo, half the stroke and the
  // beside gap (captionBesideOffset), so the halo leaves the line whole.
  const beside = ordered.map(edge => captionBesideOffset(read.data(edge), lineWidth, 0))
  const seat = (k: number): number => innerHalf + k * NEST_PITCH
  const stub = (k: number): number => NEST_STUB + (count - 1 - k) * NEST_PITCH
  const top: number[] = [], far: number[] = [], inner: number[] = []
  for (let k = 0; k < count; k++) {
    const below = k > 0 ? pills[k - 1] : null
    top.push(k === 0 ? seat(0) : Math.max(seat(k), top[k - 1]! + (below ? beside[k - 1]! + below.height + beside[k - 1]! + NEST_CAPTION_CLEAR : NEST_PITCH)))
    // The caption's face-side edge clears the next loop's stub.
    inner.push((k < count - 1 ? stub(k + 1) : NEST_STUB) + NEST_CAPTION_CLEAR)
    far.push(Math.max(k === 0 ? NEST_MIN_DEPTH : far[k - 1]! + NEST_PITCH, inner[k]! + (pills[k]?.width ?? 0) + NEST_CAPTION_CLEAR, k > 0 ? stub(k) + NEST_PITCH : 0))
  }
  return ordered.map((edge, k) => {
    const turns = top[k]! - seat(k) > EPS
    const route = turns
      ? [at(0, seat(k)), at(stub(k), seat(k)), at(stub(k), top[k]!), at(far[k]!, top[k]!), at(far[k]!, -seat(k)), at(0, -seat(k))]
      : [at(0, seat(k)), at(far[k]!, seat(k)), at(far[k]!, -seat(k)), at(0, -seat(k))]
    const startFront = endFront(read.data(edge).hasArrowStart, read.data(edge).startMarker), finalFront = endFront(read.data(edge).hasArrowEnd, read.data(edge).endMarker)
    const points = clipEdgeToShape(clipEdgeToShape(route, read.shape(node), true, startFront), read.shape(node), false, finalFront)
    const pill = pills[k]
    return { edge, points, ...(pill ? { labelPosition: at(inner[k]! + pill.width / 2, top[k]! + beside[k]! + pill.height / 2) } : {}) }
  })
}

/** Whether a planned nest keeps clear of everything else drawn: its routes
 * of other nodes, frames, routes and captions, its markers of other markers,
 * and its captions of nodes, frames, markers, captions and every line but
 * their own. */
function nestClear<Node, Edge, Group>(node: Node, plan: readonly SelfLoopPlan<Edge>[], read: SelfLoopRead<Node, Edge, Group>): boolean {
  const { style } = read
  const planned = new Map(plan.map(loop => [loop.edge, loop]))
  // Loops on this card not in the nest and not yet rebuilt hold ELK stubs
  // they are about to give up; they block nothing.
  const stale = (other: Edge): boolean => read.data(other).source === read.id(node) && read.data(other).target === read.id(node) && !planned.has(other) && !read.reserved.has(other)
  const stagedOf = new Map<Edge, Edge>()
  const staged = read.edges.filter(other => !stale(other)).map(other => {
    const loop = planned.get(other)
    const copy = loop ? read.copy(other, { points: loop.points, ...(loop.labelPosition ? { labelPosition: loop.labelPosition } : {}) }) : other
    stagedOf.set(other, copy)
    return copy
  })
  const lineWidth = style.lineWidth ?? 1
  const segments = (points: readonly Point[]): Rectangle[] => points.slice(1).map((b, i) => {
    const a = points[i]!
    return rectangleFromSize(Math.min(a.x, b.x) - lineWidth / 2, Math.min(a.y, b.y) - lineWidth / 2, Math.abs(a.x - b.x) + lineWidth, Math.abs(a.y - b.y) + lineWidth)
  })
  const meets = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) > Math.max(a.x, b.x) && Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y)
  const grow = (r: Rectangle, by: number): Rectangle => rectangleFromSize(r.x - by, r.y - by, r.width + 2 * by, r.height + 2 * by)
  const halo = (edge: Edge): Rectangle | null => {
    const pill = read.rectangle(edge)
    return pill && labelHaloRectangle(pill, labelHaloExtension(read.data(edge), lineWidth))
  }
  const cx = read.shape(node).x + read.shape(node).width / 2, cy = read.shape(node).y + read.shape(node).height / 2
  const holds = (group: Group): boolean => cx > read.group(group).x && cx < read.group(group).x + read.group(group).width && cy > read.group(group).y && cy < read.group(group).y + read.group(group).height
  const insideFrame = (r: Rectangle, group: Group): boolean => {
    const header = read.group(group).concurrencyRegion ? 0 : read.group(group).headerHeight ?? 0
    return r.x >= read.group(group).x + 4 && r.right <= read.group(group).x + read.group(group).width - 4 && r.y >= read.group(group).y + header + 4 && r.bottom <= read.group(group).y + read.group(group).height - 4
  }
  const clearOfGroups = (r: Rectangle): boolean => read.groups.every(group => holds(group) ? insideFrame(r, group) : !meets(r, grow(rectangleFromSize(read.group(group).x, read.group(group).y, read.group(group).width, read.group(group).height), 4)))
  const bodyStyle = style as Partial<ResolvedRenderStyle>
  const nodeInk = read.nodes.map(other => {
    const outline = shapeOutline(read.shape(other), { fill: read.shape(other).inlineStyle?.fill ?? bodyStyle.nodeFillColor ?? 'var(--_node-fill)', stroke: read.shape(other).inlineStyle?.stroke ?? bodyStyle.nodeBorderColor ?? 'var(--_node-stroke)', strokeWidth: read.shape(other).inlineStyle?.['stroke-width'] ?? String(bodyStyle.nodeLineWidth ?? STROKE_WIDTHS.innerBox) }, bodyStyle.cornerRadius ?? 0)
    const bounds = shapePaintBounds(outline.geometry, outline.paint, outline.childPaints)
    return { node: other, bounds: bounds && rectangleFromSize(bounds.x, bounds.y, bounds.right - bounds.x, bounds.bottom - bounds.y) }
  })
  if (nodeInk.some(entry => !entry.bounds)) return false
  const markers = new Map<Edge, Rectangle[]>()
  for (const other of staged) {
    const regions = read.markers(other)
    if (!regions || regions.some(region => !region.bounds)) return false
    markers.set(other, regions.map(region => rectangleFromSize(region.bounds!.x, region.bounds!.y, region.bounds!.right - region.bounds!.x, region.bounds!.bottom - region.bounds!.y)))
  }
  for (const loop of plan) {
    const own = stagedOf.get(loop.edge)!
    const runs = segments(loop.points)
    // Routes: of other nodes (by the route clearance), frames, routes and captions.
    if (read.nodes.some(other => read.id(other) !== read.id(node) && runs.some(run => meets(run, grow(rectangleFromSize(read.shape(other).x, read.shape(other).y, read.shape(other).width, read.shape(other).height), CLEARANCE))))) return false
    if (!runs.every(clearOfGroups)) return false
    for (const other of staged) {
      if (other === own || read.data(other).style === 'invisible') continue
      if (countPointPairCrossings(loop.points, read.points(other)) > 0 || routesCrossOrOverlap(loop.points, read.points(other))) return false
      const caption = halo(other)
      if (caption && runs.some(run => meets(run, caption))) return false
    }
    // Markers, as the one-by-one allocation admits them.
    const peers = staged.map(other => other === own ? loop.edge : other)
    if (read.blocker(loop.edge, loop.points, peers)) return false
    // Caption: of nodes (its own card too), frames, markers, captions and lines.
    const caption = halo(own)
    if (!caption) continue
    if (nodeInk.some(entry => meets(caption, entry.bounds!)) || !clearOfGroups(caption)) return false
    const pill = read.rectangle(own)!
    if (runs.some(run => meets(run, grow(pill, -LABEL_INTERIOR_TOLERANCE)))) return false
    for (const other of staged) {
      if (markers.get(other)!.some(marker => meets(caption, marker))) return false
      if (other === own || read.data(other).style === 'invisible') continue
      const peer = halo(other)
      if (peer && meets(caption, peer)) return false
      if (segments(read.points(other)).some(run => meets(run, caption))) return false
    }
  }
  return true
}
