import { isOriginalEnrolledDefaultBackend } from '../scene/backend.ts'
import { isOwnedFamily } from '../experimental/owned-family.ts'
import { applyOutputSecurityPolicy, applyWrittenOutputSecurityPolicy } from '../output-security.ts'
import { canonicalTextDigest, resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { paintFailureIsDrawable, type PaintLayoutCertification } from '../scene/paint-certification.ts'
import { assertFinalSvgByteBudget } from '../scene/scene-validation-core.ts'

/** Original output-only security selection. Preserve the policy function identity. */
export function graphicalOutputSecurityPolicy(family: object, backend: unknown): typeof applyOutputSecurityPolicy {
  return isOwnedFamily(family) && isOriginalEnrolledDefaultBackend(backend) ? applyWrittenOutputSecurityPolicy : applyOutputSecurityPolicy
}

export function graphicalOutputSecurityMode(request: ResolvedRenderRequest): ResolvedRenderRequest['renderOptions']['security'] {
  return request.output === 'png' ? 'strict' : request.renderOptions.security
}

/** Internal receipt digest for completed graphical bytes. */
export function renderedSvgDigest(value: unknown): string {
  assertFinalSvgByteBudget(value, 'graphical projection digest input')
  return canonicalTextDigest(JSON.stringify(value))
}

/** The one render decision on a final paint proof. Strict layout safety needs
 * a passed proof. Report safety refuses a failed default-backend proof only
 * when paint may be clipped; other failures (covered text or markers, a
 * connector across a card, text past its region) render and verify reports
 * them (see `reportedPaintFailure`), as rough backends already rendered. */
export function paintCertificationRefuses(request: ResolvedRenderRequest, certification: PaintLayoutCertification): boolean {
  if (request.renderOptions.layoutSafety === 'strict') return certification.status !== 'passed'
  return certification.status === 'failed' && resolvedRenderExecutionPlanOf(request).backend?.inputName === 'default' && !paintFailureIsDrawable(certification)
}

