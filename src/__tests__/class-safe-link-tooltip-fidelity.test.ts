import { afterAll, describe, expect, test } from 'bun:test'
import { asClass, mutate, parseRegisteredMermaid, renderMermaidWithActions, serializeMermaid } from '../agent/index.ts'
import { collectActionRecords } from '../agent/analyze.ts'
import { renderMermaidSVGAsync } from '../browser-lazy.ts'
import { parseAuthoredClassInteraction, parseClassDiagram, parseClassInteraction } from '../class/parser.ts'
import { renderMermaidSVG } from '../index.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'

const upstream = startUpstreamMermaid()
afterAll(() => upstream.close())

/** Class A's tooltip under pinned Mermaid for each source, which it must accept. */
const upstreamTooltips = (sources: readonly string[]) => upstream.projectAll(sources, diagram => diagram.db.getClasses().get('A')?.tooltip)

// The class parser's diagnostic for a link/click statement it refuses. Matching
// it (not any throw) keeps a crash from passing as "diagnosed, not omitted".
const UNRECOGNIZED_LINK = /Unrecognized class link statement/

const links = [
  'link A "https://example.com/docs" "API reference"',
  'click A href "https://example.com/docs" "API reference"',
] as const

describe('Class safe-link tooltip fidelity', () => {
  test('pinned Mermaid assigns both safe-link forms the same tooltip', async () => {
    expect(await upstream.projectAll(links.map(statement => `classDiagram\nclass A\n${statement}`), diagram => {
      const cls = diagram.db.getClasses().get('A')
      return { link: cls?.link, tooltip: cls?.tooltip }
    })).toEqual([
      { link: 'https://example.com/docs', tooltip: 'API reference' },
      { link: 'https://example.com/docs', tooltip: 'API reference' },
    ])
  })

  test.each([...links])('%s retains tooltip across family-parser, agent, serialize, and action surfaces', statement => {
    const source = `classDiagram\nclass A\n${statement}\nclass B`
    expect(parseClassInteraction(statement)).toEqual({ id: 'A', href: 'https://example.com/docs', tooltip: 'API reference' })
    expect(parseClassDiagram(source.split('\n')).classes.find(cls => cls.id === 'A')).toEqual(expect.objectContaining({
      href: 'https://example.com/docs', tooltip: 'API reference',
    }))
    const parsed = parseRegisteredMermaid(source)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(asClass(parsed.value)?.body.classes.find(cls => cls.id === 'A')).toEqual(expect.objectContaining({
      href: 'https://example.com/docs', tooltip: 'API reference',
    }))
    const serialized = serializeMermaid(parsed.value)
    expect(serialized).toContain('click A href "https://example.com/docs" "API reference"')
    expect(parseClassDiagram(serialized.split('\n')).classes.find(cls => cls.id === 'A')?.tooltip).toBe('API reference')
    const renamed = mutate(parsed.value, { kind: 'rename_class', from: 'B', to: 'Branch' })
    expect(renamed.ok).toBe(true)
    if (renamed.ok) expect(asClass(renamed.value)?.body.classes.find(cls => cls.id === 'A')?.tooltip).toBe('API reference')
    const svg = renderMermaidSVG(source)
    expect(svg).toMatch(/<g class="class-node" data-id="A"[^>]*>\s*<title>API reference<\/title>/)
    for (const format of ['svg', 'png', 'ascii'] as const) {
      const artifact = format === 'ascii'
        ? renderMermaidWithActions(source, { format, options: { colorMode: 'none' } })
        : renderMermaidWithActions(source, { format })
      expect(artifact.actionSurface.actions[0]).toEqual(expect.objectContaining({
        target: 'A', href: 'https://example.com/docs', tooltip: 'API reference', executable: false,
      }))
    }
  })

  test('malformed trailing text cannot silently disappear', () => {
    const statement = 'link A "https://example.com/docs" "API reference" garbage'
    expect(parseClassInteraction(statement)).toBeNull()
    expect(() => parseClassDiagram(`classDiagram\nclass A\n${statement}`.split('\n'))).toThrow(UNRECOGNIZED_LINK)
    const parsed = parseRegisteredMermaid(`classDiagram\nclass A\n${statement}`)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value.body.kind).toBe('opaque')
  })

  test('lazy browser Class SVG preserves tooltip syntax and rejects a raw navigation target', async () => {
    const source = 'classDiagram\nclass A\nlink A "https://example.com/docs" "A &quot;hello&quot;"'
    const expected = renderMermaidSVG(source)
    expect(expected).toContain('<title>A &quot;hello&quot;</title>')
    expect(await renderMermaidSVGAsync(source)).toBe(expected)

    const unsupportedTarget = `${source} _self`
    expect(() => renderMermaidSVG(unsupportedTarget)).toThrow(UNRECOGNIZED_LINK)
    await expect(renderMermaidSVGAsync(unsupportedTarget)).rejects.toThrow(UNRECOGNIZED_LINK)
  })

  test('Mermaid-valid navigation targets remain diagnosed, not silently omitted', () => {
    for (const [id, statement] of [
      ['A', 'link A "https://example.com/docs" "API reference" _self'],
      ['A', 'link A "https://example.com/docs" "API reference" _self ""'],
      ['A B', 'link `A B` "https://example.com/docs" "API reference" _self'],
      ['A B', 'click `A B` href "https://example.com/docs" "API reference" garbage'],
      ['A', 'link A~long generic~ "https://example.com/docs" "API reference" garbage'],
    ] as const) {
      const source = `classDiagram\nclass \`${id}\`\n${statement}`
      expect(parseAuthoredClassInteraction(statement)).toBeNull()
      expect(() => parseClassDiagram(source.split('\n'))).toThrow(UNRECOGNIZED_LINK)
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok).toBe(true)
      if (parsed.ok) expect(parsed.value.body.kind).toBe('opaque')
    }
  })

  test('Mermaid-valid trailing comments stay inert, including tooltip text containing %%', () => {
    for (const statement of [
      'link A "https://example.com/docs" "API %% reference" %% trailing',
      'click A href "https://example.com/docs" "API %% reference" %% trailing',
    ]) {
      expect(parseClassInteraction(statement)).toEqual({ id: 'A', href: 'https://example.com/docs', tooltip: 'API %% reference' })
      expect(parseClassDiagram(`classDiagram\nclass A\n${statement}`.split('\n')).classes[0]?.tooltip).toBe('API %% reference')
    }
  })

  test('pinned Mermaid ignores quoted text after a trailing comment', async () => {
    const statement = 'link A "https://example.com" "one" %%bad "garbage"'
    expect(await upstreamTooltips([`classDiagram\nclass A\n${statement}`])).toEqual(['one'])
    expect(parseClassInteraction(statement)?.tooltip).toBe('one')
    const source = `classDiagram\nclass A\n${statement}`
    expect(renderMermaidSVG(source)).toContain('<title>one</title>')
    expect(renderMermaidWithActions(source, { format: 'svg' }).actionSurface.actions[0]?.tooltip).toBe('one')
  })

  test('a later URL without hover text retains the last authored tooltip, like Mermaid', () => {
    const source = 'classDiagram\nclass A\nlink A "https://one.example" "First"\nlink A "https://two.example"'
    const model = parseClassDiagram(source.split('\n')).classes[0]
    expect(model?.href).toBe('https://two.example')
    expect(model?.tooltip).toBe('First')
    const parsed = parseRegisteredMermaid(source)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(asClass(parsed.value)?.body.classes[0]?.tooltip).toBe('First')
    const withEmptyTooltip = `${source} ""`
    expect(parseClassDiagram(withEmptyTooltip.split('\n')).classes[0]?.tooltip).toBe('First')
    const rendered = renderMermaidWithActions(source, { format: 'svg' })
    // One record per link the drawing reads: the later statement's.
    expect(rendered.actionSurface.actions).toEqual([
      expect.objectContaining({ href: 'https://two.example', tooltip: 'First', disposition: 'embedded-inert', line: 4 }),
    ])
  })

  test('pinned Mermaid and local models preserve literal tooltip backslashes and tight token boundaries', async () => {
    const statements = [
      String.raw`link A "https://example.com" "A\\B"`,
      'link A "https://example.com" "Tip"%%comment',
      'link A "https://example.com""Tip"',
      String.raw`link A "https://example.com" "Tip\"%%comment`,
    ]
    const tooltips = await upstreamTooltips(statements.map(statement => `classDiagram\nclass A\n${statement}`))
    expect(statements.map(statement => parseClassInteraction(statement)?.tooltip)).toEqual(tooltips)
    expect(tooltips).toEqual([String.raw`A\\B`, 'Tip', 'Tip', 'Tip\\'])
    const parsed = parseRegisteredMermaid(`classDiagram\nclass A\n${statements[0]}`)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(asClass(parsed.value)?.body.classes[0]?.tooltip).toBe(String.raw`A\\B`)
      const serialized = serializeMermaid(parsed.value)
      expect(serialized).toContain(String.raw`"A\\B"`)
    }
  })

  test('action records classify the full URL and decode the same entity-quoted syntax as rendering', () => {
    const unsafeWhitespace = 'classDiagram\nclass A\nlink A "https://ok.example\tjavascript:evil" "tip"'
    expect(parseClassInteraction('link A "https://ok.example\tjavascript:evil" "tip"')).toBeNull()
    expect(() => parseClassDiagram(unsafeWhitespace.split('\n'))).toThrow(UNRECOGNIZED_LINK)
    const unsafeParsed = parseRegisteredMermaid(unsafeWhitespace)
    expect(unsafeParsed.ok).toBe(true)
    // The drawing refuses the link, so no action carries its target.
    if (unsafeParsed.ok) expect(collectActionRecords(unsafeParsed.value).filter(record => record.action === 'href')).toEqual([])

    // A quote reference is content (owner decision 110): it delimits no
    // target, so this line is no link, as Mermaid reads it.
    const encoded = 'classDiagram\nclass A\nlink A &quot;https://example.com&quot; &quot;tip&quot;'
    expect(() => renderMermaidSVG(encoded)).toThrow(UNRECOGNIZED_LINK)
    const encodedParsed = parseRegisteredMermaid(encoded)
    expect(encodedParsed.ok).toBe(true)
    if (encodedParsed.ok) expect(collectActionRecords(encodedParsed.value)).toEqual([])
  })

  test('entity-quoted text inside a tooltip stays coherent across the structured and rendered surfaces', async () => {
    const statement = 'link A "https://example.com" "A &quot;quote&quot;"'
    const source = `classDiagram\nclass A\n${statement}`
    const parsed = parseRegisteredMermaid(source)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(asClass(parsed.value)?.body.classes[0]?.tooltip).toBe('A "quote"')
    const serialized = serializeMermaid(parsed.value)
    expect(serialized).toContain('"A &quot;quote&quot;"')
    expect(renderMermaidSVG(source)).toContain('<title>A &quot;quote&quot;</title>')
    expect(renderMermaidWithActions(source, { format: 'svg' }).actionSurface.actions[0]?.tooltip).toBe('A "quote"')

    const percentSource = 'classDiagram\nclass A\nlink A "https://example.com" "A &quot;quote&quot; %% literal" %% trailing'
    expect(renderMermaidSVG(percentSource)).toContain('<title>A &quot;quote&quot; %% literal</title>')
    expect(renderMermaidWithActions(percentSource, { format: 'svg' }).actionSurface.actions[0]?.tooltip).toBe('A "quote" %% literal')

    const spacedEntity = 'classDiagram\nclass A\nlink A "https://example.com" "A &quot; hello &quot;!"'
    expect(renderMermaidSVG(spacedEntity)).toContain('<title>A &quot; hello &quot;!</title>')
    const spacedParsed = parseRegisteredMermaid(spacedEntity)
    expect(spacedParsed.ok).toBe(true)
    if (spacedParsed.ok) expect(asClass(spacedParsed.value)?.body.classes[0]?.tooltip).toBe('A " hello "!')
    const percentEntity = 'classDiagram\nclass A\nlink A "https://example.com" "A &quot; %% text &quot; after"'
    expect(renderMermaidSVG(percentEntity)).toContain('<title>A &quot; %% text &quot; after</title>')
    const percentParsed = parseRegisteredMermaid(percentEntity)
    expect(percentParsed.ok).toBe(true)
    if (percentParsed.ok) expect(asClass(percentParsed.value)?.body.classes[0]?.tooltip).toBe('A " %% text " after')
    expect(renderMermaidWithActions(percentEntity, { format: 'svg' }).actionSurface.actions[0]?.tooltip).toBe('A " %% text " after')
    expect(renderMermaidWithActions(percentEntity, { format: 'ascii', options: { colorMode: 'none' } }).actionSurface.actions[0]?.tooltip).toBe('A " %% text " after')
    expect(await upstreamTooltips([spacedEntity, percentEntity])).toEqual([
      'A &quot; hello &quot;!', 'A &quot; %% text &quot; after',
    ])
  })

  // A reference is content wherever it stands: it never ends a statement, a
  // comment, a directive or a quoted string, so the drawing, the typed body and
  // the action records read each line below as one statement, or refuse it.
  test('a reference that spells link, line or comment syntax is content', () => {
    const tooltip = 'classDiagram\nclass A\nlink A "https://e.com/?a=1&#38;b=2" "First&#10;Second"'
    expect(renderMermaidSVG(tooltip)).toContain('<title>First\n  Second</title>')
    const parsed = parseRegisteredMermaid(tooltip)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(asClass(parsed.value)?.body.classes[0]).toEqual(expect.objectContaining({ href: 'https://e.com/?a=1&b=2', tooltip: 'First\nSecond' }))
    expect(collectActionRecords(parsed.value)).toEqual([expect.objectContaining({ target: 'A', href: 'https://e.com/?a=1&b=2', tooltip: 'First\nSecond', line: 3 })])
    for (const [statement, drawn] of [
      ['link A "https&#58;//example.com" "tip"', true],
      ['link A "https://example.com" "tip&quot; _self &quot;"', true],
      ['link A https://example.com&#34;tail', true],
      ['class A&#10;link A "https://example.com" "tip"', false],
      ['&#37;&#37; encoded comment', false],
      ['accTitle&#58; Diagram', false],
      ['link&#32;A "https://example.com" "tip"', false],
      ['link A "https://example.com" "tip" &#37;&#37; trailing', false],
      ['link A https&#58;//example.com', false],
    ] as const) {
      const source = `classDiagram\nclass A\n${statement}`
      if (drawn) expect(renderMermaidSVG(source)).toContain('data-href')
      else expect(() => renderMermaidSVG(source)).toThrow(/Unrecognized class/)
      const typed = parseRegisteredMermaid(source)
      expect(typed.ok).toBe(true)
      if (typed.ok) expect({ statement, typed: typed.value.body.kind, actions: collectActionRecords(typed.value).length }).toEqual({ statement, typed: drawn ? 'class' : 'opaque', actions: drawn ? 1 : 0 })
    }
    for (const prefix of ['accTitle: Diagram', 'accDescr: Description']) {
      const source = `classDiagram\nclass A\n${prefix}\nlink A "https://example.com" "tip"`
      expect(renderMermaidWithActions(source, { format: 'svg' }).actionSurface.actions).toEqual([
        expect.objectContaining({ target: 'A', href: 'https://example.com', tooltip: 'tip', line: 4 }),
      ])
    }
  })

  test('structured Class URL entities survive serialize and reparse', () => {
    const source = 'classDiagram\nclass A\nlink A "https://example.com/?q=&amp;quot;" "tip"'
    const parsed = parseRegisteredMermaid(source)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(asClass(parsed.value)?.body.classes[0]?.href).toBe('https://example.com/?q=&quot;')
    const serialized = serializeMermaid(parsed.value)
    expect(serialized).toContain('https://example.com/?q=&amp;quot;')
    const reparsed = parseRegisteredMermaid(serialized)
    expect(reparsed.ok).toBe(true)
    if (reparsed.ok) expect(asClass(reparsed.value)?.body.classes[0]?.href).toBe('https://example.com/?q=&quot;')
    expect(renderMermaidSVG(serialized)).toContain('data-href="https://example.com/?q=&amp;quot;"')
  })

  test('an entity for a private-use character remains tooltip and URL content', () => {
    const source = 'classDiagram\nclass A\nlink A "https://example.com/x&#57344;y" "x&#57344;y"'
    const parsed = parseRegisteredMermaid(source)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(asClass(parsed.value)?.body.classes[0]?.href).toBe('https://example.com/x\uE000y')
      expect(asClass(parsed.value)?.body.classes[0]?.tooltip).toBe('x\uE000y')
    }
    expect(renderMermaidSVG(source)).toContain('<title>x\uE000y</title>')
    expect(() => renderMermaidSVG('classDiagram\nclass A\nlink A https://example.com"tail"')).toThrow(UNRECOGNIZED_LINK)
    expect(() => renderMermaidSVG('classDiagram\nclass A\nlink A https://example.com "tail"')).toThrow(UNRECOGNIZED_LINK)
  })

  test('literal percent pairs in an unquoted URL preserve the pre-existing destination', () => {
    const statement = 'link A https://example.com/foo%%bar'
    expect(parseClassInteraction(statement)?.href).toBe('https://example.com/foo%%bar')
    expect(parseClassDiagram(`classDiagram\nclass A\n${statement}`.split('\n')).classes[0]?.href).toBe('https://example.com/foo%%bar')
  })

  test('a raw control in a tooltip reads as its reference: drawn as ?, recorded and written as the reference', () => {
    const source = 'classDiagram\nclass A\nlink A "https://example.com" "x\u0001y"'
    expect(parseClassInteraction(source.split('\n')[2]!)).toBeNull()
    expect(renderMermaidSVG(source)).toContain('<title>x?y</title>')
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(asClass(parsed.value)?.body.classes[0]?.tooltip).toBe('x\u0001y')
    expect(serializeMermaid(parsed.value)).toContain('"x&#1;y"')
    expect(collectActionRecords(parsed.value)[0]?.tooltip).toBe('x&#1;y')
  })

  test('an encoded control is held, drawn as ? and written back as its reference', () => {
    const encodedControl = 'classDiagram\nclass A\nlink A "https://example.com" "x&#27;y"'
    const controlParsed = parseRegisteredMermaid(encodedControl)
    if (!controlParsed.ok) throw new Error(JSON.stringify(controlParsed.error))
    expect(asClass(controlParsed.value)?.body.classes[0]?.tooltip).toBe('x\u001by')
    expect(serializeMermaid(controlParsed.value)).toContain('"x&#27;y"')
    expect(serializeMermaid(controlParsed.value)).not.toContain('\u001b')
    expect(collectActionRecords(controlParsed.value)).toEqual([expect.objectContaining({ tooltip: 'x&#27;y' })])
    expect(renderMermaidSVG(encodedControl)).toContain('<title>x?y</title>')
    // A statement is one line: an encoded line break is written as its
    // reference, and reads back.
    const encodedBreak = parseRegisteredMermaid('classDiagram\nclass A\nlink A "https://example.com" "x&#10;y"')
    if (!encodedBreak.ok) throw new Error(JSON.stringify(encodedBreak.error))
    const written = serializeMermaid(encodedBreak.value)
    expect(written).toContain('"x&#10;y"')
    const reread = parseRegisteredMermaid(written)
    expect(reread.ok && asClass(reread.value)?.body.classes[0]?.tooltip).toBe('x\ny')
  })

  test('a raw navigation target after a quoted tooltip is refused', () => {
    const raw = 'classDiagram\nclass A\nlink A "https://example.com" "tip" _self ""'
    const rawParsed = parseRegisteredMermaid(raw)
    expect(rawParsed.ok).toBe(true)
    if (rawParsed.ok) expect(rawParsed.value.body.kind).toBe('opaque')
    expect(() => renderMermaidSVG(raw)).toThrow(UNRECOGNIZED_LINK)
  })

  test('malformed comment-rich tooltip parsing remains linear-sized', () => {
    const statement = `link A "https://example.com" "unterminated${' %%'.repeat(80_000)}`
    expect(parseClassInteraction(statement)).toBeNull()
  })

  test('tooltip content stays inert XML text', () => {
    const source = 'classDiagram\nclass A\nlink A "https://example.com" "<script>alert(1)</script> & docs"'
    const svg = renderMermaidSVG(source)
    expect(svg).toContain('<title>&lt;script&gt;alert(1)&lt;/script&gt; &amp; docs</title>')
    expect(svg).not.toContain('<script>')
    const strict = renderMermaidWithActions(source, { format: 'svg', options: { security: 'strict' } })
    if (strict.format !== 'svg') throw new Error('Expected SVG output')
    expect(strict.output).not.toContain('<title>')
    expect(strict.actionSurface.actions[0]).toEqual(expect.objectContaining({
      tooltip: '<script>alert(1)</script> & docs', disposition: 'sidecar-only', executable: false,
    }))
  })
})
