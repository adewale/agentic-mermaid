import { describe, expect, test } from 'bun:test'
import { edgePublicIds, graphHeldIds } from '../shared/edge-selectors.ts'
import { AsciiWidthError, renderMermaidASCII, renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { renderMermaidWithActions } from '../agent/index.ts'
import { terminalDocumentOf, terminalOwnedStrokeMask, type TerminalDocument, type TerminalMarker, type TerminalRegion } from '../ascii/terminal-document.ts'
import { certifyTerminalLayout } from '../ascii/terminal-certification.ts'
import { convertToAsciiGraph } from '../ascii/converter.ts'
import { createMapping } from '../ascii/grid.ts'
import { drawGraph } from '../ascii/draw.ts'
import { shapeRegistry } from '../ascii/shapes/index.ts'
import { parseMermaid } from '../parser.ts'
import { contactSheetScenarios } from '../../eval/visual-rubric/scenarios.ts'
import { readFileSync } from 'node:fs'
import { parseAsciiGoldenFixture } from '../../scripts/ascii-golden-fixture.ts'
import { withPerformanceObserver } from '../performance-observations.ts'
import { TERMINAL_ROUTE_SEARCH_LIMIT } from '../ascii/terminal-limits.ts'

const denseClassSource = `classDiagram
direction TB
class \`ns:Domain\`["Card 1-0 WWW 👩‍💻"] {
  +String value0
}
class \`class-namespace:Domain\`["Card 1-1 WWWWWWWW"] {
  +String value1
  +step1()
}
class \`__interface_0\`["Card 1-2 WWWWWW"] {
  +String value2
}
class \`C3\`["Card 1-3 WWWWWWWWW 👩‍💻"] {
  +String value3
  +step3()
}
class \`C4\`["Card 1-4 WWWWWWW"] {
  +String value4
}
class \`C5\`["Card 1-5 WWWW"] {
  +String value5
}
class \`C6\`["Card 1-6 WWWWWWWW 👩‍💻"] {
  +String value6
  +step6()
}
class \`C7\`["Card 1-7 WW"] {
  +String value7
  +step7()
}
class \`C8\`["Card 1-8 W"] {
  +String value8
  +step8()
}
class \`C9\`["Card 1-9 WWWWWWWWW 👩‍💻"] {
  +String value9
}
\`ns:Domain\` ..> \`class-namespace:Domain\`
\`ns:Domain\` --> \`__interface_0\` : edge 1 xxxxx
\`ns:Domain\` ..> \`C3\`
\`ns:Domain\` *-- \`C4\`
\`ns:Domain\` ..> \`C5\` : edge 4 x
\`ns:Domain\` ..|> \`C6\` : edge 5 xxxxxxxxxxxxxxxxx
\`ns:Domain\` ..> \`C7\` : edge 6 xxxxx
\`ns:Domain\` --> \`C8\`
\`ns:Domain\` <|-- \`C9\`
\`class-namespace:Domain\` -- \`C9\`
\`__interface_0\` ..> \`C9\` : edge 10 xxxxxxxxxxxxxx
\`C3\` -- \`C9\`
\`C4\` <|-- \`C9\`
\`C5\` <|-- \`C9\` : edge 13 xxxxxxxxx
\`C6\` -- \`C9\`
\`C7\` *-- \`C9\`
\`C8\` ..> \`C9\`
\`ns:Domain\` ..|> \`class-namespace:Domain\` : edge 17 xxxxxxxxxxxxxxx
\`C9\` ..> \`C9\` : edge 18 xxxxxxxxxxxx
note for \`ns:Domain\` "owned note 1<br/>second line"
note "free note 1"`

// The Class1 hub/parallel/self-route counterexample retains authored
// endpoint roles and labels survive even when the compact shafts collide.
test.each([false, true].flatMap(useAscii => (['none', 'ansi16', 'html'] as const).map(colorMode => [useAscii, colorMode] as const)))('Class dense relationships retain certified owned ink (ASCII=%s, %s)', (useAscii, colorMode) => {
  const source = denseClassSource
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode, layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [], budget: { exhausted: false, maxOperations: 1_000_000, maxOutputCodeUnits: 2_000_000 } })
  const doc = terminalDocumentOf(result)!, regions = doc.regions(), edges = regions.filter(region => region.kind === 'edge')
  expect(edges).toHaveLength(20)
  for (const edge of edges) {
    expect(hasOwnedRoute(doc, edge), edge.id).toBe(true)
    expect(edge.ports).toHaveLength(2)
    visibleEndpointMarkers(doc, edge)
  }
  const owners = [...doc.layoutEvidence().owners].filter(owner => owner.kind === 'edge')
  expect(owners).toHaveLength(20)
  expect(owners.every(owner => owner.route === 'connected')).toBe(true)
  const witnesses = [...(doc.layoutEvidence().pathWitnesses ?? [])]
  expect(witnesses).toHaveLength(edges.length)
  expect(witnesses.every(witness => witness !== null && edges.some(edge => edge.id === witness.owner.id))).toBe(true)
  expect(regions.find(region => region.id === 'relationship:0')).toMatchObject({ from: 'ns:Domain', to: 'class-namespace:Domain' })
  expect(regions.find(region => region.id === 'relationship:17')).toMatchObject({ from: 'ns:Domain', to: 'class-namespace:Domain', projectedText: 'edge 17 xxxxxxxxxxxxxxx' })
  expect(regions.find(region => region.id === 'relationship:18')).toMatchObject({ from: 'C9', to: 'C9', projectedText: 'edge 18 xxxxxxxxxxxx' })
  expect(regions.find(region => region.id === 'ns:Domain')?.projectedText).toContain('Card 1-0 WWW 👩‍💻')
  expect(regions.find(region => region.id === 'class-namespace:Domain')?.parentId).toBeUndefined()
  expect(regions.find(region => region.id === '__interface_0')?.kind).toBe('node')
  expect(regions.find(region => region.annotationTarget?.id === 'ns:Domain')?.projectedText).toBe('owned note 1\nsecond line')
  expect(regions.find(region => region.id === 'note:1')?.projectedText).toBe('free note 1')
  expect(visibleEndpointMarkers(doc, edges.find(edge => edge.id === 'relationship:3')!).map(marker => marker.shape)).toEqual(['filled-diamond'])
  expect(visibleEndpointMarkers(doc, edges.find(edge => edge.id === 'relationship:17')!).map(marker => marker.shape)).toEqual(['open-arrow'])
  expect(() => doc.assertMarkers()).not.toThrow()
})

test.each([false, true])('Class safe compact association preserves its reviewed canvas (ASCII=%s)', useAscii => {
  const fixture = parseAsciiGoldenFixture(readFileSync(new URL(`./testdata/${useAscii ? 'ascii' : 'unicode'}/cls_association.txt`, import.meta.url), 'utf8'))
  const result = renderMermaidASCIIWithReceipt(fixture.mermaid, { useAscii, colorMode: 'none', paddingX: fixture.paddingX, paddingY: fixture.paddingY, layoutSafety: 'strict' })
  const canvas = (text: string) => text.split('\n').map(line => line.trimEnd()).join('\n').replace(/^\n+/, '').trimEnd()
  expect(canvas(result.text)).toBe(canvas(fixture.expected))
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  const doc = terminalDocumentOf(result)!, edge = doc.regions().find(region => region.kind === 'edge')!
  expect(hasOwnedRoute(doc, edge)).toBe(true)
  expect(edge).toMatchObject({ from: 'Student', to: 'Course', projectedText: 'enrolls' })
})

test.each([false, true])('Class dense relationships keep hyperlink footers and inert actions (ASCII=%s)', useAscii => {
  const href = 'https://example.com/docs?x=1&y=2'
  const source = `${denseClassSource}\nclick \`ns:Domain\` href "${href}" "API reference"`
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  expect(result.text).toContain(`link ns:Domain: ${href}`)
  const doc = terminalDocumentOf(result)!
  expect(doc.regions().filter(region => region.kind === 'edge')).toHaveLength(20)
  expect([...doc.entries()].filter(([, , cell]) => cell.glyph === '&').every(([, , cell]) => cell.owners.some(owner => owner.kind === 'node' && owner.id === 'ns:Domain'))).toBe(true)
  const artifact = renderMermaidWithActions(source, { format: 'ascii', options: { useAscii, colorMode: 'none', layoutSafety: 'strict' } })
  expect(artifact.actionSurface.actions[0]).toMatchObject({ target: 'ns:Domain', href, tooltip: 'API reference', security: 'safe', executable: false })
  const unsafe = renderMermaidWithActions('classDiagram\nclass A\nclick A href "javascript:alert(1)"', { format: 'ascii', options: { useAscii, colorMode: 'none' } })
  expect(unsafe.output).not.toContain('javascript:')
  expect(unsafe.actionSurface.actions[0]).toMatchObject({ target: 'A', href: 'javascript:alert(1)', security: 'unsafe', executable: false })
})

test('Class dense relationships include complete hyperlink footers in the target width', () => {
  const href = `https://example.com/${'long'.repeat(200)}`
  const source = `${denseClassSource}\nclick \`ns:Domain\` href "${href}"`
  let caught: unknown
  try { renderMermaidASCIIWithReceipt(source, { colorMode: 'none', targetWidth: 400 }) } catch (error) { caught = error }
  expect(caught).toBeInstanceOf(AsciiWidthError)
  expect(caught).toMatchObject({ code: 'ASCII_TARGET_WIDTH_IMPOSSIBLE', requestedWidth: 400, family: 'class' })
})

test.each(['TB', 'BT', 'LR', 'RL'].flatMap(direction => [false, true].map(useAscii => [direction, useAscii] as const)))('Class unboxed interfaces use their actual lollipop surface (%s, ASCII=%s)', (direction, useAscii) => {
  const name = 'Interface 👩‍💻'
  const result = renderMermaidASCIIWithReceipt(`classDiagram
direction ${direction}
namespace Outer {
  class A["Carrier 👩‍💻"]
}
class interface0["Authored interface0"]
A --() \`${name}\`
A --() \`${name}\``, { useAscii, colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  const doc = terminalDocumentOf(result)!, regions = doc.regions(), edges = regions.filter(region => region.kind === 'edge')
  expect(edges).toHaveLength(2)
  expect(new Set(edges.map(edge => edge.to)).size).toBe(2)
  expect(regions.find(region => region.id === 'interface0')?.projectedText).toBe('Authored interface0')
  expect(regions.find(region => region.id === 'A')?.parentId).toBe('Outer')
  for (const edge of edges) {
    expect(edge.from).toBe('A')
    expect(edge.to).not.toBe('interface0')
    const node = regions.find(region => region.kind === 'node' && region.id === edge.to)!, port = edge.ports!.find(port => port.end === 'end')!, cell = doc.cell(port.x, port.y)!
    expect(node.projectedText).toBe(name)
    expect(node.canvasColStart).toBe(port.x)
    expect(node.canvasColEnd).toBe(port.x + cell.width)
    expect(node.canvasRow).toBe(port.y)
    expect(node.rowSpan ?? 1).toBe(1)
    expect(cell.marker?.shape).toBe('lollipop')
    expect(cell.owners).toContainEqual(expect.objectContaining({ id: node.id, kind: 'node' }))
    expect(cell.owners).toContainEqual(expect.objectContaining({ id: edge.id, kind: 'edge' }))
    expect(hasOwnedRoute(doc, edge)).toBe(true)
    expect(visibleEndpointMarkers(doc, edge).map(marker => marker.shape)).toEqual(['lollipop'])
  }
  expect(() => doc.assertMarkers()).not.toThrow()
})

test.each([false, true])('dense parallel relationships retain connected owned ink and physical markers (ASCII=%s)', useAscii => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-19.mmd', import.meta.url), 'utf8')
  const { doc } = render(source, useAscii)
  const parsed = parseMermaid(source), id = edgePublicIds(parsed.edges, graphHeldIds(parsed))[19]
  const edge = doc.regions().find(region => region.id === id)!
  expect(edge).toMatchObject({ from: 'n3', to: 'n5' })
  expect(hasOwnedRoute(doc, edge)).toBe(true)
  expect(edge.ports!.some(port => port.markerProjection)).toBe(false)
  expect(doc.diagnostics.filter(diagnostic => diagnostic.code === 'TERMINAL_GEOMETRY_COLLISION')).toEqual([])
  expect(visibleEndpointMarkers(doc, edge).map(marker => marker.shape)).toEqual(['arrow'])
  expect(() => doc.assertMarkers()).not.toThrow()
})

function visibleEndpointMarkers(doc: TerminalDocument, edge: TerminalRegion) {
  return edge.ports!.flatMap(port => {
    expect(port.markers, `${edge.id}/${port.end} has model intent`).toBeDefined()
    const dx = port.side === 'R' ? 1 : port.side === 'L' ? -1 : 0, dy = port.side === 'B' ? 1 : port.side === 'T' ? -1 : 0
    return port.markers!.map((marker, index) => {
      const offset = (port.markerOffset ?? 0) + index
      const cell = doc.cell(port.x + dx * offset, port.y + dy * offset)!
      expect(cell.kind).toBe('marker')
      expect(cell.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id)).toBe(true)
      expect(cell.marker).toMatchObject(marker)
      return cell.marker!
    })
  })
}

test.each([false, true])('built-in families retain typed endpoint meaning across faces and widths (ASCII=%s)', useAscii => {
  for (const direction of ['TB', 'BT', 'LR', 'RL']) {
    for (const [source, shapes] of [
      [`flowchart ${direction}\nA o--x B\nB <--> C\nC --> C`, ['wide-circle', 'cross', 'arrow', 'arrow', 'arrow']],
      [`stateDiagram-v2\ndirection ${direction}\nA --> B\nB --> A\nB --> B`, ['arrow', 'arrow', 'arrow']],
      [`classDiagram\ndirection ${direction}\nA o--* B\nB <|-- C\nC --() D\nnote for A "base type"\nclick A href "https://example.com/class"`, ['hollow-diamond', 'filled-diamond', 'open-arrow', 'lollipop']],
      [`erDiagram\ndirection ${direction}\nA ||--o{ B : owns`, ['cardinality-one', 'cardinality-many', 'circle']],
    ] as const) {
      for (const maxWidth of [48, 96]) {
        const rendered = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', maxWidth })
        const doc = terminalDocumentOf(rendered)!
        const actual = doc.regions().filter(region => region.kind === 'edge').flatMap(edge => visibleEndpointMarkers(doc, edge).map(marker => marker.shape))
        expect(actual.sort()).toEqual([...shapes].sort())
        expect(() => doc.assertMarkers()).not.toThrow()
      }
    }
  }
})

