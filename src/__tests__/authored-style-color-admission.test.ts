import { describe, expect, test } from 'bun:test'

import { renderMermaidASCII, renderMermaidSVG } from '../index.ts'
import { renderMermaidSVGAsync } from '../browser-lazy.ts'
import { buildMermaid, parseRegisteredMermaid, SceneValidationError, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { renderMermaidPNG } from '../agent/png.ts'
import { runBatchLine } from '../cli/index.ts'
import { handleHostedRequest } from '../mcp/hosted-server.ts'
import { projectRenderErrorDiagnostic } from '../render-error-diagnostic.ts'
import { drawableAuthoredCssPaint } from '../shared/css-color.ts'
import { tryParseCssColor } from '../shared/color-math.ts'
import '../basalt/graph-kit.ts'
import { withSceneDrawing } from './helpers/scene-drawing.ts'
import { withRenderStageObserver } from '../render-stages.ts'

const INVALID = [
  'notacolor', 'constructor', '__proto__', 'rgb(x)', 'rgb(1oops,2,3)',
  'rgba(1,2,3,0.5junk)', 'hsl(120,50%oops,50%)', '#12345',
  'rgb(1 2 3 / .5 / junk)', 'hsl(120 50% 50% / .5 / junk)',
  'rgb(1 2 3 .5)', 'hsl(120 50% 50% .5)',
  'rgb(1,20%,3)', 'rgba(1,20%,3,.5)',
  'rgb(1. 2 3)', 'rgb(1.e2 2 3)', 'hsl(120. 50% 50%)',
  'rgb(1, 2, 3 / .5)', 'hsl(120, 50%, 50% / .5)',
  'hsl(1e308turn,50%,50%)',
  'hwb(120 0% 0%)', 'color-mix(in srgb, red, blue)', 'url(#a)',
] as const

const SOURCES = [
  { directive: 'style A', make: (value: string) => `flowchart TD\n  A --> B\n  style A fill:${value}` },
  { directive: 'classDef hot', make: (value: string) => `flowchart TD\n  A:::hot --> B\n  classDef hot fill:${value}` },
  { directive: 'linkStyle 0', make: (value: string) => `flowchart TD\n  A --> B\n  linkStyle 0 stroke:${value}` },
  { directive: 'classDef hot', make: (value: string) => `stateDiagram-v2\n  A --> B\n  classDef hot fill:${value}\n  class A hot` },
  { directive: 'style A', make: (value: string) => `classDiagram\n  class A\n  style A fill:${value}` },
  { directive: 'style A', make: (value: string) => `erDiagram\n  A ||--o{ B : has\n  style A fill:${value}` },
] as const

describe('authored style color admission (#303, source/typed slice)', () => {
  test('distinguishes real colors from safe-looking words and malformed functions', () => {
    for (const value of INVALID) expect(drawableAuthoredCssPaint(value), value).toBeUndefined()
    for (const value of ['red', '#f96', '#3b82', '#112233', '#11223380', 'rgb(1,2,3)', 'rgba(1,2,3,.5)', 'rgb(300,0,0)', 'rgb(-1 0 0)', 'rgba(255,0,0,2)', 'hsl(120,50%,50%)', 'hsl(120 100 50)', 'hsl(120 150% 50%)', 'hsl(120 100% 150%)', 'transparent', 'currentColor', 'var(--brand)']) {
      expect(drawableAuthoredCssPaint(value), value).toBe(value)
    }
    expect(tryParseCssColor('rgb(300,0,0)')).toEqual([255, 0, 0, 1])
    expect(tryParseCssColor('rgba(255,0,0,2)')).toEqual([255, 0, 0, 1])
    expect(tryParseCssColor('hsl(120 100 50)')).toEqual([0, 255, 0, 1])
    for (const value of ['rgb(300,0,0)', 'rgba(255,0,0,2)', 'hsl(120 100 50)', 'hsl(120 150% 50%)']) {
      expect(() => renderMermaidSVG(SOURCES[0]!.make(value)), value).not.toThrow()
    }
    expect(drawableAuthoredCssPaint('none', true)).toBe('none')
    expect(drawableAuthoredCssPaint('none', false)).toBeUndefined()
    expect(tryParseCssColor('constructor')).toBeNull()
    expect(tryParseCssColor('rgb(1oops,2,3)')).toBeNull()
    expect(tryParseCssColor('rgb(1 2 3 / .5 / junk)')).toBeNull()
    expect(tryParseCssColor('hsl(120 50% 50% / .5 / junk)')).toBeNull()
    expect(tryParseCssColor('hsl(1e308turn,50%,50%)')).toBeNull()
    expect(tryParseCssColor('rgb(1,20%,3)')).toBeNull()
    expect(tryParseCssColor('#3b82')).toEqual([0x33, 0xbb, 0x88, 0x22 / 255])
  })

  test('every affected graphical source placement refuses the offending value by directive and property', () => {
    for (const { directive, make } of SOURCES) {
      for (const value of INVALID) {
        const source = make(value)
        const named = `${directive}: ${directive.startsWith('linkStyle') ? 'stroke' : 'fill'} ${JSON.stringify(value)} is not a CSS color`
        expect(() => renderMermaidSVG(source)).toThrow(named)
        expect(() => renderMermaidASCII(source, { useAscii: true })).toThrow(named)
        expect(() => renderMermaidASCII(source, { useAscii: false })).toThrow(named)
      }
    }
  })

  test('verify exposes the same reason, and PNG refuses before drawing a misleading node', () => {
    const source = SOURCES[0]!.make('notacolor')
    expect(verifyMermaid(source).warnings).toEqual([
      { code: 'RENDER_FAILED', reason: expect.stringContaining('style A: fill "notacolor" is not a CSS color'), origin: 'source' },
    ])
    expect(() => renderMermaidPNG(source)).toThrow('style A: fill "notacolor" is not a CSS color')
    for (const colorMode of ['none', 'ansi16', 'ansi256', 'truecolor', 'html'] as const) {
      expect(() => renderMermaidASCII(source, { colorMode })).toThrow('style A: fill "notacolor" is not a CSS color')
    }
  })

  // Owner decision 89: a value that applies to nothing drawn cannot change the
  // drawing, so it is drawn, exactly as without its directive, and reported.
  const CHART = 'quadrantChart\nA: [0.3, 0.6]', REQUIREMENT = 'requirementDiagram\nrequirement r {\nid: 1\ntext: t\n}', TREEMAP = 'treemap-beta\n"a"\n  "b": 10'
  const UNUSED: [base: string, directive: string, field: string][] = [
    ['flowchart TD\n  A --> B', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    ['flowchart TD\n  A --> B', 'classDef unused fill:url(#a)', 'classDef unused.fill'],
    ['flowchart TD\n  A --> B', 'classDef unused stroke-width:2e6px', 'classDef unused.stroke-width'],
    ['flowchart TD\n  A --> B', 'classDef unused stroke-width:zqx', 'classDef unused.stroke-width'],
    ['flowchart TD\n  A --> B', 'linkStyle 99 stroke:notacolor', 'linkStyle 99.stroke'],
    ['flowchart TD\n  A', 'linkStyle default stroke:notacolor', 'linkStyle default.stroke'],
    ['stateDiagram-v2\n  A --> B', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    ['stateDiagram-v2\n  A --> B', 'style Z fill:notacolor', 'style Z.fill'],
    ['swimlane-beta\nsubgraph L\nA --> B\nend', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    ['agentflow-beta\nA[a] --> B[b]', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    ['classDiagram\n  class A', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    ['erDiagram\n  A ||--o{ B : has', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    ['stateDiagram-v2\n  [*] --> [*]', 'classDef default fill:notacolor', 'classDef default.fill'],
    ['stateDiagram-v2\n  state f <<fork>>\n  [*] --> f', 'style f fill:notacolor', 'style f.fill'],
    ['flowchart TD\n  G[Box]\n  subgraph G\n  end', 'classDef default fill:notacolor', 'classDef default.fill'],
    ['usecase-beta\nactor A\nactor B\nA --> B', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    [REQUIREMENT, 'classDef unused fill:notacolor', 'classDef unused.fill'],
    [REQUIREMENT, 'classDef unused font-weight:zqx', 'classDef unused.font-weight'],
    ['block-beta\nA B', 'classDef unused fill:notacolor', 'classDef unused.fill'],
    ['block-beta\nspace', 'classDef default font-size:-5px', 'classDef default.font-size'],
    [TREEMAP, 'classDef unused fill:notacolor', 'classDef unused.fill'],
    [CHART, 'classDef unused color: notacolor', 'classDef unused.color'],
    [CHART, 'classDef unused radius: wide', 'classDef unused.radius'],
    ['C4Context\nPerson(a, "A")', 'AddElementTag("x", $bgColor="notacolor")', 'C4 c4-tag-x.fill'],
  ]
  test('a value that applies to nothing drawn is drawn past and reported by verify', () => {
    for (const [base, directive, field] of UNUSED) {
      const source = `${base}\n${directive}`
      expect(renderMermaidSVG(source), source).toBe(renderMermaidSVG(base))
      expect(renderMermaidASCII(source), source).toBe(renderMermaidASCII(base))
      const { ok, warnings } = verifyMermaid(source)
      expect(ok, source).toBe(true)
      const reported = [{ code: 'INEFFECTIVE_CONFIG' as const, field, message: expect.stringContaining('applies to nothing drawn') }]
      expect(warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG'), source).toEqual(reported)
      // A parse with a comment is written back to source, which reads it again.
      const parsed = parseRegisteredMermaid(`${source}\n%% note\n`)
      if (!parsed.ok) throw new Error(source)
      expect(verifyMermaid(parsed.value).warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG'), source).toEqual(reported)
    }
  })

  // One rule read both ways: verify names an unused value exactly when the
  // family refuses it once something drawn uses the class.
  test.each<[string, string, string]>([
    ['flowchart', 'flowchart TD\nA --> B', 'class A hot'],
    ['flowchart edge', 'flowchart TD\nA e1@--> B', 'class e1 hot'],
    ['swimlane', 'swimlane-beta\nsubgraph L\nA --> B\nend', 'class A hot'],
    ['agentflow', 'agentflow-beta\nA[a] --> B[b]', 'class A hot'],
    ['state', 'stateDiagram-v2\nA --> B', 'class A hot'],
    ['class', 'classDiagram\nclass A', 'cssClass "A" hot'],
    ['er', 'erDiagram\nA ||--o{ B : has', 'class A hot'],
    ['usecase', 'usecase-beta\nactor A\nactor B\nA --> B', 'class A hot'],
    ['requirement', REQUIREMENT, 'class r hot'],
    ['block', 'block-beta\nA B', 'class A hot'],
    ['treemap', TREEMAP, ''],
  ])('verify warns of an unused value only where %s refuses it in use', (family, base, use) => {
    const expected: string[] = [], reported: string[] = []
    for (const [property, values] of Object.entries({
      fill: ['notacolor', '#f96'], stroke: ['notacolor', 'none'], color: ['notacolor', 'none'],
      'stroke-width': ['zqx', '-5px', '2e6px', '3px'], 'stroke-dasharray': ['abc', '4 4'],
      'font-size': ['-5px', 'big', '20px'], 'font-weight': ['heavy', 'bolder', '0', 'bold'],
    })) for (const value of values) {
      const classDef = `classDef hot ${property}:${value}`, unused = `${base}\n${classDef}`
      let refused = false
      try { renderMermaidSVG(family === 'treemap' ? `${base}:::hot\n${classDef}` : `${unused}\n${use}`) } catch { refused = true }
      if (refused) expected.push(classDef)
      expect(renderMermaidSVG(unused), unused).toBe(renderMermaidSVG(base))
      if (verifyMermaid(unused).warnings.some(warning => warning.code === 'INEFFECTIVE_CONFIG' && warning.field === `classDef hot.${property}`)) reported.push(classDef)
    }
    expect(reported).toEqual(expected)
    expect(expected.length).toBeGreaterThan(3)
  })

  // As in Mermaid, each of these after the subgraph's `end` styles it, and no
  // name of a subgraph draws a second box.
  test.each<[name: string, lines: string]>([
    ['class', 'subgraph G\nA ||--o{ B : has\nend\nclass G hot'],
    ['style', 'subgraph G\nA ||--o{ B : has\nend\nstyle G fill:#ff0000,stroke:#0000ff,stroke-width:4px'],
    ['classed declaration', 'subgraph G\nA ||--o{ B : has\nend\nG:::hot'],
    ['relationship above it', 'G ||--|| C : has\nsubgraph G\nA ||--o{ B : has\nend\nclass G hot'],
    ['classed relationship end', 'subgraph G\nA ||--o{ B : has\nend\nG:::hot ||--|| C : has'],
  ])('ER %s naming a subgraph paints its frame', (_name, lines) => {
    // `default` styles entities alone, and a style must not leak onto one.
    const source = `erDiagram\n${lines}\nclassDef hot fill:#ff0000,stroke:#0000ff,stroke-width:4px\nclassDef default stroke:#123456`
    const svg = renderMermaidSVG(source), frame = svg.slice(svg.indexOf('data-id="G"'))
    expect(svg.split('data-id="G"')).toHaveLength(2)
    expect(frame.split('\n')[1]).toMatch(/fill="#ff0000".*stroke="#0000ff".*stroke-width="4"/)
    expect(svg.split('#ff0000')).toHaveLength(2)
    expect(verifyMermaid(source)).toMatchObject({ ok: true, warnings: [] })
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(renderMermaidSVG(serializeMermaid(parsed.value))).toBe(svg)
  })

  // Mermaid gives a subgraph no attributes, alias or parent by name, or drops
  // them; verify reports each, and the source is kept whole.
  test.each([
    ['G {\nstring a\nint b\n}', 'subgraph G.attributes'],
    ['G["Other"]', 'subgraph G.alias'],
    ['subgraph H\nG\nend', 'subgraph G.parent'],
  ])('ER %s naming a subgraph reports what it cannot draw', (lines, field) => {
    for (const source of [`erDiagram\nsubgraph G\nA\nend\n${lines}`, `erDiagram\n${lines}\nsubgraph G\nA\nend`]) {
      expect(renderMermaidSVG(source).split('data-id="G"')).toHaveLength(2)
      const { ok, warnings } = verifyMermaid(source)
      expect(ok).toBe(true)
      expect(warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG')).toEqual([expect.objectContaining({ field })])
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      expect(serializeMermaid(parsed.value).trim()).toBe(source)
    }
  })

  test('an ER relationship inside one subgraph does not nest another, and verify says so', () => {
    const source = 'erDiagram\nsubgraph H\nA ||--|| G : x\nG ||--|| A : y\nend\nsubgraph G\nB\nend'
    expect(verifyMermaid(source).warnings).toEqual([expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field: 'subgraph G.parent' })])
  })

  // The first subgraph to close keeps an id, in Mermaid as here.
  test.each([
    ['deeper in the same one', 'subgraph H\nsubgraph K\nsubgraph G\nB\nend\nend\nA ||--|| G : x\nend'],
    ['in a sibling closed earlier', 'subgraph K\nsubgraph G\nB\nend\nend\nsubgraph H\nA ||--|| G : x\nend'],
  ])('verify is silent on an ER relationship to a subgraph %s', (_, lines) => {
    expect(verifyMermaid(`erDiagram\n${lines}`).warnings).toEqual([])
    expect(verifyMermaid(`erDiagram\n${lines.replace(' ||--|| G : x', '\nG')}`).warnings).toEqual([])
  })

  // Mermaid nests each of these subgraphs inside itself and never finishes the
  // layout. Ours draws them where their blocks are.
  test.each([
    ['its own', 'subgraph H\nA ||--|| H : x\nend', [['H', 3]]],
    ['the one around it', 'subgraph P\nsubgraph H\nA ||--|| P : x\nP ||--|| A : y\nend\nend', [['P', 4]]],
    ['each other', 'subgraph H\nA ||--|| G : x\nend\nsubgraph G\nB ||--|| H : x\nend', [['G', 3], ['H', 6]]],
    ['its own, listed', 'subgraph H\nA ||--|| B : x\nH\nend', [['H', 4]]],
  ] as const)('verify reports ER subgraphs that name %s', (_, lines, expected) => {
    const { ok, warnings } = verifyMermaid(`erDiagram\n${lines}`)
    expect(ok).toBe(true)
    expect(warnings.filter(warning => !('syntax' in warning && warning.syntax === 'er_opaque'))).toEqual(expected.map(([id, line]) =>
      expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'er_subgraph_cycle', line, message: expect.stringContaining(`subgraph ${id} `) })))
  })

  test('an authored stroke-width of 0 leaves an ER card and frame without a border', () => {
    const svg = renderMermaidSVG('erDiagram\nsubgraph G\nA\nend\nclassDef thin stroke-width:0\nclass G,A thin')
    const widths = svg.split('\n').filter(line => /data-id="(er-group:G:outline|entity-rect:A)"/.test(line)).map(line => /stroke-width="([^"]*)"/.exec(line)?.[1])
    expect(widths).toEqual(['0', '0'])
  })

  // These lines leave the typed body, so a rewrite drops them; verify says so.
  test.each<[name: string, source: string, reported: object]>([
    ['Requirement style', `${REQUIREMENT}\nstyle Z fill:#ff0000`, { code: 'INEFFECTIVE_CONFIG', field: 'style Z' }],
    // Mermaid stops at the first unknown name, so r is lost with it.
    ['Requirement style list', `${REQUIREMENT}\nstyle Z,r fill:#ff0000`, { code: 'INEFFECTIVE_CONFIG', field: 'style Z,r' }],
    ['Requirement style above its card', `requirementDiagram\nstyle r fill:#ff0000\nrequirement r {\nid: 1\n}`, { code: 'INEFFECTIVE_CONFIG', field: 'style r' }],
    ['Requirement class', `${REQUIREMENT}\nclassDef hot fill:#ff0000\nclass r,Z hot`, { code: 'INEFFECTIVE_CONFIG', field: 'class Z' }],
    ['Requirement class suffix', `${REQUIREMENT}\nclassDef hot fill:#ff0000\nZ:::hot`, { code: 'INEFFECTIVE_CONFIG', field: 'class Z' }],
    ['ER class', 'erDiagram\nA ||--o{ B : has\nclassDef hot fill:#ff0000\nclass A,Z hot', { code: 'INEFFECTIVE_CONFIG', field: 'class Z' }],
    ['ER class above its entity', 'erDiagram\nclass A hot\nA ||--o{ B : has\nclassDef hot fill:#ff0000', { code: 'INEFFECTIVE_CONFIG', field: 'class A' }],
    // As in Mermaid, a class reaches a subgraph only once it has closed.
    ['ER class inside its subgraph', 'erDiagram\nsubgraph G\nclass G hot\nA\nend\nclassDef hot fill:#ff0000', { code: 'INEFFECTIVE_CONFIG', field: 'class G', message: expect.stringContaining('no closed subgraph') }],
    ['ER style inside its subgraph', 'erDiagram\nsubgraph G\nstyle G fill:#ff0000\nA\nend', { code: 'INEFFECTIVE_CONFIG', field: 'style G', message: expect.stringContaining('no closed subgraph') }],
    ['ER style above its subgraph', 'erDiagram\nstyle G fill:#ff0000\nsubgraph G\nA\nend', { code: 'INEFFECTIVE_CONFIG', field: 'style G', message: expect.stringContaining('no closed subgraph') }],
    ['Swimlane linkStyle', 'swimlane-beta\nsubgraph L\nA --> B\nend\nlinkStyle 0,9 stroke:#ff0000', { code: 'UNSUPPORTED_SYNTAX', syntax: 'swimlane_link_style_index', line: 5, message: expect.stringContaining('linkStyle 9 names no link') }],
    ['Swimlane linkStyle curve', 'swimlane-beta\nsubgraph L\nA --> B\nend\nlinkStyle 9 interpolate basis', { code: 'UNSUPPORTED_SYNTAX', syntax: 'swimlane_link_style_index' }],
    ['Agentflow linkStyle', 'agentflow-beta\nA[a] --> B[b]\nlinkStyle 1 stroke:#ff0000', { code: 'UNSUPPORTED_SYNTAX', syntax: 'agentflow_link_style_index', line: 3, message: expect.stringContaining('linkStyle 1 names no link') }],
    // An opaque body, and an index that names a later link.
    ['Swimlane markdown linkStyle', 'swimlane-beta\nsubgraph L\nA["`**x**`"] --> B\nend\nlinkStyle 0,9 stroke:#ff0000', { code: 'UNSUPPORTED_SYNTAX', syntax: 'swimlane_link_style_index', line: 5 }],
    ['Swimlane early linkStyle', 'swimlane-beta\nsubgraph L\nA --> B\nend\nlinkStyle 1 stroke:#ff0000\nB --> A', { code: 'UNSUPPORTED_SYNTAX', syntax: 'swimlane_link_style_index', line: 5, message: expect.stringContaining('comes before the link') }],
    ['Agentflow early linkStyle', 'agentflow-beta\nflow F\nA[a] --> B[b]\nlinkStyle 0,1 stroke:#ff0000\nB --> A\nend', { code: 'UNSUPPORTED_SYNTAX', syntax: 'agentflow_link_style_index', line: 4, message: expect.stringContaining('comes before the link') }],
  ])('verify reports a %s line that reaches nothing above it', (_name, source, reported) => {
    const { ok, warnings } = verifyMermaid(source)
    expect(ok).toBe(true)
    // An opaque body is reported for its own syntax too.
    expect(warnings.filter(warning => !('syntax' in warning) || warning.syntax !== 'flowchart_markdown_string')).toEqual([expect.objectContaining(reported)])
  })

  test('the same value is refused once anything drawn uses it', () => {
    for (const [source, named] of [
      ['flowchart TD\n  A --> B\n  style Z fill:notacolor', 'style Z: fill "notacolor"'],
      ['flowchart TD\n  subgraph G\n  A\n  end\n  classDef hot fill:notacolor\n  class G hot', 'classDef hot: fill "notacolor"'],
      ['erDiagram\nsubgraph G\nA\nend\nclassDef hot fill:notacolor\nclass G hot', 'classDef hot: fill "notacolor"'],
      ['erDiagram\nsubgraph G\nA\nend\nstyle G fill:notacolor', 'style G: fill "notacolor"'],
      ['flowchart TD\n  A --> B\n  classDef default fill:notacolor', 'classDef default: fill "notacolor"'],
      ['stateDiagram-v2\n  A --> B\n  classDef default fill:notacolor', 'classDef default: fill "notacolor"'],
      ['agentflow-beta\nA[a] --> B[b]\nclassDef default fill:notacolor', 'classDef default: fill "notacolor"'],
      ['flowchart TD\n  A e1@--> B\n  classDef hot stroke:notacolor\n  class e1 hot', 'classDef hot: stroke "notacolor"'],
      ['flowchart TD\n  A --> B\n  linkStyle default stroke:notacolor', 'linkStyle default: stroke "notacolor"'],
      ['classDiagram\n  class A\n  classDef default fill:notacolor', 'classDef default: fill "notacolor"'],
      ['erDiagram\n  A ||--o{ B : has\n  classDef default fill:notacolor', 'classDef default: fill "notacolor"'],
      ['usecase-beta\nactor A\nactor B\nA --> B\nclassDef default fill:notacolor', 'classDef default: fill "notacolor"'],
      ['usecase-beta\nactor A\nactor B\nA --> B\nclassDef hot fill:notacolor\nclass A hot', 'classDef hot: fill "notacolor"'],
      [`${REQUIREMENT}\nclassDef default fill:notacolor`, 'classDef default: fill "notacolor"'],
      ['block-beta\nA space\nclassDef default fill:notacolor', 'classDef default: fill "notacolor"'],
      [`${TREEMAP}:::hot\nclassDef hot fill:notacolor`, 'classDef hot: fill "notacolor"'],
      [`${CHART}\nB:::hot: [0.1, 0.2]\nclassDef hot color: notacolor`, 'quadrant classDef hot: color "notacolor"'],
      ['C4Context\nAddElementTag("x", $bgColor="notacolor")\nPerson(a, "A")\nSHOW_LEGEND()', 'C4 c4-tag-x: fill "notacolor"'],
      ['C4Context\nAddElementTag("x", $bgColor="notacolor", $fontColor="#00ff00")\nPerson(a, "A", $tags="x")\nUpdateElementStyle(a, $bgColor="#ff0000")', 'C4 c4-tag-x: fill "notacolor"'],
      ['C4Context\nAddElementTag("x", $bgColor="notacolor")\nAddElementTag("y", $bgColor="#ff0000")\nPerson(a, "A", $tags="x+y")', 'C4 c4-tag-x: fill "notacolor"'],
      ['C4Context\nAddRelTag("x", $lineColor="notacolor", $textColor="#00ff00")\nPerson(a, "A")\nPerson(b, "B")\nRel(a, b, "r", $tags="x")\nUpdateRelStyle(a, b, $lineColor="#ff0000")', 'C4 c4-tag-x: stroke "notacolor"'],
    ] as const) {
      expect(() => renderMermaidSVG(source), source).toThrow(named)
      expect(() => renderMermaidASCII(source, { useAscii: true }), source).toThrow(named)
      const { ok, warnings } = verifyMermaid(source)
      expect(ok, source).toBe(false)
      expect(warnings.some(warning => warning.code === 'RENDER_FAILED' && warning.reason?.includes(named)), source).toBe(true)
      expect(warnings.some(warning => warning.code === 'INEFFECTIVE_CONFIG'), source).toBe(false)
    }
  })

  // Mermaid draws a Class class's paint in statement order, and verify warns
  // where that order makes it draw otherwise than ours; the writer orders
  // classDefs before `style`. Neither admits paint: a refused value is refused
  // by directive in either order and either position, the order warning
  // compares only admitted paint and never names a value, and the writer
  // only orders the lines it already writes, markup still entity-coded.
  test('Class style and classDef order neither admits nor echoes refused paint', () => {
    for (const value of ['notacolor', 'url(#a)', 'rgb(x)', '#f00</style><script>']) {
      for (const [directive, lines] of [
        ['style B', [`  style B fill:${value}`, '  classDef hot fill:#f96']],
        ['style B', ['  classDef hot fill:#f96', `  style B fill:${value}`]],
        ['classDef hot', ['  style B fill:#000', `  classDef hot fill:${value}`]],
        ['classDef hot', [`  classDef hot fill:${value}`, '  style B fill:#000']],
      ] as const) {
        const source = ['classDiagram', '  class B:::hot', ...lines].join('\n')
        const named = `${directive}: fill ${JSON.stringify(value)} is not a CSS color`
        expect(() => renderMermaidSVG(source), source).toThrow(named)
        expect(() => renderMermaidASCII(source, { useAscii: true }), source).toThrow(named)
        const { warnings } = verifyMermaid(source)
        expect(warnings.flatMap(warning => warning.code === 'UNSUPPORTED_SYNTAX' && (/^class_(style_before_classdef|classdef_order)$/.test(warning.syntax) || warning.message.includes(value)) ? [warning] : []), source).toEqual([])
        expect(warnings.some(warning => warning.code === 'RENDER_FAILED' && warning.reason?.includes(named)), source).toBe(true)
        const parsed = parseRegisteredMermaid(source)
        if (!parsed.ok) throw new Error(source)
        const written = serializeMermaid(parsed.value)
        expect(written.split('\n').slice(1, 5).map(line => line.trim().split(/[\s:]+/, 2).join(' ')), source).toEqual(['class B', 'cssClass "B"', 'classDef hot', 'style B'])
        expect(written, source).not.toContain('<')
      }
    }
    // An admitted paint Mermaid draws over is reported by directive and
    // property alone, beside a refused one on the same line.
    const mixed = verifyMermaid('classDiagram\n  class B:::hot\n  style B fill:#000,stroke:url(#a)\n  classDef hot fill:#f96')
    expect(mixed.warnings.map(warning => warning.code === 'UNSUPPORTED_SYNTAX' ? warning.message : warning.code === 'RENDER_FAILED' ? 'RENDER_FAILED' : warning.code)).toEqual([
      'This `style` sets `fill` on B, which `classDef hot` below it also sets through that style class. Ours draws the style\'s (a class\'s own style overrides its style classes); pinned Mermaid draws the later line\'s. Move this line after that classDef.',
      'RENDER_FAILED',
    ])
  })

  test('async browser SVG refuses invalid paint, and draws past unused paint, in every affected family', async () => {
    for (const { directive, make } of SOURCES) {
      const source = make('notacolor')
      const named = `${directive}: ${directive.startsWith('linkStyle') ? 'stroke' : 'fill'} "notacolor" is not a CSS color`
      await expect(renderMermaidSVGAsync(source), source).rejects.toThrow(named)
    }
    for (const [base, directive] of UNUSED) expect(await renderMermaidSVGAsync(`${base}\n${directive}`), directive).toBe(await renderMermaidSVGAsync(base))
  })

  test('typed style mutations refuse the same unknown and malformed colors at build time', () => {
    for (const value of INVALID) {
      const result = buildMermaid('flowchart', [
        { kind: 'add_node', id: 'A', label: 'A' },
        { kind: 'set_node_style', id: 'A', style: `fill:${value}` },
      ])
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_OP')
        expect(result.error.message).toContain(`fill ${JSON.stringify(value)} is not a CSS color`)
      }
    }
  })

  test('Class, ER, and State typed style mutations reject bad paint', () => {
    const results = [
      buildMermaid('class', [
        { kind: 'add_class', id: 'A' },
        { kind: 'set_class_style', class: 'A', style: 'fill:notacolor' },
      ]),
      buildMermaid('class', [{ kind: 'define_class', name: 'hot', style: 'fill:notacolor' }]),
      buildMermaid('er', [
        { kind: 'add_entity', id: 'A' },
        { kind: 'set_entity_style', entity: 'A', style: 'fill:notacolor' },
      ]),
      buildMermaid('er', [{ kind: 'define_class', name: 'hot', style: 'fill:notacolor' }]),
      buildMermaid('state', [
        { kind: 'add_state', id: 'A' },
        { kind: 'set_state_style', id: 'A', style: 'fill:notacolor' },
      ]),
      buildMermaid('state', [{ kind: 'define_class', name: 'hot', style: 'fill:notacolor' }]),
      buildMermaid('state', [
        { kind: 'add_state', id: 'A' },
        { kind: 'add_state', id: 'B' },
        { kind: 'add_transition', from: 'A', to: 'B' },
        { kind: 'set_transition_style', index: 0, style: 'stroke:notacolor' },
      ]),
    ]
    const contexts = ['set_class_style A', 'define_class hot', 'set_entity_style A', 'define_class hot', 'State inline style', 'State class style', 'State transition style']
    for (const [index, result] of results.entries()) {
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_OP')
        expect(result.error.message).toContain(contexts[index]!)
        expect(result.error.message).toContain('"notacolor" is not a CSS color')
      }
    }
  })

  test('CLI and MCP SVG transport preserve only the nominal, named diagnostic', async () => {
    const source = SOURCES[0]!.make('notacolor')
    for (const format of ['svg', 'ascii', 'unicode'] as const) {
      const batch = runBatchLine(JSON.stringify({ op: 'render', format, source }), 0) as { ok: boolean; error: { code: string; message: string; property: string; value: string } }
      expect(batch.ok).toBe(false)
      expect(batch.error).toMatchObject({ code: 'INVALID_STYLE_COLOR', property: 'fill', value: 'notacolor', message: expect.stringContaining('style A: fill "notacolor"') })
    }

    const response = await handleHostedRequest(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'render_svg', arguments: { source } } },
      {
        async execute() { return { ok: true, value: null, logs: [] } },
        async renderPng() { throw new Error('not used by render_svg') },
      },
    )
    const text = (response?.result as { content: Array<{ text: string }> }).content[0]!.text
    const payload = JSON.parse(text) as { ok: boolean; error: { code: string; property: string; value: string } }
    expect(payload).toMatchObject({ ok: false, error: { code: 'INVALID_STYLE_COLOR', property: 'fill', value: 'notacolor' } })

    expect(projectRenderErrorDiagnostic({ code: 'INVALID_STYLE_COLOR', message: 'forged', property: 'fill', value: 'notacolor' }))
      .toEqual({ code: 'RENDER_FAILED', message: 'Rendering failed' })
  })
})

// Review R8-1: node outlines, edge hit strokes and the viewport all read an
// authored width, so one past the Scene extent is refused by directive where
// the style is checked, instead of crashing (1.7e308px) or drawing (2e6px).
describe('authored stroke width bound (R8-1)', () => {
  const WIDTH_SOURCES = [
    { directive: 'style A', make: (value: string) => `flowchart LR\n  A --> B\n  style A stroke-width:${value}` },
    { directive: 'classDef big', make: (value: string) => `flowchart LR\n  A:::big --> B\n  classDef big stroke-width:${value}` },
    { directive: 'classDef big', make: (value: string) => `stateDiagram-v2\n  [*] --> S\n  classDef big stroke-width:${value}\n  class S big` },
    { directive: 'linkStyle 0', make: (value: string) => `flowchart LR\n  A --> B\n  linkStyle 0 stroke-width:${value}` },
    { directive: 'linkStyle default', make: (value: string) => `flowchart LR\n  A --> B\n  linkStyle default stroke-width:${value}` },
    { directive: 'todayMarker', make: (value: string) => `gantt\n  dateFormat YYYY-MM-DD\n  todayMarker stroke-width:${value}\n  section S\n  t :a, 2024-01-01, 3d` },
  ] as const

  test('a width past the Scene extent is a typed source refusal on every surface', () => {
    for (const { directive, make } of WIDTH_SOURCES) {
      for (const value of ['1.7e308px', '2e6px', '1000001']) {
        const source = make(value)
        const named = `${directive}: stroke-width ${JSON.stringify(value)} must not exceed 1000000 user units`
        expect(() => renderMermaidSVG(source), source).toThrow(SceneValidationError)
        expect(() => renderMermaidSVG(source), source).toThrow(named)
        expect(() => renderMermaidASCII(source), source).toThrow(named)
        expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR'), source)
          .toEqual([{ code: 'RENDER_FAILED', reason: expect.stringContaining(named), origin: 'source' }])
      }
      expect(() => renderMermaidSVG(make('1e6px')), directive).not.toThrow()
    }
  })
})

// Owner decision 46: an authored value that cannot be drawn is refused as on
// `main`. Each row is what main (78dc57487) does with VALUES in turn after
// `fill:#f96`: R refuses with SCENE_VALIDATION_FAILED, W by the font-weight's
// name, P in the grammar; `=` draws as if the property were not written, and D
// draws it. T departs: main's untyped RangeError is typed here. So does Venn's
// bare `stroke-width:3px`, which main read as `3 px` and refused; it draws as
// `stroke-width:"3px"` does (docs/project/divergences.md), and the Gantt today
// marker, where main dropped `-5px`, `calc(…)` and `!important` (decision 92).
describe('an authored value that cannot be drawn is refused as on main', () => {
  const VALUES = ['zqx', '-5px', '41em', '50%', '5 5zqx', 'url(#zq)', 'var(--zq)', 'calc(1px + 2px)', '3PX', '3.', '3px !important', '3px', '1.5', 'none', 'bold', '0.5', '4 4']
  const FLOW = { 'stroke-width': 'RRRRRRDRRRRDDRRDR', 'stroke-dasharray': '========DDDDD==DD' }
  const LINK = { 'stroke-width': 'RRRRRRDRRRRDDRRDR', 'stroke-dasharray': '=================' }
  const CARD = { 'stroke-width': '==DDD===DDDDD==DD', 'stroke-dasharray': 'RRRRRRRRRRRRDDRDD' }
  const BLOCK = { 'stroke-width': 'RRRRRRDRRRRDDRRDR', 'stroke-dasharray': 'RRRRRRRRRRRRDDRDD', 'font-size': '=TDDD===DDDDD==DD', 'font-weight': 'WWWWWWWWWDWWDWDWW' }
  const REQUIREMENT = { 'stroke-width': 'RRRPRRDRRPPDPRRPR', 'stroke-dasharray': 'RRRPRRRRRPPRPDRPD', 'font-size': '=TDPD===DPPDP==PD', 'font-weight': 'WWWPWWWWWPPWPWDPW' }
  const VENN = { 'stroke-width': 'RRRPRPPPRPPDDRRDR', 'fill-opacity': 'RRRPRPPPRPPRRRRDR' }
  const NONE = { 'stroke-width': '=================' }
  const TODAY = { 'stroke-width': 'RRRRRRDRRRRDDRRDR', 'stroke-dasharray': 'RRRRRRRRRRRRDDRDD', opacity: 'RRRRRRDRRRRRRRRDR' }
  const ROWS: [string, Record<string, string>, (paint: string) => string][] = [
    ['flowchart style', FLOW, paint => `flowchart TD\nA[Box] --> B\nstyle A ${paint}`],
    ['flowchart classDef', FLOW, paint => `flowchart TD\nA[Box]:::c --> B\nclassDef c ${paint}`],
    ['flowchart subgraph', FLOW, paint => `flowchart TD\nsubgraph G [Group]\nA --> B\nend\nstyle G ${paint}`],
    ['flowchart linkStyle', LINK, paint => `flowchart TD\nA[Box] -->|go| B\nlinkStyle 0 ${paint}`],
    ['flowchart unused classDef', NONE, paint => `flowchart TD\nA[Box] --> B\nclassDef c ${paint}`],
    ['flowchart overridden classDef', NONE, paint => `flowchart TD\nA[Box]:::c --> B\nclassDef c ${paint}\nstyle A stroke-width:3px`],
    ['state class', LINK, paint => `stateDiagram-v2\nA --> B\nclassDef c ${paint}\nclass A c`],
    ['swimlane style', FLOW, paint => `swimlane-beta\nsubgraph L\nA --> B\nend\nstyle A ${paint}`],
    ['swimlane linkStyle', LINK, paint => `swimlane-beta\nsubgraph L\nA --> B\nend\nlinkStyle 0 ${paint}`],
    ['agentflow style', FLOW, paint => `agentflow-beta\nA[a] --> B[b]\nstyle A ${paint}`],
    ['class style', CARD, paint => `classDiagram\nclass A\nstyle A ${paint}`],
    ['class classDef', CARD, paint => `classDiagram\nclass A:::c\nclassDef c ${paint}`],
    ['er style', CARD, paint => `erDiagram\nA ||--o{ B : has\nstyle A ${paint}`],
    ['er classDef', CARD, paint => `erDiagram\nA:::c ||--o{ B : has\nclassDef c ${paint}`],
    ['block style', BLOCK, paint => `block-beta\nA B\nstyle A ${paint}`],
    ['block classDef', BLOCK, paint => `block-beta\nA B\nclassDef c ${paint}\nclass A c`],
    ['requirement style', REQUIREMENT, paint => `requirementDiagram\nrequirement r {\nid: 1\ntext: t\n}\nstyle r ${paint}`],
    ['requirement classDef', REQUIREMENT, paint => `requirementDiagram\nrequirement r {\nid: 1\ntext: t\n}\nclassDef c ${paint}\nclass r c`],
    ['treemap classDef', { 'stroke-width': LINK['stroke-width'] }, paint => `treemap-beta\n"a"\n  "b": 10:::c\nclassDef c ${paint}`],
    ['venn style', VENN, paint => `venn-beta\nset A\nset B\nunion A,B\nstyle A ${paint}`],
    ['venn union style', VENN, paint => `venn-beta\nset A\nset B\nunion A,B\nstyle A,B ${paint}`],
    ['gantt todayMarker', TODAY, paint => `gantt\ndateFormat YYYY-MM-DD\ntodayMarker ${paint}\nsection S\nt :a, 2024-01-01, 3d`],
  ]
  const answer = (draw: () => string): string => {
    try { return draw() } catch (error) {
      const { code, message } = error as { code?: string; message: string }
      if (error instanceof SceneValidationError) return 'R'
      return message.includes('font-weight must be') ? 'W' : code === undefined || code === 'syntax' || code === 'PARSE_FAILED' ? `P ${message}` : `${code}: ${message}`
    }
  }
  const onBothDrawings = (source: string): string => {
    const render = () => answer(() => renderMermaidSVG(source, { ganttToday: '2024-01-02' })), scene = withSceneDrawing(render)
    expect(render(), source).toBe(scene)
    return scene
  }

  test.each(ROWS)('%s', (family, properties, make) => {
    const without = onBothDrawings(make('fill:#f96'))
    expect(without).toStartWith('<svg')
    for (const [property, main] of Object.entries(properties)) {
      const drawn = VALUES.map(value => {
        const source = make(`fill:#f96,${property}:${value}`), svg = onBothDrawings(source)
        const letter = svg === without ? '=' : svg.startsWith('<svg') ? 'D' : svg[0]!
        const { ok, warnings } = verifyMermaid(source)
        expect(ok, source).toBe(letter === '=' || letter === 'D')
        if (!ok) expect(warnings, source).toContainEqual(expect.objectContaining({ code: 'RENDER_FAILED', origin: 'source' }))
        return letter
      }).join('')
      expect(drawn, `${family} ${property}`).toBe(main.replaceAll('T', 'R'))
    }
  })

  test.each<[string, (style: string) => string]>([
    ['block style', style => `block-beta\nA B\nstyle A ${style}`],
    ['block classDef', style => `block-beta\nA B\nclassDef c ${style}\nclass A c`],
    ['requirement style', style => `requirementDiagram\nrequirement r {\nid: 1\n}\nstyle r ${style}`],
    ['requirement classDef', style => `requirementDiagram\nrequirement r {\nid: 1\n}\nclassDef c ${style}\nclass r c`],
  ])('a text size or weight that cannot be measured is refused where it is read, in every output: %s', (_name, make) => {
    for (const style of ['font-size:-5px', 'font-weight:zqx', 'font-weight:0']) {
      const named = new RegExp(`(?:style A|style r|classDef c): ${style.split(':')[0]} `)
      for (const render of [renderMermaidSVG, renderMermaidASCII]) expect(() => render(make(style)), make(style)).toThrow(named)
    }
  })

  // A width Basalt cannot write sends the source to the positioned path. That
  // is decided on the parsed source, so the diagram is still placed and drawn
  // once. Lane layouts place without ELK, so their second pass shows as a
  // second drawing.
  test.each<[string, (width: string) => string]>([
    ['flowchart node', width => `flowchart LR\nA --> B\nstyle B stroke-width:${width}`],
    ['flowchart link', width => `flowchart LR\nA --> B\nlinkStyle 0 stroke-width:${width}`],
    ['flowchart group', width => `flowchart LR\nsubgraph G\nA\nend\nstyle G stroke-width:${width}`],
    ['state class', width => `stateDiagram-v2\n[*] --> S\nclassDef c stroke-width:${width}\nclass S c`],
    ['flowchart in lanes', width => `---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph L\nA\nend\nA --> B\nlinkStyle 0 stroke-width:${width}`],
    ['swimlane', width => `swimlane-beta\nsubgraph L\nA\nend\nA --> B\nstyle B stroke-width:${width}`],
    ['agentflow', width => `agentflow-beta\nA[a] --> B[b]\nstyle B stroke-width:${width}`],
  ])('a width only the positioned path can draw costs one layout: %s', (_name, make) => {
    const passes = (width: string) => {
      const counts = { elk: 0, drawing: 0 }
      withRenderStageObserver(({ stage }) => { if (stage === 'elk' || stage === 'drawing') counts[stage]++ }, () => renderMermaidSVG(`${make(width)}`))
      return counts
    }
    expect(passes('var(--w)')).toEqual(passes('3px'))
  })
})
