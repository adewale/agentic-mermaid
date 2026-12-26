// ============================================================================
// How a placed State note reads beside the states around it.
//
// Placement (Basalt's placeStateNotes stage, src/basalt/graph/route/notes.ts) seats a note beside its
// own state, or across the flow below or above it. The same reading
// names, after layout, each note that landed beside or nearer another state
// than its own; verify reports those as NOTE_NEAR_OTHER_STATE, an advisory
// finding that does not change the drawing's certification.
// ============================================================================

import type { MermaidGraph, Point, PositionedGraph, PositionedGroup, PositionedNode, PositionedStateNote } from '../types.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import { graphTextBlock } from '../graph-text.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { stateNoteConnector } from '../state-note-connector.ts'

/** How much farther than the note gap a seated note may sit from its state. */
export const UNSEATED_NOTE_SLACK = 22

type Box = { id: string; x: number; y: number; width: number; height: number }
export const boxWithin = (inner: Omit<Box, 'id'>, outer: Omit<Box, 'id'>): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height
const turned = <T extends Omit<Box, 'id'>>(box: T): T => ({ ...box, x: box.y, y: box.x, width: box.height, height: box.width })
const boxDistance = (a: Omit<Box, 'id'>, b: Omit<Box, 'id'>): number =>
  Math.hypot(Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)), Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)))

/**
 * How a placed note reads among `others` (states and frames other than its
 * own state): its distance from its own state's box; whether it sits level
 * with and within `reach` of its own state's side facing the note's declared
 * side (`besideOwn`); the first of `others` it sits so beside (`beside`:
 * the note can read as that state's); and the first that lies nearer the
 * note than its own state (`nearer`).
 */
export function stateNoteReading(note: PositionedStateNote, anchor: Omit<Box, 'id'>, others: readonly Box[], reach: number): { distance: number; besideOwn: boolean; beside?: Box; nearer?: Box } {
  // A note seated across the flow faces its state's bottom or top face: it
  // reads as the same rule turned x for y.
  if (note.across) {
    const reading = stateNoteReading({ ...turned(note), across: undefined }, turned(anchor), others.map(turned), reach)
    const original = (box: Box | undefined): Box | undefined => box && others.find(other => other.id === box.id)
    const beside = original(reading.beside), nearer = original(reading.nearer)
    return { distance: reading.distance, besideOwn: reading.besideOwn, ...(beside ? { beside } : {}), ...(nearer ? { nearer } : {}) }
  }
  const distance = boxDistance(note, anchor)
  const besideSide = (other: Omit<Box, 'id'>): boolean => {
    const facing = note.side === 'right' ? note.x - (other.x + other.width) : other.x - (note.x + note.width)
    return facing >= 0 && facing <= reach && note.y < other.y + other.height && other.y < note.y + note.height
  }
  const beside = others.find(besideSide)
  const nearer = others.find(other => boxDistance(note, other) < distance)
  return { distance, besideOwn: besideSide(anchor), ...(beside ? { beside } : {}), ...(nearer ? { nearer } : {}) }
}

/** A note that reads as belonging to `other` rather than its own `state`. */
export interface StateNoteSeatFinding { note: string; state: string; other: string; detail: string }

/**
 * The notes of a finished layout that read as no seat beside their own
 * state: a note level with and within the note gap plus UNSEATED_NOTE_SLACK
 * of another state's or frame's facing side but not of its own state's, or
 * farther than that from its own state with another state or frame nearer
 * to it. The frames that enclose the note's state are not other states: a
 * note beside its composite's frame is still beside its own context. A tall
 * note level with its own state and also with a neighbour reads as its own
 * state's, so it is not named here (placement still prefers a seat level
 * with no neighbour). `noteGap` is the State `noteMargin` the layout used.
 */
export function stateNoteSeatFindings(positioned: Pick<PositionedGraph, 'nodes' | 'groups' | 'notes'>, noteGap: number): StateNoteSeatFinding[] {
  if (!positioned.notes?.length) return []
  const frames: PositionedGroup[] = []
  const flatten = (gs: readonly PositionedGroup[]): void => { for (const g of gs) { frames.push(g); flatten(g.children) } }
  flatten(positioned.groups)
  const reach = noteGap + UNSEATED_NOTE_SLACK
  return positioned.notes.flatMap(note => {
    const anchor = positioned.nodes.find(n => n.id === note.target) ?? frames.find(g => g.id === note.target)
    if (!anchor) return []
    const others = [...positioned.nodes, ...frames].filter(other => other.id !== note.target && !boxWithin(other, anchor) && !boxWithin(anchor, other))
    const { distance, besideOwn, beside, nearer } = stateNoteReading(note, anchor, others, reach)
    if (beside && !besideOwn) return [{ note: note.id, state: note.target, other: beside.id, detail: `note ${note.id} of ${note.target} sits beside ${beside.id}` }]
    if (distance > reach && nearer) return [{ note: note.id, state: note.target, other: nearer.id, detail: `note ${note.id} sits ${Math.round(distance)}px from its state ${note.target}, nearer ${nearer.id}` }]
    return []
  })
}

