/** Internal, opt-in diagnostics shared by source and installed bundles. The
 * symbol is deliberately not a render option or a package export. Collect on
 * an untimed replay; ordinary renders allocate no observation records. */
export type PerformanceCacheOwner = 'graphical-output' | 'layout-output'
  | 'positioned-scene' | 'direct-drawing' | 'paint-certification' | 'backend-registry' | 'capability-decision'
type ProofOutcome = 'store' | 'hit' | 'miss' | 'evict' | 'oversize' | 'release' | 'discard' | 'certify' | 'failed' | 'skip'
export type PerformanceObservation =
  | { readonly version: 1; readonly kind: 'proof-budget'; readonly owner: 'pending'; readonly outcome: ProofOutcome
    readonly bytes: number; readonly groups: number; readonly peakBytes: number; readonly peakGroups: number
    readonly limitBytes: number; readonly groupBytes: number }
  | { readonly version: 1; readonly kind: 'scope'; readonly owner: 'graphical' }
  | { readonly version: 1; readonly kind: 'cache'; readonly owner: PerformanceCacheOwner
    readonly outcome: 'hit' | 'miss' | 'bypass' | 'store' | 'store-skipped'; readonly reason?: string; readonly detail?: string }
  | { readonly version: 1; readonly kind: 'fallback'; readonly owner: 'direct-drawing' | 'elk-degradation' | 'layout-candidate' | 'layout-pass'
    readonly reason: string; readonly attempt?: number }
  /** Deterministic work units, for scale probes that must not time a
   * machine: terminal owner fields snapshotted and revalidated on import,
   * operations charged to one Class layout's admission ledger, cells popped
   * by the terminal A* route search, cells C4 terminal styling visits, and
   * paint and terminal certificates checked (one unit each, whichever
   * drawing path), and renders drawn again because a receipt's certificate
   * was read after a render that did not ask for it, and requests laid out
   * (one unit per request, however its producers nest). */
  | { readonly version: 1; readonly kind: 'work'; readonly owner: PerformanceWorkOwner; readonly units: number }
export type PerformanceWorkOwner = 'terminal-owner-import' | 'class-layout-admission' | 'terminal-route-search' | 'terminal-c4-style' | 'paint-certification'
  | 'terminal-certification' | 'certificate-rerender' | 'request-layout'
type Observer = (event: PerformanceObservation) => void
const OBSERVER = Symbol.for('agentic-mermaid.performance-observer.v1')
const host = globalThis as typeof globalThis & { [OBSERVER]?: Observer }

function deliver(observer: Observer, event: PerformanceObservation): void {
  // Diagnostic consumers must never change whether a render succeeds.
  try { observer(Object.freeze(event)) } catch { /* observer-owned failure */ }
}

export function observeGraphicalExecution(): void {
  const observer = host[OBSERVER]
  if (typeof observer === 'function') deliver(observer, { version: 1, kind: 'scope', owner: 'graphical' })
}

export function observeCache(owner: PerformanceCacheOwner, outcome: Extract<PerformanceObservation, { kind: 'cache' }>['outcome'], reason?: string, detail?: string): void {
  const observer = host[OBSERVER]
  if (typeof observer === 'function') deliver(observer, { version: 1, kind: 'cache', owner, outcome,
    ...(reason ? { reason } : {}), ...(detail ? { detail } : {}) })
}

export function observeFallback(owner: Extract<PerformanceObservation, { kind: 'fallback' }>['owner'], reason: string, attempt?: number): void {
  const observer = host[OBSERVER]
  if (typeof observer === 'function') deliver(observer, { version: 1, kind: 'fallback', owner, reason,
    ...(attempt !== undefined ? { attempt } : {}) })
}

/** Pending data is charged once per verification, even if two different
 * producers can certify that document. The byte counts are estimates. */
export function observeProofBudget(outcome: ProofOutcome, bytes: number, groups: number, peakBytes: number, peakGroups: number, limitBytes: number, groupBytes: number): void {
  const observer = host[OBSERVER]
  if (typeof observer === 'function') deliver(observer, { version: 1, kind: 'proof-budget', owner: 'pending', outcome, bytes, groups, peakBytes, peakGroups, limitBytes, groupBytes })
}

export function observeWork(owner: PerformanceWorkOwner, units: number): void {
  const observer = host[OBSERVER]
  if (typeof observer === 'function') deliver(observer, { version: 1, kind: 'work', owner, units })
}

/** Synchronous diagnostic scope. Restores an enclosing collector on failure. */
export function withPerformanceObserver<T>(observe: Observer, run: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(host, OBSERVER)
  Object.defineProperty(host, OBSERVER, { value: observe, writable: true, configurable: true })
  try { return run() } finally {
    if (previous) Object.defineProperty(host, OBSERVER, previous)
    else delete host[OBSERVER]
  }
}
