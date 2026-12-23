import { graphFinalSnapshotOperations } from './layout/final-graph-program.ts'
import { assembledPositionedGraph, stateNoteMetadata, graphNodeMetadata, graphGroupMetadata } from './layout/positioned-metadata.ts'
import { elkPlacementTarget, singleLeafOuterSize, type PlacementNodeInput, type PlacementTarget } from './basalt/graph/place/target.ts'
import { estimateNodeSize, graphGroupTitleBlocks, groupHeaderHeight, groupTitleWidth, graphWithNodeFontText, retainGraphText } from './layout/graph-measurement.ts'
export { estimateNodeSize, retainGraphText } from './layout/graph-measurement.ts'
import { reservePlacementRankCorridors, seatReservedTracks, type ParallelTracks } from './layout/rank-reservations.ts'
import { customTextMeasurementActive } from './text-measurement-profile.ts'
import { translateRoute } from './layout/route-values.ts'
import { graphTextBlock } from './graph-text.ts'
import { contractBipartiteBlocks, expandJunctionLayout, JUNCTION_SIZE } from './layout/junction-contraction.ts'
import { measureLabelConflicts } from './layout/label-conflicts.ts'
import { contractedLayoutCostReceipt, type LayoutCostReceipt, layoutCostReceipt } from './layout/layout-cost.ts'
import { applyPlacementHints } from './layout/layout-hints.ts'
import { forwardLinkFlags } from './layout/forward-links.ts'
import { layoutOptimization } from './layout/optimization-context.ts'
import { crossingBudget } from './layout/route-crossings.ts'
import { createLayoutRouteEdges, ownsLayoutRouteInputs, withRouteMarkerCache } from './layout/route-marker-clearance.ts'
import { terminalAssignment, type TerminalAssignment } from './layout/terminal-assignment.ts'
import { resolveMindmapIcon } from './mindmap/icons.ts'
import { observeFallback } from './performance-observations.ts'
import { assertMermaidGraphWork, DiagramWorkLimitError } from './shared/diagram-limits.ts'
import { type DisplayTextInput, resolveLabelContent } from './shared/display-text.ts'
import { LABEL_PILL_PADDING } from './shared/edge-label-geometry.ts'
import { iconFallbackToken } from './shared/icon-fallback.ts'
import type { PixelTextBlock } from './shared/prepared-text.ts'
import { preparePixelText } from './shared/prepared-text.ts'
import type { ElkExtendedEdge, ElkNode, LayoutOptions } from 'elkjs'
import { resolveClassInlineStyle, resolveEdgeInlineStyle, resolveNodeInlineStyle } from './color-resolver.ts'
import type { LayerReuse } from './elk-layered/kernel/graph.ts'
import { observeElkPlacement, elkLayoutSync, fitElkSizesToLayoutGrid, snapElkLayoutToGrid } from './elk-instance.ts'
import { graphEdgeMarkerPaintRegions } from './graph-connectors.ts'
import { DeferredDependencyError, directionToElk, runElkGraphBackend } from './layout/backend.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite } from './layout/bundle-routes.ts'
import { certifyCandidate, certifyLayoutPlacementCandidates, certifyLayoutCandidates, type LayoutCertificationCandidate, type LayoutCertificationReceipt, type LayoutCandidateResult, type CertifiedSelection, LayoutCertificationError, positionedGeometryFindings, retainSelection, withinLayoutPreferenceBudget } from './layout/certification.ts'
import type { MarginInfo } from './layout/geometry.ts'
import { calculatePathMidpoint, DEFAULTS, findSubgraph, flattenGroupBounds, layoutEnvFlag, layoutFlow, nodeCrossCenter, nodeCrossSize, nodeCrossStart, nodeMainCenter, nodeMainSize, nodeMainStart, pointAtPathDistance, polylineLength, positionedNodeCenter, boxesWithinGap } from './layout/geometry.ts'
import type { LayoutPass, PassContextBase, PassMetrics, RubricMetric } from './layout/pass.ts'
import { runPipeline } from './layout/pass.ts'
import { hasParallelGeometryPair } from './layout/passes/parallel-lanes.ts'
import { finishPositionedGraph } from './layout/positioned-values.ts'
import type { ElkHierarchySegment } from './layout/passes/elk-edges.ts'
import { terminalHookLength } from './layout/route-geometry.ts'
import { mergeUncertifiedLayout } from './layout/uncertified-layout.ts'
import { graphCanvasBounds } from './layout/graph-canvas.ts'
import { graphTitleProjection } from './layout/graph-title.ts'
import { notesAcrossFlow, noteSideKey, stateNoteSize, stateNoteStacks, placeStateNoteGeometry } from './layout/state-note-seats.ts'
import { assessLayout, countEdgeCrossings, countOpposingRouteOverlaps, countParallelRouteOverlaps, hardViolations, measureRubricMetrics, onShapeOutline } from './layout-rubric.ts'
import { measureRenderStage } from './render-stages.ts'
import { resolvedSubgraphDirections, subgraphsLiningUpChildren } from './flowchart/subgraph-direction.ts'
import type { LabelMetricsStyle } from './route-contracts.ts'
import { applyRouteContracts, ROUTE_CONTRACT_METRIC_BUDGETS, classifyRoutes, closeRouteContracts, diamondFacetPorts, labelRectangle, PORT_EXACT, repairLabelsOnSharedTrunks, repairMarkerTerminals, seatClippedGraphCaptions, settleGraphEdgeLabels, shapePorts, simplifyPolyline } from './route-contracts.ts'
import type { InternalStyleFace } from './scene/style-registry.ts'
import { clippedRoutePoints } from './layout/passes/clipping.ts'
import { anticipateCrossingCounts } from './shared/edge-crossings.ts'
import { formatSvgNumber } from './shared/svg-number.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from './shared/rectangle.ts'
import type { ResolvedStateVisualConfig, StateRenderOptions } from './state/config.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import { diagramTitleBand, FLOWCHART_DOTTED_DASH, resolveRenderStyle } from './styles.ts'
import type { DiamondFacet, Direction, MermaidEdge, MermaidGraph, MermaidNode, MermaidSubgraph, NodeShape, Point, PositionedEdge, PositionedGraph, PositionedGroup, PositionedNode, PositionedStateNote, RenderOptions, RouteClass } from './types.ts'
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

/**
 * Synchronous graph layout selection and shared final geometry.
 *
 * The ELK adapter prepares its JSON graph and extracts positioned geometry.
 * All graph placements retain authored identities, shared route/shape rules
 * and independent final certification.
 * Specialized Class, ER and Architecture adapters keep their family contracts.
 */

export { directionToElk } from './layout/backend.ts'

// Re-export the two passes that were part of the public surface before relocation.
export { alignLayerNodes, orthogonalizeEdgePoints } from './layout/passes/index.ts'

interface LayoutEngineOptions extends RenderOptions {
  /** @internal Family-owned geometry for placement; labels do not size these
   * marks. `centrePorts` centres the node's ports on each face,
   * ELK_PORT_SPACING apart; `centreFaces` centres them on those faces only,
   * `portSpacing` apart where that is wider. */
  nodeSizes?: ReadonlyMap<string, PlacementSize>
  /** @internal Preserve direct child order in compound nodes for projected families. */
  preserveSubgraphChildOrder?: boolean
  /** @internal Precomputed built-in style face for projected family layout. */
  styleFace?: InternalStyleFace
  /** @internal Boundary-projected State metrics; never a public raw option. */
  stateVisual?: ResolvedStateVisualConfig
  /** @internal Lay compound nodes out separately, which honors their minimum
   * width; set when a group came back narrower than its title. */
  separateHierarchy?: boolean
  /** Internal optional ELK candidate; explicit adjacency still owns its order. */
  preferModelOrder?: boolean
  /** @internal The diagram's title (frontmatter `title:`), drawn in a band
   * above the graph. */
  diagramTitle?: string
  /** @internal Bounded certification alternative; never changes global process state. */
  disableCorankFanIn?: boolean
  /** @internal Disable cosmetic route comparisons when a family uses this
   * graph only for placement and subsequently replaces its routes. Hard
   * certification and the existing title-readability fallback still apply. */
  compareRoutePreferences?: boolean
  /** @internal The bounded profile of a graph above a layout cost threshold. */
  layoutCost?: LayoutCostReceipt
  /** @internal What a long link's rank move does when no reconnect route is
   * proven: refuse the candidate (default), or leave the placement unmoved.
   * Only the last bounded candidate leaves it unmoved. */
  linkRankFallback?: LinkRankFallback
}

type MarkerPortDemand = { count: number; span: number }
type PlacementSize = { width: number; height: number; centrePorts?: boolean; centreFaces?: ReadonlyArray<'N' | 'E' | 'S' | 'W'>; portSpacing?: number }
const ELK_FACE = { N: 'north', E: 'east', S: 'south', W: 'west' } as const
type ElkConversionOptions = Required<Pick<RenderOptions, 'font' | 'padding' | 'nodeSpacing' | 'layerSpacing'>> &
  Pick<LayoutEngineOptions, 'preserveSubgraphChildOrder' | 'separateHierarchy' | 'disableCorankFanIn' | 'layoutHints' | 'nodeSizes' | 'preferModelOrder' | 'layoutCost'> & { stateVisual?: ResolvedStateVisualConfig; markerPortExtents?: ReadonlyMap<string, MarkerPortDemand> }

// ============================================================================
// Layout options
// ============================================================================

/**
 * ELK's model-order options are useful for keeping feedback-loop diagrams
 * readable, but raw Mermaid node insertion order is target-biased: `A --> C`
 * creates `C` before a later `B --> C`, which can make the `B --> C` edge run
 * backwards. Build a source-aware, cycle-tolerant model order from edges:
 * add each forward link's source-before-target constraint (forwardLinkFlags:
 * the link that closes a cycle runs back), then topologically sort with
 * original order as the tie-breaker.
 */
function sourceAwareNodeOrder(nodeIds: string[], edges: Array<Pick<MermaidEdge, 'source' | 'target'>>): string[] {
  const ids = new Set(nodeIds)
  const original = new Map(nodeIds.map((id, i) => [id, i]))
  const outgoing = new Map(nodeIds.map(id => [id, new Set<string>()]))
  const indegree = new Map(nodeIds.map(id => [id, 0]))

  const links = edges.filter(edge => edge.source !== edge.target && ids.has(edge.source) && ids.has(edge.target))
  const forward = forwardLinkFlags(links)
  links.forEach((edge, index) => {
    const set = outgoing.get(edge.source)!
    if (!forward[index] || set.has(edge.target)) return
    set.add(edge.target)
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
  })

  const orderByOriginal = (a: string, b: string): number => (original.get(a) ?? 0) - (original.get(b) ?? 0)
  const ready = nodeIds.filter(id => (indegree.get(id) ?? 0) === 0).sort(orderByOriginal)
  // Keep the existing authored-order cycle decisions; only replace repeated
  // ready-list sorting with a heap using the same original-order tie breaker.
  const addReady = (id: string): void => {
    let index = ready.length
    ready.push(id)
    while (index > 0) {
      const parent = (index - 1) >>> 1
      if (orderByOriginal(ready[parent]!, id) <= 0) break
      ready[index] = ready[parent]!
      index = parent
    }
    ready[index] = id
  }
  const out: string[] = []
  while (ready.length > 0) {
    const id = ready[0]!
    const last = ready.pop()!
    if (ready.length) {
      let index = 0
      while (index * 2 + 1 < ready.length) {
        let child = index * 2 + 1
        if (child + 1 < ready.length && orderByOriginal(ready[child + 1]!, ready[child]!) < 0) child++
        if (orderByOriginal(last, ready[child]!) <= 0) break
        ready[index] = ready[child]!
        index = child
      }
      ready[index] = last
    }
    out.push(id)
    for (const next of Array.from(outgoing.get(id) ?? []).sort(orderByOriginal)) {
      const nextDegree = (indegree.get(next) ?? 0) - 1
      indegree.set(next, nextDegree)
      if (nextDegree === 0) {
        addReady(next)
      }
    }
  }

  if (out.length < nodeIds.length) {
    const emitted = new Set(out)
    out.push(...nodeIds.filter(id => !emitted.has(id)).sort(orderByOriginal))
  }
  return out
}

