import { OccupancyMap } from './occupancy.ts'
// ============================================================================
// ASCII renderer — grid-based layout
//
// Ported from AlexanderGrooff/mermaid-ascii cmd/graph.go + cmd/mapping_node.go.
// Places nodes on a logical grid, computes column/row sizes (which
// grid-coordinates.ts converts to character-level drawing coordinates),
// and handles subgraph bounding boxes.
// ============================================================================

import type {
  GridCoord, DrawingCoord, Direction, AsciiGraph, AsciiNode, AsciiSubgraph, AsciiEdge,
} from './types.ts'
import { gridKey, gridCoordDirection } from './types.ts'
import { mkCanvas, setCanvasSizeToGrid } from './canvas.ts'
import { assertTerminalCanvas } from './terminal-limits.ts'
import { determinePath, determineLabelLine } from './edge-routing.ts'
import { getPath, mergePath } from './pathfinder.ts'
import { analyzeEdgeBundles, processBundles } from './edge-bundling.ts'
import { drawBox } from './draw.ts'
import { gridToDrawingCoord } from './grid-coordinates.ts'
import { getNodeSubgraph, getEffectiveDirection, isAncestorOrSelf } from './subgraph-membership.ts'
import { maxLineWidth, lineCount } from './multiline-utils.ts'
import { getNodeDimensions } from './shapes/index.ts'
import { placeCompoundItems } from './compound-placement.ts'
import { placeSeats, seatRoom, seatTracks, spillSeats } from './seats.ts'
import { reserveGraphEdgeCapacity, graphRoutingUnits, unsafeGraphContacts, graphEdgeEscape, allocatedGraphPort, graphEndpointOf, selfLoopReach } from './graph-capacity.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { forwardLinkFlags } from '../layout/forward-links.ts'

// ============================================================================
// Node placement on the grid
// ============================================================================

/**
 * Reserve a 3x3 block in the grid for a node.
 * If the requested position is occupied, recursively shift by 4 grid units
 * (in the perpendicular direction based on effective direction) until a free spot is found.
 *
 * @param effectiveDir - Optional direction override. If not provided, uses the node's
 *                       effective direction (subgraph direction if in a subgraph with override,
 *                       otherwise graph direction).
 */
export function reserveSpotInGrid(
  graph: AsciiGraph,
  node: AsciiNode,
  requested: GridCoord,
  effectiveDir?: 'LR' | 'TD',
): GridCoord {
  // Determine direction for collision handling
  const dir = effectiveDir ?? getEffectiveDirection(graph, node)

  if (graph.grid.has(gridKey(requested))) {
    // Collision — shift perpendicular to main flow direction
    if (dir === 'LR') {
      return reserveSpotInGrid(graph, node, { x: requested.x, y: requested.y + 4 }, dir)
    } else {
      return reserveSpotInGrid(graph, node, { x: requested.x + 4, y: requested.y }, dir)
    }
  }

  // Reserve the 3x3 block
  for (let dx = 0; dx < 3; dx++) {
    for (let dy = 0; dy < 3; dy++) {
      const reserved: GridCoord = { x: requested.x + dx, y: requested.y + dy }
      graph.grid.set(gridKey(reserved), node)
    }
  }

  node.gridCoord = requested
  return requested
}

// ============================================================================
// Column width / row height computation
// ============================================================================

/**
 * Set column widths and row heights for a node's 3x3 grid block.
 * Each node occupies 3 columns (border, content, border) and 3 rows.
 * Uses shape-aware dimensions to properly size non-rectangular shapes.
 */
export function setColumnWidth(graph: AsciiGraph, node: AsciiNode): void {
  const gc = node.gridCoord!
  const padding = graph.config.boxBorderPadding

  // Get shape-aware dimensions; a seat's tracks are those of the room its
  // annotations need (seatTracks)
  const { gridColumns: colWidths, gridRows: rowHeights } = node.seat
    ? seatTracks(node.seat)
    : getNodeDimensions(node, node.displayLabel, {
      useAscii: graph.config.useAscii,
      padding,
    })

  for (let idx = 0; idx < colWidths.length; idx++) {
    const xCoord = gc.x + idx
    const current = graph.columnWidth.get(xCoord) ?? 0
    graph.columnWidth.set(xCoord, Math.max(current, colWidths[idx]!))
  }

  for (let idx = 0; idx < rowHeights.length; idx++) {
    const yCoord = gc.y + idx
    const current = graph.rowHeight.get(yCoord) ?? 0
    graph.rowHeight.set(yCoord, Math.max(current, rowHeights[idx]!))
  }

  // Padding column/row before the node (spacing between nodes)
  if (gc.x > 0) {
    const current = graph.columnWidth.get(gc.x - 1) ?? 0
    graph.columnWidth.set(gc.x - 1, Math.max(current, graph.config.paddingX))
  }

  if (gc.y > 0) {
    let basePadding = graph.config.paddingY
    // Extra vertical padding for nodes with incoming edges from outside their subgraph
    if (hasIncomingEdgeFromOutsideSubgraph(graph, node)) {
      const subgraphOverhead = 4
      basePadding += subgraphOverhead
    }
    const current = graph.rowHeight.get(gc.y - 1) ?? 0
    graph.rowHeight.set(gc.y - 1, Math.max(current, basePadding))
  }
}

/** A glyph cannot carry two different endpoint meanings. Reserve capacity
 * before converting logical cells to physical cards; compatible shared heads
 * retain their existing allocation and ownership. */
function reserveMarkerPorts(graph: AsciiGraph): void {
  const faces = new Map<AsciiNode, Map<string, Array<{ edge: AsciiEdge; end: 'start' | 'end'; marker: string }>>>()
  for (const edge of graph.edges) for (const end of ['start', 'end'] as const) {
    if (edge.style === 'invisible' || !(end === 'start' ? edge.hasArrowStart : edge.hasArrowEnd)
      || (end === 'start' ? edge.fromSubgraph || edge.attachFromSubgraph : edge.toSubgraph || edge.attachToSubgraph)) continue
    const node = end === 'start' ? edge.from : edge.to, dir = end === 'start' ? edge.startDir : edge.endDir
    const groups = faces.get(node) ?? new Map(), key = `${dir.x},${dir.y}`, group = groups.get(key) ?? []
    group.push({ edge, end, marker: (end === 'start' ? edge.startMarker : edge.endMarker) ?? 'arrow' })
    groups.set(key, group); faces.set(node, groups)
  }
  for (const [node, groups] of faces) for (const [face, group] of groups) {
    const kinds = [...new Set(group.map(item => item.marker))]
    if (kinds.length < 2) continue
    for (const { edge, end, marker } of group) edge[end === 'start' ? 'startPort' : 'endPort'] = { index: kinds.indexOf(marker), count: kinds.length }
    const verticalFace = face === '1,0' || face === '1,2'
    const dimensions = verticalFace ? graph.columnWidth : graph.rowHeight
    const origin = verticalFace ? node.gridCoord!.x : node.gridCoord!.y
    const extent = (dimensions.get(origin) ?? 0) + (dimensions.get(origin + 1) ?? 0) + 1
    const extra = Math.max(0, kinds.length * 3 + 2 - extent)
    dimensions.set(origin + 1, (dimensions.get(origin + 1) ?? 0) + extra)
  }
}

/** A straight edge between two faces asks for room for what it draws there:
 * each marker stands one cell off its face, and an edge that has markers at
 * both ends or a line style other than solid keeps at least one line cell
 * between them, so `o-.-o`, `<-.->` and `x==x` never collapse into two
 * touching markers whatever the padding. A bent route already has a line
 * cell at its corner. */
function reserveStraightEdgeSpans(graph: AsciiGraph): void {
  for (const edge of graph.edges) {
    if (edge.style === 'invisible' || edge.path.length !== 2 || edge.from === edge.to) continue
    const [a, b] = edge.path as [GridCoord, GridCoord]
    const horizontal = a.y === b.y
    if (!horizontal && a.x !== b.x) continue
    const markers = (edge.hasArrowStart ? 1 : 0) + (edge.hasArrowEnd ? 1 : 0)
    const demand = markers + (markers === 2 || edge.style !== 'solid' ? 1 : 0)
    const dimensions = horizontal ? graph.columnWidth : graph.rowHeight
    const [from, to] = horizontal ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)]
    if (to - from < 2) continue
    let gap = 0
    for (let index = from + 1; index < to; index++) gap += dimensions.get(index) ?? 0
    const middle = Math.floor((from + to) / 2)
    if (gap < demand) dimensions.set(middle, (dimensions.get(middle) ?? 0) + demand - gap)
  }
}

/** Ensure grid has width/height entries for all cells along an edge path. */
export function increaseGridSizeForPath(graph: AsciiGraph, path: GridCoord[]): void {
  for (const c of path) {
    if (!graph.columnWidth.has(c.x)) {
      graph.columnWidth.set(c.x, Math.floor(graph.config.paddingX / 2))
    }
    if (!graph.rowHeight.has(c.y)) {
      graph.rowHeight.set(c.y, Math.floor(graph.config.paddingY / 2))
    }
  }
}

