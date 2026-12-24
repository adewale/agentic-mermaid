import { withPerformanceObserver } from '../../performance-observations.ts'

/** Run `draw` and name each pass that worsened its own metric and so kept its
 * earlier routes, as `pass:metric`. A cached render runs no pass. */
export function passRollbacks<T>(draw: () => T): { result: T; rollbacks: string[] } {
  const rollbacks: string[] = []
  const result = withPerformanceObserver(event => {
    if (event.kind === 'fallback' && event.owner === 'layout-pass') rollbacks.push(event.reason)
  }, draw)
  return { result, rollbacks }
}
