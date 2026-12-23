/** Class owned-surface geometry over Basalt's placement: written-decimal
 * comparison, segment and marker contact with boxes, and the two sizing-loop
 * reservations (namespace header insets, marker face capacity). Moved from
 * src/class/owned-surfaces.ts and marker-port-capacity.ts with the cutover. */
import { classMarkerPieces, classMarkerResources, classRelationshipTerminalClearance, getMarkerDefId, type ClassMarkerPiece } from '../../../class/relationship-paint.ts'
import { crossesHeaderBesideTitle } from '../../../graph-group-header.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { connectorMarkerPaintRegions } from '../../../scene/bounds.ts'
import { MAX_OCCLUSION_OPERATIONS } from '../../../scene/direct-paint-emission.ts'
import { connector } from '../../../scene/marks.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { rectangleFromSize, type Rectangle } from '../../../shared/rectangle.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../../shared/svg-number.ts'
import type { Point } from '../../../types.ts'
import { roleText } from './model.ts'
import { boxOf, type ClassFrame, type ClassPlacement, routePoints } from './place.ts'

/** One request's admission ledger: reservation and final proof share it. */
export interface ClassWork { operations: number; exhausted: boolean }
export const createClassWork = (): ClassWork => ({ operations: 0, exhausted: false })
export function chargeClassWork(work: ClassWork): boolean {
  if (work.exhausted || work.operations >= MAX_OCCLUSION_OPERATIONS) { work.exhausted = true; return false }
  work.operations++
  return true
}

type Sized = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
export const emitted = (v: number): number => {
  if (!Number.isFinite(v)) throw new LayoutCertificationError([{ strategy: 'class-owned-surfaces', violations: ['Nonfinite retained Class geometry'] }])
  return Number(formatSvgNumber(v))
}
export const emittedPoint = (p: Point): Point => ({ x: emitted(p.x), y: emitted(p.y) })
interface DecimalParts { n: bigint; e: number }
function decimalParts(value: number, parts?: Map<number, DecimalParts>): DecimalParts {
  const prior = parts?.get(value)
  if (prior) return prior
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(formatSvgNumber(value))!
  const parsed = { n: BigInt(m[1]! + m[2]! + (m[3] ?? '')), e: Number(m[4] ?? 0) - (m[3]?.length ?? 0) }
  parts?.set(value, parsed)
  return parsed
}
/** Compare a written coordinate to a written face a + b exactly, without
 * counting binary addition's one-ULP tail as interior or clearance. */
export function compareSvgSum(value: number, a: number, b: number, parts?: Map<number, DecimalParts>): number {
  const difference = value - (a + b)
  if (Math.abs(difference) > 8 * Number.EPSILON * Math.max(1, Math.abs(value), Math.abs(a), Math.abs(b))) return Math.sign(difference)
  const v = decimalParts(value, parts), x = decimalParts(a, parts), y = decimalParts(b, parts), scale = Math.min(v.e, x.e, y.e)
  const scaled = (p: DecimalParts): bigint => p.e === scale ? p.n : p.n * 10n ** BigInt(p.e - scale)
  const delta = scaled(v) - scaled(x) - scaled(y)
  return delta < 0n ? -1 : delta > 0n ? 1 : 0
}
export const compareWrittenSum = (value: number, a: number, b: number): number => compareSvgSum(emitted(value), emitted(a), emitted(b))

export const emittedBox = (b: Sized): Rectangle => {
  if (b.width < 0 || b.height < 0 || !Number.isFinite(b.x + b.width) || !Number.isFinite(b.y + b.height)) throw new LayoutCertificationError([{ strategy: 'class-owned-surfaces', violations: ['Invalid retained Class surface'] }])
  return rectangleFromSize(emitted(b.x), emitted(b.y), emitted(b.width), emitted(b.height))
}
export const expanded = (b: Sized, d: number): Rectangle => rectangleFromSize(b.x - d, b.y - d, b.width + 2 * d, b.height + 2 * d)

