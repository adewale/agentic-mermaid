import { diagnoseErConfig } from '../er/config-diagnostics.ts'
import { resolveErRenderOptions } from '../er/config.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import { projectErPositioned } from '../positioned-views/er.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'
import { sceneLowering } from '../scene/drawing.ts'
import { ErRouteGeometryError } from '../er/errors.ts'
import { AuthoredGeometryError } from '../layout/authored-geometry-error.ts'
import { authoredCause } from '../layout/final-family-policy.ts'
import { configSpacing } from '../shared/config-spacing.ts'

/** The ER SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const ER_SVG_HOOKS = {
  configDiagnostics: diagnoseErConfig,
  normalizeRequest: ctx => ({
    renderOptions: resolveErRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  layout: ctx => {
    try {
      return layoutResult(basaltLayout<PositionedErDiagram>('er', ctx))
    } catch (error) {
      // A blocked corridor is the authored rank gap's only when ER's own gap
      // draws the same diagram; this path already refuses, and its drawing
      // is never replaced.
      const gap = ctx.renderOptions.layerSpacing
      if (!(error instanceof ErRouteGeometryError) || gap === undefined) throw error
      const field = configSpacing(ctx.source.frontmatter, 'er', 'rankSpacing') === gap ? 'er.rankSpacing' : 'layerSpacing'
      const { layerSpacing: _, ...renderOptions } = ctx.renderOptions
      if (!authoredCause([field], () => (basaltLayout<PositionedErDiagram>('er', { ...ctx, renderOptions }), true)).length) throw error
      throw new AuthoredGeometryError([field], error)
    }
  },
  projectPositioned: positionedView(projectErPositioned),
  lowerScene: scene(sceneLowering<PositionedErDiagram>(basaltDrawing('er'))),
} satisfies BrowserSvgFamilyHooks
