import type { ResolvedRenderRequest } from './render-contract.ts'
import type { ResolvedGraphicalExecution } from './graphical-render.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'

/** Internal synchronous selection only. The default browser graph has no
 * dependency on the staged renderer or its implementation. */
export type StagedGraphicalRenderer = (request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]) => ResolvedGraphicalExecution | undefined
let renderer: StagedGraphicalRenderer | undefined

export function stagedGraphicalRenderer(): StagedGraphicalRenderer | undefined { return renderer }

/** One request keeps its actual selected operation through deferred retries.
 * A thrown native attempt remains admitted; it cannot later decline to legacy. */
export function bindCapturedGraphicalRenderer(selected: StagedGraphicalRenderer | null): StagedGraphicalRenderer | null {
  if (selected === null) return null
  let admitted = false
  return (request, diagnostics) => {
    const prior = admitted
    admitted = true
    const result = selected(request, diagnostics)
    if (result === undefined) {
      admitted = prior
      if (prior) throw new TypeError('Unsupported internal Basalt staging: graphical hooks changed during the request')
    }
    return result
  }
}

export function withStagedGraphicalRenderer<T>(next: StagedGraphicalRenderer, run: () => T): T {
  const previous = renderer
  renderer = next
  try { return run() } finally { renderer = previous }
}
