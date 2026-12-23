/** The graph engine's placement lifecycle for families that finish with
 * their own stages: ELK placement, bounded candidate selection and
 * post-selection text retention, read live from the selected candidate. */
import { graphCandidatePolicy, groupsNarrowerThanTitlesBy } from '../../layout-engine.ts'
import { selectLayoutCandidateValues } from '../../layout/certification.ts'
import { retainGraphTextRead } from '../../layout/graph-measurement.ts'
import { resolveRenderStyle } from '../../styles.ts'

import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import type { MeasuredTextTable } from '../../shared/measured-text.ts'
import type { MermaidGraph, PositionedNode, PositionedGroup } from '../../types.ts'
import { createRouteCandidateRead } from './candidate-read.ts'
import { withPlacementRouteProductions, type ProducedRouteGeometry } from './production.ts'
import type { RouteDrawingInputs } from './route/model.ts'
import type { RouteProductionOptions } from './produce.ts'

type PlacementFacts = ReturnType<ReturnType<typeof createRouteCandidateRead>['facts']>
type NodeText = Pick<PositionedNode, 'label' | 'labelContent' | 'labelBlock' | 'icon' | 'iconFallbackBlock'>
type GroupText = Pick<PositionedGroup, 'label' | 'labelContent' | 'labelBlock' | 'concurrencyRegion' | 'headerMinHeight' | 'headerHeight'>
export interface FamilyPlacement extends PlacementFacts { readonly drawing: RouteDrawingInputs; readonly text: { readonly nodes: readonly NodeText[]; readonly groups: readonly GroupText[] }; readonly measured: MeasuredTextTable }

/** Actual family-placement lifecycle, for a family that places through the
 * graph engine and finishes with its own stages (Swimlane, Architecture). The
 * temporary ordinary routes influence source candidate selection, then only
 * this live node/group read is consumed by the family. No route receipt or
 * construction claim crosses that boundary. */
export function withFamilyPlacement<T>(graph: MermaidGraph, options: RouteProductionOptions,
  use: (placement: FamilyPlacement) => T): T {
  assertMermaidGraphWork(graph)
  return withPlacementRouteProductions(graph, options, producer => {
    const { facts, authority } = createRouteCandidateRead(producer)
    const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.text, producer.options.layoutCost)
    const preferNext = (handle: ProducedRouteGeometry): boolean => { const value = facts(handle); return groupsNarrowerThanTitlesBy(value.input.groupRoots, producer.graph, producer.style, producer.text, {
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
    {
      const drawing = (value.produced.state).drawing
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
      }, style, producer.text)
      return use({ ...value, drawing, text: { nodes, groups }, measured: producer.text })
    }
  })
}