// ============================================================================
// Node sizing (same logic as Dagre adapter)
// ============================================================================

// ============================================================================
// Graph conversion: MermaidGraph → ELK JSON
// ============================================================================

interface ElkGraphNode extends ElkNode {
  children?: ElkGraphNode[]
  edges?: ElkExtendedEdge[]
}

interface HierarchyPort {
  id: string
  direction: 'in' | 'out'
}

interface RoutePortHint {
  nodeId: string
  portId: string
  side: 'N' | 'E' | 'S' | 'W'
  edgeIndex: number
  sourceId: string
  targetId: string
  endpoint: 'source' | 'target'
  slotIndex: number
  routeClass: RouteClass
  labeled: boolean
  constraint: 'FIXED_SIDE' | 'FIXED_ORDER'
  orderReason?: 'primary-duplicate-face'
}

interface RoutePortRelaxation {
  edgeIndex: number
  routeClass: RouteClass
  reason: 'self-loop' | 'missing-node' | 'subgraph-endpoint' | 'direction-override-node' | 'unsupported-route-class' | 'unsupported-shape' | 'unsafe-non-primary-incident' | 'labeled-reciprocal-primary'
}

interface RoutePortHints {
  byEndpoint: Map<string, RoutePortHint>
  byNode: Map<string, RoutePortHint[]>
  relaxations: RoutePortRelaxation[]
}

/** Dimensions of the layout-only ELK label injected to balance a fan-in rank. */
interface BalancingLabel {
  width: number
  height: number
}

/**
 * Co-rank mixed-label fan-ins (default ON; disable with APL_NO_CORANK_FANIN).
 *
 * A fan-in hub fed by both a LABELED edge and an UNLABELED edge is asymmetric:
 * ELK reserves an inline-label dummy rank for the labeled edge only, so that
 * edge's source lands one rank EARLIER than the unlabeled sibling's source
 * (e.g. `A -->|x| B` with `B2 --> B` puts A one layer before B2). The
 * peer-barycenter centering can't square up a fan-in whose sources sit on
 * different ranks.
 *
 * The fix balances the rank span: every unlabeled incident edge of a mixed
 * hub gets a layout-only ELK label (one non-empty space, sized to the WIDEST
 * labeled sibling so the reserved cell matches) — ELK then allocates the same
 * dummy rank for it and all the hub's sources co-rank. The label is never
 * rendered: edge readback keys off the Mermaid edge's own `label`, which stays
 * undefined for these edges (see extractEdgesRecursively), so this only moves
 * ranks, never pixels of text. With the sources co-ranked, centerPeerBarycenters
 * squares up the hub.
 *
 * Returns a map from edge index -> the balancing label's dimensions, empty when
 * disabled (APL_NO_CORANK_FANIN) or no mixed fan-in exists. Deterministic:
 * dimensions derive only from the sibling labels' measured text.
 */
function corankFanInBalancingLabels(
  graph: MermaidGraph,
  style: ResolvedRenderStyle,
): Map<number, BalancingLabel> {
  const balancing = new Map<number, BalancingLabel>()
  if (layoutEnvFlag('APL_NO_CORANK_FANIN')) return balancing

  // Group edge indices by target node (the potential fan-in hub). Self-loops
  // never co-rank a hub and are skipped.
  const incomingByTarget = new Map<string, number[]>()
  for (let i = 0; i < graph.edges.length; i++) {
    const edge = graph.edges[i]!
    if (edge.source === edge.target) continue
    if (!incomingByTarget.has(edge.target)) incomingByTarget.set(edge.target, [])
    incomingByTarget.get(edge.target)!.push(i)
  }

  for (const [hubId, indices] of incomingByTarget) {
    if (indices.length < 2) continue
    const labeled = indices.filter(i => !!graph.edges[i]!.label)
    const unlabeled = indices.filter(i => !graph.edges[i]!.label)
    // Only a MIXED hub (some labeled, some not) is desynced; a uniformly
    // labeled or uniformly unlabeled fan-in already co-ranks.
    if (labeled.length === 0 || unlabeled.length === 0) continue
    // The HUB may be any PORT_EXACT shape (a DECISION diamond, round, stadium, …):
    // co-ranking its mixed-label sources pre-ELK is what lets centerPeerBarycenters
    // centre such a hub. The
    // UNLABELED-only alignPortLanes fan-in centering never fires on a MIXED-label
    // fan-in, so this does not fight it.
    // The SOURCES stay rectangle-only, though: a diamond (or other sharp/curved)
    // SOURCE emitting a single labelled line has its own exact-vertex exit contract
    // (issue #26 WS3 / alignPortLanes). Squaring up the hub never requires
    // re-emitting the sources, so leave them.
    const hubShape = graph.nodes.get(hubId)?.shape
    if (hubShape === undefined || !PORT_EXACT.has(hubShape)) continue
    const isRect = (id: string): boolean => graph.nodes.get(id)?.shape === 'rectangle'
    if (!indices.every(i => isRect(graph.edges[i]!.source))) continue

    // Size the balancing cell to the WIDEST labeled sibling so every unlabeled
    // edge reserves at least as much rank space as the labeled ones — matching
    // the existing inline-label dimensions (measured width + 8, height + 6).
    let width = 0
    let height = 0
    for (const i of labeled) {
      const dims = elkLabelDimensions(graph.edges[i]!, style)
      width = Math.max(width, dims.width)
      height = Math.max(height, dims.height)
    }
    for (const i of unlabeled) balancing.set(i, { width, height })
  }

  return balancing
}

/** Build the layout-only inline label ELK uses to reserve a balancing rank. */
function balancingElkLabel(dims: BalancingLabel): NonNullable<ElkExtendedEdge['labels']>[number] {
  // A single space is non-empty text, so ELK allocates a label dummy (an empty
  // string is treated as no label and reserves nothing). Inline + CENTER mirror
  // the real edge-label placement so the reserved rank lines up.
  return {
    text: ' ',
    width: dims.width,
    height: dims.height,
    layoutOptions: {
      'elk.edgeLabels.inline': 'true',
      'elk.edgeLabels.placement': 'CENTER',
    },
  }
}

/** Shapes whose faces ELK spreads implicit ports along evenly: rectangles,
 * rounded rectangles (Flowchart and State) and the State choice diamond, whose
 * facets take the ports of its box face. mermaid#3856 seated six state
 * arrivals 5.3px apart and seven choice arrivals 3.6px apart, under one
 * arrowhead. */
const MARKER_PORT_SHAPES: ReadonlySet<string> = new Set(['rectangle', 'rounded', 'state-choice'])

/** Reserve the measured cross footprint before implicit ELK ports are placed.
 * The old zero-size ports could fit their centerlines while scaled endpoint
 * resources overlapped. Actual returned dimensions remain the render authority;
 * this sizing proposal is not a replacement for final paint admission. */
function elkMarkerPortExtents(graph: MermaidGraph, style: ResolvedRenderStyle): ReadonlyMap<string, MarkerPortDemand> {
  const incoming = new Map<string, { count: number; span: number; known: boolean }>()
  for (let index = 0; index < graph.edges.length; index++) {
    const edge = graph.edges[index]!, node = graph.nodes.get(edge.target)
    if (!node || !MARKER_PORT_SHAPES.has(node.shape) || node.semanticShape || edge.style === 'invisible' || edge.source === edge.target) continue
    const pressure = incoming.get(node.id) ?? { count: 0, span: 0, known: true }
    pressure.count++
    // This is a canonical normal-facing resource measurement, not a proposed
    // rounded/cubic route. Retain the real resource and written width while
    // avoiding the orientation-unknown radial veto used for actual curves.
    const multiple = edge.style === 'thick' ? 2 : 1
    const width = style.lineWidth * multiple
    const regions = Number.isFinite(width) && width > 0 ? graphEdgeMarkerPaintRegions({ ...edge, curve: undefined, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], inlineStyle: resolveEdgeInlineStyle(index, graph) }, { ...style, lineWidth: Number(formatSvgNumber(width)) / multiple, edgeBendRadius: 0 }) : undefined
    const marker = regions?.find(region => region.position === 'end')
    if (edge.hasArrowEnd && (!marker?.bounds || ![marker.bounds.x, marker.bounds.y, marker.bounds.right, marker.bounds.bottom].every(Number.isFinite))) pressure.known = false
    else if (marker?.bounds) pressure.span = Math.max(pressure.span, marker.bounds.bottom - marker.bounds.y)
    incoming.set(node.id, pressure)
  }
  const minimums = new Map<string, MarkerPortDemand>()
  for (const [id, pressure] of incoming) {
    if (pressure.count < 2 || !pressure.known || pressure.span <= 0) continue
    minimums.set(id, { count: pressure.count, span: pressure.span })
  }
  return minimums
}

/**
 * Convert a MermaidGraph to ELK's nested JSON input format.
 *
 * Uses SEPARATE hierarchy handling for proper subgraph direction override support.
 * Cross-hierarchy edges use hierarchical ports to connect external and internal sections.
 */
/** ELK's in-layer edge/node gap sets the height of outer feedback channels,
 * whose returns end in a hook of that length. Keep ELK's default unless the
 * style's painted marker and corner need a longer hook and a cycle (a
 * self-loop included) gives the graph such a channel at all. */
function outerChannelSpacing(graph: MermaidGraph, hook: number): Record<string, string> {
  return hook > terminalHookLength({}) && hasDirectedCycle(graph.edges) ? { 'elk.spacing.edgeNode': String(hook) } : {}
}

function graphTerminalDemands(style: ResolvedRenderStyle, graph: MermaidGraph): { hook: number; corridor: number } {
  let hook = terminalHookLength(style)
  let corridor = 0
  for (const [index, edge] of graph.edges.entries()) {
    if (edge.style === 'invisible') continue
    const painted = { ...edge, inlineStyle: resolveEdgeInlineStyle(index, graph) }
    const start = terminalHookLength(style, painted, 'start'), end = terminalHookLength(style, painted, 'end')
    hook = Math.max(hook, start, end)
    // Straight routes have no edge/node elbow to reserve their marker space.
    // Both endpoint heads must fit even when ELK aligns the cards directly.
    corridor = Math.max(corridor, (edge.hasArrowStart ? start - (style.edgeBendRadius ?? 0) : 0) + (edge.hasArrowEnd ? end - (style.edgeBendRadius ?? 0) : 0))
  }
  return { hook, corridor }
}

function hasDirectedCycle(edges: readonly Pick<MermaidEdge, 'source' | 'target'>[]): boolean {
  const indegree = new Map<string, number>(), outgoing = new Map<string, string[]>()
  for (const { source, target } of edges) {
    if (source === target) return true
    indegree.set(source, indegree.get(source) ?? 0)
    indegree.set(target, (indegree.get(target) ?? 0) + 1)
    outgoing.set(source, [...outgoing.get(source) ?? [], target])
  }
  const ready = [...indegree].filter(([, count]) => count === 0).map(([id]) => id)
  let removed = 0
  for (let id = ready.pop(); id !== undefined; id = ready.pop()) {
    removed++
    for (const next of outgoing.get(id) ?? []) {
      const count = indegree.get(next)! - 1
      indegree.set(next, count)
      if (count === 0) ready.push(next)
    }
  }
  return removed < indegree.size
}

