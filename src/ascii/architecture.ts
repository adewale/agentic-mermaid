import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
// ============================================================================
// Spatial ASCII/Unicode renderer — architecture diagrams
//
// Projects the deterministic Architecture layout into terminal cells, then
// routes authored side/boundary endpoints through an obstacle grid. Groups,
// cards, junctions, labels, and connectors share one canvas; there is no
// detached endpoint edge list.
// ============================================================================

import { containerTitleCells, paintContainerTitle } from './container-title.ts'
import { layoutArchitectureDiagram } from '../architecture/layout.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import { parseArchitectureDiagram } from '../architecture/parser.ts'
import type {
  ArchitectureDiagram,
  ArchitectureEdge,
  ArchitectureEndpoint,
  PositionedArchitectureDiagram,
  PositionedArchitectureGroup,
} from '../architecture/types.ts'
import type { AsciiConfig, AsciiTheme, ColorMode, Direction, GridCoord } from './types.ts'
import { Up, Down, Left, Right, gridKey } from './types.ts'
import { mkCanvas } from './canvas.ts'
import { joinUnmarkedEnds } from './draw.ts'
import { type TerminalOwner } from './terminal-document.ts'
import { wrapText } from './wrap.ts'
import { DEFAULT_ASCII_THEME } from './ansi.ts'
import { getPath, mergePath } from './pathfinder.ts'
import { combinedOccupancy, fixedObstacles, OccupancyMap } from './occupancy.ts'
import { allocateFacePort, countFaceDemand, faceSize, facePortExtent, paintTerminalFrame } from './terminal-geometry.ts'
import { visualWidth } from './width.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { displayText, normalizeBrTags } from '../multiline-utils.ts'
import { oneRowDisplayText } from './multiline-utils.ts'
import { compareCodePointStrings } from '../shared/deterministic-order.ts'
import { terminalIds } from './identity.ts'
import { TERMINAL_CERTIFICATION_LIMITS } from './terminal-limits.ts'
import { AsciiWidthError } from './width-error.ts'
import { LayoutCertificationError } from '../layout/certification-error.ts'
import type { RenderOptions } from '../types.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'

interface CellBox {
  id: string
  kind: 'service' | 'junction' | 'group'
  parentId?: string
  x: number
  y: number
  width: number
  height: number
  labelLines: string[]
  icon?: string
  depth: number
  clearance?: Partial<Record<ArchitectureEndpoint['side'], number>>
}

interface ArchitectureAsciiOptions extends Pick<RenderOptions, 'graphLayout'> {
  maxWidth?: number
  targetWidth?: number
}

type Cardinal = 'N' | 'S' | 'E' | 'W'

const BASE_X_PIXELS_PER_CELL = 8
// The placement this adapter projects measures its text in cells, one
// cell BASE_X_PIXELS_PER_CELL wide, so the topology it hands over spaces
// labels by the width they take on the terminal and never moves when the
// SVG's font metrics change (official Architecture #3 doubled its projection
// to 209 columns at Inter advances; 109 at cell widths).
const TERMINAL_CELL_MEASUREMENT = createTextMeasurementExecution({ id: 'agentic-mermaid:terminal-cells', version: '1.0.0', measure: ({ text }) => visualWidth(text) * BASE_X_PIXELS_PER_CELL }, 'terminal')
const Y_PIXELS_PER_ROW = 24

type ArchitecturePlacement = (diagram: ArchitectureDiagram, options: RenderOptions) => PositionedArchitectureDiagram
let basaltPlacement: ArchitecturePlacement | undefined
/** Install Basalt's architecture placement (services, junctions, frames and
 * title, with no routes), loaded with the graph kit (basalt/graph-kit.ts).
 * While the graph-kit switch is off, cells project the current layout. */
export function installBasaltArchitecturePlacement(place: ArchitecturePlacement): void {
  basaltPlacement = place
}
const OUTER_MARGIN = 2
const BOX_GAP = 2

