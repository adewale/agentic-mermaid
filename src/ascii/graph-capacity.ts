import type { AsciiGraph, AsciiNode, AsciiSubgraph, AsciiEdge, Direction, DrawingCoord } from './types.ts'
import { Up, Down, Left, Right } from './types.ts'
import { maxLineWidth, lineCount } from './multiline-utils.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { terminalBandInsets, terminalShapeCue } from './shapes/corners.ts'

export const GRAPH_EDGE_APPROACH = 2
/** Keep each allocated face's normal leads clear before their independent
 * bend lanes. Marker glyphs still occupy only their original face cells. */
export const graphEdgeEscape = (edge: AsciiEdge, start: boolean): number =>
  (start ? edge.cellAllocation?.startEscape : edge.cellAllocation?.endEscape) ?? GRAPH_EDGE_APPROACH
/** A self-loop on a left face (one opposite its node's notes): how far
 * out of the face, from its port, its far run goes and its label starts. A
 * one-line label is centred on the run, a longer one sits inside the loop
 * just right of it (the run is its wire), each clear of the face. */
export function leftLoopReach(edge: AsciiEdge): { run: number; label: number } {
  const escape = graphEdgeEscape(edge, true), width = maxLineWidth(edge.text), half = Math.floor(width / 2)
  if (!edge.text) return { run: escape, label: escape }
  if (lineCount(edge.text) > 1) { const run = Math.max(escape, width + 2); return { run, label: run - 1 } }
  const run = Math.max(escape, width - half + 1)
  return { run, label: run + half }
}
/** How far out of its face a self-loop and its label reach. */
export function selfLoopReach(edge: AsciiEdge): number {
  return edge.cellAllocation?.loop?.reach ?? Math.max(...Object.values(leftLoopReach(edge)))
}
export type GraphEndpoint = AsciiNode | AsciiSubgraph
type Endpoint = GraphEndpoint
const isGroup = (endpoint: Endpoint): endpoint is AsciiSubgraph => 'children' in endpoint
export const graphEndpointOf = (edge: AsciiEdge, start: boolean): Endpoint => start
  ? edge.attachFromSubgraph ?? edge.fromSubgraph ?? edge.from
  : edge.attachToSubgraph ?? edge.toSubgraph ?? edge.to
const membersOf = (endpoint: Endpoint): readonly AsciiNode[] => isGroup(endpoint) ? endpoint.nodes : [endpoint]
/** Cells a face keeps clear at each end, inside its corners: a node cue's
 * interior bands (a database's rims, a document's foot, a lined process's
 * rule) are painted ink a contact must not join. Both ends are kept, as a
 * BT flip carries a band to the node's other end of the reflected face. */
function faceBandInset(endpoint: Endpoint, horizontal: boolean): number {
  if (isGroup(endpoint)) return 0
  const bands = terminalBandInsets(terminalShapeCue(endpoint.shape, endpoint.semanticShape))
  return horizontal ? Math.max(bands.top, bands.bottom) : bands.left
}

/** A relative face allocation projects from the current complete envelope.
 * Capacity reservation and painting must use the same physical contact. */
export function allocatedGraphPort(edge: AsciiEdge, start: boolean, bounds: Rectangle): DrawingCoord | undefined {
  const endpoint = graphEndpointOf(edge, start), direction = start ? edge.startDir : edge.endDir
  const offset = start ? edge.cellAllocation!.startOffset : edge.cellAllocation!.endOffset
  const horizontal = direction.x !== 1, available = horizontal ? bounds.bottom - bounds.y : bounds.right - bounds.x
  const band = faceBandInset(endpoint, horizontal)
  const minimum = (isGroup(endpoint) && horizontal ? lineCount(endpoint.name) + 1 : 1) + band
  if (!Number.isSafeInteger(offset) || offset < minimum || offset >= available - band) return undefined
  return horizontal ? { x: direction.x === 0 ? bounds.x : bounds.right, y: bounds.y + offset }
    : { x: bounds.x + offset, y: direction.y === 0 ? bounds.y : bounds.bottom }
}

const logicalBounds = (endpoint: Endpoint): Rectangle => {
  const members = membersOf(endpoint)
  return rectangleFromEdges(
    Math.min(...members.map(node => node.gridCoord!.x)), Math.min(...members.map(node => node.gridCoord!.y)),
    Math.max(...members.map(node => node.gridCoord!.x + 2)), Math.max(...members.map(node => node.gridCoord!.y + 2)),
  )
}

