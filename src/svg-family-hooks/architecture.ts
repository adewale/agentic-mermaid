import { diagnoseArchitectureConfig } from '../architecture/config-diagnostics.ts'
import { projectArchitecturePositioned } from '../positioned-views/architecture.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveArchitectureVisualConfig } from '../architecture/config.ts'
import { layoutArchitectureDiagram } from '../architecture/layout.ts'
import { architectureSourceLines, architectureStatementEnds, parseArchitectureDiagram } from '../architecture/parser.ts'
import { lowerArchitectureDrawing } from '../architecture/renderer.ts'
import { type DrawingDocument, type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedArchitectureDiagram } from '../architecture/types.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'

/** Basalt's architecture layout and drawing (basalt/families/architecture),
 * installed by the entry that loads it: statically by the synchronous entries
 * (basalt/graph-kit.ts), on demand by the lazy Architecture chunk. */
interface BasaltArchitectureKit {
  readonly layout: typeof layoutArchitectureDiagram
  readonly drawing: <T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedArchitectureDiagram>) => DrawingDocument<T>
}
let basaltArchitectureKit: BasaltArchitectureKit | undefined
const basaltLayouts = new WeakSet<object>()
/** Install the architecture kit from Basalt's loaded layout and paint. */
export function installBasaltArchitectureKit(layout: typeof layoutArchitectureDiagram, drawing: BasaltArchitectureKit['drawing']): void {
  basaltArchitectureKit = { layout, drawing }
}

/** A Basalt architecture layout draws through Basalt's paint; any other
 * through the positioned renderer. */
const lowerBasaltArchitectureScene = sceneLowering<PositionedArchitectureDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedArchitectureDiagram>) =>
  (basaltLayouts.has(ctx.positioned) && basaltArchitectureKit ? basaltArchitectureKit.drawing : lowerArchitectureDrawing)(marks, ctx))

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
    const familyConfig = ctx.familyConfig as {
      layout: ReturnType<typeof resolveArchitectureVisualConfig>['layout']
    } | undefined
    const diagram = withFrontmatterTitle(withAccessibilityFields(
      parseArchitectureDiagram(architectureSourceLines(ctx.source)),
      ctx.source.accessibility,
    ), ctx.source.frontmatter)
    // With the graph kit on, Basalt serves the architecture family.
    const basalt = basaltGraphKitSelected() ? basaltArchitectureKit : undefined
    const positioned = (basalt?.layout ?? layoutArchitectureDiagram)(diagram, ctx.renderOptions, familyConfig?.layout)
    if (basalt) basaltLayouts.add(positioned)
    return layoutResult(positioned, {
      injectAccessibility: false,
    })
  },
  projectPositioned: positionedView(projectArchitecturePositioned),
  lowerScene: scene(lowerBasaltArchitectureScene),
} satisfies BrowserSvgFamilyHooks
