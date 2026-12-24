import { renderMultilineText } from '../multiline-utils.ts'
import { expect, test } from 'bun:test'
import { shape, text } from '../scene/marks.ts'
import { sceneNodeSerialization } from '../scene/serialization.ts'
import { inlineResolvedColors } from '../theme.ts'
import { formatSvgNumbers, namespaceSvgIds, compactSvg } from '../svg-postprocess.ts'
import { scopeSvgStyles } from '../svg-style-scope.ts'
import { applyOutputSecurityPolicy } from '../output-security.ts'
import { transformSvgAttributes } from '../svg-structure.ts'


const document = (body: string, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`
const mark = (fill = 'var(--ink)', stroke = 'none') => sceneNodeSerialization(shape({
  id: 'written-security', role: 'node', geometry: { kind: 'rect', x: 1 / 3, y: 2, width: 30, height: 20 },
  paint: { fill, stroke }, attributes: { data: { note: 'stroke= then fill=; var(--ink)' } },
}))
/** The default-mode verdict: what was reported, or why it was refused. */
const outcome = (svg: string): readonly string[] | 'invalid' | 'active' => {
  try { return applyOutputSecurityPolicy(svg).diagnostics.map(item => item.reference) }
  catch (error) { return String(error).includes('invalid SVG document envelope') ? 'invalid' : 'active' }
}

test('inherited parser metadata cannot allow elements inside style text', () => {
  Object.defineProperty(Object.prototype, 'styleStart', { configurable: true, get: () => 0 })
  try {
    const svg = document('<g></g><style><path /></style>')
    expect(outcome(svg)).toBe('invalid')
  } finally { delete (Object.prototype as { styleStart?: number }).styleStart }
})

test('a drawing is admitted unchanged after color, numeric, identity and style projections', () => {
  const raw = document(`<style>svg { --ink: #123456; }</style>${mark()}`)
  const final = compactSvg(scopeSvgStyles(formatSvgNumbers(namespaceSvgIds(inlineResolvedColors(raw, { bg: '#fff', fg: '#111' }), 'written-'))))
  expect(final).toContain('fill="#123456"')
  expect(applyOutputSecurityPolicy(final, 'strict')).toEqual({ svg: final, diagnostics: [] })
})

test('changed attributes are admitted again in lexical diagnostic order', () => {
  const raw = document(mark('url(https://example.com/old-fill)', 'url(https://example.com/old-stroke)'))
  const changed = transformSvgAttributes(raw, attribute => attribute.name === 'fill' ? 'url(https://example.com/new-fill)'
    : attribute.name === 'stroke' ? 'url(https://example.com/new-stroke)' : undefined)
  expect(applyOutputSecurityPolicy(changed, 'default').diagnostics.map(item => item.reference)).toEqual([
    'fill=url(https://example.com/new-fill)', 'stroke=url(https://example.com/new-stroke)',
  ])
  const cleared = transformSvgAttributes(changed, attribute => attribute.name === 'fill' || attribute.name === 'stroke' ? 'none' : undefined)
  expect(applyOutputSecurityPolicy(cleared, 'strict').diagnostics).toEqual([])
  const active = transformSvgAttributes(cleared, attribute => attribute.name === 'fill' ? 'url(javascript:alert(1))' : undefined)
  expect(() => applyOutputSecurityPolicy(active, 'default')).toThrow(/active content/)
})

test('rewrites and document context retain final-byte security admission', () => {
  const emitted = mark('#123456')
  const unsafe = [
    document(emitted.replace(' />', ' onload="alert(1)" />')),
    document(emitted.replace(' />', ' fill="red" />')),
    document(`<g xmlns="urn:other">${emitted}</g>`),
    document(`<foreignObject>${emitted}</foreignObject>`),
    document(emitted).replace('</svg>', ''),
    document(emitted + '\u0000'),
  ]
  expect(unsafe.map(outcome)).toEqual(['active', 'invalid', 'invalid', 'active', 'invalid', 'invalid'])
  const injection = transformSvgAttributes(document(emitted), attribute => attribute.name === 'fill' ? 'red" onload="alert(1)' : undefined)
  expect(() => applyOutputSecurityPolicy(injection, 'default')).toThrow(/active content/)
})

test('styles, comments and namespace references are read as the parser reads them', () => {
  const emitted = mark('#123456')
  const cases: Array<[string, ReturnType<typeof outcome>]> = [
    [document(`<style>.a{fill:url(https://example.com/a)}</style>${emitted}`), ['url(https://example.com/a)']],
    [document(`<style>.a{content:'${emitted}';fill:url(https://example.com/b)}</style>`), 'invalid'],
    [document(`<style/>url(https://example.com/between)<style>none</style>${emitted}`), ['url(https://example.com/between)']],
    [document(`<style-extra>url(https://example.com/prefix)</style-extra><style>none</style>${emitted}`), ['url(https://example.com/prefix)']],
    [document(`<STYLE>.a{fill:url(https://example.com/c)}</STYLE>${emitted}`), ['url(https://example.com/c)']],
    [document(`<style>/* </style> */</style>${emitted}`), 'invalid'],
    [document(`<style>.a{}<style>.b{fill:url(https://example.com/d)}</style>.c{}</style>${emitted}`), 'invalid'],
    [document(`<!--<script/>--><style>/*<!-- url(https://example.com/hidden) -->*/ .a{fill:none}</style>${emitted}`), []],
    [document(emitted, 'xml:base="https://example.com/base"'), ['xml:base=https://example.com/base']],
    [document(`<image href="https://example.com/image"/>${emitted}`), ['https://example.com/image', '<image>']],
    [document(`<animate-extra/>${emitted}`), 'active'],
  ]
  for (const [svg, expected] of cases) expect(outcome(svg)).toEqual(expected)
  expect(() => applyOutputSecurityPolicy(cases[0]![0], 'strict')).toThrow(/strict/)
})