/** A frame's live grid-cell edges, read when its envelope is needed. */
const groupBounds = (group: AsciiSubgraph): Rectangle => rectangleFromEdges(group.minX, group.minY, group.maxX, group.maxY)

/** Where a route goes across one endpoint's face: the mean offset of its
 * grid path from the endpoint's middle along the face (y for a left or
 * right face, x for a top or bottom one), negative toward the face's start.
 * A route without a grid path reads its other endpoint's middle. */
function routeSide(edge: AsciiEdge, own: Rectangle, other: Rectangle, horizontal: boolean): number {
  const middle = (bounds: Rectangle) => horizontal ? (bounds.y + bounds.bottom) / 2 : (bounds.x + bounds.right) / 2
  const points = edge.path.length ? edge.path.map(point => horizontal ? point.y : point.x) : [middle(other)]
  return points.reduce((sum, value) => sum + value, 0) / points.length - middle(own)
}

/** Keep complete shared routing units when selecting unsafe contacts. */
export function graphRoutingUnits(graph: AsciiGraph): Map<AsciiEdge, readonly AsciiEdge[]> {
  const groups = new Map<AsciiEdge | object | string, AsciiEdge[]>()
  for (const edge of graph.edges) {
    const key = edge.bundle ?? edge.sharedTrunk ?? edge
    const members = groups.get(key) ?? []; members.push(edge); groups.set(key, members)
  }
  return new Map([...groups.values()].flatMap(members => members.map(edge => [edge, members] as const)))
}

/** Select witnessed contact conflicts, retaining their relationship identities.
 * Projection alone is not evidence that every route needs replacing. */
export function unsafeGraphContacts(graph: AsciiGraph): Set<AsciiEdge> {
  const directed = new Map<Endpoint, Map<Endpoint, AsciiEdge[]>>()
  const contacts = new Map<Endpoint, Map<string, Map<string, AsciiEdge[]>>>()
  const selected = new Set<AsciiEdge>()
  for (const edge of graph.edges) {
    if (edge.style === 'invisible') {
      // A hidden self relationship draws no route, but its caption sits
      // where the loop would be, which only the loop allocation gives it.
      if (edge.text && graphEndpointOf(edge, true) === graphEndpointOf(edge, false)) selected.add(edge)
      continue
    }
    const from = graphEndpointOf(edge, true), to = graphEndpointOf(edge, false)
    // A frame has no node-centre contact, and a self relationship needs two
    // distinct physical contacts on the same envelope.
    if (isGroup(from) || isGroup(to) || from === to) selected.add(edge)
    const outgoing = directed.get(from) ?? new Map<Endpoint, AsciiEdge[]>()
    const parallels = outgoing.get(to) ?? []
    parallels.push(edge); outgoing.set(to, parallels); directed.set(from, outgoing)
    const reverse = directed.get(to)?.get(from) ?? []
    if (parallels.length >= 2 || (isGroup(from) || isGroup(to)) && (from === to || reverse.length)) {
      for (const member of [...parallels, ...reverse]) selected.add(member)
    }
    for (const start of [true, false]) {
      const endpoint = start ? from : to, direction = start ? edge.startDir : edge.endDir
      const faces = contacts.get(endpoint) ?? new Map<string, Map<string, AsciiEdge[]>>(), face = `${direction.x},${direction.y}`
      const meanings = faces.get(face) ?? new Map<string, AsciiEdge[]>()
      const marked = start ? edge.hasArrowStart : edge.hasArrowEnd
      const meaning = marked ? (start ? edge.startMarker : edge.endMarker) ?? 'arrow' : 'line'
      const members = meanings.get(meaning) ?? []; members.push(edge); meanings.set(meaning, members)
      faces.set(face, meanings); contacts.set(endpoint, faces)
    }
  }
  for (const faces of contacts.values()) for (const meanings of faces.values()) if (meanings.size > 1) {
    for (const members of meanings.values()) for (const member of members) selected.add(member)
  }
  return selected
}

/** Allocate only selected units from semantic endpoint envelopes. Retained
 * route/contact footprints participate in admission before publication. */
