import { isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import { deferredTerminalProjectionInput, materializeOwnTerminalProjection } from './deferred-terminal-projection.ts'
import { SCENE_VALIDATION_LIMITS } from './scene-validation-core.ts'
import type { SceneDoc } from './ir.ts'

// This capability is private to constructor programs. A frozen caller object,
// a built-in family name, or an extension's replacement hook cannot grant it.
const ownedScenes = new WeakSet<object>()
export function isOwnedScene(scene: object): boolean { return ownedScenes.has(scene) }

/** Finalize data constructed by an owned drawing program in place: freeze
 * it and materialize genuine deferred terminal projections. Public
 * constructors and external scenes still use the defensive copying boundary. */
function finalizeOwnedDrawingData<T>(value: T, depth: number): T {
  if (depth > SCENE_VALIDATION_LIMITS.maxDepth * 4) throw new RangeError('Owned drawing data is too deeply nested')
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'string' || typeof value === 'number') return value
  if (typeof value !== 'object') throw new TypeError('Unsupported owned drawing data')
  // Text is shared unfrozen between our stages; this document may reach a host.
  if (Object.isFrozen(value) && isImmutablePixelTextPart(value)) return value
  const deferred = deferredTerminalProjectionInput(value), array = Array.isArray(value)
  for (const key of Object.getOwnPropertyNames(value)) {
    if (array && key === 'length') continue
    if (key === 'terminalProjection' && deferred) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!
      const projection = materializeOwnTerminalProjection(value, key, descriptor)
      Object.defineProperty(value, key, { value: projection, enumerable: true, configurable: true, writable: true })
    }
    finalizeOwnedDrawingData((value as Record<string, unknown>)[key], depth + 1)
  }
  return Object.freeze(value)
}

export function finalizeOwnedScene(scene: SceneDoc): SceneDoc {
  finalizeOwnedDrawingData(scene, 0)
  ownedScenes.add(scene)
  return scene
}
