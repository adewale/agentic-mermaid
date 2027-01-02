// ============================================================================
// ASCII renderer — drawing operations
//
// Ported from AlexanderGrooff/mermaid-ascii cmd/draw.go + cmd/arrow.go.
// Contains all visual rendering: boxes, lines, arrows, corners,
// subgraphs, labels, and the top-level draw orchestrator.
// ============================================================================

import { rectangleFromEdges } from '../shared/rectangle.ts'
import type {
  Canvas, DrawingCoord, GridCoord, Direction,
  AsciiGraph, AsciiNode, AsciiEdge, AsciiSubgraph, AsciiEdgeStyle, EdgeBundle, EdgeMarker,
} from './types.ts'
import {
  Up, Down, Left, Right, UpperLeft, UpperRight, LowerLeft, LowerRight, Middle,
  drawingCoordEquals,
} from './types.ts'
import { mkCanvas, copyCanvas, getCanvasSize, drawText } from './canvas.ts'
import type { CharRole } from './types.ts'
import { determineDirection, dirEquals } from './edge-routing.ts'
import { gridToDrawingCoord, lineToDrawing } from './grid-coordinates.ts'
import { splitLines } from './multiline-utils.ts'
import { visualWidth } from './width.ts'
import { terminalBandInsets, terminalNodeBandInsets, terminalShapeCue, type TerminalBand } from './shapes/corners.ts'
import { getShapeAttachmentPoint } from './shapes/index.ts'
import { safeCssColor } from '../shared/css-color.ts'
import { paintContainerTitle } from './container-title.ts'
import { measuredText, terminalCellConnections, terminalOwnedStrokeMask, terminalEdgeLineStyle, terminalEdgeMarker, type MeasuredTerminalText, type TerminalPaint, type TerminalCell, type TerminalLineStyle, type TerminalMarker, type TerminalOwner, type TerminalPort, type TerminalSide } from './terminal-document.ts'
import type { PathOccupancy } from './occupancy.ts'
import { getPath, mergePath } from './pathfinder.ts'
import { allocateFacePort } from './terminal-geometry.ts'
import { graphEdgeEscape, allocatedGraphPort, graphEndpointOf, leftLoopReach, type GraphEndpoint } from './graph-capacity.ts'
import { paintSeat } from './seats.ts'

/** Protect admitted headers and cards before routing in terminal cells. The
 * grid router cannot see text measured inside a container's header band. */
function protectedGraphCells(document: Canvas): PathOccupancy {
  const protectedCell = (cell: TerminalCell | undefined) => !!cell && (cell.kind !== 'stroke' || cell.owners.some(owner => owner.kind === 'node'))
  const textBlocks = new Set<NonNullable<TerminalCell['textBlock']>>()
  let maxX = 0, maxY = 0
  document.forEachCell((x, y, cell) => {
    if (protectedCell(cell)) { maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
    if (cell.kind === 'text' && cell.textBlock) textBlocks.add(cell.textBlock)
  })
  const textRows = new Map<number, Array<{ left: number; right: number }>>()
  for (const box of textBlocks) for (let y = box.y; y < box.y + box.height; y++) {
    const spans = textRows.get(y) ?? []; spans.push({ left: box.x, right: box.x + box.width }); textRows.set(y, spans)
  }
  // All routes are planned before any route ink is overlaid, so the admitted
  // document is already the stable occupancy store; do not duplicate its cells.
  const hasCell = (x: number, y: number): boolean =>
    protectedCell(document.cell(x, y)) || !!textRows.get(y)?.some(span => x >= span.left && x < span.right)
  return {
    extent: { maxX, maxY },
    hasCell,
    has(key) {
      const comma = key.indexOf(',')
      return hasCell(Number(key.slice(0, comma)), Number(key.slice(comma + 1)))
    },
  }
}

/** The cells drawLine paints for a projected polyline, as orthogonal
 * vertices. A projection can leave a diagonal step (a guide point or port
 * beside its grid row); drawLine paints it horizontal first, so that elbow
 * becomes a vertex. Where the elbow's vertical leg doubles back along the
 * next segment, the stub is dropped and the elbow is the turn. Corners are
 * read from these vertices, so every painted bend carries both of its
 * directions and no corner names a direction its ink does not take. */
function orthogonalPolyline(poly: DrawingCoord[]): DrawingCoord[] {
  const result: DrawingCoord[] = []
  for (let index = 0; index < poly.length; index++) {
    const point = poly[index]!, last = result.at(-1)
    if (!last || last.x === point.x || last.y === point.y) { result.push(point); continue }
    const elbow = { x: point.x, y: last.y }, next = poly[index + 1]
    result.push(elbow)
    // The vertical leg ends at an interior point the next vertical segment
    // leaves in the opposite direction: drop the stub.
    const doublesBack = next !== undefined && next.x === point.x && Math.sign(point.y - elbow.y) === -Math.sign(next.y - point.y)
    if (!doublesBack) result.push(point)
  }
  return result
}

/** Keep every declared endpoint and its incident direction. Only a segment
 * whose interior crosses protected text needs a terminal-cell detour. */
function feasiblePolyline(projected: DrawingCoord[], protectedCells?: PathOccupancy): DrawingCoord[] {
  if (!protectedCells) return projected
  const poly = orthogonalPolyline(projected)
  const blocked = (x: number, y: number): boolean => protectedCells.hasCell ? protectedCells.hasCell(x, y) : protectedCells.has(`${x},${y}`)
  const result: DrawingCoord[] = [poly[0]!]
  for (let index = 1; index < poly.length; index++) {
    const start = poly[index - 1]!, end = poly[index]!
    const dx = Math.sign(end.x - start.x), dy = Math.sign(end.y - start.y)
    const distance = Math.abs(end.x - start.x) + Math.abs(end.y - start.y)
    let obstructed = false
    for (let step = 1; step < distance; step++) if (blocked(start.x + dx * step, start.y + dy * step)) { obstructed = true; break }
    if (!obstructed || distance < 4) { result.push(end); continue }
    const exit = { x: start.x + dx, y: start.y + dy }
    // Keep a straight cell before a terminal marker: a marker cannot also
    // encode a right-angle bend immediately beside its endpoint.
    const entry = { x: end.x - dx * 2, y: end.y - dy * 2 }
    const incidentCells = new Set([`${start.x},${start.y}`, `${end.x},${end.y}`, `${end.x - dx},${end.y - dy}`])
    const obstacles: PathOccupancy = { extent: protectedCells.extent, has: key => incidentCells.has(key) || protectedCells.has(key) }
    const path = !protectedCells.has(`${exit.x},${exit.y}`) && !protectedCells.has(`${entry.x},${entry.y}`)
      ? getPath(obstacles, exit, entry, determineDirection(start, end)) : null
    if (path) result.push(...mergePath(path), end)
    else result.push(end)
  }
  return dedupeCollinear(result)
}

// ============================================================================
// Node drawing — renders a node using shape-aware rendering
// ============================================================================

/**
 * Draw a node using its shape type.
 * Returns a standalone canvas containing the rendered shape.
 *
 * For basic shapes (rectangle, rounded), uses grid-determined dimensions
 * to ensure consistent sizing across nodes in the same column.
 * For special shapes (diamond, circle, state pseudo-states, etc.),
 * uses shape-specific dimension calculation but centers the content
 * within the grid cell dimensions to ensure proper vertical alignment.
 */
export function drawNode(node: AsciiNode, graph: AsciiGraph): Canvas {
  // All shapes use grid-determined dimensions to fill their allocated space.
  // This ensures consistent sizing across nodes and eliminates gaps between
  // nodes and subgraph borders. All shapes are rectangles with distinctive
  // corner characters (defined in corners.ts) to indicate shape type.
  return drawBoxWithGridDimensions(node, graph)
}

/** The logical faces (`l`, `r`, `t`, `b`) a node's border strokes: its cue's
 * sides, or a rectangle's `borders`. Border strokes reflect in a flipped (BT)
 * graph, so an authored top border is stroked on the logical bottom face and
 * lands back on top. */
function drawnSides(node: AsciiNode, graph: AsciiGraph): string {
  const sides = terminalShapeCue(node.shape, node.semanticShape).sides ?? (node.shape === 'rectangle' ? node.borders ?? 'lrtb' : 'lrtb')
  return graph.config.flippedVertically ? sides.replace(/[tb]/g, side => side === 't' ? 'b' : 't') : sides
}

/**
 * Draw a box shape using grid-determined dimensions.
 * This ensures consistent sizing when multiple nodes share a column,
 * and eliminates gaps between nodes and subgraph borders by filling
 * the entire allocated grid space.
 *
 * All shapes are rendered as rectangles with distinctive corner characters
 * (defined in corners.ts) to indicate shape type, with the open sides,
 * doubled side and interior bands its cue (terminalShapeCue) declares.
 * This is the only painter of flowchart and state node cues.
 */
function drawBoxWithGridDimensions(node: AsciiNode, graph: AsciiGraph): Canvas {
  const gc = node.gridCoord!
  const useAscii = graph.config.useAscii

  // Width spans 2 columns (border + content) - matching original behavior
  let w = 0
  for (let i = 0; i < 2; i++) {
    w += graph.columnWidth.get(gc.x + i) ?? 0
  }
  // Height spans 2 rows (border + content)
  let h = 0
  for (let i = 0; i < 2; i++) {
    h += graph.rowHeight.get(gc.y + i) ?? 0
  }

  const from: DrawingCoord = { x: 0, y: 0 }
  const to: DrawingCoord = { x: w, y: h }
  const box = mkCanvas(Math.max(from.x, to.x), Math.max(from.y, to.y))

  return box.scope(nodeBoxOwner(node, graph), () => {
  const cue = terminalShapeCue(node.shape, node.semanticShape)
  // Interior bands, inside the border: a database's rims are strokes (they
  // match top and bottom); rules and waves are marks (see TerminalShapeCue).
  const inset = terminalBandInsets(cue)
  // The label centres between the rows the bands keep at both ends.
  const labelInset = terminalNodeBandInsets(cue)
  const lines = splitLines(node.displayLabel)
  const top = from.y + 1 + labelInset.top, bottom = to.y - 1 - labelInset.bottom, left = from.x + 1 + inset.left, right = to.x - 1
  const startY = Math.floor((top + bottom) / 2) - Math.floor((lines.length - 1) / 2)
  // Of the blank interior, only the label's rows are drawn here, for the
  // label's text block to take in; paintNodeBox fills the rest on the
  // canvas, beneath this box, so a box's blank cells are not held twice.
  const labelTop = Math.max(1, startY), labelBottom = Math.min(h, startY + lines.length)
  box.fill(1, labelTop, Math.max(0, w - 1), Math.max(0, labelBottom - labelTop))
  const corners = useAscii ? cue.corners.ascii : cue.corners.unicode

  // State-end uses double border to differentiate from state-start
  const isDoubleBox = node.shape === 'state-end'
  const border = { ascii: useAscii, role: 'border' as const, style: isDoubleBox ? 'double' as const : 'solid' as const }
  const sides = drawnSides(node, graph)
  for (let x = from.x + 1; x < to.x; x++) {
    if (sides.includes('t')) box.stroke(x, from.y, 10, border)
    if (sides.includes('b')) box.stroke(x, to.y, 10, border)
  }
  // A stack's sheet behind shows as a doubled right side.
  for (let y = from.y + 1; y < to.y; y++) {
    if (sides.includes('l')) box.stroke(from.x, y, 5, border)
    if (sides.includes('r')) box.stroke(to.x, y, 5, cue.stacked ? { ...border, style: 'double' } : border)
  }
  const rounded = !useAscii && cue.strokedCorners === 'rounded'
  const effectiveCorners = isDoubleBox
    ? useAscii ? { tl: '#', tr: '#', bl: '#', br: '#' } : { tl: '╔', tr: '╗', bl: '╚', br: '╝' }
    : corners
  for (const [x, y, mask, glyph] of [
    [from.x, from.y, (sides.includes('t') ? 2 : 0) | (sides.includes('l') ? 4 : 0), effectiveCorners.tl],
    [to.x, from.y, (sides.includes('t') ? 8 : 0) | (sides.includes('r') ? 4 : 0), effectiveCorners.tr],
    [from.x, to.y, (sides.includes('b') ? 2 : 0) | (sides.includes('l') ? 1 : 0), effectiveCorners.bl],
    [to.x, to.y, (sides.includes('b') ? 8 : 0) | (sides.includes('r') ? 1 : 0), effectiveCorners.br],
  ] as const) {
    if (mask === 0) continue
    if (cue.strokedCorners === 'square' || rounded || (isDoubleBox && !useAscii)) box.stroke(x, y, mask, { ...border, rounded })
    else box.put(x, y, glyph, { role: 'border', kind: 'marker' })
  }
  const bandRow = (y: number, band: TerminalBand) => {
    for (let x = from.x + 1; x < to.x; x++) {
      if (band === 'rim') box.stroke(x, y, 10, border)
      else box.put(x, y, band === 'wave' ? '~' : x === from.x + inset.left ? (useAscii ? '+' : '┌') : useAscii ? '-' : '─', { role: 'border', kind: 'marker' })
    }
  }
  if (cue.bands?.top) bandRow(from.y + 1, cue.bands.top)
  if (cue.bands?.bottom) bandRow(to.y - 1, cue.bands.bottom)
  if (cue.bands?.left) for (let y = from.y + 1 + inset.top; y < to.y - inset.bottom; y++) box.put(from.x + 1, y, useAscii ? '|' : '│', { role: 'border', kind: 'marker' })

  // Center the multi-line display label in the box inside its bands
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const textX = Math.floor((left + right) / 2) - Math.ceil(visualWidth(line) / 2) + 1
    drawText(box, { x: textX, y: startY + i }, line, true)
  }

  const textColor = safeCssColor(node.styleClass.styles.color)
  const strokeColor = safeCssColor(node.styleClass.styles.stroke)
  if (textColor || strokeColor) box.forEachCell((_x, _y, cell) => {
    const color = cell.kind === 'text' ? textColor : strokeColor
    if (color) cell.color = color
  })

  return box
  })
}

/** The owner a node's box is drawn under. */
function nodeBoxOwner(node: AsciiNode, graph: AsciiGraph): TerminalOwner {
  const parent = graph.subgraphs.filter(group => group.nodes.includes(node)).at(-1)
  return { id: node.name, kind: 'node', ...(parent ? { parent: { id: parent.id, kind: graph.containerKind ?? 'subgraph' } } : {}) }
}

/** Paint a node's box onto `document` at `at`: its blank interior, then the
 * border and label `drawing` holds (drawNode), which leaves the interior to
 * this. Every adapter paints node boxes through here, so a box owns its
 * whole interior. `attribution` re-owns the drawing and its interior. */
export function paintNodeBox(document: Canvas, node: AsciiNode, graph: AsciiGraph, drawing: Canvas, at: { x: number; y: number }, attribution?: { owner: TerminalOwner; paint: Omit<TerminalPaint, 'owner'> }): void {
  const strokeColor = safeCssColor(node.styleClass.styles.stroke)
  document.fill(at.x + 1, at.y + 1, Math.max(0, drawing.width - 2), Math.max(0, drawing.height - 2), { ...attribution?.paint, owner: attribution?.owner ?? nodeBoxOwner(node, graph), ...(strokeColor ? { color: strokeColor } : {}) })
  document.overlay(attribution ? drawing.attribute(attribution.owner, attribution.paint) : drawing, at.x, at.y)
}

/**
 * Draw a node box with centered label text.
 * Returns a standalone canvas containing just the box.
 * Box size is determined by the grid column/row sizes for the node's position.
 */
export function drawBox(node: AsciiNode, graph: AsciiGraph): Canvas {
  return drawNode(node, graph)
}

// ============================================================================
// Multi-section box drawing — for class and ER diagram nodes
// ============================================================================

/**
 * Draw a multi-section box with horizontal dividers between sections.
 * Used by class diagrams (header | attributes | methods) and ER diagrams (header | attributes).
 * Each section is an array of text lines to render left-aligned with padding.
 *
 * @param sections - Array of sections, each section is an array of text lines
 * @param useAscii - true for ASCII chars, false for Unicode box-drawing
 * @param padding - horizontal padding inside the box (default 1)
 * @returns A standalone Canvas containing the multi-section box
 */
export function drawMultiBox(
  sections: string[][],
  useAscii: boolean,
  padding: number = 1,
  minSize: { width?: number; height?: number } = {},
): Canvas {
  // Compute width: widest line across all sections + 2*padding + 2 border chars
  let maxTextWidth = 0
  for (const section of sections) {
    for (const line of section) {
      maxTextWidth = Math.max(maxTextWidth, visualWidth(line))
    }
  }
  const innerWidth = maxTextWidth + 2 * padding
  const boxWidth = Math.max(innerWidth + 2, minSize.width ?? 0)

  // Compute height: sum of all section line counts + dividers + 2 border rows
  let totalLines = 0
  for (const section of sections) {
    totalLines += Math.max(section.length, 1) // at least 1 row per section
  }
  const numDividers = sections.length - 1
  const boxHeight = Math.max(totalLines + numDividers + 2, minSize.height ?? 0)

  const canvas = mkCanvas(boxWidth - 1, boxHeight - 1)
  const border = { ascii: useAscii, role: 'border' as const }
  canvas.stroke(0, 0, 6, border)
  canvas.stroke(boxWidth - 1, 0, 12, border)
  canvas.stroke(0, boxHeight - 1, 3, border)
  canvas.stroke(boxWidth - 1, boxHeight - 1, 9, border)
  for (let x = 1; x < boxWidth - 1; x++) {
    canvas.stroke(x, 0, 10, border)
    canvas.stroke(x, boxHeight - 1, 10, border)
  }
  for (let y = 1; y < boxHeight - 1; y++) {
    canvas.stroke(0, y, 5, border)
    canvas.stroke(boxWidth - 1, y, 5, border)
  }

  // Render sections with dividers
  const dividers = multiBoxDividerRows(sections)
  sections.forEach((section, index) => {
    const first = index === 0 ? 1 : dividers[index - 1]! + 1
    ;(section.length > 0 ? section : ['']).forEach((line, row) => drawText(canvas, { x: 1 + padding, y: first + row }, line, true))
  })
  for (const row of dividers) {
    canvas.stroke(0, row, 7, border)
    for (let x = 1; x < boxWidth - 1; x++) canvas.stroke(x, row, 10, border)
    canvas.stroke(boxWidth - 1, row, 13, border)
  }

  return canvas
}

