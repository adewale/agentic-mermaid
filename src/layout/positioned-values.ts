// A finished graph is immutable. Under Scene assertions it is deep-frozen, so
// a consumer that writes to it fails instead of changing another's drawing.

import type { PositionedGraph } from '../types.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import type { FamilyLayoutResult, FamilyPositionedView } from '../agent/families.ts'

/** Freeze `value` and everything reachable from it. */
function deepFreeze(value: unknown, seen: Set<object>): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key], seen)
  Object.freeze(value)
}

/** Finish a positioned graph: from here on it is immutable (deep-frozen under
 * scene assertions). */
export function finishPositionedGraph<G extends PositionedGraph>(positioned: G): G {
  if (sceneAssertionsEnabled()) deepFreeze(positioned, new Set())
  return positioned
}

/** A final graph's fields in flat columns: one row per record, array or
 * immutable text part, and one field per own key, in emission order. The
 * Basalt Scene adapter encodes its selected slab this way and materializes
 * it once into the layout result positioned consumers read. */
export interface FlatFinalGraphProgram {
  /** A Swimlane graph, which positioned consumers may still edit. */
  readonly mutable?: true
  readonly root: number
  readonly kind: readonly ('record' | 'array' | 'immutable')[]
  readonly length: readonly number[]
  readonly start: readonly number[]
  readonly count: readonly number[]
  readonly name: readonly string[]
  readonly reference: readonly boolean[]
  readonly value: readonly unknown[]
  readonly immutable: readonly unknown[]
  /** Private construction records follow exact copies, independently of claims. */
  readonly witnesses: readonly object[]
}

/** A final layout result and the projection its final family check certified. */
export type FinalSourceValue = Readonly<{ result: FamilyLayoutResult; projection?: FamilyPositionedView }>
