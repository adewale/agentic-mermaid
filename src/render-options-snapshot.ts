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
export type FamilyStagedGraphicalResolver = (request: ResolvedRenderRequest) => Promise<StagedGraphicalRenderer | undefined>

// A renderer that forwards to one acquired after the request is resolved (the
// lazy browser entry's native renderer). The output cache keys a request on the
// renderer that serves it, so it reads through the forwarding one.
const forwarded = new WeakMap<StagedGraphicalRenderer, () => StagedGraphicalRenderer | undefined>()
export function forwardingStagedRenderer(target: () => StagedGraphicalRenderer | undefined): StagedGraphicalRenderer {
  const forward: StagedGraphicalRenderer = (request, diagnostics) => target()?.(request, diagnostics)
  forwarded.set(forward, target)
  return forward
}
/** The renderer that actually serves a request staged on `renderer`. */
export function servingStagedRenderer(renderer: StagedGraphicalRenderer | undefined): StagedGraphicalRenderer | undefined {
  const target = renderer && forwarded.get(renderer)
  return target ? target() : renderer
}
type AsyncStagedGraphicalResolver = (request: ResolvedRenderRequest, family: FamilyStagedGraphicalResolver | undefined) => Promise<StagedGraphicalRenderer | undefined>
/** The renderer in scope, or how to ask the loaded family for its own. */
export type CapturedGraphicalSelection =
  | { readonly render: StagedGraphicalRenderer; readonly resolveAsync: undefined }
  | { readonly render: undefined; readonly resolveAsync: AsyncStagedGraphicalResolver }
// A renderer put in force for one synchronous operation.
let scoped: StagedGraphicalRenderer | undefined
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = scoped; return () => { scoped = held } })

// The staged SVG writers, installed by the modules that own them
// (basalt/flowchart-state.ts and the Agentflow and Swimlane families'
// install.ts); each declines what it does not serve. A family without one
// takes Basalt through its layout hook (basalt/families/installed.ts).
const stagedRenderers: StagedGraphicalRenderer[] = []
const stagedFamilies = new Set<string>()
const graphKitRenderer: StagedGraphicalRenderer = (request, diagnostics) => {
  for (const render of stagedRenderers) {
    const served = render(request, diagnostics)
    if (served) return served
  }
  return undefined
}
const familyResolved: AsyncStagedGraphicalResolver = (request, family) => family ? family(request) : Promise.resolve(undefined)

/** Add a staged SVG writer for `families`; it declines (undefined) every
 * other family. */
export function installStagedGraphicalRenderer(renderer: StagedGraphicalRenderer, families: readonly string[]): void {
  if (!stagedRenderers.includes(renderer)) stagedRenderers.push(renderer)
  for (const family of families) stagedFamilies.add(family)
}

/** Whether a request of `family` staged on `renderer` may be drawn by a staged
 * writer rather than on the positioned path: an installed writer for the
 * family, where the request is `eligible` for one (the shared staging
 * predicate each installed writer asks first), or a renderer in scope, whose
 * families and predicate are not known. */
export function stagedWriterMayServe(renderer: StagedGraphicalRenderer | undefined, family: string, eligible: boolean): boolean {
  const serving = servingStagedRenderer(renderer)
  return serving !== undefined && (serving !== graphKitRenderer || stagedFamilies.has(family) && eligible)
}

/** The staging scope now in force, to restore around a later render of the
 * same request (a receipt's certificate, plan decision 45). */
export function captureStagingScope(): <T>(run: () => T) => T {
  const captured = scoped
  return run => withScope(captured, run)
}

export function stagedGraphicalRenderer(): StagedGraphicalRenderer | undefined {
  return scoped ?? (stagedRenderers.length ? graphKitRenderer : undefined)
}

/** Capture owned operation fields once, retaining the existing getter boundary.
 * Outside a scope, an async entry asks the loaded family for its staged
 * writer, if it has one. */
export function captureGraphicalSelection(): CapturedGraphicalSelection {
  return scoped ? { render: scoped, resolveAsync: undefined } : { render: undefined, resolveAsync: familyResolved }
}

/** Serve `run` with `next` in place of the installed staged writers. One that
 * declines every request leaves each drawing to the Scene. */
export function withStagedGraphicalRenderer<T>(next: StagedGraphicalRenderer, run: () => T): T { return withScope(next, run) }

function withScope<T>(next: StagedGraphicalRenderer | undefined, run: () => T): T {
  const previous = scoped
  scoped = next
  try { return run() } finally { scoped = previous }
}
