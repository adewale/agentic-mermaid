import { dependencyTerminalLead, dependencyStrokeWidth } from './dependency-paint.ts'
import { routeOrthogonal, type RouterDirection } from '../layout/orthogonal-router.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
// ============================================================================
// Gantt layout — schedule → deterministic geometry (docs/design/families/gantt.md §4).
//
// One layout model feeds both renderers: the SVG renderer consumes the pixel
// geometry directly; the ASCII renderer reuses tick *selection* (the resolved
// tick instants) and the row model with its own column math. Bars never
// leave the plot area; `vert` markers consume no task row; compact mode packs
// non-overlapping tasks of a section into shared rows deterministically
// (first-fit by source order).
// ============================================================================

import { breakLineTags } from '../multiline-utils.ts'
import { charAdvanceEm } from '../text-metrics.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { type PixelTextBlock, preparePixelText } from '../shared/prepared-text.ts'
import type { RenderStyleDefaults, ResolvedRenderStyle } from '../styles.ts'
import { resolveRenderStyle, STROKE_WIDTHS } from '../styles.ts'
import type { RenderOptions } from '../types.ts'
import { DAY_MS, dayOfWeek, formatGanttInstant, ganttDependencyEdges, startOfDay, WEEKDAY_INDEX } from './schedule.ts'
import { groupGanttTasksBySection } from './task-groups.ts'
import { admitEpochMs, type EpochMs, type GanttBarLayout, type GanttDependencyLayout, type GanttDependencyLink, type GanttDrawingLayout, type GanttExcludedBand, type GanttLayoutResult, type GanttModel, type GanttRowLayout, type GanttSchedule, type GanttSectionBand, type GanttTick, type GanttTickUnit, type GanttVertLayout } from './types.ts'

export const GANTT_MAX_TICKS = 120

/**
 * Width budget (px of text) for the left label column (family-elevation-plan
 * §Gantt item 5; upstream #6946/#2886). Labels measuring wider wrap via the
 * SHARED measured-pixel machinery (src/shared/prepared-text.ts — the journey
 * extraction, no fourth wrap fork); labels at or under the budget render
 * byte-identically to previous releases. 220px holds every mermaid-docs
 * corpus gantt label (max ≈ 201px) on one line.
 */
export const GANTT_LABEL_WRAP_BUDGET = 220

/** Excluded-day shading walks at most this many days; absurd ranges skip
 *  shading entirely rather than emit thousands of rects (same order as the
 *  scheduler's MAX_CALENDAR_STEPS bound). */
const GANTT_MAX_SHADED_DAYS = 10_000

/** Clearance kept between the canvas edge and axis text that reaches it. */
const GANTT_EDGE_GAP = 2

/** Compact mode: space between a label and what its own task draws, and the
 *  clearance it keeps from anything else in its lane. */
const COMPACT_LABEL_GAP = 6
const COMPACT_LABEL_CLEARANCE = 4

export interface GanttLayoutOptions {
  /** Total drawing width; the plot shrinks to fit. */
  width?: number
  compact?: boolean
  barHeight?: number
  /** Resolved clock instant (schedule.today). */
  today?: EpochMs
  /** Render options whose style roles affect label and axis geometry. */
  renderOptions?: RenderOptions
  /** Request-boundary face metrics, kept separate from public RenderOptions. */
  styleFace?: Readonly<InternalStyleFace>
}

const GL = {
  plotWidth: 600,
  padding: 16,
  titleHeight: 34,
  axisHeight: 24,
  rowGap: 8,
  sectionGap: 6,
  barHeight: 22,
  labelGap: 12,
  labelFontSize: 13,
  sectionFontSize: 13,
} as const

