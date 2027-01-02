import type { MermaidGraph, Point, PositionedEdge, PositionedNode, PositionedGroup, PortSide } from '../../types.ts'
import { countEdgeCrossings, onShapeOutline } from '../../layout-rubric.ts'
import { routeBehindOwnEnd, routeBounds, routeMissesShapeBox, segmentThroughShape } from '../../shape-footprint-crossing.ts'
import { recertifyReroutedEdge, shapePorts, simplifyPolyline } from '../../route-contracts.ts'
import { calculatePathMidpoint, layoutFlow, nodeCrossSize, nodeCrossStart } from '../geometry.ts'
import { labelHaloPadding, seatCaption } from '../label-seat.ts'
import { resolveRenderStyle } from '../../styles.ts'
import { routeBreaksHeader } from '../../graph-group-header.ts'
import { doglegBetween, hookedElbow, routeClearOfNodes, segmentClearOfNodes, segmentClearOfGeometryNodes } from './shared.ts'
import { PORT_TOLERANCE, terminalHookLength, simpleOrthogonal, type LabelMetricsStyle } from '../route-geometry.ts'
import { pointOnRoutingBoundary, shapeRoutingProfile, type ShapeRoutingInput } from '../../shape-outline.ts'
import { isOutwardShapeApproach } from '../../shape-clipping.ts'
import { ARRIVAL_SLOT_PITCH, MIN_ARRIVAL_SLOT_PITCH, terminalAssignment, type TerminalAssignment } from '../terminal-assignment.ts'
import { TITLE_ARRIVAL_GAP } from '../graph-measurement.ts'
import { compactnessFindings, type CompactnessGroup } from '../compactness.ts'
import { labelRectangle, VISIBLE_SHAFT } from '../../shared/edge-label-geometry.ts'
import { measureRouteContacts } from '../../shared/edge-crossings.ts'
import { chargeComparisons } from '../../shared/ink-index.ts'
import { curvedFaceBand } from '../curved-face-band.ts'
import { ROUTE_BORDER_CLEARANCE } from '../../route-clearance.ts'
import { graphEdgeTerminalClearance } from '../../graph-connectors.ts'

const DEFAULT_STYLE: LabelMetricsStyle = resolveRenderStyle({})

/** Existing point proposal, independent of label seating and certification.
 * Those default consumers only update their own label/certificate fields. */
export function offOutlineRoute(
  source: ShapeRoutingInput, target: ShapeRoutingInput, points: readonly Point[], direction: MermaidGraph['direction'],
  edge: Parameters<typeof terminalHookLength>[1], style: LabelMetricsStyle, clear: (points: Point[]) => boolean,
): Point[] | undefined {
  if (points.length < 2) return undefined
  const f = layoutFlow(direction)
  const srcOff = !onShapeOutline(source, points[0]!)
  const tgtOff = !onShapeOutline(target, points[points.length - 1]!)
  if (!srcOff && !tgtOff) return undefined
  const start = shapePorts(source)[f.sourceSide]
  const end = shapePorts(target)[f.targetSide]
  const elbow = hookedElbow(start[f.main], end[f.main], terminalHookLength(style, edge, 'start'), terminalHookLength(style, edge, 'end'))
  const route = doglegBetween(start, end, direction, elbow)
  return clear(route) ? route : undefined
}

/**
 * Post-freeze safety net for the NODE-MOVE -> edgeThroughNode class — the
 * on-outline-endpoint sibling of reanchorOffOutlineEndpoints (above). A pass that
 * MOVES a node must keep the edges incident to it clear of every OTHER node, but
 * honorLinkRankDistance rebuilds a lengthened skip link, and alignPortLanes
 * straightens a feedback edge, as a plain dogleg WITHOUT a clearance check
 * (unlike applySymmetricFanoutEmissions): a link that skips a collinear node
 * (`A ===> C` over B) or a feedback whose return lane a peer moved into
 * (`T1 --> S1` past S2) is left running straight THROUGH that node.
 * the route-contract stage cannot always repair it — its Z has no in-span escape lane
 * when the obstacle is as tall as the endpoints, and its escape detour's exit stub
 * is rejected as a channel conflict when a sibling shares the source lane — so the
 * through-node route is certified as-is. Its endpoints stay port-exact (ON the
 * outline), which is why reanchorOffOutlineEndpoints, keyed on OFF-outline
 * endpoints, never sees it.
 *
 * After the freeze, re-route any edge whose polyline passes through a non-endpoint
 * node (the rubric's exact edgeThroughNode predicate). The endpoints are kept —
 * they are correct ports — and only the interior is detoured around the obstacle:
 * first by sliding a blocked INTERIOR segment sideways to the nearest parallel lane
 * that clears every node (fixes a feedback U-route a peer intruded on, preserving
 * its shape), else by BRACKETING the route over/under the obstacle band between its
 * two ports (fixes a straight skip link through a collinear node). A detour is
 * adopted ONLY when it clears every node and both endpoints stay on their outlines;
 * otherwise the edge is left untouched (never traded for a worse route).
 *
 * Fires ONLY on an edge the rubric already flags edgeThroughNode, or one that
 * enters a group's reserved title band (the certification group-header check)
 * — which the HARD-clean corpus never has — so it is a strict no-op there and
 * byte-exact equivalence holds. Edge-only, deterministic (fixed candidate
 * order); label re-centred on the new route. Self-loops are skipped. Returns
 * how many routes it rebuilt and how many of those entered a title band: the
 * caller ranks such placements against alternatives that needed no repair.
 */
export function rerouteEdgesThroughNodes(nodes: PositionedNode[], edges: PositionedEdge[], graph: Pick<MermaidGraph, 'direction'>, chargeWork?: (operations: number) => void, groups: readonly PositionedGroup[] = [], terminals: TerminalAssignment = terminalAssignment(edges), style: LabelMetricsStyle = DEFAULT_STYLE): { titleBandRepairs: number; repaired: number } {
  return rerouteObstacleGeometry<PositionedNode, PositionedEdge, PositionedGroup>({ nodes, edges, groups, direction: graph.direction, style, chargeWork,
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, pointsReference: points => points,
    group: group => group, children: group => group.children, shares: (edge, other, end) => terminals.shares(edge, other, end),
    crossings: involved => countEdgeCrossings(edges, involved), setPoints(edge, points: Point[]) { edge.points = points },
    clearNodes: (points, except) => routeClearOfNodes(points, nodes, except, chargeWork),
    clearSegment: (a, b, except, clearance) => segmentClearOfNodes(a, b, nodes, except, clearance, chargeWork),
    publish(edge, points: Point[], source, target) {
      const savedCert = edge.routeCertificate
      edge.points = points
      recertifyReroutedEdge(edge, savedCert, source(), target())
      seatCaption(edge, { nodes, edges, groups }, style)
    },
    publishCurrent(edge, source, target) {
      const savedCert = edge.routeCertificate
      recertifyReroutedEdge(edge, savedCert, source(), target())
      seatCaption(edge, { nodes, edges, groups }, style)
    },
  })
}

export interface ObstacleRouteRead<Node, Edge, Group> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  readonly direction: MermaidGraph['direction']
  readonly style: LabelMetricsStyle
  readonly chargeWork?: (operations: number) => void
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput & { readonly id: string }
  edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target' | 'style' | 'hasArrowEnd'>
  points(edge: Edge): readonly Point[]
  pointsReference(points: readonly Point[]): object
  group(group: Group): Pick<PositionedGroup, 'id' | 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock' | 'concurrencyRegion' | 'sideHeader'>
  children(group: Group): readonly Group[]
  shares(edge: Edge, other: Edge, end: 'start' | 'end'): boolean
  crossings(involved: ReadonlySet<number>): number
  clearNodes(points: Point[], except: ReadonlySet<string>): boolean
  clearSegment(a: Point, b: Point, except: ReadonlySet<string>, clearance: number): boolean
  setPoints(edge: Edge, points: readonly Point[]): void
  publish(edge: Edge, points: Point[], source: () => Node | undefined, target: () => Node | undefined): void
  publishCurrent(edge: Edge, source: () => Node | undefined, target: () => Node | undefined): void
}

/** Whole existing post-freeze obstacle/header controller. Required callbacks
 * preserve the source publication/recertification/caption authority. */
