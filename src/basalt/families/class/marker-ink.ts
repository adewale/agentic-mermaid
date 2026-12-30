/** Class marker admission on Basalt's placement: a later endpoint marker may
 * not cover the actual stroke ink of an earlier one unless later paint
 * restores it. Read from the slab, as the writer will place each marker.
 * Unsupported marker geometry and exhausted work admit the layout, but the
 * verdict is then unverified rather than passed. */
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { classMarkerResources, getMarkerDefId, RELATION_LABEL_HALO_WIDTH, RELATION_LABEL_OFFSET_Y } from '../../../class/relationship-paint.ts'
import { connectorMarkerPaintRegions } from '../../../scene/bounds.ts'
import type { MarkerDescriptor } from '../../../scene/ir.ts'
import { sceneGroupOpacity } from '../../../scene/inspection.ts'
import { connector } from '../../../scene/marks.ts'
import { MAX_OCCLUSION_PAIRS } from '../../../scene/paint-certification.ts'
import { type RgbaColor, tryParseCssColor } from '../../../shared/color-math.ts'
import { rectangleFromEdges, rectangleFromSize, rectanglesOverlap, type Rectangle } from '../../../shared/rectangle.ts'
import type { UnfinishedLayoutCheck } from '../../../shared/retained-layout.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../../shared/svg-number.ts'
import { createInlineColorAttributeResolver, type DiagramColors } from '../../../theme.ts'
import type { Point } from '../../../types.ts'
import { boxOf, type ClassPlacement, pointOf, routePoints } from './place.ts'
import { chargeClassWork, type ClassWork } from './surfaces.ts'

/** What one placed marker paints, enough to find covered stroke ink. */
interface MarkerInk {
  owner: string
  /** The relationship it ends, as `from->to`. */
  edge?: string
  bounds: Rectangle
  hull: readonly Point[]
  /** Points on the marker's own stroke centre line that are painted ink. */
  witnesses: readonly Point[]
  strokeColor?: RgbaColor
  fillColor?: RgbaColor
  fill: 'opaque' | 'absent' | 'unknown'
  stroke: 'visible' | 'absent' | 'unknown'
  /** Half the marker's own stroke, in user units. */
  innerStroke: number | undefined
}

const written = (value: number): number => Number(formatSvgNumber(value))
const KNOWN_WIDTH = /^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i
const contains = (bounds: Rectangle, point: Point): boolean => bounds.x <= point.x && point.x <= bounds.right && bounds.y <= point.y && point.y <= bounds.bottom

/** The ink of a polygon or polyline marker posed on a cardinal end leg, or
 * undefined where the ink is not this simple to state. */
