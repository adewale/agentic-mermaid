import type { ResolvedRenderRequest } from './render-contract.ts'
import { resolvedRenderExecutionPlanOf } from './render-contract.ts'
import { isOwnedFamily } from './experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend } from './scene/backend.ts'
import { sceneChecksRequested } from './scene/assertions.ts'

/** The outputs a staged writer serves: SVG, and PNG, which rasterises the
 * SVG the writer draws (Basalt plan decision 19). */
export function graphicalStagingOutput(request: ResolvedRenderRequest): boolean {
  return request.output === 'svg' || request.output === 'png'
}

/** Whether Basalt's staged SVG writer for the built-in `families` may serve
 * the request: the default look, drawn by the built-in backend. It lowers no
 * Scene, so it declines a request that needs its Scene checked (verify,
 * strict). A replaced or extension family is not an owned one. */
export function graphicalStagingEligible(request: ResolvedRenderRequest, ...families: readonly string[]): boolean {
  const { family, mode, backend } = resolvedRenderExecutionPlanOf(request)
  return families.includes(family.id) && isOwnedFamily(family) && graphicalStagingOutput(request) && mode === 'scene'
    && !sceneChecksRequested(request) && backend?.inputName === 'default' && isOriginalEnrolledDefaultBackend(backend.backend)
}