export function reserveGraphEdgeCapacity(graph: AsciiGraph, measure: () => ReadonlyMap<AsciiNode, Rectangle>, selected: ReadonlySet<AsciiEdge>): void {
  if (!selected.size) return
  const logicalEnvelopes = new Map<Endpoint, Rectangle>()
  const logicalOf = (endpoint: Endpoint): Rectangle => {
    let bounds = logicalEnvelopes.get(endpoint)
    if (!bounds) { bounds = logicalBounds(endpoint); logicalEnvelopes.set(endpoint, bounds) }
    return bounds
  }
  let projected = measure()
  const boundsOf = (endpoint: Endpoint): Rectangle => isGroup(endpoint) ? groupBounds(endpoint) : projected.get(endpoint)!
  const faces = new Map<Endpoint, Map<Direction, { extent: number; count: number }>>()
  const parentFor = new Map(graph.subgraphs.flatMap(group => group.nodes.map(node => [node, group] as const)))
  const slot = (endpoint: Endpoint, face: Direction, demand: number): number => {
    const perFace = faces.get(endpoint) ?? new Map<Direction, { extent: number; count: number }>()
    const horizontal = face === Left || face === Right
    const before = perFace.get(face) ?? { extent: 1 + (isGroup(endpoint) && horizontal ? lineCount(endpoint.name) : 0) + faceInset(endpoint, face), count: 0 }
    perFace.set(face, { extent: before.extent + demand + 2, count: before.count + 1 }); faces.set(endpoint, perFace)
    return before.extent + Math.floor(demand / 2)
  }
  // Each face's slots are taken in the order its routes leave it across the
  // face, not in declaration order: a route that the grid sent round a node
  // lying between its ends takes the slot on the side it goes round. In
  // declaration order `B --> A` (round C, below it) took B's upper slot and
  // `B --> C` the lower, so B --> C climbed across it into C and C --> A
  // crossed it again into A. A route to or from a frame keeps declaration
  // order: its grid path does not say which side of the frame it takes.
  const requests: Array<{ edge: AsciiEdge; start: boolean; endpoint: Endpoint; face: Direction; demand: number; side: number }> = []
  // A seat beside an endpoint holds that face: no route leaves or enters
  // across the seat's room or the cells between it and the endpoint.
  // Each held face's annotations, every one of which needs a lane of the
  // face that no port takes (paintSeat).
  const seated = new Map<Endpoint, Map<Direction, number>>()
  for (const node of graph.nodes) if (node.seat) {
    const of = node.seat.annotations.of, own = logicalOf(of), at = node.gridCoord!
    const face = node.seat.across === 'x' ? at.x > own.x ? Right : Left : at.y > own.y ? Down : Up
    seated.set(of, (seated.get(of) ?? new Map()).set(face, node.seat.annotations.items.length))
  }
  const holds = (endpoint: Endpoint, face: Direction): boolean => !!seated.get(endpoint)?.has(face)
  for (const edge of graph.edges) {
    if (!selected.has(edge)) continue
    const from = graphEndpointOf(edge, true), to = graphEndpointOf(edge, false), a = boundsOf(from), b = boundsOf(to)
    const separatedX = a.right < b.x || b.right < a.x, separatedY = a.bottom < b.y || b.bottom < a.y
    const dx = Math.abs(a.x + a.right - b.x - b.right), dy = Math.abs(a.y + a.bottom - b.y - b.bottom)
    let horizontal = separatedX && !separatedY || separatedX === separatedY && (dx > dy || dx === dy && graph.config.graphDirection === 'LR')
    const faces = (across: boolean) => {
      const forward = across ? a.x < b.x : a.y < b.y
      return across ? forward ? [Right, Left] : [Left, Right] : forward ? [Down, Up] : [Up, Down]
    }
    const held = (across: boolean) => { const [start, end] = faces(across); return holds(from, start!) || holds(to, end!) }
    if (seated.size && held(horizontal) && !held(!horizontal)) horizontal = !horizontal
    ;[edge.startDir, edge.endDir] = faces(horizontal) as [Direction, Direction]
    // A self-loop takes its node's right face, or the left where only the
    // right is a seat's (the side opposite its notes, as the SVG draws it).
    if (from === to) edge.startDir = edge.endDir = holds(from, Right) && !holds(from, Left) ? Left : Right
    else if (!separatedX && !separatedY) {
      // Ancestor/descendant endpoints share an interior. Attach to opposite
      // physical faces; facing one another across a frame's two-cell padding
      // would make the marker corridors coincide.
      edge.startDir = Right; edge.endDir = Left
    }
    const demand = edge.startDir === Left || edge.startDir === Right ? lineCount(edge.text) : Math.max(1, maxLineWidth(edge.text))
    for (const start of [true, false]) {
      const endpoint = start ? from : to, face = start ? edge.startDir : edge.endDir
      requests.push({ edge, start, endpoint, face, demand, side: from === to || isGroup(from) || isGroup(to) ? 0 : routeSide(edge, logicalOf(endpoint), logicalOf(start ? to : from), face === Left || face === Right) })
    }
  }
  // A face keeps its own bands clear. Nodes of one grid row share their box
  // top (of one grid column, their left side), so faces joined by a straight
  // route along it form a level set that keeps its widest member's band:
  // the route then meets both faces on one row instead of stepping round
  // the band (mermaid#8580's data store and worker).
  const nodeIndex = new Map(graph.nodes.map((node, index) => [node, index]))
  const faceKey = (node: AsciiNode, face: Direction) => `${nodeIndex.get(node)}:${face.x},${face.y}`
  const levelSets = new Map<string, { parent: string; inset: number }>()
  const levelSet = (node: AsciiNode, face: Direction): string => {
    let key = faceKey(node, face)
    if (!levelSets.has(key)) levelSets.set(key, { parent: key, inset: faceBandInset(node, face === Left || face === Right) })
    while (levelSets.get(key)!.parent !== key) key = levelSets.get(key)!.parent
    return key
  }
  for (const { edge, start, endpoint, face } of requests) {
    const other = graphEndpointOf(edge, false), horizontal = face === Left || face === Right
    if (!start || isGroup(endpoint) || isGroup(other) || other === endpoint) continue
    const track = (point: { x: number; y: number }) => horizontal ? point.y : point.x
    if (track(endpoint.gridCoord!) !== track(other.gridCoord!) || !edge.path.length || edge.path.some(point => track(point) !== track(edge.path[0]!))) continue
    const own = levelSet(endpoint, face), joined = levelSet(other, edge.endDir)
    if (own === joined) continue
    levelSets.get(joined)!.parent = own
    levelSets.get(own)!.inset = Math.max(levelSets.get(own)!.inset, levelSets.get(joined)!.inset)
  }
  const faceInset = (endpoint: Endpoint, face: Direction): number => isGroup(endpoint) ? 0 : levelSets.get(levelSet(endpoint, face))!.inset
  // A node's self-loops on one free face nest, as Pele draws them: each
  // leaves the face above the loops inside it and returns below them, its
  // far run two cells past theirs. The first authored loop is outermost,
  // so the labels read down the face in authored order, as the SVG stacks
  // them. A
  // one-line label sits on its loop's outward run; a longer one, on a left
  // face, beside the far run inside the loop, the next loop leaving below
  // it. A right face's longer labels sit past the far run (leftLoopReach's
  // mirror), where an outer loop would cross them, so those loops stack.
  const loopsAt = new Map<string, AsciiEdge[]>(), nested = new Map<AsciiEdge, readonly AsciiEdge[]>()
  const loopShapes = new Map<AsciiEdge, { reach: number; lead: boolean; rows: number }>()
  for (const { edge, start, endpoint, face } of requests) {
    if (!start || isGroup(endpoint) || graphEndpointOf(edge, false) !== endpoint || holds(endpoint, face)) continue
    const key = `${nodeIndex.get(endpoint)}:${face.x}`
    loopsAt.set(key, [...loopsAt.get(key) ?? [], edge])
  }
  for (const loops of loopsAt.values()) {
    if (loops.length < 2 || loops[0]!.startDir === Right && loops.some(edge => lineCount(edge.text) > 1)) continue
    const inner = loops.map((edge, index) => ({ edge, index })).sort((a, b) => (b.edge.sourceIndex ?? b.index) - (a.edge.sourceIndex ?? a.index) || b.index - a.index).map(({ edge }) => edge)
    let reach = 0
    for (const edge of inner) {
      const width = maxLineWidth(edge.text), lead = lineCount(edge.text) <= 1
      reach = Math.max(!edge.text ? GRAPH_EDGE_APPROACH : lead ? width + 3 : width + 2, reach && reach + 2)
      loopShapes.set(edge, { reach, lead, rows: lead ? 0 : lineCount(edge.text) })
      nested.set(edge, inner)
    }
  }
  const byFace = new Map<Endpoint, Map<Direction, typeof requests>>()
  for (const request of requests) {
    const perFace = byFace.get(request.endpoint) ?? new Map<Direction, typeof requests>()
    perFace.set(request.face, [...perFace.get(request.face) ?? [], request]); byFace.set(request.endpoint, perFace)
  }
  for (const perFace of byFace.values()) for (const list of perFace.values()) {
    // Stable: routes leaving to the same side keep declaration order.
    const ordered = list.map((request, index) => ({ request, index })).sort((p, q) => p.request.side - q.request.side || p.index - q.index)
    for (const { request: { edge, start, endpoint, face, demand } } of ordered) {
      const inner = nested.get(edge)
      if (inner) {
        if (edge.cellAllocation) continue
        const perFace = faces.get(endpoint) ?? new Map<Direction, { extent: number; count: number }>()
        const before = perFace.get(face) ?? { extent: 1 + faceInset(endpoint, face), count: 0 }
        let row = before.extent
        for (const loop of [...inner].reverse()) { loop.cellAllocation = { startOffset: row, endOffset: 0 }; row += 1 + loopShapes.get(loop)!.rows }
        for (const loop of inner) loop.cellAllocation!.endOffset = row++
        perFace.set(face, { extent: row + 1, count: before.count + 2 * inner.length }); faces.set(endpoint, perFace)
        continue
      }
      const offset = slot(endpoint, face, demand)
      edge.cellAllocation ??= { startOffset: 0, endOffset: 0 }
      if (start) edge.cellAllocation.startOffset = offset
      else edge.cellAllocation.endOffset = offset
    }
  }
  for (const edge of graph.edges) if (edge.cellAllocation) {
    for (const start of [true, false]) {
      const endpoint = graphEndpointOf(edge, start), face = start ? edge.startDir : edge.endDir
      const count = faces.get(endpoint)!.get(face)!.count
      const approach = GRAPH_EDGE_APPROACH + 2 * (count - 1)
      if (start) edge.cellAllocation.startEscape = approach
      else edge.cellAllocation.endEscape = approach
    }
    const shape = loopShapes.get(edge)
    if (shape) {
      edge.cellAllocation.loop = { reach: shape.reach, lead: shape.lead }
      edge.cellAllocation.bendEscape = edge.cellAllocation.startEscape
      edge.cellAllocation.startEscape = edge.cellAllocation.endEscape = shape.reach
    // A self-loop on a left face leads straight out to its far run, so the
    // run passes straight through its label.
    } else if (edge.startDir === Left && graphEndpointOf(edge, true) === graphEndpointOf(edge, false)) {
      edge.cellAllocation.bendEscape = edge.cellAllocation.startEscape
      edge.cellAllocation.startEscape = edge.cellAllocation.endEscape = leftLoopReach(edge).run
    }
  }
  // An individually valid child face is insufficient: its outward marker
  // approach must fit inside the enclosing frame without touching that
  // frame's own ports. Reserve the occupied approach and one clear cell.
  for (const [endpoint, perFace] of faces) {
    const parent = isGroup(endpoint) ? endpoint.parent : parentFor.get(endpoint)
    if (!parent) continue
    for (const [face, demand] of perFace) {
      // A seat beyond the face lies in the same frame: the approach runs
      // between the node and its seat, not along the frame's side.
      if (holds(endpoint, face)) continue
      const side = face === Left ? 'left' : face === Right ? 'right' : face === Up ? 'top' : 'bottom'
      // A self-loop and its label stay inside the frame too, one cell clear
      // of it (mermaid#5876's `.provide`): a lone loop on a right face
      // starts its label four cells out of the face (its label placement).
      const loops = face === Left || face === Right ? graph.edges.filter(edge => edge.cellAllocation && edge.startDir === face && graphEndpointOf(edge, true) === endpoint && graphEndpointOf(edge, false) === endpoint) : []
      const loopReach = Math.max(0, ...loops.map(edge => face === Right && !edge.cellAllocation!.loop ? Math.max(graphEdgeEscape(edge, true), 3 + maxLineWidth(edge.text)) : selfLoopReach(edge)))
      parent.insets ??= {}
      parent.insets[side] = Math.max(parent.insets[side] ?? 2, GRAPH_EDGE_APPROACH + 2 * (demand.count - 1) + 1 + 1, loopReach + 1 + 1)
    }
  }
  // Card demand fills its own grid dimensions. Container demand first measures
  // its actual usable face, then grows a member grid interval only by deficit.
  // A held face also keeps a lane for each annotation beside its ports.
  for (const [endpoint, perFace] of faces) if (!isGroup(endpoint)) for (const [face, demand] of perFace) {
    const horizontal = face === Left || face === Right
    const index = horizontal ? endpoint.gridCoord!.y + 1 : endpoint.gridCoord!.x + 1
    const sizes = horizontal ? graph.rowHeight : graph.columnWidth
    sizes.set(index, Math.max(sizes.get(index) ?? 0, demand.extent, demand.count + (seated.get(endpoint)?.get(face) ?? 0)))
  }
  if ([...faces.keys()].some(isGroup)) projected = measure()
  const columns = new Map<number, number>(), rows = new Map<number, number>()
  for (const [endpoint, perFace] of faces) {
    const logical = logicalOf(endpoint), bounds = boundsOf(endpoint)
    for (const [face, demand] of perFace) {
      const horizontal = face === Left || face === Right
      if (isGroup(endpoint)) {
        const available = horizontal ? bounds.bottom - bounds.y : bounds.right - bounds.x
        const deficit = Math.max(0, demand.extent - available)
        const index = (horizontal ? logical.y : logical.x) + 1
        const requests = horizontal ? rows : columns
        requests.set(index, Math.max(requests.get(index) ?? 0, deficit))
      }
      const sizes = horizontal ? graph.columnWidth : graph.rowHeight
      // A node's first two tracks paint its body; logical.max is the
      // trailing escape track. Growing max + 1 can enlarge the next body
      // while leaving the immediate outward corridor unchanged.
      const index = horizontal ? face === Left ? logical.x - 1 : logical.right : face === Up ? logical.y - 1 : logical.bottom
      // A self-loop on a left face, or nested on a right one, reaches out
      // with its label too.
      const loops = face === Left || face === Right ? graph.edges.filter(edge => edge.cellAllocation && edge.startDir === face && (face === Left || edge.cellAllocation.loop) && graphEndpointOf(edge, true) === endpoint && graphEndpointOf(edge, false) === endpoint) : []
      const reach = Math.max(0, ...loops.map(edge => selfLoopReach(edge) + 2))
      if (index >= 0) sizes.set(index, Math.max(sizes.get(index) ?? 0, GRAPH_EDGE_APPROACH + 1 + demand.count * 2, reach))
    }
  }
  for (const [index, extra] of columns) graph.columnWidth.set(index, (graph.columnWidth.get(index) ?? 0) + extra)
  for (const [index, extra] of rows) graph.rowHeight.set(index, (graph.rowHeight.get(index) ?? 0) + extra)
  projected = measure()
  columns.clear(); rows.clear()
  for (const edge of graph.edges) {
    if (!edge.cellAllocation) continue
    const from = graphEndpointOf(edge, true), to = graphEndpointOf(edge, false)
    if (from === to) continue
    const horizontal = edge.startDir === Left || edge.startDir === Right
    const a = boundsOf(from), b = boundsOf(to), first = logicalOf(from), second = logicalOf(to)
    const min = horizontal ? 'x' : 'y', max = horizontal ? 'right' : 'bottom'
    if (first[max] >= second[min] && second[max] >= first[min]) continue
    const before = first[max] < second[min] ? a : b, after = before === a ? b : a
    const spacer = Math.max(first[min], second[min]) - 1
    const label = horizontal ? maxLineWidth(edge.text) : lineCount(edge.text)
    // Each endpoint keeps its straight marker approach, one bend and one
    // label-clearance cell. Multiline labels add their separate adjacent run.
    const required = label + graphEdgeEscape(edge, true) + graphEdgeEscape(edge, false) + 4 + (horizontal && lineCount(edge.text) > 1 ? 4 : 0)
    const deficit = Math.max(0, required - (after[min] - before[max]))
    const requests = horizontal ? columns : rows
    requests.set(spacer, Math.max(requests.get(spacer) ?? 0, deficit))
  }
  for (const [index, extra] of columns) graph.columnWidth.set(index, (graph.columnWidth.get(index) ?? 0) + extra)
  for (const [index, extra] of rows) graph.rowHeight.set(index, (graph.rowHeight.get(index) ?? 0) + extra)
}
