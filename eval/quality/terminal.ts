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
import type { TerminalCell, TerminalDocument, TerminalOwner } from '../../src/ascii/terminal-document.ts'

const ROOT = resolve(import.meta.dir, '..', '..')

/** Terminal findings, ranked like the SVG's misleading findings. */
export const TERMINAL_FINDINGS = ['labelOverTurn'] as const
export type TerminalFinding = typeof TERMINAL_FINDINGS[number]

/** One caption that covers a turn of a route: the caption's text, its owner,
 * and the route whose strokes meet the text from two perpendicular sides. */
export interface LabelOverTurn { label: string; owner: string; edge: string; sides: string }

/** What the scorer keeps of one terminal render: its width in cells, its text
 * (quality:impact compares it to tell whether the render changed), and each
 * finding's instances. */
export interface TerminalCapture { width: number; text: string; labelOverTurn: LabelOverTurn[] }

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
    return {
      width,
      text: rendered.text,
      labelOverTurn: options.family && UNROUTED.has(options.family) ? [] : labelsOverTurns(document, api),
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

export function terminalScore(capture: TerminalCapture): TerminalScore {
  return { labelOverTurn: capture.labelOverTurn.length, width: capture.width }
}

export const terminalFindingCount = (s: TerminalScore): number => TERMINAL_FINDINGS.reduce((sum, key) => sum + s[key], 0)
