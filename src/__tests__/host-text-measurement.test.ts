import { serializeMermaid } from '../agent/serialize.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { projectUsecaseGraph } from '../usecase/graph.ts'
import { resolveNodeInlineStyle } from '../color-resolver.ts'
import { decodedSvgAttributeValue, scanSvgStartTags } from '../svg-structure.ts'
import { describe, expect, test } from 'bun:test'
import {
  createMermaidBrowserPNGRenderer,
  createMermaidRenderer,
  DEFAULT_TEXT_MEASUREMENT_PROFILE,
  DefaultBackend,
  measureTextWidth,
  parseRegisteredMermaid,
  registerBackend,
  renderMermaidASCIIWithReceipt,
  renderMermaidSVG,
  validateSerializableRenderOptions,
  type ProfileTextMeasurementInput,
  type RenderOptions,
  type TextMeasurementProfile,
} from '../index.ts'
import { createMermaidPNGRenderer } from '../agent/png.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import { positionResolvedFamilyArtifact } from '../agent/family-layouts.ts'
import { layoutMermaidWithReceipt } from '../agent/core.ts'
import { receiptOf, resolveRenderRequestForExecution } from '../render-contract.ts'
import type { PositionedRadarChart } from '../radar/types.ts'
import { pngFixture } from './helpers/png-fixture.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

const SOURCE = 'flowchart TD\n  A[Hello world]'
const RADAR_SOURCE = 'radar-beta\naxis a["AB"],b["CD"],c["EF"]\ncurve v["GH"]{1,2,3}'

const LOCAL_FONT_GRAPHS = [
  ['Flowchart', 'flowchart TB\nA[HHHiiii] --> B[HHHiiii]'],
  ['State', 'stateDiagram-v2\nA: HHHiiii\nB: HHHiiii\nA --> B'],
  ['Agentflow', 'agentflow-beta TB\nA[HHHiiii] --> B[HHHiiii]'],
  ['Swimlane', 'swimlane-beta LR\nsubgraph lane[Team]\nA[HHHiiii] --> B[HHHiiii]\nend'],
  ['Usecase', 'usecase-beta\nA("HHHiiii")\nB("HHHiiii")\nA --> B'],
]

function profile(measure: TextMeasurementProfile['measure'] = ({ text }) => [...text].length * 10): TextMeasurementProfile {
  return { id: 'test:font-metrics', version: '1.0.0', measure }
}