export function renderArchitectureTerminal(
  lines: string[],
  config: AsciiConfig,
  colorMode: ColorMode = 'none',
  theme: AsciiTheme = DEFAULT_ASCII_THEME,
  options: ArchitectureAsciiOptions = {},
): TerminalArtifact {
  const diagram = parseArchitectureDiagram(lines)
  diagram.title ??= config.title === undefined ? undefined : normalizeBrTags(config.title)
  const generated = terminalIds([...diagram.services.map(service => service.id), ...diagram.groups.map(group => group.id), ...diagram.junctions.map(junction => junction.id)])
  const positioned = withTextMeasurementExecution(TERMINAL_CELL_MEASUREMENT, () => (basaltGraphKitSelected() && basaltPlacement || layoutArchitectureDiagram)(diagram, options))
  const terminalBudget = options.targetWidth ?? options.maxWidth ?? config.targetWidth ?? config.maxWidth
  const endpointId = (endpoint: ArchitectureEndpoint): string => endpoint.boundary === 'group' ? diagram.services.find(service => service.id === endpoint.id)?.parentId ?? endpoint.id : endpoint.id
  const faceDemand = countFaceDemand(diagram.edges.flatMap(edge => [edge.source, edge.target].map(endpoint => ({ id: endpointId(endpoint), side: endpoint.side }))))
  const minimum = (id: string) => faceSize(faceDemand.get(id))
  // The box an endpoint attaches to: a group boundary is its service's parent.
  const endpointBoxId = (endpoint: ArchitectureEndpoint): string | undefined => {
    const service = diagram.services.find(item => item.id === endpoint.id)
    if (endpoint.boundary === 'group') return service?.parentId
    return service || diagram.junctions.some(item => item.id === endpoint.id) ? endpoint.id : undefined
  }
  // Each endpoint's slot on its face, in authored edge order.
  const portCursors = new Map<string, number>()
  const portSlots = diagram.edges.map(edge => {
    const source = endpointBoxId(edge.source), target = endpointBoxId(edge.target)
    if (source === undefined || target === undefined) return undefined
    const slot = (id: string, side: ArchitectureEndpoint['side']) => {
      const key = `${id}:${side}`, index = portCursors.get(key) ?? 0
      portCursors.set(key, index + 1)
      return index
    }
    return { start: slot(source, edge.source.side), end: slot(target, edge.target.side) }
  })
  const facePort = (box: CellBox, side: ArchitectureEndpoint['side'], index: number): GridCoord => {
    const count = faceDemand.get(box.id)?.[side] ?? 1
    // A group title sits just inside the top border. Attach beyond its
    // complete display width, so the route's first step clears it.
    const header = box.kind === 'group' && side === 'T' ? Math.max(0, ...containerTitleCells('group', box, box.labelLines).map(cell => cell.x + visualWidth(cell.line) + 1 - box.x)) : 0
    return allocateFacePort(header ? { ...box, x: box.x + header, width: box.width - header } : box, side, index, count)
  }
  const allPixelBounds = [
    ...positioned.services.map(item => ({ x: item.x, right: item.x + item.width })),
    ...positioned.junctions.map(item => ({ x: item.x, right: item.x + item.width })),
    ...flattenGroups(positioned.groups).map(item => ({ x: item.x, right: item.x + item.width })),
  ]
  const minPixelX = allPixelBounds.length > 0 ? Math.min(...allPixelBounds.map(item => item.x)) : 0
  const maxPixelX = allPixelBounds.length > 0 ? Math.max(...allPixelBounds.map(item => item.right)) : 1
  const minPixelY = Math.min(
    0,
    ...positioned.services.map(item => item.y),
    ...positioned.junctions.map(item => item.y),
    ...flattenGroups(positioned.groups).map(item => item.y),
  )
  // Positions round to the nearest cell and widths round upward. Reserve
  // both possible rounding cells before projecting the pixel topology.
  const leftMargin = terminalBudget === undefined ? OUTER_MARGIN : 1
  const usableBudget = terminalBudget === undefined ? Infinity : Math.max(8, terminalBudget - OUTER_MARGIN - 2)
  const xScale = Math.max(BASE_X_PIXELS_PER_CELL, (maxPixelX - minPixelX) / usableBudget)
  const titleLines = positioned.title ? wrapText(displayText(positioned.title.text), terminalBudget) : []
  const titleRows = titleLines.length ? titleLines.length + 1 : 0
  const aligned = diagram.alignments.length > 0
  const pixelItems = aligned ? [...positioned.services, ...positioned.junctions] : []
  // Quantize each complete authored fixed-axis component once, including
  // overlapping directives, rather than rounding its members independently.
  const centerCoordinates = (axis: 'row' | 'column'): Map<string, number> => {
    const links = new Map<string, string>()
    const find = (id: string): string => {
      let root = id
      while (links.has(root)) root = links.get(root)!
      while (id !== root) { const next = links.get(id)!; links.set(id, root); id = next }
      return root
    }
    for (const alignment of diagram.alignments) if (alignment.axis === axis) for (const id of alignment.members.slice(1)) {
      const a = find(alignment.members[0]!), b = find(id)
      if (a !== b) links.set(b, a)
    }
    const centers = new Map<string, number>()
    for (const item of pixelItems) {
      const root = find(item.id), value = axis === 'row' ? item.y + item.height / 2 : item.x + item.width / 2
      centers.set(root, Math.min(centers.get(root) ?? Infinity, value))
    }
    return new Map(pixelItems.map(item => [item.id, centers.get(find(item.id))!]))
  }
  const rowCenters = aligned ? centerCoordinates('row') : undefined
  const columnCenters = aligned ? centerCoordinates('column') : undefined
  const projectBoxes = (expansion: number) => {
    let originX = leftMargin, originY = OUTER_MARGIN + titleRows
    const projectX = (x: number): number => originX + Math.round((x - minPixelX) * expansion / xScale)
    const projectY = (y: number): number => originY + Math.round((y - minPixelY) * expansion / Y_PIXELS_PER_ROW)
    const serviceBoxes = new Map<string, CellBox>()
    for (const service of positioned.services) {
      const labelLines = serviceLabelLines(service.label, service.icon, service.iconText).flatMap(line => wrapText(line, terminalBudget ? Math.max(1, terminalBudget - 8) : undefined))
      const contentWidth = Math.max(1, ...labelLines.map(visualWidth))
      serviceBoxes.set(service.id, {
        id: service.id,
        kind: 'service',
        parentId: service.parentId,
        x: projectX(service.x),
        y: projectY(service.y),
        width: Math.max(contentWidth + 2, Math.ceil(service.width / xScale), 5, minimum(service.id).width),
        height: Math.max(labelLines.length + 2, Math.ceil(service.height / Y_PIXELS_PER_ROW) + 1, 3, minimum(service.id).height),
        labelLines,
        icon: service.icon,
        depth: groupDepth(diagram, service.parentId) + 1,
      })
    }

    const junctionBoxes = new Map<string, CellBox>()
    for (const junction of positioned.junctions) {
      const mark = config.useAscii ? '(*)' : '◉'
      const label = `${mark} ${junction.id}`
      junctionBoxes.set(junction.id, {
        id: junction.id,
        kind: 'junction',
        parentId: junction.parentId,
        x: projectX(junction.x),
        y: projectY(junction.y),
        width: Math.max(visualWidth(label) + 2, minimum(junction.id).width),
        height: Math.max(3, minimum(junction.id).height),
        labelLines: [label],
        depth: groupDepth(diagram, junction.parentId) + 1,
      })
    }

    if (aligned) {
      for (const item of [...positioned.services, ...positioned.junctions]) {
        const box = serviceBoxes.get(item.id) ?? junctionBoxes.get(item.id)!
        box.x = projectX(columnCenters!.get(item.id)!) - Math.floor((box.width - 1) / 2)
        box.y = projectY(rowCenters!.get(item.id)!) - Math.floor((box.height - 1) / 2)
      }
      // Keep every child and its later containing frame in the same translation.
      const nodes = [...serviceBoxes.values(), ...junctionBoxes.values()]
      const shiftX = Math.max(0, OUTER_MARGIN - Math.min(Infinity, ...nodes.map(box => box.x)))
      const shiftY = Math.max(0, OUTER_MARGIN + titleRows - Math.min(Infinity, ...nodes.map(box => box.y)))
      originX += shiftX; originY += shiftY
      for (const box of nodes) { box.x += shiftX; box.y += shiftY }
    }

    const groupBoxes = buildGroupBoxes(
      diagram,
      positioned.groups,
      serviceBoxes,
      junctionBoxes,
      projectX,
      projectY,
      xScale / expansion,
      terminalBudget,
      Y_PIXELS_PER_ROW / expansion,
    )
    for (const group of groupBoxes.values()) {
      const topDemand = faceDemand.get(group.id)?.T ?? 0
      group.width = Math.max(group.width, minimum(group.id).width, topDemand ? visualWidth(group.labelLines[0] ?? '') + 4 + 2 * facePortExtent(topDemand) : 0)
      group.height = Math.max(group.height, minimum(group.id).height)
    }
    const allBoxes = [...groupBoxes.values(), ...serviceBoxes.values(), ...junctionBoxes.values()]
    for (const edge of diagram.edges) for (const [endpoint, arrow] of [[edge.source, edge.hasArrowStart], [edge.target, edge.hasArrowEnd]] as const) {
      const box = allBoxes.find(box => box.id === endpointId(endpoint))
      if (box) { box.clearance ??= {}; box.clearance[endpoint.side] = Math.max(box.clearance[endpoint.side] ?? 0, arrow ? 2 : 1) }
    }
    settleArchitectureBoxes(allBoxes)
    const boxById = new Map([...serviceBoxes, ...junctionBoxes, ...groupBoxes])
    reserveLabelColumns(allBoxes, diagram.edges.flatMap((edge, index) => {
      const slots = portSlots[index], source = boxById.get(endpointBoxId(edge.source) ?? ''), target = boxById.get(endpointBoxId(edge.target) ?? '')
      return edge.label && slots && source && target ? [{
        width: visualWidth(`[${oneRowDisplayText(edge.label)}]`),
        source, target, sides: `${edge.source.side}${edge.target.side}`,
        ports: () => [facePort(source, edge.source.side, slots.start), facePort(target, edge.target.side, slots.end)] as const,
      }] : []
    }))
    return { serviceBoxes, junctionBoxes, groupBoxes, allBoxes }
  }
  let expansion = 1
  let projection = projectBoxes(expansion)
  const losesAlignment = (): boolean => {
    const byId = new Map([...projection.serviceBoxes, ...projection.junctionBoxes])
    return diagram.alignments.some(alignment => {
      const centers = alignment.members.map(id => {
        const box = byId.get(id)!
        return alignment.axis === 'row' ? box.y + (box.height - 1) / 2 : box.x + (box.width - 1) / 2
      })
      return Math.max(...centers) - Math.min(...centers) > 0.5
    })
  }
  while (aligned && losesAlignment()) {
    // Text and marker envelopes can exceed their pixel-to-cell footprint.
    // Re-space the same positioned model before painting; never move one
    // aligned member to an unrelated row or reset a final certificate.
    expansion *= 2
    const width = Math.max(1, ...projection.allBoxes.map(box => right(box) + 1))
    if (terminalBudget !== undefined && width > terminalBudget) throw new AsciiWidthError(terminalBudget, width, 'architecture', 'MINIMUM_GEOMETRY')
    if (!Number.isSafeInteger(expansion) || expansion > TERMINAL_CERTIFICATION_LIMITS.maxOperations || projection.allBoxes.some(box => !Number.isSafeInteger(box.x + box.width) || !Number.isSafeInteger(box.y + box.height))) throw new LayoutCertificationError([{ strategy: 'architecture-terminal-alignment', violations: ['aligned cell projection exceeds its allocation bound'] }])
    projection = projectBoxes(expansion)
    const rightmost = Math.max(1, ...projection.allBoxes.map(box => right(box) + 1))
    const bottommost = Math.max(1, ...projection.allBoxes.map(box => bottom(box) + 1))
    if (!Number.isSafeInteger(rightmost * bottommost) || rightmost * bottommost > TERMINAL_CERTIFICATION_LIMITS.maxOperations) throw new LayoutCertificationError([{ strategy: 'architecture-terminal-alignment', violations: ['aligned cell projection exceeds its allocation bound'] }])
  }
  if (expansion > 1 && terminalBudget !== undefined) {
    const width = Math.max(1, ...projection.allBoxes.map(box => right(box) + 1))
    if (width > terminalBudget) throw new AsciiWidthError(terminalBudget, width, 'architecture', 'MINIMUM_GEOMETRY')
  }
  const { serviceBoxes, junctionBoxes, groupBoxes, allBoxes } = projection
  // Crop empty leading geometry before emission so ownership and text coordinates
  // never require reparsing/stripping a serialized result.
  const top = positioned.title ? 0 : Math.min(Infinity, ...allBoxes.map(box => box.y))
  if (Number.isFinite(top) && top > 4) for (const box of allBoxes) box.y -= top - 4
  const dx = Math.max(0, ...allBoxes.map(box => (box.clearance?.L ?? 0) - box.x))
  const dy = Math.max(0, ...allBoxes.map(box => (box.clearance?.T ?? 0) - box.y))
  for (const box of allBoxes) { box.x += dx; box.y += dy }
  const maxRight = Math.max(OUTER_MARGIN + 1, ...titleLines.map(line => visualWidth(line) + OUTER_MARGIN * 2), ...allBoxes.map(right))
  const maxBottom = Math.max(OUTER_MARGIN + titleRows + 1, ...allBoxes.map(bottom))
  const canvas = mkCanvas(maxRight + OUTER_MARGIN + 8, maxBottom + OUTER_MARGIN + 5)
  let activeOwner: TerminalOwner | undefined
  const writeText = (at: GridCoord, value: string, _overwrite = true): void => {
    canvas.textBlock(at.x, at.y, value, { owner: activeOwner, role: 'text', kind: 'text' })
  }

  if (positioned.title) {
    activeOwner = canvas.element({ id: 'title', kind: 'label' })
    canvas.scope(activeOwner, () => titleLines.forEach((line, y) => {
      const x = Math.max(OUTER_MARGIN, Math.floor((maxRight - visualWidth(line)) / 2))
      writeText({ x, y }, line, true)
    }))
  }

  // Containers form the background layer. Deeper groups draw after parents.
  for (const group of [...groupBoxes.values()].sort((a, b) => a.depth - b.depth || compareCodePointStrings(a.id, b.id))) {
    activeOwner = canvas.element({ id: group.id, kind: 'group', parent: group.parentId === undefined ? undefined : { id: group.parentId, kind: 'group' }, members: [...groupBoxes.values(), ...serviceBoxes.values(), ...junctionBoxes.values()].filter(box => box.parentId === group.id).map(box => box.id) })
    canvas.region(activeOwner, { x: group.x, y: group.y, width: group.width, height: group.height })
    drawFramedBox(group, true)
  }

  const connections = new OccupancyMap<Set<Cardinal>>()
  const markerCells: Array<{ point: GridCoord; side: ArchitectureEndpoint['side']; owner: TerminalOwner }> = []
  const edgePaths: Array<{ edge: ArchitectureEdge; points: GridCoord[]; owner: TerminalOwner }> = []
  const joins: Array<{ owner: TerminalOwner; port: GridCoord & { side: ArchitectureEndpoint['side'] } }> = []
  const connectionOwners = new Map<string, Map<string, { owner: TerminalOwner; dirs: Set<Cardinal> }>>()
  // Reserve every occurrence before routing: a later endpoint marker must not
  // overwrite an earlier shaft that happened to cross its allocated cell.
  const allocated = diagram.edges.map((edge, index) => {
    const source = endpointBox(edge.source), target = endpointBox(edge.target), slots = portSlots[index]
    return source && target && slots ? {
      source, target,
      start: facePort(source, edge.source.side, slots.start),
      end: facePort(target, edge.target.side, slots.end),
    } : undefined
  })
  straightenFacingPorts(diagram.edges, allocated, lineBlocked)
  const outward = (port: GridCoord, side: ArchitectureEndpoint['side']) => ({ x: port.x + (side === 'R' ? 1 : side === 'L' ? -1 : 0), y: port.y + (side === 'B' ? 1 : side === 'T' ? -1 : 0) })
  const reservedPorts = allocated.flatMap((ports, index) => {
    const edge = diagram.edges[index]!
    return ports ? [ports.start, ...(edge.hasArrowStart ? [outward(ports.start, edge.source.side)] : []), ports.end, ...(edge.hasArrowEnd ? [outward(ports.end, edge.target.side)] : [])] : []
  })
  const cards = fixedObstacles(reservedPorts.length ? [...serviceBoxes.values(), ...junctionBoxes.values()] : [])
  const unrouted: Array<{ owner: TerminalOwner; edge: ArchitectureEdge }> = []

  for (const [edgeIndex, edge] of diagram.edges.entries()) {
    const owner = canvas.element({ id: generated(`edge:${edgeIndex}`), kind: 'edge', from: edge.source.id, to: edge.target.id, route: 'connected' })
    activeOwner = owner
    const ports = allocated[edgeIndex]
    if (!ports) {
      unrouted.push({ owner, edge })
      canvas.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `architecture.${owner.id}.endpoint`, message: 'An Architecture endpoint has no allocated service, junction or group boundary; the complete relationship is retained in an owned endpoint summary.' })
      continue
    }
    const { source, target, start, end } = ports
    canvas.port(owner, { nodeId: edge.source.id, ...(edge.source.boundary === 'group' ? { boundary: { id: source.id, kind: 'group' as const } } : {}), x: start.x, y: start.y, side: edge.source.side, end: 'start' })
    canvas.port(owner, { nodeId: edge.target.id, ...(edge.target.boundary === 'group' ? { boundary: { id: target.id, kind: 'group' as const } } : {}), x: end.x, y: end.y, side: edge.target.side, end: 'end' })
    const inward = { T: 'B', B: 'T', L: 'R', R: 'L' } as const
    canvas.expectMarkers(owner, 'start', edge.hasArrowStart ? [{ shape: 'arrow', direction: inward[edge.source.side], ascii: config.useAscii }] : [])
    canvas.expectMarkers(owner, 'end', edge.hasArrowEnd ? [{ shape: 'arrow', direction: inward[edge.target.side], ascii: config.useAscii }] : [])
    const frames: CellBox[] = []
    const startExit = outward(start, edge.source.side), endExit = outward(end, edge.target.side)
    const ownContacts = new Set([start, end, ...(edge.hasArrowStart ? [startExit] : []), ...(edge.hasArrowEnd ? [endExit] : [])].map(gridKey))
    const obstacles = combinedOccupancy(cards, obstacleGrid(edge, frames, reservedPorts.filter(port => !ownContacts.has(gridKey(port)))))
    // getPath starts on the source and admits the target even when occupied.
    // Both always contribute to its bounds, so neither needs deleting here.
    const separated = combinedOccupancy(obstacles, connections)
    const same = (a: GridCoord, b: GridCoord) => a.x === b.x && a.y === b.y
    // A route crosses a permeable group frame perpendicularly where it enters
    // or leaves, never at a corner; a step along its border, or one that
    // enters or leaves a corner cell, would read as part of the frame.
    const corner = (point: GridCoord, box: CellBox): boolean => (point.x === box.x || point.x === right(box)) && (point.y === box.y || point.y === bottom(box))
    const alongFrame = (a: GridCoord, b: GridCoord): boolean => frames.some(box => corner(a, box) || corner(b, box) || (a.y === b.y
      ? (a.y === box.y || a.y === bottom(box)) && Math.min(a.x, b.x) >= box.x && Math.max(a.x, b.x) <= right(box)
      : (a.x === box.x || a.x === right(box)) && Math.min(a.y, b.y) >= box.y && Math.max(a.y, b.y) <= bottom(box)))
    const endpointStep = (a: GridCoord, b: GridCoord): boolean => !alongFrame(a, b) && (!same(a, start) || !edge.hasArrowStart || same(b, startExit)) && (!same(b, end) || !edge.hasArrowEnd || same(a, endExit))
    const crossingStep = (a: GridCoord, b: GridCoord): boolean => endpointStep(a, b) && [a, b].every(point => {
      const dirs = connections.get(gridKey(point))
      if (!dirs) return true
      // A foreign run can be crossed perpendicularly; sharing its shaft or
      // turning on its corner would make unrelated relationships join.
      return dirs.size === 2 && (a.x === b.x
        ? dirs.has('E') && dirs.has('W')
        : dirs.has('N') && dirs.has('S'))
    })
    const cells = (rule: (a: GridCoord, b: GridCoord) => boolean) => (ax: number, ay: number, bx: number, by: number): boolean => rule({ x: ax, y: ay }, { x: bx, y: by })
    const found = same(start, end) ? null : getPath(separated, start, end, preferredDirection(edge.source.side), cells(endpointStep)) ?? getPath(obstacles, start, end, preferredDirection(edge.source.side), cells(crossingStep))
    if (!found) {
      unrouted.push({ owner, edge })
      canvas.projectMarkers(owner, `architecture.${owner.id}.route`)
      canvas.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `architecture.${owner.id}.route`, message: 'No obstacle-free route was found for the authored Architecture ports; the complete relationship is retained in an owned endpoint summary.' })
      continue
    }
    const path = mergePath(found)
    edgePaths.push({ edge, points: path, owner })
    const towardBox: Record<ArchitectureEndpoint['side'], Cardinal> = { T: 'S', R: 'W', B: 'N', L: 'E' }
    addDirection(start, towardBox[edge.source.side]); addDirection(end, towardBox[edge.target.side])
    for (let index = 1; index < path.length; index++) addConnection(path[index - 1]!, path[index]!)
    if (edge.hasArrowStart) markerCells.push({ point: start, side: edge.source.side, owner })
    else joins.push({ owner, port: { ...start, side: edge.source.side } })
    if (edge.hasArrowEnd) markerCells.push({ point: end, side: edge.target.side, owner })
    else joins.push({ owner, port: { ...end, side: edge.target.side } })
  }

  for (const key of connections.keys()) {
    const comma = key.indexOf(',')
    const x = Number(key.slice(0, comma))
    const y = Number(key.slice(comma + 1))
    for (const { owner, dirs: ownedDirs } of connectionOwners.get(key)?.values() ?? []) {
      activeOwner = owner
      const bits: Record<Cardinal, number> = { N: 1, E: 2, S: 4, W: 8 }
      const mask = [...ownedDirs].reduce((value, direction) => value | bits[direction], 0)
      canvas.stroke(x, y, mask, { owner, role: ownedDirs.size > 2 ? 'junction' : 'line', ascii: config.useAscii })
    }
  }
  for (const marker of markerCells) {
    const toward: Record<ArchitectureEndpoint['side'], ArchitectureEndpoint['side']> = { T: 'B', B: 'T', L: 'R', R: 'L' }
    canvas.marker(marker.point.x, marker.point.y, { shape: 'arrow', direction: toward[marker.side], ascii: config.useAscii }, { owner: marker.owner, role: 'arrow' })
  }

  const labelBoxes: CellBox[] = []
  for (const { edge, points, owner } of edgePaths) {
    activeOwner = owner
    if (!edge.label) continue
    const text = `[${oneRowDisplayText(edge.label)}]`
    // Every drawn route cell is ink a label must not cover, its own included.
    const placement = placeEdgeLabel(text, points, [...allBoxes, ...labelBoxes], connections)
    writeText(placement, text, true)
    labelBoxes.push({
      id: `edge-label-${labelBoxes.length}`,
      kind: 'junction',
      x: placement.x,
      y: placement.y,
      width: visualWidth(text),
      height: 1,
      labelLines: [text],
      depth: 0,
    })
  }

  // Cards and junction labels are the foreground layer.
  for (const service of serviceBoxes.values()) {
    activeOwner = canvas.element({ id: service.id, kind: 'node', parent: service.parentId === undefined ? undefined : { id: service.parentId, kind: 'group' } })
    canvas.region(activeOwner, { x: service.x, y: service.y, width: service.width, height: service.height })
    drawFramedBox(service, false)
  }
  for (const junction of junctionBoxes.values()) {
    activeOwner = canvas.element({ id: junction.id, kind: 'node', parent: junction.parentId === undefined ? undefined : { id: junction.parentId, kind: 'group' } })
    canvas.region(activeOwner, { x: junction.x, y: junction.y, width: junction.width, height: junction.height })
    drawFramedBox(junction, false)
  }
  joinUnmarkedEnds(canvas, joins, config.useAscii)

  for (const { owner, edge } of unrouted) {
    const summary = `${edge.source.id}${edge.source.boundary === 'group' ? '{group}' : ''}:${edge.source.side} ${edge.hasArrowStart ? '<' : ''}--${edge.hasArrowEnd ? '>' : ''} ${edge.target.side}:${edge.target.id}${edge.target.boundary === 'group' ? '{group}' : ''}${edge.label ? ` : ${oneRowDisplayText(edge.label)}` : ''}`
    for (const line of wrapText(summary, terminalBudget)) canvas.text(0, canvas.height, line, { owner, role: 'text', kind: 'text' })
  }
  return terminalArtifact(canvas, { colorMode, theme, trimEnd: true })

  function endpointBox(endpoint: ArchitectureEndpoint): CellBox | undefined {
    if (endpoint.boundary === 'group') {
      const service = serviceBoxes.get(endpoint.id)
      return service?.parentId ? groupBoxes.get(service.parentId) : undefined
    }
    return serviceBoxes.get(endpoint.id) ?? junctionBoxes.get(endpoint.id)
  }

  /** The innermost group around the box an endpoint attaches to. A
   * group-boundary endpoint attaches outside its group's frame, so the route
   * lies in that group's parent: the group itself is an obstacle it must not
   * re-enter through its own face or run along. */
  function enclosingGroup(endpoint: ArchitectureEndpoint): string | undefined {
    const parentId = diagram.services.find(service => service.id === endpoint.id)?.parentId ?? diagram.junctions.find(junction => junction.id === endpoint.id)?.parentId
    return endpoint.boundary === 'group' ? diagram.groups.find(group => group.id === parentId)?.parentId : parentId
  }

  /** Cells a route may not enter, and (into `frames`) the permeable frames
   * of the groups enclosing the endpoints' boxes, which it may only cross. */
  function obstacleGrid(edge: ArchitectureEdge, frames: CellBox[], ports: GridCoord[]) {
    const blocked: CellBox[] = []
    const excludedGroups = new Set<string>()
    const addAncestors = (parentId: string | undefined): void => {
      let current = parentId
      while (current) {
        if (excludedGroups.has(current)) break
        excludedGroups.add(current)
        current = diagram.groups.find(group => group.id === current)?.parentId
      }
    }
    addAncestors(enclosingGroup(edge.source))
    addAncestors(enclosingGroup(edge.target))

    for (const box of groupBoxes.values()) {
      // Endpoint ancestors are permeable frames, but their complete headers
      // remain obstacles just like a service label.
      if (excludedGroups.has(box.id)) {
        frames.push(box)
        blocked.push({ ...box, height: 1 })
        for (const cell of containerTitleCells('group', box, box.labelLines)) blocked.push({ ...box, x: cell.x - 1, y: cell.y, width: visualWidth(cell.line) + 2, height: 1 })
      } else blocked.push(box)
    }
    return fixedObstacles(blocked, ports)
  }

  /** Whether a straight run for `edge` along row (column) `line`, over
   * `from`..`to` on the other axis, would meet a cell obstacleGrid closes or
   * run along one of its permeable frames: a card, a group that holds
   * neither endpoint, an endpoint ancestor's top row, title or border. */
  function lineBlocked(edge: ArchitectureEdge, horizontal: boolean, line: number, from: number, to: number): boolean {
    const ancestors = new Set<string>()
    for (const endpoint of [edge.source, edge.target]) {
      let current = enclosingGroup(endpoint)
      while (current && !ancestors.has(current)) { ancestors.add(current); current = diagram.groups.find(group => group.id === current)?.parentId }
    }
    const run = horizontal ? rectangleFromSize(from, line, to - from + 1, 1) : rectangleFromSize(line, from, 1, to - from + 1)
    return allBoxes.some(box => {
      if (!boxesOverlap(run, cellRectangle(box))) return false
      if (box.kind !== 'group' || !ancestors.has(box.id)) return true
      return line === (horizontal ? box.y : box.x) || line === (horizontal ? bottom(box) : right(box))
        || boxesOverlap(run, rectangleFromSize(box.x, box.y, box.width, 1))
        || containerTitleCells('group', box, box.labelLines).some(cell => boxesOverlap(run, rectangleFromSize(cell.x - 1, cell.y, visualWidth(cell.line) + 2, 1)))
    })
  }

  function addConnection(a: GridCoord, b: GridCoord): void {
    const dx = Math.sign(b.x - a.x)
    const dy = Math.sign(b.y - a.y)
    let current = { ...a }
    while (current.x !== b.x || current.y !== b.y) {
      const next = { x: current.x + dx, y: current.y + dy }
      const forward: Cardinal = dx > 0 ? 'E' : dx < 0 ? 'W' : dy > 0 ? 'S' : 'N'
      const backward: Cardinal = dx > 0 ? 'W' : dx < 0 ? 'E' : dy > 0 ? 'N' : 'S'
      addDirection(current, forward)
      addDirection(next, backward)
      current = next
    }
  }

  function addDirection(point: GridCoord, direction: Cardinal): void {
    const key = gridKey(point)
    const owners = connectionOwners.get(key) ?? new Map<string, { owner: TerminalOwner; dirs: Set<Cardinal> }>()
    if (activeOwner) {
      const route = owners.get(activeOwner.id) ?? { owner: activeOwner, dirs: new Set<Cardinal>() }
      route.dirs.add(direction)
      owners.set(activeOwner.id, route)
    }
    connectionOwners.set(key, owners)
    const dirs = connections.get(key) ?? new Set<Cardinal>()
    dirs.add(direction)
    connections.set(key, dirs)
  }

  function drawFramedBox(box: CellBox, group: boolean): void {
    paintTerminalFrame(canvas, box, activeOwner!, config.useAscii, !group)

    if (group) {
      paintContainerTitle(canvas, 'group', box, box.labelLines, activeOwner!)
      return
    }
    const startY = box.y + Math.max(1, Math.floor((box.height - box.labelLines.length) / 2))
    for (let index = 0; index < box.labelLines.length; index++) {
      const label = box.labelLines[index]!
      const x = box.x + Math.max(1, Math.floor((box.width - visualWidth(label)) / 2))
      writeText({ x, y: startY + index }, label, true)
    }
  }
}