/** Rows, from the card's top border, of the dividers drawMultiBox draws
 * between its sections (each section takes at least one row). */
export function multiBoxDividerRows(sections: readonly (readonly string[])[]): number[] {
  const rows: number[] = []
  let row = 1
  for (const section of sections.slice(0, -1)) { row += Math.max(section.length, 1); rows.push(row); row++ }
  return rows
}

// ============================================================================
// Line drawing — 8-directional lines on the canvas
// ============================================================================

/** A graph edge's line style: Mermaid's dotted link is the one broken
 * relationship line every family draws alike (TerminalLineStyle `dashed`). */
/**
 * Draw a line between two drawing coordinates using orthogonal Manhattan routing.
 * Returns the list of coordinates that were drawn on.
 * offsetFrom/offsetTo control how many cells to skip at the start/end.
 *
 * All lines use 90° bends only - no diagonal lines are produced.
 * For diagonal directions, uses horizontal-first routing (draws horizontal
 * segment, then vertical segment).
 */
export function drawLine(
  canvas: Canvas,
  from: DrawingCoord,
  to: DrawingCoord,
  offsetFrom: number,
  offsetTo: number,
  useAscii: boolean,
  style: AsciiEdgeStyle = 'solid',
): DrawingCoord[] {
  const dir = determineDirection(from, to)
  const drawnCoords: DrawingCoord[] = []

  const paint = { ascii: useAscii, style: terminalEdgeLineStyle(style) }

  // Pure vertical directions
  if (dirEquals(dir, Up)) {
    for (let y = from.y - offsetFrom; y >= to.y - offsetTo; y--) {
      drawnCoords.push({ x: from.x, y })
      canvas.stroke(from.x, y, 5, paint)
    }
  } else if (dirEquals(dir, Down)) {
    for (let y = from.y + offsetFrom; y <= to.y + offsetTo; y++) {
      drawnCoords.push({ x: from.x, y })
      canvas.stroke(from.x, y, 5, paint)
    }
  }
  // Pure horizontal directions
  else if (dirEquals(dir, Left)) {
    for (let x = from.x - offsetFrom; x >= to.x - offsetTo; x--) {
      drawnCoords.push({ x, y: from.y })
      canvas.stroke(x, from.y, 10, paint)
    }
  } else if (dirEquals(dir, Right)) {
    for (let x = from.x + offsetFrom; x <= to.x + offsetTo; x++) {
      drawnCoords.push({ x, y: from.y })
      canvas.stroke(x, from.y, 10, paint)
    }
  }
  // Diagonal directions: use Manhattan routing (horizontal-first, then vertical)
  // UpperLeft: go left first, then up
  else if (dirEquals(dir, UpperLeft)) {
    // Horizontal segment: from.x -> to.x (going left)
    for (let x = from.x - offsetFrom; x >= to.x; x--) {
      drawnCoords.push({ x, y: from.y })
      canvas.stroke(x, from.y, 10, paint)
    }
    // Vertical segment: from.y -> to.y (going up)
    for (let y = from.y - 1; y >= to.y - offsetTo; y--) {
      drawnCoords.push({ x: to.x, y })
      canvas.stroke(to.x, y, 5, paint)
    }
  }
  // UpperRight: go right first, then up
  else if (dirEquals(dir, UpperRight)) {
    // Horizontal segment: from.x -> to.x (going right)
    for (let x = from.x + offsetFrom; x <= to.x; x++) {
      drawnCoords.push({ x, y: from.y })
      canvas.stroke(x, from.y, 10, paint)
    }
    // Vertical segment: from.y -> to.y (going up)
    for (let y = from.y - 1; y >= to.y - offsetTo; y--) {
      drawnCoords.push({ x: to.x, y })
      canvas.stroke(to.x, y, 5, paint)
    }
  }
  // LowerLeft: go left first, then down
  else if (dirEquals(dir, LowerLeft)) {
    // Horizontal segment: from.x -> to.x (going left)
    for (let x = from.x - offsetFrom; x >= to.x; x--) {
      drawnCoords.push({ x, y: from.y })
      canvas.stroke(x, from.y, 10, paint)
    }
    // Vertical segment: from.y -> to.y (going down)
    for (let y = from.y + 1; y <= to.y + offsetTo; y++) {
      drawnCoords.push({ x: to.x, y })
      canvas.stroke(to.x, y, 5, paint)
    }
  }
  // LowerRight: go right first, then down
  // Special case: if x difference is small (1), draw straight vertical at from.x
  // This keeps edges visually aligned with the source node
  else if (dirEquals(dir, LowerRight)) {
    const dx = to.x - from.x
    if (dx <= 1) {
      // Draw vertical line at from.x (source's x-coordinate)
      for (let y = from.y + offsetFrom; y <= to.y + offsetTo; y++) {
        drawnCoords.push({ x: from.x, y })
        canvas.stroke(from.x, y, 5, paint)
      }
    } else {
      // Horizontal segment: from.x -> to.x (going right)
      for (let x = from.x + offsetFrom; x <= to.x; x++) {
        drawnCoords.push({ x, y: from.y })
        canvas.stroke(x, from.y, 10, paint)
      }
      // Vertical segment: from.y -> to.y (going down)
      for (let y = from.y + 1; y <= to.y + offsetTo; y++) {
        drawnCoords.push({ x: to.x, y })
        canvas.stroke(to.x, y, 5, paint)
      }
    }
  }

  return drawnCoords
}

// ============================================================================
// Arrow drawing — path, corners, arrowheads, box-start junctions, labels
// ============================================================================

/**
 * Draw a complete arrow (edge) between two nodes.
 * Returns 6 separate canvases for layered compositing:
 * [path, boxStart, arrowHeadEnd, arrowHeadStart, corners, label]
 *
 * Supports bidirectional arrows via edge.hasArrowStart and edge.hasArrowEnd.
 */
function reciprocalLaneOffset(
  graph: AsciiGraph,
  edge: AsciiEdge,
  startPoint: DrawingCoord,
  endPoint: DrawingCoord,
): DrawingCoord {
  const none = { x: 0, y: 0 }
  if ((edge.routeClass !== 'feedback' && edge.routeClass !== 'container') || edge.bundle || edge.path.length !== 2) return none
  const horizontal = startPoint.y === endPoint.y && (dirEquals(edge.startDir, Left) || dirEquals(edge.startDir, Right)) && (dirEquals(edge.endDir, Left) || dirEquals(edge.endDir, Right))
  const vertical = startPoint.x === endPoint.x && (dirEquals(edge.startDir, Up) || dirEquals(edge.startDir, Down)) && (dirEquals(edge.endDir, Up) || dirEquals(edge.endDir, Down))
  if (!horizontal && !vertical) return none
  const opposite = graph.edges.find(other => other !== edge && other.from === edge.to && other.to === edge.from)
  if (!opposite) return none
  if (edge.routeClass === 'container' && graph.edges.indexOf(edge) < graph.edges.indexOf(opposite)) return none
  const inside = (node: AsciiNode, group: AsciiSubgraph | undefined, point: DrawingCoord, offset: number) => {
    if (group) return horizontal
      ? point.y + offset > group.minY + splitLines(group.name).length && point.y + offset < group.maxY
      : point.x + offset > group.minX && point.x + offset < group.maxX
    if (!node.drawing || !node.drawingCoord) return false
    const [width, height] = getCanvasSize(node.drawing)
    return horizontal
      ? point.y + offset > node.drawingCoord.y && point.y + offset < node.drawingCoord.y + height
      : point.x + offset > node.drawingCoord.x && point.x + offset < node.drawingCoord.x + width
  }
  for (const offset of [1, -1]) if (inside(edge.from, edge.fromSubgraph, startPoint, offset) && inside(edge.to, edge.toSubgraph, endPoint, offset)) return horizontal ? { x: 0, y: offset } : { x: offset, y: 0 }
  return none
}

export function drawArrow(
  graph: AsciiGraph,
  edge: AsciiEdge,
  protectedCells?: PathOccupancy,
): [Canvas, Canvas, Canvas, Canvas, Canvas] {
  // Invisible links (~~~) shape the layout but draw no glyphs.
  if (edge.style === 'invisible') {
    const empty = copyCanvas(graph.canvas)
    return [empty, empty, empty, empty, empty]
  }

  if (edge.cellRoute) {
    const poly = edge.cellRoute.points
    if (poly.length < 2) return Array.from({ length: 5 }, () => copyCanvas(graph.canvas)) as [Canvas, Canvas, Canvas, Canvas, Canvas]
    recordGraphPorts(graph, edge, poly[0]!, poly.at(-1)!)
    const [path, lines, directions] = drawDrawingPath(graph, poly, edge.style)
    const start = drawFaceJunction(graph, edge.startDir, poly[0]!, edge.attachFromSubgraph || edge.fromSubgraph ? undefined : edge.from, edge.style, markedOutside(graph, edge, 'start'))
    const targetGroup = edge.attachToSubgraph || edge.toSubgraph
    if (targetGroup || (edge.to.shape !== 'state-start' && edge.to.shape !== 'state-end')) drawFaceJunction(graph, edge.endDir, poly.at(-1)!, targetGroup ? undefined : edge.to, edge.style, markedOutside(graph, edge, 'end'), start)
    const endMarker = edge.hasArrowEnd ? drawEndpointMarker(graph, targetGroup ? lines.at(-1)! : endMarkerLine(graph, edge, lines.at(-1)!, poly.at(-1)!), directions.at(-1)!, edge.endMarker) : copyCanvas(graph.canvas)
    const startMarker = edge.hasArrowStart ? drawEndpointMarker(graph, [markerCell(poly[0]!, edge.startDir, edgeMarkerOffset(graph, edge, 'start'))], reverseDirection(directions[0]!), edge.startMarker) : copyCanvas(graph.canvas)
    return [path, start, endMarker, startMarker, drawDrawingCorners(graph, poly)]
  }
  if (!edge.path.length) {
    const empty = copyCanvas(graph.canvas)
    return [empty, empty, empty, empty, empty]
  }

  // BUILD-14: edges whose endpoint is a subgraph container attach to the
  // container border, not the inner anchor node we routed through.
  if (edge.attachToSubgraph || edge.attachFromSubgraph || edge.toSubgraph || edge.fromSubgraph) {
    return drawContainerEdge(graph, edge, protectedCells)
  }

  const baseStartPoint = getNodeAttachmentPoint(graph, edge.from, edge.startDir, edge.startPort)
  const baseEndPoint = getNodeAttachmentPoint(graph, edge.to, edge.endDir, edge.endPort)
  // A reciprocal two-cycle needs two disjoint terminal rows. Merge precedence
  // cannot preserve two labels and two markers that occupy the same cells.
  const laneOffset = reciprocalLaneOffset(graph, edge, baseStartPoint, baseEndPoint)
  const startPoint = { x: baseStartPoint.x + laneOffset.x, y: baseStartPoint.y + laneOffset.y }
  // Logical grid coordinates are not physical ports after an RL projection:
  // unequal card widths can otherwise leave the head on a card or beyond it.
  const endPoint = { x: baseEndPoint.x + laneOffset.x, y: baseEndPoint.y + laneOffset.y }
  let projectedPath = edge.path.map((point, index) => index === 0 ? startPoint : index === edge.path.length - 1 ? endPoint : gridToDrawingCoord(graph, point))
  const guideStart = !!edge.startPort || !dirEquals(determineDirection(startPoint, projectedPath[1]!), edge.startDir)
  const guideEnd = !!edge.endPort || !dirEquals(determineDirection(projectedPath.at(-2)!, endPoint), reverseDirection(edge.endDir))
  if (guideStart || guideEnd) {
    const guide = (point: DrawingCoord, direction: Direction) => ({ x: point.x + (direction.x - 1) * 2, y: point.y + (direction.y - 1) * 2 })
    projectedPath = [startPoint, ...(guideStart ? [guide(startPoint, edge.startDir)] : []), ...projectedPath.slice(1, -1), ...(guideEnd ? [guide(endPoint, edge.endDir)] : []), endPoint]
  }
  const feasiblePath = feasiblePolyline(projectedPath, protectedCells)
  const rerouted = guideStart || guideEnd || feasiblePath.length !== projectedPath.length || feasiblePath.some((point, index) => !drawingCoordEquals(point, projectedPath[index]!))
  recordGraphPorts(graph, edge, startPoint, endPoint)
  const [pathCanvas, linesDrawn, lineDirs] = rerouted
    ? drawDrawingPath(graph, feasiblePath, edge.style)
    : drawPath(graph, edge.path, edge.style, startPoint, endPoint)
  const isStatePseudo = edge.from.shape === 'state-start' || edge.from.shape === 'state-end'
  const boxStartCanvas = isStatePseudo
    ? copyCanvas(graph.canvas)
    : drawFaceJunction(graph, edge.startDir, startPoint, edge.from, edge.style, markedOutside(graph, edge, 'start'))
  if (edge.to.shape !== 'state-start' && edge.to.shape !== 'state-end') drawFaceJunction(graph, edge.endDir, endPoint, edge.to, edge.style, markedOutside(graph, edge, 'end'), boxStartCanvas)

  // Draw end marker only if hasArrowEnd is true (default behavior)
  let arrowHeadEndCanvas: Canvas
  if (edge.hasArrowEnd) {
    arrowHeadEndCanvas = drawEndpointMarker(
      graph,
      endMarkerLine(graph, edge, linesDrawn[linesDrawn.length - 1]!, endPoint),
      lineDirs[lineDirs.length - 1]!,
      edge.endMarker,
    )
  } else {
    arrowHeadEndCanvas = copyCanvas(graph.canvas)
  }

  // Allocated ports, not a possibly one-cell first segment, own start attachment.
  const arrowHeadStartCanvas = copyCanvas(graph.canvas)
  if (edge.hasArrowStart) {
    const cell = markerCell(startPoint, edge.startDir, edgeMarkerOffset(graph, edge, 'start'))
    arrowHeadStartCanvas.marker(cell.x, cell.y, terminalEdgeMarker(edge.startMarker, terminalSide(reverseDirection(edge.startDir)) ?? 'T', graph.config.useAscii))
  }

  const cornersCanvas = rerouted ? drawDrawingCorners(graph, feasiblePath) : drawCorners(graph, edge.path)

  return [pathCanvas, boxStartCanvas, arrowHeadEndCanvas, arrowHeadStartCanvas, cornersCanvas]
}

/**
 * BUILD-14: Draw an edge that terminates at (or originates from) a subgraph
 * container. The edge was routed to a representative inner anchor node; here we
 * clip the visible polyline to the container's border rectangle and place the
 * arrowhead on the border, so the edge attaches to the container instead of the
 * phantom box or the inner node.
 *
 * Returns the same five geometry layers as drawArrow.
 */
