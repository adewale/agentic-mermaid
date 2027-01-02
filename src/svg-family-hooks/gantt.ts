import { statementsAlone } from '../shared/statement-reader.ts'
import { withDrawingLayout } from '../experimental/owned-family.ts'
import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import { diagnoseGanttConfig } from '../gantt/config-diagnostics.ts'
import { projectGanttPositioned } from '../positioned-views/gantt.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutGantt } from '../gantt/layout.ts'
import { prepareGanttSchedule } from '../gantt/pipeline.ts'
import { readsGanttTask, resolveGanttFrontmatterConfig } from '../gantt/parser.ts'
import { lowerGanttScene } from '../gantt/renderer.ts'
import { authoredFamilySource } from '../shared/family-parser-lines.ts'

function layout(ctx: FamilyLayoutContext, drawing: boolean) {
  const config = (ctx.familyConfig as {
    config: ReturnType<typeof resolveGanttFrontmatterConfig>
  } | undefined)?.config ?? resolveGanttFrontmatterConfig(undefined)
  const { model, schedule } = prepareGanttSchedule(authoredFamilySource(ctx.source).familyLines, config, { today: ctx.renderOptions.ganttToday })
  const options = {
    today: schedule.today,
    renderOptions: ctx.renderOptions,
    ...(ctx.styleFace ? { styleFace: ctx.styleFace } : {}),
  }
  return layoutResult(drawing ? layoutGantt(model, schedule, options, 'drawing') : layoutGantt(model, schedule, options))
}

/** The gantt SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const GANTT_SVG_HOOKS = {
  statements: statementsAlone(readsGanttTask),
  configDiagnostics: diagnoseGanttConfig,
  normalizeRequest: ctx => ({
    familyConfig: { config: resolveGanttFrontmatterConfig(ctx.source.frontmatter) },
  }),
  layout: withDrawingLayout(ctx => layout(ctx, false), ctx => layout(ctx, true)),
  projectPositioned: positionedView(projectGanttPositioned),
  lowerScene: scene(lowerGanttScene),
} satisfies BrowserSvgFamilyHooks
