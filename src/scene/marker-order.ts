import { opaqueFillValue } from '../theme.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { createInkIndex } from '../shared/ink-index.ts'
import { inflateRectangle, rectanglesOverlap, type Rectangle } from '../shared/rectangle.ts'
import { connectorMarkerPaintRegions, geometryBounds, nodePaintBounds, paintedStrokeExtent, visitTypedPathSegments, type ConnectorMarkerPaintRegion } from './bounds.ts'
import type { ConnectorMark, SceneDoc, ScenePoint, ShapeMark } from './ir.ts'
import type { SketchPaintLeaf } from './sketch-evidence.ts'

interface Endpoint { index: number; body: ShapeMark }
interface Ink { index: number; bounds: Rectangle; node?: ShapeMark; shaft?: SketchPaintLeaf }

/** The original layout must have attached a single forward arrow on a
 * supporting line of this very body. Reject buried tips, ends in empty
 * corners and arrows whose wings cross that line. The look may roughen the
 * boundary, but cannot repair a bad attachment by painting on top of it. */
function attached(doc: SceneDoc, edge: ConnectorMark, body: ShapeMark, end: ConnectorMarkerPaintRegion): boolean {
  const marker = edge.markers.end, route = edge.route.geometry
  if (edge.role !== 'edge' || edge.identity?.role !== 'edge' || edge.identity.to !== edge.endpoints.to
    || edge.relationship.kind !== 'flowchart-edge' || edge.lineStyle === 'invisible' || edge.route.ownership !== 'layout' || edge.route.closed
    || edge.markers.start || edge.markers.mid.length || end.position !== 'end' || !end.hull || end.hull.length !== 3
    || marker?.shape !== 'arrow' || marker.geometry?.kind !== 'polygon' || marker.orient !== 'auto'
    || !marker.ref || !marker.size || marker.ref.x !== marker.size.width || marker.ref.y !== marker.size.height / 2
    || marker.viewBox || marker.overflow === 'visible' || marker.paint?.strokeLinejoin !== 'round'
    || marker.paint.opacity !== undefined || marker.paint.fillOpacity !== undefined || !opaqueFillValue(marker.paint.fill, doc.colors)
    || marker.paint.vectorEffect === 'non-scaling-stroke' || marker.geometry.points.length !== 3
    || route.kind !== 'polyline' || edge.route.contours.length !== 1 || edge.stroke.nonScaling
    || edge.stroke.opacity !== undefined || edge.stroke.mixBlendMode || !(Number(edge.stroke.width) > 0)) return false
  const [top, point, bottom] = marker.geometry.points
  if (top!.x !== 0 || top!.y !== 0 || point!.x !== marker.ref.x || point!.y !== marker.ref.y
    || bottom!.x !== 0 || bottom!.y !== marker.size.height) return false
  const tip = end.anchor, prev = route.points.at(-2), site = edge.endpoints.end?.point
  if (!prev || !site || site.x !== tip.x || site.y !== tip.y) return false
  // Keep exactly the heading and tip the SVG writes, even on a very short
  // terminal segment that could collapse when the writer normalizes it.
  const unchanged = (n: number) => Number.isFinite(n) && Number(formatSvgNumber(n)) === n
  if (![tip.x, tip.y, prev.x, prev.y].every(unchanged)) return false
  const dx = Math.sign(tip.x - prev.x), dy = Math.sign(tip.y - prev.y)
  if (Math.abs(dx) + Math.abs(dy) !== 1) return false
  const tangent = edge.route.contours[0]?.endTangent
  if (!tangent || Math.sign(tangent.x) !== dx || Math.sign(tangent.y) !== dy) return false
  let nx = -dx, ny = -dy
  const g = body.geometry
  if (g.kind === 'circle') {
    // Recompute the near intersection of the terminal line and the crisp
    // circle. Require the exact written coordinate, with no penetration band.
    if (!(g.r > 0) || ![g.cx, g.cy, g.r].every(unchanged)) return false
    const offset = dx ? tip.y - g.cy : tip.x - g.cx
    const reach = Math.sqrt(g.r * g.r - offset * offset)
    const contact = dx ? g.cx - dx * reach : g.cy - dy * reach
    if (!Number.isFinite(contact) || Number(formatSvgNumber(contact)) !== (dx ? tip.x : tip.y)) return false
    nx = (tip.x - g.cx) / g.r
    ny = (tip.y - g.cy) / g.r
  } else if (g.kind === 'rect' || g.kind === 'compound') {
    if (g.kind === 'compound' && g.children.length > 64) return false
    const box = geometryBounds(g)
    const rx = g.kind === 'rect' ? g.rx ?? g.ry ?? 0 : 0, ry = g.kind === 'rect' ? g.ry ?? g.rx ?? 0 : 0
    if (!box || (dx ? tip.x !== (dx > 0 ? box.x : box.right) || tip.y <= box.y + ry || tip.y >= box.bottom - ry
      : tip.y !== (dy > 0 ? box.y : box.bottom) || tip.x <= box.x + rx || tip.x >= box.right - rx)) return false
    if (g.kind === 'compound' && !g.children.some(line => line.kind === 'line' && (dx
      ? line.x1 === tip.x && line.x2 === tip.x && (line.y1 - tip.y) * (line.y2 - tip.y) < 0
      : line.y1 === tip.y && line.y2 === tip.y && (line.x1 - tip.x) * (line.x2 - tip.x) < 0))) return false
  } else return false
  return [end.hull[0]!, end.hull[2]!].every(p => nx * (p.x - tip.x) + ny * (p.y - tip.y) > 0)
}

