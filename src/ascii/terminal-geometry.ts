import type { TerminalBounds, TerminalDocument, TerminalOwner } from './terminal-document.ts'
import { cylinderRimRows, terminalBandInsets, terminalShapeCue, type TerminalBand, type TerminalShapeCue } from './shapes/corners.ts'

export type TerminalSide = 'T' | 'R' | 'B' | 'L'
export type FaceDemand = Readonly<Record<TerminalSide, number>>

/** Endpoint demand is measured before allocation, shared by card families. */
export function countFaceDemand(endpoints: Iterable<{ id: string; side: TerminalSide }>): Map<string, FaceDemand> {
  const counts = new Map<string, Record<TerminalSide, number>>()
  for (const { id, side } of endpoints) {
    const value = counts.get(id) ?? { T: 0, R: 0, B: 0, L: 0 }
    value[side]++; counts.set(id, value)
  }
  for (const value of counts.values()) Object.freeze(value)
  return counts
}

export function faceSize(demand: FaceDemand | undefined): { width: number; height: number } {
  return demand ? { width: facePortExtent(Math.max(demand.T, demand.B)), height: facePortExtent(Math.max(demand.L, demand.R)) } : { width: 0, height: 0 }
}

/** Cells a card face needs, corners included, to seat `count` ports. Several
 * ports keep three cells apart and two from each corner, so neighbouring
 * routes and their markers stay distinct; a lone port has no neighbour and
 * only needs one cell clear of both corners. */
export function facePortExtent(count: number): number {
  return count === 0 ? 0 : count === 1 ? 3 : count * 3 + 2
}

/** A port is outside its card, away from corners and distinct from every
 * other allocation on that face. Insufficient capacity fails before paint.
 * `avoid` lists offsets along the face this port should not take (a
 * compartment divider meeting the border, where an unmarked end's join would
 * read as the divider running on into the route): the port moves one cell
 * on, else one back, when that keeps it off the corners and three cells from
 * its neighbours, four from one that may itself move. Otherwise it keeps its
 * offset. */
export function allocateFacePort(box: TerminalBounds, side: TerminalSide, index: number, count: number, avoid?: ReadonlySet<number>): Readonly<{ x: number; y: number; side: TerminalSide }> {
  if (![box.x, box.y, box.width, box.height].every(value => Number.isSafeInteger(value) && value >= 0)) throw new RangeError('Terminal port allocation needs an integer card rectangle')
  const extent = side === 'T' || side === 'B' ? box.width : box.height
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(index) || index < 0 || index >= count || extent < facePortExtent(count)) throw new RangeError('Terminal card face has insufficient allocated port capacity')
  const offset = (slot: number) => Math.floor((slot + 1) * (extent - 1) / (count + 1))
  let along = offset(index)
  if (avoid?.has(along)) {
    // A neighbour on an avoided offset may move one cell toward this port.
    const clear = (candidate: number, slot: number) => slot < 0 || slot >= count || Math.abs(candidate - offset(slot)) >= (avoid.has(offset(slot)) ? 4 : 3)
    along = [along + 1, along - 1].find(candidate => candidate >= 1 && candidate <= extent - 2 && !avoid.has(candidate) && clear(candidate, index - 1) && clear(candidate, index + 1)) ?? along
  }
  const point = side === 'T' ? { x: box.x + along, y: box.y - 1 }
    : side === 'B' ? { x: box.x + along, y: box.y + box.height }
    : side === 'L' ? { x: box.x - 1, y: box.y + along }
    : { x: box.x + box.width, y: box.y + along }
  if (!Number.isSafeInteger(point.x) || point.x < 0 || !Number.isSafeInteger(point.y) || point.y < 0) throw new RangeError('Terminal port must have nonnegative integer coordinates')
  return Object.freeze({ ...point, side })
}

/** The terminal database cue over a frame painted by paintTerminalFrame:
 * cylinder corners and a rim directly inside the top and bottom borders.
 * Returns the rim rows; a label belongs between them. */
export function paintTerminalCylinder(document: TerminalDocument, box: TerminalBounds, owner: TerminalOwner, ascii: boolean): readonly [number, number] {
  paintTerminalShapeCue(document, box, terminalShapeCue('cylinder'), owner, ascii)
  return cylinderRimRows(box.y, box.y + box.height - 1)
}

/** A shape cue (TerminalShapeCue) over a closed frame painted by
 * paintTerminalFrame: its corners, a stack's doubled right side and its
 * interior bands. Returns the label's interior, inside the border and bands. */
