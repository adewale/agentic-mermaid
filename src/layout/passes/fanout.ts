import { positionedRouteAccess, type PortLaneRead, type PortLaneAccess } from './port-access.ts'
import type { Direction, MermaidGraph, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import type { LabelMetricsStyle } from '../../route-contracts.ts'
import { graphReachability, layoutFlow, nodeCrossCenter, nodeMainStart, boxesWithinGap } from '../geometry.ts'
import { flowForwardish, sameFlowLayer, nodeInsideFrames, flattenPositionedGroups, rectInsideGroup, expandGroupGeometryForMainShift, moveKeepsFrameContainment, isCardinalDiamond, sourceEmissionPort, targetFlowPort, symmetricOffsets, doglegBetween, routeClearOfNodes } from './shared.ts'
import { terminalLabelRunLength, terminalLabelCorridorLength, assignBundledFanoutLabels, assignBundledGeometryLabels } from './bundled-labels.ts'
import { hasConstructedBundleRoute, retainConstructedBundleRoutes } from '../bundle-routes.ts'
import { countPointPairCrossings } from '../../shared/edge-crossing-pair.ts'
import { terminalHookLength } from '../route-geometry.ts'
import { laneContextFor, straightLaneFor } from '../route-lanes.ts'
import { labelGeometryPaintClearance, seatCaptionGeometry } from '../label-seat.ts'
import { positionedCaptionAccess, type CaptionSeatAccess } from '../caption-geometry.ts'
import { labelHaloExtension, labelRectangle } from '../../shared/edge-label-geometry.ts'
import { labelSeatPaintContext } from '../graph-paint-support.ts'

/** A grouped fork cannot grow its corridor. Retain its existing readable
 * seats, or admit a complete replacement against the proposed route paint. */
function seatGroupedFanout(
  proposed: Array<{ edge: PositionedEdge; points: Point[] }>,
  nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[],
  direction: Direction, style: LabelMetricsStyle,
): boolean {
  let work = 4_000_000
  const paint = labelSeatPaintContext(nodes, edges, groups, style, units => (work -= units) >= 0)
  if (!paint) return false
  return seatGroupedFanoutGeometry(proposed, positionedCaptionAccess({ nodes, edges, groups }, style), direction, style,
    (edge, point, ignored) => paint.clear(edge, point, new Map(), undefined, ignored))
}

/** Current grouped fork label policy, over genuine route/anchor handles. */
export function seatGroupedFanoutGeometry<Node, Edge, Group>(proposed: Array<{ edge: Edge; points: Point[] }>, access: CaptionSeatAccess<Node, Edge, Group>, direction: Direction, style: LabelMetricsStyle, paintClear: (edge: Edge, point: Point, ignored?: ReadonlySet<Edge>) => boolean): boolean {
  const clearance = labelGeometryPaintClearance(access, style)
  const ignored = new Set(proposed.map(({ edge }) => edge))
  const source = access.nodes.find(node => access.id(node) === access.edge(proposed[0]!.edge).source)!
  const frames = function* (groups: readonly Group[]): Generator<Group> { for (const group of groups) { yield group; yield* frames(access.children(group)) } }
  const containers = [...frames(access.groups)].map(access.group).filter(group => rectInsideGroup(access.shape(source), group))
  const admit = (edge: Edge, point: Point): boolean => {
    const rect = labelRectangle({ ...access.edge(edge), labelPosition: point }, style)
    const halo = rect && clearance.clearPaintRectangle(rect, labelHaloExtension(access.edge(edge), style.lineWidth ?? 1), edge)
    return !!halo && containers.every(group => halo.x > group.x && halo.y > group.y
      && halo.right < group.x + group.width && halo.bottom < group.y + group.height)
      && paintClear(edge, point, ignored)
  }
  const complete = () => proposed.every(({ edge }) => !access.edge(edge).label || !!access.label(edge) && paintClear(edge, access.label(edge)!))
  const retained = proposed.every(({ edge, points }) => {
    if (!access.edge(edge).label) return true
    if (!access.label(edge) || !admit(edge, access.label(edge)!)) return false
    const rect = labelRectangle({ ...access.edge(edge), labelPosition: access.label(edge) }, style)!
    return points.some((b, i) => {
      if (!i) return false
      const a = points[i - 1]!
      return a.x === b.x && a.x >= rect.x && a.x <= rect.right && rect.y >= Math.min(a.y, b.y) && rect.bottom <= Math.max(a.y, b.y)
        || a.y === b.y && a.y >= rect.y && a.y <= rect.bottom && rect.x >= Math.min(a.x, b.x) && rect.right <= Math.max(a.x, b.x)
    })
  })
  return retained && complete() || assignBundledGeometryLabels(proposed, { nodes: access.nodes.map(access.shape), edge: access.edge, setLabel: access.setLabel, seat: (edge, preferred) => seatCaptionGeometry(access, edge, style, preferred) }, direction, style, admit) && complete()
}

/** The forward edges of a fan-out the symmetric emitter owns, sorted by
 * target cross centre, or undefined. A rectangle or diamond source emits to
 * 2–3 rectangle leaves fed only by it, peers on one rank that do not reach
 * each other; a grouped rectangle source owns only targets in its groups.
 * `raw` is the source's forward edges. */
export function symmetricFanout(source: PositionedNode, raw: readonly PositionedEdge[], edges: readonly PositionedEdge[], nodeMap: ReadonlyMap<string, PositionedNode>, groups: PositionedGroup[], direction: Direction, reaches: (from: string, to: string) => boolean): PositionedEdge[] | undefined {
  return symmetricFanoutGeometry({ nodes: [...nodeMap.values()], edges, groups, id: node => node.id, shape: node => node, edge: edge => edge, group: group => group, children: group => group.children }, source, raw, direction, reaches)
}

/** Current symmetric emitter ownership, over actual frames and authored
 * relationship metadata. Local handles are independent of public draw IDs. */
export function symmetricFanoutGeometry<Node, Edge, Group>(access: Pick<PortLaneRead<Node, Edge, Group>, 'nodes' | 'edges' | 'groups' | 'id' | 'shape' | 'edge' | 'group' | 'children'>, source: Node, raw: readonly Edge[], direction: Direction, reaches: (from: string, to: string) => boolean): Edge[] | undefined {
  if (raw.length < 2 || raw.length > 3) return undefined
  const shape = (node: Node) => access.shape(node), id = (node: Node) => access.id(node), data = (edge: Edge) => access.edge(edge)
  if (shape(source).shape !== 'rectangle' && shape(source).shape !== 'diamond') return undefined
  const groups: Group[] = []
  const flatten = (items: readonly Group[]) => { for (const group of items) { groups.push(group); flatten(access.children(group)) } }
  flatten(access.groups)
  const contains = (node: Node) => groups.filter(group => rectInsideGroup(shape(node), access.group(group)))
  const routeOnly = !isCardinalDiamond(shape(source)) && contains(source).length > 0
  const nodeMap = new Map(access.nodes.map(node => [id(node), node]))
  const sorted = [...raw].sort((a, b) => nodeCrossCenter(shape(nodeMap.get(data(a).target)!), direction) - nodeCrossCenter(shape(nodeMap.get(data(b).target)!), direction))
  const targets = sorted.map(edge => nodeMap.get(data(edge).target)).filter((node): node is Node => node !== undefined)
  if (targets.length !== sorted.length) return undefined
  const scope = (node: Node) => contains(node).map(group => access.group(group).id).join('\u0000')
  const home = routeOnly ? scope(source) : ''
  if (!targets.every(target => shape(target).shape === 'rectangle' && (routeOnly ? scope(target) === home : isCardinalDiamond(shape(source)) || contains(target).length === 0))) return undefined
  if (!sameFlowLayer(targets.map(shape), direction, 40)) return undefined
  if (!targets.every(target => access.edges.every(edge => data(edge).source !== id(target) && (data(edge).target !== id(target) || data(edge).source === id(source))))) return undefined
  for (let i = 0; i < targets.length; i++) for (let j = 0; j < targets.length; j++) if (i !== j && reaches(id(targets[i]!), id(targets[j]!))) return undefined
  return sorted
}

type FanoutBox = Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>
export interface FanoutGeometryAccess<Node, Edge, Group> extends Pick<PortLaneAccess<Node, Edge, Group>,
  'nodes' | 'edges' | 'groups' | 'id' | 'shape' | 'edge' | 'points' | 'label' | 'group' | 'children' | 'ownsInputs' | 'setPoints' | 'setLabel'> {
  setBox(node: Node, box: FanoutBox, order: 'placement' | 'x' | 'y'): void
  setGroupField(group: Group, field: keyof FanoutBox, value: number): void
  geometryCheckpoint(targets: readonly Node[]): { commit(): void; rollback(): void }
  predictLanes(source: Node, edges: readonly Edge[]): readonly (number | null)[]
  stageLabels(proposed: Array<{ edge: Edge; points: Point[] }>, routeOnly: boolean): readonly (Point | undefined)[] | undefined
  isBundled(edge: Edge): boolean
  hasConstructed(edge: Edge): boolean
  clearCertificate(edge: Edge): void
  retain(edges: readonly Edge[]): void
}

export function applySymmetricFanoutEmissions(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, bundled: Set<PositionedEdge>, style: LabelMetricsStyle): void {
  const access = positionedRouteAccess(nodes, edges, groups, style)
  emitSymmetricFanoutGeometry({ ...access,
    setBox(node, box, order) {
      if (order === 'placement') { node.width = box.width; node.height = box.height; node.x = box.x; node.y = box.y }
      else node[order] = box[order]
    }, setGroupField(group, field, value) { group[field] = value },
    geometryCheckpoint(targets) {
      const oldTargets = targets.map(t => ({ t, x: t.x, y: t.y, width: t.width, height: t.height }))
      const oldGroups = flattenPositionedGroups(groups).map(group => ({ group, x: group.x, y: group.y, width: group.width, height: group.height }))
      return { commit() {}, rollback() {
        for (const old of oldTargets) { old.t.x = old.x; old.t.y = old.y; old.t.width = old.width; old.t.height = old.height }
        for (const old of oldGroups) { old.group.x = old.x; old.group.y = old.y; old.group.width = old.width; old.group.height = old.height }
      } }
    },
    predictLanes(source, sorted) { const { ctx, axis } = laneContextFor(nodes, edges, graph.direction, style, groups); const nodeMap = new Map(nodes.map(node => [node.id, node])); return sorted.map(edge => straightLaneFor(edge, source, nodeMap.get(edge.target)!, ctx, axis)) },
    stageLabels(proposed, routeOnly) {
      const staged = proposed.map(({ edge, points }) => ({ edge: { ...edge, points }, points })), replacements = new Map(proposed.map(({ edge }, i) => [edge, staged[i]!.edge]))
      const peers = edges.map(edge => replacements.get(edge) ?? edge)
      if (routeOnly && staged.some(({ edge }) => edge.label)) { if (!seatGroupedFanout(staged, nodes, peers, groups, graph.direction, style)) return undefined }
      else assignBundledFanoutLabels(staged, { nodes, edges: peers, groups }, graph.direction, style)
      return staged.map(({ edge }) => edge.labelPosition)
    },
    isBundled: edge => bundled.has(edge), hasConstructed: hasConstructedBundleRoute,
    clearCertificate(edge) { edge.routeCertificate = undefined }, retain(members) { retainConstructedBundleRoutes(members, bundled) },
  }, graph, style)
}

/** Existing placement/corridor/fork order over actual numeric geometry. */
export function emitSymmetricFanoutGeometry<Node, Edge, Group>(access: FanoutGeometryAccess<Node, Edge, Group>, graph: MermaidGraph, style: LabelMetricsStyle): void {
  const { nodes, edges, groups } = access
  const flatten = function* (items: readonly Group[]): Generator<Group> { for (const group of items) { yield group; yield* flatten(access.children(group)) } }
  const inside = (node: Node) => nodeInsideFrames(access.shape(node), [...flatten(groups)].map(group => access.group(group)))
  const reaches = graphReachability(graph.edges)
  const nodeMap = new Map(nodes.map(n => [access.id(n), n]))
  const bySource = new Map<string, Edge[]>()
  for (const at of edges) {
    const edge = access.edge(at), source = nodeMap.get(edge.source), target = nodeMap.get(edge.target)
    if (edge.source === edge.target || source === undefined || target === undefined || !flowForwardish(access.shape(source), access.shape(target), graph.direction)) continue
    if (!bySource.has(edge.source)) bySource.set(edge.source, [])
    bySource.get(edge.source)!.push(at)
  }
  const f = layoutFlow(graph.direction)
  for (const [sourceId, raw] of bySource) {
    const source = nodeMap.get(sourceId)
    const sorted = source === undefined ? undefined : symmetricFanoutGeometry(access, source, raw, graph.direction, reaches)
    if (source === undefined || !sorted) continue
    const targets = sorted.map(e => nodeMap.get(access.edge(e).target)!)
    // A grouped rectangle keeps ELK's target placement: moving a member would
    // need its group refitted. Its fork is still emitted symmetrically, with
    // one shared elbow and level label seats; the terminal runs follow the
    // targets where ELK centred them under the source.
    const routeOnly = !isCardinalDiamond(access.shape(source)) && inside(source)
    if (routeOnly) {
      // The straightener's own lanes stand when they already mirror about the
      // source: a symmetric pair of straight lines needs no constructed fork.
      const centre = nodeCrossCenter(access.shape(source), graph.direction)
      const lanes = access.predictLanes(source, sorted)
      if (lanes.every((lane, i) => lane !== null && Math.abs(lane - centre + (lanes[lanes.length - 1 - i]! - centre)) <= 1)) continue
    }

    const oldTargets = targets.map(t => { const { x, y, width, height } = access.shape(t); return { x, y, width, height } })
    const targetGroups = new Map(targets.map(target => [access.id(target), [...flatten(groups)].filter(group => rectInsideGroup(access.shape(target), access.group(group)))]))
    const transaction = access.geometryCheckpoint(targets)
    let open = true
    const restoreGeometry = () => { transaction.rollback(); open = false }
    try {
    const maxWidth = Math.max(...targets.map(t => access.shape(t).width))
    const maxHeight = Math.max(...targets.map(t => access.shape(t).height))
    const axis = nodeCrossCenter(access.shape(source), graph.direction)
    const rank = Math.min(...targets.map(t => nodeMainStart(access.shape(t), graph.direction)))
    const spacing = (f.isHorizontal ? maxHeight : maxWidth) + 28
    const offsets = symmetricOffsets(targets.length, spacing)
    const sourceAlignedCross = isCardinalDiamond(access.shape(source))
      ? sorted.map((_, i) => sourceEmissionPort(access.shape(source), graph.direction, i, sorted.length)[f.cross])
      : undefined
    const placeTargets = (crossCenters: number[]) => {
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i]!
        access.setBox(target, f.isHorizontal ? { x: rank, y: crossCenters[i]! - maxHeight / 2, width: maxWidth, height: maxHeight }
          : { x: crossCenters[i]! - maxWidth / 2, y: rank, width: maxWidth, height: maxHeight }, 'placement')
      }
    }
    if (!routeOnly) placeTargets(sourceAlignedCross ?? offsets.map(offset => axis + offset))
    const targetIds = new Set(targets.map(t => access.id(t)))
    const placementClear = (): boolean => {
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i]!
        if (access.shape(target).x < 0 || access.shape(target).y < 0) return false
        // Late fan-out placement must preserve every original enclosure. Main
        // axis expansion below may enlarge a group, but never evict a member.
        if (!targetGroups.get(access.id(target))!.every(group => rectInsideGroup(access.shape(target), access.group(group)))) return false
        for (let j = i + 1; j < targets.length; j++) {
          if (boxesWithinGap(access.shape(target), access.shape(targets[j]!), 8)) return false
        }
      }
      for (const target of targets) {
        for (const other of nodes) {
          if (targetIds.has(access.id(other))) continue
          if (boxesWithinGap(access.shape(target), access.shape(other), 8)) return false
        }
      }
      return true
    }
    let clear = routeOnly || placementClear()
    if (!clear && sourceAlignedCross) {
      placeTargets(offsets.map(offset => axis + offset))
      clear = placementClear()
    }
    if (!clear) {
      restoreGeometry()
      continue
    }

    const sourceEdge = f.isHorizontal
      ? (f.sourceSide === 'E' ? access.shape(source).x + access.shape(source).width : access.shape(source).x)
      : (f.sourceSide === 'S' ? access.shape(source).y + access.shape(source).height : access.shape(source).y)
    let targetEdge = f.isHorizontal
      ? (f.sign > 0 ? Math.min(...targets.map(t => access.shape(t).x)) : Math.max(...targets.map(t => access.shape(t).x + access.shape(t).width)))
      : (f.sign > 0 ? Math.min(...targets.map(t => access.shape(t).y)) : Math.max(...targets.map(t => access.shape(t).y + access.shape(t).height)))
    const requiredCorridor = Math.max(0, ...sorted.map(edge => terminalLabelCorridorLength(access.edge(edge), graph.direction, style)))
    const currentCorridor = (targetEdge - sourceEdge) * f.sign
    if (!routeOnly && requiredCorridor > currentCorridor + 0.001) {
      const delta = requiredCorridor - currentCorridor
      const targetRectsBeforeShift = targets.map(t => ({ x: access.shape(t).x, y: access.shape(t).y, width: access.shape(t).width, height: access.shape(t).height }))
      for (const target of targets) {
        const box = access.shape(target)
        access.setBox(target, { x: box.x + (f.isHorizontal ? delta * f.sign : 0), y: box.y + (f.isHorizontal ? 0 : delta * f.sign), width: box.width, height: box.height }, f.isHorizontal ? 'x' : 'y')
      }
      expandGroupGeometryForMainShift(groups, access.group, access.children, access.setGroupField, targetRectsBeforeShift, graph.direction, delta)
      clear = placementClear()
      if (!clear) {
        restoreGeometry()
        continue
      }
      targetEdge = f.isHorizontal
        ? (f.sign > 0 ? Math.min(...targets.map(t => access.shape(t).x)) : Math.max(...targets.map(t => access.shape(t).x + access.shape(t).width)))
        : (f.sign > 0 ? Math.min(...targets.map(t => access.shape(t).y)) : Math.max(...targets.map(t => access.shape(t).y + access.shape(t).height)))
    }
    // A diamond may own grouped targets. Only the corridor shift refits their
    // frames, so the settled placement must leave each member inside them.
    if (!routeOnly && !targets.every((target, i) => moveKeepsFrameContainment(oldTargets[i]!, access.shape(target), [...flatten(groups)].map(group => access.group(group))))) {
      restoreGeometry()
      continue
    }
    const requiredTerminalRun = Math.max(0, ...sorted.map(edge => terminalLabelRunLength(access.edge(edge), graph.direction, style, sourceEdge, targetEdge)))
    const midpointElbow = sourceEdge + (targetEdge - sourceEdge) * 0.5
    const capacityElbow = targetEdge - f.sign * requiredTerminalRun
    const elbow = ((capacityElbow - midpointElbow) * f.sign < 0) ? capacityElbow : midpointElbow
    // Unmoved targets must still leave the source its own hook before the elbow.
    if (routeOnly && (elbow - sourceEdge) * f.sign < Math.max(...sorted.map(edge => terminalHookLength(style, access.edge(edge), 'start'))) - 0.001) continue
    // Continue a centred approach through an internal rectangular fork only
    // where the bundler already admitted its outgoing trunk to this elbow.
    const centrePort = sourceEmissionPort(access.shape(source), graph.direction, 0, 1)
    const keepTrunk = access.shape(source).shape === 'rectangle' && (elbow - centrePort[f.main]) * f.sign > 0 && sorted.every(edge => {
      const [start, next] = access.points(edge)
      return !access.edge(edge).label && access.isBundled(edge) && !!start && !!next && start.x === centrePort.x && start.y === centrePort.y
        && next[f.cross] === centrePort[f.cross] && (next[f.main] - elbow) * f.sign >= 0 && access.hasConstructed(edge)
    }) && edges.some(edge => {
      if (access.edge(edge).target !== access.id(source) || access.edge(edge).style === 'invisible') return false
      const entry = access.points(edge).at(-1), previous = access.points(edge).at(-2)
      const facing = targetFlowPort(access.shape(source), graph.direction)
      return !!entry && !!previous && entry.x === facing.x && entry.y === facing.y && previous[f.cross] === facing[f.cross]
        && (entry[f.main] - previous[f.main]) * f.sign > 0
    })
    const proposed: Array<{ edge: Edge; points: Point[] }> = []
    for (let i = 0; i < sorted.length; i++) {
      const edge = sorted[i]!
      const target = nodeMap.get(access.edge(edge).target)!
      const points = doglegBetween(keepTrunk ? { ...centrePort } : sourceEmissionPort(access.shape(source), graph.direction, i, sorted.length), targetFlowPort(access.shape(target), graph.direction), graph.direction, elbow)
      if (!routeClearOfNodes(points, nodes.map(node => ({ id: access.id(node), ...access.shape(node) })), new Set([access.edge(edge).source, access.edge(edge).target]))) { clear = false; break }
      proposed.push({ edge, points })
    }
    // Unmoved neighbours keep their routes; the rebuilt fork may not cross more of them.
    if (clear && routeOnly) {
      const foreign = edges.filter(edge => !raw.includes(edge) && access.edge(edge).style !== 'invisible')
      const crossings = (route: readonly Point[]) => foreign.reduce((sum, other) => sum + countPointPairCrossings(route, access.points(other)), 0)
      clear = proposed.reduce((sum, { points }) => sum + crossings(points), 0) <= proposed.reduce((sum, { edge }) => sum + crossings(access.points(edge)), 0)
    }
    if (!clear) {
      restoreGeometry()
      continue
    }
    // Route-only forks cannot enlarge their corridor. Prove the entire label
    // transaction against the proposed ink before replacing the live routes.
    const labels = access.stageLabels(proposed, routeOnly)
    if (!labels) { restoreGeometry(); continue }
    for (let i = 0; i < proposed.length; i++) {
      const { edge, points } = proposed[i]!
      access.setPoints(edge, points)
      access.setLabel(edge, labels[i])
      access.clearCertificate(edge)
    }
    access.retain(proposed.map(proposal => proposal.edge))
    } finally { if (open) transaction.commit() }
  }
}
