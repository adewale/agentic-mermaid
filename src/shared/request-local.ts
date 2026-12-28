// Request-local caches answer reads repeated within one request: prepared
// text blocks, display plans and marker facts. Every request entry (SVG, PNG,
// the resolved Scene, layout JSON, verify and terminal output) runs inside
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
// it interrupts, so each scope registers here how to read and put back what
// it holds, and that host puts every scope back as the call found it.
interface RequestScope { read(): unknown; restore(value: unknown): void; readonly initial: unknown }
const scopes: RequestScope[] = []

/** Register a module-level request scope, as its module loads: `read`
 * returns what it holds, `restore` puts back a value `read` returned. */
export function registerRequestScope<T>(read: () => T, restore: (value: T) => void): void {
  scopes.push({ read, restore: restore as (value: unknown) => void, initial: read() })
}

/** Every request scope as it is now. The function returned puts each back,
 * and a scope registered since back to what it held as it loaded. */
export function captureRequestScopes(): () => void {
  const held = scopes.map(scope => scope.read())
  return () => scopes.forEach((scope, index) => scope.restore(index < held.length ? held[index] : scope.initial))
}

registerRequestScope(() => depth, held => {
  depth = held
  if (depth === 0) for (const map of maps) map.clear()
})