function mermaidToElk(
  graph: MermaidGraph,
  opts: ElkConversionOptions,
  style: ResolvedRenderStyle,
): { elkGraph: ElkGraphNode; tracks?: ParallelTracks } {
  return mermaidToPlacement(graph, opts, style, elkPlacementTarget)
}

function mermaidToPlacement<Node, Edge>(
  graph: MermaidGraph,
  opts: ElkConversionOptions,
  style: ResolvedRenderStyle,
  target: PlacementTarget<Node, Edge>,
): { elkGraph: Node; tracks?: ParallelTracks } {
  const { hook, corridor } = graphTerminalDemands(style, graph)
  // Projected families replace these temporary graph connectors with their
  // own measured glyphs/routes; their placement contracts retain their sizes.
  opts = { ...opts, layerSpacing: Math.max(opts.layerSpacing ?? DEFAULTS.layerSpacing, corridor), markerPortExtents: opts.preserveSubgraphChildOrder ? undefined : elkMarkerPortExtents(graph, style) }
  // Collect all node IDs that belong to subgraphs
  const subgraphNodeIds = new Set<string>()
  const subgraphIds = new Set<string>()
  for (const sg of graph.subgraphs) {
    subgraphIds.add(sg.id)
    collectSubgraphNodeIds(sg, subgraphNodeIds, subgraphIds)
  }

  // ELK does not reserve the label footprint of many parallel self-loops.
  // Give dense loop hubs enough rank clearance for the post-layout allocator's
  // outer arcs and pills; ordinary diagrams (<=4 loops per node) remain byte-
  // identical. This prevents north/south loop labels from covering adjacent
  // primary-chain nodes and their arrowheads.
  const selfLoopsByNode = new Map<string, number>()
  for (const edge of graph.edges) {
    if (edge.source !== edge.target) continue
    selfLoopsByNode.set(edge.source, (selfLoopsByNode.get(edge.source) ?? 0) + 1)
  }
  const maxSelfLoops = Math.max(0, ...selfLoopsByNode.values())
  if (maxSelfLoops > 4) {
    opts = { ...opts, layerSpacing: Math.max(opts.layerSpacing, opts.layerSpacing + (maxSelfLoops - 4) * 16) }
  }

  // Layout-only balancing labels that co-rank mixed-label fan-ins (default ON;
  // empty when APL_NO_CORANK_FANIN is set). Applied at every label-injection
  // site below so the rank balance holds wherever the edge is hosted (root,
  // subgraph-internal, cross-hierarchy).
  const balancingLabels = opts.disableCorankFanIn ? new Map<number, BalancingLabel>() : corankFanInBalancingLabels(graph, style)

  // Build node-to-subgraph mapping for edge distribution
  const nodeToSubgraph = buildNodeToSubgraphMap(graph.subgraphs)
  const nodeToRootSubgraph = buildNodeToRootSubgraphMap(graph.subgraphs)
  const nodeToSubgraphAncestors = buildNodeSubgraphAncestorsMap(graph.subgraphs)
  const subgraphToParent = buildSubgraphParentMap(graph.subgraphs)
  const subgraphAncestors = buildSubgraphAncestorsMap(graph.subgraphs)
  const endpointSubgraph = (id: string) => nodeToSubgraph.get(id) ?? subgraphToParent.get(id)
  // For a subgraph-id endpoint, use the containing ancestry (excluding the
  // subgraph itself): an edge to `Pipeline` targets the container box, not a
  // node inside Pipeline.
  const endpointAncestors = (id: string) =>
    nodeToSubgraphAncestors.get(id) ?? subgraphAncestors.get(id)?.slice(0, -1) ?? []

  // Determine if we need SEPARATE hierarchy handling
  const separateHierarchy = usesSeparateHierarchy(graph, opts)
  const routePortHints = buildRoutePortHints(graph, subgraphIds)
  const subgraphPorts = new Map<string, HierarchyPort[]>()
  const crossEdgesByHost = new Map<string | null, ElkExtendedEdge[]>()
  let reservedIds: Set<string> | undefined
  const allocateId = (preferred: string): string => {
    reservedIds ??= new Set([...graph.nodes.keys(), ...subgraphIds,
      ...[...routePortHints.byEndpoint.values()].map(port => port.portId)])
    let id = preferred
    while (reservedIds.has(id)) id += '_'
    reservedIds.add(id)
    return id
  }
  const boundaryPort = (group: string, index: number, direction: 'in' | 'out'): string => {
    const id = allocateId(`${group}_${direction}_${index}`)
    const ports = subgraphPorts.get(group) ?? []
    ports.push({ id, direction })
    subgraphPorts.set(group, ports)
    return id
  }
  const addHierarchyEdge = (edge: MermaidEdge, index: number): void => {
    // A group connected to its own descendant is an endpoint on this scope's
    // boundary, not a reference to the parent node from a different layout.
    const sourceIsAncestor = subgraphIds.has(edge.source) && endpointAncestors(edge.target).includes(edge.source)
    const targetIsAncestor = subgraphIds.has(edge.target) && endpointAncestors(edge.source).includes(edge.target)
    const sourceScopes = sourceIsAncestor ? subgraphAncestors.get(edge.source)! : endpointAncestors(edge.source)
    const targetScopes = targetIsAncestor ? subgraphAncestors.get(edge.target)! : endpointAncestors(edge.target)
    const host = deepestCommonAncestor(sourceScopes, targetScopes)
    const commonDepth = host ? sourceScopes.indexOf(host) + 1 : 0
    let source = sourceIsAncestor ? boundaryPort(edge.source, index, 'in')
      : routePortHints.byEndpoint.get(endpointKey(index, 'source'))?.portId ?? edge.source
    const target = targetIsAncestor ? boundaryPort(edge.target, index, 'out')
      : routePortHints.byEndpoint.get(endpointKey(index, 'target'))?.portId ?? edge.target
    let order = 0
    const segment = (scope: string | undefined, from: string, to: string, central = false): void => {
      const base = central ? centeredElkEdge(index, edge, from, to, style, balancingLabels)
        : { id: `e${index}_internal_${order}`, sources: [from], targets: [to] }
      const elkEdge: ElkHierarchySegment = { ...base, id: allocateId(base.id), hierarchySegment: { edgeIndex: index, order: order++ } }
      const edges = crossEdgesByHost.get(scope ?? null) ?? []
      edges.push(elkEdge)
      crossEdgesByHost.set(scope ?? null, edges)
    }
    for (const scope of sourceScopes.slice(commonDepth).reverse()) {
      const port = boundaryPort(scope, index, 'out')
      segment(scope, source, port)
      source = port
    }
    const targetChain = targetScopes.slice(commonDepth).map(scope => ({ scope, port: boundaryPort(scope, index, 'in') }))
    segment(host, source, targetChain[0]?.port ?? target, true)
    for (let i = 0; i < targetChain.length; i++) {
      const entry = targetChain[i]!
      segment(entry.scope, entry.port, targetChain[i + 1]?.port ?? target)
    }
  }

  // Classify edges into three categories:
  // 1. Internal edges (both endpoints in same subgraph)
  // 2. Root-level edges (neither endpoint in a subgraph)
  // 3. Cross-hierarchy edges (endpoints in different levels)
  const edgesBySubgraph = new Map<string | null, Array<{ index: number; edge: typeof graph.edges[0] }>>()
  edgesBySubgraph.set(null, []) // Root-level edges

  for (let i = 0; i < graph.edges.length; i++) {
    const edge = graph.edges[i]!
    const sourceSubgraph = endpointSubgraph(edge.source)
    const targetSubgraph = endpointSubgraph(edge.target)

    if (sourceSubgraph && sourceSubgraph === targetSubgraph) {
      // Internal edge: both endpoints in same subgraph
      if (!edgesBySubgraph.has(sourceSubgraph)) {
        edgesBySubgraph.set(sourceSubgraph, [])
      }
      edgesBySubgraph.get(sourceSubgraph)!.push({ index: i, edge })
    } else if (!sourceSubgraph && !targetSubgraph) {
      // Root-level edge: neither endpoint in a subgraph
      edgesBySubgraph.get(null)!.push({ index: i, edge })
    } else if (!separateHierarchy) {
      // INCLUDE_CHILDREN can route direct descendant edges without ports, but
      // ELK reports an edge's section in the coordinate space of its lowest
      // common compound. Store such edges on that compound so recursive
      // extraction adds the correct absolute offset (outer A -> inner B).
      const lca = deepestCommonAncestor(
        endpointAncestors(edge.source),
        endpointAncestors(edge.target),
      )
      if (lca) {
        if (!edgesBySubgraph.has(lca)) edgesBySubgraph.set(lca, [])
        edgesBySubgraph.get(lca)!.push({ index: i, edge })
      } else {
        edgesBySubgraph.get(null)!.push({ index: i, edge })
      }
    } else {
      // Every traversed scope owns a port-to-child segment. This also keeps
      // edges to an ancestor's boundary inside that ancestor's own layout.
      addHierarchyEdge(edge, i)
    }
  }

  // Build the root ELK graph
  const elkGraph = target.createNode({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': directionToElk(graph.direction),
      'elk.spacing.nodeNode': String(opts.nodeSpacing),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(opts.layerSpacing),
      'elk.spacing.edgeEdge': '12',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
      // Channel segments keep a stroke-scaled marker and rounded corner clear.
      'elk.layered.spacing.edgeNodeBetweenLayers': String(hook),
      ...outerChannelSpacing(graph, hook),
      'elk.padding': `[top=${opts.padding},left=${opts.padding},bottom=${opts.padding},right=${opts.padding}]`,
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
      'elk.contentAlignment': 'H_CENTER V_CENTER',
      'elk.layered.thoroughness': String(DEFAULTS.thoroughness),
      'elk.layered.highDegreeNodes.treatment': 'true',
      'elk.layered.highDegreeNodes.threshold': '8',
      'elk.layered.compaction.postCompaction.strategy': 'LEFT_RIGHT_CONSTRAINT_LOCKING',
      // Compaction must not merge two edges' verticals that meet end to end:
      // the shared corner reads as two edges that do not exist.
      'agentic.layered.compaction.separateMeetingSegments': 'true',
      // Nor slide an edge's vertical up to a node it overlaps across the flow.
      'agentic.layered.compaction.keepSegmentsOffNodes': 'true',
      // The rightward compaction pass keeps a free child on its siblings' rank.
      'agentic.layered.compaction.lockFreeChildren': 'true',
      // A free child (every incoming edge from one parent) sits right after
      // that parent, on its siblings' rank, where ELK's balancing would send
      // it to the emptiest layer before its successors (mermaid#6138).
      'agentic.layered.layering.freeChildBesideParent': 'true',
      // Mermaid source order is author intent for small flowcharts with feedback
      // loops. ELK's default greedy cycle breaker can rank a decision before the
      // login step in A->B->C plus C->B graphs; model-order cycle breaking keeps
      // the primary LR path readable and sends the feedback edge backwards.
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
      // Feedback edges route AROUND the nodes through outer channels (issue #25
      // §10), instead of competing with the forward edge for the same facing
      // side — which squeezed both lanes and the label into a corridor capped
      // by the node height. With this on, the forward lane of a reciprocal
      // pair is straight directly out of ELK, and the inline label dummy gets
      // reserved space ON the loop (dot's virtual-node doctrine; Gansner et
      // al. TSE 1993). The route-contract pass still collapses an unlabeled
      // loop onto a parallel back-lane when one proves clear.
      'elk.layered.feedbackEdges': 'true',
      'elk.layered.crossingMinimization.forceNodeModelOrder': opts.preferModelOrder ? 'false' : 'true',
      'elk.layered.wrapping.strategy': 'OFF',
      // Use SEPARATE when subgraphs have direction overrides (enables proper direction handling)
      // Use INCLUDE_CHILDREN otherwise (simpler cross-hierarchy edge routing)
      'elk.hierarchyHandling': separateHierarchy ? 'SEPARATE' : 'INCLUDE_CHILDREN',
      // Model-order crossing minimisation is the dominant ELK cost on graphs
      // above the layout cost thresholds; ELK's own sweep orders them instead.
      ...(opts.layoutCost?.relaxed.includes('model-order') ? {
        'elk.layered.considerModelOrder.strategy': 'NONE',
        'elk.layered.crossingMinimization.forceNodeModelOrder': 'false',
      } : {}),
    },
  }, { kind: 'root' }, true)

  // Projected families such as architecture may rely on parser child order
  // inside compounds for stable boundary routing; root-level group-vs-node
  // siblings still use source-before-target constraints.
  const useSourceAwareChildOrder = !opts.preserveSubgraphChildOrder

  const topLevelSubgraphs = new Map(graph.subgraphs.map(sg => [sg.id, sg]))
  const directions = resolvedSubgraphDirections(graph), linedUp = subgraphsLiningUpChildren(graph)
  const rootOrder = rootChildOrder(graph, subgraphNodeIds, subgraphIds, nodeToRootSubgraph, Boolean(opts.preserveSubgraphChildOrder))
  for (const id of rootOrder) {
    const sg = topLevelSubgraphs.get(id)
    if (sg) {
      target.addChild(elkGraph, subgraphToPlacement(sg, graph, opts, style, hook, edgesBySubgraph, subgraphPorts, crossEdgesByHost, routePortHints, useSourceAwareChildOrder, balancingLabels, separateHierarchy, directions, linedUp, target))
      continue
    }
    const node = graph.nodes.get(id)
    if (node && !subgraphNodeIds.has(id) && !subgraphIds.has(id)) {
      target.addChild(elkGraph, target.createNode(leafPlacementInput(id, node, style, routePortHints, graph.direction, opts.stateVisual, opts.nodeSizes?.get(id), opts.markerPortExtents?.get(id)), { kind: 'node', id }))
    }
  }

  // Add root-level edges
  for (const { index, edge } of edgesBySubgraph.get(null)!) {
    const elkEdge = centeredElkEdge(index, edge,
      routePortHints.byEndpoint.get(endpointKey(index, 'source'))?.portId ?? edge.source,
      routePortHints.byEndpoint.get(endpointKey(index, 'target'))?.portId ?? edge.target,
      style, balancingLabels)
    target.addEdge(elkGraph, target.createEdge(elkEdge, index))
  }

  // Add root-hosted cross-hierarchy edges (using ports when SEPARATE, direct when INCLUDE_CHILDREN)
  for (const edge of crossEdgesByHost.get(null) ?? []) {
    target.addEdge(elkGraph, target.createEdge(edge, (edge as ElkHierarchySegment).hierarchySegment.edgeIndex))
  }

  if (useSourceAwareChildOrder && !opts.layoutHints && !opts.stateVisual && withinLayoutPreferenceBudget(graph)) orderCompleteGroupPaths(elkGraph, graph, target)
  applyPlacementHints(elkGraph, graph, opts.layoutHints, target)
  if (separateHierarchy && subgraphPorts.size > 0) preserveHierarchyPortConstraints(elkGraph, subgraphPorts, target)
  runParallelFeedbackBetweenLayers(elkGraph, graph, target)
  const tracks = opts.nodeSizes?.size || opts.layoutHints || opts.preserveSubgraphChildOrder || opts.stateVisual || customTextMeasurementActive()
    ? undefined : reservePlacementRankCorridors(elkGraph, graph, style, i => routePortHints.byEndpoint.get(endpointKey(i, 'source'))?.routeClass === 'primary-forward', target)
  return { elkGraph, tracks }
}

