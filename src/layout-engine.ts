import { stateNoteConnector } from './state-note-connector.ts'
import { estimateNodeSize, graphGroupTitleBlocks, groupHeaderHeight, groupTitleWidth, graphWithNodeFontText, retainGraphText } from './layout/graph-measurement.ts'
export { estimateNodeSize, retainGraphText } from './layout/graph-measurement.ts'
import { translateRoute } from './layout/route-values.ts'
import { graphTextBlock } from './graph-text.ts'
import { contractBipartiteBlocks, expandJunctionLayout, JUNCTION_SIZE } from './layout/junction-contraction.ts'
import { measureLabelConflicts } from './layout/label-conflicts.ts'
import { contractedLayoutCostReceipt, type LayoutCostReceipt, layoutCostReceipt } from './layout/layout-cost.ts'
import { applyLayoutHints } from './layout/layout-hints.ts'
import { layoutOptimization } from './layout/optimization-context.ts'
import { createLayoutRouteEdges, withRouteMarkerCache } from './layout/route-marker-clearance.ts'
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
import { elkLayoutSync } from './elk-instance.ts'
import { graphEdgeMarkerPaintRegions } from './graph-connectors.ts'
import { DeferredDependencyError, directionToElk, runElkGraphBackend } from './layout/backend.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite } from './layout/bundle-routes.ts'
import { certifyCandidate, certifyLayoutPlacementCandidates, certifyLayoutCandidates, type LayoutCertificationCandidate, LayoutCertificationError, positionedGeometryFindings, retainSelection, withinLayoutPreferenceBudget } from './layout/certification.ts'
import type { MarginInfo } from './layout/geometry.ts'
import { calculatePathMidpoint, DEFAULTS, findSubgraph, flattenGroupBounds, layoutEnvFlag, layoutFlow, nodeCrossCenter, nodeCrossSize, nodeCrossStart, nodeMainCenter, nodeMainSize, nodeMainStart, pointAtPathDistance, polylineLength, positionedNodeCenter, boxesWithinGap } from './layout/geometry.ts'
import type { LayoutPass, PassContextBase, PassMetrics, RubricMetric } from './layout/pass.ts'
import { runPipeline } from './layout/pass.ts'
import { finishPositionedGraph, ownedLabelContent } from './layout/positioned-values.ts'
import type { ElkHierarchySegment } from './layout/passes/elk-edges.ts'
import { terminalHookLength } from './layout/route-geometry.ts'
import { mergeUncertifiedLayout, type LayoutCertificationViolation } from './layout/uncertified-layout.ts'
import { assessLayout, countEdgeCrossings, countOpposingRouteOverlaps, countParallelRouteOverlaps, hardViolations, measureRubricMetrics, onShapeOutline } from './layout-rubric.ts'
import { measureRenderStage } from './render-stages.ts'
import { resolvedSubgraphDirections, subgraphsLiningUpMembers } from './flowchart/subgraph-direction.ts'
import type { LabelMetricsStyle } from './route-contracts.ts'
import { applyRouteContracts, classifyRoutes, closeRouteContracts, diamondFacetPorts, labelRectangle, PORT_EXACT, repairLabelsOnSharedTrunks, repairMarkerTerminals, seatClippedGraphCaptions, settleGraphEdgeLabels, shapePorts, simplifyPolyline, trimBoundaryEndpointRuns } from './route-contracts.ts'
import type { InternalStyleFace } from './scene/style-registry.ts'
import { clipEdgeToShape } from './shape-clipping.ts'
import { anticipateCrossingCounts } from './shared/edge-crossings.ts'
import { formatSvgNumber } from './shared/svg-number.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from './shared/rectangle.ts'
import type { ResolvedStateVisualConfig, StateRenderOptions } from './state/config.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import { ARROW_HEAD, diagramTitleBand, FLOWCHART_DOTTED_DASH, positionDiagramTitle, resolveRenderStyle, titleOnlyCanvas } from './styles.ts'
import { generatedIds } from './shared/generated-identity.ts'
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
 * add each source-before-target constraint unless it would create a cycle, then
 * topologically sort with original order as the tie-breaker.
 */
function sourceAwareNodeOrder(nodeIds: string[], edges: Array<Pick<MermaidEdge, 'source' | 'target'>>): string[] {
  const ids = new Set(nodeIds)
  const original = new Map(nodeIds.map((id, i) => [id, i]))
  const outgoing = new Map(nodeIds.map(id => [id, new Set<string>()]))
  const indegree = new Map(nodeIds.map(id => [id, 0]))

  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>()
    const stack = [from]
    while (stack.length > 0) {
      const id = stack.pop()!
      if (id === to) return true
      if (seen.has(id)) continue
      seen.add(id)
      for (const next of outgoing.get(id) ?? []) stack.push(next)
    }
    return false
  }

  for (const edge of edges) {
    if (edge.source === edge.target || !ids.has(edge.source) || !ids.has(edge.target)) continue
    const from = edge.source
    const to = edge.target
    const set = outgoing.get(from)!
    if (set.has(to)) continue
    if (reaches(to, from)) continue // feedback edge; preserve it as a back edge
    set.add(to)
    indegree.set(to, (indegree.get(to) ?? 0) + 1)
  }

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

/** Reserve the measured cross footprint before implicit ELK ports are placed.
 * The old zero-size ports could fit their centerlines while scaled endpoint
 * resources overlapped. Actual returned dimensions remain the render authority;
 * this sizing proposal is not a replacement for final paint admission. */
