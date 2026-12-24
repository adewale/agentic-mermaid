// The work-limit walk over a Basalt drawing is skipped when an upper bound on
// each total rules a refusal out, so the bounds must never be below what the
// validator charges: one that is would let an oversized drawing through.
import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import '../index.ts'
import { assertDrawnGraphLimits, boundDrawnGraph, chargeDrawnGraph } from '../basalt/graph/drawn-limits.ts'
import { withResolvedCertifiedRouteGraph } from '../basalt/graph/resolved-candidate.ts'
import { originalGraphicalStagingEligible } from '../graphical-staging-eligibility.ts'
import { detectDiagramType } from '../mermaid-source.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { DiagramWorkLimitError } from '../shared/diagram-limits.ts'
import type { SceneCharges } from '../scene/scene-validation-core.ts'
import type { RenderOptions } from '../types.ts'
import { STRUCTURAL_FAMILY_ARBS } from './helpers/family-structural-arbs.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

const OPTIONS: Record<string, RenderOptions> = {
  default: {},
  'shadow and font import': { shadow: true, embedFontImport: true },
  'id prefix, compact': { idPrefix: 'a-long-prefix-', compact: true },
  'id prefix, merged edges': { idPrefix: 'a', mergeEdges: true },
  'a dark look, transparent': { style: 'dracula', transparent: true },
  'a look with its own corners': { style: { roles: { node: { cornerRadius: 7 }, edge: { bendRadius: 9 } } } },
}
const TOTALS = ['points', 'nodes', 'textBytes', 'serializationBytes'] as const

/** Each total whose bound is too low, and whether the drawing was refused;
 * undefined when Basalt does not write the request. */
function judge(source: string, options: RenderOptions): { low: string[]; refused: boolean } | undefined {
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  if (!originalGraphicalStagingEligible(request)) return undefined
  return withResolvedCertifiedRouteGraph(request, value => {
    const { output } = value.write(), bound = boundDrawnGraph(output)
    const refusal = (run: () => unknown): string | undefined => {
      try { run(); return undefined } catch (error) { if (error instanceof DiagramWorkLimitError) return (error as Error).message; throw error }
    }
    let charged: SceneCharges | undefined
    const walked = refusal(() => { charged = chargeDrawnGraph(output) })
    expect(refusal(() => assertDrawnGraphLimits(output))).toBe(walked)
    if (!charged) return { low: [], refused: true }
    const exact = charged
    return { low: TOTALS.filter(total => bound[total] < exact[total]).map(total => `${total}: bound ${bound[total]}, charged ${exact[total]}`), refused: false }
  })
}

describe('the work-limit bounds are never below the validator’s totals', () => {
  test.each(Object.entries(OPTIONS))('on the real Flowchart and State diagrams: %s', async (_name, options) => {
    const diagrams = (await realDiagrams()).filter(({ source }) => ['flowchart', 'state'].includes(detectDiagramType(source) ?? ''))
    const judged = diagrams.map(({ id, source }) => ({ id, ...judge(source, options) }))
    expect(judged.filter(({ low, refused }) => low?.length !== 0 || refused)).toEqual([])
    expect(judged.length).toBeGreaterThan(200)
  }, 120_000)

  test('on fans up to and past the point limit', () => {
    const names = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => prefix + index).join(' & ')
    for (let n = 40; n <= 62; n++) {
      expect({ n, ...judge(`flowchart TD\n${names('a', n)} --> ${names('b', n)}`, {}) }).toEqual({ n, low: [], refused: n > 57 })
    }
  }, 240_000)

  // Shapes with polygons and compounds, every end marker, curves (sampled
  // points), wide and escaped text, invisible links and custom marker paint.
  const shape = fc.constantFrom('A[%]', 'A{%}', 'A((%))', 'A(((%)))', 'A[(%)]', 'A{{%}}', 'A[/%/]', 'A>%]', 'A[[%]]', 'A@{shape: docs, label: "%"}', 'A@{shape: hourglass, label: "%"}', 'A@{icon: "fa:user", label: "%"}', 'A@{img: "https://x.test/a.png", label: "%", w: 60, h: 60}')
  const label = fc.string({ unit: fc.constantFrom('a', ' ', '界', '&amp;', '#lt;', '🙂', 'é', '\u202e', '\ufdd0'), minLength: 1, maxLength: 24 }).map(text => `x${text}`)
  const link = fc.constantFrom('-->', '---', '==>', '-.->', '~~~', 'x--x', 'o--o', '<-->')
  const curve = fc.constantFrom('linear', 'basis', 'step', 'cardinal', 'monotoneX', 'natural', 'rounded')
  const flowchart = fc.record({ shape, label, links: fc.array(fc.tuple(link, fc.option(label)), { minLength: 1, maxLength: 6 }), curve, direction: fc.constantFrom('TD', 'LR', 'BT', 'RL'), paint: fc.boolean() })
    .map(({ shape, label, links, curve, direction, paint }) => [
      '---', 'title: T', 'config:', '  flowchart:', `    curve: ${curve}`, '---', `flowchart ${direction}`, 'subgraph S[Group]', shape.replace('%', label), 'B[b two]', 'end',
      ...links.map(([arrow, text], index) => `${['A', 'B', 'S', 'B'][index % 4]} ${arrow}${text === null ? '' : `|"${text}"|`} ${['B', 'C', 'D', 'B'][index % 4]}`),
      ...(paint ? ['linkStyle 0 stroke:rgb( 12 , 34 , 56 ),stroke-width:3px'] : []),
    ].join('\n'))
  test('on generated diagrams', () => {
    let drawn = 0
    fc.assert(fc.property(fc.oneof(flowchart, STRUCTURAL_FAMILY_ARBS.flowchart!, STRUCTURAL_FAMILY_ARBS.state!), fc.constantFrom(...Object.values(OPTIONS)), (source, options) => {
      const judged = judge(source, options)
      if (judged) drawn++
      expect(judged?.low ?? []).toEqual([])
    }), fcParameters({ numRuns: 300 }))
    expect(drawn).toBeGreaterThan(150)
  }, 240_000)
})
