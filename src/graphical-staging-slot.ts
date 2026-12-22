import type { ResolvedRenderRequest } from './render-contract.ts'
import type { ResolvedGraphicalExecution } from './graphical-render.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'

/** Internal synchronous selection only. The default browser graph has no
 * dependency on the staged renderer or its implementation. */
export type StagedGraphicalRenderer = (request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]) => ResolvedGraphicalExecution | undefined
export type FamilyStagedGraphicalResolver = (request: ResolvedRenderRequest) => Promise<StagedGraphicalRenderer | null>
type AsyncStagedGraphicalResolver = (request: ResolvedRenderRequest, family: FamilyStagedGraphicalResolver | undefined) => Promise<StagedGraphicalRenderer | null>
export interface CapturedGraphicalSelection {
  readonly render: StagedGraphicalRenderer | null
  readonly resolveAsync: AsyncStagedGraphicalResolver | undefined
}
let selection: CapturedGraphicalSelection = { render: null, resolveAsync: undefined }

export function stagedGraphicalRenderer(): StagedGraphicalRenderer | undefined { return selection.render ?? undefined }

/** Capture owned operation fields once, retaining the existing getter boundary. */
export function captureGraphicalSelection(): CapturedGraphicalSelection {
  return { render: stagedGraphicalRenderer() ?? null, resolveAsync: selection.resolveAsync }
}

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
  return withSelection({ render: next, resolveAsync: undefined }, run)
}

/** Private async-only selection: acquire the actual operation from the loaded
 * family after canonical request resolution, before its first execution. */
export function withBasaltAsyncPublicSvg<T>(run: () => T): T {
  return withSelection({ render: null, resolveAsync: (request, family) => family ? family(request) : Promise.resolve(null) }, run)
}

function withSelection<T>(next: CapturedGraphicalSelection, run: () => T): T {
  const previous = selection
  selection = next
  try { return run() } finally { selection = previous }
}