export function rerouteObstacleGeometry<Node, Edge, Group>(read: ObstacleRouteRead<Node, Edge, Group>): { titleBandRepairs: number; repaired: number } {
  const { nodes, edges, groups, direction, style, chargeWork } = read
  const f = layoutFlow(direction)
  chargeWork?.(nodes.length)
  const nodeMap = new Map(nodes.map(node => [read.id(node), node]))
  const nodeShape = (name: string): ShapeRoutingInput | undefined => { const node = nodeMap.get(name); return node === undefined ? undefined : read.shape(node) }
  const THROUGH_LANE_GAP = 10
  const throughNode = (pts: readonly Point[], skip: ReadonlySet<string>): boolean => {
    const bounds = routeBounds(pts)
    for (const node of nodes) {
      const n = read.shape(node)
      chargeWork?.(1)
      if (skip.has(n.id)) continue
      // A node the whole route misses cannot be crossed; charge its skipped
      // segment tests so the work budget is unchanged.
      if (routeMissesShapeBox(bounds, n)) { if (pts.length > 1) chargeWork?.(pts.length - 1); continue }
      for (let i = 1; i < pts.length; i++) { chargeWork?.(1); if (segmentThroughShape(pts[i - 1]!, pts[i]!, n)) return true }
    }
    return false
  }
  // Headers are live geometry, including endpoint ancestors: a route entering
  // or leaving a group may cross its header band edge to edge with a vertical
  // segment beside the title (crossesHeaderBesideTitle), never travel inside
  // it or end in it. A node detour may not trade an opaque card crossing for a
  // header breach.
  const clearHeaders = (pts: readonly Point[]): boolean => {
    const visit = (handle: Group): boolean => {
      const group = read.group(handle)
      chargeWork?.(1)
      const height = group.concurrencyRegion ? 0 : group.headerHeight
      // Final pipeline retains the writer's measured height. Missing metadata
      // cannot prove a clear candidate; a measured band may exceed its frame.
      if (group.width !== 0 && (height === undefined || !Number.isFinite(height) || height < 0)) return false
      if (height !== undefined && routeBreaksHeader(pts, group, height, style)) return false
      for (const child of read.children(handle)) if (!visit(child)) return false
      return true
    }
    for (const group of groups) if (!visit(group)) return false
    return true
  }
  // Reserved title bands, as rectangles, supply lanes just outside them.
  const headerBands: Array<{ x: number; y: number; width: number; height: number }> = []
  const collectBands = (items: readonly Group[]): void => {
    for (const handle of items) {
      const group = read.group(handle)
      const height = group.concurrencyRegion ? 0 : group.headerHeight ?? 0
      if (height > 0 && group.width > 0) headerBands.push({ x: group.x, y: group.y, width: group.width, height })
      collectBands(read.children(handle))
    }
  }
  collectBands(groups)
  // Slide a blocked INTERIOR (non-terminal) axis-aligned segment sideways to the
  // nearest parallel lane clear of every node, keeping the polyline's endpoints
  // and orthogonal shape. Only shifts when both neighbours are perpendicular to
  // the segment (so the slide cannot bend a neighbour into a diagonal).
  const shiftInteriorSegment = (pts: readonly Point[], skip: ReadonlySet<string>, admit: (trial: Point[]) => boolean): Point[] | null => {
    for (let k = 1; k <= pts.length - 3; k++) {
      const a = pts[k]!, b = pts[k + 1]!, before = pts[k - 1]!, after = pts[k + 2]!
      const vertical = Math.abs(a.x - b.x) < 0.5, horizontal = Math.abs(a.y - b.y) < 0.5
      if (vertical === horizontal) continue // diagonal or degenerate — leave it
      if (!throughNode([a, b], skip) && clearHeaders([a, b])) continue // not the offending segment
      const ax: 'x' | 'y' = vertical ? 'x' : 'y'
      const perp: 'x' | 'y' = vertical ? 'y' : 'x'
      if (Math.abs(before[perp] - a[perp]) > 0.5 || Math.abs(after[perp] - b[perp]) > 0.5) continue
      const c = a[ax]
      const cands: number[] = []
      for (const node of nodes) {
      const n = read.shape(node)
        chargeWork?.(1)
        if (skip.has(n.id)) continue
        cands.push(n[ax] - THROUGH_LANE_GAP, n[ax] + (ax === 'x' ? n.width : n.height) + THROUGH_LANE_GAP)
      }
      for (const band of headerBands) {
        chargeWork?.(1)
        cands.push(band[ax] - THROUGH_LANE_GAP, band[ax] + (ax === 'x' ? band.width : band.height) + THROUGH_LANE_GAP)
      }
      cands.sort((p, q) => Math.abs(p - c) - Math.abs(q - c))
      for (const cp of cands) {
        const trial = pts.map(p => ({ ...p }))
        trial[k]![ax] = cp; trial[k + 1]![ax] = cp
        // Box clearance applies to the three segments the slide moved; the
        // untouched prefix and suffix keep their exact-shape proof.
        if (!throughNode(trial, skip) && read.clearNodes(trial.slice(k - 1, k + 3), skip) && clearHeaders(trial) && admit(simplifyPolyline(trial))) return simplifyPolyline(trial)
      }
    }
    return null
  }
  // Bracket a route over/under an obstacle, exiting the source and entering the
  // target along the flow axis: a short stub off each port, a jog to a clear
  // cross-lane, and the corridor run between. Keeps both ports. Candidate lanes
  // are just past EACH corridor obstacle's cross-edges (so a lane in the gap
  // between two obstacles is reachable, e.g. a feedback that must pass between the
  // target and an unrelated node beside it) plus the whole-band edges as a
  // fallback — nearest the ports first. This handles both the forward skip link
  // and the feedback U-route whose return segment cut a node beside the target.
  const bracketOverBand = (pts: readonly Point[], skip: ReadonlySet<string>, admit: (trial: Point[]) => boolean): Point[] | null => {
    const start = pts[0]!, end = pts[pts.length - 1]!
    const mLo = Math.min(start[f.main], end[f.main]), mHi = Math.max(start[f.main], end[f.main])
    let bandLo = Infinity, bandHi = -Infinity
    const laneSet: number[] = []
    for (const node of nodes) {
      const n = read.shape(node)
      chargeWork?.(1)
      if (skip.has(n.id)) continue
      const ns = n[f.main], ne = n[f.main] + (f.main === 'x' ? n.width : n.height)
      if (ne <= mLo || ns >= mHi) continue // outside the corridor
      const cs = nodeCrossStart(n, direction), ce = cs + nodeCrossSize(n, direction)
      bandLo = Math.min(bandLo, cs); bandHi = Math.max(bandHi, ce)
      laneSet.push(cs - THROUGH_LANE_GAP, ce + THROUGH_LANE_GAP) // just past this obstacle's edges
    }
    if (!Number.isFinite(bandLo)) return null
    laneSet.push(bandLo - THROUGH_LANE_GAP, bandHi + THROUGH_LANE_GAP) // whole-band fallback
    const pt = (mainV: number, crossV: number): Point => (f.main === 'x' ? { x: mainV, y: crossV } : { x: crossV, y: mainV })
    const dir = Math.sign(end[f.main] - start[f.main]) || 1
    const stub = Math.min(12, Math.abs(end[f.main] - start[f.main]) / 3)
    const m1 = start[f.main] + dir * stub, m2 = end[f.main] - dir * stub
    const mean = (start[f.cross] + end[f.cross]) / 2
    const lanes = [...new Set(laneSet)].sort((p, q) => Math.abs(p - mean) - Math.abs(q - mean))
    for (const lane of lanes) {
      const route = simplifyPolyline([start, pt(m1, start[f.cross]), pt(m1, lane), pt(m2, lane), pt(m2, end[f.cross]), end])
      if (!throughNode(route, skip) && read.clearNodes(route, skip) && clearHeaders(route) && admit(route)) return route
    }
    return null
  }
  // A blocked terminal shaft may enter from a different axis than graph flow.
  // Keep that actual port ray; move the preceding turn around the blocking card.
  chargeWork?.(1)
  const noSkip = new Set<string>()
  const detourTerminalSegment = (pts: readonly Point[], skip: ReadonlySet<string>, admit: (trial: Point[]) => boolean): Point[] | null => {
    if (pts.length < 3) return null
    const end = pts.at(-1)!, a = pts.at(-2)!, before = pts.at(-3)!
    const axis = a.y === end.y && a.x !== end.x ? 'x' : a.x === end.x && a.y !== end.y ? 'y' : undefined
    if (!axis) return null
    const cross = axis === 'x' ? 'y' : 'x'
    if (before[axis] !== a[axis] || before[cross] === a[cross] || !throughNode([a, end], skip)) return null
    const lanes: number[] = []
    for (const handle of nodes) {
      const node = read.shape(handle)
      chargeWork?.(1)
      if (skip.has(node.id) || !segmentThroughShape(a, end, node)) continue
      chargeWork?.(2) // two actual boundary candidates
      lanes.push(node[cross] - THROUGH_LANE_GAP, node[cross] + (cross === 'x' ? node.width : node.height) + THROUGH_LANE_GAP)
    }
    chargeComparisons(lanes, (p, q) => Math.abs(p - a[cross]) - Math.abs(q - a[cross]), () => chargeWork?.(1))
    const toward = end[axis] + Math.sign(a[axis] - end[axis]) * Math.min(THROUGH_LANE_GAP, Math.abs(a[axis] - end[axis]) / 2)
    for (const lane of lanes) {
      chargeWork?.(2 * pts.length + 12) // slice/spread references, three Point records and terminal checks
      const bend = { ...a, [cross]: lane }, approach = { ...end, [axis]: toward, [cross]: lane }, stub = { ...end, [axis]: toward }
      const trial = simplifyPolyline([...pts.slice(0, -2), bend, approach, stub, end])
      // Prefix/terminal directions must stay the actual original rays.
      const sameRay = (port: Point, oldNext: Point, next: Point): boolean =>
        oldNext.x === port.x && next.x === port.x && Math.sign(oldNext.y - port.y) === Math.sign(next.y - port.y)
        || oldNext.y === port.y && next.y === port.y && Math.sign(oldNext.x - port.x) === Math.sign(next.x - port.x)
      if (!sameRay(pts[0]!, pts[1]!, trial[1]!) || !sameRay(end, a, trial.at(-2)!)) continue
      if (!throughNode(trial, noSkip) && read.clearNodes(trial, skip) && clearHeaders(trial) && simpleOrthogonal(trial, chargeWork) && admit(trial)) return trial
    }
    return null
  }
  // Last resort: a segment that runs straight across one obstacle (a card or
  // a reserved title band) and extends past it on both sides steps around it
  // locally, through a lane just past the obstacle's side. Every other point
  // and both endpoint rays are kept. This is how a route leaving a subgraph
  // through its title band (bottom-to-top flow) exits beside the band instead.
  // A blocked route whose clear part reaches back from one end can arrive at
  // that end on another side: keep the route up to the first clear point and
  // rebuild the tail onto one of the endpoint's cardinal ports (an elbow, or a
  // halfway jog that keeps the point's own run). For a subgraph frame this is
  // the way in when its band and a neighbouring card close the authored side.
  const rebuildEndTail = (pts: readonly Point[], skip: ReadonlySet<string>, endpoint: ShapeRoutingInput, admit: (trial: Point[]) => boolean): Point[] | null => {
    const ports = shapeRoutingProfile(endpoint).sides
    const normals = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, E: { x: 1, y: 0 }, W: { x: -1, y: 0 } } as const
    for (let j = 1; j < pts.length; j++) {
      chargeWork?.(1)
      const rest = pts.slice(j)
      if (throughNode(rest, skip)) continue
      const beyond = pts[j]!
      for (const side of ['N', 'S', 'E', 'W'] as const) {
        const port = ports[side].preferred, normal = normals[side], along: 'x' | 'y' = normal.x === 0 ? 'y' : 'x', cross: 'x' | 'y' = along === 'x' ? 'y' : 'x'
        const gap = (beyond[along] - port[along]) * normal[along]
        if (gap < 2 * THROUGH_LANE_GAP) continue
        const at = (main: number, side_: number): Point => (along === 'x' ? { x: main, y: side_ } : { x: side_, y: main })
        for (const tail of [[port, at(beyond[along], port[cross]), beyond], [port, at(port[along] + normal[along] * gap / 2, port[cross]), at(port[along] + normal[along] * gap / 2, beyond[cross]), beyond]]) {
          chargeWork?.(2 * pts.length + 8)
          const trial = simplifyPolyline([...tail, ...pts.slice(j + 1)])
          if (!throughNode(trial, skip) && read.clearNodes(tail, skip) && clearHeaders(trial) && simpleOrthogonal(trial, chargeWork) && admit(trial)) return trial
        }
      }
    }
    return null
  }
  const detourAroundObstacle = (pts: readonly Point[], skip: ReadonlySet<string>, admit: (trial: Point[]) => boolean): Point[] | null => {
    const obstacles: Array<{ x: number; y: number; width: number; height: number }> = [...headerBands, ...nodes.filter(node => !skip.has(read.id(node))).map(read.shape)]
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k]!, b = pts[k + 1]!
      const axis: 'x' | 'y' | undefined = a.y === b.y && a.x !== b.x ? 'x' : a.x === b.x && a.y !== b.y ? 'y' : undefined
      if (!axis) continue
      const cross = axis === 'x' ? 'y' : 'x', extent = (box: { width: number; height: number }, along: 'x' | 'y') => along === 'x' ? box.width : box.height
      const lo = Math.min(a[axis], b[axis]), hi = Math.max(a[axis], b[axis]), dir = Math.sign(b[axis] - a[axis])
      for (const box of obstacles) {
        chargeWork?.(1)
        const crossLo = box[cross], crossHi = box[cross] + extent(box, cross)
        if (!(a[cross] > crossLo && a[cross] < crossHi)) continue
        const boxLo = box[axis], boxHi = box[axis] + extent(box, axis)
        if (!(boxLo - THROUGH_LANE_GAP > lo && boxHi + THROUGH_LANE_GAP < hi)) continue
        const enter = dir > 0 ? boxLo - THROUGH_LANE_GAP : boxHi + THROUGH_LANE_GAP
        const leave = dir > 0 ? boxHi + THROUGH_LANE_GAP : boxLo - THROUGH_LANE_GAP
        const lanes = [crossLo - THROUGH_LANE_GAP, crossHi + THROUGH_LANE_GAP].sort((p, q) => Math.abs(p - a[cross]) - Math.abs(q - a[cross]))
        for (const lane of lanes) {
          chargeWork?.(2 * pts.length + 8)
          const at = (main: number, side: number): Point => (axis === 'x' ? { x: main, y: side } : { x: side, y: main })
          const trial = simplifyPolyline([...pts.slice(0, k + 1), at(enter, a[cross]), at(enter, lane), at(leave, lane), at(leave, a[cross]), ...pts.slice(k + 1)])
          if (!throughNode(trial, skip) && read.clearNodes(trial, skip) && clearHeaders(trial) && simpleOrthogonal(trial, chargeWork) && admit(trial)) return trial
        }
      }
    }
    return null
  }
  // An edge to or from a subgraph ends on its frame. The frame stands in as a
  // rectangle endpoint, so a group edge through a card is repaired like any
  // other; the frame's own members sit behind that endpoint.
  const frames = new Map<string, ShapeRoutingInput & { readonly id: string }>()
  const collectFrames = (items: readonly Group[]): void => {
    for (const handle of items) {
      const group = read.group(handle)
      frames.set(group.id, { id: group.id, shape: 'rectangle', x: group.x, y: group.y, width: group.width, height: group.height })
      collectFrames(read.children(handle))
    }
  }
  collectFrames(groups)
  let titleBandRepairs = 0, repaired = 0
  // Arrivals that drop from above a group onto a member's top face through
  // the group's title are seated beside the title instead, in their order
  // along the face, so each crosses the band as the header rule allows
  // (crossesHeaderBesideTitle) and keeps a straight drop onto the face; a
  // long title wraps to leave them that span (graphGroupTitleBlocks). An
  // arrival that crosses the band beside the title but then jogs level in
  // the strip under it makes that jog above the frame instead. The run
  // before each drop slides with it. All of a face's arrivals move together
  // or none does (mermaid#6131, pele#3).
  const seatBesideTitle = (handle: Group): void => {
    const group = read.group(handle)
    read.children(handle).forEach(seatBesideTitle)
    // Route passes carry the label-metric style; the title padding is read when present.
    const block = group.labelBlock, height = group.concurrencyRegion ? 0 : group.headerHeight ?? 0, padding = (style as { readonly groupLabelPaddingX?: number }).groupLabelPaddingX
    if (!block || !(height > 0) || padding === undefined || group.sideHeader || f.main !== 'y') return
    const titleLo = group.x + padding, titleHi = titleLo + block.width
    const inside = (p: Point): boolean => p.x > group.x && p.x < group.x + group.width && p.y > group.y && p.y < group.y + group.height
    for (const handle of nodes) {
      const node = read.shape(handle)
      chargeWork?.(1)
      if (node.x <= group.x || node.x + node.width >= group.x + group.width || node.y <= group.y + height || node.y >= group.y + group.height) continue
      // The top face is the outline above the node's middle (a cylinder's rim curves).
      const onTopFace = (pts: readonly Point[]): boolean => { const end = pts.at(-1)!, prior = pts.at(-2)!; return prior.x === end.x && prior.y < end.y && end.y < node.y + node.height / 2 && onShapeOutline(node, end) }
      const face = edges.filter(edge => read.edge(edge).target === node.id && read.edge(edge).source !== read.edge(edge).target && read.edge(edge).style !== 'invisible' && read.points(edge).length >= 2 && onTopFace(read.points(edge)))
      // Every arrival on the face enters the group and drops through the
      // band from above its frame, straight from its source or after a run
      // level there; `basis` is that route with any strip jog taken out,
      // ending in one drop from above the frame.
      const drops = face.flatMap(edge => {
        const pts = read.points(edge), end = pts.at(-1)!
        if (inside(pts[0]!)) return []
        const strip = pts.length >= 4 && pts.at(-2)!.x === end.x && pts.at(-3)!.y === pts.at(-2)!.y && pts.at(-4)!.x === pts.at(-3)!.x
          && pts.at(-4)!.y < group.y && pts.at(-3)!.y > group.y + height && pts.at(-3)!.y < node.y
        const basis = strip ? [...pts.slice(0, -3), { x: pts.at(-3)!.x, y: end.y }] : pts
        const prior = basis.at(-2)!, before = basis.at(-3)
        return prior.x === basis.at(-1)!.x && prior.y < group.y && (before === undefined || before.y === prior.y && before.x !== prior.x) ? [{ edge, basis, at: end.x, strip }] : []
      })
      // A drop within the arrival gap of the title reads as a bar beside its
      // last letter (zombie-mermaid#2110's Request --> A, 1.9px from
      // "Cluster"), so it is seated as one through the title.
      const throughTitle = drops.some(drop => drop.at >= titleLo - TITLE_ARRIVAL_GAP && drop.at <= titleHi + TITLE_ARRIVAL_GAP)
      if (drops.length === 0 || drops.length !== face.length || !throughTitle && !drops.some(drop => drop.strip)) continue
      const ordered = drops.toSorted((a, b) => a.at - b.at)
      let seats = ordered.map(drop => drop.at)
      if (throughTitle) {
        const margin = ARRIVAL_SLOT_PITCH / 2
        const lo = Math.max(titleHi + TITLE_ARRIVAL_GAP, node.x + margin), hi = node.x + node.width - margin
        const pitch = drops.length === 1 ? 0 : Math.min(ARRIVAL_SLOT_PITCH, (hi - lo) / (drops.length - 1))
        // Seats keep three quarters of a slot pitch, unless the face's own
        // slots are already closer: those may be reseated as close as the
        // slot assigner packs them. pele#3's ten arrivals into Store sit
        // 6.8px apart, the first 7.6px from C's title; refusing the reseat
        // left every one jogging in the strip under the title.
        const crowded = ordered.some((drop, index) => index > 0 && drop.at - ordered[index - 1]!.at < ARRIVAL_SLOT_PITCH * 0.75)
        if (hi < lo || drops.length > 1 && pitch < (crowded ? MIN_ARRIVAL_SLOT_PITCH : ARRIVAL_SLOT_PITCH * 0.75)) continue
        seats = ordered.map((_, index) => lo + index * pitch)
      }
      // First the run before each drop slides along with it; where that would
      // lay runs over one another or across, each drop instead jogs on a level
      // of its own between those runs and the frame, the drop nearest the far
      // end of the move lowest, so the jogs nest.
      // A drop moved along the face ends on the face where it lands: a
      // cylinder's rim curves (pele#3's Store), so its old depth would leave
      // the arrowhead inside the shape.
      const profile = shapeRoutingProfile(node)
      const ends = ordered.map(({ basis }, index) => seats[index] === basis.at(-1)!.x ? basis.at(-1)!.y : pointOnRoutingBoundary(profile.boundary, 'N', seats[index]!)?.y ?? basis.at(-1)!.y)
      const slid = ordered.every(drop => drop.basis.length > 2) ? ordered.map(({ basis }, index) => simplifyPolyline([...basis.slice(0, -2), { x: seats[index]!, y: basis.at(-2)!.y }, { x: seats[index]!, y: ends[index]! }])) : undefined
      const top = Math.max(...ordered.map(drop => drop.basis.at(-2)!.y)) + JOG_LEVEL_GAP, bottom = group.y - JOG_LEVEL_GAP
      const rightward = ordered.every((drop, index) => seats[index]! >= drop.basis.at(-1)!.x), leftward = ordered.every((drop, index) => seats[index]! <= drop.basis.at(-1)!.x)
      const step = ordered.length === 1 ? 0 : Math.min(2 * JOG_LEVEL_GAP, (bottom - top) / (ordered.length - 1))
      const jogged = (rightward || leftward) && bottom >= top && (ordered.length === 1 || step >= JOG_LEVEL_GAP) ? ordered.map(({ basis }, index) => {
        const x = seats[index]!, prior = basis.at(-2)!, level = bottom - (rightward ? index : ordered.length - 1 - index) * step
        return simplifyPolyline([...basis.slice(0, -1), { x: prior.x, y: level }, { x, y: level }, { x, y: ends[index]! }])
      }) : undefined
      const involved = new Set(ordered.map(drop => edges.indexOf(drop.edge)))
      const tangles = (): number => read.crossings(involved) + parallelRunPairs(read, involved, 0)
      const before = tangles(), original = ordered.map(drop => read.points(drop.edge))
      const admits = (routes: readonly Point[][]): boolean => {
        if (!routes.every((route, index) => { const skip = new Set([read.edge(ordered[index]!.edge).source, read.edge(ordered[index]!.edge).target]); return !throughNode(route, skip) && read.clearNodes(route.slice(Math.max(0, ordered[index]!.basis.length - 3)), skip) && clearHeaders(route) && simpleOrthogonal(route, chargeWork) })) return false
        ordered.forEach((drop, index) => { read.setPoints(drop.edge, routes[index]!) })
        const clear = tangles() <= before
        ordered.forEach((drop, index) => { read.setPoints(drop.edge, original[index]!) })
        return clear
      }
      // A straight drop from a source whose face also spans the seat moves
      // whole and stays straight.
      const straight = ordered.every(({ edge, basis }, index) => basis.length === 2 && onShapeOutline(nodeShape(read.edge(edge).source) ?? frames.get(read.edge(edge).source)!, { x: seats[index]!, y: basis[0]!.y }))
        ? ordered.map(({ basis }, index) => [{ x: seats[index]!, y: basis[0]!.y }, { x: seats[index]!, y: ends[index]! }]) : undefined
      const routes = straight && admits(straight) ? straight : slid && admits(slid) ? slid : jogged && admits(jogged) ? jogged : undefined
      if (!routes) continue
      ordered.forEach(({ edge }, index) => {
        read.publish(edge, routes[index]!, () => nodeMap.get(read.edge(edge).source), () => nodeMap.get(read.edge(edge).target))
        repaired++
      })
    }
  }
  groups.forEach(seatBesideTitle)
  // The LR/RL counterpart: a route that enters a titled group through a side
  // face beneath its title, above the middle of the group's first row, and
  // turns inside the frame runs along under the title before it turns. It
  // makes that turn before the frame instead and enters level with where it
  // was going: first on the run before it (sliding that run on), else on a
  // lane of its own between that run and the frame. A departure is the same
  // route read backwards. A move may not cross, overlay or crowd another
  // route, and runs ahead of it on that side are tried again once it moves
  // (pele#100: Wave 3's two arrivals from t17, Wave 5's from t03).
  const crowdsFrame = (a: Point, b: Point): boolean => [...frames.values()].some(frame => {
    chargeWork?.(1)
    const vertical = a.x === b.x, across = vertical ? 'x' : 'y', along = vertical ? 'y' : 'x', extent = vertical ? 'width' : 'height', span = vertical ? 'height' : 'width'
    const overlap = Math.min(Math.max(a[along], b[along]), frame[along] + frame[span]) - Math.max(Math.min(a[along], b[along]), frame[along])
    return overlap > 1 && [frame[across], frame[across] + frame[extent]].some(side => Math.abs(a[across] - side) < JOG_LEVEL_GAP)
  })
  const turnBeforeSideEntry = (handle: Group): boolean => {
    const group = read.group(handle)
    let moved = read.children(handle).some(turnBeforeSideEntry)
    const block = group.labelBlock, height = group.concurrencyRegion ? 0 : group.headerHeight ?? 0, padding = (style as { readonly groupLabelPaddingX?: number }).groupLabelPaddingX
    if (!block || !(height > 0) || padding === undefined || group.sideHeader || f.main !== 'x') return moved
    const titleLo = group.x + padding, titleHi = titleLo + block.width, band = group.y + height, right = group.x + group.width
    const within = (box: { x: number; y: number; width: number; height: number }): boolean => box.x >= group.x && box.x + box.width <= right && box.y >= band && box.y + box.height <= group.y + group.height
    const content = [...nodes.filter(node => within(read.shape(node))).map(read.shape), ...read.children(handle).map(read.group)]
    if (content.length === 0) return moved
    const first = content.reduce((top, box) => box.y < top.y ? box : top)
    const below = first.y + first.height / 2
    const insideX = (x: number): boolean => x > group.x && x < right
    for (const edge of edges) {
      chargeWork?.(1)
      if (read.edge(edge).source === read.edge(edge).target || read.edge(edge).style === 'invisible' || read.points(edge).length < 4) continue
      for (const reversed of [false, true]) {
        const pts = reversed ? read.points(edge).toReversed() : read.points(edge)
        const end = nodeShape(reversed ? read.edge(edge).source : read.edge(edge).target) ?? frames.get(reversed ? read.edge(edge).source : read.edge(edge).target)
        if (!end || !within(end) || insideX(pts[0]!.x)) continue
        // The entry: a level run from outside the side face to a turn inside.
        const k = pts.findIndex((p, index) => index > 0 && insideX(p.x))
        if (k < 1 || k + 2 >= pts.length) continue
        const outside = pts[k - 1]!, turn = pts[k]!, after = pts[k + 1]!, next = pts[k + 2]!
        const y = turn.y, face = outside.x <= group.x ? group.x : outside.x >= right ? right : undefined
        if (face === undefined || outside.y !== y || after.x !== turn.x || next.y !== after.y || y <= band || y >= below) continue
        const lo = Math.max(Math.min(face, turn.x), titleLo), hi = Math.min(Math.max(face, turn.x), titleHi)
        if (hi - lo < 8 || content.some(box => box.x < hi && box.x + box.width > lo && box.y < y)) continue
        // Lanes from the run before the entry (sliding it on when it turns
        // there) towards the face, the run itself first.
        const step = Math.sign(face - outside.x) * JOG_LEVEL_GAP
        const lanes: number[] = k >= 2 && pts[k - 2]!.x === outside.x ? [outside.x] : []
        for (let lane = outside.x + step; Math.abs(face - lane) >= JOG_LEVEL_GAP - 1e-9 && Math.sign(face - lane) === Math.sign(step); lane += step) lanes.push(lane)
        const skip = new Set([read.edge(edge).source, read.edge(edge).target]), involved = new Set([edges.indexOf(edge)])
        const tangles = (): number => read.crossings(involved) + parallelRunPairs(read, involved, JOG_LEVEL_GAP)
        const before = tangles(), original = read.points(edge)
        const known = new Set(pts.slice(1).map((p, index) => `${pts[index]!.x},${pts[index]!.y},${p.x},${p.y}`))
        for (const lane of lanes) {
          const trial = simplifyPolyline([...pts.slice(0, k - 1), outside, { x: lane, y }, { x: lane, y: after.y }, ...pts.slice(k + 2)])
          // Each new run keeps a lane's gap from other nodes and frames, and
          // none is a jog shorter than that gap.
          const fresh = trial.slice(1).map((p, index) => [trial[index]!, p] as const).filter(([a, b]) => !known.has(`${a.x},${a.y},${b.x},${b.y}`))
          if (fresh.some(([a, b]) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < JOG_LEVEL_GAP || !read.clearSegment(a, b, skip, JOG_LEVEL_GAP) || crowdsFrame(a, b))) continue
          const route = reversed ? trial.toReversed() : trial
          if (throughNode(route, skip) || !read.clearNodes(route, skip) || !clearHeaders(route) || !simpleOrthogonal(route, chargeWork)) continue
          read.setPoints(edge, route)
          if (tangles() <= before) {
            read.publishCurrent(edge, () => nodeMap.get(read.edge(edge).source), () => nodeMap.get(read.edge(edge).target))
            repaired++
            moved = true
            break
          }
          read.setPoints(edge, original)
        }
        if (read.pointsReference(read.points(edge)) !== read.pointsReference(original)) break
      }
    }
    return moved
  }
  for (let round = 0; round < edges.length && groups.map(turnBeforeSideEntry).some(Boolean); round++) chargeWork?.(1)
  for (const edge of edges) {
    chargeWork?.(1)
    if (read.edge(edge).source === read.edge(edge).target || read.points(edge).length < 2) continue
    const source = nodeShape(read.edge(edge).source) ?? frames.get(read.edge(edge).source), target = nodeShape(read.edge(edge).target) ?? frames.get(read.edge(edge).target)
    if (!source || !target) continue
    const skip = new Set([read.edge(edge).source, read.edge(edge).target])
    const entersBand = !clearHeaders(read.points(edge))
    if (!entersBand && !throughNode(read.points(edge), skip)) continue // no-op gate: only fires on edgeThroughNode or a header-band entry
    // Off-outline endpoints are reanchorOffOutlineEndpoints' job; this pass only
    // relocates the interior of an otherwise port-exact route.
    if (!onShapeOutline(source, read.points(edge)[0]!) || !onShapeOutline(target, read.points(edge)[read.points(edge).length - 1]!)) continue
    // A detour keeps each endpoint's outward approach: sliding a lane past
    // the port would turn the terminal shaft back into its own card.
    const firstMove = (pts: readonly Point[], start: boolean): Point | undefined => {
      const index = start ? 0 : pts.length - 1, step = start ? 1 : -1
      for (let next = index + step; next >= 0 && next < pts.length; next += step) {
        if (pts[next]!.x !== pts[index]!.x || pts[next]!.y !== pts[index]!.y) return pts[next]
      }
      return undefined
    }
    const outward = (pts: readonly Point[], start: boolean): boolean | undefined => {
      const adjacent = firstMove(pts, start)
      return adjacent && isOutwardShapeApproach(start ? source : target, pts[start ? 0 : pts.length - 1]!, adjacent)
    }
    const wasOutward = [outward(read.points(edge), true), outward(read.points(edge), false)]
    // A detour that moves the arrival may not land it on a terminal the
    // assignment does not let it share, nor redraw a repeated occurrence.
    const oldEnd = read.points(edge).at(-1)!
    const sharesLanding = (trial: Point[]): boolean => {
      const end = trial.at(-1)!
      if (Math.abs(end.x - oldEnd.x) < 0.5 && Math.abs(end.y - oldEnd.y) < 0.5) return true
      return !edges.some(other => other !== edge && read.edge(other).target === read.edge(edge).target && read.edge(other).style !== 'invisible' && read.points(other).length >= 2
        && Math.abs(read.points(other).at(-1)!.x - end.x) < 0.5 && Math.abs(read.points(other).at(-1)!.y - end.y) < 0.5
        && (read.edge(edge).hasArrowEnd && read.edge(other).hasArrowEnd ? !read.shares(edge, other, 'end') : read.edge(other).source === read.edge(edge).source))
    }
    const keepsApproach = (trial: Point[]): boolean => [true, false].every((start, end) => wasOutward[end] !== true || outward(trial, start) === true) && sharesLanding(trial)
    let route = shiftInteriorSegment(read.points(edge), skip, keepsApproach) ?? bracketOverBand(read.points(edge), skip, keepsApproach)
      ?? detourTerminalSegment(read.points(edge), skip, keepsApproach)
    if (!route) {
      chargeWork?.(read.points(edge).length) // reverse-domain reference initialization
      route = detourTerminalSegment(read.points(edge).toReversed(), skip, trial => keepsApproach(trial.toReversed()))?.reverse() ?? null
    }
    route ??= detourAroundObstacle(read.points(edge), skip, keepsApproach)
    route ??= rebuildEndTail(read.points(edge).toReversed(), skip, target, trial => keepsApproach(trial.toReversed()))?.reverse() ?? null
    route ??= rebuildEndTail(read.points(edge), skip, source, keepsApproach)
    if (!route) continue // never-worse: no clean detour found, leave as-is
    read.publish(edge, route, () => nodeMap.get(read.edge(edge).source), () => nodeMap.get(read.edge(edge).target))
    if (entersBand) titleBandRepairs++
    repaired++
  }
  return { titleBandRepairs, repaired }
}

