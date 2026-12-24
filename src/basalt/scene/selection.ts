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
// The default for Flowchart and State (basalt/flowchart-state.ts installs the
// Scene adapter), consulted while the graph-kit switch selects Basalt.
let installed: { layout: StagedGraphLayout; active: () => boolean } | undefined

export function stagedGraphLayout(): StagedGraphLayout | undefined {
  return selected ?? (installed?.active() ? installed.layout : undefined)
}

/** Install the default staged layout, served while `active()` holds and no
 * private scope selected another. */
export function installStagedGraphLayout(layout: StagedGraphLayout, active: () => boolean): void { installed = { layout, active } }

/** Private and synchronous. No public option selects it. */
export function withStagedGraphLayout<T>(next: StagedGraphLayout, run: () => T): T {
  const previous = selected
  selected = next
  try {
    return run()
  } finally {
    selected = previous
  }
}

/** The private layout selection now in force, to restore around a later
 * render of the same request. */
export function captureStagedGraphLayoutScope(): <T>(run: () => T) => T {
  const captured = selected
  return run => {
    const previous = selected
    selected = captured
    try {
      return run()
    } finally {
      selected = previous
    }
  }
}