/** An icon's name before the label it marks, `[icon] label`, read by both
 * services and groups so an icon is spelled one way. */
function iconLabel(icon: string | undefined, text: string): string {
  return icon ? `[${icon}]${text ? ` ${text}` : ''}` : text
}

function serviceLabelLines(label: string, icon: string | undefined, iconText?: string): string[] {
  const lines = displayText(label).split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const out = lines.length > 0 ? lines : ['']
  out[0] = iconLabel(icon, out[0]!)
  if (iconText !== undefined) out.unshift(...iconText.split('\n'))
  return out
}

function flattenGroups(groups: PositionedArchitectureGroup[]): PositionedArchitectureGroup[] {
  const out: PositionedArchitectureGroup[] = []
  const visit = (group: PositionedArchitectureGroup): void => {
    out.push(group)
    for (const child of group.children) visit(child)
  }
  for (const group of groups) visit(group)
  return out
}

function groupDepth(diagram: ArchitectureDiagram, id: string | undefined): number {
  let depth = 0
  let current = id
  while (current) {
    depth++
    current = diagram.groups.find(group => group.id === current)?.parentId
  }
  return depth
}

function buildGroupBoxes(
  diagram: ArchitectureDiagram,
  positionedGroups: PositionedArchitectureGroup[],
  services: Map<string, CellBox>,
  junctions: Map<string, CellBox>,
  projectX: (x: number) => number,
  projectY: (y: number) => number,
  xScale: number,
  terminalBudget?: number,
  yScale = Y_PIXELS_PER_ROW,
): Map<string, CellBox> {
  const positioned = new Map(flattenGroups(positionedGroups).map(group => [group.id, group]))
  const boxes = new Map<string, CellBox>()
  const ordered = [...diagram.groups].sort((a, b) => groupDepth(diagram, b.id) - groupDepth(diagram, a.id))
  for (const group of ordered) {
    const source = positioned.get(group.id)!
    const labelLines = wrapText(iconLabel(group.icon, displayText(group.label)), terminalBudget ? Math.max(1, terminalBudget - 8) : undefined)
    let x = projectX(source.x)
    let y = projectY(source.y)
    let width = Math.max(8, ...labelLines.map(line => visualWidth(line) + 4), Math.ceil(source.width / xScale))
    let height = Math.max(labelLines.length + BOX_GAP + 3, Math.ceil(source.height / yScale) + 1)
    const children = [
      ...[...services.values()].filter(child => child.parentId === group.id),
      ...[...junctions.values()].filter(child => child.parentId === group.id),
      ...[...boxes.values()].filter(child => child.parentId === group.id),
    ]
    if (children.length > 0) {
      const childLeft = Math.min(...children.map(child => child.x))
      const childTop = Math.min(...children.map(child => child.y))
      const childRight = Math.max(...children.map(right))
      const childBottom = Math.max(...children.map(bottom))
      const newX = Math.min(x, childLeft - BOX_GAP)
      const newY = Math.min(y, childTop - BOX_GAP)
      const newRight = Math.max(x + width - 1, childRight + BOX_GAP)
      const newBottom = Math.max(y + height - 1, childBottom + BOX_GAP)
      x = Math.max(0, newX)
      y = Math.max(0, newY)
      width = newRight - x + 1
      height = newBottom - y + 1
    }
    boxes.set(group.id, {
      id: group.id,
      kind: 'group',
      parentId: group.parentId,
      x,
      y,
      width,
      height,
      labelLines,
      icon: group.icon,
      depth: groupDepth(diagram, group.id),
    })
  }
  return boxes
}

