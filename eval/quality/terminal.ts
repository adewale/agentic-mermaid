// ============================================================================
// Terminal findings: what a reader of the terminal render sees.
//
// quality:report and quality:impact score the SVG layout in score.ts; the
// terminal (Unicode) render has its own layout, drawn in cells, and can regress
// while the SVG does not (mermaid#8580 after 03ce37302: the caption "Stores the
// reply or retry status" moved onto its route's turn). This module measures the
// terminal document the render returns, cell by cell.
//
// Like eval/shared/painted-text.ts it imports nothing from src at load time:
// `terminalApi(root)` loads the renderer of the checkout at `root`, so
// quality:impact measures a base revision with that revision's renderer and
// this checkout's rules. The ASCII charset draws the same cells with other
// glyphs, so only the Unicode render is measured.
// ============================================================================

import { resolve } from 'node:path'
import type { TerminalCell, TerminalDocument, TerminalOwner, TerminalRegion, TerminalSide } from '../../src/ascii/terminal-document.ts'

const ROOT = resolve(import.meta.dir, '..', '..')

/** Terminal findings, worst first: quality:impact ranks a terminal change by
 * them in this order. A caption over a turn hides which way the route goes; a
 * needless jog only bends a route that could run straight. */
export const TERMINAL_FINDINGS = ['labelOverTurn', 'needlessJog'] as const
export type TerminalFinding = typeof TERMINAL_FINDINGS[number]

/** One caption that covers a turn of a route: the caption's text, its owner,
 * and the route whose strokes meet the text from two perpendicular sides. */
export interface LabelOverTurn { label: string; owner: string; edge: string; sides: string }

/** One route that turns between two facing faces a straight route could
 * join: the edge and its two ends. */
export interface NeedlessJog { edge: string; from: string; to: string }

/** What the scorer keeps of one terminal render: its width in cells, its text
 * (quality:impact compares it to tell whether the render changed), and each
 * finding's instances. */
export interface TerminalCapture { width: number; text: string; labelOverTurn: LabelOverTurn[]; needlessJog: NeedlessJog[] }

export type TerminalScore = Record<TerminalFinding, number> & { width: number }

interface Api {
  renderMermaidASCIIWithReceipt: typeof import('../../src/ascii/index.ts').renderMermaidASCIIWithReceipt
  terminalDocumentOf: typeof import('../../src/ascii/terminal-document.ts').terminalDocumentOf
  terminalOwnedStrokeMask?: typeof import('../../src/ascii/terminal-document.ts').terminalOwnedStrokeMask
  terminalCellConnections?: typeof import('../../src/ascii/terminal-document.ts').terminalCellConnections
}

/** Families whose edges are not routed connectors; as in score.ts, route
 * findings do not describe what a reader sees there. */
const UNROUTED = new Set(['sankey', 'sequence', 'zenuml'])

/** A function that renders one source in the terminal (Unicode, no colour)
 * with the renderer of the checkout at `root` and measures its document.
 * `family` is the diagram's family, when known, so unrouted families are not
 * judged. Returns undefined when that checkout does not retain the document. */
export async function terminalApi(root = ROOT): Promise<(source: string, options?: { family?: string; look?: string }) => TerminalCapture | undefined> {
  const api = { ...await import(`${root}/src/index.ts`), ...await import(`${root}/src/ascii/terminal-document.ts`) } as Api
  return (source, options = {}) => {
    const rendered = api.renderMermaidASCIIWithReceipt(source, { colorMode: 'none', ...options.look ? { style: [options.look] } : {} })
    const document = api.terminalDocumentOf(rendered)
    if (!document) return undefined
    let width = 0
    for (let y = 0; y < document.height; y++) width = Math.max(width, lineCells(document, y))
    const unrouted = !!options.family && UNROUTED.has(options.family)
    return {
      width,
      text: rendered.text,
      labelOverTurn: unrouted ? [] : labelsOverTurns(document, api),
      needlessJog: unrouted ? [] : needlessJogs(document, api),
    }
  }
}

/** Occupied cells of one row: the column after its last non-blank cell. */
function lineCells(document: TerminalDocument, row: number): number {
  for (let x = document.width - 1; x >= 0; x--) {
    const cell = document.cell(x, row)
    if (cell && cell.glyph !== ' ') return x + 1
  }
  return 0
}

