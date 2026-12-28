/** The graph engine's placement lifecycle for families that finish with
 * their own stages: ELK placement, bounded candidate selection and
 * post-selection text retention, read live from the selected candidate. */
import { graphCandidatePolicy, groupsNarrowerThanTitlesBy } from './place/candidates.ts'
import { retainLayoutMembership, selectLayoutCandidateValues } from '../../layout/certification.ts'
import { DeferredDependencyError } from '../../layout/certification-error.ts'
import { LayoutPassContractError } from '../../layout/pass.ts'
import { retainGraphTextRead } from '../../layout/graph-measurement.ts'
import { resolveRenderStyle } from '../../styles.ts'

import { assertMermaidGraphWork, DiagramWorkLimitError } from '../../shared/diagram-limits.ts'
import type { MermaidGraph, PositionedNode, PositionedGroup } from '../../types.ts'
import { createRouteCandidateRead } from './candidate-read.ts'
import { measureUnplacedGraph, withPlacementRouteProductions, withUnroutedPlacements, type ProducedRouteGeometry } from './production.ts'
import type { RouteDrawingInputs, RouteStorage } from './route/model.ts'
import type { RouteProductionOptions } from './prepared-producer.ts'

type PlacementFacts = ReturnType<ReturnType<typeof createRouteCandidateRead>['facts']>
type NodeText = Pick<PositionedNode, 'label' | 'labelContent' | 'labelBlock' | 'icon' | 'iconFallbackBlock'>
type GroupText = Pick<PositionedGroup, 'label' | 'labelContent' | 'labelBlock' | 'concurrencyRegion' | 'headerMinHeight' | 'headerHeight'>
interface PlacementText { readonly nodes: readonly NodeText[]; readonly groups: readonly GroupText[] }
export interface FamilyPlacement extends PlacementFacts { readonly drawing: RouteDrawingInputs; readonly text: PlacementText }
/** A placement chosen without routes: its live rows, text and membership. */
export interface UnroutedPlacement { readonly graph: Readonly<MermaidGraph>; readonly state: RouteStorage; readonly text: PlacementText; readonly membership: ReadonlyMap<number, readonly string[]> }

/** Actual family-placement lifecycle, for a family that places through the
 * graph engine and finishes with its own stages (Architecture). The
 * temporary ordinary routes influence source candidate selection, then only
 * this live node/group read is consumed by the family. No route receipt or
 * construction claim crosses that boundary. */
export function withFamilyPlacement<T>(graph: MermaidGraph, options: RouteProductionOptions,
  use: (placement: FamilyPlacement) => T): T {
  assertMermaidGraphWork(graph)
  return withPlacementRouteProductions(graph, options, producer => {
    const { facts, authority } = createRouteCandidateRead(producer)
    const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
    const preferNext = (handle: ProducedRouteGeometry): boolean => { const value = facts(handle); return groupsNarrowerThanTitlesBy(value.input.groupRoots, producer.graph, producer.style, {
      id: at => value.input.groups[at]!.id,
      width: at => value.geometry.boxes.width[value.input.groups[at]!.box]!,
      children: at => value.input.groups[at]!.children,
    }) }
    const candidates = policy.recipes.map(recipe => ({ strategy: recipe.strategy,
      produce: () => producer.produce(recipe.options(), policy.reuse), preferNext, detoured: () => false,
      ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
    }))
    const selection = selectLayoutCandidateValues(authority, candidates, undefined, 'placement', policy.allowUncertified)
    const selected = 'uncertified' in selection ? selection.uncertified.positioned : selection.selected.positioned
    authority.retainMembership(selected)
    const value = facts(selected)
    return use({ ...value, drawing: value.produced.state.drawing, text: retainedPlacementText(value.produced.state, options) })
  })
}

/** Placement for a family that routes every edge itself and certifies that
 * drawing (Swimlane and simple Architecture graphs): the first candidate that can be
 * placed and whose groups are wide enough for their titles, else the first
 * that can be placed. No route is drawn or judged here. */
