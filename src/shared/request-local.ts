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

// A module-level request scope (an ask, an observer, a budget, a depth) is
// set when a request enters it and put back in a `finally`. A host that ends
// a call by timeout (Code Mode's `execute`) skips the `finally` of every scope
// it interrupts, so each scope's module, as it loads, adds to a list on
// `globalThis` a function that captures what the scope holds and returns how
// to put it back, and that host puts every scope back as the call found it.
// Each module adds itself with one line rather than an import of this one,
// so the browser's first download, which holds some of those modules, does
// not also hold this registry. The list is shared, as the performance
// observer is, by every copy of the library loaded in one realm.
const REQUEST_SCOPES = Symbol.for('agentic-mermaid.request-scopes.v1')
const scopeHost = globalThis as unknown as Record<symbol, (() => () => void)[] | undefined>

/** Every request scope as it is now. The function returned puts each back.
 * A module loads only by a static import or an awaited `import()`, never
 * within a synchronous call, so no scope registers between the two. */
export function captureRequestScopes(): () => void {
  const restores = (scopeHost[REQUEST_SCOPES] ?? []).map(capture => capture())
  return () => { for (const restore of restores) restore() }
}

;(scopeHost[REQUEST_SCOPES] ??= []).push(() => {
  const held = depth
  return () => {
    depth = held
    if (depth === 0) for (const map of maps) map.clear()
  }
})
