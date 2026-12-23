import { DeferredDependencyError } from '../layout/certification-error.ts'

// The lazy browser build's stand-in for ./flowchart-lanes.ts. A flowchart
// without `layout: swimlane` never reaches it, so the Flowchart chunk leaves
// the lane controller out; a flowchart that asks for lanes fetches it once and
// the async entry replays the render with the same layout as Node.
type Layout = typeof import('./layout.ts')
type Lanes = typeof import('../basalt/swimlane/lanes.ts')
let implementation: { layout: Layout; lanes: Lanes } | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= Promise.all([import('./layout.ts'), import('../basalt/swimlane/lanes.ts')])
    .then(([layout, lanes]) => { implementation = { layout, lanes } }).catch(error => { pending = undefined; throw error })
}
function loaded(): { layout: Layout; lanes: Lanes } {
  if (!implementation) throw new DeferredDependencyError('Swimlane layout', load)
  return implementation
}

export const layoutFlowchartLanes: Layout['layoutSwimlane'] = (...input) => loaded().layout.layoutSwimlane(...input)
export const layoutFlowchartLaneGeometry: Lanes['layoutSwimlaneGeometry'] = (...input) => loaded().lanes.layoutSwimlaneGeometry(...input)
