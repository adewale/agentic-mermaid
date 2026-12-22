import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import { LayoutMetricBudgetError, LayoutPassContractError } from '../../../layout/pass.ts'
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
import { placeRouteCaptions } from './labels.ts'
import { finishRouteContracts } from './finish.ts'
import { translateRouteOrigin } from './origin.ts'
import { placeRouteStateNotes } from './notes.ts'
import { readRouteLaneInputs, readRouteNoteInputs, type RouteStorage } from './model.ts'

/** Borrowed diagnostics at the actual numeric pass boundary. The callback
 * must not mutate or retain storage; ordinary production has no observer. */
export type RouteStageObserver = (pass: string, state: RouteStorage, ran: boolean) => unknown
let stageObserver: RouteStageObserver | undefined
function synchronousObservation<T>(run: () => T): T {
  const value = run()
  if (value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function') {
    void Promise.resolve(value).catch(() => {})
    throw new TypeError('Route stage observation must be synchronous')
  }
  return value
}
export function withRouteStageObserver<T>(observer: RouteStageObserver, run: () => T): T {
  const previous = stageObserver; stageObserver = observer
  try { return synchronousObservation(run) } finally { stageObserver = previous }
}
export function observeRouteStage(pass: string, state: RouteStorage, ran = true): void {
  const observer = stageObserver
  if (!observer) return
  stageObserver = undefined
  try { synchronousObservation(() => observer(pass, state, ran)) } finally { stageObserver = observer }
}

/** Source17 is required, not a trial proposal. A failed allowance retains
 * actual writes until the enclosing candidate journal decides its lifetime. */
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
  const before = measure(), certificates = finishRouteContracts(state), after = measure()
  let failure: LayoutMetricBudgetError | undefined
  if (before.straight - after.straight > 1e-6) failure = new LayoutMetricBudgetError('closeRouteContracts', 'straight', before.straight, after.straight, 0)
  if (after.bends - before.bends > 1e-6) failure ??= new LayoutMetricBudgetError('closeRouteContracts', 'bends', before.bends, after.bends, 0)
  if (failure) throw failure
  return { before, after, certificates }
}

/** The real optional note stage reads its constructor-owned authored roster.
 * A disabled stage does not enter the note producer or write geometry. */
export function runRouteStateNoteStage(state: RouteStorage) {
  const input = readRouteNoteInputs(state)
  if (!input.authored.length) return { ran: false, notes: [] as readonly number[] }
  return { ran: true, notes: placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin) }
}

/** Actual stages2–19 after extractDirectRoutes has published stage1. This is
 * straight-line orchestration of the numeric consumers, not a graph adapter
 * or an alternate layout algorithm. Final canvas/selection/title stay later. */
export function runRouteGraphStages(state: RouteStorage, tracks?: ParallelTracks) {
  readRouteLaneInputs(state)
  alignRouteLayers(state)
  observeRouteStage('alignLayerNodes', state)
  equalizeRoutePeers(state)
  observeRouteStage('equalizePeerNodeDimensions', state)
  alignRoutePorts(state)
  observeRouteStage('alignPortLanes', state)
  centerRoutePeers(state)
  observeRouteStage('centerPeerBarycenters', state)
  honorRouteRanks(state)
  observeRouteStage('honorLinkRankDistance', state)
  bundleRoutePaths(state)
  observeRouteStage('bundleEdgePaths', state)
  clipRouteShapes(state)
  observeRouteStage('clipEdgeToShape', state)
  emitRouteFanouts(state)
  observeRouteStage('applySymmetricFanoutEmissions', state)
  const parallel = routeParallelLanes(state, tracks)
  observeRouteStage('applySymmetricParallelEdgeLanes', state, parallel.ran)
  const duplicate = routeDuplicateLanes(state, parallel)
  observeRouteStage('applyParallelDuplicateLanes', state, duplicate.ran)
  seatRouteSourceLanes(state)
  observeRouteStage('seatArrivalsOnSourceLanes', state)
  exchangeRouteArrivals(state)
  observeRouteStage('exchangeCrossedArrivals', state)
  runRouteContractStage(state, parallel)
  observeRouteStage('applyRouteContracts', state)
  const repaired = repairRoutePostFreeze(state)
  observeRouteStage('rerouteEdgesThroughNodes', state)
  placeRouteCaptions(state)
  observeRouteStage('settleEdgeLabels', state)
  runRouteFinishingStage(state)
  observeRouteStage('closeRouteContracts', state)
  translateRouteOrigin(state, state.setup.layoutPadding, state.setup.style)
  observeRouteStage('translateGeometryToNonNegativeOrigin', state)
  const notes = runRouteStateNoteStage(state)
  observeRouteStage('placeStateNotes', state, notes.ran)
  return { tracksSeated: parallel.tracksSeated, titleBandRepairs: repaired.titleBandRepairs, notes }
}