function drawContainerEdge(
  graph: AsciiGraph,
  edge: AsciiEdge,
  protectedCells?: PathOccupancy,
): [Canvas, Canvas, Canvas, Canvas, Canvas] {
  const empty = copyCanvas(graph.canvas)

  // Build the full drawing-coordinate polyline from the grid path.
  const sourceGroup = edge.attachFromSubgraph ?? edge.fromSubgraph
  const targetGroup = edge.attachToSubgraph ?? edge.toSubgraph
  let poly = edge.path.map((c, index) => index === 0 && !sourceGroup ? getNodeAttachmentPoint(graph, edge.from, edge.startDir, edge.startPort)
    : index === edge.path.length - 1 && !targetGroup ? getNodeAttachmentPoint(graph, edge.to, edge.endDir, edge.endPort) : gridToDrawingCoord(graph, c))
  poly = dedupeCollinear(poly)
  if (poly.length < 2) return [empty, empty, empty, empty, empty]

  // Clip the start at the source container border (if any).
  if (sourceGroup) {
    poly = clipPolylineAtBorder(poly, sourceGroup, 'start')
  }
  // Clip the end at the target container border (if any).
  if (targetGroup) {
    poly = clipPolylineAtBorder(poly, targetGroup, 'end')
  }
  if (poly.length < 2) return [empty, empty, empty, empty, empty]

  const lane = reciprocalLaneOffset(graph, edge, poly[0]!, poly.at(-1)!)
  if (lane.x || lane.y) poly = poly.map(point => ({ x: point.x + lane.x, y: point.y + lane.y }))
  poly = feasiblePolyline(poly, protectedCells)

  // Draw the polyline segments.
  const face = (group: AsciiSubgraph | undefined, point: DrawingCoord, fallback: Direction): Direction => !group ? fallback
    : point.x === group.minX ? Left : point.x === group.maxX ? Right : point.y === group.minY ? Up : Down
  const sourceFace = face(sourceGroup, poly[0]!, edge.startDir)
  recordGraphPorts(graph, edge, poly[0]!, poly.at(-1)!, sourceFace, face(targetGroup, poly.at(-1)!, edge.endDir))
  const pathCanvas = copyCanvas(graph.canvas)
  const useAscii = graph.config.useAscii
  // Mirror standard drawPath: every segment skips its first and last cell so
  // bend cells are owned solely by the corner canvas (avoids junction glyph
  // corruption when two segments meet). The source border is a separate
  // junction layer. The very last cell is either
  // the container-border entry (draw it, offset 0) or one cell before a real
  // target node (offset -1, arrowhead drawn separately).
  const lastSegmentEndsAtRealNode = !targetGroup
  for (let i = 1; i < poly.length; i++) {
    const from = poly[i - 1]!
    const to = poly[i]!
    if (drawingCoordEquals(from, to)) continue
    const isLast = i === poly.length - 1
    const offsetFrom = 1
    let offsetTo: number
    if (isLast) {
      offsetTo = lastSegmentEndsAtRealNode ? -1 : 0
    } else {
      offsetTo = -1
    }
    drawLine(pathCanvas, from, to, offsetFrom, offsetTo, useAscii, edge.style)
  }

  // Corner characters at bends.
  const cornersCanvas = copyCanvas(graph.canvas)
  for (let i = 1; i < poly.length - 1; i++) {
    const prev = poly[i - 1]!
    const coord = poly[i]!
    const next = poly[i + 1]!
    const prevDir = determineDirection(prev, coord)
    const nextDir = determineDirection(coord, next)
    cornersCanvas.stroke(coord.x, coord.y, cornerMask(prevDir, nextDir), { ascii: useAscii })
  }

  // Arrowhead at the END of the edge.
  const arrowHeadEndCanvas = copyCanvas(graph.canvas)
  if (edge.hasArrowEnd && poly.length >= 2) {
    const last = poly[poly.length - 1]!
    const beforeLast = poly[poly.length - 2]!
    const arrowDir = determineDirection(beforeLast, last)
    if (targetGroup) {
      // Terminal is the container border — draw the arrowhead on it.
      arrowHeadEndCanvas.marker(last.x, last.y, terminalEdgeMarker(edge.endMarker, terminalSide(arrowDir) ?? 'B', useAscii))
    } else {
      // Terminal is a real node — draw the arrowhead one cell before its border
      // (matching standard edges, which use offsetTo=-1).
      const tip = edgeMarkerOffset(graph, edge, 'end') === 0 ? last : stepBack(last, arrowDir)
      arrowHeadEndCanvas.marker(tip.x, tip.y, terminalEdgeMarker(edge.endMarker, terminalSide(arrowDir) ?? 'B', useAscii))
    }
  }

  // Marker at the START of the edge (container exit, or reversed real source).
  const arrowHeadStartCanvas = copyCanvas(graph.canvas)
  if (edge.hasArrowStart && poly.length >= 2) {
    const first = markerCell(poly[0]!, sourceFace, edgeMarkerOffset(graph, edge, 'start'))
    const startDir = determineDirection(poly[1]!, poly[0]!)
    arrowHeadStartCanvas.marker(first.x, first.y, terminalEdgeMarker(edge.startMarker, terminalSide(startDir) ?? 'T', useAscii))
  }

  const sourceJunction = edge.from.shape === 'state-start' || edge.from.shape === 'state-end' ? copyCanvas(graph.canvas) : drawFaceJunction(graph, sourceFace, poly[0]!, sourceGroup ? undefined : edge.from, edge.style, markedOutside(graph, edge, 'start'))
  if (targetGroup) drawFaceJunction(graph, face(targetGroup, poly.at(-1)!, edge.endDir), poly.at(-1)!, undefined, edge.style, markedOutside(graph, edge, 'end'), sourceJunction)
  else if (edge.to.shape !== 'state-start' && edge.to.shape !== 'state-end') drawFaceJunction(graph, edge.endDir, poly.at(-1)!, edge.to, edge.style, markedOutside(graph, edge, 'end'), sourceJunction)
  return [pathCanvas, sourceJunction, arrowHeadEndCanvas, arrowHeadStartCanvas, cornersCanvas]
}

/** Move one cell backward against a direction (toward the segment origin). */
function stepBack(p: DrawingCoord, dir: Direction): DrawingCoord {
  if (dirEquals(dir, Up)) return { x: p.x, y: p.y + 1 }
  if (dirEquals(dir, Down)) return { x: p.x, y: p.y - 1 }
  if (dirEquals(dir, Left)) return { x: p.x + 1, y: p.y }
  if (dirEquals(dir, Right)) return { x: p.x - 1, y: p.y }
  return { x: p.x, y: p.y }
}

/** Remove redundant collinear midpoints from a drawing polyline. A route
 * that doubles back along its own run (out to a label's middle, or to the
 * end of an approach's reserved reach, and back) would draw the doubled
 * part as a spur leading nowhere: its turning point goes too, unless that
 * would turn round the route's first run (it leaves its face) or its last
 * (it meets its marker). */
function dedupeCollinear(poly: DrawingCoord[]): DrawingCoord[] {
  const out: DrawingCoord[] = []
  for (const p of poly) {
    const last = out[out.length - 1]
    if (last && drawingCoordEquals(last, p)) continue
    out.push({ x: p.x, y: p.y })
  }
  const result: DrawingCoord[] = []
  const along = (from: DrawingCoord, to: DrawingCoord, fromB: DrawingCoord, toB: DrawingCoord) => (to.x - from.x) * (toB.x - fromB.x) + (to.y - from.y) * (toB.y - fromB.y)
  for (const [index, p] of out.entries()) {
    result.push(p)
    while (result.length >= 3) {
      const a = result.at(-3)!, b = result.at(-2)!, c = result.at(-1)!
      if (!(a.x === b.x && b.x === c.x) && !(a.y === b.y && b.y === c.y)) break
      if (along(a, b, b, c) < 0) {
        if (result.length === 3 && along(a, c, a, b) <= 0) break
        if (index === out.length - 1 && along(a, c, b, c) <= 0) break
      }
      result.splice(-2, 1)
      if (drawingCoordEquals(a, c)) result.pop()
    }
  }
  return result
}

/**
 * Clip a drawing polyline so the chosen end sits exactly on a subgraph's border.
 *
 * - which = 'end': the polyline ends inside the container; truncate it at the
 *   first point where it crosses the border (walking from the start) and snap
 *   the terminal point onto the border line.
 * - which = 'start': the polyline starts inside the container; drop the inside
 *   portion and start at the border crossing (walking from the end backwards).
 */
function clipPolylineAtBorder(
  poly: DrawingCoord[],
  sg: AsciiSubgraph,
  which: 'start' | 'end',
): DrawingCoord[] {
  const inside = (p: DrawingCoord): boolean =>
    p.x > sg.minX && p.x < sg.maxX && p.y > sg.minY && p.y < sg.maxY

  if (which === 'end') {
    // Walk from start; find first segment entering the container.
    for (let i = 1; i < poly.length; i++) {
      const prev = poly[i - 1]!
      const curr = poly[i]!
      if (!inside(prev) && inside(curr)) {
        const border = borderCrossing(prev, curr, sg)
        return [...poly.slice(0, i), border]
      }
      if (inside(prev)) {
        // Already inside at the previous point — clip there.
        const border = borderCrossing(poly[Math.max(0, i - 2)] ?? prev, prev, sg)
        return [...poly.slice(0, i - 1), border]
      }
    }
    // Never detected a crossing (e.g. anchor outside bbox); snap last point to
    // the nearest border edge from the penultimate point.
    const last = poly[poly.length - 1]!
    const prev = poly[poly.length - 2]!
    return [...poly.slice(0, poly.length - 1), borderCrossing(prev, last, sg)]
  }

  // which === 'start': walk from the end backwards.
  for (let i = poly.length - 2; i >= 0; i--) {
    const next = poly[i + 1]!
    const curr = poly[i]!
    if (!inside(next) && inside(curr)) {
      const border = borderCrossing(next, curr, sg)
      return [border, ...poly.slice(i + 1)]
    }
    if (inside(next)) continue
  }
  const first = poly[0]!
  const next = poly[1]!
  return [borderCrossing(next, first, sg), ...poly.slice(1)]
}

/**
 * Given a segment from an outside point to an inside point, return the point on
 * the container border where the orthogonal segment crosses it. Edge paths are
 * orthogonal, so the segment is either horizontal or vertical.
 */
function borderCrossing(
  outside: DrawingCoord,
  insidePt: DrawingCoord,
  sg: AsciiSubgraph,
): DrawingCoord {
  if (outside.y === insidePt.y) {
    // Horizontal segment crosses a vertical border (left or right).
    const x = outside.x < insidePt.x ? sg.minX : sg.maxX
    return { x, y: insidePt.y }
  }
  if (outside.x === insidePt.x) {
    // Vertical segment crosses a horizontal border (top or bottom).
    const y = outside.y < insidePt.y ? sg.minY : sg.maxY
    return { x: insidePt.x, y }
  }
  // Diagonal fallback (shouldn't happen with orthogonal routing): clamp inside
  // point to the nearest border.
  return {
    x: Math.max(sg.minX, Math.min(sg.maxX, insidePt.x)),
    y: Math.max(sg.minY, Math.min(sg.maxY, insidePt.y)),
  }
}

function terminalSide(dir: Direction): TerminalSide | undefined {
  if (dirEquals(dir, Up)) return 'T'
  if (dirEquals(dir, Right)) return 'R'
  if (dirEquals(dir, Down)) return 'B'
  if (dirEquals(dir, Left)) return 'L'
}

function directionMask(dir: Direction): number {
  const side = terminalSide(dir)
  return side === 'T' ? 1 : side === 'R' ? 2 : side === 'B' ? 4 : side === 'L' ? 8 : 0
}

function cornerMask(previous: Direction, next: Direction): number {
  return (directionMask(reverseDirection(previous)) | directionMask(next)) || 15
}

function directedArrow(canvas: Canvas, point: DrawingCoord, dir: Direction, useAscii: boolean, fallback: Direction = Down): void {
  canvas.marker(point.x, point.y, { shape: 'arrow', direction: terminalSide(dir) ?? terminalSide(fallback) ?? 'B', ascii: useAscii })
}

/**
 * Reverse a direction (for bidirectional arrow start heads).
 */
function reverseDirection(dir: Direction): Direction {
  if (dirEquals(dir, Up)) return Down
  if (dirEquals(dir, Down)) return Up
  if (dirEquals(dir, Left)) return Right
  if (dirEquals(dir, Right)) return Left
  if (dirEquals(dir, UpperLeft)) return LowerRight
  if (dirEquals(dir, UpperRight)) return LowerLeft
  if (dirEquals(dir, LowerLeft)) return UpperRight
  if (dirEquals(dir, LowerRight)) return UpperLeft
  return Middle
}

/**
 * Draw the path lines for an edge.
 * Returns the canvas, the coordinates drawn for each segment, and the direction of each segment.
 */
function drawPath(
  graph: AsciiGraph,
  path: GridCoord[],
  style: AsciiEdgeStyle = 'solid',
  startPointOverride?: DrawingCoord,
  endPointOverride?: DrawingCoord,
): [Canvas, DrawingCoord[][], Direction[]] {
  return drawDrawingPath(graph, path.map((point, index) =>
    index === 0 && startPointOverride ? startPointOverride
      : index === path.length - 1 && endPointOverride ? endPointOverride
        : gridToDrawingCoord(graph, point)), style)
}

/** Paint the same orthogonal route that was checked for text feasibility. */
function drawDrawingPath(graph: AsciiGraph, poly: DrawingCoord[], style: AsciiEdgeStyle): [Canvas, DrawingCoord[][], Direction[]] {
  const canvas = copyCanvas(graph.canvas)
  const lines: DrawingCoord[][] = [], directions: Direction[] = []
  for (let index = 1; index < poly.length; index++) {
    const from = poly[index - 1]!, to = poly[index]!
    if (drawingCoordEquals(from, to)) continue
    const line = drawLine(canvas, from, to, 1, -1, graph.config.useAscii, style)
    if (!line.length) line.push(from)
    lines.push(line); directions.push(determineDirection(from, to))
  }
  return [canvas, lines, directions]
}

function drawDrawingCorners(graph: AsciiGraph, poly: DrawingCoord[]): Canvas {
  const canvas = copyCanvas(graph.canvas)
  for (let index = 1; index < poly.length - 1; index++) {
    const point = poly[index]!
    const before = determineDirection(poly[index - 1]!, point), after = determineDirection(point, poly[index + 1]!)
    if (!dirEquals(before, after)) canvas.stroke(point.x, point.y, cornerMask(before, after), { ascii: graph.config.useAscii })
  }
  return canvas
}

/**
 * The junction rule, one for every terminal family that routes an edge to a
 * box. In Unicode, an edge end with no marker that lands on a border its node
 * draws turns that border cell into the junction facing the edge; a marked
 * end keeps its marker markerOffset cells off the face and the border
 * untouched; a face the node does not draw (an open brace side, a text block,
 * an omitted `borders:` side) keeps the route's plain line; ASCII draws no
 * junction and keeps the border glyph. The junction is the union of the
 * border's ports and the edge's, so strokeGlyph decides its form: a double
 * rule stays double (`╟`), a broken (dashed or dotted) border takes the solid
 * tee as every junction and corner of a broken line does (the table has no
 * broken tee), and where a compartment divider already meets the border the
 * union is `┼`, the divider, border and edge all meeting there.
 */
export function paintFaceJunction(canvas: Canvas, x: number, y: number, outward: number, paint: { owner?: TerminalOwner; style?: TerminalLineStyle } = {}): void {
  canvas.stroke(x, y, outward | ((outward & 5) ? 10 : 5), paint)
}

/**
 * paintFaceJunction for families that route to boxes (class-like box routes,
 * Architecture): each listed end is unmarked and its port is the cell just
 * outside the face. A border cell that the node does not draw, or that runs
 * no stroke across the face (a lollipop, a junction dot), is left alone.
 * Call it after the cards are painted.
 */
export function joinUnmarkedEnds(doc: Canvas, ends: readonly { owner: TerminalOwner; port: { x: number; y: number; side: TerminalSide } }[], ascii: boolean): void {
  if (ascii) return
  for (const { owner, port } of ends) {
    const outward = ({ T: 1, R: 2, B: 4, L: 8 } as const)[port.side], across = (outward & 5) ? 10 : 5
    const x = port.x - (port.side === 'R' ? 1 : port.side === 'L' ? -1 : 0), y = port.y - (port.side === 'B' ? 1 : port.side === 'T' ? -1 : 0)
    const cell = doc.cell(x, y)
    if (cell?.kind !== 'stroke' || !cell.stroke || (cell.stroke.mask & across) !== across || !cell.owners.some(element => element.kind !== 'edge')) continue
    paintFaceJunction(doc, x, y, outward, { owner: doc.element(owner), style: cell.stroke.style })
  }
}

/**
 * Where a graph edge end meets its node's face (paintFaceJunction's rule).
 * State pseudo-states, which have their own borders, are skipped by the
 * callers. An undrawn face gets the route's own plain line in both modes.
 */
function drawFaceJunction(
  graph: AsciiGraph,
  faceDir: Direction,
  facePoint: DrawingCoord,
  node?: AsciiNode,
  style: AsciiEdgeStyle = 'solid',
  marked = false,
  canvas: Canvas = copyCanvas(graph.canvas),
): Canvas {
  const outgoing = directionMask(faceDir)
  // An invisible link draws nothing at either kind of face.
  if (!outgoing || style === 'invisible' || marked || (node && drawOpenFaceStart(graph, canvas, faceDir, facePoint, node, style)) || graph.config.useAscii) return canvas
  // A container frame joins only where it draws a border across the face,
  // never over its title.
  const frameCell = node ? undefined : graph.canvas.cell(facePoint.x, facePoint.y), across = (outgoing & 5) ? 10 : 5
  if (!node && (frameCell?.kind !== 'stroke' || !frameCell.stroke || (frameCell.stroke.mask & across) !== across)) return canvas

  // A stack's doubled right side stays double where the edge leaves it.
  const doubled = outgoing === 2 && node !== undefined && terminalShapeCue(node.shape, node.semanticShape).stacked
  paintFaceJunction(canvas, facePoint.x, facePoint.y, outgoing, doubled ? { style: 'double' } : {})

  return canvas
}

/**
 * Cells from an edge's port, the node's face cell, out to the marker at that
 * end. Start and end read the same rule. A face the node strokes keeps the
 * marker one cell outside its border; a face it leaves open (a text block, a
 * brace's bare side, an omitted rectangle border) has no border for the
 * marker to sit against, so the marker takes the face cell and meets the
 * label across the same one padding cell a border would. The route's line
 * still reaches the cell outside the face. Port records, marker painting and
 * the connectivity check all read this rule.
 */
function markerOffset(graph: AsciiGraph, node: AsciiNode, face: Direction): 0 | 1 {
  const side = ({ 1: 't', 2: 'r', 4: 'b', 8: 'l' } as Record<number, string | undefined>)[directionMask(face)]
  return side && !drawnSides(node, graph).includes(side) ? 0 : 1
}

/** markerOffset for one end of an edge. A container frame is always drawn:
 * an allocated route keeps its marker outside the frame like a node's, while
 * a route clipped at the frame paints its marker on the frame itself, at
 * either end (drawContainerEdge). */
function edgeMarkerOffset(graph: AsciiGraph, edge: AsciiEdge, end: 'start' | 'end'): 0 | 1 {
  const group = end === 'start' ? edge.attachFromSubgraph || edge.fromSubgraph : edge.attachToSubgraph || edge.toSubgraph
  if (group) return edge.cellRoute ? 1 : 0
  return end === 'start' ? markerOffset(graph, edge.from, edge.startDir) : markerOffset(graph, edge.to, edge.endDir)
}

/** The cell `offset` steps out from a face port along the face's outward direction. */
function markerCell(port: DrawingCoord, face: Direction, offset: 0 | 1): DrawingCoord {
  return { x: port.x + (face.x - 1) * offset, y: port.y + (face.y - 1) * offset }
}

