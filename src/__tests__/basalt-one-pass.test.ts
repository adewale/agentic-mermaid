// The one-pass graph writer sits behind an internal switch while the owner
// decides whether it replaces today's writer (Basalt plan decision 30). Until
// then today's writer is its oracle: for a drawing the one-pass writer covers,
// the public SVG and the whole receipt (certificate and work counts included)
// are the same bytes from either writer, and a refusal is the same refusal.
// eval/basalt/one-pass-oracle.ts runs the same comparison over every real
// diagram and reads the paint checker's inputs as well.
import { describe, expect, spyOn, test } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import * as onePass from '../basalt/svg/one-pass.ts'
import { basaltGraphWriterRuns, selectBasaltGraphWriter, type BasaltGraphWriterSelection } from '../render-options-snapshot.ts'
import type { RenderOptions } from '../types.ts'
import { onBasalt } from './helpers/basalt-public.ts'

function draw(writer: BasaltGraphWriterSelection, source: string, options: RenderOptions): { output: string; onePass: boolean } {
  const before = basaltGraphWriterRuns['one-pass']
  selectBasaltGraphWriter(writer)
  let output: string
  try { const rendered = onBasalt(() => renderMermaidSVGWithReceipt(source, options)); output = `${rendered.svg}\n${JSON.stringify(rendered.receipt)}` }
  catch (error) { output = `refused: ${(error as Error).name}: ${(error as Error).message}` }
  finally { selectBasaltGraphWriter('recorded') }
  return { output, onePass: basaltGraphWriterRuns['one-pass'] > before }
}

const GROUPS = '---\ntitle: Orders\n---\nflowchart LR\n  accTitle: Order flow\n  subgraph Intake["Intake"]\n    A[Start] -->|"new & <urgent>"| B{Valid?}\n  end\n  subgraph Work\n    C((Pack)) --o D[(Store)]\n    D x--x C\n  end\n  B -.->|yes| C\n  B ==> E([Reject])\n  E ~~~ A\n  A --> A\n  style Intake fill:#fee\n  style Work stroke:#00f,stroke-width:3px\n  linkStyle 0 stroke:#f00,stroke-width:2px'
const STATE = 'stateDiagram-v2\n  [*] --> Active\n  state Active {\n    [*] --> Off\n    Off --> On : press\n    --\n    [*] --> Idle\n    Idle --> Busy\n  }\n  state fork <<fork>>\n  state pick <<choice>>\n  Active --> fork\n  fork --> pick\n  pick --> [*] : done'
const OUTLINES = 'flowchart TD\n  A[[Sub]] --> B{{Hex}} --> C[/Lean/] --> D>Flag] --> E(((Twice)))\n  F@{ shape: lin-cyl, label: "Disk" } --> G@{ shape: win-pane, label: "Pane" } --> H@{ shape: cross-circ } --> I@{ shape: curv-trap, label: "Display" }'
const COVERED: ReadonlyArray<readonly [string, string, RenderOptions]> = [
  ['groups, labels, markers and authored styles', GROUPS, {}],
  ['compact output under an id prefix', GROUPS, { compact: true, idPrefix: 'p-' }],
  ['a shadow, a font import and a transparent page', GROUPS, { shadow: true, embedFontImport: true, transparent: true }],
  ['a state diagram with concurrency regions', STATE, {}],
  ['compound outlines', OUTLINES, {}],
  ['semantic paths, a document stack included', 'flowchart TD\n  A@{ shape: docs, label: "Docs" } --> B@{ shape: cloud, label: "Cloud" } --> C@{ shape: delay, label: "Delay" } --> D@{ shape: braces, label: "Both" }\n  style A stroke:#f00,stroke-width:3px', {}],
  ['icons, an unresolved icon and an image', 'flowchart TD\n  A@{ icon: "database", form: "square", label: "Data" } --> B@{ img: "https://example.com/a.png", label: "Image", w: 80, h: 50 } --> C@{ icon: "no:such", label: "Unknown" }', {}],
  ['attached State notes with their leaders', 'stateDiagram-v2\n  [*] --> A\n  note right of A : attached\n  state C {\n    D --> E\n  }\n  A --> C\n  note left of C\n    on a composite\n  end note', {}],
  ['lane paths, side bands and turned titles', '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\n  subgraph one [Operations]\n    A --> B\n  end\n  subgraph two [Legal]\n    C\n  end\n  B -->|"yes"| C\n  C --> A\n  style two stroke:#00f,stroke-width:3px', {}],
  ['text outside the fitted characters', 'flowchart LR\n  A["界面"] -->|"👩‍👩‍👧‍👦 家族"| B["e\u0301"]', { font: 'Arial' }],
  ['an authored stroke width the writer refuses', 'flowchart LR\n  A --> B\n  style A stroke-width:calc(1px + 1em)', {}],
  ['an authored link width the writer refuses', 'flowchart LR\n  A --> B\n  linkStyle 0 stroke-width:2em', {}],
]

describe('the one-pass graph writer against today\'s writer', () => {
  test.each(COVERED)('%s: the same SVG and receipt, or the same refusal', (_name, source, options) => {
    const recorded = draw('recorded', source, options), onePass = draw('one-pass', source, options)
    expect(recorded.onePass).toBe(false)
    expect(onePass.onePass || onePass.output.startsWith('refused: ')).toBe(true)
    expect(onePass.output).toBe(recorded.output)
  })

  // Review finding R11-1: a certificate kept, or computed later, must not keep
  // the layout and the request it was drawn from.
  test('what the paint checker reads does not keep the drawing or its request alive', async () => {
    const write = onePass.writeOnePass, kept: unknown[] = [], drawn: WeakRef<object>[] = []
    const seam = spyOn(onePass, 'writeOnePass').mockImplementation((native, options) => {
      const { header, inspection, gaps, labels, viewport, shadow } = write(native, options)
      kept.push({ header, inspection, gaps, labels, viewport, shadow })
      drawn.push(new WeakRef(native.source.geometry), new WeakRef(native.request), new WeakRef(native))
      return write(native, options)
    })
    try {
      const sources = [GROUPS, STATE, OUTLINES, 'flowchart TD\n  A@{ icon: "database", label: "Data" } --> B@{ shape: docs, label: "Docs" }', 'stateDiagram-v2\n  A --> B\n  note right of A : attached']
      for (let round = 0; round < 3; round++) for (const [at, source] of sources.entries()) expect(draw('one-pass', source, { idPrefix: `r${round}-${at}-` }).onePass).toBe(true)
    } finally { seam.mockRestore() }
    for (let turn = 0; turn < 5; turn++) { await Bun.sleep(1); Bun.gc(true) }
    // The last render may still be on the stack or in a request-scoped slot.
    expect(drawn.slice(0, -3).filter(ref => ref.deref() !== undefined)).toEqual([])
    expect(kept).toHaveLength(15)
  })
})
