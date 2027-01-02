import { parseRequirementDiagram } from '../requirement/parser.ts'
import type { AsciiConfig, AsciiTheme, ColorMode } from './types.ts'
import { TerminalDocument, type TerminalOwner, oppositeTerminalSide } from './terminal-document.ts'
import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
import { drawMultiBox, joinUnmarkedEnds } from './draw.ts'
import { visualWidth } from './width.ts'
import { terminalKeyword, wrapText } from './wrap.ts'
import { displayText } from '../multiline-utils.ts'
import { requirementDisplayText, requirementFieldDisplay } from '../requirement/display.ts'
import type { DisplayTextInput } from '../shared/display-text.ts'
import { allocateChannelledBoxRoutes, bipartiteBuses, boxCaptionSpan, boxFaceSizes, type BusChoice, paintBoxBus, paintBoxBusText, paintBoxRoute, paintBoxText, renderWithBuses, reverseBoxes, type TerminalBox, type BoxRelation } from './class-like-layout.ts'
import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { graphMarkerInk } from '../shared/edge-ink.ts'

export function renderRequirementTerminal(lines: string[] | string, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme, frontmatter: MermaidFrontmatterMap = {}, targetWidth?: number): TerminalArtifact {
  // A complete-bipartite block of relations of one type (one label, marker
  // and shaft) draws as a bus when routing relation by relation cannot finish.
  return renderWithBuses(choose => renderRequirementCells(lines, config, colorMode, theme, frontmatter, targetWidth, choose), 9)
}