export const GANTT_STYLE_DEFAULTS: RenderStyleDefaults = {
  nodeLabelFontSize: GL.labelFontSize,
  edgeLabelFontSize: 11,
  groupHeaderFontSize: GL.sectionFontSize,
  nodeLabelFontWeight: 500,
  edgeLabelFontWeight: 500,
  groupHeaderFontWeight: 600,
  nodePaddingX: 0,
  nodePaddingY: 0,
  nodeLineWidth: STROKE_WIDTHS.innerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: 0,
  groupPaddingY: 0,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

const TICK_UNIT_MS: Record<GanttTickUnit, number> = {
  millisecond: 1,
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS, // month ticks step by calendar months; this is the sizing estimate
}

// Auto-tick candidates: (stepMs, defaultFormat) pairs from minutes to years.
const AUTO_TICKS: Array<{ unit: GanttTickUnit; count: number; format: string }> = [
  { unit: 'minute', count: 1, format: '%H:%M' },
  { unit: 'minute', count: 15, format: '%H:%M' },
  { unit: 'hour', count: 1, format: '%H:%M' },
  { unit: 'hour', count: 6, format: '%H:%M' },
  { unit: 'day', count: 1, format: '%m-%d' },
  { unit: 'week', count: 1, format: '%m-%d' },
  { unit: 'week', count: 2, format: '%m-%d' },
  { unit: 'month', count: 1, format: '%b %Y' },
  { unit: 'month', count: 3, format: '%b %Y' },
  { unit: 'month', count: 12, format: '%Y' },
]

interface TickPlan {
  unit: GanttTickUnit
  count: number
  format: string
}

export function resolveGanttRenderStyle(options: RenderOptions = {}, styleFace?: Readonly<InternalStyleFace>): ResolvedRenderStyle {
  return resolveRenderStyle(options, GANTT_STYLE_DEFAULTS, styleFace)
}

export function ganttTitleFontSize(style: ResolvedRenderStyle): number {
  return Math.max(17, style.groupHeaderFontSize)
}

export function ganttTitleFontWeight(style: ResolvedRenderStyle): number {
  return Math.max(style.groupHeaderFontWeight, 600)
}

export function ganttTitleY(style: ResolvedRenderStyle): number {
  const titleHeight = ganttTitleHeight(style)
  // dominant-baseline="middle" follows the font's x-height; tall accent and
  // fallback ascenders can reach a full em above it. Keep the legacy 17px
  // title position, then reserve an em plus breathing room as type grows.
  return Math.max(titleHeight === GL.titleHeight ? 18 : titleHeight / 2, ganttTitleFontSize(style) + 1)
}

export function ganttAxisLabelOffset(style: ResolvedRenderStyle): number {
  return Math.max(10, style.edgeLabelFontSize * 0.75)
}

export function ganttMeasureTextWidth(text: string, fontSize: number, fontWeight: number, letterSpacing = 0): number {
  return preparePixelText(text, { display: 'literal', fontSize, fontWeight, letterSpacing }).width
}

function ganttTitleHeight(style: ResolvedRenderStyle): number {
  return Math.max(GL.titleHeight, Math.ceil(ganttTitleFontSize(style) * 1.5) + 8)
}

function ganttAxisHeight(style: ResolvedRenderStyle): number {
  return Math.max(GL.axisHeight, Math.ceil(ganttAxisLabelOffset(style) + style.edgeLabelFontSize * 0.65 + 4))
}

function ganttRowHeight(style: ResolvedRenderStyle, barHeight: number): number {
  const labelLineHeight = Math.max(style.nodeLabelFontSize, style.groupHeaderFontSize) * 1.3
  return Math.ceil(Math.max(barHeight, labelLineHeight)) + GL.rowGap
}

/**
 * Pick the tick plan: the explicit `tickInterval` when it stays under the
 * GANTT_MAX_TICKS bound (mermaid PR #7197 regression: tiny intervals must not
 * generate unbounded ticks), otherwise the smallest auto candidate that fits.
 */
export function planTicks(schedule: GanttSchedule, model: GanttModel, targetTicks = 8): TickPlan {
  const span = schedule.timeMax - schedule.timeMin
  if (model.tickInterval) {
    const step = TICK_UNIT_MS[model.tickInterval.unit] * model.tickInterval.count
    if (span / step <= GANTT_MAX_TICKS) {
      return { ...model.tickInterval, format: model.axisFormat ?? defaultFormatFor(model.tickInterval.unit) }
    }
  }
  for (const cand of AUTO_TICKS) {
    const step = TICK_UNIT_MS[cand.unit] * cand.count
    if (span / step <= targetTicks) {
      return { unit: cand.unit, count: cand.count, format: model.axisFormat ?? cand.format }
    }
  }
  const last = AUTO_TICKS[AUTO_TICKS.length - 1]!
  // Beyond the largest candidate: scale year ticks up until bounded.
  let count = last.count
  while (span / (TICK_UNIT_MS.month * count) > GANTT_MAX_TICKS) count *= 2
  return { unit: 'month', count, format: model.axisFormat ?? last.format }
}

function defaultFormatFor(unit: GanttTickUnit): string {
  switch (unit) {
    case 'millisecond':
    case 'second':
      return '%H:%M:%S'
    case 'minute':
    case 'hour':
      return '%H:%M'
    case 'day':
    case 'week':
      return '%m-%d'
    case 'month':
      return '%b %Y'
  }
}

/** First tick instant at or before timeMin, aligned to the unit (weeks align
 *  to the model's weekStart; months to the 1st; days to midnight UTC), or
 *  timeMin where that instant is before the Date range. */
function alignTickStart(timeMin: EpochMs, plan: TickPlan, weekStart: number): EpochMs {
  const aligned = (): number => {
    if (plan.unit === 'week') {
      let t: number = startOfDay(timeMin)
      let steps = 0
      while (dayOfWeek(t) !== weekStart && steps++ < 7) t -= DAY_MS
      return t
    }
    if (plan.unit === 'month') {
      const d = new Date(timeMin)
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
    }
    if (plan.unit === 'day') return startOfDay(timeMin)
    const step = TICK_UNIT_MS[plan.unit] * plan.count
    return Math.floor(timeMin / step) * step
  }
  return admitEpochMs(aligned()) ?? timeMin
}

/** The tick after `t`, or null past the Date range. */
function nextTick(t: EpochMs, plan: TickPlan): EpochMs | null {
  if (plan.unit === 'month') {
    const d = new Date(t)
    return admitEpochMs(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + plan.count, 1))
  }
  return admitEpochMs(t + TICK_UNIT_MS[plan.unit] * plan.count)
}

/**
 * Resolve the tick instants for a schedule (shared by SVG and ASCII).
 * Bounded by GANTT_MAX_TICKS regardless of inputs.
 */