function elkMarkerPortExtents(graph: MermaidGraph, style: ResolvedRenderStyle): ReadonlyMap<string, MarkerPortDemand> {
  const incoming = new Map<string, { count: number; span: number; known: boolean }>()
  for (let index = 0; index < graph.edges.length; index++) {
    const edge = graph.edges[index]!, node = graph.nodes.get(edge.target)
    if (!node || node.shape !== 'rectangle' || node.semanticShape || edge.style === 'invisible' || edge.source === edge.target) continue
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
): ElkGraphNode {
  const { hook, corridor } = graphTerminalDemands(style, graph)
  // Projected families replace these temporary graph connectors with their
  // own measured glyphs/routes; their placement contracts retain their sizes.
  opts = { ...opts, layerSpacing: Math.max(opts.layerSpacing ?? DEFAULTS.layerSpacing, corridor), markerPortExtents: opts.preserveSubgraphChildOrder || opts.stateVisual ? undefined : elkMarkerPortExtents(graph, style) }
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
  const elkGraph: ElkGraphNode = {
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
    children: [],
    edges: [],
  }

  // Projected families such as architecture may rely on parser child order
  // inside compounds for stable boundary routing; root-level group-vs-node
  // siblings still use source-before-target constraints.
  const useSourceAwareChildOrder = !opts.preserveSubgraphChildOrder

  const topLevelSubgraphs = new Map(graph.subgraphs.map(sg => [sg.id, sg]))
  const directions = resolvedSubgraphDirections(graph), linedUp = subgraphsLiningUpMembers(graph)
  const rootOrder = rootChildOrder(graph, subgraphNodeIds, subgraphIds, nodeToRootSubgraph, Boolean(opts.preserveSubgraphChildOrder))
  for (const id of rootOrder) {
    const sg = topLevelSubgraphs.get(id)
    if (sg) {
      elkGraph.children!.push(subgraphToElk(sg, graph, opts, style, hook, edgesBySubgraph, subgraphPorts, crossEdgesByHost, routePortHints, useSourceAwareChildOrder, balancingLabels, separateHierarchy, directions, linedUp))
      continue
    }
    const node = graph.nodes.get(id)
    if (node && !subgraphNodeIds.has(id) && !subgraphIds.has(id)) {
      elkGraph.children!.push(nodeToElkLeaf(id, node, style, routePortHints, graph.direction, opts.stateVisual, opts.nodeSizes?.get(id), opts.markerPortExtents?.get(id)))
    }
  }

  // Add root-level edges
  for (const { index, edge } of edgesBySubgraph.get(null)!) {
    const elkEdge = centeredElkEdge(index, edge,
      routePortHints.byEndpoint.get(endpointKey(index, 'source'))?.portId ?? edge.source,
      routePortHints.byEndpoint.get(endpointKey(index, 'target'))?.portId ?? edge.target,
      style, balancingLabels)
    elkGraph.edges!.push(elkEdge)
  }

  // Add root-hosted cross-hierarchy edges (using ports when SEPARATE, direct when INCLUDE_CHILDREN)
  for (const edge of crossEdgesByHost.get(null) ?? []) {
    elkGraph.edges!.push(edge)
  }

  if (useSourceAwareChildOrder && !opts.layoutHints && !opts.stateVisual && withinLayoutPreferenceBudget(graph)) orderCompleteGroupPaths(elkGraph, graph)
  applyLayoutHints(elkGraph, graph, opts.layoutHints)
  if (separateHierarchy && subgraphPorts.size > 0) preserveHierarchyPortConstraints(elkGraph, subgraphPorts)
  return elkGraph
}

/** Independent paths through the same flat groups share one row order. Local
 * source ordering cannot see these cross-scope relationships. Only the private
 * ELK children are reordered, after every path and scope has been checked. */
function orderCompleteGroupPaths(root: ElkNode, graph: MermaidGraph): void {
  const groups = graph.subgraphs, count = graph.nodes.size
  if ((graph.direction !== 'LR' && graph.direction !== 'RL') || groups.length < 2
    || count !== groups.length * (count - graph.edges.length)
    || groups.some(group => group.children.length > 0 || group.nodeIds.length === 0 || group.direction !== undefined && group.direction !== graph.direction)) return
  const owners = new Map<string, string>(), scopes = new Map(root.children?.map(node => [node.id, node]))
  for (const group of groups) {
    if (scopes.get(group.id)?.children?.length !== group.nodeIds.length) return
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
    const scope = scopes.get(group.id)!, children = new Map(scope.children!.map(node => [node.id, node]))
    scope.children = order.get(group.id)!.map(id => children.get(id)!)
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
  const pitches = new Map<string, number>()
  const visit = (node: ElkNode): void => {
    for (const child of node.children ?? []) {
      const options = (child as { layoutOptions?: Record<string, string> }).layoutOptions ?? {}
      if (Object.entries(options).some(([key, value]) => key.startsWith('elk.portAlignment.') && value === 'CENTER')) {
        const spacing = Number((child as { individualSpacings?: Record<string, string> }).individualSpacings?.['elk.spacing.portPort'])
        pitches.set(child.id, Number.isFinite(spacing) ? spacing : ELK_PORT_SPACING)
      }
      visit(child)
    }
  }
  visit(elk)
  return pitches
}

/** The gap ELK leaves between neighbouring ports on one face: ELK's default
 * port spacing, which this engine does not override. */
export const ELK_PORT_SPACING = 10

function nodeToElkLeaf(id: string, node: MermaidNode, style: ResolvedRenderStyle, hints: RoutePortHints, direction: Direction = 'TB', stateVisual?: ResolvedStateVisualConfig, placementSize?: PlacementSize, markerPortDemand?: MarkerPortDemand): ElkGraphNode {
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
  const elkNode: ElkGraphNode = {
    id,
    width: horizontal ? size.width : crossSize,
    height: horizontal ? crossSize : size.height,
    labels: [{ text: node.label }],
  }
  // A family that sizes a curved node to hold its ports near the middle of
  // each face (centrePorts) has them centred there, ELK_PORT_SPACING apart,
  // instead of spread over the whole face.
  if (placementSize?.centrePorts) elkNode.layoutOptions = { ...(elkNode.layoutOptions ?? {}), 'elk.portConstraints': 'FIXED_SIDE', 'elk.portAlignment.default': 'CENTER' }
  // One that centres them on some faces only (centreFaces) leaves ELK to
  // choose each port's face and order, and centres the ports on those faces.
  if (placementSize?.centreFaces) elkNode.layoutOptions = { ...(elkNode.layoutOptions ?? {}), ...Object.fromEntries(placementSize.centreFaces.map(face => [`elk.portAlignment.${ELK_FACE[face]}`, 'CENTER'])) }
  if (placementSize?.portSpacing !== undefined && placementSize.portSpacing > ELK_PORT_SPACING) (elkNode as unknown as Record<string, unknown>).individualSpacings = { 'elk.spacing.portPort': String(placementSize.portSpacing) }
  const ports = hints.byNode.get(id)
  if (ports && ports.length > 0) {
    const constraint = ports.some(p => p.constraint === 'FIXED_ORDER') ? 'FIXED_ORDER' : 'FIXED_SIDE'
    elkNode.layoutOptions = { ...(elkNode.layoutOptions ?? {}), 'elk.portConstraints': constraint }
    ;(elkNode as unknown as Record<string, unknown>).ports = ports.map(p => ({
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
function preserveHierarchyPortConstraints(root: ElkNode, syntheticPorts: ReadonlyMap<string, readonly HierarchyPort[]>): void {
  const horizontal = (direction: string | undefined): boolean => direction === 'RIGHT' || direction === 'LEFT'
  const visit = (scope: ElkNode): void => {
    const scopeHorizontal = horizontal(scope.layoutOptions?.['elk.direction'])
    let needsPortConstraints = false
    for (const child of scope.children ?? []) {
      if (child.children === undefined) continue
      if (!needsPortConstraints && syntheticPorts.has(child.id)) {
        // An unspecified side follows the child's flow before child export;
        // a different parent axis therefore makes it a non-flow fixed port.
        needsPortConstraints = horizontal(child.layoutOptions?.['elk.direction']) !== scopeHorizontal
          || (child.ports ?? []).some(port => {
            const side = port.layoutOptions?.['elk.port.side']
            return scopeHorizontal ? side === 'NORTH' || side === 'SOUTH' : side === 'EAST' || side === 'WEST'
          })
      }
      visit(child)
    }
    if (needsPortConstraints && scope.layoutOptions?.['elk.layered.crossingMinimization.forceNodeModelOrder'] === 'true') {
      scope.layoutOptions['elk.layered.crossingMinimization.forceNodeModelOrder'] = 'false'
      // Adjacency hints may enable forcing in a nested scope. Its requested
      // child sequence remains an ELK preference while port constraints win.
      scope.layoutOptions['elk.layered.considerModelOrder.strategy'] ??= 'NODES_AND_EDGES'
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
function subgraphToElk(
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
): ElkGraphNode {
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
  // Members no link touches line up along the direction in source order
  // (subgraphsLiningUpMembers), not ELK's packing of separate components
  // into rows by aspect ratio: one layer across the perpendicular flow,
  // in model order.
  const linesUp = linedUp.has(sg.id)
  if (linesUp) {
    layoutOptions['elk.direction'] = effectiveDirection === 'LR' || effectiveDirection === 'RL' ? 'DOWN' : 'RIGHT'
    layoutOptions['elk.separateConnectedComponents'] = 'false'
    layoutOptions['elk.layered.crossingMinimization.forceNodeModelOrder'] = 'true'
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

  const elkNode: ElkGraphNode = {
    id: sg.id,
    layoutOptions,
    labels: sg.label ? [{ text: sg.label }] : undefined,
    children: [],
    edges: [],
    ...(sg.headerMinHeight !== undefined && sg.nodeIds.length === 0 && sg.children.length === 0 ? {
      width: Math.max(titleWidth, 2 * style.groupPaddingX),
      height: measuredHeaderHeight + 2 * style.groupPaddingY,
    } : {}),
  }

  // Add hierarchical ports for cross-hierarchy edges (when using SEPARATE)
  const ports = subgraphPorts.get(sg.id) ?? []
  if (ports.length > 0) {
    // Every hierarchical port continues inside its scope, even when the edge
    // traverses only one boundary. Keep that interior section off the title-
    // bearing north face. An authored group endpoint uses the group itself,
    // so its legitimate exterior north-face contact is unaffected.
    const avoidHeader = measuredHeaderHeight > 0
    const flow = layoutFlow(graph.direction)
    elkNode.ports = ports.map(port => {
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
    if (avoidHeader) elkNode.layoutOptions!['elk.portConstraints'] = 'FIXED_SIDE'
  }

  // Add direct child nodes and nested subgraphs. Flowchart-like graphs use
  // the same source-aware order as the root, over nodes and nested subgraphs
  // together: model-order cycle breaking reverses every link against it, so
  // a nested subgraph listed after the nodes would turn its forward links to
  // them around. Architecture keeps parser order (nodes, then subgraphs) for
  // stable group-boundary routing.
  const sourceAware = useSourceAwareOrder && !linesUp
  const childOrder = linesUp ? (effectiveDirection === 'RL' || effectiveDirection === 'BT' ? [...sg.nodeIds].reverse() : sg.nodeIds)
    : sourceAware ? scopeChildOrder(sg, graph) : sg.nodeIds
  const nested = new Map(sg.children.map(child => [child.id, child])), placed = new Set<MermaidSubgraph>()
  const addNested = (child: MermaidSubgraph) => {
    placed.add(child)
    elkNode.children!.push(subgraphToElk(child, graph, opts, style, hook, edgesBySubgraph, subgraphPorts, crossEdgesByHost, routePortHints, useSourceAwareOrder, balancingLabels, separateHierarchy, directions, linedUp))
  }
  for (const id of childOrder) {
    const node = sg.nodeIds.includes(id) ? graph.nodes.get(id) : undefined
    if (node) {
      elkNode.children!.push(nodeToElkLeaf(id, node, style, routePortHints, effectiveDirection, opts.stateVisual, opts.nodeSizes?.get(id), opts.markerPortExtents?.get(id)))
    } else if (sourceAware && nested.has(id)) addNested(nested.get(id)!)
  }

  // An empty group would collapse to a 0x0 frame. An unpainted placement
  // body (never a positioned node: it has no authored entry) reserves a
  // frame under the title band, at least as wide as the title.
  if (!sg.concurrencyRegion && sg.headerMinHeight === undefined && elkNode.children!.length === 0 && sg.children.length === 0) {
    const title = sg.label ? Math.ceil((sg.titleOffset ?? style.groupLabelPaddingX) + graphTextBlock(resolveLabelContent(sg.label, sg.labelContent), style, 'group').width + style.groupLabelPaddingX) : 0
    elkNode.children!.push({ id: `${EMPTY_GROUP_BODY_PREFIX}${sg.id}`, width: Math.max(title - 2 * style.groupPaddingX, EMPTY_GROUP_BODY.width), height: EMPTY_GROUP_BODY.height })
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
    elkNode.edges!.push(elkEdge)
  }

  // Each retained segment references direct children or this compound's own
  // boundary ports, without skipping an enclosing layout scope.
  for (const edge of crossEdgesByHost.get(sg.id) ?? []) {
    elkNode.edges!.push(edge)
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
  const seen = new Set<string>()
  for (const edge of edges) {
    if (edge.source === edge.target || (labeledOnly && !edge.label)) continue
    const pair = JSON.stringify([edge.source, edge.target])
    if (seen.has(pair)) return true
    seen.add(pair)
  }
  return false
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
    run: c => { alignLayerNodes(c.nodes, c.edges, c.graph.direction, c.groups) },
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
        // Remove zero-length shafts, but preserve every nonzero approach vector.
        edge.points = edge.points.filter((point, index, points) => index === 0 || point.x !== points[index - 1]!.x || point.y !== points[index - 1]!.y)
        const sourceNode = nodeMap.get(edge.source)
        const targetNode = nodeMap.get(edge.target)
        trimBoundaryEndpointRuns(edge, sourceNode, targetNode)
        if (sourceNode) edge.points = clipEdgeToShape(edge.points, sourceNode, true)
        if (targetNode) edge.points = clipEdgeToShape(edge.points, targetNode, false)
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
    run: c => { applySymmetricParallelEdgeLanes(c.nodes, c.edges, c.groups, c.graph, c.bundled, c.style) },
  },
  {
    id: 'applyParallelDuplicateLanes', doc: 'split exact duplicate edges into separated lanes',
    after: ['applySymmetricParallelEdgeLanes'], mutates: ['edges'],
    enabled: context => hasParallelPair(context.edges),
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
    id: 'applyRouteContracts', doc: 'classify -> simplify -> straighten (fixed-point) -> certify; FREEZES node geometry',
    after: ['applySymmetricFanoutEmissions', 'applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes', 'seatArrivalsOnSourceLanes'], mutates: ['edges'], freezesNodes: true,
    // An uncertified two-point route can still be diagonal or cross a node.
    // Hard/terminal repairs and fewer crossings may cost up to four bends
    // per removed defect. Mere preferred-port or symmetry changes may not.
    mayChangeMetrics: {
      straight: { worsenBy: 1, whenImproves: ['hard', 'crossings', 'endpointApproaches'], perImprovement: true },
      bends: { worsenBy: 4, whenImproves: ['hard', 'crossings', 'endpointApproaches'], perImprovement: true },
      portRate: { worsenBy: 1, whenImproves: ['hard', 'crossings', 'bends', 'endpointApproaches', 'opposingOverlaps'] },
    },
    run: c => { applyRouteContracts({ nodes: c.nodes, edges: c.edges, groups: c.groups, terminals: c.terminals }, c.graph, c.bundled, c.style, undefined) },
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
    enabled: c => Boolean(c.graph.stateNotes?.length) && !STATE_NOTE_ROOMS.has(c.graph),
    run: c => { c.notes = placeStateNotes(c.nodes, c.edges, c.groups, c.graph, c.style, c.layoutPadding, c.stateNoteMargin) },
  },
]

/** Measure the pass's current geometry. Bundle ownership justifies bends
 * immediately, rather than waiting for a later certificate to change a score. */
function measureLayoutPass(context: LayoutPassContext, requested: readonly RubricMetric[]): PassMetrics {
  const positioned = { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }
  return measureRubricMetrics(context.graph, positioned, requested, context.style, context.bundled)
}

// ============================================================================
// State-diagram note placement (plan §State 1)
// ============================================================================

const NOTE_CLEARANCE = 6
const NOTE_PADDING_X = 10
const NOTE_PADDING_Y = 8
/** Vertical step between the seats a note tries beside its state. */
const NOTE_SEAT_STEP = 4
const reservesStateNoteRoom = (graph: MermaidGraph): boolean =>
  !!graph.stateNotes?.length && (graph.direction === 'TB' || graph.direction === 'TD' || graph.direction === 'BT')
const stateNoteWidth = (spec: NonNullable<MermaidGraph['stateNotes']>[number], style: ResolvedRenderStyle): number =>
  graphTextBlock(resolveLabelContent(spec.text, spec.textContent), style, 'note').width + NOTE_PADDING_X * 2

/** The reserved room as boxes beside the placed states, for the passes that
 * slide nodes after ELK (alignPortLanes) to keep free. */
function stateNoteRoom(nodes: readonly PositionedNode[], groups: readonly PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle, noteGap: number): Rectangle[] {
  if (!reservesStateNoteRoom(graph)) return []
  const frames: PositionedGroup[] = []
  const flatten = (gs: readonly PositionedGroup[]): void => { for (const g of gs) { frames.push(g); flatten(g.children) } }
  flatten(groups)
  return graph.stateNotes!.flatMap(spec => {
    const anchor = nodes.find(n => n.id === spec.target) ?? frames.find(g => g.id === spec.target)
    if (!anchor) return []
    const width = stateNoteWidth(spec, style) + noteGap
    return [spec.side === 'left' ? rectangleFromSize(anchor.x - width, anchor.y, width, anchor.height) : rectangleFromSize(anchor.x + anchor.width, anchor.y, width, anchor.height)]
  })
}

/**
 * Room beside each noted state, reserved before ELK places the graph. In a
 * top-to-bottom (or bottom-to-top) diagram a note's side faces the state's
 * neighbours in its layer, and an inner fork branch can sit closer to its
 * sibling than a note is wide, with the edges into both closing the gap
 * above and below: no seat after layout would join the note to its state.
 * The noted state asks ELK for in-layer spacing of the note's width plus a
 * gap on each side (individual spacing applies to both sides). Left-to-right
 * layers run across the note's side, where placeStateNotes finds seats above
 * and below the state's row.
 */
function reserveStateNoteRoom(elkGraph: ElkGraphNode, graph: MermaidGraph, style: ResolvedRenderStyle, noteGap: number): ElkGraphNode {
  // A note's room (withStateNoteRooms) is asked to stay level with its
  // state, so the connector to it runs straight where it can.
  const roomIds = STATE_NOTE_ROOMS.get(graph)
  if (roomIds) {
    const rooms = new Set(roomIds.values())
    const links = new Set(graph.edges.flatMap((edge, index) => rooms.has(edge.source) || rooms.has(edge.target) ? [`e${index}`] : []))
    const visit = (node: ElkGraphNode): void => {
      for (const edge of (node.edges ?? []) as Array<{ id: string; layoutOptions?: Record<string, string> }>) if (links.has(edge.id)) edge.layoutOptions = { ...edge.layoutOptions, 'elk.layered.priority.straightness': '10' }
      for (const child of node.children ?? []) visit(child)
    }
    visit(elkGraph)
  }
  if (!reservesStateNoteRoom(graph)) return elkGraph
  const room = new Map<string, number>()
  for (const spec of graph.stateNotes!) room.set(spec.target, Math.max(room.get(spec.target) ?? 0, stateNoteWidth(spec, style) + noteGap * 2))
  const visit = (node: ElkGraphNode): void => {
    for (const child of node.children ?? []) {
      const width = room.get(child.id)
      if (width !== undefined) (child as ElkGraphNode & { individualSpacings?: Record<string, string> }).individualSpacings = { 'elk.spacing.nodeNode': String(width), 'elk.spacing.edgeNode': String(width) }
      visit(child)
    }
  }
  visit(elkGraph)
  return elkGraph
}

/**
 * The notes of a left-to-right (or right-to-left) layout that did not find a
 * seat beside their own state: beside another state (on that state's
 * declared side within the reach below and level with it, where the note
 * reads as that state's), or with the note or its connector over a
 * transition ("hard"), or farther than the note gap plus
 * UNSEATED_NOTE_SLACK from it ("far", with the distance past that reach). A
 * layer's facing side is the transitions' channel and the next layer, which
 * no in-layer spacing reserves; such notes get room of their own
 * (withStateNoteRooms).
 */
type UnseatedNotes = Set<string> & { hard: number; far: number; excess: number }
/** Fewer hard failures, then fewer far notes, then less distance past the reach. */
const fewerUnseated = (a: UnseatedNotes, b: UnseatedNotes): boolean => a.hard !== b.hard ? a.hard < b.hard : a.far !== b.far ? a.far < b.far : a.excess < b.excess - 0.5
function unseatedStateNotes(positioned: PositionedGraph, graph: MermaidGraph, options: LayoutEngineOptions): UnseatedNotes {
  const unseated = Object.assign(new Set<string>(), { hard: 0, far: 0, excess: 0 })
  if (!positioned.notes?.length || (graph.direction !== 'LR' && graph.direction !== 'RL')) return unseated
  const frames: PositionedGroup[] = []
  const flatten = (gs: readonly PositionedGroup[]): void => { for (const g of gs) { frames.push(g); flatten(g.children) } }
  flatten(positioned.groups)
  const reach = ((options as StateRenderOptions).stateVisual?.noteMargin ?? 18) + UNSEATED_NOTE_SLACK
  for (const note of positioned.notes) {
    const anchor = positioned.nodes.find(n => n.id === note.target) ?? frames.find(g => g.id === note.target)
    if (!anchor) continue
    const others = [...positioned.nodes, ...frames].filter(other => other.id !== note.target && !boxWithin(other, anchor))
    const { distance, beside } = stateNoteReading(note, anchor, others, reach)
    const besideOther = beside !== undefined
    // The note box, or its connector (within a pixel), meets a transition.
    const connector = stateNoteConnector(note, anchor)
    const meets = (box: { x: number; y: number; width: number; height: number }, pad: number): boolean => positioned.edges.some(edge => edge.style !== 'invisible' && edge.points.some((b, i) => {
      const a = edge.points[i - 1]
      return a !== undefined && Math.min(a.x, b.x) < box.x + box.width + pad && Math.max(a.x, b.x) > box.x - pad && Math.min(a.y, b.y) < box.y + box.height + pad && Math.max(a.y, b.y) > box.y - pad
    }))
    const crossed = connector.some((b, i) => {
      const a = connector[i - 1]
      return a !== undefined && meets({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }, 1)
    })
    if (besideOther || meets(note, 0) || crossed) { unseated.add(note.id); unseated.hard++ }
    else if (distance > reach) { unseated.add(note.id); unseated.far++; unseated.excess += distance - reach }
  }
  return unseated
}

/** How much farther than the note gap a seated note may sit from its state. */
const UNSEATED_NOTE_SLACK = 22

type Box = { id: string; x: number; y: number; width: number; height: number }
const boxWithin = (inner: Omit<Box, 'id'>, outer: Omit<Box, 'id'>): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height
const boxDistance = (a: Omit<Box, 'id'>, b: Omit<Box, 'id'>): number =>
  Math.hypot(Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)), Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)))

/**
 * How a placed note reads among `others` (states and frames other than its
 * own state): its distance from its own state's box; whether it sits level
 * with and within `reach` of its own state's side facing the note's declared
 * side (`besideOwn`); the first of `others` it sits so beside (`beside`:
 * the note can read as that state's); and the first that lies nearer the
 * note than its own state (`nearer`).
 */
function stateNoteReading(note: PositionedStateNote, anchor: Omit<Box, 'id'>, others: readonly Box[], reach: number): { distance: number; besideOwn: boolean; beside?: Box; nearer?: Box } {
  const distance = boxDistance(note, anchor)
  const besideSide = (other: Omit<Box, 'id'>): boolean => {
    const facing = note.side === 'right' ? note.x - (other.x + other.width) : other.x - (note.x + note.width)
    return facing >= 0 && facing <= reach && note.y < other.y + other.height && other.y < note.y + note.height
  }
  const beside = others.find(besideSide)
  const nearer = others.find(other => boxDistance(note, other) < distance)
  return { distance, besideOwn: besideSide(anchor), ...(beside ? { beside } : {}), ...(nearer ? { nearer } : {}) }
}

/**
 * The notes of a finished layout that read as no seat beside their own
 * state, as certification violations (`stateNoteSeat`): a note level with
 * and within the note gap plus UNSEATED_NOTE_SLACK of another state's or
 * frame's facing side but not of its own state's, or farther than that from
 * its own state with another state or frame nearer to it. The frames that
 * enclose the note's state are not other states: a note beside its
 * composite's frame is still beside its own context. A tall note level with
 * its own state and also with a neighbour reads as its own state's, so it is
 * not named here (placement still prefers a seat level with no neighbour,
 * unseatedStateNotes). Placement (placeStateNotes, with the room
 * layoutCandidate reserves) avoids these within a bounded budget; this names
 * each note it could not seat, with the state it reads as belonging to.
 */
function stateNoteSeatViolations(positioned: PositionedGraph, noteGap: number): LayoutCertificationViolation[] {
  if (!positioned.notes?.length) return []
  const frames: PositionedGroup[] = []
  const flatten = (gs: readonly PositionedGroup[]): void => { for (const g of gs) { frames.push(g); flatten(g.children) } }
  flatten(positioned.groups)
  const reach = noteGap + UNSEATED_NOTE_SLACK
  return positioned.notes.flatMap(note => {
    const anchor = positioned.nodes.find(n => n.id === note.target) ?? frames.find(g => g.id === note.target)
    if (!anchor) return []
    const others = [...positioned.nodes, ...frames].filter(other => other.id !== note.target && !boxWithin(other, anchor) && !boxWithin(anchor, other))
    const { distance, besideOwn, beside, nearer } = stateNoteReading(note, anchor, others, reach)
    if (beside && !besideOwn) return [{ kind: 'stateNoteSeat', targets: [note.id, note.target, beside.id], detail: `note ${note.id} of ${note.target} sits beside ${beside.id}` }]
    if (distance > reach && nearer) return [{ kind: 'stateNoteSeat', targets: [note.id, note.target, nearer.id], detail: `note ${note.id} sits ${Math.round(distance)}px from its state ${note.target}, nearer ${nearer.id}` }]
    return []
  })
}

/** The placeholder state each note's room is held by, per layout graph. */
const STATE_NOTE_ROOMS = new WeakMap<MermaidGraph, ReadonlyMap<string, string>>()

/**
 * Where a note's room is held. Its side faces the next or previous layer,
 * where the transitions between the layers run, so no in-layer spacing can
 * hold it; a placeholder state the layout places holds it instead.
 * - `trailing`: in the neighbouring layer on the note's side, last in that
 *   layer's order (ELK keeps model order within a layer).
 * - `level`: in the neighbouring layer, ordered right after the noted state
 *   in model order, so the layout keeps it level with the state where it can.
 * - `between`: in a layer of its own between the state and the neighbours
 *   on the note's side (the placeholder is held before them), so the
 *   transitions of sibling states into a shared neighbour pass beside the
 *   room instead of across the seat beside the state.
 */
type StateNoteRoomKind = 'trailing' | 'level' | 'between'
/** The room kinds tried, in order, for notes left unseated without room. */
const STATE_NOTE_ROOM_KINDS: readonly StateNoteRoomKind[] = ['trailing', 'between', 'level']

/**
 * Room for each listed note (unseatedStateNotes: notes of a left-to-right or
 * right-to-left diagram that found no seat without it), reserved as a
 * placeholder state of `kind` (StateNoteRoomKind). The notes on one side of
 * one state share one placeholder, as tall as their stack. It is joined to
 * the noted state by an invisible transition in the declared direction and
 * shares the state's frame, so a nested state's note sits inside the
 * composite with its state, and every later pass keeps nodes and routes off
 * it as off any state. placeStateNotes seats the notes no farther out than
 * their room and finishGraphGeometry removes the placeholders, so they reach
 * no output.
 */
function withStateNoteRooms(graph: MermaidGraph, style: ResolvedRenderStyle, noteIds: ReadonlySet<string>, kind: StateNoteRoomKind): { graph: MermaidGraph; sizes: Map<string, { width: number; height: number }> } | undefined {
  const specs = (graph.stateNotes ?? []).filter(spec => noteIds.has(spec.id))
  if (specs.length === 0) return undefined
  const nested = new Set<string>()
  const visit = (groups: readonly MermaidSubgraph[]): void => { for (const group of groups) { for (const id of group.nodeIds) nested.add(id); for (const child of group.children) nested.add(child.id); visit(group.children) } }
  visit(graph.subgraphs)
  const tops = new Set(graph.subgraphs.map(group => group.id))
  const allocate = generatedIds([...graph.nodes.keys(), ...graph.edges.flatMap(edge => edge.id ? [edge.id] : []), ...nested, ...tops, ...specs.map(spec => spec.id)])
  const placeholders = new Map<string, { node: MermaidNode; after: string }>()
  const edges = [...graph.edges], rooms = new Map<string, string>(), sizes = new Map<string, { width: number; height: number }>()
  // The notes on one side of one state share a room, stacked.
  const groupsBySide = new Map<string, typeof specs>()
  for (const spec of graph.stateNotes ?? []) if (specs.some(s => s.target === spec.target && s.side === spec.side)) {
    const key = `${spec.side}\u0000${spec.target}`
    groupsBySide.set(key, [...groupsBySide.get(key) ?? [], spec])
  }
  for (const group of groupsBySide.values()) {
    const first = group[0]!
    const id = allocate(`${first.id}:room`, ['state-note-room', first.id])
    const blocks = group.map(spec => graphTextBlock(resolveLabelContent(spec.text, spec.textContent), style, 'note'))
    placeholders.set(id, { node: { id, label: '', shape: 'state-note' }, after: first.target })
    sizes.set(id, { width: Math.max(...blocks.map(text => text.width)) + NOTE_PADDING_X * 2, height: blocks.reduce((sum, text) => sum + text.height + NOTE_PADDING_Y * 2, 0) + NOTE_CLEARANCE * 2 * (blocks.length - 1) })
    // Later layers lie right of a left-to-right row and left of a right-to-left one.
    const after = (first.side === 'right') === (graph.direction === 'LR')
    edges.push({ id: allocate(`${first.id}:room-link`, ['state-note-room-link', first.id]), source: after ? first.target : id, target: after ? id : first.target, style: 'invisible', hasArrowStart: false, hasArrowEnd: false })
    if (kind === 'between') {
      const neighbours = new Set(graph.edges.flatMap(edge => after ? (edge.source === first.target && edge.target !== first.target ? [edge.target] : []) : (edge.target === first.target && edge.source !== first.target ? [edge.source] : [])))
      for (const other of neighbours) edges.push({ id: allocate(`${first.id}:room-hold`, ['state-note-room-hold', first.id, other]), source: after ? id : other, target: after ? other : id, style: 'invisible', hasArrowStart: false, hasArrowEnd: false })
    }
    for (const spec of group) rooms.set(spec.id, id)
  }
  const nodes = new Map<string, MermaidNode>()
  for (const [id, node] of graph.nodes) {
    nodes.set(id, node)
    if (kind !== 'trailing') for (const [roomId, room] of placeholders) if (room.after === id) nodes.set(roomId, room.node)
  }
  for (const [roomId, room] of placeholders) if (!nodes.has(roomId)) nodes.set(roomId, room.node)
  // A room shares its state's frame, so a nested state's note sits in it.
  const homed = (groups: readonly MermaidSubgraph[]): MermaidSubgraph[] => groups.map(group => {
    const extra = [...placeholders].flatMap(([roomId, room]) => group.nodeIds.includes(room.after) || group.children.some(child => child.id === room.after) ? [roomId] : [])
    return { ...group, nodeIds: extra.length === 0 ? group.nodeIds : [...group.nodeIds, ...extra], children: homed(group.children) }
  })
  const roomed = { ...graph, nodes, edges, subgraphs: homed(graph.subgraphs) }
  STATE_NOTE_ROOMS.set(roomed, rooms)
  return { graph: roomed, sizes }
}

/** Drop the note placeholders (withStateNoteRooms) and their links from a
 * finished layout. */
function removeStateNoteRooms(graph: MermaidGraph, nodes: PositionedNode[], edges: PositionedEdge[]): PositionedNode[] | undefined {
  const rooms = STATE_NOTE_ROOMS.get(graph)
  if (!rooms) return undefined
  const ids = new Set(rooms.values()), removed: PositionedNode[] = []
  for (let i = nodes.length - 1; i >= 0; i--) if (ids.has(nodes[i]!.id)) removed.unshift(...nodes.splice(i, 1))
  const links = new Set<string>()
  for (let i = edges.length - 1; i >= 0; i--) if (ids.has(edges[i]!.source) || ids.has(edges[i]!.target)) {
    const link = edges.splice(i, 1)[0]!
    links.add(`${link.source}->${link.target}`)
    if (link.id) links.add(link.id)
  }
  // A route that bent around a room bent around the note that sits in it.
  const noteOf = new Map([...rooms].map(([note, room]) => [room, note] as const).reverse())
  for (const edge of edges) {
    const certificate = edge.routeCertificate
    if (!certificate?.directLaneBlockedBy?.some(blocker => ids.has(blocker.id) || links.has(blocker.id))) continue
    const blockers = certificate.directLaneBlockedBy.flatMap(blocker => links.has(blocker.id) ? [] : ids.has(blocker.id) ? [{ ...blocker, id: noteOf.get(blocker.id)! }] : [blocker])
    edge.routeCertificate = { ...certificate, directLaneBlockedBy: blockers.length > 0 ? blockers : undefined }
  }
  return removed
}

/** Height of the horizontal bands bandIndex sorts boxes into. */
const NOTE_OBSTACLE_BAND = 64
/** A box or query spanning this many bands is tested against everything. */
const NOTE_OBSTACLE_BANDS_PER_QUERY = 8

/** The bands a box or query from `top` to `bottom` spans, as one key, or
 * NaN when it spans too many to index (or is not finite). */
function noteObstacleBandKey(top: number, bottom: number): number {
  const first = Math.floor(Math.min(top, bottom) / NOTE_OBSTACLE_BAND), last = Math.floor(Math.max(top, bottom) / NOTE_OBSTACLE_BAND)
  return Number.isFinite(first) && Number.isFinite(last) && last - first < NOTE_OBSTACLE_BANDS_PER_QUERY ? first * NOTE_OBSTACLE_BANDS_PER_QUERY + last - first : NaN
}

/** Boxes in the order a box pushed rightward (by left edge) or leftward (by
 * right edge, descending) meets them, ties in list order, with the farthest
 * extent in that direction among each prefix of that order (`reach`) and
 * each box's place in its list (`index`). */
type OutwardOrder = { order: readonly Rectangle[]; index: Int32Array; reach: Float64Array }

/**
 * The boxes that may meet a horizontal band, each once, in outward order
 * (OutwardOrder): every box meeting the band is among them, and callers
 * test each one exactly. Seating a note tests many heights against every
 * obstacle; this keeps each test to the obstacles near that height. A query
 * spanning too many bands reads every box.
 */
function bandIndex(boxes: readonly Rectangle[]): (top: number, bottom: number, right: boolean) => OutwardOrder {
  // Sorted into bands at the first query that reads a few.
  let banded: { bands: Map<number, number[]>; everywhere: number[] } | undefined
  const band = (): { bands: Map<number, number[]>; everywhere: number[] } => {
    const bands = new Map<number, number[]>(), everywhere: number[] = []
    boxes.forEach((box, index) => {
      if (Number.isNaN(noteObstacleBandKey(box.y, box.bottom))) { everywhere.push(index); return }
      const first = Math.floor(Math.min(box.y, box.bottom) / NOTE_OBSTACLE_BAND), last = Math.floor(Math.max(box.y, box.bottom) / NOTE_OBSTACLE_BAND)
      for (let band = first; band <= last; band++) {
        const members = bands.get(band)
        if (members) members.push(index)
        else bands.set(band, [index])
      }
    })
    return { bands, everywhere }
  }
  const memo = new Map<number, OutwardOrder>()
  return (top, bottom, right) => {
    const key = noteObstacleBandKey(top, bottom), slot = Number.isNaN(key) ? (right ? -1 : -2) : key * 2 + (right ? 0 : 1)
    let near = memo.get(slot)
    if (!near) {
      let at: number[]
      if (Number.isNaN(key)) at = boxes.map((_, index) => index)
      else {
        const { bands, everywhere } = banded ??= band()
        const indices = [...everywhere]
        const first = Math.floor(Math.min(top, bottom) / NOTE_OBSTACLE_BAND), last = Math.floor(Math.max(top, bottom) / NOTE_OBSTACLE_BAND)
        for (let band = first; band <= last; band++) indices.push(...bands.get(band) ?? [])
        at = [...new Set(indices)].sort((a, b) => a - b)
      }
      at.sort(right ? (a, b) => boxes[a]!.x - boxes[b]!.x : (a, b) => boxes[b]!.right - boxes[a]!.right)
      const order = at.map(index => boxes[index]!), reach = new Float64Array(order.length)
      order.forEach((o, i) => { reach[i] = i === 0 ? (right ? o.right : o.x) : right ? Math.max(reach[i - 1]!, o.right) : Math.min(reach[i - 1]!, o.x) })
      near = { order, index: Int32Array.from(at), reach }
      memo.set(slot, near)
    }
    return near
  }
}

/** Whether `visit` answers true for a box meeting `run` (an open overlap),
 * given the boxes in rightward order (bandIndex). Those ending at or left
 * of `run` and those starting at or right of it are not read. */
function someBoxMeeting({ order, index, reach }: OutwardOrder, run: Rectangle, visit: (box: Rectangle, index: number) => boolean): boolean {
  let low = 0, high = order.length
  while (low < high) { const mid = (low + high) >> 1; if (reach[mid]! <= run.x) low = mid + 1; else high = mid }
  for (let i = low; i < order.length; i++) {
    const box = order[i]!
    if (box.x >= run.right) break
    if (run.x < box.right && run.y < box.bottom && run.bottom > box.y && visit(box, index[i]!)) return true
  }
  return false
}

/**
 * Place every `note left|right of X` box beside its target's FINAL geometry,
 * on the declared side, overlapping no node box, group box, edge segment,
 * edge-label pill or earlier note, with its connector (stateNoteConnector)
 * crossing none of them but the frames that enclose the target. Seats start
 * adjacent to the target, centred on it, and step up and down beside it; at
 * each height the note moves only OUTWARD past what it would overlap. The
 * seat nearest the adjacent centred one (outward distance plus vertical
 * offset) wins, earlier seats winning ties, so placement is deterministic.
 * In a left-to-right diagram a state's sides carry its own edges, so a note
 * sits above or below them instead of past every later node on the row.
 * Runs after the freeze as a translate-only pass: when a note lands at
 * negative coordinates the whole graph (notes included) shifts uniformly.
 */
/** A seat for a note no clear seat near its state held: transitions its
 * connector crosses, whether it sits level with another state's side, and
 * its distance from the adjacent centred seat. */
type FallbackSeat = { x: number; y: number; cost: [number, number, number] }
const fewerFallbackCost = (a: FallbackSeat['cost'], b: FallbackSeat['cost']): boolean =>
  a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2]

function placeStateNotes(
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  groups: PositionedGroup[],
  graph: MermaidGraph,
  style: ResolvedRenderStyle,
  layoutPadding: number,
  noteGap: number,
  rooms: readonly PositionedNode[] = [],
): PositionedStateNote[] {
  const specs = graph.stateNotes ?? []
  if (specs.length === 0) return []

  const flatGroups: PositionedGroup[] = []
  const flatten = (gs: PositionedGroup[]): void => {
    for (const g of gs) { flatGroups.push(g); flatten(g.children) }
  }
  flatten(groups)

  // Fixed-order obstacle set: nodes, groups, edge segments (inflated), edge
  // label pills. Placed notes are appended as they land.
  const obstacles: Array<{ box: Rectangle; owner?: string; route?: true }> = []
  for (const n of nodes) obstacles.push({ box: rectangleFromSize(n.x, n.y, n.width, n.height), owner: n.id })
  for (const g of flatGroups) obstacles.push({ box: rectangleFromSize(g.x, g.y, g.width, g.height), owner: g.id })
  for (const e of edges) {
    if (e.style === 'invisible') continue
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1]!, b = e.points[i]!
      obstacles.push({ box: rectangleFromSize(
        Math.min(a.x, b.x) - 2, Math.min(a.y, b.y) - 2,
        Math.abs(a.x - b.x) + 4, Math.abs(a.y - b.y) + 4,
      ), route: true })
    }
    const pill = e.label ? labelRectangle(e, style) : null
    if (pill) obstacles.push({ box: pill })
  }

  const obstacleBoxes = obstacles.map(o => o.box), obstaclesNear = bandIndex(obstacleBoxes), ownedObstacles = obstacles.slice(0, nodes.length + flatGroups.length)
  // Both landing orders measure each note's text once.
  const textBlocks = new Map<(typeof specs)[number], ReturnType<typeof graphTextBlock>>()

  const intersects = (a: Rectangle, b: Rectangle): boolean =>
    a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
  const encloses = (outer: Rectangle, inner: Rectangle): boolean =>
    outer.x <= inner.x && outer.y <= inner.y && outer.right >= inner.right && outer.bottom >= inner.bottom

  // Notes land one at a time, each clear of those before it; `unseated`
  // counts notes no clear seat held and `excess` how far past the note gap
  // plus UNSEATED_NOTE_SLACK the seated ones sit.
  const placeInOrder = (order: typeof specs): { placed: PositionedStateNote[]; unseated: number; excess: number; orphans: number } => {
  const placed: PositionedStateNote[] = []
  // The connectors of the notes already placed: no later note's box may sit
  // on one (a later note's own connector already keeps off their boxes).
  const leaders: Rectangle[] = []
  const placedBoxes: Rectangle[] = []
  const roomSlots = new Map<string, number>()
  let unseated = 0, excess = 0, orphans = 0
  for (const spec of order) {
    // Anchor box: a leaf node, or the group box for a composite target.
    const node = nodes.find(n => n.id === spec.target)
    const group = node ? undefined : flatGroups.find(g => g.id === spec.target)
    const anchor = node ?? group
    if (!anchor) continue
    const anchorBox = rectangleFromSize(anchor.x, anchor.y, anchor.width, anchor.height)

    let metrics = textBlocks.get(spec)
    if (!metrics) textBlocks.set(spec, metrics = graphTextBlock(resolveLabelContent(spec.text, spec.textContent), style, 'note'))
    const w = metrics.width + NOTE_PADDING_X * 2
    const h = metrics.height + NOTE_PADDING_Y * 2
    const x0 = spec.side === 'left' ? anchor.x - noteGap - w : anchor.x + anchor.width + noteGap
    const centredY = anchor.y + (anchor.height - h) / 2
    // A note with reserved room (withStateNoteRooms) may sit in it, or
    // nearer its state, never past it.
    const roomId = STATE_NOTE_ROOMS.get(graph)?.get(spec.id), room = roomId === undefined ? undefined : rooms.find(n => n.id === roomId)
    const beyondRoom = (x: number): boolean => room !== undefined && (spec.side === 'right' ? x > room.x : x < room.x)
    // In a left-to-right (or right-to-left) diagram a nested state's note
    // sits inside the frames enclosing the state, clear of their title band,
    // where its room (withStateNoteRooms) is; outside them only when no seat
    // inside is clear.
    const enclosing = graph.direction === 'LR' || graph.direction === 'RL'
      ? flatGroups.filter(g => g.id !== spec.target && encloses(rectangleFromSize(g.x, g.y, g.width, g.height), anchorBox))
      : []
    const home = enclosing.reduce<PositionedGroup | undefined>((inner, g) => inner === undefined || g.width * g.height < inner.width * inner.height ? g : inner, undefined)
    const content = home === undefined ? undefined : rectangleFromEdges(home.x, home.y + (home.headerHeight ?? 0), home.x + home.width, home.y + home.height)
    const framed = new Set(enclosing.map(g => g.id))
    // The obstacles a connector may leave through: the target and the frames
    // enclosing it (only states and frames have owners).
    const exits = new Set(ownedObstacles.filter(o => o.owner !== undefined && (o.owner === spec.target || encloses(o.box, anchorBox))).map(o => o.box))
    // The notes sharing a room take its slots top to bottom, in order; while
    // this note's own slot is clear (its box and its connector), the slots of
    // the notes still to come stay free. A note that cannot take its slot
    // reserves none for the others.
    const slotY = room === undefined ? 0 : room.y + (roomSlots.get(room.id) ?? 0)
    const ownSlot = room === undefined ? undefined : rectangleFromSize(room.x - NOTE_CLEARANCE, slotY - NOTE_CLEARANCE, w + NOTE_CLEARANCE * 2, h + NOTE_CLEARANCE * 2)
    const slotClear = ownSlot !== undefined && (() => {
      // Every obstacle but the room and the frames around the state, the
      // earlier notes, and (for the slot itself) their connectors.
      const blocksSlot = (index: number): boolean => {
        const owner = obstacles[index]!.owner
        return owner !== roomId && !(owner !== undefined && framed.has(owner))
      }
      const slotConnector = stateNoteConnector({ x: room!.x, y: slotY, width: w, height: h, side: spec.side }, anchor)
      return !someBoxMeeting(obstaclesNear(ownSlot.y, ownSlot.bottom, true), ownSlot, (_, index) => blocksSlot(index))
        && ![...placedBoxes, ...leaders].some(box => intersects(ownSlot, box)) && slotConnector.slice(1).every((b, i) => {
          const a = slotConnector[i]!, run = rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)
          return !someBoxMeeting(obstaclesNear(run.y, run.bottom, true), run, (box, index) => blocksSlot(index) && !exits.has(box)) && !placedBoxes.some(box => intersects(run, box))
        })
    })()
    const laterSlots = room === undefined || !slotClear ? [] : [rectangleFromEdges(room.x, slotY + h + NOTE_CLEARANCE * 2, room.x + room.width, room.y + room.height)].filter(box => box.bottom > box.y)
    if (room) roomSlots.set(room.id, slotY - room.y + h + NOTE_CLEARANCE * 2)
    const search = (inFrame: boolean): { best?: { x: number; y: number; cost: number }; fallback?: FallbackSeat; pushed: (y: number) => number } => {
    const outside = (x: number, y: number): boolean => inFrame && content !== undefined
      && !(x - NOTE_CLEARANCE >= content.x && y - NOTE_CLEARANCE >= content.y && x + w + NOTE_CLEARANCE <= content.right && y + h + NOTE_CLEARANCE <= content.bottom)
    const blocks = (index: number): boolean => {
      const owner = obstacles[index]!.owner
      return (owner === undefined || owner !== roomId) && !(inFrame && owner !== undefined && framed.has(owner))
    }
    const extra = [...placedBoxes, ...laterSlots, ...leaders]
    const taken = (box: Rectangle): boolean => someBoxMeeting(obstaclesNear(box.y, box.bottom, true), box, (_, index) => blocks(index)) || extra.some(o => intersects(box, o))
    // The per-note boxes (extra) are few: each read takes all of them and
    // skips those away from the height tested.
    const extraNear = bandIndex(extra)
    // The connector leaves the target and the frames enclosing it (a note
    // for a nested state sits outside them); it may cross no other obstacle
    // but the earlier notes' connectors. Whether `visit` answers true for a
    // box it may not cross that meets `run`:
    const connects = (index: number): boolean => blocks(index) && !exits.has(obstacleBoxes[index]!)
    const connectorExtraNear = bandIndex([...placedBoxes, ...laterSlots]), connectorExtra = connectorExtraNear(-Infinity, Infinity, true)
    const someConnectorBlocker = (run: Rectangle, visit: (box: Rectangle) => boolean): boolean =>
      someBoxMeeting(obstaclesNear(run.y, run.bottom, true), run, (box, index) => connects(index) && visit(box))
      || someBoxMeeting(connectorExtra, run, visit)

    // Push outward past obstacles at one height (monotone, hence
    // terminating). The anchor's own box lies behind the starting position
    // by construction (noteGap > NOTE_CLEARANCE), so it never registers. A
    // push that rounding leaves touching the obstacle it cleared steps a
    // further hair outward, or the same obstacle would be found again and
    // again while one behind it went unseen.
    // Every height lands at the first clear place outward from x0: a box
    // blocked by an obstacle stays blocked until it has passed that
    // obstacle, so taking the obstacles nearest first in the outward
    // direction lands where pushing past whichever is hit first would.
    // The obstacles and the per-note boxes (extra) are each in that order;
    // they are read merged, the obstacles first on a tie. Those wholly
    // behind x0 (reach: the farthest outward extent of those before them in
    // that order) are skipped.
    const right = spec.side === 'right'
    // A push for a seat search may stop once the seat is one the search
    // rejects (`stop`) and every seat farther out is too.
    const pushed = (y: number, stop?: (x: number) => boolean): number => {
      let x = x0
      if (stop?.(x)) return x
      const top = y - NOTE_CLEARANCE, bottom = top + (h + NOTE_CLEARANCE * 2)
      const fixed = obstaclesNear(top, bottom, right), added = extraNear(-Infinity, Infinity, right)
      // The box spans [x - NOTE_CLEARANCE, that + w + 2 * NOTE_CLEARANCE).
      const left0 = x - NOTE_CLEARANCE, right0 = left0 + (w + NOTE_CLEARANCE * 2)
      const behind = ({ reach }: OutwardOrder): number => {
        let low = 0, high = reach.length
        while (low < high) { const mid = (low + high) >> 1; if (right ? reach[mid]! <= left0 : reach[mid]! >= right0) low = mid + 1; else high = mid }
        return low
      }
      let i = behind(fixed), j = behind(added)
      for (;;) {
        while (i < fixed.order.length && !blocks(fixed.index[i]!)) i++
        let hit: Rectangle
        if (i < fixed.order.length && (j >= added.order.length || (right ? fixed.order[i]!.x <= added.order[j]!.x : fixed.order[i]!.right >= added.order[j]!.right))) hit = fixed.order[i++]!
        else if (j < added.order.length) hit = added.order[j++]!
        else break
        let boxLeft = x - NOTE_CLEARANCE, boxRight = boxLeft + (w + NOTE_CLEARANCE * 2)
        if (right ? hit.x >= boxRight : hit.right <= boxLeft) break
        if (!(top < hit.bottom && bottom > hit.y)) continue
        for (let guard = 0; guard < 4 && boxLeft < hit.right && boxRight > hit.x; guard++) {
          const next = right ? hit.right + NOTE_CLEARANCE : hit.x - NOTE_CLEARANCE - w
          x = next !== x ? next : right ? next + 1e-6 : next - 1e-6
          boxLeft = x - NOTE_CLEARANCE; boxRight = boxLeft + (w + NOTE_CLEARANCE * 2)
        }
        if (stop?.(x)) break
      }
      return x
    }
    const connectorClear = (x: number, y: number): boolean => {
      const points = stateNoteConnector({ x, y, width: w, height: h, side: spec.side }, anchor)
      return points.slice(1).every((b, i) => {
        const a = points[i]!
        const run = rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)
        return !someConnectorBlocker(run, () => true)
      })
    }
    // The connector to a seat at height y (stateNoteConnector) takes its
    // shape from the height alone, and one level run of it only grows as
    // the note moves outward: the last, when it runs level out to the note
    // (a seat above, below or level with the state), whose other runs stay
    // put; else the first, out to the elbow halfway to the note. Once that
    // run meets a box the connector may not cross (and `counts`), every
    // seat farther out fails too. The answer tells whether that is so for a
    // seat at x (for every x when a run that stays put is blocked).
    const connectorBlockedFrom = (y: number, counts: (box: Rectangle) => boolean = () => true): ((x: number) => boolean) => {
      const points = stateNoteConnector({ x: x0, y, width: w, height: h, side: spec.side }, anchor)
      const elbow = points.length > 3
      for (let i = 1; !elbow && i < points.length - 1; i++) {
        const a = points[i - 1]!, b = points[i]!
        if (someConnectorBlocker(rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1), counts)) return () => true
      }
      // The run from `from` at height `level`; the nearest box it can meet
      // outward is the first met in outward order.
      const from = elbow ? points[0]!.x : points[points.length - 2]!.x, level = elbow ? points[0]!.y : points[points.length - 1]!.y
      const nearest = ({ order, index, reach }: OutwardOrder, accept: (box: Rectangle, index: number) => boolean): number => {
        let low = 0, high = order.length
        while (low < high) { const mid = (low + high) >> 1; if (right ? reach[mid]! <= from - 1 : reach[mid]! >= from + 1) low = mid + 1; else high = mid }
        for (let i = low; i < order.length; i++) {
          const box = order[i]!
          if ((right ? from - 1 < box.right : from + 1 > box.x) && level - 1 < box.bottom && level + 1 > box.y && accept(box, index[i]!)) return right ? box.x : box.right
        }
        return right ? Infinity : -Infinity
      }
      const fixed = nearest(obstaclesNear(level - 1, level + 1, right), (box, index) => connects(index) && counts(box))
      const added = nearest(connectorExtraNear(-Infinity, Infinity, right), counts)
      const limit = right ? Math.min(fixed, added) : Math.max(fixed, added)
      // The run's outer end: the note's near side, or the elbow halfway to it.
      if (elbow) return right ? x => (from + x) / 2 + 1 > limit : x => (from + (x + w)) / 2 - 1 < limit
      return right ? x => x + 1 > limit : x => x + w - 1 < limit
    }

    // A side hemmed in by a sibling and the edges into both (an inner fork
    // branch) has no clear seat; the note then keeps the adjacent height,
    // pushed outward, and draws no connector (drawnStateNoteConnector).
    const reach = anchor.height + h + noteGap * 2
    let best: { x: number; y: number; cost: number } | undefined
    // In a left-to-right (or right-to-left) diagram the seats just above and
    // just below the state, the first reached from its top or bottom face,
    // are tried too: between a transition along the state's side and a box
    // below it they can be the only clear height, narrower than a step.
    const level = graph.direction === 'LR' || graph.direction === 'RL' ? [anchor.y - h - centredY, anchor.y + anchor.height - centredY] : []
    // A seat costs at least its height offset, so once that alone reaches
    // the best seat's cost no farther height can win.
    for (let step = 0; step * NOTE_SEAT_STEP <= reach && !(best && step > 0 && step * NOTE_SEAT_STEP >= best.cost); step++) {
      for (const dy of step === 0 ? [0, ...level] : [-step * NOTE_SEAT_STEP, step * NOTE_SEAT_STEP]) {
        if (best && Math.abs(dy) >= best.cost) continue
        const y = centredY + dy
        const within = best?.cost ?? Infinity, blocked = connectorBlockedFrom(y)
        const x = pushed(y, x => Math.abs(x - x0) + Math.abs(dy) >= within || beyondRoom(x) || blocked(x))
        const cost = Math.abs(x - x0) + Math.abs(dy)
        if (best && cost >= best.cost || beyondRoom(x) || outside(x, y)) continue
        if (connectorClear(x, y)) best = { x, y, cost }
      }
    }
    if (room) {
      const cost = Math.abs(room.x - x0) + Math.abs(slotY - centredY)
      const slot = rectangleFromSize(room.x - NOTE_CLEARANCE, slotY - NOTE_CLEARANCE, w + NOTE_CLEARANCE * 2, h + NOTE_CLEARANCE * 2)
      if ((!best || cost < best.cost) && !outside(room.x, slotY) && !taken(slot) && connectorClear(room.x, slotY)) best = { x: room.x, y: slotY, cost }
    }
    // No seat near the state is clear: the note still needs a connector to
    // its own state, so every height beside the layout (and the room) is
    // tried. A connector may cross no state, frame, edge label or other
    // note; the seat whose connector crosses fewest transitions wins, then
    // one not level with another state's side (where it would read as that
    // state's), then the nearer.
    let fallback: FallbackSeat | undefined
    if (!best) {
      const routes = new Set(obstacles.filter(o => o.route).map(o => o.box))
      const crossings = (x: number, y: number): number => {
        const points = stateNoteConnector({ x, y, width: w, height: h, side: spec.side }, anchor)
        let crossed = 0
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1]!, b = points[i]!
          const run = rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)
          if (someConnectorBlocker(run, o => { if (!routes.has(o)) return true; crossed++; return false })) return Infinity
        }
        return crossed
      }
      const reachOther = noteGap + UNSEATED_NOTE_SLACK
      const others = nodes.filter(other => other.id !== spec.target && !encloses(anchorBox, rectangleFromSize(other.x, other.y, other.width, other.height)))
      const besideOther = (x: number, y: number): number => others.some(other => {
        const facing = spec.side === 'right' ? x - (other.x + other.width) : other.x - (x + w)
        return facing >= 0 && facing <= reachOther && y < other.y + other.height && other.y < y + h
      }) ? 1 : 0
      const consider = (x: number, y: number): void => {
        if (outside(x, y)) return
        const crossed = crossings(x, y)
        if (crossed === Infinity) return
        const seat: FallbackSeat = { x, y, cost: [crossed, besideOther(x, y), Math.abs(x - x0) + Math.abs(y - centredY)] }
        if (!fallback || fewerFallbackCost(seat.cost, fallback.cost)) fallback = seat
      }
      const top = Math.min(anchor.y, ...obstacles.map(o => o.box.y)) - h - noteGap, bottom = Math.max(anchor.y + anchor.height, ...obstacles.map(o => o.box.bottom)) + noteGap
      for (let step = 0; centredY - step * NOTE_SEAT_STEP >= top || centredY + step * NOTE_SEAT_STEP <= bottom; step++) {
        for (const dy of step === 0 ? [0] : [-step * NOTE_SEAT_STEP, step * NOTE_SEAT_STEP]) {
          // A seat whose connector meets anything but a transition is no seat.
          const blocked = connectorBlockedFrom(centredY + dy, box => !routes.has(box))
          consider(pushed(centredY + dy, blocked), centredY + dy)
        }
      }
      if (room) {
        const slot = rectangleFromSize(room.x - NOTE_CLEARANCE, slotY - NOTE_CLEARANCE, w + NOTE_CLEARANCE * 2, h + NOTE_CLEARANCE * 2)
        if (!taken(slot)) consider(room.x, slotY)
      }
    }
    return { best, fallback, pushed }
    }
    const inside = content === undefined ? undefined : search(true)
    const { best, fallback: outerFallback, pushed } = inside?.best ? inside : search(false)
    // The frame's own fallback wins unless the seat outside crosses fewer
    // transitions or reads as no other state's.
    const fallback = !inside?.fallback || outerFallback && fewerFallbackCost([outerFallback.cost[0], outerFallback.cost[1], Infinity], [inside.fallback.cost[0], inside.fallback.cost[1], 0]) ? outerFallback : inside.fallback
    // With no seat at all, the note keeps its room's slot while no earlier
    // note or connector covers it, else the adjacent height pushed outward
    // (clear of earlier notes and connectors too).
    const slotBox = rectangleFromSize(room?.x ?? 0, slotY, w, h)
    const roomFree = room !== undefined && ![...placedBoxes, ...leaders].some(box => intersects(slotBox, box))
    const seat = best ?? fallback ?? (roomFree ? { x: room.x, y: slotY } : { x: pushed(centredY), y: centredY })
    if (!best) unseated++
    if (!best && !fallback) orphans++
    else excess += Math.max(0, Math.hypot(Math.max(0, seat.x - anchorBox.right, anchorBox.x - seat.x - w), Math.max(0, seat.y - anchorBox.bottom, anchorBox.y - seat.y - h)) - noteGap - UNSEATED_NOTE_SLACK)

    placedBoxes.push(rectangleFromSize(seat.x, seat.y, w, h))
    placed.push({ id: spec.id, target: spec.target, side: spec.side, text: spec.text, ...(spec.textContent ? { textContent: spec.textContent } : {}), textBlock: metrics, x: seat.x, y: seat.y, width: w, height: h })
    const leader = stateNoteConnector({ x: seat.x, y: seat.y, width: w, height: h, side: spec.side }, anchor)
    for (let i = 1; i < leader.length; i++) {
      const a = leader[i - 1]!, b = leader[i]!
      leaders.push(rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1))
    }
  }
  return { placed, unseated, excess, orphans }
  }
  // In a left-to-right (or right-to-left) diagram two notes can want one
  // gap, and the first to land can take the seat the other needed while a
  // seat further round its own state was also near (a note left of D and a
  // note right of C between C and D). When a note lands unseated or that
  // far, the notes also land in the opposite order, and the
  // order leaving fewer unseated notes, then less excess distance, is kept;
  // the notes keep their authored order. In any direction, a note left with
  // no seat its connector can reach (an earlier note in the way) has the
  // notes land in the opposite order too, and fewer such notes come first.
  const authored = placeInOrder(specs), { unseated, excess, orphans } = authored
  let placed = authored.placed
  if (specs.length > 1 && (orphans > 0 || (graph.direction === 'LR' || graph.direction === 'RL') && (unseated > 0 || excess > 0))) {
    const reversed = placeInOrder(specs.toReversed())
    if (reversed.orphans !== orphans ? reversed.orphans < orphans : reversed.unseated < unseated || reversed.unseated === unseated && reversed.excess < excess - 0.5) placed = specs.map(spec => reversed.placed.find(note => note.id === spec.id)!)
  }

  // Uniform shift when any note went negative (left-side notes beside the
  // leftmost node). Translate-only: nodes, groups, edges, labels, notes all
  // move together, so certified routes stay valid.
  let minX = 0
  let minY = 0
  for (const p of placed) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y) }
  if (minX < 0 || minY < 0) {
    const dx = minX < 0 ? -minX + layoutPadding : 0
    const dy = minY < 0 ? -minY + layoutPadding : 0
    const moveGroup = (g: PositionedGroup): void => { g.x += dx; g.y += dy; g.children.forEach(moveGroup) }
    for (const n of nodes) { n.x += dx; n.y += dy }
    for (const g of groups) moveGroup(g)
    for (const e of edges) translateRoute(e, dx, dy)
    for (const p of placed) { p.x += dx; p.y += dy }
  }
  return placed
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

  return finishGraphGeometry({ width: elkResult.width ?? 800, height: elkResult.height ?? 600, nodes, edges, groups }, graph, mergeEdges, layoutPadding, style, stateNoteMargin, elkResult, linkRankFallback)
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
    linkRankFallback,
  }
  retainGraphText(ctx, style)
  runPipeline(ctx, LAYOUT_PIPELINE, { measureMetrics: measureLayoutPass })
  const rooms = removeStateNoteRooms(graph, nodes, edges)
  if (rooms) {
    // With the rooms gone, a route that bent around one straightens where it
    // can (the certification proves the same), and the notes take seats in
    // the space the rooms held, clear of the final routes.
    const positioned = { nodes, edges, groups }
    closeRouteContracts(positioned, graph, style)
    seatClippedGraphCaptions(positioned, graph, style)
    ctx.notes = placeStateNotes(nodes, edges, groups, graph, style, layoutPadding, stateNoteMargin, rooms)
  }

  // Calculate final bounds including all edge points
  // ELK should include edges in its dimensions, but we verify and expand if needed
  let width = initial.width
  let height = initial.height
  const arrowMargin = ARROW_HEAD.width
  const padding = layoutPadding

  for (const node of nodes) {
    width = Math.max(width, node.x + node.width + padding)
    height = Math.max(height, node.y + node.height + padding)
  }
  for (const bound of flattenGroupBounds(groups)) {
    width = Math.max(width, bound.right + padding)
    height = Math.max(height, bound.bottom + padding)
  }
  for (const edge of edges) {
    for (const p of edge.points) {
      width = Math.max(width, p.x + arrowMargin + padding)
      height = Math.max(height, p.y + arrowMargin + padding)
    }
    const pill = edge.labelBlock ? labelRectangle(edge, style) : null
    if (pill) {
      // Retain the established minimum label-area clearance while expanding
      // it for the actual prepared footprint of larger/styled labels.
      width = Math.max(width, edge.labelPosition!.x + 60 + padding, pill.right + padding)
      height = Math.max(height, edge.labelPosition!.y + 20 + padding, pill.bottom + padding)
    }
  }
  for (const note of ctx.notes) {
    width = Math.max(width, note.x + note.width + padding)
    height = Math.max(height, note.y + note.height + padding)
  }

  const positioned: PositionedGraph = {
    width,
    height,
    nodes,
    edges,
    groups,
    ...(ctx.notes.length > 0 ? { notes: ctx.notes } : {}),
  }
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
      groups.push({
        id: child.id,
        label: mermaidSg?.label ?? '',
        ...(titles?.get(child.id) ? { labelBlock: titles.get(child.id)! } : {}),
        ...(mermaidSg?.labelContent ? { labelContent: ownedLabelContent(mermaidSg.labelContent) } : {}),
        x,
        y,
        width,
        height,
        children: childGroups,
        ...(mermaidSg?.headerMinHeight === undefined ? {} : { headerMinHeight: mermaidSg.headerMinHeight }),
        ...(mermaidSg?.concurrencyRegion ? { concurrencyRegion: true as const } : {}),
        ...(paint ? { inlineStyle: paint } : {}),
      })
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

        nodes.push({
          id: child.id,
          label: mNode.label,
          ...(mNode.labelContent ? { labelContent: ownedLabelContent(mNode.labelContent) } : {}),
          ...(mNode.labelBlock ? { labelBlock: mNode.labelBlock } : {}),
          shape: mNode.shape,
          ...(mNode.borders !== undefined ? { borders: mNode.borders } : {}),
          ...(mNode.floatingNoteId !== undefined ? { floatingNoteId: mNode.floatingNoteId } : {}),
          ...(mNode.semanticShape !== undefined ? { semanticShape: mNode.semanticShape } : {}),
          x,
          y,
          width,
          height,
          inlineStyle,
          classNames,
          ...(mNode.icon ? { icon: mNode.icon } : {}),
          ...(mNode.image ? { image: mNode.image } : {}),
          ...(mNode.imageFrame ? { imageFrame: mNode.imageFrame } : {}),
          ...(mNode.iconForm ? { iconForm: mNode.iconForm } : {}),
          ...(mNode.href ? { href: mNode.href } : {}),
        })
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

