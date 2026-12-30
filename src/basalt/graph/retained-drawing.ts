import type { DrawingProducer } from '../../scene/drawing.ts'
import { retainedRows, retainLayout } from '../../shared/retained-layout.ts'
import type { MermaidGraph, PositionedGraph } from '../../types.ts'
import { drawRouteScene } from '../paint/scene-marks.ts'
import { drawingAppearance, keptDrawing, prepareRouteDrawing, type RouteDrawingData } from '../svg/route-graph-source.ts'
import type { CertifiedRouteRead } from './candidate-selection.ts'
import { stagedLabelCount } from '../../scene/staged-paint.ts'
import { routePositionedGraph } from './final-fields.ts'

// The rows a positioned Flowchart, State, Swimlane or Agentflow view was
// written from stay beside it, so every drawing of that view reads them as the
// default SVG does. A family that draws its own way (Use Case) does not load
// these, and with them the route paint.

/** Keep the rows of the layout's view for its drawing; the canvas is the view's own. */
export function retainRouteDrawing(data: RouteDrawingData, positioned: PositionedGraph, graph?: MermaidGraph): PositionedGraph {
  // Even an unused width can make the staged writer decline. Authored
  // paints may change visibility or width as they are resolved and written.
  // Ask the original graph, before it discards unused styles.
  const rows = { ...keptDrawing(data), staged: graph !== undefined && !graph.classDefs.size && !graph.nodeStyles.size && !graph.linkStyles.size }
  if (rows.staged) stagedLabelCount.set(positioned, -1)
  return retainLayout(positioned, ['nodes', 'edges', 'groups', 'title', 'notes'], rows)
}

/** The selected slab's positioned graph, keeping the rows it was written from. */
export function retainedRoutePositionedGraph(read: CertifiedRouteRead, graph?: MermaidGraph): PositionedGraph {
  return retainRouteDrawing({ drawing: read.state.drawing, groupRoots: read.state.groupRoots, canvas: read.canvas, ...(read.title ? { title: read.title } : {}) }, routePositionedGraph(read), graph)
}

/** Draws a view from the rows it was written from, on the view's canvas. */
export const drawRetainedRoute: DrawingProducer<PositionedGraph> = (marks, { positioned, colors, resolved }) => {
  const data = retainedRows<RouteDrawingData & { staged: boolean }>(positioned, positioned.nodes)
  return drawRouteScene(marks, prepareRouteDrawing(data, drawingAppearance(resolved, colors), positioned), data.staged ? positioned : undefined)
}
