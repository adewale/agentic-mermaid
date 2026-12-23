import { DeferredDependencyError } from '../../../layout/certification-error.ts'

// The lazy browser build's stand-in for ./kit.ts: the first layout fetches
// Basalt's ER stages once, and the async entry replays the render.
type Kit = typeof import('./index.ts')
let implementation: Kit | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= import('./index.ts')
    .then(kit => { implementation = kit }).catch(error => { pending = undefined; throw error })
}

export const basaltErLayout: Kit['basaltErLayout'] = ctx => {
  if (!implementation) throw new DeferredDependencyError('ER layout', load)
  return implementation.basaltErLayout(ctx)
}
/** No view can come from a Basalt layout before the stages load. */
export const retainedErDrawing: Kit['retainedErDrawing'] = positioned => implementation?.retainedErDrawing(positioned)
