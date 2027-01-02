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
import { authoredFamilySource, familyParserLines } from '../shared/parser-source.ts'
import { withoutKeys } from '../shared/config-value-rules.ts'
import type { FamilyLayoutContext } from '../agent/family-registry.ts'

type XYChartConfig = ReturnType<typeof resolveXYChartConfig>

const chartConfig = (ctx: FamilyLayoutContext): XYChartConfig =>
  (ctx.familyConfig as { config: XYChartConfig } | undefined)?.config ?? resolveXYChartConfig({})

function layoutChart(ctx: FamilyLayoutContext, config: XYChartConfig) {
  const familyAppearance = ctx.familyAppearance as { theme: ReturnType<typeof resolveXYChartTheme> } | undefined
  return layoutResult(layoutXYChart(applyResolvedXYChartConfig(
    withFrontmatterTitle(withAccessibilityObject(parseXYChart(familyParserLines(authoredFamilySource(ctx.source))), ctx.source.accessibility), ctx.source.frontmatter),
    config,
    familyAppearance?.theme ?? resolveXYChartTheme({}),
  ), ctx.renderOptions, ctx.styleFace), { injectAccessibility: false })
}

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
  layout: ctx => layoutChart(ctx, chartConfig(ctx)),
  // The canvas is the configured width and height; it does not grow.
  authoredExtent: {
    fields: ctx => {
      const config = chartConfig(ctx)
      return (['width', 'height'] as const).filter(key => config[key] !== undefined).map(key => `xyChart.${key}`)
    },
    layoutAtDefaults: (ctx, fields) => layoutChart(ctx, withoutKeys(chartConfig(ctx), fields, 'xyChart.')),
  },
  projectPositioned: positionedView(projectXyChartPositioned),
  lowerScene: scene(lowerXYChartScene),
} satisfies BrowserSvgFamilyHooks
