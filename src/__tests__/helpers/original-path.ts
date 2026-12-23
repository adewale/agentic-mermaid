import { basaltGraphKitSelected, selectBasaltGraphKit } from '../../render-options-snapshot.ts'

/** Run on the original pipeline with the graph-kit switch off, for a test
 * whose subject or harness is the original pipeline: the placement input
 * observer of layout-engine.ts, ELK output injected through elkLayoutSync, or
 * the original Class layout that still serves the input Basalt declines. */
export function onOriginalPath<T>(run: () => T): T {
  const selected = basaltGraphKitSelected()
  selectBasaltGraphKit(false)
  try { return run() } finally { selectBasaltGraphKit(selected) }
}