// A note's connector is the UML note anchor: dashed, like a dashed
// relationship, with no marker. What tells the two apart is the note itself,
// whose top-right corner is folded in every family that draws notes. Each
// family's relationship lines are listed by the straight glyphs they may own:
// [unicode, ascii].
const NOTE_CONNECTOR_GLYPHS = [['╌', '╎'], ['.', ':']] as const
const NOTE_FOLD = ['◥', '\\'] as const
test.each(['TB', 'BT', 'LR', 'RL'].flatMap(direction => [false, true].map(useAscii => [direction, useAscii] as const)))('a note is folded and its connector is a dashed line without markers (%s, ASCII=%p)', (direction, useAscii) => {
  for (const [source, relationships] of [
    [`classDiagram\ndirection ${direction}\nDuck -- Pond\nDuck .. Lake\nnote for Duck "a note"`, { 'relationship:0': [['─', '│'], ['-', '|']], 'relationship:1': NOTE_CONNECTOR_GLYPHS }],
    [`stateDiagram-v2\ndirection ${direction}\nA --> B\nnote ${direction === 'LR' ? 'left' : 'right'} of A : a note`,{ 'A->B': [['─', '│'], ['-', '|']] }],
    ['sequenceDiagram\nA->>B: hi\nNote right of A: a note', {}],
  ] as const) {
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    expect(result.receipt.layoutCertification?.status, source).toBe('passed')
    const doc = terminalDocumentOf(result)!, regions = doc.regions()
    const note = regions.find(region => region.kind === 'node' && region.projectedText?.includes('a note'))!
    const fold = { x: note.canvasColEnd - 1, y: note.canvasRow }
    expect(doc.get(fold.x, fold.y), source).toBe(NOTE_FOLD[useAscii ? 1 : 0])
    // The rest of the frame is closed: three square corners and unbroken sides.
    const [left, right, top, bottom] = [note.canvasColStart, note.canvasColEnd - 1, note.canvasRow, note.canvasRow + note.rowSpan! - 1]
    const [tl, bl, br] = useAscii ? ['+', '+', '+'] : ['┌', '└', '┘']
    expect([doc.get(left, top), doc.get(left, bottom), doc.get(right, bottom)], source).toEqual([tl, bl, br])
    for (let x = left + 1; x < right; x++) for (const y of [top, bottom]) expect(doc.cell(x, y)?.stroke?.mask! & 10, `${source}\n${x},${y}`).toBe(10)
    for (let y = top + 1; y < bottom; y++) for (const x of [left, right]) expect(doc.cell(x, y)?.stroke?.mask! & 5, `${source}\n${x},${y}`).toBe(5)
    for (const card of regions.filter(region => region.kind === 'node' && region.id !== note.id))
      expect(doc.get(card.canvasColEnd - 1, card.canvasRow), `${source}\n${card.id}`).not.toBe(NOTE_FOLD[useAscii ? 1 : 0])
    // A sequence note sits on its lifelines and has no connector.
    if (source.startsWith('sequenceDiagram')) continue
    const connector = regions.find(region => region.kind === 'edge' && (region.to === note.id || region.from === note.id))!
    expect(visibleEndpointMarkers(doc, connector), source).toEqual([])
    // Straight cells an edge owns; corners and junctions keep the solid box set.
    const straight = (id: string) => [...doc.entries()].flatMap(([, , cell]) => cell.stroke && (cell.stroke.mask === 5 || cell.stroke.mask === 10) && cell.owners.some(owner => owner.kind === 'edge' && owner.id === id) ? [cell.glyph] : [])
    const glyphs = straight(connector.id)
    expect(glyphs.length, source).toBeGreaterThan(0)
    for (const glyph of glyphs) expect(NOTE_CONNECTOR_GLYPHS[useAscii ? 1 : 0] as readonly string[], source).toContain(glyph)
    for (const [id, allowed] of Object.entries(relationships)) {
      const owned = straight(id)
      expect(owned.length, id).toBeGreaterThan(0)
      for (const glyph of owned) expect(allowed[useAscii ? 1 : 0] as readonly string[], `${source}\n${id}`).toContain(glyph)
    }
  }
})

// A class note sits beside the class it annotates, across the flow: their
// spans along the flow overlap, the gap between them is short, and no cell of
// the connector touches another box's border. A note with one connector is as
// tall as its text: its lone port needs no more.
test.each(['TB', 'BT', 'LR', 'RL'].flatMap(direction => [false, true].map(useAscii => [direction, useAscii] as const)))('a class note sits beside its class with a short connector (%s, ASCII=%p)', (direction, useAscii) => {
  for (const body of [
    'class Order\nclass Item\nOrder ..> Item : uses\nnote for Order "Aggregate root"',
    'class A\nclass B\nclass C\nA --> B\nA --> C\nnote for B "note b"\nnote for C "note c"',
    'class A\nA --> A : self\nclass B\nA --> B\nnote for A "loops"',
    'namespace Outer {\n  class X\n}\nnamespace Outer.Inner {\n  class A\n  class B\n}\nA --> B\nnote for A "nested"',
    'class Order {\n  +id\n  +total()\n}\nnote for Order "Created at checkout"',
    // A card longer than its note, and a note longer than its card, both ways.
    'class Animal {\n  +String name\n  +eat() void\n  +run() void\n}\nAnimal <|-- Dog\nnote for Animal "n"',
    'class A\nA <|-- B\nnote for A "a note much longer than its class<br>on two rows"',
  ]) {
    const source = `classDiagram\ndirection ${direction}\n${body}`
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    expect(result.receipt.layoutCertification?.status, `${source}\n${result.text}`).toBe('passed')
    const doc = terminalDocumentOf(result)!, regions = doc.regions()
    const rect = (region: TerminalRegion) => ({ x: region.canvasColStart, y: region.canvasRow, right: region.canvasColEnd, bottom: region.canvasRow + (region.rowSpan ?? 1) })
    for (const note of regions.filter(region => region.kind === 'node' && region.annotationTarget)) {
      const target = regions.find(region => region.kind === 'node' && region.id === note.annotationTarget!.id)!
      const a = rect(note), b = rect(target), across = direction === 'TB' || direction === 'BT'
      // Along the flow the two overlap; across it they are apart by a short gap.
      if (across) expect(a.y < b.bottom && b.y < a.bottom, `${source}\n${result.text}`).toBe(true)
      else expect(a.x < b.right && b.x < a.right, `${source}\n${result.text}`).toBe(true)
      expect(a.bottom - a.y, `${source}\n${result.text}`).toBe(note.projectedText!.split('\n').length + 2)
      const gap = across ? Math.max(a.x - b.right, b.x - a.right) : Math.max(a.y - b.bottom, b.y - a.bottom)
      expect(gap, `${source}\n${result.text}`).toBeGreaterThanOrEqual(1)
      expect(gap, `${source}\n${result.text}`).toBeLessThanOrEqual(8)
      const connector = regions.find(region => region.kind === 'edge' && region.to === note.id)!
      // Its one connector is a single straight run: no cell of it turns.
      const masks = new Set([...doc.entries()].flatMap(([, , cell]) => cell.stroke && cell.owners.some(owner => owner.id === connector.id) ? [cell.stroke.mask & 5 ? 5 : 0, cell.stroke.mask & 10 ? 10 : 0].filter(Boolean) : []))
      expect(masks.size, `${source}\n${result.text}`).toBe(1)
      const others = regions.filter(region => region.kind === 'node' && region.id !== note.id && region.id !== target.id).map(rect)
      for (const [x, y, cell] of doc.entries()) {
        if (!cell.stroke || !cell.owners.some(owner => owner.kind === 'edge' && owner.id === connector.id)) continue
        for (const other of others) expect(x >= other.x - 1 && x <= other.right && y >= other.y - 1 && y <= other.bottom, `${source}\n${result.text}\n${x},${y}`).toBe(false)
      }
    }
  }
})

// A state note has one seat, reserved before any transition is routed: in a
// top-down flow beside its target on the declared side, rows overlapping; in
// a left-right one `right of` below and `left of` above it, columns
// overlapping; several notes on one side share that seat, laid along the flow,
// lengthening the target only for a lane per note. A composite note sits so against its
// frame. Each connector is one straight run from the target's face to the
// note, whatever transitions use that face; a stacked note past the face is
// reached by a run that turns twice in the gap.
test.each(['TB', 'BT', 'LR', 'RL'].flatMap(direction => (['left', 'right'] as const).flatMap(side => [false, true].map(useAscii => [direction, side, useAscii] as const))))('a state note sits in its seat with a straight connector (%s, %s, ASCII=%p)', (direction, side, useAscii) => {
  for (const [body, notes] of [
    ['[*] --> S\nS --> T', [['S', 'a note']]],
    ['S --> T\nS --> U', [['S', 'a note']]],
    ['A --> S\nS --> T\nT --> A', [['S', 'a note']]],
    ['S --> S : again\nS --> T', [['S', 'a note']]],
    ['A --> S\nS --> T', [['S', 'first'], ['S', 'second note<br>on two rows']]],
    // Notes longer than their state, as in mermaid#2775, and a third between them.
    ['A --> S\nS --> T', [['S', 'a note much longer than its state'], ['S', 'mid'], ['S', 'another note longer than its state']]],
    ['[*] --> C\nstate C {\n  X --> Y\n}\nC --> T', [['C', 'a note']]],
    ['D --> E\nC --> E\nA --> B\nD --> A\nD --> C\nE --> C\nB --> D', [['A', 'a note'], ['B', 'b note']]],
    // A transition back to the first state, whose only open faces lie off the grid.
    ['A --> B\nB --> C\nC --> D\nD --> A', [['A', 'a note'], ['B', 'b note']]],
    // A transition back to a noted state reachable only by its far face
    // (right to left it once threw, its fallback line leaving the canvas).
    ['S --> T\nS --> U\nU --> S', [['S', 'a note']]],
    // A noted state with no grid route to it: its fallback line once ran up
    // a note's side, and right to left left the canvas.
    ['S --> T\nT --> S\nS --> U\nU --> S', [['S', 'x'], ['S', 'a note'], ['S', 'second note<br>on two rows'], ['S', 'a note much longer than its state'], ['S', 'mid']]],
    // Notes on opposite sides of two states, the second's room beside the
    // first: the transition between them once took the first's noted face.
    ['E --> B\nE --> C', [['E', 'e note'], ['C', 'c note', 'opposite']]],
    // A note on a state in a composite, level with a state outside it: the
    // composite's frame once grew to the note and enclosed that state.
    ['A --> E\nF --> C\nstate C {\n  Z --> D\n}', [['D', 'a note']]],
    // A note in a concurrency region, wider than the stacked regions: their
    // divider was once drawn through the states.
    ['C --> A : lbl1\nA --> C : lbl2\nstate C {\n  --\n  P --> Q\n}', [['P', 'a note much longer than its state']]],
    // A note beside a state with a self-loop in a concurrency region: the
    // loop's frame padding once reached past the note over the next region.
    ['state C {\n  B --> B\n  --\n  P --> Q\n}', [['B', 'two<br>lines here']]],
  ] as const satisfies ReadonlyArray<readonly [string, ReadonlyArray<readonly [string, string] | readonly [string, string, 'opposite']>]>) {
    const sideOf = (note: readonly string[]) => note[2] ? side === 'left' ? 'right' : 'left' : side
    const source = `stateDiagram-v2\ndirection ${direction}\n${body}\n${notes.map(note => `note ${sideOf(note)} of ${note[0]} : ${note[1]}`).join('\n')}`
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const context = `${source}\n${result.text}`
    expect(result.receipt.layoutCertification?.status, context).toBe('passed')
    const doc = terminalDocumentOf(result)!, regions = doc.regions()
    // The cells each element's ink covers (a state's region is its label).
    const rect = (region: TerminalRegion) => {
      const spans = region.ownedCellSpans
      return { x: Math.min(...spans.map(span => span.start)), right: Math.max(...spans.map(span => span.end)), y: Math.min(...spans.map(span => span.row)), bottom: Math.max(...spans.map(span => span.row)) + 1 }
    }
    const across = direction === 'TB' || direction === 'BT'
    // The same diagram without its notes: a target with a stack keeps its size.
    const bare = terminalDocumentOf(renderMermaidASCIIWithReceipt(`stateDiagram-v2\ndirection ${direction}\n${body}`, { useAscii, colorMode: 'none' }))!.regions()
    let previous: ReturnType<typeof rect> | undefined
    for (const entry of notes) {
      const [target, text] = entry, noteSide = sideOf(entry)
      const note = regions.find(region => region.kind === 'node' && region.projectedText?.replace(/\n/g, ' ').includes(text.split('<br>')[0]!))!
      const owner = regions.find(region => region.id === target && (region.kind === 'node' || region.kind === 'cluster'))!
      expect(note.annotationTarget?.id, context).toBe(target)
      const a = rect(note), b = rect(owner)
      const count = notes.filter(([other]) => other === target).length, stacked = count > 1
      if (stacked) {
        // Its face grows only for a lane per note.
        const unnoted = rect(bare.find(region => region.id === target && region.kind === owner.kind)!)
        const size = [unnoted.right - unnoted.x, unnoted.bottom - unnoted.y], face = across ? 1 : 0
        size[face] = Math.max(size[face]!, count + 2)
        expect([b.right - b.x, b.bottom - b.y], context).toEqual(size)
      } else expect(across ? a.y < b.bottom && b.y < a.bottom : a.x < b.right && b.x < a.right, context).toBe(true)
      if (across) {
        if (noteSide === 'right') expect(a.x, context).toBeGreaterThanOrEqual(b.right)
        else expect(a.right, context).toBeLessThanOrEqual(b.x)
      } else {
        if (noteSide === 'right') expect(a.y, context).toBeGreaterThanOrEqual(b.bottom)
        else expect(a.bottom, context).toBeLessThanOrEqual(b.y)
      }
      // Notes on one side share the seat without overlapping.
      if (previous) expect(a.x >= previous.right || a.right <= previous.x || a.y >= previous.bottom || a.bottom <= previous.y, context).toBe(true)
      previous = a
      const connector = regions.find(region => region.kind === 'edge' && region.from === target && region.to === note.id)!
      expect(connector?.ports, context).toHaveLength(2)
      // One straight run: every cell it owns joins on one axis, where it
      // crosses a transition too. A stacked note past the face: two turns.
      const masks = [...doc.entries()].flatMap(([, , cell]) => cell.owners.flatMap((element, index) => element.id === connector.id ? [terminalOwnedStrokeMask(cell, index)] : []))
      const turns = masks.filter(mask => (mask & 5) && (mask & 10)).length
      const straight = masks.every(mask => mask === 5) || masks.every(mask => mask === 10)
      if (!stacked) expect(straight, `${context}\n${masks}`).toBe(true)
      else expect(straight || turns === 2, `${context}\n${masks}`).toBe(true)
    }
  }
})

