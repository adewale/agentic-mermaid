/** Class finishing on the slab: the repairs that move geometry after ELK
 * (title band, contact projection, arrivals beside namespace titles, note and
 * annotation seats, self-loop contacts, header-route repair) in the
 * positioned pipeline's order. Moved from src/class/layout.ts,
 * owned-surfaces.ts, elk-contacts.ts and annotation-seats.ts, then the final
 * checks (checks.ts, header-lanes.ts). */
import { classInterfaceMarker } from '../../../class/interface-occurrences.ts'
import { CLASS_TEXT_CANDIDATE_LIMIT, classEndpointTextCandidates, RELATION_LABEL_HALO_WIDTH, RELATION_LABEL_OFFSET_Y, type ClassMarkerPiece } from '../../../class/relationship-paint.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { writtenCoordinateGapLessThan } from '../../../layout/measured-route-safety.ts'
import { simplifyOrthogonal } from '../../../layout/orthogonal-polyline.ts'
import { connectorMarkerPaintRegions } from '../../../scene/bounds.ts'
import { connector } from '../../../scene/marks.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromEdges, rectangleFromSize, rectanglesOverlap, type Rectangle } from '../../../shared/rectangle.ts'
import { formatSvgNumber } from '../../../shared/svg-number.ts'
import { DIAGRAM_TITLE_GAP } from '../../../styles.ts'
import type { Point } from '../../../types.ts'
import { assertFinalSharpContacts, assertOwnedSurfaces } from './checks.ts'
import { CLASS_METRICS as M } from './model.ts'
import { CLASS_NOTE_ADJACENT, noteFramesClear, rankedNoteSeats } from './notes.ts'
import { boxOf, type ClassPlacement, frameTitleBlock, placeClassTitle, pointOf, routePoints, seatCardinalities } from './place.ts'
import { assertHeaderPeersClear, carrierSupport, HEADER_ESCAPE_GAP, newRoundedCornersClear, repairHeaderRoutes, supportMayMeet } from './header-lanes.ts'
import { chargeClassWork, type ClassWork, compareWrittenSum, emitted, emittedBox, emittedPoint, expanded, HEADER_DETOUR_GAP, markerEntersBox, markerPaint, segmentEntersBox, writtenSegmentEntersBox } from './surfaces.ts'

/** Basalt does not serve this input yet; the public path does. */
type Sized = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>

/** A sum of two written fields that the writer can spell exactly, or undefined. */
function addWritten(a: number, b: number): number | undefined {
  const parts = [a, b].map(v => {
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(formatSvgNumber(emitted(v)))!
    return { n: BigInt(m[1]! + m[2]! + (m[3] ?? '')), e: Number(m[4] ?? 0) - (m[3]?.length ?? 0) }
  })
  const scale = Math.min(...parts.map(p => p.e)), sum = parts.reduce((n, p) => n + p.n * 10n ** BigInt(p.e - scale), 0n), value = Number(`${sum}e${scale}`)
  return Number.isFinite(value) && compareWrittenSum(value, a, b) === 0 ? value : undefined
}

// ---------------------------------------------------------------- slab views
const setRoute = (p: ClassPlacement, index: number, points: readonly Point[]): void => p.slab.replacePathPoints(p.routes[index]!.path, p.model.relationOwners[index]!, points)
function setAnchor(p: ClassPlacement, index: number, key: 'label' | 'fromCardinality' | 'toCardinality', point: Point): void {
  const route = p.routes[index]!, owner = p.model.relationOwners[index]!
  if (route[key] >= 0) p.slab.setPoint(route[key], { owner, role: 'text-anchor', ...point })
  else route[key] = p.slab.appendPoint({ owner, role: 'text-anchor', ...point })
}
function moveBox(p: ClassPlacement, at: number, x: number, y: number): void {
  const b = p.slab.boxes
  p.slab.setBox(at, { owner: b.owner[at]!, role: b.role[at]!, ...rectangleFromSize(x, y, b.width[at]!, b.height[at]!) })
}
function movePoint(p: ClassPlacement, at: number, x: number, y: number): void {
  const q = p.slab.points
  p.slab.setPoint(at, { owner: q.owner[at]!, role: q.role[at]!, x, y })
}
/** Card geometry plus the fields the surface rules read. */
export interface CardView extends Rectangle { id: string; isInterface: boolean; headerHeight: number; labelBlock: PixelTextBlock; interfaceBox?: Rectangle }
export function cards(p: ClassPlacement): CardView[] {
  return p.cards.map(card => {
    const cls = p.model.diagram.classes[card.node]!
    return { ...boxOf(p.slab, card.box), id: cls.id, isInterface: !!cls.isInterface, headerHeight: card.headerHeight, labelBlock: p.model.classText[card.node]!.label, ...(card.interfaceBox !== undefined ? { interfaceBox: boxOf(p.slab, card.interfaceBox) } : {}) }
  })
}
const cardById = (p: ClassPlacement, id: string): CardView | undefined => cards(p).find(card => card.id === id)
interface NoteView extends Sized { for?: string; targetX?: number; targetY?: number; noteX?: number; noteY?: number }
function noteView(p: ClassPlacement, index: number): NoteView {
  const place = p.notes[index]!, note = p.model.diagram.notes[place.note]!, b = boxOf(p.slab, place.box), t = pointOf(p.slab, place.target), a = pointOf(p.slab, place.anchor)
  return { x: b.x, y: b.y, width: b.width, height: b.height, ...(note.for ? { for: note.for } : {}), ...(t ? { targetX: t.x, targetY: t.y } : {}), ...(a ? { noteX: a.x, noteY: a.y } : {}) }
}
export const captionBlock = (p: ClassPlacement, index: number): PixelTextBlock | undefined => p.model.relationText[index]!.label
export const cardinalityBlock = (p: ClassPlacement, index: number, side: 'from' | 'to'): PixelTextBlock | undefined => p.model.relationText[index]![side]
export function captionAnchor(p: ClassPlacement, index: number, points: readonly Point[]): Point | undefined {
  return p.model.diagram.relationships[index]!.label && points.length >= 2 ? (pointOf(p.slab, p.routes[index]!.label) ?? points[Math.floor(points.length / 2)]) : undefined
}
export function cardinalityAnchor(p: ClassPlacement, index: number, side: 'from' | 'to', points: readonly Point[]): Point | undefined {
  if (!p.model.diagram.relationships[index]![`${side}Cardinality`] || points.length < 2) return undefined
  const stored = pointOf(p.slab, p.routes[index]![`${side}Cardinality`])
  if (stored) return stored
  const a = side === 'from' ? points[0]! : points.at(-1)!, q = side === 'from' ? points[1]! : points.at(-2)!, dx = q.x - a.x, dy = q.y - a.y
  return Math.abs(dx) > Math.abs(dy) ? { x: a.x + (dx > 0 ? 14 : -14), y: a.y - 10 } : { x: a.x - 14, y: a.y + (dy > 0 ? 14 : -14) }
}

