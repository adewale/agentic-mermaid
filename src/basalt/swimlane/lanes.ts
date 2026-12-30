import type { SwimlaneAccess, SwimlaneNodeData, SwimlaneGroupData, SwimlaneEdgeData, SwimlaneOptions } from './access.ts'
import { SWIMLANE_ROUTING_FAILURE as ROUTING_FAILURE, type SwimlaneGapPlan } from './controller.ts'
import { estimateNodeSize } from '../../layout/graph-measurement.ts'
import { resolveGroupInlineStyle } from '../../color-resolver.ts'
import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import { graphTextBlock } from '../../graph-text.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import { graphEdgeMarkerPaintRegions } from '../../graph-connectors.ts'
import { resolveLabelContent } from '../../shared/display-text.ts'
import { diagramTitleBand, positionDiagramTitle, resolveRenderStyle } from '../../styles.ts'
import { pointOnRoutingBoundary, shapeCardinalPorts, shapeRoutingProfile } from '../../shape-outline.ts'
import { routeOrthogonal, routeStraight, type RouterDirection } from '../../layout/orthogonal-router.ts'
import { boxesWithinGap } from '../../layout/geometry.ts'
import { rectangleFromSize, rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import { labelBoxAt, terminalLabelCorridorLength, terminalReadableGap } from '../../layout/passes/bundled-labels.ts'
import { CLEARANCE } from '../../layout/route-geometry.ts'
import { labelHaloExtension } from '../../shared/edge-label-geometry.ts'
import type { Direction, MermaidGraph, MermaidSubgraph, Point } from '../../types.ts'
import { swimlanePartitions } from '../../swimlane/model.ts'
import { gridPortSides, swimlaneGrid, type LaneCell } from '../../swimlane/grid.ts'
import { BasaltInvariantError } from '../invariant-error.ts'
import { partLayoutHints } from '../../layout/layout-hints.ts'

// The lane controller, Basalt-owned: lanes and steps from the shared grid
// (swimlane/grid.ts), each lane's contents measured by the access's own
// placement, then band placement and every final route, on Basalt's geometry
// slab (storage.ts).

type GapPlan = SwimlaneGapPlan

function gapStays(gaps: GapPlan, captioned: ReadonlySet<number>, index: number): boolean {
  return gaps.kept === 'all' || gaps.kept.has(index) || (captioned.has(index) && !gaps.dropped.has(index))
}

/** `channelled` names the reciprocal pairs (by occurrence key) that keep
 * their outside channels because their direct routes crossed. */
export function layoutSwimlaneGeometry<Node extends SwimlaneNodeData, Group extends SwimlaneGroupData<Group>, Edge extends SwimlaneEdgeData, Result>(graph: MermaidGraph, options: SwimlaneOptions, diagramTitle: string | undefined, channelled: ReadonlySet<string>, gaps: GapPlan, createAccess: (style: ReturnType<typeof resolveRenderStyle>) => SwimlaneAccess<Node, Group, Edge, Result>): Result {
  assertMermaidGraphWork(graph)
  const horizontal = graph.direction === 'LR' || graph.direction === 'RL'
  const padding = options.padding ?? 40, inset = 24, gap = Math.max(48, options.nodeSpacing ?? 32)
  const style = resolveRenderStyle(options, undefined, options.styleFace)
  const access = createAccess(style)
  const edges: Edge[] = graph.edges.map((edge, edgeIndex) => access.edge(graph, edge, edgeIndex, style))
  const titleBand = diagramTitleBand(diagramTitle, style)
  const lanes = swimlanePartitions(graph)
  access.lanes?.(lanes)
  // Build lane inputs once. Filtering the entire graph for every lane makes
  // a diagram with many small lanes need quadratic ownership work.
  const owners = new Map<string, number>(), sourceGroups = new Map<string, MermaidSubgraph>()
  const inputs = lanes.map((lane, index) => {
    owners.set(lane.id, index)
    for (const id of lane.nodes) owners.set(id, index)
    const groups = lane.source?.children ?? []
    const visit = (group: MermaidSubgraph): void => { owners.set(group.id, index); sourceGroups.set(group.id, group); group.children.forEach(visit) }
    groups.forEach(visit)
    return { ...graph, nodes: new Map<string, typeof graph.nodes extends Map<string, infer N> ? N : never>(), edges: [] as MermaidGraph['edges'], subgraphs: groups }
  })
  for (const [id, node] of graph.nodes) {
    const owner = owners.get(id)
    if (owner !== undefined) inputs[owner]!.nodes.set(id, node)
  }
  // Self-loops have no rank/order contribution. Swimlane owns their routes,
  // so generic placement's loop-attachment capacity must not reject them. An
  // edge to or from the lane itself is not a shape of the lane's local graph:
  // the lane router, which resolves lane endpoints, draws it. Each lane's
  // edges keep their index in the whole graph, which its hints name.
  const laneEdges = lanes.map((): number[] => [])
  graph.edges.forEach((edge, index) => {
    const owner = owners.get(edge.source)
    if (edge.source === edge.target || owner === undefined || owner !== owners.get(edge.target)) return
    const lane = lanes[owner]!.id
    if (edge.source !== lane && edge.target !== lane) { inputs[owner]!.edges.push(edge); laneEdges[owner]!.push(index) }
  })
  const occurrences = new Map<string, Edge[]>()
  for (const edge of edges) {
    if (edge.style === 'invisible') continue
    const key = [edge.source, edge.target].sort().join('\0'), pair = occurrences.get(key) ?? []
    pair.push(edge); occurrences.set(key, pair)
  }
  for (const [key, pair] of occurrences) if (pair.length < 2 && pair[0]!.source !== pair[0]!.target) occurrences.delete(key)
  // A reciprocal hand-off between two tasks in neighbouring lanes (a request
  // and its answer, work and its rework) runs directly across the gap the
  // lanes share, the two directions side by side, instead of round the
  // outside on occurrence channels, each caption on its own route (the gap
  // holds both of a pair captioned both ways). A pair whose direct routes
  // cross, or whose captions find no seat clear of the other route, keeps its
  // channels (layoutLanes tries again).
  const reciprocal = new Map([...occurrences].filter(([key, pair]) => pair.length === 2 && pair[0]!.source === pair[1]!.target && pair[0]!.target === pair[1]!.source
    && !channelled.has(key)
    && graph.nodes.has(pair[0]!.source) && graph.nodes.has(pair[0]!.target) && Math.abs(owners.get(pair[0]!.source)! - owners.get(pair[0]!.target)!) === 1))
  // Independent caption seating needs genuine room between lanes for its
  // terminal markers and visible shaft, including ordinary hand-offs that
  // interact with an occurrence channel. Measure that space once, before packing.
  let laneGap = gap, contentGap = gap, layerGap = Math.max(options.layerSpacing ?? 64, 64)
  if (occurrences.size) for (const edge of edges) {
    if (edge.style === 'invisible' || edge.source === edge.target) continue
    if (owners.get(edge.source) !== owners.get(edge.target)) laneGap = Math.max(laneGap, terminalLabelCorridorLength(edge, horizontal ? 'TD' : 'LR', style))
    else {
      const corridor = terminalLabelCorridorLength(edge, graph.direction, style)
      contentGap = Math.max(contentGap, corridor); layerGap = Math.max(layerGap, corridor)
    }
  }
  const clearance = occurrences.size ? Math.max(8, (style.edgeBendRadius ?? 0) + style.lineWidth / 2) : 0
  const stubGap = Math.max(12, clearance + 4)
  // Every task takes a step (rank) along the authored flow, shared by all
  // lanes, and a track across its own lane (swimlaneGrid).
  const grid = swimlaneGrid(graph, lanes, options.placementHints)
  // Two hand-offs between neighbouring tasks of one lane on one track
  // (parallel, or a pair back and forth) run directly between the faces the
  // tasks turn to each other, side by side, instead of round the outside.
  const alongLane = new Map([...occurrences].filter(([key, pair]) => {
    if (pair.length !== 2 || channelled.has(key) || pair[0]!.source === pair[0]!.target) return false
    const from = grid.cellOf.get(pair[0]!.source), to = grid.cellOf.get(pair[0]!.target)
    return !!from && !!to && !from.group && !to.group && from.lane === to.lane && grid.track.get(from) === grid.track.get(to) && Math.abs(grid.rank.get(from)! - grid.rank.get(to)!) === 1
  }))
  // The face a route leaves or enters a task by follows the grid
  // (gridPortSides); a lane or group endpoint is met across lanes toward the
  // other lane, within one along the process direction.
  const forward = graph.direction !== 'RL' && graph.direction !== 'BT'
  const portSide = (id: string, other: string, end: 'source' | 'target'): RouterDirection => {
    const sides = end === 'source' ? gridPortSides(grid, id, other, graph.direction) : gridPortSides(grid, other, id, graph.direction)
    if (sides) return sides[end]
    const exiting = end === 'source' ? forward : !forward
    const ownLane = owners.get(id), otherLane = owners.get(other), crossing = ownLane !== undefined && otherLane !== undefined && ownLane !== otherLane
    return crossing ? (horizontal ? (otherLane > ownLane ? 'S' : 'N') : (otherLane > ownLane ? 'E' : 'W')) : horizontal ? (exiting ? 'E' : 'W') : (exiting ? 'S' : 'N')
  }
  const loops = selfLoopPlans<Edge>(graph, edges, occurrences, owners, horizontal, portSide)
  const compact = compactNodeSizes(graph, style, options.nodeSizes, new Set(edges.filter(edge => edge.source === edge.target).map(edge => edge.source)))
  const nodeSizes = occurrences.size ? occurrenceNodeSizes<Edge>(graph, occurrences, owners, horizontal, style, compact, loops) : compact
  // Placement reserves each task's self-loops beside it, inside its own lane
  // and groups: the reserve is centred across the process direction, so
  // routes between aligned tasks stay straight, and one-sided along it.
  const reserves = new Map<string, Record<RouterDirection, number>>(), taskSizes = new Map<string, { width: number; height: number }>()
  const placementSizes = loops.size ? new Map(nodeSizes) : nodeSizes
  for (const [id, plan] of loops) {
    const node = graph.nodes.get(id)!
    const size = nodeSizes?.get(id) ?? estimateNodeSize(id, resolveLabelContent(node.label, node.labelContent), node.shape, style, graph.direction, undefined, node.labelBlock, undefined, node.semanticShape)
    const reach = selfLoopGeometry<Edge>(plan, size.width, size.height, style, stubGap).reach
    const across = horizontal ? Math.max(reach.N, reach.S) : Math.max(reach.E, reach.W)
    const reserve = horizontal ? { ...reach, N: across, S: across } : { ...reach, E: across, W: across }
    reserves.set(id, reserve)
    taskSizes.set(id, size)
    ;(placementSizes as Map<string, { width: number; height: number }>).set(id, { width: size.width + reserve.W + reserve.E, height: size.height + reserve.N + reserve.S })
  }
  // Each lane's tasks and nested groups are measured, and the grid places
  // them. Only a group that holds no task needs an ordinary layout, for the
  // size of its box. A lane's layout takes the hints on its own nodes and
  // edges, resolved against the whole graph before it split into lanes.
  const measured = lanes.map((lane, index) => {
    const placementHints = partLayoutHints(options.placementHints, inputs[index]!.nodes, laneEdges[index]!)
    const local = access.measure(inputs[index]!, { ...options, padding: inset, nodeSpacing: contentGap, layerSpacing: layerGap, nodeSizes: placementSizes, placementHints }, style, grid.cells.some(cell => cell.lane === index && cell.group !== undefined))
    const title = graphTextBlock(resolveLabelContent(lane.label, lane.source?.labelContent), style, 'group')
    return { lane, local, title }
  })
  const localNodes = new Map<string, Node>(), localGroups = new Map<string, Group>()
  const collectLocal = (group: Group): void => { localGroups.set(group.id, group); group.children.forEach(collectLocal) }
  for (const { local } of measured) {
    for (const node of local.nodes) localNodes.set(node.id, node)
    local.groups.forEach(collectLocal)
  }
  const cellBox = (cell: LaneCell): Pick<Rectangle, 'x' | 'y' | 'width' | 'height'> => { const subject = cell.group ? localGroups.get(cell.id) : localNodes.get(cell.id); return subject === undefined ? { x: 0, y: 0, width: 0, height: 0 } : access.frame(subject) }
  const alongOf = (box: Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>) => horizontal ? box.width : box.height, acrossOf = (box: Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>) => horizontal ? box.height : box.width
  // Each rank is as long as its longest cell. A task is aligned along its
  // rank by its own centre, not by its self-loop reserve, so routes between
  // aligned tasks stay straight: its extent before (left or above) and after
  // that centre.
  const extent = (cell: LaneCell): [number, number] => {
    const box = cellBox(cell), reserve = cell.group ? undefined : reserves.get(cell.id)
    const task = reserve && taskSizes.get(cell.id)
    const before = reserve && task ? (horizontal ? reserve.W + task.width / 2 : reserve.N + task.height / 2) : alongOf(box) / 2
    return [before, alongOf(box) - before]
  }
  // A group nested in a lane frames its members: around them its padding,
  // and its title band across its top. Each member at the frame's edge keeps
  // that room before (left or above) or after it, along the flow and across
  // its lane, for every frame whose edge it lies on; a frame one step long is
  // as long as its title too.
  const margins = new Map<LaneCell, { alongBefore: number; alongAfter: number; acrossBefore: number; acrossAfter: number }>()
  for (const nest of grid.nested) {
    const header = localGroups.get(nest.group.id)?.headerHeight ?? 0, padX = style.groupPaddingX, padY = style.groupPaddingY
    const frame = horizontal ? { alongBefore: padX, alongAfter: padX, acrossBefore: header + padY, acrossAfter: padY } : { alongBefore: header + padY, alongAfter: padY, acrossBefore: padX, acrossAfter: padX }
    const ranks = nest.cells.map(cell => grid.rank.get(cell)!), from = Math.min(...ranks), to = Math.max(...ranks)
    const title = (localGroups.get(nest.group.id)?.labelBlock?.width ?? 0) + 2 * (style.groupLabelPaddingX ?? style.groupPaddingX)
    // The title runs along a horizontal flow, and across a vertical one.
    const short = horizontal ? from === to : nest.tracks === 1
    const content = Math.max(...nest.cells.map(cell => horizontal ? alongOf(cellBox(cell)) : acrossOf(cellBox(cell)))) + 2 * padX
    const widen = short ? Math.max(0, title - content) / 2 : 0
    for (const cell of nest.cells) {
      const margin = margins.get(cell) ?? { alongBefore: 0, alongAfter: 0, acrossBefore: 0, acrossAfter: 0 }, at = grid.rank.get(cell)!, track = grid.track.get(cell)!
      if (at === (forward ? from : to)) margin.alongBefore += frame.alongBefore + (horizontal ? widen : 0)
      if (at === (forward ? to : from)) margin.alongAfter += frame.alongAfter + (horizontal ? widen : 0)
      if (track === nest.track) margin.acrossBefore += frame.acrossBefore + (horizontal ? 0 : widen)
      if (track === nest.track + nest.tracks - 1) margin.acrossAfter += frame.acrossAfter + (horizontal ? 0 : widen)
      margins.set(cell, margin)
    }
  }
  const rankBefore = Array.from({ length: grid.ranks }, () => 0), rankAfter = Array.from({ length: grid.ranks }, () => 0), rankGap = Array.from({ length: grid.ranks }, () => layerGap)
  for (const cell of grid.cells) {
    const at = grid.rank.get(cell)!, [before, after] = extent(cell), margin = margins.get(cell)
    rankBefore[at] = Math.max(rankBefore[at]!, before + (margin?.alongBefore ?? 0)); rankAfter[at] = Math.max(rankAfter[at]!, after + (margin?.alongAfter ?? 0))
  }
  // A captioned route to the next rank of its lane widens the gap it runs
  // along to hold its caption between its ends; one between lanes widens the
  // gap it crosses into its target lane, or out of its source lane when it
  // runs back across the lanes (the lead of the lane after the divider), to
  // hold its painted caption clear of the divider and that lane's tasks, so
  // the caption sits in a lane the hand-off joins, not one it only passes
  // (across a vertical flow, only a straight one: a turning route also runs
  // along a lane). Only such a gap, or one a route needs (`kept`), stays.
  const laneGaps = lanes.map(() => laneGap), captionGaps = new Set<number>()
  for (const edge of edges) {
    if (!edge.label || edge.style === 'invisible' || edge.source === edge.target) continue
    const from = grid.cellOf.get(edge.source), to = grid.cellOf.get(edge.target)
    if (!from || !to || from === to) continue
    const [a, b] = [grid.rank.get(from)!, grid.rank.get(to)!]
    if (from.lane === to.lane) { if (b === a + 1) rankGap[a] = Math.max(rankGap[a]!, terminalLabelCorridorLength(edge, horizontal ? 'LR' : 'TD', style)) }
    else if (horizontal || a === b) {
      const k = to.lane > from.lane ? to.lane - 1 : from.lane - 1
      const caption = paintedCaption(edge, { x: 0, y: 0 }, style)
      // Between neighbouring lanes the caption may reach the gap from either
      // end; across further lanes the gap alone holds it with its marker.
      const across = Math.abs(to.lane - from.lane) > 1 ? (horizontal ? caption.height : caption.width) + 16 + terminalReadableGap(style) / 2 : 0
      laneGaps[k] = Math.max(laneGaps[k]!, (horizontal ? caption.height : caption.width) + 16, across)
      captionGaps.add(k)
    }
  }
  // A pair side by side holds both captions, one after the other along its
  // routes: across the gap between neighbouring lanes, or along the step
  // between neighbouring tasks.
  for (const pair of reciprocal.values()) {
    if (pair.filter(edge => edge.label).length < 2) continue
    const k = Math.min(owners.get(pair[0]!.source)!, owners.get(pair[0]!.target)!)
    const extent = pair.reduce((sum, edge) => { const caption = paintedCaption(edge, { x: 0, y: 0 }, style); return sum + (horizontal ? caption.height : caption.width) }, 0)
    laneGaps[k] = Math.max(laneGaps[k]!, extent + 24)
    captionGaps.add(k)
  }
  for (const pair of alongLane.values()) {
    if (!pair.some(edge => edge.label)) continue
    const at = Math.min(...pair.map(edge => grid.rank.get(grid.cellOf.get(edge.source)!)!))
    // Routes half the narrower face apart hold their captions side by side
    // where they are that far apart; otherwise one after the other.
    const apart = Math.min(...pair.slice(0, 1).flatMap(edge => [edge.source, edge.target]).map(id => acrossOf(cellBox(grid.cellOf.get(id)!)))) / 2
    const wide = Math.max(...pair.filter(edge => edge.label).map(edge => { const caption = paintedCaption(edge, { x: 0, y: 0 }, style); return horizontal ? caption.height : caption.width }))
    const corridors = pair.map(edge => terminalLabelCorridorLength(edge, horizontal ? 'LR' : 'TD', style))
    rankGap[at] = Math.max(rankGap[at]!, apart >= wide + 4 ? Math.max(...corridors) : corridors.reduce((sum, length) => sum + length, 0))
  }
  // Ranks run along the flow's direction; each gap keeps its rank pair.
  const rankCentre: number[] = []
  let content = 0
  for (let step = 0; step < grid.ranks; step++) {
    const at = forward ? step : grid.ranks - 1 - step
    rankCentre[at] = content + rankBefore[at]!
    content += rankBefore[at]! + rankAfter[at]! + (step + 1 < grid.ranks ? rankGap[forward ? at : at - 1]! : 0)
  }
  // Lane titles sit at the leading edge of the flow: down the lane's left
  // (or, right to left, right) side across a horizontal flow, turned to read
  // bottom to top, and across the top of each lane of a vertical one.
  const headerSide = horizontal ? forward ? 'left' as const : 'right' as const : undefined
  // A turned title runs across its lane: the lane is at least as thick as
  // its title's longest word, with the title's padding at both ends.
  const titlePad = style.groupLabelPaddingX
  const longestWord = (title: PixelTextBlock): number => Math.max(0, ...title.lines.flatMap(line => line.split(/\s+/u)).filter(Boolean).map(word => Math.ceil(graphTextBlock(word, style, 'group').width)))
  // Each lane is a band of tracks; each track is as thick as its thickest cell.
  // A track keeps room before and after it for the frames whose edge it lies on.
  const trackSize = lanes.map((_, lane) => Array.from({ length: grid.tracks[lane]! }, () => 0))
  const trackBefore = trackSize.map(tracks => tracks.map(() => 0)), trackAfter = trackSize.map(tracks => tracks.map(() => 0))
  for (const cell of grid.cells) {
    const track = grid.track.get(cell)!, margin = margins.get(cell)
    trackSize[cell.lane]![track] = Math.max(trackSize[cell.lane]![track]!, acrossOf(cellBox(cell)))
    trackBefore[cell.lane]![track] = Math.max(trackBefore[cell.lane]![track]!, margin?.acrossBefore ?? 0)
    trackAfter[cell.lane]![track] = Math.max(trackAfter[cell.lane]![track]!, margin?.acrossAfter ?? 0)
  }
  // A hand-off back along its lane returns along the lane's leading side,
  // past its first track (gridPortSides): that lane keeps a further stub's
  // room there, so the return runs nearer its tasks than the lane's frame
  // and does not read as a second frame line.
  const returnRoom = lanes.map(() => 0)
  for (const edge of edges) {
    const from = grid.cellOf.get(edge.source), to = grid.cellOf.get(edge.target)
    if (edge.style === 'invisible' || !from || !to || from === to || from.lane !== to.lane || grid.rank.get(to)! >= grid.rank.get(from)!) continue
    if (Math.min(grid.track.get(from)!, grid.track.get(to)!) === 0) returnRoom[from.lane] = stubGap
  }
  const laneBands = measured.map((item, lane) => {
    const tracks = trackSize[lane]!, used = tracks.reduce((sum, size, track) => sum + size + trackBefore[lane]![track]! + trackAfter[lane]![track]!, 0) + contentGap * (tracks.length - 1)
    const least = horizontal ? Math.max(48, longestWord(item.title) + 2 * titlePad) : Math.max(80, item.title.width + 2 * inset)
    // Tasks in neighbouring lanes sit `gap` (nodeSpacing) apart across a
    // closed divider: each lane keeps half of it between its tracks and its edge.
    const room = returnRoom[lane]!
    return { thickness: Math.max(least, used + 2 * Math.max(inset, gap / 2)) + room, used, room }
  })
  // A gap kept between two lanes leads the lane after it (below).
  const leadIns = lanes.map((_, lane) => lane && gapStays(gaps, captionGaps, lane - 1) ? laneGaps[lane - 1]! : 0)
  // A turned title longer than its lane wraps, between words, to the lane's
  // thickness less its padding, so it stays within its own lane. A side
  // band is as wide as the most lines a turned title takes, and a top band
  // as tall as the tallest title, so every lane's content starts at one line.
  const titles = measured.map((item, lane) => {
    const room = laneBands[lane]!.thickness + leadIns[lane]! - 2 * titlePad
    return horizontal && item.title.width > room ? graphTextBlock(resolveLabelContent(item.lane.label, item.lane.source?.labelContent), style, 'group', { maxWidth: room }) : item.title
  })
  const header = Math.max(horizontal ? 32 : 40, ...titles.map(title => title.height + 16))
  const laneLength = header + 2 * inset + content
  const nodes: Node[] = [], groups: Group[] = []
  const shiftGroup = (group: Group, dx: number, dy: number): void => {
    const source = sourceGroups.get(group.id)
    if (source) access.setNodeIds(group, source.nodeIds.filter(id => graph.nodes.has(id)))
    access.setFrame(group, 'x', access.frame(group).x + dx); access.setFrame(group, 'y', access.frame(group).y + dy)
    group.children.forEach(child => shiftGroup(child, dx, dy))
  }
  const laneTop = padding + (titleBand?.height ?? 0)
  // The lanes tile one pool, each sharing one divider with the next. A gap
  // kept between two lanes' bands of tracks leads the lane after it, so a
  // caption seated there lies wholly inside that lane; elsewhere each lane's
  // inset alone separates its tasks from the divider. `inner` is where each
  // lane's own band starts across the flow, after its lead.
  const inner: number[] = []
  let cursor = horizontal ? laneTop : padding
  for (const [lane, item] of measured.entries()) {
    const band = laneBands[lane]!, leadIn = leadIns[lane]!
    const x = horizontal ? padding : cursor, y = horizontal ? cursor : laneTop
    inner.push(cursor + leadIn)
    // Content runs from the title band's inner edge.
    const contentStart = (horizontal ? x : y) + (headerSide === 'right' ? 0 : header) + inset
    let trackStart = cursor + leadIn + band.room + (band.thickness - band.room - band.used) / 2
    const trackCentre = trackSize[lane]!.map((size, track) => {
      trackStart += trackBefore[lane]![track]!
      const centre = trackStart + size / 2
      trackStart += size + trackAfter[lane]![track]! + contentGap
      return centre
    })
    const children: Group[] = [], laneChildren = item.lane.source?.children ?? []
    for (const cell of grid.cells) {
      if (cell.lane !== lane) continue
      const box = cellBox(cell), lead = contentStart + rankCentre[grid.rank.get(cell)!]! - extent(cell)[0], centreAcross = trackCentre[grid.track.get(cell)!]!
      const dx = (horizontal ? lead : centreAcross - box.width / 2) - box.x, dy = (horizontal ? centreAcross - box.height / 2 : lead) - box.y
      for (const id of cell.nodes) { const node = localNodes.get(id); if (node) { access.setFrame(node, 'x', access.frame(node).x + dx); access.setFrame(node, 'y', access.frame(node).y + dy) } }
      const group = cell.group && localGroups.get(cell.id)
      if (group) shiftGroup(group, dx, dy)
    }
    // Each nested group's frame spans its members (innermost first), with
    // its padding and title band.
    const frames = new Map<string, Group>()
    for (const nest of [...grid.nested].reverse()) {
      if (nest.lane !== lane) continue
      const group = localGroups.get(nest.group.id)!, inner = nest.group.children.flatMap(child => frames.get(child.id) ?? localGroups.get(child.id) ?? [])
      const boxes: Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>[] = [...nest.cells.map(cellBox), ...inner.map(group => access.frame(group))]
      const header = group.headerHeight ?? 0, padX = style.groupPaddingX, padY = style.groupPaddingY
      let x0 = Math.min(...boxes.map(box => box.x)) - padX, x1 = Math.max(...boxes.map(box => box.x + box.width)) + padX
      const y0 = Math.min(...boxes.map(box => box.y)) - padY - header, y1 = Math.max(...boxes.map(box => box.y + box.height)) + padY
      const title = (group.labelBlock?.width ?? 0) + 2 * (style.groupLabelPaddingX ?? padX)
      if (x1 - x0 < title) { const grow = (title - (x1 - x0)) / 2; x0 -= grow; x1 += grow }
      access.setFrame(group, 'x', x0); access.setFrame(group, 'y', y0); access.setFrame(group, 'width', x1 - x0); access.setFrame(group, 'height', y1 - y0)
      access.setGroupContents(group, inner, nest.group.nodeIds.filter(id => graph.nodes.has(id)))
      frames.set(group.id, group)
    }
    for (const child of laneChildren) { const group = localGroups.get(child.id); if (group) children.push(group) }
    nodes.push(...item.local.nodes)
    groups.push(access.group(write => {
      write('id', item.lane.id); write('label', item.lane.label); write('labelContent', item.lane.source?.labelContent)
      write('x', x); write('y', y); write('width', horizontal ? laneLength : band.thickness + leadIn); write('height', horizontal ? band.thickness + leadIn : laneLength)
      if (headerSide) { write('headerHeight', 0); write('sideHeader', { side: headerSide, width: header }) } else write('headerHeight', header)
      write('labelBlock', titles[lane]!); write('inlineStyle', resolveGroupInlineStyle(item.lane.id, graph))
      write('nodeIds', item.lane.source?.nodeIds.filter(id => graph.nodes.has(id)) ?? [...item.lane.nodes]); write('children', children)
      write('poolLane', lane + 1 < measured.length ? { openSide: horizontal ? 'bottom' : 'right' } : {})
    }))
    cursor += band.thickness + leadIn
  }
  // Across the process direction a task's self-loop reserve is centred:
  // keep the task's centre exactly where placement aligned it. The task keeps
  // its own size: the layout grid may round the placement box up, and that
  // slack stays in the reserve, so a circle stays round.
  for (const node of nodes) {
    const reserve = reserves.get(node.id)
    if (!reserve) continue
    const { width, height } = taskSizes.get(node.id)!
    if (horizontal) { access.setFrame(node, 'x', access.frame(node).x + reserve.W); access.setFrame(node, 'y', access.frame(node).y + access.frame(node).height / 2 - height / 2) }
    else { access.setFrame(node, 'x', access.frame(node).x + access.frame(node).width / 2 - width / 2); access.setFrame(node, 'y', access.frame(node).y + reserve.N) }
    access.setFrame(node, 'width', width); access.setFrame(node, 'height', height)
  }
  const laneEnd = cursor
  let width = Math.max(titleBand ? titleBand.width + 2 * padding : 0, horizontal ? laneLength + 2 * padding : Math.max(2 * padding, laneEnd + padding))
  let height = horizontal ? Math.max(2 * padding + (titleBand?.height ?? 0), laneEnd + padding) : laneLength + 2 * padding + (titleBand?.height ?? 0)
  const byId = new Map<string, Node | Group>(nodes.map(node => [node.id, node]))
  const collect = (group: Group): void => { byId.set(group.id, group); group.children.forEach(collect) }
  groups.forEach(collect)
  const ports = (id: string, other: string, end: 'source' | 'target'): Terminal<Node | Group> => {
    const node = byId.get(id)
    if (!node) throw new BasaltInvariantError(`Swimlane edge ${end} "${id}" has no node or lane`)
    const side = portSide(id, other, end)
    const actual = 'shape' in node ? shapeCardinalPorts(access.shape(node))[side]
      : { x: access.frame(node).x + access.frame(node).width / 2, y: access.frame(node).y + access.frame(node).height / 2 }
    const port = 'shape' in node ? actual : side === 'E' ? { x: access.frame(node).x + access.frame(node).width, y: actual.y }
      : side === 'W' ? { x: access.frame(node).x, y: actual.y } : side === 'S' ? { x: actual.x, y: access.frame(node).y + access.frame(node).height } : { x: actual.x, y: access.frame(node).y }
    return terminal(access.frame(node), port, side, stubGap, node)
  }
  // Containers are transparent responsibility regions. Nodes and header ink
  // remain obstacles even when a connector crosses an unrelated lane.
  const headers: Rectangle[] = [], bands: Rectangle[] = [], topBands: Rectangle[] = [], sideBands: Rectangle[] = []
  const addHeader = (group: Group): void => {
    // Responsibility boundaries are crossed perpendicularly (the header rule in
    // layout/certification.ts): no segment may travel inside the painted band, so a
    // crossing runs edge to edge, and it passes beside the painted title. The
    // title's leading padding is reserved with it, since a crossing between
    // the frame edge and the title would hug both. A side band's title is
    // reserved across the band's width.
    const { band, title } = access.header(group, style)
    headers.push(group.sideHeader ? rectangleFromSize(band.x, title.y - 6, band.width, title.height + 12) : rectangleFromSize(band.x - 6, title.y - 6, title.x + title.width + 12 - band.x, title.height + 12))
    bands.push(band)
    ;(group.sideHeader ? sideBands : topBands).push(band)
    group.children.forEach(addHeader)
  }
  groups.forEach(addHeader)
  const fail = (reason: string): never => { throw new Error(`${ROUTING_FAILURE}${reason}`) }
  // Whether a caption's painted box lies across the flow within the source
  // or target lane of its hand-off, rather than a lane it only passes.
  const joined = (edge: Edge) => (box: Rectangle): boolean => [owners.get(edge.source), owners.get(edge.target)].some(index => {
    const lane = index === undefined ? undefined : groups[index]
    if (!lane) return false
    const [from, size] = horizontal ? [access.frame(lane).y, access.frame(lane).height] : [access.frame(lane).x, access.frame(lane).width]
    const [at, extent] = horizontal ? [box.y, box.height] : [box.x, box.width]
    return at >= from - 1e-6 && at + extent <= from + size + 1e-6
  })
  const channels = handoffChannels<Node, Group, Edge>(byId, new Map([...occurrences].filter(([key]) => !reciprocal.has(key) && !alongLane.has(key))), headers, owners, horizontal, style, stubGap, loops, access)
  // Each direction of a reciprocal hand-off meets the two facing faces at
  // its own third, the lower third on both for one and the higher for the
  // other. Where one face lies within the other's span along the flow, the
  // thirds are of that shared span, so each route runs straight across;
  // otherwise they are of each face's half nearer the other task, clear of a
  // route met at the face's centre, and the two routes turn along the gap,
  // the one through the lower thirds on the side of the task later along
  // that axis and the other on the earlier task's side, so they never cross.
  const reciprocalEnds = new Map<Edge, { source: Terminal<Node | Group>; target: Terminal<Node | Group> }>()
  for (const pair of reciprocal.values()) {
    const a = byId.get(pair[0]!.source) as Node, b = byId.get(pair[0]!.target) as Node
    const towardB: RouterDirection = horizontal ? (owners.get(b.id)! > owners.get(a.id)! ? 'S' : 'N') : (owners.get(b.id)! > owners.get(a.id)! ? 'E' : 'W')
    const axis = horizontal ? 'x' : 'y', size = horizontal ? 'width' : 'height'
    const lo = Math.max(access.frame(a)[axis], access.frame(b)[axis]), hi = Math.min(access.frame(a)[axis] + access.frame(a)[size], access.frame(b)[axis] + access.frame(b)[size])
    const shared = hi - lo >= Math.min(access.frame(a)[size], access.frame(b)[size]) - 1e-6
    // Routes that turn need the gap between the two lanes to turn in.
    const gapIndex = Math.min(owners.get(a.id)!, owners.get(b.id)!)
    if (!shared && gaps.kept !== 'all' && inner[gapIndex + 1] === (horizontal ? access.frame(groups[gapIndex + 1]!).y : access.frame(groups[gapIndex + 1]!).x)) {
      return layoutSwimlaneGeometry(graph, options, diagramTitle, channelled, { ...gaps, kept: new Set([...gaps.kept, gapIndex]) }, createAccess)
    }
    // Where each lane's own band faces the other lane, and the space between
    // them: the earlier lane's divider and the lead of the later lane.
    const facing = (node: Node, side: RouterDirection) => {
      const index = owners.get(node.id)!, lane = groups[index]!
      return side === 'S' ? access.frame(lane).y + access.frame(lane).height : side === 'E' ? access.frame(lane).x + access.frame(lane).width : inner[index]!
    }
    const frames = new Map([[a, facing(a, towardB)], [b, facing(b, OPPOSITE[towardB])]]), middle = (frames.get(a)! + frames.get(b)!) / 2
    const later = access.frame(b)[axis] + access.frame(b)[size] / 2 > access.frame(a)[axis] + access.frame(a)[size] / 2 ? b : a
    const contact = (node: Node, side: RouterDirection, third: number): Terminal<Node> => {
      const other = node === a ? b : a, half = access.frame(node)[size] / 2
      const start = access.frame(other)[axis] + access.frame(other)[size] / 2 > access.frame(node)[axis] + half ? access.frame(node)[axis] + half : access.frame(node)[axis]
      const along = shared ? lo + (hi - lo) * third / 3 : start + half * third / 3
      const port = pointOnRoutingBoundary(shapeRoutingProfile(access.shape(node)).boundary, side, along)
        ?? (horizontal ? { x: along, y: side === 'S' ? access.frame(node).y + access.frame(node).height : access.frame(node).y } : { x: side === 'E' ? access.frame(node).x + access.frame(node).width : access.frame(node).x, y: along })
      // Where it turns and it is clear, a route leads out of its own lane first,
      // so its run along the flow lies in the gap, not along the lane's edge;
      // from the far lane it leads on into its own half of the gap. A route
      // straight across needs no lead.
      const plain = terminal(access.frame(node), port, side, stubGap, node), at = horizontal ? port.y : port.x
      const runsBeside = shared ? node : (third === 1) === (later === node) ? node : other
      const exit = Math.abs(frames.get(node)! - at) + Math.max(CLEARANCE, clearance)
      const lead = runsBeside === node ? exit : Math.max(exit, Math.abs(middle + Math.sign(frames.get(runsBeside)! - middle) * Math.max(6, clearance) / 2 - at))
      return !shared && lead > plain.stub ? { ...plain, lead } : plain
    }
    pair.forEach((edge, index) => {
      const forwardEdge = edge.source === a.id, side = forwardEdge ? towardB : OPPOSITE[towardB]
      reciprocalEnds.set(edge, { source: contact(forwardEdge ? a : b, side, index + 1), target: contact(forwardEdge ? b : a, OPPOSITE[side], index + 1) })
    })
  }
  // Each of two hand-offs between neighbouring tasks of a lane meets the
  // faces the tasks turn to each other at its own quarter of their shared span
  // (a quarter in from each end, so their captions clear each other),
  // so each runs straight along the step.
  for (const pair of alongLane.values()) {
    const a = byId.get(pair[0]!.source) as Node, b = byId.get(pair[0]!.target) as Node
    const towardB: RouterDirection = horizontal ? (access.frame(b).x > access.frame(a).x ? 'E' : 'W') : (access.frame(b).y > access.frame(a).y ? 'S' : 'N')
    const axis = horizontal ? 'y' : 'x', size = horizontal ? 'height' : 'width'
    const lo = Math.max(access.frame(a)[axis], access.frame(b)[axis]), hi = Math.min(access.frame(a)[axis] + access.frame(a)[size], access.frame(b)[axis] + access.frame(b)[size])
    const contact = (node: Node, side: RouterDirection, third: number): Terminal<Node> => {
      const along = lo + (hi - lo) * (2 * third - 1) / 4
      const port = pointOnRoutingBoundary(shapeRoutingProfile(access.shape(node)).boundary, side, along)
        ?? (horizontal ? { x: side === 'E' ? access.frame(node).x + access.frame(node).width : access.frame(node).x, y: along } : { x: along, y: side === 'S' ? access.frame(node).y + access.frame(node).height : access.frame(node).y })
      return terminal(access.frame(node), port, side, stubGap, node)
    }
    pair.forEach((edge, index) => {
      const forwardEdge = edge.source === a.id, side = forwardEdge ? towardB : OPPOSITE[towardB]
      reciprocalEnds.set(edge, { source: contact(forwardEdge ? a : b, side, index + 1), target: contact(forwardEdge ? b : a, OPPOSITE[side], index + 1) })
    })
  }
  // Occurrence detours run outside the content, so they keep painted
  // clearance from every card they pass on the way.
  const obstacles = channels.size ? [...nodes.map(box => routerBox(access.frame(box), clearance)), ...headers.map(box => routerBox(box, 2))] : [...nodes.map(box => routerBox(access.frame(box), CLEARANCE)), ...headers.map(box => routerBox(box))]
  // A route crosses a painted header band, stroke included, only
  // perpendicularly: a top band vertically, a side band level.
  const across = { horizontal: topBands.map(box => routerBox(box, style.lineWidth / 2)), vertical: sideBands.map(box => routerBox(box, style.lineWidth / 2)) }
  // Lane and group frames are crossed, never followed: a run along a border
  // reads as the border, or as attached to the lane. Only where no route
  // keeps off them does a route ask again without them.
  const frameBoxes: Rectangle[] = []
  const addFrame = (group: Group): void => { frameBoxes.push(routerBox(access.frame(group))); group.children.forEach(addFrame) }
  groups.forEach(addFrame)
  const swimlaneFrames: SwimlaneFrames = { bands, boxes: frameBoxes }
  const frameClearance = Math.max(CLEARANCE, clearance), frameRules = [{ boxes: frameBoxes, clearance: frameClearance }, undefined]
  const separation = Math.max(6, clearance)
  // Lines across the lead of each lane after the first, a separation apart,
  // for routes that find no line of their own on the ordinary grid.
  const gapLines: number[] = []
  for (let k = 1; k < groups.length; k++) {
    const next = groups[k]!
    const from = (horizontal ? access.frame(next).y : access.frame(next).x) + frameClearance, to = inner[k]! - frameClearance
    for (let at = from; at <= to + 1e-6; at += separation) gapLines.push(at)
  }
  const gapChannels = horizontal ? { y: gapLines } : { x: gapLines }
  // Each route's terminals, and the stubs they fix before any route is drawn.
  const stubOf = (end: Terminal): readonly [Point, Point] => [end.port, { x: end.port.x + STEP[end.side].x * end.stub, y: end.port.y + STEP[end.side].y * end.stub }]
  const terminals = edges.map(edge => {
    const fixed = channels.get(edge) ?? reciprocalEnds.get(edge)
    const source = fixed?.source ?? ports(edge.source, edge.target, 'source'), target = fixed?.target ?? ports(edge.target, edge.source, 'target')
    return { source, target, stubs: [stubOf(source), stubOf(target)] }
  })
  // Centred ports on facing faces of offset tasks jog a few pixels between
  // them (merman#242). A hand-off alone on both of its faces moves its two
  // ends along them, within the middle half of each, to one straight run
  // that keeps off every task, header, frame and other route's stub.
  const faceUse = new Map<string, number>()
  edges.forEach((edge, order) => {
    for (const [id, end] of [[edge.source, terminals[order]!.source], [edge.target, terminals[order]!.target]] as const) faceUse.set(`${id}\0${end.side}`, (faceUse.get(`${id}\0${end.side}`) ?? 0) + 1)
  })
  edges.forEach((edge, order) => {
    const { source, target } = terminals[order]!
    const from = byId.get(edge.source), to = byId.get(edge.target)
    if (channels.has(edge) || edge.source === edge.target || source.side !== OPPOSITE[target.side] || !from || !to || !('shape' in from) || !('shape' in to)) return
    if (![from, to].every(node => STRAIGHT_FACES.has(node.shape)) || faceUse.get(`${edge.source}\0${source.side}`) !== 1 || faceUse.get(`${edge.target}\0${target.side}`) !== 1) return
    if (Math.abs(source.port.x - target.port.x) < 1e-6 || Math.abs(source.port.y - target.port.y) < 1e-6) return
    const vertical = source.side === 'N' || source.side === 'S'
    const middle = (node: Node) => (vertical ? [access.frame(node).x + access.frame(node).width / 4, access.frame(node).x + access.frame(node).width * 3 / 4] : [access.frame(node).y + access.frame(node).height / 4, access.frame(node).y + access.frame(node).height * 3 / 4]) as [number, number]
    const others = terminals.flatMap((other, k) => k === order ? [] : other.stubs)
    const regions = [...channels.values()].flatMap(channel => channel.region ? [channel.region] : [])
    const captions = [...channels.values()].flatMap(channel => channel.stretches[0]![0]!.caption ? [routerBox(channel.stretches[0]![0]!.caption)] : [])
    const straight = routeStraight({ start: source.port, end: target.port, exit: source.side, entry: OPPOSITE[target.side], stub: [source.stub, target.stub], clearance: 0,
      obstacles: [...obstacles, ...regions, ...captions], axisObstacles: across, frames: frameRules[0]!, avoid: { segments: others, separation, gap: stubGap } }, { start: middle(from), end: middle(to) })
    if (!straight) return
    const ends = { source: terminal(access.frame(from), straight[0]!, source.side, stubGap, from), target: terminal(access.frame(to), straight[1]!, target.side, stubGap, to) }
    terminals[order] = { ...ends, stubs: [stubOf(ends.source), stubOf(ends.target)] }
  })
  // Every caption must find a clear seat on its own route. Where the routes
  // leave one no room, route again keeping less strictly off the routes
  // already drawn: first only off lines that do not meet a route's own
  // ports, then off every line or only unrelated ones, then off none.
  for (let policy = 0; ; policy++) {
    // Each occurrence keeps its caption stretch clear of every other route.
    const reserved = new Map<Edge, Rectangle>()
    for (const [owner, channel] of channels) if (channel.stretches[0]![0]!.caption) reserved.set(owner, routerBox(channel.stretches[0]![0]!.caption))
    // A route keeps off the lines of routes already drawn where it can, so
    // independent connectors do not read as one shared bus.
    const drawn: (readonly [Point, Point])[] = [], drawnBy: Edge[] = [], drawnAt: number[] = []
    // An ordinary caption takes its seat as its route is drawn, and later
    // routes keep off it, so a route drawn after it cannot take the only
    // clear seat it had.
    const seated = new Map<Edge, Rectangle>()
    // Crossing one costs as much as a modest detour, never a bend.
    const crossings = { segments: drawn, cost: 400 }
    for (const [order, edge] of edges.entries()) {
      const { source, target } = terminals[order]!, channel = channels.get(edge)
      // Unrelated routes (no shared task or lane) do not share a line: a
      // route keeps off theirs, drawn or still to come (their stubs are
      // already fixed by their ports). Related routes may share a trunk.
      const related = (other: Edge) => other.source === edge.source || other.source === edge.target || other.target === edge.source || other.target === edge.target
      const later = edges.slice(order + 1).flatMap((other, k) => related(other) ? [] : terminals[order + 1 + k]!.stubs)
      const unrelated = drawn.filter((_, k) => !related(drawnBy[k]!))
      const kept = [...obstacles, ...[...reserved].flatMap(([owner, box]) => owner === edge ? [] : [box])], seats = [...seated.values()]
      // Other routes keep out of the space a task's self-loops enclose, so a
      // loop crosses nothing, where they can reach their ports without it.
      const enclosed = [...channels].flatMap(([owner, other]) => other.region && !(edge.source === edge.target && edge.source === owner.source) ? [other.region] : [])
      // Preferences relax in order: keeping off drawn lines as far as the
      // policy asks (a port two routes share cannot keep them apart, so at
      // first a route leaves its own ports along the routes that share them,
      // as one trunk, rather than jogging off beside them), then
      // the longer leads, then the channel stretch. For each stretch the
      // variant whose route has the fewest bends, then the shortest, wins;
      // ties keep the earlier variant. Before keeping off no line at all, a
      // route keeps off the unrelated routes drawn so far, with lines across
      // the lane gaps to pass them on, except where its own fixed stubs
      // already meet one: first only the parts they meet, then those routes
      // whole.
      // The trunk at a port this route shares with a drawn route is that
      // route's run out of the port and, where it turns at its stub tip, the
      // run it turns onto: a route leaving the port along it cannot step off
      // it sooner, so keeping off that run would push it beside the other
      // route, or across it.
      const isPort = (point: Point) => [source.port, target.port].some(port => Math.abs(point.x - port.x) < 1e-6 && Math.abs(point.y - port.y) < 1e-6)
      const sharesPort = ([a, b]: readonly [Point, Point], k: number) => {
        if (isPort(a) || isPort(b)) return true
        const other = drawnBy[k]!, points = access.points(other), at = drawnAt[k]!, last = points.length - 2, ends = terminals[edges.indexOf(other)]!
        const length = (index: number) => Math.abs(points[index + 1]!.x - points[index]!.x) + Math.abs(points[index + 1]!.y - points[index]!.y)
        const reach = (end: Terminal) => Math.max(end.stub, end.lead ?? 0) + 1e-6
        return (at === 1 && isPort(points[0]!) && length(0) <= reach(ends.source)) || (at === last - 1 && isPort(points.at(-1)!) && length(last) <= reach(ends.target))
      }
      const keepOff = (segments: readonly (readonly [Point, Point])[], lines?: typeof gapChannels) => ({ avoid: { segments, separation, gap: stubGap }, ...(lines ? { channels: lines } : {}) })
      const own = terminals[order]!.stubs, every = keepOff([...drawn, ...later]), apartFromUnrelated = keepOff([...unrelated, ...later])
      const rescues = [keepOff(own.reduce((kept, stub) => kept.flatMap(segment => outside(segment, stub, stubGap)), unrelated), gapChannels),
        keepOff(unrelated.filter(segment => own.every(stub => outside(segment, stub, stubGap)[0] === segment)), gapChannels)]
      const avoids = !drawn.length && !later.length ? [{}] : policy === 0 ? [keepOff([...drawn.filter((segment, k) => !sharesPort(segment, k)), ...later]), apartFromUnrelated, ...rescues, {}] : policy === 1 ? [every, apartFromUnrelated, ...rescues, {}] : [{}]
      const stub = [source.stub, target.stub] as const
      const stubs = source.lead || target.lead ? [[source.lead ?? source.stub, target.lead ?? target.stub] as const, stub] : [stub]
      const find = (axisObstacles: typeof across, kept: Rectangle[]) => {
        let route: ReturnType<typeof routeOrthogonal>, chosen: HandoffChannel['stretches'][number][number] | undefined, best = Infinity
        framing: for (const frames of frameRules) for (const extra of enclosed.length ? [enclosed, []] : [[]]) {
          const request = {
            start: source.port, end: target.port, exit: source.side, entry: OPPOSITE[target.side], stub, clearance: 0, axisObstacles,
            obstacles: [...kept, ...extra], ...(frames ? { frames } : {}),
          }
          search: for (const keeping of avoids) for (const stub of stubs) for (const variants of channel?.stretches ?? [[undefined]]) {
            for (const run of variants) {
              const candidate = routeOrthogonal({ ...request, stub, ...(run ? { via: run.via } : {}), ...keeping, crossings, guided: true })
              const cost = candidate ? routeCost(candidate) : Infinity
              if (cost < best) { route = candidate; chosen = run; best = cost }
              // Four turns (out to the channel, along it, back) is as few as an
              // outside channel allows; a later variant could save only length,
              // not worth another search.
              if (candidate && candidate.length - 2 <= 4) break
            }
            if (route) break search
          }
          if (route) break framing
        }
        return { route, chosen }
      }
      const seatBoxes = seats.map(box => routerBox(box, 1))
      let { route, chosen } = find(across, [...kept, ...seatBoxes])
      if (!route && seatBoxes.length) ({ route, chosen } = find(across, kept))
      // A captioned hand-off without a channel needs a seat of its own on
      // its route: clear of tasks, titles, title bands and frame lines, and
      // of the routes and captions already drawn. A route whose runs all
      // pass a band or task closer than half the caption leaves none (a run
      // turning at its stub tip just under a lane's header), so it routes
      // again with its level runs keeping that half caption off every task,
      // band and level frame side.
      let seat: Point | undefined
      if (route && !channel && edge.label && edge.style !== 'invisible' && edge.source !== edge.target) {
        const taken = [...seats, ...[...reserved].flatMap(([owner, box]) => owner === edge ? [] : [rectangleFromSize(box.x, box.y, box.width, box.height)])]
        // The other route of a pair side by side, still to come, runs between
        // its fixed ports: the caption keeps a stub off that line too.
        const partner = [...reciprocal.values(), ...alongLane.values()].find(pair => pair.includes(edge))?.find(other => other !== edge)
        const pending = partner && edges.indexOf(partner) > order ? [access.copy(partner, grownLine(terminals[edges.indexOf(partner)]!, stubGap / 2))] : []
        const seatOn = (points: readonly Point[]) => captionSeat<Node, Group, Edge>(edge, points, nodes, headers, [...edges.slice(0, order), ...pending], taken, graph.direction, style, swimlaneFrames, joined(edge), access)
        seat = seatOn(route)
        if (!seat) {
          const room = { ...across, horizontal: [...across.horizontal, ...captionRoom<Node, Group, Edge>(edge, nodes, bands, frameBoxes, style, access)] }
          let roomy = find(room, [...kept, ...seatBoxes])
          if (!roomy.route && seatBoxes.length) roomy = find(room, kept)
          const roomySeat = roomy.route && seatOn(roomy.route)
          if (roomySeat) ({ route, chosen, seat } = { ...roomy, seat: roomySeat })
        }
      }
      if (chosen?.caption) reserved.set(edge, routerBox(chosen.caption))
      const points = (route ?? fail(`${edge.source} -> ${edge.target} has no clear route`)).map(point => ({ x: point.x, y: point.y }))
      // Aligned ports can differ by rounding; a run between them stays
      // exactly straight.
      for (let index = 1; index < points.length; index++) {
        const previous = points[index - 1]!, point = points[index]!
        if (Math.abs(point.x - previous.x) < 1e-6) point.x = previous.x
        if (Math.abs(point.y - previous.y) < 1e-6) point.y = previous.y
        drawn.push([previous, point]); drawnBy.push(edge); drawnAt.push(index - 1)
      }
      access.route(edge, points, source.subject, target.subject)
      if (seat) { access.setLabel(edge, seat); seated.set(edge, paintedCaption(edge, seat, style)) }
      else if (!channel && edge.label) {
        const segment = longestSegment(points)
        if (segment) access.setLabel(edge, { x: (segment[0].x + segment[1].x) / 2, y: (segment[0].y + segment[1].y) / 2 })
      }
    }
    if (!channels.size) {
      // Captions keep the seats they took unless one lies on a title band,
      // across a frame line or on another route; that one takes the first
      // clear seat on its own route, where it has one.
      seatHandoffLabels<Node, Group, Edge>(nodes, edges, headers, channels, graph.direction, style, swimlaneFrames, undefined, edge => {
        if (!edge.label) return true
        const box = paintedCaption(edge, access.label(edge)!, style)
        return clearOfFrames(box, swimlaneFrames) && !access.neighbor(edge, { x: box.x, y: box.y, w: box.width, h: box.height }, edges)
      }, access)
      break
    }
    try {
      seatHandoffLabels<Node, Group, Edge>(nodes, edges, headers, channels, graph.direction, style, swimlaneFrames, fail, () => false, access)
      break
    } catch (error) {
      if (policy === 2) throw error
    }
  }
  // Two directions that cross each other read as one tangle, not a request
  // and its answer: such a pair goes round the outside after all.
  // A caption touching the other route of its pair reads as captioning both.
  const tangled = [...reciprocal, ...alongLane].filter(([, pair]) => routesCross(access.points(pair[0]!), access.points(pair[1]!)) || pair.some(edge => {
    if (!edge.label || !access.label(edge)) return false
    const box = paintedCaption(edge, access.label(edge)!, style), other = pair.find(item => item !== edge)!
    return access.neighbor(edge, { x: box.x, y: box.y, w: box.width, h: box.height }, [other])
  })).map(([key]) => key)
  if (tangled.length) return layoutSwimlaneGeometry(graph, options, diagramTitle, new Set([...channelled, ...tangled]), gaps, createAccess)
  // Only hand-offs cross a divider, each once, and a gap holds a caption.
  // Where a caption still lies across a divider with no gap before it, or a
  // route runs along one, the lanes keep that gap after all; where a gap kept
  // for a caption holds none, because it found its seat elsewhere, it goes.
  if (gaps.kept !== 'all') {
    const reopen: number[] = [], drop: number[] = []
    for (let k = 1; k < groups.length; k++) {
      const lane = groups[k]!, at = horizontal ? access.frame(lane).y : access.frame(lane).x, end = inner[k]!
      const lo = horizontal ? access.frame(lane).x : access.frame(lane).y, hi = lo + (horizontal ? access.frame(lane).width : access.frame(lane).height)
      const along = (p: number, q: number) => Math.min(Math.max(p, q), hi) - Math.max(Math.min(p, q), lo) > 1
      const across = (box: Rectangle) => horizontal ? [box.y, box.y + box.height] : [box.x, box.x + box.width]
      const captions = edges.flatMap(edge => edge.label && access.label(edge) ? [paintedCaption(edge, access.label(edge)!, style)] : [])
        .filter(box => horizontal ? along(box.x, box.x + box.width) : along(box.y, box.y + box.height))
      if (end !== at) {
        if (!gaps.kept.has(k - 1) && !captions.some(box => across(box)[0]! < end && across(box)[1]! > at)) drop.push(k - 1)
        continue
      }
      const misused = captions.some(box => across(box)[0]! < at && at < across(box)[1]!) || edges.some(edge => access.points(edge).some((point, index, points) => {
        const previous = points[index - 1]
        return previous && (horizontal ? point.y === previous.y && Math.abs(point.y - at) < frameClearance && along(previous.x, point.x)
          : point.x === previous.x && Math.abs(point.x - at) < frameClearance && along(previous.y, point.y))
      }))
      if (misused) reopen.push(k - 1)
    }
    if (reopen.length) return layoutSwimlaneGeometry(graph, options, diagramTitle, channelled, { ...gaps, kept: new Set([...gaps.kept, ...reopen]) }, createAccess)
    if (drop.length) return layoutSwimlaneGeometry(graph, options, diagramTitle, channelled, { ...gaps, dropped: new Set([...gaps.dropped, ...drop]) }, createAccess)
  }
  // Outside channels, and captions seated on reciprocal hand-offs, can reach
  // beyond the lanes: the canvas holds them.
  if (channels.size || reciprocal.size || alongLane.size) {
    let halo = 0
    for (const edge of edges) if (edge.label) halo = Math.max(halo, labelHaloExtension(edge, style.lineWidth))
    access.origin(nodes, edges, groups, padding, style, halo)
    if (titleBand) {
      // Outside channels can normalize above the original lane placement,
      // or stay positive while still entering the title band. Move all
      // content together, reserving the complete caption paint envelope.
      let contentTop = Infinity
      for (const node of nodes) contentTop = Math.min(contentTop, access.frame(node).y - style.lineWidth / 2)
      for (const group of groups) contentTop = Math.min(contentTop, access.frame(group).y - style.lineWidth / 2)
      for (const edge of edges) {
        const stroke = style.lineWidth * (edge.style === 'thick' ? 2 : 1)
        for (const point of access.points(edge)) contentTop = Math.min(contentTop, point.y - stroke / 2)
        if (edge.label && access.label(edge)) contentTop = Math.min(contentTop, labelBoxAt(edge, access.label(edge)!, style).y - labelHaloExtension(edge, style.lineWidth))
      }
      const shift = padding + titleBand.height - contentTop
      if (shift > 0) access.translateY(nodes, edges, groups, width, height, shift)
    }
    const grow = (box: Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>): void => {
      width = Math.max(width, box.x + box.width + padding)
      height = Math.max(height, box.y + box.height + padding)
    }
    nodes.forEach(node => grow(access.frame(node))); groups.forEach(group => grow(access.frame(group)))
    for (const edge of edges) {
      for (const point of access.points(edge)) {
        width = Math.max(width, point.x + padding); height = Math.max(height, point.y + padding)
      }
      if (edge.label && access.label(edge)) {
        const box = labelBoxAt(edge, access.label(edge)!, style)
        grow({ x: box.x - halo, y: box.y - halo, width: box.width + halo * 2, height: box.height + halo * 2 })
      }
    }
  }
  // Final routes against the painted headers, as graph layout certifies
  // subgraph bands: strict safety refuses, report safety draws the routes
  // with an uncertified receipt naming each band they misuse.
  return access.finish({ width: () => width, height: () => height, nodes: () => nodes, groups: () => groups, edges: () => edges,
    ...(titleBand ? { title: () => positionDiagramTitle(titleBand, width, padding) } : {}) }, style, options.layoutSafety)
}

/** A decision or a start/end circle sized around its text, as Flowchart
 * sizes it, is two to three times a task's height and thickens its whole
 * lane. Swimlane draws a flatter diamond: at least 64px and three text lines
 * tall, and wide enough that the text, grown by 6px each way for its halo and
 * an arriving arrowhead, stays inside the rhombus (a centred tw x th box fits
 * a w x h rhombus where tw/w + th/h <= 1). It is at most 2.5 times as wide as
 * tall, so the side vertices stay wide enough for an arrowhead to meet. A
 * circle is drawn just round its text, 8px clear at the text's corners.
 * Sizes the caller gives win, and a task with self-loops keeps Flowchart's
 * size, the room its loops' contacts spread over. */
function compactNodeSizes(graph: MermaidGraph, style: ReturnType<typeof resolveRenderStyle>, existing: ReadonlyMap<string, { width: number; height: number }> | undefined, looped: ReadonlySet<string>): ReadonlyMap<string, { width: number; height: number }> | undefined {
  let sizes: Map<string, { width: number; height: number }> | undefined
  for (const [id, node] of graph.nodes) {
    if (existing?.has(id) || looped.has(id) || node.semanticShape || node.imageFrame || !['diamond', 'circle', 'doublecircle'].includes(node.shape)) continue
    const text = node.labelBlock ?? graphTextBlock(resolveLabelContent(node.label, node.labelContent), style, 'node')
    let size: { width: number; height: number }
    if (node.shape === 'diamond') {
      // tw / (1 - th / h) <= 2.5 h once h >= tw / 2.5 + th.
      const tw = text.width + 12, th = text.height + 12
      const height = Math.ceil(Math.max(64, 3 * text.height, tw / 2.5 + th))
      size = { width: Math.ceil(tw / (1 - th / height)), height }
    } else {
      const diameter = Math.max(40, Math.ceil(Math.hypot(text.width, text.height)) + 16) + (node.shape === 'doublecircle' ? 12 : 0)
      size = { width: diameter, height: diameter }
    }
    ;(sizes ??= new Map(existing)).set(id, size)
  }
  return sizes ?? existing
}

/** Fractional occurrence contacts need enough physical face for their actual
 * marker resources. Feed only crowded rectangular dimensions to placement. */
function occurrenceNodeSizes<Edge extends SwimlaneEdgeData>(graph: MermaidGraph, pairs: ReadonlyMap<string, Edge[]>, owners: ReadonlyMap<string, number>, horizontal: boolean, style: ReturnType<typeof resolveRenderStyle>, existing: ReadonlyMap<string, { width: number; height: number }> | undefined, loops: ReadonlyMap<string, SelfLoopPlan<Edge>>): ReadonlyMap<string, { width: number; height: number }> {
  const sizes = new Map(existing)
  for (const pair of pairs.values()) {
    const first = pair[0]!, alongX = owners.get(first.source) !== owners.get(first.target) ? !horizontal : horizontal
    let span = 0
    for (const edge of pair) for (const marker of graphEdgeMarkerPaintRegions({ ...edge, curve: undefined, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }, { ...style, edgeBendRadius: 0 })) {
      if (marker.bounds) span = Math.max(span, marker.bounds.bottom - marker.bounds.y)
    }
    if (!span) continue
    // A task's self-loops meet the half of each face nearer their face or
    // corner, beside whatever meets the face's centre.
    const plan = first.source === first.target ? loops.get(first.source) : undefined
    const crosses: ('width' | 'height')[] = !plan ? [alongX ? 'height' : 'width'] : plan.at.length === 2 ? ['width', 'height'] : [LOOP_TURNS[plan.at] % 2 ? 'width' : 'height']
    const minimum = (plan ? 2 : 1) * (pair.length + 1) * (span + 1)
    for (const id of first.source === first.target ? [first.source] : [first.source, first.target]) {
      const node = graph.nodes.get(id)
      if (!node || node.shape !== 'rectangle' || node.semanticShape) continue
      const size = { ...sizes.get(id) ?? estimateNodeSize(id, resolveLabelContent(node.label, node.labelContent), node.shape, style, graph.direction, undefined, node.labelBlock, undefined, node.semanticShape) }
      let grown = false
      for (const cross of crosses) if (size[cross] < minimum) { size[cross] = minimum; grown = true }
      if (grown) sizes.set(id, size)
    }
  }
  return sizes
}

/** Where a route meets its endpoint: the contact point, the side it leaves
 * or enters by, the stub that clears the endpoint's bounding box, and a
 * longer lead preferred where it is clear. */
type Terminal<Subject extends object = object> = { port: Point; side: RouterDirection; stub: number; lead?: number; subject: Subject }
/** Outlines whose faces are flat, so an end may move along one. */
const STRAIGHT_FACES = new Set(['rectangle', 'rounded', 'subroutine'])
const OPPOSITE: Record<RouterDirection, RouterDirection> = { E: 'W', W: 'E', N: 'S', S: 'N' }
const STEP: Record<RouterDirection, Point> = { E: { x: 1, y: 0 }, W: { x: -1, y: 0 }, N: { x: 0, y: -1 }, S: { x: 0, y: 1 } }

function terminal<Subject extends object>(box: Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>, port: Point, side: RouterDirection, gap: number, subject: Subject): Terminal<Subject> {
  const inset = side === 'E' ? box.x + box.width - port.x : side === 'W' ? port.x - box.x : side === 'S' ? box.y + box.height - port.y : port.y - box.y
  return { port, side, stub: Math.max(0, inset) + gap, subject }
}

/** The outline, `margin` out, of the straight line between two fixed
 * ports (or just the line where they do not align). */
function grownLine(ends: { source: Terminal; target: Terminal }, margin: number): Point[] {
  const p = ends.source.port, q = ends.target.port
  if (Math.abs(p.x - q.x) > 1e-6 && Math.abs(p.y - q.y) > 1e-6) return [p, q]
  const [x0, x1, y0, y1] = [Math.min(p.x, q.x) - (p.x === q.x ? margin : 0), Math.max(p.x, q.x) + (p.x === q.x ? margin : 0), Math.min(p.y, q.y) - (p.y === q.y ? margin : 0), Math.max(p.y, q.y) + (p.y === q.y ? margin : 0)]
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }]
}

