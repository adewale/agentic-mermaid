// ============================================================================
// ASCII renderer — room for annotations beside their targets
//
// A seat (AsciiSeat) is room for annotations, State notes, on one side of a
// node or container, across the flow it is laid out in. Once every node is
// placed, and before columns, rows and edges are sized and routed, each
// seat takes a grid spot of its own next to its target, and the cells
// between the two, so edge routing, labels, cards and frames keep out of it
// as they keep out of any card.
// ============================================================================

import type { AsciiGraph, AsciiNode, AsciiSubgraph, Canvas, GridCoord } from './types.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import type { TerminalBounds } from './terminal-document.ts'
import { EMPTY_STYLE, gridKey } from './types.ts'
import { getEffectiveDirection } from './subgraph-membership.ts'
import { allocatedGraphPort, graphEndpointOf } from './graph-capacity.ts'

interface Placed { node: AsciiNode; across: 'x' | 'y'; after: boolean }

const isGroup = (target: AsciiNode | AsciiSubgraph): target is AsciiSubgraph => 'children' in target

/**
 * Place every seat beside its target: in a top-down flow, in the target's
 * rows, just past its right (or left) edge; in a left-right flow, in its
 * columns, just below (`right`) or above (`left`) it. A container's seat is
 * level with its member nearest the container's middle. When something
 * else holds that spot, everything from there on moves one slot (four grid
 * cells) outward, each target with its seats, a container with its members,
 * so a seat is always next to its target. Node seats are placed first, then
 * container seats from the innermost out, so a container's room covers its
 * members' seats. A seat belongs to every container holding its target, so
 * their frames enclose it.
 */
export function placeSeats(graph: AsciiGraph): void {
  const seats = graph.seats ?? []
  if (!seats.length) return
  const depth = (group: AsciiSubgraph): number => { let count = 0; for (let at = group.parent; at; at = at.parent) count++; return count }
  const ordered = [
    ...seats.filter(seat => !isGroup(seat.of)),
    ...seats.filter(seat => isGroup(seat.of)).sort((a, b) => depth(b.of as AsciiSubgraph) - depth(a.of as AsciiSubgraph)),
  ]
  const placed: Placed[] = []
  // Nodes that move together: a target and its seats, a container and its
  // members. Each node maps to its unit's shared member list.
  const units = new Map<AsciiNode, AsciiNode[]>()
  const unitOf = (node: AsciiNode): AsciiNode[] => {
    let unit = units.get(node)
    if (!unit) { unit = [node]; units.set(node, unit) }
    return unit
  }
  const join = (nodes: readonly AsciiNode[]): void => {
    const merged = [...new Set(nodes.flatMap(unitOf))]
    for (const node of merged) units.set(node, merged)
  }
  const names = new Set(graph.nodes.map(node => node.name))

  for (const seat of ordered) {
    const target = seat.of
    const flow = isGroup(target) ? target.parent?.direction ?? graph.config.graphDirection : getEffectiveDirection(graph, target)
    const across = flow === 'TD' ? 'x' : 'y', along = across === 'x' ? 'y' : 'x'
    // The grid is mirrored (RL) or the canvas flipped (BT) after placement:
    // the seat goes where that projection carries it to its declared side.
    const after = (seat.side === 'right') !== (across === 'x' ? !!graph.config.reverseDirection : !!graph.config.flippedVertically)
    const holders = isGroup(target) ? ancestors(target.parent) : graph.subgraphs.filter(group => group.nodes.includes(target))
    const members = isGroup(target) ? target.nodes : [target]
    let spot: { at: GridCoord; link: number } | undefined
    for (let attempt = 0; attempt <= graph.nodes.length; attempt++) {
      const box = blocks(members)
      const lo = across === 'x' ? box.left : box.top, hi = across === 'x' ? box.right : box.bottom
      const position = isGroup(target) ? middleMember(members, along) : target.gridCoord![along]
      const offset = after ? hi + 2 : lo - 4
      spot = { at: across === 'x' ? { x: offset, y: position } : { x: position, y: offset }, link: after ? hi + 1 : lo - 1 }
      if (free(graph, cells(spot.at, across, spot.link), holders)) break
      shift(graph, units, unitOf, across, after ? hi + 1 : lo)
      occupy(graph, placed)
    }
    let name = `__seat:${isGroup(target) ? target.id : target.name}:${seat.side}`
    while (names.has(name)) name += ':'
    names.add(name)
    const node: AsciiNode = {
      name, displayLabel: '', shape: 'rectangle', index: graph.nodes.length,
      gridCoord: spot!.at, drawingCoord: null, drawing: null, drawn: false,
      styleClassName: '', styleClass: EMPTY_STYLE, seat: { annotations: seat, across },
    }
    graph.nodes.push(node)
    for (const group of holders) group.nodes.push(node)
    join([node, ...members])
    placed.push({ node, across, after })
    occupy(graph, placed)
  }
}

