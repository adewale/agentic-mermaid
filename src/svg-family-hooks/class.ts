import { withParserSource } from '../shared/parser-source.ts'
import { diagnoseClassConfig } from '../class/config-diagnostics.ts'
import { projectClassPositioned } from '../positioned-views/class.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutClassDiagram, resolveClassRenderOptions } from '../class/layout.ts'
import { classStatementEnds, expandInlineNamespaceStatement, parseClassDiagram } from '../class/parser.ts'
import { lowerClassDrawing } from '../class/renderer.ts'
import { type DrawingFactory, sceneLowering } from '../scene/drawing.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedClassDiagram } from '../class/types.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { checkAllClassLikeAuthoredStyles } from '../shared/style-props.ts'

/** A layout draws with the pipeline that made it. */
const lowerClassScene = sceneLowering<PositionedClassDiagram>(<T,>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedClassDiagram>) =>
  (basaltDrawing('class', ctx.positioned) ?? lowerClassDrawing)(marks, ctx))

/** The class SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const CLASS_SVG_HOOKS = {
  configDiagnostics: diagnoseClassConfig,
  statementEnds: classStatementEnds,
  normalizeRequest: ctx => ({
    renderOptions: resolveClassRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  layout: ctx => {
    if (basaltGraphKitSelected('class')) return layoutResult(basaltLayout<PositionedClassDiagram>('class', ctx))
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
  lowerScene: scene(lowerClassScene),
} satisfies BrowserSvgFamilyHooks
