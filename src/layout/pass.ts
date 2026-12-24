export { MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES, withinLayoutPreferenceBudget } from './route-geometry.ts'
import { DeferredDependencyError } from './certification-error.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import { freezeRoutes } from './route-values.ts'
import { observeFallback } from '../performance-observations.ts'
import type { PositionedEdge } from '../types.ts'

// The LayoutPass abstraction — see docs/design/system/route-contracts.md.
//
// Generic over the concrete context so this module has NO dependency on the
// layout engine (and therefore cannot create an import cycle). The concrete
// `LayoutPassContext` and the `LAYOUT_PIPELINE` manifest live in
// `src/layout-engine.ts`, where the per-pass functions are in scope.
//
// Each pass mutates the shared context in place. Ordering, declared metric
// budgets and post-freeze geometry contracts apply to every production run.

export type PassEffect = 'extract' | 'positions' | 'dimensions' | 'edges' | 'translate'
export type RubricMetric = 'hard' | 'crossings' | 'bends' | 'straight' | 'portRate' | 'symErr' | 'parallelOverlaps' | 'endpointApproaches' | 'opposingOverlaps'

/** Per-metric acceptance direction and allowance. */
export type MetricBudget = 'improve-only' | { worsenBy: number; whenImproves?: RubricMetric | readonly RubricMetric[]; perImprovement?: true }

export type PassMetrics = Partial<Record<RubricMetric, number>>

/** A broken pass contract must escape candidate fallback unchanged. */
export class LayoutPassContractError extends Error {
  readonly pass: string
  readonly contract: 'ordering' | 'freeze' | 'effects' | 'certificate' | 'measurement' | 'metric-budget'
  readonly code: string = 'LAYOUT_PASS_CONTRACT_VIOLATION'
  constructor(pass: string, contract: 'ordering' | 'freeze' | 'effects' | 'certificate' | 'measurement' | 'metric-budget', message: string) {
    super(message)
    this.pass = pass
    this.contract = contract
    this.name = 'LayoutPassContractError'
  }
}

/** A pass exceeded its declared allowance on the geometry it actually produced.
 * The render keeps the geometry the pass started from (`observePassRollback`);
 * only a cosmetic proposal whose own rollback fails its budget lets it out. */
export class LayoutMetricBudgetError extends LayoutPassContractError {
  readonly metric: RubricMetric
  readonly before: number
  readonly after: number
  readonly allowance: number
  readonly code = 'LAYOUT_METRIC_BUDGET_EXCEEDED'
  constructor(
    pass: string,
    metric: RubricMetric,
    before: number,
    after: number,
    allowance: number,
  ) {
    super(pass, 'metric-budget', `Layout pass '${pass}' worsened ${metric} from ${before} to ${after} (allowance ${allowance})`)
    this.metric = metric
    this.before = before
    this.after = after
    this.allowance = allowance
    this.name = 'LayoutMetricBudgetError'
  }
}

/** A pass that worsens its own metric gives up its writes and the render goes
 * on, in tests as in the product. Both pipelines report it here, as a
 * `fallback` observation owned by `layout-pass`, so a test can require none. */
export function observePassRollback(failure: LayoutMetricBudgetError): void {
  observeFallback('layout-pass', `${failure.pass}:${failure.metric}`)
}

/** The geometry `runPipeline` observes to enforce the freeze invariant. */
export interface PassContextBase {
  frozen: boolean
  nodes: ReadonlyArray<PassBox>
  groups?: ReadonlyArray<PassGroup>
  edges?: ReadonlyArray<{
    points?: ReadonlyArray<{ x: number; y: number }>
    labelPosition?: { x: number; y: number }
    routeCertificate?: unknown
  }>
}

interface PassBox { id?: string; x: number; y: number; width: number; height: number }
interface PassGroup extends PassBox { children?: ReadonlyArray<PassGroup> }

