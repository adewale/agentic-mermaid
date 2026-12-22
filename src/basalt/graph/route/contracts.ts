import { LayoutMetricBudgetError, LayoutPassContractError, type MetricBudget, type PassMetrics, type RubricMetric } from '../../../layout/pass.ts'
import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import { measureRouteContractMetrics } from './contract-metrics.ts'
import { applyRouteContractGeometry, containerRouteGeometry, routeContractIncidence, ROUTE_CONTRACT_METRIC_BUDGETS } from '../../../route-contracts.ts'
import { seatCaptionGeometry } from '../../../layout/label-seat.ts'
import { allocateGeometryRoutePorts, invalidEndpointApproaches, isStraightenable } from '../../../layout/route-geometry.ts'
import { feedbackDetourKind } from '../../../layout/route-feedback.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { createRouteProducerLanes } from './contract-lanes.ts'
import { createRouteFeedbackProducer } from './feedback.ts'
import { readRouteLaneInputs, readRouteProducerAccess, type RouteStorage } from './model.ts'
import { createRouteSelfLoopRouter } from './self-loops.ts'
import type { ArrivalProposal } from '../../../layout/passes/arrival-slots.ts'

export interface RouteContractOptions { preserveSelfLoops?: boolean; preserveLabels?: boolean; preserveStraightRoutes?: boolean }

/** Source12/13 settle a fresh unregistered points-only copy with the actual
 * raw producer. The enclosing required stage14 allowance is not part of this
 * private trial. Only its requested scalar/decision outcome escapes. */
export function settleRouteContractTrial<Result>(state: RouteStorage, proposal: ArrivalProposal<number> | undefined, readOutcome: () => Result): Result {
  const producer = readRouteProducerAccess(state)
  return producer.withPointCopy(() => {
    applyDirectRouteContracts(state)
    return readOutcome()
  }, proposal === undefined ? undefined : () => {
    for (const [at, value] of proposal) { producer.setRoute(at, value.points); producer.setLabel(at, value.labelPosition) }
  })
}

/** The actual source14 authored, fixed-point and final-claim producer. The
 * enclosing pipeline's metric allowance is separate, just as in the source;
 * source12/13 private settling also invokes this producer without that gate. */
export function applyDirectRouteContracts(state: RouteStorage, options?: RouteContractOptions) {
  const input = readRouteLaneInputs(state), producer = readRouteProducerAccess(state), lanes = createRouteProducerLanes(state, options)
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), count = nodes.length
  const incidence = routeContractIncidence<number, number>({ nodes, edges, id: lanes.read.id, edge: lanes.edge })
  const terminals = assignTerminalRoster<number>(edges, lanes.edge), feedback = createRouteFeedbackProducer(state, lanes, producer)
  const groups = new Map<string, number>()
  const flatten = (at: number): void => { groups.set(input.groups[at]!.id, count + at); for (const child of input.groups[at]!.children) flatten(child) }
  for (const root of input.groupRoots) flatten(root)
  const endpoint = (id: string): number | undefined => {
    const group = groups.get(id)
    if (group !== undefined) return group
    const node = incidence.nodeMap.get(id)
    return node !== undefined && isStraightenable(lanes.shape(node)) ? node : undefined
  }
  const caption = { ...lanes.read, nodes, edges, edge: lanes.edge, points: lanes.points, label: lanes.label, ownsInputs: input.ownsInputs, setLabel: producer.setLabel }
  input.verify()
  try {
    return applyRouteContractGeometry<number, number, ReturnType<typeof lanes.unlabelled>>({ edges, laneNodes: nodes,
      axis: lanes.axis, classes: input.producerClasses, style: input.style, sideUse: lanes.sideUse, terminals,
      id: lanes.read.id, shape: lanes.shape, edge: lanes.edge, points: lanes.points, label: lanes.label,
      sourceOf: incidence.sourceOf, targetOf: incidence.targetOf, someIncoming: incidence.someIncoming,
      captureOriginal(at) {
        // Only these authored routes are consumed by the actual late-loop
        // restoration decision. Retain their real source array references;
        // every other route remains solely in its live slab range.
        const edge = lanes.edge(at), routeClass = input.producerClasses[edge.edgeIndex ?? -1] ?? 'primary-forward'
        return edge.source !== edge.target && edge.style !== 'invisible' && !input.isBundled(at) && (routeClass === 'primary-forward' || routeClass === 'feedback') ? lanes.points(at) : undefined
      },
      isBundled: input.isBundled, hasConstructed: input.hasConstructed,
      bundleBefore: producer.bundleBeforeRewrite, retainBundle: producer.retainBundleAfterRewrite,
      unlabelled: lanes.unlabelled, blocked: lanes.blocked, straighten: lanes.straighten,
      marker: lanes.markerBlocker, throughNode: lanes.throughNode, addsCrossings: lanes.addsCrossings, crossings: lanes.crossings,
      findSlot: lanes.findLabelSlot, labelSlots: lanes.labelSlots,
      caption: (at, preferred) => seatCaptionGeometry(caption, at, input.style, preferred),
      spreadConstraint: lanes.spreadConstraint, tightenFeedback: feedback.tighten, shortenFeedback: feedback.shorten,
      feedbackKind: (at, routeClass, source, target, axis) => feedbackDetourKind({ points: lanes.points(at) }, routeClass, source === undefined ? undefined : lanes.shape(source), target === undefined ? undefined : lanes.shape(target), axis),
      invalid: (at, source, target, points) => invalidEndpointApproaches({ points: points ?? lanes.points(at) }, source === undefined ? undefined : lanes.shape(source), target === undefined ? undefined : lanes.shape(target)),
      container(at) {
        const edge = lanes.edge(at), source = endpoint(edge.source), target = endpoint(edge.target)
        return source === undefined || target === undefined ? null : containerRouteGeometry(lanes.points(at), source, target, lanes.shape)
      },
      allocatePorts: () => allocateGeometryRoutePorts({ nodes, edges, id: lanes.read.id, shape: lanes.shape, edge: lanes.edge, points: lanes.points }, input.direction, input.producerClasses),
      createLoops: (blockers, reserved) => createRouteSelfLoopRouter(state, reserved, blockers),
      beginRecovery() { const frame = producer.checkpoint(); return { commit: () => producer.commit(frame), rollback: () => producer.rollback(frame) } },
      setPoints: producer.setRoute, setLabel: producer.setLabel, setClaim: producer.setRouteCertificate,
    }, options)
  } finally { input.verify() }
}

