import { readProducedFinalGraphPublication } from '../basalt/graph/candidate.ts'
import type { FamilyLayoutResult, FamilyPositionedView } from '../agent/families.ts'
import { transferConstructedBundleRoute } from '../layout/bundle-routes.ts'
import { graphLayoutDecisionsOf, transferGraphLayoutDecisions } from '../layout/decision-evidence.ts'
import { observeCache } from '../performance-observations.ts'
import type { OutputSecurityDiagnostic } from '../output-security.ts'
import type { PaintLayoutCertification } from '../scene/paint-certification.ts'
import { isImmutablePixelTextPart, isRetainedPixelText, transferRetainedPixelText } from '../shared/prepared-text.ts'
import { estimatedResidency } from './cache-residency.ts'
import { WeightedLru } from './weighted-lru.ts'
import { isOwnedFamily } from './owned-family.ts'
import { captureFinalGraphProgram, materializeFinalGraphProgram, type FlatFinalGraphProgram, finalProgramResidency, freezePositionedGraph, isFinishedPositionedGraph, hasMutableFinalGraphProgramme } from '../layout/positioned-values.ts'

const familyIds = new WeakMap<object, number>()
let nextFamilyId = 0
interface PositionedValue { result: FamilyLayoutResult; projection?: FamilyPositionedView }
type PositionedSnapshot = PositionedValue | Readonly<{ kind: 'graph-final'; program: FlatFinalGraphProgram; copied: boolean; compatibility: WeakRef<object>[] }>
function snapshotValue(value: PositionedSnapshot): PositionedValue {
  if (!('program' in value)) return value
  const restored = materializeFinalGraphProgram(value.program, value.compatibility)
  transferGraphLayoutDecisions(value, restored.result)
  retainedResults.add(restored.result)
  if (value.copied) copiedResults.add(restored.result)
  return restored
}
function snapshotNeedsCopy(value: PositionedSnapshot): boolean { return 'program' in value ? value.copied : copiedResults.has(value.result) }
interface DirectResidency { lastUse?: number; locallyRepeated: boolean; drawingWeight?: number; oversized?: boolean }
export interface RetainedDirectDrawing {
  readonly svg: string
  readonly preparedText: boolean
  readonly certification: PaintLayoutCertification
}
const directResidency = new WeakMap<PositionedSnapshot, DirectResidency>()
let directUse = 0
const directOwners = new WeakMap<object, { key: string; snapshot: PositionedSnapshot; request: object; fresh: boolean; use: number | undefined }>()
const MAX_WEIGHT = 16 * 1024 * 1024
const DRAWING_WEIGHT = 8 * 1024 * 1024
const DRAWING_REPLACEMENT_AGE = 128
// One first-use drawing may use a free slot until the next private lookup.
// It can release one older finish for space, even if it then expires unused.
// Removing the drawing (including geometry eviction) clears the pending key.
let pendingDrawing: string | undefined
interface DrawingEntry {
  readonly owner: PositionedSnapshot
  readonly drawing: RetainedDirectDrawing
  readonly baseWeight: number
  finished: FinishedDirectDrawing | undefined
}
const drawings = new WeightedLru<string, DrawingEntry>(128, DRAWING_WEIGHT, key => {
  if (key === pendingDrawing) pendingDrawing = undefined
})
const results = new WeightedLru<string, PositionedSnapshot>(128, MAX_WEIGHT, key => { drawings.delete(key) })
// A rotation of more diagrams than the cache holds evicts every LRU entry
// before its reuse. While the cache is full and its oldest entry was used
// within the last HOT_WINDOW stores per resident entry, the cache is hot:
// new geometry may replace the heaviest entry when it is at most half that
// weight (so a weight-bound cache sheds weight and grows toward its count),
// and otherwise waits in a small probation tier instead of evicting; geometry
// too heavy for probation enters by plain LRU, so none goes unretained. An
// immediate reuse (render then verify of the same text) is served from
// probation; reuse after other geometry was stored shows the entry belongs to
// the working set and promotes it.
const HOT_WINDOW = 4
const PROBATION_WEIGHT = MAX_WEIGHT / 4
// Probation entries are cached entries: their drawings stay reusable until
// they leave both tiers.
const probation = new WeightedLru<string, { snapshot: PositionedSnapshot; weight: number; stored: number }>(4, PROBATION_WEIGHT, key => { if (!results.peek(key)) drawings.delete(key) })
const lastUse = new WeakMap<PositionedSnapshot, number>()
let stores = 0
function lookupPositioned(isolated: string): PositionedSnapshot | undefined {
  let value = results.get(isolated)
  if (!value) {
    const waiting = probation.get(isolated)
    if (waiting) {
      value = waiting.snapshot
      if (waiting.stored !== stores) {
        results.set(isolated, value, waiting.weight)
        probation.delete(isolated)
      }
    }
  }
  if (value) lastUse.set(value, stores)
  return value
}
function residentPositioned(key: string, fresh: boolean): PositionedSnapshot | undefined {
  // Publication of a fresh drawing is not a reuse of its geometry.
  return (fresh ? results.peek(key) : results.get(key)) ?? probation.peek(key)?.snapshot
}
function admitPositioned(isolated: string, weight: number): boolean {
  if (results.canFit(isolated, weight)) return true
  const oldest = results.leastRecentlyUsed()
  const used = oldest && lastUse.get(oldest)
  if (used === undefined || stores - used >= results.size * HOT_WINDOW) return true
  const heaviest = results.heaviest()
  if (!heaviest || weight * 2 > heaviest.weight) return false
  results.delete(heaviest.key)
  return true
}
const retainedResults = new WeakSet<object>()
const copiedResults = new WeakSet<object>()
function isolatedKey(family: object, key: string): string {
  let id = familyIds.get(family)
  if (id === undefined) { id = nextFamilyId++; familyIds.set(family, id) }
  return `${id}:${key}`
}
// Intrinsic collection iterators ignore caller overrides and mutable prototypes.
const recordPrototype = Object.prototype, mapPrototype = Map.prototype, setPrototype = Set.prototype
const mapEntries = Map.prototype.entries, setValues = Set.prototype.values
const mapNext = Object.getPrototypeOf(new Map().entries()).next as MapIterator<[unknown, unknown]>['next']
const setNext = Object.getPrototypeOf(new Set().values()).next as SetIterator<unknown>['next']
function clonedKind(value: object): 'record' | 'array' | 'map' | 'set' | 'builtin' {
  if (Array.isArray(value)) return 'array'
  const prototype = Object.getPrototypeOf(value)
  return prototype === recordPrototype || prototype === null ? 'record'
    : prototype === mapPrototype ? 'map' : prototype === setPrototype ? 'set' : 'builtin'
}

