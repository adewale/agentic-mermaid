import type { GanttTaskTag } from './types.ts'

/** Authored flags are independent of tag order, task shape and the
 * schedule's computed critical path. */
export function ganttTaskState(tags: readonly GanttTaskTag[]) {
  return { critical: tags.includes('crit'), active: tags.includes('active'), done: tags.includes('done') }
}
