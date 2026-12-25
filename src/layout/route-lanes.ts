import { segmentThroughShape } from '../shape-footprint-crossing.ts'
import type { PortLaneRead } from './passes/port-access.ts'
import type { TerminalAssignment } from './terminal-assignment.ts'
import type { RouteClass } from '../types.ts'
import { runBreaksHeader } from '../graph-group-header.ts'
import { routeChannelMayBlock } from '../shared/route-channel-geometry.ts'
import { nodeLaneIndexForQuery, nodeLaneCell } from '../shared/node-lane-index.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import type { DiamondFacet, Direction, Point, PortSide, PositionedEdge, PositionedGroup, PositionedNode, RouteBlocker } from '../types.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { shapeRoutingProfile, type ShapeRoutingInput } from '../shape-outline.ts'
import { countPointPairCrossings } from '../shared/edge-crossing-pair.ts'
import { measurePairContact, ROUTE_CONTACT_RADIUS } from '../shared/edge-crossings.ts'
import { countOpposingRouteOverlaps } from '../shared/edge-overlaps.ts'
import { laneMarkerBlocker, ownsLayoutRouteInputs } from './route-marker-clearance.ts'
import { terminalAssignment } from './terminal-assignment.ts'
import { CAPTION_BESIDE_GAP, LABEL_PILL_PADDING, edgeStrokeWidth, labelEndpointClearance, labelHaloExtension, labelRectangle, pillRectangle } from '../shared/edge-label-geometry.ts'
import { pillMeetsGeometryGroupFrame } from './label-conflicts.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import {
  EPS,
  CLEARANCE,
  LABEL_CLEARANCE,
  PORT_TOLERANCE,
  PAIR_SEPARATION,
  shapePorts,
  diamondFacetPorts,
  portAt,
  isStraightenable,
  hasFacetAttachments,
  type LabelMetricsStyle,
  type Axis,
  axisFor,
  axisPoint,
  simplifyPolyline,
  isMonotoneStaircase,
  type CrossSpan,
  attachSpan,
  anchorMain,
  type LaneContext,
  setRoutePoints,
  indexRouteNodes,
  facingSide,
} from './route-geometry.ts'

export interface LaneProofRead<Node, Edge, Group> extends Pick<PortLaneRead<Node, Edge, Group>,
  'nodes' | 'edges' | 'groups' | 'id' | 'shape' | 'edge' | 'points' | 'label' | 'group' | 'children'> {
  readonly style: LabelMetricsStyle
  readonly classes?: readonly RouteClass[]
  readonly sideUse?: ReadonlyMap<string, number>
  readonly fixedLabels?: boolean
  readonly finalLabelClearance?: boolean
  terminals(): TerminalAssignment<Edge>
  nodeCandidates?(axis: Axis, cross: number): Iterable<Node>
  lanePeers?(axis: Axis, cross: number, lo: number, hi: number): readonly Edge[]
  routePeers?(points: readonly Point[]): readonly Edge[]
  channelPredicate?(): ((edge: Edge, axis: Axis, cross: number, lo: number, hi: number) => boolean) | undefined
  spreadLane?(edge: Edge, source: Node, axis: Axis): number | undefined
  cacheCrossings?(): boolean
}

// Share stateless call targets; context-dependent callbacks stay local.
const positionedNodeId = (node: PositionedNode) => node.id
const positionedNodeShape = (node: PositionedNode) => node
const positionedEdge = (edge: PositionedEdge) => edge
const positionedPoints = (edge: PositionedEdge) => edge.points
const positionedLabel = (edge: PositionedEdge) => edge.labelPosition
const positionedGroup = (group: PositionedGroup) => group
const positionedChildren = (group: PositionedGroup) => group.children

function positionedLaneProofRead(ctx: LaneContext): LaneProofRead<PositionedNode, PositionedEdge, PositionedGroup> {
  return {
    get nodes() { return ctx.nodes }, get edges() { return ctx.edges }, get groups() { return ctx.groups ?? [] },
    id: positionedNodeId, shape: positionedNodeShape, edge: positionedEdge, points: positionedPoints, label: positionedLabel,
    group: positionedGroup, children: positionedChildren,
    get style() { return ctx.style }, get classes() { return ctx.classes }, get sideUse() { return ctx.sideUse },
    get fixedLabels() { return ctx.fixedLabels }, get finalLabelClearance() { return ctx.finalLabelClearance },
    terminals: () => ctx.terminals ?? terminalAssignment(ctx.edges),
    *nodeCandidates(axis, cross) {
      const index = nodeLaneIndexForQuery(ctx.nodeLaneIndexes, ctx.nodes, axis.cross, CLEARANCE), cell = index ? nodeLaneCell(index, cross) : null
      const indexed = index && cell !== null, from = indexed ? index.offsets[cell] ?? 0 : 0, to = indexed ? index.offsets[cell + 1] ?? 0 : ctx.nodes.length
      for (let at = from; at < to; at++) yield ctx.nodes[indexed ? index.ordinals[at]! : at]!
    },
    lanePeers: (axis, cross, lo, hi) => ctx.routeIndex?.nearLane(axis.cross, cross, lo, hi) ?? ctx.edges,
    routePeers: points => ctx.routeIndex?.nearRoute(points) ?? ctx.edges,
    channelPredicate() { const channels = ctx.routeChannelGeometry; return channels ? (edge, axis, cross, lo, hi) => routeChannelMayBlock(channels, edge, axis.cross, cross, lo, hi, CLEARANCE, EPS) : undefined },
    spreadLane: (edge, source, axis) => diamondSpreadLane(edge, source, ctx, axis),
    cacheCrossings: () => Boolean(ctx.nodeLaneIndexes && !customTextMeasurementActive()),
  }
}

const positionedBlockerReads = new WeakMap<LaneContext, LaneProofRead<PositionedNode, PositionedEdge, PositionedGroup>>()

/** Reuse only the readonly translation callbacks. Every getter, index query
 * and policy lookup still reads the live context at its original callsite.
 * Write-extended straightening keeps its fresh adapter. */
function positionedBlockerRead(ctx: LaneContext): LaneProofRead<PositionedNode, PositionedEdge, PositionedGroup> {
  if (ctx === null || (typeof ctx !== 'object' && typeof ctx !== 'function')) return positionedLaneProofRead(ctx)
  let read = positionedBlockerReads.get(ctx)
  if (!read) positionedBlockerReads.set(ctx, read = positionedLaneProofRead(ctx))
  return read
}

function movableGeometryReciprocalLabel<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, at: Edge, otherAt: Edge): boolean {
  if (read.fixedLabels || read.finalLabelClearance) return false
  const edge = read.edge(at), other = read.edge(otherAt)
  if (!read.classes || edge.edgeIndex === undefined || other.edgeIndex === undefined) return false
  return read.classes[edge.edgeIndex] === 'primary-forward' && read.classes[other.edgeIndex] === 'feedback' && other.source === edge.target && other.target === edge.source
}

/** Port-ranking sharpness: a diamond's vertex is the strongest anchor. */
export function portSharpness(node: ShapeRoutingInput): number {
  return hasFacetAttachments(node) ? 2 : 1
}

export function portPoint(node: ShapeRoutingInput, side: PortSide | DiamondFacet): Point {
  if (hasFacetAttachments(node) && (side === 'NE' || side === 'SE' || side === 'SW' || side === 'NW')) {
    return diamondFacetPorts(node)[side]
  }
  return shapePorts(node)[side as PortSide]
}

export function diamondSpreadPortSet(axis: Axis, count: number): Array<PortSide | DiamondFacet> | null {
  if (count !== 2 && count !== 3) return null
  const side = facingSide(axis, 1)
  const first = side === 'E' ? 'NE' : side === 'S' ? 'SW' : 'NW'
  const last = side === 'W' ? 'SW' : side === 'N' ? 'NE' : 'SE'
  return count === 2 ? [first, last] : [first, side, last]
}

export interface DiamondSpreadAssignment {
  sourcePort: PortSide | DiamondFacet
  sourceLane: number
  /** A two-way fork whose source side shares a straight lane span with both targets. */
  straightPair: boolean
  targetsShareRank: boolean
}

