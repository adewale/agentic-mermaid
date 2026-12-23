import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import type { DrawingFactory } from '../../../scene/drawing.ts'
import type { RenderContext } from '../../../types.ts'
import type { PositionedC4Diagram } from './layout.ts'

// The lazy browser build's stand-in for ./kit.ts: the first layout fetches
// Basalt's C4 layout and paint once, and the async entry replays the render.
type Layout = typeof import('./layout.ts')
type Paint = typeof import('./paint.ts')
let implementation: { layout: Layout; paint: Paint } | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= Promise.all([import('./layout.ts'), import('./paint.ts')])
    .then(([layout, paint]) => { implementation = { layout, paint } }).catch(error => { pending = undefined; throw error })
}
function loaded(): { layout: Layout; paint: Paint } {
  if (!implementation) throw new DeferredDependencyError('C4 layout', load)
  return implementation
}

export const layoutC4OnBasalt: Layout['layoutC4OnBasalt'] = (...input) => loaded().layout.layoutC4OnBasalt(...input)
export const drawC4OnBasalt = <T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedC4Diagram>) => loaded().paint.drawC4OnBasalt(marks, ctx)
