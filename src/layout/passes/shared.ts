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
  if (delta <= 0) return
  const f = layoutFlow(direction)
  const expanded = new Set<PositionedGroup>()
  for (const group of flattenPositionedGroups(groups)) {
    if (expanded.has(group) || !rects.some(rect => rectInsideGroup(rect, group))) continue
    expanded.add(group)
    if (f.isHorizontal) {
      if (f.sign > 0) group.width += delta
      else {
        group.x -= delta
        group.width += delta
      }
    } else if (f.sign > 0) group.height += delta
    else {
      group.y -= delta
      group.height += delta
    }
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

export function connectionPort(node: PositionedNode, side: 'N' | 'E' | 'S' | 'W' | DiamondFacet): Point {
  if (isCardinalDiamond(node) && (side === 'NE' || side === 'SE' || side === 'SW' || side === 'NW')) return diamondFacetPorts(node)[side]
  return shapePorts(node)[side as 'N' | 'E' | 'S' | 'W']
}

export function sourceEmissionPort(source: PositionedNode, direction: Direction, index: number, count: number): Point {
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

export function targetFlowPort(target: PositionedNode, direction: Direction): Point {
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
  const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x)
  const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y)
  for (const node of nodes) {
    chargeWork?.(1)
    if (exclude.has(node.id)) continue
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

export function routeClearOfNodes(points: Point[], nodes: readonly (FlowBox & { readonly id: string })[], exclude: ReadonlySet<string>, chargeWork?: (operations: number) => void): boolean {
  for (let i = 1; i < points.length; i++) {
    if (!segmentClearOfNodes(points[i - 1]!, points[i]!, nodes, exclude, 1, chargeWork)) return false
  }
  return true
}

export function shiftTerminalRunCross(edge: PositionedEdge, direction: Direction, fromEnd: boolean, delta: number): void {
  shiftTerminalRun(edge, fromEnd, layoutFlow(direction).cross, delta)
}

export function shiftNodeSetCross(
  movedIds: ReadonlySet<string>,
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  direction: Direction,
  delta: number,
): void {
  const f = layoutFlow(direction)
  for (const node of nodes) {
    if (!movedIds.has(node.id)) continue
    node[f.cross] += delta
  }
  for (const edge of edges) {
    const srcMoved = movedIds.has(edge.source)
    const tgtMoved = movedIds.has(edge.target)
    if (srcMoved && tgtMoved) {
      shiftRoute(edge, f.cross, delta)
    } else if (tgtMoved) {
      shiftTerminalRunCross(edge, direction, true, delta)
    } else if (srcMoved) {
      shiftTerminalRunCross(edge, direction, false, delta)
    }
  }
}

export function crossShiftSafe(
  movedIds: ReadonlySet<string>,
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  direction: Direction,
  delta: number,
  style: LabelMetricsStyle,
): boolean {
  const f = layoutFlow(direction)
  const moved = nodes.filter(node => movedIds.has(node.id))
  const shifted = new Map(moved.map(node => [node.id, {
    x: f.isHorizontal ? node.x : node.x + delta,
    y: f.isHorizontal ? node.y + delta : node.y,
    width: node.width,
    height: node.height,
  }]))
  for (const box of shifted.values()) {
    if (box.x < 0 || box.y < 0) return false
  }
  for (let i = 0; i < moved.length; i++) {
    const a = shifted.get(moved[i]!.id)!
    for (let j = i + 1; j < moved.length; j++) {
      if (boxesWithinGap(a, shifted.get(moved[j]!.id)!, 8)) return false
    }
    for (const other of nodes) {
      if (movedIds.has(other.id)) continue
      if (boxesWithinGap(a, other, 8)) return false
    }
  }
  for (const node of moved) {
    const box = shifted.get(node.id)!
    for (const edge of edges) {
      if (movedIds.has(edge.source) || movedIds.has(edge.target)) continue
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!, b = edge.points[i]!
        if (Math.max(a.x, b.x) > box.x + 0.5 && Math.min(a.x, b.x) < box.x + box.width - 0.5 &&
          Math.max(a.y, b.y) > box.y + 0.5 && Math.min(a.y, b.y) < box.y + box.height - 0.5) return false
      }
      const rect = labelRectangle(edge, style)
      if (rect && boxesWithinGap(box, rect, 8)) return false
    }
  }
  return true
}
