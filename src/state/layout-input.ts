import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import type { ResolvedStateVisualConfig } from './config.ts'
import { parseMermaid } from '../parser.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { checkAllGraphAuthoredStyles } from '../shared/style-props.ts'

/** The State layout hook's and Basalt's single parser/style-validation authority. */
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