/** No segment enters a group's reserved title band (the certification
 * group-header check); an unmeasured band cannot prove a clear route. */
function routeClearsTitleBandsGeometry<Node, Edge, Group>(pts: readonly Point[], read: InwardApproachRead<Node, Edge, Group>): boolean {
  const visit = (group: Group): boolean => {
    const height = read.group(group).concurrencyRegion ? 0 : read.group(group).headerHeight
    if (read.group(group).width !== 0 && (height === undefined || !Number.isFinite(height) || height < 0)) return false
    if (height !== undefined && height > 0 && read.group(group).width > 0) for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!
      if (Math.max(a.x, b.x) > read.group(group).x && Math.min(a.x, b.x) < read.group(group).x + read.group(group).width
        && Math.max(a.y, b.y) > read.group(group).y && Math.min(a.y, b.y) < read.group(group).y + height) return false
    }
    return read.children(group).every(visit)
  }
  return read.groups.every(visit)
}

const TERMINAL_STUB = 12

/** @internal The ends the endpoint repair has moved since the module
 * loaded, by fault. Evidence for producers that seat ends by construction,
 * read as a difference across one layout; layout never reads it. */
export const endpointRepairMoves = { broken: 0, tooSteep: 0, wrapped: 0 }

/** Actual producer reads and query/publication authority. This supplies no
 * positioned graph facade, bundle proof, default fallback or numeric entry. */
