import { parseMermaid } from '../parser.ts'
import { statementsAlone } from '../shared/statement-reader.ts'
import { diagnoseFlowchartConfig } from '../flowchart/config-diagnostics.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveFlowchartRenderOptions } from '../flowchart-config.ts'
import { coalesceFlowchartLines } from '../flowchart-lexer.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { PositionedGraph } from '../types.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'

/** The flowchart SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
// Flowchart proper (not state) additionally wires the typed `flowchart`
// frontmatter config section (nodeSpacing/rankSpacing/wrappingWidth —
// explicit RenderOptions win; unwired keys are named by verify's
// INEFFECTIVE_CONFIG lint) and applies measured-width label wrapping before
// ELK sizing so layout, renderer, and SVG see the same lines.
export const FLOWCHART_SVG_HOOKS = {
  statements: statementsAlone(text => parseMermaid(`flowchart\n${text}`)),
  configDiagnostics: diagnoseFlowchartConfig,
  statementGroups: coalesceFlowchartLines,
  normalizeRequest: ctx => ({
    renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  // Basalt lays the flowchart out, `layout: swimlane` lanes and viewport
  // searches included, and draws it from the rows it was written from.
  layout: ctx => layoutResult(basaltLayout('flowchart', ctx)),
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(sceneLowering<PositionedGraph>(basaltDrawing('flowchart'))),
} satisfies BrowserSvgFamilyHooks
