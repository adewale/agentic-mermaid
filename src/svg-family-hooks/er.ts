import { withParserSource } from '../shared/parser-source.ts'
import { diagnoseErConfig } from '../er/config-diagnostics.ts'
import { projectErPositioned } from '../positioned-views/er.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { applyErFrontmatterDirection, layoutErDiagram, resolveErRenderOptions } from '../er/layout.ts'
import { parseErDiagram } from '../er/parser.ts'
import { lowerErDrawing } from '../er/renderer.ts'
import { type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { checkAllClassLikeAuthoredStyles } from '../shared/style-props.ts'

/** A layout draws with the pipeline that made it. */
const lowerErScene = sceneLowering<PositionedErDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedErDiagram>) =>
  (basaltDrawing('er', ctx.positioned) ?? lowerErDrawing)(marks, ctx))

/** The ER SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const ER_SVG_HOOKS = {
  configDiagnostics: diagnoseErConfig,
  normalizeRequest: ctx => ({
    renderOptions: resolveErRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  // Wire-or-warn config threading: er.layoutDirection + nodeSpacing/
  // rankSpacing fold into the parsed diagram/options (statement + explicit
  // options win over frontmatter).
  layout: ctx => {
    if (basaltGraphKitSelected('er')) return layoutResult(basaltLayout<PositionedErDiagram>('er', ctx))
    const diagram = withFrontmatterTitle(applyErFrontmatterDirection(
      withAccessibilityFields(withParserSource(ctx.source, () => ctx.source.familyLines, () => parseErDiagram(ctx.source.familyLines)), ctx.source.accessibility),
      ctx.source.frontmatter,
    ), ctx.source.frontmatter)
    checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.entities)
    return layoutResult(layoutErDiagram(diagram, ctx.renderOptions, ctx.styleFace))
  },
  projectPositioned: positionedView(projectErPositioned),
  lowerScene: scene(lowerErScene),
} satisfies BrowserSvgFamilyHooks
