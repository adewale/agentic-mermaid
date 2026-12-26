import { assembledPositionedGraph, stateNoteMetadata, graphNodeMetadata, graphGroupMetadata } from './layout/positioned-metadata.ts'
import { elkPlacementTarget, singleLeafOuterSize, type PlacementTarget } from './basalt/graph/place/target.ts'
import { estimateNodeSize, graphGroupTitleBlocks, retainGraphText } from './layout/graph-measurement.ts'
import { seatReservedTracks, type ParallelTracks } from './layout/rank-reservations.ts'
import { translateRoute } from './layout/route-values.ts'
import { expandJunctionLayout } from './layout/junction-contraction.ts'
import { layoutOptimization } from './layout/optimization-context.ts'
import { crossingBudget } from './layout/route-crossings.ts'
import { createLayoutRouteEdges, ownsLayoutRouteInputs, withRouteMarkerCache } from './layout/route-marker-clearance.ts'
import { terminalAssignment, type TerminalAssignment } from './layout/terminal-assignment.ts'
import { observeFallback } from './performance-observations.ts'
import { assertMermaidGraphWork, DiagramWorkLimitError } from './shared/diagram-limits.ts'
import type { PixelTextBlock } from './shared/prepared-text.ts'
import type { ElkExtendedEdge, ElkNode } from 'elkjs'
import { resolveClassInlineStyle, resolveNodeInlineStyle } from './color-resolver.ts'
import type { LayerReuse } from './elk-layered/kernel/graph.ts'
import { observeElkPlacement, elkLayoutSync, fitElkSizesToLayoutGrid, snapElkLayoutToGrid } from './elk-instance.ts'
import { DeferredDependencyError, directionToElk, runElkGraphBackend } from './layout/backend.ts'
import { bundleRouteBeforeRewrite, checkpointConstructedGeometry, retainBundleRouteAfterRewrite } from './layout/bundle-routes.ts'
import { flattenPositionedGroups } from './layout/passes/shared.ts'
import { certifyCandidate, certifyLayoutPlacementCandidates, certifyLayoutCandidates, type LayoutCertificationCandidate, LayoutCertificationError, positionedGeometryFindings, retainSelection } from './layout/certification.ts'
import type { MarginInfo } from './layout/geometry.ts'
import { DEFAULTS, findSubgraph, flattenGroupBounds } from './layout/geometry.ts'
import type { LayoutPass, PassContextBase, PassMetrics, RubricMetric } from './layout/pass.ts'
import { runPipeline } from './layout/pass.ts'
import { finishPositionedGraph } from './layout/positioned-values.ts'
import { mergeUncertifiedLayout } from './layout/uncertified-layout.ts'
import { graphCanvasBounds } from './layout/graph-canvas.ts'
import { graphTitleProjection } from './layout/graph-title.ts'
import { notesAcrossFlow, noteSideKey, stateNoteSize, stateNoteStacks, placeStateNoteGeometry } from './layout/state-note-seats.ts'
import { measureRubricMetrics } from './layout-rubric.ts'
import { resolvedSubgraphDirections } from './flowchart/subgraph-direction.ts'
import { applyRouteContracts, ROUTE_CONTRACT_METRIC_BUDGETS, closeRouteContracts, labelRectangle, repairLabelsOnSharedTrunks, repairMarkerTerminals, seatClippedGraphCaptions, settleGraphEdgeLabels } from './route-contracts.ts'
import { clippedRoutePoints } from './layout/passes/clipping.ts'
import { anticipateCrossingCounts } from './shared/edge-crossings.ts'
import { rectangleFromSize, type Rectangle } from './shared/rectangle.ts'
import type { StateRenderOptions } from './state/config.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import { diagramTitleBand, resolveRenderStyle } from './styles.ts'
import type { MermaidGraph, MermaidSubgraph, PositionedEdge, PositionedGraph, PositionedGroup, PositionedNode, PositionedStateNote } from './types.ts'
import {
  alignLayerNodes,
  alignPortLanes,
  applyParallelDuplicateLanes,
  applySymmetricFanoutEmissions,
  applySymmetricParallelEdgeLanes,
  bundleEdgePaths,
  centerPeerBarycenters,
  equalizePeerNodeDimensions,
  extractEdgesRecursively,
  keepGroupEndsOffCorners,
  honorLinkRankDistance,
  type LinkRankFallback,
  repairInwardEndpointApproaches,
  rerouteEdgesThroughNodes,
  seatArrivalsOnSourceLanes,
  exchangeCrossedArrivals,
  translateGeometryToNonNegativeOrigin,
} from './layout/passes/index.ts'
import { type ElkConversionOptions, type ElkGraphNode, type LayoutEngineOptions, graphPlacementSetup, mermaidToPlacement, reservePlacementStateNoteRoom, reservedPortPitches, singleGraphLeafPadding } from './basalt/graph/place/setup.ts'
import { graphCandidatePolicy, graphCandidateProduction, graphPlacementDegradations, graphPlacementRoutingSetup, type GraphPlacementRouting, graphWithLayoutLinkCurves, groupsNarrowerThanTitlesBy, hasParallelPair, improveGraphCandidateOrder, prepareGraphLayoutText, withLayoutCost } from './basalt/graph/place/candidates.ts'
export { estimateNodeSize, retainGraphText } from './layout/graph-measurement.ts'

/**
 * Synchronous graph layout selection and shared final geometry.
 *
 * The ELK adapter prepares its JSON graph and extracts positioned geometry.
 * All graph placements retain authored identities, shared route/shape rules
 * and independent final certification.
 * Specialized Class, ER and Architecture adapters keep their family contracts.
 */

export { directionToElk } from './layout/backend.ts'
// Placement setup moved to Basalt; these names keep their other importers (TODO.md TRANS-9).
export { prepareGraphPlacement, buildRoutePortHints, placementPortPitches, ELK_PORT_SPACING, graphPlacementSetup } from './basalt/graph/place/setup.ts'
export { graphCandidatePolicy, graphPlacementRoutingSetup, groupsNarrowerThanTitlesBy, prepareGraphLayoutText } from './basalt/graph/place/candidates.ts'

// Re-export the two passes that were part of the public surface before relocation.
export { alignLayerNodes, orthogonalizeEdgePoints } from './layout/passes/index.ts'

function mermaidToElk(
  graph: MermaidGraph,
  opts: ElkConversionOptions,
  style: ResolvedRenderStyle,
): { elkGraph: ElkGraphNode; tracks?: ParallelTracks } {
  return mermaidToPlacement(graph, opts, style, elkPlacementTarget)
}

