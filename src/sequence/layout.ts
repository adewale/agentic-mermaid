import { preparePixelText } from '../shared/prepared-text.ts'
import { resolveLabelContent, type DisplayTextInput } from '../shared/display-text.ts'
import type { Message, SequenceBounds, SequenceDiagram, PositionedSequenceDiagram, PositionedActor, Lifeline, PositionedMessage, Activation, PositionedBlock, PositionedNote, PositionedBoxGroup, LifelineCross } from './types.ts'
import { SEQUENCE_SELF_LOOP, measureSequenceActorSpec, measureSequenceBlockSpec, measureSequenceMessageSpec, positionSequenceActor, positionSequenceBlock, positionSequenceMessage, resolveSequenceBlockScopes, sequenceCreatedContactInset, sequenceDestroyCrossPlacement, sequenceDividerLeadingNote, translatePositionedSequence, type SequenceBlockPlacement } from './geometry.ts'
import { getSequenceBlockBoundaries } from './parser.ts'
import { SEQUENCE_TEXT_WRAP_WIDTH } from './geometry.ts'
import type { RenderOptions } from '../types.ts'
import { FONT_SIZES, FONT_WEIGHTS, STROKE_WIDTHS, resolveRenderStyle, diagramTitleBand, positionDiagramTitle, titleOnlyCanvas } from '../styles.ts'
import type { RenderStyleDefaults, ResolvedRenderStyle } from '../styles.ts'
import { measureMultilineText } from '../text-metrics.ts'
import type { ResolvedSequenceConfig } from './config.ts'
import { resolveRoleStyle, type InternalStyleFace } from '../scene/style-registry.ts'

// ============================================================================
// Sequence diagram layout engine
//
// Custom timeline-based layout (no ELK — sequence diagrams aren't graphs).
//
// Layout strategy:
//   1. Space actors horizontally based on label widths + min gap + message/self-loop spans
//   2. Stack messages vertically in chronological order
//   3. Track activation boxes via a stack
//   4. Position blocks (loop/alt/opt) from complete painted bounds of owned elements
//   5. Position notes next to their target actors
// ============================================================================

/** Layout constants specific to sequence diagrams */
const SEQ = {
  /** Padding around the entire diagram */
  padding: 30,
  /** Minimum gap between actor centers */
  actorGap: 140,
  /** Actor box height */
  actorHeight: 40,
  /** Horizontal padding inside actor boxes */
  actorPadX: 16,
  /** Vertical space between actor boxes and first message */
  headerGap: 26,
  /** Vertical space per message row */
  messageRowHeight: 40,
  /** Extra vertical space for self-messages (they loop back) */
  selfMessageHeight: 30,
  /** Activation box width (narrow rectangle on lifeline) */
  activationWidth: 10,
  /** Block padding (loop/alt borders) */
  blockPadX: 10,
  blockPadTop: 40,
  blockPadBottom: 8,
  /** Extra vertical space before the first message in a block (room for the header label) */
  blockHeaderExtra: 28,
  /** Extra vertical space before a message at a divider boundary (room for else/and label) */
  dividerExtra: 24,
  /** Note dimensions */
  noteWidth: 60,
  notePadX: 12,
  notePadY: 6,
  noteGap: 10,
  /** `box … end` group frames: horizontal padding beyond the member actor
   *  boxes, vertical band reserved above the actors for the title, and the
   *  overhang below the lifeline ends. */
  boxPadX: 8,
  boxTitleSpace: 22,
  boxPadBottom: 8,
  /** Clearance between a message label and a box frame's edge. */
  frameLabelClearance: 4,
} as const

/** A `box … end` frame's horizontal span: its member actors plus padding,
 * widened so a title wider than the members can't clip. */
function boxFrameSpan(memberBounds: readonly SequenceBounds[], titleBlock: { width: number } | undefined): { left: number; right: number } {
  const left = Math.min(...memberBounds.map(b => b.x)) - SEQ.boxPadX
  const right = Math.max(...memberBounds.map(b => b.x + b.width)) + SEQ.boxPadX
  return { left, right: titleBlock ? Math.max(right, left + titleBlock.width + SEQ.boxPadX * 2) : right }
}

/** The centre nearest `centre` at which a label `width` wide lies within
 * [lo, hi] and `clear` away from every edge, or undefined when none does.
 * Ties go to the left. */
function clearOfEdges(lo: number, hi: number, width: number, centre: number, edges: readonly number[], clear: number): number | undefined {
  const free: Array<[number, number]> = []
  let start = lo
  for (const edge of [...edges].sort((a, b) => a - b)) {
    if (edge + clear <= start || edge - clear >= hi) continue
    if (edge - clear > start) free.push([start, edge - clear])
    start = Math.max(start, edge + clear)
  }
  if (hi > start) free.push([start, hi])
  let best: number | undefined
  for (const [a, b] of free) {
    if (b - a < width) continue
    const x = Math.min(Math.max(centre, a + width / 2), b - width / 2)
    if (best === undefined || Math.abs(x - centre) < Math.abs(best - centre)) best = x
  }
  return best
}

