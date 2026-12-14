/**
 * Layout tests for sequence diagrams — verify that block headers and dividers
 * get extra vertical space so they don't overlap with messages.
 *
 * These tests call parseSequenceDiagram + layoutSequenceDiagram directly
 * to inspect Y coordinates, rather than checking SVG output.
 */
import { describe, it, expect } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { parseSequenceDiagram } from '../sequence/parser.ts'
import { layoutSequenceDiagram } from '../sequence/layout.ts'
import type { PositionedSequenceDiagram } from '../sequence/types.ts'
import { resolveStyleStackWithFace } from '../scene/style-registry.ts'
import { estimateTextWidth } from '../styles.ts'
import { renderMermaidASCII, renderMermaidSVG, renderMermaidSVGWithReceipt } from '../index.ts'
import { parseRegisteredMermaid as parseMermaid, layoutMermaid } from '../agent/index.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

/** Helper: parse and layout a sequence diagram from source lines */
function layout(source: string) {
  return layoutStyled(source)
}

function layoutStyled(source: string, style?: string) {
  const lines = source
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0 && !l.startsWith('%%'))
  const face = style ? resolveStyleStackWithFace(style).face : undefined
  return layoutSequenceDiagram(parseSequenceDiagram(lines), {}, {}, face)
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

it('parallel overlay branches share time, retain their labels, and join after the longest branch', () => {
  const source = 'sequenceDiagram\nparticipant A\nparticipant B\nparticipant C\nparticipant D\npar_over Independent\nA->>B: first\nA->>B: longest\nand Other\nC->>D: second\nend\nA->>D: joined'
  expect(() => layout(source)).not.toThrow()
  const positioned = layout(source)
  expect(positioned.blocks[0]?.type).toBe('par_over')
  expect(positioned.messages[0]!.y).toBe(positioned.messages[2]!.y)
  const frame = positioned.blocks[0]!
  const tag = frame.dividers[0]!.labelPosition!
  expect(tag.text).toBe('[Other]')
  expect(overlaps(tag.bounds, positioned.messages[2]!.bounds)).toBe(false)
  for (const message of positioned.messages.slice(0, 3)) {
    expect(message.bounds.y).toBeGreaterThan(frame.y + frame.header!.height)
    expect(message.bounds.y + message.bounds.height).toBeLessThan(frame.y + frame.height)
  }
  expect(positioned.messages[3]!.bounds.y).toBeGreaterThan(frame.y + frame.height)
  const ordinary = layout(source.replace('par_over', 'par'))
  expect(ordinary.messages[2]!.y).toBeGreaterThan(ordinary.messages[1]!.y)
  expect(positioned.height).toBeLessThan(ordinary.height)
})

it('parallel overlays clear shared actors, self messages, notes and nested frames before joining', () => {
  const source = 'sequenceDiagram\npar_over Work\nrect rgb(240,240,240)\nA->>+B: first\nNote right of B: owned note\nB-->>-A: reply\nend\nand Retry\nA->>A: self\nNote over A: retry note\nend\nA->>B: joined'
  expect(() => layout(source)).not.toThrow()
  const positioned = layout(source)
  const outer = positioned.blocks.find(block => block.type === 'par_over')!
  const child = positioned.blocks.find(block => block.type === 'rect')!
  const self = positioned.messages[2]!
  expect(overlaps(child, self.bounds)).toBe(false)
  expect(positioned.notes.every(note => note.y > outer.y && note.y + note.height < outer.y + outer.height)).toBe(true)
  expect(positioned.activations).toHaveLength(1)
  expect(positioned.activations[0]!.bottomY).toBeGreaterThan(positioned.activations[0]!.topY)
  expect(positioned.messages[3]!.bounds.y).toBeGreaterThan(outer.y + outer.height)
})

it('note-only overlay branches share time and keep a later branch label above its nested frame', () => {
  const notes = layout('sequenceDiagram\nparticipant A\nparticipant B\nparticipant C\nparticipant D\npar_over Notes\nNote over A: first\nand Other\nNote over D: second\nend\nA->>D: joined')
  expect(notes.notes[0]!.y).toBe(notes.notes[1]!.y)
  const nested = layout('sequenceDiagram\npar_over Work\nA->>B: first\nand Other\nrect rgb(240,240,240)\nC->>D: second\nend\nend\nA->>D: joined')
  const overlay = nested.blocks.find(block => block.type === 'par_over')!
  const child = nested.blocks.find(block => block.type === 'rect')!
  expect(overlay.dividers[0]!.labelPosition!.bounds.y + overlay.dividers[0]!.labelPosition!.bounds.height).toBeLessThan(child.y)
  const shared = layout('sequenceDiagram\npar_over Work\nA->>B: first\nand Other\nrect rgb(240,240,240)\nA->>B: second\nend\nend\nA->>B: joined')
  expect(overlaps(shared.blocks.find(block => block.type === 'rect')!, shared.messages[0]!.bounds)).toBe(false)
})

function actorRect(actor: PositionedSequenceDiagram['actors'][number]): Rect {
  return { x: actor.x - actor.width / 2, y: actor.y, width: actor.width, height: actor.height }
}

/** The box of the first shape a frame, actor or note group paints, as
 * emitted: a frame's or actor's rectangle, or a note's folded sheet, whose
 * box bounds its points. */
function paintedBox(body: string): Rect | undefined {
  const rectangle = body.match(/<rect\b([^>]*)>/)?.[1]
  if (rectangle !== undefined) {
    const numeric = (name: string) => Number(rectangle.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1])
    return { x: numeric('x'), y: numeric('y'), width: numeric('width'), height: numeric('height') }
  }
  const points = body.match(/<polygon\b[^>]*\bpoints="([^"]+)"/)?.[1]?.trim().split(/\s+/).map(pair => pair.split(',').map(Number) as [number, number])
  if (points === undefined) return undefined
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y)
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

function expectFiniteRect(rect: Rect): void {
  expect(Number.isFinite(rect.x)).toBe(true)
  expect(Number.isFinite(rect.y)).toBe(true)
  expect(Number.isFinite(rect.width)).toBe(true)
  expect(Number.isFinite(rect.height)).toBe(true)
  expect(rect.width).toBeGreaterThan(0)
  expect(rect.height).toBeGreaterThan(0)
}

const PROPERTY_ACTORS = ['A', 'B', 'C', 'D'] as const
const NOTE_POSITIONS = ['left of', 'right of', 'over'] as const

function generatedSequenceSource(input: {
  actorCount: number
  messageCount: number
  noteMask: boolean[]
  notePicks: number[]
  selfMask: boolean[]
}): string {
  const actors = PROPERTY_ACTORS.slice(0, input.actorCount)
  const activeActor = actors[1]!
  const lines = [
    'sequenceDiagram',
    ...actors.map(a => `  participant ${a}`),
    `  ${actors[0]}->>+${activeActor}: open`,
    '  alt Primary',
  ]
  const dividerAfter = Math.max(1, Math.floor(input.messageCount / 2))
  for (let i = 0; i < input.messageCount; i++) {
    if (i === dividerAfter) lines.push('  else Fallback')
    const from = actors[(i + 1) % actors.length]!
    const to = input.selfMask[i] ? from : actors[(i + 2) % actors.length]!
    const arrow = i % 2 === 0 ? '->>' : '-->>'
    lines.push(`  ${from}${arrow}${to}: m${i}`)
    if (input.noteMask[i]) {
      const pos = NOTE_POSITIONS[input.notePicks[i]! % NOTE_POSITIONS.length]!
      const noteActors = pos === 'over' && input.actorCount > 2 && i % 3 === 0 ? `${from},${to}` : from
      lines.push(`  Note ${pos} ${noteActors}: note ${i}`)
    }
  }
  lines.push('  end')
  lines.push(`  ${activeActor}-->>-${actors[0]}: close`)
  return lines.join('\n')
}

describe('sequence layout – standalone activation events', () => {
  it('renders positive-height standalone activation rectangles', () => {
    const positioned = layout(`sequenceDiagram
      participant A
      activate A
      A->>A: work
      deactivate A`)
    expect(positioned.activations).toHaveLength(1)
    expect(positioned.activations[0]!.actorId).toBe('A')
    expect(positioned.activations[0]!.bottomY).toBeGreaterThan(positioned.activations[0]!.topY)
  })

  it('shares one nested stack between standalone and message +/- syntax', () => {
    const positioned = layout(`sequenceDiagram
      participant A
      participant B
      activate B
      A->>+B: nested
      B-->>-A: inner done
      deactivate B`)
    expect(positioned.activations).toHaveLength(2)
    expect(new Set(positioned.activations.map(activation => activation.x)).size).toBe(2)
    expect(positioned.activations.every(activation => activation.bottomY > activation.topY)).toBe(true)
  })

  // Mermaid documents `activate`/`deactivate` after a message as the same
  // diagram as the `+`/`-` arrow suffix. Standalone commands were anchored to
  // the next message, so a bar started one message late and ran through
  // following notes and messages in both SVG and terminal output.
  it.each([
    ['a reply followed by a note', 'Note over A,B: after\n  A->>B: again'],
    ['a reply followed by messages', 'A->>B: again\n  A->>B: more'],
    ['a reply at the end', ''],
  ])('standalone commands draw like the +/- suffix: %s', (_name, tail) => {
    const explicit = `sequenceDiagram\n  A->>B: request\n  activate B\n  B-->>A: reply\n  deactivate B\n  ${tail}`
    const shorthand = `sequenceDiagram\n  A->>+B: request\n  B-->>-A: reply\n  ${tail}`
    expect(renderMermaidSVG(explicit)).toBe(renderMermaidSVG(shorthand))
    for (const useAscii of [false, true]) {
      expect(renderMermaidASCII(explicit, { useAscii })).toBe(renderMermaidASCII(shorthand, { useAscii }))
    }
  })
})

describe('sequence layout – block spacing', () => {
  it.each([
    ['loop', 'loop Retry\n B->>A: Reply', []],
    ['alt', 'alt Success\n B->>A: Reply', []],
    ['opt', 'opt Cached\n B->>A: Reply', []],
    ['critical', 'critical Transaction\n B->>A: Reply', []],
    ['alt', 'alt Yes\n B->>A: Reply\nelse No\n B->>A: Alternate', ['No']],
    ['alt', 'alt Success\n B->>A: Reply\nelse Failure\n B->>A: Alternate', ['Failure']],
    ['alt', 'alt Success\n B->>A: Reply\nelse Failure\n B->>A: Alternate\nelse Locked\n B->>A: Locked out', ['Failure', 'Locked']],
    ['par', 'par User\n B->>A: Reply\nand Orders\n B->>A: Alternate', ['Orders']],
  ] as const)('%s reserves header and divider clearance: %s', (type, body, dividers) => {
    const result = layout(`sequenceDiagram
      A->>B: First
      A->>B: Before
      ${body}
      end
      A->>B: After`)
    const expectedLabels = ['First', 'Before', 'Reply', ...(dividers.length > 0 ? ['Alternate'] : []), ...(dividers.length > 1 ? ['Locked out'] : []), 'After']
    expect(result.messages.map(message => message.label)).toEqual(expectedLabels)
    expect(result.blocks).toHaveLength(1)
    const block = result.blocks[0]!
    expect(block.type).toBe(type)
    expect(block.header).toBeDefined()
    const ordinaryGap = result.messages[1]!.y - result.messages[0]!.y
    expect(ordinaryGap).toBeGreaterThan(0)
    expect(result.messages[2]!.y - result.messages[1]!.y).toBeGreaterThan(ordinaryGap)
    const header = block.header!.label.bounds
    expect(header.y + header.height).toBeLessThanOrEqual(result.messages[2]!.bounds.y)
    expect(block.dividers.map(divider => divider.label)).toEqual([...dividers])
    for (const [index, divider] of block.dividers.entries()) {
      expect(divider.labelPosition).toBeDefined()
      const label = divider.labelPosition!.bounds
      const previous = result.messages[index + 2]!, next = result.messages[index + 3]!
      expect(previous.bounds.y + previous.bounds.height).toBeLessThanOrEqual(label.y)
      // A divider label may sit beside the next message label; require real
      // two-dimensional clearance as well as room above its arrow shaft.
      expect(overlaps(label, next.labelPosition.bounds)).toBe(false)
      expect(label.y + label.height).toBeLessThan(next.y)
      expect(next.y - previous.y).toBeGreaterThan(ordinaryGap)
    }
    const after = result.messages.at(-1)!, lastInside = result.messages.at(-2)!
    expect(after.y - lastInside.y).toBeCloseTo(ordinaryGap, 6)
  })
})

