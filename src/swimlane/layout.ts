import { positionedSwimlaneAccess } from './positioned-access.ts'
import { produceSwimlane } from '../basalt/swimlane/controller.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import type { SwimlaneOptions } from '../basalt/swimlane/access.ts'
import type { MermaidGraph, PositionedGraph, PositionedNode, PositionedGroup, PositionedEdge } from '../types.ts'
export { swimlanePartitions } from './model.ts'

/** Ordinary Flowchart prepares and measures each lane's compound contents.
 * Swimlane owns band placement and all final routes; ELK supplies measured
 * placement without generic Flowchart route completion. The lane controller
 * is Basalt's (basalt/swimlane/lanes.ts); this original path runs it on
 * positioned records until the Swimlane cutover. */
export function layoutSwimlane(graph: MermaidGraph, options: SwimlaneOptions = {}, diagramTitle?: string): PositionedGraph {
  return produceSwimlane(graph, (channelled, gaps) => layoutSwimlaneGeometry<PositionedNode, PositionedGroup, PositionedEdge, PositionedGraph>(graph, options, diagramTitle, channelled, gaps, () => positionedSwimlaneAccess))
}
