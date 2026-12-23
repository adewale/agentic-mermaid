import {
  applyResolvedGanttFrontmatterConfig,
  parseGanttModel,
  type ResolvedGanttFrontmatterConfig,
} from './parser.ts'
import { resolveGanttSchedule } from './schedule.ts'
import type { GanttClock } from './types.ts'

export function prepareGanttSchedule(lines: string[], config: ResolvedGanttFrontmatterConfig, clock?: GanttClock) {
  const model = applyResolvedGanttFrontmatterConfig(parseGanttModel(lines), config)
  return { model, schedule: resolveGanttSchedule(model, clock) }
}