const NOTE_CLEARANCE = 6
const NOTE_PADDING_X = 10
const NOTE_PADDING_Y = 8
/** Vertical step between the seats a note tries beside its state. */
const NOTE_SEAT_STEP = 4
/** Whether a State diagram's notes sit across the flow: below (`right of`)
 * or above (`left of`) their state in a left-to-right or right-to-left
 * diagram, where the state's sides face the transitions' channels. */
export const notesAcrossFlow = (graph: MermaidGraph): boolean => graph.direction === 'LR' || graph.direction === 'RL'
export const stateNoteSize = (spec: NonNullable<MermaidGraph['stateNotes']>[number], style: ResolvedRenderStyle): { width: number; height: number } => {
  const text = graphTextBlock(resolveLabelContent(spec.text, spec.textContent), style, 'note')
  return { width: text.width + NOTE_PADDING_X * 2, height: text.height + NOTE_PADDING_Y * 2 }
}
/** How the notes on one side of one state are laid out, keyed by side and
 * state (noteSideKey): how far they reach out from it (`outward`) and how
 * long a row they make along its face (`along`). Beside a state they stack
 * along its side, so the widest reaches out; across the flow they sit in a
 * row along its bottom or top face, NOTE_CLEARANCE twice between them, and
 * the tallest reaches out. */
export function stateNoteStacks(graph: MermaidGraph, style: ResolvedRenderStyle): Map<string, { outward: number; along: number }> {
  const across = notesAcrossFlow(graph), sides = new Map<string, { outward: number; along: number }>()
  for (const spec of graph.stateNotes ?? []) {
    const key = noteSideKey(spec), size = stateNoteSize(spec, style), held = sides.get(key)
    const outward = across ? size.height : size.width, along = across ? size.width : size.height
    sides.set(key, held === undefined ? { outward, along } : { outward: Math.max(held.outward, outward), along: held.along + NOTE_CLEARANCE * 2 + along })
  }
  return sides
}
export const noteSideKey = (spec: NonNullable<MermaidGraph['stateNotes']>[number]): string => `${spec.side}\u0000${spec.target}`



