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
import { observeCache, observeProofBudget } from './performance-observations.ts'
import { resolvedRequestKey } from './positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from './render-contract.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { isBuiltInBackend } from './scene/backend.ts'
import type { PaintLayoutCertification } from './scene/paint-certification.ts'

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
 * no caller can change what the next one receives. */
export interface GraphicalOutput extends OutputEvidence {
  readonly svg: string
  readonly securityDiagnostics: readonly OutputSecurityDiagnostic[]
  readonly layoutCertification?: PaintLayoutCertification
}

/** A layout keeps only its public value and independent receipt evidence.
 * A missing certificate leaves the ordinary lazy read in charge. */
export interface LayoutOutput extends OutputEvidence {
  readonly layout: RenderedLayout
  readonly layoutCertification?: PaintLayoutCertification
}

// Eager and lazy are separate opt-in prototypes. Both require the normal
// output cache and its eligibility decisions.
const environment = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
const verifyEvidence = environment?.AGENTIC_MERMAID_VERIFY_EVIDENCE
const configuredBytes = environment?.AGENTIC_MERMAID_PENDING_BYTES
const limitBytes = verifyEvidence === 'lazy' && configuredBytes !== undefined && /^\d+$/.test(configuredBytes) && Number.isSafeInteger(Number(configuredBytes))
  ? Number(configuredBytes) : undefined
const pressure = environment?.AGENTIC_MERMAID_PENDING_PRESSURE
export function proofBudgetEnabled(): boolean {
  return limitBytes !== undefined && verifyEvidenceLazy()
}
export function verifyEvidenceEnabled(): boolean {
  return (verifyEvidence === '1' || verifyEvidence === 'lazy') && performanceExperimentEnabled('output-cache')
}
export function verifyEvidenceLazy(): boolean {
  return verifyEvidence === 'lazy' && performanceExperimentEnabled('output-cache')
}

/** Which of its finished outputs verify keeps for later calls. */
export interface VerifyKeeping { readonly svg: boolean; readonly layout: boolean }

const KEEP_NOTHING: VerifyKeeping = Object.freeze({ svg: false, layout: false })
let keeping: VerifyKeeping | undefined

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
type Finished = GraphicalOutput | LayoutOutput
const outputs = new WeightedLru<string, Finished>(MAX_ENTRIES, MAX_WEIGHT, limitBytes === undefined ? undefined : removedOutput)

type DeferredProof = () => PaintLayoutCertification | undefined
type Pending = { key: string; owner: OutputOwner; produce: DeferredProof; group?: ProofGroup }
type ProofGroup = { bytes: number; slots: Map<Finished, Pending> }

// Without an explicit budget only the last verify step serves deferred reads.
// With a budget, the set orders whole verifications from least to most
// recently used. Slots remain tied to the exact private output objects.
let pending: WeakMap<Finished, Pending> | undefined
const groups = new Set<ProofGroup>()
let collecting: ProofGroup | undefined
let bytes = 0, peakBytes = 0, peakGroups = 0

function observeProof(outcome: Parameters<typeof observeProofBudget>[0], groupBytes = 0): void {
  if (limitBytes !== undefined) observeProofBudget(outcome, bytes, groups.size, peakBytes, peakGroups, limitBytes, groupBytes)
}

export function forgetVerifiedGeometry(): void {
  if (limitBytes === undefined) pending = undefined
}

/** Internal heap probe. Release producers without computing receipts or
 * removing finished answers. Peak observations cover the process lifetime. */
export function purgePendingProofs(): void {
  pending = undefined
  groups.clear()
  const discarded = bytes
  bytes = 0
  observeProof('discard', discarded)
}

/** Collect both outputs before charging their shared drawing once. An
 * interrupted verify publishes no pending producers. */
export function withProofBudget<T>(estimatedBytes: number, run: () => T): T {
  if (!proofBudgetEnabled()) return run()
  const estimate = Math.ceil(estimatedBytes)
  const group: ProofGroup = { bytes: Number.isSafeInteger(estimate) && estimate > 0 ? estimate : 0, slots: new Map() }
  const prior = collecting
  collecting = group
  let result: T
  try { result = run() } finally { collecting = prior }
  admitGroup(group)
  return result
}

function promote(group: ProofGroup): void {
  if (groups.delete(group)) groups.add(group)
}