export function diamondSpreadAssignment(
  edge: PositionedEdge,
  source: PositionedNode,
  ctx: LaneContext,
  axis: Axis,
): DiamondSpreadAssignment | null {
  return diamondSpreadGeometryAssignment(positionedLaneProofRead(ctx), edge, source, axis)
}

type DiamondSpreadRead<Node, Edge> = Pick<LaneProofRead<Node, Edge, never>, 'nodes' | 'edges' | 'id' | 'shape' | 'edge' | 'classes'>
/** Existing diamond branch ordering/identity over genuine geometry handles. */
export function diamondSpreadGeometryAssignment<Node, Edge>(read: DiamondSpreadRead<Node, Edge>, edge: Edge, source: Node, axis: Axis): DiamondSpreadAssignment | null {
  if (!hasFacetAttachments(read.shape(source)) || read.edge(edge).edgeIndex === undefined || read.classes?.[read.edge(edge).edgeIndex!] !== 'primary-forward') {
    return null
  }
  const nodeMap = new Map<string, Node>()
  read.nodes.forEach(node => nodeMap.set(read.id(node), node))
  const siblings = read.edges
    .filter(candidate => read.edge(candidate).source === read.edge(edge).source &&
      read.edge(candidate).edgeIndex !== undefined &&
      read.classes?.[read.edge(candidate).edgeIndex!] === 'primary-forward' &&
      nodeMap.has(read.edge(candidate).target))
    .sort((a, b) => {
      const aTarget = nodeMap.get(read.edge(a).target)!
      const bTarget = nodeMap.get(read.edge(b).target)!
      const aCross = read.shape(aTarget)[axis.cross] + (axis.cross === 'y' ? read.shape(aTarget).height : read.shape(aTarget).width) / 2
      const bCross = read.shape(bTarget)[axis.cross] + (axis.cross === 'y' ? read.shape(bTarget).height : read.shape(bTarget).width) / 2
      return aCross - bCross || (read.edge(a).edgeIndex ?? 0) - (read.edge(b).edgeIndex ?? 0)
    })
  const ports = diamondSpreadPortSet(axis, siblings.length)
  if (!ports) return null
  const index = siblings.indexOf(edge)
  if (index < 0) return null
  const sourcePort = ports[index]!
  const targetMains = siblings.map(candidate => {
    const target = nodeMap.get(read.edge(candidate).target)!
    return read.shape(target)[axis.main] + (axis.main === 'x' ? read.shape(target).width : read.shape(target).height) / 2
  })
  const sourceSpan = siblings.length === 2 ? attachSpan(read.shape(source), axis, 1) : null
  const straightPair = !!sourceSpan && siblings.every(candidate => {
    const span = attachSpan(read.shape(nodeMap.get(read.edge(candidate).target)!), axis, -1)
    return !!span && Math.min(span.hi, sourceSpan.hi) - Math.max(span.lo, sourceSpan.lo) > EPS
  })
  return { sourcePort, sourceLane: portPoint(read.shape(source), sourcePort)[axis.cross], straightPair, targetsShareRank: Math.max(...targetMains) - Math.min(...targetMains) <= 1 }
}

export function diamondSpreadLane(edge: PositionedEdge, source: PositionedNode, ctx: LaneContext, axis: Axis): number | undefined {
  return diamondSpreadAssignment(edge, source, ctx, axis)?.sourceLane
}

export interface DiamondSpreadTargetPortConstraint {
  sourcePort: PortSide | DiamondFacet
  sourceLane: number
  targetPort: PortSide
  targetLane: number
}

export function diamondSpreadTargetPortConstraint(
  edge: PositionedEdge,
  source: PositionedNode,
  target: PositionedNode,
  ctx: LaneContext,
  axis: Axis,
): DiamondSpreadTargetPortConstraint | null {
  return diamondSpreadGeometryTargetPortConstraint(positionedLaneProofRead(ctx), edge, source, target, axis)
}

export function diamondSpreadGeometryTargetPortConstraint<Node, Edge>(read: DiamondSpreadRead<Node, Edge>, edge: Edge, source: Node, target: Node, axis: Axis): DiamondSpreadTargetPortConstraint | null {
  const spread = diamondSpreadGeometryAssignment(read, edge, source, axis)
  // A two-way fork whose source side shares a lane span with both targets
  // leaves its lines to the straight-lane proof: pinning each to its
  // target's facing port would add a Z to both. A three-way fork, or a pair
  // with no common span, still converges on the targets' ports symmetrically.
  if (!spread || !spread.targetsShareRank || spread.straightPair) return null
  const targetPort = facingSide(axis, -1)
  const targetLane = shapePorts(read.shape(target))[targetPort][axis.cross]
  if (Math.abs(spread.sourceLane - targetLane) <= PORT_TOLERANCE) return null
  return { sourcePort: spread.sourcePort, sourceLane: spread.sourceLane, targetPort, targetLane }
}

export function satisfiesDiamondSpreadTargetPortConstraint(edge: PositionedEdge, source: PositionedNode, target: PositionedNode, constraint: DiamondSpreadTargetPortConstraint): boolean {
  return satisfiesGeometryDiamondSpreadTargetPortConstraint(() => edge.points, source, target, constraint)
}

export function satisfiesGeometryDiamondSpreadTargetPortConstraint(points: () => readonly Point[], source: ShapeRoutingInput, target: ShapeRoutingInput, constraint: DiamondSpreadTargetPortConstraint): boolean {
  if (points().length <= 2) return false
  const start = points()[0]!
  const end = points()[points().length - 1]!
  const sourcePort = portPoint(source, constraint.sourcePort)
  const targetPort = shapePorts(target)[constraint.targetPort]
  return Math.abs(start.x - sourcePort.x) <= PORT_TOLERANCE && Math.abs(start.y - sourcePort.y) <= PORT_TOLERANCE && Math.abs(end.x - targetPort.x) <= PORT_TOLERANCE && Math.abs(end.y - targetPort.y) <= PORT_TOLERANCE
}

export function edgeId(e: { source: string; target: string }): string {
  return `${e.source}->${e.target}`
}

/**
 * Prove a straight lane at cross-coordinate `c`, spanning [mainLo, mainHi] on
 * the flow axis, clear for `edge`. Returns the blockers ([] = proof succeeded).
 */
export function directLaneBlockers(
  edge: PositionedEdge,
  c: number,
  mainLo: number,
  mainHi: number,
  ctx: LaneContext,
  axis: Axis = ctx.axis,
): RouteBlocker[] {
  return directLaneGeometryBlockers(positionedBlockerRead(ctx), edge, c, mainLo, mainHi, axis)
}

export function directLaneGeometryBlockers<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, edge: Edge, c: number, mainLo: number, mainHi: number, axis: Axis): RouteBlocker[] {
  return collectLaneGeometryBlockers(read, edge, c, mainLo, mainHi, axis, false, true)
}

/** Repair candidates only need an existence proof. Stop at the first blocker;
 * certificate-producing callers still collect the complete ordered evidence. */
export function hasDirectLaneBlocker(
  edge: PositionedEdge, c: number, mainLo: number, mainHi: number, ctx: LaneContext, axis: Axis, carriesLabel = true,
): boolean {
  return hasDirectLaneGeometryBlocker(positionedBlockerRead(ctx), edge, c, mainLo, mainHi, axis, carriesLabel)
}

export function hasDirectLaneGeometryBlocker<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, edge: Edge, c: number, mainLo: number, mainHi: number, axis: Axis, carriesLabel = true): boolean {
  return collectLaneGeometryBlockers(read, edge, c, mainLo, mainHi, axis, true, carriesLabel)
}

