import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { applyFlowchartLabelWrapping } from '../../../flowchart-config.ts'
import { frontmatterTitle } from '../../../mermaid-source.ts'
import { checkAllGraphAuthoredStyles } from '../../../shared/style-props.ts'
import { parseSwimlaneRenderSource } from '../../../swimlane/parser.ts'
import type { MermaidGraph, PositionedGraph } from '../../../types.ts'
import { swimlanePositionedGraph } from '../../graph/final-fields.ts'
import { retainRouteDrawing } from '../../graph/retained-drawing.ts'
import { layoutSwimlaneGeometry } from '../../swimlane/lanes.ts'
import { createSwimlaneStorage } from '../../swimlane/storage.ts'

/** The family's own preparation of its source graph. */
export function swimlaneGraph({ source, renderOptions, styleFace }: FamilyLayoutContext): MermaidGraph {
  const graph = parseSwimlaneRenderSource(source.authoredFamilyBody ?? source.familyBody, source.familyBody)
  checkAllGraphAuthoredStyles(graph)
  applyFlowchartLabelWrapping(graph, renderOptions, styleFace)
  return graph
}

/** The Swimlane drawing of a prepared graph on Basalt's lane storage, title
 * and canvas included. */
export function swimlaneDrawing({ source, renderOptions, styleFace }: FamilyLayoutContext, graph: MermaidGraph): ReturnType<typeof createSwimlaneStorage> {
  return createSwimlaneStorage(layoutSwimlaneGeometry, graph, { ...renderOptions, ...(styleFace ? { styleFace } : {}) }, frontmatterTitle(source.frontmatter), source.originalText)
}

export function layoutSwimlaneOnBasalt(context: FamilyLayoutContext): PositionedGraph {
  const graph = swimlaneGraph(context), drawing = swimlaneDrawing(context, graph)
  return retainRouteDrawing(drawing, swimlanePositionedGraph(drawing), graph)
}