/** The actual authored graph producer, with explicit target ownership. Direct
 * callers receive flat handles, not an imported/reconstructed ElkNode tree. */
/** Existing conversion/setup scalars shared by default and direct producers. */
export function graphPlacementSetup(options: LayoutEngineOptions) {
  const stateVisual = (options as StateRenderOptions).stateVisual
  const opts = { ...DEFAULTS, ...options, ...(stateVisual ? { stateVisual } : {}) }
  const style = resolveRenderStyle(options, stateVisual?.styleDefaults, options.styleFace)
  const noteMargin = stateVisual?.noteMargin ?? 18
  const mergeEdges = (options.mergeEdges ?? DEFAULTS.mergeEdges) && !options.layoutCost?.relaxed.includes('edge-bundling')
  return { opts, style, noteMargin, mergeEdges }
}
/** The default bypass's exact admission. Empty requests still use the real
 * placement root; a State visual never accidentally selects this bypass. */
export function singleGraphLeafPadding(graph: MermaidGraph, opts: Pick<ElkConversionOptions, 'padding' | 'stateVisual'>, childCount: number | undefined): number | undefined {
  return graph.nodes.size === 1 && graph.edges.length === 0 && graph.subgraphs.length === 0
    && !graph.stateNotes?.length && !opts.stateVisual && childCount === 1 ? opts.padding : undefined
}
export function prepareGraphPlacement<Node, Edge>(graph: MermaidGraph, options: LayoutEngineOptions, target: PlacementTarget<Node, Edge>) {
  const setup = graphPlacementSetup(options)
  const result = mermaidToPlacement(graph, setup.opts, setup.style, target)
  reservePlacementStateNoteRoom(result.elkGraph, graph, setup.style, setup.noteMargin, target)
  return { ...result, setup, singleNodePadding: singleGraphLeafPadding(graph, setup.opts, target.children(result.elkGraph)?.length) }
}

/** Feedback links run around the nodes through outer channels, each loop
 * carrying its caption, so the forward links between two nodes keep the
 * straight lanes. Where two or more links run back from one node to
 * another that links forward to it, and they outnumber the forward links, each
 * would take a loop of its own, nested round the pair: mermaid#2131's three
 * links back from each of State 2 and State 3 to State 1 drew six loops
 * round all three states. Those links run back between the layers of their
 * ends instead, their captions in the label layer beside the forward
 * links'. Where the forward links are more (mermaid-rs-renderer#29's three
 * from Forseti to Baldr against two back), the gap stays theirs: the links
 * back would cross them there (1 crossing -> 5). */
function runParallelFeedbackBetweenLayers<Node, Edge>(root: Node, graph: MermaidGraph, target: PlacementTarget<Node, Edge>): void {
  const classes = classifyRoutes(graph)
  const back = new Map<string, number>(), forward = new Map<string, number>()
  const key = (source: string, target: string) => `${source}\u0000${target}`
  graph.edges.forEach((edge, index) => {
    const counts = classes[index] === 'feedback' ? back : classes[index] === 'primary-forward' || classes[index] === 'cross-hierarchy' ? forward : undefined
    counts?.set(key(edge.source, edge.target), (counts.get(key(edge.source, edge.target)) ?? 0) + 1)
  })
  const betweenLayers = (edge: MermaidEdge): boolean => {
    const count = back.get(key(edge.source, edge.target)) ?? 0, ahead = forward.get(key(edge.target, edge.source)) ?? 0
    return count >= 2 && ahead > 0 && count > ahead
  }
  const marked = new Set(graph.edges.flatMap((edge, index) => classes[index] === 'feedback' && betweenLayers(edge) ? [`e${index}`] : []))
  if (marked.size === 0) return
  const visit = (scope: Node): void => {
    for (const edge of target.edges(scope) ?? []) if (marked.has(target.edge(edge).id)) target.edge(edge).layoutOptions = { ...target.edge(edge).layoutOptions, 'agentic.layered.feedbackEdges.betweenLayers': 'true' }
    for (const child of target.children(scope) ?? []) visit(child)
  }
  visit(root)
}

/** Independent paths through the same flat groups share one row order. Local
 * source ordering cannot see these cross-scope relationships. Only the private
 * ELK children are reordered, after every path and scope has been checked. */
function orderCompleteGroupPaths<Node, Edge>(root: Node, graph: MermaidGraph, target: PlacementTarget<Node, Edge>): void {
  const groups = graph.subgraphs, count = graph.nodes.size
  if ((graph.direction !== 'LR' && graph.direction !== 'RL') || groups.length < 2
    || count !== groups.length * (count - graph.edges.length)
    || groups.some(group => group.children.length > 0 || group.nodeIds.length === 0 || group.direction !== undefined && group.direction !== graph.direction)) return
  const owners = new Map<string, string>(), scopes = new Map(target.children(root)?.map(node => [target.node(node).id, node]))
  for (const group of groups) {
    if ((scopes.has(group.id) ? target.children(scopes.get(group.id)!)?.length : undefined) !== group.nodeIds.length) return
    for (const id of group.nodeIds) {
      if (!graph.nodes.has(id) || owners.has(id)) return
      owners.set(id, group.id)
    }
  }
  if (owners.size !== count) return
  const incoming = new Set<string>(), outgoing = new Map<string, string>()
  for (const edge of graph.edges) {
    if (edge.label || edge.style === 'invisible' || (edge.length ?? 1) !== 1 || !owners.has(edge.source) || !owners.has(edge.target)
      || incoming.has(edge.target) || outgoing.has(edge.source)) return
    incoming.add(edge.target); outgoing.set(edge.source, edge.target)
  }
  const order = new Map(groups.map(group => [group.id, [] as string[]]))
  let groupOrder: string[] | undefined
  let visited = 0
  for (const id of graph.nodes.keys()) {
    if (incoming.has(id)) continue
    const seen = new Set<string>()
    for (let node: string | undefined = id; node !== undefined; node = outgoing.get(node)) {
      const owner = owners.get(node)!
      if (seen.has(owner) || groupOrder !== undefined && groupOrder[seen.size] !== owner) return
      seen.add(owner); order.get(owner)!.push(node); visited++
    }
    if (seen.size !== groups.length) return
    groupOrder ??= [...seen]
  }
  if (visited !== count) return
  for (const group of groups) {
    const scope = scopes.get(group.id)!, children = new Map(target.children(scope)!.map(node => [target.node(node).id, node]))
    target.setChildren(scope, order.get(group.id)!.map(id => children.get(id)!))
  }
}

function endpointKey(edgeIndex: number, endpoint: 'source' | 'target'): string {
  return `${edgeIndex}:${endpoint}`
}

function directedSubgraphNodeIds(subgraphs: MermaidSubgraph[]): Set<string> {
  const out = new Set<string>()
  const visit = (sg: MermaidSubgraph, inheritedDirected: boolean) => {
    const directed = inheritedDirected || sg.direction !== undefined
    if (directed) for (const id of sg.nodeIds) out.add(id)
    for (const child of sg.children) visit(child, directed)
  }
  for (const sg of subgraphs) visit(sg, false)
  return out
}

function axisSides(direction: Direction): { source: 'N' | 'E' | 'S' | 'W'; target: 'N' | 'E' | 'S' | 'W' } {
  switch (direction) {
    case 'RL': return { source: 'W', target: 'E' }
    case 'BT': return { source: 'N', target: 'S' }
    case 'TD':
    case 'TB': return { source: 'S', target: 'N' }
    case 'LR':
    default: return { source: 'E', target: 'W' }
  }
}

function routeHintSides(direction: Direction, routeClass: ReturnType<typeof classifyRoutes>[number]): { source: 'N' | 'E' | 'S' | 'W'; target: 'N' | 'E' | 'S' | 'W' } {
  const sides = axisSides(direction)
  if (routeClass === 'feedback') return { source: sides.target, target: sides.source }
  return sides
}

function supportsPreLayoutFeedbackPorts(node: MermaidNode | undefined): boolean {
  return node?.shape === 'rectangle' || node?.shape === 'diamond'
}

