import { DeferredDependencyError } from '../layout/certification-error.ts'

// The lazy browser build's stand-in for ./flowchart-lanes.ts. A flowchart
// without `layout: swimlane` never reaches it, so the Flowchart chunk leaves
// the Swimlane layout out; a flowchart that asks for lanes fetches it once and
// the async entry replays the render with the same layout as Node.
type Lanes = typeof import('./layout.ts')
let implementation: Lanes | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= import('./layout.ts').then(module => { implementation = module }).catch(error => { pending = undefined; throw error })
}
function loaded(): Lanes {
  if (!implementation) throw new DeferredDependencyError('Swimlane layout', load)
  return implementation
}

export const layoutFlowchartLanes: Lanes['layoutSwimlane'] = (...input) => loaded().layoutSwimlane(...input)
export const layoutFlowchartLaneGeometry: Lanes['layoutSwimlaneGeometry'] = (...input) => loaded().layoutSwimlaneGeometry(...input)