// A self-loop takes its state's face opposite the state's notes, as the SVG
// draws it, its label beside that face; with notes on both faces it keeps
// the right, whose lanes count its ports. Every note keeps its connector.
test.each((['TB', 'BT'] as const).flatMap(direction => [false, true].map(useAscii => [direction, useAscii] as const)))('a self-loop takes the face opposite its state\'s notes (%s, ASCII=%p)', (direction, useAscii) => {
  const six = ['one', 'two', 'three', 'four', 'five', 'six'].map(text => `note right of S : ${text}`).join('\n')
  for (const [body, face] of [
    // A connector once joined the loop's run, and one note lost its connector.
    [`A --> S\nS --> S : again\nS --> T\n${six}`, 'L'],
    [`A --> S\nS --> S : again\nS --> T\n${six.replaceAll('right', 'left')}`, 'R'],
    [`A --> S\nS --> S : again\nS --> T\n${six}\nnote left of S : other`, 'R'],
    ['state S {\n  X --> Y\n}\nS --> S\nnote right of S : mid\nnote right of S : 注释 宽字符 😀\nnote right of S : x', 'L'],
    // Its label once covered the loop's turn.
    ['S --> S : a long loop label\nS --> T\nnote right of S : mid', 'L'],
    ['S --> S : two<br>lines\nS --> T\nnote right of S : mid', 'L'],
    // Its long lead to the label once widened the gap above S.
    ['A --> S\nS --> S : a much longer loop label\nnote right of S : mid', 'L'],
  ] as const) {
    const source = `stateDiagram-v2\ndirection ${direction}\n${body}`
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const context = `${source}\n${result.text}`
    expect(result.receipt.layoutCertification?.status, context).toBe('passed')
    // The transition into S is as long whichever face the loop takes.
    const gap = (text: string) => {
      const rows = text.split('\n'), at = (name: string) => rows.flatMap((row, y) => new RegExp(`[|│] +${name} +[|│]`).test(row) ? [y] : [])
      return Math.abs(at('S')[0]! - at('A')[0]!)
    }
    if (body.startsWith('A --> S') && face === 'L') expect(gap(result.text), context).toBe(gap(renderMermaidASCII(source.replace(/note (right|left)/g, (_, side) => `note ${side === 'right' ? 'left' : 'right'}`), { useAscii, colorMode: 'none' })))
    const regions = terminalDocumentOf(result)!.regions()
    const loop = regions.find(region => region.kind === 'edge' && region.from === 'S' && region.to === 'S')!
    expect(loop.ports?.map(port => port.side), context).toEqual([face, face])
    for (const note of regions.filter(region => region.kind === 'node' && region.annotationTarget))
      expect(regions.find(region => region.kind === 'edge' && region.to === note.id)?.ports, context).toHaveLength(2)
    // On the left its label lies over a straight run of the loop, never a
    // turn: a run entering the label leaves it straight across, on the same
    // line. (A label on the right may still hide a turn, as other route
    // labels may.)
    if (face === 'R') continue
    const doc = terminalDocumentOf(result)!
    const owned = (x: number, y: number) => {
      const cell = doc.cell(x, y), index = cell?.owners.findIndex(owner => owner.id === loop.id) ?? -1
      return cell && index >= 0 ? { cell, mask: terminalOwnedStrokeMask(cell, index) } : undefined
    }
    for (const [x, y, cell] of doc.entries()) {
      const mask = owned(x, y)?.mask ?? 0
      if (cell.kind !== 'stroke') continue
      for (const [bit, dx, dy, back] of [[1, 0, -1, 4], [2, 1, 0, 8], [4, 0, 1, 1], [8, -1, 0, 2]] as const) {
        if (!(mask & bit) || owned(x + dx, y + dy)?.cell.kind !== 'text') continue
        let step = 1
        while (owned(x + dx * step, y + dy * step)?.cell.kind === 'text') step++
        expect(owned(x + dx * step, y + dy * step)?.mask ?? 0, `${context}\n${x},${y}`).toSatisfy(other => (other & back) !== 0)
      }
    }
  }
})

test.each([false, true])('different Flowchart marker meanings receive distinct physical ports, including self routes (ASCII=%s)', useAscii => {
  for (const direction of ['TB', 'BT', 'LR', 'RL']) for (const target of ['B', 'A']) {
    const { doc } = render(`flowchart ${direction}\nA o--o ${target}\nA x--x ${target}\nA <--> ${target}`, useAscii)
    const edges = doc.regions().filter(region => region.kind === 'edge')
    expect(edges).toHaveLength(3)
    const shapes: string[] = edges.flatMap(edge => visibleEndpointMarkers(doc, edge).map(marker => marker.shape))
    expect(shapes.sort()).toEqual(['wide-circle', 'wide-circle', 'cross', 'cross', 'arrow', 'arrow'].sort())
    for (const end of ['start', 'end']) expect(new Set(edges.map(edge => {
      const port = edge.ports!.find(port => port.end === end)!
      return `${port.x},${port.y}`
    })).size).toBe(3)
  }
})

test.each([false, true])('every built-in node silhouette retains inward markers on all four faces (ASCII=%s)', useAscii => {
  for (const shape of shapeRegistry.keys()) for (const graphDirection of ['TD', 'LR'] as const) for (const reverse of [false, true]) {
    const graph = convertToAsciiGraph(parseMermaid('flowchart TD\nA <--> B'), { useAscii, graphDirection, reverseDirection: graphDirection === 'LR' && reverse, paddingX: 3, paddingY: 3, boxBorderPadding: 1 })
    for (const node of graph.nodes) node.shape = shape
    createMapping(graph)
    const doc = drawGraph(graph)
    if (graphDirection === 'TD' && reverse) doc.flip(false, true)
    expect(() => doc.serialize()).not.toThrow()
    const edge = doc.regions().find(region => region.kind === 'edge')!
    const markers = visibleEndpointMarkers(doc, edge)
    expect(markers.map(marker => marker.direction)).toEqual(graphDirection === 'TD' ? reverse ? ['B', 'T'] : ['T', 'B'] : reverse ? ['R', 'L'] : ['L', 'R'])
  }
})

// A face with no border has nothing for an arrowhead to rest against, so the
// arrowhead stands where the border would be: the label is as far from it as
// a framed label is from its border. A sibling card keeps rows from compacting.
test.each((['LR', 'RL', 'TB', 'BT'] as const).flatMap(direction => (['text', 'brace-r', 'brace', 'braces'] as const).flatMap(shape => [false, true].map(useAscii => [direction, shape, useAscii] as const))))('an arrowhead at an open face stands where the border would be (%s, %s, ASCII=%p)', (direction, shape, useAscii) => {
  // The face the arrow arrives on: left in LR, right in RL, top in TB, bottom in BT.
  // A brace draws only its brace side (`brace` left, `brace-r` right, `braces` both).
  if (!{ LR: shape === 'text' || shape === 'brace-r', RL: shape === 'text' || shape === 'brace', TB: true, BT: true }[direction]) return
  const [dx, dy] = ({ LR: [1, 0], RL: [-1, 0], TB: [0, 1], BT: [0, -1] } as const)[direction]
  const head = useAscii ? { LR: '>', RL: '<', TB: 'v', BT: '^' }[direction] : { LR: '►', RL: '◄', TB: '▼', BT: '▲' }[direction]
  // Cells strictly between the arrowhead that reaches B and B's label `Zq`.
  const distance = (node: string): number => {
    const lines = renderMermaidASCII(`flowchart ${direction}\n  A --> ${node}\n  A --> C[Framed]`, { useAscii, colorMode: 'none' }).split('\n')
    const at = (x: number, y: number): string => [...(lines[y] ?? '')][x] ?? ' '
    const found: number[] = []
    lines.forEach((line, y) => [...line].forEach((glyph, x) => {
      if (glyph !== head) return
      let step = 1
      while (step < 12 && !/[ZqFr]/.test(at(x + dx * step, y + dy * step))) step++
      if (/[Zq]/.test(at(x + dx * step, y + dy * step))) found.push(step - 1)
    }))
    expect(found, lines.join('\n')).toHaveLength(1)
    return found[0]!
  }
  expect(distance(`B@{ shape: ${shape}, label: "Zq" }`)).toBe(distance('B[Zq]') - 1)
})

// A short edge keeps its line between its markers at every padding, so a
// dotted, thick or solid line still reads as itself: [unicode, ascii] line
// glyphs across and along the flow.
const SHORT_EDGE_LINE = { '<-->': [['─', '│'], ['-', '|']], 'o--o': [['─', '│'], ['-', '|']], 'x--x': [['─', '│'], ['-', '|']], '<-.->': [['╌', '╎'], ['.', ':']], 'o-.-o': [['╌', '╎'], ['.', ':']], 'x==x': [['━', '┃'], ['=', '|']] } as const
test.each((['LR', 'RL', 'TB', 'BT'] as const).flatMap(direction => (Object.keys(SHORT_EDGE_LINE) as (keyof typeof SHORT_EDGE_LINE)[]).flatMap(link => [false, true].map(useAscii => [direction, link, useAscii] as const))))('start and end markers stand at the same distance from their nodes with a line between them (%s, %s, ASCII=%p)', (direction, link, useAscii) => {
  const [dx, dy] = ({ LR: [1, 0], RL: [-1, 0], TB: [0, 1], BT: [0, -1] } as const)[direction]
  const arrows = useAscii ? { LR: '<>', RL: '><', TB: '^v', BT: 'v^' }[direction] : { LR: '◄►', RL: '►◄', TB: '▲▼', BT: '▼▲' }[direction]
  const glyphs = link.startsWith('<') ? [...arrows] : link.startsWith('o') ? Array(2).fill(useAscii ? 'o' : '◯') : Array(2).fill(useAscii ? 'x' : '✕')
  const line = SHORT_EDGE_LINE[link][useAscii ? 1 : 0][dx ? 0 : 1]
  // A framed face and an open face (a text block draws no border), at the default and at tight paddings.
  for (const node of ['[Zq]', '@{ shape: text, label: "Zq" }']) for (const padding of [undefined, 0, 1, 2]) {
    const lines = renderMermaidASCII(`flowchart ${direction}\n  A${node} ${link} B${node}`, { useAscii, colorMode: 'none', ...(padding === undefined ? {} : { paddingX: padding, paddingY: padding }) }).split('\n')
    const at = (x: number, y: number): string => [...(lines[y] ?? '')][x] ?? ' '
    // Cells strictly between a marker and the label of the node it faces:
    // the start marker (first along the flow) faces A, the end marker faces B.
    const markers: Array<[number, number]> = []
    lines.forEach((line, y) => [...line].forEach((glyph, x) => { if (glyphs.includes(glyph)) markers.push([x, y]) }))
    expect(markers, lines.join('\n')).toHaveLength(2)
    markers.sort((a, b) => (a[0] - b[0]) * dx + (a[1] - b[1]) * dy)
    const gaps = markers.map(([x, y], end) => {
      expect(at(x, y), lines.join('\n')).toBe(glyphs[end])
      const sign = end === 0 ? -1 : 1
      let step = 1
      while (step < 12 && !/[Zq]/.test(at(x + sign * dx * step, y + sign * dy * step))) step++
      expect(step, lines.join('\n')).toBeLessThan(12)
      return step - 1
    })
    expect(gaps[0], lines.join('\n')).toBe(gaps[1])
    const between: string[] = []
    for (let [x, y] = [markers[0]![0] + dx, markers[0]![1] + dy]; x !== markers[1]![0] || y !== markers[1]![1]; x += dx, y += dy) between.push(at(x, y))
    expect(between.length, lines.join('\n')).toBeGreaterThan(0)
    for (const glyph of between) expect(glyph, lines.join('\n')).toBe(line)
  }
})

test.each((['LR', 'TD'] as const).flatMap(direction => ([['---', false, false], ['-->', false, true], ['<-->', true, true], ['o--o', true, true]] as const).flatMap(([link, startMarked, endMarked]) => [false, true].map(useAscii => [direction, link, startMarked, endMarked, useAscii] as const))))('an unmarked end joins its border and a marked end leaves it plain (%s, %s, ASCII=%p)', (direction, link, startMarked, endMarked, useAscii) => {
  const lines = renderMermaidASCII(`flowchart ${direction}\n  A ${link} B`, { useAscii, colorMode: 'none' }).split('\n')
  const at = (x: number, y: number): string => [...(lines[y] ?? '')][x] ?? ' '
  const find = (label: string): [number, number] => { const y = lines.findIndex(line => line.includes(label)); return [[...lines[y]!].indexOf(label), y] }
  const [dx, dy] = direction === 'LR' ? [1, 0] : [0, 1]
  // The border cell each end crosses: the first ink from its node's label toward the other node.
  const border = (label: string, sign: number): string => {
    let [x, y] = find(label)
    do { x += dx * sign; y += dy * sign } while (at(x, y) === ' ')
    return at(x, y)
  }
  const plain = useAscii ? (direction === 'LR' ? '|' : '-') : (direction === 'LR' ? '│' : '─')
  // ASCII draws no junction: the border keeps its own glyph.
  const [joinedA, joinedB] = useAscii ? [plain, plain] : ({ LR: ['├', '┤'], TD: ['┬', '┴'] } as const)[direction]
  expect(border('A', 1), lines.join('\n')).toBe(startMarked ? plain : joinedA)
  expect(border('B', -1), lines.join('\n')).toBe(endMarked ? plain : joinedB)
})