function supportsPreLayoutFixedOrderPorts(node: MermaidNode | undefined): boolean {
  return node?.shape === 'rectangle'
}

function certifiesPrimaryDuplicateFaceOrder(entries: RoutePortHint[]): boolean {
  if (entries.length < 2) return false
  if (!entries.every(entry => entry.routeClass === 'primary-forward' && !entry.labeled)) return false
  const side = entries[0]!.side
  if (!entries.every(entry => entry.side === side)) return false

  const pairCounts = new Map<string, number>()
  for (const entry of entries) {
    const pairKey = `${entry.sourceId}\0${entry.targetId}`
    pairCounts.set(pairKey, (pairCounts.get(pairKey) ?? 0) + 1)
  }
  const hasDuplicatePair = [...pairCounts.values()].some(count => count >= 2)
  if (!hasDuplicatePair) return false

  // Target-side fan-in with a duplicate pair is exactly the face owned by
  // applyParallelDuplicateLanes. Source-side ordering is safe only when every
  // source-side port belongs to a duplicated directed pair; otherwise an
  // unrelated fan-out would be ordered before the lane planner owns it.
  if (entries.every(entry => entry.endpoint === 'target')) return true
  if (entries.every(entry => entry.endpoint === 'source')) {
    return entries.every(entry => (pairCounts.get(`${entry.sourceId}\0${entry.targetId}`) ?? 0) >= 2)
  }
  return false
}

export function buildRoutePortHints(graph: MermaidGraph, subgraphIds: Set<string>): RoutePortHints {
  const classes = classifyRoutes(graph)
  // Fixed-side ports are useful pre-layout hints when the route class has a
  // stable semantic side. Primary-forward edges use the flow sides; feedback
  // uses the flipped sides. Container, cross-hierarchy and self-loop routes are
  // still relaxed to the final certifying repair pass because their attachment
  // side depends on compound/family geometry rather than node-local flow.
  const nonPrimaryIncident = new Set<string>()
  const unsafeIncident = new Set<string>()
  const directionOverrideNodes = directedSubgraphNodeIds(graph.subgraphs)
  const labeledPrimaryPairs = new Set<string>()
  for (let edgeIndex = 0; edgeIndex < graph.edges.length; edgeIndex++) {
    const edge = graph.edges[edgeIndex]!
    const routeClass = classes[edgeIndex] ?? 'primary-forward'
    if (routeClass === 'primary-forward' && edge.label) labeledPrimaryPairs.add(`${edge.source}\u0000${edge.target}`)
    if (routeClass !== 'primary-forward') {
      nonPrimaryIncident.add(edge.source)
      nonPrimaryIncident.add(edge.target)
    }
    if (routeClass !== 'primary-forward' && routeClass !== 'feedback') {
      unsafeIncident.add(edge.source)
      unsafeIncident.add(edge.target)
    }
  }
  const drafts: RoutePortHint[] = []
  const relaxations: RoutePortRelaxation[] = []
  const safeId = (id: string) => id.replace(/[^A-Za-z0-9_\-]/g, '_')
  const relax = (edgeIndex: number, routeClass: RouteClass, reason: RoutePortRelaxation['reason']): void => {
    relaxations.push({ edgeIndex, routeClass, reason })
  }
  for (let edgeIndex = 0; edgeIndex < graph.edges.length; edgeIndex++) {
    const edge = graph.edges[edgeIndex]!
    const routeClass = classes[edgeIndex] ?? 'primary-forward'
    if (edge.source === edge.target) { relax(edgeIndex, routeClass, 'self-loop'); continue }
    if (subgraphIds.has(edge.source) || subgraphIds.has(edge.target)) { relax(edgeIndex, routeClass, 'subgraph-endpoint'); continue }
    if (!graph.nodes.has(edge.source) || !graph.nodes.has(edge.target)) { relax(edgeIndex, routeClass, 'missing-node'); continue }
    if (routeClass !== 'primary-forward' && routeClass !== 'feedback') { relax(edgeIndex, routeClass, 'unsupported-route-class'); continue }
    if (routeClass === 'primary-forward' && (nonPrimaryIncident.has(edge.source) || nonPrimaryIncident.has(edge.target))) {
      relax(edgeIndex, routeClass, 'unsafe-non-primary-incident')
      continue
    }
    if (routeClass === 'feedback' && edge.label) { relax(edgeIndex, routeClass, 'unsupported-route-class'); continue }
    if (routeClass === 'feedback' && labeledPrimaryPairs.has(`${edge.target}\u0000${edge.source}`)) {
      relax(edgeIndex, routeClass, 'labeled-reciprocal-primary')
      continue
    }
    if (routeClass === 'feedback' &&
      (!supportsPreLayoutFeedbackPorts(graph.nodes.get(edge.source)) || !supportsPreLayoutFeedbackPorts(graph.nodes.get(edge.target)))) {
      relax(edgeIndex, routeClass, 'unsupported-shape')
      continue
    }
    if (unsafeIncident.has(edge.source) || unsafeIncident.has(edge.target)) { relax(edgeIndex, routeClass, 'unsafe-non-primary-incident'); continue }
    if (directionOverrideNodes.has(edge.source) || directionOverrideNodes.has(edge.target)) { relax(edgeIndex, routeClass, 'direction-override-node'); continue }
    const sides = routeHintSides(graph.direction, routeClass)
    drafts.push({
      nodeId: edge.source,
      portId: `rp_${safeId(edge.source)}_${edgeIndex}_s`,
      side: sides.source,
      edgeIndex,
      sourceId: edge.source,
      targetId: edge.target,
      endpoint: 'source',
      slotIndex: 0,
      routeClass,
      labeled: Boolean(edge.label),
      constraint: 'FIXED_SIDE',
    })
    drafts.push({
      nodeId: edge.target,
      portId: `rp_${safeId(edge.target)}_${edgeIndex}_t`,
      side: sides.target,
      edgeIndex,
      sourceId: edge.source,
      targetId: edge.target,
      endpoint: 'target',
      slotIndex: 0,
      routeClass,
      labeled: Boolean(edge.label),
      constraint: 'FIXED_SIDE',
    })
  }

  const byNode = new Map<string, RoutePortHint[]>()
  for (const draft of drafts) {
    const entries = byNode.get(draft.nodeId) ?? []
    entries.push(draft)
    byNode.set(draft.nodeId, entries)
  }
  for (const entries of byNode.values()) {
    entries.sort((a, b) => sideSort(a.side) - sideSort(b.side) || a.edgeIndex - b.edgeIndex || endpointSort(a.endpoint) - endpointSort(b.endpoint))
    const perSide = new Map<string, number>()
    for (const entry of entries) {
      const next = perSide.get(entry.side) ?? 0
      entry.slotIndex = next
      perSide.set(entry.side, next + 1)
    }
    const ordered = supportsPreLayoutFixedOrderPorts(graph.nodes.get(entries[0]!.nodeId)) &&
      certifiesPrimaryDuplicateFaceOrder(entries)
    for (const entry of entries) {
      if (ordered) {
        entry.constraint = 'FIXED_ORDER'
        entry.orderReason = 'primary-duplicate-face'
      } else {
        entry.constraint = 'FIXED_SIDE'
        entry.orderReason = undefined
      }
    }
  }

  const byEndpoint = new Map<string, RoutePortHint>()
  for (const draft of drafts) byEndpoint.set(endpointKey(draft.edgeIndex, draft.endpoint), draft)
  return { byEndpoint, byNode, relaxations }
}

function sideSort(side: 'N' | 'E' | 'S' | 'W'): number {
  return { N: 0, E: 1, S: 2, W: 3 }[side]
}

function endpointSort(endpoint: 'source' | 'target'): number {
  return endpoint === 'source' ? 0 : 1
}

function elkPortSide(side: 'N' | 'E' | 'S' | 'W'): 'NORTH' | 'EAST' | 'SOUTH' | 'WEST' {
  switch (side) {
    case 'N': return 'NORTH'
    case 'E': return 'EAST'
    case 'S': return 'SOUTH'
    case 'W': return 'WEST'
  }
}

/** The pitch a family reserved between the ports it centres on a node's
 * faces (nodeSizes' centrePorts or centreFaces): the node's own port spacing,
 * else ELK_PORT_SPACING. Later passes keep its ends at least that far apart. */
function reservedPortPitches(elk: ElkNode): Map<string, number> {
  return placementPortPitches(elk, node => node.children ?? [], node => ({ id: node.id, layoutOptions: node.layoutOptions, individualSpacings: (node as { individualSpacings?: Record<string, string> }).individualSpacings }))
}

/** Same authored reservation over ordered local topology handles. */
export function placementPortPitches<Node>(root: Node, children: (node: Node) => readonly Node[], input: (node: Node) => Pick<PlacementNodeInput, 'id' | 'layoutOptions' | 'individualSpacings'>): Map<string, number> {
  const pitches = new Map<string, number>()
  const visit = (node: Node): void => {
    for (const child of children(node)) {
      const value = input(child), options = value.layoutOptions ?? {}
      if (Object.entries(options).some(([key, value]) => key.startsWith('elk.portAlignment.') && value === 'CENTER')) {
        const spacing = Number(value.individualSpacings?.['elk.spacing.portPort'])
        pitches.set(value.id, Number.isFinite(spacing) ? spacing : ELK_PORT_SPACING)
      }
      visit(child)
    }
  }
  visit(root)
  return pitches
}

/** The gap ELK leaves between neighbouring ports on one face: ELK's default
 * port spacing, which this engine does not override. */
export const ELK_PORT_SPACING = 10

function leafPlacementInput(id: string, node: MermaidNode, style: ResolvedRenderStyle, hints: RoutePortHints, direction: Direction = 'TB', stateVisual?: ResolvedStateVisualConfig, placementSize?: PlacementSize, markerPortDemand?: MarkerPortDemand): PlacementNodeInput {
  const size = placementSize ?? estimateNodeSize(id, resolveLabelContent(node.label, node.labelContent), node.shape, style, direction, stateVisual, node.labelBlock, node.imageFrame, node.semanticShape)
  const horizontal = direction === 'LR' || direction === 'RL'
  let crossSize = horizontal ? size.height : size.width
  if (!placementSize && markerPortDemand) {
    const separation = Math.max(markerPortDemand.span, Math.min(style.cornerRadius ?? 0, (horizontal ? size.width : size.height) / 2))
    // Already-separated nominal seats retain their exact measured dimensions.
    // Only a crowded face receives a strict one-pixel separator proposal.
    if (!(crossSize / (markerPortDemand.count + 1) > separation)) {
      const extent = (markerPortDemand.count + 1) * (separation + 1)
      if (Number.isFinite(extent) && extent > crossSize) crossSize = extent
    }
  }
  // A choice stays a square diamond: its facets slope with its proportions.
  const square = node.shape === 'state-choice' && crossSize > (horizontal ? size.height : size.width)
  const elkNode: PlacementNodeInput = {
    id,
    width: horizontal && !square ? size.width : crossSize,
    height: horizontal || square ? crossSize : size.height,
    labels: [{ text: node.label }],
  }
  // A family that sizes a curved node to hold its ports near the middle of
  // each face (centrePorts) has them centred there, ELK_PORT_SPACING apart,
  // instead of spread over the whole face.
  if (placementSize?.centrePorts) elkNode.layoutOptions = { ...(elkNode.layoutOptions ?? {}), 'elk.portConstraints': 'FIXED_SIDE', 'elk.portAlignment.default': 'CENTER' }
  // One that centres them on some faces only (centreFaces) leaves ELK to
  // choose each port's face and order, and centres the ports on those faces.
  if (placementSize?.centreFaces) elkNode.layoutOptions = { ...(elkNode.layoutOptions ?? {}), ...Object.fromEntries(placementSize.centreFaces.map(face => [`elk.portAlignment.${ELK_FACE[face]}`, 'CENTER'])) }
  if (placementSize?.portSpacing !== undefined && placementSize.portSpacing > ELK_PORT_SPACING) elkNode.individualSpacings = { 'elk.spacing.portPort': String(placementSize.portSpacing) }
  const ports = hints.byNode.get(id)
  if (ports && ports.length > 0) {
    const constraint = ports.some(p => p.constraint === 'FIXED_ORDER') ? 'FIXED_ORDER' : 'FIXED_SIDE'
    elkNode.layoutOptions = { ...(elkNode.layoutOptions ?? {}), 'elk.portConstraints': constraint }
    ;elkNode.ports = ports.map(p => ({
      id: p.portId,
      width: 0,
      height: 0,
      layoutOptions: {
        'elk.port.side': elkPortSide(p.side),
        'elk.port.index': String(p.slotIndex),
      },
    }))
  }
  return elkNode
}