export interface InwardApproachRead<Node, Edge, Group> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  readonly style: LabelMetricsStyle
  readonly mergeEdges: boolean
  readonly chargeWork?: (operations: number) => void
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target' | 'style' | 'hasArrowStart' | 'hasArrowEnd' | 'label' | 'inlineStyle' | 'endMarker'>
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  pointsReference(points: readonly Point[]): object
  anchorReference(point: Point | undefined): object | undefined
  group(group: Group): Pick<PositionedGroup, 'id' | 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'concurrencyRegion'> & { readonly nodeIds?: readonly string[] }
  children(group: Group): readonly Group[]
  key(edge: Edge): object
  skip(edge: Edge): boolean
  shares(edge: Edge, other: Edge, end: 'start' | 'end'): boolean
  invalid(edge: Edge, points: readonly Point[] | undefined, source?: Node, target?: Node): number
  steep(edge: Edge, points: readonly Point[], source?: Node, target?: Node): number
  clearNodes(points: Point[], near: Node[], except: ReadonlySet<string>): boolean
  ownBorder(points: Point[], source?: Node, target?: Node): boolean
  hook(edge: Edge, end: 'start' | 'end'): number
  captionTrial(edge: Edge, route: readonly Point[], preferred?: Point): (rest: Edge[]) => number
  approachTrial(edge: Edge, points: readonly Point[]): (source?: Node, target?: Node) => number
  pill(edge: Edge): ReturnType<typeof labelRectangle>
  pairCrossings(edge: Edge, route: readonly Point[], other: Edge): number
  captionFindingsTrial(edge: Edge, route: readonly Point[]): (captioned: Edge[]) => number
  farFaults(edge: Edge, first: Point, last: Point, far: Node): number
  moved(kind: 'wrapped' | 'tooSteep' | 'broken'): void
  publish(edge: Edge, points: readonly Point[], source?: Node, target?: Node, preferred?: Point): void
}