export function resolveTicks(schedule: GanttSchedule, model: GanttModel, targetTicks = 8): Array<{ time: EpochMs; label: string }> {
  if (schedule.tasks.length === 0) return []
  const plan = planTicks(schedule, model, targetTicks)
  const weekStart = WEEKDAY_INDEX[model.weekStart]
  const out: Array<{ time: EpochMs; label: string }> = []
  let t: EpochMs | null = alignTickStart(schedule.timeMin, plan, weekStart)
  let guard = 0
  while (t !== null && t <= schedule.timeMax && guard++ <= GANTT_MAX_TICKS) {
    if (t >= schedule.timeMin) out.push({ time: t, label: formatGanttInstant(t, plan.format) })
    t = nextTick(t, plan)
  }
  // A coarse explicit interval over a short span (e.g. `tickInterval 1month`
  // on a 2-day chart) can leave zero in-range ticks; an axis must never be
  // empty, so fall back to a single tick at the range start.
  if (out.length === 0) {
    out.push({ time: schedule.timeMin, label: formatGanttInstant(schedule.timeMin, plan.format) })
  }
  return out
}

/** A resolved tick with its axis label prepared in the axis type. */
interface GanttTickLabel { time: EpochMs; label: string; block: PixelTextBlock }

/** The advance an axis label's glyphs are drawn at, centered on its tick (an
 * SVG textLength); the measured width also holds the estimate's padding,
 * which stays as space beside them. */
function drawnLabelAdvance(block: PixelTextBlock): number {
  return Math.max(0, ...block.lineBlocks.map(line => line.glyphWidth ?? line.width))
}

/**
 * The ticks an axis draws: every stride-th resolved tick from the first, at
 * the smallest stride where each drawn label, centered on its tick at `xOf`,
 * clears the next drawn label by `gap`. A single label always fits.
 */
function thinGanttTickLabels(ticks: readonly GanttTickLabel[], xOf: (time: EpochMs) => number, gap: number): GanttTickLabel[] {
  for (let stride = 1; stride < ticks.length; stride++) {
    const kept = ticks.filter((_, index) => index % stride === 0)
    const clear = kept.every((tick, index) => {
      const prev = kept[index - 1]
      return !prev || xOf(tick.time) - xOf(prev.time) >= (drawnLabelAdvance(prev.block) + drawnLabelAdvance(tick.block)) / 2 + gap
    })
    if (clear) return kept
  }
  return ticks.slice(0, 1)
}

/** One way a task can occupy its lane: the horizontal extent it claims. */
export interface CompactLaneExtent { start: number; end: number }

/** Interval lane packing (one extent per task), as the terminal renderer
 * packs time spans: each task's lane, by packCompactLaneExtents' rule. */
export function packCompactLanes(tasks: readonly CompactLaneExtent[]): number[] {
  return packCompactLaneExtents(tasks.map(task => [task])).map(placed => placed.lane)
}

/**
 * Compact-mode lane packing: within one section, tasks (source order) go to
 * the first lane whose latest end is <= the start of one of the task's
 * extents. A task offers its extents in preference order (layout offers its
 * label left of what it draws, then right of it) and takes the first that
 * fits the chosen lane. Deterministic and overlap-free by construction.
 * Layout packs the extents tasks DRAW (pixels), not their time spans: a
 * milestone's diamond reaches barHeight/2 past its instant on both sides, and
 * a label beside a bar claims its width.
 */
export function packCompactLaneExtents(tasks: ReadonlyArray<readonly CompactLaneExtent[]>): Array<{ lane: number; extent: number }> {
  const laneEnds: number[] = []
  const placed: Array<{ lane: number; extent: number }> = []
  let base = 0
  let minimumEnd: number[] | undefined
  const firstLane = (start: number): number => {
    if (!minimumEnd) return laneEnds.findIndex(end => end <= start)
    if (!(minimumEnd[1]! <= start)) return -1
    // Descend left first: choosing the smallest end would change first-fit.
    let node = 1
    while (node < base) node = minimumEnd[node * 2]! <= start ? node * 2 : node * 2 + 1
    return node - base
  }
  for (const extents of tasks) {
    let lane = laneEnds.length
    for (const extent of extents) {
      const fit = firstLane(extent.start)
      if (fit !== -1 && fit < lane) lane = fit
    }
    const addedLane = lane === laneEnds.length
    const extent = Math.max(0, extents.findIndex(e => addedLane || laneEnds[lane]! <= e.start))
    laneEnds[lane] = extents[extent]!.end
    placed.push({ lane, extent })

    if (minimumEnd && laneEnds.length <= base) {
      let node = base + lane
      minimumEnd[node] = laneEnds[lane]!
      while ((node >>= 1) > 0) minimumEnd[node] = Math.min(minimumEnd[node * 2]!, minimumEnd[node * 2 + 1]!)
    } else if (minimumEnd || (addedLane && laneEnds.length === 33 && placed.length < tasks.length
      && tasks.every(task => task.every(e => Number.isFinite(e.start) && Number.isFinite(e.end))))) {
      // Activate only above 32 lanes, after checking future tasks too.
      // Thereafter grow only when a newly assigned lane exceeds capacity.
      // Rebuilding from assigned ends includes this task's update.
      base = base === 0 ? 64 : base * 2
      minimumEnd = new Array<number>(base * 2).fill(Infinity)
      for (let i = 0; i < laneEnds.length; i++) minimumEnd[base + i] = laneEnds[i]!
      for (let node = base - 1; node > 0; node--) {
        minimumEnd[node] = Math.min(minimumEnd[node * 2]!, minimumEnd[node * 2 + 1]!)
      }
    }
  }
  return placed
}