/** Resolve integer-cell growth in the containment tree before any ink is emitted. */
function settleArchitectureBoxes(boxes: CellBox[]): void {
  const children = (parentId?: string) => boxes.filter(box => box.parentId === parentId)
  const envelope = (box: CellBox): Rectangle => rectangleFromSize(box.x - (box.clearance?.L ?? 0), box.y - (box.clearance?.T ?? 0), box.width + (box.clearance?.L ?? 0) + (box.clearance?.R ?? 0), box.height + (box.clearance?.T ?? 0) + (box.clearance?.B ?? 0))
  const move = (box: CellBox, dy: number): void => {
    box.y += dy
    if (box.kind === 'group') for (const child of children(box.id)) move(child, dy)
  }
  const settle = (parentId?: string): void => {
    const siblings = children(parentId)
    for (const box of siblings) if (box.kind === 'group') settle(box.id)
    const parent = boxes.find(box => box.id === parentId)
    const placed: CellBox[] = []
    const ordered = siblings.sort((a, b) => a.y - b.y || a.x - b.x || compareCodePointStrings(a.id, b.id))
    for (const box of ordered) {
      // Every header line is occupied geometry, including an empty group header.
      // The title takes the rows just inside the top border (container-title.ts).
      if (parent && box.y < parent.y + 1 + parent.labelLines.length + BOX_GAP) move(box, parent.y + 1 + parent.labelLines.length + BOX_GAP - box.y)
      for (;;) {
        // Port envelopes may meet, but two frames never share or abut a line:
        // a frame touching its sibling reads as one merged border.
        const blockers = placed.filter(other => boxesOverlap(envelope(box), envelope(other)) || boxesOverlap(rectangleFromSize(box.x - 1, box.y - 1, box.width + 2, box.height + 2), cellRectangle(other)))
        if (!blockers.length) break
        move(box, Math.max(...blockers.map(other => bottom(other) + Math.max(BOX_GAP, (other.clearance?.B ?? 0) + (box.clearance?.T ?? 0)) + 1)) - box.y)
      }
      placed.push(box)
    }
    if (!parent || !siblings.length) return
    const x = Math.max(0, Math.min(parent.x, ...siblings.map(child => child.x - BOX_GAP)))
    const endX = Math.max(right(parent), ...siblings.map(child => right(child) + BOX_GAP), x + Math.max(...parent.labelLines.map(visualWidth)) + 3)
    const endY = Math.max(bottom(parent), ...siblings.map(child => bottom(child) + BOX_GAP))
    parent.x = x
    parent.width = endX - x + 1
    parent.height = endY - parent.y + 1
  }
  settle()
}

