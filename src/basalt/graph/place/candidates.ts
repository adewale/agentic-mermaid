import { graphGroupTitleBlocks, groupTitleWidth, graphWithNodeFontText } from '../../../layout/graph-measurement.ts'
import { graphTextBlock } from '../../../graph-text.ts'
import { contractBipartiteBlocks, JUNCTION_SIZE } from '../../../layout/junction-contraction.ts'
import { contractedLayoutCostReceipt, type LayoutCostReceipt, layoutCostReceipt } from '../../../layout/layout-cost.ts'
import { layoutOptimization } from '../../../layout/optimization-context.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import type { LayerReuse } from '../../../elk-layered/kernel/graph.ts'
import { type LayoutCertificationCandidate, type LayoutCertificationReceipt, type LayoutCandidateResult, type CertifiedSelection, withinLayoutPreferenceBudget } from '../../../layout/certification.ts'
import { findSubgraph, layoutEnvFlag } from '../../../layout/geometry.ts'
import { hasParallelGeometryPair } from '../../../layout/passes/parallel-lanes.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { MermaidGraph, PositionedEdge } from '../../../types.ts'
import type { LinkRankFallback } from '../../../layout/passes/index.ts'
import { type ElkConversionOptions, type LayoutEngineOptions, corankFanInBalancingLabels, graphPlacementSetup, usesSeparateHierarchy } from './setup.ts'
import { predictsSeparateHierarchy } from './hierarchy-prediction.ts'
import type { LayoutCandidateLead } from '../../../layout/certification.ts'

/** Necessary precondition for lane splitters. Avoid measuring their crossing
 * budgets when the diagram has no directed parallel pair to separate. */
export function hasParallelPair(edges: readonly Pick<PositionedEdge, 'source' | 'target' | 'label'>[], labeledOnly = false): boolean {
  return hasParallelGeometryPair(edges, edge => edge, labeledOnly)
}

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

/** The routing scalars one placement hands to its route stages. */
export type GraphPlacementRouting = Readonly<{ style: ResolvedRenderStyle; mergeEdges: boolean; layoutPadding: number; stateNoteMargin: number; stateOutlines: boolean; linkRankFallback?: LinkRankFallback }>

/** Exact source routing setup, independent of a diagnostic observer. */
export function graphPlacementRoutingSetup(opts: Pick<ElkConversionOptions, 'padding' | 'stateVisual'>, style: ResolvedRenderStyle, kind: 'kernel' | 'single-node', mergeEdges: boolean, linkRankFallback: LinkRankFallback | undefined): GraphPlacementRouting {
  return { style: { ...style }, mergeEdges, layoutPadding: opts.padding, stateNoteMargin: kind === 'single-node' ? 18 : opts.stateVisual?.noteMargin ?? 18, stateOutlines: kind !== 'single-node' && Boolean(opts.stateVisual), linkRankFallback }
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
  return { recipes, reuse, allowUncertified, lead: hierarchyLead(graph, options, style, recipes) }
}

/** Off by default (layout debug switches). With APL_PREDICT_HIERARCHY a
 * structural forecast that SEPARATE wins produces that candidate first, and
 * keeps it without producing the default when it passes the first-certified
 * check; otherwise selection proceeds exactly as without the switch. With
 * APL_TRUST_HIERARCHY_PREDICTION it is kept whenever it certifies with
 * readable titles. Either can select another drawing than the comparison
 * would; the default candidate remains the fallback. */
function hierarchyLead(graph: MermaidGraph, options: LayoutEngineOptions, style: ResolvedRenderStyle, recipes: readonly GraphCandidateRecipe[]): LayoutCandidateLead | undefined {
  const trust = layoutEnvFlag('APL_TRUST_HIERARCHY_PREDICTION')
  if (!trust && !layoutEnvFlag('APL_PREDICT_HIERARCHY')) return undefined
  const index = recipes.findIndex(recipe => recipe.strategy === 'separate-hierarchy' && recipe.qualityAlternative === true)
  return index > 0 && predictsSeparateHierarchy(graph, graphPlacementSetup(options).opts, style) ? { index, accept: trust ? 'certified' : 'clean' } : undefined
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

/** Actual title-readability preference over genuine group handles. Source
 * title preparation, lookup/short-circuit order and half-pixel guard stay here. */
export function groupsNarrowerThanTitlesBy<Group>(groups: readonly Group[], graph: MermaidGraph, style: ResolvedRenderStyle, read: { id(group: Group): string; width(group: Group): number; children(group: Group): readonly Group[] }): boolean {
  return groups.some(group => {
    const subgraph = findSubgraph(graph.subgraphs, read.id(group))
    return (subgraph !== undefined && read.width(group) + 0.5 < groupTitleWidth(subgraph, style, graphGroupTitleBlocks(graph, style).get(subgraph.id)))
      || groupsNarrowerThanTitlesBy(read.children(group), graph, style, read)
  })
}
