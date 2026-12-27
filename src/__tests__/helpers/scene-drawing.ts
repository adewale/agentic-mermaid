import { type StagedGraphicalRenderer, withStagedGraphicalRenderer } from '../../render-options-snapshot.ts'

const declines: StagedGraphicalRenderer = () => undefined

/** Draw `run` through the Scene: the staged SVG writers decline every request,
 * as they do a strict or sketch one. The layout is the same. */
export function withSceneDrawing<T>(run: () => T): T { return withStagedGraphicalRenderer(declines, run) }
