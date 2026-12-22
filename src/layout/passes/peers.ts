import type { MermaidGraph, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { countEdgeCrossings } from '../../layout-rubric.ts'
import { labelRectangle, PORT_EXACT } from '../../route-contracts.ts'
import type { LabelMetricsStyle } from '../../route-contracts.ts'
import { graphEdgeMarkerPaintRegions, type GraphRouteInput } from '../../graph-connectors.ts'
import { isOutwardShapeApproach, trimOccludedShapeEndpoint } from '../../shape-clipping.ts'
import { STROKE_WIDTHS, type ResolvedRenderStyle } from '../../styles.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import { DEFAULTS, graphReachability, layoutDebug, layoutEnvFlag, layoutFlow, nodeCrossCenter, nodeCrossStart, nodeMainStart } from '../geometry.ts'
import { sameFlowLayer, packFlowLayerGeometry, flowForwardish, nodeInsideFrames, routeClearOfNodes, shiftNodeGeometryCross, crossShiftGeometrySafe } from './shared.ts'
import { offOutlineRoute } from './obstacle-routing.ts'
import { edgeInk, finiteBox, type GraphPaintStyle } from '../graph-paint-support.ts'
import { shapePaintBounds } from '../../scene/bounds.ts'
import { positionedRouteAccess, type PortLaneAccess } from './port-access.ts'
import { formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { shapeOutline, type ShapeRoutingInput } from '../../shape-outline.ts'
import { withinLayoutPreferenceBudget, MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES, terminalHookLength } from '../route-geometry.ts'
import { captionRidesRun } from '../route-values.ts'

/** Make room for a parent without changing any disconnected tree internally.
 * This is a bounded cross-axis packing proposal over complete painted supports;
 * unknown paint, containment, cycles or a negative position keep the old layout. */
export type PeerCenterGeometry<Node, Edge, Group> = Pick<PortLaneAccess<Node, Edge, Group>,
  'nodes' | 'edges' | 'groups' | 'id' | 'shape' | 'edge' | 'points' | 'label' | 'group' | 'children' | 'setAxis' | 'setPoints' | 'setLabel' | 'nearNodes' | 'nearEdges'> & {
  features(node: Node): Pick<PositionedNode, 'icon' | 'image'>
}
export interface PeerCenterCandidate<Node, Edge, Group> {
  geometry: PeerCenterGeometry<Node, Edge, Group>
  publish(beforeMove?: () => void): void
  discard(): void
}
export function makeRoomForPeerGeometry<Node, Edge, Group>(
  hub: Node, delta: number, access: PeerCenterGeometry<Node, Edge, Group>,
  graph: MermaidGraph, style: GraphPaintStyle,
  candidate: () => PeerCenterCandidate<Node, Edge, Group>, beforeMove?: () => void,
): boolean {
  const { nodes, edges, groups } = access
  if (groups.length || graph.stateNotes?.length || graph.floatingStateNotes?.length || !withinLayoutPreferenceBudget(graph)
    || nodes.some(n => access.shape(n).shape !== 'rectangle' || access.features(n).icon || access.features(n).image || access.shape(n).semanticShape) || edges.some(e => access.edge(e).label)) return false
  const adjacent = new Map(nodes.map(n => [access.id(n), [] as string[]]))
  const incoming = new Map<string, number>()
  for (const at of edges) {
    const edge = access.edge(at)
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
    if (componentOf.has(access.id(node))) continue
    const ids = new Set([access.id(node)]), queue = [access.id(node)]
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor]!
      componentOf.set(id, components.length)
      for (const neighbor of adjacent.get(id)!) if (!ids.has(neighbor)) { ids.add(neighbor); queue.push(neighbor) }
    }
    // A weak component with one parent per node is a tree only at V-1 edges.
    if (edges.filter(e => ids.has(access.edge(e).source)).length !== ids.size - 1) return false
    components.push({ ids, supports: [], offset: 0 })
  }
  if (components.length < 2) return false
  let remaining = MAX_PREFERENCE_NODES * MAX_PREFERENCE_EDGES
  const work = (units = 1) => (remaining -= units) >= 0
  if (edges.some(edge => !work(access.points(edge).length))) return false
  const hubBefore = { ...access.shape(hub) }
  const componentStarts = components.map(c => Math.min(...nodes.filter(n => c.ids.has(access.id(n))).map(n => nodeCrossCenter(access.shape(n), graph.direction))))
  const originalCrossings = countEdgeCrossings(edges.map(at => ({ style: access.edge(at).style, points: access.points(at) })))
  const staged = candidate(), current = staged.geometry
  const movedIds = new Set([access.id(hub)])
  let published = false
  try {
    shiftNodeGeometryCross(current, movedIds, graph.direction, delta)
    try {
      for (const at of nodes) {
        const node = current.shape(at)
        const piece = shapeOutline(node, { fill: node.inlineStyle?.fill ?? style.nodeFillColor ?? 'var(--_node-fill)',
          stroke: node.inlineStyle?.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)',
          strokeWidth: formatSvgNumericAttribute('stroke-width', node.inlineStyle?.['stroke-width'] ?? String(style.nodeLineWidth ?? STROKE_WIDTHS.innerBox)) }, style.cornerRadius)
        const bounds = shapePaintBounds(piece.geometry, piece.paint, piece.childPaints)
        if (!finiteBox(bounds)) return false
        components[componentOf.get(access.id(at))!]!.supports.push(bounds)
      }
      for (const at of edges) {
        const edge = current.edge(at), ink = edgeInk({ ...edge, points: current.points(at), labelPosition: current.label(at) }, style, work)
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
    const anchor = components[componentOf.get(access.id(hub))!]!
    const settled = [anchor]
    const origin = nodeCrossCenter(hubBefore, graph.direction)
    const start = (c: typeof anchor) => componentStarts[components.indexOf(c)]!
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
      if (c.offset) shiftNodeGeometryCross(current, c.ids, graph.direction, c.offset)
      settled.push(c)
    }
    if (nodes.some(n => current.shape(n).x < 0 || current.shape(n).y < 0)) return false
    const beforeHub = { ...current, shape: (node: Node) => access.id(node) === access.id(hub) ? hubBefore : current.shape(node), nearNodes: undefined, nearEdges: undefined }
    if (!crossShiftGeometrySafe(beforeHub, movedIds, graph.direction, delta, style)
      || countEdgeCrossings(edges.map(at => ({ style: current.edge(at).style, points: current.points(at) }))) > originalCrossings) return false
    staged.publish(beforeMove)
    published = true
    return true
  } finally { if (!published) staged.discard() }
}

