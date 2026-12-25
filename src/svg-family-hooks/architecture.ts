import { diagnoseArchitectureConfig } from '../architecture/config-diagnostics.ts'
import { projectArchitecturePositioned } from '../positioned-views/architecture.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveArchitectureVisualConfig } from '../architecture/config.ts'
import { architectureStatementEnds } from '../architecture/parser.ts'
import { sceneLowering } from '../scene/drawing.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'
import type { PositionedArchitectureDiagram } from '../architecture/types.ts'

/** The architecture SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const ARCHITECTURE_SVG_HOOKS = {
  configDiagnostics: diagnoseArchitectureConfig,
  statementEnds: architectureStatementEnds,
  normalizeRequest: ctx => {
    const resolved = resolveArchitectureVisualConfig(ctx.source.frontmatter, ctx.colors, ctx.renderOptions, ctx.styleFace)
    const renderOptions = {
      ...ctx.renderOptions,
      padding: ctx.renderOptions.padding ?? resolved.padding,
      nodeSpacing: ctx.renderOptions.nodeSpacing ?? resolved.nodeSpacing,
      layerSpacing: ctx.renderOptions.layerSpacing ?? resolved.layerSpacing,
    }
    return {
      renderOptions,
      familyConfig: { layout: resolved.layout },
      appearance: { family: { visual: resolved.visual } },
    }
  },
  layout: ctx => layoutResult(basaltLayout<PositionedArchitectureDiagram>('architecture', ctx), { injectAccessibility: false }),
  projectPositioned: positionedView(projectArchitecturePositioned),
  lowerScene: scene(sceneLowering<PositionedArchitectureDiagram>(basaltDrawing('architecture'))),
} satisfies BrowserSvgFamilyHooks
