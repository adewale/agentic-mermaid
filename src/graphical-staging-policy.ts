import type { ResolvedRenderRequest } from './render-contract.ts'
import { resolvedRenderExecutionPlanOf } from './render-contract.ts'
import { isOwnedFamily } from './experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend } from './scene/backend.ts'

/** The outputs a staged writer serves: SVG, and PNG, which rasterises the
 * SVG the writer draws (Basalt plan decision 19). */
export function graphicalStagingOutput(request: ResolvedRenderRequest): boolean {
  return request.output === 'svg' || request.output === 'png'
}

/** Whether a staged SVG writer installed for the request's family may serve
 * it: the default look, drawn by the built-in backend. It lowers no Scene, so
 * it declines a strict request, which needs its Scene checked. Each
 * installed writer's `eligible` asks it first. Verify draws on the positioned
 * path and asks no writer; whether a writer draws what verify keeps is asked
 * of the writers' own decisions (stagedWriterDrawing). A replaced or extension
 * family is not an owned one. */
export function graphicalStagingEligible(request: ResolvedRenderRequest): boolean {
  const { family, mode, backend } = resolvedRenderExecutionPlanOf(request)
  return isOwnedFamily(family) && graphicalStagingOutput(request) && mode === 'scene'
    && request.renderOptions.layoutSafety !== 'strict' && backend?.inputName === 'default' && isOriginalEnrolledDefaultBackend(backend.backend)
}
