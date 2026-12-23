import '../../scene/default-backend.ts'
import { prepareRenderInput } from '../../agent/render-input.ts'
import type { ParsedDiagram } from '../../agent/types.ts'
import { resolveRenderRequestForExecution, type RenderExecutionResolutionOptions } from '../../render-contract.ts'
import type { RenderOptions } from '../../types.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { routeGraphRequest, type RouteGraphRequest, type RouteGraphProducer, type RouteProduction } from './resolved-produce.ts'

export { withResolvedRouteGraphRequest } from './resolved-produce.ts'
export type { RouteProductionOptions, ProducedRoute, RouteProduction, RouteGraphProducer, RouteGraphRequest } from './resolved-produce.ts'

/** Canonical request admission only. The actual graph parser, text, marker and
 * producer scopes begin only when its genuine continuation is invoked. */
export function withRouteGraphRequest<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (request: RouteGraphRequest) => T): T {
  return use(resolveRouteGraphRequest(input, options, resolution))
}

export function withRouteGraphProducer<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (producer: RouteGraphProducer) => T): T {
  return resolveRouteGraphRequest(input, options, resolution).withProducer(use)
}

/** The actual optional search stays in its canonical source/request scope. */
export function withRouteGraphCandidateSearch<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions,
  place: (producer: RouteGraphProducer) => RouteProduction, read: ViewportSearchRead<RouteProduction, number>, use: (selected: RouteProduction) => T): T {
  return resolveRouteGraphRequest(input, options, resolution).withViewportCandidateSearch(place, read, use)
}

function resolveRouteGraphRequest(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions): RouteGraphRequest {
  const prepared = prepareRenderInput(input), request = resolveRenderRequestForExecution(prepared.source, options, 'svg', undefined, { ...resolution, ...prepared.resolutionOptions })
  return routeGraphRequest(request)
}
