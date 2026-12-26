import { DeferredDependencyError } from '../layout/certification-error.ts'
import { type BasaltFamily, basaltFamily, installBasaltFamily } from './families/installed.ts'
import type { PositionedDiagram } from '../types.ts'

// The lazy browser entry's stand-in for ./flowchart-state-layout.ts. Under the
// default selection a Flowchart or State request fetches Basalt for the two
// families (flowchart-state.ts, through browser-lazy/native-graphical.ts),
// which installs the layout before the render, so the family chunk leaves it
// out. A render that does not fetch it fetches the same module once here, and
// the async entry replays the render; the selection still decides whether its
// staged writer serves.
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= import('./flowchart-state.ts').then(() => undefined).catch(error => { pending = undefined; throw error })
}
const deferred = (): never => { throw new DeferredDependencyError('Graph layout', load) }
for (const id of ['flowchart', 'state'] as const) {
  let installed = true
  try { basaltFamily(id) } catch { installed = false }
  const standIn: BasaltFamily<PositionedDiagram> = { layout: deferred, draw: deferred }
  if (!installed) installBasaltFamily(id, standIn)
}
