import { PIE_ENTITY_FIXTURES as cases } from './helpers/pie-entity-fixtures.ts'
import { terminalText, withoutTerminalColor } from './helpers/terminal-text.ts'
import { expect, test } from 'bun:test'
import { decodeXML } from 'entities'
import { mutate, parseRegisteredMermaid, serializeMermaid } from '../agent/index.ts'
import { renderMermaidASCII, renderMermaidSVG } from '../index.ts'
import { renderMermaidSVGAsync } from '../browser-lazy.ts'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { parsePieChart } from '../pie/parser.ts'
import { measureFittedTextWidth } from '../text-metrics.ts'

function legendXml(source: string): string {
  const svg = renderMermaidSVG(source)
  const match = svg.match(/class="pie-legend-text"[^>]*>([\s\S]*?)<\/text>/)
  if (!match) throw new Error('Pie legend text was not rendered')
  return match[1]!.replace(/<[^>]*>/g, '')
}

function titleXml(source: string): string {
  const match = renderMermaidSVG(source).match(/class="pie-title"[^>]*>([\s\S]*?)<\/text>/)
  if (!match) throw new Error('Pie title was not rendered')
  return match[1]!.replace(/<[^>]*>/g, '')
}

test('Pie authored formatting-looking text remains literal across SVG, terminal, agent, and async render', async () => {
  for (const [label, title] of [
    ['A<br>B', 'T<br>itle'],
    ['A<br/>B', 'T<br/>itle'],
    ['A<b>B</b>', 'T<b>itle</b>'],
    ['A**B**', 'T**itle**'],
    ['A~~B~~', 'T~~itle~~'],
  ] as const) {
    const source = `pie showData\n  title ${title}\n  "${label}" : 1\n`
    const chart = parsePieChart(source.trim().split('\n'))
    expect(chart.title).toBe(title)
    expect(chart.displayTitle).toBe(title)
    expect(chart.entries[0]!.label).toBe(label)
    expect(chart.entries[0]!.displayLabel).toBe(label)
    expect(decodeXML(titleXml(source))).toBe(title)
    expect(decodeXML(legendXml(source))).toStartWith(`${label} [1]`)
    expect(renderMermaidSVG(source)).not.toMatch(/<tspan\b[^>]*\b(?:font-weight="(?:bold|700)"|font-style="italic")/)
    expect(renderMermaidASCII(source, { colorMode: 'none' })).toStartWith(`${title}\n${label}`)
    const meta = renderMermaidASCIIWithMeta(source, { colorMode: 'none' })
    expect(meta.regions.filter(region => region.kind === 'node' || region.id === 'title').map(region => region.projectedText)).toEqual([title, label])
    expect(await renderMermaidSVGAsync(source)).toBe(renderMermaidSVG(source))
    const agent = parseRegisteredMermaid(source)
    expect(agent.ok).toBe(true)
    if (!agent.ok) continue
    expect(agent.value.body.kind).toBe('pie')
    expect(serializeMermaid(agent.value)).toBe(source)
    const changed = mutate(agent.value, { kind: 'set_slice_value', label, value: 2 })
    expect(changed.ok).toBe(true)
    if (changed.ok) expect(decodeXML(legendXml(serializeMermaid(changed.value)))).toStartWith(`${label} [2]`)
  }
})

test('literal Pie title and legend reserve uncompressed painted advance', () => {
  const source = 'pie showData\n  title T<b>itle</b>\n  "A<br>B" : 1\n'
  const svg = renderMermaidSVG(source)
  const title = svg.match(/<text\b([^>]*class="pie-title"[^>]*)>T&lt;b&gt;itle&lt;\/b&gt;<\/text>/)?.[1]
  const legend = svg.match(/<text\b([^>]*class="pie-legend-text"[^>]*)>A&lt;br&gt;B \[1\] \(100\.0%\)<\/text>/)?.[1]
  expect(title).toContain('data-literal-text="true"')
  expect(legend).toContain('data-literal-text="true"')
  const advance = (attrs: string | undefined) => Number(attrs?.match(/textLength="([0-9.]+)"/)?.[1])
  expect(advance(title)).toBeCloseTo(measureFittedTextWidth('T<b>itle</b>', 18, 600), 3)
  expect(advance(legend)).toBeCloseTo(measureFittedTextWidth('A<br>B [1] (100.0%)', 13, 500), 3)
})

