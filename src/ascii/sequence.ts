import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
// Terminal sequence layout owns cell bounds before painting. Lexical fragment
// boundaries distinguish notes and empty sections sharing a message cursor.
import { paintContainerTitle } from './container-title.ts'
import { parseSequenceDiagram, displayMessageContent, getSequenceBlockBoundaries } from '../sequence/parser.ts'
import { resolveSequenceBlockScopes } from '../sequence/geometry.ts'
import type { SequenceActorType, SequenceDiagram, SequenceMessageHead } from '../sequence/types.ts'
import type { ResolvedSequenceConfig } from '../sequence/config.ts'
import type { AsciiConfig, AsciiTheme, ColorMode, CharRole } from './types.ts'
import { TerminalDocument, type TerminalBounds, type TerminalMarker, type TerminalOwner } from './terminal-document.ts'
import { visualWidth } from './width.ts'
import { terminalKeyword, wrapText } from './wrap.ts'
import { normalizeBrTags } from '../multiline-utils.ts'
import { terminalIds } from './identity.ts'
import { paintTerminalFrame, paintTerminalNote, paintTerminalShapeCue } from './terminal-geometry.ts'
import { SEMANTIC_SHAPE_CUES, SHAPE_CORNERS, terminalBandInsets, terminalShapeCue, type TerminalShapeCue } from './shapes/corners.ts'
import { concatDisplayText, prepareDisplayText, resolveLabelContent, type DisplayTextInput } from '../shared/display-text.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
import { graphMarkerInk } from '../shared/edge-ink.ts'

interface PositionedText { x: number; y: number; width: number; height: number; lines: string[]; index: number; parentId?: string }
/** `labelLeft`..`labelRight`: the lifeline columns bounding the gap its label is centred in. */
interface PositionedMessage extends PositionedText { arrowY: number; fromX: number; toX: number; loopX?: number; labelLeft: number; labelRight: number }
interface SequenceFrame { x: number; y: number; width: number; height: number; index: number; header: string[]; dividers: Array<{ x?: number; y: number; lines: string[] }> ; parentId?: string }

/**
 * The terminal cue of each participant type, in place of the icon the SVG
 * draws (sequenceIconGlyph): soft corners for an actor, a bar on the left
 * for a boundary, a turning arrow on a control, a line under an entity, the
 * flowchart database cue for a database, a sheet behind for collections and
 * a pipe's round ends for a queue. A plain participant is a square card.
 */
export const SEQUENCE_PARTICIPANT_CUES: Readonly<Record<SequenceActorType, TerminalShapeCue>> = {
  participant: terminalShapeCue('rectangle'),
  actor: terminalShapeCue('rounded'),
  boundary: SEMANTIC_SHAPE_CUES['lin-rect']!,
  control: { corners: { unicode: { ...SHAPE_CORNERS.rounded.unicode, tl: '↺' }, ascii: { ...SHAPE_CORNERS.rounded.ascii, tl: '@' } } },
  entity: { ...terminalShapeCue('rounded'), bands: { bottom: 'rule' } },
  database: terminalShapeCue('cylinder'),
  collections: SEMANTIC_SHAPE_CUES['st-rect']!,
  queue: { corners: SHAPE_CORNERS.stadium },
}

function messageLabelX(message: PositionedMessage, line: string): number {
  return message.fromX === message.toX ? message.x : message.labelLeft + Math.floor((message.labelRight - message.labelLeft - visualWidth(line)) / 2)
}

/** Where an activation opens or closes: a row of message `message` (its
 * label `top`, its `arrow`, or its `end`: below a self-message's label, else
 * its arrow) or the footer. */
type ActivationAnchor = Readonly<{ message: number; at: 'top' | 'arrow' | 'end' }> | 'footer'
interface ActivationStep { readonly actorId: string; readonly enable: boolean; readonly anchor: ActivationAnchor }

/**
 * Every activation opening and closing, in the order the bars are drawn. A
 * standalone activate/deactivate applies where the message before it ends
 * (below a self-message's label), as the `+`/`-` arrow suffix does; commands
 * ahead of every message anchor to the first. Layout reads it for the deepest
 * stack on each lifeline and paint for the rows, so both see one stack.
 */
function activationSteps(diagram: SequenceDiagram): ActivationStep[] {
  const steps: ActivationStep[] = []
  const eventsAt = (boundary: number, anchor: ActivationAnchor, nextMessage = false) => {
    for (const event of diagram.activationEvents ?? []) if (event.messageIndex === boundary && (event.anchor === 'next-message') === nextMessage) steps.push({ actorId: event.actorId, enable: event.kind === 'activate', anchor })
  }
  diagram.messages.forEach((message, index) => {
    if (index === 0) eventsAt(0, { message: index, at: 'arrow' })
    eventsAt(index, { message: index, at: 'top' }, true)
    if (message.activate) steps.push({ actorId: message.to, enable: true, anchor: { message: index, at: 'arrow' } })
    if (message.deactivate) steps.push({ actorId: message.from, enable: false, anchor: { message: index, at: 'arrow' } })
    eventsAt(index + 1, { message: index, at: 'end' })
  })
  if (diagram.messages.length === 0) eventsAt(0, 'footer')
  eventsAt(diagram.messages.length, 'footer', true)
  return steps
}

/**
 * The activations open on each lifeline beside each message's label rows. A
 * bar opened at a message's arrow starts below its label; one closed there
 * still runs beside it. A bar at stack depth d (from 0) spans the columns
 * d - 1 to d + 1 of its lifeline, so n open bars reach n cells right of the
 * lifeline and one cell left of it.
 */