// ============================================================================
// Subgraph helpers
// ============================================================================

function isNodeInAnySubgraph(graph: AsciiGraph, node: AsciiNode): boolean {
  return graph.subgraphs.some(sg => sg.nodes.includes(node))
}

/**
 * Check if a node has an incoming edge from outside its subgraph
 * AND is the topmost such node in its subgraph.
 * Used to add extra vertical padding for subgraph borders.
 */
function hasIncomingEdgeFromOutsideSubgraph(graph: AsciiGraph, node: AsciiNode): boolean {
  const nodeSg = getNodeSubgraph(graph, node)
  if (!nodeSg) return false

  let hasExternalEdge = false
  for (const edge of graph.edges) {
    if (edge.to === node) {
      const sourceSg = getNodeSubgraph(graph, edge.from)
      if (sourceSg !== nodeSg) {
        hasExternalEdge = true
        break
      }
    }
  }

  if (!hasExternalEdge) return false

  // Only return true for the topmost node with an external incoming edge
  for (const otherNode of nodeSg.nodes) {
    if (otherNode === node || !otherNode.gridCoord) continue
    let otherHasExternal = false
    for (const edge of graph.edges) {
      if (edge.to === otherNode) {
        const sourceSg = getNodeSubgraph(graph, edge.from)
        if (sourceSg !== nodeSg) {
          otherHasExternal = true
          break
        }
      }
    }
    if (otherHasExternal && otherNode.gridCoord.y < node.gridCoord!.y) {
      return false
    }
  }

  return true
}

// ============================================================================
// Subgraph bounding boxes
// ============================================================================

function calculateSubgraphBoundingBox(graph: AsciiGraph, sg: AsciiSubgraph, projected?: ReadonlyMap<AsciiNode, Rectangle>): void {
  if (sg.nodes.length === 0) return

  let minX = 1_000_000
  let minY = 1_000_000
  let maxX = -1_000_000
  let maxY = -1_000_000

  // Include children's bounding boxes
  for (const child of sg.children) {
    calculateSubgraphBoundingBox(graph, child, projected)
    if (child.nodes.length > 0) {
      minX = Math.min(minX, child.minX)
      minY = Math.min(minY, child.minY)
      maxX = Math.max(maxX, child.maxX)
      maxY = Math.max(maxY, child.maxY)
    }
  }

  // Include node positions
  for (const node of sg.nodes) {
    const drawn = node.drawingCoord && node.drawing ? rectangleFromEdges(
      node.drawingCoord.x, node.drawingCoord.y,
      node.drawingCoord.x + node.drawing.width - 1, node.drawingCoord.y + node.drawing.height - 1,
    ) : undefined
    const bounds = projected?.get(node) ?? (drawn && node.seat ? seatRoom(graph, node, drawn) : drawn)
    if (!bounds) continue
    minX = Math.min(minX, bounds.x)
    minY = Math.min(minY, bounds.y)
    maxX = Math.max(maxX, bounds.right)
    maxY = Math.max(maxY, bounds.bottom)
  }

  // Keep two cells after the last header line for an incoming bend and its
  // terminal marker; a marker cannot also represent a change of direction.
  const subgraphLabelSpace = Math.max(2, lineCount(sg.name) + 1)
  sg.minX = minX - (sg.insets?.left ?? 2)
  sg.minY = minY - (sg.insets?.top ?? 2) - subgraphLabelSpace
  sg.maxX = maxX + (sg.insets?.right ?? 2)
  sg.maxY = maxY + (sg.insets?.bottom ?? 2)
}

export function calculateSubgraphBoundingBoxes(graph: AsciiGraph, projected?: ReadonlyMap<AsciiNode, Rectangle>): void {
  for (const sg of graph.subgraphs) {
    if (!sg.parent) calculateSubgraphBoundingBox(graph, sg, projected)
  }
}

/** Reserve complete headers in the shared grid before routing or painting. */
function reserveSubgraphHeaders(graph: AsciiGraph): void {
  for (const group of graph.subgraphs) {
    const nodes = group.nodes.filter(node => node.gridCoord !== null)
    if (!nodes.length) continue
    const first = nodes.reduce((a, b) => a.gridCoord!.x < b.gridCoord!.x ? a : b)
    const left = Math.min(...nodes.map(node => gridToDrawingCoord(graph, node.gridCoord!).x))
    const right = Math.max(...nodes.map(node => {
      const gc = node.gridCoord!
      return gridToDrawingCoord(graph, gc).x + (graph.columnWidth.get(gc.x) ?? 0) + (graph.columnWidth.get(gc.x + 1) ?? 0)
    }))
    const extraWidth = Math.max(0, maxLineWidth(group.name) + 2 - (right - left + 4))
    if (extraWidth) {
      const column = first.gridCoord!.x + 1
      graph.columnWidth.set(column, (graph.columnWidth.get(column) ?? 0) + extraWidth)
    }
    const top = Math.min(...nodes.map(node => node.gridCoord!.y))
    if (top > 0) graph.rowHeight.set(top - 1, Math.max(graph.rowHeight.get(top - 1) ?? 0, graph.config.paddingY + Math.max(0, lineCount(group.name) - 2)))
  }
}

function boundsOfNodes(nodes: readonly AsciiNode[]): Rectangle | null {
  const placed = nodes.filter((node): node is AsciiNode & { gridCoord: GridCoord } => node.gridCoord !== null)
  if (placed.length === 0) return null
  return rectangleFromEdges(
    Math.min(...placed.map(node => node.gridCoord.x)),
    Math.min(...placed.map(node => node.gridCoord.y)),
    Math.max(...placed.map(node => node.gridCoord.x + 2)),
    Math.max(...placed.map(node => node.gridCoord.y + 2)),
  )
}

function boundsOverlap(a: Rectangle, b: Rectangle): boolean {
  return a.x <= b.right && a.right >= b.x && a.y <= b.bottom && a.bottom >= b.y
}

function subgraphFramesMayOverlap(a: Rectangle, b: Rectangle, halo: number, dir: 'LR' | 'TD'): boolean {
  const xOverlap = dir === 'TD'
    ? a.x - halo <= b.right + halo && a.right + halo >= b.x - halo
    : a.x - halo < b.right + halo && a.right + halo > b.x - halo
  const yOverlap = dir === 'LR'
    ? a.y - halo <= b.bottom + halo && a.bottom + halo >= b.y - halo
    : a.y - halo < b.bottom + halo && a.bottom + halo > b.y - halo
  // Equality on the axis where root containers are assigned lanes still means
  // their rendered borders occupy the same row/column. Keep the perpendicular
  // comparison strict so already-disjoint side-by-side frames do not move.
  return xOverlap && yOverlap
}

function expandedBounds(bounds: Rectangle, amount: number): Rectangle {
  return inflateRectangle(bounds, amount)
}

function shiftedBounds(bounds: Rectangle, dir: 'LR' | 'TD', amount: number): Rectangle {
  return dir === 'LR'
    ? rectangleFromEdges(bounds.x, bounds.y + amount, bounds.right, bounds.bottom + amount)
    : rectangleFromEdges(bounds.x + amount, bounds.y, bounds.right + amount, bounds.bottom)
}

function nodeBounds(node: AsciiNode): Rectangle | null {
  if (!node.gridCoord) return null
  const { x, y } = node.gridCoord
  return rectangleFromEdges(x, y, x + 2, y + 2)
}

/** Reserve complete painted envelopes across the containment tree. Logical
 * blocks choose safe separating cuts; shared track widths can still make
 * centred physical cards exceed those blocks. */
