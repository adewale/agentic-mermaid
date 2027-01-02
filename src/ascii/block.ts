import { blockDisplayText } from '../block/text.ts'
import { parseBlockDiagram } from '../block/parser.ts'
import { layout as layoutGrid, type Cell } from '../block/grid.ts'
import type { Block } from '../block/types.ts'
import { joinUnmarkedEnds } from './draw.ts'
import type { AsciiConfig, AsciiTheme, ColorMode } from './types.ts'
import { paintContainerTitle } from './container-title.ts'
import { TerminalDocument, terminalEdgeLineStyle, terminalEdgeMarker, type TerminalOwner, oppositeTerminalSide } from './terminal-document.ts'
import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
import { visualWidth } from './width.ts'
import { wrapText } from './wrap.ts'
import { displayText } from '../multiline-utils.ts'
import { paintTerminalFrame, paintTerminalShapeCue } from './terminal-geometry.ts'
import { terminalShapeCue } from './shapes/corners.ts'
import { BLOCK_SHAPES } from '../block/shapes.ts'
import { allocateChannelledBoxRoutes, bipartiteBuses, BOX_ROUTE_APPROACH_DISTANCE, boxFaceSizes, type BusChoice, paintBoxBus, paintBoxBusText, paintBoxRoute, paintBoxText, renderWithBuses, type BoxRelation } from './class-like-layout.ts'
import { frontmatterTitle, type MermaidFrontmatterMap } from '../mermaid-source.ts'
import { graphMarkerInk } from '../shared/edge-ink.ts'

interface BlockCell extends Cell {
  block: Block
  lines: string[]
  parentId?: string
}
export function renderBlockTerminal(lines: string[] | string, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme, frontmatter: MermaidFrontmatterMap = {}, targetWidth?: number): TerminalArtifact {
  // A complete-bipartite block of alike links (one pattern, both arrowheads
  // and one label or none) draws as a bus when routing link by link cannot
  // finish, where the authored grid gives its two sides facing rows.
  return renderWithBuses(choose => renderBlockCells(lines, config, colorMode, theme, frontmatter, targetWidth, choose), 12)
}