/** The established default producer keeps its private candidate allocation and
 * full publication. The direct consumer instead supplies an actual journal. */
function makeRoomForPeerCenter(hub: PositionedNode, delta: number, nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, style: GraphPaintStyle, beforeMove?: () => void): boolean {
  const access = { ...positionedRouteAccess(nodes, edges, groups, style), features: (node: PositionedNode) => node }
  return makeRoomForPeerGeometry(hub, delta, access, graph, style, () => {
    const stagedNodes = nodes.map(n => ({ ...n }))
    const stagedEdges = edges.map(e => ({ ...e, points: e.points.map(p => ({ ...p })), ...(e.labelPosition ? { labelPosition: { ...e.labelPosition } } : {}) }))
    const nodeMap = new Map(nodes.map((node, i) => [node, stagedNodes[i]!])), edgeMap = new Map(edges.map((edge, i) => [edge, stagedEdges[i]!]))
    const geometry = { ...access,
      shape: (node: PositionedNode) => nodeMap.get(node)!, points: (edge: PositionedEdge) => edgeMap.get(edge)!.points,
      label: (edge: PositionedEdge) => edgeMap.get(edge)!.labelPosition,
      setAxis(node: PositionedNode, axis: 'x' | 'y', value: number) { nodeMap.get(node)![axis] = value },
      setPoints(edge: PositionedEdge, points: Point[]) { edgeMap.get(edge)!.points = points },
      setLabel(edge: PositionedEdge, label: Point | undefined) { edgeMap.get(edge)!.labelPosition = label },
    }
    return { geometry, discard() {}, publish(before) {
      before?.()
      for (let i = 0; i < nodes.length; i++) { nodes[i]!.x = stagedNodes[i]!.x; nodes[i]!.y = stagedNodes[i]!.y }
      for (let i = 0; i < edges.length; i++) { edges[i]!.points = stagedEdges[i]!.points; edges[i]!.labelPosition = stagedEdges[i]!.labelPosition }
    } }
  }, beforeMove)
}