describe('sequence layout – spacing properties (over random sequences)', () => {
  const ACTORS = ['A', 'B', 'C', 'D'] as const

  it('block-free sequences use uniform positive spacing without overlapping painted content', () => {
    const arb = fc.record({
      actorCount: fc.integer({ min: 2, max: 4 }),
      msgs: fc.array(fc.record({ f: fc.nat(3), t: fc.nat(3), dash: fc.boolean() }), { minLength: 2, maxLength: 8 }),
    })
    fc.assert(
      fc.property(arb, ({ actorCount, msgs }) => {
        const actors = ACTORS.slice(0, actorCount)
        const lines = ['sequenceDiagram', ...actors.map(a => `  participant ${a}`)]
        for (const m of msgs) {
          const fromIndex = m.f % actorCount
          const from = actors[fromIndex]!, to = actors[(fromIndex + 1 + m.t % (actorCount - 1)) % actorCount]!
          lines.push(`  ${from}${m.dash ? '-->>' : '->>'}${to}: x`)
        }
        const result = layout(lines.join('\n'))
        expect(result.messages).toHaveLength(msgs.length)
        const gap = result.messages[1]!.y - result.messages[0]!.y
        expect(gap).toBeGreaterThan(0)
        for (let i = 1; i < result.messages.length; i++) {
          const previous = result.messages[i - 1]!, current = result.messages[i]!
          expect(current.y - previous.y).toBeCloseTo(gap, 6)
          expect(previous.bounds.y + previous.bounds.height).toBeLessThanOrEqual(current.bounds.y)
        }
      }),
      fcParameters({ numRuns: 400 }),
    )
  })

  // Richer combinations must preserve ordering and complete painted clearance.
  it('messages stay finite, ordered and clear of neighboring messages', () => {
    const arb = fc.record({
      actorCount: fc.integer({ min: 2, max: 4 }),
      messageCount: fc.integer({ min: 1, max: 6 }),
      noteMask: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
      notePicks: fc.array(fc.nat(2), { minLength: 6, maxLength: 6 }),
      selfMask: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
    })
    fc.assert(
      fc.property(arb, input => {
        const result = layout(generatedSequenceSource(input))
        expect(result.messages).toHaveLength(input.messageCount + 2)
        for (const message of result.messages) expect(Number.isFinite(message.y)).toBe(true)
        for (let i = 1; i < result.messages.length; i++) {
          const previous = result.messages[i - 1]!, current = result.messages[i]!
          expect(current.y).toBeGreaterThan(previous.y)
          expect(previous.bounds.y + previous.bounds.height).toBeLessThanOrEqual(current.bounds.y + 1e-6)
        }
      }),
      fcParameters({ numRuns: 400 }),
    )
  })
})

describe('sequence layout – block positioning', () => {
  it('block top is above the first message with room for the header', () => {
    const result = layout(`sequenceDiagram
      A->>B: Before
      loop Retry
        A->>B: Inside
      end`)

    const block = result.blocks[0]!
    const firstMsg = result.messages[1]! // msg at index 1 is startIndex
    expect(block.y).toBeLessThan(firstMsg.bounds.y)
    expect(block.header).toBeDefined()
    const header = block.header!.label.bounds
    expect(header.y + header.height).toBeLessThanOrEqual(firstMsg.bounds.y)
  })

  it('divider Y is between the messages it separates', () => {
    const result = layout(`sequenceDiagram
      A->>B: Login
      alt Success
        B->>A: 200
      else Failure
        B->>A: 500
      end`)

    const block = result.blocks[0]!
    expect(block.dividers).toHaveLength(1)
    const divY = block.dividers[0]!.y
    const msg1Y = result.messages[1]!.y // 200
    const msg2Y = result.messages[2]!.y // 500

    // Divider should be between the two messages
    expect(divY).toBeGreaterThan(msg1Y)
    expect(divY).toBeLessThan(msg2Y)
  })

  it('multiple dividers are each between their respective messages', () => {
    const result = layout(`sequenceDiagram
      C->>S: Login
      alt Valid
        S-->>C: 200
      else Invalid
        S-->>C: 401
      else Locked
        S-->>C: 403
      end`)

    const block = result.blocks[0]!
    expect(block.dividers).toHaveLength(2)

    // First divider between msg[1] (200) and msg[2] (401)
    expect(block.dividers[0]!.y).toBeGreaterThan(result.messages[1]!.y)
    expect(block.dividers[0]!.y).toBeLessThan(result.messages[2]!.y)

    // Second divider between msg[2] (401) and msg[3] (403)
    expect(block.dividers[1]!.y).toBeGreaterThan(result.messages[2]!.y)
    expect(block.dividers[1]!.y).toBeLessThan(result.messages[3]!.y)
  })

  it('block height encompasses all its messages', () => {
    const result = layout(`sequenceDiagram
      A->>B: Before
      alt Yes
        B->>A: Response 1
      else No
        B->>A: Response 2
      end`)

    const block = result.blocks[0]!
    const firstMsgY = result.messages[1]!.y
    const lastMsgY = result.messages[2]!.y

    // Block top is above first message
    expect(block.y).toBeLessThan(firstMsgY)
    // Block bottom is below last message
    expect(block.y + block.height).toBeGreaterThan(lastMsgY)
  })
})

describe('sequence layout – diagram dimensions', () => {
  it('diagram height increases with block extra space', () => {
    // Diagram without blocks
    const plain = layout(`sequenceDiagram
      A->>B: One
      B->>A: Two
      A->>B: Three`)

    // Diagram with same messages but wrapped in a loop block
    const withBlock = layout(`sequenceDiagram
      A->>B: One
      loop Repeat
        B->>A: Two
      end
      A->>B: Three`)

    // The block version should be taller due to header extra space
    expect(withBlock.height).toBeGreaterThan(plain.height)
  })

  it('diagram with multiple dividers is taller than one with none', () => {
    const noDividers = layout(`sequenceDiagram
      A->>B: M1
      B->>A: M2
      A->>B: M3
      B->>A: M4`)

    const withDividers = layout(`sequenceDiagram
      A->>B: M1
      alt Case1
        B->>A: M2
      else Case2
        A->>B: M3
      else Case3
        B->>A: M4
      end`)

    expect(withDividers.height).toBeGreaterThan(noDividers.height)
  })
})

// ============================================================================
// Clearance tests — verify that block headers, divider labels, and message
// labels don't overlap at the rendered pixel level.
//
// The renderer draws:
//   - Block header tab:  top at block.y, bottom at block.y + 18
//   - Header label text: at block.y + 9 (dominant-baseline central)
//   - Divider line:      at divider.y
//   - Divider label:     baseline at divider.y + 14
//   - Message arrow:     at msg.y
//   - Message label:     at msg.y - 10 (above the arrow)
// ============================================================================

