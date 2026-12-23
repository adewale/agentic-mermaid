// Request-local caches answer reads repeated within one graphical request:
// prepared text blocks, display plans and marker facts. A graphical request
// (SVG, PNG or the resolved Scene) empties them when it starts, so no
// graphical request reads what another one left; the output cache is the one
// store that serves a later request. A nested request shares its enclosing
// request's entries. Reads after a graphical request and outside any (layout
// JSON, verify, terminal output) use what is there and add to it until the
// next graphical request starts.

const caches: { clear(): void }[] = []
let depth = 0

/** Register a module cache as request-local; returns it. */
export function requestLocal<T extends { clear(): void }>(cache: T): T {
  caches.push(cache)
  return cache
}

export function withRequestLocalCaches<T>(run: () => T): T {
  if (depth === 0) for (const cache of caches) cache.clear()
  depth++
  try { return run() } finally { depth-- }
}
