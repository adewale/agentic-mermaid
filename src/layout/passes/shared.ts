import type { PortLaneRead, PortLaneAccess } from './port-access.ts'
import type { DiamondFacet, Direction, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { shiftRoute, shiftTerminalRun } from '../route-values.ts'
import { diamondFacetPorts, labelRectangle, shapePorts, simplifyPolyline } from '../../route-contracts.ts'
import type { LabelMetricsStyle } from '../../route-contracts.ts'
import { pointOnRoutingBoundary, shapeRoutingProfile, type ShapeRoutingInput } from '../../shape-outline.ts'
import { layoutFlow, nodeCrossSize, nodeCrossStart, nodeMainStart, positionedNodeCenter, boxesWithinGap } from '../geometry.ts'

export type FlowBox = Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>

export function positionedEdgeForwardish(edge: Pick<PositionedEdge, 'source' | 'target'>, nodeMap: ReadonlyMap<string, FlowBox>, direction: Direction): boolean {
  if (edge.source === edge.target) return false
  const source = nodeMap.get(edge.source), target = nodeMap.get(edge.target)
  return !!source && !!target && flowForwardish(source, target, direction)
}

export function flowForwardish(source: FlowBox, target: FlowBox, direction: Direction): boolean {
  const f = layoutFlow(direction)
  const s = positionedNodeCenter(source), t = positionedNodeCenter(target)
  return ((f.isHorizontal ? t.x - s.x : t.y - s.y) * f.sign) > 8
}

export function sameFlowLayer(group: readonly FlowBox[], direction: Direction, tolerance = 18): boolean {
  if (group.length < 2) return false
  const values = group.map(n => nodeMainStart(n, direction))
  return Math.max(...values) - Math.min(...values) <= tolerance
}

export function packFlowLayerCrossAxis(nodes: PositionedNode[], direction: Direction): void {
  packFlowLayerGeometry(nodes, node => node, (node, axis, value) => { node[axis] = value }, direction)
}

export function packFlowLayerGeometry<Node>(nodes: readonly Node[], box: (node: Node) => FlowBox, setAxis: (node: Node, axis: 'x' | 'y', value: number) => void, direction: Direction): void {
  const f = layoutFlow(direction)
  const layers: Node[][] = []
  const tolerance = 18
  const ordered = [...nodes].sort((a, b) => nodeMainStart(box(a), direction) - nodeMainStart(box(b), direction) || nodeCrossStart(box(a), direction) - nodeCrossStart(box(b), direction))
  for (const node of ordered) {
    const main = nodeMainStart(box(node), direction)
    let layer = layers.find(existing => Math.abs(nodeMainStart(box(existing[0]!), direction) - main) <= tolerance)
    if (!layer) { layer = []; layers.push(layer) }
    layer.push(node)
  }

  const gap = 24
  for (const layer of layers) {
    const byCross = [...layer].sort((a, b) => nodeCrossStart(box(a), direction) - nodeCrossStart(box(b), direction))
    let cursor = nodeCrossStart(box(byCross[0]!), direction)
    for (const node of byCross) {
      const start = nodeCrossStart(box(node), direction)
      if (start < cursor) {
        const delta = cursor - start
        setAxis(node, f.cross, box(node)[f.cross] + delta)
      }
      cursor = nodeCrossStart(box(node), direction) + nodeCrossSize(box(node), direction) + gap
    }
  }
}

export function nodeInsideGroups(node: FlowBox, groups: PositionedGroup[]): boolean {
  return nodeInsideFrames(node, groupFrames(groups))
}

function* groupFrames(groups: PositionedGroup[]): Generator<FlowBox> {
  for (const group of groups) { yield group; yield* groupFrames(group.children) }
}

export function nodeInsideFrames(node: FlowBox, frames: Iterable<FlowBox>): boolean {
  for (const group of frames) if (node.x >= group.x - 0.5 && node.y >= group.y - 0.5 && node.x + node.width <= group.x + group.width + 0.5 && node.y + node.height <= group.y + group.height + 0.5) return true
  return false
}

export function flattenPositionedGroups(groups: PositionedGroup[], out: PositionedGroup[] = []): PositionedGroup[] {
  for (const group of groups) {
    out.push(group)
    flattenPositionedGroups(group.children, out)
  }
  return out
}

export function rectInsideGroup(rect: { x: number; y: number; width: number; height: number }, group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>): boolean {
  return rect.x >= group.x - 0.5 &&
    rect.y >= group.y - 0.5 &&
    rect.x + rect.width <= group.x + group.width + 0.5 &&
    rect.y + rect.height <= group.y + group.height + 0.5
}

/** A post-ELK node move keeps its node inside every group frame that held it.
 * ELK places each authored member inside its group; a cosmetic snap, resize or
 * symmetric placement that would carry a member across a frame it does not
 * also refit must be declined, or the result cannot certify. */
export function moveKeepsGroupContainment(before: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, after: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, groups: PositionedGroup[]): boolean {
  // The frame tolerance identifies which frames held the node; the move
  // itself may not push it any further past their edges than ELK placed it.
  return moveKeepsFrameContainment(before, after, flattenPositionedGroups(groups))
}

/** Same frame test for a lazy stream of slab boxes or the existing groups. */
export function moveKeepsFrameContainment(before: { x: number; y: number; width: number; height: number }, after: { x: number; y: number; width: number; height: number }, groups: Iterable<{ x: number; y: number; width: number; height: number }>): boolean {
  for (const group of groups) if (rectInsideGroup(before, group) && !(frameExcess(after, group) <= Math.max(frameExcess(before, group), 1e-6))) return false
  return true
}

/** How far a rectangle reaches past a group frame's nearest edge. */
export function frameExcess(rect: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>): number {
  return Math.max(0, group.x - rect.x, group.y - rect.y, rect.x + rect.width - group.x - group.width, rect.y + rect.height - group.y - group.height)
}

export function expandGroupsForMainShift(
  groups: PositionedGroup[],
  rects: Array<{ x: number; y: number; width: number; height: number }>,
  direction: Direction,
  delta: number,
): void {
  expandGroupGeometryForMainShift(groups, group => group, group => group.children, (group, field, value) => { group[field] = value }, rects, direction, delta)
}

/** Same preorder, per-instance expansion and original scalar addition order. */
export function expandGroupGeometryForMainShift<Group>(groups: readonly Group[], read: (group: Group) => FlowBox, children: (group: Group) => readonly Group[], write: (group: Group, field: keyof FlowBox, value: number) => void, rects: readonly FlowBox[], direction: Direction, delta: number): void {
  const flatten = function* (items: readonly Group[]): Generator<Group> { for (const group of items) { yield group; yield* flatten(children(group)) } }
  if (delta <= 0) return
  const f = layoutFlow(direction)
  const expanded = new Set<Group>()
  for (const group of flatten(groups)) {
    if (expanded.has(group) || !rects.some(rect => rectInsideGroup(rect, read(group)))) continue
    expanded.add(group)
    if (f.isHorizontal) {
      if (f.sign > 0) write(group, 'width', read(group).width + delta)
      else { write(group, 'x', read(group).x - delta); write(group, 'width', read(group).width + delta) }
    } else if (f.sign > 0) write(group, 'height', read(group).height + delta)
    else { write(group, 'y', read(group).y - delta); write(group, 'height', read(group).height + delta) }
  }
}

// Facet ports lie on the outline only of a diamond whose corners are its box's
// side midpoints: a symbol drawn on a diamond's box (the hourglass) and a
// flat-sided polygon (a notched card) have no facet there.
export function isCardinalDiamond(node: ShapeRoutingInput): boolean {
  const boundary = shapeRoutingProfile(node).boundary
  if (boundary.kind !== 'polygon' || boundary.points.length !== 4) return false
  const cx = node.x + node.width / 2, cy = node.y + node.height / 2
  const corners = [{ x: cx, y: node.y }, { x: node.x + node.width, y: cy }, { x: cx, y: node.y + node.height }, { x: node.x, y: cy }]
  return corners.every(corner => boundary.points.some(point => Math.hypot(point.x - corner.x, point.y - corner.y) <= 1e-6))
}

export function connectionPort(node: ShapeRoutingInput, side: 'N' | 'E' | 'S' | 'W' | DiamondFacet): Point {
  if (isCardinalDiamond(node) && (side === 'NE' || side === 'SE' || side === 'SW' || side === 'NW')) return diamondFacetPorts(node)[side]
  return shapePorts(node)[side as 'N' | 'E' | 'S' | 'W']
}

export function sourceEmissionPort(source: ShapeRoutingInput, direction: Direction, index: number, count: number): Point {
  if (isCardinalDiamond(source)) {
    const portSets: Partial<Record<Direction, Array<'N' | 'E' | 'S' | 'W' | DiamondFacet>>> = count === 2
      ? { LR: ['NE', 'SE'], RL: ['NW', 'SW'], BT: ['NW', 'NE'], TD: ['SW', 'SE'], TB: ['SW', 'SE'] }
      : count === 3
        ? { LR: ['NE', 'E', 'SE'], RL: ['NW', 'W', 'SW'], BT: ['NW', 'N', 'NE'], TD: ['SW', 'S', 'SE'], TB: ['SW', 'S', 'SE'] }
        : {}
    const port = portSets[direction]?.[index]
    if (port) return connectionPort(source, port)
  }
  const f = layoutFlow(direction)
  const t = (index + 1) / (count + 1)
  // Spread across the box, then seated on the outline the shape paints there;
  // a symbol narrower than its box emits from its own port where it ends.
  const profile = shapeRoutingProfile(source)
  const cross = f.isHorizontal ? source.y + source.height * t : source.x + source.width * t
  return pointOnRoutingBoundary(profile.boundary, f.sourceSide, cross) ?? { ...profile.sides[f.sourceSide].preferred }
}

export function targetFlowPort(target: ShapeRoutingInput, direction: Direction): Point {
  return shapePorts(target)[layoutFlow(direction).targetSide]
}

export function symmetricOffsets(count: number, spacing: number): number[] {
  return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * spacing)
}