/**
 * Lay out a parsed MermaidGraph using ELK.js (synchronous).
 * Returns a fully positioned graph ready for rendering.
 */
export function layoutGraphSync(
  graph: MermaidGraph,
  options: LayoutEngineOptions = {}
): PositionedGraph {
  if (graph.linkCurves?.size) graph = {
    ...graph,
    edges: graph.edges.map((edge, index) => ({ ...edge, curve: edge.curve ?? graph.linkCurves!.get(index) ?? graph.linkCurves!.get('default') })),
  }
  const optimization = layoutOptimization(Boolean(options.graphLayout?.quality || options.graphLayout?.viewport))
  return finishPositionedGraph(withRouteMarkerCache(() => optimization ? optimization.withLayoutOptimizationBudget(graph, options.graphLayout, () => layoutGraphWithBudget(graph, options)) : layoutGraphWithBudget(graph, options)))
}

function layoutGraphWithBudget(graph: MermaidGraph, options: LayoutEngineOptions): PositionedGraph {
  assertMermaidGraphWork(graph)
  anticipateCrossingCounts(graph.edges.reduce((visible, edge) => edge.style === 'invisible' ? visible : visible + 1, 0))
  const style = resolveRenderStyle(options, (options as StateRenderOptions).stateVisual?.styleDefaults, options.styleFace)
  const positioned = layoutUntitledGraph(graphWithDisplayCaptions(graphWithNodeFontText(graph, style), style), options)
  retainGraphText(positioned, style)
  // A state note the bounded placement could not seat beside its own state
  // is drawn where it landed and named: report safety records it with the
  // drawing's receipt, strict safety refuses.
  const unseated = stateNoteSeatViolations(positioned, (options as StateRenderOptions).stateVisual?.noteMargin ?? 18)
  if (unseated.length > 0) {
    if (options.layoutSafety === 'strict') throw new LayoutCertificationError([{ strategy: 'state-note-seats', violations: unseated.map(violation => violation.detail) }])
    const prior = positioned.uncertifiedLayout ?? positioned.certification
    positioned.uncertifiedLayout = mergeUncertifiedLayout(positioned.uncertifiedLayout, prior?.strategy ?? 'state-note-seats', unseated, prior?.attempts)
    delete positioned.certification
  }
  const band = diagramTitleBand(options.diagramTitle, resolveRenderStyle(options, (options as StateRenderOptions).stateVisual?.styleDefaults, options.styleFace))
  if (!band) return positioned
  // The title takes a band above everything the layout placed; the graph
  // moves down beneath it and the canvas widens to a title wider than it.
  const padding = options.padding ?? DEFAULTS.padding
  if (positioned.width === 0 && positioned.height === 0) return Object.assign(positioned, titleOnlyCanvas(band, padding))
  translatePositionedGraph(positioned, band.height)
  positioned.height += band.height
  positioned.width = Math.max(positioned.width, band.width + 2 * padding)
  positioned.title = positionDiagramTitle(band, positioned.width, padding)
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
  const moveGroup = (group: PositionedGroup): void => {
    group.y += dy
    for (const child of group.children) moveGroup(child)
  }
  for (const node of positioned.nodes) node.y += dy
  for (const group of positioned.groups) moveGroup(group)
  for (const edge of positioned.edges) translateRoute(edge, 0, dy)
  for (const note of positioned.notes ?? []) note.y += dy
}