/** A marker standing outside its face, at either end, leaves the face's border plain. */
function markedOutside(graph: AsciiGraph, edge: AsciiEdge, end: 'start' | 'end'): boolean {
  return (end === 'start' ? edge.hasArrowStart : edge.hasArrowEnd) && edge.style !== 'invisible' && edgeMarkerOffset(graph, edge, end) === 1
}

/** The last drawn line of a route ending at a node, extended onto the face
 * cell when the end marker belongs there (markerOffset). */
function endMarkerLine(graph: AsciiGraph, edge: AsciiEdge, line: DrawingCoord[], end: DrawingCoord): DrawingCoord[] {
  return edgeMarkerOffset(graph, edge, 'end') === 0 ? [...line, end] : line
}

/** Stroke the route's plain line on the source's face cell when that face is undrawn; reports whether it did. */
function drawOpenFaceStart(graph: AsciiGraph, canvas: Canvas, startDir: Direction, startPoint: DrawingCoord, source: AsciiNode, style: AsciiEdgeStyle): boolean {
  const outgoing = directionMask(startDir)
  const face = ({ 1: 't', 2: 'r', 4: 'b', 8: 'l' } as Record<number, string | undefined>)[outgoing]
  if (!face || drawnSides(source, graph).includes(face)) return false
  canvas.stroke(startPoint.x, startPoint.y, (outgoing & 5) ? 5 : 10, { ascii: graph.config.useAscii, style: terminalEdgeLineStyle(style) })
  return true
}

function drawEndpointMarker(
  graph: AsciiGraph,
  lastLine: DrawingCoord[],
  fallbackDir: Direction,
  marker: EdgeMarker | undefined,
): Canvas {
  if (marker === 'circle' || marker === 'cross') {
    const canvas = copyCanvas(graph.canvas)
    if (lastLine.length === 0) return canvas
    const lastPos = lastLine[lastLine.length - 1]!
    canvas.marker(lastPos.x, lastPos.y, terminalEdgeMarker(marker, terminalSide(fallbackDir) ?? 'B', graph.config.useAscii))
    return canvas
  }

  return drawArrowHead(graph, lastLine, fallbackDir)
}

/**
 * Draw the arrowhead at the end of an edge path.
 * Uses triangular Unicode symbols (▲▼◄►) or ASCII symbols (^v<>).
 */
function drawArrowHead(
  graph: AsciiGraph,
  lastLine: DrawingCoord[],
  fallbackDir: Direction,
): Canvas {
  const canvas = copyCanvas(graph.canvas)
  if (lastLine.length === 0) return canvas

  const from = lastLine[0]!
  const lastPos = lastLine[lastLine.length - 1]!
  let dir = determineDirection(from, lastPos)
  if (lastLine.length === 1 || dirEquals(dir, Middle)) dir = fallbackDir

  directedArrow(canvas, lastPos, dir, graph.config.useAscii, fallbackDir)
  return canvas
}

/**
 * Draw corner characters at path bends (where the direction changes).
 * Uses ┌┐└┘ in Unicode mode, + in ASCII mode.
 */
function drawCorners(graph: AsciiGraph, path: GridCoord[]): Canvas {
  return drawDrawingCorners(graph, path.map(point => gridToDrawingCoord(graph, point)))
}

interface GraphLabel {
  owner: TerminalOwner
  rows: Array<{ x: number; y: number; text: MeasuredTerminalText }>
  color?: string
  /** A hidden line's caption: no route ink to sit on or beside, so it keeps
   * the place its layout gave it, or the nearest free one not touching the
   * link's markers. */
  hidden?: true
}

/** Keep measured authored text separate from route ink until placement. */
function planArrowLabel(graph: AsciiGraph, edge: AsciiEdge): GraphLabel | undefined {
  // A hidden link keeps its caption, as the SVG draws it (graphEdgeInk).
  if (!edge.text.length) return undefined
  const hidden = edge.style === 'invisible' || edge.markersOnly ? { hidden: true as const } : {}
  if (edge.cellRoute) {
    const origin = edge.cellRoute.label
    if (!origin) return undefined
    const color = safeCssColor(edge.inlineStyle?.color ?? edge.inlineStyle?.stroke)
    return { owner: terminalEdgeOwner(graph, edge), rows: splitLines(edge.text).map((text, index) => ({ x: origin.x, y: origin.y + index, text: measuredText(text) })), ...(color ? { color } : {}), ...hidden }
  }
  const start = edge.fromSubgraph
    ? getSubgraphAttachmentPoint(graph, edge.fromSubgraph, edge.from, edge.startDir)
    : getNodeAttachmentPoint(graph, edge.from, edge.startDir)
  const end = edge.toSubgraph
    ? getSubgraphAttachmentPoint(graph, edge.toSubgraph, edge.to, edge.endDir)
    : getNodeAttachmentPoint(graph, edge.to, edge.endDir)
  const laneOffset = edge.attachFromSubgraph || edge.attachToSubgraph ? { x: 0, y: 0 } : reciprocalLaneOffset(graph, edge, start, end)

  const drawingLine = lineToDrawing(graph, edge.labelLine)
    .map(point => ({ x: point.x + laneOffset.x, y: point.y + laneOffset.y }))

  // Offset labels only for true bidirectional pairs. Ordinary downward
  // fan-out branches should keep labels centered on the branch, not shifted
  // upward into the shared trunk.
  const hasOppositeEdge = graph.edges.some(other =>
    other !== edge && other.from === edge.to && other.to === edge.from,
  )
  let isUpwardEdge: boolean | undefined
  if (hasOppositeEdge && edge.path.length >= 2) {
    const startY = edge.path[0]!.y
    const endY = edge.path[edge.path.length - 1]!.y
    if (endY < startY) isUpwardEdge = true
    else if (endY > startY) isUpwardEdge = false
  }

  const isLeftwardEdge = edge.path.length >= 2
    && edge.path[edge.path.length - 1]!.x < edge.path[0]!.x
  const color = safeCssColor(edge.inlineStyle?.color ?? edge.inlineStyle?.stroke)
  return { owner: terminalEdgeOwner(graph, edge), rows: textOnLine(drawingLine, edge.text, isUpwardEdge, isLeftwardEdge), ...(color ? { color } : {}), ...hidden }
}

/**
 * Measure text centered on a line segment defined by two drawing coordinates.
 * Supports multi-line labels.
 *
 * When isUpwardEdge is provided, offsets the label vertically to prevent
 * overlapping with labels from edges going the opposite direction:
 * - Upward edges: label placed in lower portion of segment
 * - Downward edges (isUpwardEdge=false): label placed in upper portion
 * - No direction (isUpwardEdge=undefined): label centered (default)
 */
function textOnLine(
  line: DrawingCoord[],
  label: string,
  isUpwardEdge?: boolean,
  isLeftwardEdge = false,
): GraphLabel['rows'] {
  if (line.length < 2) return []
  const minX = Math.min(line[0]!.x, line[1]!.x)
  const maxX = Math.max(line[0]!.x, line[1]!.x)
  const minY = Math.min(line[0]!.y, line[1]!.y)
  const maxY = Math.max(line[0]!.y, line[1]!.y)
  const middleX = minX + Math.floor((maxX - minX) / 2)
  let middleY = minY + Math.floor((maxY - minY) / 2)

  // Offset label vertically to prevent overlap on bidirectional edges
  // For vertical segments (same X), shift based on edge direction
  if (isUpwardEdge !== undefined && minX === maxX) {
    const segmentHeight = maxY - minY
    const offset = Math.max(1, Math.floor(segmentHeight / 4))
    if (isUpwardEdge) {
      // Upward edge: place label in lower portion
      middleY = middleY + offset
    } else {
      // Downward edge: place label in upper portion
      middleY = middleY - offset
    }
  }

  // Support multi-line labels
  const lines = splitLines(label)
  const startY = middleY - Math.floor((lines.length - 1) / 2)

  return lines.map((lineText, i) => {
    const text = measuredText(lineText)
    // With an even-width label and an odd midpoint split, reserve the spare
    // cell on the target side for the terminal marker. Leftward routes need
    // the opposite tie-break from the default rightward projection.
    const startX = middleX - Math.floor(text.width / 2) + (isLeftwardEdge ? 1 : 0)
    return { x: startX, y: startY + i, text }
  })
}

// ============================================================================
// Node attachment point helper
// ============================================================================

/**
 * Get the drawing coordinate where an edge attaches to a node's border.
 * Uses grid-allocated dimensions so attachment points align with the actual
 * drawn box (which may be wider/taller than the intrinsic shape dimensions
 * when sharing a column/row with a larger node).
 */