function markerInk(owner: string, bounds: Rectangle, marker: MarkerDescriptor, position: 'start' | 'end', first: Point, next: Point, width: number, color: (value: string | undefined) => RgbaColor | undefined, work: () => boolean): MarkerInk | undefined {
  const geometry = marker.geometry
  if (geometry?.kind !== 'polygon' && geometry?.kind !== 'polyline') return undefined
  const points = geometry.points, paint = marker.paint ?? {}
  if (points.length < 3 || points.length > 64 || geometry.kind === 'polyline' && paint.strokeLinecap !== undefined && !['butt', 'round'].includes(paint.strokeLinecap)) return undefined
  if (paint.strokeLinejoin && !['miter', 'round', 'bevel'].includes(paint.strokeLinejoin) || (marker.scale ?? 1) !== 1 || paint.vectorEffect === 'non-scaling-stroke') return undefined
  if (!marker.size || !marker.ref || !(marker.size.width > 0) || !(marker.size.height > 0)) return undefined
  if (first.x !== next.x && first.y !== next.y) return undefined
  const local: MarkerDescriptor = geometry.kind === 'polygon' ? marker : { ...marker, geometry: { kind: 'polygon', points } }
  const start = position === 'start' ? first : next, end = position === 'start' ? next : first
  const region = connectorMarkerPaintRegions(connector({ id: 'class-marker-ink', role: 'chrome', geometry: { kind: 'polyline', points: [start, end] }, lineStyle: 'solid', paint: { fill: 'none', strokeWidth: String(width) }, markers: { mid: [], ...(position === 'start' ? { start: local } : { end: local }) } }))[0]
  const hull = region?.hull
  if (!hull || hull.length !== points.length) return undefined
  let sign = 0
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!
    for (const p of hull) {
      if (!work()) return undefined
      const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
      if (!Number.isFinite(cross)) return undefined
      if (cross) { if (sign && Math.sign(cross) !== sign) return undefined; sign ||= Math.sign(cross) }
    }
  }
  if (!sign) return undefined
  const viewport = local.viewBox ?? { x: 0, y: 0, ...local.size! }
  const unclipped = (p: Point): boolean => local.overflow === 'visible' || p.x > viewport.x && p.x < viewport.x + viewport.width && p.y > viewport.y && p.y < viewport.y + viewport.height
  const fillColor = color(paint.fill), strokeColor = color(paint.stroke)
  const opacity = sceneGroupOpacity(paint.opacity)
  const fill = paint.fill === 'none' || opacity < 1 || !!fillColor && fillColor[3] < 1 ? 'absent'
    : fillColor?.[3] === 1 && opacity === 1 && points.every(unclipped) ? 'opaque' : 'unknown'
  const noStroke = paint.stroke === undefined || paint.stroke === 'none' || opacity === 0 || strokeColor?.[3] === 0
  const strokeWidth = paint.strokeWidth ?? '1', knownWidth = KNOWN_WIDTH.test(strokeWidth) ? Number.parseFloat(strokeWidth) : undefined
  const unit = (local.units === 'userSpaceOnUse' ? 1 : width) * (local.viewBox && local.size ? Math.min(local.size.width / local.viewBox.width, local.size.height / local.viewBox.height) : 1)
  const innerStroke = noStroke ? 0 : knownWidth !== undefined && Number.isFinite(knownWidth * unit) ? knownWidth * unit / 2 : undefined
  const visible = !noStroke && knownWidth !== undefined && knownWidth > 0 && strokeColor?.[3] === 1 && opacity === 1 && !paint.strokeDasharray
  const stroke = noStroke || knownWidth === 0 ? 'absent' : visible ? 'visible' : 'unknown'
  const witnesses: Point[] = []
  if (visible) {
    // Fixed dyadic interior points of each drawn side, then each true join.
    for (let i = 0; i < points.length - (geometry.kind === 'polyline' ? 1 : 0); i++) {
      const a = points[i]!, b = points[(i + 1) % points.length]!
      if (a.x === b.x && a.y === b.y) continue
      for (let sample = 1; sample < 4; sample++) {
        if (!work()) return undefined
        const t = sample / 4, p = { x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t }
        if (unclipped(p)) witnesses.push({ x: hull[i]!.x * (1 - t) + hull[(i + 1) % hull.length]!.x * t, y: hull[i]!.y * (1 - t) + hull[(i + 1) % hull.length]!.y * t })
      }
    }
    for (let i = geometry.kind === 'polygon' ? 0 : 1; i < points.length - (geometry.kind === 'polygon' ? 0 : 1); i++) {
      const a = points[(i + points.length - 1) % points.length]!, b = points[i]!, c = points[(i + 1) % points.length]!
      if ((a.x !== b.x || a.y !== b.y) && (b.x !== c.x || b.y !== c.y) && unclipped(b)) witnesses.push(hull[i]!)
    }
  }
  return { owner, bounds, hull, witnesses, ...(strokeColor ? { strokeColor } : {}), ...(fillColor ? { fillColor } : {}), fill, stroke, innerStroke }
}

/** The first stroke point of `earlier` painted over by `later`'s opaque fill
 * in a contrasting colour, at or after `from`. */
function coveredStroke(earlier: MarkerInk, later: MarkerInk, from: number, work: () => boolean): number | undefined {
  if (later.fill !== 'opaque' || earlier.stroke !== 'visible' || later.innerStroke === undefined || !earlier.strokeColor || !later.fillColor) return undefined
  if ([0, 1, 2].every(i => earlier.strokeColor![i] === later.fillColor![i])) return undefined
  const hull = later.hull
  for (let witness = from; witness < earlier.witnesses.length; witness++) {
    const p = earlier.witnesses[witness]!
    let sign = 0, inside = true
    for (let i = 0; i < hull.length; i++) {
      if (!work()) return undefined
      const a = hull[i]!, b = hull[(i + 1) % hull.length]!, dx = b.x - a.x, dy = b.y - a.y, norm = Math.hypot(dx, dy)
      const cross = dx * (p.y - a.y) - dy * (p.x - a.x)
      const margin = 1e-8 + 64 * Number.EPSILON * Math.max(1, Math.abs(p.x), Math.abs(p.y), Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y))
      if (!Number.isFinite(cross) || !norm || Math.abs(cross) / norm <= later.innerStroke + margin || sign && Math.sign(cross) !== sign) { inside = false; break }
      sign ||= Math.sign(cross)
    }
    if (inside && sign) return witness
  }
  return undefined
}