/** The mutable bag the post-ELK geometry passes thread through (see ./layout/pass.ts). */
export interface LayoutPassContext extends PassContextBase {
  readonly elkResult: ElkNode
  readonly graph: MermaidGraph
  nodes: PositionedNode[]
  edges: PositionedEdge[]
  groups: PositionedGroup[]
  /** State-diagram note boxes, populated by placeStateNotes (empty otherwise). */
  notes: PositionedStateNote[]
  readonly margins: MarginInfo | undefined
  bundled: Set<PositionedEdge>
  /** Whether the generic trunk builder owned any edges, before symmetry passes. */
  readonly mergeEdges: boolean
  readonly tracks?: ParallelTracks
  tracksSeated?: boolean
  readonly style: ResolvedRenderStyle
  readonly layoutPadding: number
  readonly stateNoteMargin: number
  frozen: boolean
  /** Routes rerouteEdgesThroughNodes had to detour around a reserved title band. */
  titleBandRepairs?: number
  /** Which edge ends may share one terminal: the one decision every pass that
   * places a terminal reads. */
  readonly terminals: TerminalAssignment
  readonly linkRankFallback?: LinkRankFallback
}

/** Everything a budgeted pass may write, for `runPipeline` to put back. Routes
 * and captions are replaced whole, never edited in place, so a shallow copy of
 * an edge holds them. */
export function checkpointPass(context: LayoutPassContext): () => void {
  const boxes = [...context.nodes, ...flattenPositionedGroups(context.groups)].map(box => ({ box, x: box.x, y: box.y, width: box.width, height: box.height }))
  const edges = context.edges.map(edge => ({ edge, before: { ...edge }, restoreConstruction: checkpointConstructedGeometry(edge) }))
  const { bundled, tracksSeated } = context, members = [...bundled]
  return () => {
    for (const { box, ...frame } of boxes) Object.assign(box, frame)
    for (const { edge, before, restoreConstruction } of edges) {
      for (const key of Object.keys(edge)) if (!Object.hasOwn(before, key)) Reflect.deleteProperty(edge, key)
      Object.assign(edge, before)
      restoreConstruction()
    }
    bundled.clear()
    for (const edge of members) bundled.add(edge)
    context.bundled = bundled
    context.tracksSeated = tracksSeated
  }
}

/** A cosmetic centering proposal owns only coordinates, routes and label anchors.
 * Capture those channels on its first actual move; authored data, prepared text,
 * groups and certificates are neither copied nor replaced. */
function checkpointCentering(context: LayoutPassContext): () => void {
  const nodes = context.nodes.map(node => ({ node, x: node.x, y: node.y }))
  const edges = context.edges.map(edge => ({ edge,
    points: edge.points.map(point => ({ ...point })),
    labelPosition: edge.labelPosition ? { ...edge.labelPosition } : undefined,
  }))
  return () => {
    for (const { node, x, y } of nodes) { node.x = x; node.y = y }
    for (const { edge, points, labelPosition } of edges) { edge.points = points; edge.labelPosition = labelPosition }
  }
}

