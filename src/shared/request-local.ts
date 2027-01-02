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

// A packaged provider that fails to load (dependency-load-error.ts) is a
// broken install or bundle, not a fact about the diagram, yet a family parser
// that falls back on any error would read it as one. The failure is recorded
// for the request, and the outermost request throws it whatever it returned.
let dependencyFailure: Error | undefined

/** Record a packaged provider's load failure for the current request. */
export function recordDependencyLoadFailure(error: Error): void {
  if (depth > 0) dependencyFailure ??= error
}

export function withRequestLocalCaches<T>(run: () => T): T {
  if (depth++ === 0) dependencyFailure = undefined
  try {
    const result = run()
    if (depth === 1 && dependencyFailure) throw dependencyFailure
    return result
  } catch (error) {
    throw depth === 1 && dependencyFailure ? dependencyFailure : error
  } finally {
    if (--depth === 0) {
      dependencyFailure = undefined
      for (const map of maps) map.clear()
    }
  }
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
type RequestScopeCapture = () => () => void
const REQUEST_SCOPES = Symbol.for('agentic-mermaid.request-scopes.v1')
const scopes = (globalThis as unknown as Record<symbol, RequestScopeCapture[] | undefined>)[REQUEST_SCOPES] ??= []

// A module can load inside a call: the installed package loads its kernels
// by a synchronous require in the first request that needs them, after the
// call captured the scopes listed then. Each scope's value as it loaded is
// kept, so the call puts such a scope back to it. Scopes listed before this
// module loaded are read now, while modules load and no request runs; each
// listed after is read as it is listed.
const asLoaded = new WeakMap<RequestScopeCapture, () => void>()
for (const capture of scopes) asLoaded.set(capture, capture())
const listScopes = scopes.push
Object.defineProperty(scopes, 'push', {
  configurable: true, writable: true,
  value(this: RequestScopeCapture[], ...captures: RequestScopeCapture[]): number {
    for (const capture of captures) asLoaded.set(capture, capture())
    return listScopes.apply(this, captures)
  },
})

/** Every request scope as it is now. The function returned puts each back,
 * and puts a scope whose module loaded since back as it loaded. */
export function captureRequestScopes(): () => void {
  const held = new Map(scopes.map(capture => [capture, capture()]))
  return () => { for (const capture of scopes) (held.get(capture) ?? asLoaded.get(capture))?.() }
}

scopes.push(() => {
  const held = depth, failure = dependencyFailure
  return () => {
    depth = held
    dependencyFailure = failure
    if (depth === 0) for (const map of maps) map.clear()
  }
})
