import type { DrawingProducer } from '../../scene/drawing.ts'
import { retainedRows, retainLayout } from '../../shared/retained-layout.ts'
import type { MermaidGraph, PositionedGraph } from '../../types.ts'
import { drawRouteScene } from '../paint/scene-marks.ts'
import { drawingAppearance, keptDrawing, prepareRouteDrawing, type RouteDrawingData } from '../svg/route-graph-source.ts'
import type { CertifiedRouteRead } from './candidate-selection.ts'
import { authoredWidthsWritable } from './authored-widths.ts'
import { routePositionedGraph } from './final-fields.ts'

// The rows a positioned Flowchart, State, Swimlane or Agentflow view was
// written from stay beside it, so every drawing of that view reads them as the
// default SVG does. A family that draws its own way (Use Case) does not load
// these, and with them the route paint.

/** Width admission sees the whole source, including unused or overwritten
 * styles which the drawing rows no longer contain. Keep just the decision
 * alongside the private rows so a verifier need not parse the graph again. */
export function retainRouteDrawing(data: RouteDrawingData, positioned: PositionedGraph, graph?: MermaidGraph): PositionedGraph {
  const rows = Object.assign(keptDrawing(data), { writable: graph !== undefined && authoredWidthsWritable(graph) })
  return retainLayout(positioned, ['nodes', 'edges', 'groups', 'title', 'notes'], rows)
}

/** Only the installer that retained writable drawing rows may replay them. */
export function writableRouteDrawing(positioned: PositionedGraph): RouteDrawingData | undefined {
  const rows = retainedRows<RouteDrawingData & { writable: boolean }>(positioned, positioned.nodes)
  return rows.writable ? rows : undefined
}

/** The selected slab's positioned graph, keeping the rows it was written from. */
export function retainedRoutePositionedGraph(read: CertifiedRouteRead, graph?: MermaidGraph): PositionedGraph {
  return retainRouteDrawing({ drawing: read.state.drawing, groupRoots: read.state.groupRoots, canvas: read.canvas, ...(read.title ? { title: read.title } : {}) }, routePositionedGraph(read), graph)
}

/** Draws a view from the rows it was written from, on the view's canvas. */
export const drawRetainedRoute: DrawingProducer<PositionedGraph> = (marks, { positioned, colors, resolved }) => {
  const data = retainedRows<RouteDrawingData>(positioned, positioned.nodes)
  return drawRouteScene(marks, prepareRouteDrawing(data, drawingAppearance(resolved, colors), positioned))
}