/** Exact open-rectangle clipping of a written segment. */
export function segmentEntersBox(a: Point, b: Point, r: Sized): boolean {
  return writtenSegmentEntersBox(emittedPoint(a), emittedPoint(b), emittedBox(r))
}
export function writtenSegmentEntersBox(a: Point, b: Point, r: Rectangle, parts?: Map<number, DecimalParts>): boolean {
  if (!(r.width > 0 && r.height > 0)) return false
  let low = 0, high = 1
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? r.width : r.height, start = r[axis]
    if (a[axis] <= start && b[axis] <= start) return false
    const highA = compareSvgSum(a[axis], start, size, parts), highB = a[axis] === b[axis] ? highA : compareSvgSum(b[axis], start, size, parts)
    if (highA >= 0 && highB >= 0) return false
    const relativeA = highA === 0 ? size : a[axis] - start, relativeB = highB === 0 ? size : b[axis] - start, delta = relativeB - relativeA
    if (delta === 0) {
      if (a[axis] <= start || highA >= 0) return false
    } else {
      const u = -relativeA / delta, v = (size - relativeA) / delta
      low = Math.max(low, Math.min(u, v))
      high = Math.min(high, Math.max(u, v))
    }
  }
  return low < high
}
export const routeEnters = (p: readonly Point[], b: Sized): boolean => p.some((v, i) => i > 0 && segmentEntersBox(p[i - 1]!, v, b))

function convexOverlap(left: readonly Point[], right: readonly Point[], charge?: () => void): boolean {
  if (left.length < 3 || right.length < 3) return false
  const origin = left[0]!
  const a = left.map(p => { charge?.(); return { x: p.x - origin.x, y: p.y - origin.y } })
  const b = right.map(p => { charge?.(); return { x: p.x - origin.x, y: p.y - origin.y } })
  const axes: Point[] = []
  for (const points of [a, b]) for (let i = 0; i < points.length; i++) {
    charge?.()
    const p = points[i]!, q = points[(i + 1) % points.length]!
    if (p.x !== q.x || p.y !== q.y) axes.push({ x: p.y - q.y, y: q.x - p.x })
  }
  for (const n of axes) {
    charge?.()
    let lo = Infinity, hi = -Infinity, L = Infinity, H = -Infinity
    for (const p of a) { charge?.(); const v = p.x * n.x + p.y * n.y; lo = Math.min(lo, v); hi = Math.max(hi, v) }
    for (const p of b) { charge?.(); const v = p.x * n.x + p.y * n.y; L = Math.min(L, v); H = Math.max(H, v) }
    if (Math.min(hi, H) <= Math.max(lo, L)) return false
  }
  return axes.length > 0
}
function polygonBox(points: readonly Point[], r: Rectangle, charge?: () => void): boolean {
  if (r.width <= 0 || r.height <= 0) return false
  return convexOverlap(points, [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }], charge)
}
function ellipseBox(cx: number, cy: number, radius: number, r: Rectangle): boolean {
  if (radius <= 0 || r.width <= 0 || r.height <= 0) return false
  const dx = cx - Math.max(r.x, Math.min(r.x + r.width, cx)), dy = cy - Math.max(r.y, Math.min(r.y + r.height, cy))
  return dx * dx + dy * dy < radius * radius
}
export function markerEntersBox(pieces: readonly ClassMarkerPiece[], box: Sized, charge?: () => void): boolean {
  const r = emittedBox(box)
  return pieces.some(piece => { charge?.(); return piece.kind === 'polygon' ? polygonBox(piece.points, r, charge) : ellipseBox(piece.cx, piece.cy, piece.r, r) })
}

export interface MarkerPaint { box: Rectangle; edge: number; endpoint: 'from' | 'to'; pieces: ClassMarkerPiece[] }

