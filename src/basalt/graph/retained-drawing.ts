import type { DrawingProducer } from '../../scene/drawing.ts'
import { retainedRows, retainLayout } from '../../shared/retained-layout.ts'
import type { MermaidGraph, PositionedGraph } from '../../types.ts'
import { drawRouteScene } from '../paint/scene-marks.ts'
import { drawingAppearance, keptDrawing, prepareRouteDrawing, type RouteDrawingData } from '../svg/route-graph-source.ts'
import type { CertifiedRouteRead } from './candidate-selection.ts'
import { stagedSources, stagedRequests } from '../../scene/staged-paint.ts'
import { routePositionedGraph } from './final-fields.ts'

// The rows a positioned Flowchart, State, Swimlane or Agentflow view was
// written from stay beside it, so every drawing of that view reads them as the
// default SVG does. A family that draws its own way (Use Case) does not load
// these, and with them the route paint.

/** Reject paints that might change visibility or geometry on the way
 * from the source to the written SVG. Opaque hex colours need no CSS
 * resolution. Widths and dash lengths in this subset are exact integers
 * in both readers and have the same spelling after numeric formatting.
 * Even an unused declaration matters to the staged writer's admission. */
function sharedGraphPaint(graph: MermaidGraph): boolean {
  for (const declarations of [graph.classDefs, graph.nodeStyles, graph.linkStyles]) for (const style of declarations.values()) {
    for (const [key, value] of Object.entries(style)) {
      if (key === 'fill' || key === 'stroke' || key === 'color') {
        if (!/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value)) return false
      } else if (key === 'stroke-width') {
        if (!/^\d{1,3}(?:px)?$/.test(value)) return false
      } else if (key === 'stroke-dasharray') {
        if (!/^\d{1,3}(?: +\d{1,3})*$/.test(value)) return false
      } else return false
    }
  }
  return true
}

/** Keep the rows of the layout's view for its drawing; the canvas is the view's own. */
export function retainRouteDrawing(data: RouteDrawingData, positioned: PositionedGraph, graph?: MermaidGraph): PositionedGraph {
  if (graph && sharedGraphPaint(graph)) stagedSources.add(positioned)
  return retainLayout(positioned, ['nodes', 'edges', 'groups', 'title', 'notes'], keptDrawing(data))
}

/** The selected slab's positioned graph, keeping the rows it was written from. */
export function retainedRoutePositionedGraph(read: CertifiedRouteRead, graph?: MermaidGraph): PositionedGraph {
  return retainRouteDrawing({ drawing: read.state.drawing, groupRoots: read.state.groupRoots, canvas: read.canvas, ...(read.title ? { title: read.title } : {}) }, routePositionedGraph(read), graph)
}

/** Draws a view from the rows it was written from, on the view's canvas. */
export const drawRetainedRoute: DrawingProducer<PositionedGraph> = (marks, { positioned, colors, resolved }) => {
  const data = retainedRows<RouteDrawingData>(positioned, positioned.nodes)
  return drawRouteScene(marks, prepareRouteDrawing(data, drawingAppearance(resolved, colors), positioned), stagedRequests.delete(positioned) ? positioned : undefined)
}
