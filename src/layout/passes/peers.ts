import type { MermaidGraph, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { countEdgeCrossings } from '../../layout-rubric.ts'
import { labelRectangle, PORT_EXACT } from '../../route-contracts.ts'
import type { LabelMetricsStyle } from '../../route-contracts.ts'
import { graphEdgeMarkerPaintRegions } from '../../graph-connectors.ts'
import { isOutwardShapeApproach, trimOccludedShapeEndpoint } from '../../shape-clipping.ts'
import { STROKE_WIDTHS, type ResolvedRenderStyle } from '../../styles.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import { DEFAULTS, graphReachability, layoutDebug, layoutEnvFlag, layoutFlow, nodeCrossCenter, nodeCrossStart, nodeMainStart } from '../geometry.ts'
import { positionedEdgeForwardish, sameFlowLayer, packFlowLayerCrossAxis, nodeInsideGroups, shiftNodeSetCross, crossShiftSafe } from './shared.ts'
import { reanchorOffOutlineEndpoints } from './obstacle-routing.ts'
import { edgeInk, finiteBox, type GraphPaintStyle } from '../graph-paint-support.ts'
import { nodePaintBounds } from '../../scene/bounds.ts'
import { formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { shapeOutline } from '../../shape-outline.ts'
import { withinLayoutPreferenceBudget, MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES, terminalHookLength } from '../route-geometry.ts'
import { captionRidesRun, shiftLabel } from '../route-values.ts'

/** Make room for a parent without changing any disconnected tree internally.
 * This is a bounded cross-axis packing proposal over complete painted supports;
 * unknown paint, containment, cycles or a negative position keep the old layout. */
function makeRoomForPeerCenter(
  hub: PositionedNode, delta: number, nodes: PositionedNode[], edges: PositionedEdge[],
  groups: PositionedGroup[], graph: MermaidGraph, style: GraphPaintStyle, beforeMove?: () => void,
): boolean {
  if (groups.length || graph.stateNotes?.length || graph.floatingStateNotes?.length || !withinLayoutPreferenceBudget(graph)
    || nodes.some(n => n.shape !== 'rectangle' || n.icon || n.image || n.semanticShape) || edges.some(e => e.label)) return false
  const adjacent = new Map(nodes.map(n => [n.id, [] as string[]]))
  const incoming = new Map<string, number>()
  for (const edge of edges) {
    if (edge.source === edge.target || !adjacent.has(edge.source) || !adjacent.has(edge.target)) return false
    const count = (incoming.get(edge.target) ?? 0) + 1
    if (count > 1) return false
    incoming.set(edge.target, count)
    adjacent.get(edge.source)!.push(edge.target)
    adjacent.get(edge.target)!.push(edge.source)
  }
  const components: Array<{ ids: Set<string>; supports: Rectangle[]; offset: number }> = []
  const componentOf = new Map<string, number>()
  for (const node of nodes) {
    if (componentOf.has(node.id)) continue
    const ids = new Set([node.id]), queue = [node.id]
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor]!
      componentOf.set(id, components.length)
      for (const neighbor of adjacent.get(id)!) if (!ids.has(neighbor)) { ids.add(neighbor); queue.push(neighbor) }
    }
    // A weak component with one parent per node is a tree only at V-1 edges.
    if (edges.filter(e => ids.has(e.source)).length !== ids.size - 1) return false
    components.push({ ids, supports: [], offset: 0 })
  }
  if (components.length < 2) return false
  let remaining = MAX_PREFERENCE_NODES * MAX_PREFERENCE_EDGES
  const work = (units = 1) => (remaining -= units) >= 0
  if (edges.some(edge => !work(edge.points.length))) return false
  const stagedNodes = nodes.map(n => ({ ...n }))
  const stagedEdges = edges.map(e => ({ ...e, points: e.points.map(p => ({ ...p })), ...(e.labelPosition ? { labelPosition: { ...e.labelPosition } } : {}) }))
  const movedIds = new Set([hub.id])
  shiftNodeSetCross(movedIds, stagedNodes, stagedEdges, graph.direction, delta)
  try {
    for (const node of stagedNodes) {
      const piece = shapeOutline(node, { fill: node.inlineStyle?.fill ?? style.nodeFillColor ?? 'var(--_node-fill)',
        stroke: node.inlineStyle?.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)',
        strokeWidth: formatSvgNumericAttribute('stroke-width', node.inlineStyle?.['stroke-width'] ?? String(style.nodeLineWidth ?? STROKE_WIDTHS.innerBox)) }, style.cornerRadius)
      const bounds = nodePaintBounds({ kind: 'shape', id: node.id, role: 'node', geometry: piece.geometry, paint: piece.paint, ...(piece.childPaints ? { childPaints: piece.childPaints } : {}) })
      if (!finiteBox(bounds)) return false
      components[componentOf.get(node.id)!]!.supports.push(bounds)
    }
    for (const edge of stagedEdges) {
      const ink = edgeInk(edge, style, work)
      if (!ink) return false
      components[componentOf.get(edge.source)!]!.supports.push(...ink.shafts, ...ink.markers.map(m => m.bounds!), ...(ink.label ? [ink.label] : []))
    }
  } catch {
    // Unsupported written paint cannot justify an optional displacement.
    return false
  }
  const f = layoutFlow(graph.direction)
  const gap = DEFAULTS.nodeSpacing
  const lo = (b: Rectangle) => f.isHorizontal ? b.y : b.x
  const hi = (b: Rectangle) => f.isHorizontal ? b.bottom : b.right
  const mainLo = (b: Rectangle) => f.isHorizontal ? b.x : b.y
  const mainHi = (b: Rectangle) => f.isHorizontal ? b.right : b.bottom
  const anchor = components[componentOf.get(hub.id)!]!
  const settled = [anchor]
  const origin = nodeCrossCenter(hub, graph.direction)
  const start = (c: typeof anchor) => Math.min(...nodes.filter(n => c.ids.has(n.id)).map(n => nodeCrossCenter(n, graph.direction)))
  // Nearest components settle first; their whole trees move together and can
  // displace the next component, rather than severing its connecting routes.
  const pending = components.filter(c => c !== anchor).map(c => ({ c, position: start(c) }))
    .sort((a, b) => Math.abs(a.position - origin) - Math.abs(b.position - origin))
  for (const { c, position } of pending) {
    const sign = position < origin ? -1 : 1
    let clear = false
    while (!clear) {
      clear = true
      for (const prior of settled) for (const a of prior.supports) for (const b of c.supports) {
        if (!work()) return false
        if (mainHi(a) + gap <= mainLo(b) || mainHi(b) + gap <= mainLo(a)) continue
        if (hi(a) + prior.offset + gap <= lo(b) + c.offset || hi(b) + c.offset + gap <= lo(a) + prior.offset) continue
        c.offset = sign > 0 ? hi(a) + prior.offset + gap - lo(b) : lo(a) + prior.offset - gap - hi(b)
        clear = false
      }
    }
    if (c.offset) shiftNodeSetCross(c.ids, stagedNodes, stagedEdges, graph.direction, c.offset)
    settled.push(c)
  }
  if (stagedNodes.some(n => n.x < 0 || n.y < 0)) return false
  const beforeHub = stagedNodes.map(n => n.id === hub.id ? hub : n)
  if (!crossShiftSafe(movedIds, beforeHub, stagedEdges, graph.direction, delta, style)
    || countEdgeCrossings(stagedEdges) > countEdgeCrossings(edges)) return false
  beforeMove?.()
  for (let i = 0; i < nodes.length; i++) { nodes[i]!.x = stagedNodes[i]!.x; nodes[i]!.y = stagedNodes[i]!.y }
  for (let i = 0; i < edges.length; i++) { edges[i]!.points = stagedEdges[i]!.points; edges[i]!.labelPosition = stagedEdges[i]!.labelPosition }
  return true
}