// The post-ELK geometry pipeline, reified (docs/design/system/route-contracts.md).
// The array IS the execution path; each `run` delegates to the existing pass function
// with unchanged arguments. Symmetry repairs retain their current order: duplicate
// lanes depend on symmetric parallel lanes, and fanout commutativity is unproved.
export const LAYOUT_PIPELINE: ReadonlyArray<LayoutPass<LayoutPassContext>> = [
  {
    id: 'extractEdgesRecursively', doc: 'flatten ELK edges to absolute coords (+orthogonalize cross-hierarchy)',
    after: [], mutates: ['extract'],
    run: c => {
      extractEdgesRecursively(c.elkResult, c.graph, c.edges, 0, 0, c.margins)
      keepGroupEndsOffCorners(c.edges, c.groups, c.nodes)
      retainGraphText(c, c.style)
    },
  },
  {
    id: 'alignLayerNodes', doc: 'snap same-layer nodes onto a shared flow-axis line',
    after: ['extractEdgesRecursively'], mutates: ['positions', 'edges'],
    mayChangeMetrics: { bends: 'improve-only', straight: 'improve-only' },
    run: c => { alignLayerNodes(c.nodes, c.edges, c.graph.direction, c.groups, c.style) },
  },
  {
    id: 'equalizePeerNodeDimensions', doc: 'equalize peer box sizes + pack layers so symmetry is visible downstream',
    after: ['alignLayerNodes'], mutates: ['positions', 'dimensions', 'edges'],
    // This preparation pass equalizes dimensions and may move peer centers.
    // The following alignment passes own the final barycenter contract.
    run: c => { equalizePeerNodeDimensions(c.nodes, c.edges, c.groups, c.graph, c.style) },
  },
  {
    id: 'alignPortLanes', doc: 'slide one endpoint node so a floating-straight edge becomes port-exact (Ruegg GD15)',
    after: ['equalizePeerNodeDimensions'], mutates: ['positions', 'edges'],
    mayChangeMetrics: { straight: 'improve-only', portRate: 'improve-only', bends: 'improve-only' },
    run: c => { alignPortLanes(c.nodes, c.edges, c.groups, c.graph.direction, c.style, c.terminals, stateNoteRoom(c.nodes, c.groups, c.graph, c.style, c.stateNoteMargin), reservedPortPitches(c.elkResult)) },
  },
  {
    id: 'centerPeerBarycenters', proposal: true, doc: 'center peer fan-in/fan-out trunks over their peer barycenters (#57/#61)',
    after: ['alignPortLanes'], mutates: ['positions', 'edges'],
    mayChangeMetrics: { symErr: 'improve-only', bends: { worsenBy: 2 } },
    run: c => {
      // A rejected budget restores the geometry before the first move.
      let rollback: (() => void) | undefined
      centerPeerBarycenters(c.nodes, c.edges, c.groups, c.graph, c.style, () => { rollback ??= checkpointCentering(c) })
      return rollback
    },
  },
  {
    id: 'honorLinkRankDistance', doc: 'shove target sub-DAG to honor variable-length link rank distance; push ahead anything the shove lands on, rebuild blocked reconnect routes through free channels (#81), and seat reconnected arrivals in their planned terminal slots',
    after: ['centerPeerBarycenters'], mutates: ['positions', 'dimensions', 'edges'],
    run: c => { honorLinkRankDistance(c.nodes, c.edges, c.groups, c.graph, c.terminals, c.style, c.linkRankFallback) },
  },
  {
    id: 'bundleEdgePaths', doc: 'bundle fan-out/fan-in edges into shared trunks (when mergeEdges)',
    after: ['honorLinkRankDistance'], mutates: ['edges'],
    run: c => {
      if (c.mergeEdges) c.bundled = bundleEdgePaths(c.edges, c.nodes, c.groups, c.graph.direction, c.style, c.terminals)
    },
  },
  {
    id: 'clipEdgeToShape', doc: 'clip edge endpoints to real (non-rect) shape outlines',
    after: ['bundleEdgePaths'], mutates: ['edges'],
    mayChangeMetrics: { portRate: { worsenBy: 1, whenImproves: 'endpointApproaches' }, endpointApproaches: 'improve-only' },
    run: c => {
      const nodeMap = new Map(c.nodes.map(n => [n.id, n]))
      for (const edge of c.edges) {
        const bundle = c.bundled.has(edge) ? bundleRouteBeforeRewrite(edge) : undefined
        // Remove zero-length shafts, trim boundary runs, then clip the two ends.
        edge.points = clippedRoutePoints(edge.points, nodeMap.get(edge.source), nodeMap.get(edge.target))
        retainBundleRouteAfterRewrite(edge, bundle)
      }
    },
  },
  {
    id: 'applySymmetricFanoutEmissions', doc: 're-route small equivalent fan-outs symmetrically; mark bundle-owned',
    after: ['clipEdgeToShape'], mutates: ['positions', 'dimensions', 'edges'],
    mayChangeMetrics: { symErr: 'improve-only', bends: { worsenBy: 2 } },
    run: c => { applySymmetricFanoutEmissions(c.nodes, c.edges, c.groups, c.graph, c.bundled, c.style) },
  },
  {
    id: 'applySymmetricParallelEdgeLanes', doc: 'separate parallel edges into symmetric non-crossing lanes',
    after: ['applySymmetricFanoutEmissions'], mutates: ['edges'],
    enabled: context => hasParallelPair(context.edges, true),
    mayChangeMetrics: { symErr: 'improve-only', crossings: 'improve-only' },
    run: c => {
      if (c.tracks && seatReservedTracks(c.tracks, c.nodes, c.edges, c.graph, c.style)) c.tracksSeated = true
      else applySymmetricParallelEdgeLanes(c.nodes, c.edges, c.groups, c.graph, c.bundled, c.style)
    },
  },
  {
    id: 'applyParallelDuplicateLanes', doc: 'split exact duplicate edges into separated lanes',
    after: ['applySymmetricParallelEdgeLanes'], mutates: ['edges'],
    enabled: context => !context.tracksSeated && hasParallelPair(context.edges),
    // Separating genuinely shared duplicate ink preserves authored multiplicity.
    // A local lane proposal may spend at most one crossing per repaired pair.
    mayChangeMetrics: { crossings: { worsenBy: 1, whenImproves: 'parallelOverlaps', perImprovement: true }, parallelOverlaps: 'improve-only' },
    run: c => { applyParallelDuplicateLanes(c.nodes, c.edges, c.groups, c.graph, c.bundled, c.style, undefined) },
  },
  {
    id: 'seatArrivalsOnSourceLanes', doc: 'seat a forward arrival that jogs within one slot of its own source lane on that lane, stepping the arrivals ahead of it aside to the least slot pitch, so it runs straight',
    after: ['applyParallelDuplicateLanes'], mutates: ['edges'],
    mayChangeMetrics: { bends: 'improve-only', crossings: 'improve-only' },
    // A seat must survive the route contracts' own merges, so each candidate
    // is judged by what those contracts make of it on private copies.
    run: c => {
      seatArrivalsOnSourceLanes(c.nodes, c.edges, c.groups, c.graph.direction, c.bundled, c.style, (edges, bundled) => {
        applyRouteContracts({ nodes: c.nodes.map(node => ({ ...node })), edges, groups: c.groups, terminals: terminalAssignment(edges) }, c.graph, bundled, c.style, undefined)
      })
    },
  },
  {
    id: 'exchangeCrossedArrivals', doc: 'two arrivals on one face that cross each other on the way exchange their slots, when that leaves fewer crossings once the route contracts settle them',
    after: ['seatArrivalsOnSourceLanes'], mutates: ['edges'],
    mayChangeMetrics: { crossings: 'improve-only' },
    run: c => {
      exchangeCrossedArrivals(c.nodes, c.edges, c.groups, c.bundled, c.style, (edges, bundled) => {
        applyRouteContracts({ nodes: c.nodes.map(node => ({ ...node })), edges, groups: c.groups, terminals: terminalAssignment(edges) }, c.graph, bundled, c.style, undefined)
      })
    },
  },
  {
    id: 'applyRouteContracts', doc: 'classify -> simplify -> straighten (fixed-point) -> certify; FREEZES node geometry',
    after: ['applySymmetricFanoutEmissions', 'applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes', 'seatArrivalsOnSourceLanes', 'exchangeCrossedArrivals'], mutates: ['edges'], freezesNodes: true,
    // An uncertified two-point route can still be diagonal or cross a node.
    // Hard/terminal repairs and fewer crossings may cost up to four bends
    // per removed defect. Mere preferred-port or symmetry changes may not.
    mayChangeMetrics: ROUTE_CONTRACT_METRIC_BUDGETS,
    run: c => {
      // A preferred centre port can halve the reserved pitch and merge
      // neighbouring shafts. Re-prove the seated lanes on their own axes.
      const options = c.tracksSeated ? { preserveStraightRoutes: true } : undefined
      applyRouteContracts({ nodes: c.nodes, edges: c.edges, groups: c.groups, terminals: c.terminals }, c.graph, c.bundled, c.style, options)
    },
  },
  {
    id: 'rerouteEdgesThroughNodes', doc: 're-route an edge left running through a node by a node-mover (honorLinkRankDistance/alignPortLanes) around the obstacle, and restore protected marker leads, all before label placement (edge-only, freeze-safe)',
    after: ['applyRouteContracts'], mutates: ['edges'],
    run: c => {
      const rerouted = rerouteEdgesThroughNodes(c.nodes, c.edges, c.graph, undefined, c.groups, c.terminals, c.style)
      c.titleBandRepairs = rerouted.titleBandRepairs
      repairMarkerTerminals({ nodes: c.nodes, edges: c.edges, groups: c.groups }, c.graph, c.style)
      repairInwardEndpointApproaches(c.nodes, c.edges, c.groups, edge => c.bundled.has(edge), c.style, c.terminals, c.mergeEdges)
    },
  },
  {
    id: 'settleEdgeLabels', doc: 'settle captions on their final routes by the one seat rule: a shared-trunk caption takes a seat of its own run or a proved private channel, then colliding pills part (freeze-safe)',
    after: ['rerouteEdgesThroughNodes'], mutates: ['edges'],
    run: c => {
      const positioned = { nodes: c.nodes, edges: c.edges, groups: c.groups }
      repairLabelsOnSharedTrunks(positioned, c.graph, c.style)
      settleGraphEdgeLabels(positioned, c.graph, c.style)
    },
  },
  {
    id: 'closeRouteContracts', doc: 're-prove settled final routes and re-certify only auditor-proven hitches; each scan monotonically removes bends; then move any caption whose halo cuts its own line beside the text to a seat on or beside its run (edge-only)',
    after: ['settleEdgeLabels'], mutates: ['edges'],
    mayChangeMetrics: { straight: 'improve-only', bends: 'improve-only' },
    run: c => {
      const positioned = { nodes: c.nodes, edges: c.edges, groups: c.groups }
      closeRouteContracts(positioned, c.graph, c.style)
      seatClippedGraphCaptions(positioned, c.graph, c.style)
    },
  },
  {
    id: 'translateGeometryToNonNegativeOrigin', doc: 'shift whole graph to a non-negative origin (allowed after freeze)',
    after: ['closeRouteContracts'], mutates: ['translate'],
    run: c => { translateGeometryToNonNegativeOrigin(c.nodes, c.edges, c.groups, c.layoutPadding, c.style) },
  },
  {
    // State diagrams only (plan §State 1, repo #118): place each note box on
    // the DECLARED side of its target, pushed outward past any node/group/
    // route obstacle — the anchoring invariant upstream #3782 breaks. A note
    // landing at negative coords shifts the whole graph uniformly (translate,
    // freeze-safe).
    id: 'placeStateNotes', doc: 'place state-diagram note boxes on their declared side, clear of nodes/groups/routes (state diagrams only; translate-only)',
    after: ['translateGeometryToNonNegativeOrigin'], mutates: ['translate'],
    enabled: c => Boolean(c.graph.stateNotes?.length),
    run: c => { c.notes = placeStateNotes(c.nodes, c.edges, c.groups, c.graph, c.style, c.layoutPadding, c.stateNoteMargin) },
  },
]