export function repairInwardApproachGeometry<Node, Edge, Group>(read: InwardApproachRead<Node, Edge, Group>): number {
  const { nodes, edges, chargeWork } = read
  const nodeMap = new Map(nodes.map(node => [read.id(node), node]))
  const local = localTrialScope(read)
  // The edges with an end on each node: an end's neighbours on its own node.
  const incident = new Map<string, Edge[]>()
  for (const edge of edges) for (const id of new Set([read.edge(edge).source, read.edge(edge).target])) {
    const list = incident.get(id)
    if (list) list.push(edge)
    else incident.set(id, [edge])
  }
  const normals = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, E: { x: 1, y: 0 }, W: { x: -1, y: 0 } } as const
  const outsideBox = (point: Point, node: Node): boolean =>
    point.x < read.shape(node).x - 1 || point.x > read.shape(node).x + read.shape(node).width + 1 || point.y < read.shape(node).y - 1 || point.y > read.shape(node).y + read.shape(node).height + 1
  const nearestSide = (node: Node, point: Point): keyof typeof normals => {
    const gaps = [['N', Math.abs(point.y - read.shape(node).y)], ['S', Math.abs(point.y - read.shape(node).y - read.shape(node).height)], ['W', Math.abs(point.x - read.shape(node).x)], ['E', Math.abs(point.x - read.shape(node).x - read.shape(node).width)]] as const
    return [...gaps].sort((a, b) => a[1] - b[1])[0]![0]
  }
  // With merging turned off (read.mergeEdges: false), an arrowhead drawn on
  // another edge's end at the same point is a merge nobody asked for: the
  // end is moved to a seat of its own like a too-steep one.
  const coSeated = (edge: Edge, points: readonly Point[], source?: Node, target?: Node): number => read.mergeEdges ? 0
    : ([[source, true], [target, false]] as const).filter(([node, start]) => {
      if (node === undefined || !(start ? read.edge(edge).hasArrowStart : read.edge(edge).hasArrowEnd)) return false
      const end = start ? points[0]! : points.at(-1)!
      return (incident.get(read.id(node)) ?? []).some(other => other !== edge && read.edge(other).style !== 'invisible' && read.points(other).length >= 2
        && [[read.edge(other).source, read.points(other)[0]!], [read.edge(other).target, read.points(other).at(-1)!]].some(([id, point]) => id === read.id(node) && Math.hypot((point as Point).x - end.x, (point as Point).y - end.y) < 0.5))
    }).length
  // A too-steep or co-seated end: a seating fault, not a broken approach.
  const seatFaults = (edge: Edge, points: readonly Point[], source?: Node, target?: Node): number =>
    read.steep(edge, points, source, target) + coSeated(edge, points, source, target)
  // A marked end on a curved face whose route reaches it from beyond the
  // node's far face has wrapped round its own node (ELK seats a feedback
  // edge on the flow face it leaves from). A curved node sized to hold its
  // ends near the middle of each face seats it within the arrival angle,
  // so it is no seating fault; it moves only onto a seat that crosses fewer
  // routes (mermaid#3739: Worker Job-2's "Succeeded" under Velero Controller).
  const wraps = (edge: Edge, points: readonly Point[], source?: Node, target?: Node): number =>
    ([[source, true], [target, false]] as const).filter(([node, start]) => {
      if (node === undefined || !(start ? read.edge(edge).hasArrowStart : read.edge(edge).hasArrowEnd) || !CURVED_BOUNDARIES.has(shapeRoutingProfile(read.shape(node)).boundary.kind)) return false
      const oriented = start ? points : points.toReversed(), end = oriented[0]!, normal = normals[nearestSide(node, end)]
      const depth = normal.x === 0 ? read.shape(node).height : read.shape(node).width
      return oriented.some(point => (point.x - end.x) * normal.x + (point.y - end.y) * normal.y < -depth - 1)
    }).length
  // The other captions this caption meets at its preferred seat or midpoint,
  // where the caption pass first seats it and from where it parts pills
  // that meet (measureLabelConflicts).
  const captionClashes = (edge: Edge, route: readonly Point[], preferred?: Point): number => {
    const trial = read.captionTrial(edge, route, preferred)
    const rest = edges.filter(other => other !== edge)
    chargeWork?.(edges.length)
    return trial(rest)
  }
  const routeLength = (route: readonly Point[]) => route.reduce((sum, point, index) => index ? sum + Math.abs(point.x - route[index - 1]!.x) + Math.abs(point.y - route[index - 1]!.y) : 0, 0)
  const returns: Array<{ edge: Edge; source: Node; target: Node; crossings: number; alternate?: PortSide; wrapped?: { side: PortSide; point: Point } }> = []
  let repairs = 0
  for (const edge of edges) {
    if (read.edge(edge).source === read.edge(edge).target || read.edge(edge).style === 'invisible' || read.points(edge).length < 2 || read.skip(edge)) continue
    const source = nodeMap.get(read.edge(edge).source), target = nodeMap.get(read.edge(edge).target)
    let invalid = read.invalid(edge, undefined, source, target), faults = seatFaults(edge, read.points(edge), source, target)
    if (invalid === 0 && faults === 0 && wraps(edge, read.points(edge), source, target) === 0) continue
    let points = read.points(edge)
    for (const start of [true, false]) {
      const node = start ? source : target
      const one = read.approachTrial(edge, points)
      const alone: [Node | undefined, Node | undefined] = start ? [node, undefined] : [undefined, node]
      const wrapOnly = node !== undefined && one(...alone) === 0 && seatFaults(edge, points, ...alone) === 0
      if (node === undefined || wrapOnly && wraps(edge, points, ...alone) === 0) continue
      const oriented = start ? points : points.toReversed()
      const end = oriented[0]!
      const profile = shapeRoutingProfile(read.shape(node)), ports = profile.sides
      const own = nearestSide(node, end)
      // An end that only has a seating fault (it meets the outline outward,
      // past the arrival angle or on another arrowhead) is the arrival rule's
      // to move, onto a seat that adds nothing the rubric counts. An end from
      // inside, along the border or off the outline keeps the original
      // repair: its own point re-entered square, else the first cardinal
      // port in order that works.
      const steepOnly = isOutwardShapeApproach(read.shape(node), end, oriented[1]!, PORT_TOLERANCE) === true
      const candidates: Array<{ port: Point; side: keyof typeof normals }> = [{ port: end, side: own }]
      for (const side of [own, 'N', 'S', 'E', 'W'] as const) {
        const port = ports[side].preferred
        if (!candidates.some(candidate => candidate.port.x === port.x && candidate.port.y === port.y)) candidates.push({ port, side })
      }
      // When the cardinal ports are taken, a seat a slot pitch or more along
      // a face, where an end still meets the outline within the approach
      // rule, nearest the end first.
      const spread: typeof candidates = []
      if (steepOnly) for (const side of [own, 'N', 'S', 'E', 'W'] as const) {
        const port = ports[side].preferred, across: 'x' | 'y' = side === 'N' || side === 'S' ? 'x' : 'y'
        for (let step = 1; step <= 4; step++) for (const sign of [-1, 1]) {
          const seat = pointOnRoutingBoundary(profile.boundary, side, port[across] + sign * step * ARRIVAL_SLOT_PITCH)
          if (!seat || isOutwardShapeApproach(read.shape(node), seat, { x: seat.x + normals[side].x * TERMINAL_STUB, y: seat.y + normals[side].y * TERMINAL_STUB }, PORT_TOLERANCE, start ? read.edge(edge).hasArrowStart : read.edge(edge).hasArrowEnd) === false) continue
          if (!candidates.some(candidate => Math.abs(candidate.port.x - seat.x) < 0.5 && Math.abs(candidate.port.y - seat.y) < 0.5)) spread.push({ port: seat, side })
        }
      }
      spread.sort((a, b) => Math.hypot(a.port.x - end.x, a.port.y - end.y) - Math.hypot(b.port.x - end.x, b.port.y - end.y))
      candidates.push(...spread)
      const endKind = start ? 'start' as const : 'end' as const
      const marked = (other: Edge) => start ? read.edge(other).hasArrowStart : read.edge(other).hasArrowEnd
      // Another end on this node it may not share keeps a slot pitch apart:
      // two arrowheads (or an arrowhead and a bare end) stay distinct. With
      // merging turned off (read.mergeEdges: false) no two ends share a seat.
      const landsApart = (seat: Point): boolean => (incident.get(read.id(node)) ?? []).every(other => {
        if (other === edge || read.edge(other).style === 'invisible' || read.points(other).length < 2) return true
        return [[read.edge(other).source, read.points(other)[0]!, 'start'], [read.edge(other).target, read.points(other).at(-1)!, 'end']].every(([id, point, otherEnd]) => {
          if (id !== read.id(node)) return true
          const gap = Math.hypot((point as Point).x - seat.x, (point as Point).y - seat.y)
          if (gap >= MIN_ARRIVAL_SLOT_PITCH) return true
          return read.mergeEdges && gap < 0.5 && otherEnd === endKind && (marked(edge) && marked(other) ? read.shares(edge, other, endKind) : read.edge(other).source === read.edge(edge).source && read.edge(other).target === read.edge(edge).target)
        })
      })
      // A too-steep end's seat is kept only when the rubric finds nothing new
      // against it: no added crossing, no shared or touching run with another
      // route, no run under a group's title, and no other caption newly met.
      // Every count is of pairs with this route; a trial re-measures only
      // the routes beside the runs it changes (localTrialScope).
      const before = steepOnly ? local.baseline(edge, points) : undefined
      // The far end's node, unless the route already runs behind it.
      const farNode = start ? target : source, farShape = farNode === undefined ? undefined : read.shape(farNode)
      const farHeld = farShape !== undefined && routeBehindOwnEnd(points, start ? undefined : farShape, start ? farShape : undefined) ? undefined : farShape
      const others = new Set([start ? read.edge(edge).target : read.edge(edge).source])
      let repaired: Point[] | undefined
      // The end's own point re-entered square is kept whenever it works;
      // otherwise a too-steep end tries every seat and the route with the
      // fewest crossings wins, a cardinal port before a spread seat.
      let best: { route: Point[]; crossings: number; length: number } | undefined
      const cardinal = candidates.length - spread.length
      for (const [index, { port, side }] of candidates.entries()) {
        if (best && (index === 1 || !steepOnly)) break
        // No route has fewer than 0 crossings, and none from this seat ranks
        // before `least`: its index, or the distance its ends are apart.
        const least = index < cardinal ? index : 1e6 + Math.abs(port.x - oriented.at(-1)!.x) + Math.abs(port.y - oriented.at(-1)!.y)
        if (best?.crossings === 0 && least >= best.length) continue
        if (steepOnly && !landsApart(port)) continue
        const normal = normals[side], along: 'x' | 'y' = normal.x === 0 ? 'y' : 'x', cross: 'x' | 'y' = along === 'x' ? 'y' : 'x'
        const sign = normal[along]
        tailSearch: for (let j = 1; j < oriented.length; j++) {
          const beyond = oriented[j]!
          if (!outsideBox(beyond, node)) continue
          const at = (main: number, side_: number): Point => (along === 'x' ? { x: main, y: side_ } : { x: side_, y: main })
          const gap = (beyond[along] - port[along]) * sign
          // An elbow onto the point; a halfway jog, which keeps the point's
          // own arrival along the same axis (it may be the far endpoint);
          // or a stub out of the side first when the point is not beyond it.
          // A seated end's last run holds its whole marker and corner
          // (terminalHookLength), so the arrowhead never sits on the bend.
          const stub = steepOnly ? read.hook(edge, endKind) : TERMINAL_STUB
          const tails = gap >= stub
            ? [[port, at(beyond[along], port[cross]), beyond], ...(steepOnly && gap / 2 < stub ? [] : [[port, at(port[along] + sign * gap / 2, port[cross]), at(port[along] + sign * gap / 2, beyond[cross]), beyond]])]
            : [[port, at(port[along] + sign * stub, port[cross]), at(port[along] + sign * stub, beyond[cross]), beyond]]
          for (const tail of tails) {
            const trial = simplifyPolyline([...tail, ...oriented.slice(j + 1)])
            const route = start ? trial : trial.toReversed()
            if (!simpleOrthogonal(route)) continue
            const near = local.nodesNear(route)
            if (!read.clearNodes(tail.slice(1), near, others)) continue
            if (near.some(other => read.id(other) !== read.edge(edge).source && read.id(other) !== read.edge(edge).target && route.some((point, index) => index > 0 && segmentThroughShape(route[index - 1]!, point, read.shape(other))))) continue
            // Nor behind its own ends: only the segment at each port meets
            // one. The end being seated answers for its own node, and for
            // the far end's node when the route did not already run behind
            // it. A route that did is the far end's to mend: its own seat
            // (mermaid#5060's C --> D, whose source seat kept the old run
            // behind D that D's seat then replaced), else certification.
            if (routeBehindOwnEnd(route, start ? read.shape(node) : farHeld, start ? farHeld : read.shape(node))) continue
            if (!routeClearsTitleBandsGeometry(route, read)) continue
            // No seat may run the route along its own ends' borders or wrap
            // it round its own card (the audit's edge-along-own-border).
            if (read.ownBorder(route, source, target)) continue
            // A broken end must leave fewer broken ends; an end with a seating
            // fault may break none and must leave fewer seating faults.
            const trialInvalid = read.invalid(edge, route, source, target)
            if (steepOnly ? trialInvalid > invalid || (wrapOnly ? seatFaults(edge, route, source, target) > faults : seatFaults(edge, route, source, target) >= faults) : trialInvalid >= invalid) continue
            // A tail ending at the far endpoint re-draws its arrival too: that
            // arrival must then meet the approach rule, never trade one bad
            // end for another (a shaft from inside the far card).
            const far = start ? target : source, farEnd = trial.at(-1)!, farNext = trial.at(-2)!, oldNext = oriented.at(-2)!
            if (far !== undefined && j === oriented.length - 1 && (farNext.x !== oldNext.x || farNext.y !== oldNext.y)
              && read.farFaults(edge, farNext, farEnd, far) > 0) continue
            // Among cardinal ports, their order (own side first); among spread
            // seats, the shortest route.
            const found = before ? local.findings(before, route, before.crossings - (wrapOnly ? 1 : 0)) : undefined
            if (before && (!found || found.titles > before.titles || found.captions > before.captions)) continue
            // A broken end takes the first route that works: nothing to rank.
            const crossings = found ? found.crossings : 0, length = index < cardinal ? index : 1e6 + routeLength(route)
            if (!best || crossings < best.crossings || crossings === best.crossings && length < best.length - 1e-6) best = { route, crossings, length }
            break tailSearch
          }
        }
      }
      repaired = best?.route
      // A wrapped end's caption may meet no more captions on the new route
      // than on the old: parted from them, it would leave its route.
      if (repaired && wrapOnly && read.edge(edge).label && captionClashes(edge, repaired) > captionClashes(edge, points)) repaired = undefined
      if (!repaired) {
        // A wrapped arrival may have no useful seat on the fixed pitch:
        // the only opening beside a card can lie between two samples. If
        // the source lies wholly beyond a perpendicular face, consider a
        // joint departure and arrival there, after its peers settle.
        if (!start && wrapOnly && before?.crossings && !invalid && !faults && points.length > 4
          && source !== undefined && !read.edge(edge).hasArrowStart && read.edge(edge).hasArrowEnd) {
          const a = read.shape(source), b = read.shape(node)
          const alternate = normals[own].x
            ? a.y + a.height < b.y ? 'N' : a.y > b.y + b.height ? 'S' : undefined
            : a.x + a.width < b.x ? 'W' : a.x > b.x + b.width ? 'E' : undefined
          if (alternate) returns.push({ edge, source, target: node, crossings: before.crossings, alternate })
        }
        continue
      }
      // Retain the original wrapped seat as a projection for the opposite
      // face. A shorter return can use that gap or the newly seated end
      // once peers settle (mermaid-rs-renderer#29).
      if (!start && wrapOnly && best && best.crossings > 0 && repaired.length > 4 && source !== undefined && !read.edge(edge).hasArrowStart) {
        returns.push({ edge, source, target: node, crossings: best.crossings, wrapped: { side: own, point: end } })
      }
      read.moved(wrapOnly ? 'wrapped' : steepOnly ? 'tooSteep' : 'broken')
      points = repaired
      invalid = read.invalid(edge, points, source, target)
      faults = seatFaults(edge, points, source, target)
    }
    if (read.pointsReference(points) === read.pointsReference(read.points(edge))) continue
    read.publish(edge, points, source, target)
    repairs++
  }
  // Changing a departure while seating arrivals can force a later peer
  // into a longer detour. Revisit the return once all seats settle.
  // If a peer already removed some of the crossings, accept only a
  // shortcut that clears all the remaining ones (#29).
  for (const { edge, source, target, crossings, alternate, wrapped } of returns) {
    const points = read.points(edge), side = alternate ?? nearestSide(target, points.at(-1)!)
    const current = local.baseline(edge, points)
    if (!current.crossings || current.crossings > crossings) continue
    const departure = shapeRoutingProfile(read.shape(source)).sides[side].preferred
    const along = normals[side].x === 0 ? 'y' : 'x', sign = normals[side][along]
    const old = points.at(-1)!, canonical = shapeRoutingProfile(read.shape(target)).sides[side].preferred
    const others = new Set([read.id(source), read.id(target)])
    const obstacles = { nodes, id: read.id, box: read.shape }
    const turn = points.at(-2)!
    // Keep a clean final shaft. Moving a valid off-centre seat farther
    // around the curve can turn the arrowhead into the painted outline.
    const centred = old.x === canonical.x && old.y === canonical.y
    const reseat = alternate || current.crossings < crossings && !centred
      && !segmentClearOfGeometryNodes(turn, old, obstacles, others, ROUTE_BORDER_CLEARANCE, chargeWork)
    const end = reseat ? openArrival(read, edge, departure, target, side, along, sign, incident.get(read.id(target)) ?? []) : old
    if (!end) continue
    const lane = sign * Math.max(sign * end[along] + read.hook(edge, 'end'), sign * departure[along] + read.hook(edge, 'start'))
    const facing = wrapped && facingReturn(read, edge, source, target, wrapped, incident.get(read.id(target)) ?? [])
    const route = facing ?? [departure, { ...departure, [along]: lane }, { ...end, [along]: lane }, end]
    const from = route[0]!
    const preferred = facing && calculatePathMidpoint(facing.slice(2, 4))
    chargeWork?.(points.length + route.length)
    if (routeLength(route) >= routeLength(points) || !simpleOrthogonal(route, chargeWork)) continue
    if (!returnSeatFree(read, edge, read.id(source), from, incident.get(read.id(source)) ?? [])) continue
    if (read.farFaults(edge, route[1]!, from, source) || routeBehindOwnEnd(route, read.shape(source), read.shape(target))
      || read.ownBorder(route, source, target) || read.invalid(edge, route, source, target) || seatFaults(edge, route, source, target)
      || !read.clearNodes(route, local.nodesNear(route), new Set([read.id(source), read.id(target)])) || !routeClearsTitleBandsGeometry(route, read)) continue
    const requireClear = !!alternate || !!facing || current.crossings !== crossings
    if (requireClear) {
      // The two-bend shortcut seats its caption at the route's midpoint.
      // The facing return checked its own transverse leg instead.
      if (!facing && read.edge(edge).label) {
        const pill = read.pill(edge)
        if (!pill) continue
        const cross = along === 'x' ? 'y' : 'x'
        const centre = calculatePathMidpoint(route)[cross]
        const room = Math.min(Math.abs(centre - from[cross]), Math.abs(centre - end[cross]))
        const half = (cross === 'x' ? pill.width : pill.height) / 2
        const halo = labelHaloPadding(read.edge(edge), read.style)
        if (half + halo + (read.style.edgeBendRadius ?? 0) > room) continue
        const depth = (along === 'x' ? pill.width : pill.height) / 2 + halo
        const limit = along === 'x' ? pointBounds(points).maxX : pointBounds(points).maxY
        if (lane - depth < 0 || lane + depth > limit) continue
      }
      // A retained face centre already owns its last straight run. Check
      // the extension against the larger margin, preserving the old run.
      const cross = along === 'x' ? 'y' : 'x'
      const retained = centred && !reseat && !facing && turn[cross] === old[cross] && sign * (turn[along] - old[along]) > 0
      if (route.some((b, i) => i && !segmentClearOfGeometryNodes(route[i - 1]!, retained && b === old ? turn : b, obstacles, others, ROUTE_BORDER_CLEARANCE, chargeWork))) continue
    }
    const found = local.findings(current, route, requireClear ? 0 : crossings - 1)
    if (!found || found.titles > current.titles || found.captions > current.captions) continue
    if (read.edge(edge).label && captionClashes(edge, route, preferred) > captionClashes(edge, points)) continue
    read.publish(edge, route, source, target, preferred)
    if (alternate) { read.moved('wrapped'); repairs++ }
  }
  return repairs
}