function reserveProtectedEnvelopes(graph: AsciiGraph): void {
  let projected = projectNodeEnvelopes(graph)
  // Ordinary cards contained by their disjoint logical blocks need no pair
  // scan. Compound frames, or cards enlarged beyond a block, need measured
  // separation rather than the logical-placement assumption.
  if (!graph.subgraphs.length && !graph.edges.some(edge => edge.cellAllocation) && graph.nodes.every(node => {
    const end = gridToDrawingCoord(graph, { x: node.gridCoord!.x + 2, y: node.gridCoord!.y + 2 })
    const bounds = projected.get(node)!
    return bounds.right <= end.x && bounds.bottom <= end.y
  })) return
  interface Envelope { bounds: Rectangle; logical: Rectangle; node?: AsciiNode; group?: AsciiSubgraph; approach?: { edge: AsciiEdge; start: boolean } }
  const envelopes: Envelope[] = []
  const endpointEnvelopes = new Map<AsciiNode | AsciiSubgraph, Envelope>()
  for (const [node, bounds] of projected) {
    const envelope = { node, bounds, logical: nodeBounds(node)! }
    envelopes.push(envelope); endpointEnvelopes.set(node, envelope)
  }
  for (const group of graph.subgraphs) {
    const logical = boundsOfNodes(group.nodes)
    if (!logical) continue
    const envelope = { group, logical, bounds: rectangleFromEdges(group.minX, group.minY, group.maxX, group.maxY) }
    endpointEnvelopes.set(group, envelope)
    if (!group.concurrencyRegion) envelopes.push(envelope)
  }
  const approachBounds = (envelope: Envelope, bounds: Rectangle): Rectangle | undefined => {
    const { edge, start } = envelope.approach!, point = allocatedGraphPort(edge, start, bounds)
    if (!point) return undefined
    const direction = start ? edge.startDir : edge.endDir, dx = direction.x - 1, dy = direction.y - 1, approach = graphEdgeEscape(edge, start)
    // Graph markers occupy one cell: the end marker at distance 1 lies in
    // this exterior run; a start marker at distance 0 lies on its own envelope.
    return rectangleFromEdges(
      Math.min(point.x + dx, point.x + dx * approach), Math.min(point.y + dy, point.y + dy * approach),
      Math.max(point.x + dx, point.x + dx * approach), Math.max(point.y + dy, point.y + dy * approach),
    )
  }
  for (const edge of graph.edges) if (edge.cellAllocation) for (const start of [true, false]) {
    const base = endpointEnvelopes.get(graphEndpointOf(edge, start))!
    const envelope: Envelope = { ...base, approach: { edge, start } }, bounds = approachBounds(envelope, base.bounds)
    if (bounds) { envelope.bounds = bounds; envelopes.push(envelope) }
  }
  const related = (a: Envelope, b: Envelope): boolean => {
    if (a.node && a.node === b.node) return true
    if (a.group && b.node) return a.group.nodes.includes(b.node)
    if (b.group && a.node) return b.group.nodes.includes(a.node)
    if (a.group && b.group) return isAncestorOrSelf(a.group, b.group) || isAncestorOrSelf(b.group, a.group)
    return false
  }
  const bendCapacity = (envelope: Envelope) => envelope.approach
    ? (envelope.approach.edge.cellAllocation?.bendEscape ?? graphEdgeEscape(envelope.approach.edge, envelope.approach.start)) / 2 + 1 : 2
  interface Constraint { axis: 'x' | 'y'; index: number; left: Envelope; right: Envelope; clearance: number }
  const active = new Map<string, Constraint>(), declined = new Set<string>()
  const measure = (): void => {
    projected = projectNodeEnvelopes(graph)
    for (const envelope of envelopes) {
      const bounds = envelope.node ? projected.get(envelope.node)! : rectangleFromEdges(
        envelope.group!.minX, envelope.group!.minY,
        envelope.group!.maxX, envelope.group!.maxY,
      )
      envelope.bounds = envelope.approach ? approachBounds(envelope, bounds)! : bounds
    }
  }
  for (;;) {
    // At cut k the left members end by k, so their drawing anchors and widths
    // read only tracks below k. Later cuts cannot enlarge that left envelope;
    // right anchors only stay or increase. Selected approaches add only fixed
    // face/slot offsets, preserving that monotonicity. Re-solve ordered cuts when
    // a newly witnessed pair activates a lower cut. Each round adds a finite
    // envelope pair; this is constraint closure, not a settling-radius limit.
    for (const axis of ['x', 'y'] as const) {
      const cuts = new Map<number, Constraint[]>()
      for (const constraint of active.values()) if (constraint.axis === axis) {
        const constraints = cuts.get(constraint.index) ?? []
        constraints.push(constraint); cuts.set(constraint.index, constraints)
      }
      for (const [index, constraints] of [...cuts].sort(([a], [b]) => a - b)) {
        measure()
        const min = axis === 'x' ? 'x' : 'y', max = axis === 'x' ? 'right' : 'bottom'
        const extra = Math.max(0, ...constraints.map(({ left, right, clearance }) => left.bounds[max] + clearance - right.bounds[min]))
        const sizes = axis === 'x' ? graph.columnWidth : graph.rowHeight
        if (extra) sizes.set(index, (sizes.get(index) ?? 0) + extra)
      }
    }
    measure()
    let activated = false
    for (let index = 0; index < envelopes.length; index++) for (let next = index + 1; next < envelopes.length; next++) {
      const a = envelopes[index]!, b = envelopes[next]!, first = a.bounds, second = b.bounds
      // Independent contacts need separate bend lanes beyond their fixed
      // normal leads. One blank cell alone leaves the first routed lane
      // fencing every remaining lead against the neighboring body.
      const clearance = Math.max(bendCapacity(a), bendCapacity(b))
      // Most pairs are already apart; every test here is pure, so the cheap
      // geometric one goes first.
      if (first.right + clearance <= second.x || second.right + clearance <= first.x
        || first.bottom + clearance <= second.y || second.bottom + clearance <= first.y) continue
      const key = `${index}:${next}`
      if (related(a, b) || active.has(key) || declined.has(key)) continue
      const candidates: Array<Constraint & { extra: number }> = []
      for (const axis of ['x', 'y'] as const) {
        const min = axis === 'x' ? 'x' : 'y', max = axis === 'x' ? 'right' : 'bottom'
        if (a.logical[max] < b.logical[min]) candidates.push({ axis, index: b.logical[min] - 1, left: a, right: b, clearance, extra: first[max] + clearance - second[min] })
        if (b.logical[max] < a.logical[min]) candidates.push({ axis, index: a.logical[min] - 1, left: b, right: a, clearance, extra: second[max] + clearance - first[min] })
      }
      candidates.sort((a, b) => a.extra - b.extra || (a.axis === (graph.config.graphDirection === 'TD' ? 'y' : 'x') ? -1 : 1))
      const candidate = candidates[0]
      if (candidate) { active.set(key, candidate); activated = true; continue }
      declined.add(key)
      const nameOf = (envelope: Envelope) => envelope.approach ? `${envelope.approach.edge.id}:${envelope.approach.start ? 'start' : 'end'}` : envelope.group?.id ?? envelope.node!.name
      const firstId = nameOf(a), secondId = nameOf(b)
      graph.canvas.report({
        code: 'TERMINAL_GEOMETRY_COLLISION', feature: `container-envelope:${firstId}:${secondId}`,
        message: `Unrelated envelopes ${firstId} and ${secondId} interleave in both logical axes; spacer capacity cannot separate them.`,
      })
    }
    if (!activated) return
  }
}

/** Refuse the grid's canvas, from its column widths and row heights, before
 * any box is drawn into it. */
function assertGridCanvas(graph: AsciiGraph): void {
  let width = 0, height = 0
  for (const columnWidth of graph.columnWidth.values()) width += columnWidth
  for (const rowHeight of graph.rowHeight.values()) height += rowHeight
  assertTerminalCanvas(width, height)
}

/** Measure cards and complete nested frames from the same grid projection. */
function projectNodeEnvelopes(graph: AsciiGraph): Map<AsciiNode, Rectangle> {
  const projected = new Map<AsciiNode, Rectangle>()
  for (const node of graph.nodes) {
    if (!node.gridCoord) continue
    const point = gridToDrawingCoord(graph, node.gridCoord)
    const bounds = rectangleFromEdges(
      point.x, point.y,
      point.x + (graph.columnWidth.get(node.gridCoord.x) ?? 0) + (graph.columnWidth.get(node.gridCoord.x + 1) ?? 0),
      point.y + (graph.rowHeight.get(node.gridCoord.y) ?? 0) + (graph.rowHeight.get(node.gridCoord.y + 1) ?? 0),
    )
    projected.set(node, node.seat ? seatRoom(graph, node, bounds) : bounds)
  }
  calculateSubgraphBoundingBoxes(graph, projected)
  return projected
}

/**
 * Keep root containers in disjoint logical lanes before edge routing.
 *
 * Node placement reserves individual 3x3 blocks, but it historically allowed
 * members of different root subgraphs to interleave. Moving only the computed
 * frame afterwards detached it from those members and let two frames merge,
 * overwriting titles and node text. Translate the later root container as one
 * unit instead, rebuild occupancy, then let routing and frame calculation use
 * those final coordinates.
 */