test('Pie title entities follow authored display expectations while source and agent title stay authored', async () => {
  for (const { sourceTitle, display, xml } of [
    { sourceTitle: 'A#65;B', display: 'AAB', xml: 'AAB' },
    { sourceTitle: 'A#copy;B', display: 'A©B', xml: 'A©B' },
    { sourceTitle: 'A#reg;B', display: 'A®B', xml: 'A®B' },
    { sourceTitle: 'A#euro;B', display: 'A€B', xml: 'A€B' },
    { sourceTitle: 'A&#65;B', display: 'AAB', xml: 'AAB' },
    { sourceTitle: 'A#92;rB', display: 'A\\rB', xml: 'A\\rB' },
  ] as const) {
    for (const inline of [false, true]) {
      const source = inline
        ? `pie title ${sourceTitle}\n  "X" : 1\n`
        : `pie\n  title ${sourceTitle}\n  "X" : 1\n`
      const chart = parsePieChart(source.trim().split('\n'))
      expect(chart.title).toBe(sourceTitle)
      expect(chart.displayTitle).toBe(display)
      expect(titleXml(source)).toBe(xml)
      expect(renderMermaidASCII(source, { colorMode: 'none' })).toStartWith(`${display}\n`)
      for (const colorMode of ['none', 'html'] as const) {
        const meta = renderMermaidASCIIWithMeta(source, { colorMode })
        expect(meta.regions.find(region => region.id === 'title')?.projectedText).toBe(display)
      }
      expect(await renderMermaidSVGAsync(source)).toBe(renderMermaidSVG(source))
      const agent = parseRegisteredMermaid(source)
      expect(agent.ok).toBe(true)
      if (!agent.ok) continue
      const serialized = serializeMermaid(agent.value)
      expect(serialized).toContain(`title ${sourceTitle}`)
      if (!inline) expect(serialized).toBe(source)
      const changed = mutate(agent.value, { kind: 'set_slice_value', label: 'X', value: 2 })
      expect(changed.ok).toBe(true)
      if (changed.ok) expect(decodeXML(titleXml(serializeMermaid(changed.value)))).toBe(display)
    }
  }
})

test('Pie title entity projection cannot inject markup or terminal controls', () => {
  const source = 'pie\n  title A#60;script#62;B\n  "X" : 1\n'
  expect(parsePieChart(source.trim().split('\n')).displayTitle).toBe('A<script>B')
  expect(titleXml(source)).toBe('A&lt;script&gt;B')
  expect(renderMermaidASCII(source, { colorMode: 'html' })).not.toContain('<script>')
  for (const code of ['7', '9', '10', '13', '27', '127', '129']) {
    const bad = `pie\n  title A#${code};B\n  "X" : 1\n`
    expect(() => renderMermaidSVG(bad)).toThrow(/Pie entity projects a terminal control character/)
    for (const colorMode of ['none', 'ansi16', 'ansi256', 'truecolor', 'html'] as const) {
      expect(() => renderMermaidASCII(bad, { colorMode })).toThrow(/Pie entity projects a terminal control character/)
    }
  }
})

test('Pie title metadata covers entity-produced leading and trailing whitespace cells', () => {
  for (const [sourceTitle, visible] of [
    ['#32;X', ' X'],
    ['X#32;', 'X '],
    ['#32;X#32;', ' X '],
    ['#160;X', '\u00a0X'],
    ['#32;', ' '],
    ['#32;#32;', '  '],
    ['#160;', '\u00a0'],
  ] as const) {
    const source = `pie title ${sourceTitle}\n  "Y" : 1\n`
    for (const colorMode of ['none', 'html'] as const) {
      const meta = renderMermaidASCIIWithMeta(source, { colorMode })
      const title = meta.regions.find(region => region.id === 'title')
      expect(title?.projectedText).toBe(visible)
      expect(title?.canvasRow).toBe(0)
      expect(title?.canvasColStart).toBe(0)
      expect(title?.canvasColEnd).toBe(visible.length)
      expect(title?.authoredTextCells?.map(cell => cell.glyph).join('')).toBe(visible)
      expect(terminalText(meta.ascii, colorMode)).toStartWith(visible)
    }
  }
})

