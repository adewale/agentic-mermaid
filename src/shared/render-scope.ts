import { capturePerformanceExperimentScope } from '../experimental-performance.ts'
import { captureStagingScope } from '../render-options-snapshot.ts'

/** Every selection a render reads from module state (the staged renderer in
 * scope and the diagnostic experiments), captured now, to restore around a later render of the same request: a late read of
 * its certificate draws or lays it out again (plan decision 45). */
export function captureRenderScope(): <T>(run: () => T) => T {
  const staging = captureStagingScope(), experiments = capturePerformanceExperimentScope()
  return run => staging(() => experiments(run))
}