function separateRootSubgraphLanes(graph: AsciiGraph, dir: 'LR' | 'TD'): void {
  const roots = graph.subgraphs.filter(sg => sg.parent === null && sg.nodes.length > 0)
  const rootMembers = new Set(roots.flatMap(sg => sg.nodes))
  const externalBounds = graph.nodes
    .filter(node => !rootMembers.has(node))
    .map(nodeBounds)
    .filter((bounds): bounds is Rectangle => bounds !== null)
  const settled: Rectangle[] = []
  const frameHalo = 1

  for (const sg of roots) {
    const members = [...new Set(sg.nodes)]
    const original = boundsOfNodes(members)
    if (!original) continue

    let shift = 0
    while (true) {
      const candidate = shiftedBounds(original, dir, shift)
      const candidateFrame = expandedBounds(candidate, frameHalo)
      const settledBlockers = settled
        .filter(bounds => subgraphFramesMayOverlap(bounds, candidate, frameHalo, dir))
        .map(bounds => expandedBounds(bounds, frameHalo))
      const externalBlockers = externalBounds
        .filter(bounds => boundsOverlap(bounds, candidateFrame))
      const blockers = [...settledBlockers, ...externalBlockers]
      if (blockers.length === 0) break

      // Move the whole member envelope just beyond every conflicting frame or
      // outside node. The extra halo keeps the rendered border itself out of
      // the blocker instead of merely preventing member-node collisions.
      const blockerEnd = Math.max(...blockers.map(bounds => (dir === 'LR' ? bounds.bottom : bounds.right)))
      const nextMemberStart = blockerEnd + frameHalo + 1
      shift = nextMemberStart - (dir === 'LR' ? original.y : original.x)
    }

    if (shift > 0) {
      for (const node of members) {
        if (!node.gridCoord) continue
        if (dir === 'LR') node.gridCoord.y += shift
        else node.gridCoord.x += shift
      }
    }
    const finalBounds = shiftedBounds(original, dir, shift)
    settled.push(finalBounds)

    // Frames extend two cells on every side, plus two header rows above.
    // Preserve a visible gap even when targetWidth reduces normal padding.
    if (shift > 0) {
      if (dir === 'LR') {
        const spacerRow = finalBounds.y - 1
        graph.rowHeight.set(spacerRow, Math.max(graph.rowHeight.get(spacerRow) ?? 0, 7))
      } else {
        const spacerColumn = finalBounds.x - 1
        graph.columnWidth.set(spacerColumn, Math.max(graph.columnWidth.get(spacerColumn) ?? 0, 5))
      }
    }
  }

  graph.grid.clear()
  for (const node of graph.nodes) {
    if (!node.gridCoord) continue
    for (let dx = 0; dx < 3; dx++) {
      for (let dy = 0; dy < 3; dy++) {
        graph.grid.set(gridKey({ x: node.gridCoord.x + dx, y: node.gridCoord.y + dy }), node)
      }
    }
  }
}

/**
 * Offset all drawing coordinates so subgraph borders don't go negative.
 * If any subgraph has negative min coordinates, shift everything positive.
 */
export function offsetDrawingForSubgraphs(graph: AsciiGraph): void {
  if (graph.subgraphs.length === 0 && !graph.seats?.length) return

  let minX = 0
  let minY = 0
  for (const sg of graph.subgraphs) {
    minX = Math.min(minX, sg.minX)
    minY = Math.min(minY, sg.minY)
  }
  // A seat's room may spill before the first track.
  for (const node of graph.nodes) if (node.seat?.spill && node.drawingCoord && node.drawing) {
    const room = seatRoom(graph, node, rectangleFromEdges(node.drawingCoord.x, node.drawingCoord.y, node.drawingCoord.x + node.drawing.width - 1, node.drawingCoord.y + node.drawing.height - 1))
    minX = Math.min(minX, room.x)
    minY = Math.min(minY, room.y)
  }

  for (const edge of graph.edges) if (edge.cellAllocation) for (const start of [true, false]) {
    const group = start ? edge.attachFromSubgraph ?? edge.fromSubgraph : edge.attachToSubgraph ?? edge.toSubgraph
    const node = start ? edge.from : edge.to, direction = start ? edge.startDir : edge.endDir
    // A self-loop on a left face has its label beside it; a nested one's
    // labels lie within its far run.
    const reach = direction.x === 0 && graphEndpointOf(edge, true) === graphEndpointOf(edge, false) ? selfLoopReach(edge) + (edge.cellAllocation.loop ? 0 : 1) : 0
    if (direction.x === 0) minX = Math.min(minX, (group?.minX ?? node.drawingCoord!.x) - Math.max(graphEdgeEscape(edge, start), reach))
    if (direction.y === 0) minY = Math.min(minY, (group?.minY ?? node.drawingCoord!.y) - graphEdgeEscape(edge, start))
  }

  const offsetX = -minX
  const offsetY = -minY
  if (offsetX === 0 && offsetY === 0) return

  graph.offsetX = offsetX
  graph.offsetY = offsetY

  for (const sg of graph.subgraphs) {
    sg.minX += offsetX
    sg.minY += offsetY
    sg.maxX += offsetX
    sg.maxY += offsetY
  }

  for (const node of graph.nodes) {
    if (node.drawingCoord) {
      node.drawingCoord.x += offsetX
      node.drawingCoord.y += offsetY
    }
  }
}

// ============================================================================
// Main layout orchestrator
// ============================================================================

interface GridPlacement {
  /** Number of same-direction placements at each level. */
  levelSizes: Map<number, number>
  /** Whether a fan-in alignment started its level's remaining nodes beyond
   * the perpendicular extent already placed (always false when capped). */
  widened: boolean
}

/**
 * Place every node on the logical grid: roots first, then children level by
 * level (longest-path layering). With `levelSizes`, a fan-in target's
 * alignment under its parent is capped so that it and the rest of its level
 * still end within the perpendicular extent already placed; it never moves a
 * target below the level's next free slot.
 */