function mapSnapshot(value: object): Array<[unknown, unknown]> {
  const iterator = mapEntries.call(value as Map<unknown, unknown>), entries: Array<[unknown, unknown]> = []
  for (let next = mapNext.call(iterator); !next.done; next = mapNext.call(iterator)) entries.push(next.value)
  return entries
}

function setSnapshot(value: object): unknown[] {
  const iterator = setValues.call(value as Set<unknown>), entries: unknown[] = []
  for (let next = setNext.call(iterator); !next.done; next = setNext.call(iterator)) entries.push(next.value)
  return entries
}

/** A complete value/alias witness permits original immutable substitutions.
 * A failed witness never changes the structuredClone snapshot. */
export function positionedCustodyProof(source: unknown, copy: unknown, immutableText: boolean) {
  const originals = new WeakMap<object, object>(), snapshots = new WeakMap<object, object>()
  const replacements = new WeakMap<object, object>(), metadata: Array<[object, object]> = []
  let hasReplacements = false
  const prove = (a: unknown, b: unknown): boolean => {
    if (a === null || typeof a !== 'object' || b === null || typeof b !== 'object') return Object.is(a, b)
    if (originals.has(a) || snapshots.has(b)) return originals.get(a) === b && snapshots.get(b) === a
    originals.set(a, b); snapshots.set(b, a)
    const kind = clonedKind(b)
    const immutable = isImmutablePixelTextPart(a)
    // Other built-in objects keep their authoritative structuredClone snapshot. Optional
    // custody reuse requires a complete value and bidirectional alias proof.
    if (kind === 'builtin') return false
    if (kind === 'map') {
      const entries = mapSnapshot(a), copied = mapSnapshot(b)
      if (entries.length !== copied.length) return false
      for (let index = 0; index < entries.length; index++) {
        const [key, item] = entries[index]!, [copyKey, copyValue] = copied[index]!
        if (!prove(key, copyKey) || !prove(item, copyValue)) return false
      }
    } else if (kind === 'set') {
      const values = setSnapshot(a), copied = setSnapshot(b)
      if (values.length !== copied.length) return false
      for (let index = 0; index < values.length; index++) if (!prove(values[index], copied[index])) return false
    } else {
      if (Array.isArray(a) !== (kind === 'array')) return false
      // Constructor custody proves frozen, accessor-free data. Mutable source
      // nodes still need a single descriptor snapshot before any recursion:
      // a later Proxy trap can mutate siblings during the proof.
      const descriptors = immutable ? undefined : Object.getOwnPropertyDescriptors(a)
      const keys = descriptors ? Object.keys(descriptors).filter(key => descriptors[key]!.enumerable) : Object.keys(a)
      const copied = Object.keys(b)
      if (kind === 'array' && (descriptors ? descriptors.length?.value : (a as unknown[]).length) !== (b as unknown[]).length) return false
      if (keys.length !== copied.length) return false
      for (let index = 0; index < keys.length; index++) {
        const key = keys[index]!, descriptor = descriptors?.[key]
        if (key !== copied[index] || (descriptor && !('value' in descriptor))) return false
        // structuredClone creates records and arrays with own data properties.
        if (!prove(descriptor ? descriptor.value : (a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false
      }
    }
    if (isRetainedPixelText(a)) metadata.push([a, b])
    if (immutableText && immutable) { replacements.set(b, a); hasReplacements = true }
    return true
  }
  let proved = false
  // Post-admission Proxy reflection can still be observed. A trap failure or
  // inconsistent witness only declines custody; it cannot change admission or
  // the captured structuredClone values. No original graph nodes are returned except
  // value/alias-proved constructor-owned immutable parts.
  try { proved = prove(source, copy) } catch { /* optional custody proof failed */ }
  return proved ? { metadata, replacements, hasReplacements } : undefined
}

/** Metadata alone does not substitute values or merge aliases. If an unrelated
 * built-in value or accessor prevents whole-graph reuse, independently prove each
 * retained text subtree before transferring its preparation authority. */
function transferIndependentTextCustody(source: unknown, copy: unknown): void {
  const seen = new WeakSet<object>()
  const visit = (a: unknown, b: unknown): void => {
    if (a === null || typeof a !== 'object' || b === null || typeof b !== 'object' || seen.has(b)) return
    seen.add(b)
    if (isRetainedPixelText(a)) {
      const proof = positionedCustodyProof(a, b, false)
      if (proof) {
        for (const [original, snapshot] of proof.metadata) transferRetainedPixelText(original, snapshot)
        return
      }
    }
    try {
      const kind = clonedKind(b)
      if (kind === 'map') {
        const entries = mapSnapshot(a), copies = mapSnapshot(b)
        if (entries.length !== copies.length) return
        for (let i = 0; i < entries.length; i++) { visit(entries[i]![0], copies[i]![0]); visit(entries[i]![1], copies[i]![1]) }
      } else if (kind === 'set') {
        const entries = setSnapshot(a), copies = setSnapshot(b)
        if (entries.length !== copies.length) return
        for (let i = 0; i < entries.length; i++) visit(entries[i], copies[i])
      } else if (kind === 'record' || kind === 'array') {
        const descriptors = Object.getOwnPropertyDescriptors(a)
        for (const key of Object.keys(b)) {
          const descriptor = descriptors[key]
          if (descriptor?.enumerable && 'value' in descriptor) visit(descriptor.value, (b as Record<string, unknown>)[key])
        }
      }
    } catch { /* unrelated opaque or changed source data cannot grant custody */ }
  }
  visit(source, copy)
}

/** A copied bundle route keeps its construction ownership, so a cached layout
 * is audited exactly like the fresh one it was copied from. structuredClone
 * preserves shape and order, so source and copy are walked in parallel. */
function transferBundleRouteOwnership(source: unknown, copy: unknown): void {
  const seen = new WeakSet<object>()
  const visit = (a: unknown, b: unknown): void => {
    if (a === null || typeof a !== 'object' || b === null || typeof b !== 'object' || seen.has(a)) return
    seen.add(a)
    transferConstructedBundleRoute(a, b)
    try {
      const kind = clonedKind(b)
      if (kind === 'map') {
        const entries = mapSnapshot(a), copies = mapSnapshot(b)
        for (let i = 0; i < Math.min(entries.length, copies.length); i++) { visit(entries[i]![0], copies[i]![0]); visit(entries[i]![1], copies[i]![1]) }
      } else if (kind === 'set') {
        const entries = setSnapshot(a), copies = setSnapshot(b)
        for (let i = 0; i < Math.min(entries.length, copies.length); i++) visit(entries[i], copies[i])
      } else if (kind === 'record' || kind === 'array') {
        for (const key of Object.keys(b)) {
          const descriptor = Object.getOwnPropertyDescriptor(a, key)
          if (descriptor && 'value' in descriptor) visit(descriptor.value, (b as Record<string, unknown>)[key])
        }
      }
    } catch { /* opaque source data carries no route ownership */ }
  }
  visit(source, copy)
}

// Constructor-owned text parts are deeply frozen, so their estimate is stable.
const immutableTextResidency = new WeakMap<object, number>()
function immutableTextWeight(item: object): number | undefined {
  if (!isImmutablePixelTextPart(item)) return undefined
  let weight = immutableTextResidency.get(item)
  if (weight === undefined) immutableTextResidency.set(item, weight = estimatedResidency(item, MAX_WEIGHT))
  return weight
}

type OwnedSnapshot<T> = { readonly kind: 'copied'; readonly value: T; readonly weight: number } | { readonly kind: 'oversized' | 'uncloneable' | 'unmodelled' }

/** One walk over a graph this package constructed: an original family
 * producer's fresh result, or this cache's own snapshot. Such graphs hold no
 * caller Proxy (request data reaches producers only as plain immutable
 * snapshots), so plain reads replace the structuredClone admission and custody-proof
 * walks. The result matches that path's successful proof: mutable records,
 * arrays, Maps and Sets are copied with aliases intact, constructor-owned
 * immutable text is shared, and bundle-route and retained-text custody move
 * to the copies. The residency estimate is accumulated in the same walk. A
 * function or symbol is `uncloneable`, exactly as structuredClone would reject
 * it; any other value outside the model is `unmodelled`, and the caller keeps
 * the structuredClone path. */
function ownedPositionedSnapshot<T>(source: T, limit: number): OwnedSnapshot<T> {
  const copies = new Map<object, object>()
  let weight = 0, unmodelled = false, uncloneable = false
  const copy = (value: unknown): unknown => {
    if (unmodelled || weight > limit) return undefined
    if (typeof value === 'string') { weight += value.length * 4 + 16; return value }
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'function' || typeof value === 'symbol') unmodelled = uncloneable = true
      weight += 16
      return value
    }
    const existing = copies.get(value)
    if (existing) { weight += 8; return existing }
    const textWeight = immutableTextWeight(value)
    if (textWeight !== undefined) { copies.set(value, value); weight += textWeight; return value }
    const kind = clonedKind(value)
    let target: object
    weight += 64
    if (kind === 'map') {
      const map = new Map<unknown, unknown>()
      copies.set(value, target = map)
      for (const [key, item] of mapSnapshot(value)) { weight += 32; map.set(copy(key), copy(item)) }
    } else if (kind === 'set') {
      const set = new Set<unknown>()
      copies.set(value, target = set)
      for (const item of setSnapshot(value)) { weight += 16; set.add(copy(item)) }
    } else if (kind === 'record' || kind === 'array') {
      const record = (kind === 'array' ? new Array((value as unknown[]).length) : {}) as Record<string, unknown>
      copies.set(value, target = record)
      for (const key of Object.keys(value)) {
        weight += key.length * 2 + 16
        const captured = copy((value as Record<string, unknown>)[key])
        // Like structuredClone, preserve authored names such as __proto__
        // as own mutable data, without invoking an inherited setter.
        if (key in record) Object.defineProperty(record, key, { value: captured, enumerable: true, writable: true, configurable: true })
        else record[key] = captured
      }
    } else {
      unmodelled = true
      return undefined
    }
    transferConstructedBundleRoute(value, target)
    transferRetainedPixelText(value, target)
    return target
  }
  const value = copy(source) as T
  return uncloneable ? { kind: 'uncloneable' } : unmodelled ? { kind: 'unmodelled' } : weight > limit ? { kind: 'oversized' } : { kind: 'copied', value, weight }
}

/** Public copies remain independent mutable snapshots. Private copies (direct
 * drawing, projection and certification) may share only constructor-owned
 * immutable text, preserving custody cost and certification work.
 * `ownedSource` asserts the graph was constructed by this package (see
 * ownedPositionedSnapshot); every other source keeps structuredClone admission. */
export function clonePositioned<T>(source: T, immutableText = false, ownedSource = false): T {
  if (immutableText && ownedSource) {
    const owned = ownedPositionedSnapshot(source, Infinity)
    if (owned.kind === 'copied') return owned.value
  }
  // structuredClone admission must precede reflection: even a descriptor trap can
  // delete an uncloneable Proxy before structuredClone gets to reject it.
  const copy = structuredClone(source)
  transferBundleRouteOwnership(source, copy)
  const proof = positionedCustodyProof(source, copy, immutableText)
  if (!proof) { transferIndependentTextCustody(source, copy); return copy }
  const { metadata, replacements, hasReplacements } = proof
  for (const [a, b] of metadata) transferRetainedPixelText(a, b)
  if (!hasReplacements) return copy
  const seen = new WeakSet<object>()
  const retain = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value
    const replacement = replacements.get(value)
    if (replacement) return replacement
    if (seen.has(value)) return value
    seen.add(value)
    const kind = clonedKind(value)
    if (kind === 'map') {
      const entries = mapSnapshot(value), target = value as Map<unknown, unknown>
      let changed = false
      for (const entry of entries) {
        const key = retain(entry[0]), item = retain(entry[1])
        if (key !== entry[0] || item !== entry[1]) { entry[0] = key; entry[1] = item; changed = true }
      }
      if (changed) { target.clear(); for (const [key, item] of entries) target.set(key, item) }
    } else if (kind === 'set') {
      const entries = setSnapshot(value), target = value as Set<unknown>
      let changed = false
      for (let index = 0; index < entries.length; index++) {
        const item = retain(entries[index])
        if (item !== entries[index]) { entries[index] = item; changed = true }
      }
      if (changed) { target.clear(); for (const item of entries) target.add(item) }
    } else if (kind === 'record' || kind === 'array') {
      const target = value as Record<string, unknown>
      for (const key of Object.keys(value)) {
        const item = target[key], retained = retain(item)
        if (retained !== item) target[key] = retained
      }
    }
    return value
  }
  return retain(copy) as T
}
/** Membership records actual private cache geometry, including its operation
 * wrappers, never a caller brand. */
