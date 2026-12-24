// The internal selector for the one-step layout prototype (Basalt plan decision
// 50). Off by default: no public option, environment variable or render
// request turns it on. Only a caller inside `withOneStepLayout` (an evaluation
// script or a test) asks the graph producer for a one-step candidate, and every
// one-step drawing still passes the ordinary layout certification before it is
// kept. Anything the one-step engine refuses, or that fails certification, is
// drawn by the existing engine.

/** What happened to one one-step attempt, for evaluation scripts. */
export type OneStepLayoutEvent =
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'produced'; readonly contractsChanged: number }
  | { readonly kind: 'certified' }
  | { readonly kind: 'uncertified'; readonly reason: string }

let selected = false
let observer: ((event: OneStepLayoutEvent) => void) | undefined

/** Run `run` with the one-step candidate selected, optionally observing each attempt. */
export function withOneStepLayout<T>(run: () => T, observe?: (event: OneStepLayoutEvent) => void): T {
  const previous = selected, previousObserver = observer
  selected = true
  observer = observe
  try { return run() } finally { selected = previous; observer = previousObserver }
}

export function oneStepLayoutSelected(): boolean { return selected }

export function observeOneStepLayout(event: OneStepLayoutEvent): void { observer?.(event) }

/** Whether an evaluation observes attempts; extra evidence is gathered only then. */
export function oneStepLayoutObserved(): boolean { return observer !== undefined }
