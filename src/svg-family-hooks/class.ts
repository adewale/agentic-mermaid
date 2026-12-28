import { readsAlone } from '../shared/statement-reader.ts'
import { diagnoseClassConfig } from '../class/config-diagnostics.ts'
import { resolveClassRenderOptions } from '../class/config.ts'
import { classDirectiveEnds, classStatementEnds, readClassStatements } from '../class/parser.ts'
import type { PositionedClassDiagram } from '../class/types.ts'
import { projectClassPositioned } from '../positioned-views/class.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'
import { sceneLowering } from '../scene/drawing.ts'

/** The class SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const CLASS_SVG_HOOKS = {
  directiveEnds: classDirectiveEnds,
  statementReader: readsAlone(text => readClassStatements([text], undefined, false).statements.every(({ value }) => value.kind !== 'unknown')),
  configDiagnostics: diagnoseClassConfig,
  statementEnds: classStatementEnds,
  normalizeRequest: ctx => ({
    renderOptions: resolveClassRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  layout: ctx => layoutResult(basaltLayout<PositionedClassDiagram>('class', ctx)),
  // Rough and hybrid markers can leave canonical clearances around notes.
  layoutReadsPaintBackend: true,
  projectPositioned: positionedView(projectClassPositioned),
  lowerScene: scene(sceneLowering<PositionedClassDiagram>(basaltDrawing('class'))),
} satisfies BrowserSvgFamilyHooks