describe('sequence layout – render clearance', () => {
  it('keeps adjacent official alt/opt fragments disjoint under role-driven group padding', () => {
    const source = `sequenceDiagram
      Alice->>Bob: Hello Bob, how are you?
      alt is sick
        Bob->>Alice: Not so good :(
      else is well
        Bob->>Alice: Feeling fresh like a daisy
      end
      opt Extra response
        Bob->>Alice: Thanks for asking
      end`

    for (const style of ['accessible-high-contrast', 'status-dashboard', 'publication-figure']) {
      const result = layoutStyled(source, style)
      expect(result.blocks).toHaveLength(2)
      const [alt, opt] = result.blocks
      expect(alt!.y + alt!.height, style).toBeLessThanOrEqual(opt!.y)
      for (const message of result.messages) {
        if (message.isSelf) continue
        const labelWidth = estimateTextWidth(message.label, style === 'accessible-high-contrast' ? 14 : 12, style === 'accessible-high-contrast' ? 700 : 600)
        expect(Math.abs(message.x2 - message.x1), `${style}: ${message.label}`).toBeGreaterThanOrEqual(labelWidth + 16)
      }
    }
  })

  it('paints fragment headers after lifelines so dashed lines cannot occlude their labels', () => {
    const svg = renderMermaidSVG(`sequenceDiagram
      Alice->>Bob: Hello
      alt is sick
        Bob->>Alice: Recover
      end`, { style: 'accessible-high-contrast', embedFontImport: false })
    const lifeline = svg.indexOf('class="lifeline"')
    const overlay = svg.indexOf('class="sequence-block-header-overlay"')
    const message = svg.indexOf('class="message"')

    expect(lifeline).toBeGreaterThan(0)
    expect(overlay).toBeGreaterThan(lifeline)
    expect(message).toBeGreaterThan(overlay)
  })

  // Official sequenceDiagram.md#29's lifelines run under "critical [Establish
  // a connection to the DB]". The title is struck unless an opaque surface
  // painted above the lifelines covers it (the default look's header tab) or
  // no lifeline runs through it: a sketch look draws the tab open (hand-drawn)
  // or hatched (excalidraw), and a style may give it a fill that does not
  // hide (transparent), so lifelines stop at the title in every such look.
  for (const [name, style] of [['default', undefined], ['hand-drawn', 'hand-drawn'], ['excalidraw', 'excalidraw'], ['transparent tab', { roles: { group: { headerFillColor: 'transparent' } } }]] as const) it(`keeps lifelines out of a fragment title (${name} look)`, () => {
    const source = officialDiagrams().find(d => d.id === 'official/sequence:sequenceDiagram.md#29')!.source
    const svg = renderMermaidSVG(source, { ...(style ? { style } : {}), embedFontImport: false })
    const overlayAt = svg.indexOf('class="sequence-block-header-overlay"')
    const overlay = svg.slice(overlayAt, svg.indexOf('</g>', overlayAt))
    expect(overlayAt).toBeGreaterThan(svg.lastIndexOf('class="lifeline"'))
    const attr = (element: string, name: string) => new RegExp(` ${name}="([^"]+)"`).exec(element)?.[1]
    const num = (element: string, name: string) => Number(attr(element, name))
    const title = /<text [^>]*>/.exec(overlay)!
    const fontSize = num(title[0], 'font-size')
    const baseline = num(title[0], 'y') + Number(attr(title[0], 'dy') ?? 0)
    const glyphs = { x0: num(title[0], 'x'), x1: num(title[0], 'x') + num(title[0], 'textLength'), y0: baseline - 0.75 * fontSize, y1: baseline + 0.25 * fontSize }
    const covered = [...overlay.slice(0, title.index).matchAll(/<rect [^>]*>/g)].map(match => match[0]).some(rect =>
      !/^(none|transparent)$/.test(attr(rect, 'fill') ?? 'none') && Number(attr(rect, 'fill-opacity') ?? 1) === 1 &&
      num(rect, 'x') <= glyphs.x0 && num(rect, 'y') <= glyphs.y0 && num(rect, 'x') + num(rect, 'width') >= glyphs.x1 && num(rect, 'y') + num(rect, 'height') >= glyphs.y1)
    const strikes = [...svg.matchAll(/<line [^>]*data-relationship="lifeline"[^>]*>/g)].map(match => match[0]).filter(line =>
      num(line, 'x1') > glyphs.x0 && num(line, 'x1') < glyphs.x1 && Math.min(num(line, 'y1'), num(line, 'y2')) < glyphs.y1 && Math.max(num(line, 'y1'), num(line, 'y2')) > glyphs.y0)
    expect(covered || strikes.length === 0).toBe(true)
    // Both lifelines run under this title's tab, and stop at it.
    expect(strikes.length).toBe(0)
    const lifelines = [...svg.matchAll(/<line [^>]*data-relationship="lifeline"[^>]*>/g)].map(match => match[0])
    expect(new Set(lifelines.filter(line => num(line, 'x1') > glyphs.x0 && num(line, 'x1') < glyphs.x1).map(line => num(line, 'x1'))).size).toBe(2)
  })

  it('block header tab bottom is above the first message label', () => {
    // The header tab has height 18, drawn starting at block.y.
    // The message label is at msg.y - 6.
    // We need: block.y + 18 < firstMsg.y - 6
    const result = layout(`sequenceDiagram
      A->>B: Before
      loop Repeat
        A->>B: Inside
      end`)

    const block = result.blocks[0]!
    const firstMsg = result.messages[1]!
    const tabBottom = block.y + 18
    const msgLabel = firstMsg.y - 6

    expect(tabBottom).toBeLessThan(msgLabel)
    // Verify at least 10px of clearance
    expect(msgLabel - tabBottom).toBeGreaterThanOrEqual(10)
  })

  it('block header tab does not overlap the previous message arrow', () => {
    // The previous message arrow is at prevMsg.y.
    // The block header tab starts at block.y.
    // We need: prevMsg.y < block.y (header starts below previous arrow)
    const result = layout(`sequenceDiagram
      A->>B: Previous
      alt Valid
        B->>A: Response
      end`)

    const prevMsg = result.messages[0]!
    const block = result.blocks[0]!

    expect(prevMsg.y).toBeLessThan(block.y)
    // Verify at least 20px clearance between previous arrow and block top
    expect(block.y - prevMsg.y).toBeGreaterThanOrEqual(20)
  })

  it('divider label does not overlap the message label below it', () => {
    // Divider label baseline at divider.y + 14 (approx bottom of text).
    // Message label at msg.y - 6.
    // We need: divider.y + 14 < msg.y - 6
    const result = layout(`sequenceDiagram
      A->>B: Login
      alt Success
        B->>A: 200
      else Failure
        B->>A: 500
      end`)

    const block = result.blocks[0]!
    const divider = block.dividers[0]!
    const msg2 = result.messages[2]! // 500 (after divider)

    const divLabelBottom = divider.y + 14
    const msgLabel = msg2.y - 6

    expect(divLabelBottom).toBeLessThan(msgLabel)
  })

  it('divider line does not overlap the previous message arrow', () => {
    // The previous message arrow is at prevMsg.y.
    // The divider line is at divider.y.
    // We need: prevMsg.y < divider.y
    const result = layout(`sequenceDiagram
      A->>B: Login
      alt Success
        B->>A: 200 OK
      else Failure
        B->>A: 500 Error
      end`)

    const block = result.blocks[0]!
    const divider = block.dividers[0]!
    const prevMsg = result.messages[1]! // 200 OK (before divider)

    expect(prevMsg.y).toBeLessThan(divider.y)
    // Verify at least 10px clearance
    expect(divider.y - prevMsg.y).toBeGreaterThanOrEqual(10)
  })

  it('alt block with 3 else: no overlap at any boundary', () => {
    const result = layout(`sequenceDiagram
      C->>S: Login
      alt Valid
        S-->>C: 200
      else Invalid
        S-->>C: 401
      else Locked
        S-->>C: 403
      end`)

    const block = result.blocks[0]!

    // Header tab bottom vs first message label
    const tabBottom = block.y + 18
    const firstMsgLabel = result.messages[1]!.y - 6
    expect(tabBottom).toBeLessThan(firstMsgLabel)

    // Each divider label vs its message label
    for (let d = 0; d < block.dividers.length; d++) {
      const divider = block.dividers[d]!
      // The message after this divider is at index (d + 2):
      // msg[0]=Login, msg[1]=200 (start), msg[2]=401 (div0), msg[3]=403 (div1)
      const msgAfter = result.messages[d + 2]!
      const divLabelBottom = divider.y + 14
      const msgLabelTop = msgAfter.y - 6
      expect(divLabelBottom).toBeLessThan(msgLabelTop)
    }

    // Each divider line is below the previous message arrow
    expect(block.dividers[0]!.y).toBeGreaterThan(result.messages[1]!.y)
    expect(block.dividers[1]!.y).toBeGreaterThan(result.messages[2]!.y)
  })

  it('long divider labels get extra offset to avoid overlapping message labels', () => {
    // "Account locked" is long enough that "[Account locked]" (left-aligned at
    // the block edge) overlaps horizontally with "403 Forbidden" (centered
    // between actors). The layout should detect this and use a larger vertical
    // offset so the two text elements don't collide.
    const result = layout(`sequenceDiagram
      participant C as Client
      participant S as Server
      C->>S: Login
      alt Valid credentials
        S-->>C: 200 OK
      else Account locked
        S-->>C: 403 Forbidden
      end`)

    const block = result.blocks[0]!
    expect(block.dividers).toHaveLength(1)

    const divider = block.dividers[0]!
    const msgAfter = result.messages[2]! // "403 Forbidden"

    // With the overlap-aware offset (36 instead of default 28), the divider
    // label baseline (divider.y + 14) should be further from the message
    // label baseline (msg.y - 6), giving at least 14px baseline clearance.
    const divLabelBaseline = divider.y + 14
    const msgLabelBaseline = msgAfter.y - 6
    const baselineClearance = msgLabelBaseline - divLabelBaseline

    expect(baselineClearance).toBeGreaterThanOrEqual(14)
  })

})

// ============================================================================
// Bounding-box tests — verify that notes positioned outside the actor columns
// are fully contained within the diagram viewport after the post-processing
// shift-and-expand step (layout.ts step 6).
//
// The layout engine positions actors first, then notes may extend left of the
// first actor ("left of") or right of the last actor ("right of"). The
// bounding-box post-processing shifts all elements right if needed and expands
// the diagram width so every element has at least SEQ.padding (30px) margin.
// ============================================================================

describe('sequence layout – note bounding box', () => {
  it('note "right of" last actor is within diagram width', () => {
    const result = layout(`sequenceDiagram
      A->>B: Hello
      Note right of B: Right-side note
      B-->>A: Hi`)

    expect(result.notes).toHaveLength(1)
    // Every note must fit within the diagram width with padding margin
    for (const note of result.notes) {
      expect(note.x).toBeGreaterThanOrEqual(0)
      expect(note.x + note.width).toBeLessThanOrEqual(result.width)
    }
  })

  it('note "left of" first actor is within diagram width', () => {
    const result = layout(`sequenceDiagram
      A->>B: Hello
      Note left of A: Left-side note
      B-->>A: Hi`)

    expect(result.notes).toHaveLength(1)
    // The shifted note must remain on canvas.
    for (const note of result.notes) {
      expect(note.x).toBeGreaterThanOrEqual(0)
      expect(note.x + note.width).toBeLessThanOrEqual(result.width)
    }
  })

  it('both left and right notes are within diagram width', () => {
    const result = layout(`sequenceDiagram
      A->>B: Hello
      Note left of A: Left note
      Note right of B: Right note
      B-->>A: Hi`)

    expect(result.notes).toHaveLength(2)
    for (const note of result.notes) {
      expect(note.x).toBeGreaterThanOrEqual(0)
      expect(note.x + note.width).toBeLessThanOrEqual(result.width)
    }
  })

  it('note "over" actor stays centered and within bounds', () => {
    const result = layout(`sequenceDiagram
      A->>B: Hello
      Note over A: Centered note
      B-->>A: Hi`)

    expect(result.notes).toHaveLength(1)
    const actor = result.actors.find(actor => actor.id === 'A')!
    expect(result.notes[0]!.x + result.notes[0]!.width / 2).toBeCloseTo(actor.x, 6)
    for (const note of result.notes) {
      expect(note.x).toBeGreaterThanOrEqual(0)
      expect(note.x + note.width).toBeLessThanOrEqual(result.width)
    }
  })

  it.each(['A,B', 'C,A'])('shared notes over %s span their lifelines and fit their label inside nested fragments', (endpoints) => {
    const result = layout(`sequenceDiagram
      participant A
      participant B
      participant C
      loop Review
        opt Annotate
          Note over ${endpoints}: OK
          Note over ${endpoints}: This shared note has enough text to extend well beyond the first and last participant.
        end
      end`)
    const xs = endpoints.split(',').map(id => result.lifelines.find(line => line.actorId === id)!.x)
    const [short, long] = result.notes

    for (const note of result.notes) {
      expect(note.x).toBeLessThanOrEqual(Math.min(...xs))
      expect(note.x + note.width).toBeGreaterThanOrEqual(Math.max(...xs))
      expect(note.x + note.width / 2).toBeCloseTo((xs[0]! + xs[1]!) / 2)
      expect(note.width).toBeGreaterThan(note.block!.width)
      for (const frame of result.blocks) {
        expect(frame.x).toBeLessThanOrEqual(note.x)
        expect(frame.x + frame.width).toBeGreaterThanOrEqual(note.x + note.width)
      }
    }
    expect(long!.width).toBeGreaterThan(short!.width)
    expect(long!.x).toBeGreaterThanOrEqual(0)
    expect(long!.x + long!.width).toBeLessThanOrEqual(result.width)
  })

  it('shift preserves relative positions of all elements', () => {
    // A "left of" note on the first actor triggers a right-shift.
    // Verify that after the shift, messages still connect the correct actors
    // (i.e. message x1/x2 match actor x positions).
    const result = layout(`sequenceDiagram
      A->>B: Hello
      Note left of A: This shifts everything
      B-->>A: Reply`)

    // Build actor lookup
    const actorX = new Map<string, number>()
    for (const a of result.actors) actorX.set(a.id, a.x)

    // Each message's x1/x2 should match its from/to actor center X
    for (const msg of result.messages) {
      expect(msg.x1).toBe(actorX.get(msg.from)!)
      expect(msg.x2).toBe(actorX.get(msg.to)!)
    }

    // Lifelines should align with their actors
    for (const ll of result.lifelines) {
      expect(ll.x).toBe(actorX.get(ll.actorId)!)
    }
  })

  it('diagram width expands for right-side notes beyond actors', () => {
    // Compare diagram with and without a right-side note
    const withoutNote = layout(`sequenceDiagram
      A->>B: Hello
      B-->>A: Hi`)

    const withNote = layout(`sequenceDiagram
      A->>B: Hello
      Note right of B: Extra wide note text here
      B-->>A: Hi`)

    // The diagram with the right-side note should be wider
    expect(withNote.width).toBeGreaterThan(withoutNote.width)
  })

  it('left-side note shifts actors right, expanding diagram width', () => {
    const withoutNote = layout(`sequenceDiagram
      A->>B: Hello
      B-->>A: Hi`)

    const withNote = layout(`sequenceDiagram
      A->>B: Hello
      Note left of A: Left note
      B-->>A: Hi`)

    // Actors should have shifted right in the note version
    expect(withNote.actors[0]!.x).toBeGreaterThan(withoutNote.actors[0]!.x)

    // The left note's left edge should be at or near padding
    const leftNote = withNote.notes[0]!
    expect(leftNote.x).toBeGreaterThanOrEqual(0)
  })
})

// ============================================================================
// Note positioning tests — verify that notes after self-messages clear the
// loop, consecutive notes stack vertically, and notes push subsequent
// messages down so nothing overlaps.
// ============================================================================

