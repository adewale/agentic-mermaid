// One process-wide cache of finished outputs: graphical renders (the secured
// SVG) and layout JSON. An entry is plain data: the output and what a receipt
// reports about the layout and drawing that produced it. A later request with
// the same key, on the same pipeline, is answered from it without laying out,
// drawing or certifying again.
//
// A request keeps the outputs it finished. Verify lays a request out once and
// draws it, and keeps the SVG and the layout JSON an ordinary request with the
// same inputs would produce when the surface calling it says a following call
// on it reads them (`withVerifyKeeping`): the library's verify keeps both, so
// an agent's verify, SVG render and layout JSON of one source lay it out once.
// Anywhere else verify keeps nothing. Terminal output, the resolved Scene and
// verify's own result are not cached.

import type { RenderedLayout } from './agent/types.ts'
import type { UncertifiedLayoutReceipt } from './layout/uncertified-layout.ts'
import { WeightedLru } from './experimental/weighted-lru.ts'
import { performanceExperimentEnabled } from './experimental-performance.ts'
import type { GraphLayoutDecision } from './layout/backend.ts'
import { graphLayoutDecisionsOf } from './layout/decision-evidence.ts'
import { layoutOptimization } from './layout/optimization-context.ts'
import type { LayoutOptimizationEvidence } from './layout/optimization-budget.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'
import { observeCache } from './performance-observations.ts'
import { resolvedRequestKey } from './positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from './render-contract.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { isBuiltInBackend } from './scene/backend.ts'
import { certificationWithoutEmissionCharge, type PaintLayoutCertification } from './scene/paint-certification.ts'
import { certificationAsked } from './shared/certification-ask.ts'

/** The layout evidence a finished output's receipt reports, as the request
 * that laid it out recorded it. */
export interface OutputEvidence {
  /** The drawn layout's uncertified receipt, kept whether or not a
   * certificate was asked for (`ResolvedGraphicalExecution.uncertifiedLayout`). */
  readonly uncertifiedLayout?: UncertifiedLayoutReceipt
  readonly layoutDecisions: readonly GraphLayoutDecision[]
  readonly layoutOptimization?: LayoutOptimizationEvidence
}

/** The one place an entry's evidence is put together: a render, verify and
 * layout JSON keep the same record for the same request. */
export function outputEvidence(request: ResolvedRenderRequest, uncertifiedLayout: UncertifiedLayoutReceipt | undefined): OutputEvidence {
  const evidence = layoutOptimization()?.layoutOptimizationEvidenceOf(request)
  return { layoutDecisions: graphLayoutDecisionsOf(request), ...(evidence ? { layoutOptimization: evidence } : {}), ...(uncertifiedLayout ? { uncertifiedLayout } : {}) }
}

/** A finished graphical render: its secured SVG and the evidence its receipt
 * reports. The cache keeps its own copy and hands each caller a fresh one, so
 * no caller can change what the next one receives; the certificate, frozen
 * through where it is made, is shared. */
export interface GraphicalOutput extends OutputEvidence {
  readonly svg: string
  readonly securityDiagnostics: readonly OutputSecurityDiagnostic[]
  readonly layoutCertification?: PaintLayoutCertification
}

/** A finished layout JSON answer: the public layout and the evidence its
 * receipt reports. A layout's certificate is its Scene's, which a kept layout
 * does not hold, so a receipt reads it late, by laying the request out again,
 * as an uncached layout's receipt does past its byte bound (plan decision
 * 98); unless verify kept the answer with its own certificate, which is the
 * layout's where verify drew the layout as layout JSON certifies it (plan
 * decision 104(2)). */
export interface LayoutOutput extends OutputEvidence {
  readonly layout: RenderedLayout
  readonly layoutCertification?: PaintLayoutCertification
}

/** Which of its finished outputs verify keeps for later calls. */
export interface VerifyKeeping { readonly svg: boolean; readonly layout: boolean }

const KEEP_NOTHING: VerifyKeeping = Object.freeze({ svg: false, layout: false })
let keeping: VerifyKeeping | undefined
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = keeping; return () => { keeping = held } })

/** Run `run` with verify keeping the outputs a following call of the
 * surface opening the scope reads. Outside every scope verify keeps nothing:
 * an entry nobody reads would only take a slot. */
export function withVerifyKeeping<T>(keep: VerifyKeeping, run: () => T): T {
  const previous = keeping
  keeping = keep
  try { return run() } finally { keeping = previous }
}

/** `withVerifyKeeping`, unless a surface has already opened a scope: the
 * library's own default, which a surface built on the library overrides. */
