import type { LayerReuse } from './elk-layered/kernel/graph.ts'
import type { ElkNode } from 'elkjs'
import { elkLayoutSync, nativeElkLayout } from './elk-layered/kernel/layout.ts'

export type ElkSolver = (graph: ElkNode, reuse?: LayerReuse) => ElkNode
export type NativeElkSolver = typeof nativeElkLayout

/** Bundled synchronous provider; published Node entries use its deferred twin. */
export function elkSolver(): ElkSolver { return elkLayoutSync }

/** Native graph frontends share the exact solver without the JSON facade. */
export function nativeElkSolver(): NativeElkSolver { return nativeElkLayout }