// An arrival and a departure can share a face. Check both ends of every
// incident route, including ends without an arrow or a straight first run.
function returnSeatFree<Node, Edge, Group>(read: InwardApproachRead<Node, Edge, Group>, edge: Edge,
  node: string, seat: Point, peers: readonly Edge[]): boolean {
  read.chargeWork?.(peers.length)
  const apart = (point: Point) => Math.hypot(point.x - seat.x, point.y - seat.y) >= MIN_ARRIVAL_SLOT_PITCH
  return peers.every(other => {
    if (other === edge || read.edge(other).style === 'invisible') return true
    const route = read.points(other)
    return route.length < 2 || (read.edge(other).source !== node || apart(route[0]!)) && (read.edge(other).target !== node || apart(route.at(-1)!))
  })
}

/** A wrapped return can face its source between two outgoing runs instead.
 * Project the old seat through the target, place the new arrival midway
 * between the bracketing runs and turn halfway from the outer run's bend
 * to the source. The transverse leg has room for the caption away from
 * the parallel runs. */
function facingReturn<Node, Edge, Group>(read: InwardApproachRead<Node, Edge, Group>, edge: Edge, source: Node, target: Node,
  wrapped: { side: PortSide; point: Point }, peers: readonly Edge[]): Point[] | undefined {
  const { side, point } = wrapped
  const facing = side === 'N' ? 'S' : side === 'S' ? 'N' : side === 'E' ? 'W' : 'E'
  const along = side === 'N' || side === 'S' ? 'y' : 'x', cross = along === 'x' ? 'y' : 'x'
  const sign = facing === 'S' || facing === 'E' ? 1 : -1
  const box = read.shape(source), data = read.edge(edge)
  if (point[cross] <= box[cross] || point[cross] >= box[cross] + (cross === 'x' ? box.width : box.height)) return
  if (data.inlineStyle?.['stroke-width'] || data.endMarker && data.endMarker !== 'arrow') return
  const near = shapeRoutingProfile(box), far = shapeRoutingProfile(read.shape(target))
  const middle = far.sides[facing].preferred, limit = near.sides[side].preferred[along]
  if (sign * (limit - middle[along]) <= read.hook(edge, 'end')) return
  const step = point[cross] < middle[cross] ? -1 : 1
  const departure = cross === 'x' ? step < 0 ? 'W' : 'E' : step < 0 ? 'N' : 'S'
  const from = near.sides[departure].preferred
  let outer: Point | undefined, left = -Infinity, right = Infinity
  read.chargeWork?.(peers.length)
  for (const peer of peers) {
    if (peer === edge || read.edge(peer).style === 'invisible' || read.edge(peer).source !== read.id(target)) continue
    const [seat, bend] = read.points(peer)
    if (!seat || !bend || bend[cross] !== seat[cross] || sign * (bend[along] - seat[along]) <= 0) continue
    const distance = step * (seat[cross] - point[cross])
    if (distance <= 0) left = Math.max(left, distance)
    if (distance > 0 && distance < right) { right = distance; outer = bend }
  }
  if (!outer || !Number.isFinite(left) || right - left < 2 * MIN_ARRIVAL_SLOT_PITCH || sign * (limit - outer[along]) <= 0) return
  const centre = point[cross] + step * (left + right) / 2
  const band = curvedFaceBand(read.shape(target), facing)
  if (!band || centre < band[0] || centre > band[1]) return
  const to = pointOnRoutingBoundary(far.boundary, facing, centre)
  const lane = (limit + outer[along]) / 2, out = from[cross] + step * read.hook(edge, 'start')
  if (!to || sign * (lane - to[along]) < read.hook(edge, 'end')) return
  if (!returnSeatFree(read, edge, data.target, to, peers)) return
  if (data.label) {
    const pill = read.pill(edge), halo = labelHaloPadding(data, read.style)
    if (!pill || Math.abs(out - centre) < (cross === 'x' ? pill.width : pill.height) + 2 * (halo + (read.style.edgeBendRadius ?? 0))
      || Math.abs(limit - outer[along]) < (along === 'x' ? pill.width : pill.height) + 2 * halo) return
  }
  return [from, { ...from, [cross]: out }, { ...from, [along]: lane, [cross]: out }, { ...to, [along]: lane }, to]
}

