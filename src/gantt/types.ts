// ============================================================================
// Gantt diagram types — semantic model, calendar, schedule, layout.
//
// Implements docs/design/families/gantt.md (PR #24): the parser produces a source-
// faithful GanttModel; src/gantt/schedule.ts resolves dates/dependencies into
// a GanttSchedule; src/gantt/layout.ts turns the schedule into geometry shared
// by the SVG and ASCII renderers. Renderers never compute dates.
//
// Time representation: integer milliseconds since the Unix epoch, UTC, in
// every module ("EpochMs"). Date-only diagrams use midnight UTC. There is no
// wall-clock read anywhere in the pipeline — `today` must be supplied by the
// caller (GanttClock), per the spec's determinism contract.
// ============================================================================

import type { PositionedDiagram } from '../types.ts'
import type { GanttTodayMarkerStyle } from './today-marker.ts'

declare const epochMsBrand: unique symbol

/** Milliseconds since the Unix epoch, UTC, within the range a Date holds
 *  (±8.64e15 ms, about 271,821 BC to 275,760 AD): every instant a schedule
 *  holds can be shown as a calendar date. Only admitEpochMs makes one. */
export type EpochMs = number & { readonly [epochMsBrand]: true }

/** The latest instant a Date holds; the earliest is its negation. */
export const MAX_EPOCH_MS = 8.64e15

/** An instant, or null when it is not a number within the Date range. */
export function admitEpochMs(value: number): EpochMs | null {
  return Number.isFinite(value) && Math.abs(value) <= MAX_EPOCH_MS ? value as EpochMs : null
}

/** The instant halfway between two instants, which lies between them. */
export function midpointEpochMs(a: EpochMs, b: EpochMs): EpochMs {
  return admitEpochMs(a + (b - a) / 2)!
}

export type GanttTaskTag = 'active' | 'done' | 'crit' | 'milestone' | 'vert'

export type GanttWeekday = 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday'

export type GanttWeekendStart = 'friday' | 'saturday'

/** A calendar token from `excludes`/`includes`: a weekday name, the word
 *  `weekends`, or an explicit date in the diagram's dateFormat. */
export type GanttCalendarToken = { kind: 'weekends' } | { kind: 'weekday'; day: GanttWeekday } | { kind: 'date'; raw: string }

export interface GanttCalendar {
  dateFormat: string
  inclusiveEndDates: boolean
  excludes: GanttCalendarToken[]
  includes: GanttCalendarToken[]
  weekendStart: GanttWeekendStart
  weekStart: GanttWeekday
}

/** Explicit clock input. The pipeline never reads wall-clock time; the today
 *  marker draws only when the caller supplies this value. */
export interface GanttClock {
  /** A date string in the diagram's dateFormat (or ISO YYYY-MM-DD fallback). */
  today?: string
}

export type GanttStartExpr = { kind: 'date'; raw: string } | { kind: 'after'; refs: string[] }

export type GanttEndExpr = { kind: 'date'; raw: string } | { kind: 'duration'; raw: string } | { kind: 'until'; refs: string[] }

export interface GanttModelTask {
  /** Position in source order across all sections (0-based). */
  index: number
  /** Mermaid task id (`:id, start, end`) — referenced by after/until/click. */
  id?: string
  label: string
  tags: GanttTaskTag[]
  /** Undefined start = "begins when the previous task ends" (Mermaid default). */
  start?: GanttStartExpr
  end: GanttEndExpr
  sectionIndex: number
  line: number
}

export interface GanttModelSection {
  /** Undefined label = the implicit section before any `section` line. */
  label?: string
  taskIndexes: number[]
  line?: number
}

export interface GanttClick {
  taskId: string
  action: 'href' | 'call'
  /** The remainder of the click line, verbatim (sanitized at render time). */
  rest: string
  /** An href's target, as read (ganttClickTarget). */
  href?: string
  line: number
}

export type GanttTickUnit = 'millisecond' | 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month'

export interface GanttModel {
  title?: string
  dateFormat: string
  axisFormat?: string
  tickInterval?: { count: number; unit: GanttTickUnit }
  inclusiveEndDates: boolean
  topAxis: boolean
  excludes: GanttCalendarToken[]
  includes: GanttCalendarToken[]
  weekendStart: GanttWeekendStart
  weekStart: GanttWeekday
  /** Parsed `todayMarker` directive, its style admitted. `off` disables the marker even with a clock. */
  todayMarker?: { off: boolean; style?: GanttTodayMarkerStyle }
  sections: GanttModelSection[]
  /** Flat task list in source order; sections index into it. */
  tasks: GanttModelTask[]
  clicks: GanttClick[]
  accTitle?: string
  accDescr?: string
  /** From frontmatter/config (`displayMode: compact` or `gantt.displayMode`). */
  displayMode?: 'compact'
  /** From config `gantt.barHeight`. */
  barHeight?: number
}