/** Bends dominate length, as in the router's own search. */
function routeCost(route: readonly Point[]): number {
  let length = 0
  for (let index = 1; index < route.length; index++) length += Math.abs(route[index]!.x - route[index - 1]!.x) + Math.abs(route[index]!.y - route[index - 1]!.y)
  return (route.length - 2) * 1e4 + length
}

/** Whether two orthogonal routes cross: a level run of one passes through an
 * upright run of the other, strictly inside both. */
function routesCross(a: readonly Point[], b: readonly Point[]): boolean {
  const runs = (points: readonly Point[]) => points.slice(1).map((point, index) => [points[index]!, point] as const)
  const between = (value: number, p: number, q: number) => Math.min(p, q) + 1e-6 < value && value < Math.max(p, q) - 1e-6
  return runs(a).some(([p, q]) => runs(b).some(([r, t]) => (p.y === q.y && r.x === t.x && between(r.x, p.x, q.x) && between(p.y, r.y, t.y))
    || (p.x === q.x && r.y === t.y && between(p.x, r.x, t.x) && between(r.y, p.y, q.y))))
}

/** The parts of axis-aligned segment `segment` farther than `margin` from
 * the box of segment `stub`. */
function outside(segment: readonly [Point, Point], stub: readonly [Point, Point], margin: number): (readonly [Point, Point])[] {
  const x0 = Math.min(stub[0].x, stub[1].x) - margin, x1 = Math.max(stub[0].x, stub[1].x) + margin
  const y0 = Math.min(stub[0].y, stub[1].y) - margin, y1 = Math.max(stub[0].y, stub[1].y) + margin
  const [a, b] = segment, vertical = a.x === b.x
  const at = vertical ? a.x : a.y, lo = Math.min(vertical ? a.y : a.x, vertical ? b.y : b.x), hi = Math.max(vertical ? a.y : a.x, vertical ? b.y : b.x)
  const [from, to] = vertical ? [y0, y1] : [x0, x1]
  if (at <= (vertical ? x0 : y0) || at >= (vertical ? x1 : y1) || hi <= from || lo >= to) return [segment]
  const point = (along: number): Point => vertical ? { x: at, y: along } : { x: along, y: at }
  return [...(lo < from ? [[point(lo), point(from)] as const] : []), ...(hi > to ? [[point(to), point(hi)] as const] : [])]
}

