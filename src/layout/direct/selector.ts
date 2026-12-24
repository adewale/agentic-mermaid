// The internal selector for the direct layout prototype (Basalt plan decision
// 50). Off by default: no public option, environment variable or render
// request turns it on. Only a caller inside `withDirectLayout` (an evaluation
// script or a test) asks the graph producer for a direct candidate, and every
// direct drawing still passes the ordinary layout certification before it is
// kept. Anything the direct engine refuses, or that fails certification, is
// drawn by the existing engine.

/** What happened to one direct attempt, for evaluation scripts. */
export type DirectLayoutEvent =
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'produced'; readonly contractsChanged: number }
  | { readonly kind: 'certified' }
  | { readonly kind: 'uncertified'; readonly reason: string }

let selected = false
let observer: ((event: DirectLayoutEvent) => void) | undefined

/** Run `run` with the direct candidate selected, optionally observing each attempt. */
export function withDirectLayout<T>(run: () => T, observe?: (event: DirectLayoutEvent) => void): T {
  const previous = selected, previousObserver = observer
  selected = true
  observer = observe
  try { return run() } finally { selected = previous; observer = previousObserver }
}

export function directLayoutSelected(): boolean { return selected }

export function observeDirectLayout(event: DirectLayoutEvent): void { observer?.(event) }

/** Whether an evaluation observes attempts; extra evidence is gathered only then. */
export function directLayoutObserved(): boolean { return observer !== undefined }