export function paintTerminalShapeCue(document: TerminalDocument, box: TerminalBounds, cue: TerminalShapeCue, owner: TerminalOwner, ascii: boolean): TerminalBounds {
  const right = box.x + box.width - 1, bottom = box.y + box.height - 1
  const corners = ascii ? cue.corners.ascii : cue.corners.unicode, rounded = !ascii && cue.strokedCorners === 'rounded'
  if (cue.strokedCorners !== 'square') for (const [x, y, mask, glyph] of [[box.x, box.y, 6, corners.tl], [right, box.y, 12, corners.tr], [box.x, bottom, 3, corners.bl], [right, bottom, 9, corners.br]] as const) {
    if (rounded) document.stroke(x, y, mask, { owner, role: 'border', ascii, rounded: true })
    else document.put(x, y, glyph, { owner, role: 'border', kind: 'mark' })
  }
  if (cue.stacked) for (let y = box.y + 1; y < bottom; y++) document.stroke(right, y, 5, { owner, role: 'border', ascii, style: 'double' })
  const inset = terminalBandInsets(cue)
  // A database's rims are strokes (they match top and bottom); rules and
  // waves are marks, as draw.ts paints them on flowchart nodes.
  const band = (y: number, kind: TerminalBand) => {
    for (let x = box.x + 1; x < right; x++) {
      if (kind === 'rim') document.stroke(x, y, 10, { owner, role: 'border', ascii })
      else document.put(x, y, kind === 'wave' ? '~' : ascii ? '-' : '─', { owner, role: 'border', kind: 'mark' })
    }
  }
  if (cue.bands?.top) band(box.y + 1, cue.bands.top)
  if (cue.bands?.bottom) band(bottom - 1, cue.bands.bottom)
  if (cue.bands?.left) for (let y = box.y + 1 + inset.top; y < bottom - inset.bottom; y++) document.put(box.x + 1, y, ascii ? '|' : '│', { owner, role: 'border', kind: 'mark' })
  return { x: box.x + 1 + inset.left, y: box.y + 1 + inset.top, width: box.width - 2 - inset.left, height: box.height - 2 - inset.top - inset.bottom }
}

/** The folded top-right corner that marks a note, in each charset. */
export const TERMINAL_NOTE_FOLD: Readonly<Record<'ascii' | 'unicode', string>> = { ascii: '\\', unicode: '◥' }

/**
 * The one note painter of every family that draws notes (class, state,
 * sequence): an opaque frame with a folded top-right corner and its text.
 * The fold is what tells a note from the card it annotates; its connector is
 * an ordinary dashed line with no marker (TERMINAL_NOTE_CONNECTOR_STYLE).
 */
export function paintTerminalNote(document: TerminalDocument, box: TerminalBounds, lines: readonly string[], owner: TerminalOwner, ascii: boolean): void {
  paintTerminalFrame(document, box, owner, ascii, true)
  document.put(box.x + box.width - 1, box.y, ascii ? TERMINAL_NOTE_FOLD.ascii : TERMINAL_NOTE_FOLD.unicode, { owner, role: 'border', kind: 'mark' })
  document.textBlock(box.x + 2, box.y + 1, lines, { owner, role: 'text', kind: 'text' })
}

/** Frames share occupied geometry; headers and containment remain family-owned. */
export function paintTerminalFrame(document: TerminalDocument, box: TerminalBounds, owner: TerminalOwner, ascii: boolean, opaque = false, reservedBorderCell?: (x: number, y: number) => boolean): void {
  owner = document.element(owner)
  if (box.width < 2 || box.height < 2) throw new RangeError('Terminal frames need room for opposite borders')
  document.region(owner, box)
  if (opaque) document.fill(box.x, box.y, box.width, box.height, { owner, kind: 'surface' })
  const paint = { owner, role: 'border' as const, ascii }
  const openings: Array<{ x: number; y: number }> = []
  const stroke = (x: number, y: number, mask: number) => { if (!reservedBorderCell?.(x, y)) document.stroke(x, y, mask, paint); else openings.push({ x, y }) }
  for (let x = box.x + 1; x < box.x + box.width - 1; x++) { stroke(x, box.y, 10); stroke(x, box.y + box.height - 1, 10) }
  for (let y = box.y + 1; y < box.y + box.height - 1; y++) { stroke(box.x, y, 5); stroke(box.x + box.width - 1, y, 5) }
  stroke(box.x, box.y, 6); stroke(box.x + box.width - 1, box.y, 12)
  stroke(box.x, box.y + box.height - 1, 3); stroke(box.x + box.width - 1, box.y + box.height - 1, 9)
  document.frame(owner, box, openings)
}
