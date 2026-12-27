// Two writers draw Flowchart, State, Swimlane and Agentflow, and both ship:
// Basalt's staged writer for a default SVG or PNG, and the Scene drawing for
// strict safety, sketch looks, verify and layout JSON. A diagram drawn by one
// must be the diagram the other verifies, so over every real diagram of the
// four families the two give the same SVG and receipt.
import { expect, spyOn, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import * as graphWriter from '../basalt/svg/graph-document.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { onBasalt, onScene } from './helpers/basalt-public.ts'
import { withoutCertificationOperations } from './helpers/certification-operations.ts'

const real = await realDiagrams()

/** What a render gives: its SVG and receipt, or its refusal. The checker's own
 * work count is left out, as the two drawings do different work. */
function answer(on: <T>(run: () => T) => T, source: string): object {
  try {
    const { svg, receipt } = on(() => renderMermaidSVGWithReceipt(source))
    return { svg, receipt: withoutCertificationOperations(receipt) }
  } catch (error) { return { refused: String(error) } }
}

test.each(['flowchart', 'state', 'swimlane', 'agentflow'])('the staged writer and the Scene drawing agree on every real %s diagram', family => {
  const diagrams = real.filter(diagram => diagram.family === family), writes = spyOn(graphWriter, 'writeRouteGraphSvg')
  expect(diagrams.length).toBeGreaterThan(0)
  try {
    const differing: string[] = [], unwritten: string[] = []
    for (const { id, source } of diagrams) {
      writes.mockClear()
      const staged = answer(onBasalt, source), written = writes.mock.calls.length
      const scene = answer(onScene, source)
      if (!Bun.deepEquals(staged, scene)) differing.push(id)
      if (written !== 1 || writes.mock.calls.length !== 1) unwritten.push(`${id}: ${written} staged writes, then ${writes.mock.calls.length - written}`)
    }
    expect(differing).toEqual([])
    // Each arm took its own writer; otherwise the agreement above says nothing.
    expect(unwritten).toEqual([])
  } finally { writes.mockRestore() }
}, 180_000)
