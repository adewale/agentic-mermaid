/** Class namespace header lanes on the slab: the header-route repair (a
 * route that crosses a namespace header band other than straight beside the
 * title takes a bypass around the band), the carrier-separation proof its
 * candidates and the rounded final check use, and the rounded-corner hull
 * check shared with note seats. Moved from src/class/header-lanes.ts and
 * src/class/owned-surfaces.ts (repairClassHeaderRoutes). Every check charges
 * the request's class ledger and is certified only when it completes. */
import { classRelationshipLineStyle } from '../../../class/parser.ts'
import { classRelationshipTerminalClearance, type ClassMarkerPiece } from '../../../class/relationship-paint.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { simplifyOrthogonal } from '../../../layout/orthogonal-polyline.ts'
import { extendTerminalRuns } from '../../../layout/terminal-clearance.ts'
import { projectRoundedConnectorPath } from '../../../scene/rounded-connector-path.ts'
import { chargeComparisons } from '../../../shared/ink-index.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from '../../../shared/rectangle.ts'
import { formatSvgNumber } from '../../../shared/svg-number.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { Point } from '../../../types.ts'
import { type ClassPlacement, routePoints } from './place.ts'
import { carrierEntersMarker, cards } from './route.ts'
import { chargeClassWork, type ClassWork, emitted, emittedBox, emittedPoint, expanded, frameHeader, HEADER_DETOUR_GAP, headerPermits, markerEntersBox, markerPaint, polygonBox, routeBreaksHeader, routeEnters, segmentEntersBox } from './surfaces.ts'

type Sized = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
type Charge = () => void
type Piece = { owner: number; kind: 'strip' | 'join' | 'curve'; segment: number; box: Rectangle; axis: 'x' | 'y' }
type Entry = { key: number; piece: Piece }
type Route = { from: string; to: string; dashed: boolean; raw: Point[]; points: Point[] }
/** A relationship's carrier as the peer proof reads it. */
interface LiveRoute { from: string; to: string; dashed: boolean; points: readonly Point[] }
export interface HeaderPeerContext {
  readonly routes: readonly Route[]
  readonly pieces: readonly Piece[]
  readonly horizontal: readonly Entry[]
  readonly vertical: readonly Entry[]
  readonly horizontalEnds: readonly Entry[]
  readonly verticalEnds: readonly Entry[]
  readonly cornersX: readonly Entry[]
  readonly cornersY: readonly Entry[]
  readonly cornerHalfX: number
  readonly cornerHalfY: number
  readonly half: number
  readonly radius: number
}

export const HEADER_ESCAPE_GAP = 8
const written = (v: number): number => Number(formatSvgNumber(v))
const refuse = (message: string): never => { throw new LayoutCertificationError([{ strategy: 'class-header-lanes', violations: [message] }]) }
/** One unit of the request's ledger, or the header-lane refusal. */
const payer = (work: ClassWork, message: string): Charge => () => { if (!chargeClassWork(work)) refuse(message) }
// Not rectanglesOverlap: join boxes can have zero width, and this form never
// counts a degenerate box as overlapping.
const intersects = (a: Rectangle, b: Rectangle): boolean => Math.max(a.x, b.x) < Math.min(a.right, b.right) && Math.max(a.y, b.y) < Math.min(a.bottom, b.bottom)
const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y

function liveRoutes(p: ClassPlacement): LiveRoute[] {
  return p.model.diagram.relationships.map((rel, index) => ({ from: rel.from, to: rel.to, dashed: classRelationshipLineStyle(rel) === 'dashed', points: routePoints(p.slab, p.routes[index]!.path) }))
}

/** The stroke pieces of a written carrier: butt strips, sharp miters as the
 * outer quarter-square, rounded corners as their quadratic's control hull. */
