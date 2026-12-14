import { resolveLabelContent } from '../shared/display-text.ts'
import type { Point, PortSide, PositionedEdge, PositionedGroup, PositionedNode, RouteBlocker } from '../types.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { clipEdgeToShape, seatsInsideBox } from '../shape-clipping.ts'
import { captionBesideOffset, LABEL_INTERIOR_TOLERANCE, LABEL_PILL_PADDING, labelHaloExtension, labelHaloMeetsShaft, labelHaloRectangle, labelRectangle, pillRectangle } from '../shared/edge-label-geometry.ts'
import { CLEARANCE, EPS, type LaneContext, setRoutePoints, opposite, routesCrossOrOverlap, MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES } from './route-geometry.ts'
import { countPointPairCrossings } from '../shared/edge-crossing-pair.ts'
import { measureLabelConflicts } from './label-conflicts.ts'
import { ownsLayoutRouteInputs, routeCandidateMarkerBlocker, routeMarkerPaintRegions } from './route-marker-clearance.ts'
import { nodePaintBounds, paintedStrokeExtent } from '../scene/bounds.ts'
import { outermostInk, pointOnRoutingBoundary, shapeOutline, shapeRoutingProfile, symbolPaintBox, endFront } from '../shape-outline.ts'
import { shapeLabelCenter } from '../shape-label-room.ts'
import { segmentThroughShape } from '../shape-footprint-crossing.ts'
import { STROKE_WIDTHS, type ResolvedRenderStyle } from '../styles.ts'
import { labelPaintInputsStable, labelShafts } from './graph-paint-support.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'

/** The route crosses the self-loop's arc or runs inside the region between
 * the arc and its node's face, which the loop owns. */
export function routeMeetsSelfLoop(loop: readonly Point[], route: readonly Point[]): boolean {
  if (loop.length < 2 || route.length < 2) return false
  if (countPointPairCrossings(loop, route) > 0) return true
  const x0 = Math.min(...loop.map(point => point.x)) + EPS, x1 = Math.max(...loop.map(point => point.x)) - EPS
  const y0 = Math.min(...loop.map(point => point.y)) + EPS, y1 = Math.max(...loop.map(point => point.y)) - EPS
  return route.some((b, index) => {
    const a = route[index - 1]
    return !!a && Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1 && Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1
  })
}