/** Shared by layout (sizing) and renderer (drawing) — keep it single-sourced. */
export const SEQUENCE_STYLE_DEFAULTS: RenderStyleDefaults = {
  nodeLabelFontSize: FONT_SIZES.nodeLabel,
  edgeLabelFontSize: FONT_SIZES.edgeLabel,
  groupHeaderFontSize: FONT_SIZES.edgeLabel,
  nodeLabelFontWeight: FONT_WEIGHTS.nodeLabel,
  edgeLabelFontWeight: FONT_WEIGHTS.edgeLabel,
  groupHeaderFontWeight: FONT_WEIGHTS.groupHeader,
  nodePaddingX: SEQ.actorPadX,
  nodePaddingY: SEQ.notePadY,
  nodeCornerRadius: 4,
  nodeLineWidth: STROKE_WIDTHS.outerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: SEQ.blockPadX,
  groupPaddingY: 8,
  groupLabelPaddingX: 6,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

/**
 * Lay out a parsed sequence diagram.
 * Returns a fully positioned diagram ready for SVG rendering.
 *
 * `config` carries the WIRED sequence runtime config keys (src/sequence/
 * config.ts, family-elevation-plan §Sequence item 6). Every knob defaults to
 * the historical SEQ constant, so an absent/empty config keeps default
 * geometry byte-identical.
 */
export function layoutSequenceDiagram(diagram: SequenceDiagram, options: RenderOptions = {}, config: ResolvedSequenceConfig = {}, styleFace?: Readonly<InternalStyleFace>): PositionedSequenceDiagram {
  const style = resolveRenderStyle(options, SEQUENCE_STYLE_DEFAULTS, styleFace)
  const padX = config.diagramMarginX ?? SEQ.padding
  const padY = config.diagramMarginY ?? SEQ.padding
  const minActorWidth = config.width ?? 80
  const noteGap = config.noteMargin ?? SEQ.noteGap
  const activationWidth = config.activationWidth ?? SEQ.activationWidth
  const actorRoleStyles = diagram.actors.map(actor => resolveRoleStyle(styleFace, 'actor', { category: actor.id }, { includeFallback: false }))
  const baseActorHeight = Math.max(config.height ?? SEQ.actorHeight, ...actorRoleStyles.map(role => measureMultilineText('Mg', role?.fontSize ?? style.nodeLabelFontSize, role?.fontWeight ?? style.nodeLabelFontWeight).height + (role?.paddingY ?? style.nodePaddingY) * 2))
  const defaultEdgeTextHeight = measureMultilineText('Mg', SEQUENCE_STYLE_DEFAULTS.edgeLabelFontSize, SEQUENCE_STYLE_DEFAULTS.edgeLabelFontWeight).height
  const edgeTextHeight = measureMultilineText('Mg', style.edgeLabelFontSize, style.edgeLabelFontWeight).height
  const baseRowHeight = config.messageMargin ?? SEQ.messageRowHeight
  const messageRowHeight = Math.max(baseRowHeight, baseRowHeight + edgeTextHeight - defaultEdgeTextHeight)
  const selfMessageHeight = Math.max(SEQ.selfMessageHeight, messageRowHeight - 10)
  const blockPadTop = Math.max(SEQ.blockPadTop, SEQ.blockPadTop + (style.groupHeaderFontSize - SEQUENCE_STYLE_DEFAULTS.groupHeaderFontSize) + (style.groupPaddingY - SEQUENCE_STYLE_DEFAULTS.groupPaddingY) * 2)
  // Adjacent fragments are positioned from message rows, so their leading
  // clearance must grow with the same role-driven group padding as their
  // frames. Keeping the historical fixed 28 here made an `opt` overlap the
  // preceding `alt` whenever a public Style selected roomy group geometry.
  const blockHeaderExtra = Math.max(SEQ.blockHeaderExtra, blockPadTop + style.groupPaddingY + 20 - messageRowHeight)
  if (diagram.actors.length === 0) {
    return withSequenceTitle({
      width: 0,
      height: 0,
      accessibilityTitle: diagram.accessibilityTitle,
      accessibilityDescription: diagram.accessibilityDescription,
      actors: [],
      lifelines: [],
      messages: [],
      activations: [],
      blocks: [],
      notes: [],
      boxes: [],
      destructions: [],
    }, diagram.title === undefined ? undefined : resolveLabelContent(diagram.title, diagram.titleContent), style, padX, padY)
  }

  // 1. Measure actor header specs and message specs
  const actorSpecs = diagram.actors.map((a, index) => measureSequenceActorSpec(a.wrap === undefined && config.wrap !== undefined ? { ...a, wrap: config.wrap } : a, style, actorRoleStyles[index], minActorWidth, baseActorHeight))
  const actorWidths = actorSpecs.map(spec => spec.width)

  // Build actor ID → index lookup before spacing: authored message labels and
  // self-message loops/labels are content between lifelines, so they
  // participate in the required horizontal span.
  const actorIndex = new Map<string, number>()
  for (let i = 0; i < diagram.actors.length; i++) actorIndex.set(diagram.actors[i]!.id, i)
  const messageSpecs = diagram.messages.map(message => measureSequenceMessageSpec(message.wrap === undefined && config.wrap !== undefined ? { ...message, wrap: config.wrap } : message, style, activationWidth))
  // A creation message ends where its head's ink (or its `()` circle) meets
  // the created header's painted outline, not at the lifeline under the
  // header, so the header never covers either.
  const createdContactInset = (actor: number, message: Message, side: -1 | 1, position: 'start' | 'end' = 'end'): number =>
    sequenceCreatedContactInset(diagram.actors[actor]!.type, actorSpecs[actor]!, actorRoleStyles[actor]?.lineWidth ?? style.nodeLineWidth, style,
      position === 'end' ? message.endHead : message.startHead, position === 'end' ? message.centralEnd : message.centralStart, side, position)
  const messageGapRequirements = Array.from({ length: Math.max(0, diagram.actors.length - 1) }, () => 0)
  for (let mi = 0; mi < diagram.messages.length; mi++) {
    const message = diagram.messages[mi]!
    const spec = messageSpecs[mi]!
    const from = actorIndex.get(message.from)
    const to = actorIndex.get(message.to)
    if (from === undefined || to === undefined) continue
    if (from === to) {
      // A self-message creating its participant leaves the header's side.
      const createdHeaderWidth = diagram.actors[to]!.createMessageIndex === mi ? createdContactInset(to, message, 1, 'start') : 0
      if (from < diagram.actors.length - 1) {
        messageGapRequirements[from] = Math.max(messageGapRequirements[from]!, spec.requiredSelfNeighborGap + createdHeaderWidth)
      }
      continue
    }
    const first = Math.min(from, to)
    const last = Math.max(from, to)
    const span = last - first
    const createdHeaderWidth = diagram.actors[to]!.createMessageIndex === mi ? createdContactInset(to, message, from < to ? -1 : 1) : 0
    const requiredPerGap = (spec.requiredSpanWidth + createdHeaderWidth) / span
    for (let gap = first; gap < last; gap++) {
      messageGapRequirements[gap] = Math.max(messageGapRequirements[gap]!, requiredPerGap)
    }
  }

  // Build actor center X positions with minimum gap. Authored actorMargin still
  // supplies the floor, while message and self-loop containment may enlarge it.
  const actorCenterX: number[] = []
  const placeActorCenters = (): void => {
    actorCenterX.length = 0
    let currentX = padX + actorWidths[0]! / 2
    for (let i = 0; i < diagram.actors.length; i++) {
      if (i > 0) {
        const halfWidths = (actorWidths[i - 1]! + actorWidths[i]!) / 2
        const configuredGap = config.actorMargin !== undefined ? halfWidths + config.actorMargin : Math.max(SEQ.actorGap, halfWidths + 40)
        currentX += Math.max(configuredGap, messageGapRequirements[i - 1] ?? 0)
      }
      actorCenterX.push(currentX)
    }
  }
  placeActorCenters()

  // `box … end` groups: their frames span the member actors (see 5b).
  const boxGroups = (diagram.boxes ?? []).flatMap((box, index) => {
    const memberIdxs = diagram.actors.flatMap((actor, i) => (actor.box === index ? [i] : []))
    const block = box.label ? preparePixelText(resolveLabelContent(box.label, box.labelContent), { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, ...((box.wrap ?? config.wrap) ? { maxWidth: SEQUENCE_TEXT_WRAP_WIDTH } : {}) }) : undefined
    return memberIdxs.length > 0 ? [{ box, index, memberIdxs, block }] : []
  })
  // A frame also holds what its members draw beside their lifelines: their
  // self-message labels and the notes on or over them (a note over actors of
  // one box only), so neither is drawn across a frame edge. Before messages
  // are placed these extents follow the lifeline centres where step 3 seats
  // them (a self-message label starts past its loop, which leaves a created
  // header's side); the drawn frame uses the placed labels and notes (5b),
  // so labels slid clear of these edges stay clear of the drawn ones.
  const noteBlocks = new Map(diagram.notes.map(note => [note, preparePixelText(resolveLabelContent(note.text, note.textContent), { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, ...((note.wrap ?? config.wrap) ? { maxWidth: SEQUENCE_TEXT_WRAP_WIDTH } : {}) })]))
  // A note over several actors spans both outer lifelines (padded), so its
  // ink always reaches each actor it names.
  const noteWidth = (note: (typeof diagram.notes)[number]) => {
    const own = Math.max(SEQ.noteWidth, noteBlocks.get(note)!.width + style.nodePaddingX * 2)
    if (note.position === 'left' || note.position === 'right' || note.actorIds.length < 2) return own
    const first = actorIndex.get(note.actorIds[0] ?? '') ?? 0, last = actorIndex.get(note.actorIds[note.actorIds.length - 1] ?? '') ?? first
    return Math.max(own, Math.abs(actorCenterX[last]! - actorCenterX[first]!) + style.nodePaddingX * 2)
  }
  const noteLeft = (note: (typeof diagram.notes)[number], width: number): number => {
    const first = actorIndex.get(note.actorIds[0] ?? '') ?? 0
    if (note.position === 'left') return actorCenterX[first]! - actorWidths[first]! / 2 - width - noteGap
    if (note.position === 'right') return actorCenterX[first]! + actorWidths[first]! / 2 + noteGap
    const last = note.actorIds.length > 1 ? (actorIndex.get(note.actorIds[note.actorIds.length - 1] ?? '') ?? first) : first
    return (actorCenterX[first]! + actorCenterX[last]!) / 2 - width / 2
  }
  const boxOfActor = (id: string) => diagram.actors[actorIndex.get(id) ?? -1]?.box
  const ownedNotes = (owns: (id: string) => boolean) => diagram.notes.filter(note => note.actorIds.length > 0 && note.actorIds.every(owns))
  const ownedSelfLabels = (owns: (id: string) => boolean) => diagram.messages.flatMap((message, mi) => message.from === message.to && owns(message.from) && messageSpecs[mi]!.labelMetrics.width > 0 ? [mi] : [])
  const ownedContent = (owns: (id: string) => boolean): SequenceBounds[] => [
    ...ownedSelfLabels(owns).map(mi => {
      const message = diagram.messages[mi]!, actor = actorIndex.get(message.from)!
      const start = actorCenterX[actor]! + (diagram.actors[actor]!.createMessageIndex === mi ? createdContactInset(actor, message, 1, 'start') : 0)
      return { x: start + SEQUENCE_SELF_LOOP.width + SEQUENCE_SELF_LOOP.labelPadding, y: 0, width: messageSpecs[mi]!.labelMetrics.width, height: 0 }
    }),
    ...ownedNotes(owns).map(note => { const width = noteWidth(note); return { x: noteLeft(note, width), y: 0, width, height: 0 } }),
  ]
  const frameSpans = (actorBounds: (i: number) => SequenceBounds) => boxGroups.map(({ index, memberIdxs, block }) => ({ box: index, ...boxFrameSpan([...memberIdxs.map(actorBounds), ...ownedContent(id => boxOfActor(id) === index)], block) }))
  const frameEdges = (actorBounds: (i: number) => SequenceBounds): number[] => frameSpans(actorBounds).flatMap(({ left, right }) => [left, right])
  // A frame's fill ends at its edge, so a message label across one is drawn
  // over two surfaces. A label whose centred spot crosses an edge slides
  // along its message (placed in step 3); when the message has no clear
  // spot, the gap at the frame boundary nearest its centre widens until the
  // label fits there.
  const messageLabelSpan = (mi: number, x1: number, x2: number) => {
    const spec = messageSpecs[mi]!
    const inset = (spec.requiredSpanWidth - spec.labelMetrics.width) / 2
    return { lo: Math.min(x1, x2) + inset, hi: Math.max(x1, x2) - inset, width: spec.labelMetrics.width, centre: (x1 + x2) / 2 }
  }
  for (let pass = 0; boxGroups.length > 0 && pass <= diagram.messages.length + diagram.actors.length; pass++) {
    const edges = frameEdges(i => positionSequenceActor(diagram.actors[i]!, actorSpecs[i]!, actorCenterX[i]!, 0).bounds)
    let widened = false
    for (let mi = 0; mi < diagram.messages.length; mi++) {
      const message = diagram.messages[mi]!
      const from = actorIndex.get(message.from), to = actorIndex.get(message.to)
      if (from === undefined || to === undefined || from === to || !(messageSpecs[mi]!.labelMetrics.width > 0)) continue
      const span = messageLabelSpan(mi, actorCenterX[from]!, actorCenterX[to]!)
      if (clearOfEdges(span.lo, span.hi, span.width, span.centre, edges, SEQ.frameLabelClearance) !== undefined) continue
      const first = Math.min(from, to)
      const boundaries = Array.from({ length: Math.abs(to - from) }, (_, k) => first + k)
        .filter(g => diagram.actors[g]!.box !== diagram.actors[g + 1]!.box)
      if (boundaries.length === 0) continue
      const gapMid = (g: number) => (actorCenterX[g]! + actorCenterX[g + 1]!) / 2
      const g = boundaries.reduce((best, gap) => Math.abs(gapMid(gap) - span.centre) < Math.abs(gapMid(best) - span.centre) ? gap : best)
      const lo = Math.max(span.lo, ...edges.filter(edge => edge <= gapMid(g))) + SEQ.frameLabelClearance
      const hi = Math.min(span.hi, ...edges.filter(edge => edge > gapMid(g))) - SEQ.frameLabelClearance
      const deficit = span.width - (hi - lo)
      if (!(deficit > 0)) continue
      messageGapRequirements[g] = actorCenterX[g + 1]! - actorCenterX[g]! + Math.ceil(deficit)
      widened = true
    }
    // A frame grown to hold its members' labels and notes keeps clear of the
    // next frame, and of an unboxed neighbour's header and what it draws.
    const headerBounds = (i: number) => positionSequenceActor(diagram.actors[i]!, actorSpecs[i]!, actorCenterX[i]!, 0).bounds
    const spans = new Map(frameSpans(headerBounds).map(span => [span.box, span]))
    const extent = (i: number): { left: number; right: number } => {
      const box = diagram.actors[i]!.box, span = box === undefined ? undefined : spans.get(box)
      if (span) return span
      const own = [headerBounds(i), ...ownedContent(id => id === diagram.actors[i]!.id)]
      return { left: Math.min(...own.map(b => b.x)), right: Math.max(...own.map(b => b.x + b.width)) }
    }
    for (let g = 0; g + 1 < diagram.actors.length; g++) {
      if (diagram.actors[g]!.box === diagram.actors[g + 1]!.box) continue
      const deficit = SEQ.frameLabelClearance - (extent(g + 1).left - extent(g).right)
      if (!(deficit > 0)) continue
      messageGapRequirements[g] = actorCenterX[g + 1]! - actorCenterX[g]! + Math.ceil(deficit)
      widened = true
    }
    if (!widened) break
    placeActorCenters()
  }

  // 2. Position actors at the top. `box … end` groups draw a title band above
  //    the actor boxes, so boxed diagrams reserve extra headroom for it.
  const boxTitleHeight = Math.max(SEQ.boxTitleSpace, ...boxGroups.map(group => (group.block?.height ?? 0) + 8))
  const actorY = padY + (boxGroups.length > 0 ? boxTitleHeight + 6 : 0)
  const actors: PositionedActor[] = diagram.actors.map((a, i) => positionSequenceActor(a, actorSpecs[i]!, actorCenterX[i]!, actorY))
  const placedFrameEdges = frameEdges(i => actors[i]!.bounds)

  // Top-row (non-created) actors determine where the message timeline begins.
  // Icon participants and multiline participants extend below `actorY + baseActorHeight`,
  // so `headerBottom` uses their complete painted header bounds.
  const topRowHeaderBottoms = diagram.actors.flatMap((a, i) => {
    if (a.createMessageIndex !== undefined && a.createMessageIndex < diagram.messages.length) return []
    const bounds = actors[i]!.bounds
    return [bounds.y + bounds.height]
  })
  const headerBottom = topRowHeaderBottoms.length > 0 ? Math.max(...topRowHeaderBottoms) : actorY + baseActorHeight

  // 3. Stack messages vertically
  let messageY = headerBottom + SEQ.headerGap
  const messages: PositionedMessage[] = []

  const blockScopes = resolveSequenceBlockScopes(diagram)
  const blockSpecs = diagram.blocks.map(block => measureSequenceBlockSpec({ ...block, wrap: block.wrap ?? config.wrap, dividers: block.dividers.map(divider => ({ ...divider, wrap: divider.wrap ?? config.wrap })) }, style, blockPadTop, blockHeaderExtra, SEQ.dividerExtra, edgeTextHeight))
  const boundaries = getSequenceBlockBoundaries(diagram)

  // Pre-scan blocks to determine which message indices need extra vertical
  // space for block headers (including stacked nested headers) or divider labels.
  const extraSpaceBefore = new Map<number, number>()
  const blocksStartingAt = new Map<number, number[]>()
  const blocksStartingAtNote = new Map<number, number[]>()
  const parentBlock = new Map<number, number>()
  const dividersStartingAtNote = new Map<number, number>()
  for (let bi = 0; bi < diagram.blocks.length; bi++) {
    const block = diagram.blocks[bi]!
    const startList = blocksStartingAt.get(block.startIndex) ?? []
    startList.push(bi)
    blocksStartingAt.set(block.startIndex, startList)
    const scope = blockScopes[bi]!
    const firstNote = scope.noteIndices[0]
    if (firstNote !== undefined) {
      const noteList = blocksStartingAtNote.get(firstNote) ?? []
      noteList.push(bi)
      blocksStartingAtNote.set(firstNote, noteList)
    }
    for (const ci of scope.childBlockIndices) parentBlock.set(ci, bi)

  }

  const openedBlocks = new Set<number>()
  const anchoredSections = new Set<number>()
  if (boundaries) {
    const openingNoteIndices = new Map(boundaries.filter(boundary => boundary.kind === 'open').map(boundary => [boundary.blockIndex, boundary.noteIndex]))
    for (let bi = 0; bi < diagram.blocks.length; bi++) {
      const block = diagram.blocks[bi]!
      const scope = blockScopes[bi]!
      const childSections = new Set(scope.childSectionIndices)
      let messageStart = block.startIndex
      let noteStart = openingNoteIndices.get(bi)!
      for (let section = 0; section <= block.dividers.length; section++) {
        const messageEnd = block.dividers[section]?.index ?? scope.endMessageExclusive
        const noteEnd = scope.dividerNoteIndices[section] ?? scope.endNoteExclusive
        if (messageStart === messageEnd && noteStart === noteEnd && !childSections.has(section)) anchoredSections.add(bi)
        messageStart = messageEnd
        noteStart = noteEnd
      }
      if (scope.childBlockIndices.some(ci => diagram.blocks[ci]!.startIndex === blockScopes[ci]!.endMessageExclusive && blockScopes[ci]!.noteIndices.length === 0)) anchoredSections.add(bi)
    }
    // A child's reserved header also needs a real boundary for its enclosing
    // section; otherwise the parent could pull its divider above earlier work.
    // Children precede parents, so one pass propagates through every ancestor.
    for (let bi = 0; bi < diagram.blocks.length; bi++) {
      const parent = parentBlock.get(bi)
      if (anchoredSections.has(bi) && parent !== undefined) anchoredSections.add(parent)
    }
  }
  const openingBlocks = (messageIndex: number): number[] => (blocksStartingAt.get(messageIndex) ?? [])
    .filter(bi => !openedBlocks.has(bi) && blockScopes[bi]!.endMessageExclusive > messageIndex)
  const headerSpace = (indices: readonly number[]): number => indices.length === 0 ? 0
    : blockSpecs[indices[0]!]!.blockHeaderExtra + indices.slice(1).reduce((sum, bi) => sum + blockSpecs[bi]!.enclosingHeaderStep, 0)

  for (let bi = 0; bi < diagram.blocks.length; bi++) {
    if (anchoredSections.has(bi) || diagram.blocks[bi]!.type === 'par_over') continue
    const spec = blockSpecs[bi]!
    const scope = blockScopes[bi]!
    for (const [di, divSpec] of spec.dividers.entries()) {
      const leadingNote = sequenceDividerLeadingNote(diagram.blocks[bi]!, scope, diagram, di)
      if (leadingNote !== undefined) {
        dividersStartingAtNote.set(leadingNote, Math.max(dividersStartingAtNote.get(leadingNote) ?? 0, divSpec.noteContentOffset))
        continue
      }
      if (divSpec.index >= scope.endMessageExclusive) continue
      let required = divSpec.requiredExtraBefore
      for (const ci of scope.childBlockIndices) {
        if (diagram.blocks[ci]?.startIndex === divSpec.index) {
          required += blockSpecs[ci]!.blockHeaderExtra
        }
      }
      const prevDiv = extraSpaceBefore.get(divSpec.index) ?? 0
      extraSpaceBefore.set(divSpec.index, Math.max(prevDiv, required))
    }
  }

  // Pre-scan actor lifecycles: a `create` message row hosts the created
  // actor's header box (centered on the message it receives), so it needs half
  // a box of clearance above and the remaining header extent below; an actor a
  // stacked `create` binds to a message it does not receive starts just below
  // that message instead. A `destroy` message row ends the lifeline.
  const createAtIndex = new Map<number, number[]>()
  const destroyAtIndex = new Map<number, string[]>()
  const destroyYByActor = new Map<string, number>()
  for (let ai = 0; ai < diagram.actors.length; ai++) {
    const a = diagram.actors[ai]!
    if (a.createMessageIndex !== undefined && a.createMessageIndex < diagram.messages.length) {
      const list = createAtIndex.get(a.createMessageIndex) ?? []
      list.push(ai)
      createAtIndex.set(a.createMessageIndex, list)
    }
    if (a.destroyMessageIndex !== undefined && a.destroyMessageIndex < diagram.messages.length) {
      const list = destroyAtIndex.get(a.destroyMessageIndex) ?? []
      list.push(a.id)
      destroyAtIndex.set(a.destroyMessageIndex, list)
    }
  }

  // Pre-group notes by the message index they follow, along with their original
  // note index so block scope ownership stays aligned.
  const notesByAfterIndex = new Map<number, Array<{ note: (typeof diagram.notes)[number]; index: number }>>()
  for (let ni = 0; ni < diagram.notes.length; ni++) {
    const note = diagram.notes[ni]!
    const list = notesByAfterIndex.get(note.afterIndex) ?? []
    list.push({ note, index: ni })
    notesByAfterIndex.set(note.afterIndex, list)
  }
  const positionedNotes: PositionedNote[] = new Array(diagram.notes.length)

  // Track activation stack per actor: array of { startY, depth } objects
  const activationStacks = new Map<string, { startY: number; depth: number }[]>()
  const activations: Activation[] = []
  const nestingOffset = 4 // Horizontal offset per nesting level
  // Events applied where the previous message ends, and events applied at the
  // next message's row (SequenceActivationEvent.anchor).
  const activationEvents = new Map<number, NonNullable<SequenceDiagram['activationEvents']>>()
  const nextMessageEvents = new Map<number, NonNullable<SequenceDiagram['activationEvents']>>()
  for (const event of diagram.activationEvents ?? []) {
    const byBoundary = event.anchor === 'next-message' ? nextMessageEvents : activationEvents
    const list = byBoundary.get(event.messageIndex) ?? []
    list.push(event)
    byBoundary.set(event.messageIndex, list)
  }
  const activate = (actorId: string, y: number): void => {
    const stack = activationStacks.get(actorId) ?? []
    stack.push({ startY: y, depth: stack.length })
    activationStacks.set(actorId, stack)
  }
  // A destroyed actor's activation ends with its lifeline, at the cross,
  // however late it is closed. One opened on the destroy message's row
  // therefore has no extent and, like any activation closed on the row that
  // opened it, is not drawn. An activation starts no higher than the
  // lifeline, below the header: one the creation message opens would
  // otherwise run through the created header.
  const deactivate = (actorId: string, closeY: number): void => {
    const stack = activationStacks.get(actorId)
    if (!stack || stack.length === 0) return
    const idx = actorIndex.get(actorId)
    const opened = stack.pop()!, depth = opened.depth
    const startY = idx === undefined ? opened.startY : Math.max(opened.startY, actors[idx]!.bounds.y + actors[idx]!.bounds.height)
    const crossY = destroyYByActor.get(actorId)
    const y = crossY !== undefined && startY <= crossY ? Math.min(closeY, crossY) : closeY
    if (idx === undefined || y <= startY) return
    activations.push({
      actorId,
      x: actorCenterX[idx]! - activationWidth / 2 + depth * nestingOffset,
      topY: startY,
      bottomY: y,
      width: activationWidth,
    })
  }
  const applyActivationEvents = (boundary: number, y: number, byBoundary = activationEvents): void => {
    for (const event of byBoundary.get(boundary) ?? []) {
      if (event.kind === 'activate') activate(event.actorId, y)
      else deactivate(event.actorId, y)
    }
  }

  const positionNote = (note: (typeof diagram.notes)[number], noteY: number): PositionedNote => {
    const block = noteBlocks.get(note)!
    const noteW = noteWidth(note)
    const noteH = block.height + style.nodePaddingY * 2
    const noteX = noteLeft(note, noteW)
    return {
      text: note.text,
      block,
      x: noteX,
      y: noteY,
      width: noteW,
      height: noteH,
      position: note.position,
      actors: note.actorIds,
    }
  }

  // Complete a fragment as soon as its lexical content has been positioned.
  // The timeline and renderer consume this same geometry; neither predicts a
  // closing border from message counts or a fixed amount of note padding.
  const blocks: PositionedBlock[] = new Array(diagram.blocks.length)
  const placements: SequenceBlockPlacement[] = []
  let completedBottom = Number.NEGATIVE_INFINITY
  let contentBottom = headerBottom
  let reservedBottom = Number.NEGATIVE_INFINITY
  let nextNoteIndex = 0
  let nextBlockIndex = 0
  let nextBoundaryIndex = 0
  let overlayEpoch = 0
  // Each overlay branch starts at one shared timeline origin. Finished
  // branches retain their ink as obstacles and join at their greatest extent.
  const overlays = new Map<number, {
    messageY: number; contentBottom: number; completedBottom: number; reservedBottom: number
    bottom: number; messageEnd: number; noteEnd: number; priorChildren: number[]
  }>()
  const overlayClearance = (bounds: SequenceBounds, messageIndex?: number, noteIndex?: number): number => {
    let shift = 0
    const obstacles: SequenceBounds[] = []
    for (const [bi, state] of overlays) {
      const block = diagram.blocks[bi]!
      for (let i = block.startIndex; i < state.messageEnd; i++) if (messages[i]) obstacles.push(messages[i]!.bounds)
      for (const i of blockScopes[bi]!.noteIndices) if (i < state.noteEnd && positionedNotes[i]) obstacles.push(positionedNotes[i]!)
      for (const i of state.priorChildren) if (blocks[i]) obstacles.push(blocks[i]!)
      for (const [di, divider] of block.dividers.entries()) {
        const spec = blockSpecs[bi]!.dividers[di]!
        if (!divider.label) continue
        const leading = sequenceDividerLeadingNote(block, blockScopes[bi]!, diagram, di)
        const priorContent = leading !== undefined && leading < state.noteEnd ? positionedNotes[leading]
          : leading === undefined && divider.index < state.messageEnd ? messages[divider.index]?.bounds : undefined
        if (priorContent) obstacles.push({ x: priorContent.x, y: priorContent.y - spec.metrics.height - 8, width: spec.metrics.width, height: spec.metrics.height })
        if ((leading === undefined && messageIndex === divider.index) || (leading !== undefined && noteIndex === leading)) {
          const height = spec.metrics.height + 8
          bounds = { x: bounds.x, y: bounds.y - height, width: Math.max(bounds.width, spec.metrics.width), height: bounds.height + height }
        }
      }
    }
    // Each move passes the bottom of at least one finite obstacle.
    for (let pass = 0; pass <= obstacles.length; pass++) {
      const hit = obstacles.find(other => bounds.x < other.x + other.width + 8 && bounds.x + bounds.width + 8 > other.x
        && bounds.y + shift < other.y + other.height + 8 && bounds.y + bounds.height + shift + 8 > other.y)
      if (!hit) break
      shift = hit.y + hit.height + 8 - bounds.y
    }
    return shift
  }
  const reserveFrame = (bi: number): void => {
    const ancestors: number[] = []
    for (let current: number | undefined = bi; current !== undefined && !openedBlocks.has(current); current = parentBlock.get(current)) ancestors.push(current)
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const current = ancestors[i]!
      const top = Math.max(contentBottom, completedBottom, reservedBottom) + 8
      placements[current] = { top, dividerY: [] }
      openedBlocks.add(current)
      contentBottom = reservedBottom = top + blockSpecs[current]!.enclosingHeaderStep
    }
  }
  const completeBlock = (bi: number): void => {
    const block = diagram.blocks[bi]!
    const scope = blockScopes[bi]!
    const top = placements[bi]?.top
    const anchorY = top !== undefined && block.startIndex === scope.endMessageExclusive && scope.noteIndices.length === 0
      ? top + blockSpecs[bi]!.blockPadTop
      : positionedNotes[scope.noteIndices[0] ?? -1]?.y ?? messageY
    openedBlocks.add(bi)
    const positioned = positionSequenceBlock(block, blockSpecs[bi]!, scope, diagram, actorIndex, actors, messages, positionedNotes, blocks, style, edgeTextHeight, anchorY, placements[bi])
    blocks[bi] = positioned
    completedBottom = Math.max(completedBottom, positioned.y + positioned.height)
    const overlay = overlays.get(bi)
    if (overlay) {
      contentBottom = Math.max(contentBottom, overlay.bottom, completedBottom)
      messageY = Math.max(messageY, contentBottom + messageRowHeight / 2)
      overlays.delete(bi)
    }
  }
  const completeBlocks = (): void => {
    // Consume source boundaries in lexical order. Message/note cursors alone
    // cannot distinguish several empty siblings or sections at one boundary.
    if (boundaries) {
      while (nextBoundaryIndex < boundaries.length) {
        const boundary = boundaries[nextBoundaryIndex]!
        if (boundary.messageIndex > messages.length || boundary.noteIndex > nextNoteIndex) break
        const bi = boundary.blockIndex
        if (boundary.kind === 'open' && anchoredSections.has(bi)) reserveFrame(bi)
        if (boundary.kind === 'open' && diagram.blocks[bi]!.type === 'par_over') {
          reserveFrame(bi)
          const branchHeaderSpace = Math.max(0, ...blockSpecs[bi]!.dividers.map(divider => divider.noteContentOffset))
          reservedBottom += branchHeaderSpace
          contentBottom = reservedBottom
          messageY = Math.max(messageY, reservedBottom + messageRowHeight / 2)
          overlays.set(bi, { messageY, contentBottom, completedBottom, reservedBottom, bottom: contentBottom,
            messageEnd: diagram.blocks[bi]!.startIndex, noteEnd: boundary.noteIndex, priorChildren: [] })
          overlayEpoch++
        }
        if (boundary.kind === 'divider') {
          const overlay = overlays.get(bi)
          if (overlay) {
            overlay.bottom = Math.max(overlay.bottom, contentBottom, completedBottom, reservedBottom)
            overlay.messageEnd = boundary.messageIndex
            overlay.noteEnd = boundary.noteIndex
            overlay.priorChildren = blockScopes[bi]!.childBlockIndices.filter(index => blocks[index])
            ;({ messageY, contentBottom, completedBottom, reservedBottom } = overlay)
            overlayEpoch++
            nextBoundaryIndex++
            continue
          }
          const divSpec = blockSpecs[bi]!.dividers[boundary.dividerIndex!]!
          const y = Math.max(contentBottom, completedBottom, reservedBottom) + 8
          if (anchoredSections.has(bi)) {
            placements[bi]!.dividerY[boundary.dividerIndex!] = y
            contentBottom = reservedBottom = y + divSpec.noteContentOffset
          } else {
            // Even a message-bearing section follows the complete painted
            // content of its predecessor, including completed child frames.
            reservedBottom = y + divSpec.noteContentOffset
          }
        }
        if (boundary.kind === 'close') completeBlock(bi)
        nextBoundaryIndex++
      }
      return
    }
    // Structural diagram literals have no lexical side data; their inclusive
    // message intervals remain the best available completion boundary.
    while (nextBlockIndex < diagram.blocks.length) {
      const bi = nextBlockIndex
      const scope = blockScopes[bi]!
      if (scope.endMessageExclusive > messages.length || scope.endNoteExclusive > nextNoteIndex) break
      completeBlock(bi)
      nextBlockIndex++
    }
  }
  const placeNotes = (afterIndex: number, initialY: number): void => {
    let noteY = initialY
    for (const { note, index } of notesByAfterIndex.get(afterIndex) ?? []) {
      const epoch = overlayEpoch
      completeBlocks()
      if (epoch !== overlayEpoch) noteY = messageY
      noteY = Math.max(noteY, completedBottom + 8, reservedBottom)
      for (const bi of blocksStartingAtNote.get(index) ?? []) {
        const top = placements[bi]?.top
        if (top !== undefined) noteY = Math.max(noteY, top + blockSpecs[bi]!.contentTopPadding)
      }
      const opening = (blocksStartingAtNote.get(index) ?? []).filter(bi => !openedBlocks.has(bi))
      const sectionInset = dividersStartingAtNote.get(index) ?? 0
      if (opening.length > 0 || sectionInset > 0) {
        const topInset = sectionInset + (opening.length > 0 ? blockSpecs[opening[0]!]!.contentTopPadding + opening.slice(1).reduce((sum, bi) => sum + blockSpecs[bi]!.enclosingHeaderStep, 0) : 0)
        noteY = Math.max(noteY, Math.max(contentBottom, completedBottom) + 8 + topInset)
        for (const bi of opening) openedBlocks.add(bi)
      }
      let positioned = positionNote(note, noteY)
      const clearance = overlayClearance(positioned, undefined, index)
      if (clearance > 0) { noteY += clearance; positioned = positionNote(note, noteY) }
      positionedNotes[index] = positioned
      contentBottom = Math.max(contentBottom, positioned.y + positioned.height)
      nextNoteIndex = index + 1
      noteY = positioned.y + positioned.height + 4
    }
    if (notesByAfterIndex.has(afterIndex)) messageY = Math.max(messageY, noteY + messageRowHeight / 2)
  }

  placeNotes(-1, messageY)

  for (let msgIdx = 0; msgIdx < diagram.messages.length; msgIdx++) {
    const msg = diagram.messages[msgIdx]!
    const msgSpec = messageSpecs[msgIdx]!
    const fromIdx = actorIndex.get(msg.from) ?? 0
    const toIdx = actorIndex.get(msg.to) ?? 0
    const isSelf = msg.from === msg.to

    // Add extra vertical space if this message sits below a block header,
    // divider, or has multi-line label text above the arrow shaft.
    completeBlocks()
    const opening = openingBlocks(msgIdx)
    let extra = Math.max(extraSpaceBefore.get(msgIdx) ?? 0, headerSpace(opening))
    const createdHere = createAtIndex.get(msgIdx)
    const receivesCreation = (ai: number): boolean => diagram.actors[ai]!.id === msg.to
    for (const ai of createdHere?.filter(receivesCreation) ?? []) {
      const topHalf = actors[ai]!.height / 2
      extra = extra > 0 ? extra + Math.max(0, topHalf - 12) : topHalf + 8
    }
    messageY += extra + msgSpec.extraAboveHeight
    const centerX1 = actorCenterX[fromIdx]!
    const centerX2 = actorCenterX[toIdx]!
    const createdHeader = diagram.actors[toIdx]!.createMessageIndex === msgIdx
    // A creation message meets the header's outline; later messages use the
    // lifeline. Ending at its centre puts the head under the header.
    const x2 = createdHeader && !isSelf ? centerX2 - Math.sign(centerX2 - centerX1) * createdContactInset(toIdx, msg, centerX1 < centerX2 ? -1 : 1) : centerX2
    // A self-message that creates its participant leaves the header's right
    // side and returns to the lifeline below the header, clear of it by the
    // return head's half-height and 4.
    const x1 = createdHeader && isSelf ? centerX1 + createdContactInset(toIdx, msg, 1, 'start') : centerX1
    const header = actors[toIdx]!
    const loopHeight = createdHeader && isSelf
      ? Math.max(SEQUENCE_SELF_LOOP.height, Math.ceil(header.bounds.y + header.bounds.height - header.y - header.height / 2 + msgSpec.markerHalfHeight + 4))
      : SEQUENCE_SELF_LOOP.height
    const positionRow = (): PositionedMessage => {
      const span = isSelf ? undefined : messageLabelSpan(msgIdx, x1, x2)
      const labelX = span && span.width > 0 ? clearOfEdges(span.lo, span.hi, span.width, span.centre, placedFrameEdges, SEQ.frameLabelClearance) : undefined
      const positioned = positionSequenceMessage(msg, msgSpec, style, x1, x2, messageY, loopHeight, labelX)
      messages[msgIdx] = positioned
      // Created headers must have their real position before fragment geometry
      // is completed, including icon labels extending below the message row.
      for (const ai of createdHere ?? []) {
        const top = receivesCreation(ai) ? messageY - actors[ai]!.height / 2 : positioned.bounds.y + positioned.bounds.height + 8
        actors[ai] = positionSequenceActor(diagram.actors[ai]!, actorSpecs[ai]!, actorCenterX[ai]!, top)
      }
      return positioned
    }
    let positionedMsg = positionRow()
    let firstPaintedY = positionedMsg.bounds.y
    let anchorShift = 0
    const openingSet = new Set(opening)
    const previewIndices = (blocksStartingAt.get(msgIdx) ?? []).filter(bi => openingSet.has(bi) || (placements[bi]?.top !== undefined && !blocks[bi]))
    if (previewIndices.length > 0) {
      // Preview the opening boundary using the same fragment primitive as the
      // completed frame, including real first-row created actor extents.
      // Seed only needed direct children; never copy the whole block array.
      const preview: PositionedBlock[] = []
      for (const bi of previewIndices) {
        for (const ci of blockScopes[bi]!.childBlockIndices) if (blocks[ci]) preview[ci] = blocks[ci]!
        preview[bi] = positionSequenceBlock(diagram.blocks[bi]!, blockSpecs[bi]!, blockScopes[bi]!, diagram, actorIndex, actors, messages, positionedNotes, preview, style, edgeTextHeight, messageY, placements[bi])
        const reservedTop = placements[bi]?.top
        if (reservedTop !== undefined) anchorShift = Math.max(anchorShift, reservedTop - preview[bi]!.y)
        else firstPaintedY = Math.min(firstPaintedY, preview[bi]!.y)
      }
    }
    const boundaryBottom = opening.length > 0 ? Math.max(contentBottom, completedBottom, reservedBottom) : Math.max(completedBottom, reservedBottom)
    const shift = Math.max(0, anchorShift, boundaryBottom + (opening.length > 0 ? 8 : 0) - firstPaintedY)
    if (shift > 0) {
      messageY += shift
      positionedMsg = positionRow()
    }
    const overlayShift = overlayClearance(positionedMsg.bounds, msgIdx)
    if (overlayShift > 0) { messageY += overlayShift; positionedMsg = positionRow() }
    for (const bi of opening) openedBlocks.add(bi)
    contentBottom = Math.max(contentBottom, positionedMsg.bounds.y + positionedMsg.bounds.height,
      ...(createdHere ?? []).map(ai => actors[ai]!.bounds.y + actors[ai]!.bounds.height))
    // A standalone activate/deactivate applies where the message before it
    // ends, as the `+`/`-` arrow suffix does; commands ahead of every message
    // anchor to the first.
    if (msgIdx === 0) applyActivationEvents(0, messageY)
    applyActivationEvents(msgIdx, messageY, nextMessageEvents)

    // A destroyed lifeline ends at its cross, just below the message's last
    // contact (a self-message's return), and nothing follows on it.
    const destroyedHere = destroyAtIndex.get(msgIdx)
    const cross = destroyedHere ? sequenceDestroyCrossPlacement(positionedMsg, style) : undefined
    if (destroyedHere && cross) {
      for (const id of destroyedHere) destroyYByActor.set(id, cross.y)
      contentBottom = Math.max(contentBottom, cross.bottom)
    }

    if (msg.activate) activate(msg.to, messageY)
    if (msg.deactivate) deactivate(msg.from, messageY)

    const selfLoopAdvance = isSelf ? Math.max(selfMessageHeight + loopHeight - SEQUENCE_SELF_LOOP.height, Math.ceil(msgSpec.labelMetrics.height) + 10) : 0
    // Standalone commands after this message apply below its full extent,
    // including a self-message loop.
    applyActivationEvents(msgIdx + 1, messageY + selfLoopAdvance)
    messageY += isSelf ? selfLoopAdvance + messageRowHeight : messageRowHeight
    // The cross extends the row: later rows, dividers and notes start below it.
    if (cross) messageY += Math.ceil(cross.bottom - cross.contactY)

    // Clearance below a create row for the part of each created actor's header
    // below the row (including below-icon labels for created icon participants).
    if (createdHere) {
      // A self-message's loop already returns below its own created header.
      const createdBottomClearance = Math.max(0,
        ...createdHere.map(ai => actors[ai]!.bounds.y + actors[ai]!.bounds.height - positionedMsg.y - (receivesCreation(ai) ? selfLoopAdvance : 0)),
      )
      messageY += createdBottomClearance
    }

    const noteFloor = createdHere || cross ? contentBottom + 8 : positionedMsg.y + selfLoopAdvance + 14
    placeNotes(msgIdx, noteFloor)
  }
  completeBlocks()

  const activationTailY = Math.max(messages[messages.length - 1]?.y ?? messageY, messageY - messageRowHeight / 2)
  if (diagram.messages.length === 0) applyActivationEvents(0, activationTailY)
  applyActivationEvents(diagram.messages.length, activationTailY, nextMessageEvents)

  // Close any unclosed activations at the lifeline tail.
  for (const [actorId, stack] of activationStacks) {
    while (stack.length > 0) deactivate(actorId, activationTailY)
  }

  // Completed fragments are reused unchanged by all output projections.
  for (const actor of actors) if (diagram.actors[actorIndex.get(actor.id)!]?.external) actor.external = true
  for (const [index, message] of messages.entries()) {
    const source = diagram.messages[index]!
    if (source.id !== undefined) message.id = source.id
    if (source.parentId !== undefined) message.parentId = source.parentId
  }
  for (const [index, block] of blocks.entries()) {
    const source = diagram.blocks[index]!
    if (source.id !== undefined) block.id = source.id
    if (source.parentId !== undefined) block.parentId = source.parentId
  }
  for (const [index, note] of positionedNotes.entries()) {
    const source = diagram.notes[index]
    if (note && source?.id !== undefined) note.id = source.id
    if (note && source?.parentId !== undefined) note.parentId = source.parentId
  }
  const notes = positionedNotes.filter((n): n is PositionedNote => n !== undefined)

  const maxBlockBottom = blocks.reduce((max, b) => Math.max(max, b.y + b.height), 0)
  if (maxBlockBottom > 0) {
    messageY = Math.max(messageY, maxBlockBottom + 8)
  }

  // 5b. Box group frames: span the member actors horizontally (plus padding)
  //     and run from the title band above the actor boxes to just below the
  //     lifeline ends, so the group visibly owns its lifelines.
  const lifelineBottom = messageY // lifelines end here (see step 7)
  const boxes: PositionedBoxGroup[] = boxGroups.map(({ box, index, memberIdxs, block }) => {
    const owns = (id: string) => boxOfActor(id) === index
    const content = [
      ...ownedSelfLabels(owns).flatMap(mi => messages[mi] ? [messages[mi]!.labelPosition.bounds] : []),
      ...ownedNotes(owns).flatMap(note => positionedNotes[diagram.notes.indexOf(note)] ?? []),
    ]
    const { left, right } = boxFrameSpan([...memberIdxs.map(i => actors[i]!.bounds), ...content], block)
    const top = padY
    return {
      label: box.label,
      block,
      labelY: padY + boxTitleHeight / 2,
      color: box.color,
      x: left,
      y: top,
      width: right - left,
      height: lifelineBottom + SEQ.boxPadBottom - top,
    }
  })

  // 6. Bounding-box post-processing
  //
  // Compute the true bounding box across all positioned elements using their
  // complete painted bounds, then shift everything right if anything extends
  // left of the desired padding margin and expand the width to fit.
  const diagramBottom = messageY + padY

  let globalMinX: number = padX
  let globalMaxX = 0
  for (const a of actors) {
    const b = a.bounds
    globalMinX = Math.min(globalMinX, b.x)
    globalMaxX = Math.max(globalMaxX, b.x + b.width)
  }
  for (const b of blocks) {
    globalMinX = Math.min(globalMinX, b.x)
    globalMaxX = Math.max(globalMaxX, b.x + b.width)
  }
  for (const n of notes) {
    globalMinX = Math.min(globalMinX, n.x)
    globalMaxX = Math.max(globalMaxX, n.x + n.width)
  }
  for (const b of boxes) {
    globalMinX = Math.min(globalMinX, b.x)
    globalMaxX = Math.max(globalMaxX, b.x + b.width)
  }
  for (const act of activations) {
    globalMinX = Math.min(globalMinX, act.x)
    globalMaxX = Math.max(globalMaxX, act.x + act.width)
  }
  for (const m of messages) {
    globalMinX = Math.min(globalMinX, m.bounds.x)
    const rightSafety = m.isSelf && m.label ? 8 : 0
    globalMaxX = Math.max(globalMaxX, m.bounds.x + m.bounds.width + rightSafety)
  }

  // If elements extend left of the desired padding, shift everything right
  const shiftX = globalMinX < padX ? padX - globalMinX : 0
  if (shiftX > 0) {
    translatePositionedSequence(
      {
        actors,
        messages,
        blocks,
        notes,
        boxes,
        activations,
        lifelines: [],
        destructions: [],
      },
      shiftX,
      0,
    )
    for (let i = 0; i < actorCenterX.length; i++) actorCenterX[i]! += shiftX
  }

  // 7. Calculate final lifelines (after shift so X positions are correct).
  //    Lifelines start below the complete painted actor header bounds;
  //    destroyed actors' lifelines end at the destroy message with an X cross.
  const lifelines: Lifeline[] = diagram.actors.map((a, i) => {
    const actor = actors[i]!
    const topY = actor.bounds.y + actor.bounds.height
    return {
      actorId: a.id,
      x: actorCenterX[i]!,
      topY,
      bottomY: destroyYByActor.get(a.id) ?? diagramBottom - padY,
    }
  })
  const destructions: LifelineCross[] = diagram.actors
    .filter(a => destroyYByActor.has(a.id))
    .map(a => ({
      actorId: a.id,
      x: actorCenterX[actorIndex.get(a.id)!]!,
      y: destroyYByActor.get(a.id)!,
    }))

  // 8. Calculate diagram dimensions from the bounding box
  const diagramWidth = globalMaxX + shiftX + padX
  const diagramHeight = diagramBottom

  return withSequenceTitle(
    {
      width: Math.max(diagramWidth, 200),
      height: Math.max(diagramHeight, 100),
      accessibilityTitle: diagram.accessibilityTitle,
      accessibilityDescription: diagram.accessibilityDescription,
      actors,
      lifelines,
      messages,
      activations,
      blocks,
      notes,
      boxes,
      destructions,
    },
    diagram.title === undefined ? undefined : resolveLabelContent(diagram.title, diagram.titleContent),
    style,
    padX,
    padY,
  )
}

/** The diagram's title takes a band above everything the layout placed. */
function withSequenceTitle(positioned: PositionedSequenceDiagram, title: DisplayTextInput | undefined, style: ResolvedRenderStyle, padX: number, padY: number): PositionedSequenceDiagram {
  const band = diagramTitleBand(title, style)
  if (!band) return positioned
  if (positioned.width === 0 && positioned.height === 0) return { ...positioned, ...titleOnlyCanvas(band, padX, padY) }
  const dy = band.height
  translatePositionedSequence(positioned, 0, dy)
  const width = Math.max(positioned.width, band.width + 2 * padX)
  return {
    ...positioned,
    width,
    height: positioned.height + dy,
    title: positionDiagramTitle(band, width, padY),
  }
}
