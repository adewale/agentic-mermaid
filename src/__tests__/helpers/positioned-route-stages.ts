// Basalt's route stages (src/basalt/graph/route/*.ts) call shared geometry
// controllers through their slab access. These adapters call the same
// controllers, wired the way those stages wire them, over a plain positioned
// graph, so a rule can be tested on hand-built geometry. They omit the
// stages' metric budgets, which `keepingRoutes` enforces on the slab, and the
// port-lane stage's State-note room and ELK port pitches (none here).
import { alignLayerGeometry } from '../../layout/passes/layer-alignment.ts'
import { bundleGeometry, bundleShapeSupport, type BundleNeighborhood } from '../../layout/passes/edge-bundling.ts'
import { applyParallelDuplicateGeometry, applySymmetricParallelGeometry, labelTouchesGeometryRoutes, parallelCrossingBudgetAccepts, type ParallelLaneProposal } from '../../layout/passes/parallel-lanes.ts'
import { admitPortLaneGeometry, alignPortLaneGeometry, portLaneGeometryInkClear, portLaneRouteChanged, withinPortLaneGeometryBudget } from '../../layout/passes/port-lanes.ts'
import { portLaneJournal, type PortLaneRead } from '../../layout/passes/port-access.ts'
import { joinedTerminalGeometry, seatMeetingGeometry } from '../../layout/passes/arrival-slots.ts'
import { endpointRepairMoves, offOutlineRoute, repairInwardApproachGeometry } from '../../layout/passes/obstacle-routing.ts'
import { routeClearOfNodes } from '../../layout/passes/shared.ts'
import { bindLayoutRouteEligibility, geometryCandidateMarkerBlocker, geometryMarkerPeers, ownsLayoutRouteInputs, type GeometryMarkerRetention } from '../../layout/route-marker-clearance.ts'
import { measureLabelConflicts, measureLabelGeometryConflicts } from '../../layout/label-conflicts.ts'
import { assignTerminalRoster, MIN_ARRIVAL_SLOT_PITCH, terminalAssignment, type TerminalAssignment } from '../../layout/terminal-assignment.ts'
import { CLEARANCE, invalidEndpointApproaches, steepArrivals, terminalHookLength, type LabelMetricsStyle } from '../../layout/route-geometry.ts'
import { seatCaption, seatCaptionGeometry } from '../../layout/label-seat.ts'
import { runsAlongOwnBorder } from '../../layout/own-border-runs.ts'
import { calculatePathMidpoint } from '../../layout/geometry.ts'
import { countEdgeCrossings, countParallelRouteOverlaps } from '../../layout-rubric.ts'
import { graphEdgeMarkerPaintRegions } from '../../graph-connectors.ts'
import { labelRectangle } from '../../shared/edge-label-geometry.ts'
import { ROUTE_CONTACT_RADIUS } from '../../shared/edge-crossings.ts'
import { recertifyReroutedEdge } from '../../route-finishing.ts'
import { resolveRenderStyle, type ResolvedRenderStyle } from '../../styles.ts'
import type { Direction, MermaidGraph, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { retainConstructedBundleRoutes } from './positioned-route-access.ts'

/** An edge roster that layout extraction owns, as Basalt's slab rosters are:
 * inside `withRouteMarkerCache`, its marker reads may be reused. */
export function createLayoutRouteEdges(style: LabelMetricsStyle): PositionedEdge[] {
  const edges: PositionedEdge[] = []
  bindLayoutRouteEligibility(edges, style)
  return edges
}

const touches = (box: { x: number; y: number; width: number; height: number }, x: number, y: number, right: number, bottom: number): boolean =>
  box.x <= right && box.x + box.width >= x && box.y <= bottom && box.y + box.height >= y

/** The positioned counterpart of Basalt's `createRouteAccess`: journaled
 * writes, crossing counts and broad-phase node/route lookups. */
function positionedStageAccess(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: LabelMetricsStyle) {
  const index = new Map(edges.map((edge, at) => [edge, at]))
  const indices = (involved?: ReadonlySet<PositionedEdge | number>) => involved && new Set([...involved].map(edge => typeof edge === 'number' ? edge : index.get(edge)!))
  return portLaneJournal<PositionedNode, PositionedEdge, PositionedGroup>({
    nodes, edges, groups, id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    group: group => group, children: group => group.children, ownsInputs: () => ownsLayoutRouteInputs(edges, style),
    crossings: involved => countEdgeCrossings(edges, indices(involved as ReadonlySet<PositionedEdge | number> | undefined)),
    nearNodes: (x, y, right, bottom) => nodes.filter(node => touches(node, Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom))),
    nearEdges: (x, y, right, bottom) => edges.filter(edge => edge.points.length > 0 && touches({
      x: Math.min(...edge.points.map(point => point.x)), y: Math.min(...edge.points.map(point => point.y)),
      width: Math.max(...edge.points.map(point => point.x)) - Math.min(...edge.points.map(point => point.x)),
      height: Math.max(...edge.points.map(point => point.y)) - Math.min(...edge.points.map(point => point.y)),
    }, Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom))),
    setAxis(node, axis, value) { node[axis] = value }, setPoints(edge, points) { edge.points = points as Point[] }, setLabel(edge, label) { edge.labelPosition = label },
  })
}

