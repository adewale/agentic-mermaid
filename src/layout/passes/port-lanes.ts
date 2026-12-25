import type { ShapeRoutingInput } from '../../shape-outline.ts'
import { positionedRouteAccess, type PortLaneAccess, type PortLaneRead } from './port-access.ts'
import type { DiamondFacet, Direction, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { shiftRoute, shiftTerminalRun } from '../route-values.ts'
import { countEdgeCrossings, portGeometryCounts } from '../../layout-rubric.ts'
import { segmentThroughShape } from '../../shape-footprint-crossing.ts'
import { diamondFacetPorts, invalidEndpointApproaches, labelRectangle, PORT_EXACT, shapePorts, simplifyPolyline } from '../../route-contracts.ts'
import type { LabelMetricsStyle } from '../../route-contracts.ts'
import { DEFAULTS, graphReachability, layoutDebug, layoutEnvFlag } from '../geometry.ts'
import { reanchorOffOutlineEndpoints } from './obstacle-routing.ts'
import { isCardinalDiamond, flowForwardish } from './shared.ts'
import { symmetricFanoutGeometry } from './fanout.ts'
import { seatMeetingArrivals } from './arrival-slots.ts'
import { indistinctGeometryPairs, ownsLayoutRouteInputs } from '../route-marker-clearance.ts'
import { terminalAssignment, type TerminalAssignment } from '../terminal-assignment.ts'
import { shapeOutline } from '../../shape-outline.ts'
import { shapePaintBounds, unionSceneBounds } from '../../scene/bounds.ts'
import { rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { segmentEntersLabelRectangle } from '../../shared/edge-label-geometry.ts'
import { MAX_PREFERENCE_EDGES, MAX_PREFERENCE_NODES } from '../route-geometry.ts'
import { STROKE_WIDTHS } from '../../styles.ts'

import { finiteBox, boxesMeet, edgeInk, shaftBreaksHeader, type GraphPaintStyle as PortLaneStyle } from '../graph-paint-support.ts'

export function withinPortLaneBudget(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[]): boolean {
  return withinPortLaneGeometryBudget({ nodes, edges, groups, children: group => group.children })
}

export function withinPortLaneGeometryBudget<Group>(access: { nodes: readonly unknown[]; edges: readonly unknown[]; groups: readonly Group[]; children(group: Group): readonly Group[] }): boolean {
  if (access.nodes.length > MAX_PREFERENCE_NODES || access.edges.length > MAX_PREFERENCE_EDGES) return false
  let remaining = MAX_PREFERENCE_NODES - access.nodes.length
  const fits = (groups: readonly Group[]): boolean => groups.every(group => --remaining >= 0 && fits(access.children(group)))
  return fits(access.groups)
}

const routeChanged = (edge: PositionedEdge, previous: PositionedEdge): boolean => edge.points.length !== previous.points.length
  || edge.points.some((point, index) => point.x !== previous.points[index]!.x || point.y !== previous.points[index]!.y)


export function portLaneInkWork(): { remaining: number } {
  return { remaining: MAX_PREFERENCE_NODES * MAX_PREFERENCE_EDGES }
}

export function portLaneInkClear(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], beforeNodes: readonly PositionedNode[], beforeEdges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: PortLaneStyle, budget = portLaneInkWork()): boolean {
  const after = positionedRouteAccess(nodes, edges, groups, style)
  return portLaneGeometryInkClear(after, positionedPortBefore(after, beforeNodes, beforeEdges), style, budget)
}

function positionedPortBefore(after: PortLaneRead<PositionedNode, PositionedEdge, PositionedGroup>, nodes: readonly PositionedNode[], edges: readonly PositionedEdge[]): PortLaneRead<PositionedNode, PositionedEdge, PositionedGroup> {
  const nodeAt = new Map(after.nodes.map((node, at) => [node, at])), edgeAt = new Map(after.edges.map((edge, at) => [edge, at]))
  return { ...after, shape: node => nodes[nodeAt.get(node)!]!, edge: edge => edges[edgeAt.get(edge)!]!, points: edge => edges[edgeAt.get(edge)!]!.points, label: edge => edges[edgeAt.get(edge)!]!.labelPosition }
}

export function portLaneRouteChanged<Node, Edge, Group>(after: PortLaneRead<Node, Edge, Group>, before: PortLaneRead<Node, Edge, Group>, edge: Edge): boolean {
  const points = after.points(edge), prior = before.points(edge)
  return points.length !== prior.length || points.some((point, index) => point.x !== prior[index]!.x || point.y !== prior[index]!.y)
}

/** Existing sufficient paint admission over genuine numeric shape/route
 * inputs. Unknown paint, work exhaustion and header rules still refuse. */
export function portLaneGeometryInkClear<Node, Edge, Group>(after: PortLaneRead<Node, Edge, Group>, before: PortLaneRead<Node, Edge, Group>, style: PortLaneStyle, budget = portLaneInkWork()): boolean {
  const { nodes, edges } = after
  const changedNodes = nodes.map(node => after.shape(node).x !== before.shape(node).x || after.shape(node).y !== before.shape(node).y)
  const changedEdges = edges.map(edge => portLaneRouteChanged(after, before, edge))
  if (!changedNodes.some(Boolean) && !changedEdges.some(Boolean)) return true
  const work = (): boolean => --budget.remaining >= 0
  const supports = new Map<Edge, ReturnType<typeof edgeInk>>()
  const route = (edge: Edge) => ({ ...after.edge(edge), points: after.points(edge), labelPosition: after.label(edge) })
  const ink = (edge: Edge): ReturnType<typeof edgeInk> => { if (!supports.has(edge)) supports.set(edge, edgeInk(route(edge), style, work)); return supports.get(edge) }
  const cards = new Map<Node, Rectangle | undefined>()
  const card = (node: Node): Rectangle | undefined => {
    if (!cards.has(node)) {
      const shape = after.shape(node)
      const piece = shapeOutline(shape, { fill: shape.inlineStyle?.fill ?? style.nodeFillColor ?? 'var(--_node-fill)',
        stroke: shape.inlineStyle?.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)',
        strokeWidth: formatSvgNumericAttribute('stroke-width', shape.inlineStyle?.['stroke-width'] ?? String(style.nodeLineWidth ?? STROKE_WIDTHS.innerBox)) }, style.cornerRadius)
      cards.set(node, shapePaintBounds(piece.geometry, piece.paint, piece.childPaints))
    }
    return cards.get(node)
  }
  try {
    for (let index = 0; index < nodes.length; index++) {
      if (!changedNodes[index]) continue
      const box = card(nodes[index]!)
      if (!finiteBox(box)) return false
      for (let peerIndex = 0; peerIndex < nodes.length; peerIndex++) {
        if (peerIndex === index || changedNodes[peerIndex] && peerIndex < index) continue
        if (!work()) return false
        const peer = card(nodes[peerIndex]!)
        if (!finiteBox(peer) || boxesMeet(box, peer)) return false
      }
    }
    for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
      const node = nodes[nodeIndex]!
      for (let edgeIndex = 0; edgeIndex < edges.length; edgeIndex++) {
        const edge = edges[edgeIndex]!, data = after.edge(edge), points = after.points(edge)
        if ((!changedNodes[nodeIndex] && !changedEdges[edgeIndex]) || data.style === 'invisible') continue
        if (!work()) return false
        if (data.source === after.id(node) && invalidEndpointApproaches({ points }, after.shape(node)) > invalidEndpointApproaches({ points: before.points(edge) }, before.shape(node))) return false
        if (data.target === after.id(node) && invalidEndpointApproaches({ points }, undefined, after.shape(node)) > invalidEndpointApproaches({ points: before.points(edge) }, undefined, before.shape(node))) return false
        const support = ink(edge)
        if (!support) return false
        const box = card(node)
        if (!finiteBox(box)) return false
        if (data.source !== after.id(node) && data.target !== after.id(node)) for (const shaft of support.shafts) if (!work() || boxesMeet(box, shaft)) return false
        for (const marker of support.markers) {
          const owner = marker.position === 'start' ? data.source : data.target
          if (owner !== after.id(node) && (!work() || !finiteBox(marker.bounds) || boxesMeet(box, marker.bounds))) return false
        }
        if (support.label && (!work() || boxesMeet(box, support.label))) return false
      }
    }
    const movedNodes = nodes.filter((_, index) => changedNodes[index]), movedEdges = edges.filter((edge, index) => after.edge(edge).style !== 'invisible' && changedEdges[index])
    const clear = (at: Group): boolean => {
      if (!work()) return false
      const group = after.group(at)
      if (!group.concurrencyRegion && group.width !== 0) {
        const height = group.headerHeight ?? group.height
        if (!Number.isFinite(group.width) || group.width < 0 || !Number.isFinite(height) || height < 0) return false
        if (height > 0 && group.width > 0) {
          const band = rectangleFromEdges(group.x, group.y, group.x + group.width, group.y + height)
          if (!finiteBox(band)) return false
          for (const node of movedNodes) {
            if (!work()) return false
            const painted = card(node)
            if (!finiteBox(painted)) return false
            const shape = after.shape(node), footprint = unionSceneBounds(painted, rectangleFromEdges(shape.x, shape.y, shape.x + shape.width, shape.y + shape.height))!
            if (!finiteBox(footprint) || boxesMeet(footprint, band)) return false
          }
          for (const edge of movedEdges) {
            const support = ink(edge)
            if (!support) return false
            for (const shaft of support.shafts) if (!work() || shaftBreaksHeader(shaft, band, group, after.points(edge), style)) return false
            for (const marker of support.markers) if (!work() || !finiteBox(marker.bounds) || boxesMeet(marker.bounds, band)) return false
          }
        }
      }
      return after.children(at).every(clear)
    }
    return after.groups.every(clear)
  } catch { return false }
}

