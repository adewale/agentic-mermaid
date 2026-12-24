// The one-step layout prototype (Basalt plan decision 50): an internal
// selector, off by default, under which small acyclic Flowchart and State
// graphs are placed and routed in one step and still pass the ordinary
// certification, while every other graph is refused and drawn as before.
import { describe, expect, test } from 'bun:test'
import { renderMermaidSVG, renderMermaidSVGWithReceipt } from '../index.ts'
import { oneStepLayoutSelected, withOneStepLayout, type OneStepLayoutEvent } from '../layout/one-step/selector.ts'

// The current pipeline (AM_TEST_BACKEND=current) draws Flowchart and State
// without Basalt's candidate producer, so it never asks the one-step engine.
const basaltServes = process.env.AM_TEST_BACKEND !== 'current'

const oneStep = (source: string) => {
  const events: OneStepLayoutEvent[] = []
  const rendered = withOneStepLayout(() => renderMermaidSVGWithReceipt(source, { embedFontImport: false }), event => events.push(event))
  return { ...rendered, events }
}

// Shapes from the real corpus's scope: a path, a captioned tree from a
// choice, a fan-in, a complete join drawn as a bus, and each direction.
const IN_SCOPE: Array<[string, string, readonly string[]]> = [
  ['path, TD', 'flowchart TD\n  A[Start] --> B[Load] --> C[Save]', ['Start', 'Load', 'Save']],
  ['captioned choice, State', 'stateDiagram-v2\n  state if_state <<choice>>\n  [*] --> IsPositive\n  IsPositive --> if_state\n  if_state --> False: if n < 0\n  if_state --> True : if n >= 0', ['IsPositive', 'if n &lt; 0', 'if n &gt;= 0']],
  ['fan-in, BT', 'flowchart BT\n  A1 --> A\n  A2 --> A\n  B1 --> B\n  B2 --> B\n  A --> C\n  B --> C', ['A1', 'A2', 'B1', 'B2']],
  ['complete join, LR', 'flowchart LR\n  A & B --> C & D', ['A', 'B', 'C', 'D']],
  ['captions spanning ranks, RL', 'flowchart RL\n  a -->|yes| b --> c\n  a -->|no| c', ['yes', 'no']],
]

describe('one-step layout prototype', () => {
  test('is off unless a caller selects it', () => {
    expect(oneStepLayoutSelected()).toBe(false)
    expect(withOneStepLayout(oneStepLayoutSelected)).toBe(true)
    expect(oneStepLayoutSelected()).toBe(false)
  })

  test.if(basaltServes).each(IN_SCOPE)('draws %s directly, certified, with its content, deterministically', (_name, source, texts) => {
    const first = oneStep(source), second = oneStep(source)
    expect(first.events.map(event => event.kind)).toEqual(['produced', 'certified'])
    expect(first.receipt.layoutCertification?.status).toBe('passed')
    for (const text of texts) expect(first.svg).toContain(text)
    expect(second.svg).toBe(first.svg)
  })

  test.each([
    ['a cycle', 'flowchart TD\n  A --> B --> A', 'cycle'],
    ['a subgraph', 'flowchart TD\n  subgraph S\n    A --> B\n  end', 'subgraphs'],
    ['a self-loop', 'flowchart TD\n  A --> A --> B', 'self-loop'],
    ['a repeated edge', 'flowchart TD\n  A --> B\n  A --> B', 'repeated edge'],
    ['a long link', 'flowchart TD\n  A ---> B', 'long link'],
    ['a single node', 'flowchart TD\n  A', 'fewer than two nodes'],
  ])('refuses %s, which the existing engine draws unchanged', (_name, source, reason) => {
    const { svg, events } = oneStep(source)
    if (basaltServes) expect(events).toEqual([{ kind: 'refused', reason }])
    expect(svg).toBe(renderMermaidSVG(source, { embedFontImport: false }))
  })

  // The output cache answers a repeated request without laying it out: a
  // one-step drawing must never be kept for, or served to, an ordinary render.
  test('never shares cached output with ordinary renders', () => {
    const source = 'flowchart TD\n  A[Cache] --> B{Choice}\n  B -->|one| C\n  B -->|two| D'
    const ordinary = renderMermaidSVG(source, { embedFontImport: false })
    const drawn = oneStep(source)
    if (basaltServes) expect(drawn.events.map(event => event.kind)).toEqual(['produced', 'certified'])
    expect(renderMermaidSVG(source, { embedFontImport: false })).toBe(ordinary)
    expect(oneStep(source).svg).toBe(drawn.svg)
  })
})