// The same junction rule in every family that routes an edge to a box: the
// border cell at each end of the first edge, as [start, end] in Unicode and ASCII.
test.each([
  ['State', 'stateDiagram-v2\n  A --> B', ['┬', '─'], ['-', '-']],
  ['Use Case', 'usecase-beta\ndirection LR\nactor C\nC --- Login', ['├', '┤'], ['|', '|']],
  ['Event Modeling', 'eventmodeling\ntf 01 ui Screen\ntf 02 cmd Submit', ['├', '│'], ['|', '|']],
  ['Agentflow', 'agentflow-beta LR\na[A] --- b[B]', ['├', '┤'], ['|', '|']],
  // A container frame is a drawn border at either end.
  ['Flowchart subgraph frames', 'flowchart TD\nsubgraph S1 [Group one]\na\nend\nsubgraph S2 [Group two]\nb\nend\nS1 --- S2', ['┬', '┴'], ['-', '-']],
  ['Flowchart subgraph frames LR', 'flowchart LR\nsubgraph S1 [Group one]\na\nend\nsubgraph S2 [Group two]\nb\nend\nS1 --- S2', ['├', '┤'], ['|', '|']],
  ['Swimlane', 'swimlane-beta LR\nsubgraph a[Lane A]\n  x[X]\nend\nsubgraph b[Lane B]\n  y[Y]\nend\nx --- y', ['┬', '┴'], ['-', '-']],
  ['Class', 'classDiagram\n  A -- B', ['┬', '┴'], ['-', '-']],
  ['ER', 'erDiagram\n  A ||--o{ B : has', ['│', '│'], ['|', '|']],
  ['Block', 'block-beta\n  A space B\n  A --- B', ['├', '┤'], ['|', '|']],
  ['Block marked', 'block-beta\n  A space B\n  A --> B', ['├', '│'], ['|', '|']],
  ['C4', 'C4Context\n  System(a, "A")\n  System(b, "B")\n  Rel(a, b, "uses")', ['├', '│'], ['|', '|']],
  ['Requirement', 'requirementDiagram\n  requirement r {\n    id: 1\n  }\n  element e {\n    type: sim\n  }\n  e - satisfies -> r', ['┬', '─'], ['-', '-']],
  ['Architecture', 'architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  a:R -- L:b', ['├', '┤'], ['|', '|']],
  ['Architecture marked', 'architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  a:R --> L:b', ['├', '│'], ['|', '|']],
  // A broken (dashed) border takes the solid tee, as every junction and corner of a broken line does.
  ['C4 dashed border', 'C4Context\n  System_Ext(b, "B")\n  System(a, "A")\n  Rel(b, a, "uses")', ['├', '│'], [':', '|']],
  // Ports seated on compartment divider rows: the unmarked end moves a row off its divider and joins a plain border; the marked end keeps the divider's tee.
  // (Official Class #27's rides, the row's last relation: a lone link between level cards runs straight, off both dividers.)
  ['Class divider row', 'classDiagram\n  direction RL\n  class Student {\n    -idCard : IdCard\n  }\n  class IdCard {\n    -id : int\n  }\n  class Bike {\n    -id : int\n  }\n  Student "1" --o "1" IdCard : carries\n  Student "1" --o "1" Bike : rides', ['┤', '┤'], ['|', '+']],
  // A face the node does not draw keeps the route\'s plain line.
  ['Flowchart undrawn face', 'flowchart LR\n  A@{ shape: text, label: "Note" } --- B', ['─', '┤'], ['-', '|']],
] as const)('%s: each end draws the junction rule on its border', (_family, source, unicode, ascii) => {
  for (const useAscii of [false, true]) {
    const { output, doc } = render(source, useAscii)
    const lines = output.split('\n')
    const edge = doc.regions().filter(region => region.kind === 'edge').at(-1)!
    // From the port inward, the first cell its node's frame owns; a face the node does not draw has none, so the port's own cell.
    const face = edge.ports!.map(port => {
      const [dx, dy] = ({ T: [0, 1], B: [0, -1], L: [1, 0], R: [-1, 0] } as const)[port.side!]
      for (let step = 0; step < 3; step++) {
        const cell = doc.cell(port.x + dx * step, port.y + dy * step)
        if (cell?.kind === 'stroke' && cell.owners.some(owner => owner.kind !== 'edge')) return [...lines[port.y + dy * step]!][port.x + dx * step]
      }
      return [...lines[port.y]!][port.x]
    })
    expect(face, output).toEqual([...(useAscii ? ascii : unicode)])
  }
})

// A route crosses a container frame perpendicularly where it enters or
// leaves; it never runs along a border, where it would read as part of the
// frame. One row per router: the graph painter (retained and cell-allocated
// routes), Architecture, and the class-like box routes (C4).
test.each([
  ['Flowchart nested subgraphs', 'flowchart TD\nsubgraph S1 [Outer title here]\na[x]\nsubgraph S2 [Inner]\nb[y]\nend\nend\nc[z] --> b\nc --> a'],
  ['Flowchart into a cluster', readFileSync('eval/layout-compare/fixtures/zombie-mermaid-2110.mmd', 'utf8')],
  ['Flowchart crowded subgraphs', readFileSync('eval/layout-compare/fixtures/mermaid-5876.mmd', 'utf8')],
  ['Use Case boundaries', 'usecase-beta\ndirection LR\nactor Customer\nactor Support\nsystemBoundary Storefront\n  Browse("Browse catalogue")\n  Checkout("Checkout")\nend\nsystemBoundary Fulfilment\n  Track("Track delivery")\nend\nCustomer --> Browse\nCustomer --> Checkout\nCustomer --> Track\nSupport --> Track\nCheckout ..> : include Browse'],
  ['Architecture nested groups', readFileSync('eval/layout-compare/fixtures/mermaid-7301.mmd', 'utf8')],
  ['C4 boundaries', readFileSync('eval/layout-compare/fixtures/xmiksay-mermaid-396-c4.mmd', 'utf8')],
] as const)('%s: no route runs along a container border', (_name, source) => {
  for (const useAscii of [false, true]) {
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const doc = terminalDocumentOf(result)!
    const along: string[] = []
    for (const frame of doc.regions().filter(region => region.kind === 'group' || region.kind === 'cluster' || region.kind === 'subgraph')) {
      const [left, right, top, bottom] = [frame.canvasColStart, frame.canvasColEnd - 1, frame.canvasRow, frame.canvasRow + (frame.rowSpan ?? 1) - 1]
      // Border cells with the axis a route may not take there.
      const cells: Array<[number, number, number]> = []
      for (let x = left; x <= right; x++) cells.push([x, top, 10], [x, bottom, 10])
      for (let y = top + 1; y < bottom; y++) cells.push([left, y, 5], [right, y, 5])
      for (const [x, y, axis] of cells) {
        const cell = doc.cell(x, y)
        if (cell?.kind !== 'stroke') continue
        cell.owners.forEach((owner, index) => {
          if (owner.kind !== 'edge') return
          const mask = terminalOwnedStrokeMask(cell, index), across = 15 & ~axis
          // An end's junction on the frame: the border's run and the edge's own port.
          if ((mask & axis) === axis && (mask & across) !== 0 && (mask & across) !== across) return
          if (mask & axis) along.push(`${owner.id} along ${frame.id} at ${x},${y}`)
        })
      }
    }
    expect(along, result.text).toEqual([])
    expect(result.receipt.layoutCertification?.status, result.text).toBe('passed')
  }
})

// An unmarked end joins its card's border. On a compartment divider row that
// join is a four-way crossing, read as the divider running on into the
// route, so the port takes a row beside the divider when its face has room.
const requirement = (id: number) => `requirement r${id} {\nid: ${id}\ntext: t${id}\nrisk: high\n}`
test.each([
  ['Class', 'classDiagram\ndirection RL\nclass Student {\n  -idCard : IdCard\n}\nclass IdCard{\n  -id : int\n  -name : string\n}\nclass Bike{\n  -id : int\n  -name : string\n}\nStudent "1" --o "1" IdCard : carries\nStudent "1" --o "1" Bike : rides'],
  ['Requirement', `requirementDiagram\ndirection LR\n${[0, 1, 2].map(requirement).join('\n')}\nr1 - verifies -> r0\nr0 - copies -> r1`],
] as const)('%s: an unmarked end joins its card off a divider row', (_name, source) => {
  for (const useAscii of [false, true]) {
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const doc = terminalDocumentOf(result)!, crossings: string[] = []
    for (const [owner, port] of doc.layoutEvidence().ports) {
      if (owner.kind !== 'edge' || !port.side || doc.cell(port.x, port.y)?.kind === 'marker') continue
      const [dx, dy] = ({ T: [0, 1], B: [0, -1], L: [1, 0], R: [-1, 0] } as const)[port.side]
      const border = doc.cell(port.x + dx, port.y + dy)!
      const dividerEnd = border.owners.some((other, index) => other.kind !== 'edge' && terminalOwnedStrokeMask(border, index) === (port.side === 'L' ? 7 : 13))
      if (dividerEnd) crossings.push(`${owner.id} joins ${port.nodeId} on a divider row`)
    }
    expect(crossings, result.text).toEqual([])
  }
})

// A route that runs beside three sides of a card reads as a frame round it.
// A route's own port face counts as one of the three; a self-relation's loop
// is exempt. Card extents are their owned ink.
const ownedInk = (doc: TerminalDocument, kind: string, id: string) => {
  const cells: Array<[number, number]> = []
  for (const [x, y, cell] of doc.entries()) if (cell.glyph.trim() && cell.owners.some(owner => owner.kind === kind && owner.id === id)) cells.push([x, y])
  return cells
}
const inkBox = (cells: ReadonlyArray<[number, number]>) => {
  const xs = cells.map(([x]) => x), ys = cells.map(([, y]) => y)
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
}
test.each([
  ['dependencies converging on a shared card', 'classDiagram\n  Client ..> Server : uses\n  Client ..> Logger\n  Server ..> Logger'],
  ['a two-way inheritance beside a lollipop interface', 'classDiagram\n  A ()-- B\n  C <|--|> D'],
  ['a lollipop interface with a realization beside it', 'classDiagram\n  Shape --() Drawable\n  Circle ..|> Shape\n  Square ..|> Shape\n  Circle --> Square'],
] as const)('Class: no route circles a card, %s', (_name, source) => {
  for (const useAscii of [false, true]) {
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const doc = terminalDocumentOf(result)!, regions = doc.regions(), circled: string[] = []
    const cards = regions.filter(region => region.kind === 'node').map(region => ({ id: region.id, box: inkBox(ownedInk(doc, 'node', region.id)) }))
    const ports = [...doc.layoutEvidence().ports]
    for (const edge of regions.filter(region => region.kind === 'edge')) {
      const ink = ownedInk(doc, 'edge', edge.id), own = ports.filter(([owner]) => owner.id === edge.id).map(([, port]) => port)
      if (new Set(own.map(port => port.nodeId)).size < 2) continue
      for (const { id, box } of cards) {
        const sides = new Set(own.filter(port => port.nodeId === id).map(port => port.side))
        for (const [x, y] of ink) {
          const alongX = x >= box.left && x <= box.right, alongY = y >= box.top && y <= box.bottom
          if (alongX && y < box.top && y >= box.top - 3) sides.add('T')
          if (alongX && y > box.bottom && y <= box.bottom + 3) sides.add('B')
          if (alongY && x < box.left && x >= box.left - 3) sides.add('L')
          if (alongY && x > box.right && x <= box.right + 3) sides.add('R')
        }
        if (sides.size >= 3) circled.push(`${edge.id} circles ${id}`)
      }
    }
    expect(circled, result.text).toEqual([])
    expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
  }
})

// Refined routing (divider-row seating, re-searching circling routes) is an
// improvement: a diagram whose refined attempt fails or runs out of work still
// routes exactly as the plain search does. Reduced from a generated diagram
// that the refined attempt alone left refused with a work limit.
test('Class: a diagram the refined routing cannot finish still routes and certifies', () => {
  const members = (id: string, lines: readonly string[]) => [`class ${id} {`, ...lines, '}']
  const source = [
    'classDiagram', 'direction TB',
    ...[['C3', 'C6', 'C7', 'C14', 'C22'], ['C0', 'C2', 'C12'], ['C1', 'C13', 'C15', 'C16', 'C19', 'C21']].flatMap((ids, k) => [`namespace N${k} {`, ...ids.flatMap(id => members(id, [`+int f${k}`, '+m()'])), '}']),
    ...['C4', 'C5', 'C8', 'C9', 'C10', 'C11', 'C17', 'C18', 'C20'].flatMap(id => members(id, ['+String a', '+run() void'])),
    'C20 ..> C22', 'C8 -- C17 : uses', 'C0 ()-- C1 : uses', 'C4 *-- C12 : uses', 'C5 ()-- C10 : uses', 'C16 *-- C4', 'C17 ..|> C14', 'C22 o-- C4 : uses', 'C20 *-- C17',
    'C14 ..> C7 : uses', 'C9 --> C17', 'C22 --> C11', 'C11 *-- C3 : uses', 'C16 -- C17', 'C7 ..> C6', 'C16 --> C14 : uses', 'C19 ()-- C3 : uses', 'C12 "1" --> "*" C16',
  ].join('\n')
  for (const useAscii of [false, true]) expect(renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' }).receipt.layoutCertification).toMatchObject({ status: 'passed' })
}, 30_000)

test.each([false, true])('existing AI/AR contact-sheet routes retain every marked built-in endpoint (ASCII=%s)', useAscii => {
  for (const letter of ['AI', 'AR']) for (const direction of ['TD', 'BT', 'LR', 'RL']) {
    const source = contactSheetScenarios().find(scenario => scenario.letter === letter)!.source.replace(/^flowchart \w+/, `flowchart ${direction}`)
    const { doc } = render(source, useAscii)
    const edges = doc.regions().filter(region => region.kind === 'edge')
    expect(edges).toHaveLength(parseMermaid(source).edges.length)
    for (const edge of edges) expect(visibleEndpointMarkers(doc, edge)).toHaveLength(1)
  }
})

// A route between two nodes outside a container keeps out of it: inside, it
// reads as a frame round the container's members (mermaid#8767: a dotted
// route from a nested node back to a node left of a wide subgraph).
test.each([false, true])('Flowchart: a route keeps out of a container that holds neither endpoint (ASCII=%s)', useAscii => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8767.mmd', import.meta.url), 'utf8')
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
  const doc = terminalDocumentOf(result)!
  const wide = [...doc.layoutEvidence().declarations].find(([owner]) => owner.id === 'WIDE')![1]
  const route = doc.regions().find(region => region.kind === 'edge' && region.from === 'srcB' && region.to === 'target')!
  const inside: string[] = []
  for (const [x, y, cell] of doc.entries())
    if (cell.owners.some(owner => owner.kind === 'edge' && owner.id === route.id) && x >= wide.x && x < wide.x + wide.width && y >= wide.y && y < wide.y + wide.height) inside.push(`${x},${y}`)
  expect(inside, result.text).toEqual([])
})

// A constructed self-loop keeps the rules a searched route keeps: it does not
// run along a container border it may not cross, and its first step off the
// card does not land on another port's approach.
test.each([
  ['keeps off the border of the composite holding its card', 'block\n  block:B\n    h <== "l" ==> h\n    h --- h\n  end'],
  ["keeps off another port's approach", 'block\n  block:h\n    x\n  end\n  ho -. "l" x-.-> D\n  D x-.-> D\n  D o-.-x D\n  D x== "l" o=== n1\n  h:2'],
])('Block: a constructed self-loop %s', (_name, source) => {
  for (const useAscii of [false, true]) {
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    expect(result.receipt.layoutCertification, result.text).toMatchObject({ status: 'passed' })
  }
})

// An Architecture route crosses a group frame straight through a side, never
// through a corner, where it would read as part of the frame.
test.each([false, true])('Architecture: no route enters or turns on a group frame corner (ASCII=%s)', useAscii => {
  const source = ['architecture-beta', 'group g1(cloud)[Cloud]', 'group g2(server)[Inner] in g1', 'service a(server)[A] in g1', 'service b(database)[B] in g2', 'service c(disk)[C] in g2',
    'service d(internet)[D]', 'group g3(cloud)[Other]', 'service e(server)[E] in g3', 'b:R --> R:c', 'b:B --> L:a', 'd:R -- B:b', 'b:L --> R:e', 'e:L -- L:c'].join('\n')
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
  expect(result.receipt.layoutCertification, result.text).toMatchObject({ status: 'passed', issues: [] })
  const doc = terminalDocumentOf(result)!, corners: string[] = []
  for (const [owner, box] of doc.layoutEvidence().declarations) if (owner.kind === 'group')
    for (const [x, y] of [[box.x, box.y], [box.x + box.width - 1, box.y], [box.x, box.y + box.height - 1], [box.x + box.width - 1, box.y + box.height - 1]] as const)
      if (doc.cell(x, y)?.owners.some(other => other.kind === 'edge')) corners.push(`${owner.id} at ${x},${y}`)
  expect(corners, result.text).toEqual([])
})