/** Measure the pass's current geometry. Bundle ownership justifies bends
 * immediately, rather than waiting for a later certificate to change a score. */
function measureLayoutPass(context: LayoutPassContext, requested: readonly RubricMetric[], crossings?: ReturnType<typeof crossingBudget>): PassMetrics {
  const positioned = { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }
  return measureRubricMetrics(context.graph, positioned, requested, context.style, context.bundled, crossings)
}

// ============================================================================
// State-diagram note placement (plan §State 1)
// ============================================================================

/** The reserved room as boxes beside (or, across the flow, below and above)
 * the placed states, for the passes that slide nodes after ELK
 * (alignPortLanes) to keep free. */
function stateNoteRoom(nodes: readonly PositionedNode[], groups: readonly PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle, noteGap: number): Rectangle[] {
  if (!graph.stateNotes?.length) return []
  const frames: PositionedGroup[] = []
  const flatten = (gs: readonly PositionedGroup[]): void => { for (const g of gs) { frames.push(g); flatten(g.children) } }
  flatten(groups)
  return stateNoteRoomFromFrames(nodes, frames, graph, style, noteGap)
}

/** Reserved note seats depend only on the actual current scalar frames. */
export function stateNoteRoomFromFrames(nodes: readonly Pick<PositionedNode, 'id' | 'x' | 'y' | 'width' | 'height'>[], groups: readonly Pick<PositionedGroup, 'id' | 'x' | 'y' | 'width' | 'height'>[], graph: MermaidGraph, style: ResolvedRenderStyle, noteGap: number): Rectangle[] {
  if (!graph.stateNotes?.length) return []
  const across = notesAcrossFlow(graph), stacks = across ? stateNoteStacks(graph, style) : undefined
  return graph.stateNotes.flatMap(spec => {
    const anchor = nodes.find(n => n.id === spec.target) ?? groups.find(g => g.id === spec.target)
    if (!anchor) return []
    if (stacks) {
      const { outward, along } = stacks.get(noteSideKey(spec))!, x = anchor.x + (anchor.width - along) / 2
      return [spec.side === 'left' ? rectangleFromSize(x, anchor.y - outward - noteGap, along, outward + noteGap) : rectangleFromSize(x, anchor.y + anchor.height, along, outward + noteGap)]
    }
    const width = stateNoteSize(spec, style).width + noteGap
    return [spec.side === 'left' ? rectangleFromSize(anchor.x - width, anchor.y, width, anchor.height) : rectangleFromSize(anchor.x + anchor.width, anchor.y, width, anchor.height)]
  })
}

/**
 * Room for each noted state's notes, reserved before ELK places the graph,
 * so the state and its notes are laid out as one group across the flow and
 * the transitions route around it. In a top-to-bottom (or bottom-to-top)
 * diagram the notes sit beside the state, in its layer: the noted state asks
 * ELK for in-layer spacing of its widest note plus a gap on each side
 * (individual spacing applies to both sides). Across a left-to-right (or
 * right-to-left) diagram the notes sit below (`right of`) and above (`left
 * of`) the state, in a row centred on it: each side's row is a label
 * placed outside the state, which ELK counts in the state's margins, so the
 * state's layer is as wide as the row and its neighbours keep clear.
 */
function reserveStateNoteRoom(elkGraph: ElkGraphNode, graph: MermaidGraph, style: ResolvedRenderStyle, noteGap: number): ElkGraphNode {
  return reservePlacementStateNoteRoom(elkGraph, graph, style, noteGap, elkPlacementTarget)
}

/** Scalar adapter over the existing positioned objects. The same numeric
 * seat controller also serves direct slab placement; no graph is copied. */
function placeStateNotes(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle, layoutPadding: number, noteGap: number): PositionedStateNote[] {
  if (!graph.stateNotes?.length) return []
  const flatGroups: PositionedGroup[] = []
  const flatten = (values: PositionedGroup[]): void => { for (const group of values) { flatGroups.push(group); flatten(group.children) } }
  flatten(groups)
  const notes: PositionedStateNote[] = [], bySource = new Map<number, number>(), journal: Array<() => void> = [], frames: Array<{ start: number }> = []
  const remember = (undo: () => void): void => { if (frames.length) journal.push(undo) }
  const setNoteBox = (handle: number, frame: Rectangle): void => {
    const row = notes[handle]!, { x, y, width, height } = row
    remember(() => { row.x = x; row.y = y; row.width = width; row.height = height })
    row.x = frame.x; row.y = frame.y; row.width = frame.width; row.height = frame.height
  }
  const placed = placeStateNoteGeometry({
    nodes: nodes.map((_, at) => at), groups: flatGroups.map((_, at) => at), edges: edges.map((_, at) => at),
    nodeId: at => nodes[at]!.id, groupId: at => flatGroups[at]!.id,
    nodeBox: at => nodes[at]!, groupBox: at => flatGroups[at]!,
    edgeVisible: at => edges[at]!.style !== 'invisible', edgePointCount: at => edges[at]!.points.length, edgePoint: (at, index) => edges[at]!.points[index]!,
    edgePill: at => edges[at]!.label ? labelRectangle(edges[at]!, style) : null,
    place(sourceIndex, _anchor, frame, textBlock, across) {
      const existing = bySource.get(sourceIndex)
      if (existing !== undefined) { setNoteBox(existing, frame); return existing }
      const spec = graph.stateNotes![sourceIndex]!, at = notes.length
      notes.push({ ...stateNoteMetadata(spec, textBlock, across), x: frame.x, y: frame.y, width: frame.width, height: frame.height })
      bySource.set(sourceIndex, at); remember(() => { notes.length = at; bySource.delete(sourceIndex) }); return at
    },
    noteId: at => notes[at]!.id, noteBox: at => notes[at]!, setNoteBox,
    begin() {
      const start = journal.length, token = { start }; frames.push(token)
      const close = (): void => { if (frames.at(-1) !== token) throw new Error('State-note attempts must close in LIFO order'); frames.pop() }
      return {
        commit() { close(); if (!frames.length) journal.length = 0 },
        rollback() { close(); for (let at = journal.length - 1; at >= start; at--) journal[at]!(); journal.length = start },
      }
    },
    translate(dx, dy) {
      const moveGroup = (group: PositionedGroup): void => { group.x += dx; group.y += dy; group.children.forEach(moveGroup) }
      for (const node of nodes) { node.x += dx; node.y += dy }
      for (const group of groups) moveGroup(group)
      for (const edge of edges) translateRoute(edge, dx, dy)
    },
  }, graph, style, layoutPadding, noteGap)
  return placed.map(at => notes[at]!)
}