/**
 * Move ports along their faces so links between faces that face each other
 * run straight where both ends can share a row (column): the even spacing of
 * allocateFacePort leaves a crowded face's ports off the rows its partners
 * leave from (official Architecture #1's MCP, whose left face takes three
 * links). Each service or junction face, in edge order, takes the seats that
 * straighten the most of its links toward their partners' current ports,
 * moving its ports least among those: its ports keep their order, one cell
 * off its corners, and their distance (three cells, or what they have now if
 * less); a link straightens only where `blocked` finds nothing across its
 * line. Group boundary ports and their links keep their seats.
 */
function straightenFacingPorts(
  edges: readonly ArchitectureEdge[],
  allocated: Array<{ source: CellBox; target: CellBox; start: GridCoord; end: GridCoord } | undefined>,
  blocked: (edge: ArchitectureEdge, horizontal: boolean, line: number, from: number, to: number) => boolean,
): void {
  type End = 'start' | 'end'
  const faces = new Map<string, { box: CellBox; side: ArchitectureEndpoint['side']; ports: Array<{ index: number; end: End }> }>()
  edges.forEach((edge, index) => {
    const ports = allocated[index]
    if (!ports) return
    for (const [end, box, side] of [['start', ports.source, edge.source.side], ['end', ports.target, edge.target.side]] as const) {
      const key = `${box.id}:${side}`, face = faces.get(key) ?? { box, side, ports: [] }
      face.ports.push({ index, end }); faces.set(key, face)
    }
  })
  const facing = { R: 'L', L: 'R', B: 'T', T: 'B' } as const
  for (const { box, side, ports } of faces.values()) {
    if (box.kind === 'group') continue
    const horizontal = side === 'L' || side === 'R'
    const along = (point: GridCoord) => horizontal ? point.y : point.x, across = (point: GridCoord) => horizontal ? point.x : point.y
    ports.sort((a, b) => along(allocated[a.index]![a.end]) - along(allocated[b.index]![b.end]))
    const seats = ports.map(port => along(allocated[port.index]![port.end]))
    // Each link's partner port, and the lines it may straighten on: the
    // partner's own, or anywhere on the partner's face when that port is
    // the face's only one (it moves along with this face's port).
    const links = ports.map(({ index, end }) => {
      const edge = edges[index]!, own = allocated[index]![end], otherEnd: End = end === 'start' ? 'end' : 'start', other = allocated[index]![otherEnd]
      const otherSide = end === 'start' ? edge.target.side : edge.source.side, otherBox = end === 'start' ? allocated[index]!.target : allocated[index]!.source
      if (edge.source.boundary === 'group' || edge.target.boundary === 'group' || otherSide !== facing[side]) return undefined
      if (side === 'R' || side === 'B' ? across(own) >= across(other) : across(own) <= across(other)) return undefined
      const seat = along(other), lone = faces.get(`${otherBox.id}:${otherSide}`)!.ports.length === 1
      const first = horizontal ? otherBox.y : otherBox.x, last = first + (horizontal ? otherBox.height : otherBox.width) - 1
      const lines = new Set<number>()
      for (let line = lone ? Math.min(first + 1, seat) : seat; line <= (lone ? Math.max(last - 1, seat) : seat); line++)
        if (line === along(own) && line === seat || !blocked(edge, horizontal, line, Math.min(across(own), across(other)), Math.max(across(own), across(other)))) lines.add(line)
      return { index, end: otherEnd, seat, lines, reach: lone ? last - first + 1 : 0 }
    })
    if (links.every((link, slot) => !link?.lines.size || link.seat === seats[slot])) continue
    const start = horizontal ? box.y : box.x, extent = horizontal ? box.height : box.width
    const lo = Math.min(start + 1, seats[0]!), hi = Math.max(start + extent - 2, seats.at(-1)!), span = hi - lo + 1
    // Cost of each seat: cells moved by it and its partner, less one
    // straight link's worth (more than any face's total movement) where the
    // two share a line.
    const straight = links.reduce((total, link) => total + span + (link?.reach ?? 0), 1)
    const cost = (slot: number, at: number) => {
      const link = links[slot]
      return Math.abs(at - seats[slot]!) + (link?.lines.has(at) ? Math.abs(at - link.seat) - straight : 0)
    }
    let best = Array.from({ length: span }, (_, offset) => cost(0, lo + offset))
    const choices: number[][] = []
    for (let slot = 1; slot < ports.length; slot++) {
      const gap = Math.min(3, seats[slot]! - seats[slot - 1]!), next = new Array<number>(span).fill(Infinity), choice = new Array<number>(span).fill(-1)
      let runningBest = Infinity, runningAt = -1
      for (let offset = 0; offset < span; offset++) {
        const previous = offset - gap
        if (previous >= 0 && best[previous]! < runningBest) { runningBest = best[previous]!; runningAt = previous }
        if (runningAt >= 0) { next[offset] = runningBest + cost(slot, lo + offset); choice[offset] = runningAt }
      }
      best = next; choices.push(choice)
    }
    let at = best.indexOf(Math.min(...best))
    for (let slot = ports.length - 1; slot >= 0; slot--) {
      const { index, end } = ports[slot]!, link = links[slot]
      for (const [moved, line] of [[end, lo + at], ...(link?.lines.has(lo + at) ? [[link.end, lo + at] as const] : [])] as const) {
        const port = allocated[index]![moved]
        allocated[index]![moved] = horizontal ? { x: port.x, y: line } : { x: line, y: port.y }
      }
      if (slot > 0) at = choices[slot - 1]![at]!
    }
  }
}