export function isRetainedPositionedSnapshot(result: object): boolean { return retainedResults.has(result) }
/** Captured geometry stays cache-private even when a drawing must be rebuilt. */
export function positionedDrawingNeedsCopy(result: object): boolean { return copiedResults.has(result) }
export function cachedPositioned(family: object, key: string, alreadyObserved = false, immutableText = false): FamilyLayoutResult | undefined {
  const value = lookupPositioned(isolatedKey(family, key))
  if (!alreadyObserved) observeCache('positioned-layout', value ? 'hit' : 'miss')
  if (!value) return undefined
  // The cache's own snapshot: copied here, or an original producer's result.
  // A finished graph is immutable and shared; only its wrapper is the caller's.
  const actual = snapshotValue(value)
  const copy = sharesPositioned(actual.result) ? { ...actual.result } : clonePositioned(actual.result, immutableText, true)
  transferGraphLayoutDecisions(actual.result, copy)
  return copy
}
/** One synchronous read of the SAME source cache entry. The opaque operation
 * lives only for this request callback; it never authorizes arbitrary fields. */
export function withCachedFinalGraphProgram<T>(family: object, key: string, request: object, use: (operation: object) => T): T | undefined {
  const isolated = isolatedKey(family, key)
  let snapshot = lookupPositioned(isolated)
  observeCache('positioned-layout', snapshot ? 'hit' : 'miss')
  // The original private borrow falls through to its public-copy lookup on
  // a miss. Its observer may have populated this same key synchronously.
  // Keep that fallback probe without observing a second logical lookup.
  if (!snapshot) snapshot = lookupPositioned(isolated)
  if (!snapshot) return undefined
  if (!('program' in snapshot)) throw new TypeError('Retained graph has no complete flat final program')
  const operation = Object.freeze({})
  directOwners.set(operation, { key: isolated, snapshot, request, fresh: false, use: undefined })
  try { return use(operation) } finally { directOwners.delete(operation) }
}
/** Enrolled internal constructor read. A shape, expired operation or evicted
 * entry cannot issue a fresh drawing source. A diagnostic callback may evict
 * the captured entry after lookup; that does not invalidate this operation. No compatibility memo is read. */
