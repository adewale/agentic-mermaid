import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { applyFlowchartLabelWrapping } from '../../../flowchart-config.ts'
import { frontmatterTitle } from '../../../mermaid-source.ts'
import { checkAllGraphAuthoredStyles } from '../../../shared/style-props.ts'
import { parseSwimlaneRenderSource } from '../../../swimlane/parser.ts'
import type { PositionedGraph } from '../../../types.ts'
import { swimlanePositionedGraph } from '../../graph/final-fields.ts'
import { layoutSwimlaneGeometry } from '../../swimlane/lanes.ts'
import { createSwimlaneStorage } from '../../swimlane/storage.ts'

/** The Swimlane drawing of a request: the family's own source preparation on
 * Basalt's lane storage, title and canvas included. */
export function swimlaneDrawing({ source, renderOptions, styleFace }: FamilyLayoutContext): ReturnType<typeof createSwimlaneStorage> {
  const graph = parseSwimlaneRenderSource(source.authoredFamilyBody ?? source.familyBody, source.familyBody)
  checkAllGraphAuthoredStyles(graph)
  applyFlowchartLabelWrapping(graph, renderOptions, styleFace)
  return createSwimlaneStorage(layoutSwimlaneGeometry, graph, { ...renderOptions, ...(styleFace ? { styleFace } : {}) }, frontmatterTitle(source.frontmatter), source.originalText)
}

export function layoutSwimlaneOnBasalt(context: FamilyLayoutContext): PositionedGraph {
  return swimlanePositionedGraph(swimlaneDrawing(context))
}