function primitives(points: readonly Point[], owner: number, half: number, radius: number, tick: Charge, raw: readonly Point[] = points): Piece[] | undefined {
  const pieces: Piece[] = []
  for (let i = 1; i < points.length; i++) {
    tick()
    const a = points[i - 1]!, b = points[i]!
    if (same(a, b) || a.x !== b.x && a.y !== b.y) return undefined
    if (half > 0) pieces.push({ owner, kind: 'strip', segment: i - 1, axis: a.y === b.y ? 'x' : 'y', box: a.y === b.y ? rectangleFromEdges(Math.min(a.x, b.x), a.y - half, Math.max(a.x, b.x), a.y + half) : rectangleFromEdges(a.x - half, Math.min(a.y, b.y), a.x + half, Math.max(a.y, b.y)) })
    if (i + 1 === points.length) continue
    const c = points[i + 1]!, ux = Math.sign(b.x - a.x), uy = Math.sign(b.y - a.y), vx = Math.sign(c.x - b.x), vy = Math.sign(c.y - b.y), turn = ux * vy - uy * vx
    if (!turn || half <= 0) continue
    if (radius > 0) {
      // The raw Manhattan interpolation, then numeric serialization, as the
      // rounded connector projection and the SVG writer spell it.
      const ra = raw[i - 1]!, rb = raw[i]!, rc = raw[i + 1]!, previousLength = Math.abs(rb.x - ra.x) + Math.abs(rb.y - ra.y), nextLength = Math.abs(rc.x - rb.x) + Math.abs(rc.y - rb.y), r = Math.min(radius, previousLength / 2, nextLength / 2)
      const before = { x: written(rb.x + (ra.x - rb.x) * (r / previousLength)), y: written(rb.y + (ra.y - rb.y) * (r / previousLength)) }, after = { x: written(rb.x + (rc.x - rb.x) * (r / nextLength)), y: written(rb.y + (rc.y - rb.y) * (r / nextLength)) }
      pieces.push({ owner, kind: 'curve', segment: i - 1, axis: 'x', box: rectangleFromEdges(Math.min(before.x, b.x, after.x) - half, Math.min(before.y, b.y, after.y) - half, Math.max(before.x, b.x, after.x) + half, Math.max(before.y, b.y, after.y) + half) })
    } else {
      const side = turn > 0 ? -1 : 1, dx = (-uy * side + -vy * side) * half, dy = (ux * side + vx * side) * half
      pieces.push({ owner, kind: 'join', segment: i - 1, axis: 'x', box: rectangleFromEdges(Math.min(b.x, b.x + dx), Math.min(b.y, b.y + dy), Math.max(b.x, b.x + dx), Math.max(b.y, b.y + dy)) })
    }
  }
  return pieces
}
function carrier(route: LiveRoute, tick: Charge): Route {
  const raw: Point[] = [], points: Point[] = []
  for (const p of route.points) {
    tick()
    if (![p.x, p.y].every(Number.isFinite)) throw new TypeError('Nonfinite Class header carrier')
    raw.push({ x: p.x, y: p.y }); points.push({ x: written(p.x), y: written(p.y) })
  }
  return { from: route.from, to: route.to, dashed: route.dashed, raw, points }
}
function context(live: readonly LiveRoute[], style: ResolvedRenderStyle, tick: Charge): HeaderPeerContext {
  const half = written(style.lineWidth) / 2, radius = style.edgeBendRadius, routes: Route[] = [], pieces: Piece[] = []
  if (![half, radius].every(Number.isFinite) || half < 0 || radius < 0) throw new TypeError('Nonfinite Class header stroke')
  for (let owner = 0; owner < live.length; owner++) {
    tick()
    const route = carrier(live[owner]!, tick)
    routes.push(route)
    pieces.push(...(primitives(route.points, owner, half, radius, tick, route.raw) ?? refuse('Unproved noncardinal Class header carrier')))
  }
  return { ...indexPieces(pieces, routes, tick), routes, pieces, half, radius }
}
function indexPieces(pieces: readonly Piece[], routes: readonly Route[], tick: Charge) {
  const horizontal: Entry[] = [], vertical: Entry[] = [], horizontalEnds: Entry[] = [], verticalEnds: Entry[] = [], cornersX: Entry[] = [], cornersY: Entry[] = []
  let cornerHalfX = 0, cornerHalfY = 0
  for (const p of pieces) {
    tick()
    if (p.kind === 'strip') {
      const a = routes[p.owner]!.points[p.segment]!, b = routes[p.owner]!.points[p.segment + 1]!
      if (p.axis === 'x') { horizontal.push({ key: a.y, piece: p }); horizontalEnds.push({ key: a.x, piece: p }, { key: b.x, piece: p }) }
      else { vertical.push({ key: a.x, piece: p }); verticalEnds.push({ key: a.y, piece: p }, { key: b.y, piece: p }) }
    } else {
      cornersX.push({ key: (p.box.x + p.box.right) / 2, piece: p }); cornersY.push({ key: (p.box.y + p.box.bottom) / 2, piece: p })
      cornerHalfX = Math.max(cornerHalfX, (p.box.right - p.box.x) / 2); cornerHalfY = Math.max(cornerHalfY, (p.box.bottom - p.box.y) / 2)
    }
  }
  for (const entries of [horizontal, vertical, horizontalEnds, verticalEnds, cornersX, cornersY]) chargeComparisons(entries, (a, b) => a.key - b.key || a.piece.owner - b.piece.owner || a.piece.segment - b.piece.segment, tick)
  return { horizontal, vertical, horizontalEnds, verticalEnds, cornersX, cornersY, cornerHalfX, cornerHalfY }
}
/** The context for the current carriers: unchanged owners keep their sorted
 * entries; changed owners are re-read and merged in. */
