import { nonNegativeOriginOffset, type LabelMetricsStyle } from '../../../layout/route-geometry.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { RouteStorage } from './model.ts'

/** Stage18's scalar-origin policy over actual current slab handles. This can
 * exercise current direct inputs independently; it does not qualify the full
 * sequential stage18 pipeline until stages1–17 are joined. */
export function translateRouteOrigin(state: RouteStorage, padding: number, style?: LabelMetricsStyle, labelPaintPadding = 0): ReturnType<typeof nonNegativeOriginOffset> {
  const geometry = state.geometry
  let minX = Infinity, minY = Infinity
  const visitGroup = (at: number): void => {
    const group = state.groups[at]!
    minX = Math.min(minX, geometry.boxes.x[group.box]!)
    minY = Math.min(minY, geometry.boxes.y[group.box]!)
    for (const child of group.children) visitGroup(child)
  }
  for (const node of state.nodes) {
    minX = Math.min(minX, geometry.boxes.x[node.box]!)
    minY = Math.min(minY, geometry.boxes.y[node.box]!)
  }
  for (const group of state.groupRoots) visitGroup(group)
  for (const edge of state.edges) {
    const start = geometry.paths.pointStart[edge.path]!, count = geometry.paths.pointCount[edge.path]!
    for (let at = start; at < start + count; at++) {
      minX = Math.min(minX, geometry.points.x[at]!)
      minY = Math.min(minY, geometry.points.y[at]!)
    }
    const anchor = edge.label === undefined ? undefined : state.point(edge.label)
    const pill = style && edge.labelBlock ? labelRectangle({ label: edge.presentation.label, labelContent: edge.presentation.labelContent, labelBlock: edge.labelBlock, labelPosition: anchor }, style) : null
    if (pill) {
      minX = Math.min(minX, pill.x - labelPaintPadding)
      minY = Math.min(minY, pill.y - labelPaintPadding)
    } else if (anchor) {
      minX = Math.min(minX, anchor.x)
      minY = Math.min(minY, anchor.y)
    }
  }
  const offset = nonNegativeOriginOffset(minX, minY, padding)
  if (!offset) return undefined
  translateRouteRows(state, offset.dx, offset.dy)
  return offset
}

/** Translate current graph geometry by an already chosen offset. State notes
 * choose their own note-only origin policy; stage18 alone chooses paint margin.
 * Note frames/anchors/leaders are finalized by their owning producer afterward. */
export function translateRouteRows(state: RouteStorage, dx: number, dy: number): void {
  const geometry = state.geometry, checkpoint = state.checkpoint(), movedBoxes = new Set<number>(), movedContacts = new Set<number>()
  try {
    const moveBody = (at: number): void => {
      if (movedBoxes.has(at)) return
      movedBoxes.add(at)
      const box = state.box(at)
      // The scalar producer moves x/y, then consumers derive right/bottom
      // from those moved corners and unchanged sizes. old.right+dx can differ.
      geometry.setBox(at, { owner: geometry.boxes.owner[at]!, role: geometry.boxes.role[at]!, ...rectangleFromSize(box.x + dx, box.y + dy, box.width, box.height) })
    }
    const moveGroup = (at: number): void => {
      const group = state.groups[at]!
      moveBody(group.box)
      for (const child of group.children) moveGroup(child)
    }
    for (const node of state.nodes) moveBody(node.box)
    for (const group of state.groupRoots) moveGroup(group)
    const moveReservedBox = (at: number): void => {
      if (movedBoxes.has(at)) return
      movedBoxes.add(at)
      // Contact and reserved frames already own their six-field rectangles.
      state.translateBox(at, dx, dy)
    }
    for (const [at, port] of state.placement.ports.entries()) {
      moveReservedBox(port.box)
      const row = state.portPoints[at]!
      if (movedContacts.has(row)) continue
      movedContacts.add(row)
      state.setAnchorPoint(row, { owner: geometry.points.owner[row]!, role: 'port', x: geometry.points.x[row]! + dx, y: geometry.points.y[row]! + dy })
    }
    for (const label of state.placement.labels) moveReservedBox(label.box)
    for (const [at, edge] of state.edges.entries()) {
      const start = geometry.paths.pointStart[edge.path]!, count = geometry.paths.pointCount[edge.path]!, points: Array<{ x: number; y: number }> = []
      for (let row = start; row < start + count; row++) points.push({ x: geometry.points.x[row]! + dx, y: geometry.points.y[row]! + dy })
      // The actual owner seam reconciles current route contributions/proofs;
      // it must never renew a previously invalid construction or certificate.
      state.setRoute(at, points)
      if (edge.label !== undefined) state.setLabel(at, { x: geometry.points.x[edge.label]! + dx, y: geometry.points.y[edge.label]! + dy })
    }
    state.commit(checkpoint)
  } catch (error) {
    state.rollback(checkpoint)
    throw error
  }
}