interface LabelledRun {
  width: number
  source: CellBox
  target: CellBox
  sides: string
  ports: () => readonly [GridCoord, GridCoord]
}

/**
 * Give each straight labelled run room for its label with a blank column
 * either side: above a horizontal run between side-by-side boxes, or beside a
 * vertical run between stacked boxes. Inserting columns only moves geometry
 * right of the insertion (stretching the frames that span it), so no other
 * gap narrows and the containment tree keeps its order.
 */
function reserveLabelColumns(boxes: CellBox[], runs: readonly LabelledRun[]): void {
  const insert = (column: number, delta: number): void => {
    for (const box of boxes) {
      if (box.x >= column) box.x += delta
      else if (box.kind === 'group' && right(box) >= column) box.width += delta
    }
  }
  // Columns a label must not cover across rows top..end: cards, and frames.
  const walls = (top: number, end: number): number[] => boxes.flatMap(box => box.y > end || bottom(box) < top ? []
    : box.kind === 'group' ? [box.x, right(box)] : Array.from({ length: box.width }, (_, index) => box.x + index))
  for (const run of runs) {
    const need = run.width + 2
    if (run.sides === 'RL' || run.sides === 'LR') {
      const [left, rightBox] = run.sides === 'RL' ? [run.source, run.target] : [run.target, run.source]
      const top = Math.max(left.y, rightBox.y), end = Math.min(bottom(left), bottom(rightBox))
      if (right(left) >= rightBox.x || top > end) continue
      // A group frame crossing the run splits it; the label takes one stretch.
      const stops = [...new Set([right(left), ...walls(top, end).filter(x => x > right(left) && x < rightBox.x), rightBox.x])].sort((a, b) => a - b)
      let column = right(left) + 1, room = 0
      for (let index = 1; index < stops.length; index++) if (stops[index]! - stops[index - 1]! - 1 > room) { room = stops[index]! - stops[index - 1]! - 1; column = stops[index - 1]! + 1 }
      if (room < need) insert(column, need - room)
    } else if (run.sides === 'BT' || run.sides === 'TB') {
      const [upper, lower] = run.sides === 'BT' ? [run.source, run.target] : [run.target, run.source]
      const [start, finish] = run.ports()
      if (bottom(upper) >= lower.y || start.x !== finish.x) continue
      const x = start.x, blocked = walls(bottom(upper) + 1, lower.y - 1)
      const rightRoom = Math.min(Infinity, ...blocked.filter(wall => wall > x)) - x - 1
      const leftRoom = x - Math.max(-1, ...blocked.filter(wall => wall < x)) - 1
      if (rightRoom < need && leftRoom < need) insert(x + 1, need - rightRoom)
    }
  }
}

