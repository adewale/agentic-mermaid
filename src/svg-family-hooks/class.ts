import { withParserSource } from '../shared/parser-source.ts'
import { diagnoseClassConfig } from '../class/config-diagnostics.ts'
import { projectClassPositioned } from '../positioned-views/class.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutClassDiagram, resolveClassRenderOptions } from '../class/layout.ts'
import { classStatementEnds, expandInlineNamespaceStatement, parseClassDiagram } from '../class/parser.ts'
import { lowerClassDrawing } from '../class/renderer.ts'
import { type DrawingDocument, type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedClassDiagram } from '../class/types.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { checkAllClassLikeAuthoredStyles } from '../shared/style-props.ts'

/** Basalt's class layout and drawing (basalt/families/class), installed by
 * the entry that loads it: statically by the synchronous entries
 * (basalt/graph-kit.ts), on demand by the lazy Class chunk. */
interface BasaltClassKit {
  /** The positioned view of Basalt's placement; undefined when Basalt declines the input. */
  readonly layout: (ctx: FamilyLayoutContext) => PositionedClassDiagram | undefined
  /** The drawing of a positioned view that `layout` made, else undefined. */
  readonly drawing: (positioned: object) => (<T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedClassDiagram>) => DrawingDocument<T>) | undefined
}
let basaltClassKit: BasaltClassKit | undefined
/** Install the class kit from a loaded basalt/families/class module. */
export function installBasaltClassKit(basalt: typeof import('../basalt/families/class/index.ts')): void {
  basaltClassKit = {
    layout: basalt.basaltClassLayout,
    drawing: positioned => {
      const placement = basalt.retainedClassPlacement(positioned)
      return placement && basalt.basaltClassDrawing(placement)
    },
  }
}

/** A Basalt class layout draws from its retained placement; any other
 * through the positioned renderer. */
const lowerBasaltClassScene = sceneLowering<PositionedClassDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedClassDiagram>) =>
  (basaltClassKit?.drawing(ctx.positioned) ?? lowerClassDrawing)(marks, ctx))

/** The class SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const CLASS_SVG_HOOKS = {
  configDiagnostics: diagnoseClassConfig,
  statementEnds: classStatementEnds,
  normalizeRequest: ctx => ({
    renderOptions: resolveClassRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  layout: ctx => {
    // With the graph kit on, Basalt serves the class family; input it declines takes the positioned path.
    const basalt = basaltGraphKitSelected() ? basaltClassKit?.layout(ctx) : undefined
    if (basalt) return layoutResult(basalt)
    const diagram = withFrontmatterTitle(withAccessibilityFields(withParserSource(ctx.source, () => ctx.source.familyLines.flatMap(expandInlineNamespaceStatement), () => parseClassDiagram(
      ctx.source.familyLines,
      ctx.source.authoredFamilyLines ?? ctx.source.familyLines,
    )), ctx.source.accessibility), ctx.source.frontmatter)
    checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.classes)
    return layoutResult(layoutClassDiagram(diagram, ctx.renderOptions, ctx.styleFace, ctx.paintBackendId))
  },
  // Rough and hybrid markers can leave canonical clearances around notes.
  layoutReadsPaintBackend: true,
  projectPositioned: positionedView(projectClassPositioned),
  lowerScene: scene(lowerBasaltClassScene),
} satisfies BrowserSvgFamilyHooks
