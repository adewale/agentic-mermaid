import type { FinalSourceValue } from '../../layout/positioned-values.ts'
import type { NormalizedMermaidSource } from '../../mermaid-source.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'

/** Serves a family's final layout result and the projection its final family
 * check certified, or declines with undefined. The result never travels
 * without that projection, so every consumer reads the certified one. Only the
 * Basalt Scene adapter installs one. */
export type StagedGraphLayout = (request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource>) => Required<FinalSourceValue> | undefined

// This module imports nothing at run time, so the positioning seam can ask
// for a staged layout without loading Basalt into every family's bundle.
let selected: StagedGraphLayout | undefined
// The graph-kit switch's layout (render-options-snapshot.ts), installed by the
// synchronous entries' Basalt kit; it serves only while the switch is on.
let installed: StagedGraphLayout | undefined

export function stagedGraphLayout(): StagedGraphLayout | undefined { return selected ?? installed }

/** Install the graph-kit switch's layout: the Scene adapter, consulted by
 * positioned consumers when no private scope selected another. */
export function installGraphKitLayout(layout: StagedGraphLayout): void { installed = layout }

/** Private, synchronous and default-off. No public option selects it. */
export function withStagedGraphLayout<T>(next: StagedGraphLayout, run: () => T): T {
  const previous = selected
  selected = next
  try {
    return run()
  } finally {
    selected = previous
  }
}