function labelActivationDepths(steps: readonly ActivationStep[], messages: number): Map<string, number>[] {
  const rank = (anchor: ActivationAnchor) => anchor === 'footer' ? Infinity : anchor.message * 3 + (anchor.at === 'top' ? 0 : anchor.at === 'arrow' ? 1 : 2)
  const open = new Map<string, number>(), applied = new Array<boolean>(steps.length).fill(false), result: Map<string, number>[] = []
  let first = 0
  for (let message = 0; message < messages; message++) {
    // Steps run in message order; only a message's own anchors can appear
    // out of rank order, so the scan stops past this message's window.
    for (let index = first; index < steps.length && rank(steps[index]!.anchor) <= message * 3 + 2; index++) {
      if (applied[index] || rank(steps[index]!.anchor) > message * 3) continue
      const { actorId, enable } = steps[index]!
      open.set(actorId, Math.max(0, (open.get(actorId) ?? 0) + (enable ? 1 : -1)))
      applied[index] = true
    }
    while (first < steps.length && applied[first]) first++
    result.push(new Map(open))
  }
  return result
}

export function renderSequenceTerminal(text: string, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme, seqConfig: ResolvedSequenceConfig = {}, targetWidth?: number, authoredLine?: (index: number) => number | undefined, authoredColumn?: (index: number, column: number) => number | undefined): TerminalArtifact {
  const diagram = parseSequenceDiagram(text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('%%')), { ...seqConfig, ...(authoredLine ? { authoredLine } : {}), ...(authoredColumn ? { authoredColumn } : {}) })
  return renderSequenceDiagramTerminal(diagram, config, colorMode, theme, seqConfig, targetWidth)
}