function elkToPositioned(
  elkResult: ElkNode,
  graph: MermaidGraph,
  mergeEdges: boolean = false,
  layoutPadding: number = DEFAULTS.padding,
  style: ResolvedRenderStyle = resolveRenderStyle({}),
  stateNoteMargin: number = 18,
  linkRankFallback?: LinkRankFallback,
  stateOutlines = false,
  tracks?: ParallelTracks,
): PositionedGraph {
  const nodes: PositionedNode[] = []
  const edges = createLayoutRouteEdges(style)
  const groups: PositionedGroup[] = []

  // Build set of subgraph IDs for distinguishing compound nodes from leaf nodes
  const subgraphIds = new Set<string>()
  for (const sg of graph.subgraphs) {
    collectAllSubgraphIds(sg, subgraphIds)
  }

  // Extract nodes and groups recursively
  extractNodesAndGroups(elkResult, graph, subgraphIds, nodes, groups, 0, 0, stateOutlines, graphGroupTitleBlocks(graph, style))

  return finishGraphGeometry({ width: elkResult.width ?? 800, height: elkResult.height ?? 600, nodes, edges, groups }, graph, mergeEdges, layoutPadding, style, stateNoteMargin, elkResult, linkRankFallback, tracks)
}

/** Finish the ELK result through the shared text, route and geometry contracts. */
function finishGraphGeometry(
  initial: PositionedGraph,
  graph: MermaidGraph,
  mergeEdges: boolean,
  layoutPadding: number,
  style: ResolvedRenderStyle,
  stateNoteMargin: number,
  elkResult: ElkNode,
  linkRankFallback?: LinkRankFallback,
  tracks?: ParallelTracks,
): PositionedGraph {
  const { nodes, edges, groups } = initial

  // Compute margin positions for cross-hierarchy edge routing.
  // Margins sit outside all group bounding boxes so edges don't cross through subgraphs.
  const allBounds = flattenGroupBounds(groups)
  const margins: MarginInfo | undefined = allBounds.length > 0
    ? {
        leftX: Math.min(...allBounds.map(b => b.x)) - 20,
        rightX: Math.max(...allBounds.map(b => b.right)) + 20,
      }
    : undefined

  // Post-ELK geometry pipeline (docs/design/system/route-contracts.md §8): the
  // LAYOUT_PIPELINE manifest is the execution path. extractNodesAndGroups + margins
  // (above) are the producer setup; the bounds computation (below) is the epilogue.
  const ctx: LayoutPassContext = {
    elkResult,
    graph,
    nodes,
    edges,
    groups,
    notes: [],
    margins,
    bundled: new Set<PositionedEdge>(),
    terminals: terminalAssignment(edges),
    mergeEdges,
    style,
    layoutPadding,
    stateNoteMargin,
    frozen: false,
    tracks,
    linkRankFallback,
  }
  retainGraphText(ctx, style)
  const crossings = ownsLayoutRouteInputs(edges, style) ? crossingBudget() : undefined
  runPipeline(ctx, LAYOUT_PIPELINE, { measureMetrics: (c, metrics) => measureLayoutPass(c, metrics, crossings), checkpoint: checkpointPass })

  // Calculate final bounds through the same numeric authority as direct
  // slab finalization; keep the original placement seed and producer order.
  const { width, height } = graphCanvasBounds(initial, layoutPadding, {
    visitNodes(visit) { for (const node of nodes) visit(node.x, node.y, node.width, node.height) },
    visitGroups(visit) { for (const bound of flattenGroupBounds(groups)) visit(bound.right, bound.bottom) },
    edgeCount: edges.length,
    edgePointCount: at => edges[at]!.points.length,
    edgePoint: (at, index) => edges[at]!.points[index]!,
    edgePill: at => edges[at]!.labelBlock ? labelRectangle(edges[at]!, style) : null,
    edgeAnchor: at => edges[at]!.labelPosition!,
    visitNotes(visit) { for (const note of ctx.notes) visit(note.x, note.y, note.width, note.height) },
  })

  const positioned = assembledPositionedGraph({
    width: () => width, height: () => height, nodes: () => nodes, edges: () => edges, groups: () => groups,
    noteCount: () => ctx.notes.length, notes: () => ctx.notes,
  })
  if (ctx.titleBandRepairs) TITLE_BAND_DETOURS.add(positioned)
  return positioned
}

/** Placements whose routes needed a detour around a group's reserved title
 * band. The detour certifies, but a bounded alternative that needed none (such
 * as the separate-hierarchy placement, built to keep cross-hierarchy routes off
 * title bands) is preferred whenever it also certifies. */
const TITLE_BAND_DETOURS = new WeakSet<PositionedGraph>()


/**
 * Recursively extract positioned nodes and groups from ELK result.
 */
function extractNodesAndGroups(
  elkNode: ElkNode,
  graph: MermaidGraph,
  subgraphIds: Set<string>,
  nodes: PositionedNode[],
  groups: PositionedGroup[],
  offsetX: number,
  offsetY: number,
  stateOutlines: boolean,
  titles?: ReadonlyMap<string, PixelTextBlock>,
): void {
  if (!elkNode.children) return

  for (const child of elkNode.children) {
    const x = (child.x ?? 0) + offsetX
    const y = (child.y ?? 0) + offsetY
    const width = child.width ?? 0
    const height = child.height ?? 0

    if (subgraphIds.has(child.id)) {
      // This is a subgraph/group
      const childGroups: PositionedGroup[] = []

      // Recursively process children
      extractNodesAndGroups(child, graph, subgraphIds, nodes, childGroups, x, y, stateOutlines, titles)

      const mermaidSg = findSubgraph(graph.subgraphs, child.id)
      const paint = mermaidSg?.stateComposite ? resolveClassInlineStyle(child.id, graph) : resolveNodeInlineStyle(child.id, graph)
      const metadata = graphGroupMetadata(child.id, mermaidSg, titles?.get(child.id), paint)
      groups.push({ ...metadata.beforeGeometry, x, y, width, height, children: childGroups, ...metadata.afterGeometry })
    } else {
      // This is a leaf node
      const mNode = graph.nodes.get(child.id)
      if (mNode) {
        const inlineStyle = resolveNodeInlineStyle(child.id, graph)
        // A State node draws its intrinsic shape. Omit only Flowchart's outline
        // overrides from this owned paint copy; source directives and edge classes stay intact.
        if (stateOutlines && inlineStyle) {
          delete inlineStyle.rx
          delete inlineStyle.ry
          delete inlineStyle['stroke-dasharray']
        }
        // User-assigned Mermaid class name(s) for external CSS targeting (#81).
        const assigned = graph.classAssignments.get(child.id)
        const classNames = assigned ? assigned.split(/\s+/).filter(Boolean) : undefined

        const metadata = graphNodeMetadata(child.id, mNode, inlineStyle, classNames)
        nodes.push({ ...metadata.beforeGeometry, x, y, width, height, ...metadata.afterGeometry })
      }

      // Also check for nested children (shouldn't happen for leaf nodes, but be safe)
      if (child.children && child.children.length > 0) {
        extractNodesAndGroups(child, graph, subgraphIds, nodes, groups, x, y, stateOutlines, titles)
      }
    }
  }
}