function collectLaneGeometryBlockers<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, member: Edge, c: number, mainLo: number, mainHi: number, axis: Axis, firstOnly: false, carriesLabel: boolean): RouteBlocker[]
function collectLaneGeometryBlockers<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, member: Edge, c: number, mainLo: number, mainHi: number, axis: Axis, firstOnly: true, carriesLabel: boolean): boolean
function collectLaneGeometryBlockers<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, member: Edge, c: number, mainLo: number, mainHi: number, axis: Axis, firstOnly: boolean, carriesLabel: boolean): RouteBlocker[] | boolean
function collectLaneGeometryBlockers<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, member: Edge, c: number, mainLo: number, mainHi: number, axis: Axis, firstOnly: boolean, carriesLabel: boolean): RouteBlocker[] | boolean {
  const edge = read.edge(member)
  const blockers: RouteBlocker[] | undefined = firstOnly ? undefined : []

  for (const at of read.nodeCandidates?.(axis, c) ?? read.nodes) {
    const node = read.shape(at)
    if (read.id(at) === edge.source || read.id(at) === edge.target) continue
    const nCrossLo = (axis.cross === 'x' ? node.x : node.y) - CLEARANCE
    const nCrossHi = (axis.cross === 'x' ? node.x : node.y) + (axis.cross === 'y' ? node.height : node.width) + CLEARANCE
    if (c > nCrossLo && c < nCrossHi) {
      const nMainLo = (axis.main === 'x' ? node.x : node.y) - CLEARANCE
      const nMainHi = (axis.main === 'x' ? node.x : node.y) + (axis.main === 'x' ? node.width : node.height) + CLEARANCE
      if (Math.min(mainHi, nMainHi) - Math.max(mainLo, nMainLo) > EPS) {
        if (firstOnly) return true
        blockers!.push({ kind: 'node', id: read.id(at) })
      }
    }
  }

  if (read.groups.length && edge.style !== 'invisible') {
    const headerBlocks = (at: Group): boolean => {
      const group = read.group(at)
      // No text measurement or cached group geometry in a lane proof. If the
      // retained band is absent, the whole frame remains a conservative block.
      const height = group.concurrencyRegion ? 0 : group.headerHeight ?? group.height
      const invalid = !Number.isFinite(height) || height < 0
      const a = axis.main === 'x' ? { x: mainLo, y: c } : { x: c, y: mainLo }, b = axis.main === 'x' ? { x: mainHi, y: c } : { x: c, y: mainHi }
      // The crossing beside the title is judged on the edge's own ends; a
      // lane proved for an edge without a route, or against the whole-frame
      // stand-in for an absent band, admits none (with no retained title
      // block, crossesHeaderBesideTitle refuses it).
      const routed = read.points(member).length > 1
      const start = routed ? read.points(member)[0]! : a, end = routed ? read.points(member).at(-1)! : b
      const banded = routed && group.headerHeight !== undefined ? group : { ...group, labelBlock: undefined }
      if (invalid || mainHi > mainLo && runBreaksHeader(banded, height, start, end, a, b, read.style)) {
        if (firstOnly) return true
        blockers!.push({ kind: 'group-header', id: group.id })
      }
      for (const child of read.children(at)) if (headerBlocks(child)) return true
      return false
    }
    for (const group of read.groups) if (headerBlocks(group)) return true
    // Nor may it run through a group that holds neither end, or along its
    // frame within the lane clearance: it would read as entering that group
    // (foreignGroupPass) or as its outline. In chalkboard mermaid#4790's
    // Service2 --> Database1 straightened 1px inside Service3's frame. A lane
    // ending at the frame crosses it, which is not this check's to refuse.
    // The frame stands as a node; State concurrency regions draw no frame
    // and bound no route.
    const box = (id: string, groups: readonly Group[]): { x: number; y: number; width: number; height: number } | undefined => {
      for (const at of groups) {
        const group = read.group(at)
        if (group.id === id) return group
        const found = box(id, read.children(at))
        if (found) return found
      }
      return undefined
    }
    const ends = [edge.source, edge.target].map(id => { const at = read.nodes.find(node => read.id(node) === id); return at === undefined ? box(id, read.groups) : read.shape(at) }).filter(end => end !== undefined)
    const holds = (group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>, end: { x: number; y: number; width: number; height: number }): boolean => {
      const x = end.x + end.width / 2, y = end.y + end.height / 2
      return x > group.x && x < group.x + group.width && y > group.y && y < group.y + group.height
    }
    const foreignPass = (at: Group): boolean => {
      const group = read.group(at)
      if (ends.some(end => holds(group, end))) return read.children(at).some(foreignPass)
      const crossLo = axis.cross === 'x' ? group.x : group.y, crossHi = crossLo + (axis.cross === 'x' ? group.width : group.height)
      const frameLo = (axis.main === 'x' ? group.x : group.y) + 1, frameHi = frameLo - 2 + (axis.main === 'x' ? group.width : group.height)
      if (group.concurrencyRegion || c <= crossLo - CLEARANCE || c >= crossHi + CLEARANCE || Math.min(mainHi, frameHi) - Math.max(mainLo, frameLo) <= EPS) return false
      if (!firstOnly) blockers!.push({ kind: 'node', id: group.id })
      return true
    }
    // Membership is judged only when both ends are placed boxes.
    if (ends.length === 2) for (const group of read.groups) if (foreignPass(group) && firstOnly) return true
  }

  const channelMayBlock = read.channelPredicate?.()
  const peers = read.lanePeers?.(axis, c, mainLo, mainHi) ?? read.edges
  for (const otherAt of peers) {
    const other = read.edge(otherAt)
    // Compare by edgeIndex as well as identity: validation proves lanes on a
    // copy of the edge, and the original must not block its own lane.
    if (otherAt === member || (edge.edgeIndex !== undefined && other.edgeIndex === edge.edgeIndex)) continue
    const block = !movableGeometryReciprocalLabel(read, member, otherAt) && other.label && read.label(otherAt)
      ? other.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(other.label, other.labelContent), read.style) : undefined
    if (block) {
      const width = block.width + 2 * LABEL_PILL_PADDING, height = block.height + 2 * LABEL_PILL_PADDING
      const x = read.label(otherAt)!.x - width / 2, y = read.label(otherAt)!.y - height / 2
      const rMainLo = (axis.main === 'x' ? x : y) - CLEARANCE
      const rMainHi = rMainLo + (axis.main === 'x' ? width : height) + 2 * CLEARANCE
      const rCrossLo = (axis.cross === 'y' ? y : x) - CLEARANCE
      const rCrossHi = rCrossLo + (axis.cross === 'y' ? height : width) + 2 * CLEARANCE
      if (c > rCrossLo && c < rCrossHi && Math.min(mainHi, rMainHi) - Math.max(mainLo, rMainLo) > EPS) {
        if (firstOnly) return true
        blockers!.push({ kind: 'label', id: edgeId(other) })
      }
    }
    // Collinear overlap with another edge's flow-axis segment would merge the
    // two lines visually ("channel" conflict). Perpendicular crossings are
    // fine. Exception: two edges into the SAME target may converge exactly
    // collinearly at the shared target port — the classic flowchart fan-in
    // merge, where the final approaches draw as one line into one arrowhead —
    // when that shared ink can stand for both relationships.
    if (channelMayBlock && !channelMayBlock(otherAt, axis, c, mainLo, mainHi)) continue
    for (let i = 1; i < read.points(otherAt).length; i++) {
      const a = read.points(otherAt)[i - 1]!, b = read.points(otherAt)[i]!
      if (Math.abs((axis.cross === 'x' ? a.x : a.y) - (axis.cross === 'x' ? b.x : b.y)) > EPS) continue
      if (Math.abs((axis.cross === 'x' ? a.x : a.y) - c) >= CLEARANCE) continue
      const sLo = Math.min((axis.main === 'x' ? a.x : a.y), (axis.main === 'x' ? b.x : b.y))
      const sHi = Math.max((axis.main === 'x' ? a.x : a.y), (axis.main === 'x' ? b.x : b.y))
      if (Math.min(mainHi, sHi) - Math.max(mainLo, sLo) > EPS) {
        if (read.terminals().shares(member, otherAt, 'end') &&
          Math.abs((axis.cross === 'x' ? a.x : a.y) - c) < EPS && i === read.points(otherAt).length - 1) {
          continue
        }
        if (firstOnly) return true
        blockers!.push({ kind: 'channel', id: edgeId(other) })
        break
      }
    }
  }

  if (edge.label && carriesLabel) {
    const m = (edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label, edge.labelContent), read.style))
    const span = (axis.main === 'x' ? m.width : m.height) + 2 * LABEL_PILL_PADDING
    if (mainHi - mainLo < span + LABEL_CLEARANCE) {
      if (firstOnly) return true
      blockers!.push({ kind: 'label', id: edgeId(edge) })
    }
  }

  return firstOnly ? false : dedupeBlockers(blockers!)
}