export interface LayoutPass<C extends PassContextBase> {
  /** Stable id for ordering, diagnostics and pass observations. */
  id: string
  doc: string
  /** Partial-order deps (ids that must run earlier). */
  after: string[]
  /** Mutation classes. Frozen boxes and routes are checked independently. */
  mutates: PassEffect[]
  /** Per-metric acceptance budgets, enforced in production: a pass that exceeds
   * one is undone. */
  mayChangeMetrics?: Partial<Record<RubricMetric, MetricBudget>>
  /** After this pass, node geometry is frozen (the route-contract pass). */
  freezesNodes?: boolean
  /** When present and false, the pass is skipped (e.g. bundling without mergeEdges). */
  enabled?: (ctx: C) => boolean
  /** A cosmetic pass that restores only what it moved, by its own returned
   * rollback, and must also leave the hard metrics as they were. */
  proposal?: true
  /** A cosmetic proposal may return a geometry-only rollback. Required passes
   * return void; ordering, measurement and freeze failures always escape. */
  run: (ctx: C) => void | (() => void)
}

export interface RunOptions<C extends PassContextBase> {
  /** Measure only requested declared budgets on actual before/after geometry. */
  measureMetrics?: (ctx: C, metrics: readonly RubricMetric[]) => PassMetrics
  /** Capture the geometry a budgeted pass may write; the returned function puts
   * it back. */
  checkpoint?: (ctx: C) => () => void
  /** Debug/CI only: called after each pass that actually ran (e.g. to measure the ratchet). */
  onAfterPass?: (pass: LayoutPass<C>, ctx: C) => void
}

/** Internal, synchronous diagnostic scope. Contexts are borrowed only for the
 * callback: an observer retaining geometry must copy it before returning.
 * No snapshots or clock reads occur when no observer is installed. */
export type LayoutPassObserver = (pass: string, context: PassContextBase) => void
let passObserver: LayoutPassObserver | undefined

export function withLayoutPassObserver<T>(observe: LayoutPassObserver, run: () => T): T {
  const previous = passObserver
  passObserver = observe
  try {
    const result = run()
    if (result !== null && typeof result === 'object' && 'then' in result && typeof result.then === 'function') {
      void Promise.resolve(result).catch(() => {})
      throw new TypeError('Layout pass observation scopes must be synchronous')
    }
    return result
  } finally { passObserver = previous }
}

function observePass(pass: string, context: PassContextBase): void {
  const observe = passObserver
  if (!observe) return
  passObserver = undefined
  try { observe(pass, context) } finally { passObserver = observe }
}

const frozenBoxes = (ctx: PassContextBase): PassBox[] => {
  const boxes = [...ctx.nodes]
  const visit = (groups: ReadonlyArray<PassGroup>): void => {
    for (const group of groups) { boxes.push(group); visit(group.children ?? []) }
  }
  visit(ctx.groups ?? [])
  return boxes
}

/** Snapshot box geometry a pass has not declared it may change; the returned
 * check throws when the pass changed it anyway. */
function undeclaredBoxEffects(ctx: PassContextBase, mutates: readonly PassEffect[]): ((pass: string) => void) | undefined {
  const moves = mutates.includes('positions') || mutates.includes('translate') || mutates.includes('extract')
  const resizes = mutates.includes('dimensions') || mutates.includes('extract')
  if (moves && resizes) return undefined
  const before = frozenBoxes(ctx).map(({ id, x, y, width, height }) => ({ id, x, y, width, height }))
  return pass => {
    const after = frozenBoxes(ctx)
    const changed = after.length !== before.length || after.some((box, i) => {
      const old = before[i]!
      return box.id !== old.id || (!moves && (box.x !== old.x || box.y !== old.y)) || (!resizes && (box.width !== old.width || box.height !== old.height))
    })
    if (changed) throw new LayoutPassContractError(pass, 'effects', `LayoutPass effects: '${pass}' changed node or group geometry outside its declared effects [${mutates.join(', ')}]`)
  }
}

/**
 * Run `passes` over `ctx` in array order and enforce its geometry contracts.
 */
