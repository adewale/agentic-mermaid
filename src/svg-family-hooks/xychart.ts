import { diagnoseXyChartConfig } from '../xychart/config-diagnostics.ts'
import { projectXyChartPositioned } from '../positioned-views/xychart.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutXYChart } from '../xychart/layout.ts'
import {
  applyResolvedXYChartConfig,
  parseXYChart,
  resolveXYChartConfig,
  resolveXYChartTheme,
  xychartStatementEnds,
} from '../xychart/parser.ts'
import { lowerXYChartScene } from '../xychart/renderer.ts'
import { withAccessibilityObject } from '../shared/accessibility-directives.ts'
import { familyParserLines } from '../shared/parser-source.ts'
import { withoutKeys } from '../shared/config-value-rules.ts'

/** The xychart SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const XYCHART_SVG_HOOKS = {
  configDiagnostics: diagnoseXyChartConfig,
  statementEnds: xychartStatementEnds,
  normalizeRequest: ctx => {
    const config = resolveXYChartConfig(ctx.source.frontmatter)
    const theme = resolveXYChartTheme(ctx.source.frontmatter)
    return {
      familyConfig: { config },
      appearance: {
        ...(ctx.renderOptions.bg === undefined && theme.backgroundColor
          ? { colors: { bg: theme.backgroundColor } }
          : {}),
        family: { theme },
      },
    }
  },
  layout: ctx => {
    const familyConfig = ctx.familyConfig as { config: ReturnType<typeof resolveXYChartConfig> } | undefined
    const familyAppearance = ctx.familyAppearance as { theme: ReturnType<typeof resolveXYChartTheme> } | undefined
    const config = familyConfig?.config ?? resolveXYChartConfig({})
    const layout = (resolved: typeof config) => layoutResult(layoutXYChart(applyResolvedXYChartConfig(
      withFrontmatterTitle(withAccessibilityObject(parseXYChart(familyParserLines(ctx.source)), ctx.source.accessibility), ctx.source.frontmatter),
      resolved,
      familyAppearance?.theme ?? resolveXYChartTheme({}),
    ), ctx.renderOptions, ctx.styleFace), { injectAccessibility: false })
    // The canvas is the configured width and height; it does not grow.
    const fields = (['width', 'height'] as const).filter(key => config[key] !== undefined).map(key => `xyChart.${key}`)
    return { ...layout(config), ...(fields.length ? { authoredExtent: { fields, atDefaults: (unset: readonly string[]) => layout(withoutKeys(config, unset, 'xyChart.')) } } : {}) }
  },
  projectPositioned: positionedView(projectXyChartPositioned),
  lowerScene: scene(lowerXYChartScene),
} satisfies BrowserSvgFamilyHooks
