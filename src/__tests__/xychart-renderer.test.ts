/**
 * Tests for the xychart SVG renderer.
 *
 * Uses the real xychart parse/layout pipeline to produce positioned charts,
 * then asserts renderer-specific SVG structure and escaping behavior.
 */
import { describe, it, expect } from 'bun:test'
import { preprocessMermaidSource } from '../mermaid-source.ts'
import { applyXYChartFrontmatterConfig, parseXYChart } from '../xychart/parser.ts'
import { layoutXYChart } from '../xychart/layout.ts'
import { renderXYChartSvg } from '../xychart/renderer.ts'
import type { DiagramColors } from '../theme.ts'
import { renderMermaidSVG } from '../index.ts'
import { renderMermaidPNG } from '../agent/png.ts'
import { decodePng } from './helpers/png-pixels.ts'
import { contrastRatio, parseHex, WCAG_AA_NON_TEXT_CONTRAST } from '../shared/color-math.ts'
import { apcaContrast, deltaEOK } from '../shared/perceptual-color.ts'

const lightColors: DiagramColors = { bg: '#FFFFFF', fg: '#27272A' }

function render(text: string, interactive: boolean = false) {
  const processed = preprocessMermaidSource(text)
  const chart = layoutXYChart(applyXYChartFrontmatterConfig(parseXYChart(processed.lines), processed.frontmatter))
  return renderXYChartSvg({ positioned: chart, colors: { ...lightColors, font: 'Inter' }, resolved: { renderOptions: { interactive } } })
}