export type PeerSizingBox = Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>
export type PeerSizingEdge = Omit<GraphRouteInput, 'points'> & Pick<PositionedEdge, 'source' | 'target' | 'label' | 'labelContent' | 'labelBlock'>
export interface PeerSizingTransaction { commit(): void; rollback(): void }
export interface PeerSizingAccess<Node, Edge> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  id(node: Node): string
  box(node: Node): PeerSizingBox
  shape(node: Node, frame?: PeerSizingBox): ShapeRoutingInput
  edge(edge: Edge): PeerSizingEdge
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  setBox(node: Node, box: PeerSizingBox): void
  setPoints(edge: Edge, points: Point[]): void
  setLabel(edge: Edge, point: Point): void
  frames(): Iterable<PeerSizingBox>
  clearRoute(points: readonly Point[], exclude: ReadonlySet<string>): boolean
  checkpoint(nodes: readonly Node[]): PeerSizingTransaction
}

/** Preserve existing label and marker witnesses; resizing is not label seating.
 * The borrowed shapes and routes are numeric predicate inputs, not a graph. */
function peerPaintRemainsClear<Node, Edge>(access: PeerSizingAccess<Node, Edge>, before: (node: Node) => PeerSizingBox, graph: MermaidGraph, style: ResolvedRenderStyle): boolean {
  const { nodes, edges } = access
  const intersects = (a: Rectangle, b: Rectangle): boolean =>
    Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1e-6
  const nodeBox = (box: PeerSizingBox): Rectangle => rectangleFromEdges(box.x, box.y, box.x + box.width, box.y + box.height)
  const nodeMap = new Map(nodes.map(node => [access.id(node), node]))
  const labels = edges.flatMap(at => {
    const edge = access.edge(at), pill = labelRectangle({ ...edge, labelPosition: access.label(at) }, style)
    if (!pill) return []
    const halo = Math.max(4, style.lineWidth * (edge.style === 'thick' ? 2 : 1) * 2)
    return [inflateRectangle(pill, halo)]
  })
  for (const label of labels) if (nodes.some(node => intersects(label, nodeBox(access.box(node))) && !intersects(label, nodeBox(before(node))))) return false

  for (const at of edges) {
    const edge = access.edge(at), original = access.points(at)
    const markers = graphEdgeMarkerPaintRegions({ ...edge, points: original }, style)
    if (markers.length === 0) continue
    let points = original
    const sourceAt = nodeMap.get(edge.source), targetAt = nodeMap.get(edge.target)
    const source = sourceAt === undefined ? undefined : access.shape(sourceAt), target = targetAt === undefined ? undefined : access.shape(targetAt)
    if (source) points = trimOccludedShapeEndpoint(points, source, true)
    if (target) points = trimOccludedShapeEndpoint(points, target, false)
    // The legacy private endpoint projection also recertified and seated a
    // caption. Those callbacks do not mutate its points; marker admission only
    // consumes this exact shared point proposal.
    if (source && target && edge.source !== edge.target) points = offOutlineRoute(source, target, points, graph.direction, edge, style,
      route => access.clearRoute(route, new Set([edge.source, edge.target]))) ?? points
    for (const start of [true, false]) {
      if (!(start ? edge.hasArrowStart : edge.hasArrowEnd)) continue
      const owner = nodeMap.get(start ? edge.source : edge.target)
      const oldNode = owner === undefined ? undefined : access.shape(owner, before(owner)), node = owner === undefined ? undefined : access.shape(owner)
      const oldPoints = start ? original : [...original].reverse(), newPoints = start ? points : [...points].reverse()
      const oldEnd = oldPoints[0], end = newPoints[0]
      const oldNext = oldEnd && oldPoints.find(point => point.x !== oldEnd.x || point.y !== oldEnd.y)
      const next = end && newPoints.find(point => point.x !== end.x || point.y !== end.y)
      if (oldNode && oldEnd && oldNext && isOutwardShapeApproach(oldNode, oldEnd, oldNext) === true &&
        (!node || !end || !next || isOutwardShapeApproach(node, end, next) !== true)) return false
    }
    const projected = graphEdgeMarkerPaintRegions({ ...edge, points }, style)
    for (let index = 0; index < markers.length; index++) {
      const old = markers[index]!, marker = projected[index]
      if (!old.bounds) continue
      if (!marker?.bounds) return false
      const owner = marker.position === 'start' ? edge.source : edge.target
      if (nodes.some(node => access.id(node) !== owner && intersects(marker.bounds!, nodeBox(access.box(node))) && !intersects(old.bounds!, nodeBox(before(node))))) return false
      if (labels.some(label => intersects(label, marker.bounds!) && !intersects(label, old.bounds!))) return false
    }
  }
  return true
}