function placeNodesOnGrid(graph: AsciiGraph, levelSizes?: ReadonlyMap<number, number>, rootsInDeclarationOrder = false): GridPlacement {
  const dir = graph.config.graphDirection
  const links = placementLinks(graph)
  // Sparse level tracker — levels grow by 4 per generation, so a fixed-size
  // array would run out on deep chains (a ~25-node chain already reaches
  // level 100) and the resulting `undefined` positions turned into NaN grid
  // coordinates that sent A* pathfinding into an unbounded search (hang).
  const highestPositionPerLevel = new Map<number, number>()
  const levelPos = (level: number): number => highestPositionPerLevel.get(level) ?? 0
  // Perpendicular extent of everything placed so far, and same-direction
  // placements per level. Uncapped, each fan-in alignment is recorded and
  // judged once the level sizes are known.
  const placedPerLevel = new Map<number, number>()
  const alignments: Array<{ level: number; index: number; aligned: number; extent: number }> = []
  let extent = 0
  // The pass that placed each node: a member waiting on a sibling subgraph
  // is placed in a pass after the last of it, so members on that level keep
  // the order their links leave the source subgraph in.
  let pass = 0
  const placedIn = new Map<AsciiNode, number>()
  const reserve = (node: AsciiNode, requested: GridCoord, edgeDir?: 'LR' | 'TD'): void => {
    placedIn.set(node, pass)
    const placed = reserveSpotInGrid(graph, node, requested, edgeDir)
    extent = Math.max(extent, dir === 'LR' ? placed.y : placed.x)
  }
  const advanceLevel = (level: number, position: number): void => {
    highestPositionPerLevel.set(level, position + 4)
    placedPerLevel.set(level, (placedPerLevel.get(level) ?? 0) + 1)
  }
  /** Where a level's node may start so that the level's remaining nodes,
   * packed after it, end within the extent already placed. */
  const alignmentLimit = (level: number, sizes: ReadonlyMap<number, number>, index: number, before: number): number =>
    before - 4 * Math.max(0, (sizes.get(level) ?? 0) - index - 1)

  // Identify root nodes — nodes that aren't the target of any edge
  const nodesFound = new Set<string>()
  const initialRoots: AsciiNode[] = []

  for (const node of graph.nodes) {
    if (!nodesFound.has(node.name)) {
      initialRoots.push(node)
    }
    nodesFound.add(node.name)
    for (const child of getChildren(links, node)) {
      nodesFound.add(child.name)
    }
  }

  // A node a forward link enters is not a root either, wherever it is
  // declared: mermaid#2793 declares Commit before updateUserProfile, which
  // links to it, and as a root Commit sat above its own predecessors.
  const forward = forwardLinks(links)
  const entered = new Set(rootsInDeclarationOrder ? [] : forward.map(link => link.to))
  // Sibling subgraphs linked one way: the target's members follow all of
  // the source's (level and wait, not fan-in alignment). A member no link
  // enters is not a root then, but placed after them (official
  // flowchart.md #98's a1 after all of `three`).
  const { predecessors: groupPredecessors, nodeSources } = siblingSubgraphPredecessors(graph, forward, [...forward, ...links.filter(link => link.routeClass === 'primary-forward')])
  // A subgraph laid out across the graph's flow is one unit in that flow,
  // as the SVG lays it out as a graph of its own: a node one of its members
  // links to follows all of its members (frankenmermaid#14's Robotický hovor
  // feeds D and N, which follow the whole of CHANNELS).
  const crossed = new Set(graph.subgraphs.filter(group => group.direction && group.direction !== dir && !group.linesUp && group.nodes.length > 0))
  for (const group of crossed) for (const link of forward) {
    if (!group.nodes.includes(link.from) || group.nodes.includes(link.to)) continue
    groupPredecessors.set(link.to, [...new Set([...groupPredecessors.get(link.to) ?? [], ...group.nodes])])
  }
  // A node waits for its group predecessors: for the members of a sibling
  // subgraph, until a pass after the last of them is placed, so members on
  // one level keep the order their links leave that subgraph in; for a
  // sibling node, until it is placed.
  const waitsForGroup = (node: AsciiNode): boolean => (groupPredecessors.get(node) ?? [])
    .some(p => nodeSources.get(node)?.has(p) ? p.gridCoord === null : (placedIn.get(p) ?? pass) >= pass)
  // Its members no member of it links to start it, in parts: the members
  // its own links join, at any depth. The SVG lays its crossing routes on the
  // graph's flow faces, so its parts sit side by side across the graph's
  // flow, in the order they start (frankenmermaid#14's CHANNELS: S with H
  // after it, then E, then P, in a row down a TB chart). A part's own starts
  // share its first layer, across the subgraph's direction.
  const partOf = new Map<AsciiNode, AsciiNode[]>(), partSpan = new Map<AsciiNode[], number>()
  for (const group of crossed) {
    const inner = links.filter(link => link.from !== link.to && group.nodes.includes(link.from) && group.nodes.includes(link.to))
    for (const member of group.nodes) {
      if (partOf.has(member)) continue
      const part = [member]
      partOf.set(member, part)
      for (let at = 0; at < part.length; at++) for (const link of inner) {
        const next = link.from === part[at] ? link.to : link.to === part[at] ? link.from : undefined
        if (next && !partOf.has(next)) { partOf.set(next, part); part.push(next) }
      }
      // Levels it spans along the subgraph's direction: its longest chain of
      // forward links, in nodes.
      const depth = new Map<AsciiNode, number>(), steps = forward.filter(link => link.from !== link.to && part.includes(link.from) && part.includes(link.to))
      const deepest = (node: AsciiNode, seen: Set<AsciiNode>): number => {
        const known = depth.get(node)
        if (known !== undefined) return known
        seen.add(node)
        const value = 1 + Math.max(0, ...steps.filter(link => link.from === node && !seen.has(link.to)).map(link => deepest(link.to, seen)))
        seen.delete(node)
        depth.set(node, value)
        return value
      }
      partSpan.set(part, Math.max(...part.map(node => deepest(node, new Set()))))
    }
  }
  const firstMember = new Map<AsciiSubgraph, AsciiNode>(), partStarts = new Map<AsciiNode[], AsciiNode>(), startedParts = new Map<AsciiSubgraph, AsciiNode[][]>()
  const gated = graph.nodes.filter(node => !entered.has(node) && groupPredecessors.has(node))
  const levelOf = (node: AsciiNode): number => dir === 'LR' ? node.gridCoord!.x : node.gridCoord!.y
  // For each gated node, the other nodes placing each member of its own
  // group it feeds (in a group that flows with the graph).
  const feeding = new Map(gated.map(node => {
    const group = getNodeSubgraph(graph, node)
    const flows = !group?.direction || group.direction === dir
    const fed = flows ? [...new Set(forward.filter(link => link.from === node && link.to !== node && getNodeSubgraph(graph, link.to) === group).map(link => link.to))] : []
    return [node, fed.flatMap(child => {
      const parents = [...forward.filter(link => link.to === child && link.from !== node && link.from !== child).map(link => link.from), ...groupPredecessors.get(child) ?? []]
      return parents.length ? [parents] : []
    })] as const
  }))

  // Filter out subgraph nodes that have incoming edges from external sources.
  // This handles the case where subgraph is declared before external nodes
  // (e.g., `subgraph s; A-->B; end; X-->A` - A shouldn't be a root, X should).
  const rootNodes = initialRoots.filter(node => {
    if (entered.has(node) || groupPredecessors.has(node)) return false
    const nodeSg = getNodeSubgraph(graph, node)
    if (!nodeSg) return true  // external nodes: keep as roots

    // Check if this subgraph node has incoming edges from outside its subgraph
    for (const edge of graph.edges) {
      if (edge.to === node) {
        const sourceSg = getNodeSubgraph(graph, edge.from)
        if (sourceSg !== nodeSg) {
          return false  // has external incoming edge → not a root
        }
      }
    }
    return true
  })

  // In LR mode with both external and subgraph roots, separate them
  // so subgraph roots are placed one level deeper
  let hasExternalRoots = false
  let hasSubgraphRootsWithEdges = false
  for (const node of rootNodes) {
    if (isNodeInAnySubgraph(graph, node)) {
      if (getChildren(links, node).length > 0) hasSubgraphRootsWithEdges = true
    } else {
      hasExternalRoots = true
    }
  }
  const shouldSeparate = dir === 'LR' && hasExternalRoots && hasSubgraphRootsWithEdges

  let externalRootNodes: AsciiNode[]
  let subgraphRootNodes: AsciiNode[] = []

  if (shouldSeparate) {
    externalRootNodes = rootNodes.filter(n => !isNodeInAnySubgraph(graph, n))
    subgraphRootNodes = rootNodes.filter(n => isNodeInAnySubgraph(graph, n))
  } else {
    externalRootNodes = rootNodes
  }

  // Group roots that feed the same first target so they sit contiguously
  // (upstream lukilabs#69): interleaved declarations otherwise scatter each
  // fan-in group across the level and their edge trunks cross. The sort is
  // stable, so declaration order survives within each group and graphs
  // without shared targets are unaffected.
  const rootGroupKey = (n: AsciiNode): string => {
    const kids = getChildren(links, n)
    return kids.length > 0 ? kids[0]!.name : `__ungrouped__${n.name}`
  }
  const rootGroupOrder = new Map<string, number>()
  for (const n of externalRootNodes) {
    const k = rootGroupKey(n)
    if (!rootGroupOrder.has(k)) rootGroupOrder.set(k, rootGroupOrder.size)
  }
  externalRootNodes = [...externalRootNodes]
    .sort((a, b) => rootGroupOrder.get(rootGroupKey(a))! - rootGroupOrder.get(rootGroupKey(b))!)

  // Forward in-degree per node, for fan-in target alignment below
  // (fan-in trunk grouping, issues #68/#69). SVG and ASCII now share the
  // classifier from route-contracts.ts; only primary-forward edges contribute
  // to deepest-parent placement.
  const inDegree = new Map<string, number>()
  // Forward parents per child (same exclusions as inDegree): used for
  // longest-path layering, so a fan-in target waits for its DEEPEST parent
  // instead of being parked at the level of whichever parent places first
  // (which made later parents' edges run backward — issue #25 criterion 1).
  const forwardParents = new Map<string, Array<typeof graph.nodes[number]>>()
  for (const edge of links) {
    // Skip self-loops: a node is not its own fan-in source (issues #68/#69).
    if (edge.from.name === edge.to.name) continue
    if (edge.routeClass !== 'primary-forward') continue
    inDegree.set(edge.to.name, (inDegree.get(edge.to.name) ?? 0) + 1)
    if (!forwardParents.has(edge.to.name)) forwardParents.set(edge.to.name, [])
    forwardParents.get(edge.to.name)!.push(edge.from)
  }

  // Place external root nodes
  for (const node of externalRootNodes) {
    const requested: GridCoord = dir === 'LR'
      ? { x: 0, y: levelPos(0) }
      : { x: levelPos(0), y: 0 }
    reserve(graph.nodes[node.index]!, requested)
    advanceLevel(0, levelPos(0))
  }

  // Place subgraph root nodes at level 4 (one level in from the edge)
  if (shouldSeparate && subgraphRootNodes.length > 0) {
    const subgraphLevel = 4
    for (const node of subgraphRootNodes) {
      const requested: GridCoord = dir === 'LR'
        ? { x: subgraphLevel, y: levelPos(subgraphLevel) }
        : { x: levelPos(subgraphLevel), y: subgraphLevel }
      reserve(graph.nodes[node.index]!, requested)
      advanceLevel(subgraphLevel, levelPos(subgraphLevel))
    }
  }

  // Place child nodes level by level
  // Use subgraph direction only when both parent and child are in the same subgraph
  // Multi-pass: iterate until all nodes are placed (handles non-topological node order)
  // Note: when shouldSeparate, externalRootNodes + subgraphRootNodes = rootNodes
  //       otherwise, externalRootNodes = rootNodes and subgraphRootNodes is empty
  let placedCount = externalRootNodes.length + subgraphRootNodes.length
  // Longest-path layering needs cycle tolerance: when a whole pass places
  // nothing because children are waiting on parents stuck in a cycle, one
  // forced pass falls back to greedy placement, then waiting resumes.
  let force = false
  while (placedCount < graph.nodes.length) {
    const prevCount = placedCount
    pass++
    for (const node of graph.nodes) {
      if (node.gridCoord === null) continue  // skip unplaced nodes
      const gc = node.gridCoord

      for (const edge of getEdgesFromNode(links, node)) {
        const child = edge.to
        if (child.gridCoord !== null) continue // already placed
        // Longest-path layering: wait until every forward parent is placed,
        // so the child lands after its deepest parent.
        if (!force && (forwardParents.get(child.name) ?? []).some(p => p.gridCoord === null)) continue
        if (!force && waitsForGroup(child)) continue

        // Determine direction for this edge (parent -> child)
        // Use subgraph direction only if both are in the same subgraph with override
        const parentSg = getNodeSubgraph(graph, node)
        const childSg = getNodeSubgraph(graph, child)
        // Within a crossed subgraph, a link between two of its nested
        // subgraphs runs in its direction (official flowchart.md #99's B1
        // --> B2 down TOP, a TB subgraph in an LR chart).
        const unit = parentSg !== childSg ? [...crossed].find(group => group.nodes.includes(node) && group.nodes.includes(child)
          && !group.children.some(nested => nested.nodes.includes(node) && nested.nodes.includes(child))) : undefined
        const edgeDir = (parentSg && parentSg === childSg && parentSg.direction)
          ? parentSg.direction
          : unit?.direction ?? graph.config.graphDirection
        // A member of a subgraph laid across the graph's flow is placed from a
        // forward parent in its own subgraph when it has one, along the
        // subgraph's direction, not from an outside parent that comes first
        // (frankenmermaid#14's V1 follows EDU in its LR EDUCATION).
        if (!force && childSg && parentSg !== childSg && childSg.direction !== graph.config.graphDirection
          && (forwardParents.get(child.name) ?? []).some(p => getNodeSubgraph(graph, p) === childSg)) continue
        const starts = childSg !== null && crossed.has(childSg) && parentSg !== childSg
          && !(forwardParents.get(child.name) ?? []).some(p => getNodeSubgraph(graph, p) === childSg)
        const first = starts ? firstMember.get(childSg) : undefined, part = starts ? partOf.get(child) : undefined
        if (first && part) {
          const partStart = partStarts.get(part)
          if (partStart) reserve(graph.nodes[child.index]!, { ...partStart.gridCoord! }, childSg!.direction)
          else {
            const before = startedParts.get(childSg!)!, offset = 4 * before.reduce((sum, earlier) => sum + partSpan.get(earlier)!, 0)
            const at = first.gridCoord!
            reserve(graph.nodes[child.index]!, childSg!.direction === 'LR' ? { x: at.x + offset, y: at.y } : { x: at.x, y: at.y + offset }, graph.config.graphDirection)
            partStarts.set(part, graph.nodes[child.index]!)
            before.push(part)
          }
          placedCount++
          continue
        }
        if (starts) {
          firstMember.set(childSg, graph.nodes[child.index]!)
          if (part) { partStarts.set(part, graph.nodes[child.index]!); startedParts.set(childSg, [part]) }
        }

        // Longest path: the child's level comes from its deepest placed
        // forward parent, not from whichever parent iterates first.
        let parentLevel = edgeDir === 'LR' ? gc.x : gc.y
        if (edgeDir === graph.config.graphDirection) {
          for (const parent of [...forwardParents.get(child.name) ?? [], ...groupPredecessors.get(child) ?? []]) {
            if (parent.gridCoord === null) continue
            parentLevel = Math.max(parentLevel, edgeDir === 'LR' ? parent.gridCoord.x : parent.gridCoord.y)
          }
        } else if (parentSg && parentSg === childSg) {
          // Inside a subgraph laid across the flow, along its direction: after
          // its deepest forward parent in it, as the SVG lays the subgraph out
          // as a graph of its own (frankenmermaid#14's V2 after V1 for the
          // dotted V1 -.-> V2, not beside it from EDU).
          for (const parent of forwardParents.get(child.name) ?? []) {
            if (parent.gridCoord === null || getNodeSubgraph(graph, parent) !== childSg) continue
            parentLevel = Math.max(parentLevel, edgeDir === 'LR' ? parent.gridCoord.x : parent.gridCoord.y)
          }
        }
        const childLevel = parentLevel + 4

        // Determine position based on direction context
        let highestPosition: number
        if (edgeDir !== graph.config.graphDirection) {
          // Cross-direction: use parent's perpendicular coordinate
          // This keeps children aligned with parent when direction changes
          highestPosition = edgeDir === 'LR' ? gc.y : gc.x
        } else if (edge.fromSubgraph) {
          // Container-to-node edges should emerge from the subgraph's anchor
          // side, not from the next free root slot, otherwise a TD edge from a
          // subgraph to a following node can jump sideways and render backward.
          highestPosition = Math.max(
            levelPos(childLevel),
            edgeDir === 'LR' ? gc.y : gc.x,
          )
        } else if ((inDegree.get(child.name) ?? 0) > 1) {
          // Fan-in target: align with the parent group's perpendicular
          // position (upstream lukilabs#69) instead of the next sequential
          // slot, so each target sits under its own root group and trunk
          // rows of different fan-in groups don't collide.
          const slot = levelPos(childLevel), index = placedPerLevel.get(childLevel) ?? 0
          highestPosition = Math.max(slot, edgeDir === 'LR' ? gc.y : gc.x)
          if (levelSizes) highestPosition = Math.max(slot, Math.min(highestPosition, alignmentLimit(childLevel, levelSizes, index, extent)))
          else if (highestPosition > slot) alignments.push({ level: childLevel, index, aligned: highestPosition, extent })
        } else {
          // Same direction: use level tracker
          highestPosition = levelPos(childLevel)
        }

        const requested: GridCoord = edgeDir === 'LR'
          ? { x: childLevel, y: highestPosition }
          : { x: highestPosition, y: childLevel }
        reserve(graph.nodes[child.index]!, requested, edgeDir)

        // Only update level tracker for same-direction placements
        if (edgeDir === graph.config.graphDirection) advanceLevel(childLevel, highestPosition)
        placedCount++
      }
    }
    for (const node of gated) {
      const predecessors = groupPredecessors.get(node)!
      if (node.gridCoord !== null || (!force && waitsForGroup(node))) continue
      // It feeds members of its group that other nodes enter: it sits one
      // level before the first of them, as the SVG lays a group out as a
      // graph of its own and draws a source beside what it feeds
      // (xmiksay#397's Risk connector beside Vuln intel, before Database).
      const parentsOf = feeding.get(node)!
      if (!force && parentsOf.some(parents => parents.some(p => p.gridCoord === null))) continue
      const fed = parentsOf.flatMap(parents => parents.some(p => p.gridCoord) ? [Math.max(...parents.flatMap(p => p.gridCoord ? [levelOf(p)] : [])) + 4] : [])
      const level = Math.max(Math.max(0, ...predecessors.flatMap(p => p.gridCoord ? [levelOf(p)] : [])) + 4, fed.length ? Math.min(...fed) - 4 : 0)
      reserve(node, dir === 'LR' ? { x: level, y: levelPos(level) } : { x: levelPos(level), y: level })
      advanceLevel(level, levelPos(level))
      placedCount++
    }
    if (placedCount === prevCount) {
      // A component may have no surviving root after container entry filtering.
      // Seed one unplaced member, preferring an external node, then let the
      // ordinary child allocator place the rest of that component.
      if (force) {
        const unplaced = graph.nodes.filter(node => node.gridCoord === null)
        const seed = unplaced.find(node => !isNodeInAnySubgraph(graph, node)) ?? unplaced[0]
        if (!seed) break
        reserve(seed, dir === 'LR' ? { x: 0, y: levelPos(0) } : { x: levelPos(0), y: 0 })
        advanceLevel(0, levelPos(0))
        placedCount++
        force = false
        continue
      }
      force = true
    } else {
      force = false
    }
  }

  return {
    levelSizes: placedPerLevel,
    widened: alignments.some(({ level, index, aligned, extent: before }) => aligned > alignmentLimit(level, placedPerLevel, index, before)),
  }
}

