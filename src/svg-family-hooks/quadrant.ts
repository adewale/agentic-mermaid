import { diagnoseQuadrantConfig } from '../quadrant/config-diagnostics.ts'
import { projectQuadrantPositioned } from '../positioned-views/quadrant.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveQuadrantVisualConfig } from '../quadrant/config.ts'
import { layoutQuadrantChart } from '../quadrant/layout.ts'
import { parseQuadrantChart, quadrantStatementEnds } from '../quadrant/parser.ts'
import { familyParserLines } from '../shared/parser-source.ts'
import { withoutKeys } from '../shared/config-value-rules.ts'
import { lowerQuadrantScene } from '../quadrant/renderer.ts'
import { withAccessibilityObject } from '../shared/accessibility-directives.ts'

/** The quadrant SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const QUADRANT_SVG_HOOKS = {
  configDiagnostics: diagnoseQuadrantConfig,
  statementEnds: quadrantStatementEnds,
  normalizeRequest: ctx => ({
    familyConfig: { visual: resolveQuadrantVisualConfig(ctx.source.frontmatter) },
  }),
  layout: ctx => {
    const visual = (ctx.familyConfig as { visual?: ReturnType<typeof resolveQuadrantVisualConfig> } | undefined)?.visual ?? resolveQuadrantVisualConfig()
    const layout = (resolved: typeof visual) => layoutResult(layoutQuadrantChart(
      withFrontmatterTitle(withAccessibilityObject(parseQuadrantChart(familyParserLines(ctx.source)), ctx.source.accessibility), ctx.source.frontmatter),
      ctx.renderOptions,
      resolved,
      ctx.styleFace,
    ))
    // The canvas keeps no room for a point past the plot, and a configured
    // chart size does not grow.
    const fields = (['chartWidth', 'chartHeight', 'pointRadius'] as const).filter(key => visual[key] !== undefined).map(key => `quadrantChart.${key}`)
    return { ...layout(visual), ...(fields.length ? { authoredExtent: { fields, atDefaults: (unset: readonly string[]) => layout(withoutKeys(visual, unset, 'quadrantChart.')) } } : {}) }
  },
  projectPositioned: positionedView(projectQuadrantPositioned),
  lowerScene: scene(lowerQuadrantScene),
} satisfies BrowserSvgFamilyHooks
