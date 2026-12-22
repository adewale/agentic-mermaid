// Route-to-border clearance over final geometry, shared by the layout
// rubric, quality measurement and the routers that must not create a
// finding while they repair a route.

import type { Point, PositionedEdge, PositionedGraph, PositionedGroup } from './types.ts'
import { routeBounds } from './shape-footprint-crossing.ts'

/** An edge's visible-ink inputs. */
export type InkEdge = Pick<PositionedEdge, 'source' | 'target' | 'style'> & { points: readonly Point[] }

/** Distance a route keeps from every border it does not attach to, the
 * length an end's shaft runs straight out of its face, and the distance an
 * end keeps from a corner: the graph router's lane clearance. */
export const ROUTE_BORDER_CLEARANCE = 4
/** A run beside a border shorter than this is a corner graze, not a run. */
const BORDER_RUN = 6
/** Slack under the clearance for rounding in published coordinates. */
const CLEARANCE_SLACK = 0.02
/** An end this close to a box side line lies on that side. */
const ON_SIDE = 1

/** A node or group box, by the id edges use for their ends. */
export interface ClearanceBox { readonly id: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly group?: boolean }

export interface RouteClearanceFinding {
  /** `borderRun`: a run within the clearance of a border the route does not
   * attach to (outside a node; on either side of a group frame).
   * `terminalShaft`: an end whose straight shaft out of its face is shorter
   * than the clearance or runs along that face, so its marker lies along the
   * border or across the next bend. `cornerEnd`: an end within the
   * clearance of a box corner, where its face cannot be read. */
  readonly kind: 'borderRun' | 'terminalShaft' | 'cornerEnd'
  readonly edge: number
  readonly box: string
  readonly detail: string
}

/**
 * Route-to-border clearance over final geometry. A route drawn on or beside
 * a box it does not attach to reads as attached to it (E→F along node I's top
 * reads as E→I), and an arrival lying along its target's border or into its
 * corner hides which face it enters. Boxes are measured by their bounds.
 */
export function routeClearanceFindings(edges: readonly InkEdge[], boxes: readonly ClearanceBox[]): RouteClearanceFinding[] {
  return routeClearanceGeometryFindings(edges, { boxes, id: box => box.id, group: box => box.group,
    x: box => box.x, y: box => box.y, width: box => box.width, height: box => box.height,
  })
}

/** Ordered obstacle handles only. Numeric consumers read live columns per
 * obstacle; the legacy box-projection API retains its snapshot contract. */
export interface ClearanceBoxRead<Box> {
  readonly boxes: readonly Box[]
  id(box: Box): string
  group(box: Box): boolean | undefined
  x(box: Box): number
  y(box: Box): number
  width(box: Box): number
  height(box: Box): number
}

