import type { LayerReuse } from './elk-layered/kernel/graph.ts'
import type { ElkNode } from 'elkjs'
import { elkLayoutSync, directElkLayout } from './elk-layered/kernel/layout.ts'

export type ElkSolver = (graph: ElkNode, reuse?: LayerReuse) => ElkNode
export type DirectElkSolver = typeof directElkLayout

/** Bundled synchronous provider; published Node entries use its deferred twin. */
export function elkSolver(): ElkSolver { return elkLayoutSync }

/** Direct graph frontends share the exact solver without the JSON facade. */
export function directElkSolver(): DirectElkSolver { return directElkLayout }