/** `group` and every container holding it, innermost first. */
function ancestors(group: AsciiSubgraph | null): AsciiSubgraph[] {
  const out: AsciiSubgraph[] = []
  for (let at = group; at; at = at.parent) out.push(at)
  return out
}

function blocks(nodes: readonly AsciiNode[]): { left: number; right: number; top: number; bottom: number } {
  const placed = nodes.filter(node => node.gridCoord)
  return {
    left: Math.min(...placed.map(node => node.gridCoord!.x)), right: Math.max(...placed.map(node => node.gridCoord!.x + 2)),
    top: Math.min(...placed.map(node => node.gridCoord!.y)), bottom: Math.max(...placed.map(node => node.gridCoord!.y + 2)),
  }
}

/** The grid position, along the flow, of the member nearest the middle of
 * them all (the first of two as near). */
function middleMember(members: readonly AsciiNode[], along: 'x' | 'y'): number {
  const positions = members.filter(node => node.gridCoord).map(node => node.gridCoord![along])
  const middle = (Math.min(...positions) + Math.max(...positions)) / 2
  return positions.reduce((best, position) => Math.abs(position - middle) < Math.abs(best - middle) || Math.abs(position - middle) === Math.abs(best - middle) && position < best ? position : best)
}

/** A seat's block at `at` and the cells between it and its target. */
function cells(at: GridCoord, across: 'x' | 'y', link: number): GridCoord[] {
  const out: GridCoord[] = []
  for (let a = 0; a < 3; a++) {
    for (let b = 0; b < 3; b++) out.push({ x: at.x + a, y: at.y + b })
    out.push(across === 'x' ? { x: link, y: at.y + a } : { x: at.x + a, y: link })
  }
  return out
}

/** Whether no node, seat or container other than `holders` takes any of
 * `region`, and no holder, grown to enclose it, would enclose a node that is
 * not its own. */
function free(graph: AsciiGraph, region: readonly GridCoord[], holders: readonly AsciiSubgraph[]): boolean {
  if (region.some(cell => cell.x < 0 || cell.y < 0 || graph.grid.has(gridKey(cell)))) return false
  for (const group of graph.subgraphs) {
    if (holders.includes(group) || !group.nodes.some(node => node.gridCoord)) continue
    const box = blocks(group.nodes)
    if (region.some(cell => cell.x >= box.left && cell.x <= box.right && cell.y >= box.top && cell.y <= box.bottom)) return false
  }
  for (const group of holders) {
    const box = blocks(group.nodes)
    const grown = {
      left: Math.min(box.left, ...region.map(cell => cell.x)), right: Math.max(box.right, ...region.map(cell => cell.x)),
      top: Math.min(box.top, ...region.map(cell => cell.y)), bottom: Math.max(box.bottom, ...region.map(cell => cell.y)),
    }
    const meets = (within: typeof box, node: AsciiNode) => node.gridCoord!.x <= within.right && node.gridCoord!.x + 2 >= within.left && node.gridCoord!.y <= within.bottom && node.gridCoord!.y + 2 >= within.top
    if (graph.nodes.some(node => node.gridCoord && !group.nodes.includes(node) && meets(grown, node) && !meets(box, node))) return false
  }
  return true
}

/** Move one slot outward, along `across`, every unit with a block reaching `cut` or past it. */
function shift(graph: AsciiGraph, units: Map<AsciiNode, AsciiNode[]>, unitOf: (node: AsciiNode) => AsciiNode[], across: 'x' | 'y', cut: number): void {
  const moving = new Set<AsciiNode>()
  for (const node of graph.nodes) if (node.gridCoord && node.gridCoord[across] + 2 >= cut) for (const member of units.has(node) ? unitOf(node) : [node]) moving.add(member)
  for (const node of moving) node.gridCoord = { ...node.gridCoord!, [across]: node.gridCoord![across] + 4 }
}

function occupyBlock(graph: AsciiGraph, node: AsciiNode): void {
  if (!node.gridCoord) return
  for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) graph.grid.set(gridKey({ x: node.gridCoord.x + dx, y: node.gridCoord.y + dy }), node)
}

/** Occupy every node's block, and each placed seat's cells next to its target. */
function occupy(graph: AsciiGraph, placed: readonly Placed[]): void {
  graph.grid.clear()
  for (const node of graph.nodes) occupyBlock(graph, node)
  for (const { node, across, after } of placed) {
    const at = node.gridCoord!, link = after ? at[across] - 1 : at[across] + 3
    for (let a = 0; a < 3; a++) graph.grid.set(gridKey(across === 'x' ? { x: link, y: at.y + a } : { x: at.x + a, y: link }), node)
  }
}

