import { exchangeArrivalGeometry, seatSourceLaneGeometry, settledArrivalReadings, slideTerminalGeometry, type ArrivalGeometryAccess, type ArrivalProposal, type TerminalGeometry } from '../../../layout/passes/arrival-slots.ts'
import { routeClearOfGeometryNodes } from '../../../layout/passes/shared.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers, indistinctGeometryPairs, ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { axisFor } from '../../../layout/route-geometry.ts'
import { assignTerminalRoster, ARRIVAL_SLOT_PITCH } from '../../../layout/terminal-assignment.ts'
import { laneSearchGeometry, proveLaneGeometry } from '../../../layout/route-lanes.ts'
import { measureLabelGeometryConflicts } from '../../../layout/label-conflicts.ts'
import { countPolylineCrossings } from '../../../shared/edge-crossings.ts'
import type { Point } from '../../../types.ts'
import { createRouteBaseLanes } from './contract-lanes.ts'
import { settleRouteContractTrial } from './contracts.ts'
import { measureRouteArrivalMetrics } from './contract-metrics.ts'
import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import { LayoutMetricBudgetError, LayoutPassContractError } from '../../../layout/pass.ts'
import { type RouteStorage } from './model.ts'

/** Only source-required point/caption proposals are retained. Metadata lives
 * in the lane factory's genuine source-copy subjects; all unchanged geometry
 * continues to read the current slab. */
function arrivalAccess(state: RouteStorage, sourceLanes: boolean): ArrivalGeometryAccess<number, number> {
  const input = (state).lanes, producer = (state), lanes = createRouteBaseLanes(state)
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at)
  type ProposalGeometry = TerminalGeometry & { record: ReturnType<typeof lanes.copy> }
  const views = new WeakMap<ArrivalProposal<number>, { entries: Array<[number, TerminalGeometry]>; read: ReturnType<typeof makeView> }>()
  const makeView = (proposal?: ArrivalProposal<number>) => {
    // Like edges.slice() in the source, this roster is real and unregistered.
    const roster = proposal === undefined ? undefined : edges.slice()
    const geometry = (at: number) => proposal?.get(at)
    const data = (at: number) => {
      const value = geometry(at)
      if (!value) return lanes.edge(at)
      const record = (value as ProposalGeometry).record
      return lanes.read.edge(record)
    }
    const points = (at: number): readonly Point[] => geometry(at)?.points ?? lanes.points(at)
    const label = (at: number) => { const value = geometry(at); return value ? value.labelPosition : lanes.label(at) }
    const terminals = assignTerminalRoster<number>(edges, data)
    return { ...lanes.read, nodes, edges, edge: data, points, label,
      // The original private lane context traverses its staged roster. A
      // live-footprint index cannot omit a route whose proposal moved it.
      lanePeers: undefined, routePeers: undefined, reuseBlockers: undefined, terminals: () => terminals,
      ownsInputs: () => roster === undefined ? input.ownsInputs() : ownsLayoutRouteInputs(roster, input.style),
    }
  }
  const view = (proposal?: ArrivalProposal<number>) => {
    if (proposal === undefined) return makeView()
    const entries = [...proposal], before = views.get(proposal)
    if (before && before.entries.length === entries.length && before.entries.every(([at, value], index) => at === entries[index]![0] && value === entries[index]![1])) return before.read
    const read = makeView(proposal); views.set(proposal, { entries, read }); return read
  }
  const memoizedPaths = (read: ReturnType<typeof makeView>) => {
    // The source narrow phases repeatedly borrow each unchanged point array.
    // Memoize slab reads only for one write-free query, then discard them.
    const paths = new Map<number, readonly Point[]>()
    return { ...read, points(at: number): readonly Point[] { let value = paths.get(at); if (!value) { value = read.points(at); paths.set(at, value) }; return value } }
  }
  const copy = (at: number, geometry: TerminalGeometry, subject = lanes.copy(at, { points: geometry.points, labelPosition: geometry.labelPosition })) => ({ ...geometry, record: subject })
  const crossings = (proposal?: ArrivalProposal<number>, involved?: ReadonlySet<number>) => {
    const read = view(proposal)
    return countPolylineCrossings(edges.map(at => ({ points: read.points(at), visible: read.edge(at).style !== 'invisible' })), involved)
  }
  const targets = new Set(nodes.map(lanes.read.id))
  if (!sourceLanes) for (const group of input.groups) targets.add(group.id)
  return { nodes, edges, axis: sourceLanes ? lanes.axis : undefined, targets: sourceLanes ? new Set() : targets,
    id: lanes.read.id, shape: lanes.shape, edge: lanes.edge, points: lanes.points, label: lanes.label, bundled: input.isBundled,
    exchangeCopy(at, points) {
      // Source13 spreads before its later live caption read. Keep that
      // metadata snapshot and the copied record's current caption together.
      const subject = lanes.copy(at, { points })
      return copy(at, { points, labelPosition: lanes.read.label(subject) }, subject)
    },
    slide(at, target, along, offset) {
      const subject = lanes.copy(at, {}), data = lanes.read.edge(subject)
      const moved = slideTerminalGeometry(lanes.read.points(subject), { labelPosition: lanes.read.label(subject), labelBlock: data.labelBlock }, lanes.shape(target), along, offset, 'end')
      return moved ? copy(at, moved, subject) : undefined
    },
    straight(at, source, target, lane, axis, proposal) {
      const read = memoizedPaths(view(proposal)), search = laneSearchGeometry<number, number, number>(read, at, source, target, axis, lane)
      if (!search || search.emptyRelaxed) return undefined
      const proven = proveLaneGeometry<number, number, number>(read, at, source, target, lane, axis, search)
      if ('blockers' in proven) return undefined
      const subject = lanes.copy(at, {}), data = lanes.read.edge(subject)
      return copy(at, { points: [proven.start, proven.end], labelPosition: data.label ? proven.slot ?? undefined : lanes.read.label(subject) }, subject)
    },
    clearNodes(at, points) { const data = lanes.edge(at); return routeClearOfGeometryNodes(points, { nodes, id: lanes.read.id, box: lanes.shape }, new Set([data.source, data.target])) },
    markerBlocked(proposal, involved) {
      const read = view(proposal), terminals = assignTerminalRoster<number>(edges, read.edge)
      const peers = geometryMarkerPeers<number>(edges, at => ({ ...read.edge(at), points: read.points(at) }), input.style, read.ownsInputs, terminals)
      return [...involved].some(at => !!geometryCandidateMarkerBlocker(at, { ...lanes.edge(at), points: lanes.points(at) }, read.points(at), peers, input.style, at))
    },
    crossings,
    misleading(proposal) { const read = memoizedPaths(view(proposal)); return indistinctGeometryPairs(edges, read.edge, read.points, assignTerminalRoster<number>(edges, read.edge)).length },
    labelConflicts(proposal, involved) { return measureLabelGeometryConflicts(view(proposal), input.style, involved).total > measureLabelGeometryConflicts(view(), input.style, involved).total },
    settledReadings: proposal => settleRouteContractTrial(state, proposal, () => settledArrivalReadings(edges, lanes.edge, lanes.points)),
    settledCrossings: (proposal, involved) => settleRouteContractTrial(state, proposal, () => crossings(undefined, involved)),
    publish(at, geometry, retain) {
      const witness = retain ? producer.bundleBeforeRewrite(at) : undefined
      producer.setRoute(at, geometry.points); producer.setLabel(at, geometry.labelPosition)
      if (retain) producer.retainBundleAfterRewrite(at, witness)
    },
  }
}

