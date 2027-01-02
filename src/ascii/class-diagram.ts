import { joinUnmarkedEnds } from './draw.ts'
import { paintContainerTitle } from './container-title.ts'
import { classRoutesDecision, classLinkFooterText, namespaceHeaderLabel } from './class-route-contract.ts'
// Class layout keeps integer cards, endpoint demand and label rectangles
// authoritative before emitting owned terminal primitives.
import { classRelationshipLineStyle, readClassDrawingLines } from '../class/parser.ts'
import { memberToString } from '../class/text.ts'
import type { ClassNamespace, ClassNode, ClassRelationship, RelationshipType } from '../class/types.ts'
import { displayText, normalizeBrTags } from '../multiline-utils.ts'
import { compareCodePointStrings } from '../shared/deterministic-order.ts'
import { type DisplayTextInput, resolveLabelContent } from '../shared/display-text.ts'
import { checkAllClassLikeAuthoredStyles } from '../shared/style-props.ts'
import { allocateChannelledBoxRoutes, bipartiteBuses, boxCaptionSpan, type BusChoice, TerminalBoxRouteUnavailable, BOX_ROUTE_APPROACH_DISTANCE, type BoxRelation, type BoxSide, boxFaceDemands, boxFaceSizes, paintClassLikeCard, paintBoxBus, paintBoxBusText, paintBoxRoute, paintBoxText, renderWithBuses, reverseBoxes, type TerminalBox } from './class-like-layout.ts'
import { terminalIds } from './identity.ts'
import { type TerminalArtifact, terminalArtifact } from './terminal-artifact.ts'
import { TerminalDocument, type TerminalMarker, type TerminalOwner, oppositeTerminalSide } from './terminal-document.ts'
import { faceSize, paintTerminalFrame, paintTerminalNote } from './terminal-geometry.ts'
import { TERMINAL_NOTE_CONNECTOR_STYLE } from './terminal-route.ts'
import type { AsciiConfig, AsciiTheme, ColorMode } from './types.ts'
import { visualWidth } from './width.ts'
import { terminalKeyword, wrapText } from './wrap.ts'
import { TerminalWorkLimitError } from './terminal-limits.ts'
import { drawableLinkTarget } from '../output-security.ts'
import { graphMarkerInk } from '../shared/edge-ink.ts'

interface PlacedClass extends TerminalBox {
  cls: ClassNode
  sections: string[][]
}
interface PlacedNamespace extends TerminalBox {
  labelLines: string[]
  parentId?: string
  members: string[]
  depth: number
}

function classSections(cls: ClassNode, width?: number): string[][] {
  const header = [...(cls.annotation === undefined ? [] : wrapText(terminalKeyword(cls.annotation), width)), ...wrapText(displayText(resolveLabelContent(cls.label, cls.labelContent)), width)]
  const attrs = cls.attributes.flatMap(member => wrapText(memberToString(member), width))
  const methods = cls.methods.flatMap(member => wrapText(memberToString(member), width))
  return methods.length ? [header, attrs, methods] : attrs.length ? [header, attrs] : [header]
}

/** A relationship's ends with the type each would mark and whether it
 * marks it; an end that draws no marker joins its card's border. */
function relationshipEnds(rel: ClassRelationship) {
  return [
    ['start', rel.fromType ?? rel.type, rel.markerAt === 'from' || rel.markerAt === 'both'],
    ['end', rel.toType ?? rel.type, rel.markerAt === 'to' || rel.markerAt === 'both'],
  ] as const
}

function classMarker(type: RelationshipType, side: BoxSide, ascii: boolean): TerminalMarker | undefined {
  if (type === 'link-solid' || type === 'link-dashed') return undefined
  const shape = type === 'inheritance' || type === 'realization' ? 'open-arrow' : type === 'composition' ? 'filled-diamond' : type === 'aggregation' ? 'hollow-diamond' : type === 'lollipop' ? 'lollipop' : 'arrow'
  return { shape, direction: oppositeTerminalSide(side), ascii }
}

export function renderClassTerminal(text: string, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme, targetWidth?: number, authoredText?: string): TerminalArtifact {
  // A table too dense to route relation by relation draws each
  // complete-bipartite block of alike relations as one bus. Every diagram
  // that routes relation by relation keeps that drawing.
  // A note sits beside its class; a table too dense to route that way keeps
  // its notes below every card, where they first stood.
  const notes = { beside: true, anchored: false }
  const render = () => renderWithBuses(choose => renderClassCells(text, config, colorMode, theme, targetWidth, authoredText, choose, notes), 9)
  try {
    return render()
  } catch (error) {
    if (!(error instanceof TerminalWorkLimitError) || !notes.anchored) throw error
    notes.beside = false
    return render()
  }
}