function offerProof(key: string, owner: OutputOwner, produce?: DeferredProof): void {
  if (!produce) return
  const entry = outputs.get(key)
  if (!entry || entry.layoutCertification) return
  if (limitBytes !== undefined) {
    const existing = pending?.get(entry)?.group
    if (existing) return promote(existing)
    collecting?.slots.set(entry, { key, owner, produce, group: collecting })
    return
  }
  pending ??= new WeakMap()
  pending.set(entry, { key, owner, produce })
}

/** An output may disappear while the other one is stored, or while an
 * older producer under pressure upgrades its answer. Recheck both bindings. */
function admitGroup(group: ProofGroup): void {
  if (limitBytes === undefined) return
  for (;;) {
    for (const [entry, slot] of group.slots) {
      if (outputs.peek(slot.key) !== entry || pending?.has(entry)) group.slots.delete(entry)
    }
    if (!group.slots.size) return
    if (!group.bytes || group.bytes > limitBytes) return dropGroup(group, 'oversize')
    if (bytes <= limitBytes - group.bytes) break
    if (pressure === 'skip') return observeProof('skip', group.bytes)
    dropGroup(groups.values().next().value!, 'evict')
  }
  pending ??= new WeakMap()
  for (const [entry, slot] of group.slots) pending.set(entry, slot)
  groups.add(group)
  bytes += group.bytes
  peakBytes = Math.max(peakBytes, bytes)
  peakGroups = Math.max(peakGroups, groups.size)
  observeProof('store', group.bytes)
}

/** Pressure acts on whole groups. Unlink before calling any producer so
 * a nested read cannot consume a proof twice. Oversize groups never enter
 * the pool, including under a zero-byte budget. */
function dropGroup(group: ProofGroup, reason: 'evict' | 'oversize'): void {
  if (groups.delete(group)) bytes -= group.bytes
  for (const [entry, slot] of group.slots) if (pending?.get(entry) === slot) pending.delete(entry)
  observeProof(reason, group.bytes)
  if (pressure === 'certify') for (const [entry, slot] of group.slots) {
    const result = materialize(entry, slot, true)
    observeProof(result ? 'certify' : 'failed', group.bytes)
  }
  group.slots.clear()
}

function removedOutput(key: string, entry: Finished): void {
  const slot = pending?.get(entry)
  if (slot?.key === key) unlink(entry, slot, false)
}

/** Until the last producer leaves, either one may still need the entire
 * drawing. A receipt read promotes its remaining sibling, eviction does not. */
function unlink(entry: Finished, slot: Pending, read: boolean): void {
  pending?.delete(entry)
  const group = slot.group
  if (!group) return
  group.slots.delete(entry)
  if (!group.slots.size) {
    if (groups.delete(group)) bytes -= group.bytes
    observeProof(read ? 'release' : 'discard', group.bytes)
  } else if (read) promote(group)
  else observeProof('discard', group.bytes)
}

/** A late reader captures only a key, never an entry or a producer. */
export function lazyEvidenceFor(key: string): DeferredProof | undefined {
  if ((!pending && limitBytes === undefined) || !verifyEvidenceLazy()) return undefined
  return () => resolveProof(key)
}

function resolveProof(key: string): PaintLayoutCertification | undefined {
  const stored = outputs.get(key)
  if (stored?.layoutCertification) return evidenceCopy(stored.layoutCertification) as PaintLayoutCertification
  const slot = stored && pending?.get(stored)
  if (!stored || !slot || slot.key !== key) {
    observeProof('miss')
    return undefined
  }
  unlink(stored, slot, true)
  const proof = materialize(stored, slot, false)
  observeProof(proof ? 'hit' : 'failed', slot.group?.bytes)
  return proof
}

/** Both pressure and receipt reads use the same authoritative producer.
 * A replaced output, failed proof or nested store falls back to the normal
 * path. An oversized upgrade can still answer a read directly. */
function materialize(stored: Finished, slot: Pending, pressure: boolean): PaintLayoutCertification | undefined {
  const { key, owner } = slot
  if (outputs.peek(key) !== stored || pending?.has(stored)) return undefined
  let proof: PaintLayoutCertification | undefined
  try { proof = slot.produce() } catch { return undefined }
  if (!proof || outputs.peek(key) !== stored || pending?.has(stored)) return undefined
  const upgraded = { ...stored, layoutCertification: evidenceCopy(proof) as PaintLayoutCertification }
  const size = 'svg' in upgraded ? upgraded.svg.length * 2 + residency(proof) : residency(upgraded)
  const weight = key.length * 2 + 4096 + size
  if (weight <= MAX_WEIGHT) {
    outputs.set(key, upgraded, weight)
    observeCache(owner, 'store', 'replace')
  } else {
    observeCache(owner, 'store-skipped', 'weight-limit')
    if (pressure) return undefined
  }
  return pressure ? proof : evidenceCopy(proof) as PaintLayoutCertification
}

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
 * object or Scene checks. Undefined when the layout is not cached, as for a
 * graphical request. */
