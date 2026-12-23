// One process-wide cache of finished graphical outputs. An entry is plain
// data: the secured SVG and what a receipt reports about the render that
// wrote it. A later request with the same key, on the same pipeline, is
// answered from it without laying out, drawing or certifying again.
//
// Nothing else is cached across requests: layout JSON, verify and terminal
// output lay out afresh, and they share no geometry with graphical renders.

import { WeightedLru } from './experimental/weighted-lru.ts'
import { performanceExperimentEnabled } from './experimental-performance.ts'
import type { GraphLayoutDecision } from './layout/backend.ts'
import type { LayoutOptimizationEvidence } from './layout/optimization-budget.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'
import { observeCache } from './performance-observations.ts'
import { resolvedRequestKey } from './positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from './render-contract.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { isBuiltInBackend } from './scene/backend.ts'
import { directDrawingOf } from './scene/drawing.ts'
import type { PaintLayoutCertification } from './scene/paint-certification.ts'

/** A finished graphical render: its secured SVG and the evidence its receipt
 * reports. Everything reachable from it is frozen, so one entry answers any
 * number of callers and none of them can change what the next one receives. */
export interface GraphicalOutput {
  readonly svg: string
  readonly securityDiagnostics: readonly OutputSecurityDiagnostic[]
  readonly layoutCertification?: PaintLayoutCertification
  readonly layoutDecisions: readonly GraphLayoutDecision[]
  readonly layoutOptimization?: LayoutOptimizationEvidence
}

const MAX_ENTRIES = 256
const MAX_WEIGHT = 32 * 1024 * 1024
const outputs = new WeightedLru<string, GraphicalOutput>(MAX_ENTRIES, MAX_WEIGHT)

// Small numbers for the objects a key must tell apart by identity: the
// pipeline's staged producers, the family descriptor, its drawing producer
// and the paint backend.
const identities = new WeakMap<object, number>()
let nextIdentity = 1
function identityOf(value: object | null | undefined): number {
  if (!value) return 0
  let id = identities.get(value)
  if (id === undefined) identities.set(value, id = nextIdentity++)
  return id
}

/** The cache key of a graphical request on a pipeline (the staged producers
 * that will serve it and the graph-kit switch), or undefined when the request renders uncached: an
 * extension family or host backend, whose hooks this package cannot vouch
 * are pure, and requests whose inputs a key cannot hold. */
export function graphicalOutputKey(request: ResolvedRenderRequest, pipeline: readonly (object | boolean | undefined)[]): string | undefined {
  if (!performanceExperimentEnabled('output-cache')) return bypass('disabled')
  const plan = resolvedRenderExecutionPlanOf(request)
  if (plan.family.id.startsWith('family:')) return bypass('external-family')
  if (plan.backend && !isBuiltInBackend(plan.backend.backend)) return bypass('host-backend')
  const resolved = resolvedRequestKey(request)
  if ('bypass' in resolved) return bypass(resolved.bypass)
  const parts = [...pipeline.map(part => typeof part === 'boolean' ? Number(part) : identityOf(part)), identityOf(plan.family), identityOf(directDrawingOf(plan.family.lowerScene)),
    identityOf(plan.backend?.backend), request.output, sceneAssertionsEnabled(request) ? 1 : 0]
  return `${parts.join('|')}|${resolved.key}`
}

function bypass(reason: string): undefined {
  observeCache('graphical-output', 'bypass', reason)
  return undefined
}

export function cachedGraphicalOutput(key: string): GraphicalOutput | undefined {
  const output = outputs.get(key)
  observeCache('graphical-output', output ? 'hit' : 'miss')
  return output
}

/** Keep an owned, frozen copy of a finished render's output and evidence.
 * `finished` is the request's key once the render is done: a producer or
 * pipeline that changed while it ran makes it differ from the key looked up,
 * and then the output is not stored under either. */
export function retainGraphicalOutput(key: string, finished: string | undefined, output: GraphicalOutput): GraphicalOutput {
  const owned = frozenCopy(output) as GraphicalOutput
  const weight = key.length * 2 + owned.svg.length * 2 + 4096
  if (finished !== key) observeCache('graphical-output', 'store-skipped', 'changed-producer')
  else if (weight > MAX_WEIGHT) observeCache('graphical-output', 'store-skipped', 'weight-limit')
  else outputs.set(key, owned, weight)
  return owned
}

/** Receipt evidence is plain data: records, arrays and primitives. The copy
 * is the cache's own, so nothing the render or its first caller still holds
 * can change it. */
function frozenCopy(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return Object.freeze(value.map(frozenCopy))
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) copy[key] = frozenCopy((value as Record<string, unknown>)[key])
  return Object.freeze(copy)
}

/** Test and benchmark seam: forget every cached output. */
export function clearGraphicalOutputCache(): void { outputs.clear() }