function portLaneCandidate(nodes: PositionedNode[], edges: PositionedEdge[]): { nodes: PositionedNode[]; edges: PositionedEdge[] } {
  return { nodes: nodes.map(node => ({ ...node })), edges: edges.map(edge => ({ ...edge, points: edge.points.map(point => ({ ...point })), ...(edge.labelPosition ? { labelPosition: { ...edge.labelPosition } } : {}) })) }
}

function publishPortLaneCandidate(nodes: PositionedNode[], edges: PositionedEdge[], candidateNodes: PositionedNode[], candidateEdges: PositionedEdge[]): void {
  nodes.forEach((node, index) => {
    if (node.x !== candidateNodes[index]!.x) node.x = candidateNodes[index]!.x
    if (node.y !== candidateNodes[index]!.y) node.y = candidateNodes[index]!.y
  })
  edges.forEach((edge, index) => {
    const candidate = candidateEdges[index]!
    if (routeChanged(candidate, edge)) edge.points = candidate.points
    if (candidate.labelPosition?.x !== edge.labelPosition?.x || candidate.labelPosition?.y !== edge.labelPosition?.y) edge.labelPosition = candidate.labelPosition
    if (candidate.routeCertificate !== edge.routeCertificate) edge.routeCertificate = candidate.routeCertificate
  })
}

/**
 * Port-lane alignment, the placement repair for "straight but off-port":
 * a 2-point flow-axis edge whose endpoints' midpoint ports sit on different
 * cross lanes is floating through the overlap sliver of two side spans —
 * ELK's BALANCED node placement averages competing pulls and aligns such a
 * node with neither neighbor. Sliding ONE endpoint node by the lane
 * difference makes the edge midpoint-to-midpoint: port-exact AND straight,
 * the combination no routing-side repair can reach (port-aware coordinate
 * assignment in the Brandes–Köpf tradition, Rüegg et al. GD'15).
 *
 * Every move is proof-gated, mirroring alignLayerNodes' occlusion doctrine:
 * - only rect-like endpoints (their flow-side boundary is flat, so the
 *   edge's main-axis anchors survive a cross slide);
 * - the slid node's OTHER edges must be bent with a perpendicular segment
 *   to absorb the shift (their terminal run translates); a second straight
 *   edge or a group membership vetoes the move;
 * - the new bbox must keep clear of nodes, foreign edge corridors, and
 *   label pills.
 * The target node is tried first (often alone in its layer, the freest),
 * then the source.
 */
export function alignPortLanes(
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  groups: PositionedGroup[],
  direction: Direction,
  style: PortLaneStyle,
  terminals: TerminalAssignment = terminalAssignment(edges),
  reservedRoom: readonly Rectangle[] = [],
  reservedPitch: ReadonlyMap<string, number> = new Map(),
): void {
  if (!withinPortLaneBudget(nodes, edges, groups)) return
  const { nodes: candidateNodes, edges: candidateEdges } = portLaneCandidate(nodes, edges)
  alignPortLaneCandidate(candidateNodes, candidateEdges, groups, direction, style, terminals)
  // Rebuilt port-to-port runs may meet at one port. Those that may not share
  // its arrowhead take their planned slots before any proof below.
  seatMeetingArrivals(candidateNodes, candidateEdges, candidateEdges.filter((edge, index) => routeChanged(edge, edges[index]!)), terminals)
  const after = positionedRouteAccess(candidateNodes, candidateEdges, groups, style), before = positionedPortBefore(after, nodes, edges)
  if (!admitPortLaneGeometry(after, before, style, terminals, reservedRoom, reservedPitch,
    changed => reanchorOffOutlineEndpoints(candidateNodes, changed, { direction }, style, { nodes: candidateNodes, edges: candidateEdges, groups }),
    () => ownsLayoutRouteInputs(edges, style))) return
  publishPortLaneCandidate(nodes, edges, candidateNodes, candidateEdges)
}

/** The existing final port-lane admission, shared by the legacy private
 * candidate and the direct journaled candidate. Every predicate sees the
 * geometry actually proposed, with the original finite-work policy. */
export function admitPortLaneGeometry<Node, Edge, Group>(after: PortLaneAccess<Node, Edge, Group>, before: PortLaneRead<Node, Edge, Group>, style: PortLaneStyle, terminals: TerminalAssignment<Edge>, reservedRoom: readonly Rectangle[], reservedPitch: ReadonlyMap<string, number>, repair: (changed: Edge[]) => void, ownsInputs: () => boolean = after.ownsInputs): boolean {
  const budget = portLaneInkWork()
  if (!portLaneGeometryInkClear(after, before, style, budget)) {
    if (budget.remaining < 0) return false
    const changed = after.edges.filter(edge => portLaneRouteChanged(after, before, edge))
    for (const edge of changed) after.touchEdge(edge)
    repair(changed)
    if (!portLaneGeometryInkClear(after, before, style, budget)) return false
  }
  const rate = (value: PortLaneRead<Node, Edge, Group>) => {
    const cached = value.metrics?.()
    if (cached) return cached.portRate
    const counts = portGeometryCounts(value.nodes, value.edges, node => value.id(node), node => value.shape(node), edge => value.edge(edge), edge => value.points(edge), true)
    return counts.measured === 0 ? 1 : counts.attached / counts.measured
  }
  if (rate(after) + 1e-6 < rate(before)) return false
  if (ownsInputs()) {
    let moved: Set<number> | undefined
    after.edges.forEach((edge, index) => { if (after.edge(edge).style !== 'invisible' && portLaneRouteChanged(after, before, edge)) (moved ??= new Set()).add(index) })
    if (moved) {
      const crossings = (value: PortLaneRead<Node, Edge, Group>) => value.crossings?.(moved) ?? countEdgeCrossings(value.edges.map(edge => ({ points: value.points(edge), style: value.edge(edge).style })), moved)
      const count = crossings(after)
      if (count > 0 && count > crossings(before)) return false
    }
  }
  const indistinct = (value: PortLaneRead<Node, Edge, Group>) => indistinctGeometryPairs(value.edges, edge => value.edge(edge), edge => value.points(edge), terminals).length
  if (indistinct(after) > indistinct(before)) return false
  const slid = new Set<number>()
  after.edges.forEach((edge, index) => { if (portLaneRouteChanged(after, before, edge)) slid.add(index) })
  if (slid.size > 0 && closerGeometryThanPitch(before, after, slid, reservedPitch)) return false
  const enters = (node: ShapeRoutingInput, room: Rectangle) => node.x < room.right && node.x + node.width > room.x && node.y < room.bottom && node.y + node.height > room.y
  if (reservedRoom.some(room => after.nodes.some(node => enters(after.shape(node), room) && !enters(before.shape(node), room)))) return false
  return true
}