/** A dogleg's elbow sits midway along the main-axis gap unless the hook at
 * `to` needs more of it: then it leaves that hook, provided the `from` side
 * keeps its own. A gap too short for both hooks stays midway. */
export function hookedElbow(from: number, to: number, fromHook: number, toHook: number): number {
  const gap = Math.abs(to - from)
  if (gap / 2 >= toHook || gap < fromHook + toHook) return from + (to - from) / 2
  return to - Math.sign(to - from) * toHook
}

export function doglegBetween(source: Point, target: Point, direction: Direction, elbow: number): Point[] {
  const f = layoutFlow(direction)
  return f.isHorizontal
    ? simplifyPolyline([source, { x: elbow, y: source.y }, { x: elbow, y: target.y }, target])
    : simplifyPolyline([source, { x: source.x, y: elbow }, { x: target.x, y: elbow }, target])
}

export function segmentClearOfNodes(a: Point, b: Point, nodes: Iterable<FlowBox & { readonly id: string }>, exclude: ReadonlySet<string>, clearance = 1, chargeWork?: (operations: number) => void): boolean {
  return segmentClearOfGeometryNodes(a, b, { nodes, id: node => node.id, box: node => node }, exclude, clearance, chargeWork)
}

export interface NodeClearanceRead<Node> {
  readonly nodes: Iterable<Node>
  id(node: Node): string
  box(node: Node): FlowBox
}

