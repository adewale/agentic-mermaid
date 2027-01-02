import { layoutOptimizationKernel } from '../optional-kernels.node.cjs'
import { loadPackagedDependency } from '../shared/dependency-load-error.ts'
export type { LayoutOptimizationEvidence } from './optimization-budget.ts'
type Optimization = typeof import('./optimization-runtime.ts')
let implementation: Optimization | undefined
export function layoutOptimization(enable = false): Optimization | undefined {
  if (enable && !implementation) implementation = loadPackagedDependency<Optimization>('layout optimization kernel', layoutOptimizationKernel)
  return implementation
}