/** The painted ink of each relationship marker, as the writer will place it. */
export function markerPaint(placement: ClassPlacement, charge?: () => void): MarkerPaint[] {
  const { model, slab } = placement, style = model.style, resources = classMarkerResources(style), result: MarkerPaint[] = []
  model.diagram.relationships.forEach((rel, edge) => {
    charge?.(); charge?.(); charge?.()
    const startId = rel.markerAt === 'from' || rel.markerAt === 'both' ? getMarkerDefId(rel.fromType ?? rel.type) : null
    const endId = rel.markerAt === 'to' || rel.markerAt === 'both' ? getMarkerDefId(rel.toType ?? rel.type) : null
    const points = routePoints(slab, placement.routes[edge]!.path)
    const first = emittedPoint(points[0] ?? { x: 0, y: 0 }), last = emittedPoint(points.at(-1) ?? first)
    let next = first, previous = last
    for (let i = 1; i < points.length; i++) {
      charge?.()
      const p = emittedPoint(points[i]!)
      if (p.x !== first.x || p.y !== first.y) { next = p; break }
    }
    for (let i = points.length - 2; i >= 0; i--) {
      charge?.()
      const p = emittedPoint(points[i]!)
      if (p.x !== last.x || p.y !== last.y) { previous = p; break }
    }
    const mark = connector({
      id: 'class-owned-paint', role: 'relationship', geometry: { kind: 'polyline', points: [first, next, previous, last] }, lineStyle: 'solid',
      paint: { strokeWidth: String(emitted(style.lineWidth)) },
      markers: { ...(startId ? { start: resources.find(m => m.id === startId) } : {}), ...(endId ? { end: resources.find(m => m.id === endId) } : {}) },
    })
    for (const region of connectorMarkerPaintRegions(mark)) {
      charge?.()
      const b = region.bounds
      if (!b) throw new TypeError('Class marker paint has no finite bound')
      const start = region.position === 'start', descriptor = resources.find(m => m.id === region.resource)!
      const anchor = start ? first : last, tangent = start ? { x: next.x - first.x, y: next.y - first.y } : { x: last.x - previous.x, y: last.y - previous.y }
      const pieces = classMarkerPieces(descriptor, anchor, tangent, start ? 'start' : 'end', emitted(style.lineWidth), charge)
      let x0 = b.x, y0 = b.y, x1 = b.right, y1 = b.bottom
      for (const piece of pieces) {
        charge?.()
        if (piece.kind === 'circle') {
          x0 = Math.min(x0, piece.cx - piece.r); x1 = Math.max(x1, piece.cx + piece.r)
          y0 = Math.min(y0, piece.cy - piece.r); y1 = Math.max(y1, piece.cy + piece.r)
        } else for (const p of piece.points) {
          charge?.()
          x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y)
        }
      }
      result.push({ edge, endpoint: start ? 'from' : 'to', pieces, box: rectangleFromSize(x0, y0, x1 - x0, y1 - y0) })
    }
  })
  return result
}

/** The namespace header a frame paints and the text block in it. */
export interface FrameHeader { x: number; y: number; width: number; height: number; headerHeight: number; labelBlock: ReturnType<typeof roleText> }
export function frameHeader(placement: ClassPlacement, frame: ClassFrame): FrameHeader {
  const box = boxOf(placement.slab, frame.box), style = placement.model.style, ns = frame.namespace
  return { x: box.x, y: box.y, width: box.width, height: box.height, headerHeight: frame.headerHeight, labelBlock: frame.labelBlock ?? roleText(placement.model, resolveLabelContent(ns.label ?? ns.name, ns.labelContent), 'group', box.width - 2 * style.groupLabelPaddingX) }
}
/** A route may cross a header band only straight, beside the title. */
export function headerPermits(header: FrameHeader, points: readonly Point[], a: Point, b: Point, style: object): boolean {
  const x = emitted(a.x)
  return x === emitted(b.x) && points.length > 1 && crossesHeaderBesideTitle(header, points[0]!, points.at(-1)!, x, Math.min(a.y, b.y), Math.max(a.y, b.y), style)
}
export function routeBreaksHeader(header: FrameHeader, band: Sized, points: readonly Point[], style: object): boolean {
  return points.some((point, i) => i > 0 && segmentEntersBox(points[i - 1]!, point, band) && !headerPermits(header, points, points[i - 1]!, point, style))
}

export const HEADER_DETOUR_GAP = 4