// ---- Dependency connector routing (family-elevation-plan §Gantt item 1) ------
//
// Deterministic orthogonal routes from each predecessor bar's end to its
// successor bar's start, computed here (never in the renderer) so both the SVG
// overlay and the invariant tests consume the same geometry. Gantt supplies the
// ports and the corridors; the shared router finds the route. Runs follow the
// corridors only: the gutter midlines between row bands (which contain no
// bars), the columns a stub beside each bar, and the escape corridor just left
// of the plot (x = plot.x - GANTT_DEP_STUB, always clear because bars never
// start left of plot.x, and the label column keeps a labelGap > stub margin).
// The router never crosses a bar interior; a connector with no clear route is
// not emitted.

/** Stub length for connector exits/entries, and the escape-corridor inset. */
export const GANTT_DEP_STUB = 8
const DEP_EPS = 1e-6

interface DepPoint {
  x: number
  y: number
}
interface DepAnchor {
  rect: Rectangle
  /** Milestone diamond center — top/bottom exits/entries aim at the tip. */
  tipX?: number
}

/** What a bar draws: a milestone's diamond around its center, otherwise its
 *  bar. Labels and dependency routes keep clear of this, not of the task's
 *  time span, which a milestone's diamond can overhang. */
function drawnBarRect(bar: GanttBarLayout): Rectangle {
  if (bar.milestoneX !== undefined) return rectangleFromSize(bar.milestoneX - bar.h / 2, bar.y, bar.h, bar.h)
  return rectangleFromSize(bar.x, bar.y, bar.w, bar.h)
}

/** The corridors: gutter midlines between consecutive row bands (and between
 *  the plot edges and the outer bands), the columns a stub beside each bar,
 *  and the escape corridor, all inside the plot band. */
function depCorridors(rows: GanttRowLayout[], obstacles: Rectangle[], plot: Rectangle, stub: number): { x: number[]; y: number[] } {
  const bands = rows.map(r => ({ y: r.y, h: r.h })).sort((a, b) => a.y - b.y)
  const y = bands.map((band, i) => ((i > 0 ? bands[i - 1]!.y + bands[i - 1]!.h : plot.y) + band.y) / 2)
  if (bands.length) y.push((bands.at(-1)!.y + bands.at(-1)!.h + plot.y + plot.height) / 2)
  const lo = plot.x - GANTT_DEP_STUB, hi = plot.right + GANTT_DEP_STUB
  const x = [lo, ...obstacles.flatMap(r => [r.x - stub, r.right + stub]).map(value => Math.max(lo, Math.min(hi, value)))]
  return { x, y }
}

const DEP_ARROW: Record<RouterDirection, 'right' | 'down' | 'up' | undefined> = { E: 'right', S: 'down', N: 'up', W: undefined }

function routeDependency(from: DepAnchor, to: DepAnchor, obstacles: Rectangle[], corridors: { x: number[]; y: number[] }, stub = GANTT_DEP_STUB): { points: DepPoint[]; arrowDir: 'right' | 'down' | 'up' } | null {
  const S = stub
  const fr = from.rect
  const tr = to.rect
  // Ports in order of preference: off the bar end at row center, else
  // straight down or up from the bar's own bottom or top; into the
  // successor's start at row center, else through its own top or bottom.
  const exitX = from.tipX ?? (fr.width >= 2 * S ? fr.right - S : fr.x + fr.width / 2)
  const enterX = to.tipX ?? (tr.width >= 2 * S ? tr.x + S : tr.x + tr.width / 2)
  const starts = [
    { start: { x: fr.right, y: fr.y + fr.height / 2 }, exit: 'E' as const, stub: S },
    { start: { x: exitX, y: fr.bottom }, exit: 'S' as const, stub: 0 },
    { start: { x: exitX, y: fr.y }, exit: 'N' as const, stub: 0 },
  ]
  const ends = [
    { end: { x: tr.x, y: tr.y + tr.height / 2 }, entry: 'E' as const, stub: S },
    { end: { x: enterX, y: tr.y }, entry: 'S' as const, stub: 0 },
    { end: { x: enterX, y: tr.bottom }, entry: 'N' as const, stub: 0 },
  ]
  // The pairing whose route has the fewest bends, then the shortest, wins;
  // ties keep the earlier preference. A route with at most one bend ends the
  // search: a later pairing could save at most that bend. A later pairing's
  // search gives up once it cannot beat the best so far (the router's cost
  // leaves out the stubs).
  // A port inside another bar (bars drawn wider than their time overlap in
  // compact mode) would start or end the connector in that bar's interior.
  const buried = (p: DepPoint) => obstacles.some(b => p.x > b.x + DEP_EPS && p.x < b.right - DEP_EPS && p.y > b.y + DEP_EPS && p.y < b.bottom - DEP_EPS)
  let best: { points: DepPoint[]; arrowDir: 'right' | 'down' | 'up'; cost: number } | null = null
  search: for (const start of starts) for (const end of ends) {
    if (best && best.cost < 2e4) break search
    if (buried(start.start) || buried(end.end)) continue
    const route = routeOrthogonal({
      start: start.start, end: end.end, exit: start.exit, entry: end.entry, stub: [start.stub, end.stub],
      obstacles, clearance: 0, channels: corridors, channelsOnly: true,
      ...(best ? { costLimit: best.cost - start.stub - end.stub } : {}),
    })
    if (!route) continue
    let cost = (route.length - 2) * 1e4
    for (let i = 1; i < route.length; i++) cost += Math.abs(route[i]!.x - route[i - 1]!.x) + Math.abs(route[i]!.y - route[i - 1]!.y)
    if (!best || cost < best.cost) best = { points: route.map(point => ({ x: point.x, y: point.y })), arrowDir: DEP_ARROW[end.entry]!, cost }
  }
  return best && { points: best.points, arrowDir: best.arrowDir }
}