/** Annotations stack along the flow: one under another with a blank row
 * between them beside the target, side by side two columns apart below or
 * above it. */
const STACK_GAP = { x: 1, y: 2 } as const

/** The room a seat's annotations need. */
export function seatSize(seat: NonNullable<AsciiNode['seat']>): { width: number; height: number } {
  const { items } = seat.annotations, gap = STACK_GAP[seat.across]
  const sum = (key: 'width' | 'height') => items.reduce((total, item) => total + item[key], 0) + gap * (items.length - 1)
  const max = (key: 'width' | 'height') => Math.max(...items.map(item => item[key]))
  return seat.across === 'x' ? { width: max('width'), height: sum('height') } : { width: sum('width'), height: max('height') }
}

/** A seat's three tracks each way: across the flow, the room its
 * annotations need; along it, its target's own, as the room spills past
 * them (spillSeats). A stack of annotations does not lengthen its target:
 * the target's face needs only a lane for each, as an annotation past the
 * face is reached by a bent connector. */
export function seatTracks(seat: NonNullable<AsciiNode['seat']>): { gridColumns: [number, number, number]; gridRows: [number, number, number] } {
  const { width, height } = seatSize(seat), lanes = seat.annotations.items.length
  return {
    gridColumns: seat.across === 'x' ? [1, width - 2, 1] : [1, lanes, 1],
    gridRows: seat.across === 'y' ? [1, height - 2, 1] : [1, lanes, 1],
  }
}

/** The gap track between a seat and its target, across the flow. */
function seatLink(node: AsciiNode): number {
  const { annotations: { of }, across } = node.seat!, at = node.gridCoord![across]
  const own = isGroup(of) ? of.nodes.filter(member => !member.seat && member.gridCoord) : [of]
  return own.some(member => member.gridCoord![across] < at) ? at - 1 : at + 3
}

/**
 * Along the flow a seat's own tracks are its target's; where its
 * annotations need more, the room spills evenly into the gap tracks either
 * side, which grow by what spills into them from each side, and whose cells
 * beside the room no edge takes. Rooms that do not share a track across the
 * flow (one below a row, one above it) never meet, so a gap track grows by
 * the most that rooms sharing tracks across it spill into it. Run once the
 * tracks are sized and before any edge is routed.
 */
export function spillSeats(graph: AsciiGraph): void {
  const growth = new Map<string, Array<{ across: number; side: 'before' | 'after'; amount: number }>>()
  for (const node of graph.nodes) {
    if (!node.seat) continue
    const along = node.seat.across === 'x' ? 'y' : 'x', sizes = along === 'y' ? graph.rowHeight : graph.columnWidth
    const at = node.gridCoord!, p = at[along], link = seatLink(node)
    // A stack's bent connectors turn in the gap between seat and target, each
    // in a line of its own (paintSeat).
    const count = node.seat.annotations.items.length, gaps = along === 'y' ? graph.columnWidth : graph.rowHeight
    if (count > 1) gaps.set(link, Math.max(gaps.get(link) ?? 0, 2 * count - 1))
    // The seat's block is drawn across its first two tracks and one cell of
    // the third (drawBox), whatever width that track takes from what shares it.
    const drawn = (sizes.get(p) ?? 0) + (sizes.get(p + 1) ?? 0) + 1
    const deficit = seatSize(node.seat)[along === 'y' ? 'height' : 'width'] - drawn
    if (deficit <= 0) continue
    const spill = { before: Math.ceil(deficit / 2), after: Math.floor(deficit / 2) }
    node.seat.spill = spill
    // Before the first track the drawing is offset instead
    // (offsetDrawingForSubgraphs); no grid route reaches there.
    for (const [track, side, amount] of [[p - 1, 'before', spill.before], [p + 3, 'after', spill.after]] as const) {
      if (track < 0) continue
      const key = `${along}:${track}`
      growth.set(key, [...growth.get(key) ?? [], { across: at[node.seat.across], side, amount }])
      for (let i = 0; i < 3; i++) graph.grid.set(gridKey(along === 'y' ? { x: at.x + i, y: track } : { x: track, y: at.y + i }), node)
      graph.grid.set(gridKey(along === 'y' ? { x: link, y: track } : { x: track, y: link }), node)
    }
  }
  for (const [key, spills] of growth) {
    // A gap track takes, for each room, the most spilled into it from after
    // and from before by the rooms sharing a track with that one across.
    const most = (from: { across: number }, side: 'before' | 'after') =>
      Math.max(0, ...spills.filter(other => other.side === side && Math.abs(other.across - from.across) < 3).map(other => other.amount))
    const amount = Math.max(...spills.map(spill => most(spill, 'before') + most(spill, 'after')))
    const [along, track] = [key[0], Number(key.slice(2))], sizes = along === 'y' ? graph.rowHeight : graph.columnWidth
    sizes.set(track, (sizes.get(track) ?? 0) + amount)
  }
}