interface NoteFrame { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface StateNotePlacementAccess {
  readonly nodes: readonly number[]
  /** Flattened in recursive group-root order. */
  readonly groups: readonly number[]
  readonly edges: readonly number[]
  nodeId(handle: number): string
  groupId(handle: number): string
  nodeBox(handle: number): NoteFrame
  groupBox(handle: number): NoteFrame & { readonly headerHeight?: number }
  edgeVisible(handle: number): boolean
  edgePointCount(handle: number): number
  edgePoint(handle: number, index: number): Point
  edgePill(handle: number): Rectangle | null
  /** Reuse one actual row per source spec across both landing attempts. */
  place(sourceIndex: number, anchor: Readonly<{ kind: 'node' | 'group'; handle: number }>, frame: Rectangle, text: PixelTextBlock, across: boolean): number
  noteId(handle: number): string
  noteBox(handle: number): NoteFrame
  setNoteBox(handle: number, frame: Rectangle): void
  begin(): { commit(): void; rollback(): void }
  /** Exact supplied offset; this is not the stage18 paint-margin policy. */
  translate(dx: number, dy: number): void
}

/** One state-note seat authority over actual current numeric rows. Search
 * rectangles are the existing obstacle supports, not a positioned graph. */
export function placeStateNoteGeometry(access: StateNotePlacementAccess, graph: MermaidGraph, style: ResolvedRenderStyle, layoutPadding: number, noteGap: number): readonly number[] {
  const specs = graph.stateNotes ?? []
  if (specs.length === 0) return []

  const nodes = access.nodes, flatGroups = access.groups, edges = access.edges
  // Seats are searched beside the states; across the flow, on the layout
  // turned x for y, and each seat is turned back as it lands.
  const across = notesAcrossFlow(graph)
  const turn = (box: Rectangle): Rectangle => across ? rectangleFromSize(box.y, box.x, box.height, box.width) : box
  const boxOf = (b: { x: number; y: number; width: number; height: number }): Rectangle => turn(rectangleFromSize(b.x, b.y, b.width, b.height))

  // Fixed-order obstacle set: nodes, groups, edge segments (inflated), edge
  // label pills. Placed notes are appended as they land.
  const obstacles: Array<{ box: Rectangle; owner?: string; route?: true }> = []
  for (const n of nodes) obstacles.push({ box: boxOf(access.nodeBox(n)), owner: access.nodeId(n) })
  for (const g of flatGroups) obstacles.push({ box: boxOf(access.groupBox(g)), owner: access.groupId(g) })
  for (const e of edges) {
    if (!access.edgeVisible(e)) continue
    for (let i = 1; i < access.edgePointCount(e); i++) {
      const a = access.edgePoint(e, i - 1), b = access.edgePoint(e, i)
      obstacles.push({ box: turn(rectangleFromSize(
        Math.min(a.x, b.x) - 2, Math.min(a.y, b.y) - 2,
        Math.abs(a.x - b.x) + 4, Math.abs(a.y - b.y) + 4,
      )), route: true })
    }
    const pill = access.edgePill(e)
    if (pill) obstacles.push({ box: turn(pill) })
  }

  const obstacleBoxes = obstacles.map(o => o.box), obstaclesNear = bandIndex(obstacleBoxes), ownedObstacles = obstacles.slice(0, nodes.length + flatGroups.length)
  // Both landing orders measure each note's text once.
  const textBlocks = new Map<(typeof specs)[number], ReturnType<typeof graphTextBlock>>()
  // The notes on one side of one state start from their places in its
  // stack (stateNoteStacks), in authored order, centred on the state's face:
  // each note's offset from the middle of that face.
  const rowStart = new Map<(typeof specs)[number], number>()
  {
    const stacks = stateNoteStacks(graph, style), along = new Map<string, number>()
    for (const spec of specs) {
      const key = noteSideKey(spec), before = along.get(key) ?? 0, size = stateNoteSize(spec, style)
      rowStart.set(spec, before - stacks.get(key)!.along / 2)
      along.set(key, before + (across ? size.width : size.height) + NOTE_CLEARANCE * 2)
    }
  }

  const encloses = (outer: Rectangle, inner: Rectangle): boolean =>
    outer.x <= inner.x && outer.y <= inner.y && outer.right >= inner.right && outer.bottom >= inner.bottom

  // Notes land one at a time, each clear of those before it; `unseated`
  // counts notes no clear seat held and `excess` how far past the note gap
  // plus UNSEATED_NOTE_SLACK the seated ones sit.
  const sourceIndex = new Map(specs.map((spec, index) => [spec, index]))
  const placeInOrder = (order: typeof specs): { placed: number[]; unseated: number; excess: number; orphans: number } => {
  const placed: number[] = []
  // The connectors of the notes already placed: no later note's box may sit
  // on one (a later note's own connector already keeps off their boxes).
  const leaders: Rectangle[] = []
  const placedBoxes: Rectangle[] = []
  let unseated = 0, excess = 0, orphans = 0
  for (const spec of order) {
    // Anchor box: a leaf node, or the group box for a composite target.
    const node = nodes.find(n => access.nodeId(n) === spec.target)
    const group = node !== undefined ? undefined : flatGroups.find(g => access.groupId(g) === spec.target)
    if (node === undefined && group === undefined) continue
    const anchor = boxOf(node !== undefined ? access.nodeBox(node) : access.groupBox(group!)), anchorBox = anchor

    let metrics = textBlocks.get(spec)
    if (!metrics) textBlocks.set(spec, metrics = graphTextBlock(resolveLabelContent(spec.text, spec.textContent), style, 'note'))
    const noteWidth = metrics.width + NOTE_PADDING_X * 2, noteHeight = metrics.height + NOTE_PADDING_Y * 2
    const w = across ? noteHeight : noteWidth, h = across ? noteWidth : noteHeight
    const x0 = spec.side === 'left' ? anchor.x - noteGap - w : anchor.x + anchor.width + noteGap
    const centredY = anchor.y + anchor.height / 2 + rowStart.get(spec)!
    // Across the flow a nested state's note sits inside the frames
    // enclosing the state, clear of their title band, with the state's own
    // room; outside them only when no seat inside is clear.
    const enclosing = across
      ? flatGroups.filter(g => access.groupId(g) !== spec.target && encloses(boxOf(access.groupBox(g)), anchorBox))
      : []
    const home = enclosing.reduce<number | undefined>((inner, g) => { const box = access.groupBox(g), previous = inner === undefined ? undefined : access.groupBox(inner); return previous === undefined || box.width * box.height < previous.width * previous.height ? g : inner }, undefined)
    const homeBox = home === undefined ? undefined : access.groupBox(home)
    const content = homeBox === undefined ? undefined : turn(rectangleFromEdges(homeBox.x, homeBox.y + (homeBox.headerHeight ?? 0), homeBox.x + homeBox.width, homeBox.y + homeBox.height))
    const framed = new Set(enclosing.map(g => access.groupId(g)))
    // The obstacles a connector may leave through: the target and the frames
    // enclosing it (only states and frames have owners).
    const exits = new Set(ownedObstacles.filter(o => o.owner !== undefined && (o.owner === spec.target || encloses(o.box, anchorBox))).map(o => o.box))
    const search = (inFrame: boolean): { best?: { x: number; y: number; cost: number }; fallback?: FallbackSeat; pushed: (y: number) => number } => {
    const outside = (x: number, y: number): boolean => inFrame && content !== undefined
      && !(x - NOTE_CLEARANCE >= content.x && y - NOTE_CLEARANCE >= content.y && x + w + NOTE_CLEARANCE <= content.right && y + h + NOTE_CLEARANCE <= content.bottom)
    const blocks = (index: number): boolean => {
      const owner = obstacles[index]!.owner
      return !(inFrame && owner !== undefined && framed.has(owner))
    }
    const extra = [...placedBoxes, ...leaders]
    // The per-note boxes (extra) are few: each read takes all of them and
    // skips those away from the height tested.
    const extraNear = bandIndex(extra)
    // The connector leaves the target and the frames enclosing it (a note
    // for a nested state sits outside them); it may cross no other obstacle
    // but the earlier notes' connectors. Whether `visit` answers true for a
    // box it may not cross that meets `run`:
    const connects = (index: number): boolean => blocks(index) && !exits.has(obstacleBoxes[index]!)
    const connectorExtraNear = bandIndex(placedBoxes), connectorExtra = connectorExtraNear(-Infinity, Infinity, true)
    const someConnectorBlocker = (run: Rectangle, visit: (box: Rectangle) => boolean): boolean =>
      someBoxMeeting(obstaclesNear(run.y, run.bottom, true), run, (box, index) => connects(index) && visit(box))
      || someBoxMeeting(connectorExtra, run, visit)

    // Push outward past obstacles at one height (monotone, hence
    // terminating). The anchor's own box lies behind the starting position
    // by construction (noteGap > NOTE_CLEARANCE), so it never registers. A
    // push that rounding leaves touching the obstacle it cleared steps a
    // further hair outward, or the same obstacle would be found again and
    // again while one behind it went unseen.
    // Every height lands at the first clear place outward from x0: a box
    // blocked by an obstacle stays blocked until it has passed that
    // obstacle, so taking the obstacles nearest first in the outward
    // direction lands where pushing past whichever is hit first would.
    // The obstacles and the per-note boxes (extra) are each in that order;
    // they are read merged, the obstacles first on a tie. Those wholly
    // behind x0 (reach: the farthest outward extent of those before them in
    // that order) are skipped.
    const right = spec.side === 'right'
    // A push for a seat search may stop once the seat is one the search
    // rejects (`stop`) and every seat farther out is too.
    const pushed = (y: number, stop?: (x: number) => boolean): number => {
      let x = x0
      if (stop?.(x)) return x
      const top = y - NOTE_CLEARANCE, bottom = top + (h + NOTE_CLEARANCE * 2)
      const fixed = obstaclesNear(top, bottom, right), added = extraNear(-Infinity, Infinity, right)
      // The box spans [x - NOTE_CLEARANCE, that + w + 2 * NOTE_CLEARANCE).
      const left0 = x - NOTE_CLEARANCE, right0 = left0 + (w + NOTE_CLEARANCE * 2)
      const behind = ({ reach }: OutwardOrder): number => {
        let low = 0, high = reach.length
        while (low < high) { const mid = (low + high) >> 1; if (right ? reach[mid]! <= left0 : reach[mid]! >= right0) low = mid + 1; else high = mid }
        return low
      }
      let i = behind(fixed), j = behind(added)
      for (;;) {
        while (i < fixed.order.length && !blocks(fixed.index[i]!)) i++
        let hit: Rectangle
        if (i < fixed.order.length && (j >= added.order.length || (right ? fixed.order[i]!.x <= added.order[j]!.x : fixed.order[i]!.right >= added.order[j]!.right))) hit = fixed.order[i++]!
        else if (j < added.order.length) hit = added.order[j++]!
        else break
        let boxLeft = x - NOTE_CLEARANCE, boxRight = boxLeft + (w + NOTE_CLEARANCE * 2)
        if (right ? hit.x >= boxRight : hit.right <= boxLeft) break
        if (!(top < hit.bottom && bottom > hit.y)) continue
        for (let guard = 0; guard < 4 && boxLeft < hit.right && boxRight > hit.x; guard++) {
          const next = right ? hit.right + NOTE_CLEARANCE : hit.x - NOTE_CLEARANCE - w
          x = next !== x ? next : right ? next + 1e-6 : next - 1e-6
          boxLeft = x - NOTE_CLEARANCE; boxRight = boxLeft + (w + NOTE_CLEARANCE * 2)
        }
        if (stop?.(x)) break
      }
      return x
    }
    const connectorClear = (x: number, y: number): boolean => {
      const points = stateNoteConnector({ x, y, width: w, height: h, side: spec.side }, anchor)
      return points.slice(1).every((b, i) => {
        const a = points[i]!
        const run = rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)
        return !someConnectorBlocker(run, () => true)
      })
    }
    // The connector to a seat at height y (stateNoteConnector) takes its
    // shape from the height alone, and one level run of it only grows as
    // the note moves outward: the last, when it runs level out to the note
    // (a seat above, below or level with the state), whose other runs stay
    // put; else the first, out to the elbow halfway to the note. Once that
    // run meets a box the connector may not cross (and `counts`), every
    // seat farther out fails too. The answer tells whether that is so for a
    // seat at x (for every x when a run that stays put is blocked).
    const connectorBlockedFrom = (y: number, counts: (box: Rectangle) => boolean = () => true): ((x: number) => boolean) => {
      const points = stateNoteConnector({ x: x0, y, width: w, height: h, side: spec.side }, anchor)
      const elbow = points.length > 3
      for (let i = 1; !elbow && i < points.length - 1; i++) {
        const a = points[i - 1]!, b = points[i]!
        if (someConnectorBlocker(rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1), counts)) return () => true
      }
      // The run from `from` at height `level`; the nearest box it can meet
      // outward is the first met in outward order.
      const from = elbow ? points[0]!.x : points[points.length - 2]!.x, level = elbow ? points[0]!.y : points[points.length - 1]!.y
      const nearest = ({ order, index, reach }: OutwardOrder, accept: (box: Rectangle, index: number) => boolean): number => {
        let low = 0, high = order.length
        while (low < high) { const mid = (low + high) >> 1; if (right ? reach[mid]! <= from - 1 : reach[mid]! >= from + 1) low = mid + 1; else high = mid }
        for (let i = low; i < order.length; i++) {
          const box = order[i]!
          if ((right ? from - 1 < box.right : from + 1 > box.x) && level - 1 < box.bottom && level + 1 > box.y && accept(box, index[i]!)) return right ? box.x : box.right
        }
        return right ? Infinity : -Infinity
      }
      const fixed = nearest(obstaclesNear(level - 1, level + 1, right), (box, index) => connects(index) && counts(box))
      const added = nearest(connectorExtraNear(-Infinity, Infinity, right), counts)
      const limit = right ? Math.min(fixed, added) : Math.max(fixed, added)
      // The run's outer end: the note's near side, or the elbow halfway to it.
      if (elbow) return right ? x => (from + x) / 2 + 1 > limit : x => (from + (x + w)) / 2 - 1 < limit
      return right ? x => x + 1 > limit : x => x + w - 1 < limit
    }

    // A side hemmed in by a sibling and the edges into both (an inner fork
    // branch) has no clear seat; the note then keeps the adjacent height,
    // pushed outward, and draws no connector (drawnStateNoteConnector).
    const reach = anchor.height + h + noteGap * 2
    let best: { x: number; y: number; cost: number } | undefined
    // A seat costs at least its height offset, so once that alone reaches
    // the best seat's cost no farther height can win.
    for (let step = 0; step * NOTE_SEAT_STEP <= reach && !(best && step > 0 && step * NOTE_SEAT_STEP >= best.cost); step++) {
      for (const dy of step === 0 ? [0] : [-step * NOTE_SEAT_STEP, step * NOTE_SEAT_STEP]) {
        if (best && Math.abs(dy) >= best.cost) continue
        const y = centredY + dy
        const within = best?.cost ?? Infinity, blocked = connectorBlockedFrom(y)
        const x = pushed(y, x => Math.abs(x - x0) + Math.abs(dy) >= within || blocked(x))
        const cost = Math.abs(x - x0) + Math.abs(dy)
        if (best && cost >= best.cost || outside(x, y)) continue
        if (connectorClear(x, y)) best = { x, y, cost }
      }
    }
    // No seat near the state is clear: the note still needs a connector to
    // its own state, so every height beside the layout (and the room) is
    // tried. A connector may cross no state, frame, edge label or other
    // note; the seat whose connector crosses fewest transitions wins, then
    // one not level with another state's side (where it would read as that
    // state's), then the nearer.
    let fallback: FallbackSeat | undefined
    if (!best) {
      const routes = new Set(obstacles.filter(o => o.route).map(o => o.box))
      const crossings = (x: number, y: number): number => {
        const points = stateNoteConnector({ x, y, width: w, height: h, side: spec.side }, anchor)
        let crossed = 0
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1]!, b = points[i]!
          const run = rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)
          if (someConnectorBlocker(run, o => { if (!routes.has(o)) return true; crossed++; return false })) return Infinity
        }
        return crossed
      }
      const reachOther = noteGap + UNSEATED_NOTE_SLACK
      const others = nodes.filter(other => access.nodeId(other) !== spec.target).map(other => boxOf(access.nodeBox(other))).filter(other => !encloses(anchorBox, other))
      const besideOther = (x: number, y: number): number => others.some(other => {
        const facing = spec.side === 'right' ? x - (other.x + other.width) : other.x - (x + w)
        return facing >= 0 && facing <= reachOther && y < other.y + other.height && other.y < y + h
      }) ? 1 : 0
      const consider = (x: number, y: number): void => {
        if (outside(x, y)) return
        const crossed = crossings(x, y)
        if (crossed === Infinity) return
        const seat: FallbackSeat = { x, y, cost: [crossed, besideOther(x, y), Math.abs(x - x0) + Math.abs(y - centredY)] }
        if (!fallback || fewerFallbackCost(seat.cost, fallback.cost)) fallback = seat
      }
      const top = Math.min(anchor.y, ...obstacles.map(o => o.box.y)) - h - noteGap, bottom = Math.max(anchor.y + anchor.height, ...obstacles.map(o => o.box.bottom)) + noteGap
      for (let step = 0; centredY - step * NOTE_SEAT_STEP >= top || centredY + step * NOTE_SEAT_STEP <= bottom; step++) {
        for (const dy of step === 0 ? [0] : [-step * NOTE_SEAT_STEP, step * NOTE_SEAT_STEP]) {
          // A seat whose connector meets anything but a transition is no seat.
          const blocked = connectorBlockedFrom(centredY + dy, box => !routes.has(box))
          consider(pushed(centredY + dy, blocked), centredY + dy)
        }
      }
    }
    return { best, fallback, pushed }
    }
    const inside = content === undefined ? undefined : search(true)
    const { best, fallback: outerFallback, pushed } = inside?.best ? inside : search(false)
    // The frame's own fallback wins unless the seat outside crosses fewer
    // transitions or reads as no other state's.
    const fallback = !inside?.fallback || outerFallback && fewerFallbackCost([outerFallback.cost[0], outerFallback.cost[1], Infinity], [inside.fallback.cost[0], inside.fallback.cost[1], 0]) ? outerFallback : inside.fallback
    // With no seat at all, the note keeps the adjacent height pushed outward
    // (clear of earlier notes and connectors too).
    const seat = best ?? fallback ?? { x: pushed(centredY), y: centredY }
    if (!best) unseated++
    if (!best && !fallback) orphans++
    else excess += Math.max(0, Math.hypot(Math.max(0, seat.x - anchorBox.right, anchorBox.x - seat.x - w), Math.max(0, seat.y - anchorBox.bottom, anchorBox.y - seat.y - h)) - noteGap - UNSEATED_NOTE_SLACK)

    placedBoxes.push(rectangleFromSize(seat.x, seat.y, w, h))
    placed.push(access.place(sourceIndex.get(spec)!, node !== undefined ? { kind: 'node', handle: node } : { kind: 'group', handle: group! }, rectangleFromSize(across ? seat.y : seat.x, across ? seat.x : seat.y, noteWidth, noteHeight), metrics, across))
    const leader = stateNoteConnector({ x: seat.x, y: seat.y, width: w, height: h, side: spec.side }, anchor)
    for (let i = 1; i < leader.length; i++) {
      const a = leader[i - 1]!, b = leader[i]!
      leaders.push(rectangleFromEdges(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1))
    }
  }
  return { placed, unseated, excess, orphans }
  }
  // Across the flow two notes can want one gap, and the first to land can
  // take the seat the other needed while a seat further round its own state
  // was also near (a note right of C and a note left of D, its neighbour in
  // the layer below). When a note lands unseated or farther than the note
  // gap plus UNSEATED_NOTE_SLACK, the notes also land in the opposite order,
  // and the order leaving fewer unseated notes, then less excess distance,
  // is kept; the notes keep their authored order. In any direction, a note left with
  // no seat its connector can reach (an earlier note in the way) has the
  // notes land in the opposite order too, and fewer such notes come first.
  const attempt = access.begin()
  try {
  const authored = placeInOrder(specs), { unseated, excess, orphans } = authored
  let placed = authored.placed
  if (specs.length > 1 && (orphans > 0 || across && (unseated > 0 || excess > 0))) {
    const reverseAttempt = access.begin()
    try {
      const reversed = placeInOrder(specs.toReversed())
      if (reversed.orphans !== orphans ? reversed.orphans < orphans : reversed.unseated < unseated || reversed.unseated === unseated && reversed.excess < excess - 0.5) {
        const reordered = specs.map(spec => reversed.placed.find(note => access.noteId(note) === spec.id)!)
        reverseAttempt.commit(); placed = reordered
      } else reverseAttempt.rollback()
    } catch (error) { reverseAttempt.rollback(); throw error }
  }

  // Uniform shift when any note went negative (left-side notes beside the
  // leftmost node). Translate-only: nodes, groups, edges, labels, notes all
  // move together, so certified routes stay valid.
  let minX = 0
  let minY = 0
  for (const p of placed) { const box = access.noteBox(p); minX = Math.min(minX, box.x); minY = Math.min(minY, box.y) }
  if (minX < 0 || minY < 0) {
    const dx = minX < 0 ? -minX + layoutPadding : 0
    const dy = minY < 0 ? -minY + layoutPadding : 0
    access.translate(dx, dy)
    for (const p of placed) { const box = access.noteBox(p); access.setNoteBox(p, rectangleFromSize(box.x + dx, box.y + dy, box.width, box.height)) }
  }
  attempt.commit()
  return placed
  } catch (error) { attempt.rollback(); throw error }
}