describe('trusted host pixel measurement profiles', () => {
  test('the selected profile controls both node geometry and painted text advances', () => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * 10
    }) })
    const { svg, receipt } = renderer.renderMermaidSVGWithReceipt(SOURCE, { font: 'Acme Sans' })
    // Eleven glyphs at ten pixels, plus the graph node's forty-pixel inset.
    expect(svg).toMatch(/<rect[^>]*width="150"/)
    expect(svg).toMatch(/<text[^>]*textLength="110"[^>]*>Hello world<\/text>/)
    expect(inputs).toContainEqual({ text: 'Hello world', fontFamily: 'Acme Sans', fontSize: 13, fontWeight: 500, fontStyle: 'normal', monospace: false })
    expect(receipt.textMeasurement).toEqual({ id: 'test:font-metrics', version: '1.0.0' })
    expect(receipt.executionDecision?.textMeasurement).toEqual(receipt.textMeasurement)
  })

  for (const family of BUILTIN_FAMILY_METADATA) {
    test(`${family.id} uses the host profile in its graphical text pipeline`, () => {
      const visible: string[] = []
      const renderer = createMermaidRenderer({ textMeasurement: profile(({ text, fontSize }) => {
        if (text.trim()) visible.push(text)
        return [...text].length * fontSize
      }) })
      const result = renderer.renderMermaidSVGWithReceipt(family.example)
      expect(visible.length).toBeGreaterThan(0)
      expect(result.svg).toContain('<svg')
      expect(result.receipt.textMeasurement?.id).toBe('test:font-metrics')
    })
  }

  test('prepared formatting and monospace members retain their actual typography', () => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * input.fontSize
    }) })
    renderer.renderMermaidSVG('flowchart TD\nA["<b>bold</b> <i>italic</i>"]')
    renderer.renderMermaidSVG('classDiagram\nclass A {\n+run()\n}')
    expect(inputs.some(input => input.text === 'bold' && input.fontWeight >= 700)).toBe(true)
    expect(inputs.some(input => input.text === 'italic' && input.fontStyle === 'italic')).toBe(true)
    expect(inputs.some(input => input.monospace && input.fontFamily === 'JetBrains Mono' && input.text.includes('run'))).toBe(true)
  })

  test('the measured font follows group overrides and distinct font widths do not share a cache entry', () => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * (input.fontFamily === 'Georgia' ? 30 : 10)
    }) })
    const svg = renderer.renderMermaidSVG('flowchart TD\nsubgraph S[Header]\nA[Header]\nend', {
      font: 'Inter',
      style: { roles: { node: { fontSize: 12, fontWeight: 600 }, group: { fontFamily: 'Georgia' } } },
    })
    expect(inputs).toContainEqual({ text: 'Header', fontFamily: 'Inter', fontSize: 12, fontWeight: 600, fontStyle: 'normal', monospace: false })
    expect(inputs).toContainEqual({ text: 'Header', fontFamily: 'Georgia', fontSize: 12, fontWeight: 600, fontStyle: 'normal', monospace: false })
    expect(svg).toMatch(/<text[^>]*font-family="Georgia"[^>]*textLength="180"[^>]*>Header<\/text>/)
    expect(svg).toMatch(/<text[^>]*textLength="60"[^>]*>Header<\/text>/)
  })

  test.each([
    ['architecture', 'architecture-beta\ngroup S(cloud)[Header]\nservice A(server)[Node] in S'],
    ['class', 'classDiagram\nnamespace Header {\nclass A\n}'],
    ['sequence', 'sequenceDiagram\nparticipant A\nloop Header\nA->>A: ping\nend'],
    ['journey', 'journey\nsection Header\nTask: 4: User'],
    ['timeline', 'timeline\nsection Header\n2026: Launch'],
  ])('%s measures its group text in the font it paints', (_family, source) => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * 10
    }) })
    const svg = renderer.renderMermaidSVG(source, { style: { roles: { group: { fontFamily: 'Georgia' } } } })
    expect(svg).toContain('font-family="Georgia"')
    expect(inputs.some(input => input.text.includes('Header') && input.fontFamily === 'Georgia')).toBe(true)
  })

  test.each([
    ['flowchart', 'flowchart TD\nA[Node]'],
    ['state', 'stateDiagram-v2\n[*] --> Ready'],
    ['class', 'classDiagram\nclass A'],
    ['er', 'erDiagram\nA'],
    ['sequence', 'sequenceDiagram\nparticipant A'],
    ['mindmap', 'mindmap\nroot((Root))'],
    ['c4', 'C4Context\nSystem(a,"API")'],
  ])('%s measures its visible diagram title in the emitted group font', (_family, source) => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * (input.fontFamily === 'Georgia' ? 30 : 10)
    }) })
    const svg = renderer.renderMermaidSVG(`---\ntitle: Runtime\n---\n${source}`, { font: 'Inter', style: { roles: { group: { fontFamily: 'Georgia' } } } })
    expect(inputs.some(input => input.text === 'Runtime' && input.fontFamily === 'Georgia')).toBe(true)
    expect(svg).toMatch(/<text[^>]*class="diagram-title"[^>]*font-family="Georgia"[^>]*textLength="210"[^>]*>Runtime<\/text>/)
  })

  test('C4 boundary metrics and emission share the configured group font', () => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * (input.fontFamily === 'Georgia' ? 30 : 10)
    }) })
    const svg = renderer.renderMermaidSVG('C4Container\nSystem_Boundary(g,"Header") {\nContainer(a,"API","Go")\n}', { font: 'Inter', style: { roles: { group: { fontFamily: 'Georgia' } } } })
    expect(inputs.some(input => input.text === 'Header' && input.fontFamily === 'Georgia')).toBe(true)
    expect(svg).toMatch(/<text[^>]*font-family="Georgia"[^>]*>[\s\S]*?<tspan[^>]*textLength="180"[^>]*>Header<\/tspan>/)
  })

  test('Journey title and task font overrides are measured before their SVG text is fitted', () => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * (input.fontFamily === 'Georgia' ? 30 : 10)
    }) })
    const svg = renderer.renderMermaidSVG('journey\ntitle Runtime\nsection Work\nTask: 4: User', { font: 'Inter', mermaidConfig: { journey: { titleFontFamily: 'Georgia', taskFontFamily: 'Georgia' } } })
    for (const text of ['Runtime', 'Task']) expect(inputs.some(input => input.text === text && input.fontFamily === 'Georgia')).toBe(true)
    expect(svg).toMatch(/<text[^>]*class="journey-title"[^>]*font-family="Georgia"[^>]*textLength="210"[^>]*>Runtime<\/text>/)
    expect(svg).toMatch(/<text[^>]*class="journey-task-text"[^>]*textLength="120"[^>]*>Task<\/text>/)
  })

  test.each([
    { family: 'Flowchart direct', source: 'flowchart TB\nA[IIIIIIIIIIIIIIII] --> B[IIIIIIIIIIIIIIII]\nstyle A font-family:Share Tech Mono' },
    { family: 'Flowchart classes', source: 'flowchart TB\nA[IIIIIIIIIIIIIIII] --> B[IIIIIIIIIIIIIIII]\nclassDef local font-family:Share Tech Mono\nclass A local' },
    { family: 'Swimlane direct', source: 'swimlane-beta LR\nsubgraph lane[Team]\nA[IIIIIIIIIIIIIIII] --> B[IIIIIIIIIIIIIIII]\nend\nstyle A font-family:Share Tech Mono' },
    { family: 'Agentflow classes', source: 'agentflow-beta TB\nA[IIIIIIIIIIIIIIII] --> B[IIIIIIIIIIIIIIII]\nclassDef local font-family:Share Tech Mono\nclass A local' },
    { family: 'State classes with numeric shape styles', source: 'stateDiagram-v2\nA: IIIIIIIIIIIIIIII\nB: IIIIIIIIIIIIIIII\nA --> B\nclassDef local font-family:Share Tech Mono,rx:9,stroke-dasharray:3 2\nclass A local' },
    { family: 'State direct with numeric shape styles', source: 'stateDiagram-v2\nA: IIIIIIIIIIIIIIII\nB: IIIIIIIIIIIIIIII\nA --> B\nclassDef local font-family:Inter\nclass A local\nstyle A font-family:Share Tech Mono,rx:9,stroke-dasharray:3 2' },
  ])('$family selects the same local face for metrics, node bounds and emitted text', ({ source }) => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * (input.fontFamily === 'Share Tech Mono' ? 12 : 4)
    }) })
    // The certificate is read, so the render asks for it (plan decision 45).
    const output = withCertificationAsked('report', () => renderer.renderMermaidSVGWithReceipt(source, { font: 'Inter' }))
    const tags = scanSvgStartTags(output.svg).map(tag => ({ name: tag.name, ...Object.fromEntries(tag.attributes.map(a => [a.name, a.value])) })) as Array<Record<string, string>>
    const shape = (id: string) => tags.find(tag => tag['data-id'] === `node-shape:${id}`)!
    const label = (id: string) => {
      const box = shape(id), cx = Number(box.x) + Number(box.width) / 2
      return tags.find(tag => tag.name === 'text' && Math.abs(Number(tag.x) - cx) < 0.01 && Number(tag.y) >= Number(box.y) && Number(tag.y) <= Number(box.y) + Number(box.height))!
    }
    expect(inputs.some(input => input.text === 'IIIIIIIIIIIIIIII' && input.fontFamily === 'Share Tech Mono' && input.monospace)).toBe(true)
    expect(inputs.some(input => input.text === 'IIIIIIIIIIIIIIII' && input.fontFamily === 'Inter' && !input.monospace)).toBe(true)
    expect(Number(shape('A').width)).toBe(232)
    expect(Number(shape('B').width)).toBe(104)
    expect(label('A')['font-family']).toBe('Share Tech Mono')
    expect(label('A').textLength).toBe('192')
    expect(label('B').textLength).toBe('64')
    expect(output.receipt.layoutCertification).toMatchObject({ status: 'passed' })
  })

  test('local faces wrap before sizing while direct styles override classes and preserve role typography', () => {
    const inputs: ProfileTextMeasurementInput[] = []
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      inputs.push(input)
      return [...input.text].length * (input.fontFamily === 'Share Tech Mono' ? 12 : 4)
    }) })
    const source = 'flowchart TB\nA[iiii iiii] --> B[iiii iiii]\nclassDef local font-family:Inter\nclass A local\nstyle A font-family:Share Tech Mono'
    const { svg } = renderer.renderMermaidSVGWithReceipt(source, { font: 'Inter', wrappingWidth: 60, style: { roles: { node: { fontWeight: 700, letterSpacing: 1 } } } })
    const tags = scanSvgStartTags(svg).map(tag => Object.fromEntries(tag.attributes.map(a => [a.name, a.value])))
    const a = tags.find(tag => tag['data-id'] === 'node-shape:A')!, b = tags.find(tag => tag['data-id'] === 'node-shape:B')!
    expect(Number(a.height)).toBeGreaterThan(Number(b.height))
    expect(inputs.some(input => input.fontFamily === 'Share Tech Mono' && input.fontWeight === 700 && input.monospace)).toBe(true)
    expect(inputs.some(input => input.fontFamily === 'Inter' && input.fontWeight === 700 && !input.monospace)).toBe(true)
    expect(svg).toContain('letter-spacing="1"')
  })

  test('Usecase actors and ellipses share local font sizing with their retained painted block', () => {
    const source = 'usecase-beta\nactor A("IIIIIIIIIIIIIIII")\nC("IIIIIIIIIIIIIIII")\nB("IIIIIIIIIIIIIIII")\nA --> C\nC --> B\nclassDef local font-family:Share Tech Mono\nclass A,C local'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw Error('Expected Usecase source')
    const original = structuredClone(parsed.value.body)
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => input.text.length * (input.fontFamily === 'Share Tech Mono' ? 12 : 4)) })
    const result = withCertificationAsked('report', () => renderer.renderMermaidSVGWithReceipt(parsed.value))
    const ellipses = scanSvgStartTags(result.svg).filter(tag => tag.name === 'ellipse').map(tag => Object.fromEntries(tag.attributes.map(a => [a.name, a.value])))
    expect(ellipses.map(tag => Number(tag.rx))).toEqual([164, 68])
    expect(result.svg.match(/textLength="192"/g)).toHaveLength(2)
    expect(result.svg.match(/textLength="64"/g)).toHaveLength(1)
    expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
    expect(parsed.value.body).toEqual(original)
  })

  test('local face advances fit a circular node without replacing its outline contract', () => {
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => input.text.length * (input.fontFamily === 'Share Tech Mono' ? 12 : 4)) })
    const result = withCertificationAsked('report', () => renderer.renderMermaidSVGWithReceipt('flowchart TB\nA((IIIIIIIIIIIIIIII)) --> B[Done]\nstyle A font-family:Share Tech Mono'))
    const circle = scanSvgStartTags(result.svg).find(tag => tag.name === 'circle' && tag.attributes.some(a => a.name === 'data-id' && a.value === 'node-shape:A'))!
    const radius = Number(circle.attributes.find(a => a.name === 'r')!.value)
    // Sixteen independently supplied 12px advances: the corners of their
    // 192px by 16.9px occupied text rectangle must fit the actual circle.
    expect(Math.hypot(96, 8.45)).toBeLessThan(radius)
    expect(result.svg).toContain('textLength="192"')
    expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
  })

  test.each(LOCAL_FONT_GRAPHS)('%s local CSS values inherit captured diagram metrics or disclose a bounded projection', (_family, base) => {
    const projected = ['initial', 'var(--external-font)', 'BadFamily(Example) !important']
    for (const value of ['inherit', 'unset', 'revert', 'revert-layer', 'var(--font)', 'var(--font, Caveat)', 'var(--font, Caveat) !important', ...projected]) {
      const inputs: ProfileTextMeasurementInput[] = []
      const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
        inputs.push(input)
        return input.text.length * (input.fontFamily === 'Share Tech Mono' ? 17 : 3)
      }) })
      const sourceValue = _family === 'Usecase' ? value.replaceAll(',', '\\,') : value
      const source = `${base}\nclassDef local font-family:Inter\nclass A local\nstyle A font-family:${sourceValue}`
      const result = withCertificationAsked('report', () => renderer.renderMermaidSVGWithReceipt(source, { style: { font: 'Share Tech Mono' } }))
      const labels = inputs.filter(input => input.text === 'HHHiiii')
      expect({ value, faces: [...new Set(labels.map(input => input.fontFamily))] }).toEqual({ value, faces: ['Share Tech Mono'] })
      expect(new Set(labels.map(input => input.monospace)).size).toBe(1)
      expect(result.svg.match(/textLength="119"/g)).toHaveLength(2)
      expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
      const checked = verifyMermaid(source, { renderOptions: { font: 'Share Tech Mono' } })
      expect(checked.warnings.some(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.syntax === 'local_font_projection' && warning.node === 'A')).toBe(projected.includes(value))
    }
  })

  test.each(LOCAL_FONT_GRAPHS)('%s keeps declaration priority in source and uses the selected family for graphical text', (_family, base) => {
    const source = `${base}\nclassDef local font-family:monospace !important\nclass A local\nstyle B font-family:serif ! Important`
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw Error('Expected retained graph styles')
    const canonical = serializeMermaid(parsed.value)
    expect(canonical).toContain('monospace !important')
    expect(canonical).toContain('serif ! Important')
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => input.text.length * (input.monospace ? 12 : 6)) })
    for (const input of [source, parsed.value, canonical]) {
      const { svg } = renderer.renderMermaidSVGWithReceipt(input, { font: 'Inter' })
      const paintedFonts = scanSvgStartTags(svg).filter(tag => tag.name === 'text').map(tag => [
        decodedSvgAttributeValue(tag, 'font-family'), decodedSvgAttributeValue(tag, 'textLength'),
      ])
      expect(paintedFonts).toContainEqual(["'Share Tech Mono', monospace", '84'])
      expect(paintedFonts).toContainEqual(['serif', '42'])
      const checked = verifyMermaid(input)
      expect(checked.ok).toBe(true)
      expect(checked.warnings.some(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.syntax === 'local_font_projection')).toBe(false)
    }
    expect(serializeMermaid(parsed.value)).toBe(canonical)
    const plain = renderMermaidASCIIWithReceipt(`${base}\nclassDef local font-family:monospace\nclass A local\nstyle B font-family:serif`, { colorMode: 'none' })
    const terminal = renderMermaidASCIIWithReceipt(source, { colorMode: 'none' })
    expect(terminal.text).toContain('HHHiiii')
    expect(terminal.text).toBe(plain.text)
    expect(terminal.terminalStyle.diagnostics.map(item => item.feature)).toEqual(plain.terminalStyle.diagnostics.map(item => item.feature))
  })

  test('baseline-admitted literal family spellings retain source and neighboring paint with an explicit projection', () => {
    const slash = String.fromCharCode(92)
    const values = [`Foo${slash.repeat(2)}`, `Foo${slash.repeat(2)}Family`, `Foo${slash} Font`, `F${slash}6f o`, 'École', "'日本語'", 'var(--external, École)', `var(--external, var(--other, Foo${slash.repeat(2)}))`, `var(--font, Foo${slash.repeat(2)})`, 'var(--external, var(--font, École))', 'var(--external, var(--other, École) )', 'var(--external, var(--font, École) )']
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => input.text.length * (input.fontFamily === 'Share Tech Mono' ? 17 : 3)) })
    for (const base of ['flowchart TB\nA[HHHiiii] --> B[HHHiiii]', 'agentflow-beta TB\nA[HHHiiii] --> B[HHHiiii]', 'stateDiagram-v2\nA: HHHiiii\nB: HHHiiii\nA --> B']) {
      for (const family of values) for (const directive of [`style A font-family:${family},fill:red`, `classDef local font-family:${family},fill:red\nclass A local`]) {
        const source = `${base}\n${directive}`
        const parsed = parseRegisteredMermaid(source)
        if (!parsed.ok) throw Error('Expected retained literal font data')
        const before = structuredClone(parsed.value.body)
        for (const input of [source, parsed.value, serializeMermaid(parsed.value)]) {
          const result = withCertificationAsked('report', () => renderer.renderMermaidSVGWithReceipt(input, { font: 'Share Tech Mono' }))
          expect(result.svg.match(/textLength="119"/g)).toHaveLength(2)
          expect(result.svg).toMatch(/fill="(?:red|#ff0000)"/)
          expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
          const projected = verifyMermaid(input).warnings.some(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.syntax === 'local_font_projection' && warning.node === 'A')
          expect(projected).toBe(!["var(--external, var(--font, École))", "var(--external, var(--font, École) )", `var(--font, Foo${slash.repeat(2)})`].includes(family))
        }
        expect(parsed.value.body).toEqual(before)
      }
    }
  })

  test('Usecase family lists preserve declaration boundaries for direct/class and serialized source', () => {
    const family = "'Primary Face', 'Second Face', monospace"
    const declarations = [`font-family:${family}`, 'fill:rgba(10,20,30,0.5)', 'color:rgb(1,2,3)']
    const styles = declarations.map(value => value.replaceAll(',', '\\,')).join(',')
    for (const directive of [`style A ${styles}`, `classDef local ${styles}\nclass A local`]) {
      const source = `usecase-beta\nactor A("HHHiiii")\nB("Control")\nA --> B\n${directive}`
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok || parsed.value.body.kind !== 'usecase') throw Error('Expected Usecase source')
      expect(resolveNodeInlineStyle('A', projectUsecaseGraph(parsed.value.body))).toMatchObject({ 'font-family': family, fill: 'rgba(10,20,30,0.5)', color: 'rgb(1,2,3)' })
      const inputs: ProfileTextMeasurementInput[] = []
      const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
        inputs.push(input)
        return input.text.length * (input.fontFamily === family ? 17 : 3)
      }) })
      for (const input of [source, parsed.value, serializeMermaid(parsed.value)]) {
        inputs.length = 0
        const result = withCertificationAsked('report', () => renderer.renderMermaidSVGWithReceipt(input))
        expect(inputs.some(value => value.text === 'HHHiiii' && value.fontFamily === family)).toBe(true)
        expect(result.svg).toContain('textLength="119"')
        expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
      }
    }
  })

  test('custom shaping widths and negative tracking use one measured band', () => {
    const renderer = createMermaidRenderer({ textMeasurement: profile() })
    const unicode = renderer.renderMermaidSVG('flowchart TD\nA["界é"]')
    expect(unicode).toMatch(/<rect[^>]*width="70"/)
    expect(unicode).toContain('界é')
    const tracked = renderer.renderMermaidSVG('flowchart TD\nA[abc]', {
      style: { roles: { node: { letterSpacing: -1 } } },
    })
    expect(tracked).toMatch(/<rect[^>]*width="68"/)
    expect(tracked.match(/textLength="10"/g)).toHaveLength(3)
  })

  test('snapshots host inputs and distinguishes profile versions in request receipts', () => {
    const mutable = { id: 'test:original', version: '1.0.0', measure: ({ text }: ProfileTextMeasurementInput) => text.length * 10 }
    const first = createMermaidRenderer({ textMeasurement: mutable })
    mutable.id = 'test:replacement'
    mutable.version = '9.0.0'
    mutable.measure = () => 1
    const a = first.renderMermaidSVGWithReceipt(SOURCE)
    const b = createMermaidRenderer({ textMeasurement: { ...profile(), id: 'test:original', version: '2.0.0' } }).renderMermaidSVGWithReceipt(SOURCE)
    expect(a.svg).toEqual(b.svg)
    expect(a.receipt.textMeasurement).toEqual({ id: 'test:original', version: '1.0.0' })
    expect(a.receipt.sharedRequestDigest).not.toEqual(b.receipt.sharedRequestDigest)
    expect(a.receipt.requestDigest).not.toEqual(b.receipt.requestDigest)
    expect(a.receipt.executionDecision?.digest).not.toEqual(b.receipt.executionDecision?.digest)
    expect(a.receipt.appearanceDigest).toEqual(b.receipt.appearanceDigest)
  })

  test('positioned Radar and Sankey label projections retain their selected profile', () => {
    for (const source of [RADAR_SOURCE, '---\ntitle: AB\n---\nsankey-beta\nSource,Target,2']) {
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok) throw new Error('fixture did not parse')
      const request = resolveRenderRequestForExecution(source, {}, 'layout', undefined, {
        textMeasurement: profile(({ text }) => [...text].length * 20),
      })
      const artifact = positionResolvedFamilyArtifact(parsed.value, request)!
      const labels = artifact.rendered.nodes.filter(node => parsed.value.kind === 'radar'
        ? node.id.startsWith('axis#') : node.label === 'AB')
      expect(labels.length).toBe(parsed.value.kind === 'radar' ? 3 : 1)
      expect(labels.every(node => node.w === 40)).toBe(true)
      if (parsed.value.kind === 'radar') {
        expect((artifact.positioned as PositionedRadarChart).axes.every(axis => axis.labelWidth === 40)).toBe(true)
      }
      expect(receiptOf(request).textMeasurement).toEqual({ id: 'test:font-metrics', version: '1.0.0' })
    }
  })

  test('a nested default layout projection cannot inherit an outer backend profile', () => {
    const expected = layoutMermaidWithReceipt(RADAR_SOURCE)
    let nested: ReturnType<typeof layoutMermaidWithReceipt> | undefined
    let inspect = false
    const id = 'backend:test/nested-font-profile'
    const unregister = registerBackend({
      ...DefaultBackend,
      id,
      capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })),
      render(document, context) {
        if (inspect) nested = layoutMermaidWithReceipt(RADAR_SOURCE)
        return DefaultBackend.render(document, context)
      },
    }, {
      compatibility: { core: '^0.6.0', scene: '^2.0.0' },
      provenance: { owner: 'host-text-measurement-test', source: 'test' },
    })
    try {
      inspect = true
      const renderer = createMermaidRenderer({ textMeasurement: profile(), backendPolicy: { selectBackend: () => id } })
      expect(renderer.renderMermaidSVG(SOURCE)).toMatch(/<rect[^>]*width="150"/)
      expect(nested).toEqual(expected)
    } finally {
      unregister()
    }
  })

  test('nested default SVG and terminal renders keep their own metrics and restore on failure', () => {
    const ordinary = renderMermaidSVG(SOURCE)
    const terminal = renderMermaidASCIIWithReceipt(SOURCE)
    let nestedSvg: string | undefined
    let nestedTerminal: string | undefined
    const renderer = createMermaidRenderer({ textMeasurement: profile(input => {
      if (nestedSvg === undefined) {
        nestedSvg = renderMermaidSVG(SOURCE)
        nestedTerminal = renderMermaidASCIIWithReceipt(SOURCE).text
      }
      // Default estimates are usable inside a profile, without recursion.
      return measureTextWidth(input.text, input.fontSize, input.fontWeight) * 2
    }) })
    const custom = renderer.renderMermaidSVGWithReceipt(SOURCE)
    expect(custom.svg).not.toBe(ordinary)
    expect(nestedSvg).toBe(ordinary)
    expect(nestedTerminal).toBe(terminal.text)
    expect(terminal.receipt.textMeasurement).toBeUndefined()
    expect(() => createMermaidRenderer({ textMeasurement: profile(() => { throw new Error('font unavailable') }) }).renderMermaidSVG(SOURCE)).toThrow('font unavailable')
    expect(renderMermaidSVG(SOURCE)).toBe(ordinary)
    expect(renderMermaidASCIIWithReceipt(SOURCE)).toEqual(terminal)
    const defaultReceipt = createMermaidRenderer().renderMermaidSVGWithReceipt(SOURCE).receipt
    expect(defaultReceipt.textMeasurement).toBeUndefined()
  })

  test.each([NaN, Infinity, -1, 1_000_001, '12', Promise.resolve(12)])('rejects invalid profile width %s before output', width => {
    const renderer = createMermaidRenderer({ textMeasurement: profile(() => width as number) })
    expect(() => renderer.renderMermaidSVG(SOURCE)).toThrow(/must return a finite width/)
  })

  test('rejects malformed profiles at construction and executable inputs at the serializable boundary', () => {
    for (const invalid of [
      { ...profile(), id: '' },
      { ...profile(), id: DEFAULT_TEXT_MEASUREMENT_PROFILE.id },
      { ...profile(), version: 'latest' },
      { ...profile(), measure: 12 },
    ]) expect(() => createMermaidRenderer({ textMeasurement: invalid as TextMeasurementProfile })).toThrow(/textMeasurement/)
    const callback = profile(() => { throw new Error('untrusted callback ran') })
    expect(validateSerializableRenderOptions({ textMeasurement: callback }).length).toBeGreaterThan(0)
    expect(() => renderMermaidSVG(SOURCE, { textMeasurement: callback } as RenderOptions)).toThrow(/Invalid RenderOptions/)
    const renderer = createMermaidRenderer({ textMeasurement: profile() })
    expect(() => renderer.renderResolvedScene(SOURCE, { textMeasurement: callback } as RenderOptions)).toThrow(/Invalid RenderOptions/)
    expect(() => renderer.renderResolvedSceneWithReceipt(SOURCE, { textMeasurement: callback } as RenderOptions)).toThrow(/Invalid RenderOptions/)
    expect(() => renderMermaidSVG(SOURCE, { style: { textMeasurement: callback } } as unknown as RenderOptions)).toThrow(/Invalid RenderOptions/)
    expect(() => renderMermaidSVG(SOURCE, { mermaidConfig: { textMeasurement: callback } } as unknown as RenderOptions)).toThrow(/Invalid RenderOptions/)
    const fromSource = createMermaidRenderer().renderMermaidSVGWithReceipt(`---\nconfig:\n  textMeasurement:\n    id: test:font-metrics\n    version: 1.0.0\n---\n${SOURCE}`)
    expect(fromSource.svg).toBe(renderMermaidSVG(SOURCE))
    expect(fromSource.receipt.textMeasurement).toBeUndefined()
  })

  test('SVG and both PNG hosts use the same named graphical metrics and receipts', async () => {
    const textMeasurement = profile()
    let browserSvg = ''
    const browser = createMermaidBrowserPNGRenderer({
      textMeasurement,
      rasterize: async (svg, context) => {
        browserSvg = svg
        return { png: pngFixture(context.rasterDimensions.width, context.rasterDimensions.height) }
      },
    })
    const svg = createMermaidRenderer({ textMeasurement }).renderMermaidSVGWithReceipt(SOURCE)
    const native = withCertificationAsked('report', () => createMermaidPNGRenderer({ textMeasurement }).renderMermaidPNGWithReceipt(SOURCE, { scale: 0.1, onWarning: () => {} }))
    const raster = await withCertificationAsked('report', () => browser.renderMermaidPNGWithReceipt(SOURCE, {}, 0.1))
    expect(browserSvg).toMatch(/<rect[^>]*width="150"/)
    expect(native.receipt).toEqual(raster.receipt)
    expect(svg.receipt.sharedRequestDigest).toBe(native.receipt.sharedRequestDigest)
    expect(native.receipt.textMeasurement).toEqual({ id: 'test:font-metrics', version: '1.0.0' })
  })
})
