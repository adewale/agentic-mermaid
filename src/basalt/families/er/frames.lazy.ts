import { DeferredDependencyError } from '../../../layout/certification-error.ts'

// The lazy browser build's stand-in for ./frames.ts. A diagram without a
// subgraph never reaches it, so the ER chunk leaves the frame code out; one
// that has a subgraph fetches it once and the async entry replays the render
// with the same layout as Node.
type Frames = typeof import('./frames.ts')
let implementation: Frames | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= import('./frames.ts').then(module => { implementation = module }).catch(error => { pending = undefined; throw error })
}
export function demandErFrames(): Frames {
  if (!implementation) throw new DeferredDependencyError('ER subgraph frames', load)
  return implementation
}

export const deriveErFrames: Frames['deriveErFrames'] = (...input) => demandErFrames().deriveErFrames(...input)
export const layoutErGroupsOnly: Frames['layoutErGroupsOnly'] = (...input) => demandErFrames().layoutErGroupsOnly(...input)