function flatten(groups: readonly PositionedGroup[]): PositionedGroup[] {
  return groups.flatMap(group => [group, ...flatten(group.children)])
}

/** Stage 2 (`alignRouteLayers`): snap staggered layers. */
export function alignLayerNodes(nodes: PositionedNode[], edges: PositionedEdge[], direction: Direction, groups: PositionedGroup[] = []): void {
  if (nodes.length === 0) return
  alignLayerGeometry<PositionedNode, PositionedEdge>({
    nodes, edges, id: node => node.id, box: node => node,
    shape: (node, box) => box ? { ...node, ...box } : node,
    edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    setAxis: (node, axis, value) => { node[axis] = value }, setPoints: (edge, points) => { edge.points = [...points] },
    frames: () => flatten(groups),
  }, direction)
}

/** Stage 4 (`alignRoutePorts`): slide a node onto its straight edge's port
 * lane, seat meeting arrivals and admit the whole proposal or none of it. */
export function alignPortLanes(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], direction: Direction, style: ResolvedRenderStyle): void {
  const access = positionedStageAccess(nodes, edges, groups, style)
  if (!withinPortLaneGeometryBudget(access)) return
  const transaction = access.begin(), terminals = assignTerminalRoster(edges, edge => edge)
  const nodeById = new Map(nodes.map(node => [node.id, node]))
  let open = true
  try {
    alignPortLaneGeometry(access, direction, style, terminals)
    seatMeetingGeometry({ ...access, label: edge => ({ labelPosition: edge.labelPosition, labelBlock: edge.labelBlock }), checkpoint: () => { const frame = access.begin(); return () => frame.rollback() } },
      edges.filter(edge => portLaneRouteChanged(access, transaction.before, edge)), terminals)
    const accepted = admitPortLaneGeometry(access, transaction.before, style, terminals, [], new Map(), changed => {
      for (const edge of changed) {
        const source = nodeById.get(edge.source), target = nodeById.get(edge.target)
        if (edge.source === edge.target || !source || !target) continue
        const next = offOutlineRoute(source, target, edge.points, direction, edge, style, values => routeClearOfNodes(values, nodes, new Set([edge.source, edge.target])))
        if (!next) continue
        access.setPoints(edge, next)
        seatCaptionGeometry(access, edge, style)
      }
    })
    if (!accepted) { transaction.rollback(); open = false; return }
    transaction.commit(); open = false
  } finally { if (open) transaction.rollback() }
}

/** Stage 7 (`bundleRoutePaths`): fan and bus trunks. Returns the edges whose
 * routes it constructed. */
export function bundleEdgePaths(edges: PositionedEdge[], nodes: PositionedNode[], groups: PositionedGroup[], direction: Direction, style: ResolvedRenderStyle): Set<PositionedEdge> {
  const access = positionedStageAccess(nodes, edges, groups, style), terminals = assignTerminalRoster(edges, edge => edge)
  const padding = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS, MIN_ARRIVAL_SLOT_PITCH) + 1
  const incident = (id: string) => edges.filter(edge => edge.source === id || edge.target === id)
  const neighborhood = (): BundleNeighborhood<PositionedEdge> => ({
    incident,
    neighbors(edge, alternative, withEnds = false) {
      const hits = new Set<PositionedEdge>()
      for (const route of [edge.points, ...(alternative ? [alternative] : [])]) {
        if (!route.length) return edges
        for (const other of access.nearEdges!(Math.min(...route.map(point => point.x)) - padding, Math.min(...route.map(point => point.y)) - padding, Math.max(...route.map(point => point.x)) + padding, Math.max(...route.map(point => point.y)) + padding)) hits.add(other)
      }
      if (withEnds) { for (const other of incident(edge.source)) hits.add(other); for (const other of incident(edge.target)) hits.add(other) }
      return edges.filter(other => hits.has(other))
    },
    trial(changes, check) {
      const frame = access.begin()
      try { for (const [edge, route] of changes) access.setPoints(edge, route); return check() }
      finally { frame.rollback() }
    },
  })
  const markerViews: GeometryMarkerRetention<PositionedEdge> = { entries: [] }
  return bundleGeometry({ ...access,
    support: node => bundleShapeSupport(node, style),
    stageMarkers(candidates) {
      const staged = geometryMarkerPeers(edges, edge => ({ ...edge, points: candidates.get(edge) ?? edge.points }), style, access.ownsInputs, terminals, markerViews)
      return edge => !geometryCandidateMarkerBlocker(edge, edge, candidates.get(edge)!, staged, style)
    },
    neighborhood,
    join: (edge, node, tip, end) => joinedTerminalGeometry(edge.points, edge, node, tip, end),
    retain(members, processed) { retainConstructedBundleRoutes(members, processed) },
  }, direction, style, terminals)
}

