// The work-limit walk over a Basalt drawing is skipped when an upper bound on
// what each limit is charged rules a refusal out, so a bound must never be
// below the charge: one that is would let an oversized drawing through. Each
// drawing is therefore walked with every limit set to that drawing's own bound,
// in a process whose limits can be changed. scene-work-limits.test.ts holds the
// limits themselves, and that Basalt refuses past them.
//
// An ASCII drawing must also fit a third of its byte bounds, which leaves no
// room to miss its header or its definitions. The bound's one character an
// event is slack that no drawing here needs, so leaving it out fails no test;
// it keeps the bound above the charge however a writer joins a shape's parts.
import { afterAll, describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import '../index.ts'
import { detectDiagramType } from '../mermaid-source.ts'
import type { RenderOptions } from '../types.ts'
import type { DrawnLimitsAnswer, DrawnLimitsRequest } from './helpers/drawn-limits-child.ts'
import { STRUCTURAL_FAMILY_ARBS } from './helpers/family-structural-arbs.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

const OPTIONS: Record<string, RenderOptions> = {
  default: {},
  'id prefix, merged edges': { idPrefix: 'a', mergeEdges: true },
  'a look with its own corners': { style: { roles: { node: { cornerRadius: 7 }, edge: { bendRadius: 9 } } } },
}

let settle: { resolve: (answer: DrawnLimitsAnswer) => void; reject: (error: Error) => void } | undefined
const child = Bun.spawn([process.execPath, `${import.meta.dir}/helpers/drawn-limits-child.ts`], {
  // The Scene cross-checks would replace the current pipeline's direct drawing.
  env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'inherit', stderr: 'inherit',
  ipc({ answer, error }: { answer: DrawnLimitsAnswer; error?: string }) { if (error) settle!.reject(new Error(error)); else settle!.resolve(answer) },
  onExit(_child, code) { settle?.reject(new Error(`The renderer's process ended with ${code}`)) },
})
afterAll(() => { child.kill() })
const ask = (request: DrawnLimitsRequest): Promise<DrawnLimitsAnswer> => new Promise((resolve, reject) => {
  settle = { resolve, reject }
  child.send(request)
})
const atBounds = (source: string, options: RenderOptions) => ask({ ask: 'bounds', source, options })

describe('the work-limit bounds are never below what the validator charges', () => {
  const joined = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => prefix + index).join(' & ')
  const captioned = ['flowchart LR', ...Array.from({ length: 12 }, (_, at) => `n${at} -->|"${'界'.repeat(500)}"| n${at + 1}`)].join('\n')
  const mixed = `${'界🙂&'.repeat(200)}<br/>`.repeat(5)
  test.each(Object.entries(OPTIONS))('on the real Flowchart and State diagrams: %s', async (_name, options) => {
    const diagrams = (await realDiagrams()).filter(({ source }) => ['flowchart', 'state'].includes(detectDiagramType(source) ?? '')), refused: unknown[] = []
    for (const { id, source } of diagrams) {
      const answer = await atBounds(source, options)
      if (answer !== 'accepted') refused.push({ id, answer })
    }
    expect(refused).toEqual([])
    expect(diagrams.length).toBeGreaterThan(200)
  }, 60_000)

  // Text whose bytes pass its characters, a document that shrinks when it is
  // finished, curves sampled between their commands, and a label charged as
  // text and again with its connector.
  test.each<[string, string, RenderOptions]>([
    ['CJK captions', captioned, {}],
    ['a wide node', `flowchart LR\nA["${'M'.repeat(900)}"]`, {}],
    ['CJK in a group', `flowchart LR\nA["${mixed}"] --> B`, {}],
    ['CJK in nested groups', `flowchart LR\nsubgraph P[Outer]\nsubgraph S[In 界]\nA["${mixed}"]\nend\nend`, {}],
    ['CJK in a State', `stateDiagram-v2\nstate "${mixed}" as A\nA --> B`, {}],
    ['an empty compact diagram', 'flowchart LR', { compact: true }],
    ['many markers', `flowchart LR\n${Array.from({ length: 32 }, (_, at) => `a${at} ${['-->', 'x--x', 'o--o', '<-->'][at % 4]} b${at}\nlinkStyle ${at} stroke:#${(0x100000 + at).toString(16)}`).join('\n')}`, {}],
    ['a fan', `flowchart TD\n${joined('a', 30)} --> ${joined('b', 30)}`, {}],
    ['authored curves', `flowchart TD\n${Array.from({ length: 9 }, (_, a) => Array.from({ length: 9 }, (_, b) => `a${a} e${a}x${b}@--> b${b}\ne${a}x${b}@{ curve: basis }`)).flat().join('\n')}`, {}],
    ['rounded bends', `flowchart TD\n${joined('a', 12)} --> ${joined('b', 12)}`, { style: { roles: { edge: { bendRadius: 9 } } } }],
    ['a long edge label', `flowchart LR\nA -->|"${`${'&'.repeat(1000)}<br/>`.repeat(6)}"| B`, {}],
  ])('on %s', async (_name, source, options) => {
    expect(await atBounds(source, options)).toBe('accepted')
  })

  // The label is written twice, so its composed group passes the limit on one
  // serialization before any mark does.
  const long = `${'&'.repeat(1000)}<br/>`.repeat(4)
  test.each([
    ['a node', `flowchart LR\nA["${long}"] --> B`],
    ['a nested node', `flowchart LR\nsubgraph P[Outer]\nsubgraph S[In 界]\nA["${long}"]\nend\nend`],
    ['a State', `stateDiagram-v2\nstate "${long}" as A\nA --> B`],
  ])('both pipelines charge the same bytes for a group: %s', async (_name, source) => {
    // The comment keeps a render under one limit from answering for another.
    const at = async (value: number) => await ask({ ask: 'pipelines', limit: 'maxSerializationBytesPerNode', value, source: `${source}\n%% ${value}` }) as readonly string[]
    let refused = 0, accepted = 200_000
    while (accepted - refused > 1) {
      const value = (refused + accepted) >> 1
      if ((await at(value))[0] === 'accepted') accepted = value
      else refused = value
    }
    const refusal = expect.stringContaining('oversized SVG serialization')
    expect([await at(refused), await at(accepted)]).toEqual([[refusal, refusal], ['accepted', 'accepted']])
  })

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
  test('on generated diagrams', async () => {
    let drawn = 0
    await fc.assert(fc.asyncProperty(fc.oneof(flowchart, STRUCTURAL_FAMILY_ARBS.flowchart!, STRUCTURAL_FAMILY_ARBS.state!), fc.constantFrom(...Object.values(OPTIONS)), async (source, options) => {
      const answer = await atBounds(source, options)
      if (answer === null) return
      expect(answer).toBe('accepted')
      drawn++
    }), fcParameters({ numRuns: 300 }))
    expect(drawn).toBeGreaterThan(150)
  }, 120_000)
})