function getNodeAttachmentPoint(
  graph: AsciiGraph,
  node: AsciiNode,
  dir: Direction,
  slot?: { index: number; count: number },
): DrawingCoord {
  const gc = node.gridCoord!

  // Calculate actual drawn dimensions from grid (matching drawBoxWithGridDimensions)
  let w = 0
  for (let i = 0; i < 2; i++) {
    w += graph.columnWidth.get(gc.x + i) ?? 0
  }
  let h = 0
  for (let i = 0; i < 2; i++) {
    h += graph.rowHeight.get(gc.y + i) ?? 0
  }

  // Build dimensions matching the actual drawn box size
  const gridDimensions = {
    width: w + 1,
    height: h + 1,
    labelArea: { x: 0, y: 0, width: 0, height: 0 },
    gridColumns: [0, 0, 0] as [number, number, number],
    gridRows: [0, 0, 0] as [number, number, number],
  }

  const baseCoord = node.drawingCoord!
  if (slot) {
    const side = terminalSide(dir)!
    const point = allocateFacePort({ x: baseCoord.x + 1, y: baseCoord.y + 1, width: w + 1, height: h + 1 }, side, slot.index, slot.count)
    return { x: point.x - 1 - (dir.x - 1), y: point.y - 1 - (dir.y - 1) }
  }
  // A banded node keeps a row at both ends (terminalNodeBandInsets), so it is
  // at least five rows tall and its centre-row side contact is on its label
  // row, between the bands, level with a plain neighbour's.
  return getShapeAttachmentPoint(node.shape, dir, gridDimensions, baseCoord)
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

/** Attach a container edge to the subgraph border nearest its inner anchor. */
function getSubgraphAttachmentPoint(
  graph: AsciiGraph,
  sg: AsciiSubgraph,
  anchor: AsciiNode,
  dir: Direction,
): DrawingCoord {
  const anchorPoint = getNodeAttachmentPoint(graph, anchor, dir)
  if (dirEquals(dir, Up)) {
    return { x: clamp(anchorPoint.x, sg.minX + 1, sg.maxX - 1), y: sg.minY }
  }
  if (dirEquals(dir, Down)) {
    return { x: clamp(anchorPoint.x, sg.minX + 1, sg.maxX - 1), y: sg.maxY }
  }
  if (dirEquals(dir, Left)) {
    return { x: sg.minX, y: clamp(anchorPoint.y, sg.minY + 1, sg.maxY - 1) }
  }
  if (dirEquals(dir, Right)) {
    return { x: sg.maxX, y: clamp(anchorPoint.y, sg.minY + 1, sg.maxY - 1) }
  }
  return anchorPoint
}

// ============================================================================
// Bundled edge drawing — for parallel links (A & B --> C)
// ============================================================================

/**
 * Draw a single edge's segment in a bundle (source → junction for fan-in,
 * junction → target for fan-out).
 *
 * Returns the same tuple format as drawArrow for consistency.
 */
function drawBundledEdgeSegment(
  graph: AsciiGraph,
  edge: AsciiEdge,
  bundle: EdgeBundle,
  protectedCells?: PathOccupancy,
): [Canvas, Canvas, Canvas, Canvas, Canvas] {
  const empty = copyCanvas(graph.canvas)

  if (!edge.pathToJunction || edge.pathToJunction.length === 0) {
    return [empty, empty, empty, empty, empty]
  }

  // Convert grid coords to drawing coords
  // For fan-in: first point is at source node border (use attachment point)
  // For fan-out: last point is at target node border (use attachment point)
  const drawingPath = feasiblePolyline(edge.pathToJunction.map((gc, idx) => {
    if (bundle.type === 'fan-in' && idx === 0) {
      // First point: use source node's actual border position
      return getNodeAttachmentPoint(graph, edge.from, edge.startDir)
    }
    if (bundle.type === 'fan-out' && idx === edge.pathToJunction!.length - 1) {
      // Last point: use target node's actual border position
      return getNodeAttachmentPoint(graph, edge.to, edge.endDir)
    }
    return gridToDrawingCoord(graph, gc)
  }), protectedCells)

  const [pathCanvas] = drawDrawingPath(graph, drawingPath, edge.style)
  const cornersCanvas = drawDrawingCorners(graph, drawingPath)

  // Draw box start connector (for fan-in, from source node)
  // The connector is placed at the first point coordinate (box border position)
  // since we use offsets 1,-1 for drawLine, the line starts one step past this point
  const boxStartCanvas = bundle.type === 'fan-in' && edge.pathToJunction.length >= 2
    ? drawFaceJunction(graph, determineDirection(drawingPath[0]!, drawingPath[1]!), drawingPath[0]!, edge.from, edge.style)
    : copyCanvas(graph.canvas)

  return [pathCanvas, boxStartCanvas, empty, empty, cornersCanvas]
}

/**
 * Draw the shared path segment of a bundle (junction → target for fan-in,
 * source → junction for fan-out).
 */
function drawBundleSharedPath(graph: AsciiGraph, bundle: EdgeBundle, protectedCells?: PathOccupancy): [Canvas, Canvas] {
  if (bundle.sharedPath.length < 2) return [copyCanvas(graph.canvas), copyCanvas(graph.canvas)]

  const style = bundle.edges[0]?.style ?? 'solid'
  const graphDir = graph.config.graphDirection

  // Convert grid coords to drawing coords
  // For fan-in: last point is at target node border
  // For fan-out: first point is at source node border
  const drawingPath = feasiblePolyline(bundle.sharedPath.map((gc, idx) => {
    if (bundle.type === 'fan-in' && idx === bundle.sharedPath.length - 1) {
      // Last point: use target node's actual border position (entry from above/left)
      const entryDir = graphDir === 'TD' ? Up : Left
      return getNodeAttachmentPoint(graph, bundle.sharedNode, entryDir)
    }
    if (bundle.type === 'fan-out' && idx === 0) {
      // First point: use source node's actual border position (exit going down/right)
      const exitDir = graphDir === 'TD' ? Down : Right
      return getNodeAttachmentPoint(graph, bundle.sharedNode, exitDir)
    }
    return gridToDrawingCoord(graph, gc)
  }), protectedCells)

  const [pathCanvas] = drawDrawingPath(graph, drawingPath, style)
  if (bundle.type === 'fan-out' && style !== 'invisible' && drawingPath.length >= 2) drawOpenFaceStart(graph, pathCanvas, determineDirection(drawingPath[0]!, drawingPath[1]!), drawingPath[0]!, bundle.sharedNode, style)
  return [pathCanvas, drawDrawingCorners(graph, drawingPath)]
}

/**
 * Draw the arrowhead for a fan-in bundle (single arrowhead at the shared target).
 */
function drawBundleArrowhead(graph: AsciiGraph, bundle: EdgeBundle): Canvas {
  const canvas = copyCanvas(graph.canvas)

  if (bundle.sharedPath.length < 2) return canvas

  // Get the last segment direction
  const lastIdx = bundle.sharedPath.length - 1
  const secondLast = bundle.sharedPath[lastIdx - 1]!
  const last = bundle.sharedPath[lastIdx]!
  const dir = determineDirection(secondLast, last)

  // Get drawing coord 1 char outside the target node's border (not on the border itself).
  // This matches non-bundled edges where drawPath uses offsetTo=-1 and the arrowhead
  // sits at the last drawn point (1 char before the border).
  const graphDir = graph.config.graphDirection
  const entryDir = graphDir === 'TD' ? Up : Left
  const dc = getNodeAttachmentPoint(graph, bundle.sharedNode, entryDir)
  // Outside the box border, or on an open face (markerOffset).
  const offset = markerOffset(graph, bundle.sharedNode, entryDir)
  if (graphDir === 'TD') dc.y -= offset
  else dc.x -= offset

  directedArrow(canvas, dc, dir, graph.config.useAscii)
  return canvas
}

/**
 * Draw the arrowhead for a single edge in a fan-out bundle.
 */
function drawBundledEdgeArrowhead(graph: AsciiGraph, edge: AsciiEdge): Canvas {
  const canvas = copyCanvas(graph.canvas)

  if (!edge.pathToJunction || edge.pathToJunction.length < 2) return canvas

  // Get the last segment direction
  const lastIdx = edge.pathToJunction.length - 1
  const secondLast = edge.pathToJunction[lastIdx - 1]!
  const last = edge.pathToJunction[lastIdx]!
  const dir = determineDirection(secondLast, last)

  // Get drawing coord 1 char outside the target node's border
  const graphDir = graph.config.graphDirection
  const entryDir = graphDir === 'TD' ? Up : Left
  const dc = getNodeAttachmentPoint(graph, edge.to, entryDir)
  // Outside the box border, or on an open face (markerOffset).
  const offset = markerOffset(graph, edge.to, entryDir)
  if (graphDir === 'TD') dc.y -= offset
  else dc.x -= offset

  directedArrow(canvas, dc, dir, graph.config.useAscii)
  return canvas
}

/**
 * Draw the junction character where bundled edges merge/split.
 *
 * Analyzes actual connecting directions to choose the correct character:
 * - ┼ (cross): lines from all 4 directions
 * - ┬ (T down): lines from left, right, and down
 * - ┴ (T up): lines from left, right, and up
 * - ├ (T right): lines from up, down, and right
 * - ┤ (T left): lines from up, down, and left
 */
function drawJunctionCharacter(graph: AsciiGraph, bundle: EdgeBundle): Canvas {
  const canvas = copyCanvas(graph.canvas)

  if (!bundle.junctionPoint) return canvas

  const dc = gridToDrawingCoord(graph, bundle.junctionPoint)
  const useAscii = graph.config.useAscii

  // Analyze what directions actually connect to the junction
  let hasUp = false
  let hasDown = false
  let hasLeft = false
  let hasRight = false

  // Check shared path direction (where the line continues to/from the shared node)
  if (bundle.sharedPath.length >= 2) {
    // For fan-in: shared path goes FROM junction TO target (index 0 is junction)
    // For fan-out: shared path goes FROM source TO junction (last index is junction)
    const junctionIdx = bundle.type === 'fan-in' ? 0 : bundle.sharedPath.length - 1
    const adjacentIdx = bundle.type === 'fan-in' ? 1 : bundle.sharedPath.length - 2
    const sharedDir = determineDirection(
      bundle.sharedPath[junctionIdx]!,
      bundle.sharedPath[adjacentIdx]!
    )
    // This is the direction the shared path GOES from junction
    if (dirEquals(sharedDir, Down)) hasDown = true
    else if (dirEquals(sharedDir, Up)) hasUp = true
    else if (dirEquals(sharedDir, Right)) hasRight = true
    else if (dirEquals(sharedDir, Left)) hasLeft = true
  }

  // Check each edge's path direction at the junction
  for (const edge of bundle.edges) {
    if (edge.pathToJunction && edge.pathToJunction.length >= 2) {
      // For fan-in: pathToJunction goes FROM source TO junction (last is junction)
      // For fan-out: pathToJunction goes FROM junction TO target (first is junction)
      const junctionIdx = bundle.type === 'fan-in'
        ? edge.pathToJunction.length - 1
        : 0
      const adjacentIdx = bundle.type === 'fan-in'
        ? edge.pathToJunction.length - 2
        : 1

      const arrivalDir = determineDirection(
        edge.pathToJunction[adjacentIdx]!,
        edge.pathToJunction[junctionIdx]!
      )
      // This is the direction the edge ARRIVES at junction from
      // e.g., if arrivalDir is Right, the line comes FROM the left
      if (dirEquals(arrivalDir, Down)) hasUp = true    // arrived going down = came from up
      else if (dirEquals(arrivalDir, Up)) hasDown = true
      else if (dirEquals(arrivalDir, Right)) hasLeft = true
      else if (dirEquals(arrivalDir, Left)) hasRight = true
    }
  }

  const mask = (hasUp ? 1 : 0) | (hasRight ? 2 : 0) | (hasDown ? 4 : 0) | (hasLeft ? 8 : 0)
  canvas.stroke(dc.x, dc.y, mask || 15, { ascii: useAscii })
  return canvas
}

// ============================================================================
// Subgraph drawing
// ============================================================================

/** Draw a subgraph border rectangle. */
export function drawSubgraphBox(sg: AsciiSubgraph, graph: AsciiGraph): Canvas {
  const width = sg.maxX - sg.minX
  const height = sg.maxY - sg.minY
  if (width <= 0 || height <= 0) return mkCanvas(0, 0)

  const from: DrawingCoord = { x: 0, y: 0 }
  const to: DrawingCoord = { x: width, y: height }
  const canvas = mkCanvas(width, height)

  const border = { ascii: graph.config.useAscii }
  for (let x = from.x + 1; x < to.x; x++) {
    canvas.stroke(x, from.y, 10, border); canvas.stroke(x, to.y, 10, border)
  }
  for (let y = from.y + 1; y < to.y; y++) {
    canvas.stroke(from.x, y, 5, border); canvas.stroke(to.x, y, 5, border)
  }
  canvas.stroke(from.x, from.y, 6, border); canvas.stroke(to.x, from.y, 12, border)
  canvas.stroke(from.x, to.y, 3, border); canvas.stroke(to.x, to.y, 9, border)

  return canvas
}

/** Draw a subgraph label where a plain group's title goes (container-title.ts). */
export function drawSubgraphLabel(sg: AsciiSubgraph, graph: AsciiGraph, containerKind: 'subgraph' | 'cluster' = 'subgraph'): [Canvas, DrawingCoord] {
  const width = sg.maxX - sg.minX
  const height = sg.maxY - sg.minY
  if (width <= 0 || height <= 0) return [mkCanvas(0, 0), { x: 0, y: 0 }]

  const canvas = mkCanvas(width, height)

  // Support multi-line subgraph labels
  const lines = splitLines(sg.name)

  // A subgraph, State composite or system boundary is a plain group.
  paintContainerTitle(canvas, 'group', { x: 0, y: 0, width: width + 1, height: height + 1 }, lines, { id: sg.id, kind: containerKind })

  return [canvas, { x: sg.minX, y: sg.minY }]
}

// ============================================================================
// Top-level draw orchestrator
// ============================================================================

/** A composite's concurrency regions as owned containers: each region's
 * slot of the composite's interior, bounded by the composite's sides and the
 * dividers between it and its neighbours, and the dividers themselves. A
 * region's members lie in its slot; frame certification then rejects a
 * divider drawn through a region's states or between a transition's ends. */
interface ConcurrencyRegionLayout {
  slots: Map<AsciiSubgraph, { x: number; y: number; width: number; height: number }>
  dividers: Array<{ parent: AsciiSubgraph; vertical: boolean; at: number; from: number; to: number }>
}

function concurrencyRegionLayout(graph: AsciiGraph): ConcurrencyRegionLayout {
  const layout: ConcurrencyRegionLayout = { slots: new Map(), dividers: [] }
  for (const parent of graph.subgraphs) {
    const regions = parent.children.filter(child => child.concurrencyRegion && child.nodes.length > 0)
    if (regions.length < 2) continue
    const xSpread = Math.max(...regions.map(region => (region.minX + region.maxX) / 2))
      - Math.min(...regions.map(region => (region.minX + region.maxX) / 2))
    const ySpread = Math.max(...regions.map(region => (region.minY + region.maxY) / 2))
      - Math.min(...regions.map(region => (region.minY + region.maxY) / 2))
    // Regions lie side by side when they are apart across x, stacked when
    // apart across y; their middles decide only where both or neither hold
    // (a region holding a note beside a state reaches past its states).
    const apart = (min: 'minX' | 'minY', max: 'maxX' | 'maxY') => [...regions].sort((a, b) => a[min] - b[min]).every((region, index, ordered) => index === 0 || ordered[index - 1]![max] <= region[min])
    const sideBySide = apart('minX', 'maxX'), stacked = apart('minY', 'maxY')
    const vertical = sideBySide !== stacked ? sideBySide : xSpread >= ySpread
    const [min, max] = vertical ? ['minX', 'maxX'] as const : ['minY', 'maxY'] as const
    const ordered = [...regions].sort((a, b) => a[min] - b[min])
    const from = vertical ? Math.max(parent.minY + 3, Math.min(...regions.map(region => region.minY))) : Math.max(parent.minX + 1, Math.min(...regions.map(region => region.minX)))
    const to = vertical ? Math.min(parent.maxY - 1, Math.max(...regions.map(region => region.maxY))) : Math.min(parent.maxX - 1, Math.max(...regions.map(region => region.maxX)))
    const cuts = [parent[min] + 1, ...ordered.slice(1).map((region, index) => Math.round((ordered[index]![max] + region[min]) / 2)), parent[max] - 1]
    for (const at of cuts.slice(1, -1)) layout.dividers.push({ parent, vertical, at, from, to })
    ordered.forEach((region, index) => {
      const [low, high] = [cuts[index]!, cuts[index + 1]!]
      layout.slots.set(region, vertical
        ? { x: low, y: parent.minY + 1, width: high - low + 1, height: parent.maxY - parent.minY - 1 }
        : { x: parent.minX + 1, y: low, width: parent.maxX - parent.minX - 1, height: high - low + 1 })
    })
  }
  return layout
}

function drawConcurrencyRegionSeparators(graph: AsciiGraph, layout: ConcurrencyRegionLayout, containerKind: 'subgraph' | 'cluster'): Canvas {
  const [maxX, maxY] = getCanvasSize(graph.canvas)
  const canvas = mkCanvas(maxX, maxY)
  for (const { parent, vertical, at, from, to } of layout.dividers) for (let along = from; along <= to; along++) {
    canvas.stroke(vertical ? at : along, vertical ? along : at, vertical ? 5 : 10, { ascii: graph.config.useAscii, style: 'dotted', owner: { id: parent.id, kind: containerKind }, role: 'border' })
  }
  return canvas
}

/** Sort subgraphs by nesting depth (shallowest first) for correct layered rendering. */
function sortSubgraphsByDepth(subgraphs: AsciiSubgraph[]): AsciiSubgraph[] {
  function getDepth(sg: AsciiSubgraph): number {
    return sg.parent === null ? 0 : 1 + getDepth(sg.parent)
  }
  const sorted = [...subgraphs]
  sorted.sort((a, b) => getDepth(a) - getDepth(b))
  return sorted
}

/** Compose positioned sparse layers; identity and roles come from their owners. */
function terminalEdgeOwner(graph: AsciiGraph, edge: AsciiEdge): TerminalOwner {
  return {
    id: edge.id ?? `edge#${edge.sourceIndex ?? graph.edges.indexOf(edge)}:${edge.from.name}->${edge.to.name}`,
    kind: 'edge',
    from: edge.attachFromSubgraph?.id ?? edge.fromSubgraph?.id ?? edge.from.name,
    to: edge.attachToSubgraph?.id ?? edge.toSubgraph?.id ?? edge.to.name,
    ...(edge.bundle ? { bundle: `bundle:${graph.bundles.indexOf(edge.bundle)}` } : edge.sharedTrunk ? { bundle: edge.sharedTrunk } : {}),
  }
}

function recordGraphPorts(graph: AsciiGraph, edge: AsciiEdge, start: DrawingCoord, end: DrawingCoord, startDir = edge.startDir, endDir = edge.endDir): void {
  const owner = terminalEdgeOwner(graph, edge)
  const side = (direction: Direction) => dirEquals(direction, Up) ? 'T' as const : dirEquals(direction, Down) ? 'B' as const : dirEquals(direction, Left) ? 'L' as const : 'R' as const
  graph.canvas.port(owner, { nodeId: owner.from!, ...start, side: side(startDir), end: 'start' })
  graph.canvas.port(owner, { nodeId: owner.to!, ...end, side: side(endDir), end: 'end' })
  graph.canvas.expectMarkers(owner, 'start', edge.hasArrowStart ? [terminalEdgeMarker(edge.startMarker, side(reverseDirection(startDir)), graph.config.useAscii)] : [], edgeMarkerOffset(graph, edge, 'start'))
  graph.canvas.expectMarkers(owner, 'end', edge.hasArrowEnd ? [terminalEdgeMarker(edge.endMarker, side(reverseDirection(endDir)), graph.config.useAscii)] : [], edgeMarkerOffset(graph, edge, 'end'))
}

/** The cells of every drawn container frame, each with the stroke axes a
 * route may not run along there: a top or bottom border is horizontal (10),
 * a side vertical (5), a corner both (15). A route may cross a border
 * perpendicularly, one cell, where it enters or leaves the container; it
 * never runs along one, where it would read as part of the frame. */
function containerBorderAxes(graph: AsciiGraph): Map<string, number> {
  const axes = new Map<string, number>()
  for (const group of graph.subgraphs) {
    if (group.concurrencyRegion || group.maxX <= group.minX || group.maxY <= group.minY) continue
    for (let x = group.minX; x <= group.maxX; x++) for (const y of [group.minY, group.maxY]) axes.set(`${x},${y}`, x === group.minX || x === group.maxX ? 15 : 10)
    for (let y = group.minY + 1; y < group.maxY; y++) for (const x of [group.minX, group.maxX]) axes.set(`${x},${y}`, (axes.get(`${x},${y}`) ?? 0) | 5)
  }
  return axes
}

/** Resolve preallocated face slots and complete label rectangles against the
 * admitted cards/headers before any edge ink is painted. Other labels and all
 * protected markers are obstacles; unrelated crossings keep separate owners. */
function planAllocatedGraphRoutes(graph: AsciiGraph, protectedCells: PathOccupancy, retained: Canvas): Set<AsciiEdge> {
  const edges = graph.edges.filter(edge => edge.cellAllocation)
  const conflicts = new Set<AsciiEdge>()
  if (!edges.length) return conflicts
  const pairOrder = new Map<GraphEndpoint, Map<GraphEndpoint, number>>()
  const endpointOrder = new Map<GraphEndpoint, number>([...graph.nodes, ...graph.subgraphs].map((endpoint, index) => [endpoint, index]))
  let nextPair = 0
  const order = (edge: AsciiEdge): number => {
    const from = graphEndpointOf(edge, true), to = graphEndpointOf(edge, false)
    const a = endpointOrder.get(from)! < endpointOrder.get(to)! ? from : to, b = a === from ? to : from
    const targets = pairOrder.get(a) ?? new Map<GraphEndpoint, number>()
    const index = targets.get(b) ?? nextPair++
    targets.set(b, index); pairOrder.set(a, targets); return index
  }
  const orderByEdge = new Map(edges.map(edge => [edge, order(edge)]))
  edges.sort((a, b) => orderByEdge.get(a)! - orderByEdge.get(b)!)
  interface Rectangle extends DrawingCoord { width: number; height: number }
  const rectangles = new Map<AsciiEdge, Rectangle>()
  // Per-cell route state is read for every searched step, so it is keyed by
  // one number. Terminal coordinates are far below the row stride.
  const cellKey = (x: number, y: number): number => y * 0x200000 + x
  const retainedEdges = new Map(graph.edges.filter(edge => !edge.cellAllocation).map(edge => [terminalEdgeOwner(graph, edge).id, edge]))
  const retainedText = new Map<NonNullable<TerminalCell['textBlock']>, Set<AsciiEdge>>()
  retained.forEachCell((_x, _y, cell) => {
    if (!cell.textBlock) return
    for (const owner of cell.owners) {
      const edge = owner.kind === 'edge' ? retainedEdges.get(owner.id) : undefined
      if (edge) { const members = retainedText.get(cell.textBlock) ?? new Set<AsciiEdge>(); members.add(edge); retainedText.set(cell.textBlock, members) }
    }
  })
  const ends = new Map<AsciiEdge, [DrawingCoord, DrawingCoord]>()
  const markerCells = new Map<number, Set<AsciiEdge>>()
  const approaches = new Map<string, { edge: AsciiEdge; start: boolean }>()
  const overlapping = new Map<AsciiEdge, DrawingCoord>()
  const obstructed = new Map<AsciiEdge, DrawingCoord>()
  let regions: ReturnType<Canvas['regions']> | undefined
  const step = (point: DrawingCoord, direction: Direction, count: number) => ({ x: point.x + (direction.x - 1) * count, y: point.y + (direction.y - 1) * count })
  const inside = (box: Rectangle, x: number, y: number) => x >= box.x - (box.height > 1 ? 1 : 0) && x < box.x + box.width && y >= box.y && y < box.y + box.height
  const endpoint = (edge: AsciiEdge, start: boolean): DrawingCoord | undefined => {
    const target = graphEndpointOf(edge, start)
    return allocatedGraphPort(edge, start, 'children' in target ? rectangleFromEdges(target.minX, target.minY, target.maxX, target.maxY) : rectangleFromEdges(
      target.drawingCoord!.x, target.drawingCoord!.y,
      target.drawingCoord!.x + target.drawing!.width - 1, target.drawingCoord!.y + target.drawing!.height - 1,
    ))
  }
  for (const edge of edges) {
    const start = endpoint(edge, true), end = endpoint(edge, false)
    if (!start || !end) {
      edge.cellRoute = { points: [] }
      graph.canvas.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `edge-face:${terminalEdgeOwner(graph, edge).id}`, message: 'The final endpoint envelope has insufficient usable face capacity for its allocated physical port.' })
      continue
    }
    ends.set(edge, [start, end])
    for (const [isStart, point, direction] of [[true, start, edge.startDir], [false, end, edge.endDir]] as const) for (let distance = 0; distance <= graphEdgeEscape(edge, isStart); distance++) {
      const marker = step(point, direction, distance), key = `${marker.x},${marker.y}`
      if (distance > 0 && protectedCells.has(key) && !obstructed.has(edge)) obstructed.set(edge, marker)
      // Fixed approach paint is outside A*: a marker one cell off the face
      // must not replace a retained shaft, marker or complete label rectangle.
      const retainedCell = retained.cell(marker.x, marker.y)
      if (retainedCell) for (const owner of retainedCell.owners) {
        const member = owner.kind === 'edge' ? retainedEdges.get(owner.id) : undefined
        if (member) conflicts.add(member)
      }
      for (const [box, members] of retainedText) if (marker.x >= box.x && marker.x < box.x + box.width && marker.y >= box.y && marker.y < box.y + box.height) {
        for (const member of members) conflicts.add(member)
      }
      const previous = approaches.get(key)
      if (previous && (previous.edge !== edge || previous.start !== isStart)) {
        overlapping.set(previous.edge, marker); overlapping.set(edge, marker)
      } else approaches.set(key, { edge, start: isStart })
      const owners = markerCells.get(cellKey(marker.x, marker.y)) ?? new Set<AsciiEdge>(); owners.add(edge); markerCells.set(cellKey(marker.x, marker.y), owners)
    }
  }
  if (conflicts.size) return conflicts
  for (const [edge, point] of obstructed) {
    const [start, end] = ends.get(edge)!
    edge.cellRoute = { points: [] }
    recordGraphPorts(graph, edge, start, end)
    ends.delete(edge)
    graph.canvas.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `edge-lane:${terminalEdgeOwner(graph, edge).id}`, cell: { column: point.x, row: point.y }, message: 'Allocated physical ports have an approach blocked by protected terminal content before routing.' })
  }
  // Separate valid faces can still have intersecting exterior approaches,
  // especially across concentric frames. Admit the complete set together.
  for (const [edge, point] of overlapping) if (ends.has(edge)) {
    edge.cellRoute = { points: [] }; ends.delete(edge)
    graph.canvas.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `edge-approach:${terminalEdgeOwner(graph, edge).id}`, cell: { column: point.x, row: point.y }, message: 'Allocated physical endpoint approach corridors overlap before routing.' })
  }
  if (overlapping.size || obstructed.size) for (const [key, owners] of markerCells) {
    for (const edge of owners) if (overlapping.has(edge) || obstructed.has(edge)) owners.delete(edge)
    if (!owners.size) markerCells.delete(key)
  }
  // A route and its label keep out of every container that holds neither of
  // its endpoints: a route inside one reads as a frame round that
  // container's members. A container holds an endpoint that is one of its
  // nodes, itself, or a container nested in it. The route crosses such a
  // container, straight through its borders, only when no path round it
  // exists; its label sits inside one only when no place outside is clear.
  const holds = (group: AsciiSubgraph, endpoint: GraphEndpoint): boolean => {
    if (!('children' in endpoint)) return group.nodes.includes(endpoint)
    for (let at: AsciiSubgraph | null = endpoint; at; at = at.parent) if (at === group) return true
    return false
  }
  const framed = graph.subgraphs.filter(group => !group.concurrencyRegion && group.maxX > group.minX && group.maxY > group.minY)
  const foreignGroups = new Map(edges.map(edge => {
    const from = graphEndpointOf(edge, true), to = graphEndpointOf(edge, false)
    return [edge, new Set(framed.filter(group => !holds(group, from) && !holds(group, to)))] as const
  }))
  // The innermost frame round each framed cell (its index + 1, 0 for none);
  // its ancestors hold the cell too.
  const frameWidth = Math.max(0, ...framed.map(group => group.maxX + 1)), frameHeight = Math.max(0, ...framed.map(group => group.maxY + 1))
  const innermost = new Uint16Array([...foreignGroups.values()].some(groups => groups.size) && framed.length < 0xffff ? frameWidth * frameHeight : 0)
  if (innermost.length) [...framed.keys()].sort((a, b) => (framed[b]!.maxX - framed[b]!.minX) * (framed[b]!.maxY - framed[b]!.minY) - (framed[a]!.maxX - framed[a]!.minX) * (framed[a]!.maxY - framed[a]!.minY) || a - b).forEach(index => {
    const group = framed[index]!
    for (let y = group.minY; y <= group.maxY; y++) innermost.fill(index + 1, y * frameWidth + group.minX, y * frameWidth + group.maxX + 1)
  })
  const withinGroup = (groups: ReadonlySet<AsciiSubgraph>, x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= frameWidth || y >= frameHeight) return false
    if (!innermost.length) for (const group of groups) if (x >= group.minX && x <= group.maxX && y >= group.minY && y <= group.maxY) return true
    for (let group: AsciiSubgraph | null | undefined = framed[innermost[y * frameWidth + x]! - 1]; group; group = group.parent) if (groups.has(group)) return true
    return false
  }
  for (const edge of edges) {
    if (!ends.has(edge)) continue
    if (!edge.text) continue
    const [start, end] = ends.get(edge)!, text = measuredText(edge.text), foreign = foreignGroups.get(edge)!
    // A self-loop's label sits beside the face it leaves: the right, or the
    // left opposite its node's notes, where it is centred on the loop's far
    // run, or inside the loop beside it (leftLoopReach). A nested loop's
    // label sits on its outward run, or inside it beside its far run.
    const loop = graphEndpointOf(edge, true) === graphEndpointOf(edge, false), y = Math.floor((start.y + end.y - text.height + 1) / 2)
    const nested = edge.cellAllocation?.loop
    const preferred = nested
      ? nested.lead ? { x: edge.startDir === Left ? start.x - 1 - text.width : start.x + 2, y: start.y } : { x: start.x - nested.reach + 1, y: start.y + 1 }
      : loop
      ? { x: edge.startDir === Left ? start.x - leftLoopReach(edge).label : start.x + 4, y }
      : { x: Math.floor((start.x + end.x - text.width + 1) / 2), y: Math.floor((start.y + end.y - text.height + 1) / 2) }
    const clear = (point: DrawingCoord, keepOut: boolean): boolean => {
      const margin = text.height > 1 ? 1 : 0
      if (point.x < margin || point.y < 0) return false
      for (let y = point.y; y < point.y + text.height; y++) for (let x = point.x - margin; x < point.x + text.width; x++) {
        if (retained.cell(x, y) || protectedCells.has(`${x},${y}`)) return false
        // A label on its own loop's outward run lies in its own approach.
        const approach = markerCells.get(cellKey(x, y))
        if (approach && !(nested?.lead && approach.size === 1 && approach.has(edge))) return false
        if (keepOut && withinGroup(foreign, x, y)) return false
        for (const box of rectangles.values()) if (inside(box, x, y)) return false
      }
      return true
    }
    let origin: DrawingCoord | undefined
    for (const keepOut of foreign.size ? [true, false] : [false]) {
      if (origin) break
      if (clear(preferred, keepOut)) { origin = preferred; break }
      // Rectangle contact coordinates provide finite measured candidates,
      // including long labels outside deeply nested frames, without a pixel
      // settling loop or an arbitrary radius unrelated to the content.
      const xs = new Set([preferred.x, 0]), ys = new Set([preferred.y, 0])
      for (const region of regions ??= graph.canvas.regions()) {
        // Region summaries prefer authored text bounds. Routing must clear
        // the complete painted card, including its border and empty rows.
        const spans = region.ownedCellSpans
        xs.add(Math.min(...spans.map(span => span.start)) - text.width - 1)
        xs.add(Math.max(...spans.map(span => span.end)) + 1)
        ys.add(Math.min(...spans.map(span => span.row)) - text.height - 1)
        ys.add(Math.max(...spans.map(span => span.row)) + 2)
      }
      for (const box of rectangles.values()) { xs.add(box.x - text.width - 1); xs.add(box.x + box.width + 1); ys.add(box.y - text.height - 1); ys.add(box.y + box.height + 1) }
      if (keepOut) for (const group of foreign) { xs.add(group.minX - text.width - 1); xs.add(group.maxX + 2); ys.add(group.minY - text.height - 1); ys.add(group.maxY + 2) }
      const candidates = [...xs].flatMap(x => [...ys].map(y => ({ x, y }))).sort((a, b) => Math.abs(a.x - preferred.x) + Math.abs(a.y - preferred.y) - Math.abs(b.x - preferred.x) - Math.abs(b.y - preferred.y) || a.y - b.y || a.x - b.x)
      origin = candidates.find(point => clear(point, keepOut))
    }
    if (origin) rectangles.set(edge, { ...origin, width: text.width, height: text.height })
  }
  const rectangleList = [...rectangles]
  const extent = { maxX: Math.max(protectedCells.extent.maxX, ...rectangleList.map(([, box]) => box.x + box.width)), maxY: Math.max(protectedCells.extent.maxY, ...rectangleList.map(([, box]) => box.y + box.height)) }
  // Index each admitted label rectangle by the cells it covers (`inside`,
  // including a multiline label's wire column) so an obstacle probe reads
  // only the labels at that cell instead of every label in the diagram.
  const rectangleCells = new Map<number, Array<[AsciiEdge, Rectangle]>>()
  for (const entry of rectangleList) {
    const [, box] = entry
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x - (box.height > 1 ? 1 : 0); x < box.x + box.width; x++) {
      const members = rectangleCells.get(cellKey(x, y)); if (members) members.push(entry); else rectangleCells.set(cellKey(x, y), [entry])
    }
  }
  // A label re-seated on its own route's straight run (see the route search)
  // leaves its reserved place: both places' cells are classified again.
  const reseat = (edge: AsciiEdge, seat: Rectangle): void => {
    const old = rectangles.get(edge)!
    for (const box of [old, seat]) for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
      const key = cellKey(x, y), members = (rectangleCells.get(key) ?? []).filter(([owner]) => owner !== edge)
      if (box === seat) members.push([edge, seat])
      if (members.length) rectangleCells.set(key, members); else rectangleCells.delete(key)
      const at = index(x, y)
      if (at >= 0) classes[at] = 0
    }
    rectangles.set(edge, seat)
  }
  // Protected content, approach markers and label rectangles are fixed while
  // routes are planned, so each probed cell is classified once. Route state
  // is kept in the same dense cell order. Cells past the searched extent, or
  // an extent too large to index densely, are classified on every probe.
  const PROBED = 1, PROTECTED = 2, MARKED = 4, LABELLED = 8
  const protectedCell = protectedCells.hasCell ?? ((x: number, y: number) => protectedCells.has(`${x},${y}`))
  const classify = (x: number, y: number, key: number): number =>
    PROBED | (protectedCell(x, y) ? PROTECTED : 0) | (markerCells.has(key) ? MARKED : 0) | (rectangleCells.has(key) ? LABELLED : 0)
  const width = extent.maxX + 6, height = extent.maxY + 6, indexed = width * height <= 1 << 22
  const classes = new Uint8Array(indexed ? width * height : 0)
  // Route state counts the routes along each axis at a cell, so a route
  // can be taken out again while its label is re-seated (see below).
  const horizontalRoutes = new Uint16Array(classes.length), verticalRoutes = new Uint16Array(classes.length)
  const index = (x: number, y: number): number => indexed && x >= 0 && y >= 0 && x < width && y < height ? y * width + x : -1
  const classOf = (x: number, y: number, key: number): number => {
    const at = index(x, y)
    if (at < 0) return classify(x, y, key)
    return classes[at] || (classes[at] = classify(x, y, key))
  }
  const routed = new Map<number, [number, number]>()
  // A step conflicts only with routes along its axis. The sparse pair
  // stores the same counts as the two dense arrays, horizontal first.
  const routesAlong = (x: number, y: number, axis: 0 | 1): number | undefined => {
    const at = index(x, y)
    if (at < 0) return routed.get(cellKey(x, y))?.[axis]
    return axis === 0 ? horizontalRoutes[at] : verticalRoutes[at]
  }
  const route = (x: number, y: number, mask: number, count = 1): void => {
    const at = index(x, y)
    if (at < 0) {
      const counts = routed.get(cellKey(x, y)) ?? [0, 0]
      routed.set(cellKey(x, y), [counts[0] + (mask & 10 ? count : 0), counts[1] + (mask & 5 ? count : 0)])
    } else {
      if (mask & 10) horizontalRoutes[at]! += count
      if (mask & 5) verticalRoutes[at]! += count
    }
  }
  const paintRoute = (points: readonly DrawingCoord[], count: number): void => {
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1]!, b = points[index]!
      const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y), mask = dx ? 10 : 5
      for (let x = a.x, y = a.y;; x += dx, y += dy) {
        route(x, y, mask, count)
        if (x === b.x && y === b.y) break
      }
    }
  }
  retained.forEachCell((x, y, cell) => {
    if (cell.kind !== 'stroke' || !cell.owners.some(owner => owner.kind === 'edge')) return
    const mask = cell.stroke?.mask ?? 0
    route(x, y, (mask & 5 ? 5 : 0) | (mask & 10 ? 10 : 0))
  })
  for (const [key, axes] of containerBorderAxes(graph)) {
    const comma = key.indexOf(',')
    route(Number(key.slice(0, comma)), Number(key.slice(comma + 1)), axes)
  }
  // Every route is first planned through its label's reserved place, all
  // labels in place. Only then may a route whose label hides one of its
  // turns be replaced, with every other route in place: a re-seated label
  // blocks the cells it takes, and taking them before a later route was
  // planned could leave that route no way through (the label rule once
  // walled in a Delta --> Alpha route this way).
  const plan = (edge: AsciiEdge, current: DrawingCoord[] | undefined, improve: boolean): DrawingCoord[] | undefined => {
    const [start, end] = ends.get(edge)!
    const rectangle = rectangles.get(edge)
    const foreign = foreignGroups.get(edge)!
    let keepOut = foreign.size > 0
    const exit = step(start, edge.startDir, graphEdgeEscape(edge, true)), entry = step(end, edge.endDir, graphEdgeEscape(edge, false))
    const ownMarkers = [start, end, step(start, edge.startDir, 1), step(end, edge.endDir, 1)].map(point => cellKey(point.x, point.y))
    const [own0, own1, own2, own3] = ownMarkers as [number, number, number, number]
    const hasCell = (x: number, y: number): boolean => {
      const key = cellKey(x, y)
      if (key === own0 || key === own1 || key === own2 || key === own3) return true
      const kind = classOf(x, y, key)
      if (kind & PROTECTED) return true
      if (kind & MARKED) for (const owner of markerCells.get(key)!) if (owner !== edge) return true
      // Another label blocks its whole `inside` area; this edge's own label
      // blocks only a multiline rectangle, never the adjacent wire column.
      if (kind & LABELLED) for (const [owner, box] of rectangleCells.get(key)!) if (owner !== edge || box.height > 1 && x >= box.x) return true
      if (keepOut && withinGroup(foreign, x, y)) return true
      return false
    }
    const obstacles: PathOccupancy = {
      extent,
      hasCell,
      has(key) {
        const comma = key.indexOf(',')
        return hasCell(Number(key.slice(0, comma)), Number(key.slice(comma + 1)))
      },
    }
    // A multiline label has a real adjacent vertical run spanning every row,
    // including authored blank rows. Short rows need not reach a centre wire.
    // A nested self-loop's label on its outward run lies on the lead itself.
    const onLead = !!rectangle && !!edge.cellAllocation?.loop?.lead && rectangle.height === 1 && rectangle.y === start.y
      && Math.min(start.x, exit.x) < rectangle.x && rectangle.x + rectangle.width - 1 < Math.max(start.x, exit.x)
    const labelStart = rectangle && !onLead ? rectangle.height > 1 ? { x: rectangle.x - 1, y: rectangle.y } : { x: rectangle.x + Math.floor(rectangle.width / 2), y: rectangle.y } : undefined
    const labelEnd = rectangle && labelStart ? { x: labelStart.x, y: labelStart.y + rectangle.height - 1 } : undefined
    const canStep = (fromX: number, fromY: number, toX: number, toY: number): boolean => {
      const axis = fromX === toX ? 1 : 0
      return !routesAlong(fromX, fromY, axis) && !routesAlong(toX, toY, axis)
    }
    // A one-line label sits on a straight run of its own route, never on a
    // turn: the route crosses it along its row, or down the column through
    // its middle. A route through the label's middle that does not is
    // replaced by the one of these with the fewest bends, then the shortest,
    // the first listed on a tie: a crossing of the reserved place (a route to
    // the cell before the text and on from the cell after it, the label and
    // the far end kept out of both searches), along its row either way or
    // down or up its middle; or the first route, or one searched without
    // the label, with the label re-seated on the route's own straight run
    // nearest the reserved place. Where there is none the first route
    // stays.
    const search = (): DrawingCoord[] | undefined => {
      if (obstacles.has(`${exit.x},${exit.y}`) || obstacles.has(`${entry.x},${entry.y}`)) return undefined
      const legacy = () => {
        const first = getPath(obstacles, exit, labelStart ?? entry, edge.startDir, canStep)
        const second = labelEnd && first ? getPath(obstacles, labelEnd, entry, edge.endDir, canStep) : []
        return first && second ? dedupeCollinear([start, ...mergePath(first), ...(labelEnd ? [labelEnd] : []), ...mergePath(second).slice(1), end]) : undefined
      }
      if (!improve) return legacy()
      const through = current ?? legacy()
      if (!rectangle || rectangle.height > 1 || through && crossesStraight(through, rectangle)) return through
      let best: { points: DrawingCoord[]; seat?: LabelBox } | undefined
      const offer = (points: DrawingCoord[], seat?: LabelBox) => {
        if (!best || points.length < best.points.length || points.length === best.points.length && routeLength(points) < routeLength(best.points)) best = { points, ...(seat ? { seat } : {}) }
      }
      for (const crossing of labelCrossings(rectangle)) {
        const before = crossing.cells[0]!, rest = crossing.cells.slice(1), after = rest.at(-1)!
        if (crossing.cells.some(cell => cell.x < 0 || cell.y < 0)) continue
        if (obstacles.has(`${before.x},${before.y}`) || rest.some(cell => obstacles.has(`${cell.x},${cell.y}`))) continue
        if (crossing.cells.some((cell, index) => index && !canStep(crossing.cells[index - 1]!.x, crossing.cells[index - 1]!.y, cell.x, cell.y))) continue
        const kept = new Set(crossing.kept.map(cell => cellKey(cell.x, cell.y)))
        const around = (also: DrawingCoord): PathOccupancy => {
          const blocked = new Set(kept).add(cellKey(also.x, also.y))
          const hasCrossingCell = (x: number, y: number) => blocked.has(cellKey(x, y)) || hasCell(x, y)
          return { extent, hasCell: hasCrossingCell, has(key) { const comma = key.indexOf(','); return hasCrossingCell(Number(key.slice(0, comma)), Number(key.slice(comma + 1))) } }
        }
        const toRun = getPath(around(after), exit, before, edge.startDir, canStep)
        const fromRun = toRun && getPath(around(before), after, entry, crossing.direction, canStep)
        if (toRun && fromRun) offer(dedupeCollinear([start, ...mergePath(toRun), ...rest, ...mergePath(fromRun).slice(1), end]))
      }
      const bare = getPath(obstacles, exit, entry, edge.startDir, canStep)
      const free = (x: number, y: number) => !retained.cell(x, y) && !protectedCell(x, y) && !markerCells.has(cellKey(x, y))
        && !routesAlong(x, y, 0) && !routesAlong(x, y, 1) && !(keepOut && withinGroup(foreign, x, y))
        && !rectangleCells.get(cellKey(x, y))?.some(([owner, box]) => owner !== edge && inside(box, x, y))
      for (const route of [through, bare && dedupeCollinear([start, ...mergePath(bare), end])]) {
        const seat = route && straightRunSeat(route, rectangle, free)
        if (seat) offer(route, seat)
      }
      const chosen = best as { points: DrawingCoord[]; seat?: LabelBox } | undefined
      if (chosen?.seat) reseat(edge, chosen.seat)
      return chosen?.points ?? through
    }
    let points = search()
    if (keepOut && !points) {
      keepOut = false
      points = search()
    }
    return points
  }
  const planned = new Map<AsciiEdge, DrawingCoord[] | undefined>()
  for (const edge of edges) if (ends.has(edge)) {
    const points = plan(edge, undefined, false)
    planned.set(edge, points)
    if (points) paintRoute(points, 1)
  }
  for (const [edge, current] of planned) {
    const rectangle = rectangles.get(edge)
    if (!rectangle || rectangle.height > 1 || current && crossesStraight(current, rectangle)) continue
    if (current) paintRoute(current, -1)
    const points = plan(edge, current, true) ?? current
    planned.set(edge, points)
    if (points) paintRoute(points, 1)
  }
  for (const [edge, points] of planned) {
    const [start, end] = ends.get(edge)!
    const rectangle = rectangles.get(edge)
    if (points && (!edge.text || rectangle)) {
      edge.cellRoute = { points, ...(rectangle ? { label: { x: rectangle.x, y: rectangle.y } } : {}) }
    } else {
      edge.cellRoute = { points: [] }
      recordGraphPorts(graph, edge, start, end)
      const reason = !rectangle && edge.text ? 'complete label rectangle' : 'route through its label'
      graph.canvas.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `edge-lane:${terminalEdgeOwner(graph, edge).id}`, ...(rectangle ? { cell: { column: rectangle.x, row: rectangle.y } } : {}), message: `Bounded terminal routing could not allocate the ${reason} between its physical ports.` })
    }
  }
  return conflicts
}