// The walk decides from an attribute's length and first letters whether to
// read its value, so every name that can fetch or run is tried in both cases.
test('every attribute that can fetch or run is read, however its name or value is spelled', () => {
  const css = ['clip-path', 'cursor', 'fill', 'filter', 'marker-end', 'marker-mid', 'marker-start', 'mask', 'stroke', 'style', 'values', 'from', 'to']
  for (const name of [...css, 'href', 'src', 'data', 'xlink:href']) for (const spelled of [name, name.replace(/[a-z]+$/, part => part.toUpperCase())]) {
    const external = css.includes(name) ? ['url(//e.test/a)', '\\75rl(//e.test/a)', '&#117;rl(//e.test/a)', 'url&#40;//e.test/a&#41;', 'url\\28 //e.test/a\\29 ', '@import x'] : ['//e.test/a']
    for (const value of external) expect([spelled, value, outcome(document(`<g ${spelled}="${value}"/>`, 'xmlns:xlink="http://www.w3.org/1999/xlink"'))])
      .toEqual([spelled, value, [css.includes(name) ? `${spelled}=${value}` : value]])
    expect([spelled, outcome(document(`<g ${spelled}="javascript:x"/>`, 'xmlns:xlink="http://www.w3.org/1999/xlink"'))]).toEqual([spelled, 'active'])
  }
  for (const name of ['onload', 'ONLOAD', 'oNz']) expect(outcome(document(`<g ${name}="x"/>`))).toBe('active')
})

// References, `]]>` and `<` are looked for ahead and remembered, so each
// fault stands after harmless ones.
test('a malformed document is refused wherever the fault stands', () => {
  const before = '<g id="a&amp;b" class="]]>">a &lt; b</g>'
  const faults = ['&bad;', '&', ']]>', '<g id="&bad;"/>', '<g id="a<b"/>', '<g id="1"/', '<!-- a--b -->', '<!-- a--->', '<![CDATA[a]]>', '<?a b?>', '<g>', '</g>', '<g></a>', '<a:g/>', '<svg/>',
    '<g id="1" id="2"/>', `<g ${Array.from({ length: 17 }, (_, index) => `a${index}="1"`).join(' ')} a16="1"/>`, `<g ${Array.from({ length: 17 }, (_, index) => `a${index}="1"`).join(' ')} a3="1"/>`]
  expect(outcome(document(before + before))).toEqual([])
  for (const fault of faults) expect([fault, outcome(document(before + fault + before))]).toEqual([fault, 'invalid'])
  for (const after of ['x', '<g/>', '<g xmlns="http://www.w3.org/2000/svg"></g>', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', '<!-- a -->']) {
    expect([after, outcome(document(before) + after)]).toEqual([after, 'invalid'])
  }
  expect(outcome(`\ufeff${document(before)}\n`)).toEqual([])
})

test('writer-owned admission inspects styles closed with XML whitespace', () => {
  for (const whitespace of [' ', '\t', '\r', '\n', ' \t\r\n']) {
    const style = (css: string) => document(`<style>.a{fill:${css}}</style${whitespace}>${mark('none')}`)
    const safe = style('url(#local)')
    expect(applyOutputSecurityPolicy(safe, 'strict')).toEqual({ svg: safe, diagnostics: [] })
    const external = style('url(https://example.invalid/style.svg)')
    expect(applyOutputSecurityPolicy(external).diagnostics).toEqual([
      { code: 'EXTERNAL_REFERENCE', reference: 'url(https://example.invalid/style.svg)' },
    ])
    expect(() => applyOutputSecurityPolicy(external, 'strict')).toThrow(/strict/)
    for (const mode of ['default', 'strict'] as const) {
      expect(() => applyOutputSecurityPolicy(style('url(javascript:alert(1))'), mode)).toThrow(/active content/)
    }
  }
})

test('style element children cannot hide outer CSS', () => {
  for (const body of [
    '<style><style></style>.x{fill:url(https://example.invalid/outer.svg)}</style>',
    '<style><style></style>.x{fill:url(javascript:alert(1))}</style>',
    `<style>.x{fill:ur${mark('none')}l(https://example.invalid/split.svg)}</style>`,
  ]) {
    for (const mode of ['default', 'strict'] as const) {
      expect(() => applyOutputSecurityPolicy(document(body), mode)).toThrow(/invalid SVG document envelope/)
    }
  }
  const safe = document(`<style><!-- <style> -->.x{fill:url(#local)}</style >${mark('none')}`)
  expect(applyOutputSecurityPolicy(safe, 'strict')).toEqual({ svg: safe, diagnostics: [] })
})

test('typed multiline, formatted and fragmented text retain literal and XML semantics', () => {
  for (const value of ['<script>& var(--fg)', 'line one\nline two', '東京 👩‍💻 &amp;', 'plain **bold** text']) {
    const rendered = sceneNodeSerialization(text({ id: 'written-label', role: 'label', text: value, x: 10, y: 10, fontSize: 12,
      anchor: 'start', paint: { fill: 'var(--fg)' }, display: 'formatted', letterSpacing: 1 }))
    const svg = inlineResolvedColors(document(rendered), { bg: '#fff', fg: '#111' })
    expect(applyOutputSecurityPolicy(svg, 'strict')).toEqual({ svg, diagnostics: [] })
  }
})

test('text attributes cannot carry an event handler past admission', () => {
  const svg = document(renderMultilineText('safe', 0, 0, 12, 'onload="alert(1)"', 0, false))
  expect(() => applyOutputSecurityPolicy(svg)).toThrow(/active content/)
})