export function equalizePeerNodeDimensions(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle): void {
  equalizePeerGeometry<PositionedNode, PositionedEdge>({
    nodes, edges, id: node => node.id, box: node => node, shape: (node, frame) => frame ? { ...node, ...frame } : node,
    edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    setBox(node, box) { node.x = box.x; node.y = box.y; node.width = box.width; node.height = box.height },
    setPoints(edge, points) { edge.points = points },
    setLabel(edge, point) { edge.labelPosition = point },
    *frames() { function* visit(items: PositionedGroup[]): Generator<PositionedGroup> { for (const group of items) { yield group; yield* visit(group.children) } }; yield* visit(groups) },
    clearRoute: (points, exclude) => routeClearOfNodes(points, nodes, exclude),
    checkpoint(items) {
      const saved = items.map(node => ({ node, x: node.x, y: node.y, width: node.width, height: node.height }))
      return { commit() {}, rollback() { for (const value of saved) { const { node, ...box } = value; Object.assign(node, box) } } }
    },
  }, graph, style)
}

/** One maintained peer-size controller; direct consumers mutate their own
 * numeric storage and journal proposals rather than cloning positioned data. */
export function equalizePeerGeometry<Node, Edge>(access: PeerSizingAccess<Node, Edge>, graph: MermaidGraph, style: ResolvedRenderStyle): void {
  const { nodes, edges } = access, reaches = graphReachability(graph.edges)
  const nodeMap = new Map(nodes.map(node => [access.id(node), node]))
  const incoming = new Map<string, Edge[]>(), outgoing = new Map<string, Edge[]>()
  for (const at of edges) {
    const edge = access.edge(at), source = nodeMap.get(edge.source), target = nodeMap.get(edge.target)
    if (edge.source === edge.target || source === undefined || target === undefined || !flowForwardish(access.box(source), access.box(target), graph.direction)) continue
    if (!incoming.has(edge.target)) incoming.set(edge.target, [])
    incoming.get(edge.target)!.push(at)
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, [])
    outgoing.get(edge.source)!.push(at)
  }
  const peerGroups: Node[][] = []
  const addGroup = (group: Node[]) => {
    if (group.length < 2 || group.length > 5) return
    if (!group.every(node => access.shape(node).shape === 'rectangle')) return
    if (group.some(node => nodeInsideFrames(access.box(node), access.frames()))) return
    if (!sameFlowLayer(group.map(node => access.box(node)), graph.direction)) return
    const key = group.map(node => access.id(node)).sort().join('\0')
    if (peerGroups.some(peers => peers.map(node => access.id(node)).sort().join('\0') === key)) return
    peerGroups.push(group)
  }
  for (const candidate of incoming.values()) {
    const targetId = candidate[0] === undefined ? undefined : access.edge(candidate[0]).target
    const sources = candidate.map(at => nodeMap.get(access.edge(at).source)).filter((node): node is Node => node !== undefined)
    if (!targetId || !sources.every(source => edges.every(at => { const edge = access.edge(at); return edge.source !== access.id(source) || edge.target === targetId }))) continue
    addGroup(sources)
  }
  for (const candidate of outgoing.values()) {
    const sourceId = candidate[0] === undefined ? undefined : access.edge(candidate[0]).source
    const targets = candidate.map(at => nodeMap.get(access.edge(at).target)).filter((node): node is Node => node !== undefined)
    if (!sourceId || !targets.every(target => edges.every(at => { const edge = access.edge(at); return edge.target !== access.id(target) || edge.source === sourceId }) && edges.every(at => access.edge(at).source !== access.id(target)))) continue
    let peer = true
    for (let i = 0; i < targets.length; i++) for (let j = 0; j < targets.length; j++) if (i !== j && reaches(access.id(targets[i]!), access.id(targets[j]!))) peer = false
    if (peer) addGroup(targets)
  }
  const before = new Map<Node, PeerSizingBox>(), f = layoutFlow(graph.direction)
  const write = (node: Node, box: PeerSizingBox) => { if (!before.has(node)) before.set(node, { ...access.box(node) }); access.setBox(node, box) }
  let changed = false, proposal: PeerSizingTransaction | undefined
  try {
    for (const group of peerGroups) {
      const maxWidth = Math.max(...group.map(node => access.box(node).width)), maxHeight = Math.max(...group.map(node => access.box(node).height))
      if (group.every(node => Math.abs(access.box(node).width - maxWidth) < 0.5 && Math.abs(access.box(node).height - maxHeight) < 0.5)) continue
      proposal ??= access.checkpoint(nodes)
      const ordered = [...group].sort((a, b) => nodeCrossStart(access.box(a), graph.direction) - nodeCrossStart(access.box(b), graph.direction))
      let cursor = Math.min(...ordered.map(node => nodeCrossStart(access.box(node), graph.direction)))
      const mainSize = f.isHorizontal ? maxWidth : maxHeight
      const mainStart = f.sign > 0 ? Math.min(...ordered.map(node => nodeMainStart(access.box(node), graph.direction)))
        : Math.max(...ordered.map(node => nodeMainStart(access.box(node), graph.direction) + (f.isHorizontal ? access.box(node).width : access.box(node).height))) - mainSize
      const proposed: Array<{ node: Node; x: number; y: number }> = []
      for (const node of ordered) { proposed.push({ node, x: f.isHorizontal ? mainStart : cursor, y: f.isHorizontal ? cursor : mainStart }); cursor += (f.isHorizontal ? maxHeight : maxWidth) + 24 }
      const ids = new Set(group.map(node => access.id(node)))
      const iv = (aLo: number, aHi: number, bLo: number, bHi: number) => aLo < bHi - 0.01 && bLo < aHi - 0.01
      const mainIv = (node: Node): [number, number] => { const box = access.box(node), lo = f.isHorizontal ? box.x : box.y; return [lo, lo + (f.isHorizontal ? box.width : box.height)] }
      const crossIv = (node: Node): [number, number] => { const box = access.box(node), lo = f.isHorizontal ? box.y : box.x; return [lo, lo + (f.isHorizontal ? box.height : box.width)] }
      const origMain = new Map(group.map(node => [access.id(node), mainIv(node)] as const)), candidate = access.checkpoint(group)
      let candidateOpen = true
      try {
        for (const { node, x, y } of proposed) write(node, { x, y, width: maxWidth, height: maxHeight })
        const clash = group.some(node => {
          const [mLo, mHi] = mainIv(node), [mcLo, mcHi] = crossIv(node), [woLo, woHi] = origMain.get(access.id(node))!
          return nodes.some(other => { if (ids.has(access.id(other))) return false; const [qLo, qHi] = mainIv(other), [qcLo, qcHi] = crossIv(other); return iv(mLo, mHi, qLo, qHi) && !iv(woLo, woHi, qLo, qHi) && iv(mcLo, mcHi, qcLo, qcHi) })
        })
        if (clash) { candidate.rollback(); candidateOpen = false; continue }
        candidate.commit(); candidateOpen = false; changed = true
      } finally { if (candidateOpen) candidate.rollback() }
    }
    if (changed) {
      packFlowLayerGeometry(nodes, node => access.box(node), (node, axis, value) => write(node, { ...access.box(node), [axis]: value }), graph.direction)
      const oldBox = (node: Node) => before.get(node) ?? access.box(node)
      if (!peerPaintRemainsClear(access, oldBox, graph, style)) { proposal!.rollback(); proposal = undefined; return }
      reanchorPeerFlowEnds(access, oldBox, graph.direction, style)
    }
    proposal?.commit(); proposal = undefined
  } finally { proposal?.rollback() }
}

