import type { FamilyLayoutContext, FamilyDescriptor } from '../agent/family-registry.ts'
import { diagnoseStateConfig } from '../state/config-diagnostics.ts'
import type { ResolvedStateVisualConfig } from '../state/config.ts'
import { parseMermaid } from '../parser.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { resolveStateRenderOptions } from '../state/config.ts'
import { stateStatementEnds } from '../state/parse-core.ts'
import { checkAllGraphAuthoredStyles } from '../shared/style-props.ts'
import { renderStagedGraph } from '../basalt/graph/public-staging.ts'

/** The State hook's actual single parser/style-validation authority. */
export function prepareStateLayoutGraph(ctx: FamilyLayoutContext) {
  const graph = parseMermaid(ctx.source.familyText)
  checkAllGraphAuthoredStyles(graph)
  return graph
}
export function stateGraphLayoutOptions(ctx: FamilyLayoutContext) {
  const stateVisual = (ctx.familyAppearance as { visual?: ResolvedStateVisualConfig } | undefined)?.visual
  const diagramTitle = frontmatterTitle(ctx.source.frontmatter)
  return {
    ...ctx.renderOptions,
    ...(ctx.styleFace ? { styleFace: ctx.styleFace } : {}),
    ...(stateVisual ? { stateVisual } : {}),
    ...(diagramTitle ? { diagramTitle } : {}),
  }
}

/** State hooks the Basalt SVG path needs; positioned hooks live in state.ts. */
export const STATE_BASALT_HOOKS = {
  configDiagnostics: diagnoseStateConfig,
  statementEnds: stateStatementEnds,
  normalizeRequest: ctx => {
    const resolved = resolveStateRenderOptions(ctx.source.frontmatter, ctx.renderOptions)
    const { stateVisual, ...renderOptions } = resolved
    return {
      renderOptions,
      ...(stateVisual ? { appearance: { family: { visual: stateVisual } } } : {}),
    }
  },
  renderStagedSvg: (request, diagnostics) => renderStagedGraph(request, diagnostics),
} satisfies Pick<FamilyDescriptor, 'configDiagnostics' | 'statementEnds' | 'normalizeRequest' | 'renderStagedSvg'>
