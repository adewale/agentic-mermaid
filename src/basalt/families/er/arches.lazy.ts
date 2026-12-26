import { DeferredDependencyError } from '../../../layout/certification-error.ts'

// The lazy browser build's stand-in for ./arches.ts, which only a card or
// frame joined to itself reaches. The async entry then replays the render with
// the same layout as Node.
type Arches = typeof import('./arches.ts')
let implementation: Arches | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= import('./arches.ts').then(module => { implementation = module }).catch(error => { pending = undefined; throw error })
}
export function demandErArches(): Arches {
  if (!implementation) throw new DeferredDependencyError('ER self-relationships', load)
  return implementation
}

export const erSelfLoopArches: Arches['erSelfLoopArches'] = (...input) => demandErArches().erSelfLoopArches(...input)
export const erSelfLoopReach: Arches['erSelfLoopReach'] = (...input) => demandErArches().erSelfLoopReach(...input)