/** Reanchor original flow-face contacts, preserving each existing offset,
 * midpoint-dogleg rule, terminal hook, caption shift and peer-route guard. */
function reanchorPeerFlowEnds<Node, Edge>(access: PeerSizingAccess<Node, Edge>, before: (node: Node) => PeerSizingBox, direction: MermaidGraph['direction'], style: LabelMetricsStyle): void {
  const { nodes, edges } = access, f = layoutFlow(direction)
  const span = (box: PeerSizingBox, axis: 'x' | 'y') => axis === 'x' ? box.width : box.height
  const face = (box: PeerSizingBox, outward: number) => box[f.main] + (outward > 0 ? span(box, f.main) : 0)
  const changed = new Map<string, [PeerSizingBox, PeerSizingBox]>()
  for (const node of nodes) { const old = before(node), now = access.box(node); if (old.x !== now.x || old.y !== now.y || old.width !== now.width || old.height !== now.height) changed.set(access.id(node), [old, now]) }
  const nodeById = new Map(nodes.map(node => [access.id(node), [before(node), access.box(node)] as const])), reanchored = new Set<Edge>()
  const shift = (at: Edge, axis: 'x' | 'y', delta: number) => { const label = access.label(at); if (label) access.setLabel(at, { ...label, [axis]: label[axis] + delta }) }
  for (const at of edges) {
    const edge = access.edge(at), points = access.points(at)
    if (edge.source === edge.target || points.length !== 2 || !(changed.has(edge.source) || changed.has(edge.target))) continue
    const [oldSource, source] = nodeById.get(edge.source) ?? [], [oldTarget, target] = nodeById.get(edge.target) ?? []
    if (!oldSource || !source || !oldTarget || !target) continue
    const [start, end] = points as [Point, Point]
    if (Math.abs(start[f.cross] - end[f.cross]) > 0.5 || Math.abs(start[f.main] - face(oldSource, f.sign)) > 0.5 || Math.abs(end[f.main] - face(oldTarget, -f.sign)) > 0.5) continue
    const across = (box: PeerSizingBox) => start[f.cross] > box[f.cross] && start[f.cross] < box[f.cross] + span(box, f.cross)
    if (!across(oldSource) || !across(oldTarget) || across(source) && across(target)) continue
    const centre = (box: PeerSizingBox) => box[f.cross] + span(box, f.cross) / 2
    const from = start[f.cross] + centre(source) - centre(oldSource), to = end[f.cross] + centre(target) - centre(oldTarget), head = face(source, f.sign), tail = face(target, -f.sign)
    const point = (main: number, cross: number): Point => f.main === 'x' ? { x: main, y: cross } : { x: cross, y: main }
    const level = (head + tail) / 2, straight = Math.abs(from - to) <= 0.5, caption = { labelBlock: edge.labelBlock, labelPosition: access.label(at) }
    if (captionRidesRun(caption, points, 0, 1, f.cross)) {
      const along = caption.labelPosition![f.main], beforeTurn = (along - level) * (tail - head) < 0
      shift(at, f.cross, (straight ? from : Math.abs(along - level) <= 0.5 ? (from + to) / 2 : beforeTurn ? from : to) - start[f.cross])
    }
    access.setPoints(at, straight ? [point(head, from), point(tail, from)] : [point(head, from), point(level, from), point(level, to), point(tail, to)])
    reanchored.add(at)
  }
  for (const at of edges) for (const fromEnd of [false, true]) {
    const edge = access.edge(at), original = access.points(at), boxes = changed.get(fromEnd ? edge.target : edge.source)
    if (!boxes || edge.source === edge.target || original.length < 4 || reanchored.has(at)) continue
    const [old, now] = boxes, outward = fromEnd ? -f.sign : f.sign, last = original.length - 1, index = (k: number) => fromEnd ? last - k : k
    const end = original[index(0)]!, turn = original[index(1)]!, next = original[index(2)]!, after = original[index(3)]!
    if (Math.abs(end[f.main] - face(old, outward)) > 0.5 || Math.abs(end[f.cross] - turn[f.cross]) > 0.5 || Math.abs(turn[f.main] - next[f.main]) > 0.5 || Math.abs(next[f.cross] - after[f.cross]) > 0.5) continue
    const delta = now[f.cross] + span(now, f.cross) / 2 - (old[f.cross] + span(old, f.cross) / 2), level = face(now, outward) + outward * terminalHookLength(style, edge, fromEnd ? 'end' : 'start')
    const points = original.map(point => ({ ...point })); points[index(0)]![f.cross] += delta; points[index(0)]![f.main] = face(now, outward); points[index(1)]![f.cross] += delta
    const caption = { labelBlock: edge.labelBlock, labelPosition: access.label(at) }, ridesEnd = captionRidesRun(caption, original, Math.min(index(0), index(1)), Math.max(index(0), index(1)), f.cross)
    let ridesTurn = false
    if ((turn[f.main] - level) * outward < 0) {
      const lo = Math.min(points[index(1)]![f.cross], next[f.cross]), hi = Math.max(points[index(1)]![f.cross], next[f.cross])
      const alongside = edges.some(other => other !== at && access.edge(other).style !== 'invisible' && access.points(other).some((q, k, route) => {
        const p = route[k - 1]
        return !!p && Math.abs(p[f.main] - q[f.main]) < 1e-6 && Math.abs(q[f.main] - level) < 2 && Math.min(hi, Math.max(p[f.cross], q[f.cross])) - Math.max(lo, Math.min(p[f.cross], q[f.cross])) > 0.5
      }))
      if ((after[f.main] - level) * outward <= 0 || alongside) continue
      ridesTurn = captionRidesRun(caption, original, Math.min(index(1), index(2)), Math.max(index(1), index(2)), f.main)
      points[index(1)]![f.main] = level; points[index(2)]![f.main] = level
    }
    access.setPoints(at, points)
    if (ridesEnd) shift(at, f.cross, delta)
    if (ridesTurn) shift(at, f.main, level - turn[f.main])
  }
}

