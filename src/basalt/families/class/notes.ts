/** Class note seats: the one ranking rule layout's first seating and the
 * final note repair both use. Moved from src/class/owned-surfaces.ts with the
 * class cutover; geometry is plain rectangles read from the slab. */
type Box = { x: number; y: number; width: number; height: number }

/** Notes no farther than this from their class sit beside it. */
export const CLASS_NOTE_ADJACENT = 24
/** How far from a side's end a connector reaching it near that end meets it. */
const CLASS_NOTE_SIDE_INSET = 12

export type ClassNoteSeat = { x: number; y: number; targetX: number; targetY: number; noteX: number; noteY: number }

/** Clear distance between a note box and its class box. */
function reach(note: Box, node: Box): number {
  return Math.hypot(Math.max(0, note.x - (node.x + node.width), node.x - (note.x + note.width)), Math.max(0, note.y - (node.y + node.height), node.y - (note.y + note.height)))
}
function within(a: Box, b: Box): boolean {
  return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
}

/** A note lies wholly inside or wholly outside each namespace frame, and
 * inside one only when its class is. */
export function noteFramesClear(note: Box, frames: readonly Box[], node: Box | undefined, pay: () => void = () => {}): boolean {
  return frames.every(frame => {
    pay()
    if (!(note.x < frame.x + frame.width && frame.x < note.x + note.width && note.y < frame.y + frame.height && frame.y < note.y + note.height)) return true
    return within(note, frame) && node !== undefined && within(node, frame)
  })
}

/** Every seat a note may take around its class, nearest first (east, west
 * and south lanes, south and north corner seats, a column past the canvas,
 * and seats moved just past a frame border they would cross). */
export function rankedNoteSeats(node: Box & { isInterface?: boolean }, size: { width: number; height: number }, lanes: number, cornerRadius: number, canvasWidth: number, padding: number, top: number, frames: readonly Box[] = [], pay: () => void = () => {}): ClassNoteSeat[] {
  const { width: w, height: h } = size, seats: ClassNoteSeat[] = []
  for (let lane = 0; lane < lanes; lane++) {
    pay(); const offset = lane * (h + 12)
    seats.push(
      { x: node.x + node.width + 24, y: node.y + offset, targetX: node.x + node.width, targetY: node.y + node.height / 2, noteX: node.x + node.width + 24, noteY: node.y + offset + h / 2 },
      { x: node.x - w - 24, y: node.y + offset, targetX: node.x, targetY: node.y + node.height / 2, noteX: node.x - 24, noteY: node.y + offset + h / 2 },
      { x: node.x, y: node.y + node.height + 24 + offset, targetX: node.x + node.width / 2, targetY: node.y + node.height, noteX: node.x + w / 2, noteY: node.y + node.height + 24 + offset },
    )
  }
  const radius = Math.min(cornerRadius, node.width / 2, node.height / 2)
  const contact = (right: boolean): number => node.x + (right ? Math.min(node.width * 0.75, node.width - radius) : Math.max(node.width * 0.25, radius))
  for (let lane = 0; lane < lanes; lane++) {
    const y = node.y + node.height + 12 + lane * (h + 12)
    for (const right of [true, false]) { pay(); const center = node.x + (right ? node.width : 0); seats.push({ x: center - w / 2, y, targetX: contact(right), targetY: node.y + node.height, noteX: center, noteY: y }) }
  }
  if (!node.isInterface) for (let lane = 0; lane < lanes; lane++) for (const right of [true, false]) {
    pay(); const center = node.x + (right ? node.width : 0), y = node.y - h - 12 - lane * (h + 12)
    seats.push({ x: center - w / 2, y, targetX: contact(right), targetY: node.y, noteX: center, noteY: y + h })
  }
  const cx = node.x + node.width / 2, cy = node.y + node.height / 2
  for (const seat of seats.slice()) for (const frame of frames) {
    pay()
    if (noteFramesClear({ ...seat, width: w, height: h }, [frame], node)) continue
    const sx = seat.x + w / 2, sy = seat.y + h / 2
    for (const [dx, dy] of [[0, sy > cy ? frame.y + frame.height + 12 - seat.y : 0], [0, sy < cy ? frame.y - 12 - h - seat.y : 0], [sx > cx ? frame.x + frame.width + 12 - seat.x : 0, 0], [sx < cx ? frame.x - 12 - w - seat.x : 0, 0]] as const) {
      pay()
      if (!((dx !== 0 || dy !== 0) && dx * (sx - cx) >= 0 && dy * (sy - cy) >= 0)) continue
      const moved = { ...seat, x: seat.x + dx, y: seat.y + dy, noteX: seat.noteX + dx, noteY: seat.noteY + dy }
      seats.push(moved)
      if (dy !== 0 && seat.targetY === cy && (seat.targetX === node.x || seat.targetX === node.x + node.width)) {
        const inset = Math.max(radius, CLASS_NOTE_SIDE_INSET)
        seats.push({ ...moved, targetY: dy > 0 ? node.y + node.height - inset : node.y + inset })
      }
    }
  }
  seats.push({ x: canvasWidth + 24, y: node.y, targetX: node.x + node.width, targetY: node.y + node.height / 2, noteX: canvasWidth + 24, noteY: node.y + h / 2 })
  const holding = frames.filter(frame => { pay(); return within(node, frame) })
  return seats.map((seat, order) => {
    pay(); const box = { ...seat, width: w, height: h }, near = reach(box, node)
    let beside = near
    for (const frame of holding) { pay(); if (!within(box, frame)) beside = Math.min(beside, reach(box, frame)) }
    return { seat, order, beside: Math.max(CLASS_NOTE_ADJACENT, beside), reach: Math.max(CLASS_NOTE_ADJACENT, near), leading: seat.x < padding || seat.y < top ? 1 : 0 }
  }).sort((a, b) => a.beside - b.beside || a.reach - b.reach || a.leading - b.leading || a.order - b.order).map(r => r.seat)
}