export function withDefaultVerifyKeeping<T>(keep: VerifyKeeping, run: () => T): T {
  return keeping ? run() : withVerifyKeeping(keep, run)
}

/** What verify keeps in the current scope: nothing outside one. */
export function verifyKeeping(): VerifyKeeping { return keeping ?? KEEP_NOTHING }

const MAX_ENTRIES = 256
const MAX_WEIGHT = 32 * 1024 * 1024
// Graphical and layout keys are disjoint: a layout key names its output.
const outputs = new WeightedLru<string, GraphicalOutput | LayoutOutput>(MAX_ENTRIES, MAX_WEIGHT)

// Small numbers for the objects a key must tell apart by identity: the
// pipeline's staged producers, the family descriptor and the paint backend.
// A built-in family's drawing producer is fixed with its descriptor.
const identities = new WeakMap<object, number>()
let nextIdentity = 1
function identityOf(value: object | null | undefined): number {
  if (!value) return 0
  let id = identities.get(value)
  if (id === undefined) identities.set(value, id = nextIdentity++)
  return id
}

/** The cache key of a graphical request and the staged producers that will
 * serve it, or undefined when the request renders uncached: an
 * extension family or host backend, whose hooks this package cannot vouch
 * are pure, and requests whose inputs a key cannot hold. `asserted` is
 * whether the request's Scenes are cross-checked; verify, whose own request
 * is, keeps its drawing for the ordinary request, which is not. */
export function graphicalOutputKey(request: ResolvedRenderRequest, pipeline: readonly (object | undefined)[], asserted = sceneAssertionsEnabled(request)): string | undefined {
  const plan = cacheablePlan(request, 'graphical-output')
  if (!plan) return undefined
  const resolved = resolvedRequestKey(request)
  if ('bypass' in resolved) return bypass('graphical-output', resolved.bypass)
  const parts = [...pipeline.map(identityOf), identityOf(plan.family), identityOf(plan.backend?.backend), request.output, asserted ? 1 : 0]
  return `${parts.join('|')}|${resolved.key}`
}

/** The cache key of a request's layout JSON on the positioned pipeline it is
 * laid out on (its caller's staged layout; layout JSON never takes a staged
 * writer), for a request of any output: the layout reads the request's
 * inputs, which its resolved key holds, and never its output, paint backend
 * object or Scene checks. `certified` says whether the request asked for its
 * certificate (`certify: true`, strict layout safety or an ask in force),
 * which is outside the resolved key: an asked request is answered only by an
 * entry that holds a complete proof (plan decision 113(6)). Undefined when the
 * layout is not cached, as for a graphical request. */
export function layoutOutputKey(request: ResolvedRenderRequest, pipeline: readonly (object | undefined)[]): LayoutOutputKey | undefined {
  const plan = cacheablePlan(request, 'layout-output')
  if (!plan) return undefined
  const resolved = resolvedRequestKey(request)
  if ('bypass' in resolved) return bypass('layout-output', resolved.bypass)
  return Object.freeze({ entry: `${[...pipeline.map(identityOf), identityOf(plan.family), 'layout'].join('|')}|${resolved.key}`, certified: certificationAsked(request) })
}

/** A layout JSON request's cache key: the entry its inputs name, and whether
 * it asked for its certificate. */
export interface LayoutOutputKey { readonly entry: string; readonly certified: boolean }

function cacheablePlan(request: ResolvedRenderRequest, owner: OutputOwner): ReturnType<typeof resolvedRenderExecutionPlanOf> | undefined {
  if (!performanceExperimentEnabled('output-cache')) return bypass(owner, 'disabled')
  const plan = resolvedRenderExecutionPlanOf(request)
  if (plan.family.id.startsWith('family:')) return bypass(owner, 'external-family')
  if (plan.backend && !isBuiltInBackend(plan.backend.backend)) return bypass(owner, 'host-backend')
  return plan
}

type OutputOwner = 'graphical-output' | 'layout-output'

function bypass(owner: OutputOwner, reason: string): undefined {
  observeCache(owner, 'bypass', reason)
  return undefined
}

/** A fresh copy of a cached output for one caller. */
export function cachedGraphicalOutput(key: string): GraphicalOutput | undefined {
  const output = outputs.get(key)
  observeCache('graphical-output', output ? 'hit' : 'miss')
  return output && outputCopy(output as GraphicalOutput)
}

/** Keep the cache's own copy of a finished render's output and evidence.
 * With `ifAbsent`, an entry already kept stays, given `output`'s certificate
 * when it holds none and its bytes are `output`'s; a certificate it holds
 * stays. */