export function withUnroutedPlacement<T>(graph: MermaidGraph, options: RouteProductionOptions, use: (placement: UnroutedPlacement) => T, stop: 'placement' | 'boxes' = 'placement'): T {
  assertMermaidGraphWork(graph)
  return withUnroutedPlacements(graph, options, producer => {
    const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
    let first: RouteStorage | undefined, state: RouteStorage | undefined, failure: unknown
    for (const recipe of policy.recipes) {
      let candidate: RouteStorage
      try { candidate = producer.placed(recipe.options(), policy.reuse, stop) }
      catch (error) {
        if (error instanceof LayoutPassContractError || error instanceof DiagramWorkLimitError || error instanceof DeferredDependencyError) throw error
        failure ??= error
        continue
      }
      first ??= candidate
      const { groups, groupRoots, geometry } = candidate.final
      if (groupsNarrowerThanTitlesBy(groupRoots, producer.graph, producer.style, { id: at => groups[at]!.id, width: at => geometry.boxes.width[groups[at]!.box]!, children: at => groups[at]!.children })) continue
      state = candidate
      break
    }
    state ??= first
    if (!state) throw failure
    return use(unroutedPlacement(producer.graph, state, options))
  })
}

/** The nodes and groups of a graph its family arranges itself (a Swimlane lane
 * whose every group holds a task; owner decision 67): sizes, header heights,
 * text and membership. Every box is at the origin and a group's has no size. */
export function withMeasuredGraph<T>(graph: MermaidGraph, options: RouteProductionOptions, use: (placement: UnroutedPlacement) => T): T {
  assertMermaidGraphWork(graph)
  return use(unroutedPlacement(graph, measureUnplacedGraph(graph, options), options))
}

function unroutedPlacement(graph: MermaidGraph, state: RouteStorage, options: RouteProductionOptions): UnroutedPlacement {
  const { groups, groupRoots } = state.final, membership = new Map<number, readonly string[]>()
  retainLayoutMembership(graph, { groups: groupRoots, groupId: at => groups[at]!.id, children: at => groups[at]!.children, membership: at => membership.get(at) ?? groups[at]!.nodeIds, retainMembership: (at, members) => { membership.set(at, members) } })
  return { graph, state, text: retainedPlacementText(state, options), membership }
}

/** The placement wrapper's post-selection text retention. Header height is
 * deliberately recomputed even when all blocks were already retained. */
function retainedPlacementText({ drawing, final: input }: RouteStorage, options: RouteProductionOptions): PlacementText {
  const nodes: NodeText[] = drawing.nodes.map(row => ({ label: row.source.label, labelContent: row.source.labelContent,
    labelBlock: row.labelBlock, icon: row.source.icon, iconFallbackBlock: row.iconFallbackBlock }))
  const groups: GroupText[] = input.groups.map((row, at) => ({ label: row.label, labelContent: row.labelContent,
    labelBlock: row.labelBlock, concurrencyRegion: row.concurrencyRegion, headerMinHeight: drawing.groups[at]!.source.headerMinHeight, headerHeight: row.headerHeight }))
  retainGraphTextRead<number, NodeText, number>({ nodes: () => nodes.map((_, at) => at), edges: () => [], groups: () => input.groupRoots,
    node: at => nodes[at]!, edge: edge => edge, group: at => groups[at]!, children: at => input.groups[at]!.children,
    nodeBlock(at, block) { nodes[at]!.labelBlock = block }, iconBlock(at, block) { nodes[at]!.iconFallbackBlock = block },
    edgeBlock(edge, block) { edge.labelBlock = block }, groupBlock(at, block) { groups[at]!.labelBlock = block }, groupHeader(at, height) { groups[at]!.headerHeight = height },
  }, resolveRenderStyle(options, undefined, options.styleFace))
  return { nodes, groups }
}