/**
 * Seat a route label beside its own route: on the row above or below a run,
 * or one blank column beside a vertical run, never over route ink, a card, a
 * group frame or another label. Seats nearest the route's midpoint win,
 * above/left before below/right. Only when every nearby seat is taken does
 * the search widen ring by ring, so the label stays as close to its own
 * route as the drawing allows.
 */
function placeEdgeLabel(text: string, path: GridCoord[], boxes: CellBox[], routeInk: ReadonlyMap<string, unknown>): GridCoord {
  const width = visualWidth(text)
  // A label may sit inside a group; only the group's frame is in its way.
  const obstacles = boxes.flatMap(box => box.kind === 'group' ? groupFrame(box) : [cellRectangle(box)])
  // A blank column on each side keeps the brackets from reading as a card,
  // frame or line glyph; a tight seat gives it up before moving further out.
  const clear = (x: number, y: number, pad: number): boolean => {
    if (x < 0 || y < 0) return false
    for (let column = x - pad; column < x + width + pad; column++) if (routeInk.has(gridKey({ x: column, y }))) return false
    const candidate = rectangleFromSize(x - pad, y, width + 2 * pad, 1)
    return obstacles.every(obstacle => !boxesOverlap(candidate, obstacle))
  }
  const cells: GridCoord[] = []
  for (let index = 1; index < path.length; index++) {
    const a = path[index - 1]!, b = path[index]!
    const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y)
    for (let point = { ...a }; ; point = { x: point.x + dx, y: point.y + dy }) {
      if (index === 1 || point.x !== a.x || point.y !== a.y) cells.push(point)
      if (point.x === b.x && point.y === b.y) break
    }
  }
  if (cells.length === 0) cells.push(path[0] ?? { x: 0, y: 0 })
  const middle = cells[Math.floor((cells.length - 1) / 2)]!
  // Ring 1 tries a padded seat (one blank column beside a vertical run) and
  // then a tight one; wider rings keep the same order, so a seat within two
  // cells always wins over anything further out.
  for (let attempt = 2; ; attempt++) {
    const ring = attempt >> 1, pad = attempt & 1 ? 0 : 1, reach = ring + (ring === 1 ? pad : 0)
    let best: { x: number; y: number; score: number } | undefined
    const seen = new Set<string>()
    for (const cell of cells) for (let y = cell.y - ring; y <= cell.y + ring; y++) for (let x = cell.x - reach - width + 1; x <= cell.x + reach; x++) {
      const key = `${x},${y}`
      // Seats nearer the route were refused by a tighter ring already.
      if (seen.has(key)) continue
      seen.add(key)
      if (!clear(x, y, pad)) continue
      const score = Math.abs(x + (width - 1) / 2 - middle.x) + Math.abs(y - middle.y) * 2 + (y > middle.y || x > middle.x ? 0.5 : 0)
      if (!best || score < best.score || (score === best.score && (y < best.y || (y === best.y && x < best.x)))) best = { x, y, score }
    }
    if (best) return { x: best.x, y: best.y }
  }
}