/** Height of the horizontal bands bandIndex sorts boxes into. */
const NOTE_OBSTACLE_BAND = 64
/** A box or query spanning this many bands is tested against everything. */
const NOTE_OBSTACLE_BANDS_PER_QUERY = 8

/** The bands a box or query from `top` to `bottom` spans, as one key, or
 * NaN when it spans too many to index (or is not finite). */
function noteObstacleBandKey(top: number, bottom: number): number {
  const first = Math.floor(Math.min(top, bottom) / NOTE_OBSTACLE_BAND), last = Math.floor(Math.max(top, bottom) / NOTE_OBSTACLE_BAND)
  return Number.isFinite(first) && Number.isFinite(last) && last - first < NOTE_OBSTACLE_BANDS_PER_QUERY ? first * NOTE_OBSTACLE_BANDS_PER_QUERY + last - first : NaN
}

/** Boxes in the order a box pushed rightward (by left edge) or leftward (by
 * right edge, descending) meets them, ties in list order, with the farthest
 * extent in that direction among each prefix of that order (`reach`) and
 * each box's place in its list (`index`). */
type OutwardOrder = { order: readonly Rectangle[]; index: Int32Array; reach: Float64Array }

/**
 * The boxes that may meet a horizontal band, each once, in outward order
 * (OutwardOrder): every box meeting the band is among them, and callers
 * test each one exactly. Seating a note tests many heights against every
 * obstacle; this keeps each test to the obstacles near that height. A query
 * spanning too many bands reads every box.
 */
