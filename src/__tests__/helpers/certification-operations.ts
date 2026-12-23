import { expect } from 'bun:test'

/**
 * Basalt charges its own work, not the original drawer's (decision 14), so a
 * Basalt receipt may count fewer certification operations than the original
 * one while every other field stays identical. Split a value into its copy
 * without `layoutCertification.checks.operations` and the counts removed, in
 * traversal order, so parity tests compare both halves.
 */
function splitCertificationOperations(value: unknown): { value: unknown; operations: number[] } {
  const operations: number[] = []
  const strip = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(strip)
    if (!entry || typeof entry !== 'object' || Object.getPrototypeOf(entry) !== Object.prototype) return entry
    const copy: Record<string, unknown> = {}
    for (const [key, field] of Object.entries(entry)) copy[key] = strip(field)
    const checks = (copy.layoutCertification as { checks?: Record<string, unknown> } | undefined)?.checks
    if (checks && typeof checks.operations === 'number') {
      operations.push(checks.operations)
      const { operations: _, ...rest } = checks
      copy.layoutCertification = { ...(copy.layoutCertification as object), checks: rest }
    }
    return copy
  }
  return { value: strip(value), operations }
}

/** Receipts match field for field; Basalt may count fewer certification operations (decision 14). */
export function expectBasaltReceiptParity(native: unknown, source: unknown) {
  const staged = splitCertificationOperations(native), original = splitCertificationOperations(source)
  expect(staged.value).toEqual(original.value)
  expect(staged.operations.length).toBe(original.operations.length)
  staged.operations.forEach((count, at) => expect(count).toBeLessThanOrEqual(original.operations[at]!))
}

/** A value without its certification operation counts, for comparing two
 * receipts whose paint checks were counted by different producers. */
export function withoutCertificationOperations(value: unknown): unknown {
  return splitCertificationOperations(value).value
}

/** Paint checks match apart from the operation count, which Basalt may
 * spend less of than the original drawer (decision 14). */
export function expectBasaltChecksParity(native: { operations: number }, source: { operations: number }) {
  const { operations, ...rest } = native, { operations: sourceOperations, ...sourceRest } = source
  expect(rest).toEqual(sourceRest)
  expect(operations).toBeLessThanOrEqual(sourceOperations)
}
