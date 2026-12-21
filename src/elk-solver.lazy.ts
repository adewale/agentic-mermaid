import { DeferredDependencyError } from './layout/certification-error.ts'
import type { ElkSolver, NativeElkSolver } from './elk-solver.ts'

let solver: ElkSolver | undefined
let native: NativeElkSolver | undefined
async function load(): Promise<void> {
  const kernel = await import('./elk-layered/kernel/layout.ts')
  solver = kernel.elkLayoutSync
  native = kernel.nativeElkLayout
}

/** Build-only provider for the browser's existing deferred ELK boundary. */
export function elkSolver(): ElkSolver {
  if (solver === undefined) throw new DeferredDependencyError('ELK', load)
  return solver
}

export function nativeElkSolver(): NativeElkSolver {
  if (native === undefined) throw new DeferredDependencyError('ELK', load)
  return native
}
