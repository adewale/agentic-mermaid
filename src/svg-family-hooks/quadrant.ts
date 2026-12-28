import { statementsAlone } from '../shared/statement-reader.ts'
import { diagnoseQuadrantConfig } from '../quadrant/config-diagnostics.ts'
import { projectQuadrantPositioned } from '../positioned-views/quadrant.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveQuadrantVisualConfig } from '../quadrant/config.ts'
import { layoutQuadrantChart } from '../quadrant/layout.ts'
import { parseQuadrantChart, quadrantStatementEnds } from '../quadrant/parser.ts'
import { familyParserLines } from '../shared/parser-source.ts'
import { lowerQuadrantScene } from '../quadrant/renderer.ts'
import { withAccessibilityObject } from '../shared/accessibility-directives.ts'

/** The quadrant SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const QUADRANT_SVG_HOOKS = {
  statements: statementsAlone(text => parseQuadrantChart(['quadrantChart', ...text.split('\n')])),
  configDiagnostics: diagnoseQuadrantConfig,
  statementEnds: quadrantStatementEnds,
  normalizeRequest: ctx => ({
    familyConfig: { visual: resolveQuadrantVisualConfig(ctx.source.frontmatter) },
  }),
  layout: ctx => layoutResult(layoutQuadrantChart(
    withFrontmatterTitle(withAccessibilityObject(parseQuadrantChart(familyParserLines(ctx.source)), ctx.source.accessibility), ctx.source.frontmatter),
    ctx.renderOptions,
    (ctx.familyConfig as { visual?: ReturnType<typeof resolveQuadrantVisualConfig> } | undefined)?.visual
      ?? resolveQuadrantVisualConfig(),
    ctx.styleFace,
  )),
  projectPositioned: positionedView(projectQuadrantPositioned),
  lowerScene: scene(lowerQuadrantScene),
} satisfies BrowserSvgFamilyHooks