export function runPipeline<C extends PassContextBase>(ctx: C, passes: ReadonlyArray<LayoutPass<C>>, opts: RunOptions<C> = {}): void {
  if (passObserver) observePass('initial', ctx)
  const ran = new Set<string>()
  let frozen = ctx.frozen
  // Routes that undoing the certifying pass left without a certificate. Only
  // these have none to go stale when a later pass rewrites them.
  const uncertified = new Set<object>()
  // Under assertions, routes are values between passes: an in-place edit of a
  // published points array or caption position throws where it happens.
  const valueAssertions = sceneAssertionsEnabled()
  if (valueAssertions) freezeRoutes(ctx.edges as readonly PositionedEdge[] | undefined)
  for (const pass of passes) {
    if (pass.enabled && !pass.enabled(ctx)) {
      ran.add(pass.id)
      continue
    }

    for (const dep of pass.after) {
      if (!ran.has(dep)) {
        throw new LayoutPassContractError(pass.id, 'ordering', `LayoutPass ordering: '${pass.id}' must run after '${dep}', which has not run`)
      }
    }

    const budgets = Object.entries(pass.mayChangeMetrics ?? {}) as Array<[RubricMetric, MetricBudget]>
    const conditions = (budget: MetricBudget): readonly RubricMetric[] => budget === 'improve-only' || !budget.whenImproves ? [] : typeof budget.whenImproves === 'string' ? [budget.whenImproves] : budget.whenImproves
    // Capture entries in their original order, but avoid per-budget temporary
    // arrays and Sets. Keep requests local: custom measurement may mutate them,
    // and the captured budget objects remain live during run/check/rollback.
    const measured: RubricMetric[] = []
    for (const [metric, budget] of budgets) {
      if (!measured.includes(metric)) measured.push(metric)
      for (const condition of conditions(budget)) {
        if (!measured.includes(condition)) measured.push(condition)
      }
    }
    const restorationMetrics = pass.proposal ? measured.includes('hard') ? [...measured] : [...measured, 'hard' as const] : measured
    if ((budgets.length || pass.proposal) && !opts.measureMetrics) throw new LayoutPassContractError(pass.id, 'measurement', `Layout pass '${pass.id}' declares metric budgets but no geometry measurement was supplied`)
    if (budgets.length && !pass.proposal && !opts.checkpoint) throw new LayoutPassContractError(pass.id, 'measurement', `Layout pass '${pass.id}' declares metric budgets but no geometry checkpoint was supplied`)
    const measure = (requested = measured): PassMetrics => {
      try { return opts.measureMetrics!(ctx, requested) }
      catch (error) {
        // An async entry's suspended provider is not a broken measurement.
        if (error instanceof LayoutPassContractError || error instanceof DeferredDependencyError) throw error
        throw new LayoutPassContractError(pass.id, 'measurement', `Layout pass '${pass.id}' could not measure its declared geometry: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const metricsBefore = budgets.length || pass.proposal ? measure(restorationMetrics) : undefined

    // Inspect actual geometry even when a pass advertises only edge effects.
    // Coordinate snapshots are linear in the already-admitted artifact size.
    const before = frozen ? frozenBoxes(ctx).map(({ id, x, y, width, height }) => ({ id, x, y, width, height })) : undefined
    const beforeEdges = frozen ? (ctx.edges ?? []).map(edge => ({
      points: edge.points?.map(point => ({ ...point })),
      labelPosition: edge.labelPosition ? { ...edge.labelPosition } : undefined,
      certificate: edge.routeCertificate,
    })) : undefined

    const checkMetrics = (restored = false): LayoutMetricBudgetError | undefined => {
      let metricFailure: LayoutMetricBudgetError | undefined
      if (metricsBefore) {
        const metricsAfter = measure(restored ? restorationMetrics : measured)
        const change = (metric: RubricMetric): number => {
          const before = metricsBefore[metric],
            after = metricsAfter[metric]
          if (before === undefined || after === undefined || !Number.isFinite(before) || !Number.isFinite(after)) {
            throw new LayoutPassContractError(pass.id, 'measurement', `Layout pass '${pass.id}' has no finite measurement for ${metric}`)
          }
          return (metric === 'straight' || metric === 'portRate' ? -1 : 1) * (after - before)
        }
        // Intermediate node moves may leave routes for a later repair pass. A
        // rejected proposal must restore the original hard state as well.
        const checkedBudgets: Array<[RubricMetric, MetricBudget]> = restored && pass.proposal ? [...budgets, ['hard', 'improve-only']] : budgets
        for (const [metric, budget] of checkedBudgets) {
          const improvement = Math.max(0, ...conditions(budget).map(metric => -change(metric)))
          const allowance = budget === 'improve-only' || (budget.whenImproves && improvement <= 1e-6) ? 0
            : budget.worsenBy * (budget.perImprovement ? Math.floor(improvement + 1e-6) : 1)
          if (change(metric) > allowance + 1e-6) {
            const failure = new LayoutMetricBudgetError(pass.id, metric, metricsBefore[metric]!, metricsAfter[metric]!, allowance)
            if (metric === 'hard' && pass.proposal) throw failure
            metricFailure ??= failure
          }
        }
      }
      return metricFailure
    }
    const checkFrozenGeometry = (): void => {
      if (before) {
        const after = frozenBoxes(ctx)
        const translate = pass.mutates.includes('translate')
        const dx = translate && before[0] && after[0] ? after[0].x - before[0].x : 0
        const dy = translate && before[0] && after[0] ? after[0].y - before[0].y : 0
        const shifted = (a: { x: number; y: number }, b: { x: number; y: number }): boolean =>
          translate ? Math.abs(b.x - a.x - dx) <= 1e-6 && Math.abs(b.y - a.y - dy) <= 1e-6 : a.x === b.x && a.y === b.y
        if (after.length !== before.length || !ctx.frozen) throw new LayoutPassContractError(pass.id, 'freeze', `LayoutPass freeze: '${pass.id}' changed frozen geometry membership or state`)
        for (let i = 0; i < before.length; i++) {
          const a = before[i]!, b = after[i]!
          if (a.id !== b.id || a.width !== b.width || a.height !== b.height || !shifted(a, b)) {
            throw new LayoutPassContractError(pass.id, 'freeze', `LayoutPass freeze: '${pass.id}' moved frozen geometry without a uniform translation`)
          }
        }
        if (beforeEdges) {
          if ((ctx.edges?.length ?? 0) !== beforeEdges.length) throw new LayoutPassContractError(pass.id, 'freeze', `LayoutPass freeze: '${pass.id}' changed frozen edge membership`)
          for (let i = 0; i < beforeEdges.length; i++) {
            const prior = beforeEdges[i]!, edge = ctx.edges![i]!
            const unchanged = prior.points?.length === edge.points?.length && (prior.points ?? []).every((point, index) => edge.points?.[index] && shifted(point, edge.points[index]!))
            if (translate) {
              if (!unchanged || Boolean(prior.labelPosition) !== Boolean(edge.labelPosition) || (prior.labelPosition && !shifted(prior.labelPosition, edge.labelPosition!))) {
                throw new LayoutPassContractError(pass.id, 'freeze', `LayoutPass freeze: '${pass.id}' did not translate all frozen routes and labels uniformly`)
              }
            } else if (!unchanged && (!pass.mutates.includes('edges') || !(prior.certificate === undefined && uncertified.has(edge)) && (edge.routeCertificate === undefined || edge.routeCertificate === prior.certificate))) {
              throw new LayoutPassContractError(pass.id, 'certificate', `LayoutPass certificate: '${pass.id}' rewrote edge geometry after the route-contract freeze without re-issuing routeCertificate`)
            }
          }
        }
      }
    }

    // Under assertions, node and group boxes move only in passes that declare
    // it. A box's geometry is plain numbers on an object the passes share by
    // identity, so this declared-effect check is what stands for the frozen
    // values routes get (after the route-contract freeze, the check above).
    const undeclared = valueAssertions && !frozen ? undeclaredBoxEffects(ctx, pass.mutates) : undefined
    const restore = budgets.length && !pass.proposal ? opts.checkpoint!(ctx) : undefined
    const rollback = pass.run(ctx)
    if (rollback && !pass.proposal) throw new LayoutPassContractError(pass.id, 'metric-budget', `Layout pass '${pass.id}' returned a rollback without declaring a cosmetic proposal`)
    const metricFailure = checkMetrics()
    checkFrozenGeometry()
    if (metricFailure && restore) {
      restore()
      if (pass.freezesNodes) for (const edge of ctx.edges ?? []) if (edge.routeCertificate === undefined) uncertified.add(edge)
      observePassRollback(metricFailure)
    } else if (metricFailure) {
      if (!rollback) throw metricFailure
      rollback()
      const restoredFailure = checkMetrics(true)
      if (restoredFailure) throw restoredFailure
      checkFrozenGeometry()
    }

    undeclared?.(pass.id)
    if (pass.freezesNodes) ctx.frozen = true
    frozen ||= ctx.frozen
    ran.add(pass.id)
    if (valueAssertions) freezeRoutes(ctx.edges as readonly PositionedEdge[] | undefined)
    opts.onAfterPass?.(pass, ctx)
    if (passObserver) observePass(pass.id, ctx)
  }
}