function preferredDirection(side: ArchitectureEndpoint['side']): Direction {
  if (side === 'L') return Left
  if (side === 'R') return Right
  if (side === 'T') return Up
  return Down
}

/** The four one-cell sides of a group box, and its title's cells. */
function groupFrame(box: CellBox): Rectangle[] {
  return [
    rectangleFromSize(box.x, box.y, box.width, 1),
    ...containerTitleCells('group', box, box.labelLines).map(cell => rectangleFromSize(cell.x, cell.y, visualWidth(cell.line), 1)),
    rectangleFromSize(box.x, bottom(box), box.width, 1),
    rectangleFromSize(box.x, box.y, 1, box.height),
    rectangleFromSize(right(box), box.y, 1, box.height),
  ]
}

function right(box: CellBox): number { return box.x + box.width - 1 }
function bottom(box: CellBox): number { return box.y + box.height - 1 }

function cellRectangle(box: CellBox): Rectangle { return rectangleFromSize(box.x, box.y, box.width, box.height) }

/** Cell ranges share at least one cell: the last cell is `x + width - 1`. */
function boxesOverlap(a: Rectangle, b: Rectangle): boolean {
  return a.x <= b.x + b.width - 1 && b.x <= a.x + a.width - 1 && a.y <= b.y + b.height - 1 && b.y <= a.y + a.height - 1
}

