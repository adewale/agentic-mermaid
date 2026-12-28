// Temporary numeric columns only. Nothing held by an edge, a certificate or
// a caller's index may be allocated here. Each slot has its own buffer, so a
// larger layout can grow one column without copying the other live columns.
type Column = Float64Array | Int32Array | Uint32Array
const CAP = 1 << 20
const columns: Column[] = []
let retained = 0
let top = -1
// Columns an interrupted frame wrote are cleared as its own exit would.
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => {
  const held = top
  return () => {
    while (top > Math.max(0, held)) columns[--top]!.fill(0)
    top = held
  }
})

/** Nested synchronous layouts start above their parent's live columns.
 * Clear only the range this frame wrote, including on exceptional exit. */
export function withRouteScratch<T>(run: () => T): T {
  const previous = top
  const start = top = Math.max(0, previous)
  try {
    return run()
  } finally {
    while (top > start) columns[--top]!.fill(0)
    top = previous
  }
}

interface ColumnType<T extends Column> {
  readonly BYTES_PER_ELEMENT: number
  new(length: number): T
  new(buffer: ArrayBufferLike, byteOffset: number, length: number): T
}

export function routeScratch<T extends Column>(Type: ColumnType<T>, length: number, temporary = true): T {
  if (!temporary || top < 0 || !length) return new Type(length)
  const prior = columns[top]
  const bytes = length * Type.BYTES_PER_ELEMENT
  let column: T
  if (prior && prior.buffer.byteLength >= bytes) {
    column = prior instanceof Type && prior.length === length ? prior : new Type(prior.buffer, 0, length)
  } else {
    const next = retained + bytes - (prior?.buffer.byteLength ?? 0)
    if (next > CAP) return new Type(length)
    column = new Type(length)
    retained = next
  }
  columns[top++] = column
  return column
}
