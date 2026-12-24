// Drawing a finished layout: the title phase, then the one writer.
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import type { RouteStorage } from '../graph/route/model.ts'
import { applyRouteTitle, type RouteTitle, type RouteTitleProjection } from '../graph/route/title.ts'
import { writeGraphDocument, type WrittenGraphDocument } from './graph-document.ts'
import { prepareFinalRouteRectangleDrawing, prepareProjectedRouteRectangleDrawing, prepareRouteRectangleDrawing, type FinalRouteDrawingData, type RouteRectangleDrawing } from './route-graph-source.ts'

function writeDrawing(drawing: RouteRectangleDrawing, request: ResolvedRenderRequest): WrittenGraphDocument {
  return writeGraphDocument(drawing, { idPrefix: request.renderOptions.idPrefix, compact: request.renderOptions.compact, pageBackdrop: request.appearance.styled && request.appearance.style !== undefined, title: request.source.accessibility.title, description: request.source.accessibility.descr })
}
/** The title phase of a finished layout, undone if its consumer fails, with
 * the writing deferred until the consumer needs bytes. */
export function withRouteGraphSvgTitleCheck<T>(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, use: (title: RouteTitle | undefined, write: () => WrittenGraphDocument) => T): T {
  const prepared = prepareRouteRectangleDrawing(state, canvas, request), checkpoint = state.checkpoint()
  try {
    const title = applyRouteTitle(state, canvas, request)
    const result = use(title, () => writeDrawing({ ...prepared, ...(title ? { title } : {}) }, request))
    state.commit(checkpoint)
    return result
  } catch (error) {
    state.rollback(checkpoint)
    throw error
  }
}
/** The winning viewport trial, whose title phase is already done. */
export function writeProjectedRouteGraphSvg(operation: RouteTitleProjection, request: ResolvedRenderRequest): WrittenGraphDocument {
  return writeDrawing(prepareProjectedRouteRectangleDrawing(operation, request), request)
}
/** A final-only layout, whose title phase is already done. */
export function writeFinalRouteGraphSvg(input: FinalRouteDrawingData, request: ResolvedRenderRequest): { output: WrittenGraphDocument } {
  return { output: writeDrawing(prepareFinalRouteRectangleDrawing(input, request), request) }
}