const clearRoute = (nodes: readonly PositionedNode[]) => (points: readonly Point[], exclude: ReadonlySet<string>) => routeClearOfNodes(points, nodes, exclude)
const draftLabelPeers = (member: ParallelLaneProposal<PositionedEdge>, proposed: ParallelLaneProposal<PositionedEdge>[], neighbors: readonly PositionedEdge[]) => {
  const routes = [...neighbors.map(edge => edge.points), ...proposed.filter(other => other !== member).map(other => other.points)]
  return (box: Parameters<typeof labelTouchesGeometryRoutes>[1]) => labelTouchesGeometryRoutes(member.points, box, routes, points => points)
}
const publishLanes = (access: ReturnType<typeof positionedStageAccess>, bundled: Set<PositionedEdge>) => (proposed: ParallelLaneProposal<PositionedEdge>[], preSeparated?: Set<PositionedEdge>) => {
  for (const value of proposed) { access.setPoints(value.edge, value.points); access.setLabel(value.edge, value.label); value.edge.routeCertificate = undefined; preSeparated?.add(value.edge) }
  retainConstructedBundleRoutes(proposed.map(value => value.edge), bundled)
}
const markerBlocked = (access: ReturnType<typeof positionedStageAccess>, edges: readonly PositionedEdge[], before: PortLaneRead<PositionedNode, PositionedEdge, PositionedGroup>, involved: ReadonlySet<PositionedEdge>, style: LabelMetricsStyle, terminals: TerminalAssignment<PositionedEdge>): boolean => {
  const staged = [...edges]
  const markers = geometryMarkerPeers(staged, edge => ({ ...edge, points: access.points(edge) }), style, () => ownsLayoutRouteInputs(staged, style), terminals)
  for (const edge of involved) if (geometryCandidateMarkerBlocker(edge, { ...before.edge(edge), points: before.points(edge) }, access.points(edge), markers, style)) return true
  return false
}

/** Stage 10 (`routeParallelLanes`, general lanes): symmetric lanes for a
 * labelled parallel pair. */
export function applySymmetricParallelEdgeLanes(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, bundled: Set<PositionedEdge>, style: ResolvedRenderStyle): void {
  const access = positionedStageAccess(nodes, edges, groups, style), terminals = assignTerminalRoster(edges, edge => edge)
  applySymmetricParallelGeometry({ ...access, draftLabelPeers, clearRoute: clearRoute(nodes),
    admit(proposed) {
      const involved = new Set(proposed.map(value => value.edge)), oldCrossings = access.crossings!(involved as never)
      const frame = access.begin()
      try {
        for (const value of proposed) access.setPoints(value.edge, value.points)
        if (markerBlocked(access, edges, frame.before, involved, style, terminals)) return 'marker-blocked'
        return parallelCrossingBudgetAccepts(access.crossings!(involved as never) - oldCrossings)
      } finally { frame.rollback() }
    },
    publish: publishLanes(access, bundled),
  }, graph, style)
}