function renderRequirementCells(lines: string[] | string, config: AsciiConfig, colorMode: ColorMode | undefined, theme: AsciiTheme | undefined, frontmatter: MermaidFrontmatterMap, targetWidth: number | undefined, choose: BusChoice): TerminalArtifact {
  const heads = graphMarkerInk(config.edgeStroke)
  const model = parseRequirementDiagram(lines),
    direction = model.direction,
    horizontal = direction === 'LR' || direction === 'RL',
    width = targetWidth ?? config.targetWidth ?? config.maxWidth
  const wrap = (value: DisplayTextInput) => wrapText(displayText(value), width ? Math.max(1, width - 8) : undefined)
  // A containment is marked at its container (start), every other relation
  // at its target: the other end joins its card's border.
  const markedEnd = (type: string): 'start' | 'end' => (type === 'contains' ? 'start' : 'end')
  const relations: BoxRelation[] = model.relations.map(e => ({ id: e.id, from: e.src, to: e.dst, lines: [terminalKeyword(e.type)], joins: [markedEnd(e.type) === 'start' ? 'end' : 'start'] })),
    buses = choose(() => bipartiteBuses(relations, (_relation, index) => model.relations[index]!.type)),
    demand = boxFaceSizes(relations, direction, undefined, buses)
  const cards = [
    ...model.requirements.map(r => ({
      id: r.name,
      sections: [
        [terminalKeyword(r.type), ...wrap(requirementDisplayText(r.name))],
        ...[
          ['ID', r.requirementId, r.spellings?.requirementId],
          ['Text', r.text, r.spellings?.text],
          ['Risk', r.risk],
          ['Verification', r.verifyMethod],
        ]
          .filter(([, v]) => v)
          .map(([k, v, spelling]) => wrap(requirementFieldDisplay(`${k}: `, v!, spelling))),
      ],
    })),
    ...model.elements.map(e => ({
      id: e.name,
      sections: [
        ['<<Element>>', ...wrap(requirementDisplayText(e.name))],
        ...[
          ['Type', e.type, e.spellings?.type],
          ['Doc Ref', e.docRef, e.spellings?.docRef],
        ]
          .filter(([, v]) => v)
          .map(([k, v, spelling]) => wrap(requirementFieldDisplay(`${k}: `, v!, spelling))),
      ],
    })),
  ]
  const sizes = new Map(cards.map(c => [c.id, { width: Math.max(6, ...c.sections.flat().map(s => visualWidth(s) + 4), demand.get(c.id)?.width ?? 0), height: Math.max(c.sections.reduce((n, s) => n + Math.max(1, s.length), 0) + c.sections.length + 1, demand.get(c.id)?.height ?? 0) }]))
  const ranks = new Map<string, number>(),
    incoming = new Set(model.relations.filter(e => e.src !== e.dst).map(e => e.dst)),
    queue = cards.filter(c => !incoming.has(c.id)).map(c => c.id)
  const outgoing = new Map<string, typeof model.relations>()
  for (const edge of model.relations) {
    if (edge.src === edge.dst) continue
    const siblings = outgoing.get(edge.src)
    if (siblings) siblings.push(edge)
    else outgoing.set(edge.src, [edge])
  }
  queue.forEach(id => ranks.set(id, 0))
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!
    for (const e of outgoing.get(id) ?? []) {
      const next = (ranks.get(id) ?? 0) + 1
      if (next >= cards.length || (ranks.get(e.dst) ?? -1) >= next) continue
      ranks.set(e.dst, next)
      queue.push(e.dst)
    }
  }
  let cycle = Math.max(-1, ...ranks.values()) + 1
  for (const c of cards) if (!ranks.has(c.id)) ranks.set(c.id, cycle++)
  const rows = new Map<number, typeof cards>()
  for (const card of cards) {
    const rank = ranks.get(card.id)!, siblings = rows.get(rank)
    if (siblings) siblings.push(card)
    else rows.set(rank, [card])
  }
  // Routing may widen every gap and the outer margin by `channel` cells when a corridor fills.
  // Across a horizontal flow a caption sits on its route's horizontal run
  // through the gap between neighbouring ranks, which holds it.
  const captionSpan: number[] = []
  if (horizontal) for (const relation of relations) {
    const from = ranks.get(relation.from), to = ranks.get(relation.to)
    if (from === undefined || to === undefined || Math.abs(from - to) !== 1) continue
    captionSpan[Math.min(from, to)] = Math.max(captionSpan[Math.min(from, to)] ?? 0, boxCaptionSpan(relation))
  }
  const place = (channel: number): (TerminalBox & { sections: string[][] })[] => {
    const placed: (TerminalBox & { sections: string[][] })[] = []
    let axis = 4 + channel
    for (let rank = 0; rank <= Math.max(-1, ...ranks.values()); rank++) {
      let cross = 4 + channel,
        extent = 0
      for (const c of rows.get(rank) ?? []) {
        const size = sizes.get(c.id)!
        placed.push({ ...size, id: c.id, sections: c.sections, x: horizontal ? axis : cross, y: horizontal ? cross : axis })
        cross += (horizontal ? size.height : size.width) + 6 + channel
        extent = Math.max(extent, horizontal ? size.width : size.height)
      }
      axis += extent + Math.max(10, captionSpan[rank] ?? 0) + channel
    }
    reverseBoxes(placed, direction)
    return placed
  }
  let boxes: (TerminalBox & { sections: string[][] })[] = []
  const layout = (channel: number) => {
  boxes = place(channel)
  // The faces a relation uses follow placement: a relation back to an earlier
  // rank leaves the face opposite the flow direction. Recount the placed
  // faces, as C4 and ER do, so every port is allocated before painting.
  for (let pass = 0; pass < relations.length * 2 + 2; pass++) {
    let changed = false
    for (const [id, face] of boxFaceSizes(relations, direction, boxes, buses)) {
      const size = sizes.get(id)
      if (!size || (size.width >= face.width && size.height >= face.height)) continue
      size.width = Math.max(size.width, face.width)
      size.height = Math.max(size.height, face.height)
      changed = true
    }
    if (!changed) break
    boxes = place(channel)
  }
  return { boxes }
  }
  const doc = new TerminalDocument(),
    routes = allocateChannelledBoxRoutes(layout, relations, direction, { buses })
  const byId = new Map(model.relations.map(edge => [edge.id, edge])), busOf = new Map(buses.flatMap(bus => bus.members.map(index => [index, bus] as const)))
  // A bus's members are painted together, at its first member, each keeping
  // its own connected route through the shared ink.
  const owners = routes.map((route, index) => {
    const edge = byId.get(route.relation.id)!, bus = busOf.get(index)
    return doc.element({ id: edge.id, kind: 'edge', from: edge.src, to: edge.dst, ...(bus ? { route: 'connected' as const, bundle: bus.id } : {}) })
  })
  const joins: Array<{ owner: TerminalOwner; port: (typeof routes)[number]['source'] }> = []
  for (const [index, route] of routes.entries()) {
    const edge = byId.get(route.relation.id)!,
      owner = owners[index]!,
      bus = busOf.get(index)
    if (!bus) paintBoxRoute(doc, route, owner, config.useAscii, edge.type !== 'contains')
    else if (bus.members[0] === index) {
      const members = bus.members.map(member => routes[member]!)
      paintBoxBus(doc, members, bus.members.map(member => owners[member]!), config.useAscii, edge.type !== 'contains')
      paintBoxBusText(doc, members, member => owners[bus.members[member]!]!)
    }
    const end = markedEnd(edge.type),
      port = end === 'start' ? route.source : route.target,
      marker = { shape: edge.type === 'contains' ? ('circle' as const) : ('open-arrow' as const), direction: oppositeTerminalSide(port.side), ascii: config.useAscii }
    doc.expectMarkers(owner, end, heads ? [marker] : [])
    doc.expectMarkers(owner, end === 'start' ? 'end' : 'start', [])
    joins.push({ owner, port: end === 'start' ? route.target : route.source })
    // A marker the SVG paints no colour for leaves its end joined to the box.
    if (heads) doc.marker(port.x, port.y, marker, { owner, role: 'arrow' })
    else joins.push({ owner, port })
    if (!bus) paintBoxText(doc, route.label, owner)
  }
  for (const box of boxes) {
    const owner: TerminalOwner = { id: box.id, kind: 'node' }
    doc.region(owner, box)
    const card = drawMultiBox(box.sections, config.useAscii, 1, { width: box.width, height: box.height })
    doc.scope(owner, () => doc.overlay(card, box.x, box.y))
    doc.frame(owner, { x: box.x, y: box.y, width: card.width, height: card.height })
  }
  joinUnmarkedEnds(doc, joins, config.useAscii)
  const title = frontmatterTitle(frontmatter) ?? config.title
  if (title) {
    const rows = wrapText(displayText(title), width),
      out = new TerminalDocument()
    rows.forEach((s, i) => out.text(0, i, s, { owner: { id: 'title', kind: 'label' } }))
    out.overlay(doc, 0, rows.length + 1)
    return terminalArtifact(out, { colorMode, theme })
  }
  return terminalArtifact(doc, { colorMode, theme })
}
