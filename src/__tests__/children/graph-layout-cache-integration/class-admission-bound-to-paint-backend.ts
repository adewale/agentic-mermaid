import assert from 'node:assert/strict'
import '../../../index.ts'
import { positionFamilyForDirectRender } from '../../../positioning.ts'
import { receiptOf, resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { withPerformanceExperiments } from '../../../experimental-performance.ts'
import { decision } from './stage-observation.ts'
import '../../../agent/families.ts'
import '../../../scene/builtin-backends.ts'
import { spyOn } from 'bun:test'
import * as elk from '../../../elk-instance.ts'
import { DefaultBackend, registerBackend } from '../../../scene/backend.ts'
import { LayoutCertificationError } from '../../../layout/backend.ts'
import type { PositionedClassDiagram } from '../../../class/types.ts'
import type { RenderOptions } from '../../../types.ts'
import { selectBasaltGraphKit } from '../../../render-options-snapshot.ts'

// ELK output is injected through the original Class layout's solver call.
selectBasaltGraphKit(false)

const id = 'backend:test/class-marker-admission-cache'
const unregister = registerBackend({ ...DefaultBackend, id,
  capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })) },
  { compatibility: { core: '^0.6.0', scene: '^2.0.0' } })
let elkCalls = 0, policyCalls = 0
const source = 'classDiagram\nclass S\nclass T\nS o-- T\nS <|-- T'
const paths = [
  [{x:200,y:120},{x:180,y:120},{x:180,y:80},{x:580,y:80},{x:580,y:120},{x:600,y:120}],
  [{x:200,y:123.865},{x:170,y:123.865},{x:170,y:60},{x:560,y:60},{x:560,y:130},{x:600,y:130}],
]
const producer = spyOn(elk, 'elkLayoutSync').mockImplementation(graph => {
  elkCalls++
  return { ...graph, width: 900, height: 300,
    children: graph.children!.map((child, index) => ({ ...child, x: index ? 600 : 200, y: 100 })),
    edges: graph.edges!.map((edge, index) => ({ ...edge, sections: [{ id: 'section',
      startPoint: paths[index]![0]!, bendPoints: paths[index]!.slice(1, -1), endPoint: paths[index]!.at(-1)! }] })) }
})
try { withPerformanceExperiments(['text-spans', 'position-cache'], () => {
  const options: RenderOptions = { graphLayout: {} }
  const host = () => resolveRenderRequestForExecution(source, options, 'svg', undefined,
    { backendPolicy: { selectBackend: () => { policyCalls++; return id } } })
  const first = host(), firstResult = positionFamilyForDirectRender(first)
  assert.equal((firstResult.positioned as PositionedClassDiagram).relationships.length, 2)
  decision(first, 'elk', 'primary')
  assert.equal(elkCalls, 1)
  const normal = resolveRenderRequestForExecution(source, options, 'svg')
  assert.throws(() => positionFamilyForDirectRender(normal), LayoutCertificationError)
  assert.equal(elkCalls, 2)
  assert.equal(receiptOf(normal).layoutDecisions?.length ?? 0, 0)
  const hit = host(), hitResult = positionFamilyForDirectRender(hit)
  assert.deepEqual(hitResult.positioned, firstResult.positioned)
  assert.equal(elkCalls, 2)
  assert.equal(policyCalls, 2)
  decision(hit, 'elk', 'primary')
}) } finally { producer.mockRestore(); unregister() }
console.log('Class backend-bound admission cache passed')
