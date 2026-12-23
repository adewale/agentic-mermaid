import { layoutGraphSync } from '../layout-engine.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import type { RenderOptions } from '../types.ts'
import { finishUsecaseGeometry, usecasePlacementInput } from '../basalt/families/usecase/geometry.ts'
import type { PositionedUsecase, UsecaseBody } from './types.ts'

/** Orthogonal graph placement reserves the family envelopes. The final
 * contacts belong to the actual ellipse and actor figure, rather than their
 * bounding boxes (finishUsecaseGeometry). */
export function layoutUsecaseDiagram(body: UsecaseBody, options: RenderOptions = {}, styleFace?: InternalStyleFace, title?: string): PositionedUsecase {
  const { graph, style, nodeSizes } = usecasePlacementInput(body, options, styleFace)
  const { certification: _placementCertificate, ...positioned } = layoutGraphSync(graph, { ...options, styleFace, nodeSizes, diagramTitle: body.title ?? title })
  const { nodes, edges, actors, actorAttachments } = finishUsecaseGeometry(body, style, positioned)
  return { ...positioned, nodes, edges, body, actors, actorAttachments }
}
