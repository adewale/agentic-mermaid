import type { Direction, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { DEFAULTS } from '../geometry.ts'
import { moveKeepsGroupContainment } from './shared.ts'
import { clipEdgeToShape, isOutwardShapeApproach } from '../../shape-clipping.ts'
import { HITCH_JOG, trimBoundaryEndpointRuns } from '../../route-contracts.ts'
import { captionRidesRun } from '../route-values.ts'
import { routePairContact } from '../route-lanes.ts'
import { ownsLayoutRouteInputs } from '../route-marker-clearance.ts'
import { routeNeighborhood } from '../route-neighborhood.ts'
import type { LabelMetricsStyle } from '../route-geometry.ts'

function outwardEndpoint(points: Point[], node: PositionedNode | undefined, start: boolean): boolean | undefined {
  if (!node) return undefined
  const index = start ? 0 : points.length - 1, step = start ? 1 : -1
  const endpoint = points[index]
  if (!endpoint) return false
  for (let next = index + step; next >= 0 && next < points.length; next += step) {
    const adjacent = points[next]!
    if (adjacent.x !== endpoint.x || adjacent.y !== endpoint.y) return isOutwardShapeApproach(node, endpoint, adjacent)
  }
  return false
}

/** ELK box contacts are trimmed and clipped later. Project that same order on
 * copies so a cosmetic snap cannot consume a repairable outward approach. */
function clippedEdge(edge: PositionedEdge, source?: PositionedNode, target?: PositionedNode): PositionedEdge {
  const projected = { ...edge, points: edge.points
    .filter((point, index) => index === 0 || point.x !== edge.points[index - 1]!.x || point.y !== edge.points[index - 1]!.y)
    .map(point => ({ ...point })) }
  trimBoundaryEndpointRuns(projected, source, target)
  if (source) projected.points = clipEdgeToShape(projected.points, source, true)
  if (target) projected.points = clipEdgeToShape(projected.points, target, false)
  return projected
}

/** The route clearance a cosmetic snap may not take from foreign routes or
 * from a terminal shaft. */
const SNAP_CLEARANCE = 4

/** Distance from a route segment's bounding box to a box (0 when they meet):
 * exact for the orthogonal segments ELK routes, a lower bound otherwise. */
function segmentBoxGap(a: Point, b: Point, x: number, y: number, width: number, height: number): number {
  const dx = Math.max(x - Math.max(a.x, b.x), 0, Math.min(a.x, b.x) - (x + width))
  const dy = Math.max(y - Math.max(a.y, b.y), 0, Math.min(a.y, b.y) - (y + height))
  return Math.hypot(dx, dy)
}

/** Length of a route's first nonzero segment from its `start` (or end). */
function terminalShaft(points: readonly Point[], start: boolean): number {
  const ordered = start ? points : points.toReversed()
  const end = ordered[0]
  if (!end) return 0
  const next = ordered.find(point => point.x !== end.x || point.y !== end.y)
  return next ? Math.hypot(next.x - end.x, next.y - end.y) : 0
}

const routeEntersBox = (points: readonly Point[], box: PositionedNode): boolean => points.slice(1).some((b, i) => {
  const a = points[i]!
  return Math.max(a.x, b.x) > box.x + 0.5 && Math.min(a.x, b.x) < box.x + box.width - 0.5
    && Math.max(a.y, b.y) > box.y + 0.5 && Math.min(a.y, b.y) < box.y + box.height - 0.5
})

/** Pairs of an axis-parallel segment of `points` and one of another visible
 * route that run alongside within the clearance. */
function runsAlongside(points: readonly Point[], self: PositionedEdge, edges: readonly PositionedEdge[]): number {
  let count = 0
  for (const other of edges) {
    if (other === self || other.style === 'invisible') continue
    for (let i = 1; i < points.length; i++) for (let j = 1; j < other.points.length; j++) {
      const p = points[i - 1]!, q = points[i]!, r = other.points[j - 1]!, s = other.points[j]!
      const axis = p.x === q.x && r.x === s.x ? 'y' : p.y === q.y && r.y === s.y ? 'x' : undefined
      if (!axis) continue
      const across = axis === 'y' ? 'x' : 'y'
      const overlap = Math.min(Math.max(p[axis], q[axis]), Math.max(r[axis], s[axis])) - Math.max(Math.min(p[axis], q[axis]), Math.min(r[axis], s[axis]))
      if (overlap > 0.5 && Math.abs(p[across] - r[across]) < SNAP_CLEARANCE) count++
    }
  }
  return count
}

/** Perpendicular jogs shorter than a hitch between two parallel runs. */
function hitchJogs(points: readonly Point[]): number {
  const runs = points.filter((point, index) => index === 0 || point.x !== points[index - 1]!.x || point.y !== points[index - 1]!.y)
  let count = 0
  for (let i = 2; i < runs.length - 1; i++) {
    const a = runs[i - 2]!, b = runs[i - 1]!, c = runs[i]!, d = runs[i + 1]!
    const horizontal = a.y === b.y && c.y === d.y && b.x === c.x, vertical = a.x === b.x && c.x === d.x && b.y === c.y
    if ((horizontal || vertical) && Math.hypot(c.x - b.x, c.y - b.y) < HITCH_JOG) count++
  }
  return count
}

const boxesOverlap = (a: PositionedNode, b: PositionedNode): boolean =>
  Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)

