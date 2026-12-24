import { applyOutputSecurityPolicy, type OutputSecurityResult } from '../output-security.ts'
import { measureRenderStage } from '../render-stages.ts'
import { certificationMayRefuse } from './certification-ask.ts'
import { canonicalTextDigest, resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { paintFailureIsDrawable, type PaintLayoutCertification } from '../scene/paint-certification.ts'
import { assertFinalSvgByteBudget } from '../scene/scene-validation-core.ts'

/** The last step of both graphical finishes: walk the bytes about to be
 * returned, then hold them to the final byte limit. Our own drawings are
 * walked too, not trusted by their writer's account: strict must refuse, and
 * default report, an external reference whatever let it into the bytes. */
export function secureFinalGraphicalSvg(request: ResolvedRenderRequest, svg: string): OutputSecurityResult {
  // Raster outputs are offline artifacts in every caller mode. This is an
  // output-only projection: the shared request receipt retains authored
  // security intent, while no native/WASM/browser rasterizer can receive a
  // fetching reference from a conditional host backend.
  const mode = request.output === 'png' ? 'strict' : request.renderOptions.security
  const secured = measureRenderStage('svg-security', () => applyOutputSecurityPolicy(svg, mode))
  assertFinalSvgByteBudget(secured.svg, 'final SVG output')
  return secured
}

/** The palette a drawing for this output is written with. A PNG cannot
 * consume a remote CSS @import, so a raster drawing has the font import off.
 * Output-only: the request and its appearance receipt keep the authored value. */
export function graphicalOutputColors(request: ResolvedRenderRequest): ResolvedRenderRequest['appearance']['colors'] {
  const colors = request.appearance.colors
  return request.output === 'png' && colors.embedFontImport !== false ? { ...colors, embedFontImport: false } : colors
}

/** Internal receipt digest for completed graphical bytes. */
export function renderedSvgDigest(value: unknown): string {
  assertFinalSvgByteBudget(value, 'graphical projection digest input')
  return canonicalTextDigest(JSON.stringify(value))
}

/** The one render decision on a final paint proof. Strict layout safety needs
 * a passed proof. Under report safety only a caller who asked with `refuse`
 * (verify, the edit gate, an explicit CLI or MCP ask) is refused a failed
 * default-backend proof, and only
 * when paint may be clipped; other failures (covered text or markers, a
 * connector across a card, text past its region) render and verify reports
 * them (see `reportedPaintFailure`), as rough backends already rendered. */
export function paintCertificationRefuses(request: ResolvedRenderRequest, certification: PaintLayoutCertification): boolean {
  if (request.renderOptions.layoutSafety === 'strict') return certification.status !== 'passed'
  return certificationMayRefuse() && certification.status === 'failed' && resolvedRenderExecutionPlanOf(request).backend?.inputName === 'default' && !paintFailureIsDrawable(certification)
}

