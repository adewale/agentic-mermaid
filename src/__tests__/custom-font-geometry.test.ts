import { Resvg } from '@resvg/resvg-js'
import { join } from 'node:path'
import { finalizePngRasterSvg } from '../png-graphical.ts'
import { inlineFontVarForRaster } from '../theme.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { layoutMermaid, parseRegisteredMermaid } from '../agent/core.ts'
import { renderMermaidPNGWithReceipt } from '../agent/png.ts'
import { describe, expect, test } from 'bun:test'
import { createMermaidRenderer, DefaultBackend, registerBackend, renderMermaidSVG } from '../index.ts'
import { renderMermaidPNG } from '../agent/png.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { fitUncalibratedSvgText } from '../custom-font-geometry.ts'
import { HOSTED_FONT_RESOURCES } from '../font-manifest.ts'
import { measureFormattedTextWidth, measureMonospaceTextWidth, measureTextWidth } from '../text-metrics.ts'
import { decodePng, inkColumns } from './helpers/png-pixels.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

const BUNDLED_FONT_FAMILIES = [...new Set(HOSTED_FONT_RESOURCES.map(resource => resource.family))]

describe('deterministic custom-font geometry', () => {
  test('trusted metrics receive inherited SVG fonts and keep their advances separate', () => {
    const fonts: string[] = []
    const execution = createTextMeasurementExecution({
      id: 'test:svg-fonts', version: '1.0.0',
      measure(input) {
        fonts.push(input.fontFamily)
        return input.text.length * (input.fontFamily === 'Georgia' ? 30 : input.monospace ? 20 : 10)
      },
    }, 'Inter')
    const projected = withTextMeasurementExecution(execution, () => fitUncalibratedSvgText(
      '<svg><g font-family="Georgia"><text font-size="12">Header</text></g><text font-size="12">Header</text><text class="mono" font-size="12">Header</text></svg>',
      'Inter',
    ))
    expect(fonts).toEqual(['Georgia', 'Inter', 'JetBrains Mono'])
    expect(projected.match(/textLength="\d+"/g)).toEqual(['textLength="180"', 'textLength="60"', 'textLength="120"'])
  })

  test('host backend text remains fitted through the public bound renderer', () => {
    const id = 'backend:test/unfitted-host-text'
    let raw = ''
    const unregister = registerBackend({
      ...DefaultBackend, id, capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })),
      render(doc, context) {
        raw = DefaultBackend.render(doc, context).replace(/\s(?:data-prepared-text|textLength|lengthAdjust|data-font-metrics)="[^"]*"/g, '')
        return raw
      },
    }, { compatibility: { core: '^0.6.0', scene: '^2.0.0' } })
    try {
      const renderer = createMermaidRenderer({
        backendPolicy: { selectBackend: () => id },
        textMeasurement: { id: 'test:host-font-fit', version: '1.0.0', measure: input => input.text.length * 10 },
      })
      const svg = renderer.renderMermaidSVG('flowchart LR\nA[Alpha] --> B[Beta]', { style: { font: 'Acme Wide' } })
      const unfitted = raw.match(/<text\b([^>]*)>Alpha<\/text>/)?.[1]
      const fitted = svg.match(/<text\b([^>]*)>Alpha<\/text>/)?.[1]
      expect(unfitted).toBeDefined()
      expect(unfitted).not.toContain('textLength=')
      expect(unfitted).not.toContain('data-prepared-text=')
      expect(fitted).toContain('textLength="50"')
      expect(fitted).toContain('lengthAdjust="spacingAndGlyphs"')
      expect(fitted).toContain('data-font-metrics="deterministic-fit"')
    } finally { unregister() }
  })

  test('resource availability never masquerades as metric calibration', () => {
    const svg = '<svg><text font-size="14">Natural</text></svg>'
    for (const family of BUNDLED_FONT_FAMILIES) {
      const projected = fitUncalibratedSvgText(svg, family)
      expect(projected, family).toContain('data-font-metrics="deterministic-fit"')
      expect(projected, family).toContain('lengthAdjust="spacingAndGlyphs"')
    }
  })

  test('every face paints at the deterministic glyph advance inside the width layout reserves', () => {
    const source = 'flowchart LR\n  A[Wide custom label] --> B[Done]'
    for (const font of [...BUNDLED_FONT_FAMILIES, 'Acme Wide']) {
      const options = { style: { font } } as const
      const svg = renderMermaidSVG(source, options)
      const label = svg.match(/<text\b([^>]*)>Wide custom label<\/text>/)
      expect(label, font).not.toBeNull()
      // Layout reserves the advance and 0.15em padding; the glyphs fill the advance.
      const expected = measureFormattedTextWidth('Wide custom label', 13, 500) - 13 * 0.15
      expect(Number(label![1]!.match(/textLength="([^"]+)"/)?.[1]), font).toBeCloseTo(expected, 6)
      expect(label![1], font).toContain('lengthAdjust="spacingAndGlyphs"')
      expect(label![1], font).toContain('data-font-metrics="deterministic-fit"')
      expect(renderMermaidSVG(source, options)).toBe(svg)
    }
  })

  test.each(['monospace', 'ui-monospace', 'Share Tech Mono', 'var(--missing, monospace)', 'var(--missing, var(--other, monospace))', "'Fixture Absent', 'Share Tech Mono'", "'Fixture,  Absent', 'Share Tech Mono'"])('local %s paints the bundled monospace glyphs, not the global face', fontFamily => {
    const source = `flowchart TB\nA[WWWWIIII] --> B[WWWWIIII]\nstyle A font-family:${fontFamily.replaceAll(',', '\\,')}`
    const options = { font: 'Inter', embedFontImport: false }
    const svg = renderMermaidSVG(source, options)
    const actual = decodePng(renderMermaidPNG(source, { ...options, scale: 1, onWarning: () => {} }))
    const firstText = scanSvgStartTags(svg).find(tag => tag.name === 'text')!
    // Force a known installed face with CSS precedence, independently of how the
    // producer spelled the family. Retain the production layout and advances.
    const rasterWithFace = (face: string) => {
      const tagged = svg.slice(0, firstText.end - 1) + ` style="font-family:'${face}'"` + svg.slice(firstText.end - 1)
      const rasterSvg = finalizePngRasterSvg(inlineFontVarForRaster(tagged), { width: actual.width, height: actual.height, pixels: actual.width * actual.height })
      return decodePng(new Resvg(rasterSvg, { background: '#ffffff', fitTo: { mode: 'zoom', value: 1 }, font: { loadSystemFonts: false, defaultFontFamily: 'Inter', fontFiles: HOSTED_FONT_RESOURCES.map(resource => join(import.meta.dir, '../../assets/fonts', resource.file)) } }).render().asPng())
    }
    expect(Buffer.from(actual.rgba).equals(rasterWithFace('Share Tech Mono').rgba)).toBe(true)
    expect(Buffer.from(actual.rgba).equals(rasterWithFace('Inter').rgba)).toBe(false)
    const tags = scanSvgStartTags(svg).map(tag => Object.fromEntries(tag.attributes.map(a => [a.name, a.value])))
    const a = tags.find(tag => tag['data-id'] === 'node-shape:A')!, b = tags.find(tag => tag['data-id'] === 'node-shape:B')!
    const scale = 1
    for (const box of [a, b]) {
      const x = Number(box.x), y = Number(box.y), width = Number(box.width), height = Number(box.height)
      expect(inkColumns(actual, (x - 8) * scale, (x - 2) * scale, (y + 4) * scale, (y + height - 4) * scale)).toEqual([])
      expect(inkColumns(actual, (x + width + 2) * scale, (x + width + 8) * scale, (y + 4) * scale, (y + height - 4) * scale)).toEqual([])
    }
  })

  test('global named fallback stack spacing is semantically inert in Native PNG output', () => {
    const source = 'flowchart TB\nA[WWWWIIII] --> B[Control]'
    const spaced = "'Fixture Absent', 'Share Tech Mono'", compact = "'Fixture Absent','Share Tech Mono'"
    expect(renderMermaidSVG(source, { font: spaced })).toContain(spaced)
    expect(renderMermaidSVG(source, { font: compact })).toContain(compact)
    const pixels = (font: string) => decodePng(renderMermaidPNG(source, { font, onWarning: () => {} })).rgba
    expect(Buffer.from(pixels(spaced)).equals(pixels(compact))).toBe(true)
  })

  test('local face preparation leaves authored graphs immutable and does not reuse another face metrics', () => {
    for (const direction of ['TB', 'BT', 'LR', 'RL']) {
      const source = `flowchart ${direction}\nA[IIIIIIIIIIIIIIII] --> B[IIIIIIIIIIIIIIII]\nclassDef local font-family:monospace\nclass A local`
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok || parsed.value.body.kind !== 'flowchart') throw new Error('expected a flowchart')
      const authored = parsed.value.body.graph, before = structuredClone(authored)
      layoutMermaid(parsed.value)
      expect(authored).toEqual(before)
      expect(authored.nodes.get('A')!.labelBlock).toBeUndefined()
      const first = graphLayout(source).layout.positioned
      expect(first.nodes.find(node => node.id === 'A')!.labelBlock?.fontFamily).toBe("'Share Tech Mono', monospace")
      const other = graphLayout(`${source}\nstyle A font-family:Inter`).layout.positioned
      expect(other.nodes.find(node => node.id === 'A')!.width).toBeLessThan(first.nodes.find(node => node.id === 'A')!.width)
      expect(other.nodes.find(node => node.id === 'A')!.labelBlock?.fontFamily).toBe('Inter')
      expect(graphLayout(source).layout.positioned).toEqual(first)
    }
  })

  test('named stacks remain authored, unsafe local faces use the diagram font, and missing glyphs retain PNG diagnostics', () => {
    const source = String.raw`flowchart TB
A[Latin] --> B[Other]
style A font-family:Missing Font\, Inter`
    expect(renderMermaidSVG(source)).toContain('font-family="Missing Font, Inter"')
    for (const value of ['url(remote-font)', 'expression(font)', 'Foo(Bar)', 'var(--font, Foo(Bar))', String.raw`u\72l(remote-font)`, String.raw`expre\73sion(font)`]) {
      const base = 'flowchart TB\nA[Label]'
      const projected = `${base}\nstyle A font-family:${value},fill:red`
      const options = { font: 'Georgia' }
      expect(renderMermaidSVG(projected, options)).toBe(renderMermaidSVG(`${base}\nstyle A fill:red`, options))
      const verified = verifyMermaid(projected, { renderOptions: options })
      expect(verified.ok).toBe(true)
      expect(verified.warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'local_font_projection', node: 'A' }))
    }
    const cjk = 'flowchart TB\nA[漢字漢字 漢字漢字] --> B[Done]\nstyle A font-family:monospace'
    const warnings: Array<{ code: string }> = []
    // The certificate is read, so the render asks for it (plan decision 45).
    const output = withCertificationAsked('report', () => renderMermaidPNGWithReceipt(cjk, { wrappingWidth: 60, loadSystemFonts: false, onWarning: warning => warnings.push(warning) }))
    expect(warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'PNG_FONT_COVERAGE' })]))
    // No bundled face draws these glyphs, so their ink was never measured.
    expect(output.receipt.layoutCertification).toMatchObject({ status: 'unverified', issues: [{ code: 'OUTPUT_SCOPE', id: 'node-label:A', message: expect.stringContaining("U+6F22 '漢'") }] })
  })

  test('positioned lines and monospace semantic text use their layout measurement authorities', () => {
    const projected = fitUncalibratedSvgText(
      '<svg><text font-size="12" font-weight="600"><tspan x="0">Alpha</tspan><tspan x="0" dy="14">Beta</tspan></text><text class="mono" font-size="11">code()</text></svg>',
      'Acme Wide',
    )
    expect(projected.match(/lengthAdjust="spacingAndGlyphs"/g)).toHaveLength(3)
    expect(projected).toContain(`class="mono" font-size="11" textLength="${measureMonospaceTextWidth('code()', 11)}"`)
  })

  test('mixed plain and formatted content is fitted as one continuous painted advance', () => {
    const fitted = fitUncalibratedSvgText(
      '<svg><text font-size="13" font-weight="500">plain <tspan font-weight="bold">bold</tspan> tail</text></svg>',
      'Acme Wide',
    )
    const expected = Math.round((
      measureFormattedTextWidth('plain ', 13, 500)
      + measureFormattedTextWidth('bold', 13, 700)
      + measureFormattedTextWidth(' tail', 13, 500)
    ) * 1000) / 1000
    expect(fitted).toContain(`<text font-size="13" font-weight="500" textLength="${expected}"`)
    expect(fitted).toContain('plain <tspan font-weight="bold">bold</tspan> tail')
    expect(fitUncalibratedSvgText(fitted, 'Acme Wide')).toBe(fitted)
  })

  test('literal Pie text fits the authored glyphs instead of reparsing markup-like characters', () => {
    const literal = 'T<b>itle</b>'
    const fitted = fitUncalibratedSvgText(
      `<svg><text font-size="18" font-weight="600" data-literal-text="true">T&lt;b&gt;itle&lt;/b&gt;</text></svg>`,
      'Acme Wide',
    )
    const width = Math.round(measureTextWidth(literal, 18, 600) * 1000) / 1000
    expect(fitted).toContain(`textLength="${width}"`)
    expect(width).toBeGreaterThan(measureFormattedTextWidth(literal, 18, 600))
    expect(fitUncalibratedSvgText(fitted, 'Acme Wide')).toBe(fitted)
  })

  test('multiline formatted content fits each positioned line without scaling the parent', () => {
    const fitted = fitUncalibratedSvgText(
      '<svg><text font-size="13"><tspan x="10" y="20">plain <tspan font-weight="bold">bold</tspan></tspan><tspan x="10" dy="16">tail</tspan></text></svg>',
      'Acme Wide',
    )
    expect(fitted.match(/data-font-metrics="deterministic-fit"/g)).toHaveLength(2)
    expect(fitted).toMatch(/<text font-size="13"><tspan x="10" y="20" textLength=/)
    expect(fitted).toMatch(/<tspan x="10" dy="16" textLength=/)
  })

  test('symbolic tspan weights resolve before deterministic width measurement', () => {
    const roundedWidth = (text: string, weight: number) =>
      Math.round(measureFormattedTextWidth(text, 13, weight) * 1000) / 1000
    const fitted = fitUncalibratedSvgText(
      '<svg><text font-size="13" font-weight="500"><tspan x="0" font-weight="bold">world</tspan><tspan x="0" font-weight="bolder">heavy</tspan><tspan x="0" font-weight="lighter">light</tspan><tspan x="0" font-weight="625">numeric</tspan></text><text font-size="13" font-weight="700"><tspan x="0" font-weight="normal">plain</tspan><tspan x="0" font-weight="bolder">heavier</tspan><tspan x="0" font-weight="lighter">lighter</tspan></text></svg>',
      'Acme Wide',
    )
    expect(fitted).toContain(`<tspan x="0" font-weight="bold" textLength="${roundedWidth('world', 700)}"`)
    expect(fitted).toContain(`<tspan x="0" font-weight="bolder" textLength="${roundedWidth('heavy', 700)}"`)
    expect(fitted).toContain(`<tspan x="0" font-weight="lighter" textLength="${roundedWidth('light', 100)}"`)
    expect(fitted).toContain(`<tspan x="0" font-weight="625" textLength="${roundedWidth('numeric', 625)}"`)
    expect(fitted).toContain(`<tspan x="0" font-weight="normal" textLength="${roundedWidth('plain', 400)}"`)
    expect(fitted).toContain(`<tspan x="0" font-weight="bolder" textLength="${roundedWidth('heavier', 900)}"`)
    expect(fitted).toContain(`<tspan x="0" font-weight="lighter" textLength="${roundedWidth('lighter', 400)}"`)
  })

  test('role-local font families are fitted through the same projection as the global face', () => {
    const svg = renderMermaidSVG('flowchart LR\n  subgraph G[Group]\n    A[Alpha]\n  end', {
      style: { roles: { group: { fontFamily: 'Acme Wide' } } },
    })
    expect(svg).toMatch(/<text[^>]*font-family="Acme Wide"[^>]*data-font-metrics="deterministic-fit"[^>]*>Group<\/text>/)
    expect(svg).toMatch(/<text[^>]*data-font-metrics="deterministic-fit"[^>]*>Alpha<\/text>/)
  })

  test('quoted stacks and inline style attributes resolve deterministic metrics', () => {
    const svg = '<svg><text style="font-family: Acme Wide; font-size: 20; font-weight: 700; letter-spacing: 2">Wide</text></svg>'
    const fitted = fitUncalibratedSvgText(svg, '"Fallback Face", sans-serif')
    expect(fitted).toContain(`textLength="${Math.round(measureFormattedTextWidth('Wide', 20, 700, 2) * 1000) / 1000}"`)
    expect(fitted).toContain('lengthAdjust="spacingAndGlyphs"')
  })

  test('existing explicit geometry remains emitter-owned while nested text inherits deterministic fitting', () => {
    const existing = '<svg><text font-size="14" textLength="99">Owned</text></svg>'
    expect(fitUncalibratedSvgText(existing, 'Acme Wide')).toBe(existing)
    const missingSize = '<svg><text>Unknown size</text></svg>'
    expect(fitUncalibratedSvgText(missingSize, 'Acme Wide')).toBe(missingSize)
    const empty = '<svg><text font-size="14"></text></svg>'
    expect(fitUncalibratedSvgText(empty, 'Acme Wide')).toBe(empty)
    const nested = '<svg><text font-size="14"><a href="#local">Linked</a></text></svg>'
    // Measured on the visible text "Linked", not on the <a> markup around it.
    const linked = Math.round(measureFormattedTextWidth('Linked', 14, 400) * 1000) / 1000
    expect(fitUncalibratedSvgText(nested, 'Acme Wide')).toContain(`<text font-size="14" textLength="${linked}"`)
  })

  test('repeated wide glyphs remain inside estimator-sized node geometry for every bundled face', () => {
    const text = 'Wm'.repeat(22)
    const source = `flowchart LR\n  A[${text}]`
    for (const font of BUNDLED_FONT_FAMILIES) {
      const options = { style: { font }, embedFontImport: false } as const
      const svg = renderMermaidSVG(source, options)
      const rect = [...svg.matchAll(/<rect[^>]*x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"[^>]*>/g)][0]
      expect(rect, font).toBeDefined()
      const [x, y, width, height] = rect!.slice(1, 5).map(Number)
      const scale = 2
      const image = decodePng(renderMermaidPNG(source, { ...options, scale, onWarning: () => {} }))
      const leftOverflow = inkColumns(image, 0, (x! - 2) * scale, (y! + 4) * scale, (y! + height! - 4) * scale)
      const rightOverflow = inkColumns(image, (x! + width! + 2) * scale, image.width, (y! + 4) * scale, (y! + height! - 4) * scale)
      expect({ font, leftOverflow, rightOverflow }).toEqual({ font, leftOverflow: [], rightOverflow: [] })
    }
  })
})