// ---------------------------------------------------------------- contacts
interface Contact { card: number; route: number; from: boolean; axis: 'x' | 'y' }
const pay = (work: ClassWork, strategy: string, message: string) => (): void => { if (!chargeClassWork(work)) throw new LayoutCertificationError([{ strategy, violations: [message] }]) }

/** Exact raw rectangle/normal contacts, retained before the title translation. */
function retainContacts(p: ClassPlacement, work: ClassWork): Contact[] {
  const charge = pay(work, 'class-elk-contact', 'Class contact projection proof work limit'), contacts: Contact[] = []
  const index = new Map(p.cards.map((card, at) => { charge(); return [p.model.diagram.classes[card.node]!.id, at] }))
  for (const [ri, rel] of p.model.diagram.relationships.entries()) for (const from of [true, false]) {
    charge()
    const at = index.get(from ? rel.from : rel.to), points = routePoints(p.slab, p.routes[ri]!.path)
    if (at === undefined || p.model.diagram.classes[p.cards[at]!.node]!.isInterface || points.length < 2) continue
    const node = boxOf(p.slab, p.cards[at]!.box), a = from ? points[0]! : points.at(-1)!, b = from ? points[1]! : points.at(-2)!
    let axis: 'x' | 'y' | undefined
    if (a.x === node.x + node.width && b.x > a.x && b.y === a.y && a.y > node.y && a.y < node.y + node.height) axis = 'x'
    else if (a.y === node.y + node.height && b.y > a.y && b.x === a.x && a.x > node.x && a.x < node.x + node.width) axis = 'y'
    if (axis) contacts.push({ card: at, route: ri, from, axis })
  }
  return contacts
}
/** Reconcile a raw face to the exact sum of the two written card fields. */
function projectContacts(p: ClassPlacement, contacts: readonly Contact[], work: ClassWork): void {
  const charge = pay(work, 'class-elk-contact', 'Class contact projection proof work limit')
  const updates: { route: number; from: boolean; axis: 'x' | 'y'; value: number }[] = []
  for (const { card, route, from, axis } of contacts) {
    charge()
    const node = boxOf(p.slab, p.cards[card]!.box), points = routePoints(p.slab, p.routes[route]!.path)
    const a = from ? points[0]! : points.at(-1)!, b = from ? points[1]! : points.at(-2)!, other = axis === 'x' ? 'y' : 'x', size = axis === 'x' ? node.width : node.height
    if (compareWrittenSum(a[axis], node[axis], size) === 0) continue
    const face = addWritten(node[axis], size)
    if (face === undefined) throw new LayoutCertificationError([{ strategy: 'class-elk-contact', violations: ['Exact written Class rectangle face is not representable'] }])
    if (!(Number(formatSvgNumber(b[axis])) > face) || Number(formatSvgNumber(b[other])) !== Number(formatSvgNumber(a[other]))) throw new LayoutCertificationError([{ strategy: 'class-elk-contact', violations: ['Written Class contact has no outward lead'] }])
    updates.push({ route, from, axis, value: face })
  }
  for (const { route, from, axis, value } of updates) {
    charge()
    const points = routePoints(p.slab, p.routes[route]!.path), at = from ? 0 : points.length - 1
    points[at] = { ...points[at]!, [axis]: value }
    setRoute(p, route, points)
  }
}

/** Public interface nodes report the visible lollipop glyph's box. */
function seatInterfaceBoxes(p: ClassPlacement): void {
  const interfaces = new Map<string, number>()
  for (const [at, card] of p.cards.entries()) if (p.model.diagram.classes[card.node]!.isInterface) interfaces.set(p.model.diagram.classes[card.node]!.id, at)
  if (!interfaces.size) return
  const marker = { ...classInterfaceMarker('none'), paint: { fill: 'none', stroke: 'none', strokeWidth: '0' } }
  for (const [ri, rel] of p.model.diagram.relationships.entries()) {
    const source = interfaces.get(rel.from), target = interfaces.get(rel.to)
    if (source === undefined && target === undefined) continue
    const mark = connector({ id: 'interface-projection', role: 'relationship', geometry: { kind: 'polyline', points: routePoints(p.slab, p.routes[ri]!.path) }, lineStyle: 'solid', paint: { strokeWidth: String(p.model.style.lineWidth) }, markers: { ...(source !== undefined ? { start: marker } : {}), ...(target !== undefined ? { end: marker } : {}) } })
    for (const region of connectorMarkerPaintRegions(mark)) {
      const at = region.position === 'start' ? source : target, box = region.bounds
      if (at === undefined || !box) continue
      const card = p.cards[at]!, input = { owner: p.slab.boxes.owner[card.box]!, role: 'marker' as const, ...rectangleFromSize(box.x, box.y, box.right - box.x, box.bottom - box.y) }
      if (card.interfaceBox !== undefined) p.slab.setBox(card.interfaceBox, input)
      else card.interfaceBox = p.slab.appendBox(input)
    }
  }
}