export function createSelfLoopRouter(nodeMap: ReadonlyMap<string, PositionedNode>, groupMap: ReadonlyMap<string, PositionedGroup>, ctx: Pick<LaneContext, 'nodes' | 'edges' | 'style' | 'routeChannelGeometry' | 'routeIndex'>, markerBlockers?: RouteBlocker[], reserved = new Set<PositionedEdge>()): (edge: PositionedEdge) => PortSide | null {
  const style = ctx.style

  // ---- Self-loop arc routing (plan §State 6; upstream #6336/#6049) --------
  //
  // ELK emits a self-loop as a ~10px stub that hides behind its own label
  // pill. Rebuild every self-loop as the standard arc: leave the node on one
  // side at cross-center − d, run out to a real depth, return at cross-center
  // + d — orthogonal, endpoints on the outline at DISTINCT points, label ON
  // the outer segment. The side starts from ELK's stub (the space it already
  // reserved) and falls back to the side with the most clear depth; the depth
  // is clamped against sibling nodes, group borders, and foreign label pills,
  // so the arc cannot introduce an overlap. This is the typed self-loop route
  // class doing its own certified repair — not an exemption from the gates.
  // Occupancy is allocated per node AND side. A node-global rank eventually
  // pushed attachments beyond the usable side span; clipping then collapsed
  // dense loops onto identical boundary-running geometry.
  const selfLoopRank = new Map<string, number>()
  const selfLoopLabelRectangles: Rectangle[] = []
  const selfLoopLabelsBySide = new Map<string, Array<{ edge: PositionedEdge; rectIndex: number }>>()
  // The two boxes share an area: boxes that only touch, or a zero-width box, do not.
  const overlapWithPositiveArea = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) > Math.max(a.x, b.x) && Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y)
  // Cards whose loops were offered a nest, and the face each nested loop took.
  const nestPlanned = new Set<string>()
  const nestSides = new Map<PositionedEdge, PortSide>()
  const planNests = (node: PositionedNode, sideOrder: readonly PortSide[]): void => {
    const boundary = shapeRoutingProfile(node).boundary
    if (boundary.kind !== 'rect' || seatsInsideBox(boundary, node)) return
    let waiting = ctx.edges.filter(other => other.source === node.id && other.target === node.id && other.style !== 'invisible' && !reserved.has(other))
    // A free face is one no other transition of the card enters or leaves
    // by. Loops take one free face each first; a free face nests only the
    // loops the other free faces cannot take one apiece, and a card with no
    // free face nests none. The face a transition holds is the one its route
    // crosses to reach the card, not merely where it ends: a route still to
    // be repaired (one that runs into the card and turns up to its top, say)
    // ends where the repair will not leave it.
    const near = (point: Point): boolean => point.x >= node.x - 1.5 && point.x <= node.x + node.width + 1.5 && point.y >= node.y - 1.5 && point.y <= node.y + node.height + 1.5
    const entryFace = (route: readonly Point[]): PortSide | undefined => {
      const at = route.findIndex(near)
      const from = at > 0 ? route[at - 1]! : undefined
      return !from ? undefined
        : from.x < node.x - 1.5 ? 'W' : from.x > node.x + node.width + 1.5 ? 'E' : from.y < node.y - 1.5 ? 'N' : 'S'
    }
    const held = new Set<PortSide | undefined>()
    for (const other of ctx.edges) {
      if (other.source === other.target || other.style === 'invisible') continue
      if (other.target === node.id) held.add(entryFace(other.points))
      if (other.source === node.id) held.add(entryFace([...other.points].reverse()))
    }
    const free = new Set((['N', 'E', 'S', 'W'] as const).filter(side => !held.has(side)))
    const faces = (['W', 'E'] as const).slice().sort((a, b) => indexOrLast(sideOrder, a) - indexOrLast(sideOrder, b))
    for (const face of faces) {
      if (!free.has(face)) continue
      const spare = [...free].filter(side => side !== face).length
      const wanted = waiting.length - spare
      if (wanted < 2) return
      const plan = planLoopNest(node, waiting.slice(0, wanted), face, { nodes: ctx.nodes, edges: ctx.edges, groups: [...groupMap.values()], style, reserved })
      if (!plan) continue
      free.delete(face)
      for (const loop of plan) {
        setRoutePoints(ctx, loop.edge, loop.points)
        if (loop.labelPosition) {
          loop.edge.labelPosition = loop.labelPosition
          selfLoopLabelRectangles.push(labelRectangle(loop.edge, style)!)
        }
        reserved.add(loop.edge)
        nestSides.set(loop.edge, face)
      }
      // The face is full: a loop routed one by one goes elsewhere.
      selfLoopRank.set(`${node.id}:${face}`, NEST_FACE_FULL)
      waiting = waiting.filter(other => !nestSides.has(other))
    }
  }
  const repairSelfLoopArc = (edge: PositionedEdge): PortSide | null => {
    // A subgraph's own self-loop keeps ELK's route unless that route runs
    // through a card (a member, say); it is then rebuilt around the frame,
    // which stands in as a rectangle and caps nothing about its own loop.
    const group = nodeMap.has(edge.source) ? undefined : groupMap.get(edge.source)
    const frame = group && ctx.nodes.some(card => edge.points.some((point, index) => index > 0 && segmentThroughShape(edge.points[index - 1]!, point, card))) ? group : undefined
    const node: PositionedNode | undefined = nodeMap.get(edge.source) ?? (frame && { id: frame.id, label: '', shape: 'rectangle', x: frame.x, y: frame.y, width: frame.width, height: frame.height })
    if (!node) return null
    // A fixed-size symbol paints only the middle of its box, its label beside
    // it: the loop is built on the symbol's own box, on a side away from the
    // label, so both ends land on the symbol and no marker sits by the text.
    const symbol = frame ? undefined : symbolPaintBox(node)
    const box = symbol ?? node
    const labelSide = symbol ? symbolLabelSide(node, symbol) : undefined

    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    // Preferred side: where ELK parked the stub (its reserved space).
    const interior = edge.points.slice(1, -1)
    const ref = interior.length > 0 ? { x: interior.reduce((s, p) => s + p.x, 0) / interior.length, y: interior.reduce((s, p) => s + p.y, 0) / interior.length } : (edge.points[0] ?? { x: box.x, y: cy })
    const relX = (ref.x - cx) / Math.max(box.width / 2, 1)
    const relY = (ref.y - cy) / Math.max(box.height / 2, 1)
    const preferred: PortSide = Math.abs(relX) >= Math.abs(relY) ? (relX < 0 ? 'W' : 'E') : relY < 0 ? 'N' : 'S'
    const sideOrder: PortSide[] = [preferred, opposite(preferred), ...(preferred === 'W' || preferred === 'E' ? (['N', 'S'] as const) : (['W', 'E'] as const))]
      .filter(side => side !== labelSide)

    // Several loops on one card nest on one face (planLoopNest). The first
    // of them to be routed plans and seats the whole nest; the others take
    // their planned seats when their turn comes.
    if (!frame && !symbol && !nestPlanned.has(node.id)) {
      nestPlanned.add(node.id)
      planNests(node, sideOrder)
    }
    const nested = nestSides.get(edge)
    if (nested) {
      reserved.add(edge)
      return nested
    }

    // Label pill measured once — it sits just OUTSIDE the loop's outer
    // segment (a pill wider than the loop is deep would otherwise cover the
    // whole arc, recreating the hidden-stub defect for short labels). The
    // rubric's self-loop rule measures pill-RECT-to-route, so a 4px gap is
    // well inside its allowance.
    const pill = edge.label ? (edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label, edge.labelContent), style)) : null
    const pillMain = (side: PortSide): number => (pill ? (side === 'N' || side === 'S' ? pill.height : pill.width) + 2 * LABEL_PILL_PADDING : 0)

    const clearDepth = (side: PortSide, d: number): number => {
      const vertical = side === 'N' || side === 'S' // depth runs along y
      const crossCenter = vertical ? cx : cy
      const bandLo = crossCenter - d - 6
      const bandHi = crossCenter + d + 6
      const sideCoord = side === 'W' ? box.x : side === 'E' ? box.x + box.width : side === 'N' ? box.y : box.y + box.height
      const sign = side === 'W' || side === 'N' ? -1 : 1
      let max = 1000
      const consider = (lo: number, hi: number, nearEdge: number, inside: boolean): void => {
        if (hi < bandLo || lo > bandHi) return
        const dist = (nearEdge - sideCoord) * sign
        const margin = inside ? 2 : 6
        if (dist > 0) max = Math.min(max, dist - margin)
      }
      for (const other of ctx.nodes) {
        if (other.id === node.id) continue
        consider(vertical ? other.x : other.y, vertical ? other.x + other.width : other.y + other.height, vertical ? (sign < 0 ? other.y + other.height : other.y) : sign < 0 ? other.x + other.width : other.x, false)
      }
      for (const group of groupMap.values()) {
        if (group === frame) continue
        const containsNode = cx > group.x && cx < group.x + group.width && cy > group.y && cy < group.y + group.height
        if (containsNode) {
          // The loop must stay inside its own group: the border caps depth,
          // and above the node the reserved title band caps it first.
          const header = group.concurrencyRegion ? 0 : group.headerHeight ?? 0
          const inner = vertical ? (sign < 0 ? group.y + header : group.y + group.height) : sign < 0 ? group.x : group.x + group.width
          const dist = (inner - sideCoord) * sign
          if (dist > 0) max = Math.min(max, dist - 4)
        } else {
          consider(vertical ? group.x : group.y, vertical ? group.x + group.width : group.y + group.height, vertical ? (sign < 0 ? group.y + group.height : group.y) : sign < 0 ? group.x + group.width : group.x, false)
        }
      }
      for (const other of ctx.edges) {
        // Self-loop labels are allocated together with their loop geometry;
        // stale ELK positions must not collapse later loop depth.
        if (other === edge || other.source === other.target || !other.label) continue
        const r = labelRectangle(other, style)
        if (!r) continue
        consider(vertical ? r.x : r.y, vertical ? r.right : r.bottom, vertical ? (sign < 0 ? r.bottom : r.y) : sign < 0 ? r.right : r.x, false)
      }
      return max
    }

    const crossSize = (side: PortSide): number => (side === 'N' || side === 'S' ? box.width : box.height)
    const sideKey = (side: PortSide): string => `${node.id}:${side}`
    const sideRank = (side: PortSide): number => selfLoopRank.get(sideKey(side)) ?? 0
    const baseAttachment = (side: PortSide): number => loneLoopHalf(crossSize(side))
    const sideHasSlot = (side: PortSide): boolean => baseAttachment(side) + sideRank(side) * 6 <= crossSize(side) / 2 - 2
    const pickGeometry = (side: PortSide): { d: number; desired: number; clear: number } => {
      const rank = sideRank(side)
      const d = baseAttachment(side) + rank * 6
      const desired = 24 + rank * Math.max(14, pillMain(side) + 8)
      return { d, desired, clear: clearDepth(side, d) }
    }
    type LabelUpdate = { edge: PositionedEdge; position: Point; rectIndex?: number }
    const paintedLabel = (owner: PositionedEdge, position: Point) => {
      const rect = labelRectangle({ ...owner, labelPosition: position }, style)
      if (!rect) return null
      const halo = labelHaloExtension(owner, style.lineWidth ?? 1)
      return labelHaloRectangle(rect, halo)
    }
    const labelPlanFor = (side: PortSide, depth: number, points: Point[], alternate?: Point): LabelUpdate[] | null => {
      if (!edge.label || !pill) return []
      // Center the pill normally just beyond its outer segment. If a blocker
      // capped two same-side depths close together, shift the later pill only
      // far enough along that segment to clear the earlier pill while staying
      // within the route-label distance contract.
      const vertical = side === 'N' || side === 'S'
      const normalSign = side === 'W' || side === 'N' ? -1 : 1
      const tangentSign = side === 'W' || side === 'S' ? -1 : 1
      const sideCoord = side === 'W' ? box.x : side === 'E' ? box.x + box.width : side === 'N' ? box.y : box.y + box.height
      const outer = sideCoord + normalSign * (depth + pillMain(side) / 2 + 4)
      const crossPitch = (vertical ? pill.width : pill.height) + 2 * LABEL_PILL_PADDING + 2
      const rank = sideRank(side)
      let position = vertical ? { x: cx, y: outer } : { x: outer, y: cy }
      const rectAt = (p: Point) => pillRectangle(p.x, p.y, pill)
      // Once a side gains a nested route, move its earlier centered pill to
      // one tangent and start the later pill on the other. Both remain close
      // to their outer segments, while the wider nested route can pass through
      // the center lane without crossing the earlier pill.
      const labelSideKey = sideKey(side)
      const previousOnSide = selfLoopLabelsBySide.get(labelSideKey) ?? []
      const updates: Array<{ edge: PositionedEdge; position: Point; rectIndex?: number }> = []
      const proposedRectangles = selfLoopLabelRectangles.slice()
      if (rank > 0) {
        for (const previous of previousOnSide) {
          const old = previous.edge.labelPosition!
          const position = vertical ? { x: cx - tangentSign * crossPitch, y: old.y } : { x: old.x, y: cy - tangentSign * crossPitch }
          updates.push({ edge: previous.edge, position, rectIndex: previous.rectIndex })
          proposedRectangles[previous.rectIndex] = labelRectangle({ ...previous.edge, labelPosition: position }, style)!
        }
        position = vertical ? { x: cx + tangentSign * crossPitch * rank, y: outer } : { x: outer, y: cy + tangentSign * crossPitch * rank }
      }
      if (proposedRectangles.some(r => overlapWithPositiveArea(rectAt(position), r))) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const direction = attempt % 2 === 0 ? tangentSign : -tangentSign
          const offset = (1 + Math.floor(attempt / 2)) * crossPitch
          const candidate = vertical ? { x: cx + direction * offset, y: outer } : { x: outer, y: cy + direction * offset }
          if (!proposedRectangles.some(r => overlapWithPositiveArea(rectAt(candidate), r))) {
            position = candidate
            break
          }
        }
      }
      updates.push({ edge, position: alternate ?? position })
      // Prove the COMPLETE prepared pill and halo, including earlier labels a
      // nested loop would shift. No live seat or occupancy is changed here.
      const positions = new Map(updates.map(update => [update.edge, update.position]))
      const bodyStyle = style as Partial<ResolvedRenderStyle>
      for (const update of updates) {
        const rect = paintedLabel(update.edge, update.position)
        const ownRect = labelRectangle({ ...update.edge, labelPosition: update.position }, style)
        if (!rect || !ownRect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null
        const ownPoints = update.edge === edge ? points : update.edge.points
        let distance = Infinity
        for (let i = 1; i < ownPoints.length; i++) {
          const a = ownPoints[i - 1]!, b = ownPoints[i]!
          if (a.x !== b.x && a.y !== b.y) return null
          distance = Math.min(distance,
            Math.max(ownRect.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - ownRect.x - ownRect.width, 0)
            + Math.max(ownRect.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - ownRect.y - ownRect.height, 0))
        }
        // A wider later label may shift an earlier short label off its arc.
        // Every staged seat must retain the existing self-loop association.
        if (!(distance <= ownRect.height / 2 + 4)) return null
        const meets = (x: number, y: number, w: number, h: number): boolean => {
          // Reject arithmetic/writer uncertainty; never shrink foreign paint.
          const error = (Math.abs(x) + Math.abs(y) + Math.abs(w) + Math.abs(h) + Math.abs(rect.x) + Math.abs(rect.y) + rect.width + rect.height) * 1e-10 + 1e-9
          return !Number.isFinite(error) || overlapWithPositiveArea(rect, rectangleFromSize(x - error, y - error, w + 2 * error, h + 2 * error))
        }
        for (const other of ctx.nodes) {
          const outline = shapeOutline(other, { fill: other.inlineStyle?.fill ?? bodyStyle.nodeFillColor ?? 'var(--_node-fill)', stroke: other.inlineStyle?.stroke ?? bodyStyle.nodeBorderColor ?? 'var(--_node-stroke)', strokeWidth: other.inlineStyle?.['stroke-width'] ?? String(bodyStyle.nodeLineWidth ?? STROKE_WIDTHS.innerBox) }, bodyStyle.cornerRadius ?? 0)
          const bounds = nodePaintBounds({ kind: 'shape', id: other.id, role: 'node', geometry: outline.geometry, paint: outline.paint, ...(outline.childPaints ? { childPaints: outline.childPaints } : {}) })
          if (!bounds || meets(bounds.x, bounds.y, bounds.right - bounds.x, bounds.bottom - bounds.y)) return null
        }
        for (const group of groupMap.values()) {
          const height = group.concurrencyRegion ? 0 : group.headerHeight ?? group.height
          if (!Number.isFinite(height) || height < 0) return null
          const extent = paintedStrokeExtent({ stroke: group.inlineStyle?.stroke ?? 'black', strokeWidth: group.inlineStyle?.['stroke-width'] ?? String(bodyStyle.groupLineWidth ?? STROKE_WIDTHS.innerBox) }, true)
          if (extent === undefined) return null
          if (height > 0 && meets(group.x - extent, group.y - extent, group.width + 2 * extent, height + 2 * extent)) return null
        }
        for (const other of ctx.edges) {
          const staged = other === edge ? { ...other, points } : other
          const markers = routeMarkerPaintRegions(staged, style)
          if (!markers || markers.some(marker => !marker.bounds || meets(marker.bounds.x, marker.bounds.y, marker.bounds.right - marker.bounds.x, marker.bounds.bottom - marker.bounds.y))) return null
          if (other === update.edge || !other.label) continue
          const position = positions.get(other) ?? other.labelPosition
          if (!position) continue
          const peer = paintedLabel(other, position)
          if (!peer || meets(peer.x, peer.y, peer.width, peer.height)) return null
        }
      }
      return updates
    }
    // A side's raw capacity is only a proposal. Its complete marker seats
    // must also clear the live peer routes before occupancy can be committed.
    // A caption sits beyond its arc, so a frame holding the node must hold
    // arc and caption together: the arc may then run shallower, down to the
    // depth a side needs to be offered at all.
    const captionFitDepth = (side: PortSide): number => {
      if (!pill) return Infinity
      const vertical = side === 'N' || side === 'S', sign = side === 'W' || side === 'N' ? -1 : 1
      const sideCoord = side === 'W' ? box.x : side === 'E' ? box.x + box.width : side === 'N' ? box.y : box.y + box.height
      let fit = Infinity
      for (const group of groupMap.values()) {
        if (group === frame || group.concurrencyRegion || !(cx > group.x && cx < group.x + group.width && cy > group.y && cy < group.y + group.height)) continue
        const inner = vertical ? (sign < 0 ? group.y + (group.headerHeight ?? 0) : group.y + group.height) : sign < 0 ? group.x : group.x + group.width
        fit = Math.min(fit, (inner - sideCoord) * sign - pillMain(side) - 4)
      }
      return fit
    }
    // An envelope's ink, or a bar's, can lie inside its box, where a seated
    // end would put its marker over the shape's own fill or beside its label.
    // A side whose ink meets the box takes the loop square. With no such side
    // an envelope's loop is seated inside the box; a bar's loop stays on the
    // box, since the bar's label sits beside it, in reach of the seat.
    const boundary = shapeRoutingProfile(node).boundary
    const inset = seatsInsideBox(boundary, node)
    // Each end rests as near the ink as what it draws allows: a bare end on
    // its own lane's ink, an arrowhead by its falling flanks.
    const startFront = endFront(edge.hasArrowStart, edge.startMarker), finalFront = endFront(edge.hasArrowEnd, edge.endMarker)
    const candidateFor = (side: PortSide, g: { d: number; desired: number; clear: number }, seatInside = true): { points: Point[]; labels: LabelUpdate[]; depth: number } | null => {
      const fit = captionFitDepth(side)
      let depth = Math.max(Math.min(g.desired, g.clear), 8)
      if (fit < depth && fit >= Math.min(g.desired, 14)) depth = fit
      const d = g.d
      const points: Point[] = (() => {
        switch (side) {
          case 'W':
            return [
              { x: box.x, y: cy - d },
              { x: box.x - depth, y: cy - d },
              { x: box.x - depth, y: cy + d },
              { x: box.x, y: cy + d },
            ]
          case 'E':
            return [
              { x: box.x + box.width, y: cy - d },
              { x: box.x + box.width + depth, y: cy - d },
              { x: box.x + box.width + depth, y: cy + d },
              { x: box.x + box.width, y: cy + d },
            ]
          case 'N':
            return [
              { x: cx - d, y: box.y },
              { x: cx - d, y: box.y - depth },
              { x: cx + d, y: box.y - depth },
              { x: cx + d, y: box.y },
            ]
          default:
            return [
              { x: cx - d, y: box.y + box.height },
              { x: cx - d, y: box.y + box.height + depth },
              { x: cx + d, y: box.y + box.height + depth },
              { x: cx + d, y: box.y + box.height },
            ]
        }
      })()
      // Clip both endpoints onto non-rectangular outlines before measuring
      // the actual marker pose. Failed seats leave all live routes unchanged.
      const clipped = seatInside && inset && boundary.kind === 'rect' ? points : clipEdgeToShape(clipEdgeToShape(points, node, true, startFront), node, false, finalFront)
      if (!seatInside && inset && [points[0]!, points.at(-1)!].some(end => {
        const ink = pointOnRoutingBoundary(boundary, side, side === 'N' || side === 'S' ? end.x : end.y)
        return !ink || Math.hypot(ink.x - end.x, ink.y - end.y) > 0.5
      })) return null
      if ([...reserved].some(other => other !== edge && routesCrossOrOverlap(clipped, other.points))) return null
      // A sibling loop on this node not yet rebuilt still holds ELK's stub;
      // its stale marker cannot block the seat it is about to give up. When
      // it is rebuilt, its own candidate must clear this one's marker.
      const peers = ctx.edges.filter(other => other === edge || reserved.has(other) || other.source !== node.id || other.target !== node.id)
      const blocker = routeCandidateMarkerBlocker(edge, clipped, peers, style)
      if (blocker) { markerBlockers?.push(blocker); return null }
      const labels = labelPlanFor(side, depth, clipped)
      return labels ? { points: clipped, labels, depth } : null
    }
    let chosen: PortSide | null = null
    let geo: { d: number; desired: number; clear: number } | null = null
    let clipped: Point[] | null = null
    let labelUpdates: LabelUpdate[] = []
    let depth = 0
    // On a symbol, how far in from its box face the ends would land: a side
    // where the symbol reaches out (a hourglass's flat top, a bolt's widest
    // flank) takes the loop before one whose ink lies deep inside (a bolt's
    // spike, which cannot hold two ends near its tip). Half-pixel steps keep
    // an equal side in the authored order. An open side of an open symbol (a
    // brace's text side) holds its label; with no label there is nothing
    // there, and a loop seated on it would float, so it comes last.
    const seatDepth = (side: PortSide): number => {
      const vertical = side === 'N' || side === 'S', d = baseAttachment(side) + sideRank(side) * 6
      if (boundary.kind === 'envelope' && !(node.labelBlock && node.labelBlock.width > 0)) {
        const ink = boundary.ink ?? [], positive = side === 'E' || side === 'S', centre = vertical ? cy : cx
        return [-d, d].some(offset => outermostInk(ink, vertical ? 'y' : 'x', (vertical ? cx : cy) + offset, positive, centre) === null) ? 1e9 : 0
      }
      if (!symbol) return 0
      const face = side === 'W' ? box.x : side === 'E' ? box.x + box.width : side === 'N' ? box.y : box.y + box.height
      const deepest = Math.max(...[-d, d].map(offset => {
        const seat = pointOnRoutingBoundary(boundary, side, (vertical ? cx : cy) + offset)
        return seat ? Math.abs((vertical ? seat.y : seat.x) - face) : 1e9
      }))
      return Math.round(deepest * 2) / 2
    }
    const ordered = sideOrder
      .map((side, preference) => ({ side, preference, rank: sideRank(side), depth: seatDepth(side) }))
      .sort((a, b) => a.rank - b.rank || a.depth - b.depth || a.preference - b.preference)
    const allocatedOrder = ordered.map(entry => entry.side)
    // A side left last above is not a square seat either, however flush.
    const floating = new Set(ordered.filter(entry => entry.depth >= 1e9).map(entry => entry.side))
    // Capacity and marker admission establish feasibility, not readability.
    // Rank the existing side proposals by the same visible crossings and pill
    // conflicts as final certification; keep allocation order on an exact tie.
    const compare = ctx.nodes.length + groupMap.size <= MAX_PREFERENCE_NODES && ctx.edges.length <= MAX_PREFERENCE_EDGES
    const comparePaint = compare && !customTextMeasurementActive()
    const owned = comparePaint && ownsLayoutRouteInputs(ctx.edges, style)
    const compareMasks = comparePaint && (owned || labelPaintInputsStable(ctx.nodes, ctx.edges, [...groupMap.values()], style))
    const preferExisting = owned && pill !== null
    const peerShafts = labelShafts(ctx.edges, style)
    const conflictsFor = (updates: LabelUpdate[], points: Point[]): number => {
      const positions = new Map(updates.map(update => [update.edge, update.position]))
      const involved = new Set<number>()
      const edges = ctx.edges.map((other, index) => {
        const labelPosition = positions.get(other)
        if (other !== edge && !labelPosition) return other
        involved.add(index)
        return { ...other, ...(other === edge ? { points } : {}), ...(labelPosition ? { labelPosition } : {}) }
      })
      return measureLabelConflicts({ nodes: ctx.nodes, edges }, style, involved).total
    }
    type Masks = Map<PositionedEdge, Set<PositionedEdge>>
    const masks = (updates: LabelUpdate[], points: Point[], allowed?: Masks) => {
      let pairs = 0, introduced = 0
      const owners: Masks = new Map()
      if (!compareMasks) return undefined
      for (const update of updates) {
        const halo = paintedLabel(update.edge, update.position)!
        let originalHalo: ReturnType<typeof paintedLabel> | undefined
        for (const peer of ctx.edges) {
          if (peer === update.edge) continue
          const shafts = peerShafts(peer, peer === edge ? points : peer.points)
          if (!shafts) return undefined
          if (shafts.some(shaft => labelHaloMeetsShaft(halo, shaft))) {
            if (allowed && !allowed.get(update.edge)?.has(peer)) return undefined
            let peers = owners.get(update.edge)
            if (!peers) owners.set(update.edge, peers = new Set())
            peers.add(peer)
            pairs++
            // Tangent slides below already admit only a subset of the chosen
            // contacts. Compare the incoming seat only while choosing a side.
            if (preferExisting && !allowed) {
              if (originalHalo === undefined) originalHalo = update.edge.labelPosition ? paintedLabel(update.edge, update.edge.labelPosition) : null
              const originalShafts = peer === edge ? peerShafts(peer) : shafts
              if (!originalHalo || !originalShafts?.some(shaft => labelHaloMeetsShaft(originalHalo!, shaft))) introduced++
            }
          }
        }
      }
      return { pairs, introduced, owners }
    }
    let bestCrossings = Infinity, bestConflicts = Infinity, bestMasks: ReturnType<typeof masks>
    for (const [pass, seatInside] of (inset ? [false, true] : [true]).entries()) for (const side of allocatedOrder) {
      if (pass > 0 && chosen) break
      if (!sideHasSlot(side) || !seatInside && floating.has(side)) continue
      const g = pickGeometry(side)
      if (g.clear < Math.min(g.desired, 14)) continue
      const candidate = candidateFor(side, g, seatInside)
      if (!candidate) continue
      let crossings = 0, conflicts = 0, masked: ReturnType<typeof masks>
      if (compare) {
        if (edge.style !== 'invisible') for (const other of ctx.edges) {
          if (other !== edge && other.style !== 'invisible') crossings += countPointPairCrossings(candidate.points, other.points)
        }
        // A square seat is preferred only while it costs no crossing.
        if (!seatInside && crossings > 0) continue
        const previousNew = bestMasks?.introduced ?? Infinity
        if (crossings > bestCrossings && (!preferExisting || previousNew === 0)) continue
        if (preferExisting) masked = masks(candidate.labels, candidate.points)
        const currentNew = masked?.introduced ?? Infinity
        if (preferExisting && currentNew > previousNew) continue
        const introducesFewer = preferExisting && currentNew < previousNew
        if (!introducesFewer && crossings > bestCrossings) continue
        conflicts = conflictsFor(candidate.labels, candidate.points)
        if (!introducesFewer && crossings === bestCrossings && conflicts > bestConflicts) continue
        if (!preferExisting) masked = masks(candidate.labels, candidate.points)
        if (!introducesFewer && crossings === bestCrossings && conflicts === bestConflicts && (masked?.pairs ?? Infinity) >= (bestMasks?.pairs ?? Infinity)) continue
      }
      chosen = side
      geo = g
      clipped = candidate.points
      labelUpdates = candidate.labels
      depth = candidate.depth
      bestCrossings = crossings
      bestConflicts = conflicts
      bestMasks = masked
      if (!compare || (crossings === 0 && conflicts === 0 && (preferExisting ? masked?.pairs === 0 : !masked?.pairs))) break
    }
    if (!chosen || !geo || !clipped) {
      // Preserve the existing widest-side fallback, requiring the same full
      // marker admission before it can become a certified loop.
      const available = allocatedOrder.filter(sideHasSlot)
      if (available.length === 0) return null
      const side = available.reduce((best, side) => (pickGeometry(side).clear > pickGeometry(best).clear ? side : best), available[0]!)
      const g = pickGeometry(side)
      const candidate = candidateFor(side, g)
      if (!candidate) return null
      chosen = side
      geo = g
      clipped = candidate.points
      labelUpdates = candidate.labels
      depth = candidate.depth
    }
    // A loop's outer segment also owns the space beside either end. A
    // tangent slide can clear a shaft alongside the caption without changing
    // any crossings, endpoint contacts or marker poses.
    if (compare && pill && bestMasks?.pairs && labelUpdates.length) {
      const update = labelUpdates.at(-1)!
      const vertical = chosen === 'N' || chosen === 'S'
      const cross = vertical ? 'x' : 'y'
      const half = (vertical ? pill.width : pill.height) / 2 + LABEL_PILL_PADDING
      for (const distance of [geo.d, -geo.d, geo.d + half, -(geo.d + half)]) {
        const position = { ...update.position, [cross]: update.position[cross] + distance }
        const plan = labelPlanFor(chosen, depth, clipped, position)
        if (!plan) continue
        const measured = masks(plan, clipped, bestMasks.owners)
        if (!measured) continue
        const conflicts = conflictsFor(plan, clipped)
        if (conflicts > bestConflicts || conflicts === bestConflicts && measured.pairs >= bestMasks.pairs) continue
        labelUpdates = plan
        bestMasks = measured
        bestConflicts = conflicts
        if (!measured.pairs) break
      }
    }
    reserved.add(edge)
    selfLoopRank.set(sideKey(chosen), sideRank(chosen) + 1)
    setRoutePoints(ctx, edge, clipped)
    const labelSideKey = sideKey(chosen)
    const previousOnSide = selfLoopLabelsBySide.get(labelSideKey) ?? []
    for (const update of labelUpdates) {
      update.edge.labelPosition = update.position
      const rect = labelRectangle(update.edge, style)!
      if (update.rectIndex !== undefined) selfLoopLabelRectangles[update.rectIndex] = rect
      else {
        const rectIndex = selfLoopLabelRectangles.push(rect) - 1
        previousOnSide.push({ edge: update.edge, rectIndex })
      }
    }
    if (labelUpdates.length) selfLoopLabelsBySide.set(labelSideKey, previousOnSide)
    return chosen
  }
  return repairSelfLoopArc
}

