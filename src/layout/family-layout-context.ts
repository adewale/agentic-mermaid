import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import type { NormalizedMermaidSource } from '../mermaid-source.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { reservePaintMargin } from '../scene/paint-margin.ts'

/** The actual family execution inputs. Admission/receipts retain the authored
 * padding; every layout consumes the existing reserved paint margin instead. */
export function effectiveFamilyLayoutContext(request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource> = request.source): FamilyLayoutContext {
  const descriptor = resolvedRenderExecutionPlanOf(request).family
  const resolved = resolvedFamilyRenderContextOf(request)
  return {
    source,
    // Every family's canvas padding keeps the paint backends' margin.
    renderOptions: reservePaintMargin(resolved.renderOptions),
    ...(resolved.styleFace ? { styleFace: resolved.styleFace } : {}),
    ...(descriptor.layoutReadsPaintBackend && resolved.paintBackendId ? { paintBackendId: resolved.paintBackendId } : {}),
    ...(resolved.familyConfig ? { familyConfig: resolved.familyConfig } : {}),
    ...(resolved.familyAppearance ? { familyAppearance: resolved.familyAppearance } : {}),
  }
}