// ---------------------------------------------------------------- header arrivals
/** A route dropping straight onto a member's top face under its namespace
 * title is seated beside the title, with a jog above the frame. */
function seatArrivalsBesideTitles(p: ClassPlacement): Set<number> {
  const moved = new Set<number>(), style = p.model.style, all = cards(p), byId = new Map(all.map(card => [card.id, card]))
  const owner = new Map<string, number>()
  for (const [at, frame] of p.frames.entries()) for (const id of frame.namespace.classIds) owner.set(id, at)
  const gap = Math.max(HEADER_DETOUR_GAP, style.lineWidth / 2), escape = Math.max(HEADER_ESCAPE_GAP, style.edgeBendRadius + style.lineWidth / 2)
  const relationships = p.model.diagram.relationships
  relationships.forEach((relation, ri) => {
    for (const end of ['to', 'from'] as const) {
      const card = byId.get(relation[end]), frameAt = card && owner.get(card.id)
      if (!card || card.isInterface || frameAt === undefined) continue
      const frame = p.frames[frameAt]!, ns = boxOf(p.slab, frame.box), routePointsNow = routePoints(p.slab, p.routes[ri]!.path)
      if (!(frame.headerHeight > 0) || routePointsNow.length < 2) continue
      const points = end === 'to' ? routePointsNow : routePointsNow.toReversed()
      const tip = points.at(-1)!, prior = points.at(-2)!
      if (tip.x !== prior.x || Math.abs(tip.y - card.y) > 0.5 || prior.y >= ns.y - escape) continue
      const block = frame.labelBlock!, titleLo = ns.x + style.groupLabelPaddingX, titleHi = titleLo + block.width
      if (!(tip.x > titleLo - gap && tip.x <= titleHi + gap)) continue
      const faceHi = card.x + card.width - Math.max(style.cornerRadius ?? 0, gap)
      if (relationships.some((other, oi) => oi !== ri && (['from', 'to'] as const).some(side => {
        if (other[side] !== card.id) return false
        const op = routePoints(p.slab, p.routes[oi]!.path)
        return Math.abs((side === 'to' ? op.at(-1)! : op[0]!).y - card.y) < 0.5
      }))) continue
      const x = titleHi + escape
      if (x > faceHi) continue
      const jog = ns.y - escape, head = points.slice(0, -1), last = head.at(-1)!
      const route = [...head, { x: last.x, y: jog }, { x, y: jog }, { x, y: tip.y }]
      setRoute(p, ri, simplifyOrthogonal(end === 'to' ? route : route.toReversed()))
      moved.add(ri)
    }
  })
  return moved
}

/** Rebuild a sharp, unmarked, unlabelled self loop whose solver legs are
 * diagonal as a rectangular loop from its literal endpoint face and its
 * existing parallel inner support (new geometry, not a tolerance). Returns
 * the rebuilt relationships. */
export function constructSelfContacts(p: ClassPlacement, work: ClassWork): Set<number> | undefined {
  const style = p.model.style
  if (style.edgeBendRadius !== 0 || style.cornerRadius !== 0) return
  const charge = pay(work, 'class-elk-contact', 'Class contact projection proof work limit'), w = (value: number): number => Number(formatSvgNumber(value))
  let changed: Set<number> | undefined
  for (const [ri, rel] of p.model.diagram.relationships.entries()) {
    charge()
    if (rel.from !== rel.to || rel.markerAt !== 'none' || rel.label !== undefined || rel.fromCardinality !== undefined || rel.toCardinality !== undefined) continue
    const points = routePoints(p.slab, p.routes[ri]!.path)
    if (points.length !== 4) continue
    const [A, B, C, D] = points as [Point, Point, Point, Point]
    if ((A.x === B.x || A.y === B.y) && (C.x === D.x || C.y === D.y)) continue
    const card = cardById(p, rel.from)
    if (!card || card.isInterface) continue
    charge()
    if (![A.x, A.y, B.x, B.y, C.x, C.y, D.x, D.y, card.x, card.y, card.width, card.height, style.lineWidth].every(Number.isFinite) || !(card.width > 0 && card.height > 0 && style.lineWidth > 0)) continue
    const a = { x: w(A.x), y: w(A.y) }, b = { x: w(B.x), y: w(B.y) }, c = { x: w(C.x), y: w(C.y) }, d = { x: w(D.x), y: w(D.y) }
    if ((a.x === b.x || a.y === b.y) && (c.x === d.x || c.y === d.y)) continue
    const x = w(card.x), y = w(card.y), width = w(card.width), height = w(card.height)
    let axis: 'x' | 'y' | undefined, sign = 0
    // Strict cross-coordinate interior excludes corners and ambiguous normals.
    if (a.x === d.x && a.y > y && d.y > y && compareWrittenSum(a.y, y, height) < 0 && compareWrittenSum(d.y, y, height) < 0) {
      if (a.x === x) { axis = 'x'; sign = -1 } else if (compareWrittenSum(a.x, x, width) === 0) { axis = 'x'; sign = 1 }
    } else if (a.y === d.y && a.x > x && d.x > x && compareWrittenSum(a.x, x, width) < 0 && compareWrittenSum(d.x, x, width) < 0) {
      if (a.y === y) { axis = 'y'; sign = -1 } else if (compareWrittenSum(a.y, y, height) === 0) { axis = 'y'; sign = 1 }
    }
    if (!axis) continue
    const cross = axis === 'x' ? 'y' : 'x'
    if (b[axis] !== c[axis] || Math.sign(b[axis] - a[axis]) !== sign || a[cross] === d[cross] || Math.sign(c[cross] - b[cross]) !== Math.sign(d[cross] - a[cross])) continue
    // Already-written outward geometry is kept byte for byte.
    if (a[cross] === b[cross] && c[cross] === d[cross]) continue
    charge()
    if (writtenCoordinateGapLessThan(formatSvgNumber(a[cross]), formatSvgNumber(d[cross]), formatSvgNumber(w(style.lineWidth))) !== false) continue
    const first = { x: B.x, y: B.y }, last = { x: C.x, y: C.y }
    first[cross] = A[cross]; last[cross] = D[cross]
    last[axis] = first[axis]
    setRoute(p, ri, [A, first, last, D])
    ;(changed ??= new Set()).add(ri)
  }
  return changed
}
/** On the final geometry, each rebuilt loop is still a rectangular loop
 * whose legs are a stroke apart and whose envelope meets no marker. */