test('entity-encoded Pie directive grammar does not consume authored title entities or split inline title spans', () => {
  for (const [source, authoredTitle, visible] of [
    ['pie title A#65;B\n  "X" : 1\n', 'A#65;B', 'AAB'],
    ['pie title A;B\n  "X" : 1\n', 'A;B', 'A;B'],
    ['pie\n  t&#105;tle A&#65;B\n  "X" : 1\n', 'A&#65;B', 'AAB'],
    ['pie title &#32;X\n  "X" : 1\n', '&#32;X', ' X'],
    ['pie\n  title &#32;X\n  "X" : 1\n', '&#32;X', ' X'],
  ] as const) {
    const agent = parseRegisteredMermaid(source)
    expect(agent.ok).toBe(true)
    if (!agent.ok) continue
    expect(agent.value.body.kind).toBe('pie')
    if (agent.value.body.kind === 'pie') expect(agent.value.body.title).toBe(authoredTitle)
    expect(serializeMermaid(agent.value)).toContain(`title ${authoredTitle}`)
    expect(decodeXML(titleXml(source))).toBe(visible)
    const firstLineLength = source.indexOf('\n')
    if (source.startsWith('pie title')) {
      expect(agent.value.source.spans?.preserved.header.end.offset).toBe(firstLineLength)
      expect(agent.value.source.spans?.preserved.body.start.offset).toBe(firstLineLength + 1)
    }
  }
})

test('reviewed Pie title, named-reference, formatting, and escaped-newline sources paint display text', () => {
  for (const { source, title, legend } of [
    { source: 'pie showData\n  title A#65;B\n  "X" : 1\n  "Y" : 2\n', title: 'AAB', legend: 'X [1] (33.3%)' },
    { source: 'pie showData\n  title Named references\n  "A#reg;B" : 1\n  "C" : 2\n', title: 'Named references', legend: 'A®B [1] (33.3%)' },
    { source: 'pie showData\n  title T<b>itle</b>\n  "A<br>B" : 1\n  "C" : 2\n', title: 'T&lt;b&gt;itle&lt;/b&gt;', legend: 'A&lt;br&gt;B [1] (33.3%)' },
    { source: 'pie showData\n  title Escaped newline\n  "A\\nB" : 1\n  "Control" : 2\n', title: 'Escaped newline', legend: 'A B [1] (33.3%)' },
  ]) {
    expect(titleXml(source)).toBe(title)
    expect(legendXml(source)).toBe(legend)
    expect(renderMermaidSVG(source)).not.toMatch(/<tspan\b[^>]*\b(?:font-weight="(?:bold|700)"|font-style="italic")/)
  }
})

test('Pie inline showData title keeps authored entity spelling and an entity-created tag stays literal', () => {
  const inline = 'pie showData title A#65;B\n  "X" : 1\n'
  const parsed = parseRegisteredMermaid(inline)
  expect(parsed.ok).toBe(true)
  if (parsed.ok && parsed.value.body.kind === 'pie') {
    expect(parsed.value.body.title).toBe('A#65;B')
    expect(serializeMermaid(parsed.value)).toContain('title A#65;B')
  }
  expect(titleXml(inline)).toBe('AAB')
  const markup = 'pie\n  title A#60;br#62;B\n  "X" : 1\n'
  expect(parsePieChart(markup.trim().split('\n')).displayTitle).toBe('A<br>B')
  expect(titleXml(markup)).toBe('A&lt;br&gt;B')
  expect(renderMermaidASCII(markup, { colorMode: 'none' })).toStartWith('A<br>B\n')
  expect(renderMermaidASCIIWithMeta(markup, { colorMode: 'none' }).regions[0]?.projectedText).toBe('A<br>B')
  const mixed = 'pie\n  title A#65;<b>B</b>\n  "X" : 1\n'
  expect(titleXml(mixed)).toBe('AA&lt;b&gt;B&lt;/b&gt;')
  expect(renderMermaidASCII(mixed, { colorMode: 'none' })).toStartWith('AA<b>B</b>\n')
})