/** Stage 11 (`routeDuplicateLanes`): separate collapsed duplicate routes. */
export function applyParallelDuplicateLanes(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, bundled: Set<PositionedEdge>, style: ResolvedRenderStyle): void {
  const access = positionedStageAccess(nodes, edges, groups, style), terminals = assignTerminalRoster(edges, edge => edge)
  const index = new Map(edges.map((edge, at) => [edge, at]))
  const overlaps = (involved: ReadonlySet<PositionedEdge>) => countParallelRouteOverlaps(edges, new Set([...involved].map(edge => index.get(edge)!)))
  const labelAdmission = (proposed: ParallelLaneProposal<PositionedEdge>[], labelStyle: ResolvedRenderStyle, original?: PortLaneRead<PositionedNode, PositionedEdge, PositionedGroup>) => {
    const frame = access.begin(), involved = new Set(proposed.map(value => index.get(value.edge)!))
    try {
      for (const value of proposed) { access.setPoints(value.edge, value.points); access.setLabel(value.edge, value.label) }
      return measureLabelGeometryConflicts({ ...access, groups: [] }, labelStyle, involved).total
        <= measureLabelGeometryConflicts({ ...(original ?? frame.before), groups: [] }, labelStyle, involved).total
    } finally { frame.rollback() }
  }
  applyParallelDuplicateGeometry({ ...access, clearRoute: clearRoute(nodes), draftLabelPeers,
    markerBoxes(proposed, outside) {
      const routes = [...outside, ...proposed.map(value => ({ ...value.edge, points: value.points }))]
      return routes.flatMap(edge => graphEdgeMarkerPaintRegions(edge, style)).flatMap(marker => marker.bounds ? [{ x: marker.bounds.x, y: marker.bounds.y, width: marker.bounds.right - marker.bounds.x, height: marker.bounds.bottom - marker.bounds.y }] : [])
    },
    labelLabelConflicts: rows => measureLabelConflicts({ nodes: [], edges: [...rows] }, style).labelLabel,
    admit(proposed, options) {
      const involved = new Set(proposed.map(value => value.edge)), oldCrossings = access.crossings!(involved as never), oldOverlaps = overlaps(involved)
      const frame = access.begin()
      try {
        for (const value of proposed) access.setPoints(value.edge, value.points)
        if (markerBlocked(access, edges, frame.before, involved, style, terminals)) return 'marker-blocked'
        if (options?.labelClearance && !labelAdmission(proposed, options.labelClearance, frame.before)) return false
        return parallelCrossingBudgetAccepts(access.crossings!(involved as never) - oldCrossings, oldOverlaps - overlaps(involved))
      } finally { frame.rollback() }
    },
    withinBudget: () => withinPortLaneGeometryBudget(access),
    inkClear(proposed, budget) {
      const frame = access.begin()
      try { for (const value of proposed) access.setPoints(value.edge, value.points); return portLaneGeometryInkClear(access, frame.before, style, budget) }
      finally { frame.rollback() }
    },
    publish: publishLanes(access, bundled),
  }, graph, style)
}

/** The trial route's index in a scope's measured routes. */
const TRIAL_ROUTE: ReadonlySet<number> = new Set([0])

/** Stage 13 (`repairRoutePostFreeze`, inward approaches): rebuild a terminal
 * shaft that approaches its card from inside or along the border. */
export function repairInwardEndpointApproaches(nodes: PositionedNode[], edges: PositionedEdge[], groups: readonly PositionedGroup[], skipEdge: (edge: PositionedEdge) => boolean = () => false, style: LabelMetricsStyle = resolveRenderStyle({}), terminals: TerminalAssignment = terminalAssignment(edges), mergeEdges = true, chargeWork?: (operations: number) => void): number {
  return repairInwardApproachGeometry<PositionedNode, PositionedEdge, PositionedGroup>({ nodes, edges, groups, style, chargeWork, mergeEdges,
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition, pointsReference: points => points, anchorReference: point => point,
    group: group => group, children: group => group.children, key: edge => edge,
    skip: skipEdge, shares: (edge, other, end) => terminals.shares(edge, other, end),
    invalid: (edge, points, source, target) => invalidEndpointApproaches(points === undefined ? edge : { ...edge, points }, source, target),
    steep: (edge, points, source, target) => steepArrivals({ ...edge, points: [...points] }, source, target),
    clearNodes: (points, near, except) => routeClearOfNodes(points, near, except),
    ownBorder: (points, source, target) => runsAlongOwnBorder(points, source, target),
    hook: (edge, end) => terminalHookLength(style, edge, end),
    captionTrial(edge, route: Point[], preferred) {
      const trial = { ...edge, points: route, labelPosition: preferred ?? calculatePathMidpoint(route) }
      return rest => measureLabelConflicts({ nodes, edges: [trial, ...rest] }, style, TRIAL_ROUTE).labelLabel
    },
    approachTrial(edge, points) {
      const one = { ...edge, points }
      return (source, target) => invalidEndpointApproaches(one, source, target)
    },
    pill(edge) { return labelRectangle(edge.labelPosition ? edge : { ...edge, labelPosition: calculatePathMidpoint(edge.points) }, style) },
    pairCrossings: (edge, route, other) => countEdgeCrossings([{ ...edge, points: [...route] }, other]),
    captionFindingsTrial(edge, route: Point[]) {
      const moved = { ...edge, points: route, label: undefined, labelPosition: undefined }
      return captioned => measureLabelConflicts({ nodes: [], edges: [moved, ...captioned] }, style, TRIAL_ROUTE).total
    },
    farFaults(edge, first, last, far) {
      return invalidEndpointApproaches({ ...edge, points: [first, last] }, undefined, far) + steepArrivals({ ...edge, points: [first, last] }, undefined, far)
    },
    moved(kind) { endpointRepairMoves[kind]++ },
    publish(edge, points: Point[], source, target, preferred) {
      const savedCert = edge.routeCertificate
      edge.points = points
      recertifyReroutedEdge(edge, savedCert, source, target)
      seatCaption(edge, { nodes, edges, groups }, style, preferred)
    },
  })
}
