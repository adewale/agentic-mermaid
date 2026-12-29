import { isImmutablePixelTextPart } from './prepared-text.ts'

// Some families draw a layout from the rows it was written from, not from the
// layout. The layout a host hands back must therefore still show those rows.

/** A drawing was asked for a graph layout other than the one the layout hook
 * returned: a copy, a rebuilt one, or one edited in place. */
export class GraphLayoutNotRetainedError extends TypeError {
  readonly code = 'GRAPH_LAYOUT_NOT_RETAINED'
  constructor() {
    super('GRAPH_LAYOUT_NOT_RETAINED: draw the layout the layout hook returned, unedited; only its width and height may be replaced')
    this.name = 'GraphLayoutNotRetainedError'
  }
}

/** A check the layout ran on its rows and stopped before it finished, as the
 * issue its certificate reports; that certificate is then never passed (plan
 * decision 15). */
export type UnfinishedLayoutCheck = Readonly<Pick<import('../scene/paint-certification.ts').PaintCertificationIssue, 'code' | 'message'>>

interface Retained { readonly rows: unknown; readonly parts: ReadonlyMap<string, unknown>; readonly unfinished: readonly UnfinishedLayoutCheck[]; handedOut?: ReadonlyMap<string, unknown> }
const retained = new WeakMap<object, Retained>()

/** Keep the rows `layout` was written from. `parts` are the fields its drawing
 * takes from the rows; the first holds an object of this layout alone.
 * `unfinished` are the layout's checks of those rows that did not finish. */
export function retainLayout<L extends object>(layout: L, parts: readonly [keyof L & string, ...(keyof L & string)[]], rows: unknown, unfinished: readonly UnfinishedLayoutCheck[] = []): L {
  retained.set(layout[parts[0]] as object, { rows, parts: new Map(parts.map(part => [part, layout[part]])), unfinished })
  return layout
}

/** The unfinished checks of the rows a layout was written from, found as
 * `handOutLayout` finds them; none for a layout that keeps no rows. */
export function unfinishedLayoutChecks(layout: object): readonly UnfinishedLayoutCheck[] {
  for (const value of Object.values(layout)) {
    const record = typeof value === 'object' && value !== null ? retained.get(value) : undefined
    if (record) return record.unfinished
  }
  return []
}

/** A host is about to hold `layout`, and may edit it. Copy what its drawing
 * would not read from it, so that an edit shows. The copy shares nothing a
 * host can write to, not even what the layout shares with the rows. */
export function handOutLayout(layout: object): void {
  for (const value of Object.values(layout)) {
    const record = typeof value === 'object' && value !== null ? retained.get(value) : undefined
    if (record) record.handedOut ??= new Map([...record.parts].map(([part, held]) => [part, copy(held)]))
  }
}

/** The rows of a layout, which must be the one written from them: not a copy,
 * one with a part replaced, or one a host edited in place. */
export function retainedRows<R>(layout: object, key: object): R {
  const record = retained.get(key)
  if (!record) throw new GraphLayoutNotRetainedError()
  for (const [part, held] of record.parts) {
    if ((layout as Record<string, unknown>)[part] !== held || record.handedOut && !same(held, record.handedOut.get(part))) throw new GraphLayoutNotRetainedError()
  }
  return record.rows as R
}

/** Prepared text is frozen before a host has it, so it is shared, not copied. */
function copy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value) && isImmutablePixelTextPart(value)) return value
  if (Array.isArray(value)) return value.map(copy)
  // No prototype, so an authored `__proto__` key is a key.
  const result: Record<string, unknown> = Object.create(null)
  for (const key of Object.keys(value)) result[key] = copy((value as Record<string, unknown>)[key])
  return result
}
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b) || Array.isArray(a) && a.length !== (b as unknown[]).length) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}
