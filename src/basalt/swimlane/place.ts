import { graphCandidatePolicy, groupsNarrowerThanTitlesBy } from '../../layout-engine.ts'
import { selectLayoutCandidateValues } from '../../layout/certification.ts'
import { retainGraphTextRead } from '../../layout/graph-measurement.ts'
import { resolveRenderStyle } from '../../styles.ts'
import { readRouteDrawingInputs, type RouteDrawingInputs } from '../graph/route/model.ts'
import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import type { MermaidGraph, PositionedNode, PositionedGroup } from '../../types.ts'
import { createRouteCandidateRead } from '../graph/candidate-read.ts'
import { withPlacementRouteProductions } from '../graph/production.ts'
import type { RouteProduction, RouteProductionOptions } from '../graph/produce.ts'

type PlacementFacts = ReturnType<ReturnType<typeof createRouteCandidateRead>['facts']>
type NodeText = Pick<PositionedNode, 'label' | 'labelContent' | 'labelBlock' | 'icon' | 'iconFallbackBlock'>
type GroupText = Pick<PositionedGroup, 'label' | 'labelContent' | 'labelBlock' | 'concurrencyRegion' | 'headerMinHeight' | 'headerHeight'>
export interface SwimlanePlacement extends PlacementFacts { readonly drawing: RouteDrawingInputs; readonly text: { readonly nodes: readonly NodeText[]; readonly groups: readonly GroupText[] } }

/** Actual family-placement lifecycle. The temporary ordinary routes influence
 * source candidate selection, then only this live node/group read is consumed
 * by Swimlane. No route receipt or construction claim crosses that boundary. */
export function withSwimlanePlacement<T>(graph: MermaidGraph, options: RouteProductionOptions,
  use: (placement: SwimlanePlacement) => T): T {
  assertMermaidGraphWork(graph)
  return withPlacementRouteProductions(graph, options, producer => {
    const { facts, checked, authority } = createRouteCandidateRead(producer)
    const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
    const preferNext = (handle: RouteProduction): boolean => checked(handle, value => groupsNarrowerThanTitlesBy(value.input.groupRoots, producer.graph, producer.style, {
      id: at => value.input.groups[at]!.id,
      width: at => value.geometry.boxes.width[value.input.groups[at]!.box]!,
      children: at => value.input.groups[at]!.children,
    }))
    const candidates = policy.recipes.map(recipe => ({ strategy: recipe.strategy,
      produce: () => producer.produce(recipe.options(), policy.reuse), preferNext, detoured: () => false,
      ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
    }))
    const selection = selectLayoutCandidateValues(authority, candidates, undefined, 'placement', policy.allowUncertified)
    const selected = 'uncertified' in selection ? selection.uncertified.positioned : selection.selected.positioned
    authority.retainMembership(selected)
    return checked(selected, value => {
      const drawing = readRouteDrawingInputs(value.produced.state)
      const nodes: NodeText[] = drawing.nodes.map(row => ({ label: row.source.label, labelContent: row.source.labelContent,
        labelBlock: row.labelBlock, icon: row.source.icon, iconFallbackBlock: row.iconFallbackBlock }))
      const groups: GroupText[] = value.input.groups.map((row, at) => ({ label: row.label, labelContent: row.labelContent,
        labelBlock: row.labelBlock, concurrencyRegion: row.concurrencyRegion, headerMinHeight: drawing.groups[at]!.source.headerMinHeight, headerHeight: row.headerHeight }))
      // This is the source placement wrapper's post-selection retention, with
      // no generic route/receipt returned to the family. Header height is
      // deliberately recomputed even when all blocks were already retained.
      const style = resolveRenderStyle(options, undefined, options.styleFace)
      retainGraphTextRead<number, NodeText, number>({ nodes: () => nodes.map((_, at) => at), edges: () => [], groups: () => value.input.groupRoots,
        node: at => nodes[at]!, edge: edge => edge, group: at => groups[at]!, children: at => value.input.groups[at]!.children,
        nodeBlock(at, block) { nodes[at]!.labelBlock = block }, iconBlock(at, block) { nodes[at]!.iconFallbackBlock = block },
        edgeBlock(edge, block) { edge.labelBlock = block }, groupBlock(at, block) { groups[at]!.labelBlock = block }, groupHeader(at, height) { groups[at]!.headerHeight = height },
      }, style)
      drawing.verify()
      return use({ ...value, drawing, text: { nodes, groups } })
    })
  })
}
