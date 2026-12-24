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

// The graph-kit switch (Basalt plan decision 14). Since the Flowchart and
// State cutover (decision 26, W4.1) Basalt serves the Flowchart and State
// requests it accepts by default ('flowchart-state'). 'kit' adds the other
// eight graph-kit families, which have not cut over: the Basalt unit run and
// the kit oracle's B arm. 'current' keeps every family on the current
// pipeline, for comparisons with it (G1b, G7). A request Basalt declines, and
// every other family, keeps the current pipeline. It is not a render option.
export type BasaltGraphKitSelection = 'current' | 'flowchart-state' | 'kit'
let basaltGraphKit: BasaltGraphKitSelection = 'flowchart-state'
// The synchronous entries install Basalt's Flowchart and State renderer here
// (basalt/flowchart-state.ts), and basalt/graph-kit.ts the other families'.
// The lazy browser entry installs none: it fetches Basalt through the loaded
// family's own resolver, so the initial download never holds it.
let flowchartStateRenderer: StagedGraphicalRenderer | undefined
let kitRenderers: readonly StagedGraphicalRenderer[] = []
const graphKitRenderer: StagedGraphicalRenderer = (request, diagnostics) => {
  const served = flowchartStateRenderer?.(request, diagnostics)
  if (served || basaltGraphKit !== 'kit') return served
  for (const render of kitRenderers) {
    const kit = render(request, diagnostics)
    if (kit) return kit
  }
  return undefined
}
const familyResolved: AsyncStagedGraphicalResolver = (request, family) => family ? family(request) : Promise.resolve(null)

export function basaltGraphKitSelection(): BasaltGraphKitSelection { return basaltGraphKit }

/** Whether Basalt serves the whole graph kit ('kit'): the families that have
 * not cut over ask this before taking their Basalt kit. */
export function basaltGraphKitSelected(): boolean { return basaltGraphKit === 'kit' }

/** Internal: the comparisons with the current pipeline, the Basalt unit run
 * and the kit oracle's B arm. A selection whose renderers no module has
 * installed is refused: it would serve the current pipeline and pass any
 * Basalt comparison vacuously. */
export function selectBasaltGraphKit(next: BasaltGraphKitSelection): void {
  if (next !== 'current' && !flowchartStateRenderer) throw new Error(`selectBasaltGraphKit('${next}') before basalt/flowchart-state.ts installed Basalt`)
  if (next === 'kit' && !kitRenderers.length) throw new Error("selectBasaltGraphKit('kit') before basalt/graph-kit.ts installed the graph kit")
  basaltGraphKit = next
}

/** Internal and temporary (Basalt plan decision 30, the one-pass writer): which
 * writer draws a Flowchart or State request Basalt serves. 'recorded' is
 * today's writer and the default; 'one-pass' writes the marks it covers in one
 * pass and leaves the rest to 'recorded'. Not a render option. `runs` counts
 * the drawings each writer wrote, so a comparison can show which one ran. */
export type BasaltGraphWriterSelection = 'recorded' | 'one-pass'
let basaltGraphWriter: BasaltGraphWriterSelection = 'recorded'
export const basaltGraphWriterRuns: Record<BasaltGraphWriterSelection, number> = { recorded: 0, 'one-pass': 0 }
export function basaltGraphWriterSelection(): BasaltGraphWriterSelection { return basaltGraphWriter }
export function selectBasaltGraphWriter(next: BasaltGraphWriterSelection): void { basaltGraphWriter = next }

/** Basalt's Flowchart and State renderer; it declines (undefined) every other family. */
export function installBasaltFlowchartState(renderer: StagedGraphicalRenderer): void { flowchartStateRenderer = renderer }

/** The other graph-kit families' renderers; each declines what it does not serve. */
export function installBasaltGraphKit(renderers: readonly StagedGraphicalRenderer[]): void { kitRenderers = renderers }

export function stagedGraphicalRenderer(): StagedGraphicalRenderer | undefined {
  return selection.render ?? (basaltGraphKit !== 'current' && flowchartStateRenderer ? graphKitRenderer : undefined)
}

/** Capture owned operation fields once, retaining the existing getter boundary.
 * Unless the current pipeline is selected, and with no private scope, an
 * async entry asks the loaded family for its Basalt renderer; a family that
 * has not cut over answers only under 'kit'. */
export function captureGraphicalSelection(): CapturedGraphicalSelection {
  if (basaltGraphKit !== 'current' && selection.render === null && selection.resolveAsync === undefined) return { render: null, resolveAsync: familyResolved }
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