function bandIndex(boxes: readonly Rectangle[]): (top: number, bottom: number, right: boolean) => OutwardOrder {
  // Sorted into bands at the first query that reads a few.
  let banded: { bands: Map<number, number[]>; everywhere: number[] } | undefined
  const band = (): { bands: Map<number, number[]>; everywhere: number[] } => {
    const bands = new Map<number, number[]>(), everywhere: number[] = []
    boxes.forEach((box, index) => {
      if (Number.isNaN(noteObstacleBandKey(box.y, box.bottom))) { everywhere.push(index); return }
      const first = Math.floor(Math.min(box.y, box.bottom) / NOTE_OBSTACLE_BAND), last = Math.floor(Math.max(box.y, box.bottom) / NOTE_OBSTACLE_BAND)
      for (let band = first; band <= last; band++) {
        const members = bands.get(band)
        if (members) members.push(index)
        else bands.set(band, [index])
      }
    })
    return { bands, everywhere }
  }
  const memo = new Map<number, OutwardOrder>()
  return (top, bottom, right) => {
    const key = noteObstacleBandKey(top, bottom), slot = Number.isNaN(key) ? (right ? -1 : -2) : key * 2 + (right ? 0 : 1)
    let near = memo.get(slot)
    if (!near) {
      let at: number[]
      if (Number.isNaN(key)) at = boxes.map((_, index) => index)
      else {
        const { bands, everywhere } = banded ??= band()
        const indices = [...everywhere]
        const first = Math.floor(Math.min(top, bottom) / NOTE_OBSTACLE_BAND), last = Math.floor(Math.max(top, bottom) / NOTE_OBSTACLE_BAND)
        for (let band = first; band <= last; band++) indices.push(...bands.get(band) ?? [])
        at = [...new Set(indices)].sort((a, b) => a - b)
      }
      at.sort(right ? (a, b) => boxes[a]!.x - boxes[b]!.x : (a, b) => boxes[b]!.right - boxes[a]!.right)
      const order = at.map(index => boxes[index]!), reach = new Float64Array(order.length)
      order.forEach((o, i) => { reach[i] = i === 0 ? (right ? o.right : o.x) : right ? Math.max(reach[i - 1]!, o.right) : Math.min(reach[i - 1]!, o.x) })
      near = { order, index: Int32Array.from(at), reach }
      memo.set(slot, near)
    }
    return near
  }
}

