import { applyOutputSecurityPolicy, type OutputSecurityResult } from '../output-security.ts'
import { measureRenderStage } from '../render-stages.ts'
import { certificationMayRefuse } from './certification-ask.ts'
import { canonicalTextDigest, resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { paintFailureIsDrawable, type PaintLayoutCertification } from '../scene/paint-certification.ts'
import { assertFinalSvgByteBudget } from '../scene/scene-validation-core.ts'

/** Bytes Basalt's one-pass writer wrote (plan decision 64). Only the writer
 * holds the mint: it claims it as its module loads, and the mint is handed out
 * once, so no other producer, host or option can make one. Ownership belongs
 * to the minted object, not to equal bytes: a copy or a changed document is
 * not the writer's. */
export interface OnePassWriterSvg { readonly svg: string }
const writerOutputs = new WeakSet<OnePassWriterSvg>()
let writerMint: (<T extends OnePassWriterSvg>(output: T) => Readonly<T>) | undefined = output => {
  const owned = Object.freeze(output)
  writerOutputs.add(owned)
  return owned
}
/** The writer's mint, once. A second claim throws: had another module taken
 * it first, the writer would fail as it loads, not render unscanned bytes. */
export function claimOnePassWriterMint(): <T extends OnePassWriterSvg>(output: T) => Readonly<T> {
  const mint = writerMint
  if (!mint) throw new Error('The one-pass writer mint is already claimed')
  writerMint = undefined
  return mint
}

/** The last step of both graphical finishes: walk the bytes about to be
 * returned, then hold them to the final byte limit. Strict must refuse, and
 * default report, an external reference whatever let it into the bytes, so
 * every producer's bytes are walked, with one exception: in default mode the
 * one-pass writer's own output is not, because the writer escapes every value
 * through one typed attribute writer and values are checked at admission
 * (plan decisions 55 and 64). Its bytes still meet the byte limit. */
export function secureFinalGraphicalSvg(request: ResolvedRenderRequest, output: string | OnePassWriterSvg): OutputSecurityResult {
  // Raster outputs are offline artifacts in every caller mode. This is an
  // output-only projection: the shared request receipt retains authored
  // security intent, while no native/WASM/browser rasterizer can receive a
  // fetching reference from a conditional host backend.
  const mode = request.output === 'png' ? 'strict' : request.renderOptions.security
  const svg = typeof output === 'string' ? output : output.svg
  const secured = measureRenderStage('svg-security', () => mode !== 'strict' && typeof output !== 'string' && writerOutputs.has(output)
    ? { svg, diagnostics: [] } : applyOutputSecurityPolicy(svg, mode))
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

