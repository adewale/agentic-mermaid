import { describe, expect, test } from 'bun:test'
import { parseRegisteredMermaid, renderMermaidSVG } from '../agent/index.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { knownStyles } from '../scene/style-registry.ts'
import { hexToOklch } from '../shared/perceptual-color.ts'

const BASIC = 'radar-beta\n  title Skills\n  axis speed["Speed"], power["Power"], range["Range"]\n  curve now["Current"]{4, 3, 5}\n  curve goal["Target"]{5, 5, 4}\n  max 5'

describe('radar SVG renderer', () => {
  test('emits an svg with rings, spokes, filled areas, dots, legend, and title', () => {
    const svg = renderMermaidSVG(BASIC)
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('aria-roledescription="radar chart"')
    expect((svg.match(/class="radar-ring/g) ?? []).length).toBe(5) // default ticks
    expect((svg.match(/class="radar-axis-line"/g) ?? []).length).toBe(3) // spokes
    expect((svg.match(/class="radar-area"/g) ?? []).length).toBe(2) // curves
    expect((svg.match(/class="radar-dot"/g) ?? []).length).toBe(6) // 2 curves × 3 axes
    expect(svg).toContain('class="radar-legend-swatch"')
    expect(svg).toContain('>Speed<') // axis label
    expect(svg).toContain('>Skills<') // title
  })

  test('showLegend false removes legend marks without removing curve geometry', () => {
    const svg = renderMermaidSVG(BASIC + '\n  showLegend false')
    expect(svg).not.toContain('<rect class="radar-legend-swatch"')
    expect(svg).not.toContain('class="radar-legend-text"')
    expect((svg.match(/class="radar-area"/g) ?? [])).toHaveLength(2)
  })

  test('circle graticule uses <circle> rings and a smooth <path> area; polygon uses <polygon>', () => {
    const circle = renderMermaidSVG(BASIC)
    expect(circle).toMatch(/<circle class="radar-ring/)
    expect(circle).toMatch(/<path class="radar-area"[^>]* d="M[^"]*C/) // Catmull-Rom cubic

    const poly = renderMermaidSVG(BASIC + '\n  graticule polygon')
    expect(poly).toMatch(/<polygon class="radar-ring/)
    expect(poly).toMatch(/<polygon class="radar-area"/)
  })

  test('translucent fills via fill-opacity, dot vertices carry the series color', () => {
    const svg = renderMermaidSVG(BASIC)
    expect(svg).toMatch(/class="radar-area"[^>]*fill-opacity="0\.5"/)
    const areaFills = [...svg.matchAll(/class="radar-area"[^>]*fill="([^"]+)"/g)].map(match => match[1])
    const dotFills = [...svg.matchAll(/class="radar-dot"[^>]*fill="([^"]+)"/g)].map(match => match[1])
    expect(new Set(areaFills).size).toBe(2)
    expect(dotFills).toEqual([areaFills[0], areaFills[0], areaFills[0], areaFills[1], areaFills[1], areaFills[1]])
  })

  test('renders frontmatter title as visible and accessible document furniture', () => {
    const svg = renderMermaidSVG('---\ntitle: "Grades"\n---\nradar-beta\n  axis a, b, c\n  curve x{1,2,3}\n  max 5')
    expect(svg).toContain('class="radar-title"')
    expect(svg).toContain('>Grades<')
    expect(svg).toMatch(/aria-labelledby="[^"]+-title"/)
  })

  test('gives untitled charts an accessible name and parses accDescr blocks with a colon', () => {
    const unnamed = renderMermaidSVG('radar-beta\n  axis a, b\n  curve x{1,2}\n  max 3')
    expect(unnamed).toMatch(/aria-labelledby="[^"]+-title"/)
    expect(unnamed).toMatch(/<title id="[^"]+-title">Radar chart<\/title>/)

    const described = renderMermaidSVG('radar-beta\n  accTitle: Coverage\n  accDescr: {\n    First line\n    Second line\n  }\n  axis a, b\n  curve x{1,2}\n  max 3')
    expect(described).toContain('First line\nSecond line')
    expect(described).toMatch(/aria-describedby="[^"]+-desc"/)
  })

  // Accessibility text is read as every family reads it: a `<br>` in it is
  // text, not a line break.
  test('Radar accessibility text keeps a %% and a <br> as text, as its facts do', () => {
    const source = `radar-beta
  accTitle: Alpha<br>Beta %% kept
  accDescr: First<br/>Second
  axis a, b %% dropped
  curve x{1,2}
  max 3`
    const svg = renderMermaidSVG(source)

    expect(svg).toContain('Alpha&lt;br&gt;Beta %% kept</title>')
    expect(svg).toContain('First&lt;br/&gt;Second</desc>')
    expect(svg).not.toContain('dropped')
    const parsed = parseRegisteredMermaid(source)
    expect(parsed.ok && parsed.value.meta.accessibility).toEqual({ title: 'Alpha<br>Beta %% kept', descr: 'First<br/>Second' })
  })

  test('disambiguates semantic identities for duplicate upstream curve and axis ids', () => {
    const svg = renderMermaidSVG('radar-beta\n  axis a, a\n  curve x{1,2}\n  curve x{2,1}\n  max 3')
    const ids = [...svg.matchAll(/data-id="([^"]+)"/g)].map(match => match[1]!)
    // Curves share the id `x`, so each carries its occurrence; dots carry the
    // curve occurrence and the axis index, which keeps the two `a` axes apart.
    expect(ids).toEqual(['curve:x#0', 'curve:x#1', 'dot:x#0:0', 'dot:x#0:1', 'dot:x#1:0', 'dot:x#1:1'])
  })

  test('duplicate semantic identities use per-key occurrence, stable under unrelated insertion', () => {
    const ids = (source: string) => [...renderMermaidSVG(source).matchAll(/data-id="(curve:x#[^"]+|dot:x#[^"]+)"/g)].map(match => match[1]!)
    const base = ids('radar-beta\n axis a, b\n curve x{1,2}\n curve x{2,1}\n max 3')
    const inserted = ids('radar-beta\n axis a, b\n curve y{1,1}\n curve x{1,2}\n curve x{2,1}\n max 3')
    expect(base).toEqual(['curve:x#0', 'curve:x#1', 'dot:x#0:0', 'dot:x#0:1', 'dot:x#1:0', 'dot:x#1:1'])
    expect(inserted).toEqual(base)
  })

  test('render is deterministic', () => {
    expect(renderMermaidSVG(BASIC)).toBe(renderMermaidSVG(BASIC))
  })

  // Regression guard, not a styled-geometry oracle: the stack applies its
  // palette and both curves still draw, with no non-finite numbers.
  test('renders across a Look × Palette pair without NaN or empty geometry', () => {
    const svg = renderMermaidSVG(BASIC, { style: ['hand-drawn', 'dracula'] } as never)
    expect(svg).toContain('--bg:#282a36') // dracula's page
    expect((svg.match(/data-id="curve:/g) ?? []).length).toBe(2)
    expect(svg).not.toMatch(/NaN|Infinity/)
  })
})

// The official radar examples drew no value scale (only axis names, legend and
// title), and #1's four series were near-identical blues (black beside a
// near-black navy in hand-drawn): the small categorical ladder varies shade,
// not hue, and overlapping translucent areas need hue.
describe('radar official examples', () => {
  const examples = extractOfficialCorpus().filter(fence => fence.family === 'radar')
  test('every official example labels its graticule values unless tickLabels is false', () => {
    expect(examples.length).toBeGreaterThanOrEqual(3)
    for (const { id, source } of examples) {
      const svg = renderMermaidSVG(source)
      const rings = (svg.match(/class="radar-ring/g) ?? []).length
      const labels = [...svg.matchAll(/class="radar-tick-label"[^>]*>([^<]+)</g)].map(match => match[1]!)
      expect({ id, labelled: labels.length > 0 && labels.length <= rings && labels.every(text => /^-?[\d.,]+$/.test(text)) }).toEqual({ id, labelled: true })
    }
    const off = renderMermaidSVG(`---\nconfig:\n  radar:\n    tickLabels: false\n---\n${examples.find(example => !example.source.trimStart().startsWith('---'))!.source}`)
    expect(off).not.toContain('radar-tick-label')
  })

  test('peer series differ in hue, or in lightness beside a neutral, in every look; authored colors stay exact', () => {
    for (const { id, source } of examples) for (const style of [undefined, ...knownStyles()]) {
      const svg = renderMermaidSVG(source, style ? { style: [style] } : {})
      const fills = [...svg.matchAll(/class="radar-area"[^>]*fill="(#[0-9a-fA-F]{6})"/g)].map(match => match[1]!)
      for (const [i, a] of fills.entries()) for (const b of fills.slice(i + 1)) {
        const p = hexToOklch(a)!, q = hexToOklch(b)!
        const hue = Math.min(Math.abs(p.h - q.h), 360 - Math.abs(p.h - q.h))
        const distinct = p.C >= 0.05 && q.C >= 0.05 ? hue >= 40 : Math.abs(p.L - q.L) >= 0.2
        expect({ id, style, pair: [a, b], distinct }).toEqual({ id, style, pair: [a, b], distinct: true })
      }
    }
    const authored = renderMermaidSVG(`---\nconfig:\n  themeVariables:\n    cScale0: "#123456"\n    cScale2: "#abcdef"\n---\n${examples.find(example => (example.source.match(/curve /g) ?? []).length >= 3)!.source}`)
    const fills = [...authored.matchAll(/class="radar-area"[^>]*fill="([^"]+)"/g)].map(match => match[1]!.toLowerCase())
    expect([fills[0], fills[2]]).toEqual(['#123456', '#abcdef'])
  })
})
