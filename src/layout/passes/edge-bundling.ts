import { crossesHeaderBesideTitle } from '../../graph-group-header.ts'
import { rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import type { Direction, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import { shapeOutline } from '../../shape-outline.ts'
import { clipEdgeToShape } from '../../shape-clipping.ts'
import { nodePaintBounds, paintedStrokeExtent } from '../../scene/bounds.ts'
import { shape } from '../../scene/marks.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { createInkIndex } from '../../shared/ink-index.ts'
import { routeNeighborhood } from '../route-neighborhood.ts'
import { createLayoutRouteEdges, ownsLayoutRouteInputs, routeCandidateMarkerBlocker, routeMarkerPaintRegions } from '../route-marker-clearance.ts'
import { ARRIVAL_SLOT_PITCH, MIN_ARRIVAL_SLOT_PITCH, paintsAlike, terminalAssignment, type TerminalAssignment, type TerminalEnd } from '../terminal-assignment.ts'
import { retainConstructedBundleRoutes } from '../bundle-routes.ts'
import { opposingRoutePartners } from '../../shared/edge-overlaps.ts'
import { countPointPairCrossings } from '../../shared/edge-crossing-pair.ts'
import { bendCount, CLEARANCE, RECT_LIKE, terminalHookLength } from '../route-geometry.ts'
import { measurePairContact, ROUTE_CONTACT_RADIUS } from '../../shared/edge-crossings.ts'
import { hookedElbow } from './shared.ts'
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
function findGroupsContainingPoint(
  x: number, y: number,
  groups: PositionedGroup[]
): PositionedGroup[] {
  const result: PositionedGroup[] = []
  for (const g of groups) {
    if (x >= g.x && x <= g.x + g.width && y >= g.y && y <= g.y + g.height) {
      result.push(g)
      result.push(...findGroupsContainingPoint(x, y, g.children))
    }
  }
  return result
}

function numericWidth(authored: string | undefined, fallback: number): number | undefined {
  if (authored !== undefined && !/^\s*[+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(authored)) return undefined
  const n = authored === undefined ? fallback : Number.parseFloat(authored)
  return Number.isFinite(n) && n >= 0 ? Number(formatSvgNumber(n)) : undefined
}

function nodeSupport(node: PositionedNode, style: ResolvedRenderStyle): Rectangle | undefined {
  const border = numericWidth(node.inlineStyle?.['stroke-width'], style.nodeLineWidth)
  if (border === undefined) return undefined
  const outline = shapeOutline(node, { fill: '#000', stroke: '#000', strokeWidth: String(border) }, style.cornerRadius)
  return nodePaintBounds(shape({ id: node.id, role: 'node', geometry: outline.geometry, paint: outline.paint,
    ...(outline.childPaints ? { childPaints: outline.childPaints } : {}) }))
}

// A bundle never moves a box. Unknown paint anywhere vetoes the proposal.
// Allow for both boxes' serialization errors in overlap() below. Larger
// coordinates and overflows keep the full scan of retained supports.
function bundleObstacles(nodes: PositionedNode[], style: ResolvedRenderStyle) {
  const rows: { node: PositionedNode; box: Rectangle }[] = []
  const safe = (b: Rectangle) => Math.max(Math.abs(b.x), Math.abs(b.right), Math.abs(b.y), Math.abs(b.bottom)) <= 1e8
  for (const node of nodes) {
    const box = nodeSupport(node, style)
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
function bundlePathClear(
  edge: PositionedEdge,
  nodes: PositionedNode[],
  groups: readonly PositionedGroup[],
  style: ResolvedRenderStyle,
  obstacles?: ReturnType<typeof bundleObstacles>,
): boolean {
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
  const rows = obstacles?.([...shafts, ...markers.map(marker => marker.bounds!)])
  if (obstacles && !rows) return false
  for (let i = 0; i < (rows ?? nodes).length; i++) {
    const retained = rows?.[i]
    const node = retained ? retained.node : nodes[i]!
    const box = retained ? retained.box : nodeSupport(node, style)
    if (!box) return false
    if (node.id !== edge.source && node.id !== edge.target && shafts.some(shaft => overlap(shaft, box))) return false
    for (const marker of markers) {
      const owner = marker.position === 'start' ? edge.source : edge.target
      if (owner !== node.id && (!marker.bounds || overlap(marker.bounds, box))) return false
    }
  }
  const headerClear = (group: PositionedGroup): boolean => {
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
    return group.children.every(headerClear)
  }
  return groups.every(headerClear)
}

/**
 * If `junction` falls inside a group that doesn't contain the reference node,
 * move it just outside the outermost such group boundary.
 */
function adjustJunctionForGroups(
  junctionMain: number,  // the junction coordinate along the flow axis (Y for TD, X for LR)
  refX: number,          // reference node center X (for finding its groups)
  refY: number,          // reference node center Y
  groups: PositionedGroup[],
  direction: Direction
): number {
  const GAP = 12
  const isLR = direction === 'LR'
  const isRL = direction === 'RL'
  const isBT = direction === 'BT'
  const isHorizontal = isLR || isRL

  // Groups containing the reference node
  const refGroupIds = new Set(findGroupsContainingPoint(refX, refY, groups).map(g => g.id))

  // Check where the junction point would be along the trunk
  const probeX = isHorizontal ? junctionMain : refX
  const probeY = isHorizontal ? refY : junctionMain
  const junctionGroups = findGroupsContainingPoint(probeX, probeY, groups)

  // Find outermost group containing the junction but NOT the reference node
  const crossingGroup = junctionGroups.find(g => !refGroupIds.has(g.id))
  if (!crossingGroup) return junctionMain

  // Move junction just outside this group
  if (isLR) return crossingGroup.x - GAP
  if (isRL) return crossingGroup.x + crossingGroup.width + GAP
  if (isBT) return crossingGroup.y + crossingGroup.height + GAP
  return crossingGroup.y - GAP // TD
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
  const realEdge = (source: string, target: string, paint: PositionedEdge) => edges.some(edge => edge.source === source && edge.target === target
    && edge.style !== 'invisible' && paintsAlike(paint, edge)
    && edge.hasArrowStart === paint.hasArrowStart && edge.hasArrowEnd === paint.hasArrowEnd
    && (edge.startMarker ?? 'arrow') === (paint.startMarker ?? 'arrow') && (edge.endMarker ?? 'arrow') === (paint.endMarker ?? 'arrow'))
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
export function bundleEdgePaths(
  edges: PositionedEdge[],
  nodes: PositionedNode[],
  groups: PositionedGroup[],
  direction: Direction,
  style: ResolvedRenderStyle,
  terminals: TerminalAssignment = terminalAssignment(edges),
  chargeWork?: (operations: number) => void,
): Set<PositionedEdge> {
  const nodeMap = new Map(nodes.map(n => [n.id, n]))
  const processed = new Set<PositionedEdge>()
  const owned = ownsLayoutRouteInputs(edges, style)
  let stagedRoster: PositionedEdge[] | undefined
  let previous: ReadonlyMap<PositionedEdge, Point[]> | undefined
  let obstacles: ReturnType<typeof bundleObstacles> | undefined
  let routes: ReturnType<typeof routeNeighborhood> | undefined
  // A shared trunk also shares its endpoint glyph: every two members' shared
  // ends must be allowed to share one terminal. Repeated pairs are never members.
  const unshareable = (group: readonly PositionedEdge[], end: TerminalEnd, duplicates: ReadonlySet<PositionedEdge>): boolean => {
    const members = group.filter(edge => !duplicates.has(edge))
    return group.some(edge => edge.label) || members.some((a, i) => members.some((b, j) => j > i && !terminals.shares(a, b, end)))
  }
  // Whether shared ink misleads depends on the two edges' paint and the
  // roster's edges, never on routes, so one answer serves the whole pass.
  const misleading = new Map<PositionedEdge, Map<PositionedEdge, boolean>>()
  const misleads = (member: PositionedEdge, other: PositionedEdge): boolean => {
    let row = misleading.get(member)
    if (!row) misleading.set(member, row = new Map())
    let answer = row.get(other)
    if (answer === undefined) row.set(other, answer = sharedInkMisleads(member, other, edges))
    return answer
  }
  // The roster may be reordered from authored edge indices.
  const row = (edge: PositionedEdge) => routes?.ordinal(edge) ?? edges.indexOf(edge)
  const admittedMembers = <T extends { edge: PositionedEdge }>(members: T[], candidates: Map<PositionedEdge, Point[]>): T[] => {
    for (const [edge, points] of candidates) {
      const source = nodeMap.get(edge.source)!, target = nodeMap.get(edge.target)!
      candidates.set(edge, clipEdgeToShape(clipEdgeToShape(points, source, true), target, false))
    }
    // Both indexes live for this pass alone. Build neither for a chain.
    if (owned) {
      routes ??= routeNeighborhood(edges, undefined, true)
      obstacles ??= bundleObstacles(nodes, style)
    }
    // Ink shared in opposite directions reads as a bus: each route seems to
    // reach the other's target. A trunk may run back along another edge only
    // where both readings are real edges painted alike (misleads), never
    // along e.g. the reverse route leaving the same port.
    const opposingAdded = (member: PositionedEdge, candidate: PositionedEdge): boolean => {
      const others = (routes?.neighbors(member, candidate.points) ?? edges).filter(edge => edge !== member)
      const before = new Set(opposingRoutePartners(member, others))
      return opposingRoutePartners(candidate, others).some(other => !before.has(other) && misleads(member, other))
    }
    // Only this helper reads the private roster. Restore the last proposal
    // before staging the next, so all peers see committed joins and none see
    // rejected routes. On exit or throw the roster is simply discarded.
    // Refill directly when that writes no more rows, or on borrowed input.
    const staged: PositionedEdge[] = owned ? stagedRoster ??= createLayoutRouteEdges(style) : []
    if (previous && previous.size + candidates.size < edges.length) {
      for (const edge of previous.keys()) staged[row(edge)] = edge
      for (const [edge, points] of candidates) staged[row(edge)] = { ...edge, points }
    } else {
      staged.length = 0
      for (const edge of edges) staged.push(candidates.has(edge) ? { ...edge, points: candidates.get(edge)! } : edge)
    }
    if (owned) previous = candidates
    return members.filter(member => {
      const points = candidates.get(member.edge)!
      const candidate = staged[row(member.edge)]!
      return bundlePathClear(candidate, nodes, groups, style, obstacles)
        && !routeCandidateMarkerBlocker(member.edge, points, staged, style, candidate)
        && !opposingAdded(member.edge, candidate)
    })
  }

  const isLR = direction === 'LR'
  const isRL = direction === 'RL'
  const isBT = direction === 'BT'
  const isHorizontal = isLR || isRL
  const memberHook = (members: ReadonlyArray<{ edge: PositionedEdge }>, end: 'start' | 'end'): number =>
    Math.max(...members.map(({ edge }) => terminalHookLength(style, edge, end)))

  // Lanes a member's own end may take across the flow: anywhere on a flat
  // face, else only its centre port.
  const across = isHorizontal ? 'y' : 'x'
  const lanes = (node: PositionedNode): [number, number] => {
    const start = node[across], size = across === 'x' ? node.width : node.height
    return RECT_LIKE.has(node.shape) && size > 2 * MEMBER_FACE_MARGIN ? [start + MEMBER_FACE_MARGIN, start + size - MEMBER_FACE_MARGIN] : [start + size / 2, start + size / 2]
  }
  /** The hub's lane when the member's own face can take it, so a member
   * aligned with the hub joins the trunk straight; else the member's centre. */
  const memberLane = (node: PositionedNode, hubLane: number, axis: 'x' | 'y'): number => {
    const [lo, hi] = lanes(node)
    return hubLane >= lo && hubLane <= hi ? hubLane : node[axis] + (axis === 'x' ? node.width : node.height) / 2
  }
  /** The outermost member, when its two ends share a lane across the flow
   * that lies beyond the hub's port on its own side: it can run straight on
   * its own, clear of the trunk and of every other branch. */
  const straightOutside = (members: ReadonlyArray<{ edge: PositionedEdge; node: PositionedNode }>, hubLane: number): PositionedEdge | undefined => {
    const centre = (node: PositionedNode) => node[across] + (across === 'x' ? node.width : node.height) / 2
    const ordered = [...members].sort((a, b) => centre(a.node) - centre(b.node))
    for (const [member, side] of [[ordered[0]!, -1], [ordered.at(-1)!, 1]] as const) {
      const source = nodeMap.get(member.edge.source), target = nodeMap.get(member.edge.target)
      if (!source || !target) continue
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
  type Join = { points: Point[]; labelPosition: PositionedEdge['labelPosition'] }
  const onBox = (point: Point, node: PositionedNode | undefined) => !!node && point.x >= node.x - 1 && point.x <= node.x + node.width + 1
    && point.y >= node.y - 1 && point.y <= node.y + node.height + 1
  const attached = (edge: PositionedEdge) => onBox(edge.points[0]!, nodeMap.get(edge.source)) && onBox(edge.points.at(-1)!, nodeMap.get(edge.target))
  const endsOf = (edge: PositionedEdge, points: readonly Point[]) => [[edge.source, points[0]!, 'start'], [edge.target, points.at(-1)!, 'end']] as const
  const stageJoin = (other: PositionedEdge, node: string, at: Point, end: TerminalEnd, joins: Map<PositionedEdge, Join>): boolean => {
    const staged = joins.get(other)
    if (staged) {
      const tip = end === 'end' ? staged.points.at(-1)! : staged.points[0]!
      return Math.hypot(tip.x - at.x, tip.y - at.y) <= 1e-6
    }
    const host = nodeMap.get(node)
    if (!host) return false
    const copy = { ...other }
    const joined = joinTerminal(copy, host, at, end)
    if (joined) joins.set(other, { points: copy.points, labelPosition: copy.labelPosition })
    return joined
  }
  const related = (a: PositionedEdge, b: PositionedEdge) => [a.source, a.target].some(node => node === b.source || node === b.target)
  /** Contact between the ink of two unrelated routes; a shared run is worse
   * than a touch. */
  const inkContact = (a: PositionedEdge, aPoints: readonly Point[], b: PositionedEdge, bPoints: readonly Point[]): number => {
    if (!runsWithin(aPoints, bPoints, ROUTE_CONTACT_RADIUS + 1) || !misleads(a, b)) return 0
    return measurePairContact(aPoints, bPoints)
  }
  const contact = (member: PositionedEdge, points: readonly Point[], other: PositionedEdge, joins?: Map<PositionedEdge, Join>): number => {
    const memberEnds = endsOf(member, points), otherEnds = endsOf(other, other.points)
    if (!related(member, other)) return inkContact(member, points, other, other.points)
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
  const falseReadings = (seeds: readonly PositionedEdge[], placed: (edge: PositionedEdge) => readonly Point[]): number => {
    const live = (edge: PositionedEdge) => edge.style !== 'invisible' && placed(edge).length >= 2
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
    const seen = new Set<PositionedEdge>()
    let missing = 0
    for (const seed of seeds) {
      if (seen.has(seed) || !live(seed)) continue
      const network = [seed]
      seen.add(seed)
      for (let k = 0; k < network.length; k++) for (const other of routes?.neighbors(network[k]!) ?? edges) {
        if (!seen.has(other) && live(other) && meet(placed(network[k]!), placed(other))) { seen.add(other); network.push(other) }
      }
      const sources = new Set(network.map(edge => edge.source)), targets = new Set(network.map(edge => edge.target))
      for (const source of sources) for (const target of targets) {
        if (source !== target && !(routes?.incident(source) ?? edges).some(edge => edge.source === source && edge.target === target && live(edge))) missing++
      }
    }
    return missing
  }
  /** The joins a bundle's trade needs, or undefined when it worsens the drawing. */
  const tradeJoins = (members: ReadonlyArray<{ edge: PositionedEdge }>, candidates: ReadonlyMap<PositionedEdge, Point[]>): Map<PositionedEdge, Join> | undefined => {
    const own = new Set(members.map(member => member.edge))
    const joins = new Map<PositionedEdge, Join>()
    let crossings = 0, bends = 0
    for (const { edge } of members) {
      const after = candidates.get(edge)!
      if (attached(edge)) bends += bendCount(after) - bendCount(edge.points)
      for (const other of routes?.neighbors(edge, after, true) ?? edges) {
        if (own.has(other) || other.style === 'invisible' || other.points.length < 2) continue
        if (!runsWithin(after, other.points, MIN_ARRIVAL_SLOT_PITCH + 1) && !runsWithin(edge.points, other.points, MIN_ARRIVAL_SLOT_PITCH + 1)) continue
        chargeWork?.(1)
        crossings += countPointPairCrossings(after, other.points) - countPointPairCrossings(edge.points, other.points)
        if (contact(edge, after, other, joins) > contact(edge, edge.points, other) + 1e-6) return undefined
      }
    }
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      crossings -= countPointPairCrossings(members[i]!.edge.points, members[j]!.edge.points)
    }
    if (crossings > 0 || bends > 0) return undefined
    const seeds = members.map(member => member.edge)
    const baseline = falseReadings(seeds, edge => edge.points)
    // Rewalk from the seeds in each geometry. Removing a run can split a
    // transitive component; adding one can join two formerly remote ones.
    const placed = (edge: PositionedEdge) => candidates.get(edge) ?? joins.get(edge)?.points ?? edge.points
    const changed = [...seeds, ...joins.keys()]
    let accepted = false
    try {
      if (routes) for (const edge of changed) routes.replace(edge, placed(edge))
      // A joined end moves its route: that route may gain no contact either.
      for (const [edge, join] of joins) for (const other of routes?.neighbors(edge, edge.points) ?? edges) {
        if (other === edge || other.style === 'invisible' || other.points.length < 2 || related(edge, other)) continue
        if (inkContact(edge, join.points, other, placed(other)) > inkContact(edge, edge.points, other, placed(other))) return undefined
      }
      if (falseReadings(seeds, placed) > baseline) return undefined
      accepted = true
      return joins
    } finally {
      if (routes && !accepted) for (const edge of changed) routes.replace(edge, edge.points)
    }
  }

  // --- Fan-out: group edges by shared source ---
  const fanOutGroups = new Map<string, PositionedEdge[]>()
  for (const edge of edges) {
    if (edge.source === edge.target) continue
    if (!fanOutGroups.has(edge.source)) fanOutGroups.set(edge.source, [])
    fanOutGroups.get(edge.source)!.push(edge)
  }
  // A fan shares only part of a relationship. Repeated endpoint pairs need
  // their own lanes: rebuilding their complete paths would hide multiplicity.
  // Reuse the source buckets; a chain needs no per-source target map.
  const duplicateEdges = new Set<PositionedEdge>()
  for (const group of fanOutGroups.values()) {
    if (group.length < 2) continue
    const targets = new Map<string, PositionedEdge>()
    for (const edge of group) {
      const prior = targets.get(edge.target)
      if (prior) { duplicateEdges.add(prior); duplicateEdges.add(edge) }
      else targets.set(edge.target, edge)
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
  const buses = (fans: ReadonlyMap<string, readonly PositionedEdge[]>, hub: 'source' | 'target'): Map<string, readonly PositionedEdge[]> => {
    const far = hub === 'source' ? 'target' : 'source'
    const byFar = new Map<string, string[]>()
    for (const [id, fan] of fans) {
      const key = [...new Set(fan.map(edge => edge[far]))].sort().join('\n')
      byFar.set(key, [...byFar.get(key) ?? [], id])
    }
    const out = new Map<string, readonly PositionedEdge[]>()
    for (const hubs of byFar.values()) {
      if (hubs.length < 2) continue
      const bus = hubs.flatMap(id => fans.get(id)!)
      if (bus.some((a, i) => bus.some((b, j) => j > i && a[hub] !== b[hub] && sharedInkMisleads(a, b, edges)))) continue
      for (const id of hubs) out.set(id, bus)
    }
    return out
  }

  // Only bundle edges going in the forward direction
  const fanOuts = new Map<string, PositionedEdge[]>()
  for (const [sourceId, group] of fanOutGroups) {
    if (group.length < 2) continue

    if (unshareable(group, 'start', duplicateEdges)) continue

    const source = nodeMap.get(sourceId)
    if (!source) continue

    const forward = group.filter(e => {
      if (duplicateEdges.has(e)) return false
      const t = nodeMap.get(e.target)
      if (!t) return false
      if (isLR) return t.x > source.x + source.width
      if (isRL) return t.x + t.width < source.x
      if (isBT) return t.y + t.height < source.y
      return t.y > source.y + source.height // TD/TB
    })
    if (forward.length >= 2) fanOuts.set(sourceId, forward)
  }
  const fanOutBuses = buses(fanOuts, 'source')

  for (const [sourceId, forward] of fanOuts) {
    const source = nodeMap.get(sourceId)!
    const bus = fanOutBuses.get(sourceId)
    const hubs = bus ? [...new Set(bus.map(edge => nodeMap.get(edge.source)!))] : [source]

    const srcCX = source.x + source.width / 2
    const srcCY = source.y + source.height / 2

    // Bundle contract: rebuild candidate paths, drop any member whose path
    // would pass through a node (it keeps its ELK route and the route-contract
    // pass certifies it), and re-derive the junction from the members that
    // remain — until the bundle is clear or too small to exist.
    let members = forward.map(e => ({ edge: e, node: nodeMap.get(e.target)! }))
    while (members.length >= 2) {
      const candidates = new Map<PositionedEdge, Point[]>()
      const lane = bus ? bus.map(edge => ({ edge, node: nodeMap.get(edge.target)! })) : members
      if (isHorizontal) {
        const exitX = isLR ? source.x + source.width : source.x
        const exitY = srcCY

        const laneExitX = isLR ? Math.max(...hubs.map(s => s.x + s.width)) : Math.min(...hubs.map(s => s.x))
        const nearestX = isLR
          ? Math.min(...lane.map(t => t.node.x))
          : Math.max(...lane.map(t => t.node.x + t.node.width))
        let junctionX = hookedElbow(laneExitX, nearestX, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionX = adjustJunctionForGroups(junctionX, srcCX, srcCY, groups, direction)

        for (const { edge, node: target } of members) {
          const entryX = isLR ? target.x : target.x + target.width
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
        const exitY = isBT ? source.y : source.y + source.height

        const laneExitY = isBT ? Math.min(...hubs.map(s => s.y)) : Math.max(...hubs.map(s => s.y + s.height))
        const nearestY = isBT
          ? Math.max(...lane.map(t => t.node.y + t.node.height))
          : Math.min(...lane.map(t => t.node.y))
        let junctionY = hookedElbow(laneExitY, nearestY, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionY = adjustJunctionForGroups(junctionY, srcCX, srcCY, groups, direction)

        for (const { edge, node: target } of members) {
          const entryX = memberLane(target, exitX, 'x')
          const entryY = isBT ? target.y + target.height : target.y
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
      if (alone && bendCount(candidates.get(alone)!) > 0) { members = members.filter(member => member.edge !== alone); continue }
      const clear = admittedMembers(members, candidates)
      if (clear.length === members.length) {
        const joins = tradeJoins(members, candidates)
        if (!joins) break
        for (const { edge } of members) {
          edge.points = candidates.get(edge)!
        }
        for (const [edge, join] of joins) {
          edge.points = join.points
          edge.labelPosition = join.labelPosition
        }
        retainConstructedBundleRoutes(members.map(member => member.edge), processed)
        break
      }
      members = clear
    }
  }

  // --- Fan-in: group edges by shared target (skip already-bundled edges) ---
  const fanInGroups = new Map<string, PositionedEdge[]>()
  for (const edge of edges) {
    if (processed.has(edge) || edge.source === edge.target) continue
    if (!fanInGroups.has(edge.target)) fanInGroups.set(edge.target, [])
    fanInGroups.get(edge.target)!.push(edge)
  }

  const fanIns = new Map<string, PositionedEdge[]>()
  for (const [targetId, group] of fanInGroups) {
    if (group.length < 2) continue

    if (unshareable(group, 'end', duplicateEdges)) continue

    const target = nodeMap.get(targetId)
    if (!target) continue

    const forward = group.filter(e => {
      if (duplicateEdges.has(e)) return false
      const s = nodeMap.get(e.source)
      if (!s) return false
      if (isLR) return s.x + s.width < target.x
      if (isRL) return s.x > target.x + target.width
      if (isBT) return s.y > target.y + target.height
      return s.y + s.height < target.y // TD/TB
    })
    if (forward.length >= 2) fanIns.set(targetId, forward)
  }
  const fanInBuses = buses(fanIns, 'target')

  for (const [targetId, forward] of fanIns) {
    const target = nodeMap.get(targetId)!
    const bus = fanInBuses.get(targetId)
    const hubs = bus ? [...new Set(bus.map(edge => nodeMap.get(edge.target)!))] : [target]

    const tgtCX = target.x + target.width / 2
    const tgtCY = target.y + target.height / 2

    // Same bundle contract as fan-out: shrink the bundle until every rebuilt
    // path proves clear of other nodes.
    let members = forward.map(e => ({ edge: e, node: nodeMap.get(e.source)! }))
    while (members.length >= 2) {
      const candidates = new Map<PositionedEdge, Point[]>()
      const lane = bus ? bus.map(edge => ({ edge, node: nodeMap.get(edge.source)! })) : members
      if (isHorizontal) {
        const entryX = isLR ? target.x : target.x + target.width
        const entryY = tgtCY

        const laneEntryX = isLR ? Math.min(...hubs.map(t => t.x)) : Math.max(...hubs.map(t => t.x + t.width))
        const farthestX = isLR
          ? Math.max(...lane.map(s => s.node.x + s.node.width))
          : Math.min(...lane.map(s => s.node.x))
        let junctionX = hookedElbow(farthestX, laneEntryX, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionX = adjustJunctionForGroups(junctionX, tgtCX, tgtCY, groups, direction)

        for (const { edge, node: src } of members) {
          const exitX = isLR ? src.x + src.width : src.x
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
        const entryY = isBT ? target.y + target.height : target.y

        const laneEntryY = isBT ? Math.max(...hubs.map(t => t.y + t.height)) : Math.min(...hubs.map(t => t.y))
        const farthestY = isBT
          ? Math.min(...lane.map(s => s.node.y))
          : Math.max(...lane.map(s => s.node.y + s.node.height))
        let junctionY = hookedElbow(farthestY, laneEntryY, memberHook(lane, 'start'), memberHook(lane, 'end'))
        junctionY = adjustJunctionForGroups(junctionY, tgtCX, tgtCY, groups, direction)

        for (const { edge, node: src } of members) {
          const exitX = memberLane(src, entryX, 'x')
          const exitY = isBT ? src.y : src.y + src.height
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
      if (alone && bendCount(candidates.get(alone)!) > 0) { members = members.filter(member => member.edge !== alone); continue }
      const clear = admittedMembers(members, candidates)
      if (clear.length === members.length) {
        const joins = tradeJoins(members, candidates)
        if (!joins) break
        for (const { edge } of members) {
          edge.points = candidates.get(edge)!
        }
        for (const [edge, join] of joins) {
          edge.points = join.points
          edge.labelPosition = join.labelPosition
        }
        retainConstructedBundleRoutes(members.map(member => member.edge), processed)
        break
      }
      members = clear
    }
  }

  return processed
}
