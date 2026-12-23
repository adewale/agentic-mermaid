import { DeferredDependencyError } from '../../../layout/certification-error.ts'

// The lazy browser build's stand-in for ./kit.ts: the first layout fetches
// Basalt's Class stages once, and the async entry replays the render.
type Kit = typeof import('./index.ts')
let implementation: Kit | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= import('./index.ts')
    .then(kit => { implementation = kit }).catch(error => { pending = undefined; throw error })
}

export const basaltClassLayout: Kit['basaltClassLayout'] = ctx => {
  if (!implementation) throw new DeferredDependencyError('Class layout', load)
  return implementation.basaltClassLayout(ctx)
}
/** No view can come from a Basalt layout before the stages load. */
export const retainedClassDrawing: Kit['retainedClassDrawing'] = positioned => implementation?.retainedClassDrawing(positioned)