/** Same current marked-end pitch guard; source occurrence and extraction
 * order remain explicit and separate from the final public draw identity. */
function closerGeometryThanPitch<Node, Edge, Group>(before: PortLaneRead<Node, Edge, Group>, after: PortLaneRead<Node, Edge, Group>, involved: ReadonlySet<number>, pitch: ReadonlyMap<string, number>): boolean {
  if (pitch.size === 0) return false
  const ends = (value: PortLaneRead<Node, Edge, Group>) => value.edges.flatMap((edge, index) => {
    const data = value.edge(edge), points = value.points(edge)
    return data.style === 'invisible' || data.source === data.target || points.length < 2 ? [] : [
      ...data.hasArrowStart && pitch.has(data.source) ? [{ node: data.source, index, at: points[0]! }] : [],
      ...data.hasArrowEnd && pitch.has(data.target) ? [{ node: data.target, index, at: points.at(-1)! }] : [],
    ]
  })
  const was = ends(before), now = ends(after)
  if (was.length !== now.length) return false
  for (let i = 0; i < now.length; i++) for (let j = i + 1; j < now.length; j++) {
    const a = now[i]!, b = now[j]!
    if (a.node !== b.node || a.index === b.index || !involved.has(a.index) && !involved.has(b.index)) continue
    const gap = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y)
    if (gap < pitch.get(a.node)! - 0.5 && gap < Math.hypot(was[i]!.at.x - was[j]!.at.x, was[i]!.at.y - was[j]!.at.y) - 0.5) return true
  }
  return false
}

export function alignPortLaneCandidate(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], direction: Direction, style: LabelMetricsStyle, terminals: TerminalAssignment = terminalAssignment(edges)): void {
  alignPortLaneGeometry(positionedRouteAccess(nodes, edges, groups, style), direction, style, terminals)
}