/** A seat's room: its block `bounds` (inclusive edges, in drawing cells) and
 * what spills from it along the flow. */
export function seatRoom(graph: AsciiGraph, node: AsciiNode, bounds: Rectangle): Rectangle {
  const spill = node.seat?.spill
  if (!spill) return bounds
  if (node.seat!.across === 'x') return rectangleFromEdges(bounds.x, bounds.y - spill.before, bounds.right, bounds.bottom + spill.after)
  const [before, after] = graph.config.reverseDirection ? [spill.after, spill.before] : [spill.before, spill.after]
  return rectangleFromEdges(bounds.x - before, bounds.y, bounds.right + after, bounds.bottom)
}

/**
 * Paint a placed seat's annotations into its room: as one stack centred on
 * the room along the flow, each item against the room's side facing the
 * target.
 */
export function paintSeat(document: Canvas, node: AsciiNode, graph: AsciiGraph): void {
  const { annotations, across } = node.seat!, of = annotations.of
  const block = rectangleFromEdges(node.drawingCoord!.x, node.drawingCoord!.y, node.drawingCoord!.x + node.drawing!.width - 1, node.drawingCoord!.y + node.drawing!.height - 1)
  const edges = seatRoom(graph, node, block)
  const room: TerminalBounds = { x: edges.x, y: edges.y, width: edges.right - edges.x + 1, height: edges.bottom - edges.y + 1 }
  const target: TerminalBounds = isGroup(of)
    ? { x: of.minX, y: of.minY, width: of.maxX - of.minX + 1, height: of.maxY - of.minY + 1 }
    : { ...of.drawingCoord!, width: of.drawing!.width, height: of.drawing!.height }
  const bounds = rectangleFromEdges(target.x, target.y, target.x + target.width - 1, target.y + target.height - 1)
  const ports = graph.edges.flatMap(edge => edge.cellAllocation ? [true, false].flatMap(start => {
    const port = graphEndpointOf(edge, start) === of ? allocatedGraphPort(edge, start, bounds) : undefined
    return port ? [port] : []
  }) : [])
  const beside = across === 'x', size = seatSize(node.seat!)
  // Along the flow: the stack's first cell; across it: whether the room lies
  // past the target's far edge (right, or below).
  const first = beside ? room.y : room.x, last = first + (beside ? room.height - size.height : room.width - size.width)
  const centred = first + Math.floor((last - first) / 2)
  const past = beside ? room.x >= target.x + target.width : room.y >= target.y + target.height
  const stack = (start: number) => {
    let at = start
    return annotations.items.map(({ width, height }) => {
      const box: TerminalBounds = beside
        ? { x: past ? room.x : room.x + room.width - width, y: at, width, height }
        : { x: at, y: past ? room.y : room.y + room.height - height, width, height }
      at += (beside ? height : width) + STACK_GAP[across]
      return box
    })
  }
  // Each item level with the target's face needs a lane: a cell of that
  // face, level with the item's interior, that no edge's allocated port
  // takes (a self-loop on that face). Centred where that holds, else the
  // nearest start that does. An item past the face is reached by a bent
  // connector, from a lane of its own (the painter's).
  const face = beside ? (past ? target.x + target.width - 1 : target.x) : (past ? target.y + target.height - 1 : target.y)
  const taken = new Set(ports.filter(port => (beside ? port.x : port.y) === face).map(port => beside ? port.y : port.x))
  const laned = (box: TerminalBounds) => {
    const [low, high] = beside
      ? [Math.max(target.y, box.y) + 1, Math.min(target.y + target.height, box.y + box.height) - 2]
      : [Math.max(target.x, box.x) + 1, Math.min(target.x + target.width, box.x + box.width) - 2]
    for (let lane = low; lane <= high; lane++) if (!taken.has(lane)) return true
    return high < low
  }
  const starts = Array.from({ length: Math.max(0, last - first) + 1 }, (_, index) => first + index)
    .sort((a, b) => Math.abs(a - centred) - Math.abs(b - centred) || a - b)
  const start = taken.size ? starts.find(start => stack(start).every(laned)) ?? centred : centred
  annotations.paint(document, stack(start), target, ports)
}
