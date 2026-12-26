import { DeferredDependencyError } from '../../../layout/certification-error.ts'

// The lazy browser build's stand-in for ./detours.ts, which a diagram that
// keeps every solved route never reaches. The async entry then replays the
// render with the same layout as Node.
type Detours = typeof import('./detours.ts')
let implementation: Detours | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= import('./detours.ts').then(module => { implementation = module }).catch(error => { pending = undefined; throw error })
}
function detours(): Detours {
  if (!implementation) throw new DeferredDependencyError('ER route detours', load)
  return implementation
}

export const detourErRoute: Detours['detourErRoute'] = (...input) => detours().detourErRoute(...input)