/** A moved node newly overlaps another node at that node's settled or
 * projected position. */
function moveOverlapsNode(after: PositionedNode, before: PositionedNode, nodes: readonly PositionedNode[], projected: ReadonlyMap<string, PositionedNode>): boolean {
  return nodes.some(other => {
    if (other.id === after.id) return false
    const placed = projected.get(other.id) ?? other
    return boxesOverlap(after, placed) && !boxesOverlap(before, other)
  })
}

/** Project the same endpoint adjustment for admission and commit. Retaining
 * zero-length points here matters: the next nonzero shaft may be a tangent. */
function shiftedEndpointPoints(edge: PositionedEdge, horizontal: boolean, sourceDelta?: number, targetDelta?: number): Point[] {
  const points = edge.points
  if (points.length < 2 || sourceDelta === undefined && targetDelta === undefined) return points
  const projected = points.map(point => ({ ...point }))
  const main = horizontal ? 'x' : 'y'
  const cross = horizontal ? 'y' : 'x'
  const carried = new Set<number>()
  for (const [delta, index, adjacent, beyond] of [[sourceDelta, 0, 1, 2], [targetDelta, projected.length - 1, projected.length - 2, projected.length - 3]] as const) {
    if (delta === undefined) continue
    const point = projected[index]!, neighbor = projected[adjacent]!
    const shaft = Math.abs(neighbor[main] - point[main])
    point[main] += delta
    if (neighbor[main] === point[main] - delta) {
      // An end entering across the snap axis (a side entry into a member of
      // a group laid out the other way) moves its whole straight run, up to
      // the turn before it: frankenmermaid#14's arrivals into CHANNELS keep
      // a point on the group border, beyond which the run would turn diagonal.
      const step = index === 0 ? 1 : -1
      neighbor[main] += delta
      for (let k = adjacent + step; k > 0 && k < projected.length - 1 && projected[k]![main] === point[main] - delta && !carried.has(k); k += step) {
        projected[k]![main] += delta
        carried.add(k)
      }
      continue
    }
    // A terminal shaft along the flow would shrink by the snap. When that
    // leaves it shorter than the clearance, the elbow and the run across the
    // flow before it move with the node, so the shaft keeps its length; the
    // run's far end is never a terminal. A run that carries the edge's
    // caption stays put: moving it would leave the caption off its route.
    const run = projected[beyond]
    if (neighbor[cross] !== point[cross] || Math.abs(neighbor[main] - point[main]) >= Math.min(shaft, SNAP_CLEARANCE)) continue
    if (!run || beyond === 0 || beyond === projected.length - 1 || run[main] !== neighbor[main] || carried.has(adjacent) || carried.has(beyond)) continue
    if (captionRidesRun(edge, points, Math.min(adjacent, beyond), Math.max(adjacent, beyond), main)) continue
    neighbor[main] += delta
    run[main] += delta
    carried.add(adjacent).add(beyond)
  }
  return projected
}

/**
 * ELK's orthogonal edge routing staggers nodes within the same layer to create
 * space for edge bends. This post-processing step groups nodes into layers and
 * snaps them to the same flow-axis coordinate (Y for TD/TB, X for LR/RL).
 *
 * Grouping uses proximity along the flow axis: within a layer, ELK's stagger
 * is always less than layerSpacing (bounded by edge routing channels), while
 * adjacent layers are separated by at least layerSpacing + nodeHeight.
 * A threshold of 0.75 * layerSpacing cleanly separates these cases.
 *
 * Directly connected nodes (sharing an edge) are never merged into the same
 * layer group as an additional safety check.
 *
 * Edge endpoints connected to shifted nodes are adjusted proportionally.
 * Intermediate bend points are left unchanged — edge bundling or clipping
 * will recalculate them afterwards — except an elbow whose terminal shaft
 * would otherwise shrink below the route clearance, which moves with it.
 *
 * Group frames are not refitted here, so a layer whose snap would carry a
 * member outside a frame that holds it keeps ELK's stagger.
 */
