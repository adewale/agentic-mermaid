import type { AsciiContext } from '../agent/families.ts'
import { checkAllGraphAuthoredStyles } from '../shared/style-props.ts'
import { parseSwimlaneDrawing } from '../swimlane/parser.ts'
import { convertToAsciiGraph } from './converter.ts'
import { drawNode, joinUnmarkedEnds, paintNodeBox } from './draw.ts'
import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
import { paintContainerTitle } from './container-title.ts'
import { TerminalDocument, terminalEdgeLineStyle, terminalEdgeMarker, type TerminalOwner, oppositeTerminalSide } from './terminal-document.ts'
import { facePortExtent, paintTerminalFrame } from './terminal-geometry.ts'
import { prepareCellText } from './prepared-text.ts'
import { BOX_ROUTE_APPROACH_DISTANCE, allocateChannelledBoxRoutes, paintBoxRoute, paintBoxText, type TerminalBox } from './class-like-layout.ts'
import { swimlanePartitions } from '../swimlane/model.ts'
import { swimlaneGrid, type LaneCell } from '../swimlane/grid.ts'
import type { MermaidSubgraph } from '../types.ts'
import { AsciiWidthError } from './width-error.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { graphEdgePublicIds } from '../shared/edge-selectors.ts'
import { graphEdgeInk } from '../shared/edge-ink.ts'
import { resolveEdgeInlineStyle } from '../color-resolver.ts'

interface Item extends TerminalBox {
  children: Item[]
  lines: readonly string[]
  labelWidth: number
  parent?: string
}

/** The terminal compositor places tasks on the grid the SVG layout uses
 * (swimlaneGrid): every task on its step along the flow, shared by all lanes,
 * and on its track across its lane. The lanes tile one pool frame, each
 * sharing one divider with the next, and every route crosses a divider
 * straight through, never along it. Groups nested in a lane frame their
 * tasks. Authored lane identities, nested memberships and shape-specific
 * cards are retained; the box router owns the physical connector ports. */
