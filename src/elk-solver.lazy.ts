import { DeferredDependencyError } from './layout/certification-error.ts'
import type { ElkSolver, DirectElkSolver } from './elk-solver.ts'

let solver: ElkSolver | undefined
let direct: DirectElkSolver | undefined
async function load(): Promise<void> {
  const kernel = await import('./elk-layered/kernel/layout.ts')
  solver = kernel.elkLayoutSync
  direct = kernel.directElkLayout
}

/** Build-only provider for the browser's existing deferred ELK boundary. */
export function elkSolver(): ElkSolver {
  if (solver === undefined) throw new DeferredDependencyError('ELK', load)
  return solver
}

export function directElkSolver(): DirectElkSolver {
  if (direct === undefined) throw new DeferredDependencyError('ELK', load)
  return direct
}
