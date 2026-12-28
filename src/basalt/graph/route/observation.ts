import type { RouteStorage } from './model.ts'

/** Borrowed diagnostics at the actual numeric pass boundary. The callback
 * must not mutate or retain storage; ordinary production has no observer.
 * `ran` is true only when the stage ran and its writes were kept: false when
 * the graph lacks the feature the stage needs, or when the stage's metric
 * budget rolled its writes back. The pass names are the layout pass names
 * that errors and certificates carry, not the names of Basalt's functions. */
export type RouteStageObserver = (pass: string, state: RouteStorage, ran: boolean) => unknown
let stageObserver: RouteStageObserver | undefined
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = stageObserver; return () => { stageObserver = held } })
function synchronousObservation<T>(run: () => T): T {
  const value = run()
  if (value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function') {
    void Promise.resolve(value).catch(() => {})
    throw new TypeError('Route stage observation must be synchronous')
  }
  return value
}
export function withRouteStageObserver<T>(observer: RouteStageObserver, run: () => T): T {
  const previous = stageObserver; stageObserver = observer
  try { return synchronousObservation(run) } finally { stageObserver = previous }
}
export function observeRouteStage(pass: string, state: RouteStorage, ran = true): void {
  const observer = stageObserver
  if (!observer) return
  stageObserver = undefined
  try { synchronousObservation(() => observer(pass, state, ran)) } finally { stageObserver = observer }
}