export function renderSwimlaneTerminal(context: AsciiContext): TerminalArtifact {
  const parsed = parseSwimlaneDrawing(context.source)
  checkAllGraphAuthoredStyles(parsed)
  const config = { ...context.config, graphDirection: parsed.direction === 'LR' || parsed.direction === 'RL' ? 'LR' as const : 'TD' as const,
    reverseDirection: parsed.direction === 'RL', flippedVertically: false }
  const graph = convertToAsciiGraph(parsed, config)
  const horizontal = parsed.direction === 'LR' || parsed.direction === 'RL'
  const reversed = parsed.direction === 'RL' || parsed.direction === 'BT'
  const degree = new Map<string, number>()
  for (const edge of parsed.edges) for (const id of [edge.source, edge.target]) degree.set(id, (degree.get(id) ?? 0) + 1)
  const asciiNodes = new Map(graph.nodes.map(node => [node.name, node]))
  const maxWidth = context.options.targetWidth ?? context.options.maxWidth ?? context.config.maxWidth
  const text = (value: string) => prepareCellText(value, { display: 'formatted', ...(maxWidth ? { maxWidth: Math.max(1, maxWidth - 10) } : {}) })
  const leafText = new Map<string, ReturnType<typeof text>>()
  for (const node of graph.nodes) {
    const block = text(node.displayLabel)
    node.displayLabel = block.lines.join('\n')
    leafText.set(node.name, block)
  }
  const partitions = swimlanePartitions(parsed)
  const grid = swimlaneGrid(parsed, partitions)
  // Each task's innermost container, and each nested group's parent.
  const parentOf = new Map<string, string>(), sources = new Map<string, MermaidSubgraph>()
  partitions.forEach(lane => {
    for (const id of lane.nodes) parentOf.set(id, lane.id)
    const visit = (group: MermaidSubgraph, parent: string): void => {
      sources.set(group.id, group); parentOf.set(group.id, parent)
      for (const id of group.nodeIds) if (lane.nodes.has(id) && parentOf.get(id) === lane.id) parentOf.set(id, group.id)
      group.children.forEach(child => visit(child, group.id))
    }
    for (const group of lane.source?.children ?? []) visit(group, lane.id)
  })
  const titleOf = new Map<string, ReturnType<typeof text>>()
  const title = (id: string, label: string) => { let block = titleOf.get(id); if (!block) { block = text(label); titleOf.set(id, block) } return block }
  // Runs crossing the lanes within one step leave their cards side by side:
  // across a horizontal flow from the bottom and top faces, across a
  // vertical one from the right and left faces, at ports the box router
  // spreads evenly along each face in the order it meets them
  // (allocateFacePort), self-loops last on the bottom or right face they
  // share. The outermost runs' captions sit outside them (below); a
  // captioned run with a run on each side has its caption only between
  // neighbours, so such a face spaces every pair of its ports to hold its
  // widest (or, across a vertical flow, tallest) middle caption beside its
  // own run and a blank cell before the next: a blank column, the caption
  // and a blank column beside a vertical run, the caption's rows and a
  // blank row beside a horizontal one, whose caption sits on the rows next
  // to it.
  const faceSpread = new Map<string, number>(), facePorts = new Map<string, { id: string; captions: Array<number | undefined> }>()
  const [first, second] = horizontal ? ['B', 'T'] as const : ['R', 'L'] as const
  const addPort = (id: string, side: 'T' | 'B' | 'L' | 'R', caption: number | undefined) => {
    const face = facePorts.get(`${id}\0${side}`) ?? { id, captions: [] }
    face.captions.push(caption); facePorts.set(`${id}\0${side}`, face)
  }
  for (const edge of parsed.edges) {
    const from = grid.cellOf.get(edge.source), to = grid.cellOf.get(edge.target)
    if (!from || !to || from.lane === to.lane || grid.rank.get(from) !== grid.rank.get(to) || from.id !== edge.source || to.id !== edge.target) continue
    const block = edge.label ? text(edge.label) : undefined, caption = block && (horizontal ? block.width : block.lines.length), [earlier, later] = from.lane < to.lane ? [from, to] : [to, from]
    addPort(earlier.id, first, caption); addPort(later.id, second, caption)
  }
  for (const edge of parsed.edges) if (edge.source === edge.target && facePorts.has(`${edge.source}\0${first}`)) addPort(edge.source, first, undefined)
  for (const { id, captions } of facePorts.values()) {
    const middle = captions.slice(1, -1).filter((caption): caption is number => caption !== undefined)
    if (middle.length) faceSpread.set(id, Math.max(faceSpread.get(id) ?? 0, (captions.length + 1) * (Math.max(...middle) + (horizontal ? 3 : 2)) + 1))
  }
  // A card is as large as its text and the ports its hand-offs need.
  const cardSize = (cell: LaneCell): { width: number; height: number } => {
    if (cell.group) { const block = title(cell.id, cell.group.label); return { width: Math.max(10, block.width + 4), height: block.lines.length + 4 } }
    const block = leafText.get(cell.id)!, capacity = facePortExtent(degree.get(cell.id) ?? 0), spread = faceSpread.get(cell.id) ?? 0
    return { width: Math.max(6, block.width + 4, capacity, horizontal ? spread : 0), height: Math.max(block.lines.length + 2, capacity, horizontal ? 0 : spread) }
  }
  // A nested group's frame: its border and title rows above its members, a
  // blank row below them and room at its sides. Members at a frame's edge
  // keep that room, for every frame whose edge they lie on.
  const frameRoom = (group: MermaidSubgraph) => { const block = title(group.id, group.label); return { top: block.lines.length + 5, bottom: 2, side: 3 } }
  // A task's self-loops nest round its right-bottom corner (the box router's
  // loop slots, three cells past its ports): out of the right side, past the
  // bottom and up into the bottom face, the n-th loop's port 2n + 2 cells or
  // more in from the corner, its caption under its bottom run, each loop two
  // cells or a caption past the last. They stay inside the group frame that
  // holds the task, a blank cell clear of it: how far past the card's right
  // side and bottom they reach, and the room that needs beyond the frame's
  // own. A lane's pads widen with the routing channel instead.
  const loopRoom = new Map<string, { right: number; bottom: number }>()
  const nestedIn = new Set(grid.nested.flatMap(nest => nest.cells.map(cell => cell.id)))
  for (const id of new Set(parsed.edges.filter(edge => edge.source === edge.target && edge.style !== 'invisible').map(edge => edge.source))) {
    if (!nestedIn.has(id)) continue
    let right = 0, bottom = 0, x = BOX_ROUTE_APPROACH_DISTANCE + 2, y = BOX_ROUTE_APPROACH_DISTANCE + 2, n = 0
    for (const edge of parsed.edges) if (edge.source === id && edge.target === id && edge.style !== 'invisible') {
      const block = edge.label ? text(edge.label) : undefined, width = block?.width ?? 0, height = block?.lines.length ?? 0
      right = Math.max(x, width - 2 - 2 * n); bottom = y + height
      x = Math.max(x + 2, width - 2 * n); y = block ? y + height + 2 : y + 2; n++
    }
    loopRoom.set(id, { right: Math.max(0, right + 2 - 3), bottom: Math.max(0, bottom + 2 - 2) })
  }
  const loopRoomOf = (id: string) => loopRoom.get(id) ?? { right: 0, bottom: 0 }
  const margins = new Map<LaneCell, { alongBefore: number; alongAfter: number; acrossBefore: number; acrossAfter: number }>()
  for (const nest of grid.nested) {
    const room = frameRoom(nest.group), ranks = nest.cells.map(cell => grid.rank.get(cell)!), from = Math.min(...ranks), to = Math.max(...ranks)
    const frame = horizontal ? { alongBefore: room.side, alongAfter: room.side, acrossBefore: room.top, acrossAfter: room.bottom } : { alongBefore: room.top, alongAfter: room.bottom, acrossBefore: room.side, acrossAfter: room.side }
    for (const cell of nest.cells) {
      const margin = margins.get(cell) ?? { alongBefore: 0, alongAfter: 0, acrossBefore: 0, acrossAfter: 0 }, at = grid.rank.get(cell)!, track = grid.track.get(cell)!
      if (at === (reversed ? to : from)) margin.alongBefore += frame.alongBefore
      if (at === (reversed ? from : to)) margin.alongAfter += frame.alongAfter
      if (track === nest.track) margin.acrossBefore += frame.acrossBefore
      if (track === nest.track + nest.tracks - 1) margin.acrossAfter += frame.acrossAfter
      margins.set(cell, margin)
    }
  }
  for (const cell of grid.cells) {
    const room = loopRoom.get(cell.id)
    if (!room) continue
    const margin = margins.get(cell) ?? { alongBefore: 0, alongAfter: 0, acrossBefore: 0, acrossAfter: 0 }
    if (horizontal) { margin.alongAfter += room.right; margin.acrossAfter += room.bottom } else { margin.acrossAfter += room.right; margin.alongAfter += room.bottom }
    margins.set(cell, margin)
  }
  const none = { alongBefore: 0, alongAfter: 0, acrossBefore: 0, acrossAfter: 0 }
  const captionRoom: number[] = []
  for (const edge of parsed.edges) {
    const from = grid.cellOf.get(edge.source), to = grid.cellOf.get(edge.target)
    if (!edge.label || !from || !to || grid.rank.get(from) === grid.rank.get(to)) continue
    const block = text(edge.label), at = Math.min(grid.rank.get(from)!, grid.rank.get(to)!)
    captionRoom[at] = Math.max(captionRoom[at] ?? 0, (horizontal ? block.width : block.lines.length) + 8)
  }
  // A captioned hand-off within one step runs straight across the lanes. Its
  // caption sits on that run, a blank cell from the cards and dividers, in
  // the earlier lane it joins when that lane has room past its card, else in
  // the later one, whose first track then starts past the caption. Beside the
  // vertical run of a horizontal flow the caption also reaches along the flow,
  // past the step's centre.
  // Two captioned runs crossing the same divider within one step (a
  // reciprocal pair, or two hand-offs from one card) lie side by side, a few
  // cells apart, too close to seat a caption between them: one caption sits
  // beside the far side of each, so the step also reaches before its centre,
  // past the half of its widest card and the caption.
  const laneCaptions = new Map<number, Array<{ earlier: LaneCell; later: LaneCell; room: number }>>(), stepCaptions: number[] = [], stepRuns = new Map<number, Array<{ lanes: readonly [number, number]; width: number }>>()
  for (const edge of parsed.edges) {
    const from = grid.cellOf.get(edge.source), to = grid.cellOf.get(edge.target)
    if (!edge.label || !from || !to || from.lane === to.lane || grid.rank.get(from) !== grid.rank.get(to)) continue
    const block = text(edge.label), [earlier, later] = from.lane < to.lane ? [from, to] : [to, from], at = grid.rank.get(from)!
    laneCaptions.set(later.lane, [...(laneCaptions.get(later.lane) ?? []), { earlier, later, room: (horizontal ? block.lines.length : block.width) + 2 }])
    if (horizontal) {
      stepCaptions[at] = Math.max(stepCaptions[at] ?? 0, block.width + 3)
      stepRuns.set(at, [...(stepRuns.get(at) ?? []), { lanes: [earlier.lane, later.lane], width: block.width }])
    }
  }
  const besideRuns: number[] = []
  for (const [at, runs] of stepRuns) runs.forEach((run, index) => {
    const shared = runs.filter((other, otherIndex) => otherIndex !== index && other.lanes[0] < run.lanes[1] && run.lanes[0] < other.lanes[1])
    if (shared.length > 0) besideRuns[at] = Math.max(besideRuns[at] ?? 0, run.width, ...shared.map(other => other.width))
  })
  // Every lane, rank and track gap widens by `channel` cells when routing
  // fills a corridor; the first placement uses the base spacing.
  const place = (channel: number): Item[] => {
    const pad = 4 + channel, gap = 8 + channel, trackGap = 4 + channel, origin = 4 + channel
    const along = (size: { width: number; height: number }) => horizontal ? size.width : size.height
    const across = (size: { width: number; height: number }) => horizontal ? size.height : size.width
    // Steps along the flow, aligned across all lanes on the cell where a
    // face's single port lies (allocateFacePort), so aligned hand-offs run straight.
    const before = Array.from({ length: grid.ranks }, () => 0), after = Array.from({ length: grid.ranks }, () => 0), halves = Array.from({ length: grid.ranks }, () => 0)
    for (const cell of grid.cells) {
      const at = grid.rank.get(cell)!, size = along(cardSize(cell)), margin = margins.get(cell) ?? none, half = Math.floor((size - 1) / 2)
      before[at] = Math.max(before[at]!, margin.alongBefore + half); after[at] = Math.max(after[at]!, margin.alongAfter + size - half)
      halves[at] = Math.max(halves[at]!, half)
    }
    // A vertical flow titles every lane across its top; a horizontal one
    // titles each lane at the top of its own band.
    const laneTitles = partitions.map(lane => title(lane.id, lane.label)), header = (lines: number) => lines + 2
    const top = horizontal ? 0 : Math.max(...laneTitles.map(block => header(block.lines.length)))
    // A captioned hand-off between neighbouring steps widens the space it
    // runs along to hold its caption beside its turns.
    const room = (at: number) => Math.max(gap, captionRoom[at] ?? 0)
    // A step's caption reaches past its centre into the gap after it, or the
    // lane's pad after the last step.
    stepCaptions.forEach((reach, at) => {
      const following = (reversed ? at > 0 : at < grid.ranks - 1) ? room(reversed ? at - 1 : at) + channel : pad
      after[at] = Math.max(after[at]!, reach - following)
    })
    // Side-by-side runs' captions also reach before the centre: a run leaves
    // its card's face at least one cell inside the card's near corner, and
    // its caption stands a blank cell from the run and from whatever
    // precedes the step (the lane's leading pad, or the gap before it).
    besideRuns.forEach((width, at) => {
      const preceding = (reversed ? at < grid.ranks - 1 : at > 0) ? room(reversed ? at : at - 1) + channel : pad + 1
      before[at] = Math.max(before[at]!, halves[at]! + width + 1 - preceding)
    })
    const centre: number[] = []
    let cursor = (horizontal ? 1 : top) + pad
    for (let step = 0; step < grid.ranks; step++) {
      const at = reversed ? grid.ranks - 1 - step : step
      centre[at] = cursor + before[at]!
      cursor += before[at]! + after[at]! + (step + 1 < grid.ranks ? room(reversed ? at - 1 : at) + channel : 0)
    }
    const length = Math.max(cursor + pad + 1, ...laneTitles.map(block => block.width + 6))
    // Tracks across each lane; each lane after the first starts on the
    // divider it shares with the one before.
    const items = new Map<string, Item>(), lanes: Item[] = []
    let laneStart = origin
    partitions.forEach((lane, index) => {
      const tracks = Array.from({ length: grid.tracks[index]! }, () => ({ size: 0, before: 0, after: 0 }))
      for (const cell of grid.cells) if (cell.lane === index) {
        const track = tracks[grid.track.get(cell)!]!, margin = margins.get(cell) ?? none
        track.size = Math.max(track.size, across(cardSize(cell))); track.before = Math.max(track.before, margin.acrossBefore); track.after = Math.max(track.after, margin.acrossAfter)
      }
      const block = laneTitles[index]!, lead = horizontal ? header(block.lines.length) : 1
      // Each track's centre, from the end of the lane's leading pad.
      const toCentre: number[] = []
      let extent = 0
      for (const track of tracks) { extent += track.before; toCentre.push(extent + Math.floor((track.size - 1) / 2)); extent += track.size + track.after + trackGap }
      // The pad grows where a caption has no room in the earlier lane (whose
      // far divider this lane starts on) and its later card starts too soon.
      const leading = Math.max(pad, ...(laneCaptions.get(index) ?? []).flatMap(({ earlier, later, room }) => {
        const card = items.get(earlier.id)!
        if (laneStart - (horizontal ? card.y + card.height : card.x + card.width) >= room) return []
        return [room - (toCentre[grid.track.get(later)!]! - Math.floor((across(cardSize(later)) - 1) / 2))]
      }))
      const centres = toCentre.map(at => laneStart + lead + leading + at)
      const offset = laneStart + lead + leading + extent
      const thickness = Math.max(offset - trackGap + pad + 1 - laneStart, horizontal ? 0 : block.width + 6)
      const box: Item = { id: lane.id, x: horizontal ? origin : laneStart, y: horizontal ? laneStart : origin, width: horizontal ? length : thickness, height: horizontal ? thickness : length,
        container: true, headerHeight: block.lines.length + 2, children: [], lines: block.lines, labelWidth: block.width }
      lanes.push(box); items.set(lane.id, box)
      for (const cell of grid.cells) if (cell.lane === index) {
        const size = cardSize(cell), a = centre[grid.rank.get(cell)!]! - Math.floor((along(size) - 1) / 2), c = centres[grid.track.get(cell)!]! - Math.floor((across(size) - 1) / 2)
        const block = cell.group ? title(cell.id, cell.group.label) : leafText.get(cell.id)!
        items.set(cell.id, { id: cell.id, parent: parentOf.get(cell.id) ?? lane.id, x: horizontal ? origin + a : c, y: horizontal ? c : origin + a, ...size,
          children: [], lines: block.lines, labelWidth: block.width, ...(cell.group ? { container: true, headerHeight: block.lines.length + 1 } : {}) })
      }
      laneStart += thickness - 1
    })
    // Each nested frame spans its members, innermost first.
    const frames: Item[] = []
    for (const nest of [...grid.nested].reverse()) {
      const room = frameRoom(nest.group), block = title(nest.group.id, nest.group.label)
      const inner = [...nest.cells.map(cell => items.get(cell.id)!), ...nest.group.children.flatMap(child => items.get(child.id) ?? [])]
      let x0 = Math.min(...inner.map(box => box.x)) - room.side, x1 = Math.max(...inner.map(box => box.x + box.width + loopRoomOf(box.id).right)) + room.side
      const y0 = Math.min(...inner.map(box => box.y)) - room.top, y1 = Math.max(...inner.map(box => box.y + box.height + loopRoomOf(box.id).bottom)) + room.bottom
      if (x1 - x0 < block.width + 4) { const grow = block.width + 4 - (x1 - x0); x0 -= Math.floor(grow / 2); x1 += Math.ceil(grow / 2) }
      const frame: Item = { id: nest.group.id, parent: parentOf.get(nest.group.id), x: x0, y: y0, width: x1 - x0, height: y1 - y0, container: true, headerHeight: block.lines.length + 1, children: [], lines: block.lines, labelWidth: block.width }
      items.set(frame.id, frame); frames.unshift(frame)
    }
    const boxes = [...lanes, ...frames, ...[...items.values()].filter(item => !lanes.includes(item) && !frames.includes(item))]
    for (const item of boxes) {
      if (item.parent) items.get(item.parent)?.children.push(item)
      // Hand-offs cross a container's header band like its other borders, around its title.
      if (item.container) item.headerLabel = { x: item.x + 1, y: item.y, width: item.labelWidth + 2, height: item.lines.length + 1 }
    }
    return boxes
  }
  const publicIds = graphEdgePublicIds(parsed)
  const relations = parsed.edges.map((edge, index) => ({ id: publicIds[index]!, from: edge.source, to: edge.target,
    ...(edge.label ? { lines: text(edge.label).lines } : {}) }))
  let boxes: Item[] = []
  // A caption is sought first in a lane its hand-off joins: the middle of the
  // route's run inside its target lane, or its source lane when it runs back
  // across the lanes, never a lane it only crosses.
  const laneIndex = new Map<string, number>()
  partitions.forEach((lane, index) => { for (const id of lane.nodes) laneIndex.set(id, index) })
  const captionAnchor = (relation: { from: string; to: string }, points: readonly Readonly<{ x: number; y: number }>[]) => {
    const from = laneIndex.get(relation.from), to = laneIndex.get(relation.to)
    if (from === undefined || to === undefined || Math.abs(from - to) < 2) return undefined
    const lane = boxes.find(box => box.id === partitions[to > from ? to : from]!.id)!
    const inside = points.filter(point => point.x > lane.x && point.x < lane.x + lane.width - 1 && point.y > lane.y && point.y < lane.y + lane.height - 1)
    return inside[Math.floor(inside.length / 2)]
  }
  const routes = allocateChannelledBoxRoutes(channel => ({ boxes: boxes = place(channel) }), relations, parsed.direction, { captionAnchor })
  const document = new TerminalDocument()
  for (const box of boxes.filter(box => box.container)) {
    const owner: TerminalOwner = { id: box.id, kind: 'subgraph', ...(box.parent ? { parent: { id: box.parent, kind: 'subgraph' } } : {}), members: box.children.map(child => child.id) }
    paintTerminalFrame(document, box, owner, config.useAscii)
    paintContainerTitle(document, 'lane', box, box.lines, owner)
  }
  const joins: Array<{ owner: TerminalOwner; port: (typeof routes)[number]['source'] }> = []
  for (const [index, route] of routes.entries()) {
    const edge = parsed.edges[index]!
    // The SVG's decisions, as the grid layout takes them (graphEdgeInk).
    const ink = graphEdgeInk({ style: edge.style, inlineStyle: resolveEdgeInlineStyle(index, parsed), label: edge.label }, config.edgeStroke)
    if (!ink.line && !ink.markers && !ink.caption) continue
    const owner: TerminalOwner = { id: route.relation.id, kind: 'edge', from: edge.source, to: edge.target, ...(ink.line ? { route: 'connected' as const } : {}) }
    if (ink.line) paintBoxRoute(document, route, owner, config.useAscii, terminalEdgeLineStyle(edge.style))
    else if (ink.markers) {
      // Markers without their line stand at the route's ports.
      const element = document.element(owner)
      document.port(element, route.path.source); document.port(element, route.path.target)
    }
    if (ink.line || ink.markers) for (const end of ['start', 'end'] as const) {
      const enabled = ink.markers && (end === 'start' ? edge.hasArrowStart : edge.hasArrowEnd)
      const port = end === 'start' ? route.source : route.target
      const marker = terminalEdgeMarker(end === 'start' ? edge.startMarker : edge.endMarker, oppositeTerminalSide(port.side), config.useAscii)
      document.expectMarkers(owner, end, enabled ? [marker] : [])
      if (enabled) document.marker(port.x, port.y, marker, { owner, role: 'arrow' })
      else if (ink.line) joins.push({ owner, port })
    }
    if (ink.caption) paintBoxText(document, route.label, owner)
  }
  for (const box of boxes.filter(box => !box.container)) {
    const node = asciiNodes.get(box.id)!
    node.gridCoord = { x: 0, y: 0 }
    graph.columnWidth = new Map([[0, 1], [1, box.width - 2]])
    graph.rowHeight = new Map([[0, 1], [1, box.height - 2]])
    document.region({ id: box.id, kind: 'node', parent: { id: box.parent!, kind: 'subgraph' } }, box)
    paintNodeBox(document, node, graph, drawNode(node, graph), box)
  }
  joinUnmarkedEnds(document, joins, config.useAscii)
  if (maxWidth && document.width > maxWidth) throw new AsciiWidthError(maxWidth, document.width, 'swimlane', 'MINIMUM_GEOMETRY')
  const diagramTitle = frontmatterTitle(context.source.frontmatter)
  if (diagramTitle) {
    const output = new TerminalDocument(), lines = text(diagramTitle).lines
    output.textBlock(0, 0, lines, { owner: { id: 'title', kind: 'label' }, role: 'text' })
    output.overlay(document, 0, lines.length + 1)
    return terminalArtifact(output, { colorMode: context.colorMode, theme: context.theme })
  }
  return terminalArtifact(document, { colorMode: context.colorMode, theme: context.theme })
}
