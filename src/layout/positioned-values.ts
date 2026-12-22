import { estimatedResidency } from '../experimental/cache-residency.ts'
import { positionedCustodyProof } from '../experimental/positioned-custody.ts'
import { positionedHeaderRouteFindings } from './final-geometry-read.ts'
import { LayoutCertificationError } from './certification-error.ts'
import { mergeUncertifiedLayout } from './uncertified-layout.ts'
import type { resolveRenderStyle } from '../styles.ts'
// A finished graph is immutable. The old positioning adapter may share its
// compatibility value while callers hold it; its cache retains flat source
// fields and only weak compatibility references. Neither a second legacy
// geometry nor a producing request is kept alive by that memo.
// Source projections own every authored object they carry: immutable text
// may be shared, while mutable label wrappers remain the author's.

import type { PositionedGraph, PositionedNode, PositionedGroup, MermaidNode, MermaidSubgraph, StateNoteSpec } from '../types.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import { transferConstructedBundleRoute } from './bundle-routes.ts'
import { isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import type { FamilyLayoutResult, FamilyPositionedView } from '../agent/families.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { prepareDisplayText, type LabelContent } from '../shared/display-text.ts'

type FinalOwner = Readonly<{ kind: 'shared' }> | Readonly<{ kind: 'swimlane'; fields: readonly string[] }>
const finished = new WeakMap<object, FinalOwner>()

/** Freeze `value` and everything reachable from it. */
function deepFreeze(value: unknown, seen: Set<object>): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key], seen)
  Object.freeze(value)
}

/** Finish a positioned graph: from here on it is immutable (deep-frozen under
 * scene assertions) and may be shared by every consumer. */
export function finishPositionedGraph<G extends PositionedGraph>(positioned: G): G {
  if (sceneAssertionsEnabled()) freezePositionedGraph(positioned)
  finished.set(positioned, { kind: 'shared' })
  return positioned
}

/** Deep-freeze a finished graph in every mode. A cache that shares one graph
 * between renders freezes it first, so sharing is enforced, not assumed. */
export function freezePositionedGraph(positioned: object): void {
  deepFreeze(positioned, new Set())
}

/** Whether `value` is a graph layout's finished, immutable result. */
export function isFinishedPositionedGraph(value: unknown): boolean {
  return typeof value === 'object' && value !== null && finished.get(value)?.kind === 'shared'
}

/** The actual Swimlane final root constructor. Its field programme records
 * emission order, never a second set of geometry values. Header safety and
 * the report-only spread remain part of this constructor before enrollment. */
export function constructSwimlaneFinalGraph(read: {
  width(): number; height(): number; nodes(): PositionedGraph['nodes']; groups(): PositionedGraph['groups']; edges(): PositionedGraph['edges']; title?: () => NonNullable<PositionedGraph['title']>
}, style: ReturnType<typeof resolveRenderStyle>, safety: 'report' | 'strict' | undefined): PositionedGraph {
  const fields: Array<readonly [string, unknown]> = [['width', read.width()], ['height', read.height()], ['nodes', read.nodes()], ['groups', read.groups()], ['edges', read.edges()]]
  if (read.title) fields.push(['title', read.title()])
  const positioned = finalRecordFromEntries(fields) as unknown as PositionedGraph
  const findings = positionedHeaderRouteFindings(positioned, style, false)
  if (findings.length && (safety === 'strict' || findings.some(finding => !finding.drawable))) {
    throw new LayoutCertificationError([{ strategy: 'swimlane:header-bands', violations: findings.map(finding => finding.text) }])
  }
  const uncertified = mergeUncertifiedLayout(undefined, 'swimlane:header-bands', findings.map(finding => finding.drawable!))
  const result = uncertified ? { ...positioned, uncertifiedLayout: uncertified } : positioned
  const programme = fields.map(([key]) => key)
  if (uncertified) programme.push('uncertifiedLayout')
  finished.set(result, Object.freeze({ kind: 'swimlane', fields: Object.freeze(programme) }))
  return result
}

export function hasMutableFinalGraphProgramme(value: object): boolean { return finished.get(value)?.kind === 'swimlane' }

/** The positioned graph's own copy of an authored label reading. The wrapper
 * is the authored graph's; its display plan is immutable (a caller-built plan
 * is captured as an immutable copy), so freezing the copy freezes nothing the
 * authored graph owns. */
export function ownedLabelContent(content: LabelContent): LabelContent {
  return { ...content, prepared: prepareDisplayText(content.prepared) }
}


