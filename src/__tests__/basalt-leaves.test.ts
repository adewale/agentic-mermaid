import { expect, test } from 'bun:test'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createGeometrySlab } from '../basalt/core/slab.ts'
import { createLeafPaintList, writeLeaves } from '../basalt/svg/leaves.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { parseSvgTransform, transformMatrix } from '../scene/transforms.ts'

test('rotation observations use the emitted pivot after numeric formatting', () => {
  const ids = createIdentityTable('rotated label'), owner = ids.intern({ id: 'lane', role: 'group' })
  const slab = createGeometrySlab('raw-pixel', ids)
  const x = 12.123456789012345, y = -149.23456789012345
  const point = slab.appendPoint({ owner, role: 'text-anchor', x, y })
  const block = preparePixelText('Side header', { fontSize: 13, fontWeight: 400 })
  const written = writeLeaves(createLeafPaintList(slab, ids, [block], [{ kind: 'prepared-text', primitive: { kind: 'point', index: point }, owner, text: 0, anchor: 'middle', rotation: -90, paint: { fill: '#111' } }]))
  const text = scanSvgStartTags(written.svg).find(tag => tag.name === 'text')!
  const emitted = text.attributes.find(attribute => attribute.name === 'transform')!.value
  const observed = written.observation.operations[0]!.transform!
  expect(observed.serialized).toBe(emitted)
  expect(transformMatrix(observed)).toEqual(parseSvgTransform(emitted)!)
  expect(observed.cx).not.toBe(x)
  expect(observed.cy).not.toBe(y)
  expect(slab.points.x[point]).toBe(x)
  expect(slab.points.y[point]).toBe(y)
})

test('records post-format rectangle numbers independently of source geometry and preserves semantic escaping', () => {
    const ids = createIdentityTable('authored identity')
    const owner = ids.intern({ id: 'A<&"\nB', role: 'node' })
    const slab = createGeometrySlab('raw-pixel', ids)
    const original = 0.123456789012345
    slab.appendBox({ owner, role: 'node', ...rectangleFromSize(original, 140.78, 2.98765432109876, 8.45) })
    const paint = { fill: 'var(--_node-fill)', stroke: '#123456', strokeWidth: '1.23456789012345' }
    const list = createLeafPaintList(slab, ids, [], [{ kind: 'rect', primitive: { kind: 'box', index: 0 }, owner, identity: owner, paint, rx: original }])
    const written = writeLeaves(list), tag = scanSvgStartTags(written.svg)[0]!
    const attrs = Object.fromEntries(tag.attributes.map(attribute => [attribute.name, attribute.value]))
    const observation = written.observation.operations[0]!
    expect(observation.complete).toBe(true)
    expect(observation.numbers.x).not.toBe(original)
    for (const name of ['x', 'y', 'width', 'height', 'rx', 'stroke-width']) expect(observation.numbers[name]).toBe(Number(attrs[name]))
    expect(written.observation.geometry.boxes.x[0]).toBe(Number(attrs.x))
    expect(written.source.revision).toBe(list.geometry.revision)
    expect(written.source.revision).toBe(slab.revision)
    expect(written.svg).toContain('data-id="A&lt;&amp;&quot;&#10;B"')
    expect(written.svg).toContain('fill="var(--_node-fill)"')
    for (const width of ['1.', '+1e0', ' .5px ']) {
      const scalar = writeLeaves(createLeafPaintList(slab, ids, [], [{ kind: 'rect', primitive: { kind: 'box', index: 0 }, owner, paint: { strokeWidth: width } }]))
      expect(scalar.observation.operations[0]!.numbers['stroke-width']).toBe(Number.parseFloat(width))
      expect(scalar.observation.operations[0]!.paint.strokeWidth).toBe(width)
    }

  })

test('reads grid coordinates exactly while retaining actual prepared wrapping instead of remeasuring', () => {
    const ids = createIdentityTable('wrapped text'), owner = ids.intern({ id: 'label', role: 'label' })
    const slab = createGeometrySlab('layout-grid', ids)
    const anchor = slab.appendPoint({ owner, role: 'text-anchor', x: 12345, y: -12345 })
    const block = preparePixelText('This is a wrapped label with <b>bold</b> text', { fontSize: 13, fontWeight: 400, maxWidth: 52 })
    expect(block.lines.length).toBeGreaterThan(1)
    const list = createLeafPaintList(slab, ids, [block], [{ kind: 'prepared-text', owner, identity: owner, primitive: { kind: 'point', index: anchor }, text: 0, anchor: 'middle', paint: { fill: '#123' } }])
    expect(list.texts[0]).toBe(block)
    const written = writeLeaves(list)
    expect(written.observation.operations[0]!.numbers.x).toBe(12345 / 128)
    expect(written.svg).toContain('data-prepared-text="true"')
    expect(written.limitations.join(' ')).toContain('descendant glyph')

  })

test('prepared emission observations describe actual root, line, shaped and fitted fragment attributes', () => {
    const cases = [
      { text: 'Continuous label', options: {} },
      { text: 'Several words wrap into separate lines', options: { maxWidth: 48 } },
      { text: 'Tracked label', options: { letterSpacing: 0.4 } },
      { text: 'An <b>inline bold</b> label', options: {} },
      { text: 'مرحبا بالعالم', options: { maxWidth: 60 } },
    ]
    for (const sample of cases) for (const anchor of ['start', 'middle', 'end'] as const) {
      const block = preparePixelText(sample.text, { fontSize: 13, fontWeight: 400, ...sample.options })
      const ids = createIdentityTable('label'), owner = ids.intern({ id: 'label', role: 'label' })
      const slab = createGeometrySlab('raw-pixel', ids)
      const point = slab.appendPoint({ owner, role: 'text-anchor', x: 12.123456789012345, y: 149.23 })
      const list = createLeafPaintList(slab, ids, [block], [{ kind: 'prepared-text', primitive: { kind: 'point', index: point }, owner, identity: owner, text: 0, anchor, paint: { fill: '#111' } }])
      const written = writeLeaves(list), records = written.observation.operations[0]!.textEmission!
      const elements = scanSvgStartTags(written.svg).filter(tag => tag.name === 'text' || tag.name === 'tspan' && tag.attributes.some(attribute => attribute.name === 'x'))
      expect(records.length).toBe(elements.length)
      records.forEach((record, i) => {
        const attributes = Object.fromEntries(elements[i]!.attributes.map(attribute => [attribute.name, attribute.value]))
        for (const name of ['x', 'y', 'dy', 'textLength'] as const) expect(record[name]).toBe(attributes[name])
        expect(record.block).toBe(block)

      })
      expect(written.observation.operations[0]!.complete).toBe(false)
    }
  })

test('refuses unsafe paint and non-finite output at the writer', () => {
  const ids = createIdentityTable('A'), owner = ids.intern({ id: 'A', role: 'node' })
  const slab = createGeometrySlab('raw-pixel', ids)
  slab.appendBox({ owner, role: 'node', ...rectangleFromSize(0, 0, 1, 1) })
  const op = { kind: 'rect' as const, primitive: { kind: 'box' as const, index: 0 }, owner, paint: { fill: 'url(https://untrusted.invalid)' } }
  expect(() => writeLeaves(createLeafPaintList(slab, ids, [], [op]))).toThrow('safe CSS')
  op.paint.fill = '#123'
  slab.boxes.x[0] = Infinity
  expect(() => writeLeaves(createLeafPaintList(slab, ids, [], [op]))).toThrow()
})