test.each([false, true])('Architecture preserves authored arrow faces, ends and parallel routes (ASCII=%s)', useAscii => {
  const inward = { T: 'B', R: 'L', B: 'T', L: 'R' } as const
  for (const [from, to] of [['L', 'R'], ['R', 'L'], ['T', 'B'], ['B', 'T']] as const) {
    const { doc } = render(`architecture-beta\nservice a(server)[Source]\nservice b(database)[Target]\na:${from} <--> ${to}:b\na:${from} <--> ${to}:b`, useAscii)
    const edges = doc.regions().filter(region => region.kind === 'edge')
    expect(edges).toHaveLength(2)
    for (const edge of edges) {
      expect(edge.ports!.map(port => port.side)).toEqual([from, to])
      expect(edge.ports!.map(port => port.markers![0]!.direction)).toEqual([inward[from], inward[to]])
      if (edge.ports!.some(port => port.markerProjection)) {
        expect(edge.projectedText).toContain(`a:${from} <--> ${to}:b`)
        for (const port of edge.ports!) expect(doc.diagnostics).toContainEqual(expect.objectContaining({ code: 'TERMINAL_FAMILY_PROJECTION', feature: port.markerProjection }))
      } else expect(visibleEndpointMarkers(doc, edge).map(marker => marker.direction)).toEqual([inward[from], inward[to]])
    }
    expect(() => doc.assertMarkers()).not.toThrow()
  }
})

test.each([false, true])('Sequence preserves half/stick distinctions and inward self heads after wrapping (ASCII=%s)', useAscii => {
  const tokens = [
    ['-|\\', 'half-top', 'end'], ['-|/', 'half-bottom', 'end'], ['-\\\\', 'stick-top', 'end'], ['-//', 'stick-bottom', 'end'],
    ['\\|-', 'half-top', 'start'], ['/|-', 'half-bottom', 'start'], ['\\\\-', 'stick-top', 'start'], ['//-', 'stick-bottom', 'start'],
  ] as const
  for (const [token, shape, end] of tokens) for (const [from, to] of [['A', 'B'], ['B', 'A'], ['A', 'A']] as const) {
    const result = renderMermaidASCIIWithReceipt(`sequenceDiagram\nparticipant A\nparticipant B\n${from}${token}${to}: complete wrapped message with long text`, { useAscii, colorMode: 'none', targetWidth: 48 })
    const doc = terminalDocumentOf(result)!, edge = doc.regions().find(region => region.kind === 'edge')!
    expect(visibleEndpointMarkers(doc, edge)).toMatchObject([{ shape, direction: from === to || (end === 'end' ? from > to : from < to) ? 'L' : 'R' }])
  }
  const { doc } = render('sequenceDiagram\nA<<->>A: self', useAscii)
  expect(visibleEndpointMarkers(doc, doc.regions().find(region => region.kind === 'edge')!).map(marker => marker.direction)).toEqual(['L', 'L'])
})

test('non-geometric terminal families explicitly retain their distinct projection', () => {
  const journey = renderMermaidASCIIWithReceipt('journey\nsection Work\nDone: 5: Me')
  expect(journey.terminalStyle.diagnostics).toContainEqual(expect.objectContaining({ feature: 'journey.axis', code: 'TERMINAL_FAMILY_PROJECTION' }))
  const gantt = renderMermaidASCIIWithReceipt('gantt\ndateFormat YYYY-MM-DD\nA :a, 2026-01-01, 1d\nB :b, after a, 1d\nC :c, 2026-01-01, until b', { useAscii: true, targetWidth: 48 })
  expect(gantt.text).toContain('b after a')
  expect(gantt.text).toContain('c until b')
  const relations = terminalDocumentOf(gantt)!.regions().filter(region => region.kind === 'edge')
  expect(relations.map(region => [region.from, region.to])).toEqual([['a', 'b'], ['c', 'b']])
  expect(gantt.terminalStyle.diagnostics.filter(diagnostic => diagnostic.feature.endsWith('.dependencies'))).toHaveLength(2)
})

test.each([false, true])('bounded Flowchart routing connects previously declined parallel relationships (ASCII=%s)', useAscii => {
  for (const source of [
    'graph RL\nN0[N0]\nN1[N1]\nN2[N2]\nN3[N3]\nN4[N4]\nN5[N5]\nN5 --> N1\nN1 --> N4\nN5 --> N0\nN1 --> N4\nN0 --> N5',
    'graph TD\nN0[N0]\nN1[N1]\nN2[N2]\nN3[N3]\nN4[N4]\nN5[N5]\nN6[N6]\nN3 --> N6\nN3 --> N1\nN1 --> N6\nN1 --> N2\nN1 --> N6',
  ]) {
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const doc = terminalDocumentOf(result)!
    const edges = doc.regions().filter(region => region.kind === 'edge')
    expect(edges).toHaveLength(parseMermaid(source).edges.length)
    for (const edge of edges) {
      expect(hasOwnedRoute(doc, edge), edge.id).toBe(true)
      expect(edge.ports!.some(port => port.markerProjection)).toBe(false)
      visibleEndpointMarkers(doc, edge)
    }
    expect(() => doc.assertMarkers()).not.toThrow()
    expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
    expect(() => renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' })).not.toThrow()
  }
})

function render(source: string, useAscii = false) {
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
  return { output: result.text, doc: terminalDocumentOf(result)! }
}

function hasOwnedRoute(doc: TerminalDocument, edge: TerminalRegion): boolean {
  const [start, end] = edge.ports!.map(port => {
    const dx = port.side === 'R' ? 1 : port.side === 'L' ? -1 : 0, dy = port.side === 'B' ? 1 : port.side === 'T' ? -1 : 0
    // Unmarked border ink belongs to the node. Its relationship starts at
    // the outward-adjacent cell; marked endpoints retain the actual glyph.
    const offset = port.markers?.length ? port.markerOffset ?? 0 : 1
    return { x: port.x + dx * offset, y: port.y + dy * offset }
  })
  const glyphMasks: Readonly<Record<string, number>> = { '─': 10, '│': 5, '┌': 6, '┐': 12, '└': 3, '┘': 9, '├': 7, '┤': 13, '┬': 14, '┴': 11, '┼': 15, '╌': 10, '┊': 5, '┄': 10, '┆': 5, '╎': 5, '-': 10, '|': 5, '.': 10, ':': 5, '+': 15 }
  const points = new Map<string, number>([...doc.entries()].flatMap(([x, y, cell]) => {
    if (!cell.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id)) return []
    const mask = cell.kind === 'stroke' ? glyphMasks[cell.glyph] : cell.kind === 'marker' ? cell.marker?.direction === 'T' || cell.marker?.direction === 'B' ? 5 : 10 : 0
    return mask ? [[`${x},${y}`, mask] as const] : []
  }))
  const first = `${start!.x},${start!.y}`, queue = points.has(first) ? [first] : [], seen = new Set(queue)
  for (let index = 0; index < queue.length; index++) {
    const [x, y] = queue[index]!.split(',').map(Number), mask = points.get(queue[index]!)!
    for (const [dx, dy, exit, entry] of [[-1, 0, 8, 2], [1, 0, 2, 8], [0, -1, 1, 4], [0, 1, 4, 1]]) {
      const next = `${x! + dx!},${y! + dy!}`
      if ((mask & exit!) && ((points.get(next) ?? 0) & entry!) && !seen.has(next)) { seen.add(next); queue.push(next) }
    }
  }
  return seen.has(`${end!.x},${end!.y}`)
}