/** Whether `visit` answers true for a box meeting `run` (an open overlap),
 * given the boxes in rightward order (bandIndex). Those ending at or left
 * of `run` and those starting at or right of it are not read. */
function someBoxMeeting({ order, index, reach }: OutwardOrder, run: Rectangle, visit: (box: Rectangle, index: number) => boolean): boolean {
  let low = 0, high = order.length
  while (low < high) { const mid = (low + high) >> 1; if (reach[mid]! <= run.x) low = mid + 1; else high = mid }
  for (let i = low; i < order.length; i++) {
    const box = order[i]!
    if (box.x >= run.right) break
    if (run.x < box.right && run.y < box.bottom && run.bottom > box.y && visit(box, index[i]!)) return true
  }
  return false
}

/**
 * Place every `note left|right of X` box beside its target's FINAL geometry,
 * on the declared side, overlapping no node box, group box, edge segment,
 * edge-label pill or earlier note, with its connector (stateNoteConnector)
 * crossing none of them but the frames that enclose the target. Seats start
 * adjacent to the target, centred on it, and step up and down beside it; at
 * each height the note moves only OUTWARD past what it would overlap. The
 * seat nearest the adjacent centred one (outward distance plus vertical
 * offset) wins, earlier seats winning ties, so placement is deterministic.
 * Across the flow (notesAcrossFlow) the same search runs on the layout
 * transposed, x for y: a note below (or above) its state there is a note
 * beside it here, in the room reserveStateNoteRoom held.
 * Runs after the freeze as a translate-only pass: when a note lands at
 * negative coordinates the whole graph (notes included) shifts uniformly.
 */