/** Real labels and mixed-fan balancing cells reserve the same measured box. */
function elkLabelDimensions(edge: MermaidEdge, style: ResolvedRenderStyle): { text: string; width: number; height: number } {
  const metrics = graphTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style, 'edge')
  return { text: metrics.text, width: metrics.width + 8, height: metrics.height + 6 }
}

function centeredElkEdge(
  index: number,
  edge: MermaidEdge,
  source: string,
  target: string,
  style: ResolvedRenderStyle,
  balancingLabels?: Map<number, BalancingLabel>,
): ElkExtendedEdge {
  const elkEdge: ElkExtendedEdge = {
    id: `e${index}`,
    sources: [source],
    targets: [target],
  }
  if (edge.label) {
    const label: NonNullable<ElkExtendedEdge['labels']>[number] = elkLabelDimensions(edge, style)
    label.layoutOptions = {
      'elk.edgeLabels.inline': 'true',
      'elk.edgeLabels.placement': 'CENTER',
    }
    elkEdge.labels = [label]
  } else if (!edge.label && balancingLabels?.has(index)) {
    elkEdge.labels = [balancingElkLabel(balancingLabels.get(index)!)]
  }
  return elkEdge
}

/** SEPARATE hierarchy handling, used when any subgraph overrides its
 * direction, or when a group's title needs a width INCLUDE_CHILDREN would not
 * give it; otherwise INCLUDE_CHILDREN. */
function usesSeparateHierarchy(graph: MermaidGraph, opts: Pick<ElkConversionOptions, 'separateHierarchy'>): boolean {
  const hasOverride = (sg: MermaidSubgraph): boolean => sg.direction !== undefined || sg.children.some(hasOverride)
  return opts.separateHierarchy === true || graph.subgraphs.some(hasOverride)
}

/** A separate child exports fixed boundary ports before its parent is laid out.
 * ELK's forced model-order heuristic skips the constraint resolver that keeps
 * non-flow port dummies on their declared side. Preserve the model-order
 * preference, but let those port constraints resolve before exporting routes. */
function preserveHierarchyPortConstraints<Node, Edge>(root: Node, syntheticPorts: ReadonlyMap<string, readonly HierarchyPort[]>, target: PlacementTarget<Node, Edge>): void {
  const horizontal = (direction: string | undefined): boolean => direction === 'RIGHT' || direction === 'LEFT'
  const visit = (scope: Node): void => {
    const scopeHorizontal = horizontal(target.node(scope).layoutOptions?.['elk.direction'])
    let needsPortConstraints = false
    for (const child of target.children(scope) ?? []) {
      if (target.children(child) === undefined) continue
      if (!needsPortConstraints && syntheticPorts.has(target.node(child).id)) {
        // An unspecified side follows the child's flow before child export;
        // a different parent axis therefore makes it a non-flow fixed port.
        needsPortConstraints = horizontal(target.node(child).layoutOptions?.['elk.direction']) !== scopeHorizontal
          || (target.node(child).ports ?? []).some(port => {
            const side = port.layoutOptions?.['elk.port.side']
            return scopeHorizontal ? side === 'NORTH' || side === 'SOUTH' : side === 'EAST' || side === 'WEST'
          })
      }
      visit(child)
    }
    const options = target.node(scope).layoutOptions
    if (needsPortConstraints && options?.['elk.layered.crossingMinimization.forceNodeModelOrder'] === 'true') {
      options['elk.layered.crossingMinimization.forceNodeModelOrder'] = 'false'
      // Adjacency hints may enable forcing in a nested scope. Its requested
      // child sequence remains an ELK preference while port constraints win.
      options['elk.layered.considerModelOrder.strategy'] ??= 'NODES_AND_EDGES'
    }
  }
  visit(root)
}

/** Placement body of an empty group; a colon cannot occur in an authored id. */
const EMPTY_GROUP_BODY_PREFIX = 'empty-group:'
const EMPTY_GROUP_BODY = { width: 24, height: 16 }

/**
 * Convert a MermaidSubgraph to an ELK compound node.
 * Includes internal edges (edges where both endpoints are in this subgraph)
 * so that the subgraph's direction override is respected by ELK.
 *
 * When using SEPARATE hierarchy handling (for direction override support),
 * also adds hierarchical ports for cross-hierarchy edges.
 */
function subgraphToPlacement<Node, Edge>(
  sg: MermaidSubgraph,
  graph: MermaidGraph,
  opts: ElkConversionOptions,
  style: ResolvedRenderStyle,
  hook: number,
  edgesBySubgraph: Map<string | null, Array<{ index: number; edge: MermaidEdge }>>,
  subgraphPorts: Map<string, HierarchyPort[]>,
  crossEdgesByHost: Map<string | null, ElkExtendedEdge[]>,
  routePortHints: RoutePortHints,
  useSourceAwareOrder: boolean,
  balancingLabels: Map<number, BalancingLabel>,
  separateHierarchy: boolean,
  directions: ReadonlyMap<string, Direction>,
  linedUp: ReadonlySet<string>,
  target: PlacementTarget<Node, Edge>,
): Node {
  // Concurrency regions draw no header band of their own, so they reserve
  // only the plain padding at the top (plan §State 2c).
  const titleBlock = graphGroupTitleBlocks(graph, style).get(sg.id)
  const measuredHeaderHeight = groupHeaderHeight(sg, style, titleBlock)
  const dividerMargin = sg.concurrencyRegion ? (opts.stateVisual?.dividerMargin ?? 0) : 0
  // Effective direction of THIS scope (resolvedSubgraphDirections) — drives
  // direction-dependent node sizing (fork/join bars) for direct children.
  const effectiveDirection = directions.get(sg.id) ?? graph.direction
  const layoutOptions: LayoutOptions = {
    'elk.algorithm': 'layered',
    'elk.padding': `[top=${measuredHeaderHeight + style.groupPaddingY + dividerMargin},left=${style.groupPaddingX + dividerMargin},bottom=${style.groupPaddingY + dividerMargin},right=${style.groupPaddingX + dividerMargin}]`,
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.contentAlignment': 'H_CENTER V_CENTER',
    'elk.spacing.edgeEdge': '12',
    'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
    'elk.layered.spacing.edgeNodeBetweenLayers': String(hook),
    ...outerChannelSpacing(graph, hook),
    'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
    'elk.layered.spacing.nodeNodeBetweenLayers': String(opts.layerSpacing),
    'elk.spacing.nodeNode': String(opts.nodeSpacing),
    'agentic.layered.layering.freeChildBesideParent': 'true',
    // A compound reads its own options, not the root's, so without this its
    // cycles were broken by ELK's greedy default, which ranks by degree:
    // mermaid#660's earn group put `receive wage`, which also links out of the
    // group, before `work`, reversing work --> receive wage instead of the
    // link back. Over the source-aware child order below, model-order cycle
    // breaking reverses the link that closes the cycle, as at the root, and
    // the reversed link takes the root's outer feedback channel (without it,
    // official State #16's reciprocal captions overlapped in the larger-type
    // looks). Parser-ordered children (architecture) keep the greedy
    // breaker: their order is not derived from the links.
    ...(useSourceAwareOrder ? { 'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER', 'elk.layered.feedbackEdges': 'true' } : {}),
    // The strip under the title band is padding: a side face's ports start
    // no higher than the group's first node (pele#100).
    // and a link back between two members of a left-to-right group runs
    // below them, not along under the title (mermaid#660's earn group).
    ...(measuredHeaderHeight > 0 ? { 'agentic.layered.placement.sidePortsBesideContent': 'true', 'agentic.layered.placement.feedbackBelowContent': 'true' } : {}),
  }

  // SEPARATE scopes are independent ELK runs; direction is not inherited.
  if (sg.direction || separateHierarchy) {
    layoutOptions['elk.direction'] = directionToElk(effectiveDirection)
  }
  // Children no link touches line up along the direction in source order
  // (subgraphsLiningUpChildren), not ELK's packing of separate components
  // into rows by aspect ratio: one layer across the perpendicular flow,
  // in model order.
  const linesUp = linedUp.has(sg.id)
  if (linesUp) {
    layoutOptions['elk.direction'] = effectiveDirection === 'LR' || effectiveDirection === 'RL' ? 'DOWN' : 'RIGHT'
    layoutOptions['elk.separateConnectedComponents'] = 'false'
    layoutOptions['elk.layered.crossingMinimization.forceNodeModelOrder'] = 'true'
  }
  // A separate scope would pack unconnected concurrency regions into rows by
  // aspect ratio; kept as one component they share a layer, one line across
  // the flow, which orderConcurrencyRegions reads in authored order.
  if (separateHierarchy && sg.children.filter(child => child.concurrencyRegion).length >= 2) {
    layoutOptions['elk.separateConnectedComponents'] = 'false'
  }

  // The header title is drawn from the group's left edge, so a group narrower
  // than its title would push the title past the frame (and off the canvas).
  // ELK centers the content in a compound node held to this minimum width, but
  // only SEPARATE hierarchy handling honors it (see layoutUntitledGraph).
  // INCLUDE_CHILDREN ignores the width and instead grows a small group by a
  // title line's height, so the constraint is set for SEPARATE layouts alone.
  const titleWidth = groupTitleWidth(sg, style, titleBlock)
  if (titleWidth > 0 && separateHierarchy) {
    layoutOptions['elk.nodeSize.constraints'] = 'MINIMUM_SIZE'
    layoutOptions['elk.nodeSize.minimum'] = `(${titleWidth}, 0)`
  }

  const elkNode = target.createNode({
    id: sg.id,
    layoutOptions,
    labels: sg.label ? [{ text: sg.label }] : undefined,
    ...(sg.headerMinHeight !== undefined && sg.nodeIds.length === 0 && sg.children.length === 0 ? {
      width: Math.max(titleWidth, 2 * style.groupPaddingX),
      height: measuredHeaderHeight + 2 * style.groupPaddingY,
    } : {}),
  }, { kind: 'group', id: sg.id }, true)

  // Add hierarchical ports for cross-hierarchy edges (when using SEPARATE)
  const ports = subgraphPorts.get(sg.id) ?? []
  if (ports.length > 0) {
    // Every hierarchical port continues inside its scope, even when the edge
    // traverses only one boundary. Keep that interior section off the title-
    // bearing north face. An authored group endpoint uses the group itself,
    // so its legitimate exterior north-face contact is unaffected.
    const avoidHeader = measuredHeaderHeight > 0
    const flow = layoutFlow(graph.direction)
    target.node(elkNode).ports = ports.map(port => {
      const preferred = port.direction === 'in' ? flow.targetSide : flow.sourceSide
      const side = preferred === 'N' ? (port.direction === 'in' ? 'W' : 'E') : preferred
      // FIXED_SIDE with no side lets ELK's importer pick one: NORTH on an
      // unsized UP compound, and on an LR group even the far face (xmiksay
      // #397's arrivals from the left entered zone-2 through its right frame
      // and ran back along the strip under its title). A group that flows
      // with its graph declares the flow side for every port; one that turns
      // its own direction keeps ELK's choice (frankenmermaid#14's LR channels
      // in a TB chart cross twice as often with their ports pinned).
      return { id: port.id, ...(avoidHeader && (preferred === 'N' || effectiveDirection === 'BT' || effectiveDirection === graph.direction) ? { layoutOptions: { 'elk.port.side': elkPortSide(side) } } : {}) }
    })
    if (avoidHeader) target.node(elkNode).layoutOptions!['elk.portConstraints'] = 'FIXED_SIDE'
  }

  // Add direct child nodes and nested subgraphs. Flowchart-like graphs use
  // the same source-aware order as the root, over nodes and nested subgraphs
  // together: model-order cycle breaking reverses every link against it, so
  // a nested subgraph listed after the nodes would turn its forward links to
  // them around. Architecture keeps parser order (nodes, then subgraphs) for
  // stable group-boundary routing.
  const sourceAware = useSourceAwareOrder && !linesUp
  const childOrder = linesUp ? (effectiveDirection === 'RL' || effectiveDirection === 'BT' ? [...scopeChildOrder(sg, graph)].reverse() : scopeChildOrder(sg, graph))
    : sourceAware ? scopeChildOrder(sg, graph) : sg.nodeIds
  const nested = new Map(sg.children.map(child => [child.id, child])), placed = new Set<MermaidSubgraph>()
  const addNested = (child: MermaidSubgraph) => {
    placed.add(child)
    target.addChild(elkNode, subgraphToPlacement(child, graph, opts, style, hook, edgesBySubgraph, subgraphPorts, crossEdgesByHost, routePortHints, useSourceAwareOrder, balancingLabels, separateHierarchy, directions, linedUp, target))
  }
  for (const id of childOrder) {
    const node = sg.nodeIds.includes(id) ? graph.nodes.get(id) : undefined
    if (node) {
      target.addChild(elkNode, target.createNode(leafPlacementInput(id, node, style, routePortHints, effectiveDirection, opts.stateVisual, opts.nodeSizes?.get(id), opts.markerPortExtents?.get(id)), { kind: 'node', id }))
    } else if ((sourceAware || linesUp) && nested.has(id)) addNested(nested.get(id)!)
  }

  // An empty group would collapse to a 0x0 frame. An unpainted placement
  // body (never a positioned node: it has no authored entry) reserves a
  // frame under the title band, at least as wide as the title.
  if (!sg.concurrencyRegion && sg.headerMinHeight === undefined && target.children(elkNode)!.length === 0 && sg.children.length === 0) {
    const title = sg.label ? Math.ceil((sg.titleOffset ?? style.groupLabelPaddingX) + graphTextBlock(resolveLabelContent(sg.label, sg.labelContent), style, 'group').width + style.groupLabelPaddingX) : 0
    target.addChild(elkNode, target.createNode({ id: `${EMPTY_GROUP_BODY_PREFIX}${sg.id}`, width: Math.max(title - 2 * style.groupPaddingX, EMPTY_GROUP_BODY.width), height: EMPTY_GROUP_BODY.height }, { kind: 'empty-body', group: sg.id }))
  }

  // Nested subgraphs the order above did not place follow the nodes.
  for (const child of sg.children) if (!placed.has(child)) addNested(child)

  // Add internal edges (edges where both endpoints are in this subgraph)
  const internalEdges = edgesBySubgraph.get(sg.id) ?? []
  for (const { index, edge } of internalEdges) {
    const elkEdge = centeredElkEdge(index, edge,
      routePortHints.byEndpoint.get(endpointKey(index, 'source'))?.portId ?? edge.source,
      routePortHints.byEndpoint.get(endpointKey(index, 'target'))?.portId ?? edge.target,
      style, balancingLabels)
    target.addEdge(elkNode, target.createEdge(elkEdge, index))
  }

  // Each retained segment references direct children or this compound's own
  // boundary ports, without skipping an enclosing layout scope.
  for (const edge of crossEdgesByHost.get(sg.id) ?? []) {
    target.addEdge(elkNode, target.createEdge(edge, (edge as ElkHierarchySegment).hierarchySegment.edgeIndex))
  }

  return elkNode
}

