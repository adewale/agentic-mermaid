import assert from 'node:assert/strict'
import { renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { positionFamilyForDirectRender, positionResolvedFamily, retainedFamilyProjection } from '../../../positioning.ts'
import { resolveRenderRequestForExecution, type RenderOutput } from '../../../render-contract.ts'
import { graphLayoutDecisionsOf } from '../../../layout/backend.ts'
import { withPerformanceExperiments } from '../../../experimental-performance.ts'
import { decision, observe } from './stage-observation.ts'
import type { Finite } from '../../../agent/types.ts'
import type { PositionedGraph } from '../../../types.ts'

// argv: the graph family ('flowchart' | 'state').
const family = process.argv[2] as 'flowchart' | 'state'
withPerformanceExperiments(['text-spans', 'position-cache'], () => {
  const source = (family === 'flowchart'
    ? ['flowchart TD', 'subgraph NativeCacheFrame[Stable frame]',
      ' NativeCacheA[Start] -->|kept label| NativeCacheB[Finish]', 'end']
    : ['stateDiagram-v2', 'state NativeCacheFrame {',
      ' NativeCacheA --> NativeCacheB: kept label', '}']).join(String.fromCharCode(10))
  const options: RenderOptions = { graphLayout: { backend: 'elk' } }
  const request = (output: RenderOutput) => resolveRenderRequestForExecution(source, options, output)
  const firstRequest = request('svg')
  const first = observe(() => positionFamilyForDirectRender(firstRequest))
  assert.ok(first.stages.includes('elk'))
  decision(firstRequest, 'elk', 'primary')

  const hitRequest = request('svg')
  const hit = observe(() => positionFamilyForDirectRender(hitRequest))
  assert.deepEqual(hit.stages, [])
  assert.deepEqual(hit.value, first.value)
  assert.equal(graphLayoutDecisionsOf(hit.value).length, 1)
  decision(hitRequest, 'elk', 'primary')
  const again = observe(() => positionFamilyForDirectRender(request('svg')))
  assert.deepEqual(again.stages, [])
  assert.notStrictEqual(again.value, hit.value)
  assert.strictEqual(again.value.positioned, hit.value.positioned)
  assert.equal(Object.isFrozen(again.value), true)
  assert.strictEqual(retainedFamilyProjection(again.value), retainedFamilyProjection(hit.value))

  const companionRequest = request('ascii')
  const companion = observe(() => positionResolvedFamily(family, companionRequest))
  assert.deepEqual(companion.stages, [])
  assert.notStrictEqual(companion.value, hit.value)
  decision(companionRequest, 'elk', 'companion')
  // The producer result is output-neutral; role belongs to this request.
  assert.equal(graphLayoutDecisionsOf(companion.value)[0]!.role, undefined)

  // A public hit shares the finished graph, which the cache froze: no
  // render can edit it, so renders from one entry cannot affect each other.
  const publicRequest = request('svg')
  const exposed = observe(() => positionResolvedFamily(family, publicRequest))
  assert.deepEqual(exposed.stages, [])
  assert.strictEqual(exposed.value.positioned, hit.value.positioned)
  assert.equal(graphLayoutDecisionsOf(exposed.value).length, 1)
  decision(publicRequest, 'elk', 'primary')
  const reference = renderMermaidSVGWithReceipt(source, options)
  const graph = exposed.value.positioned as PositionedGraph
  for (const edit of [
    () => { graph.nodes[0]!.label = 'poisoned public label' },
    () => { graph.nodes[0]!.x = NaN },
    () => { graph.edges[0]!.points[0]!.x = NaN },
    () => { graph.groups[0]!.width = NaN },
  ]) assert.throws(edit, TypeError)
  const projection = retainedFamilyProjection(exposed.value)!
  // Poisoning writes an invalid number on purpose.
  projection.edges[0]!.path[0]![0] = NaN as Finite
  projection.nodes.length = 0
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), reference)
  assert.equal(Object.isFrozen(graphLayoutDecisionsOf(exposed.value)), true)
  assert.equal(Object.isFrozen(graphLayoutDecisionsOf(exposed.value)[0]!.attempts[0]), true)
})
console.log('ELK cache integration passed')
