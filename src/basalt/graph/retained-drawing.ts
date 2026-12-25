import type { DrawingProducer } from '../../scene/drawing.ts'
import { lowerGraphDrawing } from '../../renderer.ts'
import { wasHandedOut } from '../../shared/handed-out.ts'
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'
import type { PositionedGraph } from '../../types.ts'
import { drawRouteScene } from '../paint/scene-marks.ts'
import { drawingAppearance, prepareRouteDrawing, type RouteDrawingData } from '../svg/route-graph-source.ts'

// The rows a positioned Swimlane or Agentflow view was written from stay
// beside it, so every drawing of that view reads them as the default SVG does.

interface Kept { readonly data: RouteDrawingData; readonly view: () => PositionedGraph }
const kept = new WeakMap<object, Kept>()

/** `view` writes the positioned view of `data`; the one returned here is the
 * layout's, and its rows stay retained for the drawing. */
export function retainRouteDrawing(data: RouteDrawingData, view: () => PositionedGraph): PositionedGraph {
  const positioned = view()
  kept.set(positioned.nodes, { data, view })
  return positioned
}

/** Whether two values hold the same data. Prepared text is frozen before it
 * reaches a host, so a shared block is unedited. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || isImmutablePixelTextPart(b)) return false
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, at) => same(item, b[at]))
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}
/** The parts of a view its drawing reads; the canvas is the view's own. */
const DRAWN = ['nodes', 'edges', 'groups', 'title', 'notes'] as const
const isEdited = (view: PositionedGraph, written: PositionedGraph): boolean => DRAWN.some(key => !same(view[key], written[key]))

/** Draws a view from the rows it was written from, on the view's canvas. A
 * view a host replaced or edited no longer shows those rows, and the positioned
 * graph painter draws what it holds. Only a host edits a view, so one that
 * never left our code is not compared. */
export const drawRetainedRoute: DrawingProducer<PositionedGraph> = (marks, ctx) => {
  const { positioned, colors, resolved } = ctx, record = kept.get(positioned.nodes)
  if (!record || wasHandedOut(positioned.nodes) && isEdited(positioned, record.view())) return lowerGraphDrawing(marks, ctx)
  return drawRouteScene(marks, prepareRouteDrawing(record.data, drawingAppearance(resolved, colors)), positioned)
}
