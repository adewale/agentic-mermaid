// The work-limit walk over a Basalt drawing is skipped when an upper bound on
// each figure rules a refusal out, so the bounds must never be below what the
// validator charges: one that is would let an oversized drawing through.
import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import '../index.ts'
import { assertDrawnGraphLimits, boundDrawnGraph, chargeDrawnGraph, type DrawnGraphCharges } from '../basalt/graph/drawn-limits.ts'
import { withResolvedCertifiedRouteGraph } from '../basalt/graph/resolved-candidate.ts'
import { originalGraphicalStagingEligible } from '../graphical-staging-eligibility.ts'
import { detectDiagramType } from '../mermaid-source.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'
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
const FIGURES = Object.keys(SCENE_VALIDATION_LIMITS) as (keyof typeof SCENE_VALIDATION_LIMITS)[]

/** Each figure whose bound is too low, and whether the drawing was refused;
 * undefined when Basalt does not write the request. */
function judge(source: string, options: RenderOptions): { low: string[]; refused: boolean } | undefined {
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  if (!originalGraphicalStagingEligible(request)) return undefined
  return withResolvedCertifiedRouteGraph(request, value => {
    const { output } = value.write(), bound = boundDrawnGraph(output)
    const refusal = (run: () => unknown): string | undefined => {
      try { run(); return undefined } catch (error) {
        const { code, message } = error as Error & { code?: string }
        if (code === 'DIAGRAM_WORK_LIMIT' || code === 'SCENE_VALIDATION_FAILED') return message
        throw error
      }
    }
    let charged: DrawnGraphCharges | undefined
    const walked = refusal(() => { charged = chargeDrawnGraph(output) })
    expect(refusal(() => assertDrawnGraphLimits(output))).toBe(walked)
    if (!charged) return { low: [], refused: true }
    const exact = charged
    return { low: FIGURES.filter(figure => bound[figure] < exact[figure]).map(figure => `${figure}: bound ${bound[figure]}, charged ${exact[figure]}`), refused: false }
  })
}

