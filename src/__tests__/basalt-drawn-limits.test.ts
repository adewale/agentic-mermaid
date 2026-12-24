// The work-limit walk over a Basalt drawing is skipped when an upper bound on
// what each limit is charged rules a refusal out, so a bound must never be
// below the charge: one that is would let an oversized drawing through.
import { describe, expect, spyOn, test } from 'bun:test'
import fc from 'fast-check'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import '../index.ts'
import * as limits from '../basalt/graph/drawn-limits.ts'
import type { Geometry } from '../scene/ir.ts'
import type { Token } from '../basalt/svg/graph-document.ts'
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
  'id prefix, merged edges': { idPrefix: 'a', mergeEdges: true },
  'a look with its own corners': { style: { roles: { node: { cornerRadius: 7 }, edge: { bendRadius: 9 } } } },
}

type Charged = Parameters<typeof limits.chargeDrawnGraph>
/** Write one drawing; `walked` makes its bounds ask for the exact walk. Gives
 * the refusal, if any, with the bounds and the marks they were judged on;
 * undefined when Basalt does not write the request. */
function draw(source: string, options: RenderOptions, walked = false): { refusal?: string; bound?: limits.DrawnGraphBounds; charged?: Charged } | undefined {
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  if (!originalGraphicalStagingEligible(request)) return undefined
  const within = limits.withinDrawnGraphLimits, charge = limits.chargeDrawnGraph
  let bound: limits.DrawnGraphBounds | undefined, charged: Charged | undefined
  const judged = spyOn(limits, 'withinDrawnGraphLimits').mockImplementation(value => { bound = value; return !walked && within(value) })
  const walk = spyOn(limits, 'chargeDrawnGraph').mockImplementation((...marks) => { charged = marks; charge(...marks) })
  try { return { refusal: refusal(() => { withResolvedCertifiedRouteGraph(request, value => value.write()) }), bound, charged } } finally { judged.mockRestore(); walk.mockRestore() }
}
function refusal(run: () => void): string | undefined {
  try { run(); return undefined } catch (error) {
    const { code, message } = error as Error & { code?: string }
    if (code === 'DIAGRAM_WORK_LIMIT' || code === 'SCENE_VALIDATION_FAILED') return message
    throw error
  }
}

/** Whether a drawing is refused, asked with and without the bounds;
 * undefined when Basalt does not write the request. */
const refused = (source: string, options: RenderOptions): boolean | undefined => {
  const plain = draw(source, options)
  if (!plain) return undefined
  expect(plain.refusal).toBe(draw(source, options, true)!.refusal)
  return plain.refusal !== undefined
}

/** A mark without its bytes, so that the point limit is reached before the
 * serialized ones. */
const blank = (mark: Token): Token => mark.group ? { ...mark, open: '', children: mark.children.map(child => ({ ...child, node: blank(child.node) })) } : { ...mark, svg: '' }
/** Whether the walk accepts the most copies of a drawing that its point bound
 * allows. Points are the one figure whose bound is close to the charge. */
const pointsBounded = (source: string, options: RenderOptions): boolean | undefined => {
  const drawn = draw(source, options, true)
  if (!drawn?.charged || !drawn.bound?.maxPoints) return drawn && true
  // The definitions are drawn once; every other mark is there in each copy.
  const [parts, drawing] = drawn.charged, documents = parts.filter(mark => !mark.group && mark.kind === 'document'), marks = parts.filter(mark => !documents.includes(mark)).map(blank)
  const count = (geometry: Geometry | undefined): number => geometry?.kind === 'compound' ? geometry.children.reduce((sum, child) => sum + count(child), 0) : geometry?.kind === 'polygon' ? geometry.points.length : 0
  const definitions = [...drawing.resources.values()].reduce((sum, marker) => sum + 1 + count(marker.geometry), 0), each = drawn.bound.maxPoints - definitions
  if (!each) return true
  const most = [...documents, ...Array.from({ length: Math.floor((SCENE_VALIDATION_LIMITS.maxPoints - definitions) / each) }, () => marks).flat()]
  return !refusal(() => { limits.chargeDrawnGraph(most, drawing) })?.includes('scene points')
}