export function alignLayerNodes(
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  direction: Direction,
  groups: PositionedGroup[] = [],
  style?: LabelMetricsStyle,
): void {
  if (nodes.length === 0) return

  const isHorizontal = direction === 'LR' || direction === 'RL'

  // Build set of directly-connected node pairs.
  // Nodes connected by an edge must not be merged into the same layer.
  const connectedPairs = new Set<string>()
  // Peer routes stay in pre-pass geometry until the final endpoint write.
  // Each moving edge alone projects deltas from previously accepted layers.
  const owned = edges.length >= 16 && style && ownsLayoutRouteInputs(edges, style)
  let routes: ReturnType<typeof routeNeighborhood> | undefined
  const incident = owned ? undefined : new Map<string, PositionedEdge[]>()
  for (const edge of edges) {
    connectedPairs.add(`${edge.source}:${edge.target}`)
    connectedPairs.add(`${edge.target}:${edge.source}`)
    if (incident) for (const id of new Set([edge.source, edge.target])) {
      const entries = incident.get(id) ?? []
      entries.push(edge)
      incident.set(id, entries)
    }
  }
  const nodeMap = new Map(nodes.map(node => [node.id, node]))

  // ELK's stagger creates small gaps between adjacent nodes in the same layer
  // (typically edgeEdge spacing = 12px per routing channel). Adjacent layers
  // are separated by at least layerSpacing (48px). We use single-linkage
  // clustering: a node joins the current layer if the gap from the previous
  // node (in sorted order) is within threshold, AND it has no direct edge to
  // any node already in the layer.
  const THRESHOLD = DEFAULTS.layerSpacing * 0.6

  // Sort nodes by flow-axis position
  const sorted = [...nodes].sort((a, b) =>
    isHorizontal ? a.x - b.x : a.y - b.y
  )

  const layers: PositionedNode[][] = []
  let currentLayer: PositionedNode[] = [sorted[0]!]

  for (let i = 1; i < sorted.length; i++) {
    const pos = isHorizontal ? sorted[i]!.x : sorted[i]!.y
    const prevPos = isHorizontal ? sorted[i - 1]!.x : sorted[i - 1]!.y
    // Single-linkage: compare with previous node, not layer start
    const gap = pos - prevPos
    // Check if this node is connected to any node already in the current layer
    const hasEdgeToLayer = currentLayer.some(n =>
      connectedPairs.has(`${n.id}:${sorted[i]!.id}`)
    )
    if (gap <= THRESHOLD && !hasEdgeToLayer) {
      currentLayer.push(sorted[i]!)
    } else {
      layers.push(currentLayer)
      currentLayer = [sorted[i]!]
    }
  }
  layers.push(currentLayer)

  // Snap each layer's nodes to the layer's center position
  const deltas = new Map<string, number>() // nodeId → shift amount

  // A snapped node must not land on an already-routed corridor: edges were
  // routed against the PRE-snap positions, and a node moved onto a foreign
  // edge's path would occlude it (issue #25 rule 9 — no node movement after
  // routing without rerouting). Alignment is cosmetic; occlusion is a hard
  // defect, so a layer whose snap would cause one keeps ELK's stagger.
  // Nor may it crowd one: a foreign route brought closer than the route
  // clearance to the moved box, and closer than before, reads as running
  // along its border or as attached to it.
  const snapOccludes = (node: PositionedNode, newPos: number): boolean => {
    const nx = isHorizontal ? newPos : node.x
    const ny = isHorizontal ? node.y : newPos
    for (const edge of routes?.nearBox(nx, ny, nx + node.width, ny + node.height) ?? edges) {
      if (edge.source === node.id || edge.target === node.id || edge.style === 'invisible') continue
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!, b = edge.points[i]!
        const xLo = Math.min(a.x, b.x), xHi = Math.max(a.x, b.x)
        const yLo = Math.min(a.y, b.y), yHi = Math.max(a.y, b.y)
        if (xHi > nx + 0.5 && xLo < nx + node.width - 0.5 &&
          yHi > ny + 0.5 && yLo < ny + node.height - 0.5) {
          return true
        }
        const gap = segmentBoxGap(a, b, nx, ny, node.width, node.height)
        if (gap < SNAP_CLEARANCE && gap < segmentBoxGap(a, b, node.x, node.y, node.width, node.height) - 1e-6) return true
      }
    }
    return false
  }

  for (const layer of layers) {
    if (layer.length <= 1) continue

    const positions = layer.map(n => isHorizontal ? n.x : n.y)
    const min = Math.min(...positions)
    const max = Math.max(...positions)
    if (max - min <= 1) continue // Already aligned

    // Use the center of the range as the snap target
    const target = (min + max) / 2
    if (owned) routes ??= routeNeighborhood(edges)

    if (layer.some(node => {
      const oldPos = isHorizontal ? node.x : node.y
      return Math.abs(target - oldPos) > 0.5 && snapOccludes(node, target)
    })) continue

    const moves = new Map(layer.flatMap(node => {
      const delta = target - (isHorizontal ? node.x : node.y)
      return Math.abs(delta) > 0.5 ? [[node.id, delta] as const] : []
    }))
    const projectedNodes = new Map(layer.map(node => [node.id, {
      ...node, ...(isHorizontal ? { x: node.x + (moves.get(node.id) ?? 0) } : { y: node.y + (moves.get(node.id) ?? 0) }),
    }]))
    if (layer.some(node => !moveKeepsGroupContainment(node, projectedNodes.get(node.id)!, groups))) continue
    // Layers are clustered by flow-axis proximity alone, so a snap can carry
    // a node onto a node of a neighbouring layer. Overlap is a hard defect.
    if ([...moves.keys()].some(id => moveOverlapsNode(projectedNodes.get(id)!, nodeMap.get(id)!, nodes, projectedNodes))) continue
    const checked = new Set<PositionedEdge>()
    let breaksApproach = false
    for (const id of moves.keys()) {
      for (const edge of routes?.incident(id) ?? incident?.get(id) ?? []) {
        if (checked.has(edge) || edge.style === 'invisible') continue
        checked.add(edge)
        const before = { ...edge, points: shiftedEndpointPoints(edge, isHorizontal, deltas.get(edge.source), deltas.get(edge.target)) }
        const after = { ...edge, points: shiftedEndpointPoints(edge, isHorizontal,
          moves.get(edge.source) ?? deltas.get(edge.source), moves.get(edge.target) ?? deltas.get(edge.target)) }
        // A carried elbow must not land in another box, nor run alongside
        // another route where it did not.
        if (nodes.some(other => other.id !== edge.source && other.id !== edge.target
          && routeEntersBox(after.points, projectedNodes.get(other.id) ?? other) && !routeEntersBox(before.points, other))) breaksApproach = true
        const peers = routes?.nearRoute(before.points, after.points) ?? edges
        if (runsAlongside(after.points, edge, peers) > runsAlongside(before.points, edge, peers)) breaksApproach = true
        // Nor may a carried elbow shorten a jog into a hitch.
        if (hitchJogs(after.points) > hitchJogs(before.points)) breaksApproach = true
        // Nor may it meet an unrelated route end to end or at a corner.
        if (peers.some(other => other !== edge && other.style !== 'invisible'
          && routePairContact(after.points, edge, other) > routePairContact(before.points, edge, other))) breaksApproach = true
        let clippedBefore: PositionedEdge | undefined, clippedAfter: PositionedEdge | undefined
        for (const start of [true, false]) {
          const endpoint = start ? edge.source : edge.target
          const node = nodeMap.get(endpoint), projected = projectedNodes.get(endpoint) ?? node
          let wasOutward = outwardEndpoint(before.points, node, start), remainsOutward: boolean | undefined
          if (wasOutward === true) remainsOutward = outwardEndpoint(after.points, projected, start)
          else {
            clippedBefore ??= clippedEdge(before, nodeMap.get(edge.source), nodeMap.get(edge.target))
            clippedAfter ??= clippedEdge(after, projectedNodes.get(edge.source) ?? nodeMap.get(edge.source), projectedNodes.get(edge.target) ?? nodeMap.get(edge.target))
            wasOutward = outwardEndpoint(clippedBefore.points, node, start)
            remainsOutward = outwardEndpoint(clippedAfter.points, projected, start)
          }
          if (wasOutward === true && remainsOutward !== true) breaksApproach = true
          // A shaft whose elbow could not move with it (no run across the
          // flow to carry) is left shorter by the snap: below the clearance
          // it carries no arrowhead run.
          const shaftAfter = terminalShaft(after.points, start)
          if (shaftAfter < SNAP_CLEARANCE && shaftAfter < terminalShaft(before.points, start) - 1e-6) breaksApproach = true
        }
      }
    }
    // Alignment is cosmetic. Preserve the complete layer and its existing
    // route when snapping would consume or reverse an outward terminal stub.
    if (breaksApproach) continue

    for (const node of layer) {
      const oldPos = isHorizontal ? node.x : node.y
      const delta = target - oldPos
      if (Math.abs(delta) > 0.5) {
        if (isHorizontal) {
          node.x = target
        } else {
          node.y = target
        }
        deltas.set(node.id, delta)
      }
    }
  }

  if (deltas.size === 0) return

  // Adjust edge endpoints to match shifted node positions
  for (const edge of edges) {
    edge.points = shiftedEndpointPoints(edge, isHorizontal, deltas.get(edge.source), deltas.get(edge.target))
  }
}