function routerBox(box: Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>, margin = 0): Rectangle {
  return rectangleFromEdges(box.x - margin, box.y - margin, box.x + box.width + margin, box.y + box.height + margin)
}

/** Occurrences (parallel and reciprocal hand-offs, self-loops on a lane or
 * group) each run on their own channel outside the content, alternating
 * sides, with a straight stretch long enough for the complete caption; a
 * task's self-loops run beside it instead, and a reciprocal hand-off between
 * neighbouring lanes across their gap (layoutLanes). The shared router
 * reaches the channel from each port around every card, header and other
 * caption. */
type HandoffChannel<Subject extends object = object> = { source: Terminal<Subject>; target: Terminal<Subject>; stretches: { via: Point[]; caption?: Rectangle }[][]; direction: Direction; region?: Rectangle }

function handoffChannels<Node extends SwimlaneNodeData, Group extends SwimlaneGroupData<Group>, Edge extends SwimlaneEdgeData>(byId: ReadonlyMap<string, Node | Group>, allPairs: ReadonlyMap<string, Edge[]>, headers: Rectangle[], owners: ReadonlyMap<string, number>, horizontal: boolean, style: ReturnType<typeof resolveRenderStyle>, stubGap: number, loops: ReadonlyMap<string, SelfLoopPlan<Edge>>, access: SwimlaneAccess<Node, Group, Edge, unknown>): Map<Edge, HandoffChannel<Node | Group>> {
  const channels = new Map<Edge, HandoffChannel<Node | Group>>()
  // A task's self-loops stay beside it; the outside channels carry the rest.
  for (const [id, plan] of loops) selfLoopChannels<Node, Group, Edge>(byId.get(id) as Node, plan, style, stubGap, channels, access)
  const pairs = [...allPairs.values()].filter(pair => !loops.has(pair[0]!.source) || pair[0]!.source !== pair[0]!.target)
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const member of [...[...byId.values()].map(value => ({ kind: 'subject' as const, value })), ...headers.map(value => ({ kind: 'frame' as const, value }))]) {
    const box = member.kind === 'subject' ? access.frame(member.value) : member.value
    left = Math.min(left, box.x); top = Math.min(top, box.y)
    right = Math.max(right, box.x + box.width); bottom = Math.max(bottom, box.y + box.height)
  }
  let pitchX = 24, pitchY = 24
  for (const pair of pairs) for (const edge of pair) {
    const halo = labelHaloExtension(edge, style.lineWidth)
    pitchX = Math.max(pitchX, (edge.labelBlock?.width ?? 0) + 24 + 2 * halo)
    pitchY = Math.max(pitchY, (edge.labelBlock?.height ?? 0) + 24 + 2 * halo)
  }
  let occurrence = 0
  for (const pair of pairs) {
    const first = pair[0]!, crossLane = owners.get(first.source) !== owners.get(first.target)
    const alongX = crossLane ? !horizontal : horizontal
    const axis = alongX ? 'x' : 'y', cross = alongX ? 'y' : 'x', crossSize = alongX ? 'height' : 'width'
    const low = alongX ? top : left, high = alongX ? bottom : right, pitch = alongX ? pitchY : pitchX
    // Contacts follow the channels across each face, outermost low channel
    // first and outermost high channel last, so the turns to them nest
    // instead of crossing.
    const firstChannel = occurrence, channel = (index: number) => firstChannel + index
    const slots = pair.map((_, index) => index).sort((a, b) => {
      const ca = channel(a), cb = channel(b), side = (ca % 2) - (cb % 2)
      return side || (ca % 2 ? ca - cb : cb - ca)
    })
    for (const [index, edge] of pair.entries()) {
      const source = byId.get(edge.source)!, target = byId.get(edge.target)!
      const positive = alongX ? access.frame(target).x + access.frame(target).width / 2 >= access.frame(source).x + access.frame(source).width / 2 : access.frame(target).y + access.frame(target).height / 2 >= access.frame(source).y + access.frame(source).height / 2
      const direction: Direction = alongX ? positive ? 'LR' : 'RL' : positive ? 'TD' : 'BT'
      const channelIndex = occurrence++
      const offset = pitch / 2 + 16 + Math.floor(channelIndex / 2) * pitch
      const lane = channelIndex % 2 ? high + offset : low - offset
      // Group frames have a rectangular boundary; task ports follow the true
      // shape.
      const fraction = (slots.indexOf(index) + 1) / (pair.length + 1)
      // Inner channels turn out later than outer ones on the same side, so
      // their turns nest too, where the longer lead is clear.
      const outer = pair.filter((_, other) => channel(other) % 2 === channelIndex % 2 && channel(other) > channelIndex).length
      const contact = (box: Node | Group, side: RouterDirection): Terminal<Node | Group> => {
        const node = access.shape(box)
        const at = node[cross] + node[crossSize] * fraction
        const port = pointOnRoutingBoundary(shapeRoutingProfile(node).boundary, side, at)
          ?? (alongX ? { x: side === 'E' ? node.x + node.width : node.x, y: at } : { x: at, y: side === 'S' ? node.y + node.height : node.y })
        const plain = terminal(node, port, side, stubGap, box)
        return outer ? { ...plain, lead: plain.stub + outer * stubGap } : plain
      }
      const start = contact(source, alongX ? positive ? 'E' : 'W' : positive ? 'S' : 'N')
      const end = contact(target, alongX ? positive ? 'W' : 'E' : positive ? 'N' : 'S')
      // The route runs straight along its channel for the complete painted
      // caption, centred between the two leads. A stretch longer than the
      // leads leave room for may instead start at one lead and extend past
      // the other, where the centred one has no clear way back to a port.
      const lead = (t: Terminal) => t.port[axis] + (t.side === 'E' || t.side === 'S' ? 1 : -1) * (t.lead ?? t.stub)
      const from = lead(start), to = lead(end), midpoint = (from + to) / 2, sign = to === from ? (positive ? 1 : -1) : Math.sign(to - from)
      const needed = (edge.labelBlock?.[alongX ? 'width' : 'height'] ?? 0) + 32 + 2 * labelHaloExtension(edge, style.lineWidth)
      const stretches = [[midpoint - sign * needed / 2, midpoint + sign * needed / 2], ...(Math.abs(to - from) < needed ? [[from, from + sign * needed], [to - sign * needed, to]] : [])]
      // Each stretch is first tried reaching the channel level with each lead,
      // so the route turns straight out to it and back, then anywhere.
      const halo = labelHaloExtension(edge, style.lineWidth) + 4
      const variants = stretches.map(([first, last]) => {
        const pill = edge.label ? labelBoxAt(edge, alongX ? { x: (first! + last!) / 2, y: lane } : { x: lane, y: (first! + last!) / 2 }, style) : undefined
        const caption = pill ? rectangleFromSize(pill.x - halo, pill.y - halo, pill.width + halo * 2, pill.height + halo * 2) : undefined
        const point = (along: number) => alongX ? { x: along, y: lane } : { x: lane, y: along }
        const leads = [...(sign * (first! - from) > 0 ? [from] : []), first!, last!, ...(sign * (to - last!) > 0 ? [to] : [])]
        return [...(leads.length > 2 ? [{ via: leads.map(point), caption }] : []), { via: [first!, last!].map(point), caption }]
      })
      channels.set(edge, { source: start, target: end, stretches: variants, direction })
    }
  }
  return channels
}