export function readCachedFinalGraphProgram(operation: object, request: object): FlatFinalGraphProgram {
  const owner = directOwners.get(operation)
  if (!owner || owner.request !== request || !('program' in owner.snapshot)) throw new TypeError('Final drawing requires its live retained request operation')
  return owner.snapshot.program
}
/** Actual raw producer decisions; the caller replays its CURRENT request
 * role exactly as the original positioning seam does. */
export function cachedFinalGraphDecisions(operation: object, request: object) {
  readCachedFinalGraphProgram(operation, request)
  return graphLayoutDecisionsOf(directOwners.get(operation)!.snapshot)
}
/** A finished graph layout result needs no private copy: nothing edits it, so
 * every consumer may share it (layout/positioned-values.ts). */
export function sharesPositioned(result: FamilyLayoutResult): boolean {
  return isFinishedPositionedGraph(result.positioned)
}
/** Only the private direct-drawing renderer may borrow this certified snapshot. */
export function borrowedPositioned(family: object, key: string, directSvgRequest?: object, reuseCapturedDrawing = false): PositionedValue | undefined {
  const isolated = isolatedKey(family, key)
  const value = lookupPositioned(isolated)
  observeCache('positioned-layout', value ? 'hit' : 'miss')
  // Only the private renderer opts in after checking the captured family,
  // backend, direct-drawing producer and metric identities. Generic/public cache
  // users do not acquire a drawing capability by supplying a request object.
  if (reuseCapturedDrawing && directSvgRequest && value && !directResidency.has(value)) {
    directResidency.set(value, { locallyRepeated: false })
  }
  if (directSvgRequest && value && directResidency.has(value) && (reuseCapturedDrawing || !snapshotNeedsCopy(value))) {
    const actual = snapshotValue(value)
    return { ...actual, result: directWrapper(isolated, value, directSvgRequest, false, actual.result) }
  }
  return value ? snapshotValue(value) : undefined
}
// The operation owns this wrapper. The request and the cache graph must
// not keep each other alive after an early exit or eviction.
function directWrapper(key: string, snapshot: PositionedSnapshot, request: object, fresh: boolean, actual = snapshotValue(snapshot).result): FamilyLayoutResult {
  const result = Object.freeze({ ...actual })
  transferGraphLayoutDecisions(actual, result)
  directOwners.set(result, { key, snapshot, request, fresh, use: undefined })
  retainedResults.add(result)
  if (snapshotNeedsCopy(snapshot)) copiedResults.add(result)
  return result
}
/** `ownedProducer`: the value is an original family producer's fresh result. */
export function retainPositioned(family: object, key: string, value: FamilyLayoutResult, projection?: FamilyPositionedView, ownedProducer = false): void {
  retainSnapshot(family, key, value, projection, true, ownedProducer)
}
/** Fresh original Flowchart/State/Sequence/Pie geometry, private direct-drawing SVG only. */
export function retainOwnedDirectSvgPositioned(family: object, key: string, value: FamilyLayoutResult, projection?: FamilyPositionedView, request?: object): FamilyLayoutResult | undefined {
  const retained = retainSnapshot(family, key, value, projection, false, true)
  if (request && retained && projection) return directWrapper(isolatedKey(family, key), retained, request, true, value)
}
/** The private renderer owns the fresh operation, but the cache needs an
 * independent copy of this producer's geometry. */
