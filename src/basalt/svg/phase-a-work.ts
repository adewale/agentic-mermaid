import { directPaintMarkupScalarCost, directPaintMarkupObjectCost, directPaintMarkupChildCost } from '../../scene/direct-paint-emission.ts'
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'

/** Phase A's former capture reservations. Counts authorize no data and are
 * retired with the original paint work model, as recorded in TODO. */
export interface PhaseACompatibilityCharge {
  readonly units: number
  /** Flat (atomic reservation, repetitions) pairs preserve early exhaustion. */
  readonly payments: readonly number[]
  readonly unfinished: boolean
}
type Pay = (count?: number) => boolean
/** Only the original Phase A limits may leave capture unfinished. */
export class PhaseALimitError extends RangeError {}
export function phaseACompatibilityCharge(program: (pay: Pay) => void): PhaseACompatibilityCharge {
  const payments: number[] = []
  let units = 0, unfinished = false
  const pay: Pay = (count = 1) => {
    units += count
    if (payments.length && payments[payments.length - 2] === count) payments[payments.length - 1]!++
    else payments.push(count, 1)
    return true
  }
  try { program(pay) } catch (error) { if (!(error instanceof PhaseALimitError)) throw error; unfinished = true }
  return { units, payments, unfinished }
}
export function payPhaseACompatibilityCharge(charge: PhaseACompatibilityCharge, pay: Pay): boolean {
  for (let at = 0; at < charge.payments.length; at += 2) for (let n = 0; n < charge.payments[at + 1]!; n++) if (!pay(charge.payments[at]!)) return false
  return !charge.unfinished
}

/** Constructor-owned values supply historical key/property visit counts.
 * No descriptor, prototype, function or immutability validation is replayed. */
export function phaseAData(value: unknown, pay: Pay, depth = 0, child?: (value: unknown, depth: number, key: string) => void): void {
  if (depth > 64) throw new PhaseALimitError('Phase A capture depth exceeded')
  if (value === null || typeof value !== 'object') return
  pay()
  // The original constructor shortcut determines a charge only.
  if (isImmutablePixelTextPart(value)) return
  const keys = Object.getOwnPropertyNames(value)
  pay(keys.length)
  for (const key of keys) {
    pay()
    if (Array.isArray(value) && key === 'length') continue
    const field = (value as Record<string, unknown>)[key]
    if (child) child(field, depth + 1, key)
    else phaseAData(field, pay, depth + 1)
  }
}
export function phaseARoster(value: readonly unknown[], pay: Pay, depth: number, read: (value: unknown, depth: number) => void): void { phaseAData(value, pay, depth, read) }
export function phaseARecord(value: object, pay: Pay, depth: number, read: (value: unknown, depth: number, key: string) => void): void { phaseAData(value, pay, depth, read) }
export function phaseAFields(program: (write: (key: PropertyKey, value: unknown) => void) => void, pay: Pay, depth = 0,
  field: (key: string, value: unknown, depth: number) => void = (_key, value, childDepth) => phaseAData(value, pay, childDepth),
): void {
  const fields = new Map<string, unknown>()
  program((key, value) => { if (typeof key !== 'symbol') fields.set(String(key), value) })
  if (depth > 64) throw new PhaseALimitError('Phase A capture depth exceeded')
  pay()
  const keys = [...fields.keys()], index = (key: string): number | undefined => { const number = Number(key); return String(number >>> 0) === key && number !== 0xffff_ffff ? number : undefined }
  const numeric = keys.filter(key => index(key) !== undefined).sort((a, b) => index(a)! - index(b)!)
  const ordered = numeric.length ? [...numeric, ...keys.filter(key => index(key) === undefined)] : keys
  pay(ordered.length)
  for (const key of ordered) { pay(); field(key, fields.get(key), depth + 1) }
}
export function phaseAProjectedPoints(count: number, points: (visit: (point: object) => boolean) => boolean, pay: Pay, depth: number): void {
  if (depth > 64) throw new PhaseALimitError('Phase A capture depth exceeded')
  pay(); pay(count + 1)
  points(point => { pay(); phaseAData(point, pay, depth + 1); return true })
  pay() // original array length slot
}

export function phaseAComparison(a: unknown, b: unknown, pay: Pay): boolean {
  pay()
  if (typeof a === 'string' && typeof b === 'string') { pay(a.length + b.length); return a === b }
  if (a === b && (a === null || typeof a !== 'object' || isImmutablePixelTextPart(a))) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  pay(2)
  const ak = Object.getOwnPropertyNames(a), bk = Object.getOwnPropertyNames(b), present = new Set(bk)
  pay(ak.length + bk.length)
  for (const key of ak) {
    pay(3)
    if (!present.has(key) || !phaseAComparison((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], pay)) return false
  }
  for (const _key of bk) pay()
  return ak.length === bk.length
}
export function phaseAMarkupCost(value: unknown, pay: Pay, maximum: number): number | undefined {
  pay()
  if (typeof value === 'string' || typeof value === 'number' || !value || typeof value !== 'object') return directPaintMarkupScalarCost(value)
  let cost = directPaintMarkupObjectCost()
  pay()
  const keys = Object.getOwnPropertyNames(value)
  pay(keys.length)
  for (const key of keys) {
    pay(3)
    const child = phaseAMarkupCost((value as Record<string, unknown>)[key], pay, maximum)
    if (child === undefined) return undefined
    const next = directPaintMarkupChildCost(cost, key, child, maximum)
    if (next === undefined) return undefined
    cost = next
  }
  return cost
}
export function phaseAValue<T>(program: (pay: Pay) => T): Readonly<{ charge: PhaseACompatibilityCharge; value: T | undefined }> {
  let value: T | undefined
  const charge = phaseACompatibilityCharge(pay => { value = program(pay) })
  return { charge, value }
}
export interface PhaseAMarkerCharge {
  readonly same: Readonly<{ charge: PhaseACompatibilityCharge; value: boolean | undefined }>
  readonly markup: Readonly<{ charge: PhaseACompatibilityCharge; value: number | undefined }>
}
export function phaseAMarkerCharge(marker: object, maximum: number): PhaseAMarkerCharge {
  return { same: phaseAValue(pay => phaseAComparison(marker, marker, pay)), markup: phaseAValue(pay => phaseAMarkupCost(marker, pay, maximum)) }
}