export function assertSelfContactsClear(p: ClassPlacement, changed: ReadonlySet<number> | undefined, work: ClassWork): void {
  if (!changed?.size) return
  const charge = pay(work, 'class-elk-contact', 'Class contact projection proof work limit')
  const refuse = (): never => { throw new LayoutCertificationError([{ strategy: 'class-elk-contact', violations: ['Constructed Class self contact has unproved final support'] }]) }
  const width = Number(formatSvgNumber(p.model.style.lineWidth)), markers = markerPaint(p, charge)
  for (const ri of changed) {
    charge()
    const points = routePoints(p.slab, p.routes[ri]!.path)
    if (points.length !== 4) refuse()
    const [a, b, c, d] = points.map(q => { charge(); return emittedPoint(q) }) as [Point, Point, Point, Point], vertical = a.x === b.x
    if (vertical ? b.y !== c.y || c.x !== d.x || a.y !== d.y || a.x === d.x || a.y === b.y : a.y !== b.y || b.x !== c.x || c.y !== d.y || a.x !== d.x || a.y === d.y || a.x === b.x) refuse()
    if (writtenCoordinateGapLessThan(formatSvgNumber(vertical ? a.x : a.y), formatSvgNumber(vertical ? d.x : d.y), formatSvgNumber(width)) !== false) refuse()
    const supports = [[a, b], [b, c], [c, d]].map(segment => carrierSupport(segment, width, charge))
    for (const marker of markers) for (const support of supports) if (supportMayMeet(support, marker.box, charge)) refuse()
  }
}

// ---------------------------------------------------------------- note seats
function ellipseHit(a: Point, b: Point, cx: number, cy: number, rx: number, ry: number): boolean {
  const ax = (a.x - cx) / rx, ay = (a.y - cy) / ry, dx = (b.x - a.x) / rx, dy = (b.y - a.y) / ry, d = dx * dx + dy * dy
  const t = d ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / d)) : 0
  return (ax + t * dx) ** 2 + (ay + t * dy) ** 2 < 1
}
/** A route point as written, and as the rounded test clips it once asked. */
export interface WrittenPoint { emitted: Point; clipped?: Point }
/** A rounded surface, optionally inflated, and what the rounded test reads
 * of it: its written box, radii, strips and corner centres, each derived on
 * first use. One record serves every segment tested against the surface. */
