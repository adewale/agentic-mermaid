import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { withPerformanceExperiments } from '../../../experimental-performance.ts'
import { observe } from './stage-observation.ts'

// argv: the fan-in fixture to render.
const source = readFileSync(process.argv[2]!, 'utf8')
withPerformanceExperiments(['text-spans', 'output-cache'], () => {
  const choices: RenderOptions[] = [{ mergeEdges: false }, {}, { mergeEdges: true }]
  const cold = choices.map(choice => observe(() => renderMermaidSVGWithReceipt(source, { ...choice, idPrefix: 'bundling-cache' })))
  assert.ok(cold.every(result => result.stages.includes('elk')))
  // mergeEdges no longer changes a drawing: every link keeps its own end.
  assert.equal(cold[0]!.value.svg, cold[1]!.value.svg)
  assert.equal(cold[1]!.value.svg, cold[2]!.value.svg)
  // Cache/request identity retains authored options, including explicit defaults, rather than pixel equivalence.
  assert.equal(new Set(cold.map(result => result.value.receipt.sharedRequestDigest)).size, 3)
  for (const i of [2, 0, 1, 0]) {
    const warm = observe(() => renderMermaidSVGWithReceipt(source, { ...choices[i], idPrefix: 'bundling-cache' }))
    assert.ok(!warm.stages.includes('elk'))
    assert.deepEqual(warm.value, cold[i]!.value)
  }
})
console.log('bundling cache integration passed')