test.each(['TD', 'BT', 'LR', 'RL'].flatMap(direction => [false, true].map(useAscii => [direction, useAscii] as const)))('Swimlane self-loops retain distinct certified routes and captions (%s, ASCII=%s)', (direction, useAscii) => {
  for (const labels of [['retry'], ['retry', 'revise'], ['retry', 'revise', 'recheck']]) {
    for (const handoffs of [0, 1, 2]) for (const loopsFirst of handoffs ? [false, true] : [true]) {
      const loops = labels.map(label => `A -->|${label}| A`).join('\n')
      const transfers = handoffs ? `A -->|approve| B${handoffs === 2 ? '\nB -->|return| A' : ''}` : ''
      const source = `---
title: Review cycle
---
swimlane-beta ${direction}
subgraph Team
subgraph Work
A[Review]
end
end
${handoffs ? 'subgraph Next\nB[Accept]\nend\n' : ''}${loopsFirst ? `${loops}\n${transfers}` : `${transfers}\n${loops}`}`
      const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
      expect(result.receipt.layoutCertification, `${direction}/${labels.length}/${handoffs}`).toMatchObject({ status: 'passed', issues: [] })
      expect(renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' }).text).toBe(result.text)
      expect(result.text).toContain('Review cycle')
      const doc = terminalDocumentOf(result)!, regions = doc.regions(), edges = regions.filter(region => region.kind === 'edge')
      expect(regions.find(region => region.id === 'A')).toMatchObject({ parentId: 'Work', projectedText: 'Review' })
      expect(regions.find(region => region.id === 'Work')).toMatchObject({ parentId: 'Team' })
      expect(edges).toHaveLength(labels.length + handoffs)
      for (const label of [...labels, ...(handoffs ? ['approve'] : []), ...(handoffs === 2 ? ['return'] : [])]) {
        const edge = edges.find(region => region.projectedText === label)!
        expect(edge, label).toBeDefined()
        expect(edge.ports).toHaveLength(2)
        expect(hasOwnedRoute(doc, edge), label).toBe(true)
        expect(visibleEndpointMarkers(doc, edge).map(marker => marker.shape)).toEqual(['arrow'])
        expect(result.text.split(label)).toHaveLength(2)
      }
    }
  }
})

test.each(['TB', 'BT', 'LR', 'RL'])('Class routes avoid complete namespace headers in %s', direction => {
  const { output, doc } = render(`classDiagram
direction ${direction}
namespace Alpha["First<br/>complete header"] {
  class A
}
namespace Beta["Second<br/>complete header"] {
  class B
}
A --> B : edge`)
  expect(output).toContain('complete header')
  expect(doc.regions().filter(region => region.kind === 'cluster').map(region => region.projectedText)).toEqual(expect.arrayContaining(['First\ncomplete header', 'Second\ncomplete header']))
  const edge = doc.regions().find(region => region.kind === 'edge')!
  expect(hasOwnedRoute(doc, edge)).toBe(true)
  expect(doc.diagnostics.filter(diagnostic => /COLLISION|OVERLAP/.test(diagnostic.code))).toEqual([])
})

// Every arrow keeps its head beside a `()` central circle, as the SVG draws
// it: the circle sits on the lifeline contact and the head points into it
// from the next cell along the message. Glyphs are [unicode, ascii] for a head
// pointing right and left.
const SEQUENCE_HEAD_GLYPHS = {
  filled: { R: ['►', '>'], L: ['◄', '<'] },
  open: { R: ['▷', '>'], L: ['◁', '<'] },
  cross: { R: ['X', 'X'], L: ['X', 'X'] },
  'half-top': { R: ['◜', '/'], L: ['◝', '\\'] },
  'half-bottom': { R: ['◟', '\\'], L: ['◞', '/'] },
  'stick-top': { R: ['/', '/'], L: ['\\', '\\'] },
  'stick-bottom': { R: ['\\', '\\'], L: ['/', '/'] },
} as const
type SequenceHead = keyof typeof SEQUENCE_HEAD_GLYPHS | 'none'
describe.each([false, true])('Sequence central connections keep their heads (ASCII=%p)', useAscii => {
  test.each([
    ['->>', 'none', 'filled'], ['-)', 'none', 'open'], ['-x', 'none', 'cross'], ['-|\\', 'none', 'half-top'], ['-|/', 'none', 'half-bottom'],
    ['-\\\\', 'none', 'stick-top'], ['-//', 'none', 'stick-bottom'], ['/|-', 'half-bottom', 'none'], ['\\\\-', 'stick-top', 'none'],
    ['<<->>', 'filled', 'filled'], ['->', 'none', 'none'],
  ] as const)('%s', (arrow, startHead: SequenceHead, endHead: SequenceHead) => {
    // Central end, start and both; left-to-right, right-to-left and self.
    const placements = [['', '()'], ['()', ''], ['()', '()']] as const
    const pairs = [['A', 'B'], ['B', 'A'], ['A', 'A']] as const
    const lines = placements.flatMap(([before, after]) => pairs.map(([from, to]) => `${from}${before}${arrow}${after}${to}: m`))
    const result = renderMermaidASCIIWithReceipt(`sequenceDiagram\nparticipant A\nparticipant B\n${lines.join('\n')}`, { useAscii, colorMode: 'none' })
    const doc = terminalDocumentOf(result)!
    expect(result.receipt.layoutCertification?.status).toBe('passed')
    let index = 0
    for (const [before, after] of placements) for (const [from, to] of pairs) {
      const id = `message:${index++}`
      const edge = doc.regions().find(region => region.id === id)!
      for (const [end, central, head] of [['start', before === '()', startHead], ['end', after === '()', endHead]] as const) {
        const port = edge.ports!.find(item => item.end === end)!
        const label = `${from}${before}${arrow}${after}${to} ${end}`
        // The next cell along the message from the lifeline contact.
        const step = port.side === 'R' ? 1 : -1
        const cells: string[] = central ? [useAscii ? 'o' : '○'] : []
        if (head !== 'none') cells.push(SEQUENCE_HEAD_GLYPHS[head][port.side === 'R' ? 'L' : 'R'][useAscii ? 1 : 0])
        cells.forEach((glyph, offset) => {
          const cell = doc.cell(port.x + step * offset, port.y)
          expect(cell?.glyph, label).toBe(glyph)
          expect(cell?.kind, label).toBe('marker')
          expect(cell?.owners.some(owner => owner.id === edge.id), label).toBe(true)
        })
        // Beyond the endpoint's marks the message runs on as its line.
        expect(doc.cell(port.x + step * cells.length, port.y)?.kind, label).not.toBe('marker')
      }
    }
    expect(doc.diagnostics.filter(diagnostic => /COLLISION|OVERLAP/.test(diagnostic.code))).toEqual([])
  })
})

test.each(['LR', 'RL'])('shared %s trunk junction belongs to each route traversing it', direction => {
  const { doc } = render(`flowchart ${direction}\nA --> B\nA --> C\nA --> D`)
  const edges = doc.regions().filter(region => region.kind === 'edge')
  const through = edges.find(region => region.to === 'D')!
  const branch = edges.find(region => region.to === 'C')!
  const x = through.ports!.find(port => port.end === 'start')!.x
  const y = branch.ports!.find(port => port.end === 'end')!.y
  expect(doc.cell(x, y)?.glyph).toBe(direction === 'LR' ? '├' : '┤')
  expect(doc.cell(x, y)?.owners.map(owner => owner.id)).toContain(through.id)
  expect(doc.cell(x, y)?.owners.map(owner => owner.id)).toContain(branch.id)
  expect(hasOwnedRoute(doc, through)).toBe(true)
})

test.each(['TD', 'BT', 'LR', 'RL'])('container/external reciprocal cycle allocates both endpoints in %s', direction => {
  const { output, doc } = render(`flowchart ${direction}
subgraph G[Group]
  subgraph H[Inner]
    A[Member]
  end
end
B[External] --> G
G --> B`)
  expect(output).toContain('Member')
  expect(output).toContain('External')
  const edges = doc.regions().filter(region => region.kind === 'edge')
  expect(edges.map(edge => [edge.from, edge.to])).toEqual(expect.arrayContaining([['B', 'G'], ['G', 'B']]))
  expect(edges).toHaveLength(2)
  for (const edge of edges) {
    expect(edge.ports).toHaveLength(2)
    expect(edge.ownedCellSpans.length).toBeGreaterThan(0)
    expect(hasOwnedRoute(doc, edge)).toBe(true)
    for (const port of edge.ports!) expect([...doc.entries()].some(([x, y, cell]) => Math.abs(x - port.x) + Math.abs(y - port.y) <= 1 && cell.owners.some(owner => owner.id === edge.id))).toBe(true)
  }
  expect(doc.diagnostics.filter(diagnostic => /COLLISION|OVERLAP/.test(diagnostic.code))).toEqual([])
})

test('Class namespace obstacles cannot replace a same-named class relationship endpoint', () => {
  const { output, doc } = render(`classDiagram
class A["Actual source"]
namespace A["Namespace"] {
  class B["Actual target"]
}
A --> B : edge`)
  expect(output).toContain('Actual source')
  expect(output).toContain('Namespace')
  const edge = doc.regions().find(region => region.kind === 'edge')!
  expect([edge.from, edge.to]).toEqual(['A', 'B'])
  for (const port of edge.ports!) {
    expect([...doc.entries()].some(([x, y, cell]) => Math.abs(x - port.x) + Math.abs(y - port.y) <= 1 && cell.owners.some(owner => owner.kind === 'node' && owner.id === port.nodeId))).toBe(true)
  }
  expect(hasOwnedRoute(doc, edge)).toBe(true)
})

// cyclic-labelled-9-chains, reduced: n7 --> n5 leaves its source through a
// guide point one row off the next grid point. That diagonal step painted
// horizontal first, but its corners were read from the diagonal's ends, so the
// real bend got no corner and its far end a one-direction stub, which the
// ASCII certification refused as a turn on another route's cell. (Its label
// sits on its own line, so the walk below does not follow that route.)
const guidedDiagonal = 'flowchart RL\nn0[(Node 131-0)]\nn2{Node 131-2}\nn0 --> n1\nn5 --> n1\nn7 -->|edge 4 xxxxxxx| n5\nn3 --> n6\nn7 --> n3\nn7 --> n1\nn2 --> n7\nn6 --> n0'
const denseLabelledFlows: Record<string, { source: string; affected: number[] }> = {
  'cyclic-labelled-15-chains': { source: readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-15-chains.mmd', import.meta.url), 'utf8'), affected: [31] },
  'cyclic-labelled-19': { source: readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-19.mmd', import.meta.url), 'utf8'), affected: [19, 25, 22, 42] },
  'guided diagonal (cyclic-labelled-9-chains reduced)': { source: guidedDiagonal, affected: [] },
  // Following the flow lays it out as one chain whose skip links outnumber
  // the lanes beside it; the declaration-order fallback routes every link.
  'cyclic-labelled-9-chains': { source: readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-9-chains.mmd', import.meta.url), 'utf8'), affected: [18, 22] },
}

test.each(Object.keys(denseLabelledFlows).flatMap(fixture => [false, true].map(useAscii => [fixture, useAscii] as const)))('dense labelled Flow retains complete terminal routes: %s (ASCII=%s)', (fixture, useAscii) => {
  const { source, affected } = denseLabelledFlows[fixture]!
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', graphLayout: {} })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [], budget: { exhausted: false, maxOperations: 1_000_000 } })
  const parsed = parseMermaid(source), doc = terminalDocumentOf(result)!, regions = doc.regions()
  const edges = regions.filter(region => region.kind === 'edge'), ids = edgePublicIds(parsed.edges, graphHeldIds(parsed))
  expect(edges).toHaveLength(parsed.edges.length)
  for (const [index, authored] of parsed.edges.entries()) {
    const edge = edges.find(region => region.id === ids[index])!
    expect(edge, `occurrence ${index}`).toBeDefined()
    expect(edge).toMatchObject({ from: authored.source, to: authored.target })
    expect(edge.ports).toHaveLength(2)
    if (authored.label) expect(edge.projectedText).toContain(authored.label)
  }
  for (const index of affected) {
    const edge = edges.find(region => region.id === ids[index])!
    expect(hasOwnedRoute(doc, edge), edge.id).toBe(true)
    expect(edge.ports!.some(port => port.markerProjection)).toBe(false)
  }
})


test.each(['TD', 'BT', 'LR', 'RL'])('nested face escape lanes retain parallel and reciprocal routes (%s)', direction => {
  const source = `flowchart ${direction}
subgraph Outer[Outer]
subgraph Inner[Inner]
A[Source]
end
end
X[Target]
A --> X
A --> X
A --> X
X --> A`
  const result = renderMermaidASCIIWithReceipt(source, { colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  const doc = terminalDocumentOf(result)!, edges = doc.regions().filter(region => region.kind === 'edge')
  expect(edges).toHaveLength(4)
  for (const edge of edges) { expect(hasOwnedRoute(doc, edge), edge.id).toBe(true); visibleEndpointMarkers(doc, edge) }
})

// Card-routed families threw an untyped "No feasible terminal route" once
// greedy routes filled a fixed corridor, walled in a face whose ports had not
// routed yet, or detoured around a full-width lane header. Every authored
// relationship keeps its own connected ink between ports just outside the
// faces of its own endpoint cards. (ER uses one-to-one cardinality so every
// marker glyph is directional for the connectivity walk.) Class diagrams
// used to fall back to a construction that sent every relation out of one
// face into private tracks beyond the diagram, ignoring which faces the
// cards' placement gives each end (`faces`), or failed strict certification;
// the greedy router then tangled a star's fan (`untangled`).
const cardRoutes: Array<{ name: string; source: string; relations: ReadonlyArray<readonly [string, string]>; straight?: boolean | ReadonlyArray<readonly [string, string]>; lanes?: boolean; faces?: 'TB' | 'LR'; namespaces?: boolean; untangled?: boolean }> = (() => {
  const range = (n: number) => Array.from({ length: n }, (_, i) => i)
  const pairs = (n: number) => range(n).flatMap(i => range(n).filter(j => j > i).map(j => [i, j] as const))
  const entities = (n: number) => range(n).flatMap(i => [`E${i} {`, 'int id PK', `string name${i}`, '}'])
  const lanes = (direction: string, count: number, tasks: number, offset = 0) => {
    const handoffs = range(tasks).flatMap(t => range(count - 1).map(l => [`n${l}_${t}`, `n${l + 1}_${(t + offset) % tasks}`] as const))
    return { lanes: true, source: [`swimlane-beta ${direction}`, ...range(count).flatMap(l => [`subgraph lane${l}[Team ${l}]`, ...range(tasks).map(t => `n${l}_${t}[Task ${l}.${t}]`), 'end']), ...handoffs.map(([a, b]) => `${a} --> ${b}`)].join('\n'), relations: handoffs }
  }
  const tree = range(39).map(i => [`E${Math.floor(i / 2)}`, `E${i + 1}`] as const)
  const forward = range(10).flatMap(i => range(10).filter(j => j > i && j < i + 5).map(j => [`b${i}`, `b${j}`] as const))
  const grouped = range(12).flatMap(i => [[`E0_${i}`, `E1_${i}`], [`E0_${i}`, `E1_${(i + 1) % 12}`]] as const)
  const classes = (n: number, prefix = 'C') => range(n).flatMap(i => [`class ${prefix}${i} {`, '+int id', `+name${i}() void`, '}'])
  const classPairs = pairs(6).map(([a, b]) => [`C${a}`, `C${b}`] as const)
  const crossed = range(6).flatMap(i => [[`N0C${i}`, `N1C${i}`], [`N0C${i}`, `N1C${(i + 1) % 6}`]] as const)
  const inherited = range(79).map(i => [`C${Math.floor(i / 2)}`, `C${i + 1}`] as const)
  const star = (n: number, hub: string, child: (i: number) => string, arrow: string, header: string[] = []) => ({ untangled: true, source: ['classDiagram', ...header, ...range(n).map(i => arrow === '-->' ? `${child(i)} --> ${hub}` : `${hub} ${arrow} ${child(i)}`)].join('\n'), relations: range(n).map(i => arrow === '-->' ? [child(i), hub] as const : [hub, child(i)] as const) })
  return [
    { name: 'Swimlane LR 2 lanes x 2 tasks', straight: true, ...lanes('LR', 2, 2) },
    { name: 'release Swimlane 4 lanes x 10 tasks', straight: true, ...lanes('LR', 4, 10) },
    { name: 'Swimlane RL 3 lanes x 8 tasks', straight: true, ...lanes('RL', 3, 8) },
    { name: 'Swimlane LR 3 lanes x 4 offset hand-offs', ...lanes('LR', 3, 4, 1) },
    { name: 'release ER 40-entity tree', source: ['erDiagram', ...entities(40), ...tree.map(([a, b]) => `${a} ||--|| ${b} : has`)].join('\n'), relations: tree },
    { name: 'ER table of 10 entities related pairwise', source: ['erDiagram', ...entities(10), ...pairs(10).map(([a, b]) => `E${a} ||--|| E${b} : r${a}_${b}`)].join('\n'), relations: pairs(10).map(([a, b]) => [`E${a}`, `E${b}`] as const) },
    { name: 'ER groups stacked TB', source: ['erDiagram', 'direction TB', ...range(2).flatMap(g => [`subgraph G${g}[Group ${g}]`, ...range(12).map(i => `E${g}_${i}`), 'end']), ...grouped.map(([a, b], i) => `${a} ||--|| ${b} : r${i}`)].join('\n'), relations: grouped },
    { name: 'Requirement table of 8 related pairwise', source: ['requirementDiagram', ...range(8).flatMap(i => [`requirement r${i} {`, `id: R${i}`, `text: "Requirement ${i}"`, '}']), ...pairs(8).map(([a, b]) => `r${a} - traces -> r${b}`)].join('\n'), relations: pairs(8).map(([a, b]) => [`r${a}`, `r${b}`] as const) },
    { name: 'Block grid with four forward links each', source: ['block', 'columns 4', ...range(10).map(i => `b${i}["Block ${i}"]`), ...forward.map(([a, b]) => `${a} --> ${b}`)].join('\n'), relations: forward },
    { name: 'C4 context of 8 systems related pairwise', source: ['C4Context', ...range(8).map(i => `System(s${i}, "System ${i}")`), ...pairs(8).map(([a, b]) => `Rel(s${a}, s${b}, "uses")`)].join('\n'), relations: pairs(8).map(([a, b]) => [`s${a}`, `s${b}`] as const) },
    { name: 'Class table of 6 related pairwise', faces: 'TB', source: ['classDiagram', ...classes(6), ...classPairs.map(([a, b]) => `${a} --> ${b}`)].join('\n'), relations: classPairs },
    { name: 'Class LR table of 6 related pairwise with cardinalities and labels', faces: 'LR', source: ['classDiagram', 'direction LR', ...classes(6), ...classPairs.map(([a, b]) => `${a} "1" --> "*" ${b} : ${a}_${b}`)].join('\n'), relations: classPairs },
    { name: 'Class namespaces crossed by offset links', faces: 'TB', namespaces: true, source: ['classDiagram', ...range(2).flatMap(g => [`namespace N${g} {`, ...range(6).map(i => `class N${g}C${i}`), '}']), ...crossed.map(([a, b]) => `${a} --> ${b}`)].join('\n'), relations: crossed },
    { name: 'Class LR namespaces linked within and across', faces: 'LR', namespaces: true, source: ['classDiagram', 'direction LR', 'namespace Store {', 'class Catalog', 'class Cart', '}', 'namespace Billing {', 'class Invoice', '}', 'Cart --> Catalog : browses', 'Invoice ..> Cart : bills'].join('\n'), relations: [['Cart', 'Catalog'], ['Invoice', 'Cart']] },
    { name: 'Class inheritance star of 12', faces: 'TB', ...star(12, 'Base', i => `Child${i}`, '<|--') },
    { name: 'Class inheritance star of 30', faces: 'TB', ...star(30, 'Base', i => `C${i}`, '<|--') },
    { name: 'Class LR star of 20 long names', faces: 'LR', ...star(20, 'BaseRepository', i => `ConcreteChildRepository${i}`, '<|--', ['direction LR']) },
    { name: 'Class BT fan of 8 into one card', faces: 'TB', ...star(8, 'Hub', i => `Client${i}`, '-->', ['direction BT']) },
    // Linked faces that face each other with room for a straight line: the
    // ports share it, however each face spaces its others (official Class
    // #22's cards of unequal width; ER #0's lone port on a three-row card
    // beside a face of two ports).
    { name: 'official Class #22 cards of unequal width', faces: 'TB', straight: true, source: 'classDiagram\nCustomer "1" --> "*" Ticket\nStudent "1" --> "1..*" Course\nGalaxy --> "many" Star : Contains', relations: [['Customer', 'Ticket'], ['Student', 'Course'], ['Galaxy', 'Star']] },
    { name: 'official ER #0 lone port beside a face of two', straight: [['CUSTOMER', 'ORDER'], ['ORDER', 'LINE-ITEM']], source: 'erDiagram\nCUSTOMER ||--o{ ORDER : places\nORDER ||--|{ LINE-ITEM : contains\nCUSTOMER }|..|{ DELIVERY-ADDRESS : uses', relations: [['CUSTOMER', 'ORDER'], ['ORDER', 'LINE-ITEM'], ['CUSTOMER', 'DELIVERY-ADDRESS']] },
    { name: 'release Class 80-class inheritance tree', faces: 'TB', source: ['classDiagram', ...range(80).flatMap(i => [`class C${i} {`, `+int field${i}`, `+method${i}()`, '}']), ...inherited.map(([a, b]) => `${a} <|-- ${b}`)].join('\n'), relations: inherited },
  ]
})()

test.each(cardRoutes.flatMap(item => [false, true].map(useAscii => [item.name, useAscii, item] as const)))('%s routes every relationship between its own cards (ASCII=%s)', (_name, useAscii, { source, relations, straight, lanes, faces, namespaces, untangled }) => {
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  const doc = terminalDocumentOf(result)!, regions = doc.regions(), edges = regions.filter(region => region.kind === 'edge')
  expect(edges.map(edge => [edge.from, edge.to]).sort()).toEqual(relations.map(pair => [...pair]).sort())
  // A fan's routes nest: no cell carries the ink of two relationships.
  if (untangled) expect([...doc.entries()].filter(([, , cell]) => new Set(cell.owners.filter(owner => owner.kind === 'edge').map(owner => owner.id)).size > 1).map(([x, y]) => [x, y])).toEqual([])
  for (const edge of edges) {
    expect(hasOwnedRoute(doc, edge), edge.id).toBe(true)
    const ports = edge.ports!
    expect(ports.map(port => port.end)).toEqual(['start', 'end'])
    for (const port of ports) {
      const card = regions.find(region => region.kind === 'node' && region.id === (port.end === 'start' ? edge.from : edge.to))!
      const top = card.canvasRow, bottom = card.canvasRow + (card.rowSpan ?? 1), left = card.canvasColStart, right = card.canvasColEnd
      const across = port.side === 'T' || port.side === 'B' ? port.x >= left && port.x < right : port.y >= top && port.y < bottom
      const outside = port.side === 'T' ? port.y === top - 1 : port.side === 'B' ? port.y === bottom : port.side === 'L' ? port.x === left - 1 : port.x === right
      expect({ edge: edge.id, end: port.end, across, outside }).toEqual({ edge: edge.id, end: port.end, across: true, outside: true })
    }
    // Each end leaves the face toward the other card, along the flow axis
    // first: below/above in TB, right/left in LR.
    if (faces) {
      const [from, to] = [edge.from, edge.to].map(id => regions.find(region => region.kind === 'node' && region.id === id)!)
      const below = to!.canvasRow >= from!.canvasRow + from!.rowSpan!, above = from!.canvasRow >= to!.canvasRow + to!.rowSpan!
      const right = to!.canvasColStart >= from!.canvasColEnd, left = from!.canvasColStart >= to!.canvasColEnd
      const vertical = below ? ['B', 'T'] : above ? ['T', 'B'] : undefined, horizontal = right ? ['R', 'L'] : left ? ['L', 'R'] : undefined
      const expected = faces === 'TB' ? vertical ?? horizontal : horizontal ?? vertical
      expect({ edge: edge.id, sides: ports.map(port => port.side as string) }).toEqual({ edge: edge.id, sides: expected! })
    }
    // A namespace's header row is crossed, never travelled: there the route
    // owns one cell, and none of the header text.
    if (namespaces) for (const frame of regions.filter(region => region.kind === 'cluster')) {
      const inHeader = edge.ownedCellSpans.filter(span => span.row === frame.canvasRow && span.end > frame.canvasColStart && span.start < frame.canvasColEnd)
      expect({ edge: edge.id, frame: frame.id, runs: inHeader.filter(span => span.end - span.start > 1) }).toEqual({ edge: edge.id, frame: frame.id, runs: [] })
    }
    // A lane's header band (top border, one-line title, blank row) is crossed,
    // never travelled: inside it the route owns one cell per row.
    if (lanes) for (const lane of regions.filter(region => region.kind === 'subgraph')) {
      const inBand = edge.ownedCellSpans.filter(span => span.row >= lane.canvasRow && span.row < lane.canvasRow + 3 && span.end > lane.canvasColStart && span.start < lane.canvasColEnd)
      expect({ edge: edge.id, lane: lane.id, runs: inBand.filter(span => span.end - span.start > 1) }).toEqual({ edge: edge.id, lane: lane.id, runs: [] })
    }
    // Aligned hand-offs in adjacent lanes cross the lane borders directly:
    // all of the route's own ink (its captions aside) lies on its ports'
    // shared column or row.
    if (straight === true || (straight && straight.some(([from, to]) => from === edge.from && to === edge.to))) {
      const vertical = ports[0]!.side === 'T' || ports[0]!.side === 'B', axis = vertical ? ports[0]!.x : ports[0]!.y
      const ink = edge.ownedCellSpans.flatMap(span => Array.from({ length: span.end - span.start }, (_, i) => span.start + i).filter(x => doc.cell(x, span.row)?.kind !== 'text').map(x => vertical ? x : span.row))
      expect({ edge: edge.id, aligned: (vertical ? ports[1]!.x : ports[1]!.y) === axis, off: ink.filter(cell => cell !== axis).length }).toEqual({ edge: edge.id, aligned: true, off: 0 })
    }
  }
})

// A table relating each of 20 classes to the same 20 classes once refused
// with TERMINAL_WORK_LIMIT: routing each relation needs a gap row per route.
// So did the same tables of ER entities, of requirements and of blocks in an
// authored grid, which share the card router.
// Each complete-bipartite block of alike relations now draws as one bus
// through one port per card. Every relation keeps its own identity,
// endpoints and markers, and its own directions join its two ports through
// cells it owns; shared cells belong only to that bus's relations. A block
// this dense draws as a bus at once: no relation-by-relation route search
// runs first (it once spent the whole search ceiling before failing). Text
// the block's relations share (`texts`: a label, cardinalities) is written
// once per shared place, owned by exactly the relations it describes: all of
// them, or those leaving (entering) one card. Relations outside the block
// that touch its cards (`others`: another kind, or the same kind to a card
// outside it) route on their own, with their own ports and ink.
const range = (count: number) => Array.from({ length: count }, (_, i) => i)
const range20 = range(20)
const bipartiteTable = (line: (i: number, j: number) => string, header: readonly string[] = ['classDiagram'], others: readonly string[] = [], [m, n]: readonly [number, number] = [20, 20]) => [...header, ...range(m).flatMap(i => range(n).map(j => line(i, j))), ...others].join('\n')
const classOthers = ['A0 <|-- X', 'Y --> B0', 'A1 --> Z', 'W ..> A2']
const requirementCards = (m: number, n: number) => [...range(m).flatMap(i => [`requirement a${i} {`, `id: A${i}`, '}']), ...range(n).flatMap(j => [`element b${j} {`, 'type: part', '}'])]
// Larger blocks once exhausted strict certification's operation budget: each
// relation was checked along the whole shared trunk. Their shared runs are now
// checked once per owner set and run, each relation through its own cells.
const busTables: Array<{ name: string; source: string; size?: readonly [number, number]; pair?: (i: number, j: number) => readonly [string, string]; faces?: readonly [string, string]; ends: readonly [readonly TerminalMarker['shape'][], readonly TerminalMarker['shape'][]]; texts?: ReadonlyArray<readonly [string, number, 'all' | 'from' | 'to']>; others?: ReadonlyArray<readonly [string, string]> }> = [
  { name: 'Class 20 x 20 table of -->', source: bipartiteTable((i, j) => `A${i} --> B${j}`), ends: [[], ['arrow']] },
  { name: 'Class 20 x 20 table of <|--', source: bipartiteTable((i, j) => `A${i} <|-- B${j}`), ends: [['open-arrow'], []] },
  { name: 'Class 20 x 20 table of --> sharing a label and cardinalities', source: bipartiteTable((i, j) => `A${i} "one" --> "many" B${j} : uses`), ends: [[], ['arrow']], texts: [['uses', 1, 'all'], ['one', 20, 'from'], ['many', 20, 'to']] },
  { name: 'Class 20 x 20 table of --> beside relations touching its cards', source: bipartiteTable((i, j) => `A${i} --> B${j}`, ['classDiagram'], classOthers), ends: [[], ['arrow']], others: [['A0', 'X'], ['Y', 'B0'], ['A1', 'Z'], ['W', 'A2']] },
  { name: 'ER 20 x 20 table of ||--o{ sharing a label', source: bipartiteTable((i, j) => `A${i} ||--o{ B${j} : has`, ['erDiagram']), faces: ['R', 'L'], ends: [['cardinality-one'], ['cardinality-many', 'circle']], texts: [['has', 1, 'all']] },
  { name: 'Block 20 x 20 grid of labelled links', source: bipartiteTable((i, j) => `a${i} -- "uses" --> b${j}`, ['block', 'columns 20', ...range20.map(i => `a${i}["A ${i}"]`), ...range20.map(i => `b${i}["B ${i}"]`)]), pair: (i, j) => [`a${i}`, `b${j}`], ends: [[], ['arrow']], texts: [['uses', 1, 'all']] },
  { name: 'Requirement 20 x 20 table of satisfies', source: bipartiteTable((i, j) => `b${j} - satisfies -> a${i}`, ['requirementDiagram', ...range20.flatMap(i => [`requirement a${i} {`, `id: A${i}`, '}', `element b${i} {`, 'type: part', '}'])]), pair: (i, j) => [`b${j}`, `a${i}`], ends: [[], ['open-arrow']], texts: [['<<satisfies>>', 1, 'all']] },
  ...([[16, 30], [20, 40]] as const).map(size => ({ name: `Requirement ${size[0]} x ${size[1]} table of satisfies, left to right`, size, source: bipartiteTable((i, j) => `b${j} - satisfies -> a${i}`, ['requirementDiagram', 'direction LR', ...requirementCards(size[0], size[1])], [], size), pair: (i: number, j: number) => [`b${j}`, `a${i}`] as const, faces: ['R', 'L'] as const, ends: [[], ['open-arrow']] as const, texts: [['<<satisfies>>', 1, 'all'] as const] })),
  { name: 'Class 30 x 30 table of --> sharing a label, left to right', size: [30, 30], source: bipartiteTable((i, j) => `A${i} --> B${j} : uses`, ['classDiagram', 'direction LR'], [], [30, 30]), faces: ['R', 'L'], ends: [[], ['arrow']], texts: [['uses', 1, 'all']] },
  { name: 'Class 40 x 40 table of -->', size: [40, 40], source: bipartiteTable((i, j) => `A${i} --> B${j}`, ['classDiagram'], [], [40, 40]), ends: [[], ['arrow']] },
  { name: 'Class 40 x 40 table of -->, left to right', size: [40, 40], source: bipartiteTable((i, j) => `A${i} --> B${j}`, ['classDiagram', 'direction LR'], [], [40, 40]), faces: ['R', 'L'], ends: [[], ['arrow']] },
]
/** Each edge's own directions in every cell it owns. */
function ownedEdgeDirections(doc: TerminalDocument): Map<string, Map<string, number>> {
  const edges = new Map<string, Map<string, number>>()
  for (const [x, y, cell] of doc.entries())
    cell.owners.forEach((owner, index) => {
      if (owner.kind !== 'edge') return
      const mask = cell.kind === 'stroke' ? terminalOwnedStrokeMask(cell, index) : cell.kind === 'marker' ? (cell.marker?.direction === 'T' || cell.marker?.direction === 'B' ? 5 : 10) : 0
      if (!mask) return
      if (!edges.has(owner.id)) edges.set(owner.id, new Map())
      edges.get(owner.id)!.set(`${x},${y}`, mask)
    })
  return edges
}
/** Breadth-first search over the cells an edge owns, through its own directions only. */
function ownDirectionsConnect(edge: TerminalRegion, owned: Map<string, Map<string, number>>): boolean {
  const masks = owned.get(edge.id) ?? new Map<string, number>()
  const [start, end] = edge.ports!.map(port => `${port.x},${port.y}`)
  const queue = masks.has(start!) ? [start!] : [], seen = new Set(queue)
  for (let index = 0; index < queue.length; index++) {
    const [x, y] = queue[index]!.split(',').map(Number), mask = masks.get(queue[index]!)!
    for (const [dx, dy, exit, entry] of [[-1, 0, 8, 2], [1, 0, 2, 8], [0, -1, 1, 4], [0, 1, 4, 1]] as const) {
      const next = `${x! + dx},${y! + dy}`
      if (mask & exit && (masks.get(next) ?? 0) & entry && !seen.has(next)) { seen.add(next); queue.push(next) }
    }
  }
  return seen.has(end!)
}
// A bus lets an 800-relation table render; its receipt certifies the cells of
// all 800 relations.
test('the receipt of an 800-relation requirement bus resolves and certifies its cells', () => {
  const table = busTables.find(item => item.name === 'Requirement 20 x 40 table of satisfies, left to right')!
  const result = renderMermaidASCIIWithReceipt(table.source, { colorMode: 'none' })
  expect(result.terminalStyle.connectorProjection).toMatchObject({ evidence: 'not-evaluated', count: 0 })
  expect(result.terminalStyle.digest).toMatch(/^fnv1a64:[0-9a-f]{16}$/)
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed' })
}, 30_000)
test.each(busTables.flatMap(item => [false, true].map(useAscii => [item.name, useAscii, item] as const)))('%s draws each relation through a certified bus (ASCII=%s)', (_name, useAscii, { source, size: [m, n] = [20, 20], pair = (i, j) => [`A${i}`, `B${j}`], faces = ['B', 'T'], ends, texts = [], others = [] }) => {
  let searched = 0
  const result = withPerformanceObserver(event => { if (event.kind === 'work' && event.owner === 'terminal-route-search') searched += event.units }, () => renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' }))
  // Only relations outside the block search for their routes.
  if (others.length) expect(searched).toBeLessThan(TERMINAL_ROUTE_SEARCH_LIMIT)
  else expect(searched).toBe(0)
  const doc = terminalDocumentOf(result)!
  expect(certifyTerminalLayout(doc, result.text, 'none')).toMatchObject({ status: 'passed', issues: [] })
  expect(renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' }).text).toBe(result.text)
  const edges = doc.regions().filter(region => region.kind === 'edge'), members = edges.filter(edge => edge.bundle)
  expect(new Set(edges.map(edge => edge.id)).size).toBe(m * n + others.length)
  expect(members.map(edge => `${edge.from}>${edge.to}`).sort()).toEqual(range(m).flatMap(i => range(n).map(j => pair(i, j).join('>'))).sort())
  expect(edges.filter(edge => !edge.bundle).map(edge => `${edge.from}>${edge.to}`).sort()).toEqual(others.map(pair => pair.join('>')).sort())
  const owners = [...doc.layoutEvidence().owners].filter(owner => owner.kind === 'edge')
  expect(owners.filter(owner => owner.bundle).every(owner => owner.route === 'connected' && owner.bundle === members[0]!.bundle)).toBe(true)
  expect([...(doc.layoutEvidence().pathWitnesses ?? [])].filter(witness => witness !== null)).toHaveLength(owners.filter(owner => owner.route === 'connected').length)
  const portsAt = new Map<string, Set<string>>(),
    owned = ownedEdgeDirections(doc)
  for (const edge of edges) expect(ownDirectionsConnect(edge, owned), edge.id).toBe(true)
  for (const edge of members) {
    expect(edge.ports!.map(port => [port.end, port.nodeId, port.side])).toEqual([['start', edge.from, faces[0]], ['end', edge.to, faces[1]]])
    for (const port of edge.ports!) portsAt.set(port.nodeId, (portsAt.get(port.nodeId) ?? new Set()).add(`${port.x},${port.y}`))
    expect(edge.ports!.map(port => port.markers!.map(marker => marker.shape))).toEqual(ends.map(shapes => [...shapes]))
    expect(visibleEndpointMarkers(doc, edge).map(marker => marker.shape)).toEqual(ends.flat())
    for (const [text, , share] of texts) if (share === 'all') expect(edge.projectedText, edge.id).toBe(text)
  }
  // One shared port per card: the bus, not a fan of ports per face.
  expect([...portsAt.values()].map(ports => ports.size)).toEqual(Array.from({ length: m + n }, () => 1))
  const rows = result.text.split('\n')
  for (const [text, count, share] of texts) {
    const word = (end: string) => (/\w/.test(end) ? '\\b' : ''), pattern = new RegExp(word(text[0]!) + text + word(text.at(-1)!), 'g')
    const places = rows.flatMap((row, y) => [...row.matchAll(pattern)].map(match => [match.index!, y] as const))
    expect({ text, places: places.length }).toEqual({ text, places: count })
    for (const [x, y] of places) {
      // A label belongs to each relation; a cardinality to each relation's own cardinality label.
      const described = new Set(doc.cell(x, y)!.owners.flatMap(owner => (share === 'all' ? (owner.kind === 'edge' ? [owner.id] : []) : owner.kind === 'label' && owner.parent?.kind === 'edge' ? [owner.parent.id] : []))), holders = members.filter(edge => described.has(edge.id))
      expect({ text, described: described.size, members: holders.length }).toEqual({ text, described: share === 'all' ? m * n : share === 'from' ? n : m, members: described.size })
      if (share !== 'all') expect(new Set(holders.map(edge => (share === 'from' ? edge.from : edge.to))).size).toBe(1)
    }
  }
})

// Shared runs are checked once per owner set and run, yet each relation is
// still proven through its own cells: one corrupted shared cell is refused.
// The run cell is the fewest-owner cell inside a straight shared run, so every
// relation through it can be named within the issue limit.
function sharedRunCell(doc: TerminalDocument) {
  let found: { x: number; y: number; ids: string[] } | undefined
  for (const [x, y, cell] of doc.entries()) {
    const axis = cell.glyph === '─' ? [1, 0] : cell.glyph === '│' ? [0, 1] : undefined
    if (!axis || cell.owners.length <= 16 || (found && cell.owners.length >= found.ids.length)) continue
    if ([-1, 1].every(side => doc.cell(x + side * axis[0]!, y + side * axis[1]!)?.owners === cell.owners)) found = { x, y, ids: cell.owners.map(owner => owner.id) }
  }
  return found!
}
const endpointCell = (doc: TerminalDocument, from: string, to: string, end: 'start' | 'end') => {
  const port = doc.regions().find(region => region.kind === 'edge' && region.from === from && region.to === to)!.ports!.find(port => port.end === end)!
  const offset = port.markerOffset ?? 0, dx = port.side === 'R' ? 1 : port.side === 'L' ? -1 : 0, dy = port.side === 'B' ? 1 : port.side === 'T' ? -1 : 0
  return doc.cell(port.x + dx * offset, port.y + dy * offset)!
}
test.each<[string, (doc: TerminalDocument) => (issues: ReturnType<typeof certifyTerminalLayout>['issues']) => void]>([
  ['ink is erased inside a shared run', doc => {
    const { x, y, ids } = sharedRunCell(doc)
    doc.cell(x, y)!.glyph = ' '
    return issues => expect(issues.filter(issue => issue.code === 'TERMINAL_ROUTE_DISCONNECTED').map(issue => issue.elementId).sort()).toEqual(ids.sort())
  }],
  ['a relation is dropped from a shared run cell', doc => {
    const { x, y, ids } = sharedRunCell(doc), cell = doc.cell(x, y)!
    // A coherent corruption: the remaining owners keep the cell's directions.
    const contributors = Object.getOwnPropertySymbols(cell).find(symbol => (cell as unknown as Record<symbol, unknown>)[symbol] === cell.owners)!
    cell.owners = doc.owners(cell.owners.filter(owner => owner.id !== ids[0]))
    ;(cell as unknown as Record<symbol, unknown>)[contributors] = cell.owners
    return issues => expect(issues.map(issue => [issue.code, issue.elementId])).toEqual([['TERMINAL_ROUTE_DISCONNECTED', ids[0]]])
  }],
  ['a foreign route runs along a shared run', doc => {
    const { x, y } = sharedRunCell(doc)
    doc.stroke(x, y, doc.cell(x, y)!.glyph === '─' ? 10 : 5, { owner: { id: 'foreign', kind: 'edge' } })
    doc.diagnostics.splice(0) // the certifier's own overlap check, not the painter's warning
    return issues => expect(issues).toContainEqual(expect.objectContaining({ code: 'TERMINAL_ROUTE_OVERLAP', cell: { column: x, row: y } }))
  }],
  ['a relation is dropped from a shared marker', doc => {
    const cell = endpointCell(doc, 'A3', 'B5', 'end'), victim = cell.owners.find(owner => owner.kind === 'edge')!
    cell.owners = doc.owners(cell.owners.filter(owner => owner !== victim))
    return issues => expect(issues).toContainEqual(expect.objectContaining({ code: 'TERMINAL_MARKER_CONTRACT_FAILED', message: expect.stringContaining(`${victim.id}/end`) }))
  }],
  ['a marker is drawn at the unmarked end', doc => {
    const marker = endpointCell(doc, 'A3', 'B5', 'end')
    Object.assign(endpointCell(doc, 'A3', 'B5', 'start'), { kind: 'marker', marker: marker.marker, glyph: marker.glyph })
    return issues => expect(issues).toContainEqual(expect.objectContaining({ code: 'TERMINAL_MARKER_CONTRACT_FAILED', message: expect.stringContaining('Unexpected terminal marker') }))
  }],
])('a bus is refused when %s', (_name, corrupt) => {
  const result = renderMermaidASCIIWithReceipt(bipartiteTable((i, j) => `A${i} --> B${j}`), { colorMode: 'none' }), doc = terminalDocumentOf(result)!
  const check = corrupt(doc), certification = certifyTerminalLayout(doc, result.text, 'none')
  expect(certification.status).toBe('failed')
  expect(certification.budget).toMatchObject({ exhausted: false, issuesTruncated: false })
  check(certification.issues)
})

// A shared trunk cannot say which of several labels belongs to which pair:
// a table whose relations carry distinct labels still refuses.
test.each([
  ['Class', bipartiteTable((i, j) => `A${i} --> B${j} : r${i}_${j}`)],
  ['ER', bipartiteTable((i, j) => `A${i} ||--o{ B${j} : r${i}_${j}`, ['erDiagram'])],
])('%s 20 x 20 table of distinctly labelled relations still refuses with the typed work limit', (_family, source) => {
  expect(() => renderMermaidASCIIWithReceipt(source, { colorMode: 'none' })).toThrow(expect.objectContaining({ code: 'TERMINAL_WORK_LIMIT' }))
})

// Across a vertical flow, hand-offs within one step run straight across the
// lanes, two or three rows apart. A two-row caption between two of them
// filled the rows to the next run, which detoured round it (each caption
// still beside its own line); the face now spaces its runs to hold the
// tallest middle caption and a blank row.
const SWIMLANE_TALL_MIDDLE_CAPTIONS = [
  ['Swimlane TB three hand-offs within one step, two-row middle caption', 'swimlane-beta TB\nsubgraph L0\n  n0[Node 0]\nend\nsubgraph L1\n  n1[Node 1]\nend\nn1 -->|is composed of| n0\nn0 -->|feeds<br/>into| n1\nn0 -->|checks| n1', 3],
  ['Swimlane BT four hand-offs within one step, two-row middle captions', 'swimlane-beta BT\nsubgraph L0\n  n0[Node 0]\nend\nsubgraph L1\n  n1[Node 1]\nend\nn1 -->|is composed of| n0\nn0 -->|feeds<br/>into| n1\nn0 -->|checks| n1\nn1 -->|reports<br/>to| n0', 4],
] as const
test.each(SWIMLANE_TALL_MIDDLE_CAPTIONS.flatMap(([name, source]) => [false, true].map(useAscii => [name, useAscii, source] as const)))('%s draws every hand-off as one straight run (ASCII=%s)', (_name, useAscii, source) => {
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  const rows = new Map<string, Set<number>>()
  terminalDocumentOf(result)!.forEachCell((_x, y, cell) => {
    if (cell.kind === 'stroke' || cell.kind === 'marker') for (const owner of cell.owners) if (owner.kind === 'edge') rows.set(owner.id, (rows.get(owner.id) ?? new Set()).add(y))
  })
  expect(rows.size).toBe(source.split('-->').length - 1)
  expect([...rows].filter(([, ys]) => ys.size !== 1).map(([id]) => id)).toEqual([])
})

// A relationship caption or end text names its own line, so each of its rows
// touches that line or stands one blank cell from it. Official class #27 (RL) wrote
// "carries" four rows above its connector and a left-face cardinality above
// its card; official requirement #5 (LR) wrote "<<satisfies>>" above both
// cards; a TB Swimlane hand-off within one step (TrekLink rent lifecycle,
// reduced) wrote "create request" above its target card, and an LR one its
// caption outside the pool; an LR reciprocal pair within one step left no
// seat for one caption between its two runs three cells apart, and three
// or four such runs left each middle caption beside a neighbour's run (the
// card's face spaced its runs three cells apart; the gaps now hold the
// widest middle caption). Each gap was too narrow to seat the caption on
// its line, a left-face end had no seat outside its card, and the fallback
// took any free cell. A wrapped C4
// caption left of a vertical run (official c4 #1, mermaid-v13 #1177) kept
// its widest row beside the line and its short "Uses" row far from it.
const relationshipTextGaps = (doc: TerminalDocument): Array<{ text: string; gap: number }> => {
  const texts = new Map<string, Array<[number, number]>>(), lines = new Map<string, Array<[number, number]>>()
  const add = (map: typeof texts, key: string, x: number, y: number) => map.set(key, [...(map.get(key) ?? []), [x, y]])
  doc.forEachCell((x, y, cell) => {
    for (const owner of cell.owners) {
      if (cell.kind === 'text' && owner.kind === 'label' && owner.parent?.kind === 'edge') add(texts, `${owner.parent.id}\0${owner.id}`, x, y)
      else if (owner.kind !== 'edge') continue
      else if (cell.kind === 'text') add(texts, `${owner.id}\0${owner.id}`, x, y)
      else if (cell.kind === 'stroke' || cell.kind === 'marker') add(lines, owner.id, x, y)
    }
  })
  return [...texts].map(([key, cells]) => {
    const [edge, text] = key.split('\0') as [string, string], line = lines.get(edge) ?? []
    const rows = Map.groupBy(cells, ([, y]) => y)
    return { text, gap: Math.max(...[...rows.values()].map(row => Math.min(...row.flatMap(([x, y]) => line.map(([lx, ly]) => Math.max(Math.abs(lx - x), Math.abs(ly - y))))))) }
  })
}
test.each(([
  ['official class #27', 'classDiagram\n  direction RL\n  class Student {\n    -idCard : IdCard\n  }\n  class IdCard{\n    -id : int\n    -name : string\n  }\n  class Bike{\n    -id : int\n    -name : string\n  }\n  Student "1" --o "1" IdCard : carries\n  Student "1" --o "1" Bike : rides', 6],
  ['Class LR cardinality at a left face', 'classDiagram\n  direction LR\n  Customer "1" --> "*" Ticket : buys', 3],
  ['official requirement #5', 'requirementDiagram\n\ndirection LR\n\nrequirement test_req {\n    id: 1\n    text: the test text.\n    risk: high\n    verifymethod: test\n}\n\nelement test_entity {\n    type: simulation\n}\n\ntest_entity - satisfies -> test_req', 1],
  ['Swimlane hand-off within one step (TrekLink, reduced)', 'swimlane-beta TB\n  subgraph system["System"]\n    s1[Asset check]\n  end\n  subgraph staff["TrekLink Staff"]\n    t1[Confirm asset]\n  end\n  subgraph manager["Organization Manager"]\n    m1[Book]\n  end\n  m1 -->|create request| t1\n  t1 --> s1', 1],
  ['Swimlane LR hand-off within one step', 'swimlane-beta LR\nsubgraph L0\n  n0[Node 0]\nend\nsubgraph L1\n  n1[Node 1]\nend\nn1 -->|is composed of| n0', 1],
  ['C4 wrapped caption left of its run (mermaid-v13 #1177)', 'C4Container\nSystem_Ext(mail, "E-Mail")\nPerson(customer, "Customer")\nContainer_Boundary(c1, "Internet Banking") {\n  Container(spa, "Single-Page App", "JavaScript, Angular", "Provides all the Internet banking functionality to customers via their web browser")\n  Container_Ext(mobile_app, "Mobile App", "C#, Xamarin", "Provides a limited subset of the Internet banking functionality to customers via their mobile device")\n  Container(web_app, "Web Application", "Java, Spring MVC", "Delivers the static content and the Internet banking SPA")\n  ContainerDb(database, "Database", "SQL Database", "Stores user registration information, hashed auth credentials, access logs, etc.")\n  ContainerDb_Ext(backend_api, "API Application", "Java, Docker Container", "Provides Internet banking functionality via API")\n}\nSystem_Ext(banking_system, "Mainframe Banking System", "Stores all of the core banking information about customers, accounts, transactions, etc.")\nRel(mobile_app, backend_api, "Uses", "async, JSON/HTTPS")\nRel(backend_api, banking_system, "Uses", "sync/async, XML/HTTPS")', 2],
  ['Swimlane LR reciprocal hand-offs within one step', 'swimlane-beta LR\nsubgraph L0\n  n0[Node 0]\nend\nsubgraph L1\n  n1[Node 1]\nend\nn1 -->|is composed of| n0\nn0 -->|feeds| n1', 2],
  ['Swimlane LR three captioned hand-offs within one step', 'swimlane-beta LR\nsubgraph L0\n  n0[Node 0]\nend\nsubgraph L1\n  n1[Node 1]\nend\nn1 -->|is composed of| n0\nn0 -->|feeds| n1\nn0 -->|checks| n1', 3],
  ['Swimlane RL four captioned hand-offs within one step', 'swimlane-beta RL\nsubgraph L0\n  n0[Node 0]\nend\nsubgraph L1\n  n1[Node 1]\nend\nn1 -->|is composed of| n0\nn0 -->|feeds| n1\nn0 -->|checks| n1\nn1 -->|reports to| n0', 4],
  ...SWIMLANE_TALL_MIDDLE_CAPTIONS.map(([name, source, texts]) => [name, source, texts] as const),
] as const).flatMap(([name, source, texts]) => [false, true].map(useAscii => [name, useAscii, source, texts] as const)))('%s seats each relationship text beside its own line (ASCII=%s)', (_name, useAscii, source, texts) => {
  const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  const gaps = relationshipTextGaps(terminalDocumentOf(result)!)
  expect(gaps).toHaveLength(texts)
  expect(gaps.filter(({ gap }) => gap > 2)).toEqual([])
})