export interface WrittenRoundedBox {
  source: Sized; inflation?: number; radius: number
  emitted?: Rectangle; rx?: number; ry?: number; unrounded?: Rectangle; firstStrip?: Rectangle; secondStrip?: Rectangle
  left?: number; right?: number; top?: number; bottom?: number
}
/** A written segment against a written rounded rectangle. */
export function writtenRoundedHit(a: WrittenPoint, b: WrittenPoint, surface: WrittenRoundedBox): boolean {
  const r = surface.emitted ??= emittedBox(surface.inflation === undefined ? surface.source : expanded(surface.source, surface.inflation))
  const rx = surface.rx ??= Math.min(Math.max(0, surface.radius), r.width / 2), ry = surface.ry ??= Math.min(Math.max(0, surface.radius), r.height / 2)
  const clipA = a.clipped ??= emittedPoint(a.emitted), clipB = b.clipped ??= emittedPoint(b.emitted)
  if (!rx || !ry) return writtenSegmentEntersBox(clipA, clipB, surface.unrounded ??= emittedBox(r))
  if (writtenSegmentEntersBox(clipA, clipB, surface.firstStrip ??= emittedBox({ x: r.x + rx, y: r.y, width: r.width - 2 * rx, height: r.height }))) return true
  if (writtenSegmentEntersBox(clipA, clipB, surface.secondStrip ??= emittedBox({ x: r.x, y: r.y + ry, width: r.width, height: r.height - 2 * ry }))) return true
  const left = surface.left ??= r.x + rx, right = surface.right ??= r.x + r.width - rx, top = surface.top ??= r.y + ry, bottom = surface.bottom ??= r.y + r.height - ry
  const p = a.emitted, q = b.emitted
  if (p.x === q.x && Math.abs((p.x - left) / rx) >= 1 && Math.abs((p.x - right) / rx) >= 1 || p.y === q.y && Math.abs((p.y - top) / ry) >= 1 && Math.abs((p.y - bottom) / ry) >= 1) return false
  return ellipseHit(p, q, left, top, rx, ry) || ellipseHit(p, q, left, bottom, rx, ry) || ellipseHit(p, q, right, top, rx, ry) || ellipseHit(p, q, right, bottom, rx, ry)
}
function roundedHit(a: Point, b: Point, source: Sized, radius: number): boolean {
  return writtenRoundedHit({ emitted: emittedPoint(a) }, { emitted: emittedPoint(b) }, { source, radius })
}
function convexOverlap(left: readonly Point[], right: readonly Point[]): boolean {
  if (left.length < 3 || right.length < 3) return false
  const origin = left[0]!, a = left.map(q => ({ x: q.x - origin.x, y: q.y - origin.y })), b = right.map(q => ({ x: q.x - origin.x, y: q.y - origin.y })), axes: Point[] = []
  for (const points of [a, b]) for (let i = 0; i < points.length; i++) {
    const q = points[i]!, r = points[(i + 1) % points.length]!
    if (q.x !== r.x || q.y !== r.y) axes.push({ x: q.y - r.y, y: r.x - q.x })
  }
  for (const n of axes) {
    let lo = Infinity, hi = -Infinity, L = Infinity, H = -Infinity
    for (const q of a) { const v = q.x * n.x + q.y * n.y; lo = Math.min(lo, v); hi = Math.max(hi, v) }
    for (const q of b) { const v = q.x * n.x + q.y * n.y; L = Math.min(L, v); H = Math.max(H, v) }
    if (Math.min(hi, H) <= Math.max(lo, L)) return false
  }
  return axes.length > 0
}
function circlePolygon(cx: number, cy: number, r: number, points: readonly Point[]): boolean {
  if (r <= 0 || points.length < 3) return false
  let sign = 0, inside = true, area = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!, dx = b.x - a.x, dy = b.y - a.y, cross = dx * (cy - a.y) - dy * (cx - a.x)
    area += (a.x - points[0]!.x) * (b.y - points[0]!.y) - (a.y - points[0]!.y) * (b.x - points[0]!.x)
    if (cross) {
      if (sign && Math.sign(cross) !== sign) inside = false
      sign ||= Math.sign(cross)
    }
    const length = dx * dx + dy * dy, t = length ? Math.max(0, Math.min(1, ((cx - a.x) * dx + (cy - a.y) * dy) / length)) : 0
    if ((a.x + t * dx - cx) ** 2 + (a.y + t * dy - cy) ** 2 < r * r) return true
  }
  return area !== 0 && inside
}
export function carrierEntersMarker(a0: Point, b0: Point, pieces: readonly ClassMarkerPiece[], width: number): boolean {
  const a = emittedPoint(a0), b = emittedPoint(b0), dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy), half = width / 2
  if (!length || !(half > 0)) return false
  const nx = (-dy / length) * half, ny = (dx / length) * half
  const quad = [{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }]
  return pieces.some(piece => (piece.kind === 'polygon' ? convexOverlap(quad, piece.points) : circlePolygon(piece.cx, piece.cy, piece.r, quad)))
}
export function markerEntersNote(pieces: readonly ClassMarkerPiece[], note: Sized): boolean {
  const r = emittedBox(note), radius = Math.min(2, r.width / 2, r.height / 2)
  if (!radius) return false
  if ([{ x: r.x + radius, y: r.y, width: r.width - 2 * radius, height: r.height }, { x: r.x, y: r.y + radius, width: r.width, height: r.height - 2 * radius }].some(box => markerEntersBox(pieces, box))) return true
  for (const x of [r.x + radius, r.x + r.width - radius]) for (const y of [r.y + radius, r.y + r.height - radius]) for (const piece of pieces) {
    if (piece.kind === 'circle' ? (piece.cx - x) ** 2 + (piece.cy - y) ** 2 < (piece.r + radius) ** 2 : circlePolygon(x, y, radius, piece.points)) return true
  }
  return false
}
const overlapsWritten = (left: Sized, right: Sized): boolean => {
  const a = emittedBox(left), b = emittedBox(right)
  return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
}
const noteReach = (note: Sized, node: Sized): number => Math.hypot(Math.max(0, note.x - (node.x + node.width), node.x - (note.x + note.width)), Math.max(0, note.y - (node.y + node.height), node.y - (note.y + note.height)))