/** Where a one-line label of `label`'s size can sit on a straight run of a
 * route of corner points, nearest `label`'s own place: along a horizontal
 * run, or centred on a vertical one, its text clear of the run's ends. `free`
 * says whether a cell can hold the label's text. */
function straightRunSeat(points: readonly DrawingCoord[], label: LabelBox, free: (x: number, y: number) => boolean): LabelBox | undefined {
  let best: LabelBox | undefined, distance = Infinity
  const consider = (x: number, y: number) => {
    const away = Math.abs(x - label.x) + Math.abs(y - label.y)
    if (away >= distance || x < 0 || y < 0) return
    for (let cellX = x; cellX < x + label.width; cellX++) if (!free(cellX, y)) return
    best = { x, y, width: label.width, height: 1 }; distance = away
  }
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!, b = points[index]!
    if (a.y === b.y) for (let x = Math.min(a.x, b.x) + 1; x + label.width < Math.max(a.x, b.x); x++) consider(x, a.y)
    else for (let y = Math.min(a.y, b.y) + 1; y < Math.max(a.y, b.y); y++) consider(a.x - Math.floor(label.width / 2), y)
  }
  return best
}

/** A label's rectangle of terminal cells. */
interface LabelBox { x: number; y: number; width: number; height: number }

/** Manhattan length of a route's corner points. */
function routeLength(points: readonly DrawingCoord[]): number {
  let length = 0
  for (let index = 1; index < points.length; index++) length += Math.abs(points[index]!.x - points[index - 1]!.x) + Math.abs(points[index]!.y - points[index - 1]!.y)
  return length
}