// ---- Structured errors ------------------------------------------------------

export type GanttErrorCode = 'GANTT_BAD_DIRECTIVE' | 'GANTT_BAD_TASK' | 'GANTT_BAD_DATE' | 'GANTT_BAD_DURATION' | 'GANTT_DUPLICATE_TASK_ID' | 'GANTT_UNKNOWN_TASK_REF' | 'GANTT_DEPENDENCY_CYCLE' | 'GANTT_NO_START' | 'GANTT_SCHEDULE_OVERFLOW' | 'GANTT_EMPTY'

/** Named, structured Gantt failure: every parse/schedule error carries a code
 *  and, where possible, the 1-based source line. */
export class GanttError extends Error {
  readonly code: GanttErrorCode
  readonly line?: number
  constructor(code: GanttErrorCode, message: string, line?: number) {
    super(`${code}: ${message}`)
    this.name = 'GanttError'
    this.code = code
    this.line = line
  }
}

// ---- Schedule ----------------------------------------------------------------

export interface ScheduledGanttTask {
  index: number
  id?: string
  label: string
  tags: GanttTaskTag[]
  sectionIndex: number
  start: EpochMs
  /** Chain end: where `after` successors and implicit-start followers begin.
   *  Mirrors upstream's `endTime` — the exclusion walk counts excluded days
   *  in (start, end] (mermaid's fixTaskDates; adopted 2026-07, resolving the
   *  `exclude-boundary-model` ledger divergence). */
  end: EpochMs
  /** Drawn-bar end: mirrors upstream's `renderEndTime`. Equals `end` except
   *  when the exclusion walk terminates inside a trailing excluded run — the
   *  bar stops before those days while the chain continues past them.
   *  Always within [start, end]. */
  renderEnd: EpochMs
  /** True when the end came from an explicit date (calendar excludes never
   *  extend it), false when it came from a duration or until ref. */
  manualEnd: boolean
  line: number
}

/** Optional dependency analysis (critical path over `after` edges only).
 *  Computed when the dependency graph is valid; absent when no `after`
 *  dependencies exist (research doc: do not infer a critical path without
 *  dependencies). */
export interface GanttScheduleAnalysis {
  criticalPathTaskIds: string[]
  /** Slack in milliseconds, keyed by Mermaid task id (tasks with ids only). */
  slackByTaskId: Record<string, number>
  projectStart: EpochMs
  projectEnd: EpochMs
  entryTaskIds: string[]
  sinkTaskIds: string[]
}

export interface GanttSchedule {
  tasks: ScheduledGanttTask[]
  /** Inclusive time range covering every task and vert marker. */
  timeMin: EpochMs
  timeMax: EpochMs
  /** True when dateFormat carries no time-of-day tokens. */
  dateOnly: boolean
  /** Resolved clock instant, when the caller supplied one and todayMarker is not off. */
  today?: EpochMs
  analysis?: GanttScheduleAnalysis
  /** Day predicate for exclude shading; pure function of the calendar. */
  isExcludedDay: (dayStart: number) => boolean
}

// ---- Layout -------------------------------------------------------------------

export interface GanttTick {
  time: EpochMs
  x: number
  label: string
  labelBlock?: import('../shared/prepared-text.ts').PixelTextBlock
}

export interface GanttBarLayout {
  /** Final task-label anchor, shared by drawing and quality projection. */
  labelPosition?: { x: number; y: number; anchor: 'start' | 'end' }
  taskIndex: number
  id?: string
  label: string
  tags: GanttTaskTag[]
  /** Index into GanttLayoutResult.sections (band index), NOT the model
   *  section index — empty implicit sections are skipped in the layout. */
  sectionIndex: number
  x: number
  y: number
  w: number
  h: number
  /** Diamond center for milestone tasks (start/end midpoint). */
  milestoneX?: number
  rowIndex: number
  start: EpochMs
  /** Bar-end instant (ScheduledGanttTask.renderEnd — the drawn extent). */
  end: EpochMs
  /** Wrapped label-column lines (family-elevation-plan §Gantt item 5): set
   *  only when the label exceeded the column budget and wrapped to 2+ lines
   *  (standard mode). Text-transform is ALREADY applied — renderers draw
   *  these verbatim. Absent = single line, current rendering. */
  labelLines?: readonly string[]
  labelBlock?: import('../shared/prepared-text.ts').PixelTextBlock
}

