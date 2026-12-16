import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import {
  applyResolvedGanttFrontmatterConfig,
  parseGanttModel,
  resolveGanttFrontmatterConfig,
  type ResolvedGanttFrontmatterConfig,
} from './parser.ts'
import { resolveGanttSchedule } from './schedule.ts'
import { layoutGantt, type GanttLayoutOptions } from './layout.ts'
import type { GanttClock, GanttLayoutResult, GanttModel, GanttSchedule } from './types.ts'

export interface GanttRenderPipelineOptions {
  clock?: GanttClock
  layout?: Omit<GanttLayoutOptions, 'today'>
}

export interface GanttRenderPipeline {
  model: GanttModel
  schedule: GanttSchedule
  positioned: GanttLayoutResult
}

export function buildGanttRenderPipeline(
  lines: string[],
  frontmatter: MermaidFrontmatterMap | undefined,
  options: GanttRenderPipelineOptions = {},
): GanttRenderPipeline {
  return buildGanttRenderPipelineFromConfig(lines, resolveGanttFrontmatterConfig(frontmatter), options)
}

/** Canonical request path: raw frontmatter has already been normalized. */
export function buildGanttRenderPipelineFromConfig(
  lines: string[],
  config: ResolvedGanttFrontmatterConfig,
  options: GanttRenderPipelineOptions = {},
): GanttRenderPipeline {
  const { model, schedule } = prepareGanttSchedule(lines, config, options.clock)
  const positioned = layoutGantt(model, schedule, { ...options.layout, today: schedule.today })
  return { model, schedule, positioned }
}

export function prepareGanttSchedule(lines: string[], config: ResolvedGanttFrontmatterConfig, clock?: GanttClock) {
  const model = applyResolvedGanttFrontmatterConfig(parseGanttModel(lines), config)
  return { model, schedule: resolveGanttSchedule(model, clock) }
}
