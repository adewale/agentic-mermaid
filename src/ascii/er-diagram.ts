import { resolveLabelContent, type DisplayTextInput } from '../shared/display-text.ts'
import { joinUnmarkedEnds } from './draw.ts'
import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
// ER cards and relationship ports are allocated in integer terminal cells.
// Source semantics, complete labels and family cardinalities stay distinct.
import { parseErDiagram } from '../er/parser.ts'
import type { ErEntity, ErAttribute, Cardinality } from '../er/types.ts'
import type { AsciiConfig, AsciiTheme, ColorMode } from './types.ts'
import { TerminalDocument, type TerminalMarker, type TerminalOwner } from './terminal-document.ts'
import { visualWidth } from './width.ts'
import { wrapText } from './wrap.ts'
import { displayText, normalizeBrTags } from '../multiline-utils.ts'
import { graphClassNames } from '../shared/graph-classes.ts'
import { checkAllClassLikeAuthoredStyles } from '../shared/style-props.ts'
import { terminalIds } from './identity.ts'
import { paintTerminalFrame } from './terminal-geometry.ts'
import { allocateChannelledBoxRoutes, bipartiteBuses, boxFaceSizes, type BusChoice, paintClassLikeCard, paintBoxBus, paintBoxBusText, paintBoxRoute, paintBoxText, renderWithBuses, reverseBoxes, type BoxPort, type BoxRelation, type TerminalBox } from './class-like-layout.ts'

interface PlacedEntity extends TerminalBox { entity: ErEntity; sections: string[][] }
const attributeText = (attr: ErAttribute) => `${attr.keys.length ? attr.keys.join(',') : '   '} ${attr.type} ${attr.name}${attr.comment ? ` # ${attr.comment}` : ''}`

/** Family-owned crow's-foot projection, measured along the port's normal. A
 * bus member's circle runs along that normal too, as its connected route does. */
function cardinalityMarkers(card: Cardinality, port: BoxPort, ascii: boolean, connected: boolean): TerminalMarker[] {
  if (card === 'parent') return [{ shape: 'hollow-diamond', direction: port.side, ascii }]
  const marker: TerminalMarker = { shape: card === 'one' || card === 'zero-one' ? 'cardinality-one' : 'cardinality-many', direction: port.side, ascii }
  return card === 'zero-one' || card === 'zero-many' ? [marker, { shape: 'circle', ascii, ...(connected ? { direction: port.side } : {}) }] : [marker]
}

export function renderErTerminal(text: string, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme, targetWidth?: number): TerminalArtifact {
  // A complete-bipartite block of alike relationships (one label, both
  // cardinalities and line style) draws as a bus when routing relation by
  // relation cannot finish. Buses place each block's sides in facing ranks,
  // which grouped entities do not allow.
  // The layout margin leaves room for routes above the cards. Rows no route
  // used are not part of the drawing: lay out again without them.
  const unused = { top: 0 }
  const drawn = renderWithBuses(choose => renderErCells(text, config, colorMode, theme, targetWidth, choose, unused), 12)
  if (!unused.top) return drawn
  const trim = unused.top
  try { return renderWithBuses(choose => renderErCells(text, config, colorMode, theme, targetWidth, choose, unused, trim), 12) } catch { return drawn }
}