/** Recursively collect all subgraph IDs */
function collectAllSubgraphIds(sg: MermaidSubgraph, out: Set<string>): void {
  out.add(sg.id)
  for (const child of sg.children) {
    collectAllSubgraphIds(child, out)
  }
}

// ============================================================================
// Public API
// ============================================================================

/**
 * Lay out a parsed MermaidGraph using ELK.js (synchronous).
 * Returns a fully positioned graph ready for rendering.
 */
export function layoutGraphSync(
  graph: MermaidGraph,
  options: LayoutEngineOptions = {}
): PositionedGraph {
  graph = graphWithLayoutLinkCurves(graph)
  const optimization = layoutOptimization(Boolean(options.graphLayout?.quality || options.graphLayout?.viewport))
  return finishPositionedGraph(withRouteMarkerCache(() => optimization ? optimization.withLayoutOptimizationBudget(graph, options.graphLayout, () => layoutGraphWithBudget(graph, options)) : layoutGraphWithBudget(graph, options)))
}

function layoutGraphWithBudget(graph: MermaidGraph, options: LayoutEngineOptions): PositionedGraph {
  assertMermaidGraphWork(graph)
  anticipateCrossingCounts(graph.edges.reduce((visible, edge) => edge.style === 'invisible' ? visible : visible + 1, 0))
  const style = resolveRenderStyle(options, (options as StateRenderOptions).stateVisual?.styleDefaults, options.styleFace)
  const positioned = layoutUntitledGraph(prepareGraphLayoutText(graph, style), options)
  retainGraphText(positioned, style)
  const band = diagramTitleBand(options.diagramTitle, resolveRenderStyle(options, (options as StateRenderOptions).stateVisual?.styleDefaults, options.styleFace))
  if (!band) return positioned
  // The title takes a band above everything the layout placed; the graph
  // moves down beneath it and the canvas widens to a title wider than it.
  const padding = options.padding ?? DEFAULTS.padding
  const projection = graphTitleProjection(band, positioned.width, positioned.height, padding, dy => translatePositionedGraph(positioned, dy))
  if (projection.kind === 'title-only') return Object.assign(positioned, projection.canvas)
  positioned.height = projection.canvas.height
  positioned.width = projection.canvas.width
  positioned.title = projection.canvas.title
  const findings = positionedGeometryFindings(positioned, style)
  if (findings.length === 0) return positioned
  // Report layout safety draws a title band whose only failures are drawable,
  // recording them with the candidate's receipt; strict safety refuses.
  if (options.layoutSafety === 'strict' || findings.some(finding => !finding.drawable)) {
    throw new LayoutCertificationError([{ strategy: 'final-title-projection', violations: findings.map(finding => finding.text) }])
  }
  const prior = positioned.uncertifiedLayout ?? positioned.certification
  positioned.uncertifiedLayout = mergeUncertifiedLayout(positioned.uncertifiedLayout, prior?.strategy ?? 'final-title-projection', findings.map(finding => finding.drawable!), prior?.attempts)
  delete positioned.certification
  return positioned
}

/** @internal ELK family placement keeps all relationship rank/order inputs.
 * Generic routes are temporary and never returned as a family route proof. */
export function layoutElkGraphPlacementSync(
  graph: MermaidGraph, options: Omit<LayoutEngineOptions, 'graphLayout' | 'diagramTitle'> = {},
): Pick<PositionedGraph, 'width' | 'height' | 'nodes' | 'groups'> {
  assertMermaidGraphWork(graph)
  const placed = layoutElkGraph(graph, options, 'placement')
  retainGraphText({ ...placed, edges: [] }, resolveRenderStyle(options, undefined, options.styleFace))
  return placed
}

export function translatePositionedGraph(positioned: PositionedGraph, dy: number): void {
  translateGraphGeometryY<PositionedNode, PositionedEdge, PositionedGroup, NonNullable<PositionedGraph['notes']>[number]>({
    nodes: () => positioned.nodes, groups: () => positioned.groups, edges: () => positioned.edges, notes: () => positioned.notes ?? [],
    children: group => group.children, move(subject, delta) { subject.y += delta }, translate: translateRoute,
  }, dy)
}

/** Original uniform title translation, without a positioned graph facade. */
export function translateGraphGeometryY<Node, Edge, Group, Note>(read: {
  nodes(): readonly Node[]; groups(): readonly Group[]; edges(): readonly Edge[]; notes(): readonly Note[]
  children(group: Group): readonly Group[]
  move(subject: Node | Group | Note, dy: number): void
  translate(edge: Edge, dx: number, dy: number): void
}, dy: number): void {
  const moveGroup = (group: Group): void => {
    read.move(group, dy)
    for (const child of read.children(group)) moveGroup(child)
  }
  for (const node of read.nodes()) read.move(node, dy)
  for (const group of read.groups()) moveGroup(group)
  for (const edge of read.edges()) read.translate(edge, 0, dy)
  for (const note of read.notes()) read.move(note, dy)
}

/**
 * A composite's concurrency regions read in authored order across its flow:
 * left to right in a TB or BT composite, top to bottom in an LR or RL one, as
 * the terminal draws them. ELK does not keep that order. The regions share
 * one layer with no edge between them, so only crossing minimisation places
 * them, and inside an INCLUDE_CHILDREN hierarchy a nested scope cannot take
 * a model order (ELK's importer gives it no model-order count, so the option
 * throws): the regions fall in the order of random barycentres (official
 * State #16 drew ScrollLock, NumLock, CapsLock). A region moves with its
 * ELK subtree, whose positions and edge sections are relative to it, so the
 * regions are put back in authored order in the slots ELK left, keeping its
 * gaps. Regions an edge from outside reaches into, or that do not lie apart
 * across the flow, keep ELK's placement: moving them would detach that edge.
 */
function orderConcurrencyRegions(elkResult: ElkNode, graph: MermaidGraph): void {
  orderPlacementConcurrencyRegions<ElkNode, ElkExtendedEdge>(elkResult, graph, {
    id: node => node.id, children: node => node.children ?? [], ports: node => (node.ports ?? []).map(port => port.id), edges: node => node.edges ?? [],
    container: edge => edge.container, ends: edge => [...edge.sources, ...edge.targets], value: (node, field) => node[field] ?? 0, setAxis: (node, axis, value) => { node[axis] = value },
  })
}

