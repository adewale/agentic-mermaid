import { crossesHeaderBesideTitle } from '../../graph-group-header.ts'
import { rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import type { Direction, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import { shapeOutline, type ShapeRoutingInput } from '../../shape-outline.ts'
import { clipEdgeToShape } from '../../shape-clipping.ts'
import { nodePaintBounds, shapePaintBounds, paintedStrokeExtent } from '../../scene/bounds.ts'
import { shape } from '../../scene/marks.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { createInkIndex } from '../../shared/ink-index.ts'
import { routeNeighborhood } from '../route-neighborhood.ts'
import { createLayoutRouteEdges, ownsLayoutRouteInputs, routeCandidateMarkerBlocker, routeMarkerPaintRegions } from '../route-marker-clearance.ts'
import { ARRIVAL_SLOT_PITCH, MIN_ARRIVAL_SLOT_PITCH, paintsAlike, terminalAssignment, type TerminalAssignment, type TerminalEnd, type TerminalPresentation } from '../terminal-assignment.ts'
import { retainConstructedBundleRoutes } from '../bundle-routes.ts'
import { opposingRoutePartners } from '../../shared/edge-overlaps.ts'
import { countPointPairCrossings } from '../../shared/edge-crossing-pair.ts'
import { bendCount, CLEARANCE, RECT_LIKE, terminalHookLength } from '../route-geometry.ts'
import { measurePairContact, ROUTE_CONTACT_RADIUS } from '../../shared/edge-crossings.ts'
import { hookedElbow } from './shared.ts'
import { positionedRouteAccess, type PortLaneRead, type PortLaneAccess } from './port-access.ts'
import { joinTerminal } from './arrival-slots.ts'

/** Keeps a member's end off the corners of its face. */
const MEMBER_FACE_MARGIN = 5

/** Some run of `a` and some run of `b` have boxes within `reach`. */
function runsWithin(a: readonly Point[], b: readonly Point[], reach: number): boolean {
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!, q = a[i]!
    const minX = Math.min(p.x, q.x) - reach, maxX = Math.max(p.x, q.x) + reach, minY = Math.min(p.y, q.y) - reach, maxY = Math.max(p.y, q.y) + reach
    for (let j = 1; j < b.length; j++) {
      const r = b[j - 1]!, t = b[j]!
      if (Math.max(r.x, t.x) >= minX && Math.min(r.x, t.x) <= maxX && Math.max(r.y, t.y) >= minY && Math.min(r.y, t.y) <= maxY) return true
    }
  }
  return false
}

/**
 * Find all groups (outermost first) that geometrically contain the given point.
 */
function findGroupsContainingPoint<Group>(x: number, y: number, groups: readonly Group[], data: BundleGeometryAccess<never, never, Group>['group'], children: BundleGeometryAccess<never, never, Group>['children']): Group[] {
  const result: Group[] = []
  for (const g of groups) {
    const box = data(g)
    if (x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height) {
      result.push(g)
      result.push(...findGroupsContainingPoint(x, y, children(g), data, children))
    }
  }
  return result
}

function numericWidth(authored: string | undefined, fallback: number): number | undefined {
  if (authored !== undefined && !/^\s*[+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(authored)) return undefined
  const n = authored === undefined ? fallback : Number.parseFloat(authored)
  return Number.isFinite(n) && n >= 0 ? Number(formatSvgNumber(n)) : undefined
}

function shapeSupport(node: ShapeRoutingInput, style: ResolvedRenderStyle, bounds: (outline: ReturnType<typeof shapeOutline>) => Rectangle | undefined): Rectangle | undefined {
  const border = numericWidth(node.inlineStyle?.['stroke-width'], style.nodeLineWidth)
  if (border === undefined) return undefined
  return bounds(shapeOutline(node, { fill: '#000', stroke: '#000', strokeWidth: String(border) }, style.cornerRadius))
}

function nodeSupport(node: PositionedNode, style: ResolvedRenderStyle): Rectangle | undefined {
  return shapeSupport(node, style, outline => nodePaintBounds(shape({ id: node.id, role: 'node', geometry: outline.geometry, paint: outline.paint,
    ...(outline.childPaints ? { childPaints: outline.childPaints } : {}) })))
}

/** The same current shape supports, without constructing a Scene mark. */
export function bundleShapeSupport(node: ShapeRoutingInput, style: ResolvedRenderStyle): Rectangle | undefined {
  return shapeSupport(node, style, outline => shapePaintBounds(outline.geometry, outline.paint, outline.childPaints))
}

// A bundle never moves a box. Unknown paint anywhere vetoes the proposal.
// Allow for both boxes' serialization errors in overlap() below. Larger
// coordinates and overflows keep the full scan of retained supports.
function bundleObstacles<Node>(nodes: readonly Node[], support: (node: Node) => Rectangle | undefined) {
  const rows: { node: Node; box: Rectangle }[] = []
  const safe = (b: Rectangle) => Math.max(Math.abs(b.x), Math.abs(b.right), Math.abs(b.y), Math.abs(b.bottom)) <= 1e8
  for (const node of nodes) {
    const box = support(node)
    if (!box) return () => undefined
    rows.push({ node, box })
  }
  const query = rows.every(row => safe(row.box)) && createInkIndex(rows, row => row.box, () => {}, nodes.length)
  return (supports: Rectangle[]) => {
    if (!query || !supports.every(safe)) return rows
    const area = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }
    for (const b of supports) {
      area.x0 = Math.min(area.x0, b.x - 1); area.x1 = Math.max(area.x1, b.right + 1)
      area.y0 = Math.min(area.y0, b.y - 1); area.y1 = Math.max(area.y1, b.bottom + 1)
    }
    return query(rectangleFromEdges(area.x0, area.y0, area.x1, area.y1))
  }
}

/** Rebuilt bundles are optional. Their complete shaft and marker paint must
 * clear foreign artwork and full reserved header bands before publication. */
function bundlePathClear<Node, Edge, Group>(edge: BundleRouteInput, access: BundleGeometryAccess<Node, Edge, Group>, style: ResolvedRenderStyle, obstacles?: ReturnType<typeof bundleObstacles<Node>>): boolean {
  const stroke = numericWidth(edge.inlineStyle?.['stroke-width'], style.lineWidth * (edge.style === 'thick' ? 2 : 1))
  const radius = style.edgeBendRadius
  if (stroke === undefined || !Number.isFinite(radius) || radius < 0) return false
  const extent = paintedStrokeExtent({ stroke: '#000', strokeWidth: String(stroke) }, true)
  if (extent === undefined) return false
  const pad = extent + radius
  const points = edge.points.map(p => ({ x: Number(formatSvgNumber(p.x)), y: Number(formatSvgNumber(p.y)) }))
  if (!points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return false
  const shafts = points.slice(1).map((b, i) => {
    const a = points[i]!
    return rectangleFromEdges(Math.min(a.x, b.x) - pad, Math.min(a.y, b.y) - pad, Math.max(a.x, b.x) + pad, Math.max(a.y, b.y) + pad)
  })
  const overlap = (a: Rectangle, b: Rectangle): boolean => {
    const error = (Math.abs(a.x) + Math.abs(a.right) + Math.abs(a.y) + Math.abs(a.bottom) + Math.abs(b.x) + Math.abs(b.right) + Math.abs(b.y) + Math.abs(b.bottom)) * 1e-10 + 1e-9
    return !Number.isFinite(error) || a.right + error > b.x && a.x < b.right + error && a.bottom + error > b.y && a.y < b.bottom + error
  }
  const markers = routeMarkerPaintRegions(edge, style)
  if (!markers || markers.length !== Number(Boolean(edge.hasArrowStart)) + Number(Boolean(edge.hasArrowEnd))) return false
  const { nodes, groups } = access
  const rows = obstacles?.([...shafts, ...markers.map(marker => marker.bounds!)])
  if (obstacles && !rows) return false
  for (let i = 0; i < (rows ?? nodes).length; i++) {
    const retained = rows?.[i]
    const node = retained ? retained.node : nodes[i]!
    const box = retained ? retained.box : access.support(node)
    if (!box) return false
    if (access.id(node) !== edge.source && access.id(node) !== edge.target && shafts.some(shaft => overlap(shaft, box))) return false
    for (const marker of markers) {
      const owner = marker.position === 'start' ? edge.source : edge.target
      if (owner !== access.id(node) && (!marker.bounds || overlap(marker.bounds, box))) return false
    }
  }
  const headerClear = (at: Group): boolean => {
    const group = access.group(at)
    const height = group.concurrencyRegion ? 0 : group.headerHeight ?? group.height
    if (height > 0) {
      const band = rectangleFromEdges(group.x, group.y, group.x + group.width, group.y + height)
      // A shaft of a route entering or leaving the group may cross its band
      // edge to edge beside the title (crossesHeaderBesideTitle); markers and
      // every other shaft keep off the band.
      const crossesBeside = (shaft: Rectangle): boolean => shaft.right - shaft.x < shaft.bottom - shaft.y
        && crossesHeaderBesideTitle({ ...group, headerHeight: height }, points[0]!, points.at(-1)!, (shaft.x + shaft.right) / 2, shaft.y, shaft.bottom, style)
      if (shafts.some(shaft => overlap(shaft, band) && !crossesBeside(shaft)) || markers.some(marker => !marker.bounds || overlap(marker.bounds, band))) return false
    }
    return access.children(at).every(headerClear)
  }
  return groups.every(headerClear)
}

/**
 * If `junction` falls inside a group that doesn't contain the reference node,
 * move it just outside the outermost such group boundary.
 */
function adjustJunctionForGroups<Group>(
  junctionMain: number,  // the junction coordinate along the flow axis (Y for TD, X for LR)
  refX: number,          // reference node center X (for finding its groups)
  refY: number,          // reference node center Y
  access: Pick<BundleGeometryAccess<never, never, Group>, 'groups' | 'group' | 'children'>,
  direction: Direction
): number {
  const GAP = 12
  const isLR = direction === 'LR'
  const isRL = direction === 'RL'
  const isBT = direction === 'BT'
  const isHorizontal = isLR || isRL

  // Groups containing the reference node
  const refGroupIds = new Set(findGroupsContainingPoint(refX, refY, access.groups, access.group, access.children).map(g => access.group(g).id))

  // Check where the junction point would be along the trunk
  const probeX = isHorizontal ? junctionMain : refX
  const probeY = isHorizontal ? refY : junctionMain
  const junctionGroups = findGroupsContainingPoint(probeX, probeY, access.groups, access.group, access.children)

  // Find outermost group containing the junction but NOT the reference node
  const crossingGroup = junctionGroups.find(g => !refGroupIds.has(access.group(g).id))
  if (crossingGroup === undefined) return junctionMain

  // Move junction just outside this group
  if (isLR) return access.group(crossingGroup).x - GAP
  if (isRL) return access.group(crossingGroup).x + access.group(crossingGroup).width + GAP
  if (isBT) return access.group(crossingGroup).y + access.group(crossingGroup).height + GAP
  return access.group(crossingGroup).y - GAP // TD
}

/**
 * Whether ink two routes share misleads. Routes whose ink meets read as each
 * reaching the other's target. That reading is true only when the two paint
 * alike and both crossed readings are real edges painted alike, with the same
 * markers: a complete bipartite join, which the bundler draws as one bus on
 * purpose (official flowchart.md#83's `A & B --> C & D`). The bundler admits
 * contact only where this is false, and the quality scorer
 * (eval/quality/score.ts) exempts the same contact, so a bus is judged by one
 * definition.
 */
export function sharedInkMisleads(a: PositionedEdge, b: PositionedEdge, edges: readonly PositionedEdge[]): boolean {
  return sharedGeometryInkMisleads(a, b, edges, edge => edge)
}

function sharedGeometryInkMisleads<Edge>(left: Edge, right: Edge, edges: readonly Edge[], data: (edge: Edge) => TerminalPresentation): boolean {
  const realEdge = (source: string, target: string, paint: TerminalPresentation) => edges.some(at => { const edge = data(at); return edge.source === source && edge.target === target
    && edge.style !== 'invisible' && paintsAlike(paint, edge)
    && edge.hasArrowStart === paint.hasArrowStart && edge.hasArrowEnd === paint.hasArrowEnd
    && (edge.startMarker ?? 'arrow') === (paint.startMarker ?? 'arrow') && (edge.endMarker ?? 'arrow') === (paint.endMarker ?? 'arrow') })
  const a = data(left), b = data(right)
  return !paintsAlike(a, b) || !realEdge(a.source, b.target, a) || !realEdge(b.source, a.target, b)
}

/**
 * Bundle fan-out and fan-in edge paths so they share a common trunk segment.
 *
 * For fan-out (one source → N targets), all edges exit the source at the same
 * point, travel along a shared trunk, then branch to their individual targets.
 * The overlapping trunk segments render as a single visible line.
 *
 * Junction points are placed outside subgraph boundaries so branches split
 * before entering a group, not inside it.
 *
 * Constraints: edges in a bundle must share the same style and have no labels.
 * Self-loops and backward edges (against the graph direction) are excluded.
 *
 * Returns the set of edges whose paths the bundler owns, so the route-contract
 * pass never straightens a trunk-shared path.
 *
 * A bundle's trade is judged against the routes beside its members only: a
 * route whose runs come nowhere near a member's old or new runs can neither
 * cross, touch nor end beside it. `chargeWork` counts the member-route pairs
 * measured exactly.
 */
export interface BundleNeighborhood<Edge> {
  neighbors(edge: Edge, alternative?: readonly Point[], withEnds?: boolean): readonly Edge[]
  incident(id: string): readonly Edge[]
  trial(changes: ReadonlyMap<Edge, readonly Point[]>, check: () => boolean): boolean
}
type BundleJoin = { points: Point[]; labelPosition: Point | undefined }
type BundleRouteInput = TerminalPresentation & Pick<PositionedEdge, 'points'>
export interface BundleGeometryAccess<Node, Edge, Group> extends Pick<PortLaneRead<Node, Edge, Group>,
  'nodes' | 'edges' | 'groups' | 'id' | 'shape' | 'edge' | 'points' | 'label' | 'group' | 'children' | 'ownsInputs'>, Pick<PortLaneAccess<Node, Edge, Group>, 'setPoints' | 'setLabel'> {
  support(node: Node): Rectangle | undefined
  stageMarkers(candidates: ReadonlyMap<Edge, Point[]>): (edge: Edge) => boolean
  neighborhood(): BundleNeighborhood<Edge>
  join(edge: Edge, node: Node, at: Point, end: TerminalEnd): BundleJoin | undefined
  retain(members: readonly Edge[], processed: Set<Edge>): void
}

export function bundleEdgePaths(edges: PositionedEdge[], nodes: PositionedNode[], groups: PositionedGroup[], direction: Direction, style: ResolvedRenderStyle, terminals: TerminalAssignment = terminalAssignment(edges), chargeWork?: (operations: number) => void): Set<PositionedEdge> {
  const access = positionedRouteAccess(nodes, edges, groups, style), owned = ownsLayoutRouteInputs(edges, style)
  let stagedRoster: PositionedEdge[] | undefined, previous: ReadonlyMap<PositionedEdge, Point[]> | undefined, routes: ReturnType<typeof routeNeighborhood> | undefined
  return bundleGeometry({ ...access, support: node => nodeSupport(node, style),
    stageMarkers(candidates) {
      const row = (edge: PositionedEdge) => routes?.ordinal(edge) ?? edges.indexOf(edge)
      const staged: PositionedEdge[] = owned ? stagedRoster ??= createLayoutRouteEdges(style) : []
      if (previous && previous.size + candidates.size < edges.length) {
        for (const edge of previous.keys()) staged[row(edge)] = edge
        for (const [edge, points] of candidates) staged[row(edge)] = { ...edge, points }
      } else {
        staged.length = 0
        for (const edge of edges) staged.push(candidates.has(edge) ? { ...edge, points: candidates.get(edge)! } : edge)
      }
      if (owned) previous = candidates
      return edge => !routeCandidateMarkerBlocker(edge, candidates.get(edge)!, staged, style, staged[row(edge)]!)
    },
    neighborhood() {
      const index = routeNeighborhood(edges, undefined, true); routes = index
      return { ...index, trial(changes, check) {
        let accepted = false
        try { for (const [edge, points] of changes) index.replace(edge, points); accepted = check(); return accepted }
        finally { if (!accepted) for (const edge of changes.keys()) index.replace(edge, edge.points) }
      } }
    },
    join(edge, node, at, end) { const copy = { ...edge }; return joinTerminal(copy, node, at, end) ? { points: copy.points, labelPosition: copy.labelPosition } : undefined },
    retain: retainConstructedBundleRoutes,
  }, direction, style, terminals, chargeWork)
}

/** The existing fan/bus producer and trade predicates over explicit handles. */
export function bundleGeometry<Node, Edge, Group>(access: BundleGeometryAccess<Node, Edge, Group>, direction: Direction, style: ResolvedRenderStyle, terminals: TerminalAssignment<Edge>, chargeWork?: (operations: number) => void): Set<Edge> {
  const { nodes, edges } = access
  const nodeMap = new Map(nodes.map(n => [access.id(n), n]))
  const processed = new Set<Edge>()
  const owned = access.ownsInputs()
  let obstacles: ReturnType<typeof bundleObstacles<Node>> | undefined
  let routes: BundleNeighborhood<Edge> | undefined
  // A shared trunk also shares its endpoint glyph: every two members' shared
  // ends must be allowed to share one terminal. Repeated pairs are never members.
  const unshareable = (group: readonly Edge[], end: TerminalEnd, duplicates: ReadonlySet<Edge>): boolean => {
    const members = group.filter(edge => !duplicates.has(edge))
    return group.some(edge => access.edge(edge).label) || members.some((a, i) => members.some((b, j) => j > i && !terminals.shares(a, b, end)))
  }
  // Whether shared ink misleads depends on the two edges' paint and the
  // roster's edges, never on routes, so one answer serves the whole pass.
  const misleading = new Map<Edge, Map<Edge, boolean>>()
  const misleads = (member: Edge, other: Edge): boolean => {
    let row = misleading.get(member)
    if (!row) misleading.set(member, row = new Map())
    let answer = row.get(other)
    if (answer === undefined) row.set(other, answer = sharedGeometryInkMisleads(member, other, edges, access.edge))
    return answer
  }
  // The roster may be reordered from authored edge indices.
  const admittedMembers = <T extends { edge: Edge }>(members: T[], candidates: Map<Edge, Point[]>): T[] => {
    for (const [edge, points] of candidates) {
      const source = nodeMap.get(access.edge(edge).source)!, target = nodeMap.get(access.edge(edge).target)!
      candidates.set(edge, clipEdgeToShape(clipEdgeToShape(points, access.shape(source), true), access.shape(target), false))
    }
    // Both indexes live for this pass alone. Build neither for a chain.
    if (owned) {
      routes ??= access.neighborhood()
      obstacles ??= bundleObstacles(nodes, access.support)
    }
    // Ink shared in opposite directions reads as a bus: each route seems to
    // reach the other's target. A trunk may run back along another edge only
    // where both readings are real edges painted alike (misleads), never
    // along e.g. the reverse route leaving the same port.
    const opposingAdded = (member: Edge, candidate: Point[]): boolean => {
      const others = (routes?.neighbors(member, candidate) ?? edges).filter(edge => edge !== member)
      const peers = others.map(edge => ({ owner: edge, style: access.edge(edge).style, points: access.points(edge) }))
      const before = new Set(opposingRoutePartners({ style: access.edge(member).style, points: access.points(member) }, peers).map(peer => peer.owner))
      return opposingRoutePartners({ style: access.edge(member).style, points: candidate }, peers).some(other => !before.has(other.owner) && misleads(member, other.owner))
    }
    const markerClear = access.stageMarkers(candidates)
    return members.filter(member => {
      const points = candidates.get(member.edge)!
      return bundlePathClear({ ...access.edge(member.edge), points }, access, style, obstacles)
        && markerClear(member.edge)
        && !opposingAdded(member.edge, points)
    })
  }

  const isLR = direction === 'LR'
  const isRL = direction === 'RL'
  const isBT = direction === 'BT'
  const isHorizontal = isLR || isRL
  const memberHook = (members: ReadonlyArray<{ edge: Edge }>, end: 'start' | 'end'): number =>
    Math.max(...members.map(({ edge }) => terminalHookLength(style, access.edge(edge), end)))

  // Lanes a member's own end may take across the flow: anywhere on a flat
  // face, else only its centre port.
  const across = isHorizontal ? 'y' : 'x'
  const lanes = (node: Node): [number, number] => {
    const start = access.shape(node)[across], size = across === 'x' ? access.shape(node).width : access.shape(node).height
    return RECT_LIKE.has(access.shape(node).shape) && size > 2 * MEMBER_FACE_MARGIN ? [start + MEMBER_FACE_MARGIN, start + size - MEMBER_FACE_MARGIN] : [start + size / 2, start + size / 2]
  }
  /** The hub's lane when the member's own face can take it, so a member
   * aligned with the hub joins the trunk straight; else the member's centre. */
  const memberLane = (node: Node, hubLane: number, axis: 'x' | 'y'): number => {
    const [lo, hi] = lanes(node)
    return hubLane >= lo && hubLane <= hi ? hubLane : access.shape(node)[axis] + (axis === 'x' ? access.shape(node).width : access.shape(node).height) / 2
  }
  /** The outermost member, when its two ends share a lane across the flow
   * that lies beyond the hub's port on its own side: it can run straight on
   * its own, clear of the trunk and of every other branch. */
  const straightOutside = (members: ReadonlyArray<{ edge: Edge; node: Node }>, hubLane: number): Edge | undefined => {
    const centre = (node: Node) => access.shape(node)[across] + (across === 'x' ? access.shape(node).width : access.shape(node).height) / 2
    const ordered = [...members].sort((a, b) => centre(a.node) - centre(b.node))
    for (const [member, side] of [[ordered[0]!, -1], [ordered.at(-1)!, 1]] as const) {
      const source = nodeMap.get(access.edge(member.edge).source), target = nodeMap.get(access.edge(member.edge).target)
      if (source === undefined || target === undefined) continue
      const [a0, a1] = lanes(source), [b0, b1] = lanes(target)
      const lo = Math.max(a0, b0), hi = Math.min(a1, b1)
      if (hi - lo >= ARRIVAL_SLOT_PITCH && (side > 0 ? lo >= hubLane + MIN_ARRIVAL_SLOT_PITCH : hi <= hubLane - MIN_ARRIVAL_SLOT_PITCH)) return member.edge
    }
    return undefined
  }

  // A bundle trades separate shafts for one trunk. It is worth publishing only
  // when the drawing loses nothing by the trade: no more crossings with
  // foreign shafts, no more bends, and no more contact. Contact is what the
  // crossing count cannot see: ink touching or running within the clearance
  // of an unrelated route (measureRouteContacts at the router clearance; a
  // shared run is worse than a touch), or an end landing beside, or on,
  // an end of a shared node it may not share a terminal with. Contact that
  // reads only real edges (misleads) is no loss. A foreign end that may share
  // a member's new terminal but would sit beside it joins it instead, when
  // its terminal run can slide there: one arrowhead replaces two overlapping
  // ones, so the slide's bends are not charged. Bends are charged against a
  // member's current route only while it is attached to its nodes; a route a
  // node mover left detached has no bends to keep.
  type Join = BundleJoin
  const onBox = (point: Point, node: Node | undefined) => node !== undefined && point.x >= access.shape(node).x - 1 && point.x <= access.shape(node).x + access.shape(node).width + 1
    && point.y >= access.shape(node).y - 1 && point.y <= access.shape(node).y + access.shape(node).height + 1
  const attached = (edge: Edge) => onBox(access.points(edge)[0]!, nodeMap.get(access.edge(edge).source)) && onBox(access.points(edge).at(-1)!, nodeMap.get(access.edge(edge).target))
  const endsOf = (edge: Edge, points: readonly Point[]) => [[access.edge(edge).source, points[0]!, 'start'], [access.edge(edge).target, points.at(-1)!, 'end']] as const
  const stageJoin = (other: Edge, node: string, at: Point, end: TerminalEnd, joins: Map<Edge, Join>): boolean => {
    const staged = joins.get(other)
    if (staged) {
      const tip = end === 'end' ? staged.points.at(-1)! : staged.points[0]!
      return Math.hypot(tip.x - at.x, tip.y - at.y) <= 1e-6
    }
    const host = nodeMap.get(node)
    if (host === undefined) return false
    const joined = access.join(other, host, at, end)
    if (joined) joins.set(other, joined)
    return joined !== undefined
  }

  const related = (a: Edge, b: Edge) => [access.edge(a).source, access.edge(a).target].some(node => node === access.edge(b).source || node === access.edge(b).target)
  /** Contact between the ink of two unrelated routes; a shared run is worse
   * than a touch. */
  const inkContact = (a: Edge, aPoints: readonly Point[], b: Edge, bPoints: readonly Point[]): number => {
    if (!runsWithin(aPoints, bPoints, ROUTE_CONTACT_RADIUS + 1) || !misleads(a, b)) return 0
    return measurePairContact(aPoints, bPoints)
  }
  const contact = (member: Edge, points: readonly Point[], other: Edge, joins?: Map<Edge, Join>): number => {
    const memberEnds = endsOf(member, points), otherEnds = endsOf(other, access.points(other))
    if (!related(member, other)) return inkContact(member, points, other, access.points(other))
    let near = 0
    for (const [node, at, end] of memberEnds) for (const [peer, otherAt, otherEnd] of otherEnds) {
      if (peer !== node) continue
      const gap = Math.hypot(at.x - otherAt.x, at.y - otherAt.y)
      if (gap >= MIN_ARRIVAL_SLOT_PITCH) continue
      const shares = end === otherEnd && terminals.shares(member, other, end)
      if (shares && (gap <= 1e-6 || joins && stageJoin(other, node, at, end, joins))) continue
      near++
    }
    return near
  }
  /** Routes whose ink joins (a shared run or one within the route clearance,
   * or an end or corner on the other's line; a proper crossing is not a join)
   * read as one network: any of its
   * sources seems to reach any of its targets. Counts the readings the joined
   * networks around `seeds` offer that no visible edge draws (beautiful-mermaid#52:
   * TUaY's fan-out trunk met the fan-in to TL8, so TQBb's line led on to TUaZ). */
  const falseReadings = (seeds: readonly Edge[], placed: (edge: Edge) => readonly Point[]): number => {
    const live = (edge: Edge) => access.edge(edge).style !== 'invisible' && placed(edge).length >= 2
    const onSegment = (p: Point, a: Point, b: Point): boolean => {
      const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length))
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) <= 0.5
    }
    // Parallel runs closer than the route clearance read as one line too.
    const alongside = (p: Point, q: Point, r: Point, t: Point): boolean => {
      const axis = p.x === q.x && r.x === t.x ? 'y' : p.y === q.y && r.y === t.y ? 'x' : undefined
      if (!axis) return false
      const across = axis === 'y' ? 'x' : 'y'
      const overlap = Math.min(Math.max(p[axis], q[axis]), Math.max(r[axis], t[axis])) - Math.max(Math.min(p[axis], q[axis]), Math.min(r[axis], t[axis]))
      return Math.abs(p[across] - r[across]) < CLEARANCE && overlap > 0.5
    }
    const meet = (a: readonly Point[], b: readonly Point[]): boolean => {
      for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
        const p = a[i - 1]!, q = a[i]!, r = b[j - 1]!, t = b[j]!
        if (onSegment(p, r, t) || onSegment(q, r, t) || onSegment(r, p, q) || onSegment(t, p, q) || alongside(p, q, r, t)) return true
      }
      return false
    }
    const seen = new Set<Edge>()
    let missing = 0
    for (const seed of seeds) {
      if (seen.has(seed) || !live(seed)) continue
      const network = [seed]
      seen.add(seed)
      for (let k = 0; k < network.length; k++) for (const other of routes?.neighbors(network[k]!) ?? edges) {
        if (!seen.has(other) && live(other) && meet(placed(network[k]!), placed(other))) { seen.add(other); network.push(other) }
      }
      const sources = new Set(network.map(edge => access.edge(edge).source)), targets = new Set(network.map(edge => access.edge(edge).target))
      for (const source of sources) for (const target of targets) {
        if (source !== target && !(routes?.incident(source) ?? edges).some(edge => access.edge(edge).source === source && access.edge(edge).target === target && live(edge))) missing++
      }
    }
    return missing
  }
  /** The joins a bundle's trade needs, or undefined when it worsens the drawing. */
  const tradeJoins = (members: ReadonlyArray<{ edge: Edge }>, candidates: ReadonlyMap<Edge, readonly Point[]>): Map<Edge, Join> | undefined => {
    const own = new Set(members.map(member => member.edge))
    const joins = new Map<Edge, Join>()
    let crossings = 0, bends = 0
    for (const { edge } of members) {
      const after = candidates.get(edge)!
      if (attached(edge)) bends += bendCount(after) - bendCount(access.points(edge))
      for (const other of routes?.neighbors(edge, after, true) ?? edges) {
        if (own.has(other) || access.edge(other).style === 'invisible' || access.points(other).length < 2) continue
        if (!runsWithin(after, access.points(other), MIN_ARRIVAL_SLOT_PITCH + 1) && !runsWithin(access.points(edge), access.points(other), MIN_ARRIVAL_SLOT_PITCH + 1)) continue
        chargeWork?.(1)
        crossings += countPointPairCrossings(after, access.points(other)) - countPointPairCrossings(access.points(edge), access.points(other))
        if (contact(edge, after, other, joins) > contact(edge, access.points(edge), other) + 1e-6) return undefined
      }
    }
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      crossings -= countPointPairCrossings(access.points(members[i]!.edge), access.points(members[j]!.edge))
    }
    if (crossings > 0 || bends > 0) return undefined
    const seeds = members.map(member => member.edge)
    const baseline = falseReadings(seeds, edge => access.points(edge))
    // Rewalk from the seeds in each geometry. Removing a run can split a
    // transitive component; adding one can join two formerly remote ones.
    const placed = (edge: Edge) => candidates.get(edge) ?? joins.get(edge)?.points ?? access.points(edge)
    const changed = [...seeds, ...joins.keys()]
    const beforeChanged = new Map(changed.map(edge => [edge, access.points(edge)]))
    const oldPoints = (edge: Edge) => beforeChanged.get(edge) ?? access.points(edge)
    const check = (): boolean => {
      // A joined end moves its route: that route may gain no contact either.
      for (const [edge, join] of joins) for (const other of routes?.neighbors(edge, oldPoints(edge)) ?? edges) {
        if (other === edge || access.edge(other).style === 'invisible' || oldPoints(other).length < 2 || related(edge, other)) continue
        if (inkContact(edge, join.points, other, placed(other)) > inkContact(edge, oldPoints(edge), other, placed(other))) return false
      }
      return falseReadings(seeds, placed) <= baseline
    }
    if (!(routes ? routes.trial(new Map(changed.map(edge => [edge, placed(edge)])), check) : check())) return undefined
    return joins
  }

  // --- Fan-out: group edges by shared source ---
  const fanOutGroups = new Map<string, Edge[]>()
  for (const edge of edges) {
    if (access.edge(edge).source === access.edge(edge).target) continue
    if (!fanOutGroups.has(access.edge(edge).source)) fanOutGroups.set(access.edge(edge).source, [])
    fanOutGroups.get(access.edge(edge).source)!.push(edge)
  }
  // A fan shares only part of a relationship. Repeated endpoint pairs need
  // their own lanes: rebuilding their complete paths would hide multiplicity.
  // Reuse the source buckets; a chain needs no per-source target map.
  const duplicateEdges = new Set<Edge>()
  for (const group of fanOutGroups.values()) {
    if (group.length < 2) continue
    const targets = new Map<string, Edge>()
    for (const edge of group) {
      const prior = targets.get(access.edge(edge).target)
      if (prior !== undefined) { duplicateEdges.add(prior); duplicateEdges.add(edge) }
      else targets.set(access.edge(edge).target, edge)
    }
  }

  // Fans whose hubs reach one set of nodes at their far ends, every crossed
  // reading a real edge painted alike (sharedInkMisleads), draw one bus: each
  // fan's trunk crosses the others' branches on purpose. The bus takes one
  // junction lane, halfway across the gap between its hubs' farthest face and
  // its far nodes' nearest, so its crossed runs coincide. Each fan's own lane,
  // halfway across its own gap, drew official flowchart.md#83's crossed
  // trunks 0.375px apart and mermaid#8636's 3.7px apart. Maps each hub of a
  // bus to the bus's edges.
  const buses = (fans: ReadonlyMap<string, readonly Edge[]>, hub: 'source' | 'target'): Map<string, readonly Edge[]> => {
    const far = hub === 'source' ? 'target' : 'source'
    const byFar = new Map<string, string[]>()
    for (const [id, fan] of fans) {
      const key = [...new Set(fan.map(edge => access.edge(edge)[far]))].sort().join('\n')
      byFar.set(key, [...byFar.get(key) ?? [], id])
    }
    const out = new Map<string, readonly Edge[]>()
    for (const hubs of byFar.values()) {
      if (hubs.length < 2) continue
      const bus = hubs.flatMap(id => fans.get(id)!)
      if (bus.some((a, i) => bus.some((b, j) => j > i && access.edge(a)[hub] !== access.edge(b)[hub] && sharedGeometryInkMisleads(a, b, edges, access.edge)))) continue
      for (const id of hubs) out.set(id, bus)
    }
    return out
  }

  // Only bundle edges going in the forward direction
  const fanOuts = new Map<string, Edge[]>()
  for (const [sourceId, group] of fanOutGroups) {
    if (group.length < 2) continue

    if (unshareable(group, 'start', duplicateEdges)) continue

    const source = nodeMap.get(sourceId)
    if (source === undefined) continue

    const forward = group.filter(e => {
      if (duplicateEdges.has(e)) return false
      const t = nodeMap.get(access.edge(e).target)
      if (t === undefined) return false
      if (isLR) return access.shape(t).x > access.shape(source).x + access.shape(source).width
      if (isRL) return access.shape(t).x + access.shape(t).width < access.shape(source).x
      if (isBT) return access.shape(t).y + access.shape(t).height < access.shape(source).y
      return access.shape(t).y > access.shape(source).y + access.shape(source).height // TD/TB
    })
    if (forward.length >= 2) fanOuts.set(sourceId, forward)
  }
  const fanOutBuses = buses(fanOuts, 'source')

  for (const [sourceId, forward] of fanOuts) {
    const source = nodeMap.get(sourceId)!
    const bus = fanOutBuses.get(sourceId)
    const hubs = bus ? [...new Set(bus.map(edge => nodeMap.get(access.edge(edge).source)!))] : [source]

    const srcCX = access.shape(source).x + access.shape(source).width / 2
    const srcCY = access.shape(source).y + access.shape(source).height / 2

    // Bundle contract: rebuild candidate paths, drop any member whose path
    // would pass through a node (it keeps its ELK route and the route-contract
    // pass certifies it), and re-derive the junction from the members that
    // remain — until the bundle is clear or too small to exist.
    let members = forward.map(e => ({ edge: e, node: nodeMap.get(access.edge(e).target)! }))
    while (members.length >= 2) {
      const candidates = new Map<Edge, Point[]>()
      const lane = bus ? bus.map(edge => ({ edge, node: nodeMap.get(access.edge(edge).target)! })) : members
      if (isHorizontal) {
        const exitX = isLR ? access.shape(source).x + access.shape(source).width : access.shape(source).x
        const exitY = srcCY

        const laneExitX = isLR ? Math.max(...hubs.map(s => access.shape(s).x + access.shape(s).width)) : Math.min(...hubs.map(s => access.shape(s).x))
        const nearestX = isLR
          ? Math.min(...lane.map(t => access.shape(t.node).x))
          : Math.max(...lane.map(t => access.shape(t.node).x + access.shape(t.node).width))
        let junctionX = hookedElbow(laneExitX, nearestX, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionX = adjustJunctionForGroups(junctionX, srcCX, srcCY, access, direction)

        for (const { edge, node: target } of members) {
          const entryX = isLR ? access.shape(target).x : access.shape(target).x + access.shape(target).width
          const entryY = memberLane(target, exitY, 'y')
          candidates.set(edge, [
            { x: exitX, y: exitY },
            { x: junctionX, y: exitY },
            { x: junctionX, y: entryY },
            { x: entryX, y: entryY },
          ])
        }
      } else {
        const exitX = srcCX
        const exitY = isBT ? access.shape(source).y : access.shape(source).y + access.shape(source).height

        const laneExitY = isBT ? Math.min(...hubs.map(s => access.shape(s).y)) : Math.max(...hubs.map(s => access.shape(s).y + access.shape(s).height))
        const nearestY = isBT
          ? Math.max(...lane.map(t => access.shape(t.node).y + access.shape(t.node).height))
          : Math.min(...lane.map(t => access.shape(t.node).y))
        let junctionY = hookedElbow(laneExitY, nearestY, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionY = adjustJunctionForGroups(junctionY, srcCX, srcCY, access, direction)

        for (const { edge, node: target } of members) {
          const entryX = memberLane(target, exitX, 'x')
          const entryY = isBT ? access.shape(target).y + access.shape(target).height : access.shape(target).y
          candidates.set(edge, [
            { x: exitX, y: exitY },
            { x: exitX, y: junctionY },
            { x: entryX, y: junctionY },
            { x: entryX, y: entryY },
          ])
        }
      }

      // A member that could run straight on its own keeps its route rather
      // than buy bends to join the trunk.
      const alone = straightOutside(members, isHorizontal ? srcCY : srcCX)
      if (alone !== undefined && bendCount(candidates.get(alone)!) > 0) { members = members.filter(member => member.edge !== alone); continue }
      const clear = admittedMembers(members, candidates)
      if (clear.length === members.length) {
        const joins = tradeJoins(members, candidates)
        if (!joins) break
        for (const { edge } of members) {
          access.setPoints(edge, candidates.get(edge)!)
        }
        for (const [edge, join] of joins) {
          access.setPoints(edge, join.points)
          access.setLabel(edge, join.labelPosition)
        }
        access.retain(members.map(member => member.edge), processed)
        break
      }
      members = clear
    }
  }

  // --- Fan-in: group edges by shared target (skip already-bundled edges) ---
  const fanInGroups = new Map<string, Edge[]>()
  for (const edge of edges) {
    if (processed.has(edge) || access.edge(edge).source === access.edge(edge).target) continue
    if (!fanInGroups.has(access.edge(edge).target)) fanInGroups.set(access.edge(edge).target, [])
    fanInGroups.get(access.edge(edge).target)!.push(edge)
  }

  const fanIns = new Map<string, Edge[]>()
  for (const [targetId, group] of fanInGroups) {
    if (group.length < 2) continue

    if (unshareable(group, 'end', duplicateEdges)) continue

    const target = nodeMap.get(targetId)
    if (target === undefined) continue

    const forward = group.filter(e => {
      if (duplicateEdges.has(e)) return false
      const s = nodeMap.get(access.edge(e).source)
      if (s === undefined) return false
      if (isLR) return access.shape(s).x + access.shape(s).width < access.shape(target).x
      if (isRL) return access.shape(s).x > access.shape(target).x + access.shape(target).width
      if (isBT) return access.shape(s).y > access.shape(target).y + access.shape(target).height
      return access.shape(s).y + access.shape(s).height < access.shape(target).y // TD/TB
    })
    if (forward.length >= 2) fanIns.set(targetId, forward)
  }
  const fanInBuses = buses(fanIns, 'target')

  for (const [targetId, forward] of fanIns) {
    const target = nodeMap.get(targetId)!
    const bus = fanInBuses.get(targetId)
    const hubs = bus ? [...new Set(bus.map(edge => nodeMap.get(access.edge(edge).target)!))] : [target]

    const tgtCX = access.shape(target).x + access.shape(target).width / 2
    const tgtCY = access.shape(target).y + access.shape(target).height / 2

    // Same bundle contract as fan-out: shrink the bundle until every rebuilt
    // path proves clear of other nodes.
    let members = forward.map(e => ({ edge: e, node: nodeMap.get(access.edge(e).source)! }))
    while (members.length >= 2) {
      const candidates = new Map<Edge, Point[]>()
      const lane = bus ? bus.map(edge => ({ edge, node: nodeMap.get(access.edge(edge).source)! })) : members
      if (isHorizontal) {
        const entryX = isLR ? access.shape(target).x : access.shape(target).x + access.shape(target).width
        const entryY = tgtCY

        const laneEntryX = isLR ? Math.min(...hubs.map(t => access.shape(t).x)) : Math.max(...hubs.map(t => access.shape(t).x + access.shape(t).width))
        const farthestX = isLR
          ? Math.max(...lane.map(s => access.shape(s.node).x + access.shape(s.node).width))
          : Math.min(...lane.map(s => access.shape(s.node).x))
        let junctionX = hookedElbow(farthestX, laneEntryX, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionX = adjustJunctionForGroups(junctionX, tgtCX, tgtCY, access, direction)

        for (const { edge, node: src } of members) {
          const exitX = isLR ? access.shape(src).x + access.shape(src).width : access.shape(src).x
          const exitY = memberLane(src, entryY, 'y')
          candidates.set(edge, [
            { x: exitX, y: exitY },
            { x: junctionX, y: exitY },
            { x: junctionX, y: entryY },
            { x: entryX, y: entryY },
          ])
        }
      } else {
        const entryX = tgtCX
        const entryY = isBT ? access.shape(target).y + access.shape(target).height : access.shape(target).y

        const laneEntryY = isBT ? Math.max(...hubs.map(t => access.shape(t).y + access.shape(t).height)) : Math.min(...hubs.map(t => access.shape(t).y))
        const farthestY = isBT
          ? Math.min(...lane.map(s => access.shape(s.node).y))
          : Math.max(...lane.map(s => access.shape(s.node).y + access.shape(s.node).height))
        let junctionY = hookedElbow(farthestY, laneEntryY, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionY = adjustJunctionForGroups(junctionY, tgtCX, tgtCY, access, direction)

        for (const { edge, node: src } of members) {
          const exitX = memberLane(src, entryX, 'x')
          const exitY = isBT ? access.shape(src).y : access.shape(src).y + access.shape(src).height
          candidates.set(edge, [
            { x: exitX, y: exitY },
            { x: exitX, y: junctionY },
            { x: entryX, y: junctionY },
            { x: entryX, y: entryY },
          ])
        }
      }

      // A member that could run straight on its own keeps its route rather
      // than buy bends to join the trunk.
      const alone = straightOutside(members, isHorizontal ? tgtCY : tgtCX)
      if (alone !== undefined && bendCount(candidates.get(alone)!) > 0) { members = members.filter(member => member.edge !== alone); continue }
      const clear = admittedMembers(members, candidates)
      if (clear.length === members.length) {
        const joins = tradeJoins(members, candidates)
        if (!joins) break
        for (const { edge } of members) {
          access.setPoints(edge, candidates.get(edge)!)
        }
        for (const [edge, join] of joins) {
          access.setPoints(edge, join.points)
          access.setLabel(edge, join.labelPosition)
        }
        access.retain(members.map(member => member.edge), processed)
        break
      }
      members = clear
    }
  }

  return processed
}
