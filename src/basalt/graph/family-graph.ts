import type { MermaidGraph, PositionedGraph } from '../../types.ts'
import { finishPositionedGraph } from '../../layout/positioned-values.ts'
import { DEFAULTS } from '../../layout/geometry.ts'
import { routePositionedGraph } from './final-fields.ts'
import { withSelectedColdRoute, type CertifiedRouteRead } from './candidate-selection.ts'
import { withPreparedRouteProducer, type RouteProductionOptions } from './prepared-producer.ts'
import { projectRouteTitle } from './route/title.ts'

/** The positioned graph of a family that lays out through the ordinary graph
 * stages and is not Flowchart or State (Agentflow, Use Case): the selected
 * candidate with its title, for every consumer that reads a positioned layout.
 * `write` makes that graph from the selected rows. */
export function layoutFamilyGraph(graph: MermaidGraph, options: RouteProductionOptions, title: string | undefined, write: (read: CertifiedRouteRead) => PositionedGraph = read => routePositionedGraph(read)): PositionedGraph {
  return withPreparedRouteProducer(graph, options, undefined, producer => withSelectedColdRoute(producer,
    (state, canvas) => projectRouteTitle(state, canvas, title, options.padding ?? DEFAULTS.padding),
    read => finishPositionedGraph(write(read))))
}
