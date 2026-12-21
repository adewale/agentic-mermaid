import { describe, expect, test } from 'bun:test'
import { createMeasuredTextTable } from '../basalt/core/text.ts'
import { prepareCellText } from '../ascii/prepared-text.ts'
import { prepareDisplayText, replaceDisplayTextTokens } from '../shared/display-text.ts'
import { decodeMermaidEntities } from '../shared/mermaid-entity-display.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact } from '../agent/family-layouts.ts'

const typography = { fontSize: 13, fontWeight: 500 }

describe('Basalt measured text ownership and reuse', () => {
  test('shares a complete preparation while keeping option changes and requests distinct', () => {
    let calls = 0
    const execution = createTextMeasurementExecution({ id: 'test:basalt-text', version: '1.0.0', measure: ({ text, fontSize }) => { calls++; return text.length * fontSize } }, 'Inter')
    const table = createMeasuredTextTable('px', execution)
    const options = { ...typography, fontSize: 10 }
    const first = table.measure('This is the text in the box', options)
    const afterFirst = calls
    const before = table.entries
    expect(table.measure('This is the text in the box', { ...options })).toBe(first)
    expect(calls).toBe(afterFirst)
    expect(table.entries).toBe(before)
    expect(table.entries[first]!.width).toBe(270)
    options.fontSize = 20
    const changed = table.measure('This is the text in the box', options)
    expect(changed).not.toBe(first)
    expect(table.entries[changed]!.width).toBe(540)
    expect(before).toHaveLength(2)
    expect(table.entries).toHaveLength(2)
    expect(() => { (table.entries as unknown[]).push({}) }).toThrow()
    expect(() => Object.freeze(table.entries)).toThrow('read-only')
    expect(table.entries[table.measure('Hello world', { ...typography, fontSize: 10 })]!.width).toBe(110)
    expect(table.entries[first]!.fontSize).toBe(10)
    for (const letterSpacing of [NaN, Infinity, -Infinity]) expect(() => table.measure('This is the text in the box', { ...typography, fontSize: 10, letterSpacing })).toThrow('finite typography')
    expect(table.entries).toHaveLength(3)
    expect(() => createMeasuredTextTable('unknown' as never)).toThrow('unit')
    expect(createMeasuredTextTable('px', execution).entries).toHaveLength(0)
  })

  test('binds executions by request object rather than a spoofable profile id or ambient scope', () => {
    const profile = { id: 'test:shared-name', version: '1.0.0' }
    const narrow = createTextMeasurementExecution({ ...profile, measure: ({ text }) => text.length * 2 }, 'Inter')
    const wide = createTextMeasurementExecution({ ...profile, measure: ({ text }) => text.length * 20 }, 'Inter')
    const a = createMeasuredTextTable('px', narrow), b = createMeasuredTextTable('px', wide), defaults = createMeasuredTextTable('px')
    withTextMeasurementExecution(wide, () => {
      const narrowIndex = a.measure('Hello world', typography), wideIndex = b.measure('Hello world', typography)
      expect(a.entries[narrowIndex]!.width).toBe(22)
      expect(b.entries[wideIndex]!.width).toBe(220)
      const defaultIndex = defaults.measure('Hello world', typography), measured = defaults.entries[defaultIndex]
      expect(measured).toEqual(withTextMeasurementExecution(undefined, () => preparePixelText('Hello world', typography)))
      expect(measured!.width).not.toBe(220)
    })
  })

  test('captures caller-owned interpretations and does not key only by raw source text', () => {
    const decoded = replaceDisplayTextTokens(prepareDisplayText('#lt;b#gt;'), /#\w+;/g, decodeMermaidEntities)
    const input = structuredClone(decoded)
    const table = createMeasuredTextTable('px')
    const first = table.measure(input, typography)
    const block = table.entries[first]!
    Object.assign(input.lines[0]![0]!, { text: 'Different' })
    const changed = table.measure(input, typography)
    expect(changed).not.toBe(first)
    expect(block.text).toBe('<b>')
    expect(block.prepared.source).toBe('#lt;b#gt;')
    expect(table.entries[changed]!.text).toBe('Different')
    const equivalent = table.measure(structuredClone(decoded), { ...typography })
    expect(equivalent).toBe(first)
    const literal = table.measure('#lt;b#gt;', { ...typography, display: 'literal' })
    expect(literal).not.toBe(first)
    expect(table.entries[literal]!.text).toBe('#lt;b#gt;')
  })

  test('keeps pixel wrapping and terminal-cell wrapping in separate measured units', () => {
    const px = createMeasuredTextTable('px'), cell = createMeasuredTextTable('cell')
    const input = 'This ❤ Unicode'
    const pixelIndex = px.measure(input, { ...typography, maxWidth: 50 }), cellIndex = cell.measure(input, { maxWidth: 6 })
    const pixels = px.entries[pixelIndex]!, cells = cell.entries[cellIndex]!
    expect(pixels).toEqual(preparePixelText(input, { ...typography, maxWidth: 50 }))
    expect(cells).toEqual(prepareCellText(input, { maxWidth: 6 }))
    expect(pixels.unit).toBe('px')
    expect(cells.unit).toBe('cell')
    expect(cells.lineWidths.every(width => width <= 6)).toBe(true)
    expect(cell.measure(input, { maxWidth: 6 })).toBe(0)
    expect(cell.measure(input, { maxWidth: 6, hyphenate: false })).not.toBe(0)
  })

  test('ordinary real diagram labels preserve the existing pixel and cell preparation exactly', () => {
    // Pinned official flowchart pages supply the labels. This is a differential
    // measurement boundary, not a copied list of test expectations or families.
    const fixtures = extractOfficialCorpus().filter(fence => fence.family === 'flowchart').slice(0, 12)
    let labels = 0
    const pixel = createMeasuredTextTable('px'), cell = createMeasuredTextTable('cell')
    for (const fixture of fixtures) {
      const parsed = parseRegisteredMermaid(fixture.source)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) continue
      const artifact = positionFamilyArtifact(parsed.value)
      expect(artifact).not.toBeNull()
      for (const node of artifact!.rendered.nodes) {
        if (node.label === undefined) continue
        labels++
        for (const maxWidth of [undefined, 48]) {
          const options = { ...typography, maxWidth }
          const pixelIndex = pixel.measure(node.label, options)
          expect(pixel.entries[pixelIndex]).toEqual(preparePixelText(node.label, options))
          const cellOptions = { maxWidth: maxWidth === undefined ? undefined : 8 }
          const cellIndex = cell.measure(node.label, cellOptions)
          expect(cell.entries[cellIndex]).toEqual(prepareCellText(node.label, cellOptions))
        }
      }
    }
    expect(labels).toBeGreaterThan(0)
  })
})