function renderErCells(text: string, config: AsciiConfig, colorMode: ColorMode | undefined, theme: AsciiTheme | undefined, targetWidth: number | undefined, choose: BusChoice, unused: { top: number }, trim = 0): TerminalArtifact {
  targetWidth ??= config.targetWidth ?? config.maxWidth
  const diagram = parseErDiagram(text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('%%')))
  diagram.title ??= config.title === undefined ? undefined : normalizeBrTags(config.title)
  const finish = (doc: TerminalDocument): TerminalArtifact => {
    let top = doc.height
    doc.forEachCell((_x, y) => { top = Math.min(top, y) })
    unused.top = top < doc.height ? top : 0
    if (!diagram.title) return terminalArtifact(doc, { colorMode, theme })
    const lines = wrapText(displayText(diagram.title), targetWidth)
    const titled = new TerminalDocument(Math.max(doc.width, ...lines.map(visualWidth)), doc.height ? doc.height + lines.length + 1 : lines.length)
    titled.scope({ id: 'title', kind: 'label' }, () => lines.forEach((line, row) => titled.text(Math.floor((titled.width - visualWidth(line)) / 2), row, line)))
    if (doc.height) titled.overlay(doc, 0, lines.length + 1)
    return terminalArtifact(titled, { colorMode, theme })
  }
  checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.entities, diagram.groups)
  if (!diagram.entities.length && !diagram.groups.length) return finish(new TerminalDocument())
  const generated = terminalIds([...diagram.entities.map(entity => entity.id), ...diagram.groups.map(group => group.id)])
  const direction = diagram.direction ?? 'LR', horizontal = direction === 'LR' || direction === 'RL'
  const prepared = (value: DisplayTextInput) => wrapText(displayText(value), targetWidth ? Math.max(1, Math.floor(targetWidth / 3)) : undefined)
  const relations: BoxRelation[] = diagram.relationships.map((rel, index) => ({ id: generated(`relationship:${index}`), from: rel.entity1, to: rel.entity2, ...(rel.label ? { lines: prepared(resolveLabelContent(rel.label, rel.labelContent)) } : {}) }))
  const relationshipById = new Map<string, (typeof diagram.relationships)[number]>()
  relations.forEach((relation, index) => {
    if (!relationshipById.has(relation.id)) relationshipById.set(relation.id, diagram.relationships[index]!)
  })
  const buses = diagram.groups.length ? [] : choose(() => bipartiteBuses(relations, (relation, index) => {
    const rel = diagram.relationships[index]!
    return JSON.stringify([relation.lines ?? [], rel.cardinality1, rel.cardinality2, rel.identifying])
  }))
  const faceSizes = boxFaceSizes(relations, direction, undefined, buses)
  const sections = new Map(diagram.entities.map(entity => {
    const header = wrapText(displayText(resolveLabelContent(entity.label, entity.labelContent)), targetWidth ? Math.max(1, targetWidth - 8) : undefined)
    const attributes = entity.attributes.flatMap(attr => wrapText(attributeText(attr), targetWidth ? Math.max(1, targetWidth - 8) : undefined))
    return [entity.id, attributes.length ? [header, attributes] : [header]]
  }))
  const sizes = new Map(diagram.entities.map(entity => {
    const content = sections.get(entity.id)!, demand = faceSizes.get(entity.id)
    return [entity.id, { width: Math.max(4 + Math.max(0, ...content.flat().map(visualWidth)), demand?.width ?? 0), height: Math.max(content.reduce((count, section) => count + Math.max(1, section.length), 0) + content.length + 1, demand?.height ?? 0) }]
  }))
  // Preserve source order and disconnected components. The logical row/column
  // allocation changes with direction; card text and compartments never rotate.
  const adjacency = new Map(diagram.entities.map(entity => [entity.id, new Set<string>()]))
  for (const rel of relations) { adjacency.get(rel.from)?.add(rel.to); adjacency.get(rel.to)?.add(rel.from) }
  const seen = new Set<string>(), components: string[][] = []
  for (const entity of diagram.entities) {
    if (seen.has(entity.id)) continue
    const queue = [entity.id]; seen.add(entity.id)
    for (let index = 0; index < queue.length; index++) for (const next of adjacency.get(queue[index]!) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next) }
    const members = new Set(queue); components.push(diagram.entities.filter(item => members.has(item.id)).map(item => item.id))
  }
  // With buses, each component's entities take ranks along the flow: an
  // entity without a parent relationship first, each other after its parents.
  const rank = new Map<string, number>()
  const ranked = !diagram.groups.length
  if (ranked) {
    // Longest-path ranks along the relationships, in authored order; one
    // that would close a cycle is drawn back against the flow instead.
    const kept = new Map(diagram.entities.map(entity => [entity.id, [] as string[]]))
    const reaches = (from: string, goal: string): boolean => {
      const pending = [from], seen = new Set<string>()
      while (pending.length) {
        const id = pending.pop()!
        if (id === goal) return true
        if (seen.has(id)) continue
        seen.add(id)
        pending.push(...kept.get(id) ?? [])
      }
      return false
    }
    for (const rel of relations) if (rel.from !== rel.to && kept.has(rel.from) && kept.has(rel.to) && !kept.get(rel.from)!.includes(rel.to) && !reaches(rel.to, rel.from)) kept.get(rel.from)!.push(rel.to)
    const incoming = new Map(diagram.entities.map(entity => [entity.id, 0]))
    for (const targets of kept.values()) for (const id of targets) incoming.set(id, incoming.get(id)! + 1)
    const queue = diagram.entities.filter(entity => incoming.get(entity.id) === 0).map(entity => entity.id)
    queue.forEach(id => rank.set(id, 0))
    for (let index = 0; index < queue.length; index++)
      for (const id of kept.get(queue[index]!)!) {
        rank.set(id, Math.max(rank.get(id) ?? 0, rank.get(queue[index]!)! + 1))
        incoming.set(id, incoming.get(id)! - 1)
        if (incoming.get(id) === 0) queue.push(id)
      }
  }
  // Within a rank, cards follow the mean position of their neighbours in the
  // adjacent rank (two sweeps each way), so related cards face each other and
  // a relationship does not detour round an unrelated card. A card related to
  // no card of that rank keeps its place after those that are; source order
  // breaks ties.
  const levels = new Map<string, number>()
  if (ranked) {
    const ordered = new Map<number, string[]>()
    for (const entity of diagram.entities) ordered.set(rank.get(entity.id)!, [...(ordered.get(rank.get(entity.id)!) ?? []), entity.id])
    const depth = Math.max(0, ...rank.values())
    const sweep = (level: number, reference: number) => {
      const peers = ordered.get(reference) ?? [], current = ordered.get(level) ?? []
      const key = new Map(current.map(id => {
        const positions = [...adjacency.get(id) ?? []].flatMap(other => { const at = peers.indexOf(other); return at < 0 ? [] : [at] })
        return [id, positions.length ? positions.reduce((sum, at) => sum + at, 0) / positions.length : Infinity] as const
      }))
      ordered.set(level, [...current].sort((a, b) => key.get(a)! - key.get(b)!))
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let level = 1; level <= depth; level++) sweep(level, level - 1)
      for (let level = depth - 1; level >= 0; level--) sweep(level, level + 1)
    }
    for (const ids of ordered.values()) ids.forEach((id, index) => levels.set(id, index))
  }
  const placed = new Map<string, PlacedEntity>(), byId = new Map(diagram.entities.map(entity => [entity.id, entity]))
  const labelWidth = Math.max(0, ...relations.flatMap(rel => rel.lines ?? []).map(visualWidth)), labelHeight = Math.max(0, ...relations.map(rel => rel.lines?.length ?? 0))
  // Routing may widen every gap and the outer margin by `channel` cells when a corridor fills.
  let channel = 0
  interface GroupFrame extends TerminalBox { children: Array<PlacedEntity | GroupFrame>; labelLines: string[]; parentId?: string; members: string[] }
  let groupFrames: GroupFrame[] = []
  const allocateEntities = () => {
  placed.clear()
  const horizontalGap = Math.max(8, labelWidth + 6) + channel, verticalGap = Math.max(8, labelHeight + 6) + channel
  const marginX = 4 + channel, marginY = Math.max(0, 4 + channel - trim)
  const marginAxis = horizontal ? marginX : marginY, marginCross = horizontal ? marginY : marginX
  let componentCross = marginCross
  for (const component of components) {
    if (ranked) {
      let axis = marginAxis, componentEnd = componentCross
      for (let level = 0; component.some(id => rank.get(id)! >= level); level++) {
        let cross = componentCross, extent = 0
        for (const id of component.filter(item => rank.get(item) === level).sort((a, b) => levels.get(a)! - levels.get(b)!)) {
          const entity = byId.get(id)!, size = sizes.get(id)!
          placed.set(id, { id, entity, sections: sections.get(id)!, ...size, x: horizontal ? axis : cross, y: horizontal ? cross : axis })
          cross += (horizontal ? size.height + verticalGap : size.width + horizontalGap)
          extent = Math.max(extent, horizontal ? size.width : size.height)
          componentEnd = Math.max(componentEnd, cross)
        }
        axis += extent + (horizontal ? horizontalGap : verticalGap)
      }
      componentCross = componentEnd
      continue
    }
    const perRow = Math.max(2, Math.ceil(Math.sqrt(component.length)))
    let axis = marginAxis, cross = componentCross, rowCount = 0, rowExtent = 0, componentEnd = componentCross
    for (const id of component) {
      const entity = byId.get(id)!, size = sizes.get(id)!
      if (rowCount >= perRow) { cross += rowExtent + (horizontal ? verticalGap : horizontalGap); axis = marginAxis; rowCount = 0; rowExtent = 0 }
      placed.set(id, { id, entity, sections: sections.get(id)!, ...size, x: horizontal ? axis : cross, y: horizontal ? cross : axis })
      axis += (horizontal ? size.width : size.height) + (horizontal ? horizontalGap : verticalGap)
      rowExtent = Math.max(rowExtent, horizontal ? size.height : size.width)
      componentEnd = Math.max(componentEnd, cross + rowExtent); rowCount++
    }
    componentCross = componentEnd + (horizontal ? verticalGap : horizontalGap)
  }
  reverseBoxes(placed.values(), direction, Math.min(marginX, marginY))
  groupFrames = []
  if (diagram.groups.length) {
    const move = (box: PlacedEntity | GroupFrame, dx: number, dy: number): void => {
      box.x += dx; box.y += dy
      if ('children' in box) box.children.forEach(child => move(child, dx, dy))
    }
    const build = (id: string): GroupFrame => {
      const group = diagram.groups.find(item => item.id === id)!, labelLines = prepared(resolveLabelContent(group.label, group.labelContent))
      const frameClearance = 4 + channel, headerHeight = labelLines.length + 1
      const children: Array<PlacedEntity | GroupFrame> = [
        ...diagram.entities.filter(entity => entity.groupId === id).map(entity => placed.get(entity.id)!),
        ...diagram.groups.filter(item => item.parentId === id).map(item => build(item.id)),
      ]
      const localDirection = group.direction ?? direction, alongX = localDirection === 'LR' || localDirection === 'RL'
      const ordered = localDirection === 'RL' || localDirection === 'BT' ? [...children].reverse() : children
      let axis = alongX ? frameClearance : headerHeight + frameClearance
      for (const child of ordered) {
        const x = alongX ? axis : frameClearance, y = alongX ? headerHeight + frameClearance : axis
        move(child, x - child.x, y - child.y)
        axis += alongX ? child.width + horizontalGap : child.height + verticalGap
      }
      const size = faceSizes.get(id)
      const frame: GroupFrame = {
        id, parentId: group.parentId, children, labelLines, members: [...group.entityIds, ...children.filter(child => 'children' in child).map(child => child.id)],
        container: true, headerHeight,
        // A column of cards leaves room for a caption beside the line down
        // its middle, a blank column off it and clear of the frame.
        x: 0, y: 0, width: Math.max(8, ...labelLines.map(line => visualWidth(line) + 4), ...children.map(child => child.x + child.width + frameClearance), ...(alongX || !labelWidth ? [] : children.map(child => child.x + Math.ceil(child.width / 2) + labelWidth + 4)), size?.width ?? 0),
        height: Math.max(labelLines.length + 4, ...children.map(child => child.y + child.height + frameClearance), size?.height ?? 0),
      }
      groupFrames.push(frame); return frame
    }
    const roots: Array<PlacedEntity | GroupFrame> = [
      ...diagram.groups.filter(group => !group.parentId).map(group => build(group.id)),
      ...diagram.entities.filter(entity => !entity.groupId).map(entity => placed.get(entity.id)!),
    ]
    const ordered = direction === 'RL' || direction === 'BT' ? [...roots].reverse() : roots
    let axis = marginAxis
    for (const item of ordered) {
      const x = horizontal ? axis : marginX, y = horizontal ? marginY : axis
      move(item, x - item.x, y - item.y); axis += horizontal ? item.width + horizontalGap : item.height + verticalGap
    }
    // Routes cross a group's header band like its other borders, around its label.
    for (const frame of groupFrames) frame.headerLabel = { x: frame.x + 1, y: frame.y, width: Math.max(0, ...frame.labelLines.map(visualWidth)) + 2, height: frame.labelLines.length }
  }
  }
  // A relationship keeps off the cards it does not join where it can (grouped
  // official #18 ran "title2" -> C2 along C1's border and up its side).
  const routes = allocateChannelledBoxRoutes(next => {
  channel = next
  allocateEntities()
  for (let pass = 0; pass < relations.length * 2 + 2; pass++) {
    const demand = boxFaceSizes(relations, direction, [...placed.values(), ...groupFrames], buses)
    let changed = false
    for (const [id, size] of demand) {
      const previous = faceSizes.get(id) ?? { width: 0, height: 0 }
      if (previous.width < size.width || previous.height < size.height) { faceSizes.set(id, { width: Math.max(previous.width, size.width), height: Math.max(previous.height, size.height) }); changed = true }
      const card = sizes.get(id)
      if (card && (card.width < size.width || card.height < size.height)) { card.width = Math.max(card.width, size.width); card.height = Math.max(card.height, size.height); changed = true }
    }
    if (!changed) break
    allocateEntities()
  }
  return { boxes: [...placed.values(), ...groupFrames] }
  }, relations, direction, { buses, clearOfCards: true }), doc = new TerminalDocument()
  for (const group of diagram.groups) {
    const properties = new Set([...graphClassNames(group.className).flatMap(name => Object.keys(diagram.classDefs.get(name) ?? {})), ...Object.keys(group.inlineStyle ?? {})])
    for (const property of properties) doc.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `subgraph:${group.id}:style:${property}`, message: `Subgraph ${group.id} style ${property} is preserved in source. The terminal draws its title and cell border.` })
  }
  for (const group of [...groupFrames].reverse()) {
    const owner = doc.element({ id: group.id, kind: 'cluster', parent: group.parentId === undefined ? undefined : { id: group.parentId, kind: 'cluster' }, members: group.members })
    paintTerminalFrame(doc, group, owner, config.useAscii)
    doc.scope(owner, () => group.labelLines.forEach((line, row) => doc.text(group.x + 2, group.y + row, line)))
  }
  // A bus's members are painted together, at its first member, each keeping
  // its own connected route through the shared ink.
  const busOf = new Map(buses.flatMap(bus => bus.members.map(index => [index, bus] as const)))
  const owners = routes.map((route, index) => {
    const rel = relationshipById.get(route.relation.id)!, bus = busOf.get(index)
    return doc.element({ id: route.relation.id, kind: 'edge', from: rel.entity1, to: rel.entity2, ...(bus ? { route: 'connected' as const, bundle: bus.id } : {}) })
  })
  const joins: Array<{ owner: TerminalOwner; port: (typeof routes)[number]['source'] }> = []
  for (const [index, route] of routes.entries()) {
    const rel = relationshipById.get(route.relation.id)!, owner = owners[index]!, bus = busOf.get(index)
    if (!bus) paintBoxRoute(doc, route, owner, config.useAscii, !rel.identifying)
    else if (bus.members[0] === index) {
      const members = bus.members.map(member => routes[member]!)
      paintBoxBus(doc, members, bus.members.map(member => owners[member]!), config.useAscii, !rel.identifying)
      paintBoxBusText(doc, members, member => owners[bus.members[member]!]!)
    }
    for (const [end, port, card] of [['start', route.source, rel.cardinality1], ['end', route.target, rel.cardinality2]] as const) {
      const dx = port.side === 'L' ? -1 : port.side === 'R' ? 1 : 0, dy = port.side === 'T' ? -1 : port.side === 'B' ? 1 : 0
      const markers = cardinalityMarkers(card, port, config.useAscii, !!bus)
      doc.expectMarkers(owner, end, markers)
      if (!markers.length) joins.push({ owner, port })
      markers.forEach((marker, index) => doc.marker(port.x + dx * index, port.y + dy * index, marker, { owner, role: 'arrow' }))
    }
    if (!bus) paintBoxText(doc, route.label, owner)
  }
  for (const box of placed.values()) {
    const owner = doc.element({ id: box.id, kind: 'node', parent: box.entity.groupId === undefined ? undefined : { id: box.entity.groupId, kind: 'cluster' } })
    paintClassLikeCard(doc, box, owner, 'er', config.useAscii, diagram.classDefs, box.entity, generated)
  }
  joinUnmarkedEnds(doc, joins, config.useAscii)
  return finish(doc)
}