describe('sequence layout – note positioning', () => {
  it('note after a self-message is positioned below the loop', () => {
    const result = layout(`sequenceDiagram
      A->>A: Process
      Note over A: Done`)

    const msg = result.messages[0]!
    const note = result.notes[0]!

    // Self-message loop bottom is at msg.y + selfMessageHeight (30).
    // Note must start below that.
    expect(note.y).toBeGreaterThan(msg.y + 30)
  })

  it('note after a normal message has clearance from the arrow', () => {
    const result = layout(`sequenceDiagram
      A->>B: Hello
      Note over A: Noted`)

    const msg = result.messages[0]!
    const note = result.notes[0]!

    // Note should be below the message arrow
    expect(note.y).toBeGreaterThan(msg.y)
  })

  it('consecutive notes after the same message are stacked vertically', () => {
    const result = layout(`sequenceDiagram
      A->>B: Hello
      Note over A: First
      Note over A: Second
      Note over A: Third`)

    expect(result.notes).toHaveLength(3)

    // Each note starts at or below the previous note's bottom edge
    for (let i = 1; i < result.notes.length; i++) {
      const prev = result.notes[i - 1]!
      const curr = result.notes[i]!
      expect(curr.y).toBeGreaterThanOrEqual(prev.y + prev.height)
    }
  })

  it('consecutive notes after a self-message clear the loop and each other', () => {
    const result = layout(`sequenceDiagram
      A->>A: Process
      Note over A: Step 1
      Note over A: Step 2`)

    const msg = result.messages[0]!
    const note1 = result.notes[0]!
    const note2 = result.notes[1]!

    // First note below loop
    expect(note1.y).toBeGreaterThan(msg.y + 30)
    // Second note below first
    expect(note2.y).toBeGreaterThanOrEqual(note1.y + note1.height)
  })

  it('messages after notes are pushed down to avoid overlap', () => {
    // Multiple notes overflow the default self-message vertical space (70px),
    // forcing the next message to shift down.
    const withNotes = layout(`sequenceDiagram
      A->>A: Self
      Note over A: Note 1
      Note over A: Note 2
      Note over A: Note 3
      A->>B: Next`)

    const withoutNotes = layout(`sequenceDiagram
      A->>A: Self
      A->>B: Next`)

    // Gap between messages should be larger when multiple notes are present
    const gapWith = withNotes.messages[1]!.y - withNotes.messages[0]!.y
    const gapWithout = withoutNotes.messages[1]!.y - withoutNotes.messages[0]!.y

    expect(gapWith).toBeGreaterThan(gapWithout)

    // Every note's bottom edge must be above the next message's label
    const lastNote = withNotes.notes[withNotes.notes.length - 1]!
    const nextMsg = withNotes.messages[1]!
    expect(lastNote.y + lastNote.height).toBeLessThan(nextMsg.y - 10) // -10 is label offset
  })

  it('notes inside alt blocks with self-messages have no overlap', () => {
    const result = layout(`sequenceDiagram
      participant A
      participant B
      alt Case 1
        A->>A: handle()
        Note over A: Handled
      else Case 2
        B->>B: process()
        Note over B: Processed
      end`)

    // Each note must be below its self-message's loop
    for (let i = 0; i < result.notes.length; i++) {
      const note = result.notes[i]!
      const refMsg = result.messages[i]!
      expect(note.y).toBeGreaterThan(refMsg.y + 30)
    }
  })

  it('diagram height increases to accommodate notes', () => {
    const withNotes = layout(`sequenceDiagram
      A->>A: Process
      Note over A: Note 1
      Note over A: Note 2
      A->>B: Done`)

    const withoutNotes = layout(`sequenceDiagram
      A->>A: Process
      A->>B: Done`)

    expect(withNotes.height).toBeGreaterThan(withoutNotes.height)
  })

  it('all notes remain within diagram bounds', () => {
    const result = layout(`sequenceDiagram
      A->>A: Self message
      Note over A: Note 1
      Note right of A: Right note
      Note left of A: Left note`)

    for (const note of result.notes) {
      expect(note.x).toBeGreaterThanOrEqual(0)
      expect(note.x + note.width).toBeLessThanOrEqual(result.width)
      expect(note.y).toBeGreaterThanOrEqual(0)
      expect(note.y + note.height).toBeLessThanOrEqual(result.height)
    }
  })
})

// upstream: mermaid-js/mermaid#1765 — control multiple/overlapping activations
describe('sequence layout – activation/note/block properties', () => {
  it('generated activation, note, and block cases keep chrome clear of structural boxes', () => {
    fc.assert(
      fc.property(
        fc.record({
          actorCount: fc.integer({ min: 2, max: 4 }),
          messageCount: fc.integer({ min: 3, max: 8 }),
          noteMask: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
          notePicks: fc.array(fc.nat(2), { minLength: 8, maxLength: 8 }),
          selfMask: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
        }),
        input => {
          const result = layout(generatedSequenceSource(input))
          const actorBoxes = result.actors.map(actorRect)
          const noteBoxes = result.notes.map(n => ({ x: n.x, y: n.y, width: n.width, height: n.height }))

          for (let i = 1; i < result.messages.length; i++) {
            expect(result.messages[i]!.y).toBeGreaterThan(result.messages[i - 1]!.y)
          }

          for (const note of noteBoxes) {
            expectFiniteRect(note)
            expect(note.x).toBeGreaterThanOrEqual(0)
            expect(note.y).toBeGreaterThanOrEqual(0)
            expect(note.x + note.width).toBeLessThanOrEqual(result.width)
            expect(note.y + note.height).toBeLessThanOrEqual(result.height)
            for (const actor of actorBoxes) expect(overlaps(note, actor)).toBe(false)
          }
          for (let i = 0; i < noteBoxes.length; i++) {
            for (let j = i + 1; j < noteBoxes.length; j++) {
              expect(overlaps(noteBoxes[i]!, noteBoxes[j]!)).toBe(false)
            }
          }

          for (const activation of result.activations) {
            const rect = { x: activation.x, y: activation.topY, width: activation.width, height: activation.bottomY - activation.topY }
            expectFiniteRect(rect)
            expect(activation.bottomY).toBeGreaterThanOrEqual(activation.topY)
            expect(activation.topY).toBeGreaterThanOrEqual(Math.min(...result.lifelines.map(l => l.topY)))
            expect(activation.bottomY).toBeLessThanOrEqual(result.height)
            for (const actor of actorBoxes) expect(overlaps(rect, actor)).toBe(false)
          }

          for (const block of result.blocks) {
            const rect = { x: block.x, y: block.y, width: block.width, height: block.height }
            expectFiniteRect(rect)
            for (const actor of actorBoxes) expect(overlaps(rect, actor)).toBe(false)
            for (const divider of block.dividers) {
              expect(divider.y).toBeGreaterThan(block.y)
              expect(divider.y).toBeLessThan(block.y + block.height)
              const previous = result.messages.filter(m => m.y < divider.y).at(-1)
              const next = result.messages.find(m => m.y > divider.y)
              expect(previous).toBeDefined()
              expect(next).toBeDefined()
              expect(previous!.y).toBeLessThan(divider.y)
              expect(next!.y).toBeGreaterThan(divider.y)
            }
          }
        },
      ),
      fcParameters({ numRuns: 60 }),
    )
  })
})