export function retainCapturedDirectSvgPositioned(family: object, key: string, value: FamilyLayoutResult, projection: FamilyPositionedView, request: object): void {
  retainSnapshot(family, key, value, projection, true, true, request)
}
function retainSnapshot(family: object, key: string, value: FamilyLayoutResult, projection: FamilyPositionedView | undefined, copy: boolean, ownedProducer: boolean, captureRequest?: object): PositionedSnapshot | undefined {
  // A finished graph is frozen and shared; the cache copies only the
  // request's wrapper and its public projection view, which callers may edit.
  const finishedGraph = sharesPositioned(value)
  if (finishedGraph) freezePositionedGraph(value.positioned)
  const shared = copy && finishedGraph
  const snapshot: PositionedValue = shared ? { result: { ...value }, ...(projection ? { projection: clonePositioned(projection, true, ownedProducer) } : {}) }
    : { result: value, ...(projection ? { projection } : {}) }
  const fixedWeight = key.length * 2 + estimatedResidency(graphLayoutDecisionsOf(value), MAX_WEIGHT) + 1024
  const owned = copy && ownedProducer && !shared ? ownedPositionedSnapshot(snapshot, MAX_WEIGHT - fixedWeight) : undefined
  // C4 identity planners carry callbacks. Keep the complete authoritative
  // artifact uncached when a private snapshot cannot preserve its evidence.
  if (owned?.kind === 'uncloneable') { observeCache('positioned-layout', 'store-skipped', 'uncloneable'); return }
  const weight = owned?.kind === 'copied' ? fixedWeight + owned.weight : owned?.kind === 'oversized' ? Infinity
    : fixedWeight + estimatedResidency(snapshot, MAX_WEIGHT, immutableTextWeight)
  if (weight > MAX_WEIGHT) { observeCache('positioned-layout', 'store-skipped', 'weight-limit'); return }
  let retained: PositionedSnapshot = snapshot
  if (owned?.kind === 'copied') retained = owned.value
  else if (copy && !shared) {
    try { retained = clonePositioned(snapshot, true) } catch (error) {
      if (error instanceof Error && error.name === 'DataCloneError') { observeCache('positioned-layout', 'store-skipped', 'uncloneable'); return }
      throw error
    }
  }
  // The same original Flow/State key has one final representation, whether
  // its next consumer is private drawing, complete layout or projection.
  const familyId = (family as { readonly id?: unknown }).id
  if ((finishedGraph || hasMutableFinalGraphProgramme(value.positioned)) && isOwnedFamily(family) && (familyId === 'flowchart' || familyId === 'state')) {
    const compatibility: WeakRef<object>[] = []
    const program = captureFinalGraphProgram(retained, weight - fixedWeight, compatibility, snapshot)
    if (program) retained = Object.freeze({ kind: 'graph-final', program, copied: copy, compatibility })
  }
  transferGraphLayoutDecisions(value, retained)
  if (copy && !('program' in retained)) transferGraphLayoutDecisions(value, retained.result)
  if (!copy) directResidency.set(retained, { locallyRepeated: false })
  const isolated = publishPositionedSnapshot(family, key, retained, weight)
  if (!('program' in retained)) {
    retainedResults.add(retained.result)
    if (copy) copiedResults.add(retained.result)
  }
  // Require a complete modeled copy, including aliases and text custody.
  // The operation still draws its original, never the cache's copy.
  if (captureRequest && owned?.kind === 'copied') {
    directResidency.set(retained, { locallyRepeated: false })
    directOwners.set(value, { key: isolated, snapshot: retained, request: captureRequest, fresh: true, use: undefined })
  }
  return retained
}

