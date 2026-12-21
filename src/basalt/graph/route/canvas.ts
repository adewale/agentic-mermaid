import { graphCanvasBounds } from '../../../layout/graph-canvas.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import { readRouteLayoutInputs, type RouteStorage } from './model.ts'

/** Append once after final route/note placement. The root owner's original
 * region is the immutable placement seed; its sole additional region is this
 * final canvas. Later edits require rolling back this phase before retrying,
 * not treating the frame as an edit cache. No title or paint repair is applied.
 * Full sequential finalization still requires the joined stages1–19. */
export function appendFinalRouteCanvas(state: RouteStorage): number {
  readRouteLayoutInputs(state)
  const { placement, geometry } = state, root = placement.nodes[placement.root]
  if (!root || placement.identities.entries[root.owner]?.role !== 'chrome') throw new TypeError('Final graph canvas requires its actual root owner')
  for (let at = 0; at < geometry.boxes.owner.length; at++) {
    if (at !== root.box && geometry.boxes.owner[at] === root.owner && geometry.boxes.role[at] === 'region') throw new Error('Final graph canvas frame already exists')
  }
  const original = placement.geometry.boxes
  const bounds = graphCanvasBounds({ width: original.width[root.box]! / 128, height: original.height[root.box]! / 128 }, state.setup.layoutPadding, {
    visitNodes(visit) {
      for (const node of state.nodes) visit(geometry.boxes.x[node.box]!, geometry.boxes.y[node.box]!, geometry.boxes.width[node.box]!, geometry.boxes.height[node.box]!)
    },
    visitGroups(visit) {
      const group = (at: number): void => {
        const row = state.groups[at]!
        // Scalar group bounds derive edges from the current corner and size;
        // the six-field slab's authoritative right/bottom are not substituted.
        visit(geometry.boxes.x[row.box]! + geometry.boxes.width[row.box]!, geometry.boxes.y[row.box]! + geometry.boxes.height[row.box]!)
        for (const child of row.children) group(child)
      }
      for (const at of state.groupRoots) group(at)
    },
    edgeCount: state.edges.length,
    edgePointCount: at => geometry.paths.pointCount[state.edges[at]!.path]!,
    edgePoint: (at, index) => state.point(geometry.paths.pointStart[state.edges[at]!.path]! + index),
    edgePill(at) {
      const edge = state.edges[at]!
      return edge.labelBlock ? labelRectangle({ label: edge.presentation.label, labelContent: edge.presentation.labelContent, labelBlock: edge.labelBlock, labelPosition: edge.label === undefined ? undefined : state.point(edge.label) }, state.setup.style) : null
    },
    edgeAnchor(at) {
      const anchor = state.edges[at]!.label
      if (anchor === undefined) throw new Error('Prepared label pill has no current anchor')
      return state.point(anchor)
    },
    visitNotes(visit) {
      for (const note of state.notes) visit(geometry.boxes.x[note.box]!, geometry.boxes.y[note.box]!, geometry.boxes.width[note.box]!, geometry.boxes.height[note.box]!)
    },
  })
  // Reauthenticate after callbacks before publishing a frame in the same slab.
  readRouteLayoutInputs(state)
  return geometry.appendBox({ owner: root.owner, role: 'region', ...rectangleFromSize(0, 0, bounds.width, bounds.height) })
}
