// A finished graph is immutable. The old positioning adapter may share its
// compatibility value while callers hold it; its cache retains flat source
// fields and only weak compatibility references. Neither a second legacy
// geometry nor a producing request is kept alive by that memo.

import type { PositionedGraph } from '../types.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import type { FamilyLayoutResult, FamilyPositionedView } from '../agent/families.ts'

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
/** Real final-source values consumed by the graph snapshot producer. */
export type FinalSourceValue = Readonly<{ result: FamilyLayoutResult; projection?: FamilyPositionedView }>
/** Graph-owned operations retained by the actual final producer and cache entry. */
export interface FinalGraphSnapshotOperations {
  readonly capture: (source: FinalSourceValue, weight: number, compatibility: WeakRef<object>[], original?: FinalSourceValue) => FlatFinalGraphProgram | undefined
  readonly materialize: (program: FlatFinalGraphProgram, compatibility: WeakRef<object>[]) => FinalSourceValue
  readonly residency: (program: FlatFinalGraphProgram, limit: number, opaque?: (item: object) => number | undefined) => number
}
