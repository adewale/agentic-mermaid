import { withParserSource } from '../shared/parser-source.ts'
import { diagnoseErConfig } from '../er/config-diagnostics.ts'
import { projectErPositioned } from '../positioned-views/er.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { applyErFrontmatterDirection, layoutErDiagram, resolveErRenderOptions } from '../er/layout.ts'
import { parseErDiagram } from '../er/parser.ts'
import { lowerErDrawing } from '../er/renderer.ts'
import { type DrawingDocument, type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { checkAllClassLikeAuthoredStyles } from '../shared/style-props.ts'

/** Basalt's er layout and drawing (basalt/families/er), installed by the
 * entry that loads it: statically by the synchronous entries
 * (basalt/graph-kit.ts), on demand by the lazy ER chunk. */
interface BasaltErKit {
  readonly layout: (ctx: FamilyLayoutContext) => PositionedErDiagram
  /** The drawing of a positioned view that `layout` made, else undefined. */
  readonly drawing: (positioned: object) => (<T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedErDiagram>) => DrawingDocument<T>) | undefined
}
let basaltErKit: BasaltErKit | undefined
/** Install the er kit from a loaded basalt/families/er module. */
export function installBasaltErKit(basalt: typeof import('../basalt/families/er/index.ts')): void {
  const layouts = new WeakMap<object, import('../basalt/families/er/index.ts').ErLayout>()
  basaltErKit = {
    layout: ctx => {
      const { layout, positioned } = basalt.layoutBasaltEr(ctx)
      layouts.set(positioned, layout)
      return positioned
    },
    drawing: positioned => {
      const layout = layouts.get(positioned)
      return layout && basalt.basaltErDrawing(layout)
    },
  }
}

/** A Basalt er layout draws from its retained layout; any other through the
 * positioned renderer. */
const lowerBasaltErScene = sceneLowering<PositionedErDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedErDiagram>) =>
  (basaltErKit?.drawing(ctx.positioned) ?? lowerErDrawing)(marks, ctx))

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
    // With the graph kit on, Basalt serves the er family.
    if (basaltGraphKitSelected() && basaltErKit) return layoutResult(basaltErKit.layout(ctx))
    const diagram = withFrontmatterTitle(applyErFrontmatterDirection(
      withAccessibilityFields(withParserSource(ctx.source, () => ctx.source.familyLines, () => parseErDiagram(ctx.source.familyLines)), ctx.source.accessibility),
      ctx.source.frontmatter,
    ), ctx.source.frontmatter)
    checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.entities)
    return layoutResult(layoutErDiagram(diagram, ctx.renderOptions, ctx.styleFace))
  },
  projectPositioned: positionedView(projectErPositioned),
  lowerScene: scene(lowerBasaltErScene),
} satisfies BrowserSvgFamilyHooks