/** A caption's painted box that keeps off every lane and group title band
 * and crosses no frame line: one on a title or across a frame reads as
 * part of the lane, or as two captions (merman#242). */
function clearOfFrames(box: Rectangle, frames: SwimlaneFrames): boolean {
  if (frames.bands.some(band => boxesWithinGap(box, band, 0))) return false
  const spans = (at: number, from: number, size: number) => from < at && at < from + size
  return frames.boxes.every(frame => {
    const alongX = box.x < frame.right && box.x + box.width > frame.x, alongY = box.y < frame.bottom && box.y + box.height > frame.y
    return !(alongX && (spans(frame.y, box.y, box.height) || spans(frame.bottom, box.y, box.height))) && !(alongY && (spans(frame.x, box.x, box.width) || spans(frame.right, box.x, box.width)))
  })
}
type SwimlaneFrames = { readonly bands: readonly Rectangle[]; readonly boxes: readonly Rectangle[] }

/** The caption's painted box (pill and halo) centred at `point`. */
function paintedCaption(edge: SwimlaneEdgeData, point: Point, style: ReturnType<typeof resolveRenderStyle>): Rectangle {
  const pill = labelBoxAt(edge, point, style), halo = labelHaloExtension(edge, style.lineWidth)
  return rectangleFromSize(pill.x - halo, pill.y - halo, pill.width + halo * 2, pill.height + halo * 2)
}

