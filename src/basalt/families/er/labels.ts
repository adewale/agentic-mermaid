/** er relationship captions on Basalt: the caption's role style and measured
 * block, and the caption seats chosen clear of cards, frames, cardinality ink
 * and other captions. Moved from src/er/label-layout.ts; the request's work
 * ledger (ErWork) is shared with routing. */
import { erInkIndex } from '../../../er/ink-index.ts'
import { rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import { ErLabelWorkLimitError, ErRouteWorkLimitError } from '../../../er/errors.ts'
import type { PositionedErDiagram, PositionedErRelationship } from '../../../er/types.ts'
import type { Point } from '../../../types.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import { preparePixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { resolveRoleStyle, type InternalStyleFace } from '../../../scene/style-registry.ts'
import { visitTypedPathSegments } from '../../../scene/bounds.ts'
import { projectRoundedConnectorPath } from '../../../scene/rounded-connector-path.ts'
import { erCardinalityInk, type ErGeometryWork } from '../../../er/cardinality-geometry.ts'

/** One request's er geometry ledger. Every check charges it; past the
 * limit the layout is refused, never passed. */
export type ErWork = ErGeometryWork
export function erCharge(work: ErWork, count = 1): void {
  work.operations += count
  if (work.operations > 400_000) throw new ErRouteWorkLimitError()
}

export function erRelationshipStyle(rel: Pick<PositionedErRelationship, 'identifying'>, styleFace?: Readonly<InternalStyleFace>) {
  return resolveRoleStyle(styleFace, 'relationship', { category: rel.identifying ? 'identifying' : 'non-identifying' }, { includeFallback: false })
}

export function erRelationshipBlock(rel: Pick<PositionedErRelationship, 'label' | 'identifying' | 'labelContent'>, style: ResolvedRenderStyle, styleFace?: Readonly<InternalStyleFace>): PixelTextBlock {
  const role = erRelationshipStyle(rel, styleFace)
  return preparePixelText(resolveLabelContent(rel.label, rel.labelContent), { transform: role?.textTransform ?? style.edgeTextTransform, fontSize: role?.fontSize ?? style.edgeLabelFontSize, fontWeight: role?.fontWeight ?? style.edgeLabelFontWeight, letterSpacing: role?.letterSpacing ?? style.edgeLetterSpacing })
}

/** Completed ER labels belong to the exact artifact returned by family layout.
 * The producer reservation is only a preference; the final center is resolved
 * after every route/frame/title transform with the request's actual style. */
export function finalizeErRelationshipLabels(diagram: PositionedErDiagram, style: ResolvedRenderStyle, styleFace?: Readonly<InternalStyleFace>, work?: ErGeometryWork, planner?: 'indexed-prefix'): PositionedErRelationship[] {
  const failed: PositionedErRelationship[] = []
  const positions = placeRelationshipLabels(diagram, style, styleFace, work ?? { operations: 0 }, true, failed, planner)
  for (const rel of diagram.relationships) {
    const center = positions.get(rel)
    if (center) rel.finalLabelPosition = { ...center }
    else delete rel.finalLabelPosition
  }
  return failed
}

/** Exact same caption policy, evaluated before a route candidate commits. */
export function erCandidateCaptionClear(diagram: PositionedErDiagram, index: number, points: Point[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): boolean {
  const original = diagram.relationships[index]!
  if (!original.label) return true
  work.operations += diagram.relationships.length + points.length * 2 + 2
  if (work.operations > 400_000) throw new ErLabelWorkLimitError()
  const candidate = { ...original, points }
  const width = Math.max(diagram.width, ...points.map(p => p.x + 40)), height = Math.max(diagram.height, ...points.map(p => p.y + 40))
  const copy = { ...diagram, width, height, relationships: diagram.relationships.map((rel, i) => i === index ? candidate : rel) }
  const failed: PositionedErRelationship[] = []
  placeRelationshipLabels(copy, style, styleFace, work, true, failed)
  return !failed.includes(candidate)
}

/** Projection and drawing consume the same final coordinates. Programmatic
 * diagrams without a completed built-in layout can still use the search helper
 * with their actual style; final coordinates are not reusable proof objects. */
export function retainedErRelationshipLabels(diagram: PositionedErDiagram): Map<PositionedErRelationship, Point> | undefined {
  const positions = new Map<PositionedErRelationship, Point>()
  for (const rel of diagram.relationships) {
    if (!rel.label || rel.points.length < 2) continue
    const center = rel.finalLabelPosition
    if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y)) return undefined
    positions.set(rel, center)
  }
  return positions
}

/**
 * Deterministic label separation: center-out arc positions along each
 * relationship's own polyline; the first whose pill clears every earlier pill
 * and every entity, marker and foreign shaft wins; the midpoint stays when nothing clears (surfaced
 * by eval/overlap-audit rather than hidden).
 */