function refresh(c: HeaderPeerContext, live: readonly LiveRoute[], style: ResolvedRenderStyle, tick: Charge): HeaderPeerContext {
  if (c.routes.length !== live.length || c.half !== written(style.lineWidth) / 2 || c.radius !== style.edgeBendRadius) return context(live, style, tick)
  const changed = new Set<number>(), routes: Route[] = [], added: Piece[] = []
  for (let owner = 0; owner < live.length; owner++) {
    tick()
    const r = live[owner]!, old = c.routes[owner]!
    let unchanged = r.from === old.from && r.to === old.to && r.dashed === old.dashed && r.points.length === old.raw.length
    if (unchanged) for (let i = 0; i < r.points.length; i++) { tick(); if (!same(r.points[i]!, old.raw[i]!)) { unchanged = false; break } }
    if (unchanged) { routes.push(old); continue }
    changed.add(owner)
    const route = carrier(r, tick)
    routes.push(route)
    for (const piece of primitives(route.points, owner, c.half, c.radius, tick, route.raw) ?? refuse('Unproved noncardinal Class header carrier')) { tick(); added.push(piece) }
  }
  if (!changed.size) return c
  const pieces: Piece[] = []
  for (const piece of c.pieces) { tick(); if (!changed.has(piece.owner)) pieces.push(piece) }
  for (const piece of added) { tick(); pieces.push(piece) }
  const delta = indexPieces(added, routes, tick)
  const merge = (old: readonly Entry[], extra: readonly Entry[]): Entry[] => {
    tick()
    const out: Entry[] = []
    let i = 0
    for (const entry of old) {
      tick()
      if (changed.has(entry.piece.owner)) continue
      while (i < extra.length) {
        tick()
        const next = extra[i]!
        if ((next.key - entry.key || next.piece.owner - entry.piece.owner || next.piece.segment - entry.piece.segment) > 0) break
        out.push(next); i++
      }
      out.push(entry)
    }
    for (; i < extra.length; i++) { tick(); out.push(extra[i]!) }
    return out
  }
  return { routes, pieces, half: c.half, radius: c.radius,
    horizontal: merge(c.horizontal, delta.horizontal), vertical: merge(c.vertical, delta.vertical),
    horizontalEnds: merge(c.horizontalEnds, delta.horizontalEnds), verticalEnds: merge(c.verticalEnds, delta.verticalEnds),
    cornersX: merge(c.cornersX, delta.cornersX), cornersY: merge(c.cornersY, delta.cornersY),
    cornerHalfX: Math.max(c.cornerHalfX, delta.cornerHalfX), cornerHalfY: Math.max(c.cornerHalfY, delta.cornerHalfY) }
}