describe('sequence layout – complete painted bounds (#385)', () => {
  const noteBoundaryCases = [
    {
      name: 'a created actor in an anchored fragment after an outside note',
      source: 'sequenceDiagram\nparticipant A\nNote over A: before\nloop Outer\ncreate actor C as New\nA->>C: spawn\nloop Empty\nend\nend\nNote over A: after',
      owned: [],
      after: [['Outer', 'after']],
      before: [['Outer', 'before']],
      siblings: [],
      createdActor: { owner: 'Outer', id: 'C' },
    },
    {
      name: 'a self-message section after an outside note',
      source: 'sequenceDiagram\nparticipant A\nNote over A: before\nalt Next\nA->>A: self\nelse EmptySection\nend\nNote over A: after',
      owned: [],
      after: [['Next', 'after']],
      before: [['Next', 'before']],
      siblings: [],
    },
    {
      name: 'a self-message section after an empty sibling frame',
      source: 'sequenceDiagram\nparticipant A\nloop Empty\nend\nalt Next\nA->>A: self\nelse EmptySection\nend\nNote over A: after',
      owned: [],
      after: [['Next', 'after']],
      before: [],
      siblings: [['Empty', 'Next']],
    },
    {
      name: 'a note-only background below actor headers',
      source: 'sequenceDiagram\nparticipant A\nrect rgba(0,0,0,0.1)\nNote over A: inside\nend\nNote over A: outside',
      owned: [['', 'inside']],
      after: [['', 'outside']],
      before: [],
      siblings: [],
      clearActorHeaders: true,
    },
    {
      name: 'an empty fragment between notes',
      source: 'sequenceDiagram\nparticipant A\nNote over A: before\nloop Empty\nend\nNote over A: after',
      owned: [],
      after: [['Empty', 'after']],
      before: [['Empty', 'before']],
      siblings: [],
    },
    {
      name: 'nested empty fragments between notes and messages',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nA->>B: first\nNote over A: before\nloop Outer\nloop Inner\nend\nend\nNote over A: after\nB->>A: last',
      owned: [],
      after: [['Outer', 'after']],
      before: [['Outer', 'before']],
      siblings: [],
    },
    {
      name: 'the exact inside/outside-note reproduction',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nloop inside\nA->>B: hi\nNote over B: inside note\nend\nNote over B: outside note\nA->>B: done',
      owned: [['inside', 'inside note']],
      after: [['inside', 'outside note']],
      before: [],
      siblings: [],
    },
    {
      name: 'notes between nested closures',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nloop Outer\nloop Inner\nA->>B: hi\nNote over B: inner owned\nend\nNote over B: outer owned\nend\nNote over B: outside both\nA->>B: done',
      owned: [['Inner', 'inner owned'], ['Outer', 'inner owned'], ['Outer', 'outer owned']],
      after: [['Inner', 'outer owned'], ['Outer', 'outside both']],
      before: [],
      siblings: [],
    },
    {
      name: 'a sibling fragment entered through a leading note',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nloop First\nA->>B: hi\nNote over B: inside first\nend\nNote over B: between\nopt Second\nNote over B: leading second\nA->>B: next\nend\nNote over B: outside second',
      owned: [['First', 'inside first'], ['Second', 'leading second']],
      after: [['First', 'between'], ['Second', 'outside second']],
      before: [['Second', 'between']],
      siblings: [['First', 'Second']],
    },
    {
      name: 'a note-only fragment with no messages',
      source: 'sequenceDiagram\nparticipant A\nloop L\nNote over A: inside\nend\nNote over A: outside',
      owned: [['L', 'inside']],
      after: [['L', 'outside']],
      before: [],
      siblings: [],
    },
    {
      name: 'a note-only fragment between messages',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nA->>B: before\nloop L\nNote over A: inside\nend\nNote over A: outside\nB->>A: after',
      owned: [['L', 'inside']],
      after: [['L', 'outside']],
      before: [],
      siblings: [],
    },
    {
      name: 'a created multiline icon followed by an outside note',
      source: 'sequenceDiagram\nparticipant A\nloop Spawn\ncreate actor C as Support<br/>Engineer<br/>On call\nA->>C: spawn\nNote over A: owned created note\nend\nNote over C: outside created note\nC->>A: ready',
      owned: [['Spawn', 'owned created note']],
      after: [['Spawn', 'outside created note']],
      before: [],
      siblings: [],
    },
  ] as const

  for (const fixture of noteBoundaryCases) {
    for (const paddingY of [8, 24]) {
      it(`keeps lexical note boundaries in emitted SVG: ${fixture.name}, group padding ${paddingY}`, () => {
        const paddingX = paddingY === 8 ? 10 : 18
        const svg = renderMermaidSVG(fixture.source, {
          embedFontImport: false,
          ...(paddingY === 8 ? {} : { style: { roles: { group: { paddingX, paddingY } } } }),
        })
        const frames = new Map<string, Rect>()
        const notes = new Map<string, Rect>()
        // Read the actual painted rectangles at the public renderer boundary;
        // no production bounds or fragment-sizing helper supplies expectations.
        for (const group of svg.matchAll(/<g\b([^>]*\bclass="(?:block|note)"[^>]*)>([\s\S]*?)<\/g>/g)) {
          const attributes = group[1]!
          const body = group[2]!
          const rect = paintedBox(body)!
          expect(rect).toBeDefined()
          expectFiniteRect(rect)
          if (/\bclass="block"/.test(attributes)) {
            frames.set(attributes.match(/\bdata-label="([^"]*)"/)?.[1] ?? '', rect)
          } else {
            const text = body.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
            notes.set(text, rect)
          }
        }
        const frame = (name: string) => {
          expect(frames.has(name), `missing fragment ${name}`).toBe(true)
          return frames.get(name)!
        }
        const note = (name: string) => {
          expect(notes.has(name), `missing note ${name}`).toBe(true)
          return notes.get(name)!
        }
        for (const [owner, text] of fixture.owned) {
          const f = frame(owner)
          const n = note(text)
          expect(n.x, `${text}: left padding`).toBeGreaterThanOrEqual(f.x + paddingX - 1e-6)
          expect(n.x + n.width, `${text}: right padding`).toBeLessThanOrEqual(f.x + f.width - paddingX + 1e-6)
          expect(n.y, `${text}: top padding`).toBeGreaterThanOrEqual(f.y + paddingY - 1e-6)
          expect(n.y + n.height, `${text}: bottom padding`).toBeLessThanOrEqual(f.y + f.height - paddingY + 1e-6)
        }
        for (const [owner, text] of fixture.after) {
          const f = frame(owner)
          expect(note(text).y, `${text}: below closed ${owner}`).toBeGreaterThanOrEqual(f.y + f.height - 1e-6)
        }
        for (const [owner, text] of fixture.before) {
          const n = note(text)
          expect(frame(owner).y, `${owner}: below preceding ${text}`).toBeGreaterThanOrEqual(n.y + n.height - 1e-6)
        }
        for (const [first, second] of fixture.siblings) {
          const f = frame(first)
          expect(frame(second).y, `${second}: below sibling ${first}`).toBeGreaterThanOrEqual(f.y + f.height - 1e-6)
        }
        if ('clearActorHeaders' in fixture) {
          const actorRectangles = [...svg.matchAll(/<g\b[^>]*\bclass="actor"[^>]*>\s*<rect\b([^>]*)>/g)]
          expect(actorRectangles).toHaveLength(1)
          const attributes = actorRectangles[0]![1]!
          const actorBottom = Number(attributes.match(/\by="([^"]+)"/)![1]) + Number(attributes.match(/\bheight="([^"]+)"/)![1])
          expect(frame('').y).toBeGreaterThanOrEqual(actorBottom)
        }
        if ('createdActor' in fixture) {
          const { owner, id } = fixture.createdActor
          const actor = svg.match(new RegExp(`<g class="actor" data-id="${id}"[\\s\\S]*?<\\/text>\\s*<\\/g>`))?.[0]
          expect(actor).toBeDefined()
          const transform = actor!.match(/transform="translate\(([-0-9.]+),([-0-9.]+)\) scale\(([-0-9.]+)\)"/)
          const label = actor!.match(/<text\b([^>]*)>([\s\S]*?)<\/text>/)
          expect(transform).toBeDefined()
          expect(label).toBeDefined()
          const attribute = (name: string) => Number(label![1]!.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1])
          const labelBottom = attribute('y') + attribute('dy') + attribute('font-size') * 0.3
          const glyphTop = Number(transform![2])
          const glyphBottom = glyphTop + 24 * Number(transform![3])
          expect(glyphTop).toBeGreaterThanOrEqual(frame(owner).y + paddingY - 1e-6)
          expect(Math.max(glyphBottom, labelBottom)).toBeLessThanOrEqual(frame(owner).y + frame(owner).height - paddingY + 1e-6)
        }
      })
    }
  }

  it('keeps an empty nested frame below actor headers and above its following message in emitted SVG', () => {
    const svg = renderMermaidSVG('sequenceDiagram\nparticipant A\nparticipant B\nloop Outer\nloop Inner\nend\nA->>B: work\nend', { embedFontImport: false })
    const numeric = (attributes: string, name: string) => Number(attributes.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1])
    const frames = new Map<string, Rect>()
    let actorBottom = 0
    for (const group of svg.matchAll(/<g\b([^>]*\bclass="(?:block|actor)"[^>]*)>([\s\S]*?)<\/g>/g)) {
      const rectangle = group[2]!.match(/<rect\b([^>]*)>/)?.[1]
      expect(rectangle).toBeDefined()
      const rect = { x: numeric(rectangle!, 'x'), y: numeric(rectangle!, 'y'), width: numeric(rectangle!, 'width'), height: numeric(rectangle!, 'height') }
      expectFiniteRect(rect)
      if (/\bclass="block"/.test(group[1]!)) frames.set(group[1]!.match(/\bdata-label="([^"]*)"/)![1]!, rect)
      else actorBottom = Math.max(actorBottom, rect.y + rect.height)
    }
    const outer = frames.get('Outer')!
    const inner = frames.get('Inner')!
    expect(outer).toBeDefined()
    expect(inner).toBeDefined()
    expect(outer.y).toBeGreaterThanOrEqual(actorBottom)
    expect(inner.y).toBeGreaterThan(outer.y)
    const messageAttributes = svg.match(/<line\b([^>]*\bdata-from="A"[^>]*\bdata-to="B"[^>]*)>/)?.[1]
    expect(messageAttributes).toBeDefined()
    expect(numeric(messageAttributes!, 'y1')).toBeGreaterThanOrEqual(inner.y + inner.height)
  })

  for (const [type, separator] of [['alt', 'else'], ['par', 'and'], ['critical', 'option']] as const) {
    for (const firstSection of ['message', 'note and message', 'note only'] as const) {
      it(`orders a final note-only ${separator} section after preceding ${firstSection} content in emitted SVG`, () => {
        const source = `sequenceDiagram\nparticipant A\nparticipant B\n${type} First\n${firstSection !== 'message' ? 'Note over A: intro\n' : ''}${firstSection !== 'note only' ? 'A->>B: work\n' : ''}${separator} Second\nNote over A: second branch\nend\nNote over B: outside`
        const svg = renderMermaidSVG(source, { embedFontImport: false })
        const numeric = (attributes: string, name: string) => Number(attributes.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1])
        const blockBody = svg.match(/<g\b[^>]*\bclass="block"[^>]*>([\s\S]*?)<\/g>/)?.[1]
        expect(blockBody).toBeDefined()
        const frameAttributes = blockBody!.match(/<rect\b([^>]*)>/)?.[1]
        const dividerAttributes = blockBody!.match(/<line\b([^>]*)>/)?.[1]
        const messageAttributes = svg.match(/<line\b([^>]*\bdata-from="A"[^>]*\bdata-to="B"[^>]*)>/)?.[1]
        expect(frameAttributes).toBeDefined()
        expect(dividerAttributes).toBeDefined()
        const dividerY = numeric(dividerAttributes!, 'y1')
        expect(Number.isFinite(dividerY)).toBe(true)
        if (firstSection !== 'note only') {
          expect(messageAttributes).toBeDefined()
          expect(dividerY).toBeGreaterThan(numeric(messageAttributes!, 'y1'))
        }
        const notes = new Map<string, { top: number; bottom: number }>()
        for (const group of svg.matchAll(/<g\b[^>]*\bclass="note"[^>]*>([\s\S]*?)<\/g>/g)) {
          const box = paintedBox(group[1]!)
          expect(box).toBeDefined()
          const text = group[1]!.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
          notes.set(text, { top: box!.y, bottom: box!.y + box!.height })
        }
        const sectionLabel = [...svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)].find(match => match[2]!.replace(/<[^>]+>/g, '').includes('Second'))
        expect(sectionLabel).toBeDefined()
        const labelY = numeric(sectionLabel![1]!, 'y')
        const labelSize = numeric(sectionLabel![1]!, 'font-size')
        expect(labelY).toBeGreaterThan(dividerY)
        expect(notes.get('second branch')!.top).toBeGreaterThanOrEqual(labelY + labelSize / 2)
        if (firstSection !== 'message') expect(dividerY).toBeGreaterThanOrEqual(notes.get('intro')!.bottom)
        expect(notes.get('outside')!.top).toBeGreaterThanOrEqual(numeric(frameAttributes!, 'y') + numeric(frameAttributes!, 'height'))
      })
    }
  }

  for (const edgeFontSize of [undefined, 22]) {
    it(`keeps all five-line message text below the painted fragment header, edge font ${edgeFontSize ?? 'default'}`, () => {
      const source = 'sequenceDiagram\nparticipant A\nparticipant B\nloop L\nA->>B: one<br/>two<br/>three<br/>four<br/>five\nend'
      const svg = renderMermaidSVG(source, {
        embedFontImport: false,
        ...(edgeFontSize ? { style: { roles: { edge: { fontSize: edgeFontSize }, group: { fontSize: 18, paddingY: 20 } } } } : {}),
      })
      const numeric = (attributes: string, name: string) => Number(attributes.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1])
      const headerRectangle = svg.match(/<g\b[^>]*\bclass="sequence-block-header-overlay"[^>]*>\s*<rect\b([^>]*)>/)?.[1]
      expect(headerRectangle).toBeDefined()
      const messageText = [...svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)].find(match => match[2]!.includes('>one</tspan>'))
      expect(messageText).toBeDefined()
      const tspans = [...messageText![2]!.matchAll(/<tspan\b([^>]*)>/g)]
      expect(tspans).toHaveLength(5)
      // Read the real SVG baseline advance; a full font-size ascent is a
      // conservative text envelope independent of the geometry authority.
      const firstLineTop = numeric(messageText![1]!, 'y') + numeric(tspans[0]![1]!, 'dy') - numeric(messageText![1]!, 'font-size')
      expect(firstLineTop).toBeGreaterThanOrEqual(numeric(headerRectangle!, 'y') + numeric(headerRectangle!, 'height') - 1e-6)
    })
  }

  for (const fixture of [
    {
      name: 'an empty first section before a note-only second section',
      source: 'sequenceDiagram\nparticipant A\nalt First\nelse Second\nNote over A: second\nend\nNote over A: after',
      parent: 'First', dividers: ['Second'], order: ['header', 'divider:Second', 'note:second'],
    },
    {
      name: 'three empty sections',
      source: 'sequenceDiagram\nparticipant A\nalt First\nelse Second\nelse Third\nend\nNote over A: after',
      parent: 'First', dividers: ['Second', 'Third'], order: ['header', 'divider:Second', 'divider:Third'],
    },
    {
      name: 'an empty child in a later section',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nalt First\nA->>B: first\nelse Second\nloop Inner\nend\nend\nNote over A: after',
      parent: 'First', dividers: ['Second'], order: ['header', 'message:first', 'divider:Second', 'child:Inner'],
    },
    {
      name: 'empty sibling children in distinct sections at the same message and note cursor',
      source: 'sequenceDiagram\nparticipant A\nalt One\nloop C1\nend\nelse Two\nloop C2\nend\nelse Three\nloop C3\nend\nend\nNote over A: after',
      parent: 'One', dividers: ['Two', 'Three'], order: ['header', 'child:C1', 'divider:Two', 'child:C2', 'divider:Three', 'child:C3'],
    },
    {
      name: 'a nested empty first section inside a later parent section',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nalt O1\nA->>B: first\nelse O2\nalt I1\nelse I2\nNote over A: inner\nend\nend\nNote over B: after',
      parent: 'O1', dividers: ['O2'], order: ['header', 'message:first', 'divider:O2', 'child:I1'],
      nested: { parent: 'I1', divider: 'I2', note: 'inner' },
    },
    {
      name: 'a completed child ending in notes before a later child starting with a self-message',
      source: 'sequenceDiagram\nparticipant A\nparticipant B\nalt Parent\nloop First\nNote over A: first note\nA->>B: work\nNote over A: last\nend\nelse Second\nloop Later\nA->>A: self\nNote over A: last2\nend\nend\nNote over A: after',
      parent: 'Parent', dividers: ['Second'], order: ['header', 'child:First', 'divider:Second', 'child:Later'],
    },
  ]) {
    it(`preserves section order in emitted SVG for ${fixture.name}`, () => {
      const svg = renderMermaidSVG(fixture.source, { embedFontImport: false })
      const numeric = (attributes: string, name: string) => Number(attributes.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1])
      const rectangle = (body: string) => {
        const box = paintedBox(body)
        expect(box).toBeDefined()
        return { top: box!.y, bottom: box!.y + box!.height }
      }
      const text = (body: string) => body.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
      const groups = [...svg.matchAll(/<g\b([^>]*)>([\s\S]*?)<\/g>/g)]
      const parent = groups.find(group => /\bclass="block"/.test(group[1]!) && group[1]!.includes(`data-label="${fixture.parent}"`))
      expect(parent).toBeDefined()
      const frame = rectangle(parent![2]!)
      const elements = new Map<string, { top: number; bottom: number }>()
      for (const group of groups) {
        if (/\bclass="block"/.test(group[1]!)) {
          const label = group[1]!.match(/\bdata-label="([^"]*)"/)?.[1]
          if (label) elements.set(`child:${label}`, rectangle(group[2]!))
        } else if (/\bclass="note"/.test(group[1]!)) elements.set(`note:${text(group[2]!)}`, rectangle(group[2]!))
        else if (/\bclass="sequence-block-header-overlay"/.test(group[1]!) && text(group[2]!).includes(`alt [${fixture.parent}]`)) elements.set('header', rectangle(group[2]!))
      }
      const labels = [...svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)]
      const textEnvelope = (label: RegExpMatchArray) => {
        const size = numeric(label[1]!, 'font-size')
        const baseline = numeric(label[1]!, 'y') + numeric(label[1]!, 'dy')
        return { top: baseline - size, bottom: baseline + size * 0.3 }
      }
      const dividerLines = [...parent![2]!.matchAll(/<line\b([^>]*)>/g)]
      expect(dividerLines).toHaveLength(fixture.dividers.length)
      for (const [index, label] of fixture.dividers.entries()) {
        const paintedLabel = labels.find(match => text(match[2]!) === `[${label}]`)
        expect(paintedLabel).toBeDefined()
        const envelope = textEnvelope(paintedLabel!)
        const dividerY = numeric(dividerLines[index]![1]!, 'y1')
        expect(envelope.top).toBeGreaterThanOrEqual(dividerY - 1e-6)
        elements.set(`divider:${label}`, { top: dividerY, bottom: envelope.bottom })
      }
      const message = labels.find(match => text(match[2]!) === 'first')
      if (message) {
        const shaft = svg.match(/<line\b([^>]*\bdata-from="A"[^>]*\bdata-to="B"[^>]*)>/)!
        const envelope = textEnvelope(message)
        elements.set('message:first', { top: envelope.top, bottom: Math.max(envelope.bottom, numeric(shaft[1]!, 'y1') + 4) })
      }
      let previousBottom = frame.top
      for (const key of fixture.order) {
        expect(elements.has(key), `missing ${key}`).toBe(true)
        const element = elements.get(key)!
        expect(element.top, `${key}: follows preceding section content`).toBeGreaterThanOrEqual(previousBottom - 1e-6)
        expect(element.bottom, `${key}: inside enclosing frame`).toBeLessThanOrEqual(frame.bottom + 1e-6)
        previousBottom = element.bottom
      }
      expect(elements.get('note:after')!.top).toBeGreaterThanOrEqual(frame.bottom)
      if ('nested' in fixture && fixture.nested) {
        const nested = fixture.nested
        const body = groups.find(group => /\bclass="block"/.test(group[1]!) && group[1]!.includes(`data-label="${nested.parent}"`))![2]!
        const header = groups.find(group => /\bclass="sequence-block-header-overlay"/.test(group[1]!) && text(group[2]!).includes(`alt [${nested.parent}]`))![2]!
        const dividerY = numeric(body.match(/<line\b([^>]*)>/)![1]!, 'y1')
        const label = labels.find(match => text(match[2]!) === `[${nested.divider}]`)!
        expect(dividerY).toBeGreaterThanOrEqual(rectangle(header).bottom)
        expect(elements.get(`note:${nested.note}`)!.top).toBeGreaterThanOrEqual(textEnvelope(label).bottom)
      }
    })
  }

  it('resolves the exact #385 opening reproduction without self-message overlap, header tab overflow, or return-arrow clipping', () => {
    const source = `sequenceDiagram
      participant A
      participant B
      loop A very long block header that must remain within the enclosing fragment
        A->>A: This very long self message should have clear space before B
      end
      A->>B: done`
    const result = layout(source)
    const selfMsg = result.messages[0]!
    const lifelineB = result.lifelines[1]!
    const loopBlock = result.blocks[0]!

    // 1. Self-message label has clear space before B's lifeline
    expect(selfMsg.labelPosition.bounds.x + selfMsg.labelPosition.bounds.width + 12).toBeLessThanOrEqual(lifelineB.x)

    // 2. Fragment header tab remains within the enclosing fragment, which remains within the canvas
    expect(loopBlock.header).toBeDefined()
    expect(loopBlock.header!.x + loopBlock.header!.width).toBeLessThanOrEqual(loopBlock.x + loopBlock.width)
    expect(loopBlock.x + loopBlock.width).toBeLessThanOrEqual(result.width - 30 + 1e-6)

    // 3. Self-message return arrow at y + 20 clears the bottom of the fragment frame
    expect(selfMsg.y + 20).toBeLessThan(loopBlock.y + loopBlock.height)
  })

  it('widens adjacent lifelines so middle-actor self-message labels do not intersect neighboring lifelines or activation bars', () => {
    const source = `sequenceDiagram
      participant A as Alice
      participant B as Service
      participant C as Worker
      A->>+B: Dispatch
      B->>B: Signal for throat clearance and audit logging
      B->>+C: Forward
      C-->>-B: Ack
      B-->>-A: Complete`
    const result = layout(source)
    const selfMsg = result.messages.find(m => m.isSelf)!
    const nextLifeline = result.lifelines[2]!
    const nextActivation = result.activations.find(a => a.actorId === 'C')!

    const selfRight = selfMsg.bounds.x + selfMsg.bounds.width
    expect(selfRight + 12).toBeLessThanOrEqual(nextLifeline.x)
    expect(selfRight).toBeLessThan(nextActivation.x)
  })

  it('keeps last-actor self-message loops and labels inside the SVG viewBox', () => {
    const source = `sequenceDiagram
      participant A
      participant B
      A->>B: Start
      B->>B: Very long self-message label on the rightmost participant`
    const result = layout(source)
    const selfMsg = result.messages[1]!
    expect(selfMsg.bounds.x + selfMsg.bounds.width).toBeLessThanOrEqual(result.width - 30 + 1e-6)
  })

  it('sizes fragments to contain long header tabs, wide divider labels, owned notes, self-messages, created participants, and nested fragments', () => {
    const source = `sequenceDiagram
      participant A
      participant B
      critical Establish a fault-tolerant quorum session across replicas
        Note left of A: Pre-flight quorum note inside critical
        A->>A: Validate local lease and epoch state
        opt Secondary verification with an extra-wide fragment header tab
          B->>B: Verify remote attestation token
          Note right of B: Right-hand audit note inside opt
        end
      option Network partition or quorum timeout while awaiting replica acknowledgements
        create actor C as Ephemeral<br/>Recovery<br/>Agent
        A->>C: Spawn recovery agent
      end`
    const result = layout(source)
    expect(result.blocks).toHaveLength(2)
    const optBlock = result.blocks.find(b => b.type === 'opt')!
    const critBlock = result.blocks.find(b => b.type === 'critical')!

    // Header tabs fit inside their own fragment widths
    expect(optBlock.header).toBeDefined()
    expect(optBlock.header!.x + optBlock.header!.width).toBeLessThanOrEqual(optBlock.x + optBlock.width + 1e-6)
    expect(critBlock.header).toBeDefined()
    expect(critBlock.header!.x + critBlock.header!.width).toBeLessThanOrEqual(critBlock.x + critBlock.width + 1e-6)

    // Wide divider label fits inside critical fragment width
    const divider = critBlock.dividers[0]!
    expect(divider.labelPosition).toBeDefined()
    expect(divider.labelPosition!.bounds.x + divider.labelPosition!.bounds.width).toBeLessThanOrEqual(critBlock.x + critBlock.width - 10 + 1e-6)

    // Owned self-messages (including return arrow at y + 20) fit inside their fragments
    const selfA = result.messages[0]!
    const selfB = result.messages[1]!
    expect(selfB.y + 20).toBeLessThanOrEqual(optBlock.y + optBlock.height - 8 + 1e-6)
    expect(selfB.bounds.x + selfB.bounds.width).toBeLessThanOrEqual(optBlock.x + optBlock.width - 10 + 1e-6)
    expect(selfA.bounds.x + selfA.bounds.width).toBeLessThanOrEqual(critBlock.x + critBlock.width - 10 + 1e-6)

    // Created icon participant C (and its 3-line below-icon label) fits inside critical fragment
    const actorC = result.actors.find(a => a.id === 'C')!
    expect(actorC.bounds.x).toBeGreaterThanOrEqual(critBlock.x + 10 - 1e-6)
    expect(actorC.bounds.x + actorC.bounds.width).toBeLessThanOrEqual(critBlock.x + critBlock.width - 10 + 1e-6)
    expect(actorC.bounds.y + actorC.bounds.height).toBeLessThanOrEqual(critBlock.y + critBlock.height - 8 + 1e-6)

    // Owned notes fit inside their fragments
    const leftNote = result.notes[0]!
    const rightNote = result.notes[1]!
    expect(leftNote.x).toBeGreaterThanOrEqual(critBlock.x + 10 - 1e-6)
    expect(leftNote.y).toBeGreaterThanOrEqual(critBlock.y)
    expect(rightNote.x + rightNote.width).toBeLessThanOrEqual(optBlock.x + optBlock.width - 10 + 1e-6)
    expect(rightNote.y + rightNote.height).toBeLessThanOrEqual(optBlock.y + optBlock.height - 8 + 1e-6)

    // Enclosing fragment contains nested fragment with declared padding
    expect(critBlock.x).toBeLessThanOrEqual(optBlock.x - 10 + 1e-6)
    expect(critBlock.x + critBlock.width).toBeGreaterThanOrEqual(optBlock.x + optBlock.width + 10 - 1e-6)
    expect(critBlock.y).toBeLessThanOrEqual(optBlock.y - 8 + 1e-6)
    expect(critBlock.y + critBlock.height).toBeGreaterThanOrEqual(optBlock.y + optBlock.height + 8 - 1e-6)
  })

  it('sizes single-message self-loop fragments so the return arrow at y + 20 stays inside the fragment bottom', () => {
    const result = layout(`sequenceDiagram
      participant A
      loop Self check
        A->>A: Ping self
      end`)
    const block = result.blocks[0]!
    const msg = result.messages[0]!
    expect(block.y + block.height).toBeGreaterThanOrEqual(msg.y + 20 + 12)
  })

  it('reserves header bounds for icon participants and multiline labels without enlarging the icon glyph', () => {
    const types = ['actor', 'boundary', 'control', 'entity', 'database', 'collections', 'queue'] as const
    for (const type of types) {
      const decl = type === 'actor' ? 'actor A as Support<br/>Engineer<br/>On call' : `participant A@{ "type": "${type}" } as Support<br/>Engineer<br/>On call`
      const source = `sequenceDiagram
        ${decl}
        participant B as Backend
        A->>B: Escalate incident`
      const result = layout(source)
      const actor = result.actors[0]!
      const lifeline = result.lifelines[0]!
      const firstMsg = result.messages[0]!

      // Glyph height stays compact (40px), while complete header bounds cover the 3-line label below it
      expect(actor.height, type).toBe(40)
      expect(actor.bounds.height, type).toBeGreaterThan(actor.height + 30)

      // First line top clears the glyph bottom (y + height)
      expect(actor.labelPosition.bounds.y, type).toBeGreaterThanOrEqual(actor.y + actor.height)

      // Lifeline starts below the full header bounds, not through the label
      const headerBottom = actor.bounds.y + actor.bounds.height
      expect(lifeline.topY, type).toBeGreaterThanOrEqual(headerBottom)

      // First message label clears the actor label
      expect(firstMsg.labelPosition.bounds.y, type).toBeGreaterThan(headerBottom)
    }
  })

  // An icon participant's glyph is a symbol, not a box around its label: the
  // same drawing, centred on the lifeline, for a one-letter, a long or a
  // two-line label and for a header narrower than the glyph, inside the
  // header's bounds, with the pieces the symbol joins touching. Read from the
  // drawn SVG pieces.
  type GlyphPiece = { kind: string; n: (name: string) => number; paint: (name: string) => string | undefined; points: ReadonlyArray<readonly [number, number]>; box: { x0: number; y0: number; x1: number; y1: number } }
  function glyphPieces(svg: string, type: string): GlyphPiece[] {
    const group = svg.match(new RegExp(`<g class="sequence-actor-glyph sequence-actor-${type}">([^]*?)</g>`))![1]!
    return [...group.matchAll(/<(\w+)\b([^>]*?)\s*\/>/g)].map(([, kind, attrs]) => {
      const n = (name: string) => Number(attrs!.match(new RegExp(` ${name}="([-\\d.]+)"`))?.[1])
      const points: Array<readonly [number, number]> = []
      if (kind === 'rect') points.push([n('x'), n('y')], [n('x') + n('width'), n('y') + n('height')])
      else if (kind === 'circle' || kind === 'ellipse') {
        const rx = kind === 'circle' ? n('r') : n('rx'), ry = kind === 'circle' ? n('r') : n('ry')
        points.push([n('cx') - rx, n('cy') - ry], [n('cx') + rx, n('cy') + ry])
      } else if (kind === 'line') points.push([n('x1'), n('y1')], [n('x2'), n('y2')])
      else if (kind === 'polygon') for (const [, x, y] of attrs!.match(/ points="([^"]+)"/)![1]!.matchAll(/([-\d.]+)[ ,]([-\d.]+)/g)) points.push([Number(x), Number(y)])
      else {
        // M, L, H, V and A commands; an arc whose chord is one of its
        // ellipse's axes bulges by the other radius, to the chord's left for
        // a sweep flag of 1 (y runs down).
        for (const [, command, args] of attrs!.match(/ d="([^"]+)"/)![1]!.matchAll(/([MLHVA])([^MLHVAZ]*)/g)) {
          const v = args!.trim().split(/[\s,]+/).map(Number), [px, py] = points.at(-1) ?? [0, 0]
          const next: readonly [number, number] = command === 'H' ? [v[0]!, py] : command === 'V' ? [px, v[0]!] : [v.at(-2)!, v.at(-1)!]
          if (command === 'A') {
            const dx = Math.sign(next[0] - px), dy = Math.sign(next[1] - py), turn = v[4] === 1 ? 1 : -1
            if (dx === 0 || dy === 0) points.push([(px + next[0]) / 2 + turn * dy * v[0]!, (py + next[1]) / 2 - turn * dx * v[1]!])
          }
          points.push(next)
        }
      }
      const xs = points.map(p => p[0]), ys = points.map(p => p[1])
      const paint = (name: string) => attrs!.match(new RegExp(` ${name}="([^"]+)"`))?.[1]
      return { kind: kind!, n, paint, points, box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } }
    })
  }
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
  const glyphJoins: Record<string, (pieces: GlyphPiece[]) => void> = {
    // A bar joined to the circle by a horizontal stem.
    boundary: pieces => {
      const circle = pieces.find(p => p.kind === 'circle')!
      const bar = pieces.find(p => p.kind === 'line' && near(p.n('x1'), p.n('x2')))!
      const stem = pieces.find(p => p.kind === 'line' && near(p.n('y1'), p.n('y2')))!
      expect(near(stem.box.x0, bar.n('x1'))).toBe(true)
      expect(stem.n('y1')).toBeGreaterThan(bar.box.y0)
      expect(stem.n('y1')).toBeLessThan(bar.box.y1)
      expect(near(Math.hypot(stem.box.x1 - circle.n('cx'), stem.n('y1') - circle.n('cy')), circle.n('r'))).toBe(true)
    },
    // A circle resting on a line tangent to its bottom, no wider than it.
    entity: pieces => {
      const circle = pieces.find(p => p.kind === 'circle')!, line = pieces.find(p => p.kind === 'line')!
      const [cx, cy, r] = [circle.n('cx'), circle.n('cy'), circle.n('r')]
      expect(near(line.n('y1'), cy + r) && near(line.n('y2'), cy + r)).toBe(true)
      expect(line.box.x0).toBeGreaterThanOrEqual(cx - r - 1e-6)
      expect(line.box.x1).toBeLessThanOrEqual(cx + r + 1e-6)
      expect(line.box.x1 - line.box.x0).toBeGreaterThan(r)
    },
    // A solid arrowhead on the circle's rim at the top: its tip on the rim,
    // its base straddling it, pointing along it.
    control: pieces => {
      const circle = pieces.find(p => p.kind === 'circle')!, head = pieces.find(p => p.kind !== 'circle')!
      const [cx, cy, r] = [circle.n('cx'), circle.n('cy'), circle.n('r')]
      expect(head.kind).toBe('polygon')
      expect(head.paint('fill')).toBe(head.paint('stroke'))
      const distance = (p: readonly [number, number]) => Math.hypot(p[0] - cx, p[1] - cy)
      const tip = head.points.find(p => near(distance(p), r))!
      expect(tip[1]).toBeLessThan(cy - r / 2)
      const base = head.points.filter(p => p !== tip)
      expect(base.map(p => Math.sign(distance(p) - r)).sort()).toEqual([-1, 1])
      expect(Math.abs(base[0]![0] - base[1]![0])).toBeLessThan(Math.abs(base[0]![1] - base[1]![1]))
    },
    // A pipe on its side: a body as tall as the near end's whole rim,
    // painted last, running from that rim's centre out to the far end, whose
    // outline is all that shows of it.
    queue: pieces => {
      expect(pieces.map(p => p.kind)).toEqual(['path', 'ellipse'])
      const [body, rim] = pieces as [GlyphPiece, GlyphPiece]
      expect(near(body.box.y0, rim.box.y0) && near(body.box.y1, rim.box.y1)).toBe(true)
      expect(near(body.box.x1, rim.n('cx'))).toBe(true)
      expect(body.box.x1 - body.box.x0).toBeGreaterThan(rim.box.y1 - rim.box.y0)
    },
  }
  it.each(['boundary', 'control', 'entity', 'database', 'collections', 'queue'])('draws a %s glyph at its own size, centred on its lifeline, at any label width', type => {
    const spans: number[][] = []
    for (const [label, config] of [['B', {}], ['Boundary service gateway', {}], ['Support<br/>Engineer', {}], ['B', { width: 10 }]] as const) {
      const source = `sequenceDiagram\nparticipant A@{ "type": "${type}" } as ${label}\nparticipant Z\nA->>Z: hi`
      const init = 'width' in config ? `%%{init: {"sequence": {"width": ${config.width}}}}%%\n` : ''
      const actor = layoutSequenceDiagram(parseSequenceDiagram(source.split('\n')), {}, config).actors[0]!
      const pieces = glyphPieces(renderMermaidSVG(init + source), type)
      const x0 = Math.min(...pieces.map(p => p.box.x0)), x1 = Math.max(...pieces.map(p => p.box.x1))
      const y0 = Math.min(...pieces.map(p => p.box.y0)), y1 = Math.max(...pieces.map(p => p.box.y1))
      spans.push([x0 - actor.x, x1 - actor.x, y0 - actor.y, y1 - actor.y])
      expect(near(x0 - actor.x, actor.x - x1), label).toBe(true)
      expect(x0, label).toBeGreaterThanOrEqual(actor.bounds.x)
      expect(x1, label).toBeLessThanOrEqual(actor.bounds.x + actor.bounds.width)
      expect(y0, label).toBeGreaterThanOrEqual(actor.bounds.y)
      expect(y1, label).toBeLessThanOrEqual(actor.labelPosition.bounds.y)
      glyphJoins[type]?.(pieces)
    }
    for (const span of spans) expect(span.map((value, index) => near(value, spans[0]![index]!))).toEqual([true, true, true, true])
  })

  it('uses resolved metrics for custom font size, weight, tracking, uppercase capitalization, and padding', () => {
    const source = `sequenceDiagram
      actor A as Support<br/>Engineer
      participant B as Service
      alt Primary route with long header
        A->>A: Local self check before dispatch
      else Fallback route with wide section label
        A->>B: Dispatch request
      end`
    const lines = source
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0)
    const parsed = parseSequenceDiagram(lines)
    const defaultPos = layoutSequenceDiagram(parsed)
    const customPos = layoutSequenceDiagram(parsed, {}, {}, {
      node: {
        fontSize: 16,
        fontWeight: 700,
        letterSpacing: 1.5,
        textTransform: 'uppercase',
        paddingX: 24,
        paddingY: 16,
      },
      edge: {
        fontSize: 15,
        fontWeight: 600,
        letterSpacing: 1.2,
        textTransform: 'uppercase',
      },
      group: {
        fontSize: 15,
        fontWeight: 700,
        letterSpacing: 1.5,
        textTransform: 'uppercase',
        paddingX: 18,
        paddingY: 14,
      },
    })

    // Custom metrics and uppercase transform widen and heighten actors, self-loops, and fragments
    expect(customPos.actors[0]!.labelPosition.text).toBe('SUPPORT\nENGINEER')
    expect(customPos.actors[0]!.bounds.width).toBeGreaterThan(defaultPos.actors[0]!.bounds.width)
    expect(customPos.actors[0]!.bounds.height).toBeGreaterThan(defaultPos.actors[0]!.bounds.height)

    // Self-message clears B's lifeline under larger font + tracking + uppercase
    const selfMsg = customPos.messages[0]!
    const lifelineB = customPos.lifelines[1]!
    expect(selfMsg.labelPosition.text).toBe('LOCAL SELF CHECK BEFORE DISPATCH')
    expect(selfMsg.bounds.x + selfMsg.bounds.width + 12).toBeLessThanOrEqual(lifelineB.x)

    // Fragment header tab and divider label respect custom group padding and stay inside block
    const block = customPos.blocks[0]!
    expect(block.header).toBeDefined()
    expect(block.header!.label.x).toBe(block.x + 18)
    expect(block.header!.label.bounds.x + block.header!.label.bounds.width).toBeLessThanOrEqual(block.header!.x + block.header!.width)
    expect(block.header!.x + block.header!.width).toBeLessThanOrEqual(block.x + block.width - 18 + 1e-6)

    const divider = block.dividers[0]!
    expect(divider.labelPosition).toBeDefined()
    expect(divider.labelPosition!.x).toBe(block.x + 8)
    expect(divider.labelPosition!.bounds.x + divider.labelPosition!.bounds.width).toBeLessThanOrEqual(block.x + block.width - 18 + 1e-6)
    expect(divider.labelPosition!.bounds.y + divider.labelPosition!.bounds.height).toBeLessThan(customPos.messages[1]!.labelPosition.bounds.y)
  })

  it('preserves contrast and opaque/translucent nested rect layering across crisp and styled looks', () => {
    const source = `sequenceDiagram
      box DarkSlateBlue Core Services
        participant A as Gateway
        participant B as Auth
      end
      alt Authenticated
        rect rgba(16, 185, 129, 0.22)
          A->>B: Verify token
        end
      else Unauthenticated
        B-->>A: 401 Unauthorized
      end`
    for (const style of [undefined, 'accessible-high-contrast', 'blueprint']) {
      const svg = renderMermaidSVG(source, { ...(style ? { style } : {}), embedFontImport: false })
      // Enclosing alt background paints before nested rect, and alt frame/dividers paint above rect fill
      const altBgIdx = svg.indexOf('data-type="alt"')
      const rectBgIdx = svg.indexOf('data-type="rect"')
      const frameOverlayIdx = svg.indexOf('class="sequence-block-frame-overlay"')
      const dividerOverlayIdx = svg.indexOf('class="sequence-block-divider-overlay"')
      const lifelineIdx = svg.indexOf('class="lifeline"')
      expect(altBgIdx).toBeGreaterThan(0)
      expect(rectBgIdx).toBeGreaterThan(altBgIdx)
      expect(frameOverlayIdx).toBeGreaterThan(rectBgIdx)
      expect(dividerOverlayIdx).toBeGreaterThan(rectBgIdx)
      expect(lifelineIdx).toBeGreaterThan(dividerOverlayIdx)
    }
  })

  it('projects complete actor and fragment bounds through layoutMermaid()', () => {
    const source = `sequenceDiagram
      actor A as Support<br/>Engineer<br/>On call
      participant B as Backend
      loop Health check with a very long fragment header tab
        A->>B: Ping
      end`
    const pos = layout(source)
    const parsed = parseMermaid(source)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const projected = layoutMermaid(parsed.value)
    const nodeA = projected.nodes.find(n => n.id === 'A')!
    const group0 = projected.groups[0]!

    expect(Number(nodeA.h)).toBe(Math.round(pos.actors[0]!.bounds.height))
    expect(Number(group0.w)).toBe(Math.round(pos.blocks[0]!.bounds.width))
  })

  it('emits final SVG geometry whose <rect>, <line>, <polyline>, <text>, <tspan>, and transform attributes satisfy non-overlap invariants', () => {
    const source = `sequenceDiagram
      actor A as Support<br/>Engineer<br/>On call
      participant B as API Gateway
      participant C as Worker
      loop HealthCheck
        B->>B: Validate token and refresh lease
        opt Nested verification with a long header label
          A->>B: Ping
          Note right of B: Gateway note
        end
      end
      B->>C: Forward`
    const svg = renderMermaidSVG(source, { embedFontImport: false })

    // 1. Parse viewBox
    const vbMatch = svg.match(/viewBox="0 0 ([0-9.]+) ([0-9.]+)"/)
    expect(vbMatch).not.toBeNull()
    const svgWidth = Number(vbMatch![1])
    const svgHeight = Number(vbMatch![2])

    // 2. Actor icon transform + label tspans + lifeline topY
    const actorGroupMatch = svg.match(/<g class="actor" data-id="A"[\s\S]*?<\/text>\s*<\/g>/)
    expect(actorGroupMatch).not.toBeNull()
    const translateMatch = actorGroupMatch![0].match(/transform="translate\(([0-9.]+),([0-9.]+)\) scale\(([0-9.]+)\)"/)
    expect(translateMatch).not.toBeNull()
    const iconTopY = Number(translateMatch![2])
    const iconScale = Number(translateMatch![3])
    const iconBottomY = iconTopY + 24 * iconScale

    const actorTextMatch = actorGroupMatch![0].match(/<text x="([0-9.]+)" y="([0-9.]+)"[^>]*font-size="([0-9.]+)"[^>]*>([\s\S]*?)<\/text>/)
    expect(actorTextMatch).not.toBeNull()
    const actorTextY = Number(actorTextMatch![2])
    const actorFontSize = Number(actorTextMatch![3])
    const tspanCount = (actorTextMatch![4]!.match(/<tspan /g) ?? []).length
    expect(tspanCount).toBe(3)
    const firstTspanDyMatch = actorTextMatch![4]!.match(/<tspan [^>]*dy="([-0-9.]+)"/)
    const firstLineCenterY = actorTextY + Number(firstTspanDyMatch?.[1] ?? 0)
    const lastLineCenterY = firstLineCenterY + (tspanCount - 1) * actorFontSize * 1.3
    expect(firstLineCenterY - actorFontSize / 2).toBeGreaterThanOrEqual(iconBottomY)

    // A lifeline is one line, or a group of runs where something hides it.
    const lifelineRuns = (actor: string) => {
      const owner = svg.match(new RegExp(`<line class="lifeline" data-actor="${actor}"[^>]*>|<g class="lifeline" data-actor="${actor}">[\\s\\S]*?</g>`))
      expect(owner).not.toBeNull()
      return [...owner![0].matchAll(/<line [^>]*>/g)].map(([tag]) => ({ x: Number(tag.match(/ x1="([0-9.]+)"/)![1]), y1: Number(tag.match(/ y1="([0-9.]+)"/)![1]) }))
    }
    const lifelineATopY = Math.min(...lifelineRuns('A').map(run => run.y1))
    expect(lifelineATopY).toBeGreaterThan(lastLineCenterY + actorFontSize / 2)

    // 3. Self-message polyline + label clear lifeline C
    const lifelineCX = lifelineRuns('C')[0]!.x

    const selfMsgMatch = svg.match(/<g class="message" data-label="Validate token and refresh lease"[\s\S]*?<polyline points="([^"]+)"[\s\S]*?<text x="([0-9.]+)" y="([0-9.]+)"[^>]*font-size="([0-9.]+)"/)
    expect(selfMsgMatch).not.toBeNull()
    const polyXs = selfMsgMatch![1]!
      .trim()
      .split(/\s+/)
      .map(pt => Number(pt.split(',')[0]))
    const selfLabelX = Number(selfMsgMatch![2])
    const selfFontSize = Number(selfMsgMatch![4])
    const selfLabelRight = selfLabelX + estimateTextWidth('Validate token and refresh lease', selfFontSize, 400)
    expect(Math.max(...polyXs)).toBeLessThan(lifelineCX)
    expect(selfLabelRight).toBeLessThan(lifelineCX)

    // 4. Fragment <rect> elements contain their header tabs and stay within viewBox
    const blockRects = [...svg.matchAll(/<g class="block" data-type="([^"]+)"[^>]*>\s*<rect x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)" height="([0-9.]+)"/g)].map(m => ({
      type: m[1]!,
      x: Number(m[2]),
      y: Number(m[3]),
      width: Number(m[4]),
      height: Number(m[5]),
    }))
    const headerRects = [...svg.matchAll(/<g class="sequence-block-header-overlay"[^>]*>\s*<rect x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)" height="([0-9.]+)"/g)].map(m => ({
      x: Number(m[1]),
      y: Number(m[2]),
      width: Number(m[3]),
      height: Number(m[4]),
    }))
    expect(blockRects).toHaveLength(2)
    expect(headerRects).toHaveLength(2)
    for (let i = 0; i < blockRects.length; i++) {
      const b = blockRects[i]!
      const h = headerRects[i]!
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.y).toBeGreaterThanOrEqual(0)
      expect(b.x + b.width).toBeLessThanOrEqual(svgWidth + 1e-6)
      expect(b.y + b.height).toBeLessThanOrEqual(svgHeight + 1e-6)
      expect(h.x + h.width).toBeLessThanOrEqual(b.x + b.width + 1e-6)
    }
  })
})