/** The marker check's verdict: passed only when it ran to the end; the
 * cover it found, which report layout safety draws (the relationships it
 * names as `from->to`). */
export type MarkerInkVerdict = 'passed' | 'unverified' | { readonly covered: string; readonly targets: readonly string[] }

/** What the layout certificate reports for a verdict that is not passed. */
export function unfinishedMarkerInk(verdict: Exclude<MarkerInkVerdict, 'passed'>): UnfinishedLayoutCheck {
  return typeof verdict === 'object' ? { code: 'POTENTIAL_OCCLUSION', message: verdict.covered } : UNFINISHED_MARKER_INK
}
const UNFINISHED_MARKER_INK: UnfinishedLayoutCheck = Object.freeze({
  code: 'POTENTIAL_OCCLUSION',
  message: 'The Class marker-ink check did not check every pair of endpoint markers (a paint backend whose markers it does not read, a caption without a seat, or its pair or work limit); a later marker\'s fill may hide an earlier marker\'s stroke',
})

/** Reject a placement whose later marker hides an earlier marker's stroke.
 * Passes only after checking every overlapping pair; a caption without a
 * seat, the pair limit and an exhausted ledger leave the check unverified
 * (decision 15: never certified unless completed). A rounded route starts
 * and ends on its first and last legs (each corner takes at most half of a
 * leg), so its markers are posed as on a square one. Markers that are not
 * admitted (a sketch backend's drawing with notes) are checked with no note
 * restoring covered ink. Strict layout safety refuses a cover; report
 * layout safety draws it, recorded as uncertified, as it does a final
 * family check's drawable findings (plan decision 63). */
