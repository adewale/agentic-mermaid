import type { ResolvedRenderRequest } from '../render-contract.ts'
import { originalGraphicalStagingEligibleFor, type GraphicalStagingHooks } from '../graphical-staging-policy.ts'
import type { StagedGraphicalRenderer } from '../render-options-snapshot.ts'

/** No fetch for a Swimlane request ('kit') its staged writer must decline. */
export async function resolveNativeGraphicalRendererFor(request: ResolvedRenderRequest, expected: GraphicalStagingHooks, load: () => Promise<StagedGraphicalRenderer>): Promise<StagedGraphicalRenderer | null> {
  if (!originalGraphicalStagingEligibleFor(request, expected)) return null
  return load()
}

/** Basalt for Flowchart and State. Loading the module installs the Scene
 * adapter, which serves the requests the staged writer declines (sketch
 * looks, strict), so every request of the two families fetches it. */
export async function loadNativeGraphicalRenderer(): Promise<StagedGraphicalRenderer> {
  return (await import('../basalt/flowchart-state.ts')).renderStagedGraph
}
