import { diagnoseArchitectureConfig } from '../architecture/config-diagnostics.ts'
import { projectArchitecturePositioned } from '../positioned-views/architecture.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveArchitectureVisualConfig } from '../architecture/config.ts'
import { layoutArchitectureDiagram } from '../architecture/layout.ts'
import { architectureSourceLines, architectureStatementEnds, parseArchitectureDiagram } from '../architecture/parser.ts'
import { lowerArchitectureDrawing } from '../architecture/renderer.ts'
import { type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedArchitectureDiagram } from '../architecture/types.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'

/** A layout draws with the pipeline that made it. */
const lowerArchitectureScene = sceneLowering<PositionedArchitectureDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedArchitectureDiagram>) =>
  (basaltDrawing('architecture', ctx.positioned) ?? lowerArchitectureDrawing)(marks, ctx))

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
  layout: ctx => {
    if (basaltGraphKitSelected('architecture')) return layoutResult(basaltLayout<PositionedArchitectureDiagram>('architecture', ctx), { injectAccessibility: false })
    const familyConfig = ctx.familyConfig as {
      layout: ReturnType<typeof resolveArchitectureVisualConfig>['layout']
    } | undefined
    const diagram = withFrontmatterTitle(withAccessibilityFields(
      parseArchitectureDiagram(architectureSourceLines(ctx.source)),
      ctx.source.accessibility,
    ), ctx.source.frontmatter)
    return layoutResult(layoutArchitectureDiagram(diagram, ctx.renderOptions, familyConfig?.layout), {
      injectAccessibility: false,
    })
  },
  projectPositioned: positionedView(projectArchitecturePositioned),
  lowerScene: scene(lowerArchitectureScene),
} satisfies BrowserSvgFamilyHooks