export interface ConcurrencyRegionAccess<Node, Edge> {
  id(node: Node): string
  children(node: Node): readonly Node[]
  ports(node: Node): readonly string[]
  edges(node: Node): readonly Edge[]
  container(edge: Edge): string | undefined
  ends(edge: Edge): readonly string[]
  value(node: Node, field: 'x' | 'y' | 'width' | 'height'): number
  setAxis(node: Node, axis: 'x' | 'y', value: number): void
}

/** The same authored concurrency-region order over either coordinate store. */
export function orderPlacementConcurrencyRegions<Node, Edge>(elkResult: Node, graph: MermaidGraph, access: ConcurrencyRegionAccess<Node, Edge>): void {
  const elkNodes = new Map<string, Node>()
  const index = (node: Node): void => { elkNodes.set(access.id(node), node); for (const child of access.children(node)) index(child) }
  index(elkResult)
  const directions = resolvedSubgraphDirections(graph)
  // Whether an edge held outside the subtree reaches a node or port in it, or
  // one held inside reports its sections relative to a container outside it.
  const reachedFromOutside = (region: Node): boolean => {
    const inside = new Set<string>()
    const claim = (node: Node): void => {
      inside.add(access.id(node))
      for (const port of access.ports(node)) inside.add(port)
      for (const child of access.children(node)) claim(child)
    }
    claim(region)
    const crosses = (node: Node, held: boolean): boolean =>
      (access.edges(node)).some(edge => held
        ? access.container(edge) !== undefined && !inside.has(access.container(edge)!)
        : access.ends(edge).some(end => inside.has(end)))
      || (access.children(node)).some(child => crosses(child, held || child === region))
    return crosses(elkResult, false)
  }
  const visit = (sg: MermaidSubgraph): void => {
    for (const child of sg.children) visit(child)
    const regions = sg.children.filter(child => child.concurrencyRegion).map(child => elkNodes.get(child.id))
    if (regions.length < 2 || regions.some(region => region === undefined)) return
    const authored = regions as Node[]
    const direction = directions.get(sg.id) ?? graph.direction
    const [at, size] = direction === 'LR' || direction === 'RL' ? ['y', 'height'] as const : ['x', 'width'] as const
    const placed = [...authored].sort((a, b) => access.value(a, at) - access.value(b, at))
    if (placed.every((region, i) => region === authored[i])) return
    const gaps = placed.slice(1).map((region, i) => access.value(region, at) - access.value(placed[i]!, at) - access.value(placed[i]!, size))
    if (gaps.some(gap => gap < -1e-6) || authored.some(reachedFromOutside)) return
    let cursor = access.value(placed[0]!, at)
    authored.forEach((region, i) => {
      access.setAxis(region, at, cursor)
      cursor += access.value(region, size) + (gaps[i] ?? 0)
    })
  }
  for (const sg of graph.subgraphs) visit(sg)
}

export interface GraphPlacementInputObservation {
  /** Borrowed input: observers must not mutate this graph or its nested data. */
  readonly graph: Readonly<MermaidGraph>
  readonly kind: 'kernel' | 'single-node'
  readonly overrides: Readonly<Record<string, string>>
  readonly singleNodePadding?: number
  readonly routing: GraphPlacementRouting
  /** Private numeric copy, safe for the diagnostic solver to update. */
  readonly reuse?: LayerReuse
  produce<Node, Edge>(target: PlacementTarget<Node, Edge>): { elkGraph: Node; tracks?: ParallelTracks }
}
type GraphPlacementInputObserver = (event: GraphPlacementInputObservation) => void
let graphPlacementInputObserver: GraphPlacementInputObserver | undefined

export function withGraphPlacementInputObserver<T>(observer: GraphPlacementInputObserver, run: () => T): T {
  const previous = graphPlacementInputObserver
  graphPlacementInputObserver = observer
  try {
    const result = run()
    if (result !== null && typeof result === 'object' && 'then' in result && typeof result.then === 'function') {
      void Promise.resolve(result).catch(() => {})
      throw new TypeError('Placement input observation scopes must be synchronous')
    }
    return result
  } finally { graphPlacementInputObserver = previous }
}

function observeGraphPlacementInput(graph: MermaidGraph, opts: ElkConversionOptions, style: ResolvedRenderStyle, reuse: LayerReuse | undefined, overrides: Record<string, string>, kind: 'kernel' | 'single-node', mergeEdges: boolean, linkRankFallback: LinkRankFallback | undefined): void {
  const observer = graphPlacementInputObserver
  if (!observer) return
  const copiedReuse: LayerReuse | undefined = reuse ? { ranks: new Map([...reuse.ranks].map(([key, ranks]) => [key, ranks.map(rank => [...rank])])), slots: new Map([...reuse.slots].map(([key, slots]) => [key, [...slots]])) } : undefined
  graphPlacementInputObserver = undefined
  try {
    const result: unknown = observer({ graph, kind, overrides: Object.freeze({ ...overrides }), reuse: copiedReuse, ...(kind === 'single-node' ? { singleNodePadding: opts.padding } : {}),
      routing: graphPlacementRoutingSetup(opts, style, kind, mergeEdges, linkRankFallback),
      produce(target) {
        const result = mermaidToPlacement(graph, opts, style, target)
        reservePlacementStateNoteRoom(result.elkGraph, graph, style, opts.stateVisual?.noteMargin ?? 18, target)
        if (Object.keys(overrides).length) target.node(result.elkGraph).layoutOptions = { ...target.node(result.elkGraph).layoutOptions, ...overrides }
        return result
      },
    })
    if (result !== null && typeof result === 'object' && 'then' in result && typeof result.then === 'function') {
      void Promise.resolve(result).catch(() => {})
      throw new TypeError('Placement input observers must be synchronous')
    }
  } finally { graphPlacementInputObserver = observer }
}

