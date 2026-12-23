import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import type { DrawingFactory } from '../../../scene/drawing.ts'
import type { RenderContext } from '../../../types.ts'
import type { PositionedArchitectureDiagram } from '../../../architecture/types.ts'

// The lazy browser build's stand-in for ./kit.ts: the first layout fetches
// Basalt's Architecture layout and paint once, and the async entry replays the render.
type Layout = typeof import('./layout.ts')
type Paint = typeof import('./paint.ts')
let implementation: { layout: Layout; paint: Paint } | undefined
let pending: Promise<void> | undefined
function load(): Promise<void> {
  return pending ??= Promise.all([import('./layout.ts'), import('./paint.ts')])
    .then(([layout, paint]) => { implementation = { layout, paint } }).catch(error => { pending = undefined; throw error })
}
function loaded(): { layout: Layout; paint: Paint } {
  if (!implementation) throw new DeferredDependencyError('Architecture layout', load)
  return implementation
}

export const layoutArchitectureOnBasalt: Layout['layoutArchitectureOnBasalt'] = (...input) => loaded().layout.layoutArchitectureOnBasalt(...input)
export const drawArchitectureOnBasalt = <T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedArchitectureDiagram>) => loaded().paint.drawArchitectureOnBasalt(marks, ctx)