/** Does a route of corner points cross a one-line label on a straight run,
 * so no turn hides under its text: along every cell of its row, or through
 * its middle cell alone down its column? A turn may sit just outside it.
 * Arms are up 1, right 2, down 4, left 8, read from the route's own steps. */
function crossesStraight(points: readonly DrawingCoord[], label: LabelBox): boolean {
  // Only the cells under the label matter. Count arms to the original
  // segment ends, including neighbours outside the label and repeat visits.
  const arms = new Uint8Array(label.width)
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!, b = points[index]!
    if (a.y === b.y) {
      if (a.y !== label.y) continue
      const left = Math.min(a.x, b.x) - label.x, right = Math.max(a.x, b.x) - label.x
      for (let x = Math.max(0, left); x <= right && x < label.width; x++) arms[x]! |= (x > left ? 8 : 0) | (x < right ? 2 : 0)
    } else {
      const x = a.x - label.x, top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y)
      if (x < 0 || x >= label.width || label.y < top || label.y > bottom) continue
      arms[x]! |= (label.y > top ? 1 : 0) | (label.y < bottom ? 4 : 0)
    }
  }
  const middle = Math.floor(label.width / 2)
  return arms.every(mask => mask === 10) || arms.every((mask, x) => x === middle ? mask === 5 : !mask)
}

/** The straight runs a route may take through a one-line label rectangle:
 * along its row either way, or down or up the column through its middle.
 * `cells` runs from the cell before the text (the route's last free choice,
 * where it may turn) through the text to the cell after it; `kept` is what
 * the searches on either side must leave alone: the whole label. */
function labelCrossings(label: LabelBox): Array<{ cells: DrawingCoord[]; kept: DrawingCoord[]; direction: Direction }> {
  const text = Array.from({ length: label.width }, (_, index) => ({ x: label.x + index, y: label.y }))
  const row = [{ x: label.x - 1, y: label.y }, ...text, { x: label.x + label.width, y: label.y }]
  const middle = label.x + Math.floor(label.width / 2)
  const column = [-1, 0, 1].map(dy => ({ x: middle, y: label.y + dy }))
  return [
    { cells: row, direction: Right }, { cells: [...row].reverse(), direction: Left },
    { cells: column, direction: Down }, { cells: [...column].reverse(), direction: Up },
  ].map(crossing => ({ ...crossing, kept: text }))
}

/** Index actual owned route ink once before placing a group of labels. */
function graphLabelRoutes(document: Canvas, labels: readonly GraphLabel[]): Map<string, DrawingCoord[]> {
  const owners = new Set(labels.map(label => label.owner.id)), routes = new Map<string, DrawingCoord[]>()
  if (labels.length) document.forEachCell((x, y, cell) => {
    if (cell.kind !== 'stroke' && cell.kind !== 'marker') return
    for (const owner of cell.owners) if (owner.kind === 'edge' && owners.has(owner.id)) {
      const route = routes.get(owner.id) ?? []; route.push({ x, y }); routes.set(owner.id, route)
    }
  })
  return routes
}

/** The ports of each edge region `document.regions()` reports, by edge id,
 * without summarising every region's cells. An owner has a region when it
 * owns or occludes a cell or declares bounds; only a serialized document
 * limits regions to its emitted cells, so that case asks `regions()`. */
function edgeRegionPorts(document: Canvas): ReadonlyMap<string, readonly TerminalPort[] | undefined> {
  const evidence = document.layoutEvidence(), regions = new Map<string, readonly TerminalPort[] | undefined>()
  if (evidence.emittedWidths) {
    for (const region of document.regions()) if (region.kind === 'edge') regions.set(region.id, region.ports)
    return regions
  }
  const present = new Set<string>(), visited = new Set<readonly TerminalOwner[]>()
  const visit = (owners: readonly TerminalOwner[]): void => {
    // Cells share interned owner sets; read each set once.
    if (visited.has(owners)) return
    visited.add(owners)
    for (const owner of owners) if (owner.kind === 'edge') present.add(owner.id)
  }
  for (const [owner] of evidence.declarations) if (owner.kind === 'edge') present.add(owner.id)
  document.forEachCell((_x, _y, cell) => {
    visit(cell.owners)
    if (cell.occludedOwners) visit(cell.occludedOwners)
  })
  const ports = new Map<string, TerminalPort[]>()
  for (const [owner, port] of evidence.ports) if (owner.kind === 'edge') {
    const list = ports.get(owner.id); if (list) list.push(port); else ports.set(owner.id, [port])
  }
  for (const id of present) regions.set(id, ports.get(id))
  return regions
}

/** Reserve actual emitted endpoint contacts and their first exterior cell. */
function graphPortApproaches(document: Canvas): ReadonlySet<string> {
  const approachCells = new Set<string>()
  for (const ports of edgeRegionPorts(document).values()) for (const port of ports ?? []) {
    const dx = port.side === 'L' ? -1 : port.side === 'R' ? 1 : 0
    const dy = port.side === 'T' ? -1 : port.side === 'B' ? 1 : 0
    approachCells.add(`${port.x},${port.y}`); approachCells.add(`${port.x + dx},${port.y + dy}`)
  }
  return approachCells
}

/** Allocate an entire label before overlay. Its preferred position may cover
 * its own route; relocation uses empty space so no unrelated ink is erased. */
function feasibleLabel(document: Canvas, label: GraphLabel, route: readonly DrawingCoord[], approachCells: ReadonlySet<string>): { drawing: Canvas; admitted: boolean } {
  let left = Infinity, top = Infinity, right = 0, bottom = 0
  for (const row of label.rows) {
    left = Math.min(left, row.x); top = Math.min(top, row.y)
    right = Math.max(right, row.x + row.text.width - 1); bottom = Math.max(bottom, row.y + row.text.height - 1)
  }
  const owns = (owner: TerminalOwner) => label.owner.id === owner.id && label.owner.kind === owner.kind
  const clear = (dx: number, dy: number, allowOwnRoute: boolean): boolean => {
    if (left + dx < 0 || top + dy < 0) return false
    let touchesRoute = false
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      if (approachCells.has(`${x + dx},${y + dy}`)) return false
      const previous = document.cell(x + dx, y + dy)
      if (previous && !(allowOwnRoute && previous.kind === 'stroke' && previous.owners.length && previous.owners.every(owns))) return false
      for (const [nx, ny] of [[x + dx, y + dy], [x + dx - 1, y + dy], [x + dx + 1, y + dy], [x + dx, y + dy - 1], [x + dx, y + dy + 1]]) {
        if (document.cell(nx!, ny!)?.owners.some(owns)) touchesRoute = true
      }
    }
    // A hidden line's caption stands clear of the markers it still draws:
    // text against a lone marker would read as the route reaching it.
    return label.hidden ? !touchesRoute : touchesRoute
  }
  // Text over its own route sits on a straight run of it: what it covers is
  // all along its rows, or one column down through it, never a turn or a jog.
  const straight = (dx: number, dy: number): boolean => {
    let masks = 0, column: number | undefined
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      const mask = document.cell(x + dx, y + dy)?.stroke?.mask
      if (mask === undefined) continue
      if (mask !== 5 && mask !== 10) return false
      masks |= mask
      if (mask === 5 && (column ??= x) !== x) return false
    }
    return masks !== 15
  }
  const placed = (dx: number, dy: number): Canvas => {
    const canvas = copyCanvas(document)
    canvas.scope(label.owner, () => {
      for (const row of label.rows) canvas.textBlock(row.x + dx, row.y + dy, row.text, { role: 'text', ...(label.color ? { color: label.color } : {}) })
    })
    return canvas
  }
  const width = right - left + 1, height = bottom - top + 1
  if (clear(0, 0, true)) {
    if (straight(0, 0)) return { drawing: placed(0, 0), admitted: true }
    // The preferred place covers a turn: the nearest place on the route's
    // own straight run instead, centred on one of its cells.
    const onRun = route.map(point => ({ x: point.x - Math.floor(width / 2) - left, y: point.y - Math.floor(height / 2) - top }))
      .sort((a, b) => Math.abs(a.x) + Math.abs(a.y) - Math.abs(b.x) - Math.abs(b.y) || a.y - b.y || a.x - b.x)
    for (const point of onRun) if (clear(point.x, point.y, true) && straight(point.x, point.y)) return { drawing: placed(point.x, point.y), admitted: true }
  }
  // These candidates depend on measured dimensions, not a search radius: even
  // a long label can sit immediately beside its own run. For each route cell,
  // align the nearest end or the preferred position along the adjacent face.
  const candidates = new Map<string, DrawingCoord>()
  const candidate = (x: number, y: number): void => {
    const point = { x: x - left, y: y - top }
    if (x >= 0 && y >= 0) candidates.set(`${point.x},${point.y}`, point)
  }
  for (const point of route) {
    for (const y of [clamp(top, point.y - height + 1, point.y), point.y, point.y - height + 1]) {
      candidate(point.x - width, y); candidate(point.x + 1, y)
    }
    for (const x of [clamp(left, point.x - width + 1, point.x), point.x, point.x - width + 1]) {
      candidate(x, point.y - height); candidate(x, point.y + 1)
    }
  }
  const adjacent = [...candidates.values()].sort((a, b) =>
    Math.abs(a.x) + Math.abs(a.y) - Math.abs(b.x) - Math.abs(b.y)
      || Math.abs(a.x) - Math.abs(b.x) || a.y - b.y || b.x - a.x)
  for (const point of adjacent) if (clear(point.x, point.y, false)) return { drawing: placed(point.x, point.y), admitted: true }
  // Bounded integer candidates nearest the authored route anchor. Prefer the
  // adjacent row before moving horizontally away from the relationship.
  for (let radius = 1; radius <= 24; radius++) for (let dx = 0; dx <= radius; dx++) {
    const dy = radius - dx
    for (const [x, y] of [[dx, -dy], [dx, dy], [-dx, -dy], [-dx, dy]]) if (clear(x!, y!, false)) return { drawing: placed(x!, y!), admitted: true }
  }
  // Let strict composition diagnose a genuinely unavailable local rectangle;
  // silently detaching a label elsewhere would misrepresent its relationship.
  return { drawing: placed(0, 0), admitted: false }
}

/** Admit actual route contributions, rather than guessed grid corridors.
 * Different units may cross perpendicularly; collinear ink and opaque markers
 * cannot stand for independent relationships at the same terminal cell. These
 * units share a cell incompatibly in their own layers, read before painting. */
function overlappingRouteUnits(graph: AsciiGraph, layers: readonly Canvas[][]): Set<AsciiEdge> {
  const edges = new Map(graph.edges.map(edge => [terminalEdgeOwner(graph, edge).id, edge]))
  // Cells are keyed by one number within the extent the layers will paint.
  let width = graph.canvas.width, height = graph.canvas.height
  for (const stage of layers) for (const layer of stage) { width = Math.max(width, layer.width); height = Math.max(height, layer.height) }
  const keyOf = (x: number, y: number): number => x >= 0 && y >= 0 && x < width && y < height ? y * width + x : -1
  // Most cells hold one unit; a cell takes a map once a second unit arrives.
  // A unit's first edge is kept inline; a set holds the edges after it.
  type Contribution = { unit: object | string; edge: AsciiEdge; edges?: Set<AsciiEdge>; mask: number; marker: boolean }
  const occupied = new Map<number, Contribution | Map<object | string, Contribution>>()
  // A layer's cells share its interned owner sets: resolve each set's edges once.
  let lastOwners: readonly TerminalOwner[] | undefined, ownerEdges: AsciiEdge[] = []
  for (const stage of layers) for (const layer of stage) layer.forEachCell((x, y, cell) => {
    const point = keyOf(x, y)
    if (cell.owners !== lastOwners) {
      lastOwners = cell.owners; ownerEdges = []
      for (const owner of cell.owners) {
        const edge = owner.kind === 'edge' ? edges.get(owner.id) : undefined
        if (edge) ownerEdges.push(edge)
      }
    }
    for (const edge of ownerEdges) {
      const unit = edge.bundle ?? edge.sharedTrunk ?? edge
      const slot = occupied.get(point)
      let previous = slot instanceof Map ? slot.get(unit) : slot?.unit === unit ? slot : undefined
      if (!previous) {
        previous = { unit, edge, mask: 0, marker: false }
        if (!slot) occupied.set(point, previous)
        else if (slot instanceof Map) slot.set(unit, previous)
        else occupied.set(point, new Map([[slot.unit, slot], [unit, previous]]))
      } else if (edge !== previous.edge) (previous.edges ??= new Set([previous.edge])).add(edge)
      previous.mask |= cell.stroke?.mask ?? 0
      previous.marker ||= cell.kind === 'marker'
    }
  })
  const conflicts = new Set<AsciiEdge>()
  for (const units of occupied.values()) {
    if (!(units instanceof Map)) continue
    let marker = false, horizontal = 0, vertical = 0
    for (const unit of units.values()) {
      marker ||= unit.marker
      if (unit.mask & 10) horizontal++
      if (unit.mask & 5) vertical++
    }
    for (const unit of units.values()) if (marker || horizontal > 1 && (unit.mask & 10) || vertical > 1 && (unit.mask & 5)) {
      for (const edge of unit.edges ?? [unit.edge]) conflicts.add(edge)
    }
  }
  return conflicts
}

/** Retained routes without their own connected visible path in the combined
 * paint, and the `overlapping` units (already conflicts, so not walked). */
