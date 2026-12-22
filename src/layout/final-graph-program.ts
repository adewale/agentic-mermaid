import { estimatedResidency } from '../experimental/cache-residency.ts'
import { positionedCustodyProof } from '../experimental/positioned-custody.ts'
import { transferConstructedBundleRoute } from './bundle-routes.ts'
import { isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import { finalPositionedOwner, isFinishedPositionedGraph, finishPositionedGraph, freezePositionedGraph, type FlatFinalGraphProgram, type FinalSourceValue, type FinalGraphSnapshotOperations } from './positioned-values.ts'
import type { PositionedGraph } from '../types.ts'

const sourceMapEntries = Map.prototype.entries, sourceSetValues = Set.prototype.values
const sourceMapNext = Object.getPrototypeOf(new Map().entries()).next as MapIterator<[unknown, unknown]>['next']
const sourceSetNext = Object.getPrototypeOf(new Set().values()).next as SetIterator<unknown>['next']
/** Called only at the original final-positioning seam, after its projection.
 * The source graph belongs to its actual final constructor, not a supplied flag.
 * A function, symbol, accessor or unmodelled object declines flat retention.
 * Weight is the existing source estimate, captured before this walk; encoding
 * does not resample values or introduce a second residency algorithm. */
export function captureFinalGraphProgram(source: FinalSourceValue, weight: number, compatibility: WeakRef<object>[], original = source): FlatFinalGraphProgram | undefined {
  const owner = finalPositionedOwner(original.result.positioned)
  if (!owner || owner.kind === 'shared' && !isFinishedPositionedGraph(source.result.positioned)) throw new TypeError('Final field program requires the actual finished graph')
  if (owner.kind === 'swimlane' && original !== source && !positionedCustodyProof(original, source, false)) return undefined
  const ids = new Map<object, number>()
  const kind: FlatFinalGraphProgram['kind'][number][] = [], length: number[] = [], nullPrototype: boolean[] = [], start: number[] = [], count: number[] = []
  const name: string[] = [], reference: boolean[] = [], value: unknown[] = [], immutable: unknown[] = [], witnesses: object[] = []
  let supported = true
  const capture = (item: unknown): Readonly<{ reference: boolean; value: unknown }> => {
    if (item === null || typeof item !== 'object') {
      if (typeof item === 'function' || typeof item === 'symbol') supported = false
      return { reference: false, value: item }
    }
    const prior = ids.get(item)
    if (prior !== undefined) return { reference: true, value: prior }
    const at = kind.length, prototype = Object.getPrototypeOf(item), opaquePart = isImmutablePixelTextPart(item)
    const type = opaquePart ? 'immutable' : Array.isArray(item) ? 'array' : prototype === Map.prototype ? 'map' : prototype === Set.prototype ? 'set' : prototype === Object.prototype || prototype === null ? 'record' : undefined
    if (type === undefined) { supported = false; return { reference: false, value: undefined } }
    ids.set(item, at); compatibility[at] = new WeakRef(item); kind.push(type); length.push(Array.isArray(item) ? item.length : 0); nullPrototype.push(prototype === null)
    immutable.push(opaquePart ? item : undefined)
    const witness = Object.freeze({}); witnesses.push(witness); transferConstructedBundleRoute(item, witness)
    const fields: Array<Readonly<{ name: string; reference: boolean; value: unknown }>> = []
    const field = (key: string, item: unknown): void => { fields.push({ name: key, ...capture(item) }) }
    if (type === 'map') {
      const iterator = sourceMapEntries.call(item as Map<unknown, unknown>)
      for (let next = sourceMapNext.call(iterator); !next.done; next = sourceMapNext.call(iterator)) { field('', next.value[0]); field('', next.value[1]) }
    } else if (type === 'set') {
      const iterator = sourceSetValues.call(item as Set<unknown>)
      for (let next = sourceSetNext.call(iterator); !next.done; next = sourceSetNext.call(iterator)) field('', next.value)
    } else if (type !== 'immutable') {
      const keys = Object.keys(item)
      if (owner.kind === 'swimlane' && item === source.result.positioned && (keys.length !== owner.fields.length || keys.some((key, at) => key !== owner.fields[at]))) supported = false
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key)
        if (!descriptor || !('value' in descriptor)) { supported = false; break }
        field(key, descriptor.value)
      }
    }
    start[at] = name.length; count[at] = fields.length
    for (const entry of fields) { name.push(entry.name); reference.push(entry.reference); value.push(entry.value) }
    return { reference: true, value: at }
  }
  const root = capture(source)
  if (!supported || !root.reference || typeof root.value !== 'number') return undefined
  return Object.freeze({ ...(owner.kind === 'swimlane' ? { mutable: true as const } : {}), root: root.value, kind: Object.freeze(kind), length: Object.freeze(length), nullPrototype: Object.freeze(nullPrototype), start: Object.freeze(start), count: Object.freeze(count), name: Object.freeze(name), reference: Object.freeze(reference), value: Object.freeze(value), immutable: Object.freeze(immutable), witnesses: Object.freeze(witnesses), weight })
}

/** OLD positioning compatibility adapter only. A cache hit's legacy object
 * belongs to this operation; the cache retains no materialized geometry.
 * Numeric consumers read the flat program into their own actual slab. */
