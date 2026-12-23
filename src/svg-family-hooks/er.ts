import { diagnoseErConfig } from '../er/config-diagnostics.ts'
import { projectErPositioned } from '../positioned-views/er.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveErRenderOptions } from '../er/layout.ts'
import { lowerErDrawing } from '../er/renderer.ts'
import { type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import { basaltErLayout, retainedErDrawing } from '../basalt/families/er/kit.ts'

/** A Basalt ER layout draws from its retained layout; a copy the position
 * cache made, through the positioned renderer. */
const lowerBasaltErScene = sceneLowering<PositionedErDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedErDiagram>) =>
  (retainedErDrawing(ctx.positioned) ?? lowerErDrawing)(marks, ctx))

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
  layout: ctx => layoutResult(basaltErLayout(ctx)),
  projectPositioned: positionedView(projectErPositioned),
  lowerScene: scene(lowerBasaltErScene),
} satisfies BrowserSvgFamilyHooks
