import { observeRouteStage } from './observation.ts'
export { alignRouteLayers } from './align.ts'
import type { MermaidGraph } from '../../../types.ts'
import type { DirectPlacement } from '../place/direct.ts'
import type { DensePlacementTopology } from '../place/topology.ts'
import { createRouteStorage, type RouteStorage, type RoutingSetup, type RouteJunctionInput } from './model.ts'
import { orderRouteConcurrencyRegions } from './concurrency-regions.ts'
import { prepareRouteNodes } from './prepare.ts'
import { extractSourceRoutes, keepRouteGroupEndsOffCorners } from './extract.ts'

/** First executable stage only. Later stages are deliberately not delegated to
 * the legacy whole pipeline, nor is legacy final geometry copied into storage. */
export function extractDirectRoutes(placement: DirectPlacement, topology: DensePlacementTopology, graph: MermaidGraph, setup: RoutingSetup, junction?: RouteJunctionInput) {
  const state = createRouteStorage(placement, topology, graph, setup, junction)
  orderRouteConcurrencyRegions(state)
  prepareRouteNodes(state)
  extractSourceRoutes(state)
  const contacts = keepRouteGroupEndsOffCorners(state)
  state.refreshInputs()
  observeRouteStage('extractEdgesRecursively', state)
  return { state, contacts }
}

/** The nodes and groups of a graph its caller arranges: their metadata and
 * prepared text over the placement's rows, with no route extracted. */
export function prepareUnroutedNodes(placement: DirectPlacement, topology: DensePlacementTopology, graph: MermaidGraph, setup: RoutingSetup): RouteStorage {
  const state = createRouteStorage(placement, topology, graph, setup)
  prepareRouteNodes(state)
  state.refreshInputs()
  return state
}

export { equalizeRoutePeers } from './peers.ts'

export { alignRoutePorts } from './ports.ts'

export { centerRoutePeers } from './center.ts'

export { honorRouteRanks } from './ranks.ts'

export { bundleRoutePaths } from './bundles.ts'

export { clipRouteShapes } from './clip.ts'

export { emitRouteFanouts } from './fanout.ts'

export { routeParallelLanes } from './parallel.ts'

export { routeDuplicateLanes } from './duplicates.ts'

export { seatRouteSourceLanes, exchangeRouteArrivals } from './arrivals.ts'

export { runRouteContractStage } from './contracts.ts'

export { repairRoutePostFreeze } from './post-freeze.ts'
export { placeRouteCaptions } from './labels.ts'
export { translateRouteOrigin } from './origin.ts'
export { runRouteGraphStages, runRoutePlacementStages, runRouteFinishingStage, runRouteStateNoteStage } from './pipeline.ts'

export { withRouteStageObserver } from './observation.ts'
