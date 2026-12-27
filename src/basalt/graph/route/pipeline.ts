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
import { independentPlanEligible, rejectCoupledPlan, componentPlanEligible, touchesGroupWall, needsReturnRepair } from '../plan/admit.ts'
import { captureComponentInput, restoreRouteComponents } from '../plan/components.ts'
import { reservePlanInk } from '../plan/ink.ts'
import { planRouteGaps, releaseGapFrame } from '../plan/planner.ts'
import { closeDeclinedRoutes } from '../plan/close.ts'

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
export function runRoutePlacementStages(state: RouteStorage): void {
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
  const planner = gapPlannerMode()
  if (planner !== 'off' && planner !== 'floor' && state.features.edges) {
    const construction = gapPlannerConstruction()
    const guard = planner === 'skip' && construction.has('guard')
    const component = construction.has('components') && construction.has('rawsides')
    if (!guard || (component ? componentPlanEligible(state) : independentPlanEligible(state))) {
      const frame = guard ? state.checkpoint() : undefined
      const chosen = runPlannedRouteGraphStages(state, planner, construction, tracks)
      if (chosen) {
        if (frame) state.commit(frame)
        return chosen
      }
      // No authority from a declined plan survives into the normal stages.
      state.rollback(frame!)
      observeRouteStage('gapPlanner:declined', state, false)
    }
  }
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
  // The floor: what the detectors would still rewrite on the house's own drawing.
  if (edges && planner === 'floor') runRouteDetectors(state, parallel, 'measure', false)
  translateRouteOrigin(state, state.setup.layoutPadding, state.setup.style)
  observeRouteStage('translateGeometryToNonNegativeOrigin', state)
  const notes = runRouteStateNoteStage(state)
  observeRouteStage('placeStateNotes', state, notes.ran)
  return { tracksSeated: parallel.tracksSeated, titleBandRepairs, notes }
}

/** The per-gap planner (decision 75, investigation 1 §8): an experiment, off
 * unless selected. `apply` plans the routes, then runs the stages it replaces
 * as before, so they repair what the plan leaves; `measure` runs them on the
 * plan and undoes their writes, so the drawing is the plan's and an observer
 * can count what each would still rewrite; `skip` does not run them;
 * `floor` draws as `off`, then measures the detectors on that drawing. */
export type GapPlannerMode = 'off' | 'apply' | 'measure' | 'skip' | 'floor'
const GAP_PLANNER_DEFAULT: GapPlannerMode = 'off'
const environment = (name: string): string | undefined => (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name]
export function gapPlannerMode(): GapPlannerMode {
  const value = environment('AGENTIC_MERMAID_GAP_PLANNER')
  return value === 'apply' || value === 'measure' || value === 'skip' || value === 'off' || value === 'floor' ? value : GAP_PLANNER_DEFAULT
}
/** House stages the planned pipeline runs once as construction, after the
 * plan and before the detectors (the routing geometry experiment, decision
 * 80): `declined` is the second planning pass, the contract producer over the
 * routes the plan declined; `close` the plan's own closing of those routes
 * with its proofs (plan/close.ts); `captions` the caption seat stage;
 * `clipped` finishing's clipped-caption seating. `contracts`, `postfreeze` and `finish`
 * run a whole stage, for evaluation. */
const GAP_PLANNER_CONSTRUCT_DEFAULT = 'declined,captions'
function gapPlannerConstruction(): ReadonlySet<string> {
  return new Set((environment('AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT') ?? GAP_PLANNER_CONSTRUCT_DEFAULT).split(',').filter(Boolean))
}
/** Plan statuses whose route the plan decided; the second pass proves the rest. */
const decidedByPlan = (status: string | undefined): boolean => status !== undefined && (status === 'straight' || status.startsWith('bent') || status === 'side' || status === 'feedback:straight' || status === 'group:straight')

/** Stages 2-6 place nodes as before; the planner then decides every end, track
 * and caption seat and writes the routes once (with stage 8's clip as part of
 * that write); parallel and duplicate lanes stay constructive. The stages the
 * plan replaces (7, 9, 12-17) follow as detectors. */
