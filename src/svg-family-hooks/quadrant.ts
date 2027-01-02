import { statementsAlone } from '../shared/statement-reader.ts'
import { diagnoseQuadrantConfig } from '../quadrant/config-diagnostics.ts'
import { projectQuadrantPositioned } from '../positioned-views/quadrant.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveQuadrantVisualConfig } from '../quadrant/config.ts'
import { layoutQuadrantChart } from '../quadrant/layout.ts'
import { parseQuadrantChart, quadrantStatementEnds } from '../quadrant/parser.ts'
import { authoredFamilySource, familyParserLines } from '../shared/parser-source.ts'
import { withoutKeys } from '../shared/config-value-rules.ts'
import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import { lowerQuadrantScene } from '../quadrant/renderer.ts'
import { withAccessibilityObject } from '../shared/accessibility-directives.ts'

type QuadrantVisualConfig = ReturnType<typeof resolveQuadrantVisualConfig>

const visualConfig = (ctx: FamilyLayoutContext): QuadrantVisualConfig =>
  (ctx.familyConfig as { visual?: QuadrantVisualConfig } | undefined)?.visual ?? resolveQuadrantVisualConfig()

function layoutChart(ctx: FamilyLayoutContext, visual: QuadrantVisualConfig) {
  return layoutResult(layoutQuadrantChart(
    withFrontmatterTitle(withAccessibilityObject(parseQuadrantChart(familyParserLines(authoredFamilySource(ctx.source))), ctx.source.accessibility), ctx.source.frontmatter),
    ctx.renderOptions,
    visual,
    ctx.styleFace,
  ))
}

/** The quadrant SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const QUADRANT_SVG_HOOKS = {
  statements: statementsAlone(text => parseQuadrantChart(['quadrantChart', ...text.split('\n')])),
  configDiagnostics: diagnoseQuadrantConfig,
  statementEnds: quadrantStatementEnds,
  normalizeRequest: ctx => ({
    familyConfig: { visual: resolveQuadrantVisualConfig(ctx.source.frontmatter) },
  }),
  layout: ctx => layoutChart(ctx, visualConfig(ctx)),
  // The canvas keeps no room for a point past the plot, and a configured
  // chart size does not grow.
  authoredExtent: {
    fields: ctx => {
      const visual = visualConfig(ctx)
      return (['chartWidth', 'chartHeight', 'pointRadius'] as const).filter(key => visual[key] !== undefined).map(key => `quadrantChart.${key}`)
    },
    layoutAtDefaults: (ctx, fields) => layoutChart(ctx, withoutKeys(visualConfig(ctx), fields, 'quadrantChart.')),
  },
  projectPositioned: positionedView(projectQuadrantPositioned),
  lowerScene: scene(lowerQuadrantScene),
} satisfies BrowserSvgFamilyHooks