test('Pie entity display follows authored expectations while preserving section identity', async () => {
  for (const { sourceLabel, display, xml } of cases) {
    const source = `pie\n  "${sourceLabel}" : 1\n`
    const parsed = parsePieChart(source.trim().split('\n'))
    expect(parsed.entries[0]!.label).toBe(sourceLabel)
    expect(parsed.entries[0]!.displayLabel ?? sourceLabel).toBe(display)
    expect(legendXml(source)).toStartWith(`${xml} (100.0%)`)
    const terminal = renderMermaidASCII(source, { colorMode: 'none' })
    expect(terminal).toStartWith(`${display}  `)
    const meta = renderMermaidASCIIWithMeta(source, { colorMode: 'none' })
    expect(meta.regions.filter(region => region.kind === 'node' || region.id === 'title').map(region => [region.id, region.projectedText]))
      .toEqual([['slice-0', display]])
    const htmlMeta = renderMermaidASCIIWithMeta(source, { colorMode: 'html' })
    expect(htmlMeta.regions.filter(region => region.kind === 'node' || region.id === 'title').map(region => [region.id, region.projectedText]))
      .toEqual([['slice-0', display]])
    expect(await renderMermaidSVGAsync(source)).toBe(renderMermaidSVG(source))

    const agent = parseRegisteredMermaid(source)
    expect(agent.ok).toBe(true)
    if (!agent.ok) continue
    expect(agent.value.body.kind).toBe('pie')
    expect(serializeMermaid(agent.value)).toBe(source)
    const changed = mutate(agent.value, { kind: 'set_slice_value', label: sourceLabel, value: 2 })
    expect(changed.ok).toBe(true)
    if (changed.ok) expect(decodeXML(legendXml(serializeMermaid(changed.value)))).toStartWith(display)
  }
})

test('Pie entity display transformation does not replace section keys or merge different spellings', () => {
  const source = 'pie\n  "A&#35;B" : 1\n  "A#B" : 2\n'
  const entries = parsePieChart(source.trim().split('\n')).entries
  expect(entries.map(entry => [entry.label, entry.displayLabel ?? entry.label, entry.value]))
    .toEqual([['A&#35;B', 'A#B', 1], ['A#B', 'A#B', 2]])
  const svg = renderMermaidSVG(source)
  expect([...svg.matchAll(/data-label="([^"]+)" data-value="([^"]+)"/g)].map(match => [decodeXML(match[1]!), Number(match[2])]))
    .toEqual([['A&#35;B', 1], ['A#B', 2]])
  const regions = renderMermaidASCIIWithMeta(source, { colorMode: 'none' }).regions
  expect(regions.filter(region => region.kind === 'node' || region.id === 'title').map(region => [region.id, region.projectedText, region.canvasRow]))
    .toEqual([['slice-0', 'A#B', 0], ['slice-1', 'A#B', 1]])
})

test('Pie style/classDef prepass changes visible text only where pinned Mermaid strips the semicolon', () => {
  for (const prefix of ['styleX', 'classDefX']) {
    const source = `pie\n  "${prefix}:#35;" : 1\n`
    const entry = parsePieChart(source.trim().split('\n')).entries[0]!
    expect(entry.label).toBe(`${prefix}:#35;`)
    expect(entry.displayLabel).toBe(`${prefix}:#35`)
    expect(renderMermaidASCII(source, { colorMode: 'none' })).toStartWith(`${prefix}:#35  `)
  }
})