/** A bent shaft's box can span the entire scene. Prove separation on its
 * actual path, each segment inside its control box plus cap/join reach.
 * For a closed freehand ribbon, also require zero winding: the chord can
 * replace its curve in that count since the entire box misses the marker. */
function shaftClear(leaf: SketchPaintLeaf, box: Rectangle, charge: () => void): boolean {
  const edge = leaf.node
  if (edge.kind !== 'connector' || edge.route.geometry.kind !== 'path') return false
  const s = edge.stroke, filled = leaf.ink === 'filled'
  const radius = filled ? 0 : paintedStrokeExtent({ stroke: s.color, strokeWidth: String(s.width), strokeLinecap: s.lineCap, strokeLinejoin: s.lineJoin, strokeMiterlimit: String(s.miterLimit) }, true)
  if (radius === undefined) return false
  const padded = inflateRectangle(box, radius)
  let first: ScenePoint | undefined, last: ScenePoint | undefined, winding = 0
  const clear = visitTypedPathSegments(edge.route.geometry.d, segment => {
    charge()
    if (rectanglesOverlap(padded, segment.bounds)) return false
    if (!filled) return true
    const points = segment.line ?? segment.cubic
    if (!points) return false
    const a = points[0], b = points.at(-1)!
    if (last && (last.x !== a.x || last.y !== a.y)) return false
    first ??= a
    last = b
    if (segment.bounds.x >= box.right) winding += Number(b.y > box.y) - Number(a.y > box.y)
    return true
  }, () => { charge(); return true })
  return clear && (!filled || !!first && !!last && first.x === last.x && first.y === last.y && winding === 0)
}

/** Destinations for top-level marker twins. The only visible order reversal
 * permitted is between the arrow and its own sketched body. An unknown
 * footprint or exhausted work bound leaves the original order intact. */
export function markerDestinations(doc: SceneDoc, leaves: ReadonlyMap<string, readonly SketchPaintLeaf[]>, twins: ReadonlyMap<number, string>): Map<number, number> | undefined {
  const stop = {}
  let left = 250_000
  const charge = (n = 1) => { if ((left -= n) < 0) throw stop }
  try {
    const bodies = new Map<string, Endpoint>()
    const ink: Ink[] = []
    const candidates: { index: number; edge: ConnectorMark; end: ConnectorMarkerPaintRegion; bounds: Rectangle }[] = []
    for (const [index, part] of doc.parts.entries()) {
      if (part.transform || part.visibility) return
      if (part.kind === 'document') {
        if (part.element === 'content') return
        continue
      }
      if (part.kind === 'group' && part.paint) return
      const children = part.kind === 'group' ? part.children : [{ node: part }]
      for (const [childIndex, { node }] of children.entries()) {
        charge()
        if (node.kind === 'group' || node.kind === 'document' || node.transform || node.visibility) return
        const key = part.kind === 'group' ? `scene.${index}.${childIndex}` : `scene.${index}`
        const sketch = leaves.get(key)
        if (part.kind === 'group' && part.role === 'node' && part.identity?.role === 'node'
          && part.owner?.role === 'node' && part.owner.id === part.identity.id
          && node.kind === 'shape' && node.role === 'node' && !node.conditionalPaint && sketch?.length
          && node.owner?.role === 'node' && node.owner.id === part.identity.id) {
          if (bodies.has(node.owner.id)) return
          bodies.set(node.owner.id, { index, body: node })
        }
        if (node.kind === 'connector' && twins.has(index) && sketch) {
          if (node.labels.some(label => label.visual?.kind === 'inline')) return
          const markers = connectorMarkerPaintRegions(node)
          if (!markers.length) return
          for (const end of markers) {
            charge()
            if (!end.bounds) return
            ink.push({ index, bounds: end.bounds })
            // Inflate only the blocker search. Rounding may reject a move,
            // never justify an otherwise unproved contact.
            if (markers.length === 1) candidates.push({ index, edge: node, end, bounds: inflateRectangle(end.bounds, 1e-6) })
          }
          // The transparent carrier and twin have no other visible ink.
          for (const shaft of sketch.slice(1, -1)) {
            charge()
            const bounds = nodePaintBounds(shaft.node)
            if (!bounds || !shaft.ink) return
            ink.push({ index, bounds, shaft })
          }
        } else {
          for (const leaf of sketch ?? [{ node }]) {
            charge()
            const bounds = nodePaintBounds(leaf.node)
            if (!bounds) return
            ink.push({ index, bounds, node: node.kind === 'shape' ? node : undefined })
          }
        }
      }
    }
    const query = createInkIndex(ink, item => item.bounds, charge, candidates.length)
    const result = new Map<number, number>()
    for (const { index, edge, end, bounds } of candidates) {
      const target = edge.endpoints.to && bodies.get(edge.endpoints.to)
      if (!target || target.index <= index || !attached(doc, edge, target.body, end)) continue
      if (query(bounds).every(item => item.index <= index || item.index > target.index
        || item.node === target.body || item.shaft && shaftClear(item.shaft, bounds, charge))) result.set(index, target.index)
    }
    return result
  } catch (error) {
    if (error !== stop) throw error
  }
}