// A `()` central-connection circle sits on its lifeline contact (a
// self-message's end on the row its loop returns to; a created receiver's
// against its card), and a head beside it ends where its ink meets the
// circle's outline, so neither covers the other and strict layout safety
// certifies the diagram.
describe('sequence central-connection circles', () => {
  const heads = ['->>', '-->>', '-x', '--x', '-)', '--)', '<<->>', '<<-->>'] as const
  const placements = [
    ['the receiver', (arrow: string) => `A${arrow}()B: m`],
    ['the sender', (arrow: string) => `A()${arrow}B: m`],
    ['both ends', (arrow: string) => `A()${arrow}()B: m`],
    ['the receiver to the left', (arrow: string) => `B${arrow}()A: m`],
    ['both ends of a self-message', (arrow: string) => `A()${arrow}()A: m`],
    ['a created receiver', (arrow: string) => `create participant C\nA${arrow}()C: m`],
  ] as const
  it.each(heads.flatMap(arrow => placements.map(([where, body]) => [where, arrow, body(arrow)] as const)))('keeps a circle at %s clear of a %s head', (_where, _arrow, body) => {
    const source = `sequenceDiagram\nparticipant A\nparticipant B\n${body}`
    const { svg, receipt } = renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })
    expect(receipt.layoutCertification?.status).toBe('passed')
    const num = (tag: string, name: string) => Number(tag.match(new RegExp(`\\s${name}="([^"]+)"`))![1])
    const message = svg.match(/<(?:line|polyline) [^>]*data-relationship="sequence-message"[^>]*>/)![0]
    const points = message.startsWith('<line')
      ? [[num(message, 'x1'), num(message, 'y1')], [num(message, 'x2'), num(message, 'y2')]]
      : message.match(/points="([^"]+)"/)![1]!.trim().split(/\s+/).map(pair => pair.split(',').map(Number))
    const lifelineX = (id: string) => num(svg.match(new RegExp(`<line class="lifeline" data-actor="${id}"[^>]*>`))![0], 'x1')
    const from = message.match(/data-from="([^"]+)"/)![1]!, to = message.match(/data-to="([^"]+)"/)![1]!
    const circles = [...svg.matchAll(/<circle class="sequence-central-connection" data-side="(start|end)"[^>]*>/g)]
    expect(circles.length).toBe(body.match(/\(\)/g)!.length)
    const { bounds } = layout(source).messages[0]!
    for (const [tag, side] of circles) {
      const point = side === 'start' ? points[0]! : points.at(-1)!
      const outer = num(tag, 'r') + num(tag, 'stroke-width') / 2
      // The message's painted bounds hold the circle.
      expect(bounds.x).toBeLessThanOrEqual(num(tag, 'cx') - outer)
      expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(num(tag, 'cx') + outer)
      expect(bounds.y).toBeLessThanOrEqual(num(tag, 'cy') - outer)
      expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(num(tag, 'cy') + outer)
      const lifeline = lifelineX(side === 'start' ? from : to)
      if (to === 'C' && side === 'end') {
        // Against the created card's side (40px from its lifeline), outside it.
        const card = svg.match(/<rect [^>]*data-id="actor:C:box"[^>]*>/)![0]
        expect(Math.abs(num(tag, 'cx') - lifeline)).toBe(num(card, 'width') / 2 + num(card, 'stroke-width') / 2 + outer)
      } else expect(num(tag, 'cx')).toBe(lifeline)
      expect(num(tag, 'cy')).toBe(point[1]!)
      const gap = Math.abs(point[0]! - num(tag, 'cx'))
      if (message.includes(`marker-${side}=`)) {
        expect(gap).toBeGreaterThanOrEqual(outer)
        expect(gap).toBeLessThanOrEqual(outer + 7)
      } else expect(gap).toBe(0)
    }
  })
})