/** A seat for a note no clear seat near its state held: transitions its
 * connector crosses, whether it sits level with another state's side, and
 * its distance from the adjacent centred seat. */
type FallbackSeat = { x: number; y: number; cost: [number, number, number] }
const fewerFallbackCost = (a: FallbackSeat['cost'], b: FallbackSeat['cost']): boolean =>
  a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2]

/** Reserved note seats depend only on the actual current scalar frames. */
export function stateNoteRoomFromFrames(nodes: readonly Pick<PositionedNode, 'id' | 'x' | 'y' | 'width' | 'height'>[], groups: readonly Pick<PositionedGroup, 'id' | 'x' | 'y' | 'width' | 'height'>[], graph: MermaidGraph, style: ResolvedRenderStyle, noteGap: number): Rectangle[] {
  if (!graph.stateNotes?.length) return []
  const across = notesAcrossFlow(graph), stacks = across ? stateNoteStacks(graph, style) : undefined
  return graph.stateNotes.flatMap(spec => {
    const anchor = nodes.find(n => n.id === spec.target) ?? groups.find(g => g.id === spec.target)
    if (!anchor) return []
    if (stacks) {
      const { outward, along } = stacks.get(noteSideKey(spec))!, x = anchor.x + (anchor.width - along) / 2
      return [spec.side === 'left' ? rectangleFromSize(x, anchor.y - outward - noteGap, along, outward + noteGap) : rectangleFromSize(x, anchor.y + anchor.height, along, outward + noteGap)]
    }
    const width = stateNoteSize(spec, style).width + noteGap
    return [spec.side === 'left' ? rectangleFromSize(anchor.x - width, anchor.y, width, anchor.height) : rectangleFromSize(anchor.x + anchor.width, anchor.y, width, anchor.height)]
  })
}