function* range(entries: readonly Entry[], lo: number, hi: number, tick: Charge): Generator<Piece> {
  let l = 0, r = entries.length
  while (l < r) { tick(); const m = (l + r) >>> 1; if (entries[m]!.key < lo) l = m + 1; else r = m }
  for (; l < entries.length; l++) { tick(); const e = entries[l]!; if (e.key > hi) break; yield e.piece }
}
function* peers(p: Piece, c: HeaderPeerContext, tick: Charge): Generator<Piece> {
  const b = p.box, h = c.half, seen = new Set<Piece>(), lists: Array<Generator<Piece>> = []
  if (p.kind === 'strip' && p.axis === 'x') lists.push(range(c.horizontal, b.y - h, b.bottom + h, tick), range(c.vertical, b.x - h, b.x + h, tick), range(c.vertical, b.right - h, b.right + h, tick), range(c.verticalEnds, b.y - h, b.bottom + h, tick), range(c.cornersY, b.y - c.cornerHalfY, b.bottom + c.cornerHalfY, tick))
  else if (p.kind === 'strip') lists.push(range(c.vertical, b.x - h, b.right + h, tick), range(c.horizontal, b.y - h, b.y + h, tick), range(c.horizontal, b.bottom - h, b.bottom + h, tick), range(c.horizontalEnds, b.x - h, b.right + h, tick), range(c.cornersX, b.x - c.cornerHalfX, b.right + c.cornerHalfX, tick))
  else lists.push(range(c.horizontal, b.y - h, b.bottom + h, tick), range(c.vertical, b.x - h, b.right + h, tick), range(c.cornersX, b.x - c.cornerHalfX, b.right + c.cornerHalfX, tick))
  for (const list of lists) for (const q of list) { tick(); if (!seen.has(q)) { seen.add(q); yield q } }
}
function proper(a: Point, b: Point, c: Point, d: Point): boolean {
  if (a.x === b.x && c.y === d.y) return Math.min(a.y, b.y) < c.y && c.y < Math.max(a.y, b.y) && Math.min(c.x, d.x) < a.x && a.x < Math.max(c.x, d.x)
  return a.y === b.y && c.x === d.x && Math.min(a.x, b.x) < c.x && c.x < Math.max(a.x, b.x) && Math.min(c.y, d.y) < a.y && a.y < Math.max(c.y, d.y)
}
/** Two carriers may meet only at an authored common endpoint. */
function sharedTerminalContact(box: Rectangle, a: Route, b: Route, p: Piece, q: Piece, half: number, tick: Charge): boolean {
  if (p.kind !== 'strip' || q.kind !== 'strip' || p.axis === q.axis) return false
  for (const afrom of [true, false]) for (const bfrom of [true, false]) {
    tick()
    if (p.segment !== (afrom ? 0 : a.points.length - 2) || q.segment !== (bfrom ? 0 : b.points.length - 2)) continue
    if ((afrom ? a.from : a.to) !== (bfrom ? b.from : b.to)) continue
    const ap = a.points[afrom ? 0 : a.points.length - 1]!, bp = b.points[bfrom ? 0 : b.points.length - 1]!
    if (same(ap, bp) && box.x >= ap.x - half && box.right <= ap.x + half && box.y >= ap.y - half && box.bottom <= ap.y + half) return true
  }
  return false
}
/** Whether a carrier's stroke pieces stay clear of every other carrier's,
 * except proper crossings and shared authored endpoints. */
function peerClear(own: Route, owner: number, c: HeaderPeerContext, tick: Charge): boolean {
  const ink = primitives(own.points, owner, c.half, c.radius, tick, own.raw)
  if (!ink) return false
  for (const p of ink) for (const q of peers(p, c, tick)) {
    tick()
    if (q.owner === owner || !intersects(p.box, q.box)) continue
    const peer = c.routes[q.owner]!
    if (p.kind === 'strip' && q.kind === 'strip') {
      tick()
      if (proper(own.points[p.segment]!, own.points[p.segment + 1]!, peer.points[q.segment]!, peer.points[q.segment + 1]!)) continue
    }
    const meet = rectangleFromEdges(Math.max(p.box.x, q.box.x), Math.max(p.box.y, q.box.y), Math.min(p.box.right, q.box.right), Math.min(p.box.bottom, q.box.bottom))
    if (!sharedTerminalContact(meet, own, peer, p, q, c.half, tick)) return false
  }
  return true
}
function trialPeerClear(points: readonly Point[], owner: number, c: HeaderPeerContext, tick: Charge): boolean {
  const original = c.routes[owner]!
  return peerClear({ from: original.from, to: original.to, dashed: original.dashed, raw: points.map(p => { tick(); return { ...p } }), points: points.map(p => { tick(); return { x: written(p.x), y: written(p.y) } }) }, owner, c, tick)
}