/** Marker/header or own-boundary channel pressure, measured on this pass. */
export function classMarkerHeaderInsets(placement: ClassPlacement, current: ReadonlyMap<string, number>, work?: ClassWork, reserveTerminalRuns = false): Map<string, number> {
  const { model, slab } = placement, style = model.style, diagram = model.diagram
  const next = new Map(current), paint = markerPaint(placement)
  const frames = new Map(placement.frames.map(frame => [frame.path, frame]))
  const owners = new Map(placement.frames.flatMap(frame => frame.namespace.classIds.map(id => [id, frame.path] as const)))
  const headers = new Map(placement.frames.map(frame => [frame.path, frameHeader(placement, frame)]))
  const routes = placement.routes.map(route => routePoints(slab, route.path))
  const cardBox = (id: string): (Rectangle & { isInterface?: boolean }) | undefined => {
    const index = diagram.classes.findIndex(cls => cls.id === id)
    const card = index < 0 ? undefined : placement.cardOf[index]
    return card === undefined ? undefined : { ...boxOf(slab, placement.cards[card]!.box), ...(diagram.classes[index]!.isInterface ? { isInterface: true } : {}) }
  }
  for (const frame of placement.frames) {
    const ns = headers.get(frame.path)!, header = { x: ns.x, y: ns.y, width: ns.width, height: ns.headerHeight }
    const channel = routes.some(points => routeBreaksHeader(ns, header, points, style)) ? HEADER_DETOUR_GAP + style.lineWidth / 2 : 0
    const required = { ...header, height: header.height + channel }
    for (const p of paint) {
      if (!markerEntersBox(p.pieces, required)) continue
      const edge = diagram.relationships[p.edge]!, id = p.endpoint === 'from' ? edge.from : edge.to, node = cardBox(id)
      let parent = owners.get(id)
      for (let depth = 0; parent && parent !== frame.path && depth <= frames.size; depth++) parent = frames.get(parent)?.parentPath
      if (parent !== frame.path || !node || node.y < header.y + header.height) continue
      const overlap = header.y + header.height + channel - p.box.y
      if (overlap > 0 && Number.isFinite(overlap)) next.set(frame.path, Math.max(next.get(frame.path) ?? style.groupPaddingY, Math.ceil((current.get(frame.path) ?? style.groupPaddingY) + overlap)))
    }
  }
  const half = emitted(style.lineWidth) / 2
  if (!(half > 0)) return next
  const pay = (): void => { if (work && !chargeClassWork(work)) throw new LayoutCertificationError([{ strategy: 'class-header-capacity', violations: ['Class header capacity proof work limit'] }]) }
  for (let i = 0; i < placement.cards.length; i++) pay()
  const glyphs = new Map(paint.map(p => { pay(); return [`${p.edge}:${p.endpoint}`, p] }))
  const demands = new Map<string, { count: number; free: number }>()
  for (let index = 0; index < diagram.relationships.length; index++) {
    const rel = diagram.relationships[index]!, points = routes[index]!
    for (const from of [true, false]) {
      pay()
      const id = from ? rel.from : rel.to, node = cardBox(id)
      if (!node || node.isInterface || points.length < 2) continue
      const a = from ? points[0]! : points.at(-1)!, b = from ? points[1]! : points.at(-2)!
      if (compareWrittenSum(a.y, node.y, 0) !== 0 || emitted(b.x) !== emitted(a.x) || emitted(b.y) >= emitted(a.y)) continue
      let reach = half
      const marker = glyphs.get(`${index}:${from ? 'from' : 'to'}`)
      for (const piece of marker?.pieces ?? []) {
        pay()
        if (piece.kind === 'circle') reach = Math.max(reach, emitted(a.y) - piece.cy + piece.r)
        else for (const point of piece.points) { pay(); reach = Math.max(reach, emitted(a.y) - point.y) }
      }
      if (reserveTerminalRuns) {
        pay(); const clearance = classRelationshipTerminalClearance(rel, style)
        pay(); reach = Math.max(reach, from ? clearance.start : clearance.end)
      }
      const radius = Math.max(0, style.edgeBendRadius)
      let floor = emitted(a.y) - reach - Math.min(radius, half + reach), parent = owners.get(id), bypassed = false
      for (let depth = 0; parent && depth <= frames.size; depth++) {
        pay()
        const ns = headers.get(parent)!, frame = frames.get(parent)!
        const header = expanded({ x: ns.x, y: ns.y, width: ns.width, height: ns.headerHeight }, half)
        if (bypassed ? routeEnters(points, header) : bypassed = routeBreaksHeader(ns, header, points, style)) {
          const free = floor - emitted(ns.y) - emitted(ns.headerHeight), old = demands.get(parent)
          demands.set(parent, { count: (old?.count ?? 0) + 1, free: Math.min(old?.free ?? Infinity, free) })
          floor = emitted(ns.y) - radius - half
        }
        parent = frame.parentPath
      }
    }
  }
  for (const [id, demand] of demands) {
    pay()
    const rows = Math.ceil(demand.count / 2), required = HEADER_DETOUR_GAP + 2 * half + (rows - 1) * Math.max(1, emitted(style.lineWidth))
    if (demand.free < required) {
      const padding = Math.ceil((current.get(id) ?? style.groupPaddingY) + required - demand.free)
      if (Number.isFinite(padding)) next.set(id, Math.max(next.get(id) ?? style.groupPaddingY, padding))
    }
  }
  return next
}

