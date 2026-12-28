// Late receipt reads can redraw the same final geometry without solving
// again. Only the two private, data-only layout types below are supported.
// Keep a serialized copy, never caller-visible objects or slab scratch.
// The bound covers the keys and payloads (two bytes per code unit), not
// allocator overhead or transient data while encoding / certifying.
import type { FamilyLayoutResult } from '../agent/families.ts'
import type { PositionedC4Diagram } from './families/c4/layout.ts'
import { isOwnedFamily } from '../experimental/owned-family.ts'
import { WeightedLru } from '../experimental/weighted-lru.ts'
import { layoutOutputKey } from '../output-cache.ts'
import { retainedProjectionForReplay } from '../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { sceneAssertionsSwitch } from '../scene/assertions.ts'
import { isOriginalEnrolledDefaultBackend } from '../scene/backend.ts'
import { stagedGraphLayout } from './scene/selection.ts'
import { nativeEnabled, observeNative } from './native-options.ts'

const bytes = 6 * 1024 * 1024
const pending = new WeightedLru<string, string>(128, bytes)

function usable(request: ResolvedRenderRequest): boolean {
  if (!nativeEnabled('evidence') || sceneAssertionsSwitch() || request.renderOptions.layoutSafety === 'strict') return false
  const plan = resolvedRenderExecutionPlanOf(request)
  return (plan.family.id === 'architecture' || plan.family.id === 'c4') && isOwnedFamily(plan.family)
    && !plan.textMeasurement && (plan.mode === 'layout' ? request.appearance.inferredBackend === 'default'
      : plan.mode === 'scene' && !!plan.backend && isOriginalEnrolledDefaultBackend(plan.backend.backend))
}

export function keepGeometry(request: ResolvedRenderRequest, result: FamilyLayoutResult, key?: string): void {
  if (!usable(request)) return
  key ??= layoutOutputKey(request, [stagedGraphLayout()])
  if (!key || pending.has(key)) return
  let payload: string
  // All other fields of the public positioned view are plain records.
  // C4 owns two identity maps and the collision-free allocation state.
  if (resolvedRenderExecutionPlanOf(request).family.id === 'c4') {
    const p = result.positioned as PositionedC4Diagram
    const { nodes, relationships, generated } = p.identities
    const ids = [[...nodes], [...relationships], [...generated.occupied], [...generated.assigned]]
    payload = JSON.stringify([{ ...result, positioned: { ...p, identities: undefined } }, ids])
  } else payload = JSON.stringify([result])
  const weight = 2 * (key.length + payload.length)
  if (weight > bytes) return observeNative('evidence', 'fallback')
  pending.set(key, payload, weight)
}

type Pairs = [string, string][]
export function pendingGeometry(request: ResolvedRenderRequest): FamilyLayoutResult | undefined {
  if (!usable(request)) return
  const key = layoutOutputKey(request, [stagedGraphLayout()])
  const payload = key && pending.get(key)
  if (!payload) {
    observeNative('evidence', 'replay')
    return
  }
  const [result, ids] = JSON.parse(payload) as [FamilyLayoutResult, [Pairs, Pairs, string[], Pairs]?]
  if (ids) {
    const p = result.positioned as PositionedC4Diagram
    p.identities = { nodes: new Map(ids[0]), relationships: new Map(ids[1]), generated: { occupied: new Set(ids[2]), assigned: new Map(ids[3]) } }
  }
  retainedProjectionForReplay(request, result)
  observeNative('evidence', 'used')
  return result
}
