import type { FamilyPositionedProjectionContext, FamilyPositionedView } from '../agent/families.ts'
import { positionedGraphToRenderedView } from '../agent/layout-to-rendered.ts'
import { placeUsecaseActorLabels } from '../basalt/families/usecase/projection.ts'
import type { PositionedUsecase } from './types.ts'

/** The graph view, with each actor's label below its silhouette. */
export function projectUsecasePositioned({ positioned, options }: FamilyPositionedProjectionContext<PositionedUsecase>): FamilyPositionedView {
  const view = positionedGraphToRenderedView(positioned, options)
  placeUsecaseActorLabels(view, positioned.body, positioned.nodes)
  return view
}