/**
 * Find a position ON the straight lane where this edge's label can sit
 * without overlapping nodes, other edges' labels, or other edges' segments
 * (spec §11.4: labels are obstacles for each other). Tries the midpoint,
 * then 1/3 and 2/3, so parallel labeled pairs with room stagger their
 * labels. On-lane only: a label must sit on its own route so the
 * label-to-edge association stays unambiguous (Kakoulis–Tollis); an edge
 * whose lane cannot host its label does not straighten — with ELK's
 * feedbackEdges routing it loops through an outer channel instead, where
 * the inline label dummy has reserved space. Returns null when no slot is
 * clear.
 */
export function findLabelSlot(edge: PositionedEdge, start: Point, end: Point, ctx: LaneContext): Point | null {
  return searchLabelSlot(edge, start, end, ctx)
}

type Obstacle = { x: number; y: number; w: number; h: number; x1: number; y1: number; gap: number }

/** Z candidates for one edge see the same nodes, captions and shafts until
 * the first write ends the search. Each leg still clips that ordered list to
 * its own band. A caller or host measurement may change obstacles mid-search. */
export function zLabelSlots(edge: PositionedEdge, ctx: LaneContext) {
  const fixed = ownsLayoutRouteInputs(ctx.edges, ctx.style) ? { obstacles: undefined } : undefined
  return (start: Point, end: Point) => searchLabelSlot(edge, start, end, ctx, fixed)
}

function searchLabelSlot(edge: PositionedEdge, start: Point, end: Point, ctx: LaneContext, fixed?: { obstacles: Obstacle[] | undefined }): Point | null {
  return searchLabelGeometrySlot(positionedLaneProofRead(ctx), edge, start, end, fixed)
}

export function searchLabelGeometrySlot<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, member: Edge, start: Point, end: Point, fixed?: { obstacles: Obstacle[] | undefined }): Point | null {
  const edge = read.edge(member)
  if (!edge.label) return { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  const m = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label, edge.labelContent), read.style)
  const PAD = 2

  const lineWidth = read.style.lineWidth ?? 1
  const sourceClearance = labelEndpointClearance(edge, lineWidth, 'start'), targetClearance = labelEndpointClearance(edge, lineWidth, 'end')
  // The final closure runs after the last label pass, so its candidate must
  // already satisfy the renderer's 8px label halo against every node. Own
  // endpoints keep the halo, their marker and a visible run of line.
  const nodeClearance = (node: Node): number => Math.max(read.finalLabelClearance ? 8 : PAD,
    read.id(node) === edge.source ? sourceClearance : 0, read.id(node) === edge.target ? targetClearance : 0)
  // Production may ignore a reciprocal feedback label because a later label
  // pass can move it. Final closure has no such future pass: both rendered
  // 8px halos must clear now (16px between the inner pills).
  const labelGap = read.finalLabelClearance ? 16 : PAD, routeGap = read.finalLabelClearance ? 8 : PAD
  const others = fixed?.obstacles ? [] : read.edges.filter(other => other !== member && !(edge.edgeIndex !== undefined && read.edge(other).edgeIndex === edge.edgeIndex))
  const otherLabel = (other: Edge) => !read.finalLabelClearance && movableGeometryReciprocalLabel(read, member, other) ? null : labelRectangle({ ...read.edge(other), labelPosition: read.label(other) }, read.style)
  const vertical = Math.abs(start.x - end.x) < EPS, axisAligned = vertical !== (Math.abs(start.y - end.y) < EPS)
  const main = vertical ? 'y' : 'x', cross = vertical ? 'x' : 'y', crossEnd = vertical ? 'x1' : 'y1', mainEnd = vertical ? 'y1' : 'x1'
  const half = (vertical ? m.height : m.width) / 2 + LABEL_PILL_PADDING, crossHalf = (vertical ? m.width : m.height) / 2 + LABEL_PILL_PADDING
  // Every seat is tested against the same obstacles: nodes, other pills and
  // other routes' segments, each with its own clearance. Collect them once.
  // Seats on an axis-aligned lane share the pill's cross band and stay within
  // half a pill of the lane, so an obstacle clear of that box blocks none.
  const bandLo = Math.min(start[cross], end[cross]) - crossHalf - 1e-6, bandHi = Math.max(start[cross], end[cross]) + crossHalf + 1e-6
  const reachLo = Math.min(start[main], end[main]) - half - 1e-6, reachHi = Math.max(start[main], end[main]) + half + 1e-6
  let obstacleList: Obstacle[] | undefined
  const obstacles = (): Obstacle[] => {
    if (obstacleList) return obstacleList
    const inBand = (x: number, y: number, x1: number, y1: number, gap: number) =>
      !axisAligned || (vertical ? x1 : y1) + gap >= bandLo && (vertical ? x : y) - gap <= bandHi
        && (vertical ? y1 : x1) + gap >= reachLo && (vertical ? y : x) - gap <= reachHi
    if (fixed?.obstacles) return obstacleList = fixed.obstacles.filter(o => inBand(o.x, o.y, o.x1, o.y1, o.gap))
    const list: Obstacle[] = obstacleList = []
    const all: Obstacle[] | undefined = fixed ? [] : undefined
    const add = (x: number, y: number, w: number, h: number, x1: number, y1: number, gap: number): void => {
      const near = inBand(x, y, x1, y1, gap)
      if (!near && !all) return
      const obstacle = { x, y, w, h, x1, y1, gap }
      all?.push(obstacle)
      if (near) list.push(obstacle)
    }
    for (const node of read.nodes) { const box = read.shape(node); add(box.x, box.y, box.width, box.height, box.x + box.width, box.y + box.height, nodeClearance(node)) }
    for (const other of others) {
      const rect = otherLabel(other)
      if (rect) add(rect.x, rect.y, rect.width, rect.height, rect.right, rect.bottom, labelGap)
      for (let i = 1; i < read.points(other).length; i++) {
        const a = read.points(other)[i - 1]!,
          b = read.points(other)[i]!
        const sxLo = Math.min(a.x, b.x),
          sxHi = Math.max(a.x, b.x)
        const syLo = Math.min(a.y, b.y),
          syHi = Math.max(a.y, b.y)
        add(sxLo, syLo, sxHi - sxLo, syHi - syLo, sxHi, syHi, routeGap)
      }
    }
    if (fixed) fixed.obstacles = all
    return list
  }
  // The pill overlaps the obstacle or comes closer to it than its gap.
  const pillWithinObstacleGap = (pill: Rectangle, o: Obstacle): boolean => pill.x < o.x + o.w + o.gap && pill.right + o.gap > o.x && pill.y < o.y + o.h + o.gap && pill.bottom + o.gap > o.y
  const slotClear = (cx: number, cy: number): boolean => {
    const pill = pillRectangle(cx, cy, m)
    return !obstacles().some(o => pillWithinObstacleGap(pill, o))
  }

  // A caption keeps off group title bands and frame lines where a seat on
  // its lane allows it; only a lane with no such seat takes the first clear
  // one. Frames never refuse a lane: they rank its seats.
  const frames = read.groups
  const frameClear = (cx: number, cy: number): boolean => !pillMeetsGeometryGroupFrame(pillRectangle(cx, cy, m), frames, read.group, read.children)
  // Seats just beside each frame line and title band, for the lane search.
  const frameObstacles: Obstacle[] = []
  const walk = (groups: readonly Group[]): void => {
    for (const at of groups) {
      const group = read.group(at)
      const x1 = group.x + group.width, y1 = group.y + group.height, header = group.concurrencyRegion ? 0 : group.headerHeight ?? 0
      if (!group.concurrencyRegion) for (const line of [
        { x: group.x, y: group.y, w: 0, h: group.height }, { x: x1, y: group.y, w: 0, h: group.height },
        { x: group.x, y: group.y, w: group.width, h: 0 }, { x: group.x, y: y1, w: group.width, h: 0 },
      ]) frameObstacles.push({ ...line, x1: line.x + line.w, y1: line.y + line.h, gap: 0 })
      if (header > 0) frameObstacles.push({ x: group.x, y: group.y, w: group.width, h: header, x1, y1: group.y + header, gap: 0 })
      walk(read.children(at))
    }
  }
  if (axisAligned) walk(frames)
  const search = (admit: (cx: number, cy: number) => boolean, extra: readonly Obstacle[]): Point | null => {
    // Discrete candidate positions along the lane (Kakoulis–Tollis candidate
    // sets), center-out: the midpoint reads best, the outer slots rescue lanes
    // whose middle band is occupied by a neighboring node or pill.
    for (const t of [0.5, 1 / 3, 2 / 3, 0.25, 0.75, 1 / 6, 5 / 6]) {
      const cx = start.x + (end.x - start.x) * t
      const cy = start.y + (end.y - start.y) * t
      if (admit(cx, cy)) return { x: cx, y: cy }
    }
    // A crowded or only just long enough lane can miss every sample while a
    // clear seat remains between its obstacles. Try the seats just beside each
    // obstacle crossing the pill's band, nearest the midpoint first.
    if (!axisAligned) return null
    const lo = Math.min(start[main], end[main]), hi = Math.max(start[main], end[main]), mid = (lo + hi) / 2
    if (hi - lo < 2 * half - 2 * EPS) return null
    const seats = [mid]
    for (const o of [...obstacles(), ...extra]) {
      if (o[crossEnd] + o.gap <= start[cross] - crossHalf || o[cross] - o.gap >= start[cross] + crossHalf) continue
      seats.push(o[main] - o.gap - half - EPS, o[mainEnd] + o.gap + half + EPS)
    }
    // The whole pill stays on its own lane: a lane ending at a bend has no
    // node there to push a seat back, and a pill over the corner reads as
    // belonging to neither run.
    const ranked = seats.filter(seat => seat >= lo + half - EPS && seat <= hi - half + EPS).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b)
    for (const seat of ranked.slice(0, 16)) {
      const point = main === 'x' ? { x: seat, y: start.y } : { x: start.x, y: seat }
      if (admit(point.x, point.y)) return point
    }
    return null
  }
  return (frames.length ? search((cx, cy) => slotClear(cx, cy) && frameClear(cx, cy), frameObstacles) : null) ?? search(slotClear, [])
}