/** Recursively collect all node IDs that belong to any subgraph */
function collectSubgraphNodeIds(sg: MermaidSubgraph, nodeIds: Set<string>, subgraphIds: Set<string>): void {
  for (const id of sg.nodeIds) {
    nodeIds.add(id)
  }
  for (const child of sg.children) {
    subgraphIds.add(child.id)
    collectSubgraphNodeIds(child, nodeIds, subgraphIds)
  }
}

/**
 * Build a mapping from node ID to its containing subgraph ID.
 * For nested subgraphs, maps to the innermost containing subgraph.
 * Nodes not in any subgraph are not included in the map.
 */
function buildNodeToSubgraphMap(subgraphs: MermaidSubgraph[]): Map<string, string> {
  const map = new Map<string, string>()

  function traverse(sg: MermaidSubgraph): void {
    // Map all direct child nodes to this subgraph
    for (const nodeId of sg.nodeIds) {
      map.set(nodeId, sg.id)
    }
    // Recursively process nested subgraphs (they override parent mapping)
    for (const child of sg.children) {
      traverse(child)
    }
  }

  for (const sg of subgraphs) {
    traverse(sg)
  }

  return map
}

function buildNodeToRootSubgraphMap(subgraphs: MermaidSubgraph[]): Map<string, string> {
  const map = new Map<string, string>()
  function traverse(sg: MermaidSubgraph, rootId: string): void {
    for (const nodeId of sg.nodeIds) map.set(nodeId, rootId)
    for (const child of sg.children) traverse(child, rootId)
  }
  for (const sg of subgraphs) traverse(sg, sg.id)
  return map
}

function buildNodeSubgraphAncestorsMap(subgraphs: MermaidSubgraph[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  function traverse(sg: MermaidSubgraph, ancestors: string[]): void {
    const next = [...ancestors, sg.id]
    for (const nodeId of sg.nodeIds) map.set(nodeId, next)
    for (const child of sg.children) traverse(child, next)
  }
  for (const sg of subgraphs) traverse(sg, [])
  return map
}

function buildSubgraphParentMap(subgraphs: MermaidSubgraph[]): Map<string, string | undefined> {
  const map = new Map<string, string | undefined>()
  function traverse(sg: MermaidSubgraph, parent: string | undefined): void {
    map.set(sg.id, parent)
    for (const child of sg.children) traverse(child, sg.id)
  }
  for (const sg of subgraphs) traverse(sg, undefined)
  return map
}

function buildSubgraphAncestorsMap(subgraphs: MermaidSubgraph[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  function traverse(sg: MermaidSubgraph, ancestors: string[]): void {
    const next = [...ancestors, sg.id]
    map.set(sg.id, next)
    for (const child of sg.children) traverse(child, next)
  }
  for (const sg of subgraphs) traverse(sg, [])
  return map
}

function deepestCommonAncestor(a: string[], b: string[]): string | undefined {
  let common: string | undefined
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) break
    common = a[i]
  }
  return common
}

function rootChildOrder(
  graph: MermaidGraph,
  subgraphNodeIds: Set<string>,
  subgraphIds: Set<string>,
  nodeToRootSubgraph: Map<string, string>,
  seedSubgraphsFirst: boolean,
): string[] {
  const rootIds: string[] = []
  const seen = new Set<string>()
  const add = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    rootIds.push(id)
  }

  const addNodeDerivedRootIds = () => {
    for (const id of graph.nodes.keys()) {
      const root = nodeToRootSubgraph.get(id)
      if (root) add(root)
      else if (!subgraphNodeIds.has(id) && !subgraphIds.has(id)) add(id)
    }
  }
  const addDeclaredSubgraphIds = () => {
    for (const sg of graph.subgraphs) add(sg.id)
  }

  // Flowchart-like graphs should keep root nodes and top-level subgraphs in
  // source-derived order. Projected families such as architecture can request
  // top-level group declaration order because their parser has group entries
  // that are not represented in graph.nodes until a service/junction appears.
  if (seedSubgraphsFirst) {
    addDeclaredSubgraphIds()
    addNodeDerivedRootIds()
  } else {
    addNodeDerivedRootIds()
    addDeclaredSubgraphIds()
  }

  const rootEdges = graph.edges.map(edge => ({
    source: nodeToRootSubgraph.get(edge.source) ?? edge.source,
    target: nodeToRootSubgraph.get(edge.target) ?? edge.target,
  }))
  return sourceAwareNodeOrder(rootIds, rootEdges)
}

/** A subgraph's direct members and nested subgraphs in source-aware order,
 * as rootChildOrder orders the root's: a link into or out of a nested
 * subgraph stands for the nested subgraph. */
function scopeChildOrder(sg: MermaidSubgraph, graph: MermaidGraph): string[] {
  const owner = new Map<string, string>(sg.nodeIds.map(id => [id, id]))
  const claim = (child: MermaidSubgraph, top: string): void => {
    owner.set(child.id, top)
    for (const id of child.nodeIds) owner.set(id, top)
    for (const grandchild of child.children) claim(grandchild, top)
  }
  for (const child of sg.children) claim(child, child.id)
  const ids = new Set<string>()
  for (const id of graph.nodes.keys()) if (owner.has(id)) ids.add(owner.get(id)!)
  for (const id of sg.nodeIds) ids.add(id)
  for (const child of sg.children) ids.add(child.id)
  const edges = graph.edges.map(edge => ({ source: owner.get(edge.source) ?? edge.source, target: owner.get(edge.target) ?? edge.target }))
  return sourceAwareNodeOrder([...ids], edges)
}

// ============================================================================
// Result conversion: ELK output → PositionedGraph
// ============================================================================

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

/** Necessary precondition for lane splitters. Avoid measuring their crossing
 * budgets when the diagram has no directed parallel pair to separate. */