/** The side of a symbol its label was placed on, if it has one. */
function symbolLabelSide(node: PositionedNode, symbol: { x: number; y: number; width: number; height: number }): PortSide | undefined {
  if (!node.labelBlock || node.labelBlock.width <= 0) return undefined
  const label = shapeLabelCenter(node, node.labelBlock)
  if (label.x > symbol.x + symbol.width / 2 + EPS) return 'E'
  if (label.y > symbol.y + symbol.height / 2 + EPS) return 'S'
  return undefined
}

// ---- Nested self-loops ------------------------------------------------------
//
// Several loops on one card nest on one face, each enclosing the one before,
// so none crosses another and the card keeps its other faces for its
// transitions. A caption rides a horizontal run, so a nest takes a west or
// east face. Each caption sits beside its own loop's top run (below the
// bottom run when the nest stacks downward), on the outside of that loop and
// inside the next: every caption is held between its own line and the next
// loop's line, nearer its own. The captions therefore stack one per row, in
// authored order from top to bottom. A loop whose run must climb past the
// captions inside it leaves the face on a short stub and turns along the face
// to that run; outer loops turn nearer the face, so the stubs do not cross.
//
// A nest forms only where a face would otherwise take a second loop: loops
// take one free face each (a face no other transition ends on) while there
// are enough, which keeps each caption beside its own lone loop. A face
// nests the loops the other free faces cannot take one apiece, up to as many
// as its seats allow: ends one arrowhead (6px) apart, the innermost loop's
// own ends 8px apart, as the occupancy audit asks, and no end within 2px of
// a corner. Loops beyond that form a nest on the other face, or are routed
// one by one.

