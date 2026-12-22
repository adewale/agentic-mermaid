import type { ResolvedRenderRequest } from './render-contract.ts'
import type { ResolvedGraphicalExecution } from './graphical-render.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'

// Async entry admission stays independent of the rendering/family graph.
import type { RenderOptions } from './types.ts'
import type { resolveStyleStackWithFace, ResolvedStyleReference } from './scene/style-registry.ts'
import { snapshotDeclarativeStyleValue } from './shared/declarative-style.ts'
import { renderStagedGraph } from './basalt/graph/public-staging.ts'

/** Typed configuration refusal shared by early async admission and the
 * canonical contract, so verification preserves configuration attribution. */
export class RenderConfigError extends TypeError {
  constructor(message: string) {
    super(message)
    this.name = 'RenderConfigError'
  }
}

export interface CapturedOptionStyle {
  readonly resolved: ReturnType<typeof resolveStyleStackWithFace>
  readonly references: readonly ResolvedStyleReference[]
}
let styleCapture: ((style: RenderOptions['style']) => CapturedOptionStyle) | undefined
const snapshots = new WeakMap<object, { style?: CapturedOptionStyle; failure?: { error: unknown } }>()
const awaitingRegistry = new Set<Readonly<RenderOptions>>()

/** Loading a mutable registry installs its synchronous read boundary. Before
 * that module exists, only immutable built-in names can be requested. */
export function installOptionStyleCapture(capture: NonNullable<typeof styleCapture>): void {
  styleCapture = capture
  // Built-ins now exist, while external callers cannot yet register a style.
  // Resolve cold requests here so a later registration cannot enter their view.
  for (const options of awaitingRegistry) {
    const state = snapshots.get(options)!
    try { state.style = capture(options.style) }
    catch (error) { state.failure = { error } }
  }
  awaitingRegistry.clear()
}

export function capturedOptionStyle(options: RenderOptions): CapturedOptionStyle | undefined {
  const state = snapshots.get(options)
  if (state?.failure) throw state.failure.error
  return state?.style
}

export function releaseAsyncRenderOptions(options: RenderOptions): void {
  awaitingRegistry.delete(options)
}

/** Capture caller-owned accessors/data before an async entry's first await.
 * Full option-schema validation remains owned by the canonical contract. */
export function snapshotAsyncRenderOptions(options: RenderOptions): Readonly<RenderOptions> {
  if (snapshots.has(options)) return options
  if (options === null || (typeof options !== 'object' && typeof options !== 'function')) {
    throw new RenderConfigError('Invalid RenderOptions: render options must be an object')
  }
  const own = Object.fromEntries(Object.entries(options))
  if (own.onConfigDiagnostic !== undefined && typeof own.onConfigDiagnostic !== 'function') {
    throw new RenderConfigError('Invalid RenderOptions: onConfigDiagnostic must be a function')
  }
  let snapshot: Readonly<RenderOptions>
  try { snapshot = snapshotDeclarativeStyleValue(own, true) as Readonly<RenderOptions> }
  catch (error) {
    throw new RenderConfigError(`Invalid RenderOptions: ${error instanceof Error ? error.message.replace(/^Style\b/, 'render option') : String(error)}`)
  }
  const state = { style: styleCapture?.(snapshot.style) }
  snapshots.set(snapshot, state)
  if (!styleCapture) awaitingRegistry.add(snapshot)
  return snapshot
}

// The same lightweight leaf owns async option and private-operation capture.
/** Internal synchronous selection only. The default browser graph has no
 * dependency on the staged renderer or its implementation. */
export type StagedGraphicalRenderer = (request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]) => ResolvedGraphicalExecution | undefined
export type FamilyStagedGraphicalResolver = (request: ResolvedRenderRequest) => Promise<StagedGraphicalRenderer | null>
type AsyncStagedGraphicalResolver = (request: ResolvedRenderRequest, family: FamilyStagedGraphicalResolver | undefined) => Promise<StagedGraphicalRenderer | null>
export interface CapturedGraphicalSelection {
  readonly render: StagedGraphicalRenderer | null
  readonly resolveAsync: AsyncStagedGraphicalResolver | undefined
}
// Measurement-only candidate (G5/G6): Basalt is the default for every eligible
// graphical SVG request; ineligible requests decline to the original pipeline.
let selection: CapturedGraphicalSelection = { render: renderStagedGraph, resolveAsync: undefined }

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