/** Move an unsafe, distant or leading note to the nearest safe seat. */
function repairNoteSeats(p: ClassPlacement, work: ClassWork): void {
  if (!p.notes.length) return
  const style = p.model.style, padding = M.padding
  const charge = pay(work, 'class-owned-note', 'Class note proof work limit')
  const titleBlock = p.title?.block, minimumTop = Math.max(padding, p.title && titleBlock ? p.title.y + titleBlock.height / 2 + DIAGRAM_TITLE_GAP : padding)
  const frames = () => p.frames.map(frame => ({ ...boxOf(p.slab, frame.box) }))
  let headers = p.frames.map(frame => { charge(); const b = boxOf(p.slab, frame.box); return rectangleFromSize(b.x, b.y, b.width, frame.headerHeight) })
  let paint = markerPaint(p, charge)
  let all = cards(p)
  let interfaceLabels = all.filter(node => { charge(); return node.isInterface }).map(node => { charge(); const block = node.labelBlock; return rectangleFromSize(node.x + (node.width - block.width) / 2, node.y + node.headerHeight / 2 - block.height / 2, block.width, block.height) })
  const safe = (note: NoteView, index: number, leading = false): boolean => {
    charge()
    if (!leading && note.y < minimumTop) return false
    const others = p.notes.map((_, i) => i).filter(i => { charge(); return i !== index }).map(i => noteView(p, i))
    const fixed: Sized[] = [...all.filter(c => { charge(); return !c.isInterface }), ...interfaceLabels, ...headers, ...others]
    if (fixed.some(box => { charge(); return overlapsWritten(note, box) }) || paint.some(m => { charge(); return markerEntersNote(m.pieces, note) })) return false
    if (!noteFramesClear(note, frames(), all.find(c => { charge(); return c.id === note.for }), charge)) return false
    for (const route of p.routes) { const points = routePoints(p.slab, route.path); for (let i = 1; i < points.length; i++) { charge(); if (roundedHit(points[i - 1]!, points[i]!, note, 2)) return false } }
    if (style.edgeBendRadius > 0) for (const route of p.routes) { charge(); if (!newRoundedCornersClear(routePoints(p.slab, route.path), [], [note], [], style, charge)) return false }
    if (note.targetX !== undefined && note.targetY !== undefined) {
      const a = { x: note.targetX, y: note.targetY }, b = { x: note.noteX ?? note.x, y: note.noteY ?? note.y + note.height / 2 }
      if (fixed.some(box => { charge(); return segmentEntersBox(a, b, box) }) || paint.some(m => { charge(); return carrierEntersMarker(a, b, m.pieces, 1) })) return false
      const A = emittedPoint(a), B = emittedPoint(b), horizontal = A.y === B.y, vertical = A.x === B.x
      if (horizontal && vertical) return false
      if ((horizontal || vertical) && style.lineWidth > 0) for (const route of p.routes) {
        const points = routePoints(p.slab, route.path)
        for (let j = 1; j < points.length; j++) {
          charge(); const c = emittedPoint(points[j - 1]!), d = emittedPoint(points[j]!), half = (1 + emitted(style.lineWidth)) / 2
          const parallel = horizontal ? c.y === d.y && Math.abs(c.y - A.y) < half : c.x === d.x && Math.abs(c.x - A.x) < half
          if (!parallel) continue
          const axis = horizontal ? 'x' : 'y'
          if (Math.max(Math.min(A[axis], B[axis]), Math.min(c[axis], d[axis])) < Math.min(Math.max(A[axis], B[axis]), Math.max(c[axis], d[axis]))) return false
        }
      }
    }
    return true
  }
  for (let i = 0; i < p.notes.length; i++) {
    charge()
    const note = noteView(p, i), target = all.find(c => { charge(); return c.id === note.for })
    if (safe(note, i) && (!target || (noteReach(note, target) <= CLASS_NOTE_ADJACENT && note.x >= padding && note.y >= minimumTop))) continue
    const candidates: NoteView[] = target
      ? rankedNoteSeats(target, note, Math.max(4, p.notes.length + 1), style.cornerRadius ?? 0, p.width, padding, minimumTop, frames(), charge).map(seat => ({ ...note, ...seat }))
      : [{ ...note, x: padding, y: p.height + 16 }]
    const seat = candidates.find(c => { charge(); return safe(c, i, true) })
    if (!seat) throw new LayoutCertificationError([{ strategy: 'class-owned-note', violations: [`No safe note seat for ${note.for ?? 'unattached annotation'}`] }])
    const dx = Math.max(0, padding - seat.x), dy = Math.max(0, minimumTop - seat.y)
    if (!Number.isFinite(p.width + dx) || !Number.isFinite(p.height + dy)) throw new LayoutCertificationError([{ strategy: 'class-owned-note', violations: ['No finite leading room for note'] }])
    charge()
    const place = p.notes[i]!
    moveBox(p, place.box, seat.x, seat.y)
    if (seat.targetX !== undefined) { if (place.target >= 0) movePoint(p, place.target, seat.targetX, seat.targetY!); if (place.anchor >= 0) movePoint(p, place.anchor, seat.noteX!, seat.noteY!) }
    if (dx > 0 || dy > 0) {
      const face = (value: number, origin: number, extent: number): 'low' | 'high' | undefined => emitted(value) === emitted(origin) ? 'low' : compareWrittenSum(value, origin, extent) === 0 ? 'high' : undefined
      const anchors: { note: number; node: CardView; side: 'E' | 'W' | 'S' | 'N' }[] = []
      for (let n = 0; n < p.notes.length; n++) {
        charge(); const view = noteView(p, n), node = all.find(c => { charge(); return c.id === view.for })
        if (!node || node.isInterface || view.targetX === undefined || view.targetY === undefined) continue
        const x = face(view.targetX, node.x, node.width), y = face(view.targetY, node.y, node.height)
        const side = x === 'high' ? 'E' : x === 'low' ? 'W' : y === 'high' ? 'S' : y === 'low' ? 'N' : undefined
        if (side) { charge(); anchors.push({ note: n, node, side }) }
      }
      // The whole drawing translates rigidly; every slab row moves once.
      const b = p.slab.boxes
      for (let at = 0; at < b.length; at++) moveBox(p, at, b.x[at]! + dx, b.y[at]! + dy)
      const q = p.slab.points
      for (let at = 0; at < q.length; at++) if (q.active[at]) movePoint(p, at, q.x[at]! + dx, q.y[at]! + dy)
      headers = headers.map(h => { charge(); return rectangleFromSize(h.x + dx, h.y + dy, h.width, h.height) })
      interfaceLabels = interfaceLabels.map(label => { charge(); return rectangleFromSize(label.x + dx, label.y + dy, label.width, label.height) })
      p.width += dx; p.height += dy
      all = cards(p)
      for (const { note: n, node: before, side } of anchors) {
        charge()
        const node = all.find(c => c.id === before.id)!, view = noteView(p, n), place = p.notes[n]!
        const high = side === 'E' || side === 'S', axis = side === 'E' || side === 'W' ? 'x' : 'y', origin = node[axis], extent = axis === 'x' ? node.width : node.height
        const source = high ? addWritten(origin, extent) : emitted(origin), sink = high ? emitted(view[axis]) : addWritten(view[axis], axis === 'x' ? view.width : view.height)
        if (source === undefined || sink === undefined) throw new LayoutCertificationError([{ strategy: 'class-owned-note', violations: ['Exact note contact is not representable'] }])
        const t = pointOf(p.slab, place.target)!, a = pointOf(p.slab, place.anchor)!
        if (axis === 'x') { movePoint(p, place.target, source, t.y); movePoint(p, place.anchor, sink, a.y) } else { movePoint(p, place.target, t.x, source); movePoint(p, place.anchor, a.x, sink) }
      }
      paint = markerPaint(p, charge)
    }
    const now = noteView(p, i)
    p.width = Math.max(p.width, now.x + now.width + padding)
    p.height = Math.max(p.height, now.y + now.height + padding)
    if (p.title) p.title = { ...p.title, x: p.width / 2 }
    if (!safe(now, i)) throw new LayoutCertificationError([{ strategy: 'class-owned-note', violations: ['Unproved translated note seat'] }])
  }
}

