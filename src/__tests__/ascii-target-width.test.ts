import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DiagramKind } from '../agent/types.ts'
import { AsciiWidthError, renderMermaidASCII, renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { visualWidth } from '../ascii/width.ts'
import { createTracingMermaid } from '../mcp/facade.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { TerminalOutputPolicyError } from '../terminal-contract.ts'
import { METAMORPHIC_FAMILIES } from './helpers/metamorphic-families.ts'

const outputWidth = (output: string): number => Math.max(0, ...output.split('\n').map(line => visualWidth(line)))
const htmlDisplayWidth = (output: string): number =>
  outputWidth(
    output
      .replace(/<\/?span(?:\s[^>]*)?>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&'),
  )

const LONG_FEASIBLE_SOURCE: Record<DiagramKind, string> = {
  agentflow: 'agentflow-beta TB\nflow team[Publishing]\nA[A very descriptive 界 tool task with several words]@{shape:tool}\nend',
  usecase: 'usecase-beta\nactor Customer("A very descriptive 界 customer actor with several words")\nCheckout("Checkout")\nCustomer --> Checkout',
  wardley: 'wardley-beta\ncomponent A [0.8,0.3]\nnote "A very descriptive 界 Wardley annotation with several words" [0.4,0.6]',
  venn: 'venn-beta\nset A["A very descriptive 界 set label with several words"]:10',
  cynefin: 'cynefin-beta\ncomplex\n  "A very descriptive 界 decision item with several words"',
  railroad: 'railroad-beta\nentry = terminal("A very descriptive 界 grammar literal with several words");',
  swimlane: 'swimlane-beta LR\nsubgraph lane[Operations]\nA[A very descriptive 界 lane task with several words]\nend',
  treeview: 'treeView-beta\nsrc/\n    "A very descriptive 界 file name with several words.ts"',

  zenuml: 'zenuml\nA->B: A very descriptive message with several words',
  eventmodeling: 'eventmodeling\ntf 01 ui CartUI { A very descriptive frame label with several words }',
  packet: '---\nconfig:\n  packet:\n    bitsPerRow: 8\n---\npacket\n+8: "A very descriptive packet field label with several words"',
  kanban: 'kanban\nTodo\n  task[A very descriptive Kanban task label with several words]',
  requirement: 'requirementDiagram\nrequirement r {\ntext: "A very descriptive requirement label with several words"\n}',
  treemap: 'treemap\n"A very descriptive treemap label with several words": 10',
  ishikawa: 'ishikawa\n  A very descriptive outcome label with several words\n  Process\n    Cause',
  block: 'block\nA["A very descriptive block label with several words"]',
  c4: 'C4Context\n  System(api, "A very descriptive software system label with several words")',
  flowchart: 'flowchart TD\n  A["A very descriptive flowchart node label with several words"]',
  state: 'stateDiagram-v2\n  A\n  note right of A : A very descriptive state note with several words',
  sequence: 'sequenceDiagram\n  participant A as A very descriptive participant label\n  A->>A: a descriptive self message with several words',
  timeline: 'timeline\n  2026 : A very descriptive timeline event with several words',
  class: 'classDiagram\n  class A {\n    +aVeryDescriptiveMethodWithSeveralWords()\n  }',
  er: 'erDiagram\n  A {\n    string descriptive_attribute_name "a descriptive attribute comment with several words"\n  }',
  journey: 'journey\n  section Delivery\n    A very descriptive journey task with several words: 4: Agent',
  architecture: 'architecture-beta\n  service api(server)[A very descriptive architecture service label with several words]',
  xychart: 'xychart-beta\n  title A very descriptive chart title with several words\n  x-axis [Alpha, Beta]\n  bar [1, 2]',
  pie: 'pie\n  "A very descriptive pie slice label with several words" : 2\n  "Short" : 1',
  quadrant: 'quadrantChart\n  title A very descriptive quadrant title with several words\n  A very descriptive point label with several words: [0.3, 0.4]',
  gantt: 'gantt\n  dateFormat YYYY-MM-DD\n  section Delivery\n  A very descriptive gantt task with several words :a, 2026-01-01, 1d',
  mindmap: 'mindmap\n  root[A very descriptive mindmap root label with several words]',
  gitgraph: 'gitGraph\n  commit id:"base" msg:"A very descriptive commit message with several words"',
  radar: 'radar-beta\n  title A descriptive radar comparison\n  axis quality["A descriptive quality axis"], speed["Speed"], cost["Cost"]\n  curve now["A descriptive current curve"]{4, 3, 2}\n  max 5',
  sankey: 'sankey-beta\n  A very descriptive sankey source label with several words,A very descriptive sankey target label with several words,42',
}

describe('targetWidth hard terminal contract', () => {
  test('fits a long mixed-width flowchart', () => {
    const source = 'flowchart TD\n  A["日本語 👩‍💻 descriptive label with many words"] --> B["Done"]'
    const output = renderMermaidASCII(source, { targetWidth: 32, colorMode: 'none' })
    expect(outputWidth(output)).toBeLessThanOrEqual(32)
    expect(output).toContain('日本語')
    expect(output).toContain('👩‍💻')
    const visible = output.replace(/[│\s-]/g, '')
    expect(visible).toContain('descriptivelabelwithmanywords')
    expect(output).toContain('Done')
  })

  test('every registered family shrinks a feasible long label below natural width', () => {
    expect(Object.keys(LONG_FEASIBLE_SOURCE).sort()).toEqual(Object.keys(METAMORPHIC_FAMILIES).sort())
    for (const entry of Object.values(METAMORPHIC_FAMILIES)) {
      const source = LONG_FEASIBLE_SOURCE[entry.family]
      const naturalWidth = outputWidth(renderMermaidASCII(source, { colorMode: 'none' }))
      const candidates = [...new Set([naturalWidth - 1, ...[0.9, 0.8, 0.7, 0.6, 0.5].map(ratio => Math.max(2, Math.floor(naturalWidth * ratio)))])].filter(bound => bound > 1 && bound < naturalWidth)
      let fitted: { bound: number; width: number; output: string } | undefined
      for (const bound of candidates) {
        try {
          const output = renderMermaidASCII(source, { targetWidth: bound, colorMode: 'none' })
          const width = outputWidth(output)
          if (width < naturalWidth && width <= bound) {
            fitted = { bound, width, output }
            break
          }
        } catch (error) {
          expect(error, entry.family).toBeInstanceOf(AsciiWidthError)
        }
      }
      expect(fitted, `${entry.family}: natural width ${naturalWidth}`).toBeDefined()
      expect(fitted!.output.toLowerCase(), `${entry.family}: constrained output preserves its distinctive label`).toContain('descriptive')
    }
  })

  test('every registered family returns the typed diagnostic below minimum geometry', () => {
    for (const entry of Object.values(METAMORPHIC_FAMILIES)) {
      try {
        renderMermaidASCII(LONG_FEASIBLE_SOURCE[entry.family], { targetWidth: 1, colorMode: 'none' })
        throw new Error(`${entry.family} unexpectedly fit one terminal cell`)
      } catch (error) {
        expect(error, entry.family).toBeInstanceOf(AsciiWidthError)
        expect(error, entry.family).toMatchObject({
          code: 'ASCII_TARGET_WIDTH_IMPOSSIBLE',
          requestedWidth: 1,
          family: entry.family,
        })
      }
    }
  })

  test('auto-fits long labels in sequence, Class, ER, Pie, Quadrant and State notes', () => {
    const fixture = (name: string) => readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures', name), 'utf8')
    const cases = [
      // A note beside a state with four labelled self-loops on its face.
      ['state', fixture('nullean-mermaider-49.mmd'), 80, 'FirewallService'],
      // Notes wrapped narrower than half the target where the drawing needs
      // it: 71 is the narrowest fit, with the loops nested in authored order.
      ['state', fixture('nullean-mermaider-49.mmd'), 71, 'FirewallService'],
      ['state', fixture('mermaid-2775.mmd'), 120, 'Uppercase'],
      // Its rooms, one above a state and one below the next, share the gap between them.
      ['state', fixture('mermaid-2775.mmd'), 60, 'Uppercase'],
      [
        'sequence',
        `sequenceDiagram
  participant A as Extremely descriptive participant label
  participant B as Another descriptive participant label
  A->>B: an extremely descriptive message label`,
        60,
        'descriptive',
      ],
      [
        'class',
        `classDiagram
  class A {
    +anExtremelyDescriptiveMethodNameWithUnicode日本語()
  }`,
        40,
        '日本語',
      ],
      [
        'er',
        `erDiagram
  A {
    string descriptiveAttributeName PK "an extremely descriptive comment 日本語"
  }`,
        44,
        '日本語',
      ],
      [
        'pie',
        `pie
  "An extremely descriptive pie slice label 日本語" : 2
  "Short" : 1`,
        52,
        '日本語',
      ],
      [
        'quadrant',
        `quadrantChart
  title An extremely descriptive quadrant title 日本語
  A very descriptive point label 日本語: [0.2, 0.3]`,
        50,
        '日本語',
      ],
    ] as const
    for (const [family, source, targetWidth, token] of cases) {
      const output = renderMermaidASCII(source, { targetWidth, colorMode: 'none' })
      expect(outputWidth(output), family).toBeLessThanOrEqual(targetWidth)
      expect(output, family).toContain(token)
    }
  })

  test('State notes under a target width fit and certify, or raise the width error', () => {
    const cases: Array<[string, number]> = [
      // Generated: a note on a composite, and on states inside it, whose
      // narrower wraps fit 60 columns only by painting a note over a frame.
      [`stateDiagram-v2
direction BT
S0 --> S1
S0 --> C2
state C2 {
  S3 --> S4 : t0
  S4 --> S5 : t1
  S5 --> S6
  --
  S7 --> S8
  S8 --> S9
}
note right of C2 : a note
note left of S6 : a note
note right of S4 : x`, 60],
      [`stateDiagram-v2
direction BT
S0 --> S1
S0 --> S0 : a long loop label
S1 --> C2
state C2 {
  S3 --> S4
  S4 --> S5
  S5 --> S3 : back
  S4 --> C6
  state C6 {
    S7 --> S8
    S8 --> S9
    S9 --> S10
    --
    S11 --> S12 : t0
    S12 --> S13 : t1
    S13 --> S14 : t2
  }
}
C2 --> S0
note left of S14 : x
note left of S13 : 注释 宽字符 😀`, 60],
      // Generated: a note wider than its state, the columns it spills from
      // widened by a composite's: its room was once narrower than the note,
      // which was painted off the canvas.
      [`stateDiagram-v2
direction LR
state C2 {
  S3 --> S4
  S3 --> C5
  state C5 {
    S8 --> S9
  }
}
note left of S0 : 全角文字の長い注釈テキスト`, 60],
      [`stateDiagram-v2
direction LR
S0 --> S1
S1 --> C2
state C2 {
  S3 --> S4
  S3 --> C5
  state C5 {
    S6 --> S7
    --
    S8 --> S9
  }
}
C2 --> S1
note left of S4 : mid
note left of S0 : 全角文字の長い注釈テキスト`, 40],
    ]
    for (const [source, targetWidth] of cases) {
      let rendered: ReturnType<typeof renderMermaidASCIIWithReceipt> | undefined
      try {
        rendered = renderMermaidASCIIWithReceipt(source, { targetWidth, colorMode: 'none' })
      } catch (error) {
        expect(error, source).toBeInstanceOf(AsciiWidthError)
      }
      if (rendered) expect(rendered.receipt.layoutCertification?.status, rendered.text).toBe('passed')
    }
  })

  test('the required width a width error reports is one the same request renders at', () => {
    // Real diagrams whose first measurement does not fit when requested: a
    // wider bound lays them out again, and that layout needs more.
    const official = new Map(officialDiagrams().map(diagram => [diagram.id, diagram.source]))
    const fixture = (name: string) => readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures', name), 'utf8')
    const cases: Array<[string, string, number]> = [
      ['state nullean/mermaider#49', fixture('nullean-mermaider-49.mmd'), 60],
      ['flowchart #111', official.get('official/flowchart:flowchart.md#111')!, 40],
      ['swimlane #9', official.get('official/swimlane:swimlanes.md#9')!, 40],
      ['C4 #0', official.get('official/c4:c4.md#0')!, 80],
      ['architecture #0', official.get('official/architecture:architecture.md#0')!, 40],
      ['eventmodeling #3', official.get('official/eventmodeling:eventmodeling.md#3')!, 60],
    ]
    for (const [name, source, targetWidth] of cases) {
      expect(source, name).toBeDefined()
      let error: unknown
      try { renderMermaidASCII(source, { targetWidth, colorMode: 'none' }) } catch (thrown) { error = thrown }
      expect(error, name).toBeInstanceOf(AsciiWidthError)
      const { requestedWidth, requiredWidth } = error as AsciiWidthError
      expect(requestedWidth, name).toBe(targetWidth)
      expect(requiredWidth, name).toBeGreaterThan(targetWidth)
      const output = renderMermaidASCII(source, { targetWidth: requiredWidth, colorMode: 'none' })
      expect(outputWidth(output), name).toBeLessThanOrEqual(requiredWidth)
    }
  })

  test('a width search that spends the cell budget reports the width it measured', () => {
    // mermaid#6337 at padding 12: the first render leaves little of the
    // request's cell budget, so its verification renders run out of it.
    // Running out is not "does not fit": 855 draws, a wider width is wrong.
    const source = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-6337.mmd'), 'utf8')
    let error: unknown
    try { renderMermaidASCII(source, { boxBorderPadding: 12, targetWidth: 200, colorMode: 'none' }) } catch (thrown) { error = thrown }
    expect(error).toBeInstanceOf(AsciiWidthError)
    expect((error as AsciiWidthError).requiredWidth).toBe(855)
  }, 30_000)

  test('measures HTML color output after renderer-owned escaping', () => {
    for (const [label, targetWidth] of [
      ['Tom & Jerry', 9],
      ['A < B > C', 7],
    ] as const) {
      const source = `flowchart TD\n  A["${label}"]`
      const plain = renderMermaidASCII(source, { targetWidth, colorMode: 'none' })
      const html = renderMermaidASCII(source, { targetWidth, colorMode: 'html' })
      expect(htmlDisplayWidth(html), label).toBe(outputWidth(plain))
      expect(htmlDisplayWidth(html), label).toBeLessThanOrEqual(targetWidth)
    }
  })

  test('throws a typed actionable error instead of exceeding an impossible bound', () => {
    expect(() => renderMermaidASCII('flowchart TD\n  A[🙂]', { targetWidth: 1 })).toThrow(AsciiWidthError)
    try {
      renderMermaidASCII('flowchart TD\n  A[🙂]', { targetWidth: 1 })
      throw new Error('expected targetWidth failure')
    } catch (error) {
      expect(error).toBeInstanceOf(AsciiWidthError)
      const widthError = error as AsciiWidthError
      expect(widthError.code).toBe('ASCII_TARGET_WIDTH_IMPOSSIBLE')
      expect(widthError.requestedWidth).toBe(1)
      expect(widthError.requiredWidth).toBeGreaterThan(1)
      expect(widthError.family).toBe('flowchart')
      expect(widthError.reason).toBe('UNBREAKABLE_GRAPHEME')
    }
  })

  test('is available through the hardened Code Mode SDK facade', () => {
    const sdk = createTracingMermaid()
    const output = sdk.renderMermaidASCII('flowchart TD\n  A["Code Mode long label"] --> B', {
      targetWidth: 24,
    })
    expect(outputWidth(output)).toBeLessThanOrEqual(24)
    for (const word of ['Code', 'Mode', 'long', 'label', ' B ']) expect(output).toContain(word)
    try {
      sdk.renderMermaidASCII('flowchart TD\n  A[🙂]', { targetWidth: 1 })
      throw new Error('expected width failure')
    } catch (error) {
      expect(error).toMatchObject({
        code: 'ASCII_TARGET_WIDTH_IMPOSSIBLE',
        requestedWidth: 1,
        family: 'flowchart',
      })
    }
  })

  test('rejects ambiguous maxWidth plus targetWidth with the canonical policy error', () => {
    expect(() => renderMermaidASCII('flowchart TD\n  A', { maxWidth: 40, targetWidth: 40 })).toThrow(TerminalOutputPolicyError)
  })
})
