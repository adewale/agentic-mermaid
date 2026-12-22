import type { ParsedDiagram } from '../../agent/types.ts'
import type { RenderOptions } from '../../types.ts'
import type { RenderExecutionResolutionOptions } from '../../render-contract.ts'
import { withRouteGraphRequest, withRouteGraphCandidateSearch, type RouteGraphProducer } from './produce.ts'
import {
  withCertifiedRouteCandidatesForScope, prepareCertifiedColdRouteGraph,
  writeCertifiedColdRouteGraphForScope, writeCertifiedRouteGraphForScope,
  type RouteCandidatePlan, type CertifiedRouteSelection, type CertifiedRouteSvgResult,
} from './resolved-candidate.ts'

export { finishCertifiedRouteGraphSvg, withResolvedCertifiedRouteGraph } from './resolved-candidate.ts'
export type { RouteCandidatePlan, CertifiedRouteRead, CertifiedRouteSelection, CertifiedRouteLayoutEvidence, CertifiedRouteSvgResult, FinalGraphPublicationData, RouteGraphSvgContinuation } from './resolved-candidate.ts'

/** Supplied candidates still enter through the original raw admission. */
export function withCertifiedRouteCandidates<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions,
  plan: (producer: RouteGraphProducer) => RouteCandidatePlan, use: (selected: CertifiedRouteSelection) => T): T {
  return withRouteGraphRequest(input, options, resolution, scope => withCertifiedRouteCandidatesForScope(scope, plan, use))
}

export function withCertifiedColdRouteGraph<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (selected: CertifiedRouteSelection) => T): T {
  const search = prepareCertifiedColdRouteGraph(use)
  return withRouteGraphCandidateSearch(input, options, resolution, search.place, search.read, search.use)
}

/** Raw finishing keeps its original argument and admission order. */
export function writeCertifiedColdRouteGraphSvg(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions): CertifiedRouteSvgResult {
  if (arguments.length !== 3) throw new TypeError('Certified graph finishing accepts only source, options and execution resolution')
  return withRouteGraphRequest(input, options, resolution, writeCertifiedColdRouteGraphForScope)
}

export function writeCertifiedRouteGraphSvg(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions): CertifiedRouteSvgResult {
  if (arguments.length !== 3) throw new TypeError('Certified graph finishing accepts only source, options and execution resolution')
  return withRouteGraphRequest(input, options, resolution, writeCertifiedRouteGraphForScope)
}