/** Preserve existing paint witnesses; resizing is not a new label-placement pass. */
function peerPaintRemainsClear(before: PositionedNode[], nodes: PositionedNode[], edges: PositionedEdge[], graph: MermaidGraph, style: ResolvedRenderStyle): boolean {
  const intersects = (a: Rectangle, b: Rectangle): boolean =>
    Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1e-6
  const nodeBox = (node: PositionedNode): Rectangle => rectangleFromEdges(node.x, node.y, node.x + node.width, node.y + node.height)
  const beforeMap = new Map(before.map(node => [node.id, node]))
  const nodeMap = new Map(nodes.map(node => [node.id, node]))
  const labels = edges.flatMap(edge => {
    const pill = labelRectangle(edge, style)
    if (!pill) return []
    const halo = Math.max(4, style.lineWidth * (edge.style === 'thick' ? 2 : 1) * 2)
    return [inflateRectangle(pill, halo)]
  })
  for (const label of labels) {
    if (nodes.some((node, index) => intersects(label, nodeBox(node)) && !intersects(label, nodeBox(before[index]!)))) return false
  }

  for (const edge of edges) {
    const markers = graphEdgeMarkerPaintRegions(edge, style)
    if (markers.length === 0) continue
    // The endpoint repair removes the prefix now hidden by an enlarged box.
    // Project that same existing subpath before measuring its painted marker;
    // measuring the stale endpoint would reserve space inside the new node.
    let points = edge.points
    const source = nodeMap.get(edge.source), target = nodeMap.get(edge.target)
    if (source) points = trimOccludedShapeEndpoint(points, source, true)
    if (target) points = trimOccludedShapeEndpoint(points, target, false)
    // A packed node can move off the retained shaft entirely. Use the same
    // bounded constructor as the existing late endpoint repair, on a private
    // copy; a stale marker is not evidence that the new contact has space.
    const projection = { ...edge, points }
    reanchorOffOutlineEndpoints(nodes, [projection], graph, style)
    points = projection.points
    for (const start of [true, false]) {
      if (!(start ? edge.hasArrowStart : edge.hasArrowEnd)) continue
      const id = start ? edge.source : edge.target
      const oldNode = beforeMap.get(id), node = nodeMap.get(id)
      const oldPoints = start ? edge.points : [...edge.points].reverse()
      const newPoints = start ? points : [...points].reverse()
      const oldEnd = oldPoints[0], end = newPoints[0]
      const oldNext = oldEnd && oldPoints.find(point => point.x !== oldEnd.x || point.y !== oldEnd.y)
      const next = end && newPoints.find(point => point.x !== end.x || point.y !== end.y)
      if (oldNode && oldEnd && oldNext && isOutwardShapeApproach(oldNode, oldEnd, oldNext) === true &&
        (!node || !end || !next || isOutwardShapeApproach(node, end, next) !== true)) return false
    }
    const projected = graphEdgeMarkerPaintRegions(projection, style)
    for (let index = 0; index < markers.length; index++) {
      const old = markers[index]!, marker = projected[index]
      if (!old.bounds) continue
      if (!marker?.bounds) return false
      const owner = marker.position === 'start' ? edge.source : edge.target
      // A tip may touch its own endpoint; its tail must still clear the other
      // endpoint and every foreign card. Labels paint after all markers.
      if (nodes.some((node, nodeIndex) => node.id !== owner && intersects(marker.bounds!, nodeBox(node)) &&
        !intersects(old.bounds!, nodeBox(before[nodeIndex]!)))) return false
      if (labels.some(label => intersects(label, marker.bounds!) && !intersects(label, old.bounds!))) return false
    }
  }
  return true
}