export function materializeFinalGraphProgram(program: FlatFinalGraphProgram, compatibility: WeakRef<object>[]): FinalSourceValue {
  const reused = new Set<number>()
  const records: unknown[] = program.kind.map((kind, at) => {
    const live = compatibility[at]?.deref()
    if (live) { reused.add(at); return live }
    const record = kind === 'immutable' ? program.immutable[at] : kind === 'array' ? new Array(program.length[at]) : kind === 'map' ? new Map() : kind === 'set' ? new Set() : program.nullPrototype[at] ? Object.create(null) : {}
    if (record && typeof record === 'object') compatibility[at] = new WeakRef(record)
    return record
  })
  const item = (at: number): unknown => program.reference[at] ? records[program.value[at] as number] : program.value[at]
  for (let at = 0; at < records.length; at++) {
    const kind = program.kind[at], target = records[at]
    if (kind === 'immutable' || reused.has(at)) continue
    if (!target || typeof target !== 'object') throw new TypeError('Final compatibility record is missing')
    const first = program.start[at]!, end = first + program.count[at]!
    if (kind === 'map') for (let field = first; field < end; field += 2) Map.prototype.set.call(target, item(field), item(field + 1))
    else if (kind === 'set') for (let field = first; field < end; field++) Set.prototype.add.call(target, item(field))
    else for (let field = first; field < end; field++) Object.defineProperty(target, program.name[field]!, { value: item(field), writable: true, enumerable: true, configurable: true })
    transferConstructedBundleRoute(program.witnesses[at]!, target as object)
  }
  // Preserve the actual producer's shared or mutable compatibility contract.
  const source = records[program.root] as FinalSourceValue
  if (!program.mutable) {
    finishPositionedGraph(source.result.positioned as PositionedGraph, graphFinalSnapshotOperations)
    freezePositionedGraph(source.result.positioned)
  }
  return source
}

/** Field references into the retained source program. Only semantic metadata
 * is copied; coordinate-bearing records are consumed through scalar reads. */
export function finalGraphProgramFields(program: FlatFinalGraphProgram) {
  const field = (at: number, key: string): number | undefined => {
    const start = program.start[at]!, end = start + program.count[at]!
    for (let index = start; index < end; index++) if (program.name[index] === key) return index
    return undefined
  }
  const reference = (at: number, key: string): number | undefined => {
    const index = field(at, key)
    return index === undefined || !program.reference[index] ? undefined : program.value[index] as number
  }
  const scalar = <Value = unknown>(at: number, key: string): Value | undefined => {
    const index = field(at, key)
    return index === undefined ? undefined : program.value[index] as Value
  }
  const number = (at: number, key: string): number => scalar<number>(at, key)!
  const string = (at: number, key: string): string => scalar<string>(at, key)!
  const list = (at: number): readonly number[] => Array.from({ length: program.length[at]! }, (_, index) => reference(at, String(index))!)
  const metadataRows = new Map<number, object>()
  const metadata = (at: number): unknown => {
    if (program.kind[at] === 'immutable') return program.immutable[at]
    const prior = metadataRows.get(at)
    if (prior) return prior
    const result: Record<string, unknown> | unknown[] = program.kind[at] === 'array' ? new Array(program.length[at]) : program.nullPrototype[at] ? Object.create(null) : {}
    metadataRows.set(at, result)
    const start = program.start[at]!, end = start + program.count[at]!
    for (let index = start; index < end; index++) Object.defineProperty(result, program.name[index]!, { value: program.reference[index] ? metadata(program.value[index] as number) : program.value[index], writable: true, enumerable: true, configurable: true })
    return result
  }
  const value = (at: number, key: string): unknown => { const ref = reference(at, key); return ref === undefined ? scalar(at, key) : metadata(ref) }
  return { root: program.root, field, reference, scalar, number, string, list, value }
}

/** Reuse the ORIGINAL residency walker. Field tokens carry only identity;
 * coordinates remain primitive values in the final program columns. */
export function finalProgramResidency(program: FlatFinalGraphProgram, limit: number, opaque?: (item: object) => number | undefined): number {
  const rows = new Map<object, number>(), handles: object[] = []
  for (const [at, kind] of program.kind.entries()) {
    if (kind !== 'record' && kind !== 'array' && kind !== 'immutable') throw new TypeError('Final field residency requires its admitted record program')
    const handle = kind === 'immutable' ? program.immutable[at] : program.witnesses[at]
    if (!handle || typeof handle !== 'object') throw new TypeError('Final residency record is unavailable')
    handles.push(handle); if (kind !== 'immutable') rows.set(handle, at)
  }
  const fields = function* (item: object): Iterable<readonly [string, unknown]> {
    const at = rows.get(item)
    if (at === undefined) throw new TypeError('Final residency received an unrelated record')
    const start = program.start[at]!, end = start + program.count[at]!
    for (let index = start; index < end; index++) yield [program.name[index]!, program.reference[index] ? handles[program.value[index] as number] : program.value[index]]
  }
  return estimatedResidency(handles[program.root], limit, opaque, fields)
}

/** Stateless function references: never a request or a second geometry. */
export const graphFinalSnapshotOperations: FinalGraphSnapshotOperations = Object.freeze({
  capture: captureFinalGraphProgram,
  materialize: materializeFinalGraphProgram,
  residency: finalProgramResidency,
})
