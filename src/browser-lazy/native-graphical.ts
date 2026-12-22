import type { ResolvedRenderRequest } from '../render-contract.ts'
import { originalGraphicalStagingEligibleFor, type GraphicalStagingHooks } from '../graphical-staging-policy.ts'
import type { StagedGraphicalRenderer } from '../graphical-staging-slot.ts'

/** No native fetch for a request that the original selector must decline. */
export async function resolveNativeGraphicalRendererFor(request: ResolvedRenderRequest, expected: GraphicalStagingHooks): Promise<StagedGraphicalRenderer | null> {
  if (!originalGraphicalStagingEligibleFor(request, expected)) return null
  const render = await loadNativeGraphicalRenderer()
  // Eligibility before acquisition admits this attempt. Its actual operation
  // may throw, but must not subsequently decline to the legacy renderer.
  return (request, diagnostics) => {
    const result = render(request, diagnostics)
    if (result === undefined) throw new TypeError('Unsupported internal Basalt staging: graphical hooks changed during the request')
    return result
  }
}

/** The actual family-owned native dependency, shared by Flowchart and State. */
export async function loadNativeGraphicalRenderer(): Promise<StagedGraphicalRenderer> {
  return (await import('../basalt/graph/public-staging.ts')).renderStagedGraph
}