export function equalizePeerNodeDimensions(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle): void {
  const reaches = graphReachability(graph.edges)
  const nodeMap = new Map(nodes.map(n => [n.id, n]))
  const incoming = new Map<string, PositionedEdge[]>()
  const outgoing = new Map<string, PositionedEdge[]>()
  for (const edge of edges) {
    if (!positionedEdgeForwardish(edge, nodeMap, graph.direction)) continue
    if (!incoming.has(edge.target)) incoming.set(edge.target, [])
    incoming.get(edge.target)!.push(edge)
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, [])
    outgoing.get(edge.source)!.push(edge)
  }

  const peerGroups: PositionedNode[][] = []
  const addGroup = (group: PositionedNode[]) => {
    if (group.length < 2 || group.length > 5) return
    if (!group.every(n => n.shape === 'rectangle')) return
    if (group.some(n => nodeInsideGroups(n, groups))) return
    if (!sameFlowLayer(group, graph.direction)) return
    const key = group.map(n => n.id).sort().join('\0')
    if (peerGroups.some(g => g.map(n => n.id).sort().join('\0') === key)) return
    peerGroups.push(group)
  }

  for (const candidate of incoming.values()) {
    const targetId = candidate[0]?.target
    const sources = candidate.map(e => nodeMap.get(e.source)!).filter(Boolean)
    if (!targetId || !sources.every(source => edges.every(e => e.source !== source.id || e.target === targetId))) continue
    addGroup(sources)
  }

  for (const candidate of outgoing.values()) {
    const sourceId = candidate[0]?.source
    const targets = candidate.map(e => nodeMap.get(e.target)!).filter(Boolean)
    if (!sourceId || !targets.every(target => edges.every(e => e.target !== target.id || e.source === sourceId) && edges.every(e => e.source !== target.id))) continue
    let peer = true
    for (let i = 0; i < targets.length; i++) for (let j = 0; j < targets.length; j++) {
      if (i !== j && reaches(targets[i]!.id, targets[j]!.id)) peer = false
    }
    if (peer) addGroup(targets)
  }

  let changed = false
  let before: PositionedNode[] | undefined
  const f = layoutFlow(graph.direction)
  for (const group of peerGroups) {
    const maxWidth = Math.max(...group.map(n => n.width))
    const maxHeight = Math.max(...group.map(n => n.height))
    if (group.every(n => Math.abs(n.width - maxWidth) < 0.5 && Math.abs(n.height - maxHeight) < 0.5)) continue
    before ??= nodes.map(node => ({ ...node }))
    const ordered = [...group].sort((a, b) => nodeCrossStart(a, graph.direction) - nodeCrossStart(b, graph.direction))
    let cursor = Math.min(...ordered.map(n => nodeCrossStart(n, graph.direction)))
    // Peers line up on the side the flow arrives from: the layer's first
    // edge in TD/LR, its last in BT/RL. ELK can stagger a reversed layer
    // (flowchart BT's five "Out" peers by 0.38px); lining their tops up
    // there lifted bottoms off the routes arriving at them, and the paint
    // check then refused the whole equalisation.
    const mainSize = f.isHorizontal ? maxWidth : maxHeight
    const mainStart = f.sign > 0
      ? Math.min(...ordered.map(n => nodeMainStart(n, graph.direction)))
      : Math.max(...ordered.map(n => nodeMainStart(n, graph.direction) + (f.isHorizontal ? n.width : n.height))) - mainSize
    const proposed: Array<{ node: PositionedNode; x: number; y: number }> = []
    for (const node of ordered) {
      proposed.push({ node, x: f.isHorizontal ? mainStart : cursor, y: f.isHorizontal ? cursor : mainStart })
      cursor += (f.isHorizontal ? maxHeight : maxWidth) + 24
    }
    const ids = new Set(group.map(n => n.id))
    const iv = (aLo: number, aHi: number, bLo: number, bHi: number) => aLo < bHi - 0.01 && bLo < aHi - 0.01
    const mainIv = (n: { x: number; y: number; width: number; height: number }): [number, number] => {
      const lo = f.isHorizontal ? n.x : n.y
      return [lo, lo + (f.isHorizontal ? n.width : n.height)]
    }
    const crossIv = (n: { x: number; y: number; width: number; height: number }): [number, number] => {
      const lo = f.isHorizontal ? n.y : n.x
      return [lo, lo + (f.isHorizontal ? n.height : n.width)]
    }
    const origMain = new Map(group.map(n => [n.id, mainIv(n)] as const))
    const snap = group.map(n => ({ n, x: n.x, y: n.y, w: n.width, h: n.height }))
    for (const { node, x, y } of proposed) { node.x = x; node.y = y; node.width = maxWidth; node.height = maxHeight }
    // Growing a peer to the shared max on the main axis can reach into a node
    // it did not overlap before (its own upstream node in RL/BT), which the
    // cross-axis pack cannot separate. Leave such a group un-equalized.
    const clash = group.some(m => {
      const [mLo, mHi] = mainIv(m), [mcLo, mcHi] = crossIv(m)
      const [woLo, woHi] = origMain.get(m.id)!
      return nodes.some(o => {
        if (ids.has(o.id)) return false
        const [qLo, qHi] = mainIv(o), [qcLo, qcHi] = crossIv(o)
        return iv(mLo, mHi, qLo, qHi) && !iv(woLo, woHi, qLo, qHi) && iv(mcLo, mcHi, qcLo, qcHi)
      })
    })
    if (clash) { for (const s of snap) { s.n.x = s.x; s.n.y = s.y; s.n.width = s.w; s.n.height = s.h }; continue }
    changed = true
  }
  if (changed) {
    packFlowLayerCrossAxis(nodes, graph.direction)
    // Packing and every peer resize form one proposal: checking each group
    // before the final pack would miss paint occluded by a later cross slide.
    if (!peerPaintRemainsClear(before!, nodes, edges, graph, style)) {
      nodes.forEach((node, index) => {
        const old = before![index]!
        node.x = old.x; node.y = old.y; node.width = old.width; node.height = old.height
      })
    } else reanchorFlowEnds(before!, nodes, edges, graph.direction, style)
  }
}