function layoutCandidate(
  graph: MermaidGraph,
  options: LayoutEngineOptions,
  reuse?: LayerReuse,
): PositionedGraph {
  const { opts, style, noteMargin, mergeEdges } = graphPlacementSetup(options)
  const stateVisual = opts.stateVisual
  const toElk = () => {
    const { elkGraph, tracks } = mermaidToElk(graph, opts, style)
    return { elkGraph: reserveStateNoteRoom(elkGraph, graph, style, noteMargin), tracks }
  }
  const { elkGraph, tracks } = toElk()
  // An unconnected leaf has no ranking, crossing, packing or routing choice.
  // Use the same measured node and padding, then retain the complete geometry
  // pipeline and certification. Compound/state/connected graphs still use ELK.
  if (singleGraphLeafPadding(graph, opts, elkGraph.children?.length) !== undefined) {
    observeGraphPlacementInput(graph, opts, style, reuse, {}, 'single-node', mergeEdges, options.linkRankFallback)
    // The ELK boundary's layout grid applies to this placement as to ELK's.
    const child = fitElkSizesToLayoutGrid(elkGraph).children![0]!
    const result = snapElkLayoutToGrid({
      ...elkGraph,
      ...singleLeafOuterSize(child.width!, child.height!, opts.padding),
      children: [{ ...child, x: opts.padding, y: opts.padding }],
    })
    observeElkPlacement(result, 'single-node')
    return elkToPositioned(result, graph, mergeEdges, opts.padding, style, 18, options.linkRankFallback)
  }
  // ELK Layered can reject rare
  // dense multigraphs — observed with feedbackEdges routing, and pre-existing
  // with post-compaction + forced model order. Crash-freedom is part of this
  // renderer's contract, so degrade through progressively plainer option
  // sets; the route-contract pass repairs whatever the survivor produces.
  const degradations = graphPlacementDegradations(options)
  let result: ElkNode | undefined
  let lastError: unknown
  let degradationReason = 'exception'
  let attemptNumber = 0
  for (const overrides of degradations) {
    if (++attemptNumber > 1) observeFallback('elk-degradation', degradationReason, attemptNumber)
    const attempt = Object.keys(overrides).length === 0 ? elkGraph : toElk().elkGraph
    if (Object.keys(overrides).length > 0) {
      attempt.layoutOptions = { ...attempt.layoutOptions, ...overrides }
    }
    observeGraphPlacementInput(graph, opts, style, reuse, overrides, 'kernel', mergeEdges, options.linkRankFallback)
    layoutOptimization()?.recordLayoutProducer()
    try {
      const candidate = elkLayoutSync(attempt, reuse)
      // ELK can occasionally return a nominally successful graph containing
      // NaN geometry (notably a disconnected node beside a self-loop). Treat
      // that exactly like an ELK exception so the existing deterministic
      // degradation ladder gets a chance to produce usable geometry.
      if (containsNonFiniteNumber(candidate)) {
        lastError = new Error('ELK returned non-finite layout geometry')
        degradationReason = 'non-finite-geometry'
        continue
      }
      result = candidate
      break
    } catch (err) {
      if (err instanceof DiagramWorkLimitError || err instanceof DeferredDependencyError) throw err
      lastError = err
      degradationReason = 'exception'
    }
  }
  if (!result) throw lastError
  const elkResult = result
  orderConcurrencyRegions(elkResult, graph)
  return elkToPositioned(elkResult, graph, mergeEdges, opts.padding, style, noteMargin, options.linkRankFallback, !!stateVisual, tracks)
}

function layoutUntitledGraph(graph: MermaidGraph, options: LayoutEngineOptions): PositionedGraph {
  if (!options.graphLayout) return layoutElkGraph(graph, options)
  return runElkGraphBackend(options, () => layoutElkGraph(graph, options), (positioned, decision) => { positioned.layoutDecision = decision })
}

/** Three deterministic strategy combinations, each with the existing bounded
 * ELK option degradation ladder. No recursive retry or process-env mutation. */
function layoutElkGraph(graph: MermaidGraph, options: LayoutEngineOptions): PositionedGraph
function layoutElkGraph(graph: MermaidGraph, options: LayoutEngineOptions, purpose: 'placement'): Pick<PositionedGraph, 'width' | 'height' | 'nodes' | 'groups'>
function layoutElkGraph(graph: MermaidGraph, requestOptions: LayoutEngineOptions, purpose?: 'placement'): PositionedGraph | Pick<PositionedGraph, 'width' | 'height' | 'nodes' | 'groups'> {
  const { contraction, layoutCost, options } = graphCandidateProduction(graph, requestOptions)
  const produceCandidate = (requested: LayoutEngineOptions): PositionedGraph => {
    return contraction
      ? expandJunctionLayout(graph, contraction, layoutCandidate(contraction.graph, requested, reuse))
      : layoutCandidate(graph, requested, reuse)
  }
  const style = resolveRenderStyle(options, options.stateVisual?.styleDefaults, options.styleFace)
  // A placement with a narrow title, or with final routes detoured around a
  // title band, defers to the next bounded candidate and is kept if that one
  // fails. Family placement discards these generic routes, so only titles count.
  const preferReadableTitles = (positioned: PositionedGraph) => groupsNarrowerThanTitles(positioned.groups, graph, style)
  const detoured = (positioned: PositionedGraph) => purpose !== 'placement' && TITLE_BAND_DETOURS.has(positioned)
  const { recipes, reuse, allowUncertified, lead } = graphCandidatePolicy(graph, options, style, layoutCost)
  const candidates: LayoutCertificationCandidate[] = recipes.map(recipe => ({ strategy: recipe.strategy, produce: () => produceCandidate(recipe.options()),
    preferNext: preferReadableTitles, detoured, ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
  }))
  // A second compound, balancing or order candidate can have unchanged
  // scopes and channels. Share exact subproblems only within this search.
  // Each placement runs the route pipeline once; bundling itself declines a
  // trunk that would cross more foreign shafts than the routes it replaces.
  // At most three ELK placements; the exceptional upper bound is three
  // placements times the four-rung ELK ladder.
  // Report layout safety still draws a graph no candidate certifies, from its
  // best drawable candidate, with an uncertified receipt; strict refuses.
  // A long link is a request for distance, not a reason to draw nothing: the
  // last bounded candidate keeps its placement unmoved where no reconnect
  // route after the rank move is proven (mermaid#5094 under a styled face).
  if (purpose === 'placement') return certifyLayoutPlacementCandidates(graph, style, candidates, undefined, allowUncertified, lead)
  const selected = withLayoutCost(certifyLayoutCandidates(graph, style, candidates, undefined, allowUncertified, lead), layoutCost)
  return improveGraphCandidateOrder(graph, options, selected, {
    receipt: value => value.certification, produce: produceCandidate, preferNext: preferReadableTitles,
    certify: candidate => certifyCandidate(graph, style, candidate),
    nonRegressing: (first, other, optimization) => optimization.nonRegressingAlternative(first, other),
    retain: selection => withLayoutCost(retainSelection(graph, selection), layoutCost),
  })
}

function groupsNarrowerThanTitles(groups: readonly PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle): boolean {
  return groupsNarrowerThanTitlesBy(groups, graph, style, { id: group => group.id, width: group => group.width, children: group => group.children })
}

function containsNonFiniteNumber(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value === 'number') return !Number.isFinite(value)
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some(child => containsNonFiniteNumber(child, seen))
  return Object.values(value as Record<string, unknown>)
    .some(child => containsNonFiniteNumber(child, seen))
}

/**
 * Convert MermaidGraph to ELK format (for benchmarking conversion overhead).
 */
export function convertToElkFormat(
  graph: MermaidGraph,
  options: LayoutEngineOptions = {}
): ElkNode {
  const stateVisual = (options as StateRenderOptions).stateVisual
  const opts = { ...DEFAULTS, ...options, ...(stateVisual ? { stateVisual } : {}) }
  const style = resolveRenderStyle(options, stateVisual?.styleDefaults, options.styleFace)
  return mermaidToElk(graph, opts, style).elkGraph
}