interface DetourCandidate { points: Point[]; context: HeaderPeerContext }
/** Two original orientations, then the earliest finite stroke-critical
 * offsets; both bypass rows and the cross lane move. No canvas growth. */
function* detourCandidates(header: Rectangle, a0: Point, b0: Point, owner: number, live: readonly LiveRoute[], p: ClassPlacement, gap: number, escape: number, tick: Charge, prior: HeaderPeerContext | undefined): Generator<DetourCandidate> {
  const style = p.model.style, c = prior ? refresh(prior, live, style, tick) : context(live, style, tick), a = { x: written(a0.x), y: written(a0.y) }, b = { x: written(b0.x), y: written(b0.y) }
  const vertical = a.x === b.x
  if (!vertical && a.y !== b.y) return
  const main = vertical ? 'y' : 'x', cross = vertical ? 'x' : 'y', h = header
  const start = written(h[main]), size = written(vertical ? h.height : h.width), lo = written(start - gap), hi = written(start + size + gap)
  if (Math.min(a[main], b[main]) >= lo || Math.max(a[main], b[main]) <= hi) return
  const bases = [{ side: 'low' as const, lane: written(h[cross] - escape) }, { side: 'high' as const, lane: written(h[cross] + (vertical ? h.width : h.height) + escape) }].sort((l, r) => Math.abs(l.lane - a[cross]) - Math.abs(r.lane - a[cross]))
  const maximum = Math.min(lo - Math.min(a[main], b[main]), Math.max(a[main], b[main]) - hi), quantum = Math.max(1, written(style.lineWidth)), offsets = new Set<number>([0])
  const add = (n: number) => { if (n > 0 && Number.isFinite(n)) { const offset = Math.ceil(n / quantum) * quantum; if (offset < maximum) offsets.add(offset) } }
  for (const piece of c.pieces) {
    tick()
    if (piece.owner === owner) continue
    const low = vertical ? piece.box.y : piece.box.x, high = vertical ? piece.box.bottom : piece.box.right, left = vertical ? piece.box.x : piece.box.y, right = vertical ? piece.box.right : piece.box.bottom
    add(lo + c.half - low); add(high + c.half - hi); add(bases.find(v => v.side === 'low')!.lane + c.half - left); add(right + c.half - bases.find(v => v.side === 'high')!.lane)
  }
  const ordered = [...offsets]
  chargeComparisons(ordered, (x, y) => x - y, tick)
  for (const offset of ordered) for (const base of bases) {
    tick()
    const low = written(lo - offset), high = written(hi + offset), lane = written(base.lane + (base.side === 'low' ? -offset : offset))
    const before = { ...a, [main]: a[main] < b[main] ? low : high }, after = { ...b, [main]: a[main] < b[main] ? high : low }
    const points = [before, { ...before, [cross]: lane }, { ...after, [cross]: lane }, after]
    if (points.some(q => q.x < c.half || q.y < c.half || q.x > p.width - c.half || q.y > p.height - c.half)) continue
    yield { points, context: c }
  }
}