test('projected terminal controls are diagnosed before SVG or terminal output', () => {
  for (const sourceLabel of [
    'A#7;B', 'A#9;B', 'A#10;B', 'A#13;B', 'A#127;B', 'A#129;B',
  ]) {
    const source = `pie\n  "${sourceLabel}" : 1\n`
    const diagnostic = /Pie entity (?:projects|projection creates) a terminal control character/
    expect(() => renderMermaidSVG(source)).toThrow(diagnostic)
    for (const colorMode of ['none', 'ansi16', 'html'] as const) {
      expect(() => renderMermaidASCII(source, { colorMode })).toThrow(diagnostic)
    }
  }
})

test('full named HTML references follow pinned Pie marker cleanup and reject named controls', () => {
  // The first six outcomes were observed from pinned Mermaid 11.16 in a
  // strict-security browser render. `notit` exercises HTML's legacy prefix
  // rule, which a small hand-written name map cannot reproduce.
  const browserVisible = [
    ['reg', '®'], ['euro', '€'], ['trade', '™'],
    ['frac12', '½'], ['NotEqualTilde', '≂̸'], ['notit', '¬it;'],
    ['REG', '®'], ['Euro', '&Euro;'], ['unknown', '&unknown;'],
  ] as const
  for (const [name, visible] of browserVisible) {
    const source = `pie\n  "A#${name};B" : 1\n`
    const chart = parsePieChart(source.trim().split('\n'))
    expect(chart.entries[0]?.label).toBe(`A#${name};B`)
    expect(chart.entries[0]?.displayLabel).toBe(`A${visible}B`)
    expect(decodeXML(legendXml(source))).toStartWith(`A${visible}B`)
    expect(renderMermaidASCII(source, { colorMode: 'none' })).toStartWith(`A${visible}B`)
  }
  for (const name of ['Tab', 'NewLine'] as const) {
    const source = `pie\n  "A#${name};B" : 1\n`
    expect(() => renderMermaidSVG(source)).toThrow(/Pie entity projects a terminal control character/)
    for (const colorMode of ['none', 'ansi16', 'ansi256', 'truecolor', 'html'] as const) {
      expect(() => renderMermaidASCII(source, { colorMode })).toThrow(/Pie entity projects a terminal control character/)
    }
  }
})

test('entity-created backslashes remain printable after the source escape pass', () => {
  for (const [sourceLabel, visible] of [
    ['A#92;nB', 'A\\nB'],
    ['A#92;rB', 'A\\rB'],
    ['A#92;tB', 'A\\tB'],
    ['A#92;#114;B', 'A\\rB'],
  ] as const) {
    const source = `pie\n  "${sourceLabel}" : 1\n`
    const entry = parsePieChart(source.trim().split('\n')).entries[0]!
    expect(entry.displayLabel).toBe(visible)
    expect(decodeXML(legendXml(source))).toStartWith(visible)
    for (const colorMode of ['none', 'ansi16', 'html'] as const) {
      const rendered = renderMermaidASCII(source, { colorMode })
      expect(rendered).toContain(visible)
      expect(renderMermaidASCIIWithMeta(source, { colorMode }).regions[0]?.projectedText).toBe(visible)
    }
  }
})

test('entity-produced tag lookalikes remain literal Pie legend and metadata text', () => {
  for (const [sourceLabel, visible] of [
    ['A#60;br#62;B', 'A<br>B'],
    ['A#60;b#62;X#60;/b#62;B', 'A<b>X</b>B'],
    ['A&#60;b>B', 'A<b>B'],
  ] as const) {
    const source = `pie\n  "${sourceLabel}" : 1\n`
    const svg = renderMermaidSVG(source)
    expect(svg).not.toMatch(/<tspan\b[^>]*\bfont-weight="(?:bold|700)"/)
    expect(decodeXML(legendXml(source))).toStartWith(visible)
    expect(renderMermaidASCII(source, { colorMode: 'none' })).toStartWith(visible)
    expect(renderMermaidASCIIWithMeta(source, { colorMode: 'none' }).regions[0]?.projectedText).toBe(visible)
  }
})