describe('derived XY line ink on a bar', () => {
  // Both points sit above their bars. Only the descending segment crosses A.
  const crossing = 'xychart\nx-axis [A, B]\ny-axis 0 --> 10\nbar [8, 2]\nline [9 "High", 3]'
  const clear = crossing.replace('[8, 2]', '[1, 2]')
  const stroke = (svg: string) => svg.match(/class="xychart-line [^"]+"[^>]* stroke="([^"]+)"/)![1]!

  it.each(['zinc-light', 'zinc-dark'] as const)('keeps one line ink on both surfaces and throughout the %s key and points', style => {
    const original = stroke(renderMermaidSVG(clear, { style }))
    for (const header of ['xychart', 'xychart horizontal']) {
      const svg = renderMermaidSVG(crossing.replace('xychart', header), { style, interactive: true })
      const line = stroke(svg)
      const bar = svg.match(/class="xychart-bar [^"]+"[^>]* fill="([^"]+)"/)![1]!
      const page = svg.match(/--bg:(#[0-9a-f]{6})/i)![1]!
      expect(bar).toBe('#3b82f6')
      expect(contrastRatio(line, bar)!).toBeGreaterThanOrEqual(WCAG_AA_NON_TEXT_CONTRAST)
      expect(contrastRatio(line, page)!).toBeGreaterThanOrEqual(contrastRatio(original, page)!)
      expect(Math.abs(apcaContrast(line, page)!)).toBeGreaterThanOrEqual(Math.abs(apcaContrast(original, page)!))
      expect(deltaEOK(line, bar)!).toBeGreaterThanOrEqual(deltaEOK(original, bar)!)
      expect(svg).toContain(`--xychart-color-1: ${line};`)
      expect(svg.match(/<line class="xychart-legend-swatch"[^>]+>/)![0]).toContain(`stroke="${line}"`)
      const fills = [...svg.matchAll(/class="xychart-(?:legend-dot|dot xychart-color-1|point-label xychart-color-1)"[^>]* fill="([^"]+)"/g)]
      expect(fills.map(match => match[1])).toEqual([line, line, line, line, line])
    }
  })

  it('retains the categorical palette for separated marks, unknown surfaces, and authored paint', () => {
    const original = stroke(renderMermaidSVG(clear))
    expect(original).toBe('#0d5ba5')
    expect(stroke(renderMermaidSVG(crossing, { transparent: true }))).toBe(original)
    expect(stroke(renderMermaidSVG(crossing, { style: { colors: { accent: 'rgba(59,130,246,0.8)' } } }))).toBe(original)
    expect(stroke(renderMermaidSVG(crossing, { style: { roles: { bar: { fillColor: '#3b82f6' } } } }))).toBe(original)
    expect(stroke(renderMermaidSVG(crossing, { style: { roles: { series: { strokeColor: '#456789' } } } }))).toBe('#456789')
    expect(stroke(renderMermaidSVG(crossing + '\nline [1, 1]'))).toBe(original)
    expect(stroke(renderMermaidSVG(crossing.replace('bar [8, 2]\n', '') + '\nbar [8, 2]'))).toBe('#3b82f6')
    // On dusk a darker line would improve the bar at the expense of the page.
    expect(stroke(renderMermaidSVG(crossing, { style: 'dusk' }))).toBe(stroke(renderMermaidSVG(clear, { style: 'dusk' })))
  })
})

describe('renderXYChartSvg – structure', () => {
  it.each(['crisp', 'jittered'] as const)('capitalizes wrapped titles once with %s strokes', stroke => {
    for (const horizontal of [false, true]) {
      const source = `---\nconfig:\n  xyChart:\n    width: 200\n    height: 500\n---\nxychart${horizontal ? ' horizontal' : ''}\ntitle antidisestablishmentarianism\nx-axis [a, b]\nbar [1, 2]`
      const svg = renderMermaidSVG(source, { style: { stroke, roles: { group: { textTransform: 'capitalize' } } } })
      const title = svg.match(/<text\b[^>]*class="xychart-title"[^>]*>([\s\S]*?)<\/text>/)?.[1]
      expect(title).toContain('<tspan')
      expect(title!.replace(/<[^>]+>/g, '').replace(/-/g, '')).toBe('Antidisestablishmentarianism')
    }
  })

  it('emits semantic grid, axis, tick, bar, and line classes', () => {
    const svg = render(`xychart
      x-axis [Q1, Q2, Q3]
      y-axis Revenue 0 --> 100
      bar [10, 20, 30]
      line [15, 25, 35]`)

    expect(svg).toContain('data-xychart-colors="1"')
    expect(svg).toContain('class="xychart-grid"')
    expect(svg).toContain('class="xychart-axis-line xychart-x-axis-line"')
    expect(svg).toContain('class="xychart-axis-line xychart-y-axis-line"')
    expect(svg).toContain('class="xychart-tick xychart-x-tick"')
    expect(svg).toContain('class="xychart-tick xychart-y-tick"')
    expect(svg).toContain('class="xychart-bar xychart-color-0"')
    expect(svg).toContain('class="xychart-line xychart-color-1"')
  })

  it('escapes text nodes and data-label attributes', () => {
    const svg = render(`xychart
      title "Revenue < Growth"
      x-axis "Team <Label>" ["R&D", "<Q2>", "Ops & Support"]
      y-axis "Users > Total" 0 --> 100
      bar [30, 60, 45]`)

    expect(svg).toContain('Revenue &lt; Growth')
    expect(svg).toContain('Team &lt;Label&gt;')
    expect(svg).toContain('Users &gt; Total')
    expect(svg).toContain('data-label="R&amp;D"')
    expect(svg).toContain('data-label="&lt;Q2&gt;"')
    expect(svg).toContain('Ops &amp; Support')
  })
})

describe('renderXYChartSvg – theming and interactivity', () => {
  it('uses theme overrides and renders bar-only data labels', () => {
    const svg = render(`---
config:
  xyChart:
    showDataLabel: true
  themeVariables:
    xyChart:
      xAxisLineColor: "#112233"
      yAxisTickColor: "#445566"
      plotColorPalette: "#ff0000, #00ff00"
---
xychart
  title Revenue
  x-axis [A, B, C]
  y-axis Users 0 --> 100
  bar [10, 20, 30]
  line [15, 25, 35]`)

    expect(svg).toContain('--xychart-color-0: #ff0000;')
    expect(svg).toContain('--xychart-color-1: #00ff00;')
    expect(svg).toMatch(/<line class="xychart-axis-line xychart-x-axis-line"[^>]* stroke="#112233" /)
    const yTicks = svg.match(/<line class="xychart-tick xychart-y-tick"[^>]*>/g) ?? []
    expect(yTicks.length).toBeGreaterThan(0)
    for (const tick of yTicks) expect(tick).toContain(' stroke="#445566" ')
    expect(svg.match(/class="xychart-data-label"/g)?.length ?? 0).toBe(3)
  })

  it('renders the full documented Mermaid xychart style surface', () => {
    const svg = render(`---
config:
  xyChart:
    width: 640
    height: 320
    titleFontSize: 24
    titlePadding: 12
    showTitle: true
    xAxis:
      showLabel: false
      showTitle: false
      showTick: false
      showAxisLine: false
    yAxis:
      labelFontSize: 13
      titleFontSize: 17
      tickWidth: 5
      axisLineWidth: 4
  themeVariables:
    xyChart:
      titleColor: "#102030"
      yAxisLabelColor: "#304050"
      yAxisTickColor: "#506070"
      yAxisLineColor: "#708090"
      yAxisTitleColor: "#90a0b0"
      plotColorPalette: "#ff0000, #00ff00"
---
xychart
  title Revenue
  x-axis Month [Jan, Feb, Mar]
  y-axis Users 0 --> 100
  bar [10, 20, 30]
  line [15, 25, 35]`)

    expect(svg).toContain('viewBox="0 0 640 320"')
    expect(svg).toContain('width="100%"')
    expect(svg).toContain('height="100%"')
    expect(svg).toContain('max-width:640px')
    expect(svg).toContain('--xychart-color-0: #ff0000;')
    expect(svg).toContain('--xychart-color-1: #00ff00;')
    expect(svg).toMatch(/<text [^>]*class="xychart-title"[^>]* fill="#102030"/)
    expect(svg).toMatch(/<text [^>]*class="xychart-label xychart-y-label"[^>]* fill="#304050"/)
    expect(svg).toMatch(/<text [^>]*class="xychart-axis-title xychart-y-axis-title"[^>]* fill="#90a0b0"/)
    expect(svg).not.toContain('class="xychart-label xychart-x-label"')
    expect(svg).not.toContain('class="xychart-axis-title xychart-x-axis-title"')
    expect(svg).not.toContain('class="xychart-tick xychart-x-tick"')
    expect(svg).not.toContain('class="xychart-axis-line xychart-x-axis-line"')
    expect(svg).toMatch(/<line class="xychart-tick xychart-y-tick"[^>]* stroke="#506070" stroke-width="5" /)
    expect(svg).toMatch(/<line class="xychart-axis-line xychart-y-axis-line"[^>]* stroke="#708090" stroke-width="4" /)
    expect(svg).toContain('dominant-baseline="middle"')
    expect(svg).toContain('font-size="13" font-weight="400"')
    expect(svg).toMatch(/class="xychart-axis-title xychart-y-axis-title"[^>]*font-size="17" font-weight="400"[^>]*>Users<\/text>/)
    const yTitle = svg.match(/<text\b[^>]*class="xychart-axis-title xychart-y-axis-title"[^>]*>/)?.[0]
    expect(yTitle).toMatch(/transform="rotate\(-90 [-\d.]+ [-\d.]+\)"/)
  })

  it('adapts text contrast to backgroundColor and carries the authored background and series palette into PNG', () => {
    const source = `---
config:
  themeVariables:
    xyChart:
      backgroundColor: "#101820"
      plotColorPalette: "#ffcc00, #4ade80"
---
xychart
  title Dark deployment health
  x-axis [Build, Ship]
  y-axis Healthy 0 --> 10
  bar [4, 8]
  line [8, 4]`
    const svg = renderMermaidSVG(source, { embedFontImport: false })
    expect(svg).toContain('background:#101820')
    const textColor = svg.match(/class="xychart-label xychart-x-label"[^>]* fill="(#[0-9a-f]{6})"/)?.[1]
    expect(textColor).toBeDefined()
    expect(contrastRatio(textColor!, '#101820')).toBeGreaterThanOrEqual(4.5)

    const png = decodePng(renderMermaidPNG(source, { scale: 1, onWarning: () => {} }))
    expect([png.width, png.height]).toEqual([700, 500])
    const countPixels = (color: string): number => {
      const [r, g, b] = parseHex(color)
      let count = 0
      for (let index = 0; index < png.rgba.length; index += 4) {
        if (png.rgba[index] === r && png.rgba[index + 1] === g && png.rgba[index + 2] === b && png.rgba[index + 3] === 255) count++
      }
      return count
    }
    expect(countPixels('#101820')).toBeGreaterThan(10_000)
    expect(countPixels('#ffcc00')).toBeGreaterThan(1_000)
    expect(countPixels('#4ade80')).toBeGreaterThan(100)
  })

  it('renders tooltip groups and line dots only when interactive', () => {
    const source = `xychart
      x-axis [Q1, Q2, Q3]
      y-axis Revenue 0 --> 100
      bar [10, 20, 30]
      line [15, 25, 35]`

    const staticSvg = render(source, false)
    expect(staticSvg).not.toContain('xychart-bar-group')
    expect(staticSvg).not.toContain('xychart-dot-group')

    const interactiveSvg = render(source, true)
    expect(interactiveSvg).toContain('xychart-bar-group')
    expect(interactiveSvg).toContain('xychart-dot-group')
    expect(interactiveSvg).toContain('xychart-tip xychart-tip-bg')
  })

  it('emits fixed SVG sizing when Mermaid useMaxWidth is disabled', () => {
    const svg = render(`---
config:
  useMaxWidth: false
  useWidth: 900
---
xychart
  bar [10, 20]`)

    expect(svg).toContain('width="900"')
    expect(svg).toContain('height="643"')
    expect(svg).not.toContain('max-width:')
  })

  it('drops raw Mermaid themeCSS instead of importing host-page selectors', () => {
    const source = `---
config:
  themeCSS: |
    .xychart-title { letter-spacing: 0.08em; }
---
xychart
  title Revenue
  bar [10, 20]`
    // Neither the family adapter nor the public boundary copies the selectors;
    // verify names the dropped field (INEFFECTIVE_CONFIG themeCSS).
    expect(render(source)).not.toContain('letter-spacing')
    expect(renderMermaidSVG(source)).toBe(renderMermaidSVG('xychart\n  title Revenue\n  bar [10, 20]'))
  })
})
