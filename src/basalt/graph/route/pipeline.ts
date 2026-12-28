import { observeRouteStage } from './observation.ts'
import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import { LayoutMetricBudgetError, LayoutPassContractError, observePassRollback } from '../../../layout/pass.ts'
import type { ParallelTracks } from '../../../layout/rank-reservations.ts'
import { alignRouteLayers } from './align.ts'
import { equalizeRoutePeers } from './peers.ts'
import { alignRoutePorts } from './ports.ts'
import { centerRoutePeers } from './center.ts'
import { honorRouteRanks } from './ranks.ts'
import { bundleRoutePaths } from './bundles.ts'
import { clipRouteShapes } from './clip.ts'
import { emitRouteFanouts } from './fanout.ts'
import { routeParallelLanes } from './parallel.ts'
import { routeDuplicateLanes } from './duplicates.ts'
import { seatRouteSourceLanes, exchangeRouteArrivals } from './arrivals.ts'
import { runRouteContractStage } from './contracts.ts'
import { measureRouteFinishingMetrics } from './contract-metrics.ts'
import { repairRoutePostFreeze } from './post-freeze.ts'
import { placeRouteCaptions, seatClippedRouteCaptions } from './labels.ts'
import { finishRouteContracts } from './finish.ts'
import { translateRouteOrigin } from './origin.ts'
import { placeRouteStateNotes } from './notes.ts'
import { type RouteStorage } from './model.ts'

/** Run a stage that has a metric budget. One that worsens its own metric throws
 * after its writes; the journal undoes them and the drawing goes on from the
 * routes the stage started from. */
export function keepingRoutes<Result>(state: RouteStorage, stage: () => Result, kept: Result): Result {
  const frame = state.checkpoint()
  let result: Result
  try { result = stage() }
  catch (error) {
    if (!(error instanceof LayoutMetricBudgetError)) throw error
    state.rollback(frame)
    observePassRollback(error)
    return kept
  }
  state.commit(frame)
  return result
}