// ---------------------------------------------------------------- route shape
/** A written orthogonal route with no self-overlap or self-crossing. */
function simpleRoute(route: readonly Point[]): boolean {
  const points = simplifyOrthogonal(route.map(emittedPoint))
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, vertical = a.x === b.x
    if (!vertical && a.y !== b.y) return false
    for (let j = 1; j < i; j++) {
      const c = points[j - 1]!, d = points[j]!, peerVertical = c.x === d.x
      if (vertical === peerVertical) {
        const axis = vertical ? 'y' : 'x', fixed = vertical ? 'x' : 'y'
        if (a[fixed] !== c[fixed]) continue
        const low = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])), high = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))
        if (j === i - 1 ? low < high : low <= high) return false
      } else if (j !== i - 1) {
        const x = vertical ? a.x : c.x, y = vertical ? c.y : a.y
        if (x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y) && x >= Math.min(c.x, d.x) && x <= Math.max(c.x, d.x) && y >= Math.min(c.y, d.y) && y <= Math.max(c.y, d.y)) return false
      }
    }
  }
  return true
}
/** The full-width envelope of a written carrier; undefined when unknown. */
export function carrierSupport(points: readonly Point[], width: number, pay: Charge): Rectangle | undefined {
  pay()
  if (!(width > 0) || !Number.isFinite(width)) return undefined
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const point of points) {
    pay()
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined
    x0 = Math.min(x0, point.x); y0 = Math.min(y0, point.y)
    x1 = Math.max(x1, point.x); y1 = Math.max(y1, point.y)
  }
  x0 -= width; y0 -= width; x1 += width; y1 += width
  if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return undefined
  return rectangleFromEdges(x0, y0, x1, y1)
}
/** Whether a carrier envelope may meet a marker box (overlap is unproved). */
export function supportMayMeet(support: Rectangle | undefined, box: Rectangle, pay: Charge): boolean {
  pay()
  if (!support || !(box.width >= 0 && box.height >= 0)) return true
  const x1 = box.x + box.width, y1 = box.y + box.height,
    error = (Math.abs(support.x) + Math.abs(support.y) + Math.abs(support.right) + Math.abs(support.bottom) + Math.abs(box.x) + Math.abs(box.y) + Math.abs(x1) + Math.abs(y1)) * 1e-10 + 1e-9,
    left = box.x - support.right, right = support.x - x1, top = box.y - support.bottom, bottom = support.y - y1
  return !Number.isFinite(error) || !Number.isFinite(left) || !Number.isFinite(right) || !Number.isFinite(top) || !Number.isFinite(bottom)
    || !(left > error || right > error || top > error || bottom > error)
}
/** A new sharp right-angle join's miter square entering a marker. */
function newMiterEntersMarker(route: readonly Point[], original: readonly Point[], pieces: readonly ClassMarkerPiece[], width: number): boolean {
  const half = width / 2
  if (!(half > 0)) return false
  for (let i = 1; i + 1 < route.length; i++) {
    const a = emittedPoint(route[i - 1]!), q = emittedPoint(route[i]!), b = emittedPoint(route[i + 1]!)
    if (!((a.x === q.x && q.y === b.y) || (a.y === q.y && q.x === b.x))) continue
    if (original.some((o, j) => j > 0 && j + 1 < original.length && emitted(o.x) === q.x && emitted(o.y) === q.y && emitted(original[j - 1]!.x) === a.x && emitted(original[j - 1]!.y) === a.y && emitted(original[j + 1]!.x) === b.x && emitted(original[j + 1]!.y) === b.y)) continue
    if (markerEntersBox(pieces, { x: q.x - half, y: q.y - half, width, height: width })) return true
  }
  return false
}
/** Each new rounded corner's emitted control hull stays clear of the boxes
 * and markers; an overlapping hull is unproved, not a collision claim. */
export function newRoundedCornersClear(route: readonly Point[], original: readonly Point[], boxes: readonly Sized[], markers: readonly ClassMarkerPiece[][], style: ResolvedRenderStyle, charge?: Charge): boolean {
  if (!(style.edgeBendRadius > 0)) return true
  const half = emitted(style.lineWidth) / 2
  for (let i = 1; i + 1 < route.length; i++) {
    charge?.()
    const a = route[i - 1]!, q = route[i]!, b = route[i + 1]!
    if (original.some((o, j) => { charge?.(); return j > 0 && j + 1 < original.length && o.x === q.x && o.y === q.y && original[j - 1]!.x === a.x && original[j - 1]!.y === a.y && original[j + 1]!.x === b.x && original[j + 1]!.y === b.y })) continue
    const projection = projectRoundedConnectorPath([a, q, b], style.edgeBendRadius, { metric: 'manhattan' })
    if (projection.geometry.kind !== 'path') return false
    const match = /L([^LQ]+)Q([^LQ]+)/.exec(projection.geometry.d)
    if (!match) continue
    const values = (match[1] + ' ' + match[2]).trim().split(/[ ,]+/).map(Number)
    if (values.length !== 6 || values.some(v => !Number.isFinite(v))) return false
    const hull: Point[] = [{ x: emitted(values[0]!), y: emitted(values[1]!) }, { x: emitted(values[2]!), y: emitted(values[3]!) }, { x: emitted(values[4]!), y: emitted(values[5]!) }]
    if (boxes.some(box => { charge?.(); return polygonBox(hull, expanded(emittedBox(box), half), charge) })) return false
    const xs = hull.map(h => h.x), ys = hull.map(h => h.y)
    const bounds = { x: Math.min(...xs) - half, y: Math.min(...ys) - half, width: Math.max(...xs) - Math.min(...xs) + 2 * half, height: Math.max(...ys) - Math.min(...ys) + 2 * half }
    if (markers.some(pieces => { charge?.(); return markerEntersBox(pieces, bounds, charge) })) return false
  }
  return true
}