/** The request acquired this entry through the full private positioning key.
 * A public layout copy or arbitrary request/layout pair cannot inherit it. */
export function cachedDirectDrawing(request: object, layout: FamilyLayoutResult, originalProducer: boolean): RetainedDirectDrawing | undefined {
  const entry = directOwners.get(layout)
  if (!originalProducer) {
    directOwners.delete(layout)
    return undefined
  }
  if (!entry || entry.request !== request || residentPositioned(entry.key, entry.fresh) !== entry.snapshot) return undefined
  if (pendingDrawing !== undefined) {
    if (pendingDrawing === entry.key) pendingDrawing = undefined
    else drawings.delete(pendingDrawing)
  }
  // Only a geometry hit can consume a drawing or age the working set.
  if (entry.fresh) return undefined
  const serial = ++directUse
  const residency = directResidency.get(entry.snapshot)!
  residency.locallyRepeated = residency.lastUse === serial - 1
  entry.use = serial
  residency.lastUse = serial
  const retained = drawings.get(entry.key)
  return retained?.owner === entry.snapshot ? retained.drawing : undefined
}

/** Derived drawings have their own bounded tier and cannot evict geometry.
 * Cold cyclic sources use spare capacity after the first use. Consecutive reuse or a working-set
 * change that leaves the oldest drawing unused may replace drawings.
 * Evicting geometry invalidates its dependent certified drawing artifact. */