export function assertClassMarkerInk(placement: ClassPlacement, colors: DiagramColors, ledger: ClassWork, admitted = true): MarkerInkVerdict {
  const { model, slab } = placement, style = model.style, diagram = model.diagram
  if (ledger.exhausted) return 'unverified'
  const work = (): boolean => chargeClassWork(ledger)
  const resolve = createInlineColorAttributeResolver()
  const color = (value: string | undefined): RgbaColor | undefined => {
    if (!value || !work()) return undefined
    const resolved = resolve(value, colors)
    return resolved ? tryParseCssColor(resolved) ?? undefined : undefined
  }
  const width = Number.parseFloat(formatSvgNumericAttribute('stroke-width', String(style.lineWidth)))
  const resources = classMarkerResources(style), markers: MarkerInk[] = []
  for (let index = 0; index < diagram.relationships.length; index++) {
    if (!work()) return 'unverified'
    const rel = diagram.relationships[index]!, points = routePoints(slab, placement.routes[index]!.path)
    if (points.length < 2) continue
    const start = rel.markerAt === 'from' || rel.markerAt === 'both' ? resources.find(marker => marker.id === getMarkerDefId(rel.fromType ?? rel.type)) : undefined
    const end = rel.markerAt === 'to' || rel.markerAt === 'both' ? resources.find(marker => marker.id === getMarkerDefId(rel.toType ?? rel.type)) : undefined
    if (!start && !end) continue
    // Only the written first and last nonzero legs pose a marker.
    const first = { x: written(points[0]!.x), y: written(points[0]!.y) }, last = { x: written(points.at(-1)!.x), y: written(points.at(-1)!.y) }
    let next = first, previous = last
    for (let i = 1; i < points.length; i++) {
      if (!work()) return 'unverified'
      const p = { x: written(points[i]!.x), y: written(points[i]!.y) }
      if (p.x !== first.x || p.y !== first.y) { next = p; break }
    }
    for (let i = points.length - 2; i >= 0; i--) {
      if (!work()) return 'unverified'
      const p = { x: written(points[i]!.x), y: written(points[i]!.y) }
      if (p.x !== last.x || p.y !== last.y) { previous = p; break }
    }
    const mark = connector({ id: `class-marker-ink:${index}`, role: 'chrome', geometry: { kind: 'polyline', points: [first, next, previous, last] }, lineStyle: 'solid', paint: { fill: 'none', strokeWidth: String(width) }, markers: { ...(start ? { start } : {}), mid: [], ...(end ? { end } : {}) } })
    for (const region of connectorMarkerPaintRegions(mark)) {
      if (!work() || !region.bounds) return 'unverified'
      const position = region.position === 'start' ? 'start' : 'end', descriptor = position === 'start' ? start! : end!
      const owner = `relationship ${index} ${rel.from}->${rel.to} ${position}`
      const ink = position === 'start' ? markerInk(owner, region.bounds, descriptor, 'start', first, next, width, color, work) : markerInk(owner, region.bounds, descriptor, 'end', last, previous, width, color, work)
      if (ledger.exhausted) return 'unverified'
      markers.push({ ...ink ?? { owner, bounds: region.bounds, hull: [], witnesses: [], fill: 'unknown', stroke: 'unknown', innerStroke: undefined }, edge: `${rel.from}->${rel.to}` })
    }
  }
  if (markers.length < 2) return 'passed'
  // Notes, captions and cardinalities paint after the markers; their boxes may
  // restore covered ink, never establish it.
  if (diagram.relationships.some((rel, i) => !!rel.label && placement.routes[i]!.label < 0)) return 'unverified'
  const later: Rectangle[] = [], halo = RELATION_LABEL_HALO_WIDTH / 2
  diagram.relationships.forEach((rel, i) => {
    const route = placement.routes[i]!, points = routePoints(slab, route.path)
    if (points.length < 2) return
    const caption = rel.label ? pointOf(slab, route.label) : undefined
    if (caption && rel.label) {
      const block = model.relationText[i]!.label!
      if (block.text) later.push(rectangleFromSize(caption.x - block.width / 2 - halo, caption.y - RELATION_LABEL_OFFSET_Y - block.height / 2 - halo, block.width + 2 * halo, block.height + 2 * halo))
    }
    for (const side of ['from', 'to'] as const) {
      const text = rel[`${side}Cardinality`]
      if (!text) continue
      const block = model.relationText[i]![side]!, p = pointOf(slab, route[`${side}Cardinality`])
      if (block.text && p) later.push(rectangleFromSize(p.x - block.width / 2 - halo, p.y - block.height / 2 - halo, block.width + 2 * halo, block.height + 2 * halo))
    }
  })
  if (admitted) for (const place of placement.notes) {
    if (!work()) return 'unverified'
    const b = boxOf(slab, place.box), target = pointOf(slab, place.target), anchor = pointOf(slab, place.anchor)
    later.push(rectangleFromEdges(b.x - 1, b.y - 1, b.x + b.width + 1, b.y + b.height + 1))
    if (target) {
      const x = anchor?.x ?? b.x, y = anchor?.y ?? b.y + b.height / 2
      later.push(rectangleFromEdges(Math.min(target.x, x) - 1, Math.min(target.y, y) - 1, Math.max(target.x, x) + 1, Math.max(target.y, y) + 1))
    }
  }
  let pairs = 0
  for (let earlier = 0; earlier < markers.length; earlier++) for (let after = earlier + 1; after < markers.length; after++) {
    if (!work()) return 'unverified'
    const a = markers[earlier]!, b = markers[after]!
    if (!rectanglesOverlap(a.bounds, b.bounds)) continue
    if (pairs++ >= MAX_OCCLUSION_PAIRS) return 'unverified'
    for (let from = 0; ;) {
      const witness = coveredStroke(a, b, from, work)
      if (ledger.exhausted || witness === undefined) break
      const point = a.witnesses[witness]!
      from = witness + 1
      if (markers.slice(after + 1).some(m => contains(m.bounds, point)) || later.some(box => contains(box, point))) continue
      const covered = `Later marker ${b.owner} covers actual stroke ink of ${a.owner}`
      if (model.options.layoutSafety === 'strict') throw new LayoutCertificationError([{ strategy: 'class-marker-meaning', violations: [covered] }])
      return { covered, targets: [...new Set([a.edge!, b.edge!])] }
    }
    if (ledger.exhausted) return 'unverified'
  }
  return 'passed'
}