export function centerPeerBarycenters(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, style: LabelMetricsStyle, beforeMove?: () => void): void {
  const access = { ...positionedRouteAccess(nodes, edges, groups, style), features: (node: PositionedNode) => node }
  centerPeerGeometry(access, graph, style, (hub, delta, before) => makeRoomForPeerCenter(hub, delta, nodes, edges, groups, graph, style, before), beforeMove)
}

export function centerPeerGeometry<Node, Edge, Group>(access: PeerCenterGeometry<Node, Edge, Group>, graph: MermaidGraph, style: LabelMetricsStyle, makeRoom: (hub: Node, delta: number, beforeMove?: () => void) => boolean, beforeMove?: () => void): void {
  const { nodes, edges, groups } = access
  const frames = function* (items: readonly Group[]): Generator<PeerSizingBox> { for (const item of items) { yield access.group(item); yield* frames(access.children(item)) } }
  const inside = (node: Node) => nodeInsideFrames(access.shape(node), frames(groups))
  const reaches = graphReachability(graph.edges)
  const nodeMap = new Map(nodes.map(n => [access.id(n), n]))
  // Co-ranking a mixed-label fan-in pre-ELK is the default (see layout-engine
  // corankFanInBalancingLabels; disable with APL_NO_CORANK_FANIN). Once the
  // fan-in sources share a rank, the labeled-edge exclusion below is what
  // otherwise stops the centering — drop it for the fan-in (source-peer) side
  // so the hub can square up on the now-co-ranked peers. The sameFlowLayer
  // guard still rejects any fan-in the balancing failed to co-rank, and the
  // fan-out side stays strict.
  const corankFanin = !layoutEnvFlag('APL_NO_CORANK_FANIN')
  const candidatePeers = (candidateEdges: Edge[], peerEnd: 'source' | 'target', allowLabels = false): Node[] | undefined => {
    if (candidateEdges.length < 2 || candidateEdges.length > 6) return undefined
    const firstStyle = access.edge(candidateEdges[0]!).style
    if (candidateEdges.some(edge => access.edge(edge).style !== firstStyle)) return undefined
    if (!allowLabels && candidateEdges.some(edge => access.edge(edge).label)) return undefined
    const ids = candidateEdges.map(edge => access.edge(edge)[peerEnd])
    if (new Set(ids).size !== ids.length) return undefined
    const peers = ids.map(id => nodeMap.get(id)).filter((node): node is Node => node !== undefined)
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
      ? (node: Node) => PORT_EXACT.has(access.shape(node).shape)
      : (node: Node) => access.shape(node).shape === 'rectangle'
    if (!peers.every(node => peerShapeOk(node) && !inside(node))) return undefined
    if (!sameFlowLayer(peers.map(node => access.shape(node)), graph.direction, 28)) return undefined
    for (let i = 0; i < peers.length; i++) for (let j = 0; j < peers.length; j++) {
      if (i !== j && reaches(access.id(peers[i]!), access.id(peers[j]!))) return undefined
    }
    return peers
  }

  for (let pass = 0; pass < 3; pass++) {
    const bySource = new Map<string, Edge[]>()
    const byTarget = new Map<string, Edge[]>()
    for (const at of edges) {
      const edge = access.edge(at), source = nodeMap.get(edge.source), target = nodeMap.get(edge.target)
      if (edge.source === edge.target || source === undefined || target === undefined || !flowForwardish(access.shape(source), access.shape(target), graph.direction)) continue
      if (!bySource.has(edge.source)) bySource.set(edge.source, [])
      bySource.get(edge.source)!.push(at)
      if (!byTarget.has(edge.target)) byTarget.set(edge.target, [])
      byTarget.get(edge.target)!.push(at)
    }

    let moved = false
    const peerBarycenter = (peers: Node[]): number =>
      peers.reduce((sum, peer) => sum + nodeCrossCenter(access.shape(peer), graph.direction), 0) / peers.length

    // A small terminal fan-out (2–3) is re-spread symmetrically around the hub by
    // applySymmetricFanoutEmissions LATER in the pipeline, so that side follows
    // wherever the hub lands — its barycenter is "free" and must not pull the hub
    // here, or we fight a downstream pass and leave the anchored side off.
    const isTerminalFanout = (hubId: string, peers: Node[]): boolean =>
      peers.every(peer => edges.every(at => { const edge = access.edge(at); return edge.source !== access.id(peer) && (edge.target !== access.id(peer) || edge.source === hubId) }))
    const smallTerminalFanout = (hubId: string, peers: Node[]): boolean =>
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
      hub: Node | undefined,
      outPeers: Node[] | undefined,
      inPeers: Node[] | undefined,
    ): void => {
      // PORT_EXACT hubs (diamond/round/stadium/…) centre exactly like a rectangle:
      // the hub only translates on the cross axis and re-anchors through its exact
      // forward port, so a DECISION diamond fan-in/fan-out/mixed hub now squares up
      // on its peer barycenter instead of reverting to ELK's off-centre placement.
      // Composes with the pass that already touches diamonds: applySymmetricFanoutEmissions
      // (runs later) re-spreads a small diamond fan-out around wherever the hub lands,
      // and a free small fan-out is dropped from the anchored set below so it doesn't
      // fight that pass.
      if (hub === undefined || !PORT_EXACT.has(access.shape(hub).shape) || inside(hub)) return
      const inBary = inPeers ? peerBarycenter(inPeers) : undefined
      const outBary = outPeers ? peerBarycenter(outPeers) : undefined

      if (inBary !== undefined && outBary !== undefined && outPeers!.length >= 4
        && isTerminalFanout(access.id(hub), outPeers!) && Math.abs(inBary - outBary) > MIXED_LARGE_GAP) {
        const outIds = new Set(outPeers!.map(p => access.id(p)))
        const hubIds = new Set([access.id(hub)])
        const outDelta = inBary - outBary
        const hubDelta = inBary - nodeCrossCenter(access.shape(hub), graph.direction)
        if (crossShiftGeometrySafe(access, outIds, graph.direction, outDelta, style)
          && crossShiftGeometrySafe(access, hubIds, graph.direction, hubDelta, style)) {
          beforeMove?.()
          shiftNodeGeometryCross(access, outIds, graph.direction, outDelta)
          if (Math.abs(hubDelta) > 0.5) shiftNodeGeometryCross(access, hubIds, graph.direction, hubDelta)
          layoutDebug('[peer-barycenter] trunk-shift', access.id(hub), 'outs by', outDelta.toFixed(1))
          moved = true
          return
        }
        // Unsafe to shift the out-group: fall through to the midpoint below.
      }

      const anchored: number[] = []
      // Incoming source peers have no symmetric re-spread pass: always anchored.
      if (inBary !== undefined) anchored.push(inBary)
      if (outBary !== undefined && !(outPeers && smallTerminalFanout(access.id(hub), outPeers))) anchored.push(outBary)
      // No anchored side (only a free fan-out): fall back to centering on it.
      if (anchored.length === 0 && outBary !== undefined) anchored.push(outBary)
      if (anchored.length === 0) return
      const target = anchored.length === 1
        ? anchored[0]!
        : (Math.min(...anchored) + Math.max(...anchored)) / 2
      const delta = target - nodeCrossCenter(access.shape(hub), graph.direction)
      if (Math.abs(delta) <= 0.5) return
      const movedIds = new Set([access.id(hub)])
      if (!crossShiftGeometrySafe(access, movedIds, graph.direction, delta, style)) {
        if (makeRoom(hub, delta, beforeMove)) moved = true
        return
      }
      layoutDebug('[peer-barycenter] center', access.id(hub), 'by', delta.toFixed(1), anchored.length === 2 ? '(mixed)' : '')
      beforeMove?.()
      shiftNodeGeometryCross(access, movedIds, graph.direction, delta)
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
