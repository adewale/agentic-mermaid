import { graphCandidatePolicy, groupsNarrowerThanTitlesBy } from '../../layout-engine.ts'
import { selectLayoutCandidateValues } from '../../layout/certification.ts'
import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import type { MermaidGraph } from '../../types.ts'
import { createRouteCandidateRead } from '../graph/candidate-read.ts'
import { withPlacementRouteProductions } from '../graph/production.ts'
import type { RouteProduction, RouteProductionOptions } from '../graph/produce.ts'

/** Actual family-placement lifecycle. The temporary ordinary routes influence
 * source candidate selection, then only this live node/group read is consumed
 * by Swimlane. No route receipt or construction claim crosses that boundary. */
export function withSwimlanePlacement<T>(graph: MermaidGraph, options: RouteProductionOptions,
  use: (placement: ReturnType<ReturnType<typeof createRouteCandidateRead>['facts']>) => T): T {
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
    return checked(selected, use)
  })
}
