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

// The graph-kit switch (Basalt plan decision 14). Under 'kit', the default
// since decision 41's cutover, Basalt serves the graph-kit families the entry
// loads (basalt/graph-kit.ts).
// 'current' keeps them on the current pipeline, for comparisons with it (G1b,
// G7), except Flowchart and State, which have only Basalt's layout (decision
// 71): there 'current' takes it through the family hook and draws it as a
// Scene, without the staged writer. Every other family has only the current
// pipeline. It is not a render option.
export type BasaltGraphKitSelection = 'current' | 'kit'
let basaltGraphKit: BasaltGraphKitSelection = 'kit'
// The staged SVG writers, installed by the modules that own them
// (basalt/flowchart-state.ts and the Agentflow and Swimlane families'
// install.ts); each declines what it does not serve. A family without one
// takes Basalt through its layout hook (basalt/families/installed.ts).
const stagedRenderers: StagedGraphicalRenderer[] = []
const graphKitRenderer: StagedGraphicalRenderer = (request, diagnostics) => {
  for (const render of stagedRenderers) {
    const served = render(request, diagnostics)
    if (served) return served
  }
  return undefined
}
const familyResolved: AsyncStagedGraphicalResolver = (request, family) => family ? family(request) : Promise.resolve(null)

export function basaltGraphKitSelection(): BasaltGraphKitSelection { return basaltGraphKit }
export function basaltGraphKitSelected(): boolean { return basaltGraphKit === 'kit' }

/** Internal: the comparisons with the current pipeline. Any other name throws:
 * taken as a selection it would leave both sides on the current pipeline, and
 * a comparison that finds nothing looks like a pass. */
export function selectBasaltGraphKit(next: BasaltGraphKitSelection): void {
  if (next !== 'current' && next !== 'kit') throw new TypeError(`The graph kit is 'current' or 'kit', got: ${JSON.stringify(next)}`)
  basaltGraphKit = next
}

/** Add a family's staged SVG writer; it declines (undefined) every other family. */
export function installStagedGraphicalRenderer(renderer: StagedGraphicalRenderer): void {
  if (!stagedRenderers.includes(renderer)) stagedRenderers.push(renderer)
}

/** The staging selection now in force, to restore around a later render of
 * the same request (a receipt's certificate, plan decision 45). */
export function captureStagingScope(): <T>(run: () => T) => T {
  const captured = selection, kit = basaltGraphKit
  return run => {
    const previous = selection, previousKit = basaltGraphKit
    selection = captured
    basaltGraphKit = kit
    try {
      return run()
    } finally {
      selection = previous
      basaltGraphKit = previousKit
    }
  }
}

export function stagedGraphicalRenderer(): StagedGraphicalRenderer | undefined {
  return selection.render ?? (basaltGraphKitSelected() && stagedRenderers.length ? graphKitRenderer : undefined)
}

/** Capture owned operation fields once, retaining the existing getter boundary.
 * Unless the current pipeline is selected, and with no private scope, an
 * async entry asks the loaded family for its staged writer, if it has one. */
export function captureGraphicalSelection(): CapturedGraphicalSelection {
  if (basaltGraphKitSelected() && selection.render === null && selection.resolveAsync === undefined) return { render: null, resolveAsync: familyResolved }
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