export function layoutOutputKey(request: ResolvedRenderRequest, pipeline: readonly (object | undefined)[]): string | undefined {
  const plan = cacheablePlan(request, 'layout-output')
  if (!plan) return undefined
  const resolved = resolvedRequestKey(request)
  if ('bypass' in resolved) return bypass('layout-output', resolved.bypass)
  return `${[...pipeline.map(identityOf), identityOf(plan.family), 'layout'].join('|')}|${resolved.key}`
}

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
  return output && evidenceCopy(output) as GraphicalOutput
}

/** Verify may upgrade an earlier answer that lacked a certificate. It
 * cannot evict evidence a caller already paid to compute. */
function shouldKeepExisting(key: string, incoming: GraphicalOutput | LayoutOutput): boolean {
  return !incoming.layoutCertification || !verifyEvidenceEnabled() || !!outputs.get(key)?.layoutCertification
}

/** Keep the cache's own copy of a finished render's output and evidence. */
export function retainGraphicalOutput(key: string, output: GraphicalOutput, ifAbsent = false, lazy?: DeferredProof): void {
  const kept = outputs.has(key)
  if (ifAbsent && kept && shouldKeepExisting(key, output)) {
    // A proof of the verified bytes can upgrade an old answer only if
    // the answer actually has those bytes.
    if (lazy && (outputs.get(key) as GraphicalOutput).svg === output.svg) offerProof(key, 'graphical-output', lazy)
    return
  }
  const certificateBytes = output.layoutCertification && verifyEvidenceEnabled() ? residency(output.layoutCertification) : 0
  const weight = key.length * 2 + output.svg.length * 2 + 4096 + certificateBytes
  if (weight > MAX_WEIGHT) return observeCache('graphical-output', 'store-skipped', 'weight-limit')
  outputs.set(key, evidenceCopy(output) as GraphicalOutput, weight)
  offerProof(key, 'graphical-output', lazy)
  observeCache('graphical-output', 'store', kept ? 'replace' : undefined)
}

/** A fresh copy of a cached layout JSON answer for one caller. */
export function cachedLayoutOutput(key: string): LayoutOutput | undefined {
  const output = outputs.get(key)
  observeCache('layout-output', output ? 'hit' : 'miss')
  return output && evidenceCopy(output) as LayoutOutput
}

/** Charge the private copy including any certificate against the same limit. */
export function retainLayoutOutput(key: string, output: LayoutOutput, lazy?: DeferredProof): void {
  const kept = outputs.has(key)
  if (kept && shouldKeepExisting(key, output)) return offerProof(key, 'layout-output', lazy)
  // Under lazy verification the caller receives the detached copy and
  // the cache takes ownership of the original private projection.
  const copy = lazy ? { ...output, layout: { ...output.layout } } : evidenceCopy(output) as LayoutOutput
  const weight = key.length * 2 + 4096 + residency(copy)
  if (weight > MAX_WEIGHT) return observeCache('layout-output', 'store-skipped', 'weight-limit')
  outputs.set(key, copy, weight)
  offerProof(key, 'layout-output', lazy)
  observeCache('layout-output', 'store', kept ? 'replace' : undefined)
}

/** Receipt evidence and layout JSON are records, arrays and primitives. A
 * copy has the same shape as what a cold render hands its caller, a record or
 * array frozen exactly where the original was, so a cached answer is as
 * mutable as an uncached one and shares nothing with the cache or another
 * caller. */
export function evidenceCopy(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const copy = value.map(evidenceCopy)
    return Object.isFrozen(value) ? Object.freeze(copy) : copy
  }
  // Detaching verification as well as two receipts can copy many small
  // boxes. Build the same plain record without a temporary pair per field.
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    const item = evidenceCopy((value as Record<string, unknown>)[key])
    if (key === '__proto__') Object.defineProperty(copy, key, { value: item, enumerable: true, configurable: true, writable: true })
    else copy[key] = item
  }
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