// ---------------------------------------------------------------- annotation seats
type Role = 'caption' | 'from' | 'to'
type Seat = { edge: number; points: Point[]; role: Role; block: PixelTextBlock; center: Point; next?: Point; fixed?: boolean }
const written = (n: number): number => Number(formatSvgNumber(n))
const seatRow = (seat: Seat, center: Point): Rectangle => {
  const width = written(seat.block.width), height = written(seat.block.height), half = RELATION_LABEL_HALO_WIDTH / 2
  return rectangleFromSize(center.x - width / 2 - half, center.y - height / 2 - half, width + 2 * half, height + 2 * half)
}
const centerOf = (point: Point, role: Role): Point => ({ x: written(point.x), y: written(point.y - (role === 'caption' ? RELATION_LABEL_OFFSET_Y : 0)) })

/** Seat captions and cardinalities clear of cards, headers, notes, markers
 * and each other; no route or contact changes. */
function repairAnnotationSeats(p: ClassPlacement, work: ClassWork, changed?: ReadonlySet<number>): void {
  const relationships = p.model.diagram.relationships
  if ((!relationships.some(r => r.markerAt !== 'none') && !changed?.size) || !relationships.some(r => r.label || r.fromCardinality || r.toCardinality)) return
  const charge = pay(work, 'class-owned-annotation', 'Class annotation proof work limit')
  const seats: Seat[] = []
  for (const [edge, rel] of relationships.entries()) {
    charge()
    const points = routePoints(p.slab, p.routes[edge]!.path)
    if (points.length < 2) continue
    const add = (role: Role, original: Point | undefined, block: PixelTextBlock | undefined): void => {
      if (!original || !block?.text) return
      charge()
      seats.push({ edge, points, role, block, center: centerOf(original, role) })
    }
    if (rel.label) add('caption', captionAnchor(p, edge, points), captionBlock(p, edge))
    for (const side of ['from', 'to'] as const) if (rel[`${side}Cardinality`]) add(side, cardinalityAnchor(p, edge, side, points), cardinalityBlock(p, edge, side))
  }
  const paint = markerPaint(p, charge)
  const boxes: Rectangle[] = []
  if (p.title) {
    charge()
    const block = p.title.block
    if (block) boxes.push(rectangleFromSize(written(p.title.x) - written(block.width) / 2, written(p.title.y) - written(block.height) / 2, written(block.width), written(block.height)))
  }
  for (const node of cards(p)) {
    charge()
    if (!node.isInterface) boxes.push(rectangleFromSize(node.x - 1, node.y - 1, node.width + 2, node.height + 2))
    else {
      if (node.interfaceBox) boxes.push(rectangleFromSize(node.interfaceBox.x, node.interfaceBox.y, node.interfaceBox.width, node.interfaceBox.height))
      const block = node.labelBlock
      boxes.push(rectangleFromSize(node.x + (node.width - block.width) / 2, node.y + node.headerHeight / 2 - block.height / 2, block.width, block.height))
    }
  }
  for (const frame of p.frames) { charge(); const b = boxOf(p.slab, frame.box); boxes.push(rectangleFromSize(b.x, b.y, b.width, frame.headerHeight)) }
  const notes = p.notes.map((_, i) => noteView(p, i))
  for (const note of notes) { charge(); boxes.push(rectangleFromSize(note.x, note.y, note.width, note.height)) }
  const clearStatic = (seat: Seat, center: Point): boolean => {
    charge()
    const box = seatRow(seat, center)
    if (seat.role === 'caption') {
      const near = { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 }
      let associated = false
      for (let i = 1; i < seat.points.length; i++) { charge(); if (segmentEntersBox(seat.points[i - 1]!, seat.points[i]!, near)) { associated = true; break } }
      if (!associated) return false
    }
    if (box.x < 0 || box.y < 0 || box.x + box.width > p.width || box.y + box.height > p.height) return false
    for (const obstacle of boxes) { charge(); if (rectanglesOverlap(box, obstacle)) return false }
    for (const note of notes) {
      charge()
      if (note.targetX !== undefined && note.targetY !== undefined && segmentEntersBox({ x: note.targetX, y: note.targetY }, { x: note.noteX ?? note.x, y: note.noteY ?? note.y + note.height / 2 }, { x: box.x - 0.5, y: box.y - 0.5, width: box.width + 1, height: box.height + 1 })) return false
    }
    for (const marker of paint) { charge(); if (rectanglesOverlap(box, marker.box)) return false }
    return true
  }
  const clearTexts = (seat: Seat, center: Point, other: Seat): boolean => { charge(); return !rectanglesOverlap(seatRow(seat, center), seatRow(other, other.next ?? other.center)) }
  for (const seat of seats) {
    if (!clearStatic(seat, seat.center)) continue
    seat.fixed = true
    for (const other of seats) if (other !== seat && !clearTexts(seat, seat.center, other)) { seat.fixed = false; break }
  }
  const accepted: Seat[] = seats.filter(seat => { charge(); return seat.fixed })
  const trySeat = (seat: Seat, center: Point): boolean => {
    if (!clearStatic(seat, center)) return false
    for (const other of accepted) if (!clearTexts(seat, center, other)) return false
    seat.next = center
    accepted.push(seat)
    return true
  }
  for (const seat of seats) {
    charge()
    if (seat.fixed) continue
    if (trySeat(seat, seat.center)) continue
    let found = false, count = 0
    const rel = relationships[seat.edge]!
    if (seat.role !== 'caption') {
      const from = seat.role === 'from', anchor = from ? seat.points[0]! : seat.points.at(-1)!, toward = from ? seat.points[1]! : seat.points.at(-2)!
      const candidates: { point: Point; distance: number; order: number }[] = []
      for (const point of classEndpointTextCandidates(anchor, toward)) {
        charge()
        const center = centerOf(point, seat.role)
        candidates.push({ point: center, distance: (center.x - seat.center.x) ** 2 + (center.y - seat.center.y) ** 2, order: candidates.length })
      }
      candidates.sort((a, b) => { charge(); return a.distance - b.distance || a.order - b.order })
      for (const { point } of candidates) {
        charge()
        if (++count > CLASS_TEXT_CANDIDATE_LIMIT) break
        if (trySeat(seat, point)) { found = true; break }
      }
    } else {
      const segments: { a: Point; b: Point; index: number; distance: number }[] = []
      for (let i = 1; i < seat.points.length; i++) {
        charge()
        const a = seat.points[i - 1]!, b = seat.points[i]!, dx = b.x - a.x, dy = b.y - a.y
        const t = dx * dx + dy * dy ? Math.max(0, Math.min(1, ((seat.center.x - a.x) * dx + (seat.center.y - a.y) * dy) / (dx * dx + dy * dy))) : 0
        segments.push({ a, b, index: i, distance: (seat.center.x - a.x - dx * t) ** 2 + (seat.center.y - a.y - dy * t) ** 2 })
      }
      segments.sort((a, b) => { charge(); return a.distance - b.distance || a.index - b.index })
      search: for (const { a, b } of segments) {
        charge()
        if (a.x !== b.x && a.y !== b.y) continue
        for (const t of [0.5, 1 / 3, 2 / 3, 0.25, 0.75, 1 / 6, 5 / 6]) for (const side of [-1, 1]) {
          charge()
          if (++count > CLASS_TEXT_CANDIDATE_LIMIT) break search
          const vertical = a.x === b.x
          const point = { x: written(a.x + (b.x - a.x) * t + (vertical ? side * (seat.block.width / 2 + RELATION_LABEL_OFFSET_Y) : 0)), y: written(a.y + (b.y - a.y) * t + (vertical ? 0 : side * (seat.block.height / 2 + RELATION_LABEL_OFFSET_Y))) }
          if (trySeat(seat, point)) { found = true; break search }
        }
      }
    }
    if (!found) throw new LayoutCertificationError([{ strategy: 'class-owned-annotation', violations: [`No separated ${seat.role} text seat for ${rel.from} -> ${rel.to} in the existing bounded candidates`] }])
  }
  for (const seat of seats) {
    const point = seat.next ?? seat.center
    if (!clearStatic(seat, point)) throw new LayoutCertificationError([{ strategy: 'class-owned-annotation', violations: ['Unproved final annotation seat'] }])
    for (const other of seats) if (other !== seat && !clearTexts(seat, point, other)) throw new LayoutCertificationError([{ strategy: 'class-owned-annotation', violations: ['Unproved final text separation'] }])
  }
  for (const seat of seats) {
    charge()
    if (!seat.next || (seat.next.x === seat.center.x && seat.next.y === seat.center.y)) continue
    const point = { x: seat.next.x, y: seat.next.y + (seat.role === 'caption' ? RELATION_LABEL_OFFSET_Y : 0) }
    setAnchor(p, seat.edge, seat.role === 'caption' ? 'label' : `${seat.role}Cardinality`, point)
  }
}