/**
 * Project obstacles along the new arrival shaft onto its curved face's
 * angular band. When the middle is blocked, propose the midpoint of the
 * widest remaining interval. Only one complete route goes to the usual
 * endpoint, crossing and caption checks.
 */
function openArrival<Node, Edge, Group>(read: InwardApproachRead<Node, Edge, Group>, edge: Edge, from: Point, target: Node, side: PortSide, along: 'x' | 'y', sign: number, peers: readonly Edge[]): Point | undefined {
  const body = read.shape(target), band = curvedFaceBand(body, side), data = read.edge(edge)
  if (!band || data.inlineStyle?.['stroke-width'] || data.endMarker && data.endMarker !== 'arrow') return
  const profile = shapeRoutingProfile(body), middle = profile.sides[side].preferred
  const cross = along === 'x' ? 'y' : 'x', span = along === 'x' ? 'width' : 'height', width = along === 'x' ? 'height' : 'width'
  // Measure depth outwards from the front of the target. A seat off the
  // centreline can only start farther back and turn no farther out.
  const near = -body[span] / 2, far = Math.max(read.hook(edge, 'end'), sign * (from[along] - middle[along]) + read.hook(edge, 'start'))
  const pen = (read.style.lineWidth ?? 1) * (data.style === 'thick' ? 1 : 0.5)
  // Terminal clearance also leaves a visible straight shaft before the
  // glyph. That part needs only the shaft clearance, not the head's.
  const head = graphEdgeTerminalClearance(data, read.style).end - VISIBLE_SHAFT
  const blocked: { lo: number; hi: number }[] = []
  read.chargeWork?.(read.nodes.length + peers.length)
  for (const node of read.nodes) {
    if (read.id(node) === data.source || node === target) continue
    const box = read.shape(node), border = (read.style.nodeLineWidth ?? 1) / 2
    const front = sign * (box[along] - middle[along]), back = front + sign * box[span]
    const lo = Math.min(front, back), hi = Math.max(front, back)
    const pad = Math.max(ROUTE_BORDER_CLEARANCE, border + pen, lo <= head + border ? head + border : 0)
    if (lo > far + pad || hi < near - pad || box[cross] - pad >= band[1] || box[cross] + box[width] + pad <= band[0]) continue
    if (box.inlineStyle?.['stroke-width']) return
    blocked.push({ lo: box[cross] - pad, hi: box[cross] + box[width] + pad })
  }
  if (!blocked.some(gap => gap.lo <= middle[cross] && middle[cross] <= gap.hi)) return
  // Include peers just across the midline too: on a narrow face they
  // can still lie within one slot of the chosen seat.
  for (const peer of peers) {
    if (peer === edge || read.edge(peer).style === 'invisible') continue
    const points = read.points(peer)
    for (const p of [read.edge(peer).source === data.target && points[0], read.edge(peer).target === data.target && points.at(-1)]) {
      if (p && sign * (p[along] - middle[along]) >= near - MIN_ARRIVAL_SLOT_PITCH) blocked.push({ lo: p[cross] - MIN_ARRIVAL_SLOT_PITCH, hi: p[cross] + MIN_ARRIVAL_SLOT_PITCH })
    }
  }
  blocked.push({ lo: band[1], hi: band[1] })
  chargeComparisons(blocked, (a, b) => a.lo - b.lo, () => read.chargeWork?.(1))
  let left = band[0], best = 0, at = 0
  for (const { lo, hi } of blocked) {
    if (lo - left > best) { best = lo - left; at = (lo + left) / 2 }
    left = Math.max(left, hi)
    if (left >= band[1]) break
  }
  return best > 0 ? pointOnRoutingBoundary(profile.boundary, side, at) ?? undefined : undefined
}

/** The outlines whose faces curve, where an end can meet a face too steeply. */
const CURVED_BOUNDARIES: ReadonlySet<string> = new Set(['ellipse', 'stadium', 'cylinder'])

type Bounds = { minX: number; minY: number; maxX: number; maxY: number }
const boundsOfPoints = new WeakMap<readonly Point[], Bounds>()

function pointBounds(points: readonly Point[]): Bounds {
  let bounds = boundsOfPoints.get(points)
  if (bounds) return bounds
  bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const point of points) {
    bounds.minX = Math.min(bounds.minX, point.x); bounds.maxX = Math.max(bounds.maxX, point.x)
    bounds.minY = Math.min(bounds.minY, point.y); bounds.maxY = Math.max(bounds.maxY, point.y)
  }
  boundsOfPoints.set(points, bounds)
  return bounds
}

const boundsMeet = (a: Bounds, b: Bounds, margin: number): boolean =>
  a.minX <= b.maxX + margin && b.minX <= a.maxX + margin && a.minY <= b.maxY + margin && b.minY <= a.maxY + margin

/** Some run of `a` and some run of `b` have boxes within TRIAL_REACH: only
 * then can the two routes cross, touch or share a run. */
function runsMeet(a: readonly Point[], b: readonly Point[]): boolean {
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!, q = a[i]!
    const minX = Math.min(p.x, q.x) - TRIAL_REACH, maxX = Math.max(p.x, q.x) + TRIAL_REACH, minY = Math.min(p.y, q.y) - TRIAL_REACH, maxY = Math.max(p.y, q.y) + TRIAL_REACH
    for (let j = 1; j < b.length; j++) {
      const r = b[j - 1]!, s = b[j]!
      if (Math.max(r.x, s.x) >= minX && Math.min(r.x, s.x) <= maxX && Math.max(r.y, s.y) >= minY && Math.min(r.y, s.y) <= maxY) return true
    }
  }
  return false
}

/** Reach beyond a route's box within which another item can still meet it:
 * route contact (ROUTE_CONTACT_RADIUS) and node clearance are one pixel. */