const SIDES = [[0, -1, 4, 'T'], [1, 0, 8, 'R'], [0, 1, 1, 'B'], [-1, 0, 2, 'L']] as const
const WIDE_CHAR_CONTINUATION = '\x00'

/** An edge's caption: text owned by the edge, or a label whose parent is one. */
const captionEdge = (owner: TerminalOwner | undefined): string | undefined =>
  owner?.kind === 'edge' ? owner.id : owner?.kind === 'label' && owner.parent?.kind === 'edge' ? owner.parent.id : undefined

/** The directions one owner's ink takes in a stroke cell: the mask the
 * document retains for that owner, or the cell's own connections when it has
 * that owner alone and retains none. */
function ownedMask(cell: TerminalCell, index: number, api: Api): number {
  const owned = api.terminalOwnedStrokeMask?.(cell, index) ?? 0
  if (owned) return owned
  return cell.owners.length === 1 ? cell.stroke?.mask ?? api.terminalCellConnections?.(cell) ?? 0 : 0
}

/** `labelOverTurn`: an edge caption whose text covers a turn of a route. A
 * route's strokes run into the caption's text from a vertical side (above or
 * below) and from a horizontal side (left or right), so its bend lies under
 * the text and the reader cannot see which way it goes. A route that meets
 * the text from opposite sides only runs straight under it, which is how a
 * terminal caption sits on its own route, and is not counted. One per caption
 * and route. */
export function labelsOverTurns(document: TerminalDocument, api: Pick<Api, 'terminalOwnedStrokeMask' | 'terminalCellConnections'>): LabelOverTurn[] {
  const found: LabelOverTurn[] = []
  const seen = new Set<object>()
  for (let y = 0; y < document.height; y++) {
    for (let x = 0; x < document.width; x++) {
      const cell = document.cell(x, y), block = cell?.textBlock
      if (!cell || cell.kind !== 'text' || !block || seen.has(block)) continue
      seen.add(block)
      const owner = cell.owners[0]
      if (!captionEdge(owner)) continue
      const inBlock = (cx: number, cy: number) => document.cell(cx, cy)?.textBlock === block
      const sides = new Map<string, Set<string>>()
      let text = ''
      for (let by = block.y; by < block.y + block.height; by++) {
        for (let bx = block.x; bx < block.x + block.width; bx++) {
          if (!inBlock(bx, by)) continue
          const glyph = document.cell(bx, by)!.glyph
          if (glyph !== WIDE_CHAR_CONTINUATION) text += glyph
          for (const [dx, dy, reach, side] of SIDES) {
            const nx = bx + dx, ny = by + dy
            if (nx < 0 || ny < 0 || inBlock(nx, ny)) continue
            const neighbour = document.cell(nx, ny)
            if (neighbour?.kind !== 'stroke') continue
            neighbour.owners.forEach((route, index) => {
              if (route.kind !== 'edge' || !(ownedMask(neighbour, index, api as Api) & reach)) return
              const routeSides = sides.get(route.id) ?? new Set<string>()
              routeSides.add(side)
              sides.set(route.id, routeSides)
            })
          }
        }
        text += ' '
      }
      for (const [edge, routeSides] of sides) {
        const vertical = routeSides.has('T') || routeSides.has('B'), horizontal = routeSides.has('L') || routeSides.has('R')
        if (vertical && horizontal) found.push({ label: text.replace(/\s+/g, ' ').trim(), owner: owner!.id, edge, sides: [...routeSides].sort().join('') })
      }
    }
  }
  return found
}

/** Stroke directions: up and down, left and right (TERMINAL_STROKE_PORTS). */
const VERTICAL = 1 | 4, HORIZONTAL = 2 | 8
const OPPOSITE: Record<TerminalSide, TerminalSide> = { T: 'B', B: 'T', L: 'R', R: 'L' }

