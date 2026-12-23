import { diagnoseClassConfig } from '../class/config-diagnostics.ts'
import { projectClassPositioned } from '../positioned-views/class.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveClassRenderOptions } from '../class/layout.ts'
import { classStatementEnds } from '../class/parser.ts'
import { lowerClassDrawing } from '../class/renderer.ts'
import { type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedClassDiagram } from '../class/types.ts'
import { basaltClassLayout, retainedClassDrawing } from '../basalt/families/class/kit.ts'

/** A Basalt class layout draws from its retained placement; a copy the
 * position cache made, through the positioned renderer. */
const lowerBasaltClassScene = sceneLowering<PositionedClassDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedClassDiagram>) =>
  (retainedClassDrawing(ctx.positioned) ?? lowerClassDrawing)(marks, ctx))

/** The class SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const CLASS_SVG_HOOKS = {
  configDiagnostics: diagnoseClassConfig,
  statementEnds: classStatementEnds,
  normalizeRequest: ctx => ({
    renderOptions: resolveClassRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  layout: ctx => layoutResult(basaltClassLayout(ctx)),
  // Rough and hybrid markers can leave canonical clearances around notes.
  layoutReadsPaintBackend: true,
  projectPositioned: positionedView(projectClassPositioned),
  lowerScene: scene(lowerBasaltClassScene),
} satisfies BrowserSvgFamilyHooks