/** Seat pitch along the face, far-run pitch outward and stub pitch: an
 * arrowhead's width, as the one-by-one allocation steps. */
const NEST_PITCH = 6
/** Half the innermost loop's end spacing: its ends 8px apart, the least the
 * occupancy audit admits, with room for float noise. */
const NEST_INNER_HALF = 4.05
/** The outermost turning loop's stub from the face: an arrowhead's length
 * and the route clearance, so a start marker fits on it. */
const NEST_STUB = 12
/** A caption's pill to a line it does not belong to. */
const NEST_CAPTION_CLEAR = 12
/** The innermost loop's least depth, as a lone loop's. */
const NEST_MIN_DEPTH = 24
/** The rank a full nest face takes, so no loop is added to it one by one. */
const NEST_FACE_FULL = 1e6

/** Half the spacing of a lone loop's ends on a face `cross` long. */
const loneLoopHalf = (cross: number): number => Math.min(Math.max(cross / 4, 6), 10, Math.max(cross / 2 - 2, 3))

const indexOrLast = (order: readonly PortSide[], side: PortSide): number => {
  const index = order.indexOf(side)
  return index < 0 ? order.length : index
}

interface NestContext {
  nodes: readonly PositionedNode[]
  edges: readonly PositionedEdge[]
  groups: readonly PositionedGroup[]
  style: LaneContext['style']
  reserved: ReadonlySet<PositionedEdge>
}
interface NestedLoop { edge: PositionedEdge; points: Point[]; labelPosition?: Point }