function renderBlockCells(lines: string[] | string, config: AsciiConfig, colorMode: ColorMode | undefined, theme: AsciiTheme | undefined, frontmatter: MermaidFrontmatterMap, targetWidth: number | undefined, choose: BusChoice): TerminalArtifact {
  // An end draws its marker only where the SVG's marker paint puts colour down.
  const heads = graphMarkerInk(config.edgeStroke)
  const model = parseBlockDiagram(lines),
    width = targetWidth ?? config.targetWidth ?? config.maxWidth,
    cols = model.root.columns && model.root.columns > 0 ? model.root.columns : Math.max(1, model.root.children?.length ?? 1)
  const make = (block: Block, parentId?: string): BlockCell => {
    const text = block.label ?? (block.type === 'composite' ? '' : block.id),
      rows = wrapText(blockDisplayText(text), width ? Math.max(1, Math.floor((width - 8) / cols) - 6) : undefined),
      head = block.type === 'composite' && text ? rows.length + 2 : 0,
      rims = block.type === 'cylinder' ? 2 : 0
    return { block, lines: rows, parentId, children: [], columns: block.columns ?? -1, span: block.widthInColumns ?? 1, space: block.type === 'space', head, nw: Math.max(6, ...rows.map(s => visualWidth(s) + 4)), nh: Math.max(5, rows.length + 2 + rims), col: 0, row: 0, cols: 0, heights: [], x: 0, y: 0, w: 0, h: 0 }
  }
  const root = make(model.root),
    all = [root]
  root.nw = 0
  root.nh = 0
  for (let i = 0; i < all.length; i++) {
    const p = all[i]!
    for (const child of p.block.children ?? []) {
      const c = make(child, p === root ? undefined : p.block.id)
      p.children.push(c)
      all.push(c)
    }
  }
  const placedBoxes = (margin: number) => all
    .slice(1)
    .filter(c => c.block.type !== 'space')
    .map(c => ({ ...c, id: c.block.id, x: Math.round(c.x - c.w / 2) + margin, y: Math.round(c.y - c.h / 2) + margin, width: Math.round(c.w), height: Math.round(c.h), container: c.block.type === 'composite', headerHeight: c.head }))
  const relations: BoxRelation[] = model.edges.map(e => ({ id: e.id, from: e.start!, to: e.end!, ...(e.label ? { lines: wrapText(blockDisplayText(e.label), width ? Math.max(1, width - 8) : undefined) } : {}) }))
  const buses = choose(() => bipartiteBuses(relations, (relation, index) => JSON.stringify([model.edges[index]!.arrowTypeStart ?? '', model.edges[index]!.arrowTypeEnd ?? '', model.edges[index]!.pattern ?? '', relation.lines ?? []])))
  // Opposing protected approaches must leave a transverse channel between
  // cells. Without it, disjoint ports can close a pocket around another exit.
  const gap = relations.length ? Math.max(6, 2 * (BOX_ROUTE_APPROACH_DISTANCE + 1) + 1) : 6
  const cells = new Map(all.map(cell => [cell.block.id, cell]))
  let boxes: ReturnType<typeof placedBoxes> = []
  // Routing may widen every gap and the outer margin by `channel` cells when a corridor fills.
  const layout = (channel: number) => {
  const spacing = gap + channel
  layoutGrid(root, spacing)
  boxes = placedBoxes(4 + channel)
  // Geometry determines the contacted faces. Grow before routing, then recount
  // after placement. Minimum sizes only increase and face demand is bounded by
  // the finite incident endpoints, so no retry limit can publish a small card.
  for (;;) {
    let changed = false
    const byId = new Map(boxes.map(box => [box.id, box]))
    for (const [id, demand] of boxFaceSizes(relations, 'TB', boxes, buses)) {
      const cell = cells.get(id), box = byId.get(id)
      if (!cell || !box) continue // The route allocator diagnoses missing endpoints.
      if (box.width < demand.width) { cell.nw = Math.max(cell.nw, demand.width); changed = true }
      if (box.height < demand.height) {
        if (cell.children.length) cell.insetY = (cell.insetY ?? spacing) + Math.ceil((demand.height - box.height) / 2)
        else cell.nh = Math.max(cell.nh, demand.height)
        changed = true
      }
    }
    if (!changed) break
    layoutGrid(root, spacing)
    boxes = placedBoxes(4 + channel)
  }
  return { boxes }
  }
  const routes = allocateChannelledBoxRoutes(layout, relations, 'TB', { buses }),
    doc = new TerminalDocument()
  const members = new Map<string, string[]>(), edges = new Map(model.edges.map(edge => [edge.id, edge]))
  for (const box of boxes) if (box.parentId) {
    const siblings = members.get(box.parentId)
    if (siblings) siblings.push(box.id)
    else members.set(box.parentId, [box.id])
  }
  for (const box of boxes.filter(b => b.container)) {
    // Registered once: the frame paints every perimeter cell with this owner.
    const owner = doc.element({ id: box.id, kind: 'cluster', parent: box.parentId ? { id: box.parentId, kind: 'cluster' } : undefined, members: members.get(box.id) ?? [] })
    paintTerminalFrame(doc, box, owner, config.useAscii)
    if (box.block.label) paintContainerTitle(doc, 'group', box, box.lines, owner)
  }
  // A bus's members are painted together, at its first member, each keeping
  // its own connected route through the shared ink.
  const busOf = new Map(buses.flatMap(bus => bus.members.map(index => [index, bus] as const)))
  const owners = routes.map((route, index) => {
    const edge = edges.get(route.relation.id)!, bus = busOf.get(index)
    return doc.element({ id: edge.id, kind: 'edge', from: edge.start!, to: edge.end!, ...(bus ? { route: 'connected' as const, bundle: bus.id } : {}) })
  })
  const joins: Array<{ owner: TerminalOwner; port: (typeof routes)[number]['source'] }> = []
  for (const [index, route] of routes.entries()) {
    const edge = edges.get(route.relation.id)!,
      owner = owners[index]!,
      bus = busOf.get(index)
    if (!bus) paintBoxRoute(doc, route, owner, config.useAscii, terminalEdgeLineStyle(edge.thickness === 'thick' ? 'thick' : edge.pattern))
    else if (bus.members[0] === index) {
      const members = bus.members.map(member => routes[member]!)
      paintBoxBus(doc, members, bus.members.map(member => owners[member]!), config.useAscii, terminalEdgeLineStyle(edge.thickness === 'thick' ? 'thick' : edge.pattern))
      paintBoxBusText(doc, members, member => owners[bus.members[member]!]!)
    }
    for (const [end, port, type] of [
      ['start', route.source, edge.arrowTypeStart],
      ['end', route.target, edge.arrowTypeEnd],
    ] as const) {
      const meaning = type === 'arrow_point' ? 'arrow' as const : type === 'arrow_circle' ? 'circle' as const : type === 'arrow_cross' ? 'cross' as const : undefined,
        marker = meaning && heads ? terminalEdgeMarker(meaning, oppositeTerminalSide(port.side), config.useAscii) : undefined
      doc.expectMarkers(owner, end, marker ? [marker] : [])
      if (marker) doc.marker(port.x, port.y, marker, { owner, role: 'arrow' })
      else joins.push({ owner, port })
    }
    if (!bus) paintBoxText(doc, route.label, owner)
  }
  for (const box of boxes.filter(b => !b.container)) {
    const owner: TerminalOwner = { id: box.id, kind: 'node', parent: box.parentId ? { id: box.parentId, kind: 'cluster' } : undefined }
    paintTerminalFrame(doc, box, owner, config.useAscii, true)
    // Each authored shape carries the cue a Flowchart node of the same shape
    // draws (terminalShapeCue); the label sits inside its border and bands.
    const shape = BLOCK_SHAPES[box.block.type ?? 'na']
    const inside = shape ? paintTerminalShapeCue(doc, box, terminalShapeCue(shape), owner, config.useAscii) : { x: box.x + 1, y: box.y + 1 }
    doc.textBlock(inside.x + 1, inside.y, box.lines, { owner })
    if (box.block.type === 'block_arrow') {
      doc.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `block.${box.id}.shape`, message: 'Block shape block_arrow is represented by a terminal frame.' })
      doc.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: `block.${box.id}.directions`, message: `Block arrow directions ${(box.block.directions ?? []).join(', ')} are written beside its terminal frame.` })
      doc.text(box.x + 1, box.y + box.height - 2, (box.block.directions ?? []).join(','), { owner, role: 'text' })
    }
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
