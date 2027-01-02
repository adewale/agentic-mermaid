// Loop 11 M3 (#7645/#7695): strict security mode — no external fetch in
// agent-generated diagram output.

import { finishBackendGraphicalDrawing } from '../graphical-render.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { describe, test, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { SaxesParser } from 'saxes'
import { applyOutputSecurityPolicy, renderMermaidSVG, verifyNoExternalRefs, verifySvgDocumentEnvelope } from '../index.ts'

const svgDocument = (body: string, attributes = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>${body}</svg>`

/** Raw Mermaid themeCSS is dropped, never applied: the render succeeds and is
 * byte-identical to the same chart without the config block. */
function expectThemeCssDropped(source: string, withoutCss: string, security?: 'default' | 'strict'): string {
  const svg = renderMermaidSVG(source, security ? { security } : {})
  expect(svg).toBe(renderMermaidSVG(withoutCss, security ? { security } : {}))
  expect(verifyNoExternalRefs(svg)).toEqual({ ok: true, refs: [] })
  return svg
}

describe('public SVG emission defaults', () => {
  test.each(['cold', 'warm'] as const)('%s rendering ignores inherited presentation defaults', phase => {
    const program = join(import.meta.dir, 'children', 'renderer-security', 'inherited-presentation-defaults.ts')
    const observe = (selected: string) => {
      const child = spawnSync(process.execPath, [program], {
        cwd: join(import.meta.dir, '../..'), env: { ...process.env, SVG_DEFAULT_PHASE: selected }, encoding: 'utf8', timeout: 30_000,
      })
      console.log('SVG_DEFAULT_CHILD ' + JSON.stringify({ phase: selected, status: child.status, signal: child.signal,
        error: child.error ? { name: child.error.name, message: child.error.message } : null, stdout: child.stdout, stderr: child.stderr }))
      expect(child.error).toBeUndefined()
      expect(child.status).toBe(0)
      const modes = child.stdout.split('\n').filter(line => line.startsWith('SVG_DEFAULT_MODE '))
      expect(modes).toHaveLength(1)
      expect(JSON.parse(modes[0]!.slice('SVG_DEFAULT_MODE '.length))).toEqual({
        actual: process.env.AGENTIC_MERMAID_SCENE_ASSERTIONS === '1', expected: process.env.AGENTIC_MERMAID_SCENE_ASSERTIONS,
      })
      const rows = child.stdout.split('\n').filter(line => line.startsWith('SVG_DEFAULT_ARTIFACT '))
      expect(rows).toHaveLength(1)
      return JSON.parse(rows[0]!.slice('SVG_DEFAULT_ARTIFACT '.length)) as { svg: string; receipt: unknown }
    }
    const pristine = observe('control')
    const observed = observe(phase)
    expect(observed.svg).toContain('Hello 🚀 é')
    expect(observed.svg).not.toMatch(/\s(?:stroke|stroke-width|stroke-linejoin|paint-order)="inherited"/)
    expect(observed).toEqual(pristine)
  })
})

describe('#7645/#7695 strict security mode', () => {
  test('strict mode SVG has zero external-fetch references', () => {
    const svg = renderMermaidSVG('flowchart TD\n A[Start] --> B[End]', { security: 'strict' })
    expect(verifyNoExternalRefs(svg)).toEqual({ ok: true, refs: [] })
  })

  test('default mode has zero external-fetch references', () => {
    const svg = renderMermaidSVG('flowchart TD\n A --> B')
    expect(verifyNoExternalRefs(svg)).toEqual({ ok: true, refs: [] })
  })

  test('strict mode preserves the --font CSS variable (family still declared)', () => {
    const svg = renderMermaidSVG('flowchart TD\n A --> B', { security: 'strict' })
    expect(svg).toContain('--font')
  })

  test('rejects style and root-paint values that can break out of CSS or SVG attributes', () => {
    expect(() => renderMermaidSVG('flowchart TD\n A --> B', {
      security: 'strict',
      style: { font: 'Inter\" onload=\"alert(1)' },
    })).toThrow('safe non-fetching CSS font family')
    expect(() => renderMermaidSVG('flowchart TD\n A --> B', {
      security: 'strict',
      bg: '#fff\" onload=\"alert(1)',
    })).toThrow('safe, non-fetching CSS paint')
  })

  test('keeps safe brand font stacks and custom-property paint references', () => {
    const svg = renderMermaidSVG('flowchart TD\n A --> B', {
      security: 'strict',
      style: { font: "'Acme Sans', Inter, system-ui" },
      bg: 'var(--brand-bg, #fff)',
    })
    expect(svg).toContain("--font:'Acme Sans', Inter, system-ui")
    expect(svg).toContain('--bg:var(--brand-bg, #fff)')
    expect(verifyNoExternalRefs(svg)).toEqual({ ok: true, refs: [] })
  })

  test('strict mode strips external refs from user theme/config values', () => {
    expect(() => renderMermaidSVG('flowchart TD\n A --> B', {
      security: 'strict',
      mermaidConfig: { themeVariables: { primaryColor: 'url(https://evil.example/fill.svg)', secondaryColor: 'url(javascript:alert(1))' } } as any,
    })).toThrow('themeVariables.primaryColor: "url(https://evil.example/fill.svg)" is not a CSS color')
    const flow = renderMermaidSVG('flowchart TD\n A --> B', {
      security: 'strict',
      mermaidConfig: { themeVariables: { secondaryColor: 'url(javascript:alert(1))' } } as any,
    })
    expect(flow).not.toContain('https://evil.example')
    expect(flow).not.toMatch(/javascript\s*:/i)
    expect(verifyNoExternalRefs(flow)).toEqual({ ok: true, refs: [] })

    expectThemeCssDropped(`---
config:
  themeCSS: |
    @import url(https://evil.example/x.css);
    @import "HTTPS://evil.example/no-semi.css"
    @import/**/"//evil.example/comment.css"
    .xychart-title { fill: url(" //evil.example/fill.svg"); }
    .xychart-bar { fill: url(/**///evil.example/comment-fill.svg); stroke: \\75\\72\\6c(//evil.example/escaped.svg); }
    .xychart-label { fill: ur\\l(https://evil.example/simple-escape.svg); }
---
xychart
  title Revenue
  bar [10, 20]`, 'xychart\n  title Revenue\n  bar [10, 20]', 'strict')
  })

  test('strict mode drops CSS fetches without protocol slashes and relative fetches', () => {
    expectThemeCssDropped(`---
config:
  themeCSS: |
    </style><style>
    body { background-image: url(http:evil.example/theme-probe); }
    .xychart-bar { fill: url(/root-relative.svg); stroke: url(relative.svg); }
---
xychart
  bar [10, 20]`, 'xychart\n  bar [10, 20]', 'strict')

    expect(verifyNoExternalRefs('<svg><style>rect{fill:url(http:evil.example/x)}</style></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><style>rect{fill:url(relative.svg)}</style></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><style>body{background:image-set("http:evil.example/x" 1x)}</style></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><rect fill="url(#local-gradient)"/></svg>').ok).toBe(true)
    expect(verifyNoExternalRefs('<svg><text>label url(relative.svg)</text></svg>').ok).toBe(true)
  })

  test('every mode drops even non-fetching raw themeCSS so selectors cannot escape into the host page', () => {
    const source = `---
config:
  themeCSS: |
    body { display: none !important; }
---
xychart
  bar [1, 2]`
    expect(expectThemeCssDropped(source, 'xychart\n  bar [1, 2]', 'strict')).not.toContain('display: none')
    expect(expectThemeCssDropped(source, 'xychart\n  bar [1, 2]')).not.toContain('display: none')
  })

  test('strict validation preserves authored CSS-like text instead of rewriting the XML', () => {
    const source = 'flowchart TD\n  A["\\41"]'
    const ordinary = renderMermaidSVG(source, { embedFontImport: false })
    const strict = renderMermaidSVG(source, { security: 'strict' })
    expect(strict).toContain('\\41')
    expect(strict).toBe(ordinary)
    expect(() => verifyNoExternalRefs('<svg><script><script>x</script></script><rect/></svg>')).not.toThrow()
    expectThemeCssDropped(`---
config:
  themeCSS: </style><script>x</script><style>
---
xychart
  bar [1]`, 'xychart\n  bar [1]', 'strict')
  })

  test('all modes drop active-content tags injected through raw themeCSS', () => {
    const source = `---
config:
  themeCSS: |
    </style><script src="//evil.example/x.js"/><svg:script xmlns:svg="http://www.w3.org/2000/svg">alert(1)</svg:script><_:script xmlns:_="http://www.w3.org/2000/svg">alert(1)</_:script><é:script xmlns:é="http://www.w3.org/2000/svg">alert(1)</é:script><foreignObject/><object data="//evil.example/x"></object><embed src="//evil.example/e"/><iframe src="//evil.example/i"></iframe><use xl:href="//evil.example/s.svg#x" xmlns:xl="http://www.w3.org/1999/xlink"/><use href="https:&amp;#x2f;&amp;#x2f;evil.example/entity.svg#x"/><rect onload="alert(1)"/><a href=//evil.example/x>bad</a><a href=" //evil.example/spaced">bad</a><a onclick='alert(2)' href="javascript:alert(3)">x</a>
---
xychart
  bar [10, 20]`
    expectThemeCssDropped(source, 'xychart\n  bar [10, 20]')
    expectThemeCssDropped(source, 'xychart\n  bar [10, 20]', 'strict')
  })

  test('all modes reject active CSS schemes split by a CSS line continuation', () => {
    const continuedScheme = `jav${'\\'}\nascript:alert(1)`
    const documents = [
      svgDocument(`<rect style="fill:url(${continuedScheme})"/>`),
      svgDocument(`<style>rect { fill:url(${continuedScheme}) }</style>`),
    ]
    for (const document of documents) {
      for (const mode of ['default', 'strict'] as const) {
        expect(() => applyOutputSecurityPolicy(document, mode)).toThrow(/active content/i)
      }
    }
  })

  test.each([' ', '\t', '\n', '\r', ' \t\r\n'])('style closing XML whitespace %j preserves CSS security decisions', whitespace => {
    const style = (css: string) => svgDocument(`<style>rect{fill:${css}}</style${whitespace}>`)
    const safe = style('url(#local)')
    expect(applyOutputSecurityPolicy(safe, 'strict')).toEqual({ svg: safe, diagnostics: [] })
    const external = style('url(https://example.invalid/paint.svg)')
    expect(verifyNoExternalRefs(external)).toEqual({ ok: false, refs: ['url(https://example.invalid/paint.svg)'] })
    expect(applyOutputSecurityPolicy(external).diagnostics).toEqual([
      { code: 'EXTERNAL_REFERENCE', reference: 'url(https://example.invalid/paint.svg)' },
    ])
    expect(() => applyOutputSecurityPolicy(external, 'strict')).toThrow(/strict/)
    for (const mode of ['default', 'strict'] as const) {
      expect(() => applyOutputSecurityPolicy(style('url(javascript:alert(1))'), mode)).toThrow(/active content/)
    }
  })

  test('style element children cannot hide an active or external CSS tail', () => {
    for (const body of [
      '<style><style></style>.x{fill:url(https://example.invalid/outer.svg)}</style>',
      '<style><style></style>.x{fill:url(javascript:alert(1))}</style>',
      '<style>.x{fill:ur<g/>l(https://example.invalid/split.svg)}</style>',
    ]) {
      const svg = svgDocument(body)
      expect(verifyNoExternalRefs(svg).ok).toBe(false)
      for (const mode of ['default', 'strict'] as const) {
        expect(() => applyOutputSecurityPolicy(svg, mode)).toThrow(/invalid SVG document envelope/)
      }
    }
    const safe = svgDocument('<style><!-- XML comment --><!-- <style> -->.x{fill:url(#local)}</style >')
    expect(applyOutputSecurityPolicy(safe, 'strict')).toEqual({ svg: safe, diagnostics: [] })
  })

  test('strict mode works across families', () => {
    for (const src of [
      'sequenceDiagram\n A->>B: hi',
      'classDiagram\n A <|-- B',
      'erDiagram\n A ||--o{ B : x',
      'stateDiagram-v2\n [*] --> S',
    ]) {
      const svg = renderMermaidSVG(src, { security: 'strict' })
      expect(verifyNoExternalRefs(svg).ok).toBe(true)
    }
  })

  test('xmlns namespace declaration is NOT flagged as an external ref', () => {
    // The SVG always carries xmlns="http://www.w3.org/2000/svg" — a declaration,
    // not a fetch. verifyNoExternalRefs must not flag it.
    const svg = renderMermaidSVG('flowchart TD\n A --> B', { security: 'strict' })
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(verifyNoExternalRefs(svg).ok).toBe(true)
  })

  test('verifyNoExternalRefs flags an @import', () => {
    const v = verifyNoExternalRefs('<svg><style>@import url(https://evil.example/x.css);</style></svg>')
    expect(v.ok).toBe(false)
    expect(v.refs.length).toBeGreaterThan(0)
  })

  test('verifyNoExternalRefs flags <image>, active tags, http href', () => {
    expect(verifyNoExternalRefs('<svg><image href="https://x/y.png"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><script>fetch("//x")</script></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><svg:script xmlns:svg="http://www.w3.org/2000/svg">x</svg:script></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><_:script xmlns:_="http://www.w3.org/2000/svg">x</_:script></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><é:script xmlns:é="http://www.w3.org/2000/svg">x</é:script></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><object data="//x"></object></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><embed src="//x"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><iframe src="//x"></iframe></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><a href="https://x">t</a></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><a href=//x>t</a></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><a href=" //x">t</a></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><rect fill="url(//x/y.svg)"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><rect fill="url( //x/y.svg)"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><rect fill="url(javascript:alert(1))"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><style>@import url(javascript:alert(1));</style></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><style>@import "HTTPS://evil.example/x.css"</style></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><style>@import/**/"//evil.example/x.css"</style></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><rect fill="url(/**///evil.example/x.svg)"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><rect fill="\\75\\72\\6c(//evil.example/x.svg)"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><rect fill="ur\\l(https://evil.example/x.svg)"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><use xl:href="//evil.example/s.svg#x" xmlns:xl="http://www.w3.org/1999/xlink"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><use href="https:&#x2f;&#x2f;evil.example/s.svg#x"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><use href="https:&amp;#x2f;&amp;#x2f;evil.example/s.svg#x"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg xml:base="https://evil.example/s.svg"><use href="#x"/></svg>')).toEqual({
      ok: false,
      refs: ['xml:base=https://evil.example/s.svg'],
    })
    expect(() => applyOutputSecurityPolicy(svgDocument('<use href="#x"/>', ' xml:base="https://evil.example/s.svg"'), 'strict'))
      .toThrow('strict verification failed')
    expect(verifyNoExternalRefs('<svg><rect onload="alert(1)"/></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><a href="javascript:alert(1)">x</a></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><a href="javascript&amp;#x3a;alert(1)">x</a></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><a href="data&amp;#x3a;text/html,x">x</a></svg>').ok).toBe(false)
    expect(verifyNoExternalRefs('<svg><animate attributeName="href" values="#safe;javascript&amp;#x3a;alert(1)"/></svg>').ok).toBe(false)
  })

  test('strict mode rejects entity-obfuscated active URLs and SVG animation sinks', () => {
    expectThemeCssDropped(`---
config:
  themeCSS: |
    </style><a href="javascript&amp;#x3a;alert(1)">X</a><animate attributeName="href" values="#safe;javascript&amp;#x3a;alert(2)"/><style>
---
xychart
  bar [10, 20]`, 'xychart\n  bar [10, 20]', 'strict')
  })

  test('escaped tag-like label text stays text while real active elements fail closed', () => {
    const escaped = svgDocument('<text>&lt;script&gt;alert(1)&lt;/script&gt; &lt;image href=&quot;//example.invalid/x&quot;/&gt;</text>')
    expect(applyOutputSecurityPolicy(escaped, 'strict')).toEqual({ svg: escaped, diagnostics: [] })
    expect(verifyNoExternalRefs(escaped)).toEqual({ ok: true, refs: [] })
    expect(applyOutputSecurityPolicy(svgDocument('<!-- <script src="//example.invalid/x"/> --><text>safe</text>'), 'strict').diagnostics).toEqual([])
    expect(() => applyOutputSecurityPolicy(svgDocument('<script>alert(1)</script>'))).toThrow('rejected active content')
    expect(() => applyOutputSecurityPolicy(svgDocument('<animate attributeName="opacity" from="0" to="1"/>'))).toThrow('rejected active content')
    expect(verifyNoExternalRefs('<svg><image href="#local"/></svg>').ok).toBe(false)
  })

  test('a clean inline SVG passes', () => {
    expect(verifyNoExternalRefs('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')).toEqual({ ok: true, refs: [] })
  })

  test.each([
    ['non-XML space after root', `${svgDocument('')} `, svgDocument('<text> </text>')],
    ['byte-order character after root', `${svgDocument('')}﻿`, `﻿${svgDocument('<text>﻿</text>')}`],
    ['uppercase hexadecimal reference prefix', svgDocument('<text>&#X41;</text>'), svgDocument('<text>&#x41; &#65;</text>')],
    ['digit at qualified attribute local-name start', svgDocument('', ' xmlns:p="urn:metadata" p:1="x"'), svgDocument('', ' xmlns:p="urn:metadata" p:_1="x"')],
    ['digit at namespace prefix start', svgDocument('', ' xmlns:1="urn:metadata"'), svgDocument('', ' xmlns:_1="urn:metadata" _1:value="x"')],
    ['repeatedly decoded namespace alias',
      svgDocument('', ' xmlns:p="urn:&#38;amp;amp;#x61;" xmlns:q="urn:&amp;amp;amp;#x61;" p:a="1" q:a="2"'),
      svgDocument('', ' xmlns:p="urn:&#38;amp;amp;#x61;" xmlns:q="urn:&amp;amp;amp;#x62;" p:a="1" q:a="2"')],
    ['literal namespace whitespace alias',
      svgDocument('', ' xmlns:p="urn:\tu" xmlns:q="urn: u" p:a="1" q:a="2"'),
      svgDocument('', ' xmlns:p="urn:&#x9;u" xmlns:q="urn: u" p:a="1" q:a="2"')],
  ])('final XML admission distinguishes %s from valid authored content', (_name, malformed, valid) => {
    expect(() => new SaxesParser({ xmlns: true }).write(valid).close()).not.toThrow()
    for (const mode of ['default', 'strict'] as const) {
      expect(applyOutputSecurityPolicy(valid, mode)).toEqual({ svg: valid, diagnostics: [] })
      expect(() => applyOutputSecurityPolicy(malformed, mode)).toThrow('invalid SVG document envelope')
    }
  })

  test('final inspection preserves raw attribute decoding and reference diagnostic order', () => {
    const encoded = 'javascript&amp;amp;amp;amp;#x3a;alert(1)'
    const svg = svgDocument(`<a href="${encoded}"/><rect fill="url(//paint/x)"/><image href="//image/x"/><style>@import url(//css/x);</style>`, ' xml:base="//base/x"')
    const refs = ['xml:base=//base/x', encoded, 'fill=url(//paint/x)', '//image/x', '@import', 'url(//css/x)', '<image>']
    expect(verifyNoExternalRefs(svg)).toEqual({ ok: false, refs })
    expect(applyOutputSecurityPolicy(svg).diagnostics).toEqual(refs.map(reference => ({ code: 'EXTERNAL_REFERENCE', reference })))
    expect(() => applyOutputSecurityPolicy(svg, 'strict')).toThrow(`OutputSecurityPolicy strict verification failed: ${refs.join(', ')}`)
    const activeElements = svgDocument('<set/><iframe/><SCRIPT/><image/><animateMotion/><foreignObject/><object/><script/><embed/>')
    expect(verifyNoExternalRefs(activeElements)).toEqual({ ok: false, refs: ['<script>', '<foreignObject>', '<image>', '<object>', '<embed>', '<iframe>', '<animation>'] })
    expect(verifyNoExternalRefs('<script:iframe/><set:image/>')).toEqual({ ok: false, refs: ['<script>', '<image>', '<iframe>', '<animation>'] })
    expect(() => applyOutputSecurityPolicy(activeElements)).toThrow('rejected active content: <script>, <foreignObject>, <object>, <embed>, <iframe>, <animation>')
  })

  test('retains distinct attribute and stylesheet handling when escaped CSS reveals a comment', () => {
    for (const paint of [
      String.raw`u\2f\2a x\2a\2f rl(https://example.invalid/fill.svg)`,
      String.raw`\26 #117;rl(relative.svg)`,
    ]) {
      const attribute = svgDocument(`<rect fill="${paint}"/>`)
      expect(applyOutputSecurityPolicy(attribute)).toEqual({
        svg: attribute,
        diagnostics: [{ code: 'EXTERNAL_REFERENCE', reference: `fill=${paint}` }],
      })
      expect(() => applyOutputSecurityPolicy(attribute, 'strict')).toThrow('strict verification failed')

      // The existing attribute policy applies its reference normalization twice;
      // stylesheet policy applies it once. Neither decoding step is idempotent.
      const stylesheet = svgDocument(`<style>rect{fill:${paint}}</style>`)
      expect(applyOutputSecurityPolicy(stylesheet, 'strict')).toEqual({ svg: stylesheet, diagnostics: [] })
    }
    expect(() => applyOutputSecurityPolicy(svgDocument(String.raw`<rect fill="\110000"/>`)))
      .toThrow(RangeError)
  })
})

// Owner decision 17: a built-in family's own direct drawing is no longer
// validated in full as a Scene. The writer's escaping, admission and the XML-carriable repair carry
// those guarantees, so they are proved here at the public output of every
// family on the shared direct writer, with the full final-byte walk and an
// independent XML parser as oracles. If a writer stopped escaping authored
// text, its output would hold active content, a reference or broken XML.
describe('built-in direct writers keep hostile authored text inert', () => {
  const child = spawnSync(process.execPath, [join(import.meta.dir, 'children', 'renderer-security', 'hostile-direct-writer.ts')], {
    cwd: join(import.meta.dir, '../..'), env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
  })
  type Row = { family: string; payload: string; security: string; svg?: string; direct?: boolean; error?: string }
  const line = child.stdout?.split('\n').find(text => text.startsWith('HOSTILE_RENDERS '))
  const rows: Row[] = line ? JSON.parse(line.slice('HOSTILE_RENDERS '.length)) : []
  const families = [...new Set(rows.map(row => row.family))]

  test('the child drew every family on the production path', () => {
    expect(child.stderr).toBe('')
    expect(child.status).toBe(0)
    expect(families).toHaveLength(23)
  })

  test.each(families)('%s', family => {
    let drawn = 0
    for (const row of rows.filter(item => item.family === family)) {
      const at = `${family}/${row.payload}/${row.security}`
      if (row.svg === undefined) {
        // Refused before drawing (the family grammar), or by a Scene check
        // for a control character. Never by the output gate.
        expect(row.error, at).not.toContain('OutputSecurityPolicy')
        if (row.error!.includes('Scene validation')) expect(row.error, at).toContain('contains a control character')
        continue
      }
      expect(row.direct, at).toBe(true)
      expect(verifySvgDocumentEnvelope(row.svg), at).toBe(true)
      expect(() => new SaxesParser({ xmlns: true }).write(row.svg!).close(), at).not.toThrow()
      expect(applyOutputSecurityPolicy(row.svg, 'strict').diagnostics, at).toEqual([])
      if (row.svg.includes('alert(1)')) drawn++
    }
    // The hostile text reaches the drawing for most payloads, so the oracles
    // above examine the writer's escaping and not only a refusal.
    expect(drawn).toBeGreaterThanOrEqual(12)
  })

  test('a trusted drawing still reports the font import in its own stylesheet', () => {
    const line = child.stdout?.split('\n').find(text => text.startsWith('WRITTEN_REFERENCES '))
    const references: { family: string; diagnostics: unknown; direct: boolean }[] = line ? JSON.parse(line.slice('WRITTEN_REFERENCES '.length)) : []
    expect(references).toHaveLength(23)
    for (const reference of references) {
      expect(reference.direct, reference.family).toBe(true)
      expect(reference.diagnostics, reference.family).toEqual([
        { code: 'EXTERNAL_REFERENCE', reference: '@import' },
        { code: 'EXTERNAL_REFERENCE', reference: expect.stringMatching(/^url\(https:\/\/fonts\.googleapis\.com\//) },
      ])
    }
  })

  test('an authored paint never reaches the drawing unread', () => {
    const line = child.stdout?.split('\n').find(text => text.startsWith('HOSTILE_PAINTS '))
    const paints: { family: string; property: string; value: string; security: string; svg?: string; code?: string }[] = line ? JSON.parse(line.slice('HOSTILE_PAINTS '.length)) : []
    expect(paints).toHaveLength(11 * 9 * 3 * 2)
    for (const { family, property, value, security, svg, code } of paints) {
      const at = `${family} ${property}:${value} ${security}`
      // Usecase's grammar refuses the `url(` before its style is read.
      if (['fill', 'stroke', 'color'].includes(property)) expect(['INVALID_STYLE_COLOR', ...(family === 'usecase' ? ['syntax'] : [])], at).toContain(code!)
      if (svg !== undefined) expect(svg.includes('zqx'), at).toBe(false)
    }
  })

  // Whatever let a reference into the written bytes, the last walk finds it.
  test('the final walk reads the whole of a trusted drawing', () => {
    const finish = (security: 'default' | 'strict') => {
      const request = resolveRenderRequestForExecution('pie\n  "a" : 1', { security }, 'svg')
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="9" height="9"><rect width="9" height="9" fill="url(http://zq.example/f#a)" /></svg>'
      return finishBackendGraphicalDrawing(request, svg, true, undefined, undefined, { bg: '#fff', fg: '#111' }, false, [], undefined, true).diagnostics
    }
    expect(() => finish('strict')).toThrow('OutputSecurityPolicy strict verification failed')
    expect(finish('default')).toEqual([{ code: 'EXTERNAL_REFERENCE', reference: 'fill=url(http://zq.example/f#a)' }])
  })

  // An entity can put a control character into accTitle or accDescr, which
  // XML cannot carry: the accessible title shows it as drawn text shows one
  // (`&#0;` as U+FFFD, `&#x1F;` as `?`), as every family's does.
  test.each(['gitgraph', 'mindmap'])('%s accessibility text shows a control character as drawn text does', family => {
    for (const security of ['default', 'strict']) {
      const row = rows.find(item => item.family === family && item.payload === 'entities' && item.security === security)
      expect(row?.error).toBeUndefined()
      expect(row?.svg?.match(/<title\b[^>]*>([^<]*)<\/title>/)?.[1]).toContain('\uFFFD?')
    }
  })
})