function hasParallelPair(edges: readonly Pick<PositionedEdge, 'source' | 'target' | 'label'>[], labeledOnly = false): boolean {
  return hasParallelGeometryPair(edges, edge => edge, labeledOnly)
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

function reservePlacementStateNoteRoom<Node, Edge>(elkGraph: Node, graph: MermaidGraph, style: ResolvedRenderStyle, noteGap: number, target: PlacementTarget<Node, Edge>): Node {
  if (!graph.stateNotes?.length) return elkGraph
  const stacks = stateNoteStacks(graph, style)
  if (notesAcrossFlow(graph)) {
    const visit = (node: Node): void => {
      for (const child of target.children(node) ?? []) {
        for (const side of ['right', 'left'] as const) {
          const key = `${side}\u0000${target.node(child).id}`, stack = stacks.get(key)
          // A composite's size is known only once ELK has laid out its
          // members, so no room can be placed against its frame here.
          if (stack === undefined || target.children(child)?.length) continue
          target.node(child).labels = [...target.node(child).labels ?? [], { text: key, x: ((target.node(child).width ?? 0) - stack.along) / 2, y: side === 'right' ? (target.node(child).height ?? 0) + noteGap : -noteGap - stack.outward, width: stack.along, height: stack.outward }]
        }
        visit(child)
      }
    }
    visit(elkGraph)
    return elkGraph
  }
  const reach = new Map<string, number>()
  for (const [key, { outward }] of stacks) {
    const target = key.slice(key.indexOf('\u0000') + 1)
    reach.set(target, Math.max(reach.get(target) ?? 0, outward))
  }
  const visit = (node: Node): void => {
    for (const child of target.children(node) ?? []) {
      const extent = reach.get(target.node(child).id)
      if (extent !== undefined) {
        const spacing = String(extent + noteGap * 2)
        ;target.node(child).individualSpacings = { 'elk.spacing.nodeNode': spacing, 'elk.spacing.edgeNode': spacing }
      }
      visit(child)
    }
  }
  visit(elkGraph)
  return elkGraph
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
  runPipeline(ctx, LAYOUT_PIPELINE, { measureMetrics: (c, metrics) => measureLayoutPass(c, metrics, crossings) })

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

/** Authored break hints can prepare to no display text. Preserve the caller's
 * graph while omitting such captions before either producer reserves ranks,
 * anchors and painted pills for them. Empty metrics alone are not evidence:
 * a custom font may legitimately measure visible text at zero advance. */
function graphWithDisplayCaptions(graph: MermaidGraph, style: ResolvedRenderStyle): MermaidGraph {
  let display = graph
  for (const [index, edge] of graph.edges.entries()) {
    if (!edge.label || !/[\u00ad\u200b]/.test(edge.label)) continue
    const block = graphTextBlock(resolveLabelContent(edge.label, edge.labelContent), style, 'edge')
    if (block.lineBlocks.some(line => line.runs.some(run => run.text.length > 0))) continue
    if (display === graph) display = { ...graph, edges: [...graph.edges] }
    display.edges[index] = { ...edge, label: '' }
  }
  return display
}

/** The source pre-sizing text projection, shared without a positioned graph. */
export function prepareGraphLayoutText(graph: MermaidGraph, style: ResolvedRenderStyle): MermaidGraph {
  return graphWithDisplayCaptions(graphWithNodeFontText(graph, style), style)
}

/** The source's pre-text route-curve projection, shared with cold direct
 * production. Keep the original graph when there are no declared curves. */
export function graphWithLayoutLinkCurves(graph: MermaidGraph): MermaidGraph {
  return graph.linkCurves?.size ? {
    ...graph,
    edges: graph.edges.map((edge, index) => ({ ...edge, curve: edge.curve ?? graph.linkCurves!.get(index) ?? graph.linkCurves!.get('default') })),
  } : graph
}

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
  return finishPositionedGraph(withRouteMarkerCache(() => optimization ? optimization.withLayoutOptimizationBudget(graph, options.graphLayout, () => layoutGraphWithBudget(graph, options)) : layoutGraphWithBudget(graph, options)), graphFinalSnapshotOperations)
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
  readonly routing: Readonly<{ style: ResolvedRenderStyle; mergeEdges: boolean; layoutPadding: number; stateNoteMargin: number; stateOutlines: boolean; linkRankFallback?: LinkRankFallback }>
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

/** Exact source routing setup, independent of a diagnostic observer. */
export function graphPlacementRoutingSetup(opts: Pick<ElkConversionOptions, 'padding' | 'stateVisual'>, style: ResolvedRenderStyle, kind: 'kernel' | 'single-node', mergeEdges: boolean, linkRankFallback: LinkRankFallback | undefined): GraphPlacementInputObservation['routing'] {
  return Object.freeze({ style: Object.freeze({ ...style }), mergeEdges, layoutPadding: opts.padding, stateNoteMargin: kind === 'single-node' ? 18 : opts.stateVisual?.noteMargin ?? 18, stateOutlines: kind !== 'single-node' && Boolean(opts.stateVisual), linkRankFallback })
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

/** Exact source placement retry options; route/canvas failures are outside
 * this ladder. Each invocation owns fresh option records. */
export function graphPlacementDegradations(options: Pick<LayoutEngineOptions, 'layoutCost'>): Array<Record<string, string>> {
  const ladder: Array<Record<string, string>> = [
    {},
    { 'elk.layered.feedbackEdges': 'false' },
    { 'elk.layered.feedbackEdges': 'false', 'elk.layered.compaction.postCompaction.strategy': 'NONE' },
    {
      'elk.layered.feedbackEdges': 'false',
      'elk.layered.compaction.postCompaction.strategy': 'NONE',
      'elk.layered.crossingMinimization.forceNodeModelOrder': 'false',
      'elk.layered.highDegreeNodes.treatment': 'false',
    },
  ]
  // A graph above the layout cost thresholds keeps the plainest fallback only.
  return options.layoutCost ? [ladder[0]!, ladder[ladder.length - 1]!].slice(0, options.layoutCost.maxElkAttemptsPerCandidate) : ladder
}

export interface GraphCandidateRecipe {
  readonly strategy: string
  /** Required deferred materialization preserves the source's option-spread
   * reads only when a candidate really runs, including the final fallback. */
  options(): LayoutEngineOptions
  readonly qualityAlternative?: boolean
}

/** The original bounded strategy array policy. `layoutCost` is the actual
 * outer source decision, distinct from a caller's option-field spelling.
 * Balanced order exploration and junction production remain with their owners. */
export function graphCandidatePolicy(graph: MermaidGraph, options: LayoutEngineOptions, style: ResolvedRenderStyle, layoutCost?: LayoutCostReceipt) {
  const compareRoutes = options.compareRoutePreferences !== false
  const distinctHierarchy = graph.subgraphs.length > 0 && !usesSeparateHierarchy(graph, options)
  const recipes: GraphCandidateRecipe[] = [{ strategy: 'default', options: () => options }]
  if (!options.separateHierarchy) recipes.push({ strategy: 'separate-hierarchy', options: () => ({ ...options, separateHierarchy: true }), qualityAlternative: compareRoutes && distinctHierarchy })
  if (!options.disableCorankFanIn && !layoutEnvFlag('APL_NO_CORANK_FANIN')) recipes.push({ strategy: 'without-corank', options: () => ({ ...options, disableCorankFanIn: true }), qualityAlternative: compareRoutes && corankFanInBalancingLabels(graph, style).size > 0 })
  // Source reuse is decided before cost truncation. The cost branch itself
  // suppresses reuse, just as in the original caller.
  const reuse: LayerReuse | undefined = !layoutCost && (graph.subgraphs.length || options.graphLayout?.quality === 'balanced' || recipes.some(recipe => recipe.qualityAlternative)) ? { ranks: new Map(), slots: new Map() } : undefined
  const allowUncertified = options.layoutSafety !== 'strict'
  if (layoutCost) recipes.length = Math.min(recipes.length, layoutCost.maxCandidates)
  const last = recipes.at(-1)!, materialize = last.options
  last.options = () => ({ ...materialize(), linkRankFallback: 'unmoved' })
  return { recipes, reuse, allowUncertified }
}

function layoutUntitledGraph(graph: MermaidGraph, options: LayoutEngineOptions): PositionedGraph {
  if (!options.graphLayout) return layoutElkGraph(graph, options)
  return runElkGraphBackend(options, () => layoutElkGraph(graph, options), (positioned, decision) => { positioned.layoutDecision = decision })
}

/** The original authored-cost/contraction decision precedes candidate policy.
 * The working graph is topology only; expansion occurs after its own canvas. */
export function graphCandidateProduction(graph: MermaidGraph, requestOptions: LayoutEngineOptions) {
  // Decided from the graph alone, before any ELK work. Above a threshold,
  // complete-bipartite blocks are laid out through hidden junctions and each
  // candidate is expanded back onto the authored edges before certification.
  // Short-edge hints name authored edges, so they keep the authored graph.
  const authoredCost = layoutCostReceipt(graph)
  const contraction = authoredCost && !requestOptions.layoutHints?.shortEdges?.length ? contractBipartiteBlocks(graph) : undefined
  const layoutCost = contraction ? contractedLayoutCostReceipt(authoredCost!, contraction.graph) : authoredCost
  const options = !layoutCost ? requestOptions : contraction ? {
    ...requestOptions, layoutCost,
    nodeSizes: new Map([...requestOptions.nodeSizes ?? [], ...contraction.blocks.map(block => [block.junction, JUNCTION_SIZE] as const)]),
  } : { ...requestOptions, layoutCost }
  return { contraction, layoutCost, options }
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
  const { recipes, reuse, allowUncertified } = graphCandidatePolicy(graph, options, style, layoutCost)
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
  if (purpose === 'placement') return certifyLayoutPlacementCandidates(graph, style, candidates, undefined, allowUncertified)
  const selected = withLayoutCost(certifyLayoutCandidates(graph, style, candidates, undefined, allowUncertified), layoutCost)
  return improveGraphCandidateOrder(graph, options, selected, {
    receipt: value => value.certification, produce: produceCandidate, preferNext: preferReadableTitles,
    certify: candidate => certifyCandidate(graph, style, candidate),
    nonRegressing: (first, other, optimization) => optimization.nonRegressingAlternative(first, other),
    retain: selection => withLayoutCost(retainSelection(graph, selection), layoutCost),
  })
}

export interface OptionalGraphOrderRead<Value> {
  receipt(value: Value): LayoutCertificationReceipt | undefined
  produce(options: LayoutEngineOptions): Value
  preferNext(value: Value): boolean
  certify(candidate: LayoutCertificationCandidate<Value>): LayoutCandidateResult<Value>
  nonRegressing(first: Value, other: Value, optimization: NonNullable<ReturnType<typeof layoutOptimization>>): boolean
  retain(selection: CertifiedSelection<Value>): Value
}

/** The maintained optional order continuation. Mandatory selection and the
 * caller's live optimization scope remain its actual source prerequisites. */
export function improveGraphCandidateOrder<Value>(graph: MermaidGraph, options: LayoutEngineOptions, selected: Value, read: OptionalGraphOrderRead<Value>): Value {
  // Report safety may return a drawable graph no candidate certified; it has no
  // preference score for the optional balanced search to improve on.
  const certification = read.receipt(selected)
  if (!certification) return selected
  const before = certification.preference.selectedScore
  const optimization = layoutOptimization()
  if (options.graphLayout?.quality === 'balanced' && optimization?.layoutOptimizationEnabled('elk-order') && optimization.canExploreLayout()
    && (before.edgeCrossings > 0 || before.labelConflicts > 0) && withinLayoutPreferenceBudget(graph)
    && !options.preserveSubgraphChildOrder && !options.layoutHints?.adjacent?.length && !hasParallelPair(graph.edges)) {
    const result = read.certify({ strategy: 'prefer-model-order',
      produce: () => optimization.optionalLayout(() => read.produce({ ...options, preferModelOrder: true })) ?? selected,
      preferNext: read.preferNext,
    })
    if (result.certified && read.nonRegressing(selected, result.certified.positioned, optimization)) {
      optimization.selectedLayoutOptimization('prefer-model-order')
      return read.retain({ selected: result.certified, reason: 'non-regressing',
        attempts: certification.attempts + 1,
        compared: [...certification.preference.compared, { strategy: result.certified.strategy, score: result.certified.score }],
      })
    }
  }
  return selected
}

export function withLayoutCost<Value extends { layoutCost?: LayoutCostReceipt }>(positioned: Value, receipt: LayoutCostReceipt | undefined): Value {
  if (receipt) positioned.layoutCost = receipt
  return positioned
}

function groupsNarrowerThanTitles(groups: readonly PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle): boolean {
  return groupsNarrowerThanTitlesBy(groups, graph, style, { id: group => group.id, width: group => group.width, children: group => group.children })
}

/** Actual title-readability preference over genuine group handles. Source
 * title preparation, lookup/short-circuit order and half-pixel guard stay here. */
export function groupsNarrowerThanTitlesBy<Group>(groups: readonly Group[], graph: MermaidGraph, style: ResolvedRenderStyle, read: { id(group: Group): string; width(group: Group): number; children(group: Group): readonly Group[] }): boolean {
  return groups.some(group => {
    const subgraph = findSubgraph(graph.subgraphs, read.id(group))
    return (subgraph !== undefined && read.width(group) + 0.5 < groupTitleWidth(subgraph, style, graphGroupTitleBlocks(graph, style).get(subgraph.id)))
      || groupsNarrowerThanTitlesBy(read.children(group), graph, style, read)
  })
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