describe('the work-limit bounds are never below what the validator charges', () => {
  const joined = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => prefix + index).join(' & ')
  const captioned = (lines: number) => ['flowchart LR', ...Array.from({ length: 12 }, (_, at) => `n${at} -->|"${`${'界'.repeat(500)}<br/>`.repeat(lines)}"| n${at + 1}`)].join('\n')
  test.each(Object.entries(OPTIONS))('on the real Flowchart and State diagrams: %s', async (_name, options) => {
    const diagrams = (await realDiagrams()).filter(({ source }) => ['flowchart', 'state'].includes(detectDiagramType(source) ?? ''))
    const judged = diagrams.map(({ id, source }) => ({ id, bounded: pointsBounded(source, options) }))
    expect(judged.filter(({ bounded }) => !bounded)).toEqual([])
    expect(judged.length).toBeGreaterThan(200)
  }, 120_000)

  test('on fans up to and past the point limit', () => {
    for (const n of [40, 50, 57, 58, 62]) {
      expect({ n, refused: refused(`flowchart TD\n${joined('a', n)} --> ${joined('b', n)}`, {}) }).toEqual({ n, refused: n > 57 })
    }
  }, 240_000)

  // Text whose bytes pass its characters, a document that shrinks when it is
  // finished, curves sampled between their commands, and a label charged as
  // text and again with its connector.
  test.each<[string, string, RenderOptions, boolean]>([
    ['CJK captions over the text limit, whose bound alone asks for the walk', captioned(58), {}, true],
    ['CJK captions under it', captioned(52), {}, false],
    ['a node past the widest extent', `flowchart LR\nA["${'M'.repeat(90_000)}"]`, {}, true],
    ['CJK in a group near the byte limit', `flowchart LR\nA["${`${'界🙂&'.repeat(200)}<br/>`.repeat(560)}"] --> B`, {}, false],
    ['CJK in a group over it', `flowchart LR\nA["${`${'界🙂&'.repeat(200)}<br/>`.repeat(1100)}"] --> B`, {}, true],
    ['an empty compact diagram', 'flowchart LR', { compact: true }, false],
    ['authored curves', `flowchart TD\n${Array.from({ length: 9 }, (_, a) => Array.from({ length: 9 }, (_, b) => `a${a} e${a}x${b}@--> b${b}\ne${a}x${b}@{ curve: basis }`)).flat().join('\n')}`, {}, false],
    ['rounded bends', `flowchart TD\n${joined('a', 12)} --> ${joined('b', 12)}`, { style: { roles: { edge: { bendRadius: 9 } } } }, false],
    ['an edge label over the byte limit of one mark', `flowchart LR\nA -->|"${`${'&'.repeat(1000)}<br/>`.repeat(600)}"| B`, {}, true],
  ])('on %s', (_name, source, options, expected) => {
    expect(refused(source, options)).toBe(expected)
  }, 60_000)

  // The composed group reaches 5,000,000 bytes at 493,044 ampersands, where
  // the current pipeline's direct writer refuses the next one too.
  test.each([
    ['a node', (label: string) => `flowchart LR\nA["${label}"] --> B`],
    ['a nested node', (label: string) => `flowchart LR\nsubgraph P[Outer]\nsubgraph S[In 界]\nA["${label}"]\nend\nend`],
    ['a State', (label: string) => `stateDiagram-v2\nstate "${label}" as A\nA --> B`],
  ])('on a group at the byte limit of one serialization: %s', (_name, source) => {
    const judged = [493_000, 493_044, 493_045, 520_000].map(count =>
      refused(source((`${'&'.repeat(1000)}<br/>`).repeat(Math.floor(count / 1000)) + '&'.repeat(count % 1000)), {}))
    expect(judged).toEqual([false, false, true, true])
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
      const bounded = pointsBounded(source, options)
      if (bounded) drawn++
      expect(bounded).not.toBe(false)
    }), fcParameters({ numRuns: 300 }))
    expect(drawn).toBeGreaterThan(150)
  }, 240_000)
})
