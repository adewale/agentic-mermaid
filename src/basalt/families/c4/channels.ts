import type { Point, PositionedEdge } from '../../../types.ts'
import type { C4Body } from '../../../c4/types.ts'
import { placeC4Boxes, type C4Box, type C4PlacementOptions, type C4Corridor } from '../../../c4/placement.ts'
import { graphEdgeTerminalClearance } from '../../../graph-connectors.ts'
import { ARROW_HEAD } from '../../../styles.ts'
import { customTextMeasurementActive } from '../../../text-measurement-profile.ts'

interface Lane {
  points: Point[]
  seat: Point
}

export interface C4Channels {
  placement: ReturnType<typeof placeC4Boxes>
  lanes: Lane[]
}

interface Track {
  index: number
  lo: number
  hi: number
  left: string
  right: string
  reverse: boolean
  width: number
  height: number
  before: number
  after: number
}

/**
 * Pack channels before projecting distances. Each pair of neighbours has a
 * parallel track per occurrence (mermaid#7183), but one shared width demand.
 * A link skipping cards owns an interval above or below the row. No two
 * intervals touching even one endpoint may use the same side.
 *
 * This construction only owns links within a line. Keep the unrestricted
 * router for direction constraints, self loops and links crossing frames.
 * No trial edits the shared boxes or edges.
 */
export function planC4Channels(
  body: C4Body, sizes: ReadonlyMap<string, C4Box>, options: C4PlacementOptions,
  edges: readonly PositionedEdge[], style: { lineWidth: number; edgeBendRadius?: number },
): C4Channels | undefined {
  if (options.direction !== 'LR' || options.maxWidth !== undefined || body.layout.hints.length
    || body.relationships.some(r => r.direction || r.style?.offsetX || r.style?.offsetY)
    || customTextMeasurementActive() || style.lineWidth > 2) return undefined
  const rows = new Map<string | undefined, number>()
  const rank = new Map(body.elements.map(card => {
    const slot = rows.get(card.parentId) ?? 0
    rows.set(card.parentId, slot + 1)
    return [card.id, { parent: card.parentId, slot }]
  }))
  const between = new Map<string, Track[]>()
  const bridges: Track[] = []
  const markerGap = Math.max(8, (ARROW_HEAD.width + ARROW_HEAD.strokeWidth / 2) * style.lineWidth + 4)
  const corridors: C4Corridor[] = []
  for (const [index, edge] of edges.entries()) {
    const first = rank.get(edge.source), last = rank.get(edge.target)
    if (!first || !last || first.parent !== last.parent || first.slot === last.slot
      || Math.floor(first.slot / options.shapesPerRow) !== Math.floor(last.slot / options.shapesPerRow)) return undefined
    const reverse = first.slot > last.slot
    const left = reverse ? edge.target : edge.source, right = reverse ? edge.source : edge.target
    const track = {
      index, left, right, reverse, lo: Math.min(first.slot, last.slot), hi: Math.max(first.slot, last.slot),
      width: (edge.labelBlock?.width ?? 0) + 20, height: (edge.labelBlock?.height ?? 0) + 16,
      before: (reverse ? edge.hasArrowEnd : edge.hasArrowStart) ? markerGap : 8,
      after: (reverse ? edge.hasArrowStart : edge.hasArrowEnd) ? markerGap : 8,
    }
    if (track.hi === track.lo + 1) {
      const tracks = between.get(left) ?? []
      tracks.push(track)
      between.set(left, tracks)
      corridors.push({ from: left, to: right, x: track.width + track.before + track.after, y: 0 })
    } else {
      if (body.boundaries.length || body.elements.length > options.shapesPerRow) return undefined
      bridges.push(track)
    }
  }
  const placement = placeC4Boxes(body, sizes, { ...options, corridors })
  const lanes = new Array<Lane>(edges.length)
  for (const tracks of between.values()) {
    const a = placement.boxes.get(tracks[0]!.left)!, b = placement.boxes.get(tracks[0]!.right)!
    if (a.y !== b.y) return undefined
    const start = a.x + a.width, end = b.x
    const inset = a.cylinder || b.cylinder ? 8 : 0
    const span = Math.min(a.height, b.height) - inset * 2
    const pitch = span / (tracks.length + 1)
    if (pitch < Math.max(...tracks.map(t => t.height + 8))) return undefined
    for (const [i, track] of tracks.entries()) {
      const y = a.y + inset + pitch * (i + 1)
      const x = (start + track.before + end - track.after) / 2
      if (end - start + 0.001 < track.width + track.before + track.after) return undefined
      const points = [{ x: start, y }, { x: end, y }]
      lanes[track.index] = { points: track.reverse ? points.reverse() : points, seat: { x, y } }
    }
  }
  // Give broad captions the first choice of side. A shorter one may sit
  // below an intervening card that does not reach the bottom of the row.
  const occupied: [Track[], Track[]] = [[], []]
  for (const track of bridges.sort((a, b) => b.width - a.width)) {
    const side = occupied.findIndex(row => row.every(t => t.hi < track.lo || track.hi < t.lo))
    if (side < 0) return undefined
    occupied[side]!.push(track)
    const a = placement.boxes.get(track.left)!, b = placement.boxes.get(track.right)!
    const lx = a.x + a.width / 2, rx = b.x + b.width / 2
    const terminals = graphEdgeTerminalClearance(edges[track.index]!, style)
    const lead = Math.max(14, Math.max(terminals.start, terminals.end) + (style.edgeBendRadius ?? 0))
    if (rx - lx < track.width + 2 * lead) return undefined
    const cards: C4Box[] = []
    for (let i = track.lo; i <= track.hi; i++) cards.push(placement.boxes.get(body.elements[i]!.id)!)
    const base = side ? Math.max(...cards.map(c => c.y + c.height)) : a.y
    const mid = (lx + rx) / 2
    let x = mid, run = Math.max(lead, track.height / 2 + 8)
    // A seat aligned with free space consumes only the port's lead.
    // Find the nearest such seat between consecutive blocking rectangles.
    const inset = track.width / 2
    const free = (lo: number, hi: number) => {
      if (lo > hi) return
      const at = Math.max(lo, Math.min(mid, hi))
      if (run > lead || Math.abs(at - mid) < Math.abs(x - mid)) { run = lead; x = at }
    }
    let from = lx + lead + inset
    for (const card of cards) {
      if (side && card.y + card.height + track.height / 2 + 8 <= base + lead) continue
      free(from, Math.min(rx - lead - inset, card.x - 8 - inset))
      from = Math.max(from, card.x + card.width + 8 + inset)
    }
    free(from, rx - lead - inset)
    const y = base + (side ? run : -run)
    const points = [{ x: lx, y: side ? a.y + a.height : a.y }, { x: lx, y }, { x: rx, y }, { x: rx, y: side ? b.y + b.height : b.y }]
    lanes[track.index] = { points: track.reverse ? points.reverse() : points, seat: { x, y } }
  }
  return { placement, lanes }
}