function dependencyLinks(model: GanttModel, schedule: GanttSchedule, critIds: ReadonlySet<string>): GanttDependencyLink[] {
  return ganttDependencyEdges(model).map(edge => {
    const fromTask = schedule.tasks[edge.from]!
    const toTask = schedule.tasks[edge.to]!
    // A connector is critical when it is a BINDING after-edge between two
    // critical-path tasks: the successor starts exactly at this predecessor's
    // end (with several `after` refs only the latest end binds).
    const critical = edge.kind === 'after' && fromTask.id !== undefined && toTask.id !== undefined && critIds.has(fromTask.id) && critIds.has(toTask.id) && fromTask.end === toTask.start
    return { fromTaskIndex: edge.from, toTaskIndex: edge.to, kind: edge.kind, critical }
  })
}

function routeGanttDependencies(links: GanttDependencyLink[], bars: GanttBarLayout[], rows: GanttRowLayout[], plot: Rectangle, arrows?: { lineWidth: number; criticalPath: boolean }): GanttDependencyLayout[] {
  if (links.length === 0) return []
  const obstacles = bars.map(drawnBarRect)
  const anchors = new Map(bars.map((bar, i) => [bar.taskIndex, { rect: obstacles[i]!, tipX: bar.milestoneX }]))
  const corridors = new Map<number, ReturnType<typeof depCorridors>>()
  const out: GanttDependencyLayout[] = []
  for (const link of links) {
    const from = anchors.get(link.fromTaskIndex), to = anchors.get(link.toTaskIndex)
    if (!from || !to) continue // vert tasks render as markers, not bars — nothing to anchor
    const stub = arrows ? dependencyTerminalLead(dependencyStrokeWidth(arrows.lineWidth, arrows.criticalPath && link.critical)) : GANTT_DEP_STUB
    if (!corridors.has(stub)) corridors.set(stub, depCorridors(rows, obstacles, plot, stub))
    const route = routeDependency(from, to, obstacles, corridors.get(stub)!, stub)
    if (route) out.push({ ...link, ...route })
  }
  return out
}

/** Repainting an arrow-off drawing uses the same default stub as its
 * original direct layout, regardless of the later paint options. */
export function ganttDependencyRoutes({ dependencies, bars, rows, plot }: GanttDrawingLayout): GanttDependencyLayout[] {
  return Array.isArray(dependencies) ? dependencies
    : routeGanttDependencies(dependencies.links, bars, rows, rectangleFromSize(plot.x, plot.y, plot.w, plot.h))
}

/** A column label wrapped to the budget: transformed display lines plus the
 *  widest measured line. Single-line results keep `lines.length === 1` and the
 *  exact pre-wrap measurement, so unwrapped charts stay byte-identical. */
interface WrappedColumnLabel {
  lines: readonly string[]
  width: number
  block: PixelTextBlock
}

function wrapColumnLabel(raw: string, transform: ResolvedRenderStyle['nodeTextTransform'], fontSize: number, fontWeight: number, letterSpacing: number): WrappedColumnLabel {
  const block = preparePixelText(raw, {
    display: 'literal',
    transform,
    fontSize,
    fontWeight,
    letterSpacing,
    maxWidth: GANTT_LABEL_WRAP_BUDGET,
  })
  return { lines: [...block.lines], width: block.width, block }
}

