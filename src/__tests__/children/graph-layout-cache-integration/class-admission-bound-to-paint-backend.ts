import assert from 'node:assert/strict'
import '../../../index.ts'
import { positionFamilyForDirectRender } from '../../../positioning.ts'
import { receiptOf, resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { withPerformanceExperiments } from '../../../experimental-performance.ts'
import { decision } from './stage-observation.ts'
import '../../../agent/families.ts'
import '../../../scene/builtin-backends.ts'
import { spyOn } from 'bun:test'
import * as basaltClassRoute from '../../../basalt/families/class/route.ts'
import { routePoints } from '../../../basalt/families/class/place.ts'
import { DefaultBackend, registerBackend } from '../../../scene/backend.ts'
import { LayoutCertificationError } from '../../../layout/backend.ts'
import type { PositionedClassDiagram } from '../../../class/types.ts'
import type { RenderOptions } from '../../../types.ts'

// Routes are injected after Basalt's Class finishing, before marker admission.

const id = 'backend:test/class-marker-admission-cache'
const unregister = registerBackend({ ...DefaultBackend, id,
  capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })) },
  { compatibility: { core: '^0.6.0', scene: '^2.0.0' } })
let layouts = 0, policyCalls = 0
const source = 'classDiagram\nclass S\nclass T\nS o-- T\nS <|-- T'
const finish = basaltClassRoute.finishClass
const producer = spyOn(basaltClassRoute, 'finishClass').mockImplementation((placement, work) => {
  layouts++
  finish(placement, work)
  // The second route runs three pixels beside the first, so its marker
  // covers the first one's stroke.
  const [first, second] = placement.routes, points = routePoints(placement.slab, first!.path)
  placement.slab.replacePathPoints(second!.path, placement.model.relationOwners[1]!, points.map(point => ({ x: point.x + 3, y: point.y })))
})
try { withPerformanceExperiments(['text-spans', 'position-cache'], () => {
  const options: RenderOptions = { graphLayout: {} }
  const host = () => resolveRenderRequestForExecution(source, options, 'svg', undefined,
    { backendPolicy: { selectBackend: () => { policyCalls++; return id } } })
  const first = host(), firstResult = positionFamilyForDirectRender(first)
  assert.equal((firstResult.positioned as PositionedClassDiagram).relationships.length, 2)
  decision(first, 'elk', 'primary')
  assert.equal(layouts, 1)
  const normal = resolveRenderRequestForExecution(source, options, 'svg')
  assert.throws(() => positionFamilyForDirectRender(normal), LayoutCertificationError)
  assert.equal(layouts, 2)
  assert.equal(receiptOf(normal).layoutDecisions?.length ?? 0, 0)
  const hit = host(), hitResult = positionFamilyForDirectRender(hit)
  assert.deepEqual(hitResult.positioned, firstResult.positioned)
  assert.equal(layouts, 2)
  assert.equal(policyCalls, 2)
  decision(hit, 'elk', 'primary')
}) } finally { producer.mockRestore(); unregister() }
console.log('Class backend-bound admission cache passed')