test('an escaped marker is source text, not a newly authored entity', () => {
  const source = 'pie\n  "A#\\35;B" : 1\n'
  const entry = parsePieChart(source.trim().split('\n')).entries[0]!
  expect(entry).toEqual({ label: 'A#35;B', value: 1 })
  expect(decodeXML(legendXml(source))).toStartWith('A#35;B')
  expect(renderMermaidASCIIWithMeta(source, { colorMode: 'none' }).regions[0]?.projectedText).toBe('A#35;B')
})

test('a pre-existing authored escape remains accepted beside printable entity text', () => {
  const source = 'pie\n  "A\\nB&#35;" : 1\n'
  const entry = parsePieChart(source.trim().split('\n')).entries[0]!
  expect(entry.label).toBe('A\nB&#35;')
  expect(entry.displayLabel).toBe('A B#')
})

test('projected Pie entity text remains escaped in SVG and HTML terminal output', () => {
  const source = 'pie\n  "A&#60;img src=x onerror=alert(1)&#62;B" : 1\n'
  const svg = renderMermaidSVG(source)
  expect(svg).not.toContain('<img')
  expect(svg).toContain('A&lt;img src=x onerror=alert(1)&gt;B')
  const html = renderMermaidASCII(source, { colorMode: 'html' })
  expect(html).not.toContain('<img')
  expect(withoutTerminalColor(html)).toContain('A&lt;img src=x onerror=alert(1)&gt;B')
})

// A reference is read once, as content: a line break one spells is a line
// break, as in every family; what one spells is never read again.
test('a Pie reference is read once on every surface', () => {
  for (const [source, lines] of [
    ['pie\n  "q&#10;z" : 1\n', ['q', 'z (100.0%)']],
    ['pie\n  "x&#92;ny" : 1\n', ['x\\ny (100.0%)']],
    ['pie\n  "a&#9;b&#7;c" : 1\n', ['a b?c (100.0%)']],
    ['pie\n  "R&#38;D" : 1\n', ['R&D (100.0%)']],
  ] as const) {
    const legend = renderMermaidSVG(source).match(/class="pie-legend-text"[^>]*>([\s\S]*?)<\/text>/)![1]!
    const shown = [...legend.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/g)].map(match => decodeXML(match[1]!))
    expect({ source, shown: shown.length ? shown : [decodeXML(legend)] }).toEqual({ source, shown: [...lines] })
    expect(renderMermaidASCII(source, { colorMode: 'none' })).toStartWith(lines[0].replace(' (100.0%)', ''))
    const agent = parseRegisteredMermaid(source)
    expect(agent.ok && agent.value.body.kind).toBe('pie')
    if (agent.ok) expect(serializeMermaid(agent.value)).toBe(source)
  }
  const title = 'pie\n  title R&amp;D&#10;Z\n  "X" : 1\n'
  expect(renderMermaidASCII(title, { colorMode: 'none' })).toStartWith('R&D\nZ\n')
  expect(parseRegisteredMermaid(title).ok).toBe(true)
})

// A line-break reference in a title written on the header line is the
// title's content, as on a line of its own: a title of two lines, drawn,
// typed and written back alike.
test('a Pie title on the header line reads a line-break reference as the title does', () => {
  for (const [header, body] of [
    ['pie title R&#38;D&#10;x\n  "a": 1', 'pie\n  title R&#38;D&#10;x\n  "a": 1'],
    ['pie showData title Plans&#10;"a": 1', 'pie showData\n  title Plans&#10;"a": 1'],
  ] as const) {
    const parsed = parseRegisteredMermaid(header)
    const reference = parseRegisteredMermaid(body)
    if (!parsed.ok || !reference.ok) throw new Error('Expected both forms to parse')
    expect(parsed.value.body).toEqual(reference.value.body)
    expect(renderMermaidASCII(header)).toBe(renderMermaidASCII(body))
    expect(renderMermaidSVG(header)).toBe(renderMermaidSVG(body))
    expect(parseRegisteredMermaid(serializeMermaid(parsed.value)).ok && serializeMermaid(parsed.value)).toBe(serializeMermaid(reference.value))
  }
  expect(renderMermaidASCII('pie title R&#38;D&#10;x\n  "a": 1').split('\n').slice(0, 2).map(line => line.trim())).toEqual(['R&D', 'x'])
})