function runPlannedRouteGraphStages(state: RouteStorage, mode: Exclude<GapPlannerMode, 'off' | 'floor'>, construct: ReadonlySet<string>, tracks?: ParallelTracks) {
  const { fans, rankDistance } = state.features
  const stage = (run: () => unknown): void => { keepingRoutes(state, run, undefined) }
  // In the single-plan experiment the rank gaps own endpoint alignment.
  // Freeze the solver's rows and establish any authored minimum rank distance
  // before allocating sides. There is no provisional port or fan geometry.
  const direct = construct.has('gaps')
  if (!direct || construct.has('rows')) {
    stage(() => alignRouteLayers(state))
    observeRouteStage('alignLayerNodes', state)
    if (fans) equalizeRoutePeers(state)
    observeRouteStage('equalizePeerNodeDimensions', state, fans)
  }
  if (!direct || construct.has('ports')) {
    stage(() => alignRoutePorts(state))
    observeRouteStage('alignPortLanes', state)
  }
  if (!direct || construct.has('rows')) {
    if (fans) centerRoutePeers(state)
    observeRouteStage('centerPeerBarycenters', state, fans)
  }
  if (rankDistance) honorRouteRanks(state)
  observeRouteStage('honorLinkRankDistance', state, rankDistance)
  if (!direct || construct.has('rows')) {
    if (fans) stage(() => emitRouteFanouts(state))
    observeRouteStage('applySymmetricFanoutEmissions', state, fans)
  }
  // Component recovery reads the original (unbundled) immutable paths.
  const entry = mode === 'skip' && construct.has('components') && construct.has('rawsides') ? captureComponentInput(state) : undefined
  const plan = planRouteGaps(state, construct)
  const components = entry && restoreRouteComponents(state, entry, plan)
  if (components) observeRouteStage('construct:components', state)
  const guarded = mode === 'skip' && construct.has('guard')
  if (guarded && (components
    ? components.restored.length === state.edges.length ||
      (plan.unsafeFace && !state.groups.length) ||
      (plan.unsafeFace && !components.restored.length)
    : rejectCoupledPlan(plan))) {
    releaseGapFrame(state)
    return undefined
  }
  if (components?.restored.length && (guarded || construct.has('cbundle'))) bundleRoutePaths(state)
  stage(() => clipRouteShapes(state))
  observeRouteStage('gapPlanner', state)
  const parallel = keepingRoutes<ReturnType<typeof routeParallelLanes>>(state, () => routeParallelLanes(state, tracks), { ran: true, tracksSeated: false })
  observeRouteStage('applySymmetricParallelEdgeLanes', state, parallel.ran)
  const duplicate = keepingRoutes<ReturnType<typeof routeDuplicateLanes>>(state, () => routeDuplicateLanes(state, parallel), { ran: true })
  observeRouteStage('applyParallelDuplicateLanes', state, duplicate.ran)
  let titleBandRepairs = 0
  const subjects = new Set<number>()
  for (let at = 0; at < state.edges.length; at++) if (!decidedByPlan(plan.status[at])) subjects.add(at)
  if (components) for (const i of components.restored) subjects.add(i)
  if (construct.has('contracts')) { stage(() => runRouteContractStage(state, parallel)); observeRouteStage('construct:contracts', state) }
  if (construct.has('declined')) {
    // Keep final claim production and the ordinary metric budget on both
    // planned and residual routes. Only residual routes can be re-routed.
    stage(() => runRouteContractStage(state, parallel, { subjects }))
    observeRouteStage('construct:declined', state)
  }
  if (construct.has('close')) { closeDeclinedRoutes(state, subjects, 'marker'); observeRouteStage('construct:close', state) }
  if (construct.has('postfreeze') || (components && construct.has('returns') && needsReturnRepair(state, components.restored))) { titleBandRepairs = repairRoutePostFreeze(state).titleBandRepairs; observeRouteStage('construct:postfreeze', state) }
  const ink = construct.has('ink') && construct.has('captions') ? reservePlanInk(state) : undefined
  if (construct.has('captions')) { if (!ink?.reserved) placeRouteCaptions(state); observeRouteStage('construct:captions', state) }
  if (construct.has('close')) { closeDeclinedRoutes(state, subjects, 'fold'); observeRouteStage('construct:fold', state) }
  if (construct.has('clipped')) { if (!ink?.stillClear()) seatClippedRouteCaptions(state); observeRouteStage('construct:clipped', state) }
  if (construct.has('finish')) { stage(() => runRouteFinishingStage(state)); observeRouteStage('construct:finish', state) }
  if (direct) releaseGapFrame(state)
  if (guarded && components && touchesGroupWall(state)) return undefined
  if (mode !== 'skip') titleBandRepairs = runRouteDetectors(state, parallel, mode, construct.has('declined')) || titleBandRepairs
  translateRouteOrigin(state, state.setup.layoutPadding, state.setup.style)
  observeRouteStage('translateGeometryToNonNegativeOrigin', state)
  const notes = runRouteStateNoteStage(state)
  observeRouteStage('placeStateNotes', state, notes.ran)
  return { tracksSeated: parallel.tracksSeated, titleBandRepairs, notes }
}

/** The stages the plan replaces, run as detectors: `measure` undoes their writes.
 * A self-loop the construction pass proved keeps its side: the loop router
 * is not idempotent, and a second run sends mermaid-5060's two B loops east. */
function runRouteDetectors(state: RouteStorage, parallel: ReturnType<typeof routeParallelLanes>, mode: 'apply' | 'measure', loopsProved: boolean): number {
  const { fans } = state.features
  const stage = (run: () => unknown): void => { keepingRoutes(state, run, undefined) }
  let titleBandRepairs = 0
  {
    const frame = state.checkpoint()
    if (fans) bundleRoutePaths(state)
    observeRouteStage('detect:bundleEdgePaths', state, fans)
    if (fans) stage(() => emitRouteFanouts(state))
    observeRouteStage('detect:applySymmetricFanoutEmissions', state, fans)
    stage(() => seatRouteSourceLanes(state))
    observeRouteStage('detect:seatArrivalsOnSourceLanes', state)
    stage(() => exchangeRouteArrivals(state))
    observeRouteStage('detect:exchangeCrossedArrivals', state)
    stage(() => runRouteContractStage(state, parallel, loopsProved ? { preserveSelfLoops: true } : undefined))
    observeRouteStage('detect:applyRouteContracts', state)
    titleBandRepairs = repairRoutePostFreeze(state).titleBandRepairs
    observeRouteStage('detect:rerouteEdgesThroughNodes', state)
    placeRouteCaptions(state)
    observeRouteStage('detect:settleEdgeLabels', state)
    stage(() => runRouteFinishingStage(state))
    observeRouteStage('detect:closeRouteContracts', state)
    if (mode === 'measure') { state.rollback(frame); titleBandRepairs = 0; observeRouteStage('detect:rollback', state) }
    else state.commit(frame)
  }
  return titleBandRepairs
}