/** The seat `route` offers `edge`'s caption on its own runs, keeping off
 * every task, title, title band and frame line, the routes already drawn and
 * the captions already seated: the midpoint of its longest run where that is
 * clear, else the first clear seat seatHandoffLabels would rank. */
function captionSeat<Node extends SwimlaneNodeData, Group extends SwimlaneGroupData<Group>, Edge extends SwimlaneEdgeData>(edge: Edge, route: readonly Point[], nodes: Node[], headers: readonly Rectangle[], drawn: Edge[], taken: readonly Rectangle[], direction: Direction, style: ReturnType<typeof resolveRenderStyle>, frames: SwimlaneFrames, joined: (box: Rectangle) => boolean, access: SwimlaneAccess<Node, Group, Edge, unknown>): Point | undefined {
  const points = route.map(point => ({ x: point.x, y: point.y })), probe = access.copy(edge, points)
  const seats = access.candidates(probe, points, nodes, direction, style, (_edge, point) => {
    const box = paintedCaption(probe, point, style)
    return !headers.some(header => boxesWithinGap(box, header, 2)) && !nodes.some(node => boxesWithinGap(box, access.frame(node), 2)) && !taken.some(other => boxesWithinGap(box, other, 2))
      && clearOfFrames(box, frames) && !access.neighbor(probe, { x: box.x, y: box.y, w: box.width, h: box.height }, drawn)
  })
  const longest = longestSegment(points), middle = longest && { x: (longest[0].x + longest[1].x) / 2, y: (longest[0].y + longest[1].y) / 2 }
  // A seat in a lane the hand-off joins comes first: in a lane it only
  // passes through, the caption reads as that lane's.
  const inJoined = seats.filter(seat => joined(paintedCaption(probe, seat.point, style)))
  const ranked = inJoined.length ? inJoined : seats
  return (ranked.find(seat => middle && Math.abs(seat.point.x - middle.x) < 1e-6 && Math.abs(seat.point.y - middle.y) < 1e-6) ?? ranked[0])?.point
}