/** The same source-ordered obstacle loop over live node handles. */
export function segmentClearOfGeometryNodes<Node>(a: Point, b: Point, read: NodeClearanceRead<Node>, exclude: ReadonlySet<string>, clearance = 1, chargeWork?: (operations: number) => void): boolean {
  const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x)
  const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y)
  for (const member of read.nodes) {
    chargeWork?.(1)
    if (exclude.has(read.id(member))) continue
    const node = read.box(member)
    const nx1 = node.x - clearance, nx2 = node.x + node.width + clearance
    const ny1 = node.y - clearance, ny2 = node.y + node.height + clearance
    if (Math.abs(a.x - b.x) < 0.01) {
      if (a.x >= nx1 && a.x <= nx2 && y1 < ny2 && y2 > ny1) return false
    } else if (Math.abs(a.y - b.y) < 0.01) {
      if (a.y >= ny1 && a.y <= ny2 && x1 < nx2 && x2 > nx1) return false
    }
  }
  return true
}

export function routeClearOfNodes(points: readonly Point[], nodes: readonly (FlowBox & { readonly id: string })[], exclude: ReadonlySet<string>, chargeWork?: (operations: number) => void): boolean {
  return routeClearOfGeometryNodes(points, { nodes, id: node => node.id, box: node => node }, exclude, chargeWork)
}

export function routeClearOfGeometryNodes<Node>(points: readonly Point[], read: NodeClearanceRead<Node>, exclude: ReadonlySet<string>, chargeWork?: (operations: number) => void): boolean {
  for (let i = 1; i < points.length; i++) {
    if (!segmentClearOfGeometryNodes(points[i - 1]!, points[i]!, read, exclude, 1, chargeWork)) return false
  }
  return true
}

export function shiftTerminalRunCross(edge: PositionedEdge, direction: Direction, fromEnd: boolean, delta: number): void {
  shiftTerminalRun(edge, fromEnd, layoutFlow(direction).cross, delta)
}

type CrossShiftRead<Node, Edge> = Pick<PortLaneRead<Node, Edge, never>, 'nodes' | 'edges' | 'id' | 'shape' | 'edge' | 'points' | 'label' | 'nearNodes' | 'nearEdges'>
type CrossShiftAccess<Node, Edge> = CrossShiftRead<Node, Edge> & Pick<PortLaneAccess<Node, Edge, never>, 'setAxis' | 'setPoints' | 'setLabel'>

