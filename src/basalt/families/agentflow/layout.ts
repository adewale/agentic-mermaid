import { ownedAgentflowRenderGraph } from '../../../agent/owned-render-model.ts'
import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { parseAgentflow } from '../../../agentflow/parser.ts'
import { projectAgentflowGraph } from '../../../agentflow/projection.ts'
import { applyFlowchartLabelWrapping } from '../../../flowchart-config.ts'
import { frontmatterTitle } from '../../../mermaid-source.ts'
import { checkAllGraphAuthoredStyles } from '../../../shared/style-props.ts'
import type { MermaidGraph, PositionedGraph } from '../../../types.ts'
import { layoutFamilyGraph } from '../../graph/family-graph.ts'
import { retainedRoutePositionedGraph } from '../../graph/retained-drawing.ts'
import type { RouteProductionOptions } from '../../graph/prepared-producer.ts'
import { resolveLayoutHints } from '../../../layout/layout-hints.ts'

/** The family's source graph and options: the owned parse model or a fresh
 * parse projected to a flowchart graph, the authored-style check, label
 * wrapping and the layout hints resolved against that graph. Unlike flowchart
 * there are no curved-port node sizes or subgraph directions. */
export function agentflowRouteSource(context: FamilyLayoutContext): { graph: MermaidGraph; options: RouteProductionOptions } {
  const graph = ownedAgentflowRenderGraph(context.source) ?? projectAgentflowGraph(parseAgentflow(context.source.authoredFamilyBody ?? context.source.familyBody, false))
  checkAllGraphAuthoredStyles(graph)
  applyFlowchartLabelWrapping(graph, context.renderOptions, context.styleFace)
  const placementHints = resolveLayoutHints(graph, context.renderOptions.layoutHints)
  return { graph, options: { ...context.renderOptions, ...(context.styleFace ? { styleFace: context.styleFace } : {}), ...(placementHints ? { placementHints } : {}) } }
}

export function layoutAgentflowOnBasalt(context: FamilyLayoutContext): PositionedGraph {
  const { graph, options } = agentflowRouteSource(context)
  return layoutFamilyGraph(graph, options, frontmatterTitle(context.source.frontmatter), read => retainedRoutePositionedGraph(read, graph))
}