/** A locally repeated drawing, or one replacing a drawing unused for
 * DRAWING_REPLACEMENT_AGE direct-drawing uses, may evict; others enter only when they fit. */
function drawingMayEnter(key: string, weight: number, residency: { locallyRepeated: boolean }): boolean {
  if (residency.locallyRepeated || drawings.canFit(key, weight)) return true
  const oldest = drawings.leastRecentlyUsed()
  const oldestUse = oldest && directResidency.get(oldest.owner)?.lastUse
  return oldestUse !== undefined && directUse - oldestUse >= DRAWING_REPLACEMENT_AGE
}
export function retainDirectDrawing(request: object, layout: FamilyLayoutResult, drawing: RetainedDirectDrawing): RetainedDirectDrawing | undefined {
  const entry = directOwners.get(layout)
  if (!entry || entry.request !== request) return
  const residency = directResidency.get(entry.snapshot)!
  // A nested use can finish this key before the outer certificate arrives.
  if ((!entry.fresh && entry.use !== residency.lastUse) || residentPositioned(entry.key, entry.fresh) !== entry.snapshot) return
  if (entry.fresh) {
    // The passed certificate from certifyDirectPaint has fixed fields and
    // literal limitations. Exclude variable evidence: the larger repaired
    // record with an empty SVG costs < 5 KiB including the 1024 overhead.
    // Reserve 8 KiB without a fresh walk. Recheck if certificate fields grow.
    // A nested render may already have used this snapshot or the pending slot.
    const proof = drawing.certification
    if (proof.status !== 'passed' || proof.issues.length || proof.geometry || proof.layoutCost || proof.outputDigest
      || residency.lastUse !== undefined || pendingDrawing !== undefined || drawings.peek(entry.key)) return
    const weight = entry.key.length * 2 + drawing.svg.length * 4 + 8192
    if (!drawings.canFit(entry.key, weight)) {
      // One older finished output may make room for a new drawing.
      // Keep the certified drawing and its recency. Test the exact combined
      // weight before releasing anything, including on oversized misses.
      if (weight > DRAWING_WEIGHT || !drawings.canFit(entry.key, 0)) return
      if (!drawings.decreaseFirstWeight((key, donor) => {
        if (!donor.finished || !drawings.canFit(key, donor.baseWeight + weight)) return
        donor.finished = undefined
        return donor.baseWeight
      })) return
    }
    drawings.set(entry.key, { owner: entry.snapshot, drawing, baseWeight: weight, finished: undefined }, weight)
    pendingDrawing = entry.key
    return drawing
  }
  if (residency.oversized) { observeCache('direct-drawing', 'store-skipped', 'weight-limit'); return }
  const lowerBound = residency.drawingWeight ?? entry.key.length * 2 + drawing.svg.length * 4 + 1024
  if (!drawingMayEnter(entry.key, lowerBound, residency)) {
    observeCache('direct-drawing', 'store-skipped', 'drawing-budget'); return
  }
  // The certified artifact deliberately excludes construction paint and its
  // geometry aliases. Its parent owns those graphs; this tier needs only the
  // reusable SVG, prepared-text decision and completed paint certificate.
  const weight = entry.key.length * 2 + estimatedResidency(drawing, DRAWING_WEIGHT) + 1024
  residency.drawingWeight = weight
  if (weight > DRAWING_WEIGHT) {
    residency.oversized = true
    observeCache('direct-drawing', 'store-skipped', 'weight-limit'); return
  }
  if (!drawingMayEnter(entry.key, weight, residency)) {
    observeCache('direct-drawing', 'store-skipped', 'drawing-budget'); return
  }
  drawings.set(entry.key, { owner: entry.snapshot, drawing, baseWeight: weight, finished: undefined }, weight)
  return drawing
}