function positionedCrossShift(nodes: PositionedNode[], edges: PositionedEdge[]): CrossShiftAccess<PositionedNode, PositionedEdge> {
  return { nodes, edges, id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    setAxis(node, axis, value) { node[axis] = value }, setPoints(edge, points: Point[]) { edge.points = points }, setLabel(edge, label) { edge.labelPosition = label } }
}

/** Existing replace-on-write route arithmetic over actual path/anchor input. */
export function shiftGeometryRoute<Edge>(access: Pick<PortLaneAccess<never, Edge, never>, 'edge' | 'points' | 'label' | 'setPoints' | 'setLabel'>, edge: Edge, axis: 'x' | 'y', delta: number, fromEnd?: boolean, anchorFar = false): void {
  if (fromEnd === undefined && delta === 0) return
  const beforePoints = access.points(edge), beforeLabel = access.label(edge), route = { points: beforePoints, labelPosition: beforeLabel, ...(fromEnd !== undefined ? { labelBlock: access.edge(edge).labelBlock } : {}) }
  if (fromEnd === undefined) shiftRoute(route, axis, delta)
  else shiftTerminalRun(route, fromEnd, axis, delta, anchorFar)
  if (route.points !== beforePoints) access.setPoints(edge, route.points)
  if (route.labelPosition !== beforeLabel) access.setLabel(edge, route.labelPosition)
}

export function shiftNodeSetCross(movedIds: ReadonlySet<string>, nodes: PositionedNode[], edges: PositionedEdge[], direction: Direction, delta: number): void {
  shiftNodeGeometryCross(positionedCrossShift(nodes, edges), movedIds, direction, delta)
}

export function shiftNodeGeometryCross<Node, Edge>(access: CrossShiftAccess<Node, Edge>, movedIds: ReadonlySet<string>, direction: Direction, delta: number): void {
  const f = layoutFlow(direction)
  for (const node of access.nodes) if (movedIds.has(access.id(node))) access.setAxis(node, f.cross, access.shape(node)[f.cross] + delta)
  for (const edge of access.edges) {
    const data = access.edge(edge), source = movedIds.has(data.source), target = movedIds.has(data.target)
    if (source && target) shiftGeometryRoute(access, edge, f.cross, delta)
    else if (target) shiftGeometryRoute(access, edge, f.cross, delta, true)
    else if (source) shiftGeometryRoute(access, edge, f.cross, delta, false)
  }
}

export function crossShiftSafe(movedIds: ReadonlySet<string>, nodes: PositionedNode[], edges: PositionedEdge[], direction: Direction, delta: number, style: LabelMetricsStyle): boolean {
  return crossShiftGeometrySafe(positionedCrossShift(nodes, edges), movedIds, direction, delta, style)
}

export function crossShiftGeometrySafe<Node, Edge>(access: CrossShiftRead<Node, Edge>, movedIds: ReadonlySet<string>, direction: Direction, delta: number, style: LabelMetricsStyle): boolean {
  const f = layoutFlow(direction), moved = access.nodes.filter(node => movedIds.has(access.id(node)))
  const shifted = new Map(moved.map(node => { const box = access.shape(node); return [access.id(node), { x: f.isHorizontal ? box.x : box.x + delta, y: f.isHorizontal ? box.y + delta : box.y, width: box.width, height: box.height }] as const }))
  for (const box of shifted.values()) if (box.x < 0 || box.y < 0) return false
  for (let i = 0; i < moved.length; i++) {
    const a = shifted.get(access.id(moved[i]!))!
    for (let j = i + 1; j < moved.length; j++) if (boxesWithinGap(a, shifted.get(access.id(moved[j]!))!, 8)) return false
    const near = access.nearNodes?.(a.x - 8, a.y - 8, a.x + a.width + 8, a.y + a.height + 8) ?? access.nodes
    for (const other of near) { if (movedIds.has(access.id(other))) continue; if (boxesWithinGap(a, access.shape(other), 8)) return false }
  }
  for (const node of moved) {
    const box = shifted.get(access.id(node))!, x = box.x + 0.5, y = box.y + 0.5, right = box.x + box.width - 0.5, bottom = box.y + box.height - 0.5
    const near = new Set(access.nearEdges?.(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)) ?? access.edges)
    for (const edge of access.edges) {
      const data = access.edge(edge)
      if (movedIds.has(data.source) || movedIds.has(data.target)) continue
      if (near.has(edge)) {
        const points = access.points(edge)
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1]!, b = points[i]!
          if (Math.max(a.x, b.x) > x && Math.min(a.x, b.x) < right && Math.max(a.y, b.y) > y && Math.min(a.y, b.y) < bottom) return false
        }
      }
      const rect = labelRectangle({ ...data, labelPosition: access.label(edge) }, style)
      if (rect && boxesWithinGap(box, rect, 8)) return false
    }
  }
  return true
}
