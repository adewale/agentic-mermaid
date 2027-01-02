import type { ResolvedRenderRequest } from './render-contract.ts'
import type { ResolvedGraphicalExecution } from './graphical-render.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'

// Async entry admission stays independent of the rendering/family graph.
import type { RenderOptions } from './types.ts'
import type { resolveStyleStackWithFace, ResolvedStyleReference } from './scene/style-registry.ts'
// The walk alone, not the admission module's errors and source checks.
import { captureJsonConfig, formatJsonConfigPath, type JsonConfigAdmissionProblem } from './shared/json-config-walk.ts'
import { limitJsonConfigDiagnostics } from './shared/json-config-limits.ts'
import { withRenderStageContinuation } from './render-stages.ts'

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

/** The request-data character bound: keys and strings of render options, a
 * family's normalizer result and a request receipt, which holds both copies
 * of the source. */
export const REQUEST_DATA_MAX_CHARS = 2_000_000

/** The executable render options: taken out of the data as they are read,
 * and checked by the caller. */
const EXECUTABLE_RENDER_OPTION_FIELDS: readonly string[] = ['onConfigDiagnostic', 'certify']

/** A render option's name: its path, written as every admission writes one
 * (formatJsonConfigPath), from the options' root. */
export function renderOptionPath(path: readonly (string | number)[]): string {
  return `render option "${formatJsonConfigPath(path, '')}"`
}

function renderOptionsAdmissionMessages(problems: readonly JsonConfigAdmissionProblem[]): string[] {
  return limitJsonConfigDiagnostics(problems.map(problem =>
    problem.path.length > 0
      ? `${renderOptionPath(problem.path)} ${problem.message}`
      : `render options ${problem.message}`), 'render options')
}

/**
 * The one admission of a caller's render options, which the render, its
 * async entry and validateSerializableRenderOptions share: the JSON/config
 * rule with the request-data bound, and its problems as option messages. The
 * root may be any object (a class instance, an object with defaults on its
 * prototype, a function): its own enumerable fields are the options. `take`
 * keeps the executable fields out of the data; `keep` records the copy for
 * reuse, which validation, reading its copy once, does not. `composed` is
 * for options a family composed from the admitted ones.
 */
export function admitRenderOptionsCopy(
  value: unknown,
  options: { readonly take?: (key: string, value: unknown) => boolean; readonly keep: boolean; readonly composed?: boolean },
): { readonly copy: unknown; readonly problems: string[] } {
  const { problems, copy } = captureJsonConfig(value, {
    ...(options.take ? { take: options.take } : {}),
    keep: options.keep,
    composed: options.composed === true,
    anyRoot: true,
    maxAggregateTextCharacters: REQUEST_DATA_MAX_CHARS,
  })
  const messages = renderOptionsAdmissionMessages(problems)
  if (problems.length === 0 && (typeof copy !== 'object' || copy === null || Array.isArray(copy))) {
    messages.push('render options must be a plain JSON object')
  }
  return { copy, problems: messages }
}

const REFUSED_OPTIONS = new WeakMap<object, { readonly error: unknown }>()

/** Options a boundary in front of an entry admitted by this rule and found
 * refused (Code Mode's membrane, which cannot hand the caller's object on):
 * a token whose admission throws that refusal, so the entry reports it as it
 * reports the caller's own options (verify: RENDER_FAILED, config). */
export function refusedRenderOptions(error: unknown): RenderOptions {
  const token = Object.freeze({})
  REFUSED_OPTIONS.set(token, { error })
  return token
}

/** Throw the refusal `options` stands for, if it is a refusal token. */
export function throwRenderOptionsRefusal(options: unknown): void {
  const refusal = typeof options === 'object' && options !== null ? REFUSED_OPTIONS.get(options) : undefined
  if (refusal) throw refusal.error
}

/** A render entry's options, admitted once as its caller gave them: the
 * kept data copy the render then reads, with the executable fields (the
 * shared ones and the entry's own, such as a terminal's
 * onProjectionDiagnostic or a PNG's onWarning) as given. Every entry that
 * reads an option before the canonical contract admits through this, so a
 * throwing getter or a non-object is one refusal on every surface. Full
 * option-schema validation remains owned by the canonical contract. */
export function admitEntryRenderOptions<T extends object>(options: T, entryExecutable: readonly string[] = []): Readonly<T> {
  throwRenderOptionsRefusal(options)
  const executable: Record<string, unknown> = {}
  const admitted = admitRenderOptionsCopy(options, {
    keep: true,
    take: (field, value) => {
      if (!EXECUTABLE_RENDER_OPTION_FIELDS.includes(field) && !entryExecutable.includes(field)) return false
      executable[field] = value
      return true
    },
  })
  if (admitted.problems.length > 0) throw new RenderConfigError(`Invalid RenderOptions: ${admitted.problems.join('; ')}`)
  if (executable.onConfigDiagnostic !== undefined && typeof executable.onConfigDiagnostic !== 'function') {
    throw new RenderConfigError('Invalid RenderOptions: onConfigDiagnostic must be a function')
  }
  const data = admitted.copy as Readonly<T>
  return Object.keys(executable).length === 0 ? data : Object.freeze({ ...data, ...executable })
}

