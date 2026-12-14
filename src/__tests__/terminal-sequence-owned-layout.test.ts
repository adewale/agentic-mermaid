import { serializeTerminalArtifact } from '../ascii/terminal-artifact.ts'
import { describe, expect, test } from 'bun:test'
import { renderSequenceTerminal as renderSequenceAscii } from '../ascii/sequence.ts'
import { type TerminalRegion } from '../ascii/terminal-document.ts'
import type { AsciiConfig, ColorMode } from '../ascii/types.ts'
import { visualWidth, WIDE_CHAR_CONTINUATION } from '../ascii/width.ts'
import { parseSequenceDiagram } from '../sequence/parser.ts'
import { layoutSequenceDiagram } from '../sequence/layout.ts'
import { renderMermaidASCIIWithReceipt, renderMermaidSVGWithReceipt } from '../index.ts'

function render(body: string, useAscii = false, targetWidth?: number) {
  const source = `sequenceDiagram\nparticipant A\nparticipant B\nparticipant C\n${body}`
  const config: AsciiConfig = { useAscii, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
  const artifact = renderSequenceAscii(source, config, 'none', undefined, {}, targetWidth)
  const output = serializeTerminalArtifact(artifact)
  const doc = artifact.document
  const regions = doc.regions()
  const diagram = parseSequenceDiagram(source.split('\n'))
  const region = (id: string) => regions.find(item => item.id === id)!
  const block = (label: string) => region(`block:${diagram.blocks.findIndex(item => item.label === label)}`)
  return { source, output, doc, regions, region, block }
}

const bottom = (region: TerminalRegion) => region.canvasRow + (region.rowSpan ?? 1)
const right = (region: TerminalRegion) => region.canvasColEnd

describe('Sequence terminal ordered ownership and measured fragment bounds', () => {
  for (const useAscii of [false, true]) for (const endpoints of ['A,C', 'C,A']) for (const alias of ['A', 'ABCDEFGHIJ', 'ABCDEFGHIJK']) test(`over-notes span their addressed lifelines (${endpoints}, ascii=${useAscii}, alias=${alias})`, () => {
    const { output, region, doc } = render(`participant A as ${alias}\nA->>C: hello\nloop owned\nNote over ${endpoints}: 短<br/>note\nend\nC->>A: done`, useAscii)
    const note = region('note:0')
    for (const id of ['A', 'B', 'C']) {
      const actor = region(id)
      // These one-line participant cards expose their actual lifelines in the
      // first row below the header. Exclusive bounds are not stem coordinates.
      const stems = [...output.split('\n')[actor.canvasRow + 3]!].flatMap((char, column) => column > actor.canvasColStart && column < actor.canvasColEnd - 1 && char === (useAscii ? '|' : '│') ? [column] : [])
      expect(stems).toHaveLength(1)
      const stem = stems[0]!
      expect(note.canvasColStart).toBeLessThan(stem)
      expect(note.canvasColEnd - 1).toBeGreaterThan(stem)
    }
    expect(region('message:1').canvasRow).toBeGreaterThan(bottom(note))
    expect(note.parentId).toBe('block:0')
    expect(note.projectedText).toBe('短\nnote')
    expect(output).toContain('note')
    expect(doc.diagnostics.filter(item => item.code === 'TERMINAL_TEXT_COLLISION')).toEqual([])
  })
  test('parallel overlays share rows for independent branches and join below their complete owned ink', () => {
    const { output, doc, region, block } = render('participant D\npar_over Independent\nA->>B: first\nA->>B: longest\nand Other\nC->>D: second\nend\nA->>D: joined')
    const lines = output.split('\n')
    expect(output).toContain('first')
    expect(output).toContain('second')
    expect(lines.findIndex(line => line.includes('first'))).toBe(lines.findIndex(line => line.includes('second')))
    expect(output).toContain('[Other]')
    expect(region('message:0').canvasRow).toBe(region('message:2').canvasRow)
    expect(region('message:3').canvasRow).toBeGreaterThan(bottom(block('Independent')))
    for (const id of ['message:0', 'message:1', 'message:2']) {
      expect(region(id).parentId).toBe('block:0')
      expect(region(id).parentKind).toBe('compartment')
    }
    expect(doc.diagnostics).toEqual([])
  })

  test('parallel overlays keep colliding messages and branch labels on separate rows', () => {
    const { output, doc, region } = render('par_over Shared\nA->>B: first\nand Other\nB->>A: second\nend\nA->>C: joined')
    expect(output).toContain('[Other]')
    expect(region('message:1').canvasRow).toBeGreaterThan(bottom(region('message:0')))
    expect(doc.diagnostics).toEqual([])
  })

  test('empty overlay branches retain every label before the following message', () => {
    const { output, region, block, doc } = render('par_over Work\nand Empty one\nand Empty two\nend\nA->>B: joined')
    expect(output).toContain('[Empty one]')
    expect(output).toContain('[Empty two]')
    expect(region('message:0').canvasRow).toBeGreaterThan(bottom(block('Work')))
    expect(doc.diagnostics).toEqual([])
  })

  test('a later nested frame cannot cover a message from an earlier overlay branch', () => {
    const { output, doc, region, block } = render('par_over Work\nA->>B: first\nand Other\nloop Nested\nA->>B: second\nend\nend\nA->>B: joined')
    expect(output).toContain('first')
    expect(block('Nested').canvasRow).toBeGreaterThan(bottom(region('message:0')))
    expect(doc.diagnostics).toEqual([])
  })
  test('closes a fragment before a later note at the same message cursor (#391)', () => {
    const { output, doc, region, block } = render(`loop inside
A->>B: hi
Note over B: inside note
end
Note over B: outside note
A->>B: done`)
    expect(output).toContain('inside note')
    expect(output).toContain('outside note')
    expect(region('note:0').parentId).toBe(block('inside').id)
    expect(region('note:1').parentId).toBeUndefined()
    expect(bottom(region('note:0'))).toBeLessThan(bottom(block('inside')))
    expect(region('note:1').canvasRow).toBeGreaterThanOrEqual(bottom(block('inside')))
    expect(region('message:1').canvasRow).toBeGreaterThan(bottom(region('note:1')))
    expect(doc.diagnostics.filter(item => item.code === 'TERMINAL_TEXT_COLLISION')).toEqual([])
  })

  test('distinguishes notes before, inside, and after note-only and empty siblings', () => {
    const { region, block } = render(`Note left of A: before
loop first
Note over B: contained
end
rect rgb(220, 220, 220)
end
opt last
end
Note right of C: after`)
    const first = block('first'), last = block('last')
    expect(bottom(region('note:0'))).toBeLessThan(first.canvasRow)
    expect(region('note:1').parentId).toBe(first.id)
    expect(bottom(region('note:1'))).toBeLessThan(bottom(first))
    expect(last.canvasRow).toBeGreaterThan(bottom(first))
    expect(region('note:2').canvasRow).toBeGreaterThan(bottom(last))
    expect(region('note:2').parentId).toBeUndefined()
  })

  test('keeps a note between nested closes in its parent fragment', () => {
    const { region, block } = render(`loop outer
opt child
end
Note over B: parent only
end
Note over B: uncontained`)
    expect(region('note:0').parentId).toBe(block('outer').id)
    expect(region('note:0').canvasRow).toBeGreaterThan(bottom(block('child')))
    expect(bottom(region('note:0'))).toBeLessThan(bottom(block('outer')))
    expect(region('note:1').canvasRow).toBeGreaterThan(bottom(block('outer')))
  })

  test.each([
    ['alt', 'else'], ['par', 'and'], ['critical', 'option'],
  ])('reserves empty and note-only %s sections and complete multiline conditions', (kind, divider) => {
    const { output, doc, block, region } = render(`${kind} opening<br/>condition
opt empty child
end
${divider} alternative<br/>complete condition
Note over B: section note
end`)
    const outer = block('opening\ncondition'), child = block('empty child')
    expect(output).toContain('opening')
    expect(output).toContain('condition]')
    expect(output).toContain('alternative')
    expect(output).toContain('complete condition]')
    expect(child.parentId).toBe(outer.id)
    expect(region('note:0').parentId).toBe(outer.id)
    const rows = output.split('\n')
    const dividerRow = rows.findIndex(row => row.includes('alternative'))
    expect(dividerRow).toBeGreaterThan(bottom(child))
    expect(region('note:0').canvasRow).toBeGreaterThan(dividerRow + 1)
    expect(bottom(region('note:0'))).toBeLessThan(bottom(outer))
    expect(doc.diagnostics.filter(item => item.code === 'TERMINAL_TEXT_COLLISION')).toEqual([])
  })

  test.each([false, true])('uses opaque note surfaces and reserves left, right, and over footprints (ASCII=%s)', useAscii => {
    const { output, doc, regions } = render(`loop notes
Note left of A: leftmost
Note right of B: right side
Note over A,C: across actors
end`, useAscii)
    expect(output).toContain('leftmost')
    expect(output).toContain('right side')
    expect(output).toContain('across actors')
    const notes = regions.filter(item => item.id.startsWith('note:'))
    expect(notes.map(note => note.id).sort()).toEqual(['note:0', 'note:1', 'note:2'])
    for (const note of notes) {
      for (let y = note.canvasRow + 1; y < bottom(note) - 1; y++) {
        for (let x = note.canvasColStart + 1; x < right(note) - 1; x++) {
          const cell = doc.cell(x, y)!
          expect(cell.owners.map(owner => owner.id)).toEqual([note.id])
          expect(['│', '|']).not.toContain(cell.glyph)
        }
      }
    }
    expect(doc.diagnostics.filter(item => item.code === 'TERMINAL_TEXT_COLLISION')).toEqual([])
  })

  test('keeps complete graphemes and whitespace in labels and fragment geometry', () => {
    const { output, doc, region, block } = render(`loop 条件👩‍🔬<br/>é spaced condition
B->>B: 自己👨‍👩‍👧‍👦<br/>é full message
Note over B: 広い🙂 é note
end`)
    expect(output).toContain('条件👩‍🔬')
    expect(output).toContain('自己👨‍👩‍👧‍👦')
    expect(output).toContain('é full message')
    expect(output).toContain('広い🙂 é note')
    expect(output).not.toContain('\0')
    expect(new Set(output.split('\n').map(visualWidth)).size).toBe(1)
    const frame = block('条件👩‍🔬\né spaced condition')
    expect(right(frame)).toBeGreaterThan(right(region('note:0')))
    expect(right(frame)).toBeGreaterThan(right(region('message:0')))
    for (const label of ['message:0', 'note:0']) {
      const cells = [...doc.entries()].filter(([, , cell]) => cell.kind === 'text' && cell.owners.some(owner => owner.id === label))
      expect(cells.some(([, , cell]) => cell.glyph === ' ')).toBe(true)
    }
    expect(doc.diagnostics.filter(item => item.code === 'TERMINAL_TEXT_COLLISION')).toEqual([])
  })

  test('wraps display labels without changing semantic participant or message identities', () => {
    const { doc, output, regions } = render('A->>B: a very long label with every word retained', false, 60)
    expect(Math.max(...output.split('\n').map(visualWidth))).toBeLessThanOrEqual(60)
    expect(regions.some(item => item.id === 'A')).toBe(true)
    expect(regions.some(item => item.id === 'B')).toBe(true)
    const cells = [...doc.entries()].filter(([, , cell]) => cell.kind === 'text' && cell.owners.some(owner => owner.id === 'message:0'))
    expect(cells.map(([, , cell]) => cell.glyph).join('')).toContain('a very long label')
    for (const word of ['a', 'very', 'long', 'label', 'with', 'every', 'word', 'retained']) expect(output).toContain(word)
  })

  test.each([
    ['a skipped participant', 'A->>C: hello', [['message:0', 'hello']]],
    ['multiline text over an active participant', 'A->>+B: start\nA->>C: hello<br/>日本 é\nB-->>-A: finish', [['message:1', 'hello\n日本 é']]],
    ['self messages and nested activations', 'activate B\nactivate B\nactivate B\nB->>B: self message<br/>second line\ndeactivate B\ndeactivate B\ndeactivate B', [['message:0', 'self message\nsecond line']]],
    ['an opaque note over an active participant', 'A->>+B: start\nNote over A,C: note covering B\nB-->>-A: finish', [['note:0', 'note covering B']]],
    ['fragment headers and dividers over an activation', 'A->>+B: start\nalt a complete condition across the active actor\nA->>C: hello\nelse another complete condition across the active actor\nA->>C: finish\nend\nB-->>-A: done', [['block:0', 'alt [a complete condition across the active actor]'], ['block:0', '[another complete condition across the active actor]']]],
    ['created and destroyed participants', 'A->>+B: start\ncreate participant D as Dynamic\nA->>D: created across B and C\nNote over B,D: created note\ndestroy D\nA-xD: destroyed across B and C\nB-->>-A: done', [['D', 'Dynamic'], ['message:1', 'created across B and C'], ['message:2', 'destroyed across B and C'], ['note:0', 'created note']]],
  ] as const)('reserves %s before lifelines and activations in every output mode', (_name, body, expected) => {
    const source = `sequenceDiagram\nparticipant A\nparticipant B\nparticipant C\n${body}`
    for (const useAscii of [false, true]) for (const colorMode of ['none', 'ansi16', 'ansi256', 'truecolor', 'html'] satisfies ColorMode[]) {
      const config: AsciiConfig = { useAscii, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
      const artifact = renderSequenceAscii(source, config, colorMode)
      expect(serializeTerminalArtifact(artifact).length).toBeGreaterThan(0)
      const doc = artifact.document
      for (const [id, text] of expected) {
        const rows = new Map<number, string>()
        for (const [, y, cell] of [...doc.entries()].sort(([ax, ay], [bx, by]) => ay - by || ax - bx)) {
          if (cell.kind === 'text' && cell.glyph !== WIDE_CHAR_CONTINUATION && cell.owners.some(owner => owner.id === id)) rows.set(y, (rows.get(y) ?? '') + cell.glyph)
        }
        expect([...rows.values()].join('\n')).toContain(text)
      }
      expect(doc.diagnostics.filter(item => /COLLISION|OVERLAP/.test(item.code))).toEqual([])
      const activationCells = [...doc.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.kind === 'band'))
      if (body.includes('activate B') || body.includes('->>+B')) expect(activationCells.length).toBeGreaterThan(0)
      expect(activationCells.every(([, , cell]) => cell.kind !== 'text')).toBe(true)
    }
  })

  // [unicode, ascii] glyphs each message endpoint owns on its lifeline, after
  // the given lines ahead of the `destroy`.
  test.each([
    ['a filled head into the destroyed receiver', 'A->>C: bye', { end: ['►', '>'] }, ''],
    ['an async head into the destroyed receiver', 'A-)C: bye', { end: ['▷', '>'] }, ''],
    ['a central head into the destroyed receiver', 'A->>()C: bye', { end: ['○', 'o'] }, ''],
    ['a cross head into the destroyed receiver', 'A-xC: bye', { end: ['X', 'X'] }, ''],
    ['a bidirectional message from the destroyed sender', 'C<<->>A: bye', { start: ['►', '>'], end: ['◄', '<'] }, ''],
    ['a self-message by the destroyed participant', 'C->>C: bye', { end: ['◄', '<'] }, ''],
    ['a par branch followed by a note', 'par first\nA->>C: bye\nNote over C: after\nand second\nB->>A: other\nend', { end: ['►', '>'] }, ''],
    // Activations still open on the destroyed participant end with its lifeline.
    ['an activation the destroy message opens', 'A->>+C: bye', { end: ['►', '>'] }, ''],
    ['an activation opened before the destroy', 'A->>C: bye', { end: ['►', '>'] }, 'A->>+C: open\n'],
    ['nested activations around a destroyed self-message', 'C->>C: bye', { end: ['◄', '<'] }, 'A->>+C: open\nactivate C\n'],
    ['an activation closed after the destroy', 'A->>C: bye\nA->>B: later\ndeactivate C', { end: ['►', '>'] }, 'A->>+C: open\n'],
  ] as const)('ends a destroyed lifeline with its own cross below %s', (_name, body, heads, opened) => {
    for (const useAscii of [false, true]) {
      const { doc, region } = render(`${opened}destroy C\n${body}\nB->>A: tail`, useAscii)
      const destroyed = `message:${opened.split('\n').filter(line => line.includes('->>')).length}`
      const ports = region(destroyed).ports!
      for (const [end, glyphs] of Object.entries(heads)) {
        const port = ports.find(item => item.end === end)!
        const cell = doc.cell(port.x, port.y)!
        expect(cell.kind).toBe('marker')
        expect(cell.glyph).toBe(glyphs[useAscii ? 1 : 0])
        expect(cell.owners.map(owner => owner.id)).toEqual([destroyed])
      }
      const crosses = [...doc.entries()].filter(([, , cell]) => cell.kind === 'marker' && cell.owners.some(owner => owner.id === 'C'))
      expect(crosses).toHaveLength(1)
      const [x, y, cross] = crosses[0]!
      expect(cross.glyph).toBe('X')
      expect(cross.owners.map(owner => owner.id)).toEqual(['C'])
      // The lifeline runs through the message's last contact and stops at the cross.
      const contacts = ports.filter(item => item.nodeId === 'C')
      expect(x).toBe(contacts[0]!.x)
      expect(y).toBe(Math.max(...contacts.map(item => item.y)) + 1)
      expect([...doc.entries()].filter(([, row, cell]) => row > y && cell.owners.some(owner => owner.id === 'C'))).toEqual([])
      // Owned activation ink ends on the row above the cross, nothing below.
      const activationRows = [...doc.entries()].flatMap(([, row, cell]) => cell.owners.some(owner => owner.kind === 'band' && owner.parent?.id === 'C') ? [row] : [])
      if (/\+C|activate C/.test(opened + body)) expect(Math.max(...activationRows)).toBe(y - 1)
      else expect(activationRows).toEqual([])
      expect(doc.diagnostics.filter(item => /COLLISION|OVERLAP/.test(item.code))).toEqual([])
    }
  })

  // A stacked destroy whose participant is not in its message acts at that
  // message: the destroyed lifeline's cross shares the row below the arrow
  // with the message's own.
  test('acts on a destroy beside the destroyed sender at the stack\'s message', () => {
    for (const useAscii of [false, true]) {
      const { doc, region } = render('destroy C\ndestroy B\nB->>A: bye\nA->>A: tail', useAscii)
      const arrowRow = region('message:0').ports![0]!.y
      const crossRows = (owner: string) => [...doc.entries()].flatMap(([, row, cell]) => cell.kind === 'marker' && cell.glyph === 'X' && cell.owners.some(item => item.id === owner) ? [row] : [])
      expect(crossRows('C')).toEqual([arrowRow + 1])
      expect(crossRows('B')).toEqual([arrowRow + 1])
      expect([...doc.entries()].filter(([, row, cell]) => row > arrowRow + 1 && cell.owners.some(owner => owner.id === 'C'))).toEqual([])
      expect(doc.diagnostics.filter(item => /COLLISION|OVERLAP/.test(item.code))).toEqual([])
    }
  })

  // A created participant's card meets its creation message where the SVG
  // header does: centred on the arrow's row when the message reaches it, the
  // arrow ending at the card's side, and just below the message when it is
  // created at a message it does not receive. Both surfaces put the card on,
  // below or above the message row alike, and strict safety certifies both.
  test.each([
    ['a receiver to the right', 'participant A\nparticipant B\ncreate participant D as Dynamic\nA->>D: created across B\nD-->>A: ok', 'D', 0, 'on-row'],
    ['a receiver to the left', 'create participant D as Dynamic\nparticipant A\nA-)D: from the right\nD->>A: ok', 'D', 0, 'on-row'],
    ['a receiver with a two-line card', 'participant A\nA->>B: hi\ncreate participant D as Two<br/>lines\nB->>D: make', 'D', 1, 'on-row'],
    ['a receiver whose label is taller than half its card', 'participant A\ncreate participant D\nA->>D: first<br/>second<br/>third\nD->>A: ok', 'D', 0, 'on-row'],
    ['a created icon participant', 'participant A\ncreate participant D@{ "type": "database" } as Orders\nA->>D: store\nD-->>A: stored', 'D', 0, 'on-row'],
    ['a receiver the message activates', 'participant A\ncreate participant D\nA->>+D: start\nD-->>-A: done', 'D', 0, 'on-row'],
    ['a receiver created inside a fragment', 'participant A\nalt fresh\ncreate participant D\nA->>D: make\nelse stale\nA->>A: reuse\nend\nD->>A: ok', 'D', 0, 'on-row'],
    ['a created and destroyed receiver', 'participant A\ncreate participant D\nA->>D: make\ndestroy D\nA-xD: drop\nA->>A: tail', 'D', 0, 'on-row'],
    ['a self-message that creates its participant', 'participant A\ncreate participant D\nD->>D: self\nA->>D: later', 'D', 0, 'on-row'],
    ['a participant stacked beside the receiver', 'participant A\ncreate participant D\ncreate participant E\nA->>E: make\nE->>A: ok\nD->>A: later', 'D', 0, 'below'],
    ['a participant stacked beside a destroy', 'participant A\nparticipant C\ncreate participant D\ndestroy C\nA->>C: last\nD->>A: ok', 'D', 0, 'below'],
  ] as const)('places the card of %s as the SVG header', (_name, body, id, index, expected) => {
    const source = `sequenceDiagram\n${body}`
    // SVG: the created header against the message row and its own bounds.
    const svg = layoutSequenceDiagram(parseSequenceDiagram(source.split('\n')))
    const header = svg.actors.find(actor => actor.id === id)!, svgMessage = svg.messages[index]!
    const svgPlace = header.y + header.height / 2 === svgMessage.y ? 'on-row'
      : header.bounds.y > svgMessage.bounds.y + svgMessage.bounds.height ? 'below'
        : header.bounds.y + header.bounds.height < svgMessage.bounds.y ? 'above' : 'overlapping'
    expect(svgPlace).toBe(expected)
    for (const useAscii of [false, true]) {
      const config: AsciiConfig = { useAscii, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
      const artifact = renderSequenceAscii(source, config, 'none')
      serializeTerminalArtifact(artifact)
      const doc = artifact.document
      // The created card: the first frame the participant owns below the top row.
      const owned = [...doc.entries()].filter(([, , cell]) => cell.kind !== 'text' && cell.owners.some(owner => owner.id === id))
      // A square card, or the rounded corners of a database's cue.
      const corners = useAscii ? ['+', '.'] : ['┌', '╭'], feet = useAscii ? ['+', "'"] : ['└', '╰']
      const top = Math.min(...owned.filter(([, , cell]) => corners.includes(cell.glyph)).map(([, row]) => row))
      const cardBottom = Math.min(...owned.filter(([, row, cell]) => row > top && feet.includes(cell.glyph)).map(([, row]) => row))
      const left = Math.min(...owned.filter(([, row]) => row === top).map(([x]) => x)), right = Math.max(...owned.filter(([, row]) => row === top).map(([x]) => x))
      const message = doc.regions().find(region => region.id === `message:${index}`)!
      const start = message.ports!.find(port => port.end === 'start')!, end = message.ports!.find(port => port.end === 'end')!
      // The arrow's row (a self-message's first), against the card's rows.
      const rows = [message.canvasRow, bottom(message) - 1, start.y, end.y]
      const place = start.y > top && start.y < cardBottom ? 'on-row'
        : top > Math.max(...rows) ? 'below' : cardBottom < Math.min(...rows) ? 'above' : 'overlapping'
      expect(place).toBe(expected)
      if (expected === 'on-row' && start.nodeId !== id) {
        // The arrow ends beside the card's side, its head the cell next to it.
        expect(end.x === left - 1 || end.x === right + 1).toBe(true)
        expect(end.y).toBe(start.y)
      }
      expect(() => renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', layoutSafety: 'strict' })).not.toThrow()
      expect(doc.diagnostics.filter(item => /COLLISION|OVERLAP/.test(item.code))).toEqual([])
    }
    expect(renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' }).receipt.layoutCertification?.status).toBe('passed')
  })

  // A message label sits in one gap between lifelines with a blank cell
  // either side; a lifeline it passes stays unbroken beside it.
  test.each(['A->>C: hello', 'C->>A: hello', 'A->>D: hi', 'A->>D: a much longer label than the gaps', 'B->>D: x', 'D->>A: x'])('keeps a message label off every lifeline (%s)', message => {
    const { doc, regions, region } = render(message)
    const edge = region('message:0'), row = edge.canvasRow
    const text = [...doc.entries()].filter(([, y, cell]) => y === row && cell.kind === 'text' && cell.owners.some(owner => owner.id === 'message:0') && cell.glyph.trim())
    expect(text.length).toBeGreaterThan(0)
    const first = Math.min(...text.map(([x]) => x)), last = Math.max(...text.map(([x]) => x))
    for (const participant of regions.filter(item => item.kind === 'node')) {
      const lifeline = [...doc.entries()].find(([, y, cell]) => y === row - 1 && cell.stroke?.mask === 5 && cell.owners.some(owner => owner.id === participant.id))?.[0]
      expect(lifeline, participant.id).toBeDefined()
      expect(lifeline! < first - 1 || lifeline! > last + 1, `${participant.id} at ${lifeline}, label ${first}..${last}`).toBe(true)
      expect(doc.cell(lifeline!, row)?.owners.some(owner => owner.id === participant.id), participant.id).toBe(true)
    }
    expect(doc.diagnostics.filter(item => /COLLISION|OVERLAP/.test(item.code))).toEqual([])
  })

  // Activation bars stack right of a lifeline (one cell per open bar) and one
  // cell left of it; the label keeps its blank cell from the outermost bar.
  // Bars opened after a message run beside the next message's label.
  test.each([
    ['A->>B: go\nactivate B\nactivate B\nB->>C: deep label here', 1],
    ['A->>B: go\nactivate B\nactivate B\nactivate B\nB->>C: three bars deep', 1],
    ['A->>B: go\nactivate C\nactivate C\nB->>C: bars on the right', 1],
    ['B->>C: go\nactivate A\nactivate A\nA->>C: wide label', 1],
    ['A->>+B: one\nA->>+B: two\nB->>C: opened by arrows', 2],
    ['A->>B: go\nactivate B\nactivate B\nB->>C: first\ndeactivate B\ndeactivate B\nB->>C: after the bars close', 2],
  ] as const)('keeps a message label off every activation bar (%s)', (body, index) => {
    const { doc, region } = render(body)
    const row = region(`message:${index}`).canvasRow
    const text = [...doc.entries()].filter(([, y, cell]) => y === row && cell.kind === 'text' && cell.owners.some(owner => owner.id === `message:${index}`) && cell.glyph.trim())
    expect(text.length).toBeGreaterThan(0)
    const first = Math.min(...text.map(([x]) => x)), last = Math.max(...text.map(([x]) => x))
    // Every lifeline and bar runs through the row above the label.
    const verticals = [...doc.entries()].filter(([, y, cell]) => y === row - 1 && cell.kind === 'stroke' && (cell.stroke?.mask ?? 0) & 5).map(([x]) => x)
    expect(verticals.length).toBeGreaterThan(2)
    for (const x of verticals) expect(x < first - 1 || x > last + 1, `stroke at ${x}, label ${first}..${last}\n${doc.serialize({ colorMode: 'none' })}`).toBe(true)
    expect(doc.diagnostics.filter(item => /COLLISION|OVERLAP/.test(item.code))).toEqual([])
  })

  test.each([false, true])('mixed-height labels keep the shorter participant lifeline joined to its card (ASCII=%s)', useAscii => {
    const config: AsciiConfig = { useAscii, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
    const artifact = renderSequenceAscii('sequenceDiagram\nparticipant A as Short\nparticipant B as First<br/>Second<br/>Third\nA->>B: message', config)
    serializeTerminalArtifact(artifact)
    const doc = artifact.document, regions = doc.regions()
    expect(regions.find(region => region.id === 'B')?.projectedText).toBe('First\nSecond\nThird')
    const x = regions.find(region => region.id === 'message:0')!.ports!.find(port => port.nodeId === 'A')!.x
    expect(doc.cell(x - 1, 4)?.glyph).toBe(useAscii ? '-' : '─')
    expect(doc.cell(x, 4)?.glyph).toBe(useAscii ? '-' : '┬')
    expect(doc.cell(x, 5)?.glyph).toBe(useAscii ? '|' : '│')
    expect(doc.diagnostics.filter(item => item.code === 'TERMINAL_TEXT_COLLISION')).toEqual([])
  })

  test('reserves participant box titles and retains membership beside lifecycle and activations', () => {
    const config: AsciiConfig = { useAscii: false, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
    const artifact = renderSequenceAscii(`sequenceDiagram
box Aqua Team title<br/>complete second line
participant A as Alice
participant B as Bob
end
A->>+B: start
activate B
activate B
B-->>-A: response
deactivate B
deactivate B
create participant C as Created
A->>C: welcome
destroy C
A-xC: goodbye`, config)
    const output = serializeTerminalArtifact(artifact)
    const doc = artifact.document
    const regions = doc.regions()
    expect(output).toContain('Team title')
    expect(output).toContain('complete second line')
    expect(output.indexOf('complete second line')).toBeLessThan(output.indexOf('Alice'))
    expect(regions.find(item => item.id === 'box:0')).toMatchObject({ kind: 'group', members: ['A', 'B'] })
    expect(regions.find(item => item.id === 'A')?.parentId).toBe('box:0')
    expect(regions.filter(item => item.kind === 'band' && item.id.startsWith('activation:'))).toHaveLength(3)
    const createdText = [...doc.entries()].filter(([, , cell]) => cell.kind === 'text' && cell.owners.some(owner => owner.id === 'C'))
    expect(createdText.map(([, , cell]) => cell.glyph).join('')).toBe('Created')
    expect(Math.min(...createdText.map(([, y]) => y))).toBeGreaterThan(output.split('\n').findIndex(row => row.includes('response')))
    expect([...doc.entries()].some(([, , cell]) => cell.glyph === 'X' && cell.kind === 'marker' && cell.owners.some(owner => owner.id === 'C' || owner.id === 'message:3'))).toBe(true)
    expect(doc.diagnostics.filter(item => item.code === 'TERMINAL_TEXT_COLLISION')).toEqual([])
  })

  test('reports authored silhouette and background projections while default participant cards stay quiet', () => {
    const config: AsciiConfig = { useAscii: false, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
    const artifact = renderSequenceAscii('sequenceDiagram\nbox Aqua Team\nactor A\nparticipant B\nend\nrect rgb(220, 220, 220)\nA->>B: message\nend', config)
    const diagnostics = artifact.document.diagnostics
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'TERMINAL_FAMILY_PROJECTION', feature: 'sequence.A.glyph' }))
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'TERMINAL_FAMILY_PROJECTION', feature: 'sequence.box:0.background' }))
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'TERMINAL_FAMILY_PROJECTION', feature: 'sequence.block:0.background' }))
    expect(diagnostics.some(item => item.feature === 'sequence.B.glyph')).toBe(false)
    expect(render('A->>B: message').doc.diagnostics).toEqual([])
  })

  test('built-in authored participant IDs cannot alias generated note or fragment IDs', () => {
    const config: AsciiConfig = { useAscii: false, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
    const source = 'sequenceDiagram\nparticipant note:0 as Authored\nparticipant block:0 as Other\nparticipant A\nloop generated\nNote over A: Generated note\nend'
    // Exercise the real accepted source grammar, rather than a fabricated model.
    expect(parseSequenceDiagram(source.split('\n')).actors.map(actor => actor.id)).toEqual(['note:0', 'block:0', 'A'])
    const artifact = renderSequenceAscii(source, config)
    const output = serializeTerminalArtifact(artifact), regions = artifact.document.regions()
    expect(output).toContain('Authored')
    expect(output).toContain('Generated note')
    expect(regions.find(item => item.kind === 'node' && item.id === 'note:0')?.projectedText).toBe('Authored')
    expect(regions.find(item => item.kind === 'node' && item.id === 'note:0#1')?.projectedText).toBe('Generated note')
    expect(regions.find(item => item.kind === 'compartment')?.id).toBe('block:0#1')
    expect(regions.find(item => item.id === 'note:0#1')?.parentId).toBe('block:0#1')
  })

  test('empty and title-only built-in diagrams retain drawings, including actor-free fragments', () => {
    for (const [source, required] of [['sequenceDiagram', ''], ['sequenceDiagram\ntitle Only title', 'Only title'], ['sequenceDiagram\nloop Empty fragment\nend', 'Empty fragment']] as const) {
      const config: AsciiConfig = { useAscii: false, paddingX: 1, paddingY: 1, boxBorderPadding: 1, graphDirection: 'TD' }
        const artifact = renderSequenceAscii(source, config)
      expect(serializeTerminalArtifact(artifact)).toContain(required)
      expect(artifact.document).toBeDefined()
    }
  })
})
