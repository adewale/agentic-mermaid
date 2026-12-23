import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import { withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import type { ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import { isOwnedFamily } from '../../../experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend } from '../../../scene/backend.ts'
import { sceneAssertionsEnabled } from '../../../scene/assertions.ts'
import { graphicalStagingOutput } from '../../../graphical-staging-policy.ts'
import { directDrawingOf, originalDirectDrawingOf } from '../../../scene/drawing.ts'
import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { withRequestLayoutOptimization } from '../../../positioning.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { withRenderStageContinuation } from '../../../render-stages.ts'
import { BLOCK_SVG_HOOKS } from '../../../svg-family-hooks/block.ts'
import { lowerBlockDrawing, projectBlockPositioned } from '../../../block/renderer.ts'
import { checkFamilyView, writeFamilyDrawing } from '../direct-drawing.ts'
import { layoutBasaltBlock, positionedBlockView } from './positioned.ts'

/** Internal selection for the Block family, not wired into any public
 * entry: a request it serves runs this request path; any other request, or
 * one it declines, keeps the original path. */
export function withBasaltBlockSvg<T>(run: () => T): T {
  return withStagedGraphicalRenderer(renderStagedBlock, run)
}

/** The original staging predicate, for the Block family's own hooks. */
export function blockStagingEligible(request: ResolvedRenderRequest): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  if (!graphicalStagingOutput(request) || plan.mode !== 'scene' || sceneAssertionsEnabled(request)
    || !isOwnedFamily(family) || plan.backend?.inputName !== 'default' || !isOriginalEnrolledDefaultBackend(plan.backend.backend)) return false
  if (family.id !== 'block' || family.layout !== BLOCK_SVG_HOOKS.layout || family.lowerScene !== BLOCK_SVG_HOOKS.lowerScene) return false
  if (request.renderOptions.layoutSafety === 'strict') return false
  const producer = directDrawingOf(family.lowerScene)
  return producer !== undefined && producer === originalDirectDrawingOf(family.lowerScene)
}

export function renderStagedBlock(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  return blockStagingEligible(request) ? renderBlockSvg(request, diagnostics) : undefined
}

/** One cold Block render of an eligible request: the family's parse (with
 * the frontmatter title and accessibility text), its grid placement and
 * connector routing on the slab through the placed-graph kit, the final
 * family check as `block` over the view read from the slab, the family
 * drawing on the direct writer and its paint certification. No cache is
 * read or written. */
export function renderBlockSvg(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request)
  const placed = withRenderStageContinuation('layout', closeLayout => withRequestLayoutOptimization(request, () => withTextMeasurementExecution(plan.textMeasurement, () => {
    const positioned = positionedBlockView(layoutBasaltBlock(effectiveFamilyLayoutContext(request)))
    const checked = checkFamilyView(request, 'block', () => projectBlockPositioned({ positioned, options: {} }), () => undefined)
    closeLayout()
    return { positioned, checked }
  })))
  return writeFamilyDrawing(request, diagnostics, lowerBlockDrawing, placed.positioned, placed.checked)
}
