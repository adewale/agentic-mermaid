import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { parseUsecaseDiagram } from '../../../usecase/parser.ts'
import type { PositionedUsecase } from '../../../usecase/types.ts'
import { layoutFamilyGraph } from '../../graph/family-graph.ts'
import { resolveLayoutHints } from '../../../layout/layout-hints.ts'
import { finishUsecaseGeometry, usecasePlacementInput } from './geometry.ts'

/** The Use Case layout: Basalt's graph layout reserves the family envelopes,
 * then the final contacts are drawn to the actual ellipse and actor figure,
 * rather than their bounding boxes (finishUsecaseGeometry). */
export function layoutUsecaseOnBasalt({ source, renderOptions, styleFace }: FamilyLayoutContext): PositionedUsecase {
  const body = parseUsecaseDiagram(source.authoredFamilyBody ?? source.familyBody)
  const title = body.title ?? (typeof source.frontmatter.title === 'string' ? source.frontmatter.title : undefined)
  const { graph, style, nodeSizes } = usecasePlacementInput(body, renderOptions, styleFace)
  const placementHints = resolveLayoutHints(graph, renderOptions.layoutHints)
  // The placement's certificate describes the envelopes, not the final contacts.
  const { certification: _placementCertificate, ...positioned } = layoutFamilyGraph(graph, { ...renderOptions, styleFace, nodeSizes, ...(placementHints ? { placementHints } : {}) }, title)
  return { ...positioned, ...finishUsecaseGeometry(body, style, positioned), body }
}
