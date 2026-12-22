import type { ResolvedRenderRequest } from './render-contract.ts'
import { resolvedRenderExecutionPlanOf } from './render-contract.ts'
import { isOwnedFamily } from './experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend } from './scene/backend.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { directDrawingOf, originalDirectDrawingOf } from './scene/drawing.ts'
import { FLOWCHART_SVG_HOOKS } from './svg-family-hooks/flowchart.ts'
import { STATE_SVG_HOOKS } from './svg-family-hooks/state.ts'

/** Original public direct-drawing selection, before native admission. This
 * module is not imported by the default graphical renderer or its slot. */
export function originalGraphicalStagingEligible(request: ResolvedRenderRequest): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  if (request.output !== 'svg' || plan.mode !== 'scene' || sceneAssertionsEnabled(request)
    || !isOwnedFamily(family) || plan.backend?.inputName !== 'default' || !isOriginalEnrolledDefaultBackend(plan.backend.backend)) return false
  const hooks = family.id === 'flowchart' ? FLOWCHART_SVG_HOOKS : family.id === 'state' ? STATE_SVG_HOOKS : undefined
  if (!hooks || family.layout !== hooks.layout || family.lowerScene !== hooks.lowerScene) return false
  const producer = directDrawingOf(family.lowerScene)
  return producer !== undefined && producer === originalDirectDrawingOf(family.lowerScene)
}

/** Mid-request hook replacement is an explicit unsupported staging case.
 * Recheck only where the source invokes observable host callbacks. */
export function assertOriginalGraphicalStaging(request: ResolvedRenderRequest): void {
  if (!originalGraphicalStagingEligible(request)) throw new TypeError('Unsupported internal Basalt staging: graphical hooks changed during the request')
}
