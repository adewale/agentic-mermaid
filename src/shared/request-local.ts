// Request-local caches answer reads repeated within one request: prepared
// text blocks, display plans, marker facts and a family's reading of a source
// that names accTitle or accDescr. Every request entry (SVG, PNG, the resolved
// Scene, layout JSON, verify, terminal output and a parse) runs inside
// withRequestLocalCaches. A nested request shares its enclosing request's
// entries, and all of them are dropped when the outermost request returns,
// so nothing a request read stays on the heap after it and no request reads
// what another left. The output cache is the one store that serves a later
// request. Outside a request these caches store nothing.

const maps: Map<unknown, unknown>[] = []
let depth = 0

/** A map whose entries last until the outermost request returns. */
export class RequestLocalMap<K, V> {
  private readonly entries = new Map<K, V>()
  constructor() { maps.push(this.entries) }
  get(key: K): V | undefined { return this.entries.get(key) }
  set(key: K, value: V): void { if (depth > 0) this.entries.set(key, value) }
}

export function withRequestLocalCaches<T>(run: () => T): T {
  depth++
  try { return run() } finally { if (--depth === 0) for (const map of maps) map.clear() }
}

/** End every open request: a host that ends a call by timeout (Code Mode's
 * `execute`) skips the `finally` of requests it interrupts, which would
 * otherwise leave later requests nested in it, reading its entries. */
export function resetRequestLocalCaches(): void {
  depth = 0
  for (const map of maps) map.clear()
}