export function retainGraphicalOutput(key: string, output: GraphicalOutput, ifAbsent = false): void {
  const kept = outputs.has(key)
  if (ifAbsent && kept) {
    const held = outputs.get(key) as GraphicalOutput
    if (held.layoutCertification || !output.layoutCertification || held.svg !== output.svg) return
    return keepCertificate('graphical-output', key, held, output.layoutCertification, 0)
  }
  // A certificate is weighed as layout JSON is; the rest of the evidence is
  // within the fixed allowance.
  const weight = key.length * 2 + output.svg.length * 2 + 4096 + (output.layoutCertification ? residency(output.layoutCertification) : 0)
  if (weight > MAX_WEIGHT) return observeCache('graphical-output', 'store-skipped', 'weight-limit')
  outputs.set(key, outputCopy(output), weight)
  observeCache('graphical-output', 'store', kept ? 'replace' : undefined)
}

/** A fresh copy of a cached layout JSON answer for one caller. A request
 * that asked for its certificate is answered only by an entry holding a
 * certificate whose proof is complete (plan decision 113(6)): a check that ran
 * out of its allowance, whose charge is therefore unknown, is not known to be
 * the one the request's own check gives. */
export function cachedLayoutOutput(key: LayoutOutputKey): LayoutOutput | undefined {
  const output = outputs.get(key.entry) as LayoutOutput | undefined
  const answers = output !== undefined && (!key.certified || (output.layoutCertification !== undefined && certificationWithoutEmissionCharge(output.layoutCertification) !== undefined))
  observeCache('layout-output', answers ? 'hit' : 'miss', output && !answers ? 'no-complete-certificate' : undefined)
  return answers ? outputCopy(output) : undefined
}

/** Keep the cache's own copy of a finished layout JSON answer, unless one is
 * already kept; one kept without a certificate is given `output`'s. */
export function retainLayoutOutput({ entry: key }: LayoutOutputKey, output: LayoutOutput): void {
  const kept = outputs.has(key)
  if (kept) {
    const held = outputs.get(key) as LayoutOutput
    if (held.layoutCertification || !output.layoutCertification) return
    // The whole answer is weighed: the certificate's field is one more.
    return keepCertificate('layout-output', key, held, output.layoutCertification, 8)
  }
  const copy = outputCopy(output), weight = key.length * 2 + 4096 + residency(copy)
  if (weight > MAX_WEIGHT) return observeCache('layout-output', 'store-skipped', 'weight-limit')
  outputs.set(key, copy, weight)
  observeCache('layout-output', 'store')
}

/** Give a held entry, kept without a certificate, `layoutCertification`: the
 * held copy is the cache's own, so only the certificate and its weight are
 * added. */
function keepCertificate(owner: 'graphical-output' | 'layout-output', key: string, held: GraphicalOutput | LayoutOutput, layoutCertification: PaintLayoutCertification, field: number): void {
  const weight = outputs.weightOf(key)! + field + residency(layoutCertification)
  if (weight > MAX_WEIGHT) return observeCache(owner, 'store-skipped', 'weight-limit')
  outputs.set(key, { ...held, layoutCertification }, weight)
  observeCache(owner, 'store', 'replace')
}

/** An output's copy for the cache or one caller: its certificate, frozen
 * through where it is made, is shared; the rest is an evidence copy. */
function outputCopy<Output extends GraphicalOutput | LayoutOutput>(output: Output): Output {
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(output)) copy[key] = key === 'layoutCertification' ? output.layoutCertification : evidenceCopy((output as unknown as Record<string, unknown>)[key])
  return (Object.isFrozen(output) ? Object.freeze(copy) : copy) as Output
}

/** Receipt evidence and layout JSON are records, arrays and primitives. A
 * copy has the same shape as what a cold render hands its caller, a record or
 * array frozen exactly where the original was, so a cached answer is as
 * mutable as an uncached one and shares nothing with the cache or another
 * caller. */
function evidenceCopy(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  const copy = Array.isArray(value) ? value.map(evidenceCopy) : Object.fromEntries(Object.keys(value).map(key => [key, evidenceCopy((value as Record<string, unknown>)[key])]))
  return Object.isFrozen(value) ? Object.freeze(copy) : copy
}

/** An estimate of a copied answer's residency: its strings, numbers, records
 * and arrays. */
function residency(value: unknown): number {
  if (typeof value === 'string') return 16 + value.length * 2
  if (value === null || typeof value !== 'object') return 8
  let weight = 32
  if (Array.isArray(value)) for (const item of value) weight += 8 + residency(item)
  else for (const key of Object.keys(value)) weight += 8 + residency((value as Record<string, unknown>)[key])
  return weight
}
