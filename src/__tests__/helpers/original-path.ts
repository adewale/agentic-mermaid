import { basaltGraphKitSelection, selectBasaltGraphKit } from '../../render-options-snapshot.ts'

/** Run on the current pipeline, with the graph-kit switch at 'current', for a
 * test whose subject or harness is the current pipeline: the placement input
 * observer of layout-engine.ts, ELK output injected through elkLayoutSync, or
 * the original Class layout that still serves the input Basalt declines. */
export function onOriginalPath<T>(run: () => T): T {
  const selected = basaltGraphKitSelection()
  selectBasaltGraphKit('current')
  try { return run() } finally { selectBasaltGraphKit(selected) }
}