describe('the work-limit bounds are never below the validator’s totals', () => {
  const joined = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => prefix + index).join(' & ')
  test.each(Object.entries(OPTIONS))('on the real Flowchart and State diagrams: %s', async (_name, options) => {
    const diagrams = (await realDiagrams()).filter(({ source }) => ['flowchart', 'state'].includes(detectDiagramType(source) ?? ''))
    const judged = diagrams.map(({ id, source }) => ({ id, ...judge(source, options) }))
    expect(judged.filter(({ low, refused }) => low?.length !== 0 || refused)).toEqual([])
    expect(judged.length).toBeGreaterThan(200)
  }, 120_000)

  test('on fans up to and past the point limit', () => {
    for (const n of [40, 45, 50, 55, 56, 57, 58, 59, 62]) {
      expect({ n, ...judge(`flowchart TD\n${joined('a', n)} --> ${joined('b', n)}`, {}) }).toEqual({ n, low: [], refused: n > 57 })
    }
  }, 240_000)

  // Text whose bytes pass its characters, a document that shrinks when it is
  // finished, curves sampled between their commands, and a label charged as
  // text and again with its connector.
  test.each<[string, string, RenderOptions, boolean]>([
    ['CJK captions over the text limit', `flowchart LR\n${joined('a', 12)} -->|${'界界界界界 '.repeat(480)}| ${joined('b', 12)}`, {}, true],
    ['CJK captions under it', `flowchart LR\n${joined('a', 8)} -->|${'界界界界界 '.repeat(480)}| ${joined('b', 8)}`, {}, false],
    ['CJK in a group near the byte limit', `flowchart LR\nA["${`${'界🙂&'.repeat(200)}<br/>`.repeat(560)}"] --> B`, {}, false],
    ['CJK in a group over it', `flowchart LR\nA["${`${'界🙂&'.repeat(200)}<br/>`.repeat(1100)}"] --> B`, {}, true],
    ['an empty compact diagram', 'flowchart LR', { compact: true }, false],
    ['authored curves', `flowchart TD\n${Array.from({ length: 9 }, (_, a) => Array.from({ length: 9 }, (_, b) => `a${a} e${a}x${b}@--> b${b}\ne${a}x${b}@{ curve: basis }`)).flat().join('\n')}`, {}, false],
    ['rounded bends', `flowchart TD\n${joined('a', 12)} --> ${joined('b', 12)}`, { style: { roles: { edge: { bendRadius: 9 } } } }, false],
    ['an edge label over the byte limit of one mark', `flowchart LR\nA -->|"${`${'&'.repeat(1000)}<br/>`.repeat(600)}"| B`, {}, true],
  ])('on %s', (_name, source, options, refused) => {
    expect(judge(source, options)).toEqual({ low: [], refused })
  }, 60_000)

  // The composed group reaches 5,000,000 bytes at 493,044 ampersands, where
  // the current pipeline's direct writer refuses the next one too.
  test.each([
    ['a node', (label: string) => `flowchart LR\nA["${label}"] --> B`],
    ['a nested node', (label: string) => `flowchart LR\nsubgraph P[Outer]\nsubgraph S[In 界]\nA["${label}"]\nend\nend`],
    ['a State', (label: string) => `stateDiagram-v2\nstate "${label}" as A\nA --> B`],
  ])('on a group at the byte limit of one serialization: %s', (_name, source) => {
    const judged = [493_000, 493_044, 493_045, 520_000].map(count =>
      judge(source((`${'&'.repeat(1000)}<br/>`).repeat(Math.floor(count / 1000)) + '&'.repeat(count % 1000)), {}))
    expect(judged.map(result => result?.refused)).toEqual([false, false, true, true])
    expect(judged.flatMap(result => result?.low)).toEqual([])
  }, 120_000)

  // Shapes with polygons and compounds, every end marker, curves (sampled
  // points), wide and escaped text, invisible links and custom marker paint.
  const shape = fc.constantFrom('A[%]', 'A{%}', 'A((%))', 'A(((%)))', 'A[(%)]', 'A{{%}}', 'A[/%/]', 'A>%]', 'A[[%]]', 'A@{shape: docs, label: "%"}', 'A@{shape: hourglass, label: "%"}', 'A@{icon: "fa:user", label: "%"}', 'A@{img: "https://x.test/a.png", label: "%", w: 60, h: 60}')
  const label = fc.string({ unit: fc.constantFrom('a', ' ', '界', '&amp;', '#lt;', '🙂', 'é', '\u202e', '\ufdd0'), minLength: 1, maxLength: 24 }).map(text => `x${text}`)
  const link = fc.constantFrom('-->', '---', '==>', '-.->', '~~~', 'x--x', 'o--o', '<-->')
  const curve = fc.constantFrom('linear', 'basis', 'step', 'cardinal', 'monotoneX', 'natural', 'rounded')
  const flowchart = fc.record({ shape, label, links: fc.array(fc.tuple(link, fc.option(label)), { minLength: 1, maxLength: 6 }), curve, curved: fc.boolean(), direction: fc.constantFrom('TD', 'LR', 'BT', 'RL'), paint: fc.boolean() })
    .map(({ shape, label, links, curve, curved, direction, paint }) => [
      '---', 'title: T', 'config:', '  flowchart:', `    curve: ${curve}`, '---', `flowchart ${direction}`, 'subgraph S[Group]', shape.replace('%', label), 'B[b two]', 'end',
      ...links.map(([arrow, text], index) => `${['A', 'B', 'S', 'B'][index % 4]} ${curved ? `e${index}@` : ''}${arrow}${text === null ? '' : `|"${text}"|`} ${['B', 'C', 'D', 'B'][index % 4]}`),
      ...(curved ? links.map((_link, index) => `e${index}@{ curve: ${curve} }`) : []),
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