// ---------------------------------------------------------------- repair
/** Route every relationship that breaks a namespace header band around it:
 * the scarcest bypass first, each segment through the first candidate lane
 * that enters no card, header, title, interface glyph or marker and keeps
 * clear of every other carrier. Returns the changed relationships. */
export function repairHeaderRoutes(p: ClassPlacement, work: ClassWork): Set<number> {
  const changed = new Set<number>()
  if (!p.frames.length) return changed
  const style = p.model.style, relationships = p.model.diagram.relationships, pay = payer(work, 'Class header proof work limit'), tick = payer(work, 'Class header carrier proof work limit')
  const frameHeaders = p.frames.map(frame => frameHeader(p, frame))
  const headers = frameHeaders.map(header => { pay(); return expanded({ x: header.x, y: header.y, width: header.width, height: header.headerHeight }, style.lineWidth / 2) })
  const markers = markerPaint(p, pay), all = cards(p), solid = all.filter(c => { pay(); return !c.isInterface }), furniture: Rectangle[] = [], balls = new Map<string, Rectangle>()
  let titleFloor = 0
  for (const node of all) {
    pay()
    if (!node.isInterface) continue
    if (node.interfaceBox) balls.set(node.id, rectangleFromSize(node.interfaceBox.x, node.interfaceBox.y, node.interfaceBox.width, node.interfaceBox.height))
    const block = node.labelBlock
    furniture.push(rectangleFromSize(node.x + (node.width - block.width) / 2, node.y + node.headerHeight / 2 - block.height / 2, block.width, block.height))
  }
  if (p.title?.block) {
    pay()
    const title = p.title, block = title.block!
    furniture.push(rectangleFromSize(title.x - block.width / 2, title.y - block.height / 2, block.width, block.height))
    titleFloor = title.y + block.height / 2 + style.lineWidth / 2
  }
  const detourBoxes = [...solid.map(c => { pay(); return expanded(c, style.lineWidth / 2) }), ...[...furniture, ...balls.values()].map(c => { pay(); return expanded(c, style.lineWidth / 2) })]
  const localBoxes = [...detourBoxes, ...headers], markerPieces = markers.map(m => m.pieces)
  const gap = Math.max(HEADER_DETOUR_GAP, style.lineWidth / 2), escape = Math.max(HEADER_ESCAPE_GAP, style.edgeBendRadius + style.lineWidth / 2)
  let peerContext: HeaderPeerContext | undefined
  // Scarce bypass room is allocated first; authored order breaks ties.
  const order = relationships.map((_, ri) => {
    pay()
    const points = routePoints(p.slab, p.routes[ri]!.path)
    let slack = Infinity
    for (const [k, header] of headers.entries()) for (let i = 1; i < points.length; i++) {
      pay()
      const a = emittedPoint(points[i - 1]!), b = emittedPoint(points[i]!)
      if (!segmentEntersBox(a, b, header) || headerPermits(frameHeaders[k]!, points, points[i - 1]!, points[i]!, style)) continue
      const vertical = a.x === b.x
      if (!vertical && a.y !== b.y) continue
      const main = vertical ? 'y' : 'x', start = emitted(header[main]), size = emitted(vertical ? header.height : header.width), lo = emitted(start - gap), hi = emitted(start + size + gap)
      slack = Math.min(slack, lo - Math.min(a[main], b[main]), Math.max(a[main], b[main]) - hi)
    }
    return { ri, slack }
  })
  chargeComparisons(order, (a, b) => a.slack - b.slack || a.ri - b.ri, pay)
  for (const { ri } of order) {
    pay()
    const rel = relationships[ri]!, clearance = classRelationshipTerminalClearance(rel, style)
    for (const [k, header] of headers.entries()) {
      pay()
      if (!routeBreaksHeader(frameHeaders[k]!, header, routePoints(p.slab, p.routes[ri]!.path), style)) continue
      let points = routePoints(p.slab, p.routes[ri]!.path)
      for (let segment = 1; segment < points.length; segment++) {
        pay()
        const a = points[segment - 1]!, b = points[segment]!
        if (!segmentEntersBox(a, b, header) || headerPermits(frameHeaders[k]!, points, a, b, style)) continue
        let accepted: { points: Point[]; length: number } | undefined
        for (const candidate of detourCandidates(header, a, b, ri, liveRoutes(p), p, gap, escape, tick, peerContext)) {
          peerContext = candidate.context
          pay()
          const detour = candidate.points
          if (detour.some(q => { pay(); return q.y < titleFloor })) continue
          // Other headers are judged on the whole trial below, by the header rule.
          if (routeEnters(detour, header) || detourBoxes.some(box => { pay(); return routeEnters(detour, box) })) continue
          const support = carrierSupport(detour, style.lineWidth, pay)
          if (markers.some(m => supportMayMeet(support, m.box, pay) && detour.some((q, i) => { pay(); return i > 0 && carrierEntersMarker(detour[i - 1]!, q, m.pieces, style.lineWidth) }))) continue
          const raw = simplifyOrthogonal([...points.slice(0, segment), ...detour, ...points.slice(segment)])
          const trial = extendTerminalRuns(raw, clearance)
          if (!trial) continue
          if (trial !== raw && markers.some(m => trial.some((q, i) => {
            pay()
            if (!i || m.edge === ri && (m.endpoint === 'from' && i === 1 || m.endpoint === 'to' && i === trial.length - 1)) return false
            const t = trial[i - 1]!, oldA = raw[i - 1]!, oldB = raw[i]!
            if (t.x === oldA.x && t.y === oldA.y && q.x === oldB.x && q.y === oldB.y) return false
            return carrierEntersMarker(t, q, m.pieces, style.lineWidth)
          }))) continue
          if (!simpleRoute(trial) || (style.edgeBendRadius <= 0 && markers.some(m => { pay(); return newMiterEntersMarker(trial, points, m.pieces, style.lineWidth) }))) continue
          if (style.edgeBendRadius > 0 && !newRoundedCornersClear(trial, points, localBoxes, markerPieces, style, pay)) continue
          if (!same(trial[0]!, points[0]!) || !same(trial.at(-1)!, points.at(-1)!)) continue
          // A lollipop's relationship starts at its own ball: that end segment touches it.
          if ([...balls].some(([id, ball]) => { pay(); return routeEnters(trial.slice(rel.from === id ? 1 : 0, rel.to === id ? -1 : undefined), ball) })) continue
          if ([...solid, ...furniture].some(box => { pay(); return routeEnters(trial, box) }) || headers.some((h, other) => { pay(); return h !== header && !routeBreaksHeader(frameHeaders[other]!, h, points, style) && routeBreaksHeader(frameHeaders[other]!, h, trial, style) })) continue
          tick()
          if (!trialPeerClear(trial, ri, candidate.context, tick)) continue
          pay()
          accepted = { points: trial, length: detour.length }
          break
        }
        if (accepted) {
          pay()
          p.slab.replacePathPoints(p.routes[ri]!.path, p.model.relationOwners[ri]!, accepted.points)
          points = accepted.points
          changed.add(ri)
          segment += Math.max(0, accepted.length - 2)
        }
      }
    }
  }
  return changed
}

/** Every changed carrier, on the final geometry, keeps clear of every other. */
export function assertHeaderPeersClear(p: ClassPlacement, changed: ReadonlySet<number>, work: ClassWork): void {
  if (!changed.size) return
  const tick = payer(work, 'Class header carrier proof work limit'), c = context(liveRoutes(p), p.model.style, tick)
  for (const owner of changed) {
    tick()
    if (!peerClear(c.routes[owner]!, owner, c, tick)) refuse(`No proved final header carrier separation for ${c.routes[owner]!.from} -> ${c.routes[owner]!.to}`)
  }
}