/** The finished output of a retained drawing: the final, secured SVG and its
 * security diagnostics, for one exact set of finishing inputs (`identity`). */
export interface FinishedDirectDrawing {
  readonly identity: string
  readonly svg: string
  readonly diagnostics: readonly OutputSecurityDiagnostic[]
}

/** A nested private lookup can consume a pending drawing or replace its
 * geometry. A stale operation must neither publish nor refresh recency. */
function finishEntry(request: object, layout: FamilyLayoutResult, drawing: RetainedDirectDrawing): DrawingEntry | undefined {
  const owner = directOwners.get(layout)
  if (!owner || owner.request !== request || residentPositioned(owner.key, true) !== owner.snapshot) return
  const current = drawings.peek(owner.key)
  if (!current || current.drawing !== drawing || current.owner !== owner.snapshot) return
  const residency = directResidency.get(owner.snapshot)!
  if (owner.use !== residency.lastUse || (owner.fresh && pendingDrawing !== owner.key)) return
  return current
}

export function finishedDirectDrawing(request: object, layout: FamilyLayoutResult, drawing: RetainedDirectDrawing, identity: string): FinishedDirectDrawing | undefined {
  const finished = finishEntry(request, layout, drawing)?.finished
  return finished?.identity === identity ? finished : undefined
}

/** The enrolled direct producer publishes only its completed source field
 * program. This is an internal cache write, never a public restore/receipt API. */
export function retainProducedFinalGraphProgram(publication: unknown, request: object): void {
  const { descriptor: family, key, program, decisionOwner } = readProducedFinalGraphPublication(publication, request)
  const id = (family as { readonly id?: unknown }).id
  if (!isOwnedFamily(family) || id !== 'flowchart' && id !== 'state') throw new TypeError('Final program requires its original graph family')
  const fixedWeight = key.length * 2 + estimatedResidency(graphLayoutDecisionsOf(decisionOwner), MAX_WEIGHT) + 1024
  const fieldWeight = finalProgramResidency(program, MAX_WEIGHT, immutableTextWeight)
  const weight = fixedWeight + fieldWeight
  readProducedFinalGraphPublication(publication, request)
  if (weight > MAX_WEIGHT) { observeCache('positioned-layout', 'store-skipped', 'weight-limit'); readProducedFinalGraphPublication(publication, request); return }
  const retained: PositionedSnapshot = Object.freeze({ kind: 'graph-final', program: Object.freeze({ ...program, weight: fieldWeight }), copied: false, compatibility: [] })
  transferGraphLayoutDecisions(decisionOwner, retained)
  directResidency.set(retained, { locallyRepeated: false })
  const isolated = publishPositionedSnapshot(family, key, retained, weight)
  try { readProducedFinalGraphPublication(publication, request) } catch (error) {
    if (results.peek(isolated) === retained) results.delete(isolated)
    if (probation.peek(isolated)?.snapshot === retained) probation.delete(isolated)
    throw error
  }
}
function publishPositionedSnapshot(family: object, key: string, retained: PositionedSnapshot, weight: number): string {
  const isolated = isolatedKey(family, key)
  stores++
  if (weight > PROBATION_WEIGHT || admitPositioned(isolated, weight)) results.set(isolated, retained, weight)
  else probation.set(isolated, { snapshot: retained, weight, stored: stores }, weight)
  lastUse.set(retained, stores)
  return isolated
}

/** Charge the secured bytes to this exact drawing. First use can occupy
 * spare space only. A refusal leaves the original drawing intact. */
export function retainFinishedDirectDrawing(request: object, layout: FamilyLayoutResult, drawing: RetainedDirectDrawing, finished: FinishedDirectDrawing): void {
  const current = finishEntry(request, layout, drawing)
  if (!current) return
  const owner = directOwners.get(layout)!
  const weight = current.baseWeight + estimatedResidency(finished, DRAWING_WEIGHT)
  const fits = weight <= DRAWING_WEIGHT && (owner.fresh
    ? drawings.canFit(owner.key, weight)
    : drawingMayEnter(owner.key, weight, directResidency.get(current.owner)!))
  if (!fits) {
    observeCache('direct-drawing', 'store-skipped', 'finished-budget'); return
  }
  current.finished = finished
  drawings.set(owner.key, current, weight)
  // Reweighting fires the removal hook. Keep first use pending until
  // the next private lookup consumes or expires it.
  if (owner.fresh) pendingDrawing = owner.key
}