/**
 * Plan the nest of `loops` (authored order) on `face` of `node`: as many of
 * the loops as the face seats, stacked upward, else downward. Returns the
 * planned routes and caption centres, or null when neither stacking clears
 * every other node, frame, route, marker and caption.
 */
export function planLoopNest(node: PositionedNode, loops: readonly PositionedEdge[], face: 'W' | 'E', nest: NestContext): NestedLoop[] | null {
  const limit = node.height / 2 - 2
  const count = Math.min(loops.length, Math.floor((limit - NEST_INNER_HALF) / NEST_PITCH + 1e-9) + 1)
  if (count < 2) return null
  const members = loops.slice(0, count)
  // The innermost loop's ends sit as far apart as a lone loop's while the
  // face has room for the rest outside them.
  const innerHalf = Math.max(NEST_INNER_HALF, Math.min(loneLoopHalf(node.height), limit - (count - 1) * NEST_PITCH))
  for (const up of [true, false]) {
    const plan = nestGeometry(node, members, face, up, innerHalf, nest.style)
    if (plan && nestClear(node, plan, nest)) return plan
  }
  return null
}

function nestGeometry(node: PositionedNode, members: readonly PositionedEdge[], face: 'W' | 'E', up: boolean, innerHalf: number, style: LaneContext['style']): NestedLoop[] | null {
  const count = members.length
  const faceX = face === 'W' ? node.x : node.x + node.width
  const cy = node.y + node.height / 2
  // Local frame: u runs out from the face, v along it toward the stack.
  const at = (u: number, v: number): Point => ({ x: faceX + (face === 'W' ? -u : u), y: cy + (up ? -v : v) })
  // Rows read top to bottom in authored order: stacked upward the first
  // loop is the outermost, stacked downward the innermost.
  const ordered = members.map((_, k) => members[up ? count - 1 - k : k]!)
  const lineWidth = style.lineWidth ?? 1
  const pills = ordered.map(edge => {
    if (!edge.label) return null
    const block = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label, edge.labelContent), style)
    return { width: block.width + 2 * LABEL_PILL_PADDING, height: block.height + 2 * LABEL_PILL_PADDING }
  })
  // Pill edge to its own line's centre: the halo, half the stroke and the
  // beside gap (captionBesideOffset), so the halo leaves the line whole.
  const beside = ordered.map(edge => captionBesideOffset(edge, lineWidth, 0))
  const seat = (k: number): number => innerHalf + k * NEST_PITCH
  const stub = (k: number): number => NEST_STUB + (count - 1 - k) * NEST_PITCH
  const top: number[] = [], far: number[] = [], inner: number[] = []
  for (let k = 0; k < count; k++) {
    const below = k > 0 ? pills[k - 1] : null
    top.push(k === 0 ? seat(0) : Math.max(seat(k), top[k - 1]! + (below ? beside[k - 1]! + below.height + beside[k - 1]! + NEST_CAPTION_CLEAR : NEST_PITCH)))
    // The caption's face-side edge clears the next loop's stub.
    inner.push((k < count - 1 ? stub(k + 1) : NEST_STUB) + NEST_CAPTION_CLEAR)
    far.push(Math.max(k === 0 ? NEST_MIN_DEPTH : far[k - 1]! + NEST_PITCH, inner[k]! + (pills[k]?.width ?? 0) + NEST_CAPTION_CLEAR, k > 0 ? stub(k) + NEST_PITCH : 0))
  }
  return ordered.map((edge, k) => {
    const turns = top[k]! - seat(k) > EPS
    const route = turns
      ? [at(0, seat(k)), at(stub(k), seat(k)), at(stub(k), top[k]!), at(far[k]!, top[k]!), at(far[k]!, -seat(k)), at(0, -seat(k))]
      : [at(0, seat(k)), at(far[k]!, seat(k)), at(far[k]!, -seat(k)), at(0, -seat(k))]
    const startFront = endFront(edge.hasArrowStart, edge.startMarker), finalFront = endFront(edge.hasArrowEnd, edge.endMarker)
    const points = clipEdgeToShape(clipEdgeToShape(route, node, true, startFront), node, false, finalFront)
    const pill = pills[k]
    return { edge, points, ...(pill ? { labelPosition: at(inner[k]! + pill.width / 2, top[k]! + beside[k]! + pill.height / 2) } : {}) }
  })
}

