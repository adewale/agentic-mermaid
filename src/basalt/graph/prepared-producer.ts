import type { MermaidGraph } from '../../types.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { withRouteMarkerCache } from '../../layout/route-marker-clearance.ts'
import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import { anticipateCrossingCounts } from '../../shared/edge-crossings.ts'
import { graphPlacementSetup } from './place/setup.ts'
import { graphWithLayoutLinkCurves, prepareGraphLayoutText } from './place/candidates.ts'
import { createPreparedRouteProductions } from './production.ts'

export type RouteProductionOptions = Parameters<typeof graphPlacementSetup>[0]

/** The route producer for one prepared source graph under the caller's text
 * measurement scope: the source's link curves, its work bounds, prepared
 * text, the marker cache and the layout-optimization budget, as the original
 * ELK graph layout runs them. Any graph family that lays out through the
 * ordinary ELK graph pipeline (flowchart, state, agentflow, usecase) uses it.
 * Only the SVG writer reads the request; a layout alone has none. */
export function withPreparedRouteProducer<Value, Request extends ResolvedRenderRequest | undefined>(source: MermaidGraph, familyOptions: RouteProductionOptions, request: Request,
  use: (producer: ReturnType<typeof createPreparedRouteProductions<Request>>) => Value): Value {
  // Source link curves precede marker execution and source text projection.
  const curved = graphWithLayoutLinkCurves(source), optimization = layoutOptimization(Boolean(familyOptions.graphLayout?.quality || familyOptions.graphLayout?.viewport))
  const prepare = (): Value => {
    assertMermaidGraphWork(curved)
    anticipateCrossingCounts(curved.edges.reduce((visible, edge) => edge.style === 'invisible' ? visible : visible + 1, 0))
    const style = graphPlacementSetup(familyOptions).style, graph = prepareGraphLayoutText(curved, style)
    return use(createPreparedRouteProductions(graph, familyOptions, style, request, optimization))
  }
  return withRouteMarkerCache(() => optimization ? optimization.withLayoutOptimizationBudget(curved, familyOptions.graphLayout, prepare) : prepare())
}