/** A pass that moves or resizes a node re-anchors the routes it leaves or
 * enters (obstacle-routing.ts). An end on the node's flow-facing side keeps
 * its offset from the node's centre on the new side, and the turn after it
 * stays a terminal hook clear of that side: a peer grown to its siblings'
 * height otherwise leaves its route's start inside the old box, which the
 * safety net later reconnects from a side face (beautiful-mermaid#64's
 * A2 --> A under publication-figure, whose fan-in no trunk replaces). An end
 * on another side, or a route of another shape, is left to the safety nets. */
function reanchorFlowEnds(before: readonly PositionedNode[], nodes: PositionedNode[], edges: PositionedEdge[], direction: MermaidGraph['direction'], style: LabelMetricsStyle): void {
  const f = layoutFlow(direction)
  const span = (box: { x: number; y: number; width: number; height: number }, axis: 'x' | 'y') => axis === 'x' ? box.width : box.height
  const face = (box: { x: number; y: number; width: number; height: number }, outward: number) => box[f.main] + (outward > 0 ? span(box, f.main) : 0)
  const changed = new Map<string, [PositionedNode, PositionedNode]>()
  nodes.forEach((node, index) => {
    const old = before[index]!
    if (old.x !== node.x || old.y !== node.y || old.width !== node.width || old.height !== node.height) changed.set(node.id, [old, node])
  })
  // A straight route from one flow face to the next whose line no longer
  // meets both nodes keeps each end's offset from its node's centre; ends
  // that no longer line up meet by a dogleg halfway between the faces.
  // Packing a layer can slide a node hundreds of pixels (beautiful-mermaid#64's
  // BBB beside AAA, under high contrast), and a stranded straight route is
  // then carried off its source by the next pass that moves its target
  // (centerPeerBarycenters). Only a line that met both nodes and no longer
  // does is moved; any other is left to the safety nets.
  const nodeById = new Map(nodes.map((node, index) => [node.id, [before[index]!, node] as const]))
  const reanchored = new Set<PositionedEdge>()
  for (const edge of edges) {
    if (edge.source === edge.target || edge.points.length !== 2 || !(changed.has(edge.source) || changed.has(edge.target))) continue
    const [oldSource, source] = nodeById.get(edge.source) ?? [], [oldTarget, target] = nodeById.get(edge.target) ?? []
    if (!oldSource || !source || !oldTarget || !target) continue
    const [start, end] = edge.points as [Point, Point]
    if (Math.abs(start[f.cross] - end[f.cross]) > 0.5 || Math.abs(start[f.main] - face(oldSource, f.sign)) > 0.5 || Math.abs(end[f.main] - face(oldTarget, -f.sign)) > 0.5) continue
    const across = (box: { x: number; y: number; width: number; height: number }) => start[f.cross] > box[f.cross] && start[f.cross] < box[f.cross] + span(box, f.cross)
    if (!across(oldSource) || !across(oldTarget) || across(source) && across(target)) continue
    const centre = (box: { x: number; y: number; width: number; height: number }) => box[f.cross] + span(box, f.cross) / 2
    const from = start[f.cross] + centre(source) - centre(oldSource), to = end[f.cross] + centre(target) - centre(oldTarget)
    const head = face(source, f.sign), tail = face(target, -f.sign)
    const point = (main: number, cross: number): Point => f.main === 'x' ? { x: main, y: cross } : { x: cross, y: main }
    const level = (head + tail) / 2, straight = Math.abs(from - to) <= 0.5
    // A caption riding the line stays where it was along the flow, on the
    // run there: before the dogleg's turn on the source's run, after it on
    // the target's, at it in the middle of the run across.
    if (captionRidesRun(edge, edge.points, 0, 1, f.cross)) {
      const along = edge.labelPosition![f.main], beforeTurn = (along - level) * (tail - head) < 0
      shiftLabel(edge, f.cross, (straight ? from : Math.abs(along - level) <= 0.5 ? (from + to) / 2 : beforeTurn ? from : to) - start[f.cross])
    }
    edge.points = straight ? [point(head, from), point(tail, from)] : [point(head, from), point(level, from), point(level, to), point(tail, to)]
    // Its ends are already on the moved nodes: the hooks below would move
    // them by the same delta again.
    reanchored.add(edge)
  }
  for (const edge of edges) for (const fromEnd of [false, true]) {
    const boxes = changed.get(fromEnd ? edge.target : edge.source)
    if (!boxes || edge.source === edge.target || edge.points.length < 4 || reanchored.has(edge)) continue
    const [old, now] = boxes, outward = fromEnd ? -f.sign : f.sign, last = edge.points.length - 1
    const at = (k: number) => fromEnd ? last - k : k
    const end = edge.points[at(0)]!, turn = edge.points[at(1)]!, next = edge.points[at(2)]!, after = edge.points[at(3)]!
    // An orthogonal hook off the flow side: end -> turn along the flow, turn
    // -> next across it, next -> after along it again.
    if (Math.abs(end[f.main] - face(old, outward)) > 0.5 || Math.abs(end[f.cross] - turn[f.cross]) > 0.5
      || Math.abs(turn[f.main] - next[f.main]) > 0.5 || Math.abs(next[f.cross] - after[f.cross]) > 0.5) continue
    const delta = now[f.cross] + span(now, f.cross) / 2 - (old[f.cross] + span(old, f.cross) / 2)
    const level = face(now, outward) + outward * terminalHookLength(style, edge, fromEnd ? 'end' : 'start')
    const points = edge.points.map(point => ({ ...point }))
    points[at(0)]![f.cross] += delta
    points[at(0)]![f.main] = face(now, outward)
    points[at(1)]![f.cross] += delta
    // A caption riding the moved run follows it (captionRidesRun), as one on
    // the pushed run across the flow follows that run along the flow.
    const ridesEnd = captionRidesRun(edge, edge.points, Math.min(at(0), at(1)), Math.max(at(0), at(1)), f.cross)
    let ridesTurn = false
    if ((turn[f.main] - level) * outward < 0) {
      // The pushed level may not pass the route's next turn, nor lay its run
      // across the flow on another route's (official usecase.md#4's actors,
      // whose turns would all meet on one line in status-dashboard).
      const lo = Math.min(points[at(1)]![f.cross], next[f.cross]), hi = Math.max(points[at(1)]![f.cross], next[f.cross])
      const alongside = edges.some(other => other !== edge && other.style !== 'invisible' && other.points.some((q, k) => {
        const p = other.points[k - 1]
        return !!p && Math.abs(p[f.main] - q[f.main]) < 1e-6 && Math.abs(q[f.main] - level) < 2
          && Math.min(hi, Math.max(p[f.cross], q[f.cross])) - Math.max(lo, Math.min(p[f.cross], q[f.cross])) > 0.5
      }))
      if ((after[f.main] - level) * outward <= 0 || alongside) continue
      ridesTurn = captionRidesRun(edge, edge.points, Math.min(at(1), at(2)), Math.max(at(1), at(2)), f.main)
      points[at(1)]![f.main] = level
      points[at(2)]![f.main] = level
    }
    edge.points = points
    if (ridesEnd) shiftLabel(edge, f.cross, delta)
    if (ridesTurn) shiftLabel(edge, f.main, level - turn[f.main])
  }
}