const TRIAL_REACH = 2

interface TrialFindings { crossings: number; routes: number; titles: number; captions: number }

/** The current route of an end being seated, its findings, and its findings
 * against each route beside it. */
interface TrialBaseline<Edge> extends TrialFindings {
  edge: Edge
  points: readonly Point[]
  runs: ReadonlySet<string>
  pairs: ReadonlyMap<Edge, { crossings: number; routes: number }>
}

const runKeys = (points: readonly Point[]): string[] =>
  points.slice(1).map((point, index) => `${points[index]!.x},${points[index]!.y},${point.x},${point.y}`)

/** The runs of `points` that `other` does not have, as two-point routes. */
function runsNotIn(points: readonly Point[], other: ReadonlySet<string>): Point[][] {
  return runKeys(points).flatMap((key, index) => other.has(key) ? [] : [[points[index]!, points[index + 1]!]])
}

/**
 * The rubric's findings against one trial route, measured on what the route
 * can meet. Each count is a sum over pairs with the trial route: proper
 * crossings (countEdgeCrossings), route pairs that share or touch a run
 * (measureRouteContacts), this route's runs under a group title
 * (compactnessFindings), and other captions it enters (measureLabelConflicts,
 * the edge's own caption being re-seated after a repair). A pair is decided
 * by its two members alone, and the pairs without the trial route are the
 * same before and after, so comparing these counts decides as the
 * whole-graph totals do.
 *
 * A route pair is decided by the runs of the two routes within reach of
 * each other (a crossing, its vertex's rays, a shared run, a touch and the
 * crossing that excuses it all lie there). The baseline measures the end's
 * current route against every route beside it; a trial re-measures only the
 * routes beside a run the trial adds or drops, and keeps the baseline's
 * result for the rest. Groups and captions are measured where the trial's
 * box meets them. Each item gets one box test per trial; `chargeWork`
 * counts one per trial and one per item measured exactly.
 */
function localTrialScope<Node, Edge, Group>(read: InwardApproachRead<Node, Edge, Group>) {
  const { nodes, edges, groups, chargeWork } = read
  const nodeBox = (node: Node): Bounds => ({ minX: read.shape(node).x, minY: read.shape(node).y, maxX: read.shape(node).x + read.shape(node).width, maxY: read.shape(node).y + read.shape(node).height })
  const nodeBoxes = new Map(nodes.map(node => [node, nodeBox(node)]))
  const flat: CompactnessGroup[] = []
  const visit = (group: Group, parentId?: string) => {
    const inside = (node: Node) => read.shape(node).x >= read.group(group).x && read.shape(node).y >= read.group(group).y && read.shape(node).x + read.shape(node).width <= read.group(group).x + read.group(group).width && read.shape(node).y + read.shape(node).height <= read.group(group).y + read.group(group).height
    const nested = new Set(read.children(group).flatMap(child => nodes.filter(node => read.shape(node).x >= read.group(child).x && read.shape(node).y >= read.group(child).y && read.shape(node).x + read.shape(node).width <= read.group(child).x + read.group(child).width && read.shape(node).y + read.shape(node).height <= read.group(child).y + read.group(child).height).map(node => read.id(node))))
    flat.push({ id: read.group(group).id, x: read.group(group).x, y: read.group(group).y, w: read.group(group).width, h: read.group(group).height, parentId, headerHeight: read.group(group).headerHeight ?? 0,
      members: read.group(group).nodeIds ?? nodes.filter(node => inside(node) && !nested.has(read.id(node))).map(node => read.id(node)) })
    for (const child of read.children(group)) visit(child, read.group(group).id)
  }
  for (const group of groups) visit(group)
  const children = new Map<string, CompactnessGroup[]>()
  for (const group of flat) if (group.parentId !== undefined) children.set(group.parentId, [...children.get(group.parentId) ?? [], group])
  const compactNodes = new Map(nodes.map(node => [read.id(node), { id: read.id(node), x: read.shape(node).x, y: read.shape(node).y, w: read.shape(node).width, h: read.shape(node).height }]))
  // A caption's pill, for its box test, as measureLabelConflicts places it.
  const pills = new WeakMap<object, { points: object; at: object | undefined; box: Bounds | undefined }>()
  const pillBox = (edge: Edge): Bounds | undefined => {
    const known = pills.get(read.key(edge))
    if (known && known.points === read.pointsReference(read.points(edge)) && known.at === read.anchorReference(read.label(edge))) return known.box
    const pill = read.pill(edge)
    const box = pill ? { minX: pill.x, minY: pill.y, maxX: pill.right, maxY: pill.bottom } : undefined
    pills.set(read.key(edge), { points: read.pointsReference(read.points(edge)), at: read.anchorReference(read.label(edge)), box })
    return box
  }
  /** The visible routes other than `edge` with a run within reach of a run of `runs`. */
  const routesBeside = (edge: Edge, runs: readonly (readonly Point[])[]): Edge[] => {
    if (runs.length === 0) return []
    const box = pointBounds(runs.flat())
    return edges.filter(other => other !== edge && read.edge(other).style !== 'invisible' && read.points(other).length >= 2
      && boundsMeet(pointBounds(read.points(other)), box, TRIAL_REACH) && runs.some(run => runsMeet(run, read.points(other))))
  }
  const pair = (edge: Edge, route: readonly Point[], other: Edge): { crossings: number; routes: number } => {
    const contacts = measureRouteContacts([
      { points: route, visible: true, ends: [read.edge(edge).source, read.edge(edge).target] },
      { points: read.points(other), visible: true, ends: [read.edge(other).source, read.edge(other).target] },
    ])
    return { crossings: read.pairCrossings(edge, route, other), routes: contacts.overlaps + contacts.touches }
  }
  /** Title runs and captions met: measured afresh, on what the route's box meets. */
  const titlesAndCaptions = (edge: Edge, route: readonly Point[]): { titles: number; captions: number } => {
    const box = pointBounds(route)
    const met = flat.filter(group => boundsMeet({ minX: group.x, minY: group.y, maxX: group.x + group.w, maxY: group.y + group.h }, box, TRIAL_REACH))
    const titles = met.length === 0 ? 0 : compactnessFindings({
      nodes: met.flatMap(group => group.members.flatMap(id => compactNodes.has(id) ? [compactNodes.get(id)!] : [])),
      edges: [{ id: 'trial', from: read.edge(edge).source, to: read.edge(edge).target, path: route.map(point => [point.x, point.y] as const) }],
      groups: [...new Set(met.flatMap(group => [group, ...children.get(group.id) ?? []]))],
    }).titleStripRoutes.length
    const captioned = edges.filter(other => {
      const pill = other !== edge && read.edge(other).label ? pillBox(other) : undefined
      return pill !== undefined && boundsMeet(pill, box, TRIAL_REACH)
    })
    const moved = read.captionFindingsTrial(edge, route)
    const captions = captioned.length === 0 ? 0 : moved(captioned)
    chargeWork?.(met.length + captioned.length)
    return { titles, captions }
  }
  return {
    /** The nodes whose box the route's box meets, within TRIAL_REACH. */
    nodesNear(route: readonly Point[]): Node[] {
      const box = pointBounds(route)
      return nodes.filter(node => boundsMeet(nodeBoxes.get(node)!, box, TRIAL_REACH))
    },
    baseline(edge: Edge, points: readonly Point[]): TrialBaseline<Edge> {
      const pairs = new Map<Edge, { crossings: number; routes: number }>()
      let crossings = 0, routes = 0
      for (const other of routesBeside(edge, runsNotIn(points, new Set()))) {
        const found = pair(edge, points, other)
        pairs.set(other, found)
        crossings += found.crossings; routes += found.routes
      }
      chargeWork?.(1 + pairs.size)
      return { edge, points, runs: new Set(runKeys(points)), pairs, crossings, routes, ...titlesAndCaptions(edge, points) }
    },
    /** `undefined` for a route with more than `allowed` crossings or more
     * contacts than the baseline. The totals start without the pairs measured
     * here and no pair adds less than nothing, so a total past its limit stays
     * past it and the rest need no measuring. */
    findings(base: TrialBaseline<Edge>, route: readonly Point[], allowed: number): TrialFindings | undefined {
      const changed = [...runsNotIn(route, base.runs), ...runsNotIn(base.points, new Set(runKeys(route)))]
      let crossings = base.crossings, routes = base.routes, measured = 0
      const beside = routesBeside(base.edge, changed)
      for (const other of beside) {
        const was = base.pairs.get(other)
        crossings -= was?.crossings ?? 0; routes -= was?.routes ?? 0
      }
      const refused = () => crossings > allowed || routes > base.routes
      while (measured < beside.length && !refused()) {
        const now = pair(base.edge, route, beside[measured++]!)
        crossings += now.crossings; routes += now.routes
      }
      chargeWork?.(1 + measured)
      return refused() ? undefined : { crossings, routes, ...titlesAndCaptions(base.edge, route) }
    },
  }
}

const JOG_LEVEL_GAP = 6

/** One traversal for both kinds of parallel contact. A pair can be
 * counted once for sharing a run and once for crowding another, even
 * when more than one run witnesses either kind. The two paths stay fixed
 * during the pair comparison. A zero gap asks for shared runs only. */
function parallelRunPairs<Edge>(read: Pick<ObstacleRouteRead<never, Edge, never>, 'edges' | 'edge' | 'points'>, involved: ReadonlySet<number>, gap: number): number {
  const { edges } = read
  let count = 0
  for (const i of involved) {
    const a = edges[i]!
    if (read.edge(a).style === 'invisible') continue
    const route = read.points(a)
    for (let j = 0; j < edges.length; j++) {
      const b = edges[j]!
      if (j === i || read.edge(b).style === 'invisible' || j < i && involved.has(j)) continue
      const other = read.points(b)
      let shared = false, crowded = gap === 0
      runs: for (let p = 1; p < route.length; p++) {
        const s = route[p - 1]!, t = route[p]!
        const vertical = Math.abs(s.x - t.x) <= 0.01, level = Math.abs(s.y - t.y) <= 0.01
        // A degenerate run cannot overlap by more than a pixel.
        if (vertical === level) continue
        const across = vertical ? 'x' : 'y', along = vertical ? 'y' : 'x'
        const lo = Math.min(s[along], t[along]), hi = Math.max(s[along], t[along])
        for (let q = 1; q < other.length; q++) {
          const u = other[q - 1]!, v = other[q]!
          if (!(Math.abs(u[across] - v[across]) <= 0.01)) continue
          const apart = Math.abs(s[across] - u[across])
          if (apart <= 0.5 ? shared : crowded || !(apart < gap)) continue
          if (!(Math.min(hi, Math.max(u[along], v[along])) - Math.max(lo, Math.min(u[along], v[along])) > 1)) continue
          count++
          if (apart <= 0.5) shared = true
          else crowded = true
          if (shared && crowded) break runs
        }
      }
    }
  }
  return count
}