export function routeClearanceGeometryFindings<Box>(edges: readonly InkEdge[], read: ClearanceBoxRead<Box>): RouteClearanceFinding[] {
  const findings: RouteClearanceFinding[] = []
  const limit = ROUTE_BORDER_CLEARANCE - CLEARANCE_SLACK
  const byId = new Map<string, Box>()
  for (const box of read.boxes) if (!byId.has(read.id(box)) || !read.group(box)) byId.set(read.id(box), box)
  edges.forEach((edge, index) => {
    if (edge.style === 'invisible' || edge.points.length < 2) return
    const name = `${edge.source}->${edge.target}`
    const bounds = routeBounds(edge.points)
    for (const box of read.boxes) {
      if (read.id(box) === edge.source || read.id(box) === edge.target) continue
      if (bounds.right < read.x(box) - limit || bounds.x > read.x(box) + read.width(box) + limit || bounds.bottom < read.y(box) - limit || bounds.y > read.y(box) + read.height(box) + limit) continue
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!, b = edge.points[i]!
        const horizontal = Math.abs(a.y - b.y) <= 0.01, vertical = Math.abs(a.x - b.x) <= 0.01
        if (horizontal === vertical) continue
        const at = horizontal ? a.y : a.x, lo = horizontal ? read.y(box) : read.x(box), hi = lo + (horizontal ? read.height(box) : read.width(box))
        const from = horizontal ? read.x(box) : read.y(box), to = from + (horizontal ? read.width(box) : read.height(box))
        const run = Math.min(Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y), to) - Math.max(Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y), from)
        if (run <= BORDER_RUN) continue
        // Inside a node is a route through it (edgeThroughNode owns that);
        // inside a group a run along its frame still reads as the frame.
        const gap = at <= lo ? lo - at : at >= hi ? at - hi : read.group(box) ? Math.min(at - lo, hi - at) : Infinity
        if (gap >= limit) continue
        findings.push({ kind: 'borderRun', edge: index, box: read.id(box), detail: `${name} runs ${gap.toFixed(1)}px from ${read.id(box)}'s border for ${run.toFixed(0)}px` })
        break
      }
    }
    // Ends of orthogonal routes only: a diagonal or curved family route has
    // no axis shaft, and a self-loop's arc is drawn beside its own corner.
    if (edge.source === edge.target) return
    for (const [id, points] of [[edge.source, edge.points], [edge.target, [...edge.points].reverse()]] as const) {
      const box = byId.get(id)
      if (box === undefined) continue
      const end = points[0]!
      let k = 1
      while (k < points.length && Math.hypot(points[k]!.x - end.x, points[k]!.y - end.y) <= 0.01) k++
      if (k === points.length) continue
      const first = points[k]!, length = Math.hypot(first.x - end.x, first.y - end.y)
      if (Math.abs(first.x - end.x) > 0.01 && Math.abs(first.y - end.y) > 0.01) continue
      const sides = [
        { gap: Math.abs(end.x - read.x(box)), normal: { x: -1, y: 0 }, along: end.y, from: read.y(box), to: read.y(box) + read.height(box) },
        { gap: Math.abs(end.x - read.x(box) - read.width(box)), normal: { x: 1, y: 0 }, along: end.y, from: read.y(box), to: read.y(box) + read.height(box) },
        { gap: Math.abs(end.y - read.y(box)), normal: { x: 0, y: -1 }, along: end.x, from: read.x(box), to: read.x(box) + read.width(box) },
        { gap: Math.abs(end.y - read.y(box) - read.height(box)), normal: { x: 0, y: 1 }, along: end.x, from: read.x(box), to: read.x(box) + read.width(box) },
      ].filter(side => side.gap <= ON_SIDE && side.along >= side.from - ON_SIDE && side.along <= side.to + ON_SIDE)
      // An end off its box's bounds (a curved outline, a lifeline) has no face to measure.
      const face = sides[0]
      if (!face) continue
      const verb = id === edge.source ? 'leaves' : 'enters'
      const fromCorner = Math.min(face.along - face.from, face.to - face.along)
      if (fromCorner < limit) {
        findings.push({ kind: 'cornerEnd', edge: index, box: id, detail: `${name} ${verb} ${id} ${fromCorner.toFixed(1)}px from its corner` })
        continue
      }
      const direction = { x: (first.x - end.x) / length, y: (first.y - end.y) / length }
      let shaft = length
      for (let j = k + 1; j < points.length; j++) {
        const p = points[j - 1]!, q = points[j]!, span = Math.hypot(q.x - p.x, q.y - p.y)
        if (span <= 0.01) continue
        if (Math.abs((q.x - p.x) / span - direction.x) > 1e-6 || Math.abs((q.y - p.y) / span - direction.y) > 1e-6) break
        shaft += span
      }
      // A shaft into the box (a lollipop's stem) is the outline checks' case.
      const outward = direction.x * face.normal.x + direction.y * face.normal.y
      if (outward < -1e-6) continue
      const tangent = outward < 1 - 1e-6
      if (tangent || shaft < limit) {
        findings.push({ kind: 'terminalShaft', edge: index, box: id, detail: `${name} ${verb} ${id} ${tangent ? 'along its face' : `with a ${shaft.toFixed(1)}px shaft`}` })
      }
    }
  })
  return findings
}


/** Every node and (nested) group of a positioned graph as a clearance box. */
export function clearanceBoxes(positioned: Pick<PositionedGraph, 'nodes' | 'groups'>): ClearanceBox[] {
  const boxes: ClearanceBox[] = positioned.nodes.map(node => ({ id: node.id, x: node.x, y: node.y, width: node.width, height: node.height }))
  const visit = (groups: readonly PositionedGroup[]): void => {
    for (const group of groups) { boxes.push({ id: group.id, x: group.x, y: group.y, width: group.width, height: group.height, group: true }); visit(group.children) }
  }
  visit(positioned.groups)
  return boxes
}