/** Capture caller-owned accessors/data before an async entry's first await,
 * by the render's own admission. */
export function snapshotAsyncRenderOptions(options: RenderOptions): Readonly<RenderOptions> {
  if (snapshots.has(options)) return options
  const snapshot = admitEntryRenderOptions(options)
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

/** A staged SVG writer. `eligible` and `prepare` decide, before any layout,
 * whether the writer draws a request: `prepare` returns what it prepared from
 * an eligible request's source, or undefined for a source the writer cannot
 * write. `draw` draws a request so prepared and cannot decline it. The
 * writer's renderer is `stagedWriterRenderer(writer)` and the dispatch asks
 * it through the same parts, so what the output cache asks about a request
 * (stagedWriterServes, stagedWriterDrawing) is the decision its render
 * makes. */
export interface StagedSvgWriter<Plan> {
  eligible(request: ResolvedRenderRequest): boolean
  prepare(request: ResolvedRenderRequest): Plan | undefined
  /** `closeLayout` ends the 'layout' stage, which preparing began. */
  draw(request: ResolvedRenderRequest, plan: Plan, diagnostics: OutputSecurityDiagnostic[], closeLayout: () => void): ResolvedGraphicalExecution
}
/** Whether `writer` draws `request`: what it prepared to, else undefined. */
export function stagedWriterServes<Plan>(writer: StagedSvgWriter<Plan>, request: ResolvedRenderRequest): Plan | undefined {
  return writer.eligible(request) ? writer.prepare(request) : undefined
}
/** The renderer of a writer: its drawing of a request it serves, else
 * undefined. Preparing an eligible request's source is layout work: the
 * 'layout' stage spans it and the layout `draw` does, as one stage. */
export function stagedWriterRenderer<Plan>(writer: StagedSvgWriter<Plan>): StagedGraphicalRenderer {
  return (request, diagnostics) => {
    if (!writer.eligible(request)) return undefined
    return withRenderStageContinuation('layout', closeLayout => {
      const plan = writer.prepare(request)
      if (plan === undefined) { closeLayout(); return undefined }
      return writer.draw(request, plan, diagnostics, closeLayout)
    })
  }
}

// The staged SVG writers and the families each draws, installed by the
// modules that own them (basalt/flowchart-state.ts and the Agentflow and
// Swimlane families' install.ts). A writer is asked only for a request of one
// of its families, and declines one it does not serve. A family without one
// takes Basalt through its layout hook (basalt/families/installed.ts).
const stagedWriters: { readonly writer: StagedSvgWriter<unknown>; readonly render: StagedGraphicalRenderer; readonly families: readonly string[] }[] = []
const graphKitRenderer: StagedGraphicalRenderer = (request, diagnostics) => {
  const family = requestFamily!(request)
  for (const writer of stagedWriters) {
    if (!writer.families.includes(family)) continue
    const served = writer.render(request, diagnostics)
    if (served) return served
  }
  return undefined
}
// The family a request was resolved for, read through the render contract,
// which resolves every request and installs the reader: this module does not
// import it (async admission stays independent of the rendering graph).
let requestFamily: ((request: ResolvedRenderRequest) => string) | undefined
export function installRequestFamilyReader(read: (request: ResolvedRenderRequest) => string): void { requestFamily = read }
const familyResolved: AsyncStagedGraphicalResolver = (request, family) => family ? family(request) : Promise.resolve(undefined)

/** Add a staged SVG writer for `families`, the only requests it is asked
 * for. */
export function installStagedGraphicalRenderer<Plan>(writer: StagedSvgWriter<Plan>, families: readonly string[]): void {
  if (!stagedWriters.some(installed => installed.writer === writer)) stagedWriters.push({ writer: writer as StagedSvgWriter<unknown>, render: stagedWriterRenderer(writer), families })
}

/** What draws a request staged on `renderer`, without drawing it: an
 * installed writer that serves it (`writer`), the positioned path, where no
 * renderer is in force or none of the family's writers serves it
 * (`positioned`), or `unknown` for a renderer in scope, whose families and
 * decisions are not known. Each installed writer is asked its own decision,
 * the one its render makes, in dispatch order. */
export function stagedWriterDrawing(renderer: StagedGraphicalRenderer | undefined, family: string, request: ResolvedRenderRequest): 'writer' | 'positioned' | 'unknown' {
  const serving = servingStagedRenderer(renderer)
  if (serving === undefined) return 'positioned'
  if (serving !== graphKitRenderer) return 'unknown'
  return stagedWriters.some(installed => installed.families.includes(family) && stagedWriterServes(installed.writer, request) !== undefined) ? 'writer' : 'positioned'
}

/** The staging scope now in force, to restore around a later render of the
 * same request (a receipt's certificate, plan decision 45). */
export function captureStagingScope(): <T>(run: () => T) => T {
  const captured = scoped
  return run => withScope(captured, run)
}

export function stagedGraphicalRenderer(): StagedGraphicalRenderer | undefined {
  return scoped ?? (stagedWriters.length ? graphKitRenderer : undefined)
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
