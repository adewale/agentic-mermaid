// A finished graph is immutable. The old positioning adapter may share its
// compatibility value while callers hold it; its cache retains flat source
// fields and only weak compatibility references. Neither a second legacy
// geometry nor a producing request is kept alive by that memo.
// Source projections own every authored object they carry: immutable text
// may be shared, while mutable label wrappers remain the author's.

import type { PositionedGraph, PositionedNode, PositionedGroup, MermaidNode, MermaidSubgraph, StateNoteSpec } from '../types.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import type { FamilyLayoutResult, FamilyPositionedView } from '../agent/families.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { prepareDisplayText, type LabelContent } from '../shared/display-text.ts'

type FinalOwner = (Readonly<{ kind: 'shared' }> | Readonly<{ kind: 'swimlane'; fields: readonly string[] }>) & Readonly<{ snapshots: FinalGraphSnapshotOperations }>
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
export function finishPositionedGraph<G extends PositionedGraph>(positioned: G, snapshots: FinalGraphSnapshotOperations): G {
  if (sceneAssertionsEnabled()) freezePositionedGraph(positioned)
  finished.set(positioned, { kind: 'shared', snapshots })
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

/** Retain the actual mutable source constructor's final insertion order. */
export function retainSwimlaneFinalFieldOrder(positioned: PositionedGraph, fields: readonly string[], snapshots: FinalGraphSnapshotOperations): void {
  finished.set(positioned, Object.freeze({ kind: 'swimlane', fields: Object.freeze(fields), snapshots }))
}

export function hasMutableFinalGraphProgramme(value: object): boolean { return finished.get(value)?.kind === 'swimlane' }

/** Read only the actual final constructor's existing ownership metadata. */
export function finalPositionedOwner(value: object): FinalOwner | undefined { return finished.get(value) }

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

export const sourceMapEntries = Map.prototype.entries, sourceSetValues = Set.prototype.values
export const sourceMapNext = Object.getPrototypeOf(new Map().entries()).next as MapIterator<[unknown, unknown]>['next']
export const sourceSetNext = Object.getPrototypeOf(new Set().values()).next as SetIterator<unknown>['next']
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

export const finalRecordFromEntries = Object.fromEntries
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


/** Real final-source values consumed by the graph snapshot producer. */
export type FinalSourceValue = Readonly<{ result: FamilyLayoutResult; projection?: FamilyPositionedView }>
/** Graph-owned operations retained by the actual final producer and cache entry. */
export interface FinalGraphSnapshotOperations {
  readonly capture: (source: FinalSourceValue, weight: number, compatibility: WeakRef<object>[], original?: FinalSourceValue) => FlatFinalGraphProgram | undefined
  readonly materialize: (program: FlatFinalGraphProgram, compatibility: WeakRef<object>[]) => FinalSourceValue
  readonly residency: (program: FlatFinalGraphProgram, limit: number, opaque?: (item: object) => number | undefined) => number
}