/** A route's longest run; the first of equal ones. */
function longestSegment(points: readonly Point[]): readonly [Point, Point] | undefined {
  let best: readonly [Point, Point] | undefined, length = -1
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!, b = points[index]!, run = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
    if (run > length) { best = [a, b]; length = run }
  }
  return best
}

/** Boxes a level run keeps out of so that `edge`'s caption, centred on it,
 * clears every task, title band and level frame side: each grown across the
 * run by half the painted caption and the seat margin. */
function captionRoom<Node extends SwimlaneNodeData, Group extends SwimlaneGroupData<Group>, Edge extends SwimlaneEdgeData>(edge: Edge, nodes: readonly Node[], bands: readonly Rectangle[], frames: readonly Rectangle[], style: ReturnType<typeof resolveRenderStyle>, access: SwimlaneAccess<Node, Group, Edge, unknown>): Rectangle[] {
  const half = paintedCaption(edge, { x: 0, y: 0 }, style).height / 2 + 2
  return [...nodes.map(node => routerBox(access.frame(node))), ...bands.map(box => routerBox(box))].concat(frames.flatMap(frame => [rectangleFromEdges(frame.x, frame.y, frame.right, frame.y), rectangleFromEdges(frame.x, frame.bottom, frame.right, frame.bottom)]))
    .map(box => rectangleFromEdges(box.x, box.y - half, box.right, box.bottom + half))
}

