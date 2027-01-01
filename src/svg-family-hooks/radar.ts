import { diagnoseRadarConfig } from '../radar/config-diagnostics.ts'
import { projectRadarPositioned } from '../positioned-views/radar.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveRadarVisualConfig } from '../radar/config.ts'
import { layoutRadarChart } from '../radar/layout.ts'
import { parseRadarChart, radarStatementEnds } from '../radar/parser.ts'
import { authoredFamilySource, familyParserLines } from '../shared/parser-source.ts'
import { preservedMermaidFamilyText, type NormalizedMermaidSource } from '../mermaid-source.ts'
import { lowerRadarScene } from '../radar/renderer.ts'

/** The chart the drawing reads: the authored rows the typed parse reads,
 * where a character reference is content, with the accessibility
 * directives the radar grammar reads among them. */
function radarDrawing(source: NormalizedMermaidSource) {
  return parseRadarChart(familyParserLines({ familyBody: preservedMermaidFamilyText(source, 'authored'), familyLines: authoredFamilySource(source).familyLines }), {
    title: typeof source.frontmatter.title === 'string' ? source.frontmatter.title : undefined,
  })
}

/** The radar SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const RADAR_SVG_HOOKS = {
  configDiagnostics: diagnoseRadarConfig,
  statementEnds: radarStatementEnds,
  normalizeRequest: ctx => ({
    familyConfig: { visual: resolveRadarVisualConfig(ctx.source.frontmatter) },
  }),
  layout: ctx => layoutResult(layoutRadarChart(
    radarDrawing(ctx.source),
    ctx.renderOptions,
    (ctx.familyConfig as { visual?: ReturnType<typeof resolveRadarVisualConfig> } | undefined)?.visual
      ?? resolveRadarVisualConfig(ctx.source.frontmatter),
    ctx.styleFace,
  ), { injectAccessibility: false }),
  projectPositioned: positionedView(projectRadarPositioned),
  lowerScene: scene(lowerRadarScene),
} satisfies BrowserSvgFamilyHooks