function renderClassCells(text: string, config: AsciiConfig, colorMode: ColorMode | undefined, theme: AsciiTheme | undefined, targetWidth: number | undefined, authoredText: string | undefined, choose: BusChoice, notePlacement: { beside: boolean; anchored: boolean }): TerminalArtifact {
  targetWidth ??= config.targetWidth ?? config.maxWidth
  const lines = (value: string) =>
    value
      .split('\n')
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('%%'))
  const diagram = readClassDrawingLines(lines(authoredText ?? text))
  diagram.title ??= config.title
  checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.classes)
  if (!diagram.classes.length && !diagram.namespaces.length && !diagram.notes.length) {
    const lines = diagram.title ? wrapText(displayText(normalizeBrTags(diagram.title)), targetWidth) : []
    const empty = new TerminalDocument(Math.max(0, ...lines.map(visualWidth)), lines.length)
    empty.scope({ id: 'title', kind: 'label' }, () => lines.forEach((line, row) => empty.text(0, row, line)))
    return terminalArtifact(empty, { colorMode, theme })
  }
  const namespaceIds = (items: ClassNamespace[], parent = ''): string[] =>
    items.flatMap(item => {
      const id = parent ? `${parent}.${item.name}` : item.name
      return [id, ...namespaceIds(item.children, id)]
    })
  const generated = terminalIds([...diagram.classes.map(cls => cls.id), ...namespaceIds(diagram.namespaces)])
  const direction = diagram.direction ?? 'TB',
    horizontal = direction === 'LR' || direction === 'RL'
  const prepared = (value: DisplayTextInput) => wrapText(displayText(value), targetWidth ? Math.max(1, Math.floor(targetWidth / 3)) : undefined)
  const relations: BoxRelation[] = diagram.relationships.map((rel, index) => ({
    id: generated(`relationship:${index}`),
    from: rel.from,
    to: rel.to,
    ...(rel.label ? { lines: prepared(resolveLabelContent(rel.label, rel.labelContent)) } : {}),
    ...(rel.fromCardinality ? { fromLines: prepared(resolveLabelContent(rel.fromCardinality, rel.fromCardinalityContent)) } : {}),
    ...(rel.toCardinality ? { toLines: prepared(resolveLabelContent(rel.toCardinality, rel.toCardinalityContent)) } : {}),
    joins: relationshipEnds(rel).flatMap(([end, type, enabled]) => (enabled && classMarker(type, 'L', false) ? [] : [end])),
  }))
  // A bus shares every drawn property of its members, which carry one label
  // and cardinality text (or none) and join cards of one namespace.
  const scopeOf = new Map<string, string>()
  const scope = (items: ClassNamespace[], parent = ''): void =>
    items.forEach(item => {
      const id = parent ? `${parent}.${item.name}` : item.name
      item.classIds.forEach(member => scopeOf.set(member, id))
      scope(item.children, id)
    })
  scope(diagram.namespaces)
  const buses = choose(() =>
    bipartiteBuses(relations, (relation, index) => {
      const rel = diagram.relationships[index]!,
        kinds = [rel.type, rel.fromType ?? rel.type, rel.toType ?? rel.type]
      if (kinds.includes('lollipop') || (scopeOf.get(rel.from) ?? '') !== (scopeOf.get(rel.to) ?? '')) return undefined
      return JSON.stringify([scopeOf.get(rel.from) ?? '', ...kinds, rel.markerAt, classRelationshipLineStyle(rel), relation.lines ?? [], relation.fromLines ?? [], relation.toLines ?? []])
    }),
  )
  const busOf = new Map(buses.flatMap(bus => bus.members.map(index => [relations[index]!.id, bus.id] as const)))
  const relationshipById = new Map<string, (typeof diagram.relationships)[number]>()
  relations.forEach((relation, index) => {
    if (!relationshipById.has(relation.id)) relationshipById.set(relation.id, diagram.relationships[index]!)
  })
  const notePlans = diagram.notes.map((note, index) => ({ id: generated(`note:${index}`), targetId: note.for, lines: wrapText(displayText(resolveLabelContent(note.text, note.textContent)), targetWidth ? Math.max(1, targetWidth - 8) : undefined) }))
  const noteRelations: BoxRelation[] = notePlans.flatMap(note => (note.targetId ? [{ id: generated(`${note.id}:connector`), from: note.targetId, to: note.id }] : []))
  const faceSizes = boxFaceSizes([...relations, ...noteRelations], direction, undefined, buses)
  const sections = new Map(diagram.classes.map(cls => [cls.id, classSections(cls, targetWidth ? Math.max(1, targetWidth - 8) : undefined)]))
  const sizes = new Map(
    diagram.classes.map(cls => {
      const content = sections.get(cls.id)!,
        demand = faceSizes.get(cls.id)
      return [
        cls.id,
        {
          width: Math.max(4 + Math.max(0, ...content.flat().map(visualWidth)), demand?.width ?? 0),
          height: Math.max(content.reduce((count, section) => count + Math.max(1, section.length), 0) + content.length + 1, demand?.height ?? 0),
        },
      ]
    }),
  )
  const children = new Map<string, Set<string>>(),
    parents = new Map<string, Set<string>>()
  for (const rel of diagram.relationships) {
    if (rel.from === rel.to) continue
    const inherited = rel.type === 'inheritance' || rel.type === 'realization'
    const parent = inherited && rel.markerAt === 'to' ? rel.to : rel.from
    const child = inherited && rel.markerAt === 'to' ? rel.from : rel.to
    const outgoing = children.get(parent) ?? new Set<string>()
    outgoing.add(child)
    children.set(parent, outgoing)
    const incoming = parents.get(child) ?? new Set<string>()
    incoming.add(parent)
    parents.set(child, incoming)
  }
  const level = new Map<string, number>(),
    queue = diagram.classes.filter(cls => !parents.has(cls.id)).map(cls => cls.id)
  queue.forEach(id => level.set(id, 0))
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]!
    for (const child of children.get(id) ?? []) {
      const next = level.get(id)! + 1
      if (next >= diagram.classes.length || (level.get(child) ?? -1) >= next) continue
      level.set(child, next)
      queue.push(child)
    }
  }
  let cycleLevel = Math.max(-1, ...level.values()) + 1
  for (const cls of diagram.classes) if (!level.has(cls.id)) level.set(cls.id, cycleLevel++)
  // A bus crosses one gap: the cards on its parent side share the deepest of
  // their ranks, the cards on its other side lie beyond it, and their
  // descendants follow, within the same bound as the ranking above.
  for (let pass = 0, changed = buses.length > 0; changed && pass <= diagram.classes.length; pass++) {
    changed = false
    const raise = (id: string, to: number) => {
      if (level.get(id)! >= to || to >= diagram.classes.length) return
      level.set(id, to)
      changed = true
    }
    for (const bus of buses) {
      const rel = diagram.relationships[bus.members[0]!]!,
        fromParent = !((rel.type === 'inheritance' || rel.type === 'realization') && rel.markerAt === 'to')
      const [upper, lower] = fromParent ? [bus.sources, bus.targets] : [bus.targets, bus.sources]
      const rank = Math.max(...upper.map(id => level.get(id)!))
      upper.forEach(id => raise(id, rank))
      lower.forEach(id => raise(id, rank + 1))
    }
    for (const [parent, set] of children) for (const child of set) raise(child, level.get(parent)! + 1)
  }
  // Raising can empty ranks (a relation back into a bus climbs to the bound).
  if (buses.length) {
    const ranks = [...new Set(level.values())].sort((a, b) => a - b)
    for (const [id, rank] of level) level.set(id, ranks.indexOf(rank))
  }
  const placed = new Map<string, PlacedClass>()
  // Each exterior approach occupies distance+1 blank cells. Opposing faces
  // need one additional free row/column between those protected approaches.
  const minimumRoutingGap = 2 * (BOX_ROUTE_APPROACH_DISTANCE + 1) + 1
  // A card whose relations to three or more cards of later (earlier) ranks
  // meet those cards alone (all but at most one) fans them out of one face
  // across the gap beside it, as the router's fans do. Each route but one may
  // need its own row there to turn toward its card without crossing the
  // others, so that gap holds both approaches and those rows of its widest fan.
  const toward = (id: string, later: boolean) => diagram.relationships.flatMap(rel => {
    const other = rel.from === id ? rel.to : rel.to === id ? rel.from : undefined
    return other !== undefined && other !== id && level.has(other) && (later ? level.get(other)! > level.get(id)! : level.get(other)! < level.get(id)!) ? [other] : []
  })
  const fanRows = new Map<number, number>()
  for (const cls of diagram.classes) for (const later of [true, false]) {
    const others = toward(cls.id, later)
    if (others.length < 3 || others.filter(other => toward(other, !later).length >= 3).length > 1) continue
    const gap = level.get(cls.id)! - (later ? 0 : 1)
    fanRows.set(gap, Math.max(fanRows.get(gap) ?? 0, others.length))
  }
  let routingGapPromoted = false
  // Routing may widen every gap and the outer margin by `channel` cells when a corridor fills.
  let channel = 0
  // A note sits beside the class it annotates, across the flow in that
  // class's rank, one routing gap away, so its connector is a short straight
  // run between two facing sides. It takes the side after the class, or the
  // side before when the class has a self-relationship, whose loop leaves the
  // card's right and bottom faces. A note for no class sits below everything.
  const notesOf = new Map<string, (typeof notePlans)[number][]>()
  if (notePlacement.beside) for (const note of notePlans) if (note.targetId !== undefined && sizes.has(note.targetId)) notesOf.set(note.targetId, [...(notesOf.get(note.targetId) ?? []), note])
  notePlacement.anchored ||= notesOf.size > 0
  const looped = new Set(diagram.relationships.flatMap(rel => (rel.from === rel.to ? [rel.from] : [])))
  const noteSize = (note: (typeof notePlans)[number]) => {
    const face = faceSizes.get(note.id)
    return { width: Math.max(6, ...note.lines.map(line => visualWidth(line) + 4), face?.width ?? 0), height: Math.max(note.lines.length + 2, face?.height ?? 0) }
  }
  /** Each anchored note's offset from its class, settled with the cards. */
  const noteOffsets = new Map<string, { dx: number; dy: number }>()
  const allocateCards = () => {
    placed.clear()
    noteOffsets.clear()
    const anchored: Array<TerminalBox & { targetId: string }> = []
    let axis = 4 + channel
    // Across a horizontal flow a caption sits on its route's horizontal run
    // through the gap between neighbouring ranks, which holds it; a fan's
    // routes turn in their gap and seat captions beside those turns instead.
    const captionGap: number[] = []
    if (horizontal) for (const rel of relations) {
      const from = level.get(rel.from), to = level.get(rel.to)
      if (from === undefined || to === undefined || Math.abs(from - to) !== 1) continue
      const gap = Math.min(from, to)
      captionGap[gap] = Math.max(captionGap[gap] ?? 0, boxCaptionSpan(rel))
    }
    const mainGap = Math.max(8, routingGapPromoted ? minimumRoutingGap : 0, ...relations.flatMap(rel => [rel.lines?.length ?? 0, rel.fromLines?.length ?? 0, rel.toLines?.length ?? 0]).map(count => count + 6))
    for (let index = 0; index <= Math.max(0, ...level.values()); index++) {
      let cross = 4 + channel,
        extent = 0
      for (const cls of diagram.classes.filter(item => (level.get(item.id) ?? 0) === index)) {
        const size = sizes.get(cls.id)!
        const notes = (notesOf.get(cls.id) ?? []).map(note => ({ id: note.id, ...noteSize(note) }))
        const seat = (box: { id: string; width: number; height: number }) => {
          anchored.push({ ...box, targetId: cls.id, x: horizontal ? axis : cross, y: horizontal ? cross : axis })
          cross += (horizontal ? box.height : box.width) + minimumRoutingGap + channel
        }
        if (looped.has(cls.id)) notes.forEach(seat)
        placed.set(cls.id, { id: cls.id, cls, sections: sections.get(cls.id)!, x: horizontal ? axis : cross, y: horizontal ? cross : axis, ...size })
        cross += horizontal ? size.height : size.width
        if (!looped.has(cls.id)) for (const note of notes) {
          cross += minimumRoutingGap + channel
          seat(note)
          cross -= minimumRoutingGap + channel
        }
        cross += (routingGapPromoted ? minimumRoutingGap : 6) + channel
        extent = Math.max(extent, horizontal ? size.width : size.height, ...notes.map(note => (horizontal ? note.width : note.height)))
      }
      axis += extent + Math.max(mainGap, fanRows.has(index) ? 0 : captionGap[index] ?? 0, 2 * (BOX_ROUTE_APPROACH_DISTANCE + 1) + (fanRows.get(index) ?? 1) - 1) + channel
    }
    reverseBoxes([...placed.values(), ...anchored], direction)
    // A card and its notes share one centre line along the rank, inside the
    // span they take there: a lone connector port sits at the middle of its
    // face (allocateFacePort), so the connector between them runs straight.
    const along = horizontal ? 'x' : 'y', length = horizontal ? 'width' : 'height'
    for (const card of placed.values()) {
      const notes = anchored.filter(note => note.targetId === card.id)
      if (!notes.length) continue
      const start = Math.min(card[along], ...notes.map(note => note[along])), end = Math.max(card[along] + card[length], ...notes.map(note => note[along] + note[length]))
      const centre = start + Math.floor((end - start - 1) / 2)
      for (const box of [card, ...notes]) box[along] = centre - Math.floor((box[length] - 1) / 2)
    }
    for (const note of anchored) {
      const card = placed.get(note.targetId)!
      noteOffsets.set(note.id, { dx: note.x - card.x, dy: note.y - card.y })
    }
  }
  /** The anchored notes of one card at its current position. */
  const anchoredNotesOf = (card: TerminalBox): TerminalBox[] => (notesOf.get(card.id) ?? []).flatMap(note => {
    const offset = noteOffsets.get(note.id)
    return offset ? [{ id: note.id, ...noteSize(note), x: card.x + offset.dx, y: card.y + offset.dy }] : []
  })
  /** Note boxes for the current card positions: anchored notes keep their
   * offsets from their classes (which namespace settling may have moved). */
  const positionNotes = (looseY: number, looseGap: number) => notePlans.map(note => {
    const offset = noteOffsets.get(note.id), target = note.targetId ? placed.get(note.targetId) : undefined
    if (offset && target) return { ...note, ...noteSize(note), x: target.x + offset.dx, y: target.y + offset.dy }
    const box = { ...note, ...noteSize(note), x: target?.x ?? 2 + channel, y: looseY }
    looseY += box.height + looseGap
    return box
  })
  const namespaceByClass = new Map<string, string>(),
    namespaces: PlacedNamespace[] = []
  let noteBoxes: Array<TerminalBox & { lines: string[]; targetId?: string }> = []
  const layout = (next: number) => {
  channel = next
  allocateCards()
  // Inheritance and feedback links may run against source direction. Recount
  // the physical faces after allocation, then grow/reflow only where needed.
  for (let pass = 0; pass < (relations.length + noteRelations.length) * 2 + 2; pass++) {
    const notes = positionNotes(Math.max(0, ...[...placed.values()].map(box => box.y + box.height)) + 8, 4)
    const demand = boxFaceSizes([...relations, ...noteRelations], direction, [...placed.values(), ...notes], buses)
    let changed = false
    for (const [id, size] of demand) {
      const previous = faceSizes.get(id) ?? { width: 0, height: 0 }
      faceSizes.set(id, { width: Math.max(previous.width, size.width), height: Math.max(previous.height, size.height) })
      const card = sizes.get(id)
      if (card && (card.width < size.width || card.height < size.height)) {
        card.width = Math.max(card.width, size.width)
        card.height = Math.max(card.height, size.height)
        changed = true
      }
    }
    if (!changed) break
    allocateCards()
  }
  const allocateNamespaces = (): void => {
    namespaceByClass.clear()
    namespaces.length = 0
    if (diagram.namespaces.length) {
      const header = (ns: ClassNamespace) => prepared(ns.labelContent?.value === (ns.label ?? ns.name) ? ns.labelContent.prepared : normalizeBrTags(ns.label ?? ns.name))
      // Keep normal port approaches and a free routing row inside each frame.
      const frameClearance = 4 + channel
      const depthOf = (items: ClassNamespace[], depth = 1): number => Math.max(depth, ...items.map(ns => depthOf(ns.children, depth + 1)))
      // A namespace title sits inside the frame (container-title.ts): its rows
      // are the frame's header, below the top border.
      const headerHeight = (items: ClassNamespace[]): number => Math.max(1, ...items.flatMap(ns => [header(ns).length + 1, headerHeight(ns.children)]))
      const inset = depthOf(diagram.namespaces) * (headerHeight(diagram.namespaces) + frameClearance)
      for (const box of placed.values()) {
        box.x += inset
        box.y += inset
      }
      let emptyY = Math.max(4, ...[...placed.values()].map(box => box.y + box.height + 4))
      const visit = (ns: ClassNamespace, parentId?: string, depth = 1): PlacedNamespace | undefined => {
        const id = parentId ? `${parentId}.${ns.name}` : ns.name
        ns.classIds.forEach(member => namespaceByClass.set(member, id))
        const children = ns.children.map(child => visit(child, id, depth + 1)).filter((child): child is PlacedNamespace => child !== undefined)
        const members = ns.classIds.map(member => placed.get(member)).filter((member): member is PlacedClass => member !== undefined)
        // A class's notes sit inside its namespace, beside it.
        const bounds = [...children, ...members, ...members.flatMap(anchoredNotesOf)]
        const labelLines = header(ns)
        if (!bounds.length) {
          const empty: PlacedNamespace = { id, parentId, depth, members: [], labelLines, x: 4 + channel, y: emptyY, width: Math.max(6, ...labelLines.map(line => visualWidth(line) + 4)), height: labelLines.length + 4 }
          emptyY += empty.height + 4 + channel
          namespaces.push(empty)
          return empty
        }
        const x = Math.min(...bounds.map(box => box.x)) - frameClearance,
          y = Math.min(...bounds.map(box => box.y)) - labelLines.length - 1 - frameClearance
        const right = Math.max(...bounds.map(box => box.x + box.width + frameClearance - 1), x + Math.max(...labelLines.map(visualWidth)) + 4)
        const bottom = Math.max(...bounds.map(box => box.y + box.height + frameClearance - 1))
        const frame: PlacedNamespace = { id, parentId, depth, members: [...ns.classIds, ...children.map(child => child.id)], labelLines, x, y, width: right - x + 1, height: bottom - y + 1 }
        namespaces.push(frame)
        return frame
      }
      diagram.namespaces.forEach(ns => visit(ns))
      // Header growth can make independently placed sibling namespaces overlap.
      // Settle their complete envelopes, moving each contained subtree together.
      const move = (box: PlacedClass | PlacedNamespace, dy: number): void => {
        box.y += dy
        if ('members' in box) {
          namespaces.filter(child => child.parentId === box.id).forEach(child => move(child, dy))
          for (const child of placed.values()) if (namespaceByClass.get(child.id) === box.id) move(child, dy)
        }
      }
      // A card with three or more relationships into a frame fans them across
      // the gap below that frame. Once a first attempt has failed, widening
      // sizes that gap as a rank gap beside a fan: both approaches and a row
      // for each route but one to turn in. Every sibling card settles beyond
      // it, as every card of a rank does, so none slides into those rows.
      const inside = (frameId: string, classId: string): boolean => {
        for (let at = namespaceByClass.get(classId); at !== undefined; at = namespaces.find(box => box.id === at)?.parentId) if (at === frameId) return true
        return false
      }
      const fanGap = (card: PlacedClass, frame: PlacedNamespace): number => {
        const routes = diagram.relationships.filter(rel => rel.from !== rel.to && (rel.from === card.id ? inside(frame.id, rel.to) : rel.to === card.id && inside(frame.id, rel.from))).length
        return channel && routes >= 3 ? 2 * (BOX_ROUTE_APPROACH_DISTANCE + 1) + routes - 1 + channel : 0
      }
      const frameGap = (frame: PlacedNamespace, cards: readonly PlacedClass[]): number => Math.max(frameClearance, ...cards.map(card => fanGap(card, frame)))
      const settle = (parentId?: string): void => {
        const children = [...namespaces.filter(box => box.parentId === parentId), ...[...placed.values()].filter(box => namespaceByClass.get(box.id) === parentId)]
        for (const child of children) if ('members' in child) settle(child.id)
        const allocated: Array<PlacedClass | PlacedNamespace> = []
        const cards = children.filter((child): child is PlacedClass => !('members' in child))
        const gaps = new Map(children.flatMap(child => ('members' in child ? [[child.id, frameGap(child, cards)] as const] : [])))
        for (const child of children.sort((a, b) => a.y - b.y || a.x - b.x || compareCodePointStrings(a.id, b.id))) {
          const separation = (other: PlacedClass | PlacedNamespace) =>
            !('members' in child) && 'members' in other ? gaps.get(other.id)! : routingGapPromoted && !('members' in child) && !('members' in other) ? Math.max(frameClearance, minimumRoutingGap) : frameClearance
          for (;;) {
            const blockers = allocated.filter(other => child.x < other.x + other.width + separation(other) && other.x < child.x + child.width + separation(other) && child.y < other.y + other.height + separation(other) && other.y < child.y + child.height + separation(other))
            if (!blockers.length) break
            move(child, Math.max(...blockers.map(other => other.y + other.height + separation(other))) - child.y)
          }
          allocated.push(child)
        }
        const parent = namespaces.find(box => box.id === parentId)
        if (parent && children.length) {
          const extents = [...children, ...cards.flatMap(anchoredNotesOf)]
          parent.x = Math.min(...extents.map(box => box.x)) - frameClearance
          parent.y = Math.min(...extents.map(box => box.y)) - parent.labelLines.length - 1 - frameClearance
          parent.width = Math.max(...extents.map(box => box.x + box.width + frameClearance), parent.x + Math.max(...parent.labelLines.map(visualWidth)) + 4) - parent.x
          parent.height = Math.max(...extents.map(box => box.y + box.height + frameClearance)) - parent.y
        }
      }
      settle()
      // Empty nested frames can extend above or left of the first allocated
      // child. Translate the complete layout before terminal coordinates/routing.
      const boxes = [...placed.values(), ...namespaces]
      const dx = Math.max(0, -Math.min(0, ...boxes.map(box => box.x)))
      const dy = Math.max(0, -Math.min(0, ...boxes.map(box => box.y)))
      if (dx || dy)
        for (const box of boxes) {
          box.x += dx
          box.y += dy
        }
    }
  }
  const allocateNotes = () => {
    const anchoredBottom = notePlans.flatMap(note => {
      const offset = noteOffsets.get(note.id), target = note.targetId ? placed.get(note.targetId) : undefined
      return offset && target ? [target.y + offset.dy + noteSize(note).height] : []
    })
    const noteY = Math.max(0, ...[...placed.values()].map(box => box.y + box.height), ...namespaces.map(box => box.y + box.height), ...anchoredBottom) + Math.max(8, routingGapPromoted ? minimumRoutingGap : 0) + channel
    return positionNotes(noteY, (routingGapPromoted ? minimumRoutingGap : 4) + channel)
  }
  // Namespace packing can change a relation's physical faces after the first
  // rank allocation. Recount those settled faces, including actual note sizes.
  // Every growth reaches a new 3*k+2 threshold, k <= endpoint incident degree.
  // Two dimensions and two endpoints per relation permit at most 4R growths,
  // followed by at most one promotion of the render's routing separation.
  const maximumGrowths = (relations.length + noteRelations.length) * 4 + 1
  for (let pass = 0; pass <= maximumGrowths; pass++) {
    allocateNamespaces()
    noteBoxes = allocateNotes()
    const boxes = [...placed.values(), ...noteBoxes]
    const byId = new Map(boxes.map(box => [box.id, box]))
    const demand = boxFaceDemands([...relations, ...noteRelations], direction, byId, buses)
    let changed = false
    for (const [id, count] of demand) {
      const size = faceSize(count)
      const previous = faceSizes.get(id) ?? { width: 0, height: 0 }
      faceSizes.set(id, { width: Math.max(previous.width, size.width), height: Math.max(previous.height, size.height) })
      const box = byId.get(id)
      if (!box || (box.width >= size.width && box.height >= size.height)) continue
      const card = sizes.get(id)
      if (card) {
        card.width = Math.max(card.width, size.width)
        card.height = Math.max(card.height, size.height)
      }
      changed = true
    }
    if (!changed && !routingGapPromoted) {
      const deficient = (a: TerminalBox, b: TerminalBox): boolean => {
        const first = demand.get(a.id),
          second = demand.get(b.id)
        if (!first || !second) return false
        const verticalGap = b.y - a.y - a.height,
          horizontalGap = b.x - a.x - a.width
        return (first.B > 0 && second.T > 0 && verticalGap >= 0 && verticalGap < minimumRoutingGap && a.x < b.x + b.width && b.x < a.x + a.width) || (first.R > 0 && second.L > 0 && horizontalGap >= 0 && horizontalGap < minimumRoutingGap && a.y < b.y + b.height && b.y < a.y + a.height)
      }
      for (let first = 0; first < boxes.length && !routingGapPromoted; first++)
        for (let second = first + 1; second < boxes.length; second++) {
          if (!deficient(boxes[first]!, boxes[second]!) && !deficient(boxes[second]!, boxes[first]!)) continue
          routingGapPromoted = true
          changed = true
          break
        }
    }
    if (!changed) break
    if (pass === maximumGrowths) throw new Error('Terminal face capacity did not stabilize within its incident demand')
    // Rebuild from rank coordinates; retaining translated namespace members
    // would accumulate offsets and leave frame/header/note geometry stale.
    allocateCards()
  }
  // A class namespace's header band is crossed outside its label, and its
  // borders are crossed straight through only by routes with an endpoint
  // inside it, as the class route contract below requires.
  const descendants = new Map<string, Set<string>>()
  for (const [member, parent] of namespaceByClass) for (let at: string | undefined = parent; at !== undefined; at = namespaces.find(box => box.id === at)?.parentId) {
    const set = descendants.get(at) ?? new Set<string>()
    set.add(member)
    descendants.set(at, set)
  }
  return { boxes: [...placed.values(), ...noteBoxes], obstacles: namespaces.map(box => ({ ...box, container: true, headerHeight: box.labelLines.length + 1, headerLabel: namespaceHeaderLabel(box), encloses: descendants.get(box.id) ?? new Set<string>() })) }
  }
  // Select one complete layout before painting: routes widen their corridors
  // until every relation routes within the class route contract, or the
  // render refuses with a typed terminal work limit.
  const allRelations = [...relations, ...noteRelations],
    relationIndex = new Map(allRelations.map((relation, index) => [relation.id, index]))
  const routes = allocateChannelledBoxRoutes(layout, allRelations, direction, {
    // Note connectors leave the ranks for the notes below; only relationships fan.
    fanning: relation => relationshipById.has(relation.id),
    buses,
    accept: allocated => {
      const decision = classRoutesDecision(allocated, [...placed.values(), ...noteBoxes], namespaces, namespaceByClass, busOf)
      // UNKNOWN keeps the drawing for the one final certifier.
      if (decision.status === 'invalid') throw new TerminalBoxRouteUnavailable(decision.reason, relationIndex.get(decision.relation) ?? 0)
    },
  })
  const doc = new TerminalDocument()
  const ascii = config.useAscii
  // An end draws its marker only where the SVG's marker paint puts colour down.
  const heads = graphMarkerInk(config.edgeStroke)
  const frame = (box: TerminalBox, owner: TerminalOwner, opaque = false) => paintTerminalFrame(doc, box, owner, ascii, opaque)
  for (const box of namespaces.sort((a, b) => a.depth - b.depth || compareCodePointStrings(a.id, b.id))) {
    const owner = doc.element({ id: box.id, kind: 'cluster', parent: box.parentId === undefined ? undefined : { id: box.parentId, kind: 'cluster' }, members: box.members })
    frame(box, owner)
    paintContainerTitle(doc, 'group', box, box.labelLines, owner)
  }
  const routeAt = new Map(routes.map(route => [route.relation.id, route]))
  const relationOwner = (route: (typeof routes)[number], rel: (typeof diagram.relationships)[number]) => {
    const bundle = busOf.get(route.relation.id)
    return doc.element({ id: route.relation.id, kind: 'edge', route: 'connected', from: rel.from, to: rel.to, ...(bundle === undefined ? {} : { bundle }) })
  }
  const cardinality = (edge: TerminalOwner, end: 'from' | 'to'): TerminalOwner => ({ id: generated(`${edge.id}:${end}-cardinality`), kind: 'label', parent: { id: edge.id, kind: 'edge' } })
  const paintedBuses = new Set<string>()
  // Unmarked relationship ends join their cards' borders once the cards are
  // painted; a note's connector is its note's anchor and stays unjoined.
  const joins: Array<{ owner: TerminalOwner; port: (typeof routes)[number]['source'] }> = []
  for (const route of routes) {
    const rel = relationshipById.get(route.relation.id)
    // Every allocated route without a relationship is a note's connector.
    if (!rel) {
      const owner = { id: route.relation.id, kind: 'edge' as const, route: 'connected' as const, from: route.relation.from, to: route.relation.to }
      paintBoxRoute(doc, route, owner, ascii, TERMINAL_NOTE_CONNECTOR_STYLE)
      doc.expectMarkers(owner, 'start', [])
      doc.expectMarkers(owner, 'end', [])
      continue
    }
    const owner = relationOwner(route, rel),
      bus = buses.find(item => item.id === owner.bundle)
    // A bus's members are painted together, at its first member, so every
    // shared cell composes its owners once.
    if (!bus) paintBoxRoute(doc, route, owner, ascii, classRelationshipLineStyle(rel) === 'dashed')
    else if (!paintedBuses.has(bus.id)) {
      paintedBuses.add(bus.id)
      const members = bus.members.map(index => routeAt.get(relations[index]!.id)!)
      const owners = members.map(member => relationOwner(member, relationshipById.get(member.relation.id)!))
      paintBoxBus(doc, members, owners, ascii, classRelationshipLineStyle(rel) === 'dashed')
      paintBoxBusText(doc, members, (index, text) => (text === 'label' ? owners[index]! : cardinality(owners[index]!, text === 'fromLabel' ? 'from' : 'to')))
    }
    for (const [end, type, enabled] of relationshipEnds(rel)) {
      const port = end === 'start' ? route.source : route.target
      const marker = enabled && heads ? classMarker(type, port.side, ascii) : undefined
      doc.expectMarkers(owner, end, marker ? [marker] : [])
      if (marker) doc.marker(port.x, port.y, marker, { owner, role: 'arrow' })
      else joins.push({ owner, port })
    }
    // A bus member's texts were painted once, with its bus.
    paintBoxText(doc, bus ? undefined : route.label, owner)
    paintBoxText(doc, bus ? undefined : route.fromLabel, cardinality(owner, 'from'))
    paintBoxText(doc, bus ? undefined : route.toLabel, cardinality(owner, 'to'))
  }
  for (const box of placed.values()) {
    const owner = doc.element({ id: box.id, kind: 'node', parent: namespaceByClass.has(box.id) ? { id: namespaceByClass.get(box.id)!, kind: 'cluster' } : undefined })
    if (box.cls.isInterface) {
      doc.resize(box.x + box.width, box.y + box.height) // Preserve the caption's allocated canvas, independently of its physical surface.
      // An unboxed interface's visible surface is its lollipop, not the
      // invisible rectangle used to pack its caption. Keep that caption and
      // every authored endpoint unchanged, and attribute only admitted ink.
      const route = routes.find(route => route.relation.from === box.id || route.relation.to === box.id)
      const relation = route && relationshipById.get(route.relation.id)
      const start = route?.relation.from === box.id
      const port = route && (start ? route.source : route.target)
      const enabled = relation && (relation.markerAt === 'both' || relation.markerAt === (start ? 'from' : 'to'))
      const expected = relation && port && enabled ? classMarker((start ? relation.fromType : relation.toType) ?? relation.type, port.side, ascii) : undefined
      const cell = port && doc.cell(port.x, port.y)
      if (
        route &&
        port &&
        expected?.shape === 'lollipop' &&
        cell?.kind === 'marker' &&
        cell.head === port.x &&
        cell.marker?.shape === expected.shape &&
        cell.marker.direction === expected.direction &&
        cell.owners.some(candidate => candidate.kind === 'edge' && candidate.id === route.relation.id) &&
        cell.owners.every(candidate => candidate.kind !== 'edge' || candidate.id === route.relation.id)
      ) {
        const surface = { x: port.x, y: port.y, width: cell.width, height: 1 }
        doc.region(owner, surface)
        doc.attributeWithin(owner, surface)
      } else doc.region(owner, { x: box.x, y: box.y, width: box.width, height: box.height }) // Missing ink still fails the unchanged final checks.
      const lines = box.sections[0] ?? []
      const top = box.y + Math.floor((box.height - lines.length) / 2)
      lines.forEach((line, index) => doc.text(box.x + Math.floor((box.width - visualWidth(line)) / 2), top + index, line, { owner }))
      continue
    }
    paintClassLikeCard(doc, box, owner, 'class', ascii, diagram.classDefs, box.cls, generated)
  }
  for (const box of noteBoxes) {
    const owner = doc.element({ id: box.id, kind: 'node', annotationTarget: box.targetId === undefined ? undefined : { id: box.targetId, kind: 'node' } })
    paintTerminalNote(doc, box, box.lines, owner, ascii)
  }
  joinUnmarkedEnds(doc, joins, ascii)
  for (const cls of diagram.classes) {
    const href = drawableLinkTarget(cls.href)
    if (href !== undefined) doc.text(0, doc.height + 1, classLinkFooterText(cls.id, href), { owner: { id: cls.id, kind: 'node' }, role: 'text' })
  }
  if (diagram.title) {
    const lines = wrapText(displayText(normalizeBrTags(diagram.title)), targetWidth),
      titled = new TerminalDocument(Math.max(doc.width, ...lines.map(visualWidth)), doc.height + lines.length + 1)
    titled.scope({ id: 'title', kind: 'label' }, () => lines.forEach((line, row) => titled.text(Math.floor((titled.width - visualWidth(line)) / 2), row, line)))
    titled.overlay(doc, 0, lines.length + 1)
    return terminalArtifact(titled, { colorMode, theme })
  }
  return terminalArtifact(doc, { colorMode, theme })
}

