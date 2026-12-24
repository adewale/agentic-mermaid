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
import { basaltGraphKitSelection, selectBasaltGraphKit } from '../render-options-snapshot.ts'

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

  test('unused declarations cannot hide invalid colors from render or verify', () => {
    for (const [source, named] of [
      ['flowchart TD\n  A --> B\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
      ['flowchart TD\n  A --> B\n  style Z fill:notacolor', 'style Z: fill "notacolor"'],
      ['flowchart TD\n  A --> B\n  linkStyle 99 stroke:notacolor', 'linkStyle 99: stroke "notacolor"'],
      ['stateDiagram-v2\n  A --> B\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
      ['classDiagram\n  class A\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
      ['erDiagram\n  A ||--o{ B : has\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
    ] as const) {
      expect(() => renderMermaidSVG(source), source).toThrow(named)
      expect(() => renderMermaidASCII(source, { useAscii: true }), source).toThrow(named)
      const result = verifyMermaid(source)
      expect(result.ok, source).toBe(false)
      expect(result.warnings.some(warning => warning.code === 'RENDER_FAILED' && warning.reason?.includes(named)), source).toBe(true)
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

  test('async browser SVG refuses invalid paint in every affected family', async () => {
    for (const { directive, make } of SOURCES) {
      const source = make('notacolor')
      const named = `${directive}: ${directive.startsWith('linkStyle') ? 'stroke' : 'fill'} "notacolor" is not a CSS color`
      await expect(renderMermaidSVGAsync(source), source).rejects.toThrow(named)
    }
    for (const [source, named] of [
      ['flowchart TD\n  A --> B\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
      ['flowchart TD\n  A --> B\n  linkStyle 99 stroke:notacolor', 'linkStyle 99: stroke "notacolor"'],
      ['stateDiagram-v2\n  A --> B\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
      ['classDiagram\n  class A\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
      ['erDiagram\n  A ||--o{ B : has\n  classDef unused fill:notacolor', 'classDef unused: fill "notacolor"'],
    ] as const) {
      await expect(renderMermaidSVGAsync(source), source).rejects.toThrow(named)
    }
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
// the style is checked, on the default path and with the graph-kit switch on
// (AM_TEST_BACKEND=basalt), instead of crashing (1.7e308px) or drawing (2e6px).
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

// A writer is no place to meet an authored value first: Basalt's threw an
// internal error for a stroke width the other pipeline wrote out as authored.
describe('authored style values are settled before any writer', () => {
  const PLACES = {
    style: (paint: string) => `flowchart TD\n  A[Box] --> B\n  style A ${paint}`,
    classDef: (paint: string) => `flowchart TD\n  A[Box]:::c --> B\n  classDef c ${paint}`,
    linkStyle: (paint: string) => `flowchart TD\n  A[Box] -->|go| B\n  linkStyle 0 ${paint}`,
    subgraph: (paint: string) => `flowchart TD\n  subgraph G [Group]\n    A[Box] --> B\n  end\n  style G ${paint}`,
    'state class': (paint: string) => `stateDiagram-v2\n  A --> B\n  classDef c ${paint}\n  class A c`,
  }
  const HOSTILE = ['url(#zq)', 'expression(41)', 'calc(41px * 2)', '1e999', '-41px', '41em', '41%', 'zqx', '1px zqx']
  const surfaces = (source: string): unknown[] => [
    () => renderMermaidSVG(source), () => renderMermaidSVG(source, { security: 'strict' }), () => renderMermaidSVG(source, { style: 'hand-drawn' }),
    () => renderMermaidASCII(source), () => JSON.stringify(verifyMermaid(source).layout),
  ].map(draw => { try { return draw() } catch (error) { return `${(error as { code?: string }).code}: ${(error as Error).message}` } })
  const onBoth = (source: string): unknown[] => {
    const selected = basaltGraphKitSelection()
    try {
      const [current, basalt, kit] = (['current', 'flowchart-state', 'kit'] as const).map(selection => { selectBasaltGraphKit(selection); return surfaces(source) })
      expect(basalt, source).toEqual(current)
      expect(kit, source).toEqual(current)
      return basalt!
    } finally { selectBasaltGraphKit(selected) }
  }
  const reported = (source: string, value: string): boolean => verifyMermaid(source).warnings.some(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.message.includes(value))

  test.each(['fill', 'stroke', 'color'])('%s refuses a hostile value by name on every surface', property => {
    for (const make of Object.values(PLACES)) for (const value of HOSTILE) {
      for (const answer of onBoth(make(`${property}:${value}`)).slice(0, 4)) expect(answer).toStartWith('INVALID_STYLE_COLOR: ')
    }
  })

  test.each(['stroke-width', 'stroke-dasharray', 'rx', 'opacity', 'font-size', 'font-weight', 'font-style'])('%s draws as if a hostile value were not written', property => {
    for (const [place, make] of Object.entries(PLACES)) for (const value of HOSTILE) {
      const source = make(`fill:#f96,${property}:${value}`)
      expect(onBoth(source), source).toEqual(surfaces(make('fill:#f96')))
      // An opacity or a font size is not drawn whatever its value, a State
      // outline takes no dash or radius, and a link no dash.
      if (property === 'stroke-width' || (property === 'stroke-dasharray' && !['linkStyle', 'state class'].includes(place))) expect(reported(source, value), source).toBe(true)
    }
  })

  test('a width whose meaning is clear draws, and an invalid one leaves the class width in place', () => {
    for (const make of Object.values(PLACES)) {
      const widths = (value: string): unknown => onBoth(make(`stroke-width:${value}`))
      for (const value of ['calc(1px + 2px)', 'calc(5px - 1px - 1px)', '3PX', '3.']) expect(widths(value), value).toEqual(widths('3'))
      expect(widths('3px !important')).toEqual(widths('3px'))
      for (const value of ['calc(1px + 2)', 'calc(1px+2px)', '0x10', 'calc(1px - 2px)']) expect(widths(value), value).toEqual(widths('zqx'))
    }
    const both = 'flowchart TD\n  A[Box]:::c --> B\n  classDef c stroke-width:5px\n  style A stroke-width:zqx'
    expect(onBoth(both)).toEqual(surfaces('flowchart TD\n  A[Box]:::c --> B\n  classDef c stroke-width:5px'))
  })

  // Every other family that draws authored styles: where it takes them, the
  // properties it draws beyond fill, each with a value it draws, and the
  // hostile values its grammar lets through.
  const TOKENS = ['zqx', '-41px', '41em', '5 5zqx'], ANY = [...TOKENS, 'url(#zq)', 'url(https://zq.invalid/a)', 'var(--zq)', '41%', '"><script>zq</script>']
  const LINE = { 'stroke-width': '7px', 'stroke-dasharray': '9 7' }, TEXT = { ...LINE, 'font-size': '29px', 'font-weight': '900' }
  const FAMILIES: Record<string, { places: Record<string, (paint: string) => string>; draws: Record<string, string>; hostile: string[] }> = {
    class: { draws: LINE, hostile: ANY, places: {
      style: paint => `classDiagram\n  class A\n  style A ${paint}`, classDef: paint => `classDiagram\n  class A:::c\n  classDef c ${paint}` } },
    er: { draws: LINE, hostile: ANY, places: {
      style: paint => `erDiagram\n  A ||--o{ B : has\n  style A ${paint}`, classDef: paint => `erDiagram\n  A:::c ||--o{ B : has\n  classDef c ${paint}` } },
    block: { draws: TEXT, hostile: ANY, places: {
      style: paint => `block-beta\n  A B\n  style A ${paint}`, classDef: paint => `block-beta\n  A B\n  classDef c ${paint}\n  class A c` } },
    requirement: { draws: TEXT, hostile: [...TOKENS, 'url(#zq)', 'url(https://zq.invalid/a)', 'var(--zq)'], places: {
      style: paint => `requirementDiagram\nrequirement r {\nid: 1\ntext: t\n}\nstyle r ${paint}`, classDef: paint => `requirementDiagram\nrequirement r {\nid: 1\ntext: t\n}\nclassDef c ${paint}\nclass r c` } },
    swimlane: { draws: LINE, hostile: ANY, places: { style: paint => `swimlane-beta\nsubgraph L\nA --> B\nend\nstyle A ${paint}` } },
    treemap: { draws: { 'stroke-width': '7px' }, hostile: ANY, places: { classDef: paint => `treemap-beta\n"a"\n  "b": 10:::c\nclassDef c ${paint}` } },
    venn: { draws: { 'stroke-width': '7', 'fill-opacity': '0.37' }, hostile: TOKENS, places: {
      style: paint => `venn-beta\nset A\nset B\nunion A,B\nstyle A ${paint}`, union: paint => `venn-beta\nset A\nset B\nunion A,B\nstyle A,B ${paint}` } },
  }

  test.each(Object.entries(FAMILIES))('%s draws as if a hostile value were not written, and says so', (family, { places, draws, hostile }) => {
    for (const make of Object.values(places)) {
      const without = surfaces(make('fill:#f96'))
      expect(without[0], family).toStartWith('<svg')
      for (const [property, drawn] of Object.entries(draws)) {
        const authored = make(`fill:#f96,${property}:${drawn}`)
        expect(onBoth(authored)[0], authored).not.toBe(without[0])
        for (const value of hostile) {
          const source = make(`fill:#f96,${property}:${value}`)
          // Terminal output names authored styles it projects, so only the
          // drawings are compared here.
          expect(onBoth(source).slice(0, 3), source).toEqual(without.slice(0, 3))
          const { ok, warnings } = verifyMermaid(source)
          expect(ok, source).toBe(true)
          expect(warnings.filter(warning => 'syntax' in warning && warning.syntax === `style_${property.replaceAll('-', '_')}`), source).toHaveLength(1)
        }
      }
      for (const property of ['fill', 'stroke', 'color']) {
        for (const answer of onBoth(make(`${property}:41em`)).slice(0, 3)) expect(answer, `${family} ${property}`).toStartWith('INVALID_STYLE_COLOR: ')
      }
    }
  })

  test('an ignored value leaves the class value in place, and stays in the source', () => {
    for (const [make, property, value] of [
      [(style: string) => `block-beta\n  A B\n  classDef c stroke-dasharray:9 7,font-size:29px\n  class A c\n  style A fill:#f96${style}`, 'font-size', '-41px'],
      [(style: string) => `block-beta\n  A B\n  classDef c stroke-dasharray:9 7\n  class A c\n  style A fill:#f96${style}`, 'stroke-dasharray', 'zqx'],
      [(style: string) => `classDiagram\n  class A:::c\n  classDef c stroke-dasharray:9 7\n  style A fill:#f96${style}`, 'stroke-dasharray', 'zqx'],
      [(style: string) => `erDiagram\n  A:::c ||--o{ B : has\n  classDef c stroke-dasharray:9 7\n  style A fill:#f96${style}`, 'stroke-dasharray', 'zqx'],
      [(style: string) => `requirementDiagram\nrequirement r {\nid: 1\ntext: t\n}\nclassDef c font-weight:900\nclass r c\nstyle r fill:#f96${style}`, 'font-weight', 'zqx'],
    ] as const) {
      const source = make(`,${property}:${value}`)
      expect(onBoth(source)[0], source).toBe(surfaces(make(''))[0])
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok && serializeMermaid(parsed.value), source).toContain(`${property}:${value}`)
    }
  })

  test('Gantt draws its today line without a hostile value, and names the property', () => {
    const today = (paint: string) => `gantt\n  dateFormat YYYY-MM-DD\n  todayMarker stroke:#f00${paint}\n  section S\n  t :a, 2024-01-01, 3d`
    const draw = (paint: string): string => renderMermaidSVG(today(paint), { ganttToday: '2024-01-02' })
    for (const [property, drawn] of Object.entries({ 'stroke-width': '7px', 'stroke-dasharray': '9 7', opacity: '0.37' })) {
      expect(draw(`,${property}:${drawn}`)).not.toBe(draw(''))
      for (const value of ['zqx', '-41px', '41em', '5 5zqx', 'url(#zq)', 'var(--zq)']) {
        expect(draw(`,${property}:${value}`), `${property}:${value}`).toBe(draw(''))
        expect(verifyMermaid(today(`,${property}:${value}`)).warnings).toContainEqual(expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field: `todayMarker.${property}` }))
      }
    }
  })
})