export function layoutGantt(model: GanttModel, schedule: GanttSchedule, options?: GanttLayoutOptions): GanttLayoutResult
export function layoutGantt(model: GanttModel, schedule: GanttSchedule, options: GanttLayoutOptions, consumer: 'drawing'): GanttDrawingLayout
export function layoutGantt(model: GanttModel, schedule: GanttSchedule, options: GanttLayoutOptions = {}, consumer?: 'drawing'): GanttDrawingLayout {
  const style = resolveGanttRenderStyle(options.renderOptions, options.styleFace)
  const compact = options.compact ?? model.displayMode === 'compact'
  const emptyLabel = schedule.tasks.length === 0 ? preparePixelText('No tasks scheduled', { fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, transform: style.nodeTextTransform, letterSpacing: style.nodeLetterSpacing }) : undefined
  const barHeight = options.barHeight ?? model.barHeight ?? GL.barHeight
  let rowH = ganttRowHeight(style, barHeight)

  const vertTasks = schedule.tasks.filter(t => t.tags.includes('vert'))
  const rowTasks = schedule.tasks.filter(t => !t.tags.includes('vert'))
  const rowTasksBySection = groupGanttTasksBySection(rowTasks)

  // ---- label column ---------------------------------------------------------
  // Standard mode wraps task labels to the column budget (item 5); compact
  // mode keeps single-line labels because they sit BESIDE bars in the plot,
  // not in the column. Section headers live in the column in both modes.
  const taskWraps = new Map<number, WrappedColumnLabel>()
  const sectionWraps = new Map<number, WrappedColumnLabel>()
  let labelColumnWidth = 0
  for (const t of rowTasks) {
    if (compact) {
      const block = preparePixelText(t.label, { display: 'literal', transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing })
      taskWraps.set(t.index, { lines: block.lines, width: block.width, block })
      labelColumnWidth = Math.max(labelColumnWidth, block.width)
    } else {
      const wrapped = wrapColumnLabel(t.label, style.nodeTextTransform, style.nodeLabelFontSize, style.nodeLabelFontWeight, style.nodeLetterSpacing)
      taskWraps.set(t.index, wrapped)
      labelColumnWidth = Math.max(labelColumnWidth, wrapped.width)
    }
  }
  for (let si = 0; si < model.sections.length; si++) {
    const s = model.sections[si]!
    if (s.label) {
      // Upstream breaks a section title at `<br>` (its task text stays literal).
      const wrapped = wrapColumnLabel(breakLineTags(s.label), style.groupTextTransform, style.groupHeaderFontSize, style.groupHeaderFontWeight, style.groupLetterSpacing)
      sectionWraps.set(si, wrapped)
      labelColumnWidth = Math.max(labelColumnWidth, wrapped.width)
    }
  }
  labelColumnWidth = Math.ceil(labelColumnWidth) + Math.max(GL.labelGap, options.renderOptions?.gantt?.dependencyArrows ? dependencyTerminalLead(dependencyStrokeWidth(style.lineWidth, options.renderOptions.gantt.criticalPath === true)) + 4 : 0)
  if (compact) rowH = Math.max(rowH, ...[...taskWraps.values()].map(label => Math.ceil(label.block.height) + GL.rowGap))
  const vertBlocks = new Map(vertTasks.map(task => [task.index, preparePixelText(task.label, { display: 'literal', transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: Math.max(style.edgeLabelFontWeight, 600), letterSpacing: style.edgeLetterSpacing })]))

  // ---- canvas width -----------------------------------------------------------
  // Axis labels are centered on their ticks, so a tick at (or near) the end of
  // the range reaches past the plot by up to half its label; the right margin
  // grows to hold it. A title wider than the chart widens the canvas.
  const span = Math.max(1, schedule.timeMax - schedule.timeMin)
  const tickLabels = resolveTicks(schedule, model).map(tick => ({ ...tick, block: preparePixelText(tick.label, { display: 'literal', transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing }) }))
  const tickOverhang = (labels: readonly GanttTickLabel[], plotW: number): number =>
    Math.max(
      0,
      ...labels.map(tick => {
        const half = tick.block.width / 2
        return half - ((schedule.timeMax - tick.time) / span) * plotW
      }),
    )
  const plotX = GL.padding + labelColumnWidth
  const naturalWidth = options.width ?? GL.padding * 2 + labelColumnWidth + GL.plotWidth
  const titleBlock = model.title
    ? preparePixelText(model.title, {
        display: 'literal',
        transform: style.groupTextTransform,
        fontSize: ganttTitleFontSize(style),
        fontWeight: ganttTitleFontWeight(style),
        letterSpacing: style.groupLetterSpacing,
        ...(options.width === undefined ? {} : { maxWidth: Math.max(1, options.width - GL.padding * 2) }),
      })
    : undefined
  const titleWidth = titleBlock?.width ?? 0
  const titleExtraHeight = titleBlock ? titleBlock.height - titleBlock.lineHeight : 0
  const frame = (labels: readonly GanttTickLabel[]) => {
    const rightPadding = Math.max(GL.padding, Math.ceil(tickOverhang(labels, Math.max(120, naturalWidth - plotX - GL.padding)) + GANTT_EDGE_GAP))
    const width = options.width ?? Math.max(naturalWidth + rightPadding - GL.padding, Math.ceil(titleWidth) + GL.padding * 2)
    return { width, plotW: Math.max(120, width - plotX - rightPadding) }
  }
  // Every axis label the plot draws clears its drawn neighbours by a space of
  // its own type (the terminal axis keeps one blank cell): too many ticks for
  // the plot's width, or type a look enlarges, draws every stride-th tick.
  // Fewer labels only narrow the right margin, which widens the plot and
  // with it every gap between the ticks kept.
  const axisLabelGap = charAdvanceEm(' ', style.edgeLabelFontWeight) * style.edgeLabelFontSize + Math.max(0, style.edgeLetterSpacing)
  const allTicksFrame = frame(tickLabels)
  const drawnTickLabels = thinGanttTickLabels(tickLabels, time => ((time - schedule.timeMin) / span) * allTicksFrame.plotW, axisLabelGap)
  const { width, plotW } = drawnTickLabels.length === tickLabels.length ? allTicksFrame : frame(drawnTickLabels)

  const titleH = titleBlock ? Math.max(ganttTitleHeight(style) + titleExtraHeight, titleBlock.height) : 0
  const axisH = ganttAxisHeight(style)
  const topAxisH = model.topAxis ? axisH : 0
  const vertExtra = Math.max(0, ...[...vertBlocks.values()].map(block => (block.height - block.lineHeight) / 2))
  const plotY = GL.padding + titleH + topAxisH + vertExtra

  const xOf = (t: number): number => plotX + ((t - schedule.timeMin) / span) * plotW

  // ---- rows + bars (vert tasks never consume a row) --------------------------
  const bars: GanttBarLayout[] = []
  const rows: GanttRowLayout[] = []
  const sections: GanttSectionBand[] = []
  let y = plotY

  // Label-aware row advance (item 5): a wrapped label draws its first line at
  // the bar's vertical center and the rest below, so the row must advance far
  // enough for the block to clear the next row. Single-line rows keep the
  // uniform rowH by construction (bh/2 + lh/2 <= max(bh, lh) always).
  const rowAdvance = (lineCount: number, lineHeight: number): number => Math.max(rowH, Math.ceil(barHeight / 2 + (lineCount - 0.5) * lineHeight) + GL.rowGap)
  const taskLineHeight = Math.max(style.nodeLabelFontSize * 1.3, ...[...taskWraps.values()].map(label => label.block.lineHeight))
  const sectionLineHeight = Math.max(style.groupHeaderFontSize * 1.3, ...[...sectionWraps.values()].map(label => label.block.lineHeight))

  for (let si = 0; si < model.sections.length; si++) {
    const section = model.sections[si]!
    const sectionTasks = rowTasksBySection.get(si) ?? []
    if (sectionTasks.length === 0 && section.label === undefined) continue
    // Bars/rows reference the BAND index in the emitted sections array (empty
    // implicit sections are skipped, so it can differ from the model index).
    const bandIndex = sections.length
    const bandStartY = y
    const rowStart = rows.length
    const sectionLines = sectionWraps.get(si)?.lines
    if (section.label !== undefined) y += rowAdvance(sectionLines?.length ?? 1, sectionLineHeight)

    // Horizontal geometry first: compact lanes pack what each task draws.
    const placed = sectionTasks.map(t => {
      const x = xOf(t.start)
      // Bars draw to renderEnd (the upstream renderEndTime split): trailing
      // excluded days belong to the chain, not the bar.
      const w = Math.max(t.renderEnd > t.start ? 2 : 0, xOf(t.renderEnd) - x)
      // Milestone diamonds extend ±barHeight/2 around their center; clamp the
      // center so a milestone at the range edge stays inside the plot band
      // (the ASCII renderer clamps its grid column the same way — issue #26:
      // shared geometry, not per-renderer patch-ups).
      let milestoneX: number | undefined
      if (t.tags.includes('milestone')) {
        const r = barHeight / 2
        const lo = plotX + r
        const hi = Math.max(lo, plotX + plotW - r)
        milestoneX = Math.min(hi, Math.max(lo, x + w / 2))
      }
      // [x0, x1]: the drawn horizontal extent (bar, or diamond box).
      const [x0, x1] = milestoneX === undefined ? [x, x + w] : [milestoneX - barHeight / 2, milestoneX + barHeight / 2]
      return { x, w, milestoneX, x0, x1 }
    })
    // A compact label sits beside what its task draws, so it claims lane room
    // too: left of the task (kept clear of the previous occupant), else right
    // of it when that stays on the canvas. The label column is as wide as the
    // widest label, so the left slot always fits a lane of its own; labels
    // therefore never overlap each other or another task's bar or diamond.
    const labelSlots: Array<{ x: number; anchor: 'start' | 'end' }> = []
    let lanes: number[]
    if (compact) {
      const packed = packCompactLaneExtents(sectionTasks.map((t, i) => {
        const { x0, x1 } = placed[i]!
        const labelW = taskWraps.get(t.index)?.block.width ?? 0
        const left = { start: x0 - COMPACT_LABEL_GAP - labelW - COMPACT_LABEL_CLEARANCE, end: x1 }
        const right = { start: x0, end: x1 + COMPACT_LABEL_GAP + labelW + COMPACT_LABEL_CLEARANCE }
        return x1 + COMPACT_LABEL_GAP + labelW <= width - GANTT_EDGE_GAP ? [left, right] : [left]
      }))
      lanes = packed.map(p => p.lane)
      packed.forEach((p, i) => {
        const { x0, x1 } = placed[i]!
        labelSlots.push(p.extent === 0 ? { x: x0 - COMPACT_LABEL_GAP, anchor: 'end' } : { x: x1 + COMPACT_LABEL_GAP, anchor: 'start' })
      })
    } else {
      lanes = sectionTasks.map((_, i) => i)
    }
    const laneCount = sectionTasks.length === 0 ? 0 : Math.max(...lanes) + 1
    const laneRows: GanttRowLayout[] = []
    if (compact) {
      for (let li = 0; li < laneCount; li++) {
        laneRows.push({ barIndexes: [], sectionIndex: bandIndex, y: y + li * rowH, h: barHeight })
      }
    } else {
      // Standard mode: one row per task, advanced by its wrapped label height.
      let rowY = y
      for (const t of sectionTasks) {
        laneRows.push({ barIndexes: [], sectionIndex: bandIndex, y: rowY, h: barHeight })
        rowY += rowAdvance(taskWraps.get(t.index)?.lines.length ?? 1, taskLineHeight)
      }
    }
    sectionTasks.forEach((t, i) => {
      const lane = lanes[i]!
      const row = laneRows[lane]!
      const { x, w, milestoneX } = placed[i]!
      const taskLines = taskWraps.get(t.index)?.lines
      bars.push({
        taskIndex: t.index,
        id: t.id,
        label: t.label,
        labelBlock: taskWraps.get(t.index)?.block,
        tags: t.tags,
        sectionIndex: bandIndex,
        x,
        y: row.y,
        w,
        h: barHeight,
        milestoneX,
        rowIndex: rowStart + (section.label !== undefined ? 1 : 0) + lane,
        start: t.start,
        end: t.renderEnd,
        ...(taskLines && taskLines.length > 1 ? { labelLines: taskLines } : {}),
        ...(taskWraps.has(t.index) ? { labelPosition: compact ? { ...labelSlots[i]!, y: row.y + barHeight / 2 } : { x: 16, y: row.y + barHeight / 2, anchor: 'start' as const } } : {}),
      })
      row.barIndexes.push(bars.length - 1)
    })
    rows.push(...laneRows)
    if (compact) {
      y += laneCount * rowH
    } else {
      for (const t of sectionTasks) y += rowAdvance(taskWraps.get(t.index)?.lines.length ?? 1, taskLineHeight)
    }
    sections.push({
      label: section.label,
      labelBlock: sectionWraps.get(si)?.block,
      y: bandStartY,
      h: y - bandStartY,
      rowStart,
      rowEnd: rows.length,
      ...(sectionLines && sectionLines.length > 1 ? { labelLines: sectionLines } : {}),
    })
    y += GL.sectionGap
  }

  const plotH = Math.max(rowH, y - plotY, emptyLabel ? emptyLabel.height + GL.padding : 0)
  const height = plotY + plotH + axisH + GL.padding

  // ---- ticks / markers --------------------------------------------------------
  const ticks: GanttTick[] = drawnTickLabels.map(t => ({
    time: t.time,
    x: xOf(t.time),
    label: t.label,
    labelBlock: t.block,
  }))

  const verts: GanttVertLayout[] = vertTasks.map(t => ({
    taskIndex: t.index,
    label: t.label,
    labelBlock: vertBlocks.get(t.index),
    x: xOf(t.start + (t.renderEnd - t.start) / 2),
    time: t.start,
  }))

  const todayX = options.today !== undefined && options.today >= schedule.timeMin && options.today <= schedule.timeMax ? xOf(options.today) : undefined

  // ---- excluded-day shading bands (item 2; default-on, upstream parity) -----
  // One calendar, two consumers: the SAME isExcludedDay predicate that drives
  // the scheduler's duration walk paints the plot. Day shading only has
  // meaning on date-only charts; consecutive excluded days merge into one
  // band, clipped to the visible range.
  const excludedBands: GanttExcludedBand[] = []
  if (model.excludes.length > 0 && schedule.dateOnly && (schedule.timeMax - startOfDay(schedule.timeMin)) / DAY_MS <= GANTT_MAX_SHADED_DAYS) {
    let runStart: number | undefined
    // An instant clipped to [timeMin, timeMax] lies in the Date range.
    const clip = (t: number): EpochMs => admitEpochMs(Math.min(Math.max(t, schedule.timeMin), schedule.timeMax))!
    const flush = (runEnd: number): void => {
      if (runStart === undefined) return
      const s = clip(runStart)
      const e = clip(runEnd)
      if (e > s) excludedBands.push({ x: xOf(s), w: xOf(e) - xOf(s), start: s, end: e })
      runStart = undefined
    }
    for (let day: number = startOfDay(schedule.timeMin); day < schedule.timeMax; day += DAY_MS) {
      if (schedule.isExcludedDay(day)) {
        if (runStart === undefined) runStart = day
      } else {
        flush(day)
      }
    }
    flush(schedule.timeMax)
  }

  const critIds = new Set(schedule.analysis?.criticalPathTaskIds ?? [])
  const criticalTaskIndexes = schedule.tasks.filter(t => t.id !== undefined && critIds.has(t.id)).map(t => t.index)
  const refs = dependencyLinks(model, schedule, critIds)
  const arrows = options.renderOptions?.gantt?.dependencyArrows ? { lineWidth: style.lineWidth, criticalPath: options.renderOptions.gantt.criticalPath === true } : undefined
  const dependencies = consumer === 'drawing' && !arrows
    ? { links: refs }
    : routeGanttDependencies(refs, bars, rows, rectangleFromSize(plotX, plotY, plotW, plotH), arrows)
  const taskIndexById = new Map(model.tasks.flatMap(task => (task.id ? [[task.id, task.index] as const] : [])))
  const links = model.clicks.flatMap(click => {
    if (click.action !== 'href') return [] // callbacks are deliberately never executable
    const taskIndex = taskIndexById.get(click.taskId)
    const token = click.rest
      .match(/^"((?:\\.|[^"])*)"|^(\S+)/)
      ?.slice(1)
      .find(Boolean)
    if (taskIndex === undefined || !token || !/^(?:https?:|mailto:)/i.test(token)) return []
    return [{ taskIndex, href: token.replace(/\\(["\\])/g, '$1') }]
  })

  return {
    ...(emptyLabel ? { emptyLabel } : {}),
    title: titleBlock?.text,
    titleBlock,
    titleY: Math.max(ganttTitleY(style), (titleBlock?.lineHeight ?? 0) / 2) + titleExtraHeight / 2,
    width,
    height,
    plot: { x: plotX, y: plotY, w: plotW, h: plotH },
    labelColumnWidth,
    rows,
    sections,
    bars,
    links,
    verts,
    ticks,
    dependencies,
    criticalTaskIndexes,
    excludedBands,
    topAxis: model.topAxis,
    todayX,
    ...(model.todayMarker?.style !== undefined ? { todayMarkerStyle: model.todayMarker.style } : {}),
    timeMin: schedule.timeMin,
    timeMax: schedule.timeMax,
    dateOnly: schedule.dateOnly,
    compact,
    barHeight,
  }
}
