import type { ErDiagram } from '../../../er/types.ts'

/** Ask for the modules that the diagram's subgraphs and self-relationships
 * will need, before placement. Node holds them all; the lazy browser build
 * (demands.lazy.ts) fetches one here rather than after a placement it would
 * then repeat. */
export function demandErModules(_diagram: ErDiagram): void {}