export interface GanttSectionBand {
  label?: string
  y: number
  h: number
  rowStart: number
  rowEnd: number
  /** Wrapped section-header lines (same contract as GanttBarLayout.labelLines). */
  labelLines?: readonly string[]
  labelBlock?: import('../shared/prepared-text.ts').PixelTextBlock
}

/** A merged run of excluded calendar days, shaded behind the bars
 *  (family-elevation-plan §Gantt item 2; upstream draws these by default).
 *  Derived from the SAME schedule.isExcludedDay predicate the duration walk
 *  uses — one calendar, two consumers. */
export interface GanttExcludedBand {
  x: number
  w: number
  /** Clipped-to-range instants ([timeMin, timeMax]) the band covers. */
  start: EpochMs
  end: EpochMs
}

export interface GanttVertLayout {
  taskIndex: number
  label: string
  x: number
  time: EpochMs
  labelBlock?: import('../shared/prepared-text.ts').PixelTextBlock
}

export interface GanttRowLayout {
  /** Bars stacked in this row (one per task; >1 only in compact mode). */
  barIndexes: number[]
  sectionIndex: number
  y: number
  h: number
}

export interface GanttDependencyLink {
  /** Model task indexes (GanttModelTask.index / ScheduledGanttTask.index). */
  fromTaskIndex: number
  toTaskIndex: number
  /** `after` edges point ref → task; `until` edges point task → ref. */
  kind: 'after' | 'until'
  /** True when this is a binding `after` edge between two critical-path tasks
   *  (GanttScheduleAnalysis; zero slack, predecessor end == successor start). */
  critical: boolean
}

/**
 * A routed dependency connector (the opt-in `gantt.dependencyArrows` render
 * option; family-elevation-plan §Gantt item 1). Deterministic orthogonal
 * elbow route from the predecessor bar's end to the successor bar's start.
 * Invariants (tested): the first point touches the from-bar, the last point
 * touches the to-bar, and no segment crosses ANY bar's interior — the router
 * jogs through row gutters and the corridor just left of the plot instead.
 */
export interface GanttDependencyLayout extends GanttDependencyLink {
  /** Orthogonal polyline in layout coordinates. */
  points: Array<{ x: number; y: number }>
  /** Direction the arrowhead points where the route meets the successor. */
  arrowDir: 'right' | 'down' | 'up'
}

export interface GanttLayoutResult extends PositionedDiagram {
  emptyLabel?: import('../shared/prepared-text.ts').PixelTextBlock
  title?: string
  titleBlock?: import('../shared/prepared-text.ts').PixelTextBlock
  titleY?: number
  width: number
  height: number
  plot: { x: number; y: number; w: number; h: number }
  labelColumnWidth: number
  rows: GanttRowLayout[]
  sections: GanttSectionBand[]
  bars: GanttBarLayout[]
  /** Each task's link (ganttTaskLinks) that drawableLinkTarget passes, keyed
   * by task index. Callbacks never enter output. */
  links: Array<{ taskIndex: number; href: string }>
  verts: GanttVertLayout[]
  ticks: GanttTick[]
  /** Routed after/until connectors — always present on direct layouts,
   *  drawn only under the `gantt.dependencyArrows` render option. */
  dependencies: GanttDependencyLayout[]
  /** Model task indexes on the critical path (from GanttScheduleAnalysis);
   *  drawn emphasized only under the `gantt.criticalPath` render option. */
  criticalTaskIndexes: number[]
  /** Excluded-day shading bands (default-on, upstream parity). Empty when the
   *  model has no excludes or the dateFormat is time-bearing. */
  excludedBands: GanttExcludedBand[]
  topAxis: boolean
  todayX?: number
  /** The admitted `todayMarker` style; applied only when the marker draws. */
  todayMarkerStyle?: GanttTodayMarkerStyle
  timeMin: EpochMs
  timeMax: EpochMs
  dateOnly: boolean
  compact: boolean
  barHeight: number
}

/** The graphical hook may retain just the links when no arrows are drawn.
 * Plain data survives cache copies and can be routed if repainted later. */
export type GanttDrawingLayout = Omit<GanttLayoutResult, 'dependencies'> & {
  dependencies: GanttDependencyLayout[] | { links: GanttDependencyLink[] }
}