/** Allocation-free broad phase for `measureRouteContacts`: every touch or
 * shared run puts a vertex of one route within the contact radius of the
 * other route. */
function routesNear(a: readonly Point[], b: readonly Point[]): boolean {
  const near = (vertices: readonly Point[], route: readonly Point[]): boolean => {
    for (const p of vertices) for (let i = 1; i < route.length; i++) {
      const q = route[i - 1]!, r = route[i]!
      if (p.x >= Math.min(q.x, r.x) - ROUTE_CONTACT_RADIUS && p.x <= Math.max(q.x, r.x) + ROUTE_CONTACT_RADIUS
        && p.y >= Math.min(q.y, r.y) - ROUTE_CONTACT_RADIUS && p.y <= Math.max(q.y, r.y) + ROUTE_CONTACT_RADIUS) return true
    }
    return false
  }
  return near(a, b) || near(b, a)
}

/** 1 when `points`, drawn for `edge`, touches or shares a run with `other`
 * although the two share no endpoint (`measureRouteContacts`), else 0. */
export function routePairContact(points: readonly Point[], edge: Pick<PositionedEdge, 'source' | 'target'>, other: Pick<PositionedEdge, 'source' | 'target'> & { readonly points: readonly Point[] }): number {
  if (other.source === edge.source || other.source === edge.target || other.target === edge.source || other.target === edge.target
    || !routesNear(points, other.points)) return 0
  return Number(measurePairContact(points, other.points) > 0)
}

/** Use the same visible proper crossings for proposals and final scoring. */
export function countRouteCrossings(points: readonly Point[], edge: PositionedEdge, ctx: LaneContext, stopAfter = Infinity): number {
  return countGeometryRouteCrossings(positionedLaneProofRead(ctx), points, edge, stopAfter)
}

export function countGeometryRouteCrossings<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, points: readonly Point[], member: Edge, stopAfter = Infinity): number {
  const edge = read.edge(member)
  if (edge.style === 'invisible') return 0
  let count = 0
  for (const otherAt of read.routePeers?.(points) ?? read.edges) {
    const other = read.edge(otherAt)
    if (otherAt === member || other.style === 'invisible' || (edge.edgeIndex !== undefined && other.edgeIndex === edge.edgeIndex)) continue
    // The exact pair query includes the allocation-free broad phase; do not
    // traverse both routes once to reject, then again to count crossings.
    count += countPointPairCrossings(points, read.points(otherAt))
    // Pair counts are already deduplicated and nonnegative. Once the total
    // exceeds the allowed count, later peers cannot change the rejection.
    if (count > stopAfter) return count
  }
  return count
}

/**
 * Whether a route passes through some non-incident node: the signature of a
 * stale path after a later pass moved a node into an already-routed corridor
 * (issue #25 rule 9). It triggers a proof-gated repair.
 */
export function routeThroughNode(edge: PositionedEdge, ctx: LaneContext): boolean {
  return routeThroughNodeGeometry(positionedLaneProofRead(ctx), edge)
}

export function routeThroughNodeGeometry<Node, Edge>(read: Pick<LaneProofRead<Node, Edge, never>, 'nodes' | 'id' | 'shape' | 'edge' | 'points'>, edge: Edge): boolean {
  for (const node of read.nodes) {
    if (read.id(node) === read.edge(edge).source || read.id(node) === read.edge(edge).target) continue
    if (routeThroughShape(read.points(edge), read.shape(node))) return true
  }
  return false
}