function layoutCandidate(
  graph: MermaidGraph,
  options: LayoutEngineOptions,
): PositionedGraph {
  // A note left without a seat beside its own state gets room reserved for
  // it and the layout is placed again; room given to one note can unseat
  // another, which then gets room too (at most two re-placements per room
  // kind). Each room kind (STATE_NOTE_ROOM_KINDS) is tried in turn until a
  // placement seats every note. The placement with the fewest unseated notes
  // (fewerUnseated) is kept, the earliest on a tie. A route that bent around
  // a room keeps its bend once the room is gone and the certification knows
  // no notes, so a roomed placement is kept only if it certifies, or if the
  // placement it would replace does not either.
  //
  // Every re-placement lays the whole graph out again, so together they may
  // place at most STATE_NOTE_ROOM_WORK states, transitions and notes, and
  // always at least one re-placement. A graph that cannot afford all six
  // tries the rooms between the state and its neighbours first
  // (STATE_NOTE_ROOM_KINDS_FIRST).
  let best = layoutCandidateWith(graph, options)
  const first = unseatedStateNotes(best, graph, options)
  if (first.size === 0) return best
  let least = first, bestCertifies: boolean | undefined
  const style = resolveRenderStyle(options, (options as StateRenderOptions).stateVisual?.styleDefaults, options.styleFace)
  const certifies = (positioned: PositionedGraph): boolean => certifyCandidate(graph, style, { strategy: 'default', produce: () => positioned }).certified !== undefined
  const size = graph.nodes.size + graph.edges.length + (graph.stateNotes?.length ?? 0)
  const affordable = Math.max(1, Math.floor(STATE_NOTE_ROOM_WORK / size))
  const kinds = affordable >= STATE_NOTE_ROOM_KINDS.length * 2 ? STATE_NOTE_ROOM_KINDS : STATE_NOTE_ROOM_KINDS_FIRST
  const trials: Array<{ kind: StateNoteRoomKind; rooms: ReadonlySet<string>; grows: boolean }> = kinds.map(kind => ({ kind, rooms: first, grows: true }))
  for (let placed = 0; placed < affordable && least.size > 0 && trials.length > 0; placed++) {
    const { kind, rooms, grows } = trials.shift()!
    const roomed = layoutCandidateWith(graph, options, { notes: rooms, kind })
    const unseated = unseatedStateNotes(roomed, graph, options)
    if (fewerUnseated(unseated, least) && (certifies(roomed) || !(bestCertifies ??= certifies(best)))) { best = roomed; least = unseated; bestCertifies = undefined }
    // Room for the notes this placement unseated, kept with the rest.
    const grown = new Set([...rooms, ...unseated])
    if (grows && grown.size > rooms.size) trials.unshift({ kind, rooms: grown, grows: false })
  }
  return best
}

