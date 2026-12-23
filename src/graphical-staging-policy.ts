import type { ResolvedRenderRequest } from './render-contract.ts'
import { resolvedRenderExecutionPlanOf } from './render-contract.ts'
import { isOwnedFamily } from './experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend } from './scene/backend.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { directDrawingOf, originalDirectDrawingOf } from './scene/drawing.ts'
import type { FamilyDescriptor } from './agent/families.ts'

type StagingFamilyHooks = Pick<FamilyDescriptor, 'layout' | 'lowerScene'>
export interface GraphicalStagingHooks {
  readonly flowchart: StagingFamilyHooks | undefined
  readonly state: StagingFamilyHooks | undefined
  readonly swimlane?: StagingFamilyHooks
}

/** The outputs a staged writer serves: SVG, and PNG, which rasterises the
 * SVG the writer draws (Basalt plan decision 19). */
export function graphicalStagingOutput(request: ResolvedRenderRequest): boolean {
  return request.output === 'svg' || request.output === 'png'
}

/** The original predicate, using the genuine hooks already loaded by a family. */
export function originalGraphicalStagingEligibleFor(request: ResolvedRenderRequest, expected: GraphicalStagingHooks): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  if (!graphicalStagingOutput(request) || plan.mode !== 'scene' || sceneAssertionsEnabled(request)
    || !isOwnedFamily(family) || plan.backend?.inputName !== 'default' || !isOriginalEnrolledDefaultBackend(plan.backend.backend)) return false
  const hooks = family.id === 'flowchart' ? expected.flowchart : family.id === 'state' ? expected.state : family.id === 'swimlane' ? expected.swimlane : undefined
  if (!hooks || family.layout !== hooks.layout || family.lowerScene !== hooks.lowerScene) return false
  const producer = directDrawingOf(family.lowerScene)
  return producer !== undefined && producer === originalDirectDrawingOf(family.lowerScene)
}