/** Seats captions on their own routes, each clear of tasks, headers, other
 * captions and neighbouring routes, preferring the first seat clear of the
 * title bands and frame lines too. Captions `keep` accepts keep their
 * seats; without `fail`, a caption with no clear seat keeps its own. */
function seatHandoffLabels<Node extends SwimlaneNodeData, Group extends SwimlaneGroupData<Group>, Edge extends SwimlaneEdgeData>(nodes: Node[], edges: Edge[], headers: Rectangle[], channels: ReadonlyMap<Edge, { direction: Direction }>, direction: Direction, style: ReturnType<typeof resolveRenderStyle>, frames: SwimlaneFrames, fail: ((reason: string) => never) | undefined, keep: (edge: Edge) => boolean, access: SwimlaneAccess<Node, Group, Edge, unknown>): void {
  // Every caption participates: an ordinary route can approach an occurrence
  // channel, and two independent midpoint choices can cover each other's ink.
  const original = new Map(edges.map(edge => [edge, access.label(edge)])), kept = new Set(edges.filter(edge => access.label(edge) && keep(edge)))
  for (const edge of edges) if (!kept.has(edge)) access.deleteLabel(edge)
  for (const edge of edges) {
    if (!edge.label || edge.style === 'invisible' || kept.has(edge)) continue
    const painted = (point: Point) => paintedCaption(edge, point, style)
    const seats = access.candidates(edge, access.points(edge), nodes, channels.get(edge)?.direction ?? direction, style, (_edge, point) => {
      const box = painted(point)
      if (headers.some(header => boxesWithinGap(box, header, 2)) || nodes.some(node => boxesWithinGap(box, access.frame(node), 2))) return false
      if (edges.some(other => {
        if (other === edge || !other.label || !access.label(other)) return false
        const pill = labelBoxAt(other, access.label(other)!, style), halo = labelHaloExtension(other, style.lineWidth)
        return boxesWithinGap(box, { x: pill.x - halo, y: pill.y - halo, width: pill.width + halo * 2, height: pill.height + halo * 2 }, 2)
      })) return false
      return !access.neighbor(edge, { x: box.x, y: box.y, w: box.width, h: box.height }, edges)
    })
    const seat = seats.find(candidate => clearOfFrames(painted(candidate.point), frames)) ?? seats[0]
    if (seat) access.setLabel(edge, seat.point)
    else if (fail) fail('hand-off caption has no clear owned segment')
    else access.setLabel(edge, original.get(edge))
  }
}