/** Authored node metadata around the legacy producer's four numeric fields.
 * The two parts preserve field insertion order without carrying geometry. */
export function graphNodeMetadata<Classes extends readonly string[] | undefined>(id: string, node: Pick<MermaidNode, 'label' | 'labelContent' | 'labelBlock' | 'shape' | 'borders' | 'floatingNoteId' | 'semanticShape' | 'icon' | 'image' | 'imageFrame' | 'iconForm' | 'href'>, inlineStyle: PositionedNode['inlineStyle'], classNames: Classes) {
  return {
    beforeGeometry: {
      id, label: node.label,
      ...(node.labelContent ? { labelContent: ownedLabelContent(node.labelContent) } : {}),
      ...(node.labelBlock ? { labelBlock: node.labelBlock } : {}),
      shape: node.shape,
      ...(node.borders !== undefined ? { borders: node.borders } : {}),
      ...(node.floatingNoteId !== undefined ? { floatingNoteId: node.floatingNoteId } : {}),
      ...(node.semanticShape !== undefined ? { semanticShape: node.semanticShape } : {}),
    },
    afterGeometry: {
      inlineStyle, classNames,
      ...(node.icon ? { icon: node.icon } : {}),
      ...(node.image ? { image: node.image } : {}),
      ...(node.imageFrame ? { imageFrame: node.imageFrame } : {}),
      ...(node.iconForm ? { iconForm: node.iconForm } : {}),
      ...(node.href ? { href: node.href } : {}),
    },
  }
}

/** Container metadata around its numeric frame and authored child roster. */
export function graphGroupMetadata(id: string, group: Pick<MermaidSubgraph, 'label' | 'labelContent' | 'headerMinHeight' | 'concurrencyRegion'> | undefined, labelBlock: PixelTextBlock | undefined, paint: PositionedGroup['inlineStyle']) {
  return {
    beforeGeometry: {
      id, label: group?.label ?? '',
      ...(labelBlock ? { labelBlock } : {}),
      ...(group?.labelContent ? { labelContent: ownedLabelContent(group.labelContent) } : {}),
    },
    afterGeometry: {
      ...(group?.headerMinHeight === undefined ? {} : { headerMinHeight: group.headerMinHeight }),
      ...(group?.concurrencyRegion ? { concurrencyRegion: true as const } : {}),
      ...(paint ? { inlineStyle: paint } : {}),
    },
  }
}

/** The original final graph's field program. Coordinates and references are
 * retained in flat columns; only the old positioning adapter materializes
 * a compatibility graph. Immutable preparations retain their actual custody.
 * This is not a request, producer, or final-reader authorization. */
export interface FlatFinalGraphProgram {
  /** Actual producer mutability; this does not authorize a supplied program. */
  readonly mutable?: true
  readonly root: number
  readonly kind: readonly ('record' | 'array' | 'map' | 'set' | 'immutable')[]
  readonly length: readonly number[]
  readonly nullPrototype: readonly boolean[]
  readonly start: readonly number[]
  readonly count: readonly number[]
  readonly name: readonly string[]
  readonly reference: readonly boolean[]
  readonly value: readonly unknown[]
  readonly immutable: readonly unknown[]
  /** Private construction records follow exact copies, independently of claims. */
  readonly witnesses: readonly object[]
  readonly weight: number
}

const sourceMapEntries = Map.prototype.entries, sourceSetValues = Set.prototype.values
const sourceMapNext = Object.getPrototypeOf(new Map().entries()).next as MapIterator<[unknown, unknown]>['next']
const sourceSetNext = Object.getPrototypeOf(new Set().values()).next as SetIterator<unknown>['next']
type FinalSourceValue = Readonly<{ result: FamilyLayoutResult; projection?: FamilyPositionedView }>
/** Called only at the original final-positioning seam, after its projection.
 * The source graph belongs to its actual final constructor, not a supplied flag.
 * A function, symbol, accessor or unmodelled object declines flat retention.
 * Weight is the existing source estimate, captured before this walk; encoding
 * does not resample values or introduce a second residency algorithm. */
export function captureFinalGraphProgram(source: FinalSourceValue, weight: number, compatibility: WeakRef<object>[], original = source): FlatFinalGraphProgram | undefined {
  const owner = finished.get(original.result.positioned)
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
    finishPositionedGraph(source.result.positioned as PositionedGraph)
    freezePositionedGraph(source.result.positioned)
  }
  return source
}