/** `needlessJog`: a route that turns although a straight route of the same
 * orientation could join its ends (official Class #22's `Customer "1" --> "*"
 * Ticket`, which leaves Customer's bottom at one column and lands on Ticket's
 * top one column left). Counted when the edge joins two different nodes, its
 * two ports sit on faces that face each other (a bottom above a top, a right
 * left of a left), the route paints a turn (a cell where its own ink runs both
 * vertically and horizontally, a node's face excluded), and some column (or row) inside both faces,
 * corners excluded, is clear from one port's cell to the other's: every cell
 * blank or painted only by this edge, its captions included. A route that
 * turns to pass a node, another route, another caption or a group frame has
 * no clear straight line and is not counted. One per edge. */
export function needlessJogs(document: TerminalDocument, api: Pick<Api, 'terminalOwnedStrokeMask' | 'terminalCellConnections'>): NeedlessJog[] {
  const regions = (document as Partial<Pick<TerminalDocument, 'regions'>>).regions?.call(document) ?? []
  const boxes = new Map<string, TerminalRegion>()
  for (const region of regions) if (region.kind !== 'edge' && region.kind !== 'label' && !boxes.has(region.id)) boxes.set(region.id, region)
  const found: NeedlessJog[] = []
  for (const edge of regions) {
    if (edge.kind !== 'edge' || !edge.ports) continue
    const starts = edge.ports.filter(port => port.end === 'start'), ends = edge.ports.filter(port => port.end === 'end')
    if (starts.length !== 1 || ends.length !== 1) continue
    const [a, b] = [starts[0]!, ends[0]!]
    const boxA = boxes.get(a.boundary?.id ?? a.nodeId), boxB = boxes.get(b.boundary?.id ?? b.nodeId)
    if (!a.side || !b.side || OPPOSITE[a.side] !== b.side || !boxA || !boxB || boxA === boxB) continue
    // Facing: the port on a bottom (right) face lies above (left of) the other.
    const vertical = a.side === 'T' || a.side === 'B'
    const [lead, trail] = a.side === 'B' || a.side === 'R' ? [a, b] : [b, a]
    if (vertical ? lead.y >= trail.y : lead.x >= trail.x) continue
    const own = (owner: TerminalOwner) => owner.id === edge.id ? owner.kind === 'edge' : owner.parent?.kind === 'edge' && owner.parent.id === edge.id
    let turns = false
    for (const span of edge.ownedCellSpans) for (let x = span.start; x < span.end && !turns; x++) {
      const cell = document.cell(x, span.row)
      // A tee on a node's face carries the face's ink too.
      if (cell?.kind !== 'stroke' || cell.owners.some(owner => owner.kind !== 'edge')) continue
      const index = cell.owners.findIndex(owner => owner.kind === 'edge' && owner.id === edge.id)
      const mask = index < 0 ? 0 : ownedMask(cell, index, api as Api)
      turns = !!(mask & VERTICAL) && !!(mask & HORIZONTAL)
    }
    if (!turns) continue
    const clear = (x: number, y: number) => {
      const cell = document.cell(x, y)
      return !cell || cell.owners.length === 0 ? !cell || cell.glyph === ' ' : cell.owners.every(own)
    }
    // Inside both faces, corners excluded, across the flow.
    const across = (box: TerminalRegion) => vertical ? [box.canvasColStart + 1, box.canvasColEnd - 2] : [box.canvasRow + 1, box.canvasRow + (box.rowSpan ?? 1) - 2]
    const [loA, hiA] = across(boxA), [loB, hiB] = across(boxB)
    for (let line = Math.max(loA!, loB!); line <= Math.min(hiA!, hiB!); line++) {
      let open = true
      for (let step = vertical ? lead.y : lead.x; open && step <= (vertical ? trail.y : trail.x); step++) open = vertical ? clear(line, step) : clear(step, line)
      if (open) { found.push({ edge: edge.id, from: edge.from ?? a.nodeId, to: edge.to ?? b.nodeId }); break }
    }
  }
  return found
}

export function terminalScore(capture: TerminalCapture): TerminalScore {
  return { labelOverTurn: capture.labelOverTurn.length, needlessJog: capture.needlessJog?.length ?? 0, width: capture.width }
}

export const terminalFindingCount = (s: TerminalScore): number => TERMINAL_FINDINGS.reduce((sum, key) => sum + s[key], 0)