/**
 * createMapping performs the full grid layout. `rootsInDeclarationOrder`
 * roots the grid as the mermaid-ascii port did, at every node no
 * earlier-declared node links to, even one a forward link enters.
 *
 * 1. Place root nodes on the grid
 * 2. Place child nodes level by level
 * 3. Compute column widths and row heights
 * 4. Run A* pathfinding for all edges
 * 5. Determine label placement
 * 6. Convert grid coords → drawing coords
 * 7. Generate node box drawings
 * 8. Calculate subgraph bounding boxes
 */
export function createMapping(graph: AsciiGraph, options: { rootsInDeclarationOrder?: boolean } = {}): void {
  const dir = graph.config.graphDirection
  // Fan-in alignment can start a level beyond everything placed so far, and
  // the level's later nodes stack after it; repeated per layer, that drift
  // made layered DAGs grow quadratically. When the ordinary placement widens
  // the grid that way, place again with alignment capped to the extent
  // already drawn. Level membership does not depend on perpendicular
  // positions, so the first pass's level sizes describe the second pass
  // (only a collision inside a cross-direction subgraph can shift a level,
  // which makes a size an estimate; placement stays collision-free).
  // Top-down grids only: in left-right grids the denser columns can leave
  // the bounded cell router no lane for an edge, which it then reports and
  // summarises as text instead of drawing.
  const placement = placeNodesOnGrid(graph, undefined, options.rootsInDeclarationOrder)
  if (placement.widened && dir === 'TD') {
    graph.grid.clear()
    for (const node of graph.nodes) node.gridCoord = null
    placeNodesOnGrid(graph, placement.levelSizes, options.rootsInDeclarationOrder)
  }

  separateRootSubgraphLanes(graph, dir)
  placeCompoundItems(graph)
  reflectReversedSubgraphs(graph)
  placeSeats(graph)
  if (graph.compoundRepacked) { graph.columnWidth.clear(); graph.rowHeight.clear() }

  // Compute column widths and row heights
  for (const node of graph.nodes) {
    setColumnWidth(graph, node)
  }
  reserveSubgraphHeaders(graph)
  spillSeats(graph)
  assertGridCanvas(graph)

  // Analyze edges for bundling (parallel links like A & B --> C)
  // This groups edges that share sources or targets for cleaner visualization
  graph.bundles = analyzeEdgeBundles(graph)

  // Route bundled edges through junction points
  processBundles(graph)

  // Route non-bundled edges via A* and determine label positions
  for (const edge of graph.edges) {
    // Skip edges already routed as part of a bundle. processBundles draws the
    // shared trunk once and writes each member's path; re-running A* here would
    // overwrite that path and break the merged junction. The path.length guard
    // ensures we only skip edges that actually received a routed path.
    if (edge.bundle && edge.path.length > 0) {
      increaseGridSizeForPath(graph, edge.path)
      determineLabelLine(graph, edge)
      continue
    }

    determinePath(graph, edge)
    increaseGridSizeForPath(graph, edge.path)
    determineLabelLine(graph, edge)
  }

  shareSiblingEdgeTrunks(graph)
  reserveMarkerPorts(graph)
  reserveStraightEdgeSpans(graph)

  if (graph.config.reverseDirection) {
    mirrorHorizontalGrid(graph)
    // Reflection exchanges the shared block columns. Measure readable cards
    // and headers in that final projection before allocating physical faces.
    for (const node of graph.nodes) setColumnWidth(graph, node)
    reserveSubgraphHeaders(graph)
  }

  const units = graphRoutingUnits(graph), selected = new Set<AsciiEdge>()
  const original = {
    columns: new Map(graph.columnWidth), rows: new Map(graph.rowHeight),
    bundles: graph.bundles, junctions: graph.trunkJunctions,
    edges: new Map(graph.edges.map(edge => [edge, { startDir: edge.startDir, endDir: edge.endDir, bundle: edge.bundle, sharedTrunk: edge.sharedTrunk, pathToJunction: edge.pathToJunction }])),
    insets: new Map(graph.subgraphs.map(group => [group, group.insets ? { ...group.insets } : undefined])),
    canvas: graph.canvas, drawn: new Map(graph.nodes.map(node => [node, node.drawn])),
  }
  const project = (): void => {
    graph.columnWidth = new Map(original.columns); graph.rowHeight = new Map(original.rows)
    graph.offsetX = 0; graph.offsetY = 0; graph.canvas = original.canvas.blank()
    graph.canvas.overlay(original.canvas)
    for (const [group, insets] of original.insets) group.insets = insets ? { ...insets } : undefined
    for (const [edge, route] of original.edges) {
      Object.assign(edge, route); delete edge.cellAllocation; delete edge.cellRoute
      if (selected.has(edge)) { delete edge.bundle; delete edge.sharedTrunk; delete edge.pathToJunction }
    }
    graph.bundles = original.bundles.filter(bundle => !bundle.edges.some(edge => selected.has(edge)))
    const retainedTrunks = new Set(graph.edges.filter(edge => !selected.has(edge)).map(edge => edge.sharedTrunk))
    graph.trunkJunctions = original.junctions.filter(junction => retainedTrunks.has(junction.trunk))
    reserveGraphEdgeCapacity(graph, () => projectNodeEnvelopes(graph), selected)
    reserveProtectedEnvelopes(graph)
    assertGridCanvas(graph)
    for (const node of graph.nodes) {
      node.drawn = original.drawn.get(node)!
      node.drawingCoord = gridToDrawingCoord(graph, node.gridCoord!)
      node.drawing = drawBox(node, graph)
    }
    setCanvasSizeToGrid(graph.canvas, graph.columnWidth, graph.rowHeight)
    calculateSubgraphBoundingBoxes(graph)
    offsetDrawingForSubgraphs(graph)
  }
  graph.reserveRouteUnits = edges => {
    const before = selected.size
    for (const edge of edges) for (const member of units.get(edge) ?? [edge]) selected.add(member)
    if (selected.size === before) return false
    project(); return true
  }
  if (!graph.reserveRouteUnits(unsafeGraphContacts(graph))) project()

}

