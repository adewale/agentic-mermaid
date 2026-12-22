import { isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import { deferredTerminalProjectionInput, materializeOwnTerminalProjection } from './deferred-terminal-projection.ts'
import { SCENE_VALIDATION_LIMITS } from './scene-validation-core.ts'
import type { SceneDoc } from './ir.ts'

// This capability is private to constructor programs. A frozen caller object,
// a built-in family name, or an extension's replacement hook cannot grant it.
const ownedScenes = new WeakSet<object>()
export function isOwnedScene(scene: object): boolean { return ownedScenes.has(scene) }

/** Finalize data constructed by an owned drawing program in place. Public
 * constructors and external scenes still use the defensive copying boundary.
 * Charge the same property visits as direct emission's generic snapshot. */
function visitOwnedDrawingData<T>(value: T, pay: (count?: number) => boolean, depth: number, materializeDeferred: boolean, freeze: boolean, child?: (value: unknown, depth: number) => void): T {
  if (depth > (materializeDeferred ? SCENE_VALIDATION_LIMITS.maxDepth * 4 : 64)) throw new RangeError('Owned drawing data is too deeply nested')
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'string' || typeof value === 'number') return value
  if (typeof value !== 'object' || !pay()) throw new TypeError('Unsupported owned drawing data')
  if (isImmutablePixelTextPart(value)) return value
  const keys = Object.getOwnPropertyNames(value)
  let deferred: ReturnType<typeof deferredTerminalProjectionInput>
  visitOwnedFieldSlots(keys, pay, key => {
    if (Array.isArray(value) && key === 'length') return
    if (key === 'terminalProjection' && deferred) {
      if (!materializeDeferred) return
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!
      const projection = materializeOwnTerminalProjection(value, key, descriptor)
      Object.defineProperty(value, key, { value: projection, enumerable: true, configurable: true, writable: true })
    }
    const field = (value as Record<string, unknown>)[key]
    if (child) child(field, depth + 1)
    else visitOwnedDrawingData(field, pay, depth + 1, materializeDeferred, freeze)
  }, () => { deferred = deferredTerminalProjectionInput(value) })
  if (deferred && !pay(3)) throw new RangeError('Owned drawing data exceeds its work allowance')
  return freeze ? Object.freeze(value) : value
}

/** The same key-slot and property visits are used by original owned capture
 * and the actual normalized field programs. No consumer supplies a cost. */
function visitOwnedFieldSlots(keys: readonly string[], pay: (count?: number) => boolean, visit: (key: string) => void, beforeProperties?: () => void): void {
  if (!pay(keys.length)) throw new RangeError('Owned drawing data exceeds its work allowance')
  beforeProperties?.()
  for (const key of keys) {
    if (!pay()) throw new RangeError('Owned drawing data exceeds its work allowance')
    visit(key)
  }
}

export function freezeOwnedDrawingData<T>(value: T, pay: (count?: number) => boolean = () => true, depth = 0, materializeDeferred = false): T {
  return visitOwnedDrawingData(value, pay, depth, materializeDeferred, true)
}
/** Account actual owned data without freezing or copying caller/source data.
 * Immutable prepared parts and genuine deferred slots retain their original
 * capture behaviour. This function cannot bind a certification or output. */
export function payOwnedDrawingData(value: unknown, pay: (count?: number) => boolean, depth = 0): void {
  visitOwnedDrawingData(value, pay, depth, false, false)
}

/** Traverse an actual constructor-owned roster using the original array key,
 * length and property visits; each actual operation supplies its field read. */
export function payOwnedDrawingRoster(value: readonly unknown[], pay: (count?: number) => boolean, depth: number, read: (value: unknown, depth: number) => void): void {
  visitOwnedDrawingData(value, pay, depth, false, false, read)
}

/** Account one real constructor's final ordered field program. The transient
 * map holds field references, not a Scene or copied geometry. Duplicate writes
 * keep their first key position just as object spread does; symbol fields are
 * outside the original getOwnPropertyNames capture walk. */
export function payOwnedDrawingFields(
  program: (write: (key: PropertyKey, value: unknown) => void) => void,
  pay: (count?: number) => boolean, depth = 0,
  field: (key: string, value: unknown, depth: number) => void = (_key, value, childDepth) => payOwnedDrawingData(value, pay, childDepth),
): void {
  const fields = new Map<string, unknown>()
  program((key, value) => { if (typeof key !== 'symbol') fields.set(String(key), value) })
  if (depth > 64) throw new RangeError('Owned drawing data is too deeply nested')
  if (!pay()) throw new TypeError('Unsupported owned drawing data')
  const keys = [...fields.keys()]
  // Ordinary source programs use named slots. Preserve JS own-key order too
  // when the original normalization spread contains an integer-named slot.
  const index = (key: string): number | undefined => { const number = Number(key); return String(number >>> 0) === key && number !== 0xffff_ffff ? number : undefined }
  const numeric = keys.filter(key => index(key) !== undefined).sort((left, right) => index(left)! - index(right)!)
  const ordered = numeric.length ? [...numeric, ...keys.filter(key => index(key) === undefined)] : keys
  visitOwnedFieldSlots(ordered, pay, key => field(key, fields.get(key), depth + 1))
}

export function finalizeOwnedScene(scene: SceneDoc): SceneDoc {
  freezeOwnedDrawingData(scene, undefined, 0, true)
  ownedScenes.add(scene)
  return scene
}