/** Actual source12 controller, including its required private source14 trials. */
export function seatRouteSourceLanes(state: RouteStorage) {
  return runArrivalStage(state, true)
}

/** Actual source13 controller; successful publication deliberately does not
 * renew bundle construction, exactly as the source exchange does. */
export function exchangeRouteArrivals(state: RouteStorage) {
  return runArrivalStage(state, false)
}

/** The source-lane producer can only start at a forward four-point
 * route with a private jog shorter than the pitch. Simplification only
 * removes points, and removes a final point only for identical coordinates.
 * If no first candidate exists, no earlier write can create a later one. */
function maySeatSourceLane(state: RouteStorage): boolean {
  const { main, cross, sign } = axisFor(state.lanes.direction)
  for (const { data, path } of state.lanes.edges) {
    if (data.style === 'invisible' || data.source === data.target || data.curve) continue
    const points = state.lanes.pathPoints(path)
    if (points.length < 4) continue
    const start = points[0]!, end = points[points.length - 1]!
    const jog = Math.abs(start[cross] - end[cross])
    if (jog < 0.5 || jog >= ARRIVAL_SLOT_PITCH || (end[main] - start[main]) * sign <= 0) continue
    return true
  }
  return false
}

function runArrivalStage(state: RouteStorage, sourceLanes: boolean) {
  const input = (state).lanes, pass = sourceLanes ? 'seatArrivalsOnSourceLanes' : 'exchangeCrossedArrivals'
  const measure = () => {
    try {
      const metrics = measureRouteArrivalMetrics(state, sourceLanes)
      for (const metric of sourceLanes ? ['bends', 'crossings'] as const : ['crossings'] as const) if (metrics[metric] === undefined || !Number.isFinite(metrics[metric])) throw new LayoutPassContractError(pass, 'measurement', `Layout pass '${pass}' has no finite measurement for ${metric}`)
      return metrics
    }
    catch (error) {
      if (error instanceof LayoutPassContractError || error instanceof DeferredDependencyError) throw error
      throw new LayoutPassContractError(pass, 'measurement', `Layout pass '${pass}' could not measure its declared geometry: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const before = measure()
  // An exchange must strictly reduce the crossings involving its two
  // routes. With no crossings in the live graph that is impossible.
  if (state.ownsLayoutInputs() && (sourceLanes ? !maySeatSourceLane(state) : before.crossings === 0)) return { before, after: { ...before } }
  {
    if (sourceLanes) seatSourceLaneGeometry<number, number>(arrivalAccess(state, true))
    else exchangeArrivalGeometry<number, number>(arrivalAccess(state, false))
  }
  const after = measure()
  let failure: LayoutMetricBudgetError | undefined
  for (const metric of sourceLanes ? ['bends', 'crossings'] as const : ['crossings'] as const) {
    const first = before[metric], last = after[metric]
    if (first === undefined || last === undefined || !Number.isFinite(first) || !Number.isFinite(last)) throw new LayoutPassContractError(pass, 'measurement', `Layout pass '${pass}' has no finite measurement for ${metric}`)
    if (last - first > 1e-6) failure ??= new LayoutMetricBudgetError(pass, metric, first, last, 0)
  }
  if (failure) throw failure
  return { before, after }
}