export function dedupeBlockers(blockers: RouteBlocker[]): RouteBlocker[] {
  const seen = new Set<string>()
  return blockers.filter(b => {
    const key = `${b.kind}:${b.id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ============================================================================
// Certifying straightener
// ============================================================================

export interface StraightenAttempt {
  applied: boolean
  blockers: RouteBlocker[]
  /** Which candidate lane won (0 = the preferred one). */
  usedCandidateIndex?: number
}

/**
 * Try to collapse one monotone staircase to a straight lane. Candidate lanes
 * are tried in order: the target endpoint's cross-coordinate (moves only the
 * source end), the source endpoint's (moves only the target end), the
 * extremes of the existing route (the channel the router already proved
 * navigable — how a feedback edge wrapping a node collapses onto its outer
 * channel), then the center of the two attachment spans' overlap. The first
 * candidate that lies in both spans and proves clear wins.
 *
 * `axis` carries the edge's own flow direction: the graph axis for
 * primary-forward edges, the sign-flipped axis for feedback edges (their
 * forward-facing side is the graph's backward-facing one).
 */
/** The cross-lane geometry a straightening attempt works within: the two
 *  attachment spans' overlap, the diamond-relaxed overlap that port lanes may
 *  use, the ordered candidate lanes, and the port-lane predicate. Shared by the
 *  mutating straightener (tryStraighten) and the read-only predictor
 *  (straightLaneFor) so both rank lanes identically. `null` when no lane can
 *  attach (a span is missing or the relaxed overlap is empty). */
export interface LaneSearch {
  overlapLo: number
  overlapHi: number
  relaxedLo: number
  relaxedHi: number
  candidates: number[]
  isPortLane: (c: number) => boolean
  emptyRelaxed: boolean
  /** This search ends before accepting a mutation; peer routes stay fixed. */
  priorCrossings?: number
}

export function laneSearch(edge: PositionedEdge, source: PositionedNode, target: PositionedNode, ctx: LaneContext, axis: Axis, restrictToLane?: number): LaneSearch | null {
  return laneSearchGeometry(positionedLaneProofRead(ctx), edge, source, target, axis, restrictToLane)
}

export function laneSearchGeometry<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, at: Edge, source: Node, target: Node, axis: Axis, restrictToLane?: number): LaneSearch | null {
  const edge = read.edge(at)
  const srcSpan = attachSpan(read.shape(source), axis, 1, Boolean(edge.hasArrowStart))
  const tgtSpan = attachSpan(read.shape(target), axis, -1, Boolean(edge.hasArrowEnd))
  if (!srcSpan || !tgtSpan) return null

  const overlapLo = Math.max(srcSpan.lo, tgtSpan.lo)
  const overlapHi = Math.min(srcSpan.hi, tgtSpan.hi)
  // Port lanes (through a side-midpoint port) may attach the OTHER endpoint
  // closer to a diamond vertex than the aesthetic margin normally allows:
  // exact connection points outrank the margin (yFiles port-candidate costs).
  const relax = (node: Node, span: CrossSpan): CrossSpan => {
    if (!hasFacetAttachments(read.shape(node))) return span
    return { lo: read.shape(node)[axis.cross] + 2, hi: read.shape(node)[axis.cross] + (axis.cross === 'y' ? read.shape(node).height : read.shape(node).width) - 2 }
  }
  const relaxedLo = Math.max(relax(source, srcSpan).lo, relax(target, tgtSpan).lo)
  const relaxedHi = Math.min(relax(source, srcSpan).hi, relax(target, tgtSpan).hi)
  const portCross = (node: Node) => read.shape(node)[axis.cross] + (axis.cross === 'y' ? read.shape(node).height : read.shape(node).width) / 2
  const isPortLane = (c: number) => Math.abs(c - portCross(target)) <= PORT_TOLERANCE || Math.abs(c - portCross(source)) <= PORT_TOLERANCE
  if (relaxedLo > relaxedHi) {
    return { overlapLo, overlapHi, relaxedLo, relaxedHi, candidates: [], isPortLane, emptyRelaxed: true }
  }

  const candidates: number[] = []
  const push = (c: number) => {
    if (candidates.every(prev => Math.abs(prev - c) > 0.5)) candidates.push(c)
  }
  // Port lanes first (static glue). Their ORDER is the port ranking: when
  // the source is a diamond whose exit side carries exactly ONE line, its
  // vertex is the cheapest anchor and lines should EMIT from the sharp bit
  // (sharper shape wins; source wins ties). A side carrying several lines
  // spreads instead — no line hogs the point — and fan-ins still prefer the
  // target port, where same-target edges merge. Remaining candidates are
  // dynamic glue: straight, but floating on the side/facet.
  const tgtPortLane = read.shape(target)[axis.cross] + (axis.cross === 'y' ? read.shape(target).height : read.shape(target).width) / 2
  const srcPortLane = read.shape(source)[axis.cross] + (axis.cross === 'y' ? read.shape(source).height : read.shape(source).width) / 2
  const srcSideUse = read.sideUse?.get(`${read.id(source)}:${facingSide(axis, 1)}`) ?? 1
  const emitFromVertex = hasFacetAttachments(read.shape(source)) && srcSideUse === 1 && portSharpness(read.shape(source)) >= portSharpness(read.shape(target))
  // A reciprocal pair (A->B with an unlabeled B->A partner) renders as TWO
  // EQUAL parallel lines straddling the centerline at center ± SEP/2 —
  // equal deviation gives equal lengths (a diamond's facet width depends on
  // the lane's distance from the vertex), the way dot offsets reciprocal
  // splines symmetrically about the spine. The primary takes the low side,
  // the feedback the high side: deterministic and never colliding.
  const reciprocal = read.classes && read.edges.some(otherAt => { const other = read.edge(otherAt); return otherAt !== at && other.source === edge.target && other.target === edge.source && !other.label && !edge.label && other.edgeIndex !== undefined && edge.edgeIndex !== undefined })
  // A reciprocal pair BETWEEN TWO DIAMONDS (G) parts at the NEAREST facet-mids
  // rather than the generic center ± SEP/2: the two parallel lines run between
  // the diamonds' facets (never through a vertex). The primary takes the
  // upper facet (NE source-mid for an LR exit), the feedback the lower (SW);
  // the cross offset is the source diamond's own facet-mid offset (size/4), so
  // its endpoint lands exactly on a facet-mid. The target end anchors on its
  // facing facet at the same lane (on-outline, the partner's nearest mid).
  const recipDiamond = reciprocal && hasFacetAttachments(read.shape(source)) && hasFacetAttachments(read.shape(target))
  if (restrictToLane !== undefined) {
    candidates.push(restrictToLane)
  } else if (recipDiamond) {
    const own = read.classes![edge.edgeIndex!] === 'feedback' ? 1 : -1
    const srcCenter = read.shape(source)[axis.cross] + (axis.cross === 'y' ? read.shape(source).height : read.shape(source).width) / 2
    const srcFacetOffset = (axis.cross === 'y' ? read.shape(source).height : read.shape(source).width) / 4
    push(srcCenter + own * srcFacetOffset)
    push((overlapLo + overlapHi) / 2 + (own * PAIR_SEPARATION) / 2)
    push(tgtPortLane)
    push(srcPortLane)
  } else if (reciprocal) {
    const pairCenter = (overlapLo + overlapHi) / 2
    const own = read.classes![edge.edgeIndex!] === 'feedback' ? 1 : -1
    push(pairCenter + (own * PAIR_SEPARATION) / 2)
    push(tgtPortLane)
    push(srcPortLane)
  } else if (emitFromVertex) {
    push(srcPortLane)
    push(tgtPortLane)
  } else {
    const spreadLane = read.spreadLane?.(at, source, axis)
    if (spreadLane !== undefined) push(spreadLane)
    push(tgtPortLane)
    push(srcPortLane)
  }
  if (restrictToLane === undefined) {
    if (read.points(at).length > 0) {
      push(read.points(at)[read.points(at).length - 1]![axis.cross])
      push(read.points(at)[0]![axis.cross])
      const crossValues = read.points(at).map(p => p[axis.cross])
      push(Math.min(...crossValues))
      push(Math.max(...crossValues))
    }
    push((overlapLo + overlapHi) / 2)
    // Span quartiles: an unlabeled feedback loop's own cross values all sit
    // on the forward lane or outside the span, so the parallel back-lane
    // that collapses it to the classic two-arrow rendering lies between the
    // span center and a span end.
    push((overlapLo + (overlapLo + overlapHi) / 2) / 2)
    push(((overlapLo + overlapHi) / 2 + overlapHi) / 2)
    // Last, a loop back whose port lane lies outside the span may rise on
    // the nearest lane inside it, nearer port first, rather than go round.
    // Agentflow #4's "Fix the build" --x "Tests pass?" rose straight through
    // its source's centre beside the diamond's vertex; at Inter's widths
    // that centre lies 0.4px past the span, the lanes between are under the
    // "no" caption, and the loop went round to the vertex with two bends.
    if (edge.edgeIndex !== undefined && read.classes?.[edge.edgeIndex] === 'feedback') {
      const clamp = (lane: number) => Math.min(overlapHi, Math.max(overlapLo, lane))
      for (const lane of [tgtPortLane, srcPortLane].toSorted((a, b) => Math.abs(clamp(a) - a) - Math.abs(clamp(b) - b))) push(clamp(lane))
    }
  }

  return { overlapLo, overlapHi, relaxedLo, relaxedHi, candidates, isPortLane, emptyRelaxed: false }
}

/** Test ONE candidate lane `c` for a straight `source`->`target` route. Returns
 *  the proven straight endpoints when the lane is in span, monotone, obstacle-
 *  clear, crossing-free, and label-hostable; otherwise the blocker(s) that
 *  rejected it. Pure — never mutates the edge — so both the mutating
 *  straightener and the read-only predictor share one lane proof. */
export function proveLane(edge: PositionedEdge, source: PositionedNode, target: PositionedNode, c: number, ctx: LaneContext, axis: Axis, search: LaneSearch): { start: Point; end: Point; slot: Point | null } | { blockers: RouteBlocker[] } {
  return proveLaneGeometry(positionedLaneProofRead(ctx), edge, source, target, c, axis, search)
}

export function proveLaneGeometry<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, member: Edge, source: Node, target: Node, c: number, axis: Axis, search: LaneSearch): { start: Point; end: Point; slot: Point | null } | { blockers: RouteBlocker[] } {
  const lo = search.isPortLane(c) ? search.relaxedLo : search.overlapLo
  const hi = search.isPortLane(c) ? search.relaxedHi : search.overlapHi
  if (c < lo - EPS || c > hi + EPS) return { blockers: [{ kind: 'span', id: edgeId(read.edge(member)) }] }
  const srcMain = anchorMain(read.shape(source), c, axis, 1)
  const tgtMain = anchorMain(read.shape(target), c, axis, -1)
  if (srcMain === null || tgtMain === null) return { blockers: [{ kind: 'span', id: edgeId(read.edge(member)) }] }
  if ((tgtMain - srcMain) * axis.sign <= EPS) return { blockers: [{ kind: 'span', id: edgeId(read.edge(member)) }] }
  const mainLo = Math.min(srcMain, tgtMain)
  const mainHi = Math.max(srcMain, tgtMain)
  const found = collectLaneGeometryBlockers(read, member, c, mainLo, mainHi, axis, false, true)
  if (found.length > 0) return { blockers: found }
  const start: Point = axisPoint(axis, srcMain, c)
  const end: Point = axisPoint(axis, tgtMain, c)
  // A repair may never increase edge crossings: a perpendicular crossing is
  // legal when the router chose it, but the straightener must not create
  // one that the original route avoided.
  // The index owner exists only in private frozen-geometry contexts.
  const priorCrossings = read.cacheCrossings?.()
    ? search.priorCrossings ??= countGeometryRouteCrossings(read, read.points(member), member)
    : countGeometryRouteCrossings(read, read.points(member), member)
  const nextCrossings = countGeometryRouteCrossings(read, [start, end], member, priorCrossings)
  if (nextCrossings > priorCrossings) {
    return { blockers: [{ kind: 'crossing', id: edgeId(read.edge(member)) }] }
  }
  const slot = searchLabelGeometrySlot(read, member, start, end)
  if (slot === null) return { blockers: [{ kind: 'label', id: edgeId(read.edge(member)) }] }
  return { start, end, slot }
}

export function tryStraighten(
  edge: PositionedEdge,
  source: PositionedNode,
  target: PositionedNode,
  ctx: LaneContext,
  axis: Axis = ctx.axis,
  restrictToLane?: number,
  peerOwner: PositionedEdge = edge,
): StraightenAttempt {
  const writes: Pick<StraightenGeometryAccess<PositionedNode, PositionedEdge, PositionedGroup>, 'markerBlocker' | 'reducesOpposingInk' | 'setPoints' | 'setLabel'> = {
    markerBlocker: (member, points, owner) => laneMarkerBlocker(ctx, member, points, owner),
    reducesOpposingInk(member, points, current) {
      const others = ctx.edges.filter(other => other !== member)
      return countOpposingRouteOverlaps([{ ...member, points }, ...others]) <
        countOpposingRouteOverlaps([{ ...member, points: current }, ...others])
    },
    setPoints: (member, points: Point[]) => setRoutePoints(ctx, member, points),
    setLabel(member, point) { member.labelPosition = point },
  }
  return tryStraightenGeometry(Object.assign(positionedLaneProofRead(ctx), writes), edge, source, target, axis, restrictToLane, peerOwner)
}

export interface StraightenGeometryAccess<Node, Edge, Group> extends LaneProofRead<Node, Edge, Group> {
  markerBlocker(edge: Edge, points: readonly Point[], peerOwner: Edge): RouteBlocker | undefined
  reducesOpposingInk(edge: Edge, points: Point[], current: readonly Point[]): boolean
  setPoints(edge: Edge, points: Point[]): void
  setLabel(edge: Edge, point: Point | undefined): void
}

/** Original ranked lane search and contact-preserving publication, using
 * genuine geometry reads and the caller's actual marker/overlap authority. */
export function tryStraightenGeometry<Node, Edge, Group>(access: StraightenGeometryAccess<Node, Edge, Group>, edge: Edge, source: Node, target: Node, axis: Axis, restrictToLane?: number, peerOwner: Edge = edge): StraightenAttempt {
  const search = laneSearchGeometry(access, edge, source, target, axis, restrictToLane)
  if (!search) return { applied: false, blockers: [] }
  if (search.emptyRelaxed) return { applied: false, blockers: [{ kind: 'span', id: edgeId(access.edge(edge)) }] }

  const blockers: RouteBlocker[] = []
  for (let candidateIndex = 0; candidateIndex < search.candidates.length; candidateIndex++) {
    const c = search.candidates[candidateIndex]!
    const proven = proveLaneGeometry(access, edge, source, target, c, axis, search)
    if ('blockers' in proven) {
      blockers.push(...proven.blockers)
      continue
    }
    const markerBlocker = access.markerBlocker(edge, [proven.start, proven.end], peerOwner)
    if (markerBlocker) { blockers.push(markerBlocker); continue }
    const current = simplifyPolyline(access.points(edge))
    if (current.length === 2 && Math.abs(current[0]![axis.cross] - current[1]![axis.cross]) <= EPS) {
      const priorContacts = Number(Boolean(portAt(access.shape(source), current[0]!))) + Number(Boolean(portAt(access.shape(target), current[1]!)))
      const nextContacts = Number(Boolean(portAt(access.shape(source), proven.start))) + Number(Boolean(portAt(access.shape(target), proven.end)))
      const losesContacts = nextContacts < priorContacts

      if (losesContacts && countGeometryRouteCrossings(access, [proven.start, proven.end], edge) >= countGeometryRouteCrossings(access, current, edge) && !access.reducesOpposingInk(edge, [proven.start, proven.end], current)) {
        const lane = current[0]![axis.cross]
        // The aesthetic inset may exclude an existing valid contact near a
        // corner. Re-prove its actual boundary and clear lane, rather than
        // replacing a canonical contact solely to satisfy that inset.
        const priorProof = proveLaneGeometry(access, edge, source, target, lane, axis, {
          ...search,
          overlapLo: Math.min(search.overlapLo, lane), overlapHi: Math.max(search.overlapHi, lane),
          relaxedLo: Math.min(search.relaxedLo, lane), relaxedHi: Math.max(search.relaxedHi, lane),
        })
        // Symmetric reciprocal spacing cannot outrank already-clear canonical
        // contacts. Retain the current lane only when it independently proves.
        if (!('blockers' in priorProof) &&
          Math.hypot(priorProof.start.x - current[0]!.x, priorProof.start.y - current[0]!.y) <= EPS &&
          Math.hypot(priorProof.end.x - current[1]!.x, priorProof.end.y - current[1]!.y) <= EPS) {
          if (access.edge(edge).label) access.setLabel(edge, priorProof.slot ?? undefined)
          return { applied: true, blockers: [] }
        }
        // A cosmetic spacing candidate that loses canonical contacts is not a
        // repair. Keep searching; the current route stays available for later
        // label/obstacle repair and receives an honest certificate below.
        if ('blockers' in priorProof) blockers.push(...priorProof.blockers)
        continue
      }
    }
    access.setPoints(edge, [proven.start, proven.end])
    if (access.edge(edge).label) access.setLabel(edge, proven.slot ?? undefined)
    return { applied: true, blockers: [], usedCandidateIndex: candidateIndex }
  }
  return { applied: false, blockers: dedupeBlockers(blockers) }
}

/**
 * Read-only predictor: the cross-lane `tryStraighten` would settle this edge
 * onto for the current node positions, or `null` when no straight lane proves
 * clear (the edge stays a staircase). Runs the SAME ranked candidate search and
 * per-lane proof as `tryStraighten` but mutates nothing — so a placement pass
 * can move the source onto the lane the straightener will use, BEFORE the
 * freeze, and have the exit land on the moved source's mid-port instead of the
 * straightener pulling it off. Restricted to primary-forward edges (the class
 * the placement passes repair); feedback/diamond-spread ranking is unchanged.
 */
export function straightLaneFor(edge: PositionedEdge, source: PositionedNode, target: PositionedNode, ctx: LaneContext, axis: Axis = ctx.axis): number | null {
  return straightGeometryLaneFor(positionedLaneProofRead(ctx), edge, source, target, axis)
}

export function straightGeometryLaneFor<Node, Edge, Group>(read: LaneProofRead<Node, Edge, Group>, edge: Edge, source: Node, target: Node, axis: Axis): number | null {
  const search = laneSearchGeometry(read, edge, source, target, axis)
  if (!search || search.emptyRelaxed) return null
  if (!isStraightenable(read.shape(source)) || !isStraightenable(read.shape(target))) return null
  if (!isMonotoneStaircase(read.points(edge), axis)) return null
  for (const c of search.candidates) {
    const proven = proveLaneGeometry(read, edge, source, target, c, axis, search)
    if (!('blockers' in proven)) return c
  }
  return null
}

/** A minimal LaneContext for the read-only predictor. Omits the port-ranking
 *  occupancy (sideUse) and route classes the mutating pass derives — the
 *  predictor treats every foreign label as an obstacle (conservative) and never
 *  needs the diamond-vertex emit ranking, which the placement passes don't move
 *  onto. Exported so the placement passes can predict lanes without rebuilding
 *  the route-class/port-allocation machinery. */
export function laneContextFor(
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  direction: Direction,
  style: LabelMetricsStyle,
  groups?: readonly PositionedGroup[],
): { ctx: LaneContext; axis: Axis } {
  const axis = axisFor(direction)
  return { ctx: { nodes, edges, groups, axis, style }, axis }
}

const positionedTrunkEdge = (value: PositionedEdge) => value
const positionedTrunkPoints = (value: PositionedEdge) => value.points

/**
 * The other edge whose collinear segment shares this labeled edge's pill trunk
 * (spec §11.4) — the exact condition ROUTE_LABEL_ON_SHARED_TRUNK audits, lifted
 * into a predicate so the audit and the label-repair pass agree by construction:
 * the repair fixes precisely what the audit flags. Returns the conflicting edge,
 * or null when the label is unambiguous.
 */
export function sharedTrunkConflict(edge: PositionedEdge, edges: PositionedEdge[], style: LabelMetricsStyle, labelPosition = edge.labelPosition): PositionedEdge | null {
  return sharedTrunkGeometryConflict(edge, edges, positionedTrunkEdge, positionedTrunkPoints, style, labelPosition)
}

type TrunkRead<Edge> = (edge: Edge) => Pick<PositionedEdge, 'label' | 'labelBlock' | 'labelContent' | 'style' | 'inlineStyle' | 'edgeIndex'>
type TrunkRun = { sxLo: number; sxHi: number; syLo: number; syHi: number; rx: number; ry: number }

/** Same trunk/caption predicate over explicit roster handles and the exact
 * authored stroke/occurrence fields. Invisible peers remain part of the rule.
 * Compare the result with null: a handle can be the number 0. */
export function sharedTrunkGeometryConflict<Edge>(edge: Edge, edges: readonly Edge[], read: TrunkRead<Edge>, points: (edge: Edge) => readonly Point[], style: LabelMetricsStyle, labelPosition: Point | undefined): Edge | null {
  const data = read(edge)
  if (!data.label || !labelPosition) return null
  const m = data.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(data.label, data.labelContent), style)
  const pill = pillRectangle(labelPosition.x, labelPosition.y, m)
  return visitSharedRuns(edge, edges, read, points, style, data, pill)
}

function runMeetsPill(pill: Rectangle, sxLo: number, sxHi: number, syLo: number, syHi: number, rx: number, ry: number): boolean {
  return sxHi >= pill.x - rx && sxLo <= pill.right + rx && syHi >= pill.y - ry && syLo <= pill.bottom + ry
}

/** A search moves just the subject's caption. The shared part of each
 * foreign run depends on the two paths and strokes, never the moving pill.
 * Compile those runs once, retaining the complete foreign run's bounds
 * (the contract tests the pill against that run, not its overlap alone).
 * Only valid until the next path write, even if that write rolls back. */
export function fixedTrunkTest<Edge>(edge: Edge, edges: readonly Edge[], read: TrunkRead<Edge>, points: (edge: Edge) => readonly Point[], style: LabelMetricsStyle): (pill: Rectangle) => boolean {
  const runs: TrunkRun[] = []
  visitSharedRuns(edge, edges, read, points, style, read(edge), undefined, runs)
  return pill => {
    for (const run of runs) {
      if (runMeetsPill(pill, run.sxLo, run.sxHi, run.syLo, run.syHi, run.rx, run.ry)) return true
    }
    return false
  }
}

function visitSharedRuns<Edge>(edge: Edge, edges: readonly Edge[], read: TrunkRead<Edge>, points: (edge: Edge) => readonly Point[], style: LabelMetricsStyle, data: ReturnType<TrunkRead<Edge>>, pill?: Rectangle, runs?: TrunkRun[]): Edge | null {
  // A caption beside a trunk, its halo against the line (captionBesideOffset),
  // names it as much as one on it: across the trunk the pill reaches as far
  // as its halo does.
  const lineWidth = style.lineWidth ?? 1, halo = labelHaloExtension(data, lineWidth) + 2 * CAPTION_BESIDE_GAP, own = edgeStrokeWidth(data, lineWidth)
  for (const other of edges) {
    if (other === edge || (data.edgeIndex !== undefined && read(other).edgeIndex === data.edgeIndex)) continue
    const reach = halo + Math.max(own, edgeStrokeWidth(read(other), lineWidth)) / 2
    const otherPoints = points(other)
    for (let i = 1; i < otherPoints.length; i++) {
      const a = otherPoints[i - 1]!,
        b = otherPoints[i]!
      const vertical = Math.abs(a.x - b.x) < EPS
      const horizontal = Math.abs(a.y - b.y) < EPS
      if (!vertical && !horizontal) continue
      const sxLo = Math.min(a.x, b.x),
        sxHi = Math.max(a.x, b.x)
      const syLo = Math.min(a.y, b.y),
        syHi = Math.max(a.y, b.y)
      const rx = vertical ? reach : 0, ry = vertical ? 0 : reach
      if (pill && !runMeetsPill(pill, sxLo, sxHi, syLo, syHi, rx, ry)) continue
      // Shared trunk only when one of THIS edge's segments is collinear with the
      // other's; a plain perpendicular crossing is not.
      const ownPoints = points(edge)
      for (let j = 1; j < ownPoints.length; j++) {
        const c = ownPoints[j - 1]!,
          d = ownPoints[j]!
        const sameAxis = vertical ? Math.abs(c.x - d.x) < EPS && Math.abs(c.x - a.x) < CLEARANCE : Math.abs(c.y - d.y) < EPS && Math.abs(c.y - a.y) < CLEARANCE
        if (!sameAxis) continue
        const cLo = vertical ? Math.min(c.y, d.y) : Math.min(c.x, d.x)
        const cHi = vertical ? Math.max(c.y, d.y) : Math.max(c.x, d.x)
        const oLo = vertical ? syLo : sxLo
        const oHi = vertical ? syHi : sxHi
        if (Math.min(cHi, oHi) - Math.max(cLo, oLo) > EPS) {
          if (!runs) return other
          runs.push({ sxLo, sxHi, syLo, syHi, rx, ry })
          break
        }
      }
    }
  }
  return null
}

export function routeAddsCrossings(points: readonly Point[], edge: PositionedEdge, ctx: LaneContext): boolean {
  const prior = countRouteCrossings(edge.points, edge, ctx)
  return countRouteCrossings(points, edge, ctx, prior) > prior
}

/**
 * Whether a route runs through a node as drawn: the rubric's edgeThroughNode,
 * so what a pass repairs and an audit reports is what the certificate counts.
 * A route over the empty corner of a diamond's box runs through nothing. Use
 * routeEntersNodeBox to keep a new route clear of the whole box.
 */
export function routeThroughShape(points: readonly Point[], node: ShapeRoutingInput): boolean {
  return points.some((point, index) => index > 0 && segmentThroughShape(points[index - 1]!, point, node))
}

export function routeEntersNodeBox(points: readonly Point[], node: ShapeRoutingInput): boolean {
  const boundary = node.shape === 'cylinder' ? shapeRoutingProfile(node).boundary : undefined
  // These canonical decorations add internal lines to a full rectangle; they
  // do not leave an empty contact band around its body. Other symbols keep
  // their existing shape-specific tolerance, even when based on a rectangle.
  const rectangularBody = (node.shape === 'rectangle' || node.shape === 'subroutine')
    && (node.semanticShape === undefined || node.semanticShape === 'rect' || node.semanticShape === 'fr-rect'
      || node.semanticShape === 'lin-rect' || node.semanticShape === 'div-rect' || node.semanticShape === 'win-pane')
  const inset = rectangularBody ? 0 : 0.5
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!
    const xLo = Math.min(a.x, b.x), xHi = Math.max(a.x, b.x)
    const yLo = Math.min(a.y, b.y), yHi = Math.max(a.y, b.y)
    // The classic cylinder's straight-sided opaque core has no empty rim.
    // Semantic cylinder variants have different boundaries and stay excluded.
    if (boundary?.kind === 'cylinder' && boundary.height > 2 * boundary.capRadiusY
      && xHi > node.x && xLo < node.x + node.width
      && yHi > boundary.y + boundary.capRadiusY && yLo < boundary.y + boundary.height - boundary.capRadiusY) return true
    if (xHi > node.x + inset && xLo < node.x + node.width - inset &&
      yHi > node.y + inset && yLo < node.y + node.height - inset) return true
  }
  return false
}