/** Whether a planned nest keeps clear of everything else drawn: its routes
 * of other nodes, frames, routes and captions, its markers of other markers,
 * and its captions of nodes, frames, markers, captions and every line but
 * their own. */
function nestClear(node: PositionedNode, plan: readonly NestedLoop[], nest: NestContext): boolean {
  const { style } = nest
  const planned = new Map(plan.map(loop => [loop.edge, loop]))
  // Loops on this card not in the nest and not yet rebuilt hold ELK stubs
  // they are about to give up; they block nothing.
  const stale = (other: PositionedEdge): boolean => other.source === node.id && other.target === node.id && !planned.has(other) && !nest.reserved.has(other)
  const stagedOf = new Map<PositionedEdge, PositionedEdge>()
  const staged = nest.edges.filter(other => !stale(other)).map(other => {
    const loop = planned.get(other)
    const copy = loop ? { ...other, points: loop.points, ...(loop.labelPosition ? { labelPosition: loop.labelPosition } : {}) } : other
    stagedOf.set(other, copy)
    return copy
  })
  const lineWidth = style.lineWidth ?? 1
  const segments = (points: readonly Point[]): Rectangle[] => points.slice(1).map((b, i) => {
    const a = points[i]!
    return rectangleFromSize(Math.min(a.x, b.x) - lineWidth / 2, Math.min(a.y, b.y) - lineWidth / 2, Math.abs(a.x - b.x) + lineWidth, Math.abs(a.y - b.y) + lineWidth)
  })
  const meets = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) > Math.max(a.x, b.x) && Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y)
  const grow = (r: Rectangle, by: number): Rectangle => rectangleFromSize(r.x - by, r.y - by, r.width + 2 * by, r.height + 2 * by)
  const halo = (edge: PositionedEdge): Rectangle | null => {
    const pill = labelRectangle(edge, style)
    return pill && labelHaloRectangle(pill, labelHaloExtension(edge, lineWidth))
  }
  const cx = node.x + node.width / 2, cy = node.y + node.height / 2
  const holds = (group: PositionedGroup): boolean => cx > group.x && cx < group.x + group.width && cy > group.y && cy < group.y + group.height
  const insideFrame = (r: Rectangle, group: PositionedGroup): boolean => {
    const header = group.concurrencyRegion ? 0 : group.headerHeight ?? 0
    return r.x >= group.x + 4 && r.right <= group.x + group.width - 4 && r.y >= group.y + header + 4 && r.bottom <= group.y + group.height - 4
  }
  const clearOfGroups = (r: Rectangle): boolean => nest.groups.every(group => holds(group) ? insideFrame(r, group) : !meets(r, grow(rectangleFromSize(group.x, group.y, group.width, group.height), 4)))
  const bodyStyle = style as Partial<ResolvedRenderStyle>
  const nodeInk = nest.nodes.map(other => {
    const outline = shapeOutline(other, { fill: other.inlineStyle?.fill ?? bodyStyle.nodeFillColor ?? 'var(--_node-fill)', stroke: other.inlineStyle?.stroke ?? bodyStyle.nodeBorderColor ?? 'var(--_node-stroke)', strokeWidth: other.inlineStyle?.['stroke-width'] ?? String(bodyStyle.nodeLineWidth ?? STROKE_WIDTHS.innerBox) }, bodyStyle.cornerRadius ?? 0)
    const bounds = nodePaintBounds({ kind: 'shape', id: other.id, role: 'node', geometry: outline.geometry, paint: outline.paint, ...(outline.childPaints ? { childPaints: outline.childPaints } : {}) })
    return { node: other, bounds: bounds && rectangleFromSize(bounds.x, bounds.y, bounds.right - bounds.x, bounds.bottom - bounds.y) }
  })
  if (nodeInk.some(entry => !entry.bounds)) return false
  const markers = new Map<PositionedEdge, Rectangle[]>()
  for (const other of staged) {
    const regions = routeMarkerPaintRegions(other, style)
    if (!regions || regions.some(region => !region.bounds)) return false
    markers.set(other, regions.map(region => rectangleFromSize(region.bounds!.x, region.bounds!.y, region.bounds!.right - region.bounds!.x, region.bounds!.bottom - region.bounds!.y)))
  }
  for (const loop of plan) {
    const own = stagedOf.get(loop.edge)!
    const runs = segments(loop.points)
    // Routes: of other nodes (by the route clearance), frames, routes and captions.
    if (nest.nodes.some(other => other.id !== node.id && runs.some(run => meets(run, grow(rectangleFromSize(other.x, other.y, other.width, other.height), CLEARANCE))))) return false
    if (!runs.every(clearOfGroups)) return false
    for (const other of staged) {
      if (other === own || other.style === 'invisible') continue
      if (countPointPairCrossings(loop.points, other.points) > 0 || routesCrossOrOverlap(loop.points, other.points)) return false
      const caption = halo(other)
      if (caption && runs.some(run => meets(run, caption))) return false
    }
    // Markers, as the one-by-one allocation admits them.
    const peers = staged.map(other => other === own ? loop.edge : other)
    if (routeCandidateMarkerBlocker(loop.edge, loop.points, peers, style)) return false
    // Caption: of nodes (its own card too), frames, markers, captions and lines.
    const caption = halo(own)
    if (!caption) continue
    if (nodeInk.some(entry => meets(caption, entry.bounds!)) || !clearOfGroups(caption)) return false
    const pill = labelRectangle(own, style)!
    if (runs.some(run => meets(run, grow(pill, -LABEL_INTERIOR_TOLERANCE)))) return false
    for (const other of staged) {
      if (markers.get(other)!.some(marker => meets(caption, marker))) return false
      if (other === own || other.style === 'invisible') continue
      const peer = halo(other)
      if (peer && meets(caption, peer)) return false
      if (segments(other.points).some(run => meets(run, caption))) return false
    }
  }
  return true
}