// ============================================================================
// Reverse-direction projection
// ============================================================================

/**
 * Placement lays every subgraph forward along its axis. A subgraph whose
 * resolved direction is reversed (RL, BT) where its parent's is not, or the
 * reverse, is reflected along that axis within its own cells, so its members
 * run the way the SVG lays them out (official flowchart.md #99's RL and BT
 * subgraphs). The root's own reversal is the whole-grid mirror (RL) or canvas
 * flip (BT) applied later. Placement leaves no non-member inside a
 * subgraph's cells (placeCompoundItems repacks one that would), so a
 * reflection moves only members, onto cells only members held; nested
 * reflections commute.
 */
function reflectReversedSubgraphs(graph: AsciiGraph): void {
  let moved = false
  for (const group of graph.subgraphs) {
    if (!group.reflect || group.nodes.length < 2) continue
    const xs = group.nodes.map(node => node.gridCoord!.x), ys = group.nodes.map(node => node.gridCoord!.y)
    const sumX = Math.min(...xs) + Math.max(...xs), sumY = Math.min(...ys) + Math.max(...ys)
    for (const node of group.nodes) {
      const { x, y } = node.gridCoord!
      node.gridCoord = { x: group.reflect.x ? sumX - x : x, y: group.reflect.y ? sumY - y : y }
    }
    moved = true
  }
  if (!moved) return
  graph.grid.clear()
  for (const node of graph.nodes) for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) {
    graph.grid.set(gridKey({ x: node.gridCoord!.x + dx, y: node.gridCoord!.y + dy }), node)
  }
}

function mirrorHorizontalDirection(direction: Direction): Direction {
  return { x: 2 - direction.x, y: direction.y }
}

/**
 * Mirror the completed LR logical grid before drawing. Text is drawn only
 * after this projection, so labels retain reading order while node placement,
 * routes, markers, bundles, and junctions become a genuine RL layout.
 */
function mirrorHorizontalGrid(graph: AsciiGraph): void {
  const maxX = Math.max(0, ...graph.columnWidth.keys())
  const point = (value: GridCoord): GridCoord => ({ x: maxX - value.x, y: value.y })

  for (const node of graph.nodes) {
    const coord = node.gridCoord!
    node.gridCoord = { x: maxX - (coord.x + 2), y: coord.y }
  }
  for (const edge of graph.edges) {
    edge.path = edge.path.map(point)
    edge.labelLine = edge.labelLine.map(point)
    edge.startDir = mirrorHorizontalDirection(edge.startDir)
    edge.endDir = mirrorHorizontalDirection(edge.endDir)
  }
  // TD is the only bundling mode, so an LR-derived RL projection has no
  // EdgeBundle/pathToJunction state to mirror.
  graph.trunkJunctions = graph.trunkJunctions.map(junction => ({ ...point(junction), trunk: junction.trunk }))

  const mirroredGrid = new OccupancyMap<AsciiNode>()
  for (const [key, node] of graph.grid) {
    const [x, y] = key.split(',').map(Number)
    mirroredGrid.set(gridKey({ x: maxX - x!, y: y! }), node)
  }
  graph.grid = mirroredGrid
  graph.columnWidth = new Map([...graph.columnWidth].map(([x, width]) => [maxX - x, width]))
}

// ============================================================================
// Sibling trunk sharing
// ============================================================================

/**
 * Re-route sibling edges from the same source/start side through the first
 * edge's initial trunk. This fixes labeled fan-outs that cannot use bundle
 * routing: A* otherwise solves each sibling independently and can send later
 * branches on avoidable L-shaped detours (trunk sharing, issues #111/#113).
 */
