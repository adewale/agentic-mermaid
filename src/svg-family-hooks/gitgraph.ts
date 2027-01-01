import { withParserSource } from '../shared/parser-source.ts'
import { diagnoseGitGraphConfig } from '../gitgraph/config-diagnostics.ts'
import { projectGitGraphPositioned } from '../positioned-views/gitgraph.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { gitGraphStatementEnds, parseGitGraph } from '../gitgraph/parser.ts'
import { authoredFamilySource } from '../shared/family-parser-lines.ts'
import { positionGitGraph, resolveGitGraphPositionConfig } from '../gitgraph/position.ts'
import { lowerGitGraphScene, resolveGitGraphThemeProjection } from '../gitgraph/renderer.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'

/** The gitgraph SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const GITGRAPH_SVG_HOOKS = {
  configDiagnostics: diagnoseGitGraphConfig,
  statementEnds: gitGraphStatementEnds,
  normalizeRequest: ctx => ({
    familyConfig: {
      position: resolveGitGraphPositionConfig(ctx.source.config.gitGraph, ctx.source.config.themeVariables),
      ...(typeof ctx.source.frontmatter.title === 'string' ? { title: ctx.source.frontmatter.title } : {}),
    },
    appearance: {
      family: {
        themeVariables: resolveGitGraphThemeProjection(ctx.source.config.themeVariables),
      },
    },
  }),
  layout: ctx => {
    const familyConfig = ctx.familyConfig as {
      position: ReturnType<typeof resolveGitGraphPositionConfig>
      title?: string
    } | undefined
    const config = familyConfig?.position ?? resolveGitGraphPositionConfig(undefined)
    const drawn = authoredFamilySource(ctx.source).familyBody
    const diagram = withAccessibilityFields(withParserSource(ctx.source, () => drawn.split('\n'), () => parseGitGraph(drawn, {
      mainBranchName: config.mainBranchName,
      mainBranchOrder: config.mainBranchOrder,
      title: familyConfig?.title,
    })), ctx.source.accessibility)
    return layoutResult(positionGitGraph(diagram, config, ctx.renderOptions, ctx.styleFace), { injectAccessibility: false })
  },
  projectPositioned: positionedView(projectGitGraphPositioned),
  lowerScene: scene(lowerGitGraphScene),
} satisfies BrowserSvgFamilyHooks
