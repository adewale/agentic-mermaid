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

/** A final layout result and the projection its final family check certified. */
export type FinalSourceValue = Readonly<{ result: FamilyLayoutResult; projection?: FamilyPositionedView }>