type Face = 'N' | 'E' | 'S' | 'W'
type Port = { along: number; low: number; high: number; marker: string | null }

/** Minimum card extent for ELK's current face order at a common marker
 * pitch, by diagram class index. A reservation, not an ink verdict. */
export function classMarkerMinimums(placement: ClassPlacement, ledger: ClassWork): Map<number, { width: number; height: number }> {
  const { model, slab } = placement, style = model.style, diagram = model.diagram
  const work = (): boolean => chargeClassWork(ledger)
  const pay = (count: number): boolean => { for (let i = 0; i < count; i++) if (!work()) return false; return true }
  const width = Number.parseFloat(formatSvgNumericAttribute('stroke-width', String(style.lineWidth)))
  if (!(width > 0) || !Number.isFinite(width) || !pay(5)) return new Map()
  const resources = classMarkerResources(style), templates = new Map<string, { low: number; high: number }>()
  const cards = new Map<string, { index: number; box: Rectangle }>(), faces = new Map<string, Map<Face, Port[]>>(), result = new Map<number, { width: number; height: number }>()
  for (const card of placement.cards) {
    if (!work()) return new Map()
    const cls = diagram.classes[card.node]!
    if (!cls.isInterface) cards.set(cls.id, { index: card.node, box: boxOf(slab, card.box) })
  }
  for (const [index, rel] of diagram.relationships.entries()) for (const role of ['from', 'to'] as const) {
    if (!work()) return new Map()
    const entry = cards.get(rel[role]), points = routePoints(slab, placement.routes[index]!.path)
    if (!entry || points.length < 2) continue
    const card = entry.box
    const anchor = role === 'from' ? points[0]! : points.at(-1)!, p = { x: Number(formatSvgNumber(anchor.x)), y: Number(formatSvgNumber(anchor.y)) }
    let q = p
    for (let i = 1; i < points.length; i++) {
      if (!work()) return new Map()
      const raw = points[role === 'from' ? i : points.length - i - 1]!, candidate = { x: Number(formatSvgNumber(raw.x)), y: Number(formatSvgNumber(raw.y)) }
      if (candidate.x !== p.x || candidate.y !== p.y) { q = candidate; break }
    }
    const dx = q.x - p.x, dy = q.y - p.y
    let face: Face | undefined
    if (dy === 0 && dx < 0 && compareWrittenSum(p.x, card.x, 0) === 0) face = 'W'
    else if (dy === 0 && dx > 0 && compareWrittenSum(p.x, card.x, card.width) === 0) face = 'E'
    else if (dx === 0 && dy < 0 && compareWrittenSum(p.y, card.y, 0) === 0) face = 'N'
    else if (dx === 0 && dy > 0 && compareWrittenSum(p.y, card.y, card.height) === 0) face = 'S'
    if (!face) continue
    const vertical = face === 'W' || face === 'E', marked = rel.markerAt === 'both' || rel.markerAt === role
    const markerId = marked ? getMarkerDefId((role === 'from' ? rel.fromType : rel.toType) ?? rel.type) : null, key = `${role}:${face}:${markerId ?? ''}`
    let template = templates.get(key)
    if (!template) {
      let low = -width / 2, high = width / 2
      let descriptor: (typeof resources)[number] | undefined
      if (markerId) for (const resource of resources) {
        if (!work()) return new Map()
        if (resource.id === markerId) { descriptor = resource; break }
      }
      if (descriptor) {
        const outward = { x: face === 'E' ? 1 : face === 'W' ? -1 : 0, y: face === 'S' ? 1 : face === 'N' ? -1 : 0 }, tangent = role === 'from' ? outward : { x: -outward.x, y: -outward.y }
        const stopped = {}
        let pieces: ClassMarkerPiece[]
        try {
          pieces = classMarkerPieces(descriptor, { x: 0, y: 0 }, tangent, role === 'from' ? 'start' : 'end', width, () => { if (!work()) throw stopped })
        } catch (error) {
          if (error === stopped) return new Map()
          throw error
        }
        for (const piece of pieces) {
          if (!work()) return new Map()
          if (piece.kind === 'circle') {
            const center = vertical ? piece.cy : piece.cx
            low = Math.min(low, center - piece.r); high = Math.max(high, center + piece.r)
          } else for (const point of piece.points) {
            if (!work()) return new Map()
            const along = vertical ? point.y : point.x
            low = Math.min(low, along); high = Math.max(high, along)
          }
        }
      }
      templates.set(key, (template = { low, high }))
    }
    let byFace = faces.get(rel[role])
    if (!byFace) faces.set(rel[role], (byFace = new Map()))
    let ports = byFace.get(face)
    if (!ports) byFace.set(face, (ports = []))
    ports.push({ along: vertical ? p.y - card.y : p.x - card.x, low: template.low, high: template.high, marker: markerId })
  }
  for (const [id, byFace] of faces) {
    if (!work()) return new Map()
    const { index, box: card } = cards.get(id)!
    let minWidth = card.width, minHeight = card.height
    for (const [face, ports] of byFace) {
      if (!work()) return new Map()
      let hasMarker = false
      for (const port of ports) { if (!work()) return new Map(); hasMarker ||= port.marker !== null }
      if (!hasMarker) continue
      const stopped = {}
      try {
        ports.sort((a, b) => { if (!work()) throw stopped; return a.along - b.along })
      } catch (error) {
        if (error === stopped) return new Map()
        throw error
      }
      const first = ports[0]!, last = ports.at(-1)!, length = face === 'W' || face === 'E' ? card.height : card.width
      const corner = Math.max(0, style.cornerRadius ?? 0), currentCorner = Math.min(corner, card.width / 2, card.height / 2)
      let crowded = first.along < Math.max(-first.low, currentCorner) || length - last.along < Math.max(last.high, currentCorner), pitch = Math.max(-first.low, last.high, corner)
      for (let i = 1; i < ports.length; i++) {
        if (!work()) return new Map()
        const previous = ports[i - 1]!, next = ports[i]!, separation = previous.high - next.low
        crowded ||= next.along - previous.along < separation
        pitch = Math.max(pitch, separation)
      }
      if (!crowded) continue
      const extent = Math.ceil((ports.length + 1) * pitch)
      if (!Number.isSafeInteger(extent) || extent < 0) throw new LayoutCertificationError([{ strategy: 'class-marker-capacity', violations: ['Nonfinite Class marker face reservation'] }])
      if (face === 'W' || face === 'E') minHeight = Math.max(minHeight, extent)
      else minWidth = Math.max(minWidth, extent)
    }
    if (minWidth > card.width || minHeight > card.height) result.set(index, { width: minWidth, height: minHeight })
  }
  return result
}