/** Where a task's self-loops run: nested around one face, leaving by one
 * neighbouring face and returning by the other, or around one corner. Each
 * contact sits between the face's centre, where ordinary routes meet it, and
 * the loop's own face or corner, so a loop arrives on its own terminal. */
type LoopAt = RouterDirection | 'SE' | 'SW' | 'NW' | 'NE'
type SelfLoopPlan<Edge extends SwimlaneEdgeData> = { at: LoopAt; loops: Edge[]; clear: boolean }
/** Quarter turns clockwise from the south face (and south-east corner), where
 * a loop leaves east and returns west (or south), clockwise. */
const LOOP_TURNS: Record<LoopAt, number> = { S: 0, W: 1, N: 2, E: 3, SE: 0, SW: 1, NW: 2, NE: 3 }
const CLOCKWISE: Record<RouterDirection, RouterDirection> = { E: 'S', S: 'W', W: 'N', N: 'E' }
const LOOP_PLACES: readonly LoopAt[] = ['S', 'N', 'E', 'W', 'SE', 'SW', 'NE', 'NW']

function turned(side: RouterDirection, turns: number): RouterDirection {
  for (let index = 0; index < turns; index++) side = CLOCKWISE[side]
  return side
}

/** Each task's self-loops go where they enclose nothing another route meets:
 * a face with no route at its centre and no contacts spread over it or its
 * neighbours' halves, else a corner. Only where every place is taken does a
 * loop enclose (and so cross) the fewest other routes. */
function selfLoopPlans<Edge extends SwimlaneEdgeData>(graph: MermaidGraph, edges: readonly Edge[], pairs: ReadonlyMap<string, Edge[]>, owners: ReadonlyMap<string, number>, horizontal: boolean, portSide: (id: string, other: string, end: 'source' | 'target') => RouterDirection): Map<string, SelfLoopPlan<Edge>> {
  const plans = new Map<string, SelfLoopPlan<Edge>>()
  for (const pair of pairs.values()) if (pair[0]!.source === pair[0]!.target && graph.nodes.has(pair[0]!.source)) plans.set(pair[0]!.source, { at: 'S', loops: pair, clear: true })
  if (!plans.size) return plans
  // Ordinary routes meet a face at its centre; occurrence contacts spread
  // across it. A same-lane occurrence may meet either process face.
  const centre = new Map<string, Record<RouterDirection, number>>(), spread = new Map<string, Record<RouterDirection, number>>()
  const add = (faces: Map<string, Record<RouterDirection, number>>, id: string, side: RouterDirection): void => {
    if (!plans.has(id)) return
    const counts = faces.get(id) ?? { N: 0, E: 0, S: 0, W: 0 }
    counts[side]++; faces.set(id, counts)
  }
  for (const edge of edges) {
    if (edge.style === 'invisible' || edge.source === edge.target) continue
    if (!pairs.has([edge.source, edge.target].sort().join('\0'))) {
      add(centre, edge.source, portSide(edge.source, edge.target, 'source')); add(centre, edge.target, portSide(edge.target, edge.source, 'target'))
      continue
    }
    const from = owners.get(edge.source), to = owners.get(edge.target)
    if (from !== undefined && to !== undefined && from !== to) {
      const out: RouterDirection = horizontal ? (to > from ? 'S' : 'N') : (to > from ? 'E' : 'W')
      add(spread, edge.source, out); add(spread, edge.target, OPPOSITE[out])
    } else for (const side of horizontal ? ['E', 'W'] as const : ['N', 'S'] as const) { add(spread, edge.source, side); add(spread, edge.target, side) }
  }
  const none = { N: 0, E: 0, S: 0, W: 0 }
  for (const [id, plan] of plans) {
    const centred = centre.get(id) ?? none, spreadOver = spread.get(id) ?? none
    let least = Infinity
    for (const at of LOOP_PLACES) {
      const load = at.length === 2 ? spreadOver[at[0] as RouterDirection] + spreadOver[at[1] as RouterDirection]
        : centred[at as RouterDirection] + spreadOver[at as RouterDirection] + spreadOver[turned(at as RouterDirection, 1)] + spreadOver[turned(at as RouterDirection, 3)]
      if (load < least) { least = load; plan.at = at }
    }
    plan.clear = least === 0
  }
  return plans
}

/** Nested loop sizes in the south-face (or south-east-corner) frame: `a` and
 * `b` are the task's half extents along and across that face. Loop `index`
 * meets the neighbouring face `t` from the loop's face (and, around a
 * corner, its own face `along` from the corner), leads out `s` and runs `d`
 * beyond the face, far enough for its complete caption. Inner loops meet
 * nearer the face and run nearer it, so nested loops never cross. `reach` is
 * how far the loops extend beyond each actual face. */
function selfLoopGeometry<Edge extends SwimlaneEdgeData>(plan: SelfLoopPlan<Edge>, width: number, height: number, style: ReturnType<typeof resolveRenderStyle>, stubGap: number) {
  const turns = LOOP_TURNS[plan.at], corner = plan.at.length === 2, level = turns % 2 === 0
  const a = (level ? width : height) / 2, b = (level ? height : width) / 2, count = plan.loops.length
  let s = 0, d = 0, previous = 0
  const loops = plan.loops.map((edge, index) => {
    const pill = edge.label ? labelBoxAt(edge, { x: 0, y: 0 }, style) : undefined
    const halo = pill ? labelHaloExtension(edge, style.lineWidth) : 0
    // The caption runs along the face (or the corner's face).
    const c = pill ? (level ? pill.height : pill.width) / 2 + halo : 0
    const needed = (pill ? (level ? pill.width : pill.height) + 2 * halo : 0) + 2 * stubGap
    const t = b * (index + 1) / (count + 1), along = corner ? a * (index + 1) / (count + 1) : t
    s = Math.max(index ? s + stubGap : stubGap, corner ? needed - along : (needed - 2 * a) / 2)
    d = index ? Math.max(d + stubGap, d + previous + c + 4) : Math.max(stubGap, c + 4)
    previous = c
    return { edge, t, along, s, d, c }
  })
  const last = loops.at(-1)!, side = last.s + style.lineWidth
  const reach: Record<RouterDirection, number> = { N: 0, E: 0, S: 0, W: 0 }
  reach[turned('S', turns)] = last.d + last.c + style.lineWidth
  reach[turned('E', turns)] = side
  reach[turned('W', turns)] = corner ? 0 : side
  return { turns, corner, a, b, loops, reach }
}

/** Each loop leaves and returns through its own contacts, along its own
 * channel; the space the loops enclose is reserved from other routes. */
function selfLoopChannels<Node extends SwimlaneNodeData, Group extends SwimlaneGroupData<Group>, Edge extends SwimlaneEdgeData>(node: Node, plan: SelfLoopPlan<Edge>, style: ReturnType<typeof resolveRenderStyle>, stubGap: number, channels: Map<Edge, HandoffChannel<Node | Group>>, access: SwimlaneAccess<Node, Group, Edge, unknown>): void {
  const { turns, corner, a, b, loops } = selfLoopGeometry<Edge>(plan, access.frame(node).width, access.frame(node).height, style, stubGap)
  const cx = access.frame(node).x + access.frame(node).width / 2, cy = access.frame(node).y + access.frame(node).height / 2
  const at = (u: number, v: number): Point => {
    const [x, y] = turns === 0 ? [u, v] : turns === 1 ? [-v, u] : turns === 2 ? [-u, -v] : [v, -u]
    return { x: cx + x, y: cy + y }
  }
  const boundary = shapeRoutingProfile(access.shape(node)).boundary
  const contact = (side: RouterDirection, point: Point, lead: number): Terminal<Node> => {
    const port = pointOnRoutingBoundary(boundary, side, side === 'E' || side === 'W' ? point.y : point.x) ?? point
    return { ...terminal(access.frame(node), port, side, stubGap, node), lead: terminal(access.frame(node), port, side, lead, node).stub }
  }
  const exit = turned('E', turns), entry = turned(corner ? 'S' : 'W', turns), last = loops.at(-1)!
  // Other routes keep their spacing from the loops' outer runs; the inner
  // edges stay clear of the face centres they meet.
  const margin = stubGap / 2
  const [p, q] = [at(corner ? a - last.along : -a - last.s - margin, b - last.t), at(a + last.s + margin, b + last.d + last.c + margin)]
  const region = plan.clear ? rectangleFromEdges(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)) : undefined
  for (const [index, loop] of loops.entries()) {
    const source = contact(exit, at(a, b - loop.t), loop.s)
    const target = corner ? contact(entry, at(a - loop.along, b), loop.d) : contact(entry, at(-a, b - loop.t), loop.s)
    const via = corner ? [at(a + loop.s, b + loop.d)] : [at(a + loop.s, b + loop.d), at(-a - loop.s, b + loop.d)]
    channels.set(loop.edge, { source, target, stretches: [[{ via }]], direction: turns % 2 ? 'TD' : 'LR', ...(region && !index ? { region } : {}) })
  }
}