/** Built-in sequence-language adapters share cell layout without a text roundtrip. */
export function renderSequenceDiagramTerminal(input: SequenceDiagram, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme, seqConfig: ResolvedSequenceConfig = {}, targetWidth?: number): TerminalArtifact {
  targetWidth ??= config.targetWidth ?? config.maxWidth
  const diagram = input.title === undefined && config.title !== undefined ? { ...input, title: normalizeBrTags(config.title) } : input
  if (!diagram.actors.length && !diagram.blocks.length) {
    const empty = new TerminalDocument()
    if (diagram.title) for (const line of wrapText(prepareDisplayText(resolveLabelContent(diagram.title, diagram.titleContent)), targetWidth)) empty.line([{ text: line, owner: { id: 'title', kind: 'label' }, role: 'text' }])
    return terminalArtifact(empty, { colorMode, theme, trimEnd: true })
  }
  const heads = graphMarkerInk(config.edgeStroke)
  const generated = terminalIds([...diagram.actors.map(actor => actor.id), ...[...diagram.messages, ...diagram.blocks, ...diagram.notes].flatMap(item => item.id === undefined ? [] : [item.id])])
  const blockId = (index: number) => diagram.blocks[index]!.id ?? generated(`block:${index}`)
  const ascii = config.useAscii
  const actorIndex = new Map(diagram.actors.map((actor, index) => [actor.id, index]))
  const budget = targetWidth === undefined ? undefined : Math.max(1, Math.floor(targetWidth / 3))
  const prepared = (value: DisplayTextInput, wrap?: boolean) => wrapText(prepareDisplayText(value), wrap === false ? undefined : wrap ? Math.min(budget ?? 40, 40) : budget)
  const actorLines = diagram.actors.map(actor => {
    const label = prepareDisplayText(resolveLabelContent(actor.label, actor.labelContent))
    return prepared(actor.type === 'participant' || actor.type === 'actor' ? label : concatDisplayText([`${terminalKeyword(actor.type)}\n`, label]), actor.wrap)
  })
  const messageLines = diagram.messages.map(message => prepared(displayMessageContent(message), message.wrap))
  const noteLines = diagram.notes.map(note => prepared(resolveLabelContent(note.text, note.textContent), note.wrap))
  const headerLines = diagram.blocks.map(block => prepared(block.label ? concatDisplayText([`${block.type} [`, prepareDisplayText(resolveLabelContent(block.label, block.labelContent)), ']']) : block.type, block.wrap))
  const dividerLines = diagram.blocks.map(block => block.dividers.map(divider => divider.label ? prepared(concatDisplayText(['[', prepareDisplayText(resolveLabelContent(divider.label, divider.labelContent)), ']']), divider.wrap) : ['']))
  const actorInsets = diagram.actors.map(actor => terminalBandInsets(SEQUENCE_PARTICIPANT_CUES[actor.type]))
  const actorWidths = actorLines.map((lines, index) => Math.max(0, ...lines.map(visualWidth)) + 4 + actorInsets[index]!.left)
  const boxHeaders = (diagram.boxes ?? []).map(box => box.label ? prepared(resolveLabelContent(box.label, box.labelContent), box.wrap) : [])
  diagram.boxes?.forEach((box, index) => {
    const members = diagram.actors.flatMap((actor, ai) => actor.box === index ? [ai] : [])
    if (members.length !== 1) return
    const actor = members[0]!
    actorWidths[actor] = Math.max(actorWidths[actor]!, ...boxHeaders[index]!.map(line => visualWidth(line) + 2))
  })
  const participantTop = diagram.boxes?.length ? Math.max(1, ...boxHeaders.map(lines => lines.length)) + 1 : 0
  const halfBox = actorWidths.map(width => Math.ceil(width / 2))
  const actorBoxH = diagram.actors.length ? Math.max(3, ...actorLines.map((lines, index) => lines.length + 2 + actorInsets[index]!.top + actorInsets[index]!.bottom)) : 0
  const gaps = new Array<number>(Math.max(0, diagram.actors.length - 1)).fill(0)
  // A creation message meets the created card's side on the card's middle
  // row, as the SVG header does, so the card's half (and the head beside it)
  // is part of the message's span; a self-message that creates its
  // participant leaves from the card's side.
  const createdBy = (index: number): number | undefined => {
    const to = actorIndex.get(diagram.messages[index]!.to)!
    return diagram.actors[to]!.createMessageIndex === index ? to : undefined
  }
  /**
   * The one gap between consecutive lifelines a message's label occupies:
   * the middle of its span (the left of the two middles). In the terminal a
   * label sits on no lifeline and touches none, its own endpoints' included;
   * Mermaid centres it on the whole span, over the lifelines between.
   */
  const labelGap = (from: number, to: number) => Math.floor((Math.min(from, to) + Math.max(from, to) - 1) / 2)
  // The cells activation bars take right and left of each lifeline; a label's
  // clearance is counted from them, not from the lifeline itself.
  const steps = activationSteps(diagram), depths = labelActivationDepths(steps, diagram.messages.length)
  const barRight = (message: number, actor: number) => depths[message]!.get(diagram.actors[actor]!.id) ?? 0
  const barLeft = (message: number, actor: number) => barRight(message, actor) ? 1 : 0
  const cardOf = (actor: number) => ({ x: llX[actor]! - Math.floor(actorWidths[actor]! / 2), width: actorWidths[actor]! })
  diagram.messages.forEach((message, index) => {
    const from = actorIndex.get(message.from)!, to = actorIndex.get(message.to)!
    const width = Math.max(0, ...messageLines[index]!.map(visualWidth))
    const card = createdBy(index) === undefined ? 0 : halfBox[to]! + 1
    if (from === to) {
      if (from < gaps.length) gaps[from] = Math.max(gaps[from]!, width + 5 + card)
    } else {
      // The label's gap holds it with blank cells either side; a created
      // card beside that gap shortens it by the card's half.
      const gap = labelGap(from, to), beside = gap === Math.min(from, to) && to < from || gap === Math.max(from, to) - 1 && to > from
      gaps[gap] = Math.max(gaps[gap]!, width + 4 + (beside ? card : 0) + barRight(index, gap) + barLeft(index, gap + 1))
    }
  })
  diagram.boxes?.forEach((_, index) => {
    const members = diagram.actors.flatMap((actor, ai) => actor.box === index ? [ai] : [])
    if (members.length < 2) return
    const first = Math.min(...members), last = Math.max(...members)
    const width = Math.max(0, ...boxHeaders[index]!.map(visualWidth))
    for (let gap = first; gap < last; gap++) gaps[gap] = Math.max(gaps[gap]!, Math.ceil((width + 4) / (last - first)))
  })
  let leftMargin = halfBox[0] ?? 4
  diagram.notes.forEach((note, index) => {
    const first = actorIndex.get(note.actorIds[0]!) ?? 0
    const last = actorIndex.get(note.actorIds.at(-1)!) ?? first
    const width = Math.max(0, ...noteLines[index]!.map(visualWidth)) + 4
    if (note.position === 'left') {
      if (first === 0) leftMargin = Math.max(leftMargin, width + 1)
      else gaps[first - 1] = Math.max(gaps[first - 1]!, width + 1)
    } else if (note.position === 'right') {
      if (first < gaps.length) gaps[first] = Math.max(gaps[first]!, width + 2)
    } else if (first !== last) {
      for (let gap = Math.min(first, last); gap < Math.max(first, last); gap++) gaps[gap] = Math.max(gaps[gap]!, Math.ceil((width + 2) / Math.abs(first - last)))
    } else if (first === 0) leftMargin = Math.max(leftMargin, Math.floor(width / 2))
  })
  const scopes = resolveSequenceBlockScopes(diagram)
  const parents = new Map<number, number>()
  scopes.forEach((scope, parent) => scope.childBlockIndices.forEach(child => parents.set(child, parent)))
  const depth = (index: number): number => parents.has(index) ? 1 + depth(parents.get(index)!) : 1
  const maxDepth = Math.max(0, ...diagram.blocks.map((_, index) => depth(index)))
  // Reserve nested frame margins before placing the first actor or left note.
  if (maxDepth) leftMargin += maxDepth * 4
  const llX = [leftMargin]
  for (let index = 1; index < diagram.actors.length; index++) llX[index] = llX[index - 1]! + Math.max(halfBox[index - 1]! + halfBox[index]! + (diagram.actors[index - 1]!.box !== diagram.actors[index]!.box ? 4 : 2), gaps[index - 1]! + 2, 10)
  // Where a note sits, from its participants' lifelines.
  const noteSpan = (index: number): { x: number; width: number } => {
    const note = diagram.notes[index]!
    const first = llX[actorIndex.get(note.actorIds[0]!) ?? 0]!, last = llX[actorIndex.get(note.actorIds.at(-1)!) ?? 0]!
    // An over-note's addressed lifelines are part of its geometry, even when
    // the caption is short. Centering a text-sized box between them loses its
    // visible owners; include both endpoints and all intervening lifelines.
    const width = Math.max(Math.max(0, ...noteLines[index]!.map(visualWidth)) + 4, note.position === 'over' ? Math.abs(last - first) + 3 : 0)
    // Cell-box centers use (width - 1) / 2; width / 2 loses the right
    // interior margin when the addressed lifelines have odd separation.
    const x = note.position === 'left' ? first - width - 1 : note.position === 'right' ? first + 2 : Math.floor((first + last - width + 1) / 2)
    return { x, width }
  }
  // A box holds its participants and the notes that annotate only them: its
  // frame runs one cell outside the widest of those. Where that frame would
  // reach what stands beside the box, the participants after it move over,
  // so a member's note never crosses its box's border.
  const boxMembers = (diagram.boxes ?? []).map((_, index) => diagram.actors.flatMap((actor, ai) => actor.box === index ? [ai] : []))
  const boxNotes = boxMembers.map((members, index) => diagram.notes.flatMap((note, ni) => note.actorIds.length && note.actorIds.every(id => diagram.actors[actorIndex.get(id) ?? -1]?.box === index) && members.length ? [ni] : []))
  const boxExtent = (index: number): { x: number; right: number } => {
    const members = boxMembers[index]!, spans = boxNotes[index]!.map(noteSpan)
    return {
      x: Math.min(...members.map(ai => llX[ai]! - halfBox[ai]! - 1), ...spans.map(span => span.x - 2)),
      right: Math.max(...members.map(ai => llX[ai]! + halfBox[ai]! + 1), ...spans.map(span => span.x + span.width + 1)),
    }
  }
  const shiftFrom = (actor: number, by: number) => { for (let ai = actor; ai < llX.length; ai++) llX[ai] = llX[ai]! + by }
  boxMembers.forEach((members, index) => {
    if (!members.length || !boxNotes[index]!.length) return
    const first = Math.min(...members), last = Math.max(...members)
    // Room on the left: the frame stays at column 0 or later, one blank cell
    // clear of the participant before it and of that participant's box.
    const before = first === 0 ? -2 : Math.max(llX[first - 1]! + halfBox[first - 1]!, ...boxMembers.flatMap((other, oi) => other.includes(first - 1) ? [boxExtent(oi).right] : []))
    const left = before + 2 - boxExtent(index).x
    if (left > 0) shiftFrom(first, left)
    if (last + 1 >= llX.length) return
    const after = Math.min(llX[last + 1]! - halfBox[last + 1]! - (diagram.actors[last + 1]!.box === undefined ? 0 : 1), ...diagram.notes.flatMap((note, ni) => note.position === 'left' && actorIndex.get(note.actorIds[0]!) === last + 1 ? [noteSpan(ni).x] : []))
    const right = boxExtent(index).right + 2 - after
    if (right > 0) shiftFrom(last + 1, right)
  })
  // Where a message's arrow runs: from the sender's lifeline to the
  // receiver's, or to the side of the card it creates (a self-message that
  // creates its participant leaves from that side, `loopX`), its label
  // between them (right of a self-message's loop).
  const messageGeometry = (index: number) => {
    const message = diagram.messages[index]!
    const receiver = actorIndex.get(message.to)!, created = createdBy(index)
    const card = created === undefined ? undefined : cardOf(created)
    const fromX = llX[actorIndex.get(message.from)!]!, self = message.from === message.to
    const toX = card && !self ? (fromX < llX[receiver]! ? card.x - 1 : card.x + card.width) : llX[receiver]!
    const loopX = card && self ? card.x + card.width : fromX
    const width = Math.max(0, ...messageLines[index]!.map(visualWidth))
    // A self-message's label sits right of its loop; another's is centred
    // in its label gap, whose ends are its own arrow's ends when they bound it.
    const sender = actorIndex.get(message.from)!, gap = labelGap(sender, receiver)
    const gapLeft = self ? loopX : gap === Math.min(sender, receiver) ? Math.min(fromX, toX) : llX[gap]!
    const gapRight = self ? loopX : gap === Math.max(sender, receiver) - 1 ? Math.max(fromX, toX) : llX[gap + 1]!
    // A lifeline bounding the gap is bounded by its activation bars instead.
    const left = !self && gapLeft === llX[gap] ? gapLeft + barRight(index, gap) : gapLeft
    const right = !self && gapRight === llX[gap + 1] ? gapRight - barLeft(index, gap + 1) : gapRight
    const labelX = self ? loopX + (loopX === fromX ? 6 : 5) : left + Math.floor((right - left - width) / 2)
    const x = Math.min(fromX, toX, labelX, card?.x ?? fromX)
    return { created, card, fromX, toX, loopX, self, width, labelX, labelLeft: left, labelRight: right, x, right: Math.max(fromX, toX, labelX + width - 1, card ? card.x + card.width - 1 : fromX) }
  }
  const messageSpans = diagram.messages.map((_, index) => {
    const { x, right } = messageGeometry(index)
    return { x, width: right - x + 1 }
  })
  const noteSpans = diagram.notes.map((_, index) => {
    const { x, width } = noteSpan(index)
    return { x: Math.max(0, x), width }
  })
  const frameSpans = new Map<number, { x: number; width: number }>()
  const frameSpan = (index: number): { x: number; width: number } => {
    const cached = frameSpans.get(index)
    if (cached) return cached
    const scope = scopes[index]!, block = diagram.blocks[index]!
    const contents = [...messageSpans.slice(block.startIndex, scope.endMessageExclusive), ...scope.noteIndices.map(ni => noteSpans[ni]!), ...scope.childBlockIndices.map(frameSpan)]
    const x = Math.max(0, (contents.length ? Math.min(...contents.map(item => item.x)) : llX[0]!) - 4)
    const right = contents.length ? Math.max(...contents.map(item => item.x + item.width)) : llX.at(-1)!
    const labelWidth = Math.max(0, ...headerLines[index]!.map(visualWidth), ...dividerLines[index]!.flatMap(lines => lines.map(visualWidth)))
    const span = { x, width: Math.max(right + 4 - x, labelWidth + 2) + (block.type === 'par_over' ? labelWidth : 0) }
    frameSpans.set(index, span)
    return span
  }
  const messages: PositionedMessage[] = []
  const notes: PositionedText[] = []
  const frames = new Map<number, SequenceFrame>()
  const closedFrames: SequenceFrame[] = []
  const activeFrames: number[] = []
  const actorTop = new Map<number, number>()
  const destroyCrosses = new Map<number, Rectangle>()
  const currentParent = () => activeFrames.length ? blockId(activeFrames.at(-1)!) : undefined
  let cursor = participantTop + actorBoxH
  const ownedBounds = new Map<number, Rectangle[]>()
  const overlays = new Map<number, { start: number; bottom: number; prior: Rectangle[]; pending?: number }>()
  const clearOverlay = (bounds: Rectangle): number => {
    let shift = 0
    const obstacles = [...overlays.values()].flatMap(state => state.prior)
    for (let pass = 0; pass <= obstacles.length; pass++) {
      const hit = obstacles.find(other => bounds.x < other.x + other.width + 1 && bounds.x + bounds.width + 1 > other.x
        && bounds.y + shift < other.y + other.height + 1 && bounds.y + bounds.height + shift + 1 > other.y)
      if (!hit) break
      shift = hit.y + hit.height + 1 - bounds.y
    }
    return shift
  }
  const overlayContent = (bounds: Rectangle): number => {
    let candidate = bounds
    for (const [index, state] of overlays) {
      if (state.pending === undefined) continue
      const tag = frames.get(index)!.dividers[state.pending]!
      const extra = tag.lines.length ? tag.lines.length + 1 : 0
      candidate = rectangleFromSize(candidate.x, candidate.y - extra, Math.max(candidate.width, ...tag.lines.map(visualWidth)), candidate.height + extra)
    }
    const shift = clearOverlay(candidate)
    for (const [index, state] of overlays) {
      if (state.pending === undefined) continue
      const tag = frames.get(index)!.dividers[state.pending]!
      tag.x = bounds.x; tag.y = bounds.y + shift - tag.lines.length - 1
      if (tag.lines.length) own(rectangleFromSize(tag.x, tag.y, Math.max(...tag.lines.map(visualWidth)), tag.lines.length))
      delete state.pending
    }
    return shift
  }
  const own = (bounds: Rectangle) => {
    // Every ancestor owns its full contents; frame completion adds its margins.
    for (const index of activeFrames) {
      const list = ownedBounds.get(index) ?? []
      list.push(bounds); ownedBounds.set(index, list)
    }
  }
  const finishEmptyOverlayLabel = (index: number): void => {
    const state = overlays.get(index)
    if (state?.pending === undefined) return
    const tag = frames.get(index)!.dividers[state.pending]!
    tag.x = llX[0]!; tag.y = Math.max(cursor, state.bottom) + 1
    if (tag.lines.some(Boolean)) {
      own(rectangleFromSize(tag.x, tag.y, Math.max(...tag.lines.map(visualWidth)), tag.lines.length))
      cursor = tag.y + tag.lines.length
      state.bottom = Math.max(state.bottom, cursor)
    }
    delete state.pending
  }
  let messageCursor = 0, noteCursor = 0, boundaryCursor = 0
  const boundaries = getSequenceBlockBoundaries(input) ?? []
  const consumeBoundaries = () => {
    while (boundaryCursor < boundaries.length) {
      const event = boundaries[boundaryCursor]!
      if (event.messageIndex > messageCursor || event.noteIndex > noteCursor) break
      const index = event.blockIndex
      if (event.kind === 'open') {
        if (overlays.size) {
          const span = frameSpan(index)
          for (const [overlayIndex, state] of overlays) {
            const tagRows = state.pending === undefined ? 0 : frames.get(overlayIndex)!.dividers[state.pending]!.lines.length + 1
            for (const ink of state.prior) {
              if (span.x < ink.x + ink.width + 1 && span.x + span.width + 1 > ink.x) cursor = Math.max(cursor, ink.y + ink.height + tagRows + 1)
            }
          }
          cursor += overlayContent(rectangleFromSize(span.x, cursor + 1, span.width, 1))
        }
        cursor++
        frames.set(index, { index, x: 0, y: cursor, width: 0, height: 0, header: headerLines[index]!, dividers: [], parentId: diagram.blocks[index]!.parentId ?? currentParent() })
        activeFrames.push(index)
        cursor += Math.max(1, headerLines[index]!.length)
        if (diagram.blocks[index]!.type === 'par_over') {
          cursor += Math.max(0, ...dividerLines[index]!.map(lines => lines.length ? lines.length + 1 : 0))
          overlays.set(index, { start: cursor, bottom: cursor, prior: [] })
        }
      } else if (event.kind === 'divider') {
        const overlay = overlays.get(index)
        if (overlay) {
          finishEmptyOverlayLabel(index)
          overlay.bottom = Math.max(overlay.bottom, cursor)
          overlay.prior = [...ownedBounds.get(index) ?? []]
          cursor = overlay.start
          const frame = frames.get(index)!
          frame.dividers.push({ y: cursor, lines: dividerLines[index]![event.dividerIndex!]! })
          overlay.pending = frame.dividers.length - 1
          boundaryCursor++
          continue
        }
        cursor++
        const lines = dividerLines[index]![event.dividerIndex!]!
        frames.get(index)!.dividers.push({ y: cursor, lines })
        cursor += Math.max(1, lines.length)
      } else {
        const overlay = overlays.get(index)
        if (overlay) { finishEmptyOverlayLabel(index); cursor = Math.max(cursor, overlay.bottom); overlays.delete(index) }
        cursor++
        const frame = frames.get(index)!
        const contents = ownedBounds.get(index) ?? []
        const minX = contents.length ? Math.min(...contents.map(item => item.x)) : llX[0]!
        const maxX = contents.length ? Math.max(...contents.map(item => item.x + item.width - 1)) : llX.at(-1)!
        frame.x = Math.max(0, minX - 4)
        const labelWidth = Math.max(0, ...frame.header.map(visualWidth), ...frame.dividers.flatMap(divider => divider.lines.map(visualWidth)))
        frame.width = Math.max(maxX + 4 - frame.x + 1, labelWidth + 2)
        frame.height = cursor - frame.y + 1
        const stackIndex = activeFrames.lastIndexOf(index)
        if (stackIndex >= 0) activeFrames.splice(stackIndex, 1)
        own(rectangleFromSize(frame.x, frame.y, frame.width, frame.height))
        closedFrames.push(frame)
        cursor++
      }
      boundaryCursor++
    }
  }
  while (messageCursor < diagram.messages.length || noteCursor < diagram.notes.length || boundaryCursor < boundaries.length) {
    consumeBoundaries()
    const note = diagram.notes[noteCursor]
    if (note && note.afterIndex < messageCursor) {
      cursor++
      const lines = noteLines[noteCursor]!
      const positioned = { index: noteCursor, ...noteSpans[noteCursor]!, y: cursor, height: lines.length + 2, lines, parentId: diagram.notes[noteCursor]!.parentId ?? currentParent() }
      const shift = overlayContent(rectangleFromSize(positioned.x, positioned.y, positioned.width, positioned.height))
      cursor += shift; positioned.y += shift
      notes.push(positioned); own(rectangleFromSize(positioned.x, positioned.y, positioned.width, positioned.height)); cursor += positioned.height; noteCursor++
    } else if (messageCursor < diagram.messages.length) {
      const message = diagram.messages[messageCursor]!
      cursor++
      const lines = messageLines[messageCursor]!
      const { created, card, fromX, toX, loopX, self, width, labelX, labelLeft, labelRight, x, right } = messageGeometry(messageCursor)
      // The card a message creates is centred on the arrow's row, as the SVG
      // header is, so the arrow ends at its side. A self-message that creates
      // its participant takes a lower interior row, so its loop returns to
      // the lifeline below the card.
      const middle = !card ? 0 : self ? Math.min(actorBoxH - 2, Math.max(1, actorBoxH - 1 - lines.length)) : Math.floor((actorBoxH - 1) / 2)
      const arrowY = cursor + (self ? middle : Math.max(lines.length, middle))
      const positioned: PositionedMessage = { index: messageCursor, x: labelX, y: self ? arrowY + 1 : arrowY - lines.length, width, height: lines.length, lines, arrowY, fromX, toX, labelLeft, labelRight, ...(loopX === fromX ? {} : { loopX }), parentId: message.parentId ?? currentParent() }
      const cardTop = arrowY - middle
      const lastRow = self ? arrowY + lines.length + 1 : arrowY
      const contentBottom = Math.max(lastRow, card ? cardTop + actorBoxH - 1 : lastRow)
      const shift = overlayContent(rectangleFromSize(x, cursor, right - x + 1, contentBottom - cursor + 1))
      positioned.y += shift; positioned.arrowY += shift
      messages.push(positioned)
      own(rectangleFromSize(x, cursor + shift, right - x + 1, lastRow - cursor + 1))
      if (card) {
        actorTop.set(created!, cardTop + shift)
        own(rectangleFromSize(card.x, cardTop + shift, card.width, actorBoxH))
      }
      cursor = contentBottom + shift + 1
      // A participant created at a message it does not receive starts just
      // below the message, as the SVG header does.
      const belowTop = lastRow + shift + 2
      diagram.actors.forEach((actor, index) => {
        if (actor.createMessageIndex !== messageCursor || index === created) return
        const card = cardOf(index)
        actorTop.set(index, belowTop); own(rectangleFromSize(card.x, belowTop, card.width, actorBoxH))
        cursor = Math.max(cursor, belowTop + actorBoxH)
      })
      // A destroyed lifeline runs through its last endpoint on this message
      // (a self-message's return row); that cell is the message's marker, so
      // the cross takes the cell below it (or below the participant's own
      // card when the message also creates it).
      diagram.actors.forEach((actor, index) => {
        if (actor.destroyMessageIndex !== messageCursor) return
        const cross = rectangleFromSize(llX[index]!, Math.max(lastRow + shift + 1, actorTop.has(index) && actor.createMessageIndex === messageCursor ? actorTop.get(index)! + actorBoxH : 0), 1, 1)
        destroyCrosses.set(index, cross); own(cross)
        cursor = Math.max(cursor, cross.y)
      })
      messageCursor++
    } else if (note) {
      // A parser-owned note is always reachable at the current final cursor.
      messageCursor = Math.max(messageCursor, note.afterIndex + 1)
    } else if (boundaryCursor < boundaries.length) {
      // Defensive fail-closed guard against malformed private side data.
      throw new Error('Sequence terminal boundary is beyond the parsed content')
    }
  }
  const footerY = cursor + 1
  const participantGroups = (diagram.boxes ?? []).flatMap((box, index) => {
    const indices = boxMembers[index]!
    if (!indices.length) return []
    const extent = boxExtent(index), x = Math.max(0, extent.x), right = extent.right
    return [{ index, x, width: Math.max(right - x + 1, ...boxHeaders[index]!.map(line => visualWidth(line) + 2)), lines: boxHeaders[index]!, members: indices.map(ai => diagram.actors[ai]!.id) }]
  })
  const totalW = Math.max(...participantGroups.map(group => group.x + group.width),llX.at(-1)! + (halfBox.at(-1) ?? 0) + 2, ...messages.map(item => item.x + item.width + 2), ...notes.map(item => item.x + item.width + 1), ...closedFrames.map(item => item.x + item.width))
  const doc = new TerminalDocument(totalW + 1, footerY + actorBoxH + (participantGroups.length ? 1 : 0))
  for (const actor of diagram.actors) if (actor.type !== 'participant') doc.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `sequence.${actor.id}.glyph`, message: `The authored ${actor.type} participant uses its terminal card cue${actor.type === 'actor' ? '' : ' and a type stereotype'} in place of its graphical silhouette.` })
  diagram.boxes?.forEach((box, index) => {
    if (box.color && box.color.toLowerCase() !== 'transparent') doc.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `sequence.${generated(`box:${index}`)}.background`, message: 'The authored participant-box background color is represented by an owned terminal frame; terminal output uses foreground ink without a background fill.' })
  })
  diagram.blocks.forEach((block, index) => {
    if (block.color && block.color.toLowerCase() !== 'transparent') doc.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `sequence.${generated(`block:${index}`)}.background`, message: 'The authored rect background color is represented by an owned terminal frame; terminal output uses foreground ink without a background fill.' })
  })
  const owner = (id: string, kind: TerminalOwner['kind'] = 'node', parent?: TerminalOwner['parent']): TerminalOwner => doc.element({ id, kind, ...(parent ? { parent } : {}) })
  const stroke = (x: number, y: number, mask: number, role: CharRole, element: TerminalOwner, style: 'solid' | 'dashed' = 'solid') => doc.stroke(x, y, mask, { owner: element, role, ascii, style })
  const marker = (x: number, y: number, glyph: string, element: TerminalOwner) => doc.put(x, y, glyph, { owner: element, role: 'arrow', kind: 'marker' })
  const frame = (bounds: TerminalBounds, element: TerminalOwner, opaque = false) => paintTerminalFrame(doc, bounds, element, ascii, opaque)
  // Foreground text and opaque cards intentionally interrupt lifelines and
  // activation bars. Allocate those gaps before either background pass;
  // foreground routes and labels still meet the ordinary collision checks.
  const foreground = closedFrames.flatMap(frame => [
    { x: frame.x + 1, y: frame.y, width: Math.max(0, ...frame.header.map(visualWidth)), height: frame.header.length },
    ...frame.dividers.map(divider => ({ x: divider.x ?? frame.x + 1, y: divider.y, width: Math.max(0, ...divider.lines.map(visualWidth)), height: divider.lines.length })),
  ])
  foreground.push(...notes)
  messages.forEach(message => message.lines.forEach((line, row) => foreground.push({ x: messageLabelX(message, line), y: message.y + row, width: visualWidth(line), height: 1 })))
  diagram.actors.forEach((actor, index) => {
    if (actor.external) return
    const card = { x: llX[index]! - Math.floor(actorWidths[index]! / 2), y: actorTop.get(index) ?? participantTop, width: actorWidths[index]!, height: actorBoxH }
    foreground.push(card)
    if (!destroyCrosses.has(index)) foreground.push({ ...card, y: footerY })
  })
  const backgroundGaps = new Map<number, Array<{ start: number; end: number }>>()
  for (const bounds of foreground) for (let row = bounds.y; row < bounds.y + bounds.height; row++) {
    const spans = backgroundGaps.get(row) ?? []
    spans.push({ start: bounds.x, end: bounds.x + bounds.width }); backgroundGaps.set(row, spans)
  }
  const reservedForeground = (x: number, y: number) => backgroundGaps.get(y)?.some(span => x >= span.start && x < span.end) ?? false
  // Participant-group frames are background geometry with distinct ownership.
  participantGroups.forEach(group => {
    const element = doc.element({ id: generated(`box:${group.index}`), kind: 'group', members: group.members })
    paintTerminalFrame(doc, { x: group.x, y: 0, width: group.width, height: footerY + actorBoxH + 1 }, element, ascii, false, reservedForeground)
    doc.scope(element, () => group.lines.forEach((line, y) => doc.text(group.x + 1, y, line, { role: 'text', kind: 'text' })))
  })
  diagram.actors.forEach((actor, index) => {
    if (actor.external) { owner(actor.id); return }
    const element = owner(actor.id, 'node', actor.box === undefined ? undefined : { id: generated(`box:${actor.box}`), kind: 'group' })
    const start = actorTop.has(index) ? actorTop.get(index)! + actorBoxH : participantTop + actorBoxH
    const end = (destroyCrosses.get(index)?.y ?? footerY + 1) - 1
    for (let y = start; y <= end; y++) if (!reservedForeground(llX[index]!, y)) stroke(llX[index]!, y, 5, 'line', element)
  })
  // Activations are owned spans, drawn behind opaque labels and notes. A
  // destroyed participant's activation ends with its lifeline, on the row
  // above the cross, however late it is closed.
  const activationStacks = new Map<string, Array<{ y: number; id: number }>>()
  let activationIndex = 0
  const activation = (id: string, closeY: number, enable: boolean) => {
    const stack = activationStacks.get(id) ?? []
    if (enable) stack.push({ y: closeY, id: activationIndex++ })
    else if (stack.length) {
      // An activation the creation message opens starts below the card.
      const opened = stack.pop()!, ai = actorIndex.get(id)!, x = llX[ai]! + stack.length
      const start = Math.max(opened.y, (actorTop.get(ai) ?? participantTop) + actorBoxH)
      const crossY = destroyCrosses.get(ai)?.y
      const y = crossY !== undefined && start < crossY ? Math.min(closeY, crossY - 1) : closeY
      const element = owner(generated(`activation:${opened.id}`), 'band', { id, kind: 'node' })
      doc.region(element, { x: x - 1, y: start, width: 3, height: Math.max(1, y - start + 1) })
      for (let row = start; row <= y; row++) for (const column of [x - 1, x + 1]) if (!reservedForeground(column, row)) stroke(column, row, 5, 'line', element)
    }
    activationStacks.set(id, stack)
  }
  for (const { actorId, enable, anchor } of steps) {
    if (anchor === 'footer') { activation(actorId, footerY - 1, enable); continue }
    const positioned = messages[anchor.message]!, message = diagram.messages[anchor.message]!
    activation(actorId, anchor.at === 'top' ? positioned.y : anchor.at === 'end' && message.from === message.to ? positioned.y + positioned.height : positioned.arrowY, enable)
  }
  for (const [id, stack] of activationStacks) while (stack.length) activation(id, footerY, false)
  diagram.actors.forEach((actor, index) => {
    if (actor.external) return
    const element = owner(actor.id, 'node', actor.box === undefined ? undefined : { id: generated(`box:${actor.box}`), kind: 'group' })
    const drawActor = (top: number) => {
      const width = actorWidths[index]!, lines = actorLines[index]!, x = llX[index]! - Math.floor(width / 2)
      frame({ x, y: top, width, height: actorBoxH }, element, true)
      // The label is centred inside the cue's border and bands.
      const inside = paintTerminalShapeCue(doc, { x, y: top, width, height: actorBoxH }, SEQUENCE_PARTICIPANT_CUES[actor.type], element, ascii)
      const first = inside.y + Math.floor((inside.height - lines.length) / 2)
      doc.scope(element, () => lines.forEach((line, row) => doc.text(inside.x + 1 + Math.floor((inside.width - 2 - visualWidth(line)) / 2), first + row, line, { owner: element, role: 'text', kind: 'text' })))
    }
    drawActor(actorTop.get(index) ?? participantTop)
    const cross = destroyCrosses.get(index)
    if (cross) marker(cross.x, cross.y, 'X', element)
    else drawActor(footerY)
    if (!ascii) {
      if (actor.createMessageIndex === undefined) stroke(llX[index]!, participantTop + actorBoxH - 1, 14, 'junction', element)
      if (!destroyCrosses.has(index)) stroke(llX[index]!, footerY, 11, 'junction', element)
    }
  })
  for (const positioned of messages) {
    const message = diagram.messages[positioned.index]!, self = message.from === message.to
    const element = doc.element({ id: message.id ?? generated(`message:${positioned.index}`), kind: 'edge', parent: positioned.parentId === undefined ? undefined : { id: positioned.parentId, kind: 'compartment' }, from: message.from, to: message.to })
    const style = message.lineStyle === 'dashed' ? 'dashed' : 'solid'
    const y = positioned.arrowY, from = positioned.fromX, to = positioned.toX
    // The endpoint's markers run from the lifeline contact into the line:
    // a central circle on the lifeline, then the head beside it.
    const endpoint = (x: number, row: number, start: boolean, right: boolean): void => {
      sequenceMarkers(start ? message.startHead : message.endHead, right, ascii, heads, start ? message.centralStart : message.centralEnd)
        .forEach((semantic, index) => doc.marker(x + (right ? -index : index), row, semantic, { owner: element, role: 'arrow' }))
    }
    // A creation message meets the created card's side, not its lifeline.
    const loop = positioned.loopX ?? from, creates = diagram.actors[actorIndex.get(message.to)!]!.createMessageIndex === positioned.index
    doc.port(element, { nodeId: message.from, x: loop, y, side: self || from < to ? 'R' : 'L', end: 'start', surface: loop === from ? 'lifeline' : 'frame' })
    doc.port(element, { nodeId: message.to, x: to, y: self ? y + positioned.lines.length + 1 : y, side: self || from > to ? 'R' : 'L', end: 'end', surface: creates && !self ? 'frame' : 'lifeline' })
    doc.expectMarkers(element, 'start', sequenceMarkers(message.startHead, !self && from > to, ascii, heads, message.centralStart))
    doc.expectMarkers(element, 'end', sequenceMarkers(message.endHead, !self && from < to, ascii, heads, message.centralEnd))
    if (self) {
      // The loop leaves its lifeline, or the side of the card it creates.
      const corner = loop === from ? from + 4 : loop + 3
      if (loop === from) stroke(from, y, 7, 'junction', element)
      for (let x = loop === from ? from + 1 : loop; x < corner; x++) stroke(x, y, 10, 'line', element, style)
      stroke(corner, y, 12, 'corner', element)
      for (let row = y + 1; row <= y + positioned.lines.length; row++) stroke(corner, row, 5, 'line', element, style)
      const bottom = y + positioned.lines.length + 1
      for (let x = from + 1; x < corner; x++) stroke(x, bottom, 10, 'line', element, style)
      stroke(corner, bottom, 9, 'corner', element)
      endpoint(from, bottom, false, false)
      endpoint(loop, y, true, false)
    } else {
      for (let x = Math.min(from, to) + 1; x < Math.max(from, to); x++) stroke(x, y, 10, 'line', element, style)
      endpoint(from, y, true, from > to)
      endpoint(to, y, false, from < to)
    }
    doc.scope(element, () => positioned.lines.forEach((line, index) => {
      doc.text(messageLabelX(positioned, line), positioned.y + index, line, { owner: element, role: 'text', kind: 'text' })
    }))
  }
  // Frames use measured owned bounds, including complete conditions and notes.
  for (const positioned of [...closedFrames].reverse()) {
    const element = owner(blockId(positioned.index), 'compartment', positioned.parentId === undefined ? undefined : { id: positioned.parentId, kind: 'compartment' })
    frame(positioned, element)
    paintContainerTitle(doc, 'fragment', positioned, positioned.header, element)
    positioned.dividers.forEach(divider => {
      if (diagram.blocks[positioned.index]!.type !== 'par_over') {
        for (let x = positioned.x; x < positioned.x + positioned.width; x++) stroke(x, divider.y, 10, 'line', element, ascii ? 'solid' : 'dashed')
      }
      doc.textBlock(divider.x ?? positioned.x + 1, divider.y, divider.lines, { owner: element, role: 'text', kind: 'text' })
    })
  }
  for (const positioned of notes) {
    const note = diagram.notes[positioned.index]!
    // A note annotates the participants it spans and sits with them, inside
    // their box. A note over participants in different boxes spans past
    // either box, so its first participant is target enough.
    const target = note.actorIds[0]
    const element = doc.element({
      id: note.id ?? generated(`note:${positioned.index}`), kind: 'node',
      ...(positioned.parentId === undefined ? {} : { parent: { id: positioned.parentId, kind: 'compartment' as const } }),
      ...(target === undefined ? {} : { annotationTarget: { id: target, kind: 'node' as const } }),
    })
    paintTerminalNote(doc, positioned, positioned.lines, element, ascii)
  }
  if (diagram.title) {
    const lines = wrapText(prepareDisplayText(resolveLabelContent(diagram.title, diagram.titleContent)), targetWidth)
    const titled = new TerminalDocument(Math.max(doc.width, ...lines.map(visualWidth)), doc.height + lines.length + 1)
    const element = owner('title', 'label')
    titled.scope(element, () => lines.forEach((line, y) => titled.text(Math.floor((titled.width - visualWidth(line)) / 2), y, line, { role: 'text', kind: 'text' })))
    titled.overlay(doc, 0, lines.length + 1)
    return terminalArtifact(titled, { colorMode, theme })
  }
  return terminalArtifact(doc, { colorMode, theme })
}

/** A `()` central connection keeps its head, as the SVG draws it: the circle
 * sits on the lifeline and the head points into it from the next cell. */
/** An endpoint's markers: its central circle (in the line colour), then its
 * head, drawn where the SVG's head paint (`heads`) puts colour down. */
function sequenceMarkers(head: SequenceMessageHead, right: boolean, ascii: boolean, heads: boolean, central?: boolean): TerminalMarker[] {
  const arrow: TerminalMarker[] = head === 'none' || !heads ? [] : [{ shape: head === 'filled' ? 'arrow' : head === 'open' ? 'open-arrow' : head === 'cross' ? 'sequence-cross' : head, direction: right ? 'R' : 'L', ascii }]
  return central ? [{ shape: 'circle', ascii }, ...arrow] : arrow
}

