import type { ResolvedRenderRequest } from './render-contract.ts'
import type { ResolvedGraphicalExecution } from './graphical-render.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'

// Async entry admission stays independent of the rendering/family graph.
import type { RenderOptions } from './types.ts'
import type { resolveStyleStackWithFace, ResolvedStyleReference } from './scene/style-registry.ts'
import { snapshotDeclarativeStyleValue } from './shared/declarative-style.ts'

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

// A renderer that forwards to one acquired after the request is resolved (the
// lazy browser entry's native renderer). The output cache keys a request on the
// renderer that serves it, so it reads through the forwarding one.
const forwarded = new WeakMap<StagedGraphicalRenderer, () => StagedGraphicalRenderer | null>()
export function forwardingStagedRenderer(target: () => StagedGraphicalRenderer | null): StagedGraphicalRenderer {
  const forward: StagedGraphicalRenderer = (request, diagnostics) => target()?.(request, diagnostics)
  forwarded.set(forward, target)
  return forward
}
/** The renderer that actually serves a request staged on `renderer`. */
export function servingStagedRenderer(renderer: StagedGraphicalRenderer | undefined): StagedGraphicalRenderer | undefined {
  const target = renderer && forwarded.get(renderer)
  return target ? target() ?? undefined : renderer
}
type AsyncStagedGraphicalResolver = (request: ResolvedRenderRequest, family: FamilyStagedGraphicalResolver | undefined) => Promise<StagedGraphicalRenderer | null>
export interface CapturedGraphicalSelection {
  readonly render: StagedGraphicalRenderer | null
  readonly resolveAsync: AsyncStagedGraphicalResolver | undefined
}
let selection: CapturedGraphicalSelection = { render: null, resolveAsync: undefined }

// The graph-kit switch (Basalt plan decision 14, package W2.9): on, Basalt
// serves every graph-kit family it can serve (Flowchart, State, Swimlane and
// Class); a request it declines, and every other family, keeps the original
// path. The cutover flips this one value. It is not a render option.
let basaltGraphKit = false
// The synchronous entries install Basalt's staged SVG renderers here
// (basalt/graph-kit.ts). The lazy browser entry installs none: it fetches
// Basalt through the loaded family's own resolver, so the initial download
// never holds it.
let graphKitRenderers: readonly StagedGraphicalRenderer[] = []
const graphKitRenderer: StagedGraphicalRenderer = (request, diagnostics) => {
  for (const render of graphKitRenderers) {
    const served = render(request, diagnostics)
    if (served) return served
  }
  return undefined
}
const familyResolved: AsyncStagedGraphicalResolver = (request, family) => family ? family(request) : Promise.resolve(null)

export function basaltGraphKitSelected(): boolean { return basaltGraphKit }

/** Internal: the Basalt run of the unit suites and the kit oracle's B arm.
 * No shipped entry loads the graph kit while the switch is off, so turning it
 * on before `basalt/graph-kit.ts` installed it is refused: it would serve the
 * current pipeline and pass any Basalt comparison vacuously. */
export function selectBasaltGraphKit(on: boolean): void {
  if (on && !graphKitRenderers.length) throw new Error('selectBasaltGraphKit(true) before basalt/graph-kit.ts installed the graph kit')
  basaltGraphKit = on
}

/** Each renderer declines (undefined) what it does not serve. */
export function installBasaltGraphKit(renderers: readonly StagedGraphicalRenderer[]): void { graphKitRenderers = renderers }

export function stagedGraphicalRenderer(): StagedGraphicalRenderer | undefined {
  return selection.render ?? (basaltGraphKit && graphKitRenderers.length ? graphKitRenderer : undefined)
}

/** Capture owned operation fields once, retaining the existing getter boundary.
 * With the graph kit on and no private scope, an async entry asks the loaded
 * family for its Basalt renderer. */
export function captureGraphicalSelection(): CapturedGraphicalSelection {
  if (basaltGraphKit && selection.render === null && selection.resolveAsync === undefined) return { render: null, resolveAsync: familyResolved }
  return { render: stagedGraphicalRenderer() ?? null, resolveAsync: selection.resolveAsync }
}

export function withStagedGraphicalRenderer<T>(next: StagedGraphicalRenderer, run: () => T): T {
  return withSelection({ render: next, resolveAsync: undefined }, run)
}

/** Private async-only selection: acquire the actual operation from the loaded
 * family after canonical request resolution, before its first execution. */
export function withBasaltAsyncPublicSvg<T>(run: () => T): T {
  return withSelection({ render: null, resolveAsync: familyResolved }, run)
}

function withSelection<T>(next: CapturedGraphicalSelection, run: () => T): T {
  const previous = selection
  selection = next
  try { return run() } finally { selection = previous }
}