/** Field references into the retained source program. Only semantic metadata
 * is copied; coordinate-bearing records are consumed through scalar reads. */
export function finalGraphProgramFields(program: FlatFinalGraphProgram) {
  const row = (at: number): void => { if (!Number.isSafeInteger(at) || at < 0 || at >= program.kind.length) throw new TypeError('Final field reference is outside its program') }
  const field = (at: number, key: string): number | undefined => {
    row(at)
    const start = program.start[at]!, end = start + program.count[at]!
    for (let index = start; index < end; index++) if (program.name[index] === key) return index
    return undefined
  }
  const reference = (at: number, key: string): number | undefined => {
    const index = field(at, key)
    if (index === undefined || !program.reference[index]) return undefined
    const value = program.value[index]
    if (typeof value !== 'number') throw new TypeError('Final field reference is invalid')
    row(value); return value
  }
  const scalar = (at: number, key: string): unknown => {
    const index = field(at, key)
    if (index === undefined) return undefined
    if (program.reference[index]) throw new TypeError('Expected a final scalar field')
    return program.value[index]
  }
  const number = (at: number, key: string): number => { const value = scalar(at, key); if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('Final geometry requires its finite source scalar'); return value }
  const string = (at: number, key: string): string => { const value = scalar(at, key); if (typeof value !== 'string') throw new TypeError('Final identity requires its source string'); return value }
  const list = (at: number): readonly number[] => {
    row(at)
    if (program.kind[at] !== 'array') throw new TypeError('Expected a final source roster')
    return Object.freeze(Array.from({ length: program.length[at]! }, (_, index) => { const value = reference(at, String(index)); if (value === undefined) throw new TypeError('Final source roster has no member'); return value }))
  }
  const metadataRows = new Map<number, object>()
  const metadata = (at: number): unknown => {
    row(at)
    if (program.kind[at] === 'immutable') return program.immutable[at]
    const prior = metadataRows.get(at)
    if (prior) return prior
    if (program.kind[at] !== 'record' && program.kind[at] !== 'array') throw new TypeError('Final metadata has an unsupported encoding')
    const result: Record<string, unknown> | unknown[] = program.kind[at] === 'array' ? new Array(program.length[at]) : program.nullPrototype[at] ? Object.create(null) : {}
    metadataRows.set(at, result)
    const start = program.start[at]!, end = start + program.count[at]!
    for (let index = start; index < end; index++) Object.defineProperty(result, program.name[index]!, { value: program.reference[index] ? metadata(program.value[index] as number) : program.value[index], enumerable: true })
    return Object.freeze(result)
  }
  const value = (at: number, key: string): unknown => { const ref = reference(at, key); return ref === undefined ? scalar(at, key) : metadata(ref) }
  return Object.freeze({ root: program.root, field, reference, scalar, number, string, list, value })
}

/** Final root assembly, in original source order. Only the compatibility
 * sink builds an object; the direct sink appends these fields to flat rows. */
export function assembledGraphFields<Value, Result>(read: {
  width(): Value; height(): Value; nodes(): Value; edges(): Value; groups(): Value
  noteCount(): number; notes(): Value
}, record: (fields: readonly (readonly [string, Value])[]) => Result): Result {
  const fields: Array<readonly [string, Value]> = [['width', read.width()], ['height', read.height()], ['nodes', read.nodes()], ['edges', read.edges()], ['groups', read.groups()]]
  if (read.noteCount() > 0) fields.push(['notes', read.notes()])
  return record(fields)
}

const finalRecordFromEntries = Object.fromEntries
/** Original object compatibility sink; direct cache producers use flat rows. */
export function assembledPositionedGraph(read: {
  width(): number; height(): number; nodes(): PositionedGraph['nodes']; edges(): PositionedGraph['edges']; groups(): PositionedGraph['groups']
  noteCount(): number; notes(): NonNullable<PositionedGraph['notes']>
}): PositionedGraph {
  return assembledGraphFields<unknown, PositionedGraph>(read, fields => finalRecordFromEntries(fields) as unknown as PositionedGraph)
}

/** Existing note metadata prefix; geometry follows it in source order. */
export function stateNoteMetadata(spec: Pick<StateNoteSpec, 'id' | 'target' | 'side' | 'text' | 'textContent'>, textBlock: PixelTextBlock, across: boolean) {
  return { id: spec.id, target: spec.target, side: spec.side, ...(across ? { across: true as const } : {}), text: spec.text, ...(spec.textContent ? { textContent: spec.textContent } : {}), textBlock }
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
