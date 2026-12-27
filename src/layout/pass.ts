export { MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES, withinLayoutPreferenceBudget } from './route-geometry.ts'
import { observeFallback } from '../performance-observations.ts'

// Pass contracts — see docs/design/system/route-contracts.md. Basalt's route
// stages (src/basalt/graph/route/pipeline.ts) declare their metric budgets
// with these types and raise these errors.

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
 * on, in tests as in the product. Basalt's route stages report it here, as a
 * `fallback` observation owned by `layout-pass`, so a test can require none. */
export function observePassRollback(failure: LayoutMetricBudgetError): void {
  observeFallback('layout-pass', `${failure.pass}:${failure.metric}`)
}