function retainedRouteConflicts(graph: AsciiGraph, overlapping: ReadonlySet<AsciiEdge>, projected: Canvas): Set<AsciiEdge> {
  const edges = new Map(graph.edges.map(edge => [terminalEdgeOwner(graph, edge).id, edge]))
  // Cells are keyed by one number. Every layer lies inside the projection; a
  // probe outside it has no key, so it never matches an indexed cell.
  const width = projected.width, height = projected.height
  const keyOf = (x: number, y: number): number => x >= 0 && y >= 0 && x < width && y < height ? y * width + x : -1
  const conflicts = new Set<AsciiEdge>()
  // Logical adjacency does not prove a visible route: projection can leave
  // half-strokes in its interior or replace the final bend with a marker.
  // Index the actual combined paint once, preserving every shared owner,
  // then admit each retained route through its own cardinal glyph contacts.
  const routes = new Map<AsciiEdge, Map<number, number>>()
  projected.forEachCell((x, y, cell) => {
    // Arrowheads terminate at their tail; they are never transit junctions.
    if (cell.marker?.shape === 'arrow') return
    const ports = terminalCellConnections(cell)
    if (!ports) return
    for (const owner of cell.owners) {
      const edge = owner.kind === 'edge' ? edges.get(owner.id) : undefined
      if (!edge || edge.cellAllocation || overlapping.has(edge)) continue
      const cells = routes.get(edge) ?? new Map<number, number>()
      cells.set(keyOf(x, y), ports); routes.set(edge, cells)
    }
  })
  const normals = { T: [0, -1, 1, 4], R: [1, 0, 2, 8], B: [0, 1, 4, 1], L: [-1, 0, 8, 2] } as const
  const steps = Object.values(normals)
  const cards = graph.nodes.filter(node => node.drawing && node.drawingCoord).map(node => ({ ...node.drawingCoord!, width: node.drawing!.width, height: node.drawing!.height }))
  for (const [id, ports] of edgeRegionPorts(projected)) {
    const edge = edges.get(id)
    if (!edge || edge.cellAllocation || edge.style === 'invisible' || edge.markersOnly || overlapping.has(edge)) continue
    const start = ports?.find(port => port.end === 'start'), end = ports?.find(port => port.end === 'end')
    if (!start?.side || !end?.side) { conflicts.add(edge); continue }
    const [sx, sy, sourceOut, sourceContact] = normals[start.side], [tx, ty, , targetContact] = normals[end.side]
    // Both ends read one rule (markerOffset): a marker stands markerOffset
    // cells out from its face port. An arrowhead is never a transit cell, so
    // the route's own stroke must make contact toward the node from the cell
    // beyond an arrowhead, and from the cell beyond the face otherwise.
    const markerX = end.x + tx * (end.markerOffset ?? 1), markerY = end.y + ty * (end.markerOffset ?? 1)
    const startMarkerX = start.x + sx * (start.markerOffset ?? 1), startMarkerY = start.y + sy * (start.markerOffset ?? 1)
    let exit = keyOf(start.x + sx, start.y + sy), tip = keyOf(markerX, markerY)
    let sourceRequired = sourceContact
    const cells = routes.get(edge)
    const opposite = { T: 'B', R: 'L', B: 'T', L: 'R' } as const
    // A marker outside its face stands on neither node's card, and the two
    // ends never share one cell: a gap too narrow for both is a conflict.
    const outsideCards = (x: number, y: number) => !cards.some(card => x >= card.x && x < card.x + card.width && y >= card.y && y < card.y + card.height)
    if (edge.hasArrowStart && (start.markerOffset ?? 1) > 0 && !outsideCards(startMarkerX, startMarkerY)
      || edge.hasArrowEnd && (end.markerOffset ?? 1) > 0 && !outsideCards(markerX, markerY)
      || edge.hasArrowStart && edge.hasArrowEnd && startMarkerX === markerX && startMarkerY === markerY) { conflicts.add(edge); continue }
    const startArrow = edge.hasArrowStart && (!edge.startMarker || edge.startMarker === 'arrow')
    if (startArrow) {
      const marker = projected.cell(startMarkerX, startMarkerY)
      if (marker?.marker?.shape !== 'arrow' || marker.marker.direction !== opposite[start.side]) { conflicts.add(edge); continue }
      exit = keyOf(startMarkerX + sx, startMarkerY + sy)
    }
    if (edge.hasArrowEnd && (!edge.endMarker || edge.endMarker === 'arrow')) {
      const marker = projected.cell(markerX, markerY)
      if (marker?.marker?.shape !== 'arrow' || marker.marker.direction !== opposite[end.side]) { conflicts.add(edge); continue }
      // Two arrowheads in adjacent cells, each facing its own node, are the
      // whole route: no stroke lies between them to walk.
      if (startArrow && startMarkerX + sx === markerX && startMarkerY + sy === markerY && markerX + tx === startMarkerX && markerY + ty === startMarkerY) continue
      tip = keyOf(markerX + tx, markerY + ty)
      // A one-cell arrow can meet its source face directly. Only an actual
      // owned junction on that face can supply its tail, never an invented port.
      if (start.x + sx === markerX && start.y + sy === markerY && markerX + tx === start.x && markerY + ty === start.y && ((cells?.get(tip) ?? 0) & sourceOut)) { exit = tip; sourceRequired = sourceOut }
    }
    if (!((cells?.get(exit) ?? 0) & sourceRequired) || !((cells?.get(tip) ?? 0) & targetContact)) { conflicts.add(edge); continue }
    const queue = [exit], seen = new Set(queue)
    for (let index = 0; index < queue.length && !seen.has(tip); index++) {
      const key = queue[index]!, x = key % width, y = (key - x) / width, ports = cells!.get(key)!
      for (let side = 0; side < 4; side++) {
        const normal = steps[side]!
        if (!(ports & normal[2])) continue
        const next = keyOf(x + normal[0], y + normal[1])
        if (((cells!.get(next) ?? 0) & normal[3]) && !seen.has(next)) { seen.add(next); queue.push(next) }
      }
    }
    if (!seen.has(tip)) conflicts.add(edge)
  }
  // A retained route that runs along a container border reads as part of
  // the frame (containerBorderAxes); the closure routes it again.
  for (const [key, axes] of containerBorderAxes(graph)) {
    const comma = key.indexOf(','), x = Number(key.slice(0, comma)), y = Number(key.slice(comma + 1))
    const cell = projected.cell(x, y)
    if (cell?.kind !== 'stroke') continue
    cell.owners.forEach((owner, index) => {
      const edge = owner.kind === 'edge' ? edges.get(owner.id) : undefined
      if (!edge || edge.cellAllocation || conflicts.has(edge)) return
      const mask = terminalOwnedStrokeMask(cell, index), across = 15 & ~axes
      // An end's junction on the frame (both border ports and its own) and a
      // perpendicular crossing are not runs along it; a corner admits neither.
      if (axes !== 15 && (mask & axes) === axes && (mask & across) !== 0 && (mask & across) !== across) return
      if (mask & axes) conflicts.add(edge)
    })
  }
  for (const edge of overlapping) conflicts.add(edge)
  return conflicts
}

export function drawGraph(graph: AsciiGraph): Canvas {
  for (;;) {
    const result = drawGraphCandidate(graph)
    if (result instanceof Set) {
      if (!graph.reserveRouteUnits?.(result)) throw new Error('Terminal routing closure did not grow')
      continue
    }
    return result
  }
}

/** Each attempt is private. A closure expansion discards all geometry and
 * owner registrations before projecting the finite larger unit set. */
function drawGraphCandidate(graph: AsciiGraph): Canvas | Set<AsciiEdge> {
  const containerKind = graph.containerKind ?? 'subgraph'
  const document = graph.canvas
  const parentFor = new Map(graph.subgraphs.flatMap(group => group.nodes.map(node => [node.name, group.id] as const)))
  const regions = concurrencyRegionLayout(graph)
  for (const group of sortSubgraphsByDepth(graph.subgraphs)) {
    const owner = {
      id: group.id, kind: containerKind,
      ...(group.parent ? { parent: { id: group.parent.id, kind: containerKind } } : {}),
      members: [...group.nodes.filter(node => !node.containerAnchor && !node.seat && parentFor.get(node.name) === group.id).map(node => node.name), ...group.children.map(child => child.id)],
    }
    document.region(owner, regions.slots.get(group) ?? { x: group.minX, y: group.minY, width: group.maxX - group.minX + 1, height: group.maxY - group.minY + 1 })
    if (!group.concurrencyRegion && group.maxX > group.minX && group.maxY > group.minY) {
      document.overlay(drawSubgraphBox(group, graph).attribute(owner, { role: 'border' }), group.minX, group.minY)
      document.frame(owner, { x: group.minX, y: group.minY, width: group.maxX - group.minX + 1, height: group.maxY - group.minY + 1 })
    }
  }
  document.overlay(drawConcurrencyRegionSeparators(graph, regions, containerKind))
  for (const node of graph.nodes) {
    if (node.seat && !node.drawn && node.drawingCoord && node.drawing) {
      // A seat paints its annotations, as cards are painted: before any edge.
      paintSeat(document, node, graph)
      node.drawn = true
    } else if (!node.drawn && node.drawingCoord && node.drawing) {
      const owner = { id: node.name, kind: 'node' as const, ...(parentFor.has(node.name) ? { parent: { id: parentFor.get(node.name)!, kind: containerKind } } : {}) }
      const box = { x: node.drawingCoord.x, y: node.drawingCoord.y, width: node.drawing.width, height: node.drawing.height }, sides = drawnSides(node, graph)
      paintNodeBox(document, node, graph, node.drawing, box, { owner, paint: { role: 'border' } })
      // Only the box's size is read after this.
      node.drawing = node.drawing.blank()
      // A rectangle may leave authored sides open (`borders`); those sides
      // are openings of its frame, corners included.
      const openings: Array<{ x: number; y: number }> = []
      for (let x = box.x; x < box.x + box.width; x++) for (const [side, y] of [['t', box.y], ['b', box.y + box.height - 1]] as const) if (!sides.includes(side)) openings.push({ x, y })
      for (let y = box.y; y < box.y + box.height; y++) for (const [side, x] of [['l', box.x], ['r', box.x + box.width - 1]] as const) if (!sides.includes(side)) openings.push({ x, y })
      document.frame(owner, box, openings)
      node.drawn = true
    }
  }
  for (const group of graph.subgraphs) {
    if (group.nodes.length === 0 || group.concurrencyRegion) continue
    const [label, offset] = drawSubgraphLabel(group, graph, containerKind)
    document.overlay(label.attribute({ id: group.id, kind: containerKind }, { role: 'text' }), offset.x, offset.y)
  }
  const protectedCells = protectedGraphCells(document)

  // Global paint order remains explicit, while each layer stores touched cells only.
  const layers: Canvas[][] = Array.from({ length: 7 }, () => [])
  const edgeOwner = (edge: AsciiEdge) => terminalEdgeOwner(graph, edge)
  const edgeStyles = new Map(graph.edges.map(edge => [edgeOwner(edge).id, edge.inlineStyle]))
  const add = (stage: number, drawing: Canvas, owners: ReturnType<typeof edgeOwner> | ReturnType<typeof edgeOwner>[], role: CharRole): void => {
    const first = Array.isArray(owners) ? owners[0]! : owners
    const style = edgeStyles.get(first.id)
    const color = safeCssColor(role === 'text' ? style?.color ?? style?.stroke : style?.stroke)
    layers[stage]!.push(drawing.attribute(owners, { role, ...(color ? { color } : {}), ...(role === 'arrow' ? { kind: 'marker' as const } : {}) }))
  }
  const labels: GraphLabel[] = []
  const processed = new Set<EdgeBundle>()
  const collect = (edges: readonly AsciiEdge[]): void => {
    for (const edge of edges) {
      const owner = edgeOwner(edge)
      const label = planArrowLabel(graph, edge)
      if (label) labels.push(label)
      if (edge.bundle && edge.pathToJunction) {
        const bundle = edge.bundle
        recordGraphPorts(graph, edge, getNodeAttachmentPoint(graph, edge.from, edge.startDir), getNodeAttachmentPoint(graph, edge.to, edge.endDir))
        const [path, start, , , corners] = drawBundledEdgeSegment(graph, edge, bundle, protectedCells)
        add(0, path, owner, 'line'); add(1, corners, owner, 'corner')
        add(4, start, owner, 'junction')
        if (!processed.has(bundle)) {
          processed.add(bundle)
          const owners = bundle.edges.map(edgeOwner)
          const [shared, sharedCorners] = drawBundleSharedPath(graph, bundle, protectedCells)
          add(0, shared, owners, 'line'); add(1, sharedCorners, owners, 'corner')
          if (bundle.type === 'fan-in') add(3, drawBundleArrowhead(graph, bundle), owners, 'arrow')
          add(2, drawJunctionCharacter(graph, bundle), owners, 'junction')
        }
        if (bundle.type === 'fan-out' && edge.hasArrowEnd) add(3, drawBundledEdgeArrowhead(graph, edge), owner, 'arrow')
      } else {
        const [path, start, endHead, startHead, corners] = drawArrow(graph, edge, protectedCells)
        if (!edge.markersOnly) { add(0, path, owner, 'line'); add(1, corners, owner, 'corner'); add(4, start, owner, 'junction') }
        add(3, endHead, owner, 'arrow'); add(5, startHead, owner, 'arrow')
      }
    }
  }
  collect(graph.edges.filter(edge => !edge.cellAllocation))
  const trunks = new Map<string, AsciiEdge[]>()
  for (const edge of graph.edges) if (edge.sharedTrunk) {
    const members = trunks.get(edge.sharedTrunk) ?? []; members.push(edge); trunks.set(edge.sharedTrunk, members)
  }
  for (const junction of graph.trunkJunctions) {
    // Members share one style; a trunk that draws no line has no junction.
    const members = (trunks.get(junction.trunk) ?? []).filter(edge => edge.style !== 'invisible' && !edge.markersOnly)
    // The junction has an arm toward each neighbour its members' paths reach
    // it from or leave it for, and no other.
    const arms = members.reduce((mask, edge) => mask | junctionArms(edge.path, junction), 0)
    if (!members.length || !arms) continue
    const point = gridToDrawingCoord(graph, junction), drawing = document.blank()
    drawing.stroke(point.x, point.y, arms, { ascii: graph.config.useAscii })
    add(6, drawing, members.map(edgeOwner), 'junction')
  }
  const allocated = graph.edges.filter(edge => edge.cellAllocation)
  const retained = allocated.length ? document.blank() : document
  if (retained !== document) retained.overlay(document)
  // Overlapping units already reject this attempt, so its paint is read only
  // for the connectivity conflicts and its work charges.
  const overlapping = overlappingRouteUnits(graph, layers)
  if (overlapping.size) retained.discardDiagnostics()
  for (const stage of layers) for (const layer of stage) retained.overlay(layer)
  const conflicts = retainedRouteConflicts(graph, overlapping, retained)
  if (conflicts.size) return conflicts
  const retainedLabels: Canvas[] = []
  const retainedApproaches = graphPortApproaches(retained), retainedRoutes = graphLabelRoutes(retained, labels)
  for (const label of labels) {
    const planned = feasibleLabel(retained, label, retainedRoutes.get(label.owner.id) ?? [], retainedApproaches)
    if (!planned.admitted) return new Set(graph.edges.filter(edge => edgeOwner(edge).id === label.owner.id))
    retainedLabels.push(planned.drawing); retained.overlay(planned.drawing)
  }
  if (!allocated.length) return document
  labels.length = 0
  const affected = planAllocatedGraphRoutes(graph, protectedGraphCells(retained), retained)
  if (affected.size) return affected
  collect(allocated)
  for (let stage = 0; stage < layers.length; stage++) {
    for (const drawing of layers[stage]!) document.overlay(drawing)
  }
  for (const label of retainedLabels) document.overlay(label)
  // Index actual painted route ink once, including declared shared ownership.
  // Label placement must not consult stale grid paths after header detours.
  const labelRoutes = graphLabelRoutes(document, labels)
  const approaches = graphPortApproaches(document)
  for (const label of labels) document.overlay(feasibleLabel(document, label, labelRoutes.get(label.owner.id) ?? [], approaches).drawing)
  // Exhausting the bounded route search is an explicit projection, not a
  // missing marker that crashes serialization. Retain every authored
  // relationship in owned text; the collision diagnostic still fails strict
  // terminal certification.
  for (const edge of graph.edges) {
    if (!edge.cellRoute || edge.cellRoute.points.length || edge.style === 'invisible') continue
    const owner = edgeOwner(edge), feature = `graph.${owner.id}.route`
    const head = (start: boolean) => {
      if (!(start ? edge.hasArrowStart : edge.hasArrowEnd)) return ''
      const marker = start ? edge.startMarker : edge.endMarker
      return marker === 'circle' ? 'o' : marker === 'cross' ? 'x' : start ? '<' : '>'
    }
    const shaft = edge.style === 'dotted' ? '-.-' : edge.style === 'thick' ? '==' : '--'
    const summary = `${owner.from} ${head(true)}${shaft}${head(false)} ${owner.to}${edge.text ? ` : ${edge.text}` : ''}`
    document.textBlock(0, document.height, measuredText(summary), { owner, role: 'text' })
    document.projectMarkers(owner, feature)
    document.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature, message: 'No complete terminal route was allocated; the authored relationship is retained in an owned endpoint summary.' })
  }
  return document
}

/** The arms (up 1, right 2, down 4, left 8) a path of grid corners has at
 * `point`: toward each end of every segment that passes through it. */
function junctionArms(path: readonly GridCoord[], point: GridCoord): number {
  let arms = 0
  const toward = (to: GridCoord) => to.y < point.y ? 1 : to.x > point.x ? 2 : to.y > point.y ? 4 : to.x < point.x ? 8 : 0
  for (let index = 1; index < path.length; index++) {
    const from = path[index - 1]!, to = path[index]!
    const on = from.x === to.x
      ? point.x === from.x && point.y >= Math.min(from.y, to.y) && point.y <= Math.max(from.y, to.y)
      : point.y === from.y && point.x >= Math.min(from.x, to.x) && point.x <= Math.max(from.x, to.x)
    if (on) arms |= toward(from) | toward(to)
  }
  return arms
}