/** States, transitions and notes the note-room re-placements of one layout
 * (layoutCandidate) may place together: a graph of up to a hundred of them
 * affords all six. */
const STATE_NOTE_ROOM_WORK = 600
/** The room kinds in the order a graph tries them when it cannot afford all
 * six re-placements. In 24 generated left-to-right diagrams of 60 to 120
 * states with 10 to 40 notes, the room between a state and its neighbours
 * gave the kept placement in 20 of the 23 that needed room, and its two
 * placements alone left 24 notes unseated in all, against 23 after six. */
const STATE_NOTE_ROOM_KINDS_FIRST: readonly StateNoteRoomKind[] = ['between', 'trailing', 'level']

function layoutCandidateWith(
  graph: MermaidGraph,
  options: LayoutEngineOptions,
  noteRooms?: { notes: ReadonlySet<string>; kind: StateNoteRoomKind },
): PositionedGraph {
  const stateVisual = (options as StateRenderOptions).stateVisual
  const opts = { ...DEFAULTS, ...options, ...(stateVisual ? { stateVisual } : {}) }
  const style = resolveRenderStyle(options, stateVisual?.styleDefaults, options.styleFace)
  const noteMargin = stateVisual?.noteMargin ?? 18
  const roomed = noteRooms ? withStateNoteRooms(graph, style, noteRooms.notes, noteRooms.kind) : undefined
  const layoutGraph = roomed?.graph ?? graph, layoutOpts = roomed ? { ...opts, nodeSizes: new Map([...opts.nodeSizes ?? [], ...roomed.sizes]) } : opts
  const toElk = (): ElkGraphNode => reserveStateNoteRoom(mermaidToElk(layoutGraph, layoutOpts, style), layoutGraph, style, noteMargin)
  const elkGraph = toElk()
  const mergeEdges = (options.mergeEdges ?? DEFAULTS.mergeEdges) && !options.layoutCost?.relaxed.includes('edge-bundling')
  // An unconnected leaf has no ranking, crossing, packing or routing choice.
  // Use the same measured node and padding, then retain the complete geometry
  // pipeline and certification. Compound/state/connected graphs still use ELK.
  if (graph.nodes.size === 1 && graph.edges.length === 0 && graph.subgraphs.length === 0
    && !graph.stateNotes?.length && !stateVisual && elkGraph.children?.length === 1) {
    const child = elkGraph.children[0]!
    const result = {
      ...elkGraph,
      width: child.width! + 2 * opts.padding,
      height: child.height! + 2 * opts.padding,
      children: [{ ...child, x: opts.padding, y: opts.padding }],
    }
    return elkToPositioned(result, graph, mergeEdges, opts.padding, style, 18, options.linkRankFallback)
  }
  // ELK Layered can reject rare
  // dense multigraphs — observed with feedbackEdges routing, and pre-existing
  // with post-compaction + forced model order. Crash-freedom is part of this
  // renderer's contract, so degrade through progressively plainer option
  // sets; the route-contract pass repairs whatever the survivor produces.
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
  const degradations = options.layoutCost ? [ladder[0]!, ladder[ladder.length - 1]!].slice(0, options.layoutCost.maxElkAttemptsPerCandidate) : ladder
  let result: ElkNode | undefined
  let lastError: unknown
  let degradationReason = 'exception'
  let attemptNumber = 0
  for (const overrides of degradations) {
    if (++attemptNumber > 1) observeFallback('elk-degradation', degradationReason, attemptNumber)
    const attempt = Object.keys(overrides).length === 0 ? elkGraph : toElk()
    if (Object.keys(overrides).length > 0) {
      attempt.layoutOptions = { ...attempt.layoutOptions, ...overrides }
    }
    layoutOptimization()?.recordLayoutProducer()
    try {
      const candidate = elkLayoutSync(attempt)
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
  return elkToPositioned(elkResult, layoutGraph, mergeEdges, opts.padding, style, noteMargin, options.linkRankFallback, !!stateVisual)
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
  let linkRankFallback: LinkRankFallback | undefined
  const produceCandidate = (requested: LayoutEngineOptions): PositionedGraph => {
    const candidateOptions = linkRankFallback ? { ...requested, linkRankFallback } : requested
    return contraction
      ? expandJunctionLayout(graph, contraction, layoutCandidate(contraction.graph, candidateOptions))
      : layoutCandidate(graph, candidateOptions)
  }
  const style = resolveRenderStyle(options, options.stateVisual?.styleDefaults, options.styleFace)
  // A placement with a narrow title, or with final routes detoured around a
  // title band, defers to the next bounded candidate and is kept if that one
  // fails. Family placement discards these generic routes, so only titles count.
  const preferReadableTitles = (positioned: PositionedGraph) => groupsNarrowerThanTitles(positioned.groups, graph, style)
  const detoured = (positioned: PositionedGraph) => purpose !== 'placement' && TITLE_BAND_DETOURS.has(positioned)
  const compareRoutes = options.compareRoutePreferences !== false
  const distinctHierarchy = graph.subgraphs.length > 0 && !usesSeparateHierarchy(graph, options)
  const candidates: LayoutCertificationCandidate[] = [{
    strategy: 'default', produce: () => produceCandidate(options),
    preferNext: preferReadableTitles, detoured,
  }]
  if (!options.separateHierarchy) {
    candidates.push({ strategy: 'separate-hierarchy', produce: () => produceCandidate({ ...options, separateHierarchy: true }), preferNext: preferReadableTitles, detoured, qualityAlternative: compareRoutes && distinctHierarchy })
  }
  if (!options.disableCorankFanIn && !layoutEnvFlag('APL_NO_CORANK_FANIN')) {
    candidates.push({ strategy: 'without-corank', produce: () => produceCandidate({ ...options, disableCorankFanIn: true }), preferNext: preferReadableTitles, detoured, qualityAlternative: compareRoutes && corankFanInBalancingLabels(graph, style).size > 0 })
  }
  // Each placement runs the route pipeline once; bundling itself declines a
  // trunk that would cross more foreign shafts than the routes it replaces.
  // At most three ELK placements; the exceptional upper bound is three
  // placements times the four-rung ELK ladder.
  // Report layout safety still draws a graph no candidate certifies, from its
  // best drawable candidate, with an uncertified receipt; strict refuses.
  const allowUncertified = options.layoutSafety !== 'strict'
  if (layoutCost) candidates.length = Math.min(candidates.length, layoutCost.maxCandidates)
  // A long link is a request for distance, not a reason to draw nothing: the
  // last bounded candidate keeps its placement unmoved where no reconnect
  // route after the rank move is proven (mermaid#5094 under a styled face).
  const last = candidates.at(-1)!, produceLast = last.produce
  last.produce = () => {
    linkRankFallback = 'unmoved'
    try { return produceLast() } finally { linkRankFallback = undefined }
  }
  if (purpose === 'placement') return certifyLayoutPlacementCandidates(graph, style, candidates, undefined, allowUncertified)
  const selected = withLayoutCost(certifyLayoutCandidates(graph, style, candidates, undefined, allowUncertified), layoutCost)
  // Report safety may return a drawable graph no candidate certified; it has no
  // preference score for the optional balanced search to improve on.
  const certification = selected.certification
  if (!certification) return selected
  const before = certification.preference.selectedScore
  const optimization = layoutOptimization()
  if (options.graphLayout?.quality === 'balanced' && optimization?.layoutOptimizationEnabled('elk-order') && optimization.canExploreLayout()
    && (before.edgeCrossings > 0 || before.labelConflicts > 0) && withinLayoutPreferenceBudget(graph)
    && !options.preserveSubgraphChildOrder && !options.layoutHints?.adjacent?.length && !hasParallelPair(graph.edges)) {
    const result = certifyCandidate(graph, style, { strategy: 'prefer-model-order',
      produce: () => optimization.optionalLayout(() => produceCandidate({ ...options, preferModelOrder: true })) ?? selected,
      preferNext: preferReadableTitles,
    })
    if (result.certified && optimization.nonRegressingAlternative(selected, result.certified.positioned)) {
      optimization.selectedLayoutOptimization('prefer-model-order')
      return withLayoutCost(retainSelection(graph, { selected: result.certified, reason: 'non-regressing',
        attempts: certification.attempts + 1,
        compared: [...certification.preference.compared, { strategy: result.certified.strategy, score: result.certified.score }],
      }), layoutCost)
    }
  }
  return selected
}

function withLayoutCost(positioned: PositionedGraph, receipt: LayoutCostReceipt | undefined): PositionedGraph {
  if (receipt) positioned.layoutCost = receipt
  return positioned
}

function groupsNarrowerThanTitles(groups: readonly PositionedGroup[], graph: MermaidGraph, style: ResolvedRenderStyle): boolean {
  return groups.some(group => {
    const subgraph = findSubgraph(graph.subgraphs, group.id)
    return (subgraph !== undefined && group.width + 0.5 < groupTitleWidth(subgraph, style, graphGroupTitleBlocks(graph, style).get(subgraph.id)))
      || groupsNarrowerThanTitles(group.children, graph, style)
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
  return mermaidToElk(graph, opts, style)
}
