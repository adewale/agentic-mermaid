import type { StagedGraphicalRenderer } from '../render-options-snapshot.ts'

/** Basalt for Flowchart and State. Loading the module installs the Scene
 * adapter, which serves the requests the staged writer declines (sketch
 * looks, strict), so every request of the two families fetches it. */
export async function loadNativeGraphicalRenderer(): Promise<StagedGraphicalRenderer> {
  return (await import('../basalt/flowchart-state.ts')).renderStagedGraph
}
