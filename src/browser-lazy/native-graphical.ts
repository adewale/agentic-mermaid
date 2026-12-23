import type { ResolvedRenderRequest } from '../render-contract.ts'
import { originalGraphicalStagingEligibleFor, type GraphicalStagingHooks } from '../graphical-staging-policy.ts'
import type { StagedGraphicalRenderer } from '../render-options-snapshot.ts'

/** No native fetch for a request that the original selector must decline. */
export async function resolveNativeGraphicalRendererFor(request: ResolvedRenderRequest, expected: GraphicalStagingHooks, load: () => Promise<StagedGraphicalRenderer> = loadNativeGraphicalRenderer): Promise<StagedGraphicalRenderer | null> {
  if (!originalGraphicalStagingEligibleFor(request, expected)) return null
  return load()
}

/** The actual family-owned native dependency, shared by Flowchart and State. */
export async function loadNativeGraphicalRenderer(): Promise<StagedGraphicalRenderer> {
  return (await import('../basalt/graph/public-staging.ts')).renderStagedGraph
}