/** Finish a converged placement in the positioned pipeline's order. */
export function finishClass(p: ClassPlacement, work: ClassWork): void {
  const relationships = p.model.diagram.relationships
  for (const frame of p.frames) frame.labelBlock = frameTitleBlock(p, frame)
  const literal = p.model.paintBackendId === undefined || p.model.paintBackendId === 'backend:default'
  const selfContacts = literal ? constructSelfContacts(p, work) : undefined
  const contacts = retainContacts(p, work)
  placeClassTitle(p)
  seatInterfaceBoxes(p)
  projectContacts(p, contacts, work)
  const seated = seatArrivalsBesideTitles(p), changed = repairHeaderRoutes(p, work)
  for (const ri of seated) changed.add(ri)
  const firstCard = (): Point | undefined => p.cards[0] ? boxOf(p.slab, p.cards[0].box) : undefined
  const reproject = (before: Point | undefined): void => { const after = firstCard(); if (after?.x !== before?.x || after?.y !== before?.y) projectContacts(p, contacts, work) }
  if (relationships.some(rel => rel.markerAt !== 'none')) {
    const before = firstCard()
    repairNoteSeats(p, work)
    reproject(before)
    repairAnnotationSeats(p, work, changed)
  } else {
    const extra = [...p.frames.map(frame => { const b = boxOf(p.slab, frame.box); return rectangleFromEdges(b.x, b.y, b.x + b.width, b.y + frame.headerHeight) }), ...p.notes.map(note => { const b = boxOf(p.slab, note.box); return rectangleFromEdges(b.x, b.y, b.x + b.width, b.y + b.height) })]
    seatCardinalities(p, extra, true)
    const before = firstCard()
    repairNoteSeats(p, work)
    reproject(before)
    if (changed.size) repairAnnotationSeats(p, work, changed)
  }
  assertSelfContactsClear(p, selfContacts, work)
  assertOwnedSurfaces(p)
  if (p.model.style.edgeBendRadius !== 0) assertHeaderPeersClear(p, changed, work)
  assertFinalSharpContacts(p, work, changed.size > 0 || !!selfContacts?.size)
}
