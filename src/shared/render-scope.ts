import { captureStagedGraphLayoutScope } from '../basalt/scene/selection.ts'
import { capturePerformanceExperimentScope } from '../experimental-performance.ts'
import { captureStagingScope } from '../render-options-snapshot.ts'

/** Every selection a render reads from module state (the staged pipeline and
 * graph kit, the private graph layout, the diagnostic experiments), captured
 * now, to restore around a later render of the same request: a late read of
 * its certificate draws or lays it out again (plan decision 45). */
export function captureRenderScope(): <T>(run: () => T) => T {
  const staging = captureStagingScope(), layout = captureStagedGraphLayoutScope(), experiments = capturePerformanceExperimentScope()
  return run => staging(() => layout(() => experiments(run)))
}