/** The required stage14 gate consumes the actual preceding stage10 outcome.
 * Private source12/13 settlement deliberately calls the producer above alone. */
export function runRouteContractStage(state: RouteStorage, parallel: ReturnType<typeof import('./parallel.ts').routeParallelLanes>) {
  const measure = () => {
    try { return measureRouteContractMetrics(state) }
    catch (error) {
      if (error instanceof LayoutPassContractError || error instanceof DeferredDependencyError) throw error
      throw new LayoutPassContractError('applyRouteContracts', 'measurement', `Layout pass 'applyRouteContracts' could not measure its declared geometry: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const before = measure(), certificates = applyDirectRouteContracts(state, parallel.tracksSeated ? { preserveStraightRoutes: true } : undefined), after = measure()
  const beforeReadings: PassMetrics = before, afterReadings: PassMetrics = after
  const change = (metric: RubricMetric): number => {
    const first = beforeReadings[metric], last = afterReadings[metric]
    if (first === undefined || last === undefined || !Number.isFinite(first) || !Number.isFinite(last)) throw new LayoutPassContractError('applyRouteContracts', 'measurement', `Layout pass 'applyRouteContracts' has no finite measurement for ${metric}`)
    return (metric === 'straight' || metric === 'portRate' ? -1 : 1) * (last - first)
  }
  let failure: LayoutMetricBudgetError | undefined
  for (const [metric, budget] of Object.entries(ROUTE_CONTRACT_METRIC_BUDGETS) as Array<[RubricMetric, MetricBudget]>) {
    const conditions: readonly RubricMetric[] = budget === 'improve-only' || !budget.whenImproves ? [] : typeof budget.whenImproves === 'string' ? [budget.whenImproves] : budget.whenImproves
    const improvement = Math.max(0, ...conditions.map(metric => -change(metric)))
    const allowance = budget === 'improve-only' || budget.whenImproves && improvement <= 1e-6 ? 0 : budget.worsenBy * (budget.perImprovement ? Math.floor(improvement + 1e-6) : 1)
    if (change(metric) > allowance + 1e-6) failure ??= new LayoutMetricBudgetError('applyRouteContracts', metric, beforeReadings[metric]!, afterReadings[metric]!, allowance)
  }
  if (failure) throw failure
  return { before, after, certificates }
}