export function centerPeerBarycenters(
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  groups: PositionedGroup[],
  graph: MermaidGraph,
  style: LabelMetricsStyle,
  beforeMove?: () => void,
): void {
  const reaches = graphReachability(graph.edges)
  const nodeMap = new Map(nodes.map(n => [n.id, n]))
  // Co-ranking a mixed-label fan-in pre-ELK is the default (see layout-engine
  // corankFanInBalancingLabels; disable with APL_NO_CORANK_FANIN). Once the
  // fan-in sources share a rank, the labeled-edge exclusion below is what
  // otherwise stops the centering — drop it for the fan-in (source-peer) side
  // so the hub can square up on the now-co-ranked peers. The sameFlowLayer
  // guard still rejects any fan-in the balancing failed to co-rank, and the
  // fan-out side stays strict.
  const corankFanin = !layoutEnvFlag('APL_NO_CORANK_FANIN')
  const candidatePeers = (candidateEdges: PositionedEdge[], peerEnd: 'source' | 'target', allowLabels = false): PositionedNode[] | undefined => {
    if (candidateEdges.length < 2 || candidateEdges.length > 6) return undefined
    const firstStyle = candidateEdges[0]!.style
    if (candidateEdges.some(edge => edge.style !== firstStyle)) return undefined
    if (!allowLabels && candidateEdges.some(edge => edge.label)) return undefined
    const ids = candidateEdges.map(edge => edge[peerEnd])
    if (new Set(ids).size !== ids.length) return undefined
    const peers = ids.map(id => nodeMap.get(id)).filter((node): node is PositionedNode => !!node)
    if (peers.length !== ids.length) return undefined
    // Peer-shape gate depends on the side. FAN-IN peers (peerEnd 'source') may be
    // any PORT_EXACT shape: no downstream pass re-spreads fan-in sources, so a
    // diamond/round/stadium source is exactly the case that otherwise reverts to
    // ELK's off-centre placement — centering the hub over their (exact-port)
    // barycenter is pure win. FAN-OUT peers (peerEnd 'target') stay rectangle-only:
    // applySymmetricFanoutEmissions OWNS fan-out symmetry and re-spreads rect (or
    // diamond-source) fan-outs EVENLY; for non-rect fan-out peers it bails, so
    // centering the hub on their raw, unevenly-spaced ELK barycenter would trade a
    // clean straight-to-middle-child emit for a worse off-centre one. The hub itself
    // may still be a diamond (moveHub guard) — its fan-out is re-spread by that pass.
    const peerShapeOk = peerEnd === 'source'
      ? (node: PositionedNode) => PORT_EXACT.has(node.shape)
      : (node: PositionedNode) => node.shape === 'rectangle'
    if (!peers.every(node => peerShapeOk(node) && !nodeInsideGroups(node, groups))) return undefined
    if (!sameFlowLayer(peers, graph.direction, 28)) return undefined
    for (let i = 0; i < peers.length; i++) for (let j = 0; j < peers.length; j++) {
      if (i !== j && reaches(peers[i]!.id, peers[j]!.id)) return undefined
    }
    return peers
  }

  for (let pass = 0; pass < 3; pass++) {
    const bySource = new Map<string, PositionedEdge[]>()
    const byTarget = new Map<string, PositionedEdge[]>()
    for (const edge of edges) {
      if (!positionedEdgeForwardish(edge, nodeMap, graph.direction)) continue
      if (!bySource.has(edge.source)) bySource.set(edge.source, [])
      bySource.get(edge.source)!.push(edge)
      if (!byTarget.has(edge.target)) byTarget.set(edge.target, [])
      byTarget.get(edge.target)!.push(edge)
    }

    let moved = false
    const peerBarycenter = (peers: PositionedNode[]): number =>
      peers.reduce((sum, peer) => sum + nodeCrossCenter(peer, graph.direction), 0) / peers.length

    // A small terminal fan-out (2–3) is re-spread symmetrically around the hub by
    // applySymmetricFanoutEmissions LATER in the pipeline, so that side follows
    // wherever the hub lands — its barycenter is "free" and must not pull the hub
    // here, or we fight a downstream pass and leave the anchored side off.
    const isTerminalFanout = (hubId: string, peers: PositionedNode[]): boolean =>
      peers.every(peer => edges.every(edge => edge.source !== peer.id && (edge.target !== peer.id || edge.source === hubId)))
    const smallTerminalFanout = (hubId: string, peers: PositionedNode[]): boolean =>
      peers.length >= 2 && peers.length <= 3 && isTerminalFanout(hubId, peers)

    // A hub may be a pure fan-out (eligible outgoing peer group only), a pure
    // fan-in (incoming only), or a MIXED fan-in/fan-out hub with both. Centering
    // optimizes over every ANCHORED peer-barycenter constraint at once rather
    // than letting whichever pass writes last win:
    //   - one anchored constraint  -> sit exactly on it
    //   - two that disagree        -> sit at their midpoint, the minimax-optimal
    //     one-node placement (halves the worst offset, deterministic regardless
    //     of peer counts or direction)
    // A free (downstream-re-spread) small fan-out is dropped from the set.
    //
    // SPECIAL CASE (issue #61) — a MIXED hub whose incoming and outgoing
    // barycenters disagree by more than the midpoint can absorb, with a LARGE
    // (4–6) terminal fan-out: the midpoint would leave both sides ~half the gap
    // off, and re-emitting the fan-out per edge would trade its clean shared trunk
    // for cramped stubs. Instead, rigidly shift the terminal out-group onto the
    // incoming barycenter (preserving its even spacing and shared trunk) and sit
    // the hub there too, so both sides are centered with the trunk intact. Falls
    // back to the midpoint below when shifting the out-group is unsafe.
    const MIXED_LARGE_GAP = 1.5
    const moveHub = (
      hub: PositionedNode | undefined,
      outPeers: PositionedNode[] | undefined,
      inPeers: PositionedNode[] | undefined,
    ): void => {
      // PORT_EXACT hubs (diamond/round/stadium/…) centre exactly like a rectangle:
      // the hub only translates on the cross axis and re-anchors through its exact
      // forward port, so a DECISION diamond fan-in/fan-out/mixed hub now squares up
      // on its peer barycenter instead of reverting to ELK's off-centre placement.
      // Composes with the pass that already touches diamonds: applySymmetricFanoutEmissions
      // (runs later) re-spreads a small diamond fan-out around wherever the hub lands,
      // and a free small fan-out is dropped from the anchored set below so it doesn't
      // fight that pass.
      if (!hub || !PORT_EXACT.has(hub.shape) || nodeInsideGroups(hub, groups)) return
      const inBary = inPeers ? peerBarycenter(inPeers) : undefined
      const outBary = outPeers ? peerBarycenter(outPeers) : undefined

      if (inBary !== undefined && outBary !== undefined && outPeers!.length >= 4
        && isTerminalFanout(hub.id, outPeers!) && Math.abs(inBary - outBary) > MIXED_LARGE_GAP) {
        const outIds = new Set(outPeers!.map(p => p.id))
        const hubIds = new Set([hub.id])
        const outDelta = inBary - outBary
        const hubDelta = inBary - nodeCrossCenter(hub, graph.direction)
        if (crossShiftSafe(outIds, nodes, edges, graph.direction, outDelta, style)
          && crossShiftSafe(hubIds, nodes, edges, graph.direction, hubDelta, style)) {
          beforeMove?.()
          shiftNodeSetCross(outIds, nodes, edges, graph.direction, outDelta)
          if (Math.abs(hubDelta) > 0.5) shiftNodeSetCross(hubIds, nodes, edges, graph.direction, hubDelta)
          layoutDebug('[peer-barycenter] trunk-shift', hub.id, 'outs by', outDelta.toFixed(1))
          moved = true
          return
        }
        // Unsafe to shift the out-group: fall through to the midpoint below.
      }

      const anchored: number[] = []
      // Incoming source peers have no symmetric re-spread pass: always anchored.
      if (inBary !== undefined) anchored.push(inBary)
      if (outBary !== undefined && !(outPeers && smallTerminalFanout(hub.id, outPeers))) anchored.push(outBary)
      // No anchored side (only a free fan-out): fall back to centering on it.
      if (anchored.length === 0 && outBary !== undefined) anchored.push(outBary)
      if (anchored.length === 0) return
      const target = anchored.length === 1
        ? anchored[0]!
        : (Math.min(...anchored) + Math.max(...anchored)) / 2
      const delta = target - nodeCrossCenter(hub, graph.direction)
      if (Math.abs(delta) <= 0.5) return
      const movedIds = new Set([hub.id])
      if (!crossShiftSafe(movedIds, nodes, edges, graph.direction, delta, style)) {
        if (makeRoomForPeerCenter(hub, delta, nodes, edges, groups, graph, style, beforeMove)) moved = true
        return
      }
      layoutDebug('[peer-barycenter] center', hub.id, 'by', delta.toFixed(1), anchored.length === 2 ? '(mixed)' : '')
      beforeMove?.()
      shiftNodeSetCross(movedIds, nodes, edges, graph.direction, delta)
      moved = true
    }

    // Process every hub once with all of its eligible constraints together, in
    // a deterministic id order, so a mixed hub is centered with both sides in
    // view rather than by whichever pass writes last.
    const hubIds = [...new Set([...bySource.keys(), ...byTarget.keys()])].sort()
    for (const hubId of hubIds) {
      const outgoing = bySource.get(hubId)
      const incoming = byTarget.get(hubId)
      const outPeers = outgoing ? candidatePeers(outgoing, 'target') : undefined
      const inPeers = incoming ? candidatePeers(incoming, 'source', corankFanin) : undefined
      moveHub(nodeMap.get(hubId), outPeers, inPeers)
    }
    if (!moved) break
  }
}