export function separateRelationshipLabels(
  diagram: PositionedErDiagram,
  style: ResolvedRenderStyle,
  styleFace?: Readonly<InternalStyleFace>,
  work: ErGeometryWork = { operations: 0 },
): Map<PositionedErRelationship, { x: number; y: number }> {
  return placeRelationshipLabels(diagram, style, styleFace, work, diagram.labelPlacement === 'shaft-aware')
}

function placeRelationshipLabels(diagram: PositionedErDiagram, style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork, shaftAware: boolean, failed?: PositionedErRelationship[], planner?: 'indexed-prefix'): Map<PositionedErRelationship, { x: number; y: number }> {
  const out = new Map<PositionedErRelationship, { x: number; y: number }>()
  const charge = (count = 1) => { work.operations += count; if (work.operations > 400_000) throw new ErLabelWorkLimitError() }
  charge(diagram.relationships.length)
  const labelled = diagram.relationships.filter(rel => rel.label && rel.points.length > 1).length
  if (!labelled) return out
  const intersects = (a: Rectangle, b: Rectangle): boolean =>
    Math.min(a.right, b.right) - Math.max(a.x, b.x) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5
  const entityBoxes: Rectangle[] = [
    ...diagram.entities.map(e => {
      const authored = Number.parseFloat(e.inlineStyle?.['stroke-width'] ?? '')
      const half = (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2
      return rectangleFromEdges(e.x - half, e.y - half, e.x + e.width + half, e.y + e.height + half)
    }),
    ...diagram.groups.flatMap(g => [
      rectangleFromEdges(g.x, g.y, g.x + g.width, g.y + g.headerHeight),
      rectangleFromEdges(g.x - .75, g.y - .75, g.x + .75, g.y + g.height + .75),
      rectangleFromEdges(g.x + g.width - .75, g.y - .75, g.x + g.width + .75, g.y + g.height + .75),
      rectangleFromEdges(g.x - .75, g.y - .75, g.x + g.width + .75, g.y + .75),
      rectangleFromEdges(g.x - .75, g.y + g.height - .75, g.x + g.width + .75, g.y + g.height + .75),
    ]),
  ]
  // Crow's-foot/cardinality glyphs occupy a small zone around every route
  // endpoint. Treat those zones as reserved so a displaced relationship label
  // cannot become readable against boxes yet straddle a marker.
  const endpointBoxes: Rectangle[] = diagram.relationships.flatMap(relationship => {
    if (relationship.points.length === 0) return []
    const endpoints = [relationship.points[0]!, relationship.points[relationship.points.length - 1]!]
    const legacy = endpoints.map(point => (rectangleFromEdges(point.x - 18, point.y - 18, point.x + 18, point.y + 18)))
    if (relationship.points.length < 2) return legacy
    const pieces = [erCardinalityInk(endpoints[0]!, relationship.points[1]!, relationship.cardinality1, style.lineWidth),
      erCardinalityInk(endpoints[1]!, relationship.points.at(-2)!, relationship.cardinality2, style.lineWidth)]
    charge(2)
    // Preserve the existing readability zones and additionally reserve every
    // emitted glyph piece, including circles beyond the old 18px square.
    return [...legacy, ...pieces.flatMap(piece => piece ?? [])]
  })
  const placed: Rectangle[] = []
  let placedQuery: ((box: Rectangle) => Rectangle[]) | undefined, indexedCount = 0, nextPrefix = 16
  const indexedPlacedCollides = (box: Rectangle): boolean => {
    if (placedQuery?.(box).some(other => { charge(); return intersects(box, other) })) return true
    for (let index = indexedCount; index < placed.length; index++) {
      charge()
      if (intersects(box, placed[index]!)) return true
    }
    return false
  }
  charge(entityBoxes.length + endpointBoxes.length)
  // Completed producer artifacts use final foreign-shaft separation. The
  // standalone helper preserves its legacy policy for unfinished diagrams.
  // Actual emitted path bounds keep occupied text clear of curve ink.
  const shafts = shaftAware ? diagram.relationships.flatMap(owner => {
    if (owner.points.length < 2) return []
    const roleStyle = erRelationshipStyle(owner, styleFace)
    const radius = roleStyle?.bendRadius ?? style.edgeBendRadius, width = roleStyle?.lineWidth ?? style.lineWidth
    if (width <= 0) return []
    const rounded = radius > 0 && owner.points.length > 2
    // Exact emitted curve bounds replace the old flattened approximation.
    const padding = Math.max(.5, width / 2) + (rounded ? .5 : 0)
    if (rounded) {
      charge(owner.points.length)
      const geometry = projectRoundedConnectorPath(owner.points, radius, { metric: 'manhattan' }).geometry
      const pieces: Array<{ owner: PositionedErRelationship; box: Rectangle }> = []
      if (!visitTypedPathSegments(geometry.d, part => {
        charge()
        pieces.push({ owner, box: rectangleFromEdges(part.bounds.x - padding, part.bounds.y - padding, part.bounds.right + padding, part.bounds.bottom + padding) })
        return true
      }, () => { charge(); return true })) throw new ErLabelWorkLimitError()
      return pieces
    }
    return owner.points.slice(1).map((b, index) => {
      charge()
      const a = owner.points[index]!
      return { owner, box: rectangleFromEdges(Math.min(a.x, b.x) - padding, Math.min(a.y, b.y) - padding, Math.max(a.x, b.x) + padding, Math.max(a.y, b.y) + padding) }
    })
  }) : []
  const fixedQuery = erInkIndex([
    ...entityBoxes.map(box => ({ box, owner: undefined as PositionedErRelationship | undefined })),
    ...endpointBoxes.map(box => ({ box, owner: undefined as PositionedErRelationship | undefined })),
    ...shafts,
  ], item => item.box, charge, labelled * 2)
  for (const rel of diagram.relationships) {
    if (!rel.label || rel.points.length < 2) continue
    const m = rel.labelBlock ?? erRelationshipBlock(rel, style, styleFace)
    // Match the public readability audit's conservative glyph-clearance box
    // (8px per side), not merely the smaller painted pill dimensions.
    const bgW = m.width + 16, bgH = m.height + 16
    const boxAt = (cx: number, cy: number): Rectangle => rectangleFromEdges(cx - bgW / 2, cy - bgH / 2, cx + bgW / 2, cy + bgH / 2)
    const collides = (b: Rectangle): boolean => {
      charge()
      return b.x < 0 || b.y < 0 || b.right > diagram.width || b.bottom > diagram.height
      || (planner === 'indexed-prefix' ? indexedPlacedCollides(b) : placed.some(o => { charge(); return intersects(b, o) }))
      || fixedQuery(b).some(item => { charge(); return item.owner !== rel && intersects(b, item.box) })
    }
    const pts = rel.points
    const segLens: number[] = []
    let total = 0
    for (let i = 1; i < pts.length; i++) { charge(); const l = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y); segLens.push(l); total += l }
    const at = (dist: number): { x: number; y: number } => {
      let d = dist
      for (let i = 0; i < segLens.length; i++) {
        charge()
        if (d <= segLens[i]! || i === segLens.length - 1) {
          const t = segLens[i]! === 0 ? 0 : Math.max(0, Math.min(1, d / segLens[i]!))
          return { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * t, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * t }
        }
        d -= segLens[i]!
      }
      return pts[pts.length - 1]!
    }
    charge(pts.length * 2)
    const mid = erRelationshipMidpoint(pts)
    let chosen = { x: mid.x, y: mid.y }
    let chosenBox = boxAt(mid.x, mid.y)
    // A positioned diagram may have been edited after layout. Never use a
    // producer reservation unless it is still finite and on this exact route.
    const reserved = shaftAware ? rel.labelPosition : undefined
    if (reserved && Number.isFinite(reserved.x) && Number.isFinite(reserved.y) && pts.slice(1).some((b, index) => {
      charge()
      const a = pts[index]!, dx = b.x - a.x, dy = b.y - a.y, lengthSquared = dx * dx + dy * dy
      const fraction = lengthSquared ? Math.max(0, Math.min(1, ((reserved.x - a.x) * dx + (reserved.y - a.y) * dy) / lengthSquared)) : 0
      return Math.hypot(reserved.x - a.x - fraction * dx, reserved.y - a.y - fraction * dy) <= .001
    }) && !collides(boxAt(reserved.x, reserved.y))) {
      chosen = { ...reserved }; chosenBox = boxAt(chosen.x, chosen.y)
    }
    let needsSlot = collides(chosenBox)
    if (needsSlot) {
      for (const f of [0.4, 0.6, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8, 0.15, 0.85]) {
        const q = at(total * f)
        const b = boxAt(q.x, q.y)
        if (!collides(b)) { chosen = q; chosenBox = b; needsSlot = false; break }
      }
    }
    if (needsSlot) {
      // Samples can miss a narrow clear slot. Subtract the actual occupied
      // intervals from each orthogonal segment, retaining the nearest free
      // point to the midpoint. Earlier clear placements remain unchanged.
      const foreignShafts: Rectangle[] = []
      for (const shaft of shafts) { charge(); if (shaft.owner !== rel) foreignShafts.push(shaft.box) }
      charge(entityBoxes.length + endpointBoxes.length + placed.length + foreignShafts.length)
      const obstacles = [...entityBoxes, ...endpointBoxes, ...placed, ...foreignShafts]
      let best: { point: Point; distance: number } | undefined, walked = 0
      for (let i = 1; i < pts.length; i++) {
        charge()
        const a = pts[i - 1]!, b = pts[i]!, length = segLens[i - 1]!
        const vertical = a.x === b.x, horizontal = a.y === b.y
        if (length === 0 || !vertical && !horizontal) { walked += length; continue }
        const fixed = vertical ? a.x : a.y, halfCross = (vertical ? bgW : bgH) / 2, halfMain = (vertical ? bgH : bgW) / 2
        const viewportCross = vertical ? diagram.width : diagram.height, viewportMain = vertical ? diagram.height : diagram.width
        if (fixed - halfCross < 0 || fixed + halfCross > viewportCross) { walked += length; continue }
        const lo = Math.max(Math.min(vertical ? a.y : a.x, vertical ? b.y : b.x), halfMain)
        const hi = Math.min(Math.max(vertical ? a.y : a.x, vertical ? b.y : b.x), viewportMain - halfMain)
        if (lo >= hi) { walked += length; continue }
        const forbidden: Array<[number, number]> = []
        for (const obstacle of obstacles) {
          charge()
          const crossLo = vertical ? obstacle.x : obstacle.y, crossHi = vertical ? obstacle.right : obstacle.bottom
          if (Math.min(fixed + halfCross, crossHi) - Math.max(fixed - halfCross, crossLo) <= .5) continue
          forbidden.push([(vertical ? obstacle.y : obstacle.x) - halfMain + .5, (vertical ? obstacle.bottom : obstacle.right) + halfMain - .5])
        }
        forbidden.sort((a, b) => { charge(); return a[0] - b[0] || a[1] - b[1] })
        const start = vertical ? a.y : a.x, sign = Math.sign((vertical ? b.y : b.x) - start)
        const preferred = start + sign * (total / 2 - walked)
        const consider = (from: number, to: number) => {
          charge()
          const inset = Math.max(1e-6, Number.EPSILON * Math.max(1, Math.abs(from), Math.abs(to)) * 8)
          if (to - from <= inset * 2) return
          const value = Math.max(from + inset, Math.min(to - inset, preferred))
          const distance = Math.abs(walked + Math.abs(value - start) - total / 2)
          if (!best || distance < best.distance) best = { point: vertical ? { x: fixed, y: value } : { x: value, y: fixed }, distance }
        }
        let cursor = lo
        for (const [from, to] of forbidden) {
          charge()
          if (to <= cursor) continue
          if (from > hi) break
          if (from > cursor) consider(cursor, Math.min(hi, from))
          cursor = Math.max(cursor, to)
          if (cursor >= hi) break
        }
        if (cursor < hi) consider(cursor, hi)
        walked += length
      }
      if (best && !collides(boxAt(best.point.x, best.point.y))) { chosen = best.point; chosenBox = boxAt(chosen.x, chosen.y); needsSlot = false }
    }
    if (needsSlot && failed) { charge(); failed.push(rel) }
    placed.push(chosenBox)
    // Only the canonical producer opts into this search plan. Completed boxes
    // remain in the full roster for exact interval subtraction and final ink
    // admission still recomputes the actual captions after placement.
    if (planner === 'indexed-prefix' && placed.length === nextPrefix && placed.length < labelled) {
      charge(placed.length)
      const prefix = placed.slice()
      indexedCount = placed.length
      placedQuery = erInkIndex(prefix, box => box, charge, labelled - indexedCount)
      nextPrefix *= 2
    }
    out.set(rel, chosen)
  }
  return out
}

export function erRelationshipMidpoint(points: Array<{ x: number; y: number }>): { x: number; y: number } {
  if (points.length === 0) return { x: 0, y: 0 }
  if (points.length === 1) return points[0]!

  // Compute total path length
  let totalLen = 0
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x
    const dy = points[i]!.y - points[i - 1]!.y
    totalLen += Math.sqrt(dx * dx + dy * dy)
  }

  if (totalLen === 0) return points[0]!

  // Walk to 50% of total length, interpolating within the segment that crosses the halfway mark
  const halfLen = totalLen / 2
  let walked = 0
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x
    const dy = points[i]!.y - points[i - 1]!.y
    const segLen = Math.sqrt(dx * dx + dy * dy)
    if (walked + segLen >= halfLen) {
      const t = segLen > 0 ? (halfLen - walked) / segLen : 0
      return {
        x: points[i - 1]!.x + dx * t,
        y: points[i - 1]!.y + dy * t,
      }
    }
    walked += segLen
  }

  return points[points.length - 1]!
}