function shareSiblingEdgeTrunks(graph: AsciiGraph): void {
  const groups = new Map<string, AsciiEdge[]>()
  for (const edge of graph.edges) {
    // Bundled edges already share a routed trunk via processBundles; sharing
    // again here would fight that routing (issues #111/#113).
    if (edge.bundle) continue
    const key = `${edge.from.name}:${edge.startDir.x},${edge.startDir.y}:${edge.style}${edge.markersOnly ? ':markers-only' : ''}:${edge.inlineStyle?.stroke ?? ''}`
    const list = groups.get(key) ?? []
    list.push(edge)
    groups.set(key, list)
  }

  const junctionKeys = new Set(graph.trunkJunctions.map(junction => `${junction.trunk}:${gridKey(junction)}`))

  for (const edges of groups.values()) {
    if (edges.length < 2) continue
    // Self-loops have no meaningful trunk to share and would inject a spurious
    // junction; exclude any group containing one (issues #111/#113).
    if (edges.some(e => e.from === e.to)) continue

    const first = edges[0]!
    const firstPath = first.path
    let branchIdx = -1
    if (firstPath.length >= 3) {
      const dx = firstPath[1]!.x - firstPath[0]!.x
      const dy = firstPath[1]!.y - firstPath[0]!.y
      for (let i = 2; i < firstPath.length; i++) {
        const ndx = firstPath[i]!.x - firstPath[i - 1]!.x
        const ndy = firstPath[i]!.y - firstPath[i - 1]!.y
        if (ndx !== dx || ndy !== dy) {
          branchIdx = i - 1
          break
        }
      }
    }
    if (branchIdx === -1) continue

    const trunk = firstPath.slice(0, branchIdx + 1)
    const branchPoint = firstPath[branchIdx]!

    for (let i = 1; i < edges.length; i++) {
      const edge = edges[i]!
      const target = gridCoordDirection(edge.to.gridCoord!, edge.endDir)
      const route = getPath(graph.grid, branchPoint, target, edge.startDir)
      if (!route) continue

      edge.path = [...trunk, ...mergePath(route).slice(1)]
      first.sharedTrunk ??= `trunk:${first.id ?? first.sourceIndex}`
      edge.sharedTrunk = first.sharedTrunk
      const key = `${first.sharedTrunk}:${gridKey(branchPoint)}`
      if (!junctionKeys.has(key)) {
        graph.trunkJunctions.push({ ...branchPoint, trunk: first.sharedTrunk })
        junctionKeys.add(key)
      }
      increaseGridSizeForPath(graph, edge.path)
      determineLabelLine(graph, edge)
    }
  }
}

// ============================================================================
// Graph traversal helpers
// ============================================================================

/** A link placement follows: an edge, or a placement-only link. */
type PlacementLink = Pick<AsciiEdge, 'from' | 'to' | 'routeClass' | 'fromSubgraph' | 'toSubgraph'>

/** The graph's edges, then a placement-only link from each member of a
 * subgraph that lines its members up (subgraphsLiningUpMembers) to the next,
 * so placement lays them along the subgraph's direction as an internal chain
 * would; they are neither routed nor drawn. */
export function placementLinks(graph: AsciiGraph): PlacementLink[] {
  const links: PlacementLink[] = [...graph.edges]
  for (const group of graph.subgraphs) if (group.linesUp) {
    for (let i = 1; i < group.nodes.length; i++) links.push({ from: group.nodes[i - 1]!, to: group.nodes[i]!, routeClass: 'primary-forward', fromSubgraph: undefined, toSubgraph: undefined })
  }
  return links
}

/** The forward links, in source order, by the route classifier's rule
 * (forwardLinkFlags), so the terminal and the SVG agree on which links run
 * back (mermaid#3856's choices follow their states on both). A link from or
 * to a container stands for every member of it, and is forward only when
 * every one of its member links is (mermaid#2793's `t --> Rollback` comes
 * before `Rollback -.-> DB`, so it is the forward one; mermaid#5094's
 * `smartdns --> client` comes after `client --> smartdns`, so it is not). A
 * container link that runs back is read again as absent, the first one
 * first, so none of its member links decides another link: mermaid#5094's
 * `router --> ipset` holds ipset itself, so its `tproxy --> ipset` does not
 * turn `ipset --> tproxy` back. */
export function forwardLinks(links: readonly PlacementLink[]): PlacementLink[] {
  const ids = new Map<AsciiNode, string>()
  const id = (node: AsciiNode): string => {
    let known = ids.get(node)
    if (known === undefined) ids.set(node, known = String(ids.size))
    return known
  }
  const pairs: { source: string; target: string; link: number }[] = []
  links.forEach((link, index) => {
    if (link.from === link.to) return
    for (const source of link.fromSubgraph?.nodes ?? [link.from]) for (const target of link.toSubgraph?.nodes ?? [link.to]) {
      pairs.push({ source: id(source), target: id(target), link: index })
    }
  })
  const dropped = new Set<number>()
  for (;;) {
    const read = pairs.filter(pair => !dropped.has(pair.link)), flags = forwardLinkFlags(read)
    const back = new Set(read.flatMap((pair, at) => flags[at] ? [] : [pair.link]))
    const first = [...back].sort((a, b) => a - b).find(index => links[index]!.fromSubgraph || links[index]!.toSubgraph)
    if (first === undefined) return links.filter((link, index) => link.from !== link.to && !back.has(index) && !dropped.has(index))
    dropped.add(first)
  }
}

/**
 * The nodes each node is placed after because of the subgraphs holding
 * them. The SVG layout lays a subgraph out as one unit among its siblings:
 * the subgraphs and nodes directly in the same parent (or all top level).
 * When a forward link joins two siblings and one of them is a subgraph,
 * every member of the target is placed after every member of the source:
 * a linked sibling subgraph follows the whole of the one it is linked from
 * (mermaid#8066's Orgs after all of Branches, its unlinked members on one
 * level), a subgraph a node links into follows that node (its members no
 * link enters share the entered member's level), and a node a subgraph
 * links to follows all of it. Two siblings linked both ways keep their
 * members' own levels, and a pairing that would make a node wait, through
 * the links placement waits on and the pairings before it, for a node that
 * waits for it is skipped, so placement never stalls on a cycle.
 */
function siblingSubgraphPredecessors(
  graph: AsciiGraph,
  links: readonly PlacementLink[],
  waits: readonly PlacementLink[],
): { predecessors: Map<AsciiNode, AsciiNode[]>; nodeSources: Map<AsciiNode, Set<AsciiNode>> } {
  const chain = (node: AsciiNode): AsciiSubgraph[] => {
    const out: AsciiSubgraph[] = []
    for (let group = getNodeSubgraph(graph, node); group; group = group.parent) out.unshift(group)
    return out
  }
  type Sibling = AsciiSubgraph | AsciiNode
  const membersOf = (sibling: Sibling): readonly AsciiNode[] => 'nodes' in sibling ? sibling.nodes : [sibling]
  const pairs = new Map<Sibling, Set<Sibling>>(), ordered: Array<[Sibling, Sibling]> = []
  for (const link of links) {
    const from = chain(link.from), to = chain(link.to)
    let depth = 0
    while (depth < from.length && depth < to.length && from[depth] === to[depth]) depth++
    const source = from[depth], target = to[depth]
    if (!source && !target) continue
    const sourceSibling = source ?? link.from, targetSibling = target ?? link.to
    const targets = pairs.get(sourceSibling) ?? new Set()
    if (!targets.has(targetSibling)) ordered.push([sourceSibling, targetSibling])
    pairs.set(sourceSibling, targets.add(targetSibling))
  }
  const after = new Map<AsciiNode, Set<AsciiNode>>()
  const wait = (from: AsciiNode, to: AsciiNode) => { if (from !== to) after.set(from, (after.get(from) ?? new Set()).add(to)) }
  for (const link of waits) wait(link.from, link.to)
  const reachable = (from: readonly AsciiNode[]): Set<AsciiNode> => {
    const seen = new Set<AsciiNode>(), stack = [...from]
    while (stack.length) {
      const node = stack.pop()!
      if (seen.has(node)) continue
      seen.add(node)
      stack.push(...after.get(node) ?? [])
    }
    return seen
  }
  const out = new Map<AsciiNode, AsciiNode[]>(), nodeSources = new Map<AsciiNode, Set<AsciiNode>>()
  for (const [source, target] of ordered) {
    if (pairs.get(target)?.has(source)) continue
    const sources = membersOf(source), targets = membersOf(target)
    const reached = reachable(targets)
    if (sources.some(node => reached.has(node))) continue
    for (const node of targets) {
      for (const predecessor of sources) wait(predecessor, node)
      out.set(node, [...out.get(node) ?? [], ...sources])
      if (!('nodes' in source)) nodeSources.set(node, (nodeSources.get(node) ?? new Set()).add(source))
    }
  }
  return { predecessors: out, nodeSources }
}

/** Get all links originating from a node. */
function getEdgesFromNode(links: readonly PlacementLink[], node: AsciiNode): PlacementLink[] {
  return links.filter(e => e.from.name === node.name)
}

/** Get all direct children of a node (targets of outgoing links). */
function getChildren(links: readonly PlacementLink[], node: AsciiNode): AsciiNode[] {
  return getEdgesFromNode(links, node).map(e => e.to)
}
