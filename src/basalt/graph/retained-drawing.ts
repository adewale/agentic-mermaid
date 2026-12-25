import type { DrawingProducer } from '../../scene/drawing.ts'
import { retainedRows, retainLayout } from '../../shared/retained-layout.ts'
import type { PositionedGraph } from '../../types.ts'
import { drawRouteScene } from '../paint/scene-marks.ts'
import { drawingAppearance, keptDrawing, prepareRouteDrawing, type RouteDrawingData } from '../svg/route-graph-source.ts'

// The rows a positioned Swimlane or Agentflow view was written from stay
// beside it, so every drawing of that view reads them as the default SVG does.

/** Keep the rows of the layout's view for its drawing; the canvas is the view's own. */
export function retainRouteDrawing(data: RouteDrawingData, positioned: PositionedGraph): PositionedGraph {
  return retainLayout(positioned, ['nodes', 'edges', 'groups', 'title', 'notes'], keptDrawing(data))
}

/** Draws a view from the rows it was written from, on the view's canvas. */
export const drawRetainedRoute: DrawingProducer<PositionedGraph> = (marks, { positioned, colors, resolved }) => {
  const data = retainedRows<RouteDrawingData>(positioned, positioned.nodes)
  return drawRouteScene(marks, prepareRouteDrawing(data, drawingAppearance(resolved, colors), positioned))
}