export function alignPortLaneGeometry<Node, Edge, Group>(access: PortLaneAccess<Node, Edge, Group>, direction: Direction, style: LabelMetricsStyle, terminals: TerminalAssignment<Edge>): void {
  const { nodes, edges } = access
  const shape = (node: Node) => access.shape(node), id = (node: Node) => access.id(node)
  const data = (edge: Edge) => access.edge(edge), points = (edge: Edge) => access.points(edge)
  const labelView = (edge: Edge) => ({ ...data(edge), labelPosition: access.label(edge) })
  const shift = (edge: Edge, axis: 'x' | 'y', delta: number, terminal?: boolean, anchorFar = false) => {
    const oldPoints = points(edge), oldLabel = access.label(edge), route = { points: oldPoints, labelPosition: oldLabel, labelBlock: data(edge).labelBlock }
    if (terminal === undefined) shiftRoute(route, axis, delta)
    else shiftTerminalRun(route, terminal, axis, delta, anchorFar)
    if (route.points !== oldPoints) access.setPoints(edge, route.points)
    if (route.labelPosition !== oldLabel) access.setLabel(edge, route.labelPosition)
  }
  const setCaptionAxis = (edge: Edge, axis: 'x' | 'y', value: number) => { const label = access.label(edge); if (label) access.setLabel(edge, { ...label, [axis]: value }) }
  const isHorizontal = direction === 'LR' || direction === 'RL'
  const cross = isHorizontal ? ('y' as const) : ('x' as const)
  const main = isHorizontal ? ('x' as const) : ('y' as const)
  const sign = direction === 'LR' || direction === 'TD' ? 1 : -1
  const nodesNear = (x: number, y: number, right: number, bottom: number) => access.nearNodes?.(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)) ?? nodes
  const edgesNear = (x: number, y: number, right: number, bottom: number) => access.nearEdges?.(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)) ?? edges

  // A node that took part in an applied alignment is FROZEN: sliding it for
  // a later candidate would re-break the proven port-aligned relation.
  const frozen = new Set<string>()
  const MARGIN = 8
  const crossSize = (n: Node) => (isHorizontal ? shape(n).height : shape(n).width)
  const portCross = (n: Node) => shape(n)[cross] + crossSize(n) / 2
  const nodeMap = new Map(nodes.map(n => [id(n), n]))
  const forward = (edge: Edge) => { const value = data(edge), source = nodeMap.get(value.source), target = nodeMap.get(value.target); return value.source !== value.target && source !== undefined && target !== undefined && flowForwardish(shape(source), shape(target), direction) }

  // ELK reserves room for each caption beside its lane. A slide translates
  // the runs that meet the moved node, and a caption riding one moves with
  // it. A slide that brings a caption onto another caption gives that room
  // away (mermaid#4813: B's slide drew "Vendor Partners" over "Profit
  // Centers", 17px apart where ELK had left 33px), so it is undone.
  const captionOverlaps = (): number => {
    const pills = edges.flatMap(edge => { const rect = labelRectangle(labelView(edge), style); return rect ? [rect] : [] })
    let count = 0
    for (let i = 0; i < pills.length; i++) for (let j = i + 1; j < pills.length; j++) {
      const a = pills[i]!, b = pills[j]!
      if (Math.min(a.right, b.right) - Math.max(a.x, b.x) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5) count++
    }
    return count
  }
  // Nor may a slide carry a route through the caption of an edge that does
  // not meet a moved node. The moved node's own edges are laid again with it
  // (duplicate lanes, caption seats, the straightener), and their captions
  // ride their shifted runs; another edge's caption keeps its seat, and a run
  // carried into it takes that seat away. mermaid#5094: sliding internal DNS
  // server under internal server group carried its arrival run through "d.
  // Measuring the speed and obtain the fastest IP address", wider than the
  // channel the run left it; that edge then kept a jog with its caption
  // across the run and its group's frame. Only a pair whose caption or route
  // the slide changed can count differently before and after it.
  const slideAddsCaptionCrossings = (before: PortLaneRead<Node, Edge, Group>, moved: ReadonlySet<string>): boolean => {
    const routes = edges.filter(edge => data(edge).style !== 'invisible' && portLaneRouteChanged(access, before, edge))
    const crosses = (read: PortLaneRead<Node, Edge, Group>, other: Edge, pill: Rectangle): boolean => {
      const points = read.points(other)
      for (let q = 1; q < points.length; q++) if (segmentEntersLabelRectangle(points[q - 1]!, points[q]!, pill)) return true
      return false
    }
    let added = 0
    for (const edge of edges) {
      const value = data(edge)
      if (moved.has(value.source) || moved.has(value.target)) continue
      const seat = access.label(edge), prior = before.label(edge)
      const reseated = seat?.x !== prior?.x || seat?.y !== prior?.y
      if (!reseated && routes.length === 0) continue
      const pill = labelRectangle({ ...value, labelPosition: seat }, style)
      const priorPill = reseated ? labelRectangle({ ...value, labelPosition: prior }, style) : pill
      for (const other of reseated ? edges : routes) {
        if (other === edge || data(other).style === 'invisible') continue
        if (pill && crosses(access, other, pill)) added++
        if (priorPill && crosses(before, other, priorPill)) added--
      }
    }
    return added > 0
  }
  // Nor may a slide lay a straight route along another route into the same
  // target for longer than its own way from its source to the join: the
  // shared line then reads as that route leaving its source
  // (frankenmermaid#16: centring [*] -> Idle on Idle's top put most of its
  // drop on Settling -> Idle's arrival, which ELK had kept 11px off). Only
  // straight routes are judged: bent runs a slide shifts are rebuilt by
  // later passes (mermaid-v13#674's dotted r --- tl in publication-figure).
  const exitRuns = (): number => {
    let count = 0
    for (const a of edges) {
      if (data(a).style === 'invisible' || points(a).length !== 2) continue
      const s = points(a)[0]!, t = points(a)[1]!
      for (const b of edges) {
        if (b === a || data(b).target !== data(a).target || data(b).source === data(a).source || data(b).style === 'invisible') continue
        for (let q = 1; q < points(b).length; q++) {
          const u = points(b)[q - 1]!, v = points(b)[q]!
          const vertical = s.x === t.x && u.x === v.x && Math.abs(s.x - u.x) <= 0.5, level = s.y === t.y && u.y === v.y && Math.abs(s.y - u.y) <= 0.5
          if (!vertical && !level) continue
          const along = vertical ? 'y' : 'x', dir = Math.sign(t[along] - s[along])
          // The shared stretch of a's first run, and a's own way from its
          // source to where b joins it.
          const lo = Math.max(Math.min(s[along], t[along]), Math.min(u[along], v[along])), hi = Math.min(Math.max(s[along], t[along]), Math.max(u[along], v[along]))
          if (hi - lo > 1 && hi - lo > Math.abs((dir > 0 ? lo : hi) - s[along])) { count++; break }
        }
      }
    }
    return count
  }
  /** Run `slide`, which reports false when it declined before moving
   * anything; undo it when it brought a caption onto another, laid a
   * straight route along another arrival (exitRuns), or carried a route
   * through the caption of an edge no moved node owns. */
  const keepsCaptionsApart = (slide: () => boolean | void): boolean => {
    const before = captionOverlaps(), runs = exitRuns(), transaction = access.begin()
    let open = true
    try {
      if (slide() === false) { transaction.rollback(); open = false; return false }
      const moved = new Set(nodes.filter(node => shape(node).x !== transaction.before.shape(node).x || shape(node).y !== transaction.before.shape(node).y).map(node => id(node)))
      if (captionOverlaps() <= before && exitRuns() <= runs && !slideAddsCaptionCrossings(transaction.before, moved)) { transaction.commit(); open = false; return true }
      transaction.rollback(); open = false; return false
    } finally { if (open) transaction.rollback() }
  }

  const flatGroups: Group[] = []
  const collect = (groups: readonly Group[]) => { for (const group of groups) { flatGroups.push(group); collect(access.children(group)) } }
  collect(access.groups)
  const inGroup = (node: Node) => flatGroups.some(at => { const group = access.group(at), n = shape(node); return n.x >= group.x - 0.5 && n.y >= group.y - 0.5 && n.x + n.width <= group.x + group.width + 0.5 && n.y + n.height <= group.y + group.height + 0.5 })

  const overlaps = (ax: number, ay: number, aw: number, ah: number,
    bx: number, by: number, bw: number, bh: number) =>
    ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by

  const mainSize = (n: Node) => (isHorizontal ? shape(n).width : shape(n).height)
  /** A lane at `crossVal` over [lo, hi] on the main axis must keep CLEARANCE
   *  from every node not in `exclude` — the same obstacle rule the
   *  certifying straightener proves with, applied BEFORE the slide. */
  const laneBlocked = (crossVal: number, lo: number, hi: number, exclude: ReadonlySet<string>): boolean =>
    nodesNear(isHorizontal ? lo - 4 : crossVal - 4, isHorizontal ? crossVal - 4 : lo - 4, isHorizontal ? hi + 4 : crossVal + 4, isHorizontal ? crossVal + 4 : hi + 4).some(n => !exclude.has(id(n)) &&
      crossVal > shape(n)[cross] - 4 && crossVal < shape(n)[cross] + crossSize(n) + 4 &&
      hi > shape(n)[main] - 4 && lo < shape(n)[main] + mainSize(n) + 4)

  /** A lane along the CROSS axis at fixed main coordinate (a hop/stub). */
  const hopBlocked = (mainVal: number, lo: number, hi: number, exclude: ReadonlySet<string>): boolean =>
    nodesNear(isHorizontal ? mainVal - 4 : lo - 4, isHorizontal ? lo - 4 : mainVal - 4, isHorizontal ? mainVal + 4 : hi + 4, isHorizontal ? hi + 4 : mainVal + 4).some(n => !exclude.has(id(n)) &&
      mainVal > shape(n)[main] - 4 && mainVal < shape(n)[main] + mainSize(n) + 4 &&
      hi > shape(n)[cross] - 4 && lo < shape(n)[cross] + crossSize(n) + 4)

  /** The perpendicular segment adjoining the terminal run: when the run
   *  translates by delta, this segment STRETCHES across the swept corridor
   *  [ref+delta, its far cross] — which must be proved clear like any lane.
   *  Returns null when the run consumes the whole polyline (no hop). */
  const hopAfterRun = (pts: readonly Point[], fromEnd: boolean): { mainPos: number; far: number; orthogonal: boolean } | null => {
    const idx = fromEnd ? pts.length - 1 : 0
    const step = fromEnd ? -1 : 1
    const ref = pts[idx]![cross]
    let i = idx
    while (i >= 0 && i < pts.length && Math.abs(pts[i]![cross] - ref) <= 0.5) i += step
    if (i < 0 || i >= pts.length) return null
    const beyond = pts[i]!
    const edgeOfRun = pts[i - step]!
    return { mainPos: beyond[main], far: beyond[cross], orthogonal: Math.abs(beyond[main] - edgeOfRun[main]) <= 0.5 }
  }

  /** The terminal run a slide would translate: its lane and main extent. */
  const runExtent = (pts: readonly Point[], fromEnd: boolean): { ref: number; lo: number; hi: number } => {
    const idx = fromEnd ? pts.length - 1 : 0
    const step = fromEnd ? -1 : 1
    const ref = pts[idx]![cross]
    let lo = Infinity
    let hi = -Infinity
    for (let i = idx; i >= 0 && i < pts.length; i += step) {
      if (Math.abs(pts[i]![cross] - ref) > 0.5) break
      lo = Math.min(lo, pts[i]![main])
      hi = Math.max(hi, pts[i]![main])
    }
    return { ref, lo, hi }
  }

  // The opposite endpoint stays fixed when a terminal run translates. It is
  // exempt at its own contact, but not where the translated run or adjoining
  // hop would enter its body. Match shiftRun's affected points exactly.
  const runCrossesFixedEndpoint = (edge: Edge, fromEnd: boolean, delta: number, fixed: Node, anchorFar = false): boolean => {
    const pts = points(edge), end = fromEnd ? pts.length - 1 : 0, step = fromEnd ? -1 : 1
    const far = fromEnd ? 0 : pts.length - 1, ref = pts[end]![cross]
    let first = Infinity, last = -Infinity
    for (let i = end; i >= 0 && i < pts.length && Math.abs(pts[i]![cross] - ref) <= 0.5; i += step) {
      if (anchorFar && i === far) break
      first = Math.min(first, i); last = Math.max(last, i)
    }
    if (last < first) return false
    const translated = (i: number): Point => i >= first && i <= last ? { ...pts[i]!, [cross]: pts[i]![cross] + delta } : pts[i]!
    for (let i = Math.max(1, first); i <= Math.min(pts.length - 1, last + 1); i++) {
      if (segmentThroughShape(translated(i - 1), translated(i), shape(fixed))) return true
    }
    return false
  }

  const moveSafe = (node: Node, delta: number, aligned: Edge, alignedPathReplaced = false): boolean => {
    if (frozen.has(id(node)) || inGroup(node)) return false
    // The slide only helps if the resulting shared port lane is provably
    // clear of intermediate nodes — otherwise the straightener cannot
    // collapse onto it and the translated run may cut THROUGH a node (the
    // hard defect this pipeline exists to prevent).
    const srcN = nodeMap.get(data(aligned).source)!
    const tgtN = nodeMap.get(data(aligned).target)!
    const lane = portCross(id(node) === data(aligned).source ? tgtN : srcN)
    const laneLo = Math.min(shape(srcN)[main] + mainSize(srcN) / 2, shape(tgtN)[main] + mainSize(tgtN) / 2)
    const laneHi = Math.max(shape(srcN)[main] + mainSize(srcN) / 2, shape(tgtN)[main] + mainSize(tgtN) / 2)
    if (laneBlocked(lane, laneLo, laneHi, new Set([data(aligned).source, data(aligned).target]))) return false
    for (const e of edges) {
      const srcTouch = data(e).source === id(node)
      const tgtTouch = data(e).target === id(node)
      if (!srcTouch && !tgtTouch) continue
      const isAligned = e === aligned
      if (isAligned && points(e).length === 2 &&
        Math.abs(points(e)[0]![cross] - points(e)[1]![cross]) <= 0.5) continue // re-anchored exactly
      if (!isAligned) {
        if (points(e).length < 3) return false // a straight sibling cannot absorb the slide
        // The terminal run translates; a perpendicular segment must exist to
        // stretch, or the shift would drag the far endpoint off its node.
        const anchor = tgtTouch ? points(e)[points(e).length - 1]! : points(e)[0]!
        if (!points(e).some(p => Math.abs(p[cross] - anchor[cross]) > 0.5)) return false
      }
      const exclude = new Set([data(e).source, data(e).target])
      // The translated run must not land on a node...
      const run = runExtent(points(e), tgtTouch)
      if (laneBlocked(run.ref + delta, run.lo, run.hi, exclude)) return false
      // ...and the adjoining perpendicular segment stretches across the
      // swept corridor, which must also be node-free (the property oracle
      // caught a 123px slide sweeping a sibling's hop through a circle).
      const hop = hopAfterRun(points(e), tgtTouch)
      if (hop) {
        if (!hop.orthogonal) return false
        const lo = Math.min(run.ref + delta, hop.far)
        const hi = Math.max(run.ref + delta, hop.far)
        if (hopBlocked(hop.mainPos, lo, hi, exclude)) return false
      }
      const fixed = nodeMap.get(tgtTouch ? data(e).source : data(e).target)
      if (fixed !== undefined && fixed !== node && !(isAligned && alignedPathReplaced) && runCrossesFixedEndpoint(e, tgtTouch, delta, fixed)) return false
    }
    const nx = isHorizontal ? shape(node).x : shape(node).x + delta
    const ny = isHorizontal ? shape(node).y + delta : shape(node).y
    for (const other of nodesNear(nx - MARGIN, ny - MARGIN, nx + shape(node).width + MARGIN, ny + shape(node).height + MARGIN)) {
      if (other === node) continue
      if (overlaps(nx - MARGIN, ny - MARGIN, shape(node).width + 2 * MARGIN, shape(node).height + 2 * MARGIN,
        shape(other).x, shape(other).y, shape(other).width, shape(other).height)) return false
    }
    for (const e of edgesNear(nx + 0.5, ny + 0.5, nx + shape(node).width - 0.5, ny + shape(node).height - 0.5)) {
      if (data(e).source === id(node) || data(e).target === id(node)) continue
      for (let i = 1; i < points(e).length; i++) {
        const a = points(e)[i - 1]!, b = points(e)[i]!
        if (Math.max(a.x, b.x) > nx + 0.5 && Math.min(a.x, b.x) < nx + shape(node).width - 0.5 &&
          Math.max(a.y, b.y) > ny + 0.5 && Math.min(a.y, b.y) < ny + shape(node).height - 0.5) return false
      }
    }
    for (const e of edges) {
      if (e === aligned) continue
      const rect = labelRectangle(labelView(e), style)
      if (rect && overlaps(nx - MARGIN, ny - MARGIN, shape(node).width + 2 * MARGIN, shape(node).height + 2 * MARGIN,
        rect.x, rect.y, rect.width, rect.height)) return false
    }
    return true
  }

  // `anchorFar` keeps the endpoint OPPOSITE the shifted run pinned. A straight
  // 2-point edge is a single run spanning the whole polyline, so an unguarded
  // shift drags its far endpoint off a node that is NOT moving (issue #62: the
  // hub slide rigidly translated the straight duplicate edges feeding the hub,
  // pulling their source endpoints off the source node's side). Anchoring the
  // far end leaves a diagonal stub that applyRouteContracts re-anchors onto the
  // merged port lane. Staircase runs never reach the far endpoint, so the flag
  // is a no-op for them.
  // A label pill riding the shifted run follows its lane.
  const shiftRun = (e: Edge, fromEnd: boolean, delta: number, anchorFar = false): void => shift(e, cross, delta, fromEnd, anchorFar)

  const apply = (node: Node, delta: number, aligned: Edge): void => {
    if (isHorizontal) access.setAxis(node, 'y', shape(node).y + delta)
    else access.setAxis(node, 'x', shape(node).x + delta)
    for (const e of edges) {
      if (e === aligned || points(e).length === 0) continue
      const srcTouch = data(e).source === id(node)
      const tgtTouch = data(e).target === id(node)
      if (srcTouch && tgtTouch) {
        shift(e, cross, delta)
        continue
      }
      if (tgtTouch) shiftRun(e, true, delta)
      if (srcTouch) shiftRun(e, false, delta)
    }
    const first = points(aligned)[0]!
    const last = points(aligned)[points(aligned).length - 1]!
    if (points(aligned).length === 2 && Math.abs(first[cross] - last[cross]) <= 0.5) {
      // Already a straight lane: re-anchor both ends onto the EXACT ports
      // via shapePorts — correct for every PORT_EXACT shape (a diamond's
      // sloped facet and a circle's curve change the main anchor with the
      // cross slide; bbox side midpoints are exact for all of them, and the
      // downstream shape clipper preserves port-exact endpoints).
      const exitSide = isHorizontal ? (sign > 0 ? 'E' : 'W') : (sign > 0 ? 'S' : 'N')
      const entrySide = isHorizontal ? (sign > 0 ? 'W' : 'E') : (sign > 0 ? 'N' : 'S')
      access.setPoints(aligned, [
        shapePorts(shape(nodeMap.get(data(aligned).source)!))[exitSide as 'N' | 'E' | 'S' | 'W'],
        shapePorts(shape(nodeMap.get(data(aligned).target)!))[entrySide as 'N' | 'E' | 'S' | 'W'],
      ])
      setCaptionAxis(aligned, cross, portCross(nodeMap.get(data(aligned).source)!))
    } else {
      // A staircase: translate the moved end's terminal run and let the
      // certifying straightener collapse it onto the (now shared) port lane
      // with a proof — or keep it if the lane turns out blocked.
      shiftRun(aligned, data(aligned).target === id(node), delta)
    }
  }

  // Forward edges run monotone along the flow axis; feedback loops and
  // container routes double back. Only forward edges occupy flow-side
  // facets, so only they count against a vertex's capacity.
  const isForwardMonotone = (e: Edge): boolean => {
    if (points(e).length < 2 || data(e).source === data(e).target) return false
    const pts = simplifyPolyline(points(e))
    for (let i = 1; i < pts.length; i++) {
      if ((pts[i]![main] - pts[i - 1]![main]) * sign < -0.5) return false
    }
    return true
  }
  // ---- Active fan-in centering (vertical mirror symmetry) --------------
  // A hub T fed by N unlabeled, equal-rank, forward sources should sit on
  // the EXACT cross-axis barycenter of those sources so the merge renders
  // mirror-symmetric. ELK's BALANCED placement leaves T ~20px off-barycenter
  // and the per-edge slide below amplifies it; centering T once, up front,
  // removes both errors and lets applyRouteContracts merge the now-symmetric
  // incoming edges. Proof-gated by moveSafe against ONE representative
  // incoming edge (every incoming edge shares T's port lane, so clearing the
  // barycenter for one clears it for all). Hubs handled here are skipped by
  // the slide loop (their incoming edges are frozen).
  // The hub's translated bbox must keep clear of every other node, of every
  // FOREIGN edge corridor (an edge not incident to the hub), and of every
  // label pill — the same occlusion doctrine moveSafe enforces, restated for
  // a node whose ALL incident edges move with it (so incident edges impose no
  // run/hop constraints; only the new footprint does). Incoming-edge sources
  // stay put and their lanes are re-merged by applyRouteContracts.
  const hubMoveSafe = (node: Node, delta: number, incidentIds: ReadonlySet<string>): boolean => {
    const nx = isHorizontal ? shape(node).x : shape(node).x + delta
    const ny = isHorizontal ? shape(node).y + delta : shape(node).y
    for (const other of nodesNear(nx - MARGIN, ny - MARGIN, nx + shape(node).width + MARGIN, ny + shape(node).height + MARGIN)) {
      if (other === node) continue
      if (overlaps(nx - MARGIN, ny - MARGIN, shape(node).width + 2 * MARGIN, shape(node).height + 2 * MARGIN,
        shape(other).x, shape(other).y, shape(other).width, shape(other).height)) return false
    }
    for (const e of edgesNear(nx + 0.5, ny + 0.5, nx + shape(node).width - 0.5, ny + shape(node).height - 0.5)) {
      if (incidentIds.has(`${data(e).source}->${data(e).target}`)) continue
      for (let i = 1; i < points(e).length; i++) {
        const a = points(e)[i - 1]!, b = points(e)[i]!
        if (Math.max(a.x, b.x) > nx + 0.5 && Math.min(a.x, b.x) < nx + shape(node).width - 0.5 &&
          Math.max(a.y, b.y) > ny + 0.5 && Math.min(a.y, b.y) < ny + shape(node).height - 0.5) return false
      }
    }
    for (const e of edges) {
      if (incidentIds.has(`${data(e).source}->${data(e).target}`)) continue
      const rect = labelRectangle(labelView(e), style)
      if (rect && overlaps(nx - MARGIN, ny - MARGIN, shape(node).width + 2 * MARGIN, shape(node).height + 2 * MARGIN,
        rect.x, rect.y, rect.width, rect.height)) return false
    }
    return true
  }

  const centeredHubs = new Set<string>()
  // Keep peer order and test all geometric predicates against current routes.
  const departures = (id: string) => access.outgoing?.(id) ?? edges
  const arrivals = (id: string) => access.incoming?.(id) ?? edges
  const forwardEdgesFrom = (id: string): Edge[] => departures(id).filter(e => data(e).source === id && isForwardMonotone(e))
  const forwardIndegree = (id: string): number => arrivals(id).filter(e => data(e).target === id && isForwardMonotone(e)).length
  const ownedForwardClosure = (root: Node): Node[] => {
    const out: Node[] = []
    const seen = new Set<string>()
    const queue = [root]
    while (queue.length > 0) {
      const node = queue.shift()!
      if (seen.has(id(node))) continue
      seen.add(id(node))
      out.push(node)
      for (const edge of forwardEdgesFrom(id(node))) {
        const next = nodeMap.get(data(edge).target)
        if (next === undefined || seen.has(id(next))) continue
        if (forwardIndegree(id(next)) === 1) queue.push(next)
      }
    }
    return out
  }
  const written = (value: number): number => Number(formatSvgNumber(value))
  const straightFlowRun = (edge: Edge): boolean => points(edge).length === 2 &&
    written(points(edge)[0]![cross]) === written(points(edge)[1]![cross]) && written(points(edge)[0]![main]) !== written(points(edge)[1]![main])
  // This is the same current default-port authority as apply() above, not a
  // claim that every off-center outline contact is stale. A certified route
  // keeps its allocation. Otherwise only a genuinely straight current-port
  // proposal can absorb the move without adding bends.
  const straightChainPorts = (edge: Edge, ids: ReadonlySet<string>, delta: number): Point[] | undefined => {
    if (data(edge).routeCertificate) return undefined
    const source = nodeMap.get(data(edge).source), target = nodeMap.get(data(edge).target)
    if (source === undefined || target === undefined) return undefined
    const stagedSource = ids.has(id(source)) ? { ...shape(source), [cross]: shape(source)[cross] + delta } : shape(source)
    const stagedTarget = ids.has(id(target)) ? { ...shape(target), [cross]: shape(target)[cross] + delta } : shape(target)
    const exit = isHorizontal ? (sign > 0 ? 'E' : 'W') : (sign > 0 ? 'S' : 'N')
    const entry = isHorizontal ? (sign > 0 ? 'W' : 'E') : (sign > 0 ? 'N' : 'S')
    const a = shapePorts(stagedSource)[exit], b = shapePorts(stagedTarget)[entry]
    if (![a.x,a.y,b.x,b.y].every(Number.isFinite) || written(a[cross]) !== written(b[cross])) return undefined
    if (sign > 0 ? written(a[main]) >= written(b[main]) : written(a[main]) <= written(b[main])) return undefined
    return [a,b]
  }
  const chainMoveSafe = (chain: Node[], delta: number): boolean => {
    const ids = new Set(chain.map(n => id(n)))
    for (const node of chain) {
      const nx = isHorizontal ? shape(node).x : shape(node).x + delta
      const ny = isHorizontal ? shape(node).y + delta : shape(node).y
      for (const other of nodesNear(nx - MARGIN, ny - MARGIN, nx + shape(node).width + MARGIN, ny + shape(node).height + MARGIN)) {
        if (ids.has(id(other))) continue
        if (overlaps(nx - MARGIN, ny - MARGIN, shape(node).width + 2 * MARGIN, shape(node).height + 2 * MARGIN,
          shape(other).x, shape(other).y, shape(other).width, shape(other).height)) return false
      }
    }
    for (const edge of edges) {
      const sourceMoves = ids.has(data(edge).source), targetMoves = ids.has(data(edge).target)
      if (sourceMoves === targetMoves || points(edge).length === 0) continue
      if (straightFlowRun(edge) && !straightChainPorts(edge, ids, delta)) return false
      const fixed = nodeMap.get(targetMoves ? data(edge).source : data(edge).target)
      if (fixed !== undefined && runCrossesFixedEndpoint(edge, targetMoves, delta, fixed, true)) return false
    }
    return true
  }
  const moveChain = (chain: Node[], delta: number): boolean => {
    const ids = new Set(chain.map(n => id(n)))
    // Stage the exact arrays that will be published, before changing frames.
    const straight = new Map<Edge, Point[]>()
    for (const edge of edges) if (ids.has(data(edge).source) !== ids.has(data(edge).target) && straightFlowRun(edge)) {
      const points = straightChainPorts(edge, ids, delta)
      if (!points) return false
      straight.set(edge, points)
    }
    for (const node of chain) {
      if (isHorizontal) access.setAxis(node, 'y', shape(node).y + delta)
      else access.setAxis(node, 'x', shape(node).x + delta)
    }
    for (const e of edges) {
      const srcTouch = ids.has(data(e).source)
      const tgtTouch = ids.has(data(e).target)
      if (srcTouch && tgtTouch) {
        shift(e, cross, delta)
      } else if (straight.has(e)) {
        access.setPoints(e, straight.get(e)!)
        setCaptionAxis(e, cross, points(e)[0]![cross])
      } else if (tgtTouch) {
        shiftRun(e, true, delta, /* anchorFar */ true)
      } else if (srcTouch) {
        shiftRun(e, false, delta, /* anchorFar */ true)
      }
    }
    return true
  }
  for (const t of (layoutEnvFlag('APL_NO_CENTER') ? [] : nodes)) {
    if (frozen.has(id(t)) || inGroup(t) || !PORT_EXACT.has(shape(t).shape)) continue
    const incoming = arrivals(id(t)).filter(e =>
      data(e).target === id(t) && data(e).source !== id(t) && points(e).length >= 2)
    // ≥2 DISTINCT sources, all unlabeled, all forward-monotone.
    const sources = new Map<string, Node>()
    let ok = incoming.length >= 2
    for (const e of incoming) {
      if (data(e).label || !isForwardMonotone(e)) { ok = false; break }
      const s = nodeMap.get(data(e).source)
      if (s === undefined || !PORT_EXACT.has(shape(s).shape)) { ok = false; break }
      sources.set(id(s), s)
    }
    if (!ok || sources.size < 2) continue
    // Hubs may own a single forward continuation: moving the hub improves the
    // merge symmetry, and the later port-lane pass can keep that continuation
    // straight. Multiple forward branches would make the centering ambiguous.
    if (departures(id(t)).filter(o => data(o).source === id(t) && data(o).target !== id(t) && isForwardMonotone(o)).length > 1) continue
    // Equal rank: all sources stacked in ONE column — same main-axis band.
    const srcList = [...sources.values()]
    const mainCenters = srcList.map(s => shape(s)[main] + mainSize(s) / 2)
    const mainSpan = Math.max(...mainCenters) - Math.min(...mainCenters)
    const maxMainSize = Math.max(...srcList.map(mainSize))
    if (mainSpan > maxMainSize + DEFAULTS.layerSpacing * 0.6) continue
    // Barycenter of source port-cross-coords; the delta to move T onto it.
    const bary = srcList.reduce((a, s) => a + portCross(s), 0) / srcList.length
    const delta = bary - portCross(t)
    if (Math.abs(delta) <= 0.5) { centeredHubs.add(id(t)); continue }
    const chain = ownedForwardClosure(t)
    const incidentIds = new Set(edges
      .filter(e => data(e).source === id(t) || data(e).target === id(t))
      .map(e => `${data(e).source}->${data(e).target}`))
    if (!hubMoveSafe(t, delta, incidentIds) || !chainMoveSafe(chain, delta)) continue
    layoutDebug('[apl] center hub', id(t), 'by', delta.toFixed(1), 'over', srcList.length, 'sources')
    // Move the hub and any exclusively-owned forward continuation together.
    // That preserves straight owned chains such as CCC→DDDD while still
    // refusing to drag shared downstream merges like A/B→C.
    if (!keepsCaptionsApart(() => moveChain(chain, delta))) continue
    for (const node of chain) {
      centeredHubs.add(id(node))
      frozen.add(id(node))
    }
    for (const e of incoming) frozen.add(data(e).source)
  }

  // ---- Diamond facet-mid alignment (E / F) -----------------------------
  // A diamond that emits exactly TWO forward edges on its single flow-side
  // facet attaches them at the facet MIDPOINTS (NE/SE for an E exit; rotated
  // per direction) and snaps each target onto that facet-mid's cross lane, so
  // both edges become port-to-port STRAIGHT instead of floating at arbitrary
  // facet positions. This is the natural extension of the cardinal port-lane
  // slide to facet-mid lanes: the source's two designated facet points pair
  // with the targets' facing cardinal ports. Proof-gated by moveSafe. Only a
  // cardinal diamond has those points on its outline: the hourglass shares
  // the base shape but paints a small symbol, far from the box's facets.
  const facetAligned = new Set<Edge>()
  if (!layoutEnvFlag('APL_NO_FACET')) {
    // The facet pair adjoining the flow-exit side, ordered (upper, lower) by
    // cross coordinate. cross='y' for LR/RL (E/W exit → NE/SE or NW/SW);
    // cross='x' for TD/BT (S/N exit → SW/SE or NW/NE).
    const facetPair = (): [DiamondFacet, DiamondFacet] => {
      if (isHorizontal) return sign > 0 ? ['NE', 'SE'] : ['NW', 'SW']
      return sign > 0 ? ['SW', 'SE'] : ['NW', 'NE'] // upper=smaller x first
    }
    for (const src of nodes) {
      if (!isCardinalDiamond(shape(src)) || frozen.has(id(src)) || inGroup(src)) continue
      // Exactly two forward edges, both leaving src for distinct PORT_EXACT
      // targets, none labeled-feedback, and src emits nothing else forward.
      const out = departures(id(src)).filter(e => data(e).source === id(src) && data(e).target !== id(src) &&
        points(e).length >= 2 && isForwardMonotone(e))
      if (out.length !== 2) continue
      if (out.some(e => { const t = nodeMap.get(data(e).target); return t === undefined || !PORT_EXACT.has(shape(t).shape) })) continue
      if (out.some(e => frozen.has(data(e).target) || centeredHubs.has(data(e).target) || inGroup(nodeMap.get(data(e).target)!))) continue
      // Order the two edges by their target's current cross position: the
      // upper edge takes the upper facet, the lower takes the lower facet.
      const ordered = [...out].sort((a, b) =>
        portCross(nodeMap.get(data(a).target)!) - portCross(nodeMap.get(data(b).target)!))
      const [upperFacet, lowerFacet] = facetPair()
      const facets = diamondFacetPorts(shape(src))
      const assignment: Array<[Edge, DiamondFacet]> = [
        [ordered[0]!, upperFacet], [ordered[1]!, lowerFacet],
      ]
      // A `lane` is the per-edge SOURCE attachment point (the facet-mid by
      // default) and the cross coordinate the target column snaps onto. A lane
      // set is committed only if BOTH gates pass: every target slides onto its
      // lane safely (moveSafe — proves each slide independently), AND the two
      // FINAL target boxes clear each other (the targets move toward each other
      // in vertical flow as the facet-mids collapse their columns, so moveSafe
      // alone can't see the pairwise collision). The cardinal-vertex fallback
      // below only swaps the source points; everything downstream is
      // lane-driven, so both gates run uniformly over whichever set we pick.
      const srcPorts = shapePorts(shape(src))
      type Lane = { edge: Edge; src: Point; cross: number }
      const facetLanes: Lane[] = assignment.map(([e, facet]) => (
        { edge: e, src: { x: facets[facet].x, y: facets[facet].y }, cross: facets[facet][cross] }))
      // For a VERTICAL-flow (TD/BT) diamond the South/North facet-mids are only
      // w/2 apart, so HORIZONTALLY-stacked targets wider than that overlap when
      // snapped together (E bails for this reason). The diamond's E and W
      // cardinal VERTICES are the full width w apart — much wider — so the same
      // targets fit. Route the upper-cross edge out W, the lower out E (the
      // upper target snaps to x=W.x, the lower to x=E.x), keeping both edges
      // port-to-port straight (sourcePort W/E, targetPort N for TD). Mirrored
      // for BT by the entrySide = N/S choice. Horizontal flow keeps the facets.
      const cardinalLanes: Lane[] | null = (!isHorizontal && assignment[0] && assignment[1])
        ? [
          { edge: assignment[0]![0], src: { x: srcPorts.W.x, y: srcPorts.W.y }, cross: srcPorts.W[cross] },
          { edge: assignment[1]![0], src: { x: srcPorts.E.x, y: srcPorts.E.y }, cross: srcPorts.E[cross] },
        ]
        : null

      // Targets snapped onto a lane set must not collide with each other.
      const pairOverlaps = (lanes: Lane[]): boolean => {
        const boxes = lanes.map(l => {
          const t = nodeMap.get(data(l.edge).target)!
          const delta = l.cross - portCross(t)
          return {
            x: isHorizontal ? shape(t).x : shape(t).x + delta, y: isHorizontal ? shape(t).y + delta : shape(t).y,
            w: shape(t).width, h: shape(t).height,
          }
        })
        const [a, b] = boxes
        return !!(a && b && overlaps(a.x - MARGIN, a.y - MARGIN, a.w + 2 * MARGIN, a.h + 2 * MARGIN, b.x, b.y, b.w, b.h))
      }
      // Each target must slide onto its lane's cross coordinate (moveSafe) and
      // the resulting lane must clear — recheck for whichever lane set we use.
      const slidesSafe = (lanes: Lane[]): boolean => lanes.every(l => {
        const t = nodeMap.get(data(l.edge).target)!
        const delta = l.cross - portCross(t)
        return Math.abs(delta) <= 0.5 || moveSafe(t, delta, l.edge, true)
      })

      // Prefer the facet-mids; for vertical flow fall back to the wider E/W
      // cardinal vertices when the facets would collapse the targets into a
      // collision (or fail to slide). If neither set is usable, leave src alone.
      const usable = (lanes: Lane[] | null): boolean =>
        !!lanes && slidesSafe(lanes) && !pairOverlaps(lanes)
      let lanes: Lane[]
      if (usable(facetLanes)) lanes = facetLanes
      else if (usable(cardinalLanes)) lanes = cardinalLanes!
      else continue
      const entrySide = isHorizontal ? (sign > 0 ? 'W' : 'E') : (sign > 0 ? 'N' : 'S')
      if (!keepsCaptionsApart(() => {
        for (const l of lanes) {
          const e = l.edge
          const tgt = nodeMap.get(data(e).target)!
          const delta = l.cross - portCross(tgt)
          if (Math.abs(delta) > 0.5) {
            if (isHorizontal) access.setAxis(tgt, 'y', shape(tgt).y + delta); else access.setAxis(tgt, 'x', shape(tgt).x + delta)
            for (const o of edges) {
              if (o === e) continue
              const sT = data(o).source === id(tgt), tT = data(o).target === id(tgt)
              if (sT && tT) shift(o, cross, delta)
              else if (tT) shiftRun(o, true, delta)
              else if (sT) shiftRun(o, false, delta)
            }
          }
          // Re-anchor: source on its facet-mid OR cardinal vertex (now collinear
          // with the target's facing cardinal port), target on that cardinal port.
          access.setPoints(e, [
            { x: l.src.x, y: l.src.y },
            shapePorts(shape(tgt))[entrySide as 'N' | 'E' | 'S' | 'W'],
          ])
          setCaptionAxis(e, cross, l.cross)
        }
      })) continue
      for (const l of lanes) {
        facetAligned.add(l.edge)
        frozen.add(data(l.edge).target)
      }
      frozen.add(id(src))
    }
  }

  let reaches: ((from: string, to: string) => boolean) | undefined
  const emitterOwnsFanout = (src: Node): boolean =>
    symmetricFanoutGeometry(access, src, departures(id(src)).filter(o => data(o).source === id(src) && forward(o)), direction, reaches ??= graphReachability(edges.map(data))) !== undefined

  for (const e of edges) {
    if (facetAligned.has(e)) continue
    if (points(e).length < 2 || data(e).source === data(e).target) continue
    const src = nodeMap.get(data(e).source)
    const tgt = nodeMap.get(data(e).target)
    if (src === undefined || tgt === undefined) continue
    if (!PORT_EXACT.has(shape(src).shape) || !PORT_EXACT.has(shape(tgt).shape)) continue
    // A centered fan-in hub is symmetric by construction; the slide would
    // re-break it by pulling the hub onto a single source's lane.
    if (centeredHubs.has(id(tgt))) continue
    // A diamond's vertex has capacity 1 (the yFiles port-candidate cost
    // model): a source diamond with a FORWARD fan-out must SPREAD its lines
    // on the facet, so aligning one target onto the vertex lane is wrong
    // there. A feedback sibling does not count: it leaves via the outer
    // channel and never occupies the flow-side facet.
    if (shape(src).shape === 'diamond' &&
      departures(data(e).source).some(o => o !== e && data(o).source === data(e).source && isForwardMonotone(o))) continue
    const d = portCross(src) - portCross(tgt)
    if (Math.abs(d) <= 0.5) continue
    // Primary-forward shape: a monotone staircase along the flow axis (a
    // feedback loop or container route must not be retargeted at a port).
    const line = simplifyPolyline(points(e))
    if (!isForwardMonotone(e) || line.length > 4) continue
    // A straight edge is re-anchored onto the target's entry port, whether its
    // run is stored as two points or still carries a collinear one. When an
    // arrival that may not share its terminal there (a twin, another stroke
    // or marker, a second caption) already ends there, the slide would merge
    // them, and seating them apart again bends the edge the slide was for.
    // Marked or not, any visible arrival counts: the terminal sharing rule
    // seats them all (beautiful-mermaid#133 with Top --> Bot beside the
    // unmarked dotted Top <-.- Bot ending on Bot's port).
    const entry = shapePorts(shape(tgt))[isHorizontal ? (sign > 0 ? 'W' : 'E') : (sign > 0 ? 'N' : 'S')]
    if (line.length === 2 && Math.abs(line[0]![cross] - line[1]![cross]) <= 0.5 && arrivals(data(e).target).some(o => o !== e && data(o).target === data(e).target
      && data(o).source !== data(o).target && data(o).style !== 'invisible' && points(o).length >= 2 && Math.hypot(points(o).at(-1)!.x - entry.x, points(o).at(-1)!.y - entry.y) <= 0.5 && !terminals.shares(e, o, 'end'))) continue
    // A fan-out the symmetric emitter owns stays where it is: sliding its
    // source over one child leaves the other branch carrying the whole
    // offset, so only the child may move onto the source's lane.
    const moved = moveSafe(tgt, d, e) ? tgt : !emitterOwnsFanout(src) && moveSafe(src, -d, e) ? src : null
    if (moved !== null && keepsCaptionsApart(() => apply(moved, moved === tgt ? d : -d, e))) {
      layoutDebug('[apl] slide', id(moved), 'by', (moved === tgt ? d : -d).toFixed(1), 'for', data(e).source, '->', data(e).target)
      frozen.add(data(e).source)
      frozen.add(data(e).target)
    }
  }
}