/** Source17, which has its own metric budget. */
export function runRouteFinishingStage(state: RouteStorage) {
  const measure = () => {
    try {
      const values = measureRouteFinishingMetrics(state)
      for (const metric of ['straight', 'bends'] as const) if (!Number.isFinite(values[metric])) throw new LayoutPassContractError('closeRouteContracts', 'measurement', `Layout pass 'closeRouteContracts' has no finite measurement for ${metric}`)
      return values
    } catch (error) {
      if (error instanceof LayoutPassContractError || error instanceof DeferredDependencyError) throw error
      throw new LayoutPassContractError('closeRouteContracts', 'measurement', `Layout pass 'closeRouteContracts' could not measure its declared geometry: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const before = measure(), certificates = finishRouteContracts(state)
  seatClippedRouteCaptions(state)
  const after = measure()
  let failure: LayoutMetricBudgetError | undefined
  if (before.straight - after.straight > 1e-6) failure = new LayoutMetricBudgetError('closeRouteContracts', 'straight', before.straight, after.straight, 0)
  if (after.bends - before.bends > 1e-6) failure ??= new LayoutMetricBudgetError('closeRouteContracts', 'bends', before.bends, after.bends, 0)
  if (failure) throw failure
  return { before, after, certificates }
}

/** The real optional note stage reads its constructor-owned authored roster.
 * A disabled stage does not enter the note producer or write geometry. */
export function runRouteStateNoteStage(state: RouteStorage) {
  const input = (state).noteInputs
  if (!input.authored.length) return { ran: false, notes: [] as readonly number[] }
  return { ran: true, notes: placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin) }
}

/** Stages 2 to 9 after extractDirectRoutes: every stage that sizes or moves a
 * node or group against another, with the route stages those read. Later
 * stages draw and check routes, and move at most the whole drawing. */
export function runRoutePlacementStages(state: RouteStorage, stop: 'placement' | 'boxes' = 'placement'): void {
  // A stage gated on a feature writes nothing without it: the edge stages
  // need an edge to route, peer sizing, barycentre centring and fan-out
  // emission a node with two edges at one end, and rank distance an edge
  // longer than one rank. The fact is read from the authored edges when
  // storage is built, not by running a stage. Layer alignment moves nodes, so
  // it runs on any graph.
  const { edges, fans, rankDistance } = state.features
  observeRouteStage('alignLayerNodes', state, keptStage(state, () => alignRouteLayers(state)))
  if (fans) equalizeRoutePeers(state)
  observeRouteStage('equalizePeerNodeDimensions', state, fans)
  observeRouteStage('alignPortLanes', state, edges && keptStage(state, () => alignRoutePorts(state)))
  if (fans) centerRoutePeers(state)
  observeRouteStage('centerPeerBarycenters', state, fans)
  if (rankDistance) honorRouteRanks(state)
  observeRouteStage('honorLinkRankDistance', state, rankDistance)
  // All changes to relative box positions are complete. Families with
  // their own port assignment need no temporary bundles or shape clipping.
  if (stop === 'boxes') return
  // A bundle requires two edges with the same source or target.
  if (fans) bundleRoutePaths(state)
  observeRouteStage('bundleEdgePaths', state, fans)
  observeRouteStage('clipEdgeToShape', state, edges && keptStage(state, () => clipRouteShapes(state)))
  observeRouteStage('applySymmetricFanoutEmissions', state, fans && keptStage(state, () => emitRouteFanouts(state)))
}

/** Runs a stage under its metric budget and says whether its writes were
 * kept: false when the budget rolled them back. */
function keptStage(state: RouteStorage, run: () => unknown): boolean {
  return keepingRoutes(state, () => { run(); return true }, false)
}

/** Actual stages2–19 after extractDirectRoutes has published stage1. This is
 * straight-line orchestration of the numeric consumers, not a graph adapter
 * or an alternate layout algorithm. Final canvas/selection/title stay later. */
export function runRouteGraphStages(state: RouteStorage, tracks?: ParallelTracks) {
  runRoutePlacementStages(state)
  const { edges } = state.features
  // A rolled-back lane stage reports itself as having run (the later stages
  // read that), so whether its writes were kept is recorded separately.
  let parallelKept = false, duplicateKept = false
  const parallel = keepingRoutes<ReturnType<typeof routeParallelLanes>>(state, () => { const result = routeParallelLanes(state, tracks); parallelKept = true; return result }, { ran: true, tracksSeated: false })
  observeRouteStage('applySymmetricParallelEdgeLanes', state, parallel.ran && parallelKept)
  const duplicate = keepingRoutes<ReturnType<typeof routeDuplicateLanes>>(state, () => { const result = routeDuplicateLanes(state, parallel); duplicateKept = true; return result }, { ran: true })
  observeRouteStage('applyParallelDuplicateLanes', state, duplicate.ran && duplicateKept)
  observeRouteStage('seatArrivalsOnSourceLanes', state, edges && keptStage(state, () => seatRouteSourceLanes(state)))
  observeRouteStage('exchangeCrossedArrivals', state, edges && keptStage(state, () => exchangeRouteArrivals(state)))
  observeRouteStage('applyRouteContracts', state, edges && keptStage(state, () => runRouteContractStage(state, parallel)))
  const titleBandRepairs = edges ? repairRoutePostFreeze(state).titleBandRepairs : 0
  observeRouteStage('rerouteEdgesThroughNodes', state, edges)
  if (edges) placeRouteCaptions(state)
  observeRouteStage('settleEdgeLabels', state, edges)
  observeRouteStage('closeRouteContracts', state, edges && keptStage(state, () => runRouteFinishingStage(state)))
  translateRouteOrigin(state, state.setup.layoutPadding, state.setup.style)
  observeRouteStage('translateGeometryToNonNegativeOrigin', state)
  const notes = runRouteStateNoteStage(state)
  observeRouteStage('placeStateNotes', state, notes.ran)
  return { tracksSeated: parallel.tracksSeated, titleBandRepairs, notes }
}
