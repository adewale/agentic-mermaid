import { layoutTooltip } from '../shared/tooltip-layout.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import type {
  QuadrantChart,
  PositionedQuadrantChart,
  PositionedQuadrantRegion,
  PositionedQuadrantPoint,
  PositionedQuadrantAxisLabel,
  QuadrantLabelBox,
} from './types.ts'
import type { RenderOptions } from '../types.ts'
import type { QuadrantVisualConfig } from './config.ts'
import { preparePixelText, type PixelTextBlock } from '../shared/prepared-text.ts'
import { LINE_HEIGHT_RATIO } from '../text-metrics.ts'
import { resolveRenderStyle, STROKE_WIDTHS } from '../styles.ts'
import type { RenderStyleDefaults } from '../styles.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { resolvePointVisual } from './point-style.ts'

// ============================================================================
// Quadrant chart layout engine
//
// Lays out a SQUARE plot area divided into four equal quadrant rectangles.
// Mermaid quadrant numbering (from the upstream reference):
//   1 = top-right, 2 = top-left, 3 = bottom-left, 4 = bottom-right
//
// Normalized point coords (x,y) ∈ [0,1]²: x grows right, y grows UP (so the
// pixel y is inverted). All coordinates here are direct pixel positions — the
// renderer never recomputes geometry. Deterministic: no randomness.
//
// Sizing: the plot side defaults to 380px, grows deterministically with point
// count (density-scaled), and is overridden by the wired quadrantChart config
// (chartWidth/chartHeight give the CANVAS size; the square plot side derives
// after fixed chrome). See src/quadrant/config.ts for the wire-or-warn table.
// ============================================================================

const Q = {
  paddingX: 24,
  paddingY: 24,
  titleFontSize: 18,
  titleGap: 18,
  /** Default square plot side length in pixels (density-scaled beyond 8 points). */
  plotSize: 380,
  axisFontSize: 13,
  /** Gap between the plot edge and axis text baselines. */
  axisLabelPadding: 4,
  quadrantFontSize: 15,
  pointRadius: 6,
  pointFontSize: 12,
  /** Gap between a point circle and its label (upstream pointTextPadding). */
  pointTextPadding: 4,
} as const

/** Style defaults shared by layout AND renderer, so measurement uses the same
 *  font sizes the SVG draws. Wired quadrantChart config feeds the defaults;
 *  explicit RenderOptions style faces still win (resolveRenderStyle order). */
export function quadrantStyleDefaults(visual: QuadrantVisualConfig = {}): RenderStyleDefaults {
  return {
    nodeLabelFontSize: visual.pointLabelFontSize ?? Q.pointFontSize,
    edgeLabelFontSize: visual.xAxisLabelFontSize ?? Q.axisFontSize,
    groupHeaderFontSize: visual.quadrantLabelFontSize ?? Q.quadrantFontSize,
    nodeLabelFontWeight: 500,
    edgeLabelFontWeight: 500,
    groupHeaderFontWeight: 600,
    nodePaddingX: 0,
    nodePaddingY: 0,
    nodeLineWidth: STROKE_WIDTHS.innerBox,
    edgeLineWidth: 1,
    groupCornerRadius: 0,
    groupPaddingX: 0,
    groupPaddingY: 0,
    groupLineWidth: 2,
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}

/** Half-axis labels retain every prepared line; the gutter grows to fit. */
function budgetAxisLabel(text: string, maxWidth: number, fontSize: number, fontWeight: number, letterSpacing: number, transform: import('../types.ts').TextTransform | undefined): PixelTextBlock {
  return preparePixelText(text, { display: 'formatted', transform, maxWidth, fontSize, fontWeight, letterSpacing })
}

/** Density-scaled default plot side: 380px up to 8 points, then +20px per
 *  extra point, capped at 720px. Pure in the point count. */
function densityPlotSize(pointCount: number): number {
  if (pointCount <= 8) return Q.plotSize
  return Math.min(720, Q.plotSize + (pointCount - 8) * 20)
}

/** Request-local broad phase; exact family predicates remain authoritative. */
class CollisionIndex<T> {
  private cells = new Map<string, number[]>()
  private values: T[] = []
  private wide: number[] = []
  private visited: number[] = []
  private query = 0
  private cellsOf(box: Rectangle): [number, number, number, number] | undefined {
    const x0 = Math.floor(box.x / 64), x1 = Math.floor(box.right / 64)
    const y0 = Math.floor(box.y / 64), y1 = Math.floor(box.bottom / 64)
    if (![x0, x1, y0, y1].every(Number.isSafeInteger) || x1 < x0 || y1 < y0 || (x1 - x0 + 1) * (y1 - y0 + 1) > 256) return undefined
    return [x0, x1, y0, y1]
  }
  add(box: Rectangle, value: T): void {
    const id = this.values.length
    this.values.push(value)
    const cells = this.cellsOf(box)
    if (!cells) { this.wide.push(id); return }
    const [x0, x1, y0, y1] = cells
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const key = `${x},${y}`, ids = this.cells.get(key)
      if (ids) ids.push(id)
      else this.cells.set(key, [id])
    }
  }
  some(box: Rectangle, predicate: (value: T) => boolean): boolean {
    const cells = this.cellsOf(box)
    if (!cells) return this.values.some(predicate)
    const query = ++this.query
    const hit = (id: number): boolean => {
      if (this.visited[id] === query) return false
      this.visited[id] = query
      return predicate(this.values[id]!)
    }
    for (const id of this.wide) if (hit(id)) return true
    const [x0, x1, y0, y1] = cells
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      for (const id of this.cells.get(`${x},${y}`) ?? []) if (hit(id)) return true
    }
    return false
  }
}

const intersects = (a: Rectangle, b: Rectangle): boolean =>
  Math.min(a.right, b.right) - Math.max(a.x, b.x) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5

type Anchor = 'start' | 'end' | 'middle'

/** The box an axis label's text can paint, from its anchor point: the
 * renderer draws the block's lines from 0.7 font size above `y` (one line
 * height each, descenders included) and turns a y-axis label -90deg about
 * (x, y), so it runs up from a start anchor and down from an end anchor. */
function quadrantAxisLabelBox(axis: Pick<PositionedQuadrantAxisLabel, 'x' | 'y' | 'anchor' | 'block' | 'fontSize'>, turned: boolean): Rectangle {
  const lineHeight = axis.block?.lineHeight ?? axis.fontSize * LINE_HEIGHT_RATIO
  const lines = Math.max(1, axis.block?.lines.length ?? 1)
  const width = axis.block?.width ?? 0
  const top = -lineHeight / 2 - axis.fontSize * 0.7
  const bottom = (lines - 1) * lineHeight + axis.fontSize * 0.35
  const start = axis.anchor === 'start' ? 0 : axis.anchor === 'end' ? -width : -width / 2
  if (!turned) return rectangleFromEdges(axis.x + start, axis.y + top, axis.x + start + width, axis.y + bottom)
  // Turned -90deg: the label's own x runs up the page, its own y runs right.
  return rectangleFromEdges(axis.x + top, axis.y - start - width, axis.x + bottom, axis.y - start)
}

interface LabelCandidate {
  x: number
  y: number
  anchor: Anchor
  box: Rectangle
  /** True for spiral slots that need a leader line back to the point. */
  far: boolean
}

/** Deterministic spiral angle order: horizontal slots first (they read best),
 *  then verticals, then diagonals, then the in-between sixteenths. */
const SPIRAL_ANGLES: readonly number[] = [
  0, Math.PI,
  -Math.PI / 2, Math.PI / 2,
  -Math.PI / 4, Math.PI / 4, (-3 * Math.PI) / 4, (3 * Math.PI) / 4,
  -Math.PI / 8, Math.PI / 8, (-3 * Math.PI) / 8, (3 * Math.PI) / 8,
  (-5 * Math.PI) / 8, (5 * Math.PI) / 8, (-7 * Math.PI) / 8, (7 * Math.PI) / 8,
]
const SPIRAL_RINGS = 10
const SPIRAL_DIRECTIONS = SPIRAL_ANGLES.map(angle => {
  const cos = Math.cos(angle)
  return { cos, sin: Math.sin(angle), anchor: (cos > 0.38 ? 'start' : cos < -0.38 ? 'end' : 'middle') as Anchor }
})

/**
 * Candidate label slots for one point, in deterministic preference order.
 * Ring 0 is byte-identical to the historical right/left/below/above slots so
 * sparse charts do not move; the outward spiral only engages when a chart is
 * dense enough that no near slot clears. With `fit`, a near slot that sticks
 * out of that box is offered again slid back inside it, still beside the
 * point (a point on the plot border keeps its label next to it, inside).
 */
function* labelCandidates(cx: number, cy: number, gap: number, w: number, h: number, fit?: Rectangle, rules: readonly Rectangle[] = []): Generator<LabelCandidate> {
  const near: LabelCandidate[] = [
    { x: cx + gap, y: cy, anchor: 'start', far: false, box: rectangleFromEdges(cx + gap, cy - h / 2, cx + gap + w, cy + h / 2) },
    { x: cx - gap, y: cy, anchor: 'end', far: false, box: rectangleFromEdges(cx - gap - w, cy - h / 2, cx - gap, cy + h / 2) },
    { x: cx, y: cy + gap + h / 2, anchor: 'middle', far: false, box: rectangleFromEdges(cx - w / 2, cy + gap, cx + w / 2, cy + gap + h) },
    { x: cx, y: cy - gap - h / 2, anchor: 'middle', far: false, box: rectangleFromEdges(cx - w / 2, cy - gap - h, cx + w / 2, cy - gap) },
  ]
  yield* near
  if (fit) {
    for (const slot of near) {
      // Beside the point: slide across the side it sits on, by at most the
      // label's own extent that way, so it still faces the point.
      const sideways = slot.anchor !== 'middle'
      const lo = sideways ? fit.y - slot.box.y : fit.x - slot.box.x
      const hi = sideways ? fit.bottom - slot.box.bottom : fit.right - slot.box.right
      const shift = lo > 0 ? lo : hi < 0 ? hi : 0
      if (shift === 0 || lo > 0 && hi < 0 || Math.abs(shift) > (sideways ? h : w / 2)) continue
      const box = sideways ? rectangleFromEdges(slot.box.x, slot.box.y + shift, slot.box.right, slot.box.bottom + shift) : rectangleFromEdges(slot.box.x + shift, slot.box.y, slot.box.right + shift, slot.box.bottom)
      yield { ...slot, x: sideways ? slot.x : slot.x + shift, y: sideways ? slot.y + shift : slot.y, box }
    }
  }
  // A near slot across a rule (a quadrant divider) slides along its side
  // just clear of it, by at most the label's own extent that way, so it
  // still faces the point and reads unstruck.
  for (const slot of near) {
    const sideways = slot.anchor !== 'middle'
    for (const rule of rules) {
      const across = sideways ? rule.right - rule.x > rule.bottom - rule.y : rule.bottom - rule.y > rule.right - rule.x
      const [lo, hi] = sideways ? [slot.box.y, slot.box.bottom] : [slot.box.x, slot.box.right]
      const [r0, r1] = sideways ? [rule.y, rule.bottom] : [rule.x, rule.right]
      if (!across || hi <= r0 || lo >= r1) continue
      const shift = hi - r0 <= r1 - lo ? r0 - hi : r1 - lo
      if (Math.abs(shift) > (sideways ? h : w / 2)) continue
      const box = sideways ? rectangleFromEdges(slot.box.x, slot.box.y + shift, slot.box.right, slot.box.bottom + shift) : rectangleFromEdges(slot.box.x + shift, slot.box.y, slot.box.right + shift, slot.box.bottom)
      yield { ...slot, x: sideways ? slot.x : slot.x + shift, y: sideways ? slot.y + shift : slot.y, box }
    }
  }
  for (let ring = 1; ring <= SPIRAL_RINGS; ring++) {
    const dist = gap + ring * (h + 6)
    for (const { cos, sin, anchor } of SPIRAL_DIRECTIONS) {
      const px = cx + cos * dist
      const py = cy + sin * dist
      const x0 = anchor === 'start' ? px : anchor === 'end' ? px - w : px - w / 2
      yield {
        x: px, y: py, anchor, far: true,
        box: rectangleFromEdges(x0, py - h / 2, x0 + w, py + h / 2),
      }
    }
  }
}

/** Leader line from the circle edge to the label edge for a far slot. */
interface LeaderSegment { x1: number; y1: number; x2: number; y2: number }

function leaderFor(
  cx: number, cy: number, radius: number, c: LabelCandidate,
): LeaderSegment {
  const dx = c.x - cx
  const dy = c.y - cy
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const x2 = c.anchor === 'start' ? c.box.x - 2 : c.anchor === 'end' ? c.box.right + 2 : c.x
  const y2 = c.anchor === 'middle' ? (c.y > cy ? c.box.y - 1 : c.box.bottom + 1) : c.y
  return { x1: round(cx + ux * radius), y1: round(cy + uy * radius), x2: round(x2), y2: round(y2) }
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

function pointSegmentDistance(px: number, py: number, line: LeaderSegment): number {
  const dx = line.x2 - line.x1, dy = line.y2 - line.y1
  const denom = dx * dx + dy * dy
  const t = denom === 0 ? 0 : Math.max(0, Math.min(1, ((px - line.x1) * dx + (py - line.y1) * dy) / denom))
  return Math.hypot(px - (line.x1 + t * dx), py - (line.y1 + t * dy))
}

/** Inclusive intersection plus visual clearance. Proper-crossing-only tests
 * miss T-junctions and collinear contacts, both of which read as one leader
 * terminating on another. Leaders from the same plotted point may fan out. */
function segmentsConflict(a: LeaderSegment, b: LeaderSegment): boolean {
  if (Math.hypot(a.x1 - b.x1, a.y1 - b.y1) <= 0.5) return false
  const epsilon = 0.01
  const onSegment = (line: LeaderSegment, x: number, y: number): boolean =>
    Math.abs(orient(line.x1, line.y1, line.x2, line.y2, x, y)) <= epsilon
    && x >= Math.min(line.x1, line.x2) - epsilon && x <= Math.max(line.x1, line.x2) + epsilon
    && y >= Math.min(line.y1, line.y2) - epsilon && y <= Math.max(line.y1, line.y2) + epsilon
  const o1 = orient(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1)
  const o2 = orient(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2)
  const o3 = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1)
  const o4 = orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2)
  if ((o1 * o2 < -epsilon && o3 * o4 < -epsilon)
    || onSegment(a, b.x1, b.y1) || onSegment(a, b.x2, b.y2)
    || onSegment(b, a.x1, a.y1) || onSegment(b, a.x2, a.y2)) return true
  return Math.min(
    pointSegmentDistance(a.x1, a.y1, b), pointSegmentDistance(a.x2, a.y2, b),
    pointSegmentDistance(b.x1, b.y1, a), pointSegmentDistance(b.x2, b.y2, a),
  ) < 3
}

function leaderCrossesBox(line: LeaderSegment, box: Rectangle): boolean {
  const expanded = inflateRectangle(box, 2)
  if (Math.max(line.x1, line.x2) < expanded.x || Math.min(line.x1, line.x2) > expanded.right ||
      Math.max(line.y1, line.y2) < expanded.y || Math.min(line.y1, line.y2) > expanded.bottom) return false
  const inside = (x: number, y: number) => x >= expanded.x && x <= expanded.right && y >= expanded.y && y <= expanded.bottom
  if (inside(line.x1, line.y1) || inside(line.x2, line.y2)) return true
  const edges: LeaderSegment[] = [
    { x1: expanded.x, y1: expanded.y, x2: expanded.right, y2: expanded.y },
    { x1: expanded.right, y1: expanded.y, x2: expanded.right, y2: expanded.bottom },
    { x1: expanded.right, y1: expanded.bottom, x2: expanded.x, y2: expanded.bottom },
    { x1: expanded.x, y1: expanded.bottom, x2: expanded.x, y2: expanded.y },
  ]
  return edges.some(edge => segmentsConflict(line, edge))
}

/**
 * Lay out a parsed quadrant chart into pixel space.
 */
export function layoutQuadrantChart(
  chart: QuadrantChart,
  options: RenderOptions = {},
  visual: QuadrantVisualConfig = {},
  styleFace?: Readonly<InternalStyleFace>,
): PositionedQuadrantChart {
  const style = resolveRenderStyle(options, quadrantStyleDefaults(visual), styleFace)
  const paddingX = visual.quadrantPadding ?? Q.paddingX
  const paddingY = visual.quadrantPadding ?? Q.paddingY
  const titleFontSize = visual.titleFontSize ?? Q.titleFontSize
  const titleGap = visual.titlePadding ?? Q.titleGap
  const titleWeight = Math.max(style.groupHeaderFontWeight, 600)
  // The title is centered over the plot, so it wraps to the plot's width
  // rather than running past the canvas edges (a configured chartWidth stays).
  let titleBlock = chart.title ? preparePixelText(chart.title, { display: 'formatted', transform: style.groupTextTransform, fontSize: titleFontSize, fontWeight: titleWeight, letterSpacing: style.groupLetterSpacing }) : undefined
  let titleText = titleBlock?.text
  let titleHeight = chart.title ? titleFontSize + titleGap : 0

  // Per-axis text metrics (wired config wins per axis; the shared edge-label
  // style slot is the fallback for both).
  const axisFontX = visual.xAxisLabelFontSize ?? style.edgeLabelFontSize
  const axisFontY = visual.yAxisLabelFontSize ?? style.edgeLabelFontSize
  const axisPadX = visual.xAxisLabelPadding ?? Q.axisLabelPadding
  const axisPadY = visual.yAxisLabelPadding ?? Q.axisLabelPadding
  // Axis labels own one half-plot each. Compute their complete prepared blocks
  // and enlarge only the appropriate gutter; sparse/default labels therefore
  // keep their historical bytes. Explicit canvas dimensions are solved twice
  // because a wrapped gutter slightly reduces the available square plot.
  const baseXAxisGutter = axisFontX + axisPadX * 2 + 7
  const baseYAxisGutter = axisFontY + axisPadY * 2 + 7
  let xAxisGutter = baseXAxisGutter
  let yAxisGutter = baseYAxisGutter
  let size = densityPlotSize(chart.points.length)
  let budgetedX: { near: PixelTextBlock; far?: PixelTextBlock } | undefined
  let budgetedY: { near: PixelTextBlock; far?: PixelTextBlock } | undefined
  for (let pass = 0; pass < 2; pass++) {
    if (visual.chartWidth !== undefined || visual.chartHeight !== undefined) {
      const chromeW = paddingX * 2 + yAxisGutter
      const chromeH = paddingY * 2 + titleHeight + xAxisGutter
      const fromW = visual.chartWidth !== undefined ? visual.chartWidth - chromeW : Number.POSITIVE_INFINITY
      const fromH = visual.chartHeight !== undefined ? visual.chartHeight - chromeH : Number.POSITIVE_INFINITY
      size = Math.max(60, Math.min(fromW, fromH))
    }
    const halfBudget = Math.max(24, size / 2 - 12)
    budgetedX = chart.xAxis ? {
      near: budgetAxisLabel(chart.xAxis.near, halfBudget, axisFontX, style.edgeLabelFontWeight, style.edgeLetterSpacing, style.edgeTextTransform),
      ...(chart.xAxis.far ? { far: budgetAxisLabel(chart.xAxis.far, halfBudget, axisFontX, style.edgeLabelFontWeight, style.edgeLetterSpacing, style.edgeTextTransform) } : {}),
    } : undefined
    budgetedY = chart.yAxis ? {
      near: budgetAxisLabel(chart.yAxis.near, halfBudget, axisFontY, style.edgeLabelFontWeight, style.edgeLetterSpacing, style.edgeTextTransform),
      ...(chart.yAxis.far ? { far: budgetAxisLabel(chart.yAxis.far, halfBudget, axisFontY, style.edgeLabelFontWeight, style.edgeLetterSpacing, style.edgeTextTransform) } : {}),
    } : undefined
    if (chart.title) {
      titleBlock = preparePixelText(chart.title, { display: 'formatted', transform: style.groupTextTransform, fontSize: titleFontSize, fontWeight: titleWeight, letterSpacing: style.groupLetterSpacing, maxWidth: size })
      titleText = titleBlock.text
      titleHeight = titleBlock.height - (titleBlock.lineHeight - titleBlock.fontSize) + titleGap
    }
    const xHeight = Math.max(axisFontX * LINE_HEIGHT_RATIO, ...[budgetedX?.near, budgetedX?.far].map(block => block?.height ?? 0))
    const yHeight = Math.max(axisFontY * LINE_HEIGHT_RATIO, ...[budgetedY?.near, budgetedY?.far].map(block => block?.height ?? 0))
    xAxisGutter = baseXAxisGutter + xHeight - axisFontX * LINE_HEIGHT_RATIO
    yAxisGutter = baseYAxisGutter + yHeight - axisFontY * LINE_HEIGHT_RATIO
  }

  const plotX = paddingX + yAxisGutter
  const plotY = paddingY + titleHeight
  const half = size / 2

  const width = plotX + size + paddingX
  const height = plotY + size + xAxisGutter + paddingY

  // Quadrant rectangles. (col, row) where row 0 = top.
  // 1=top-right, 2=top-left, 3=bottom-left, 4=bottom-right.
  const regionMeta: Array<{ number: 1 | 2 | 3 | 4; col: 0 | 1; row: 0 | 1 }> = [
    { number: 2, col: 0, row: 0 },
    { number: 1, col: 1, row: 0 },
    { number: 3, col: 0, row: 1 },
    { number: 4, col: 1, row: 1 },
  ]
  const regions: PositionedQuadrantRegion[] = regionMeta.map(({ number, col, row }) => {
    const x = plotX + col * half
    const y = plotY + row * half
    return {
      number,
      label: chart.quadrants[number - 1],
      labelBlock: chart.quadrants[number - 1] === undefined ? undefined : preparePixelText(chart.quadrants[number - 1]!, { display: 'formatted', transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, maxWidth: Math.max(1, half - 8) }),
      x: round(x),
      y: round(y),
      width: round(half),
      height: round(half),
      labelX: round(x + half / 2),
      labelY: round(y + half / 2),
    }
  })

  // Points. y is inverted (ny=1 → top of plot).
  //
  // Label placement is collision-aware and PURE in the point geometry
  // (2026-07 overlap audit: 89% of fuzzed quadrant charts had point labels
  // colliding). Policy, in deterministic preference order per point (source
  // order = priority):
  //   ring 0  right → left → below → above of the point (the historical
  //           slots, so sparse charts keep their exact geometry);
  //   spiral  10 outward rings × 16 angles, connected by a leader line;
  //   hidden  when nothing clears, the label hides (recorded on the point —
  //           never silently dropped) and earlier source order wins.
  // A slot must clear every already-placed label box, every point circle,
  // every quadrant label, and the canvas bounds.
  const fs = style.nodeLabelFontSize
  const fw = style.nodeLabelFontWeight
  const lineGap = visual.pointTextPadding ?? Q.pointTextPadding
  const defaultRadius = visual.pointRadius ?? Q.pointRadius
  const resolved = chart.points.map(p => resolvePointVisual(p, chart.classDefs, { radius: defaultRadius }))
  // A point's ink reaches past its radius by half its outline; the 1px
  // allowance around every point already covers a hairline outline.
  const inkReach = resolved.map(vis => vis.radius + Math.max(0, (Number.parseFloat(vis.strokeWidth ?? '') || 0) / 2 - 1))
  const pointBoxes: Rectangle[] = chart.points.map((p, i) => {
    const cx = plotX + p.x * size, cy = plotY + (1 - p.y) * size, r = inkReach[i]! + 1
    return rectangleFromEdges(cx - r, cy - r, cx + r, cy + r)
  })
  // Axis labels, placed before point labels so those can keep clear of them.
  const axisLabels: PositionedQuadrantAxisLabel[] = []
  const axisBaseline = (block: PixelTextBlock): number => plotY + size + Math.max(axisFontX, block.lineHeight / 2) + axisPadX
  if (budgetedX) {
    // Left label under the left half; right label under the right half.
    axisLabels.push({ text: budgetedX.near.text, block: budgetedX.near, x: round(plotX + 4), y: round(axisBaseline(budgetedX.near)), anchor: 'start', fontSize: axisFontX })
    if (budgetedX.far) {
      axisLabels.push({ text: budgetedX.far.text, block: budgetedX.far, x: round(plotX + size - 4), y: round(axisBaseline(budgetedX.far)), anchor: 'end', fontSize: axisFontX })
    }
  }
  if (budgetedY) {
    // Rotated labels along the left gutter: bottom label low, top label high.
    const yAxisX = (block: PixelTextBlock): number => paddingX + Math.max(axisFontY, block.lineHeight / 2)
    axisLabels.push({ text: budgetedY.near.text, block: budgetedY.near, x: round(yAxisX(budgetedY.near)), y: round(plotY + size - 4), anchor: 'start', fontSize: axisFontY })
    if (budgetedY.far) {
      axisLabels.push({ text: budgetedY.far.text, block: budgetedY.far, x: round(yAxisX(budgetedY.far)), y: round(plotY + 4), anchor: 'end', fontSize: axisFontY })
    }
  }

  // A point near the plot edge can reach into an axis gutter (a large radius
  // at x or y = 0). Data stays put; an axis label it would sit under slides
  // along its half toward the plot centre, past the point, or, when its half
  // has no room, moves outward past the point while it stays on the canvas.
  const axisCanvas = rectangleFromEdges(2, 2, width - 2, height - 2)
  for (const axis of axisLabels) {
    const turned = axis.x < plotX
    const hits = (box: Rectangle) => pointBoxes.filter(point => intersects(box, point))
    const original = quadrantAxisLabelBox(axis, turned)
    const blocking = hits(original)
    if (!blocking.length) continue
    // Slide past each blocking point. An x label runs right from a start
    // anchor and left from an end anchor; a turned y label runs up from a
    // start anchor and down from an end anchor.
    const slid = { ...axis }
    for (let step = 0, blockers = blocking; step < pointBoxes.length && blockers.length; step++, blockers = hits(quadrantAxisLabelBox(slid, turned))) {
      if (turned) slid.y = axis.anchor === 'start' ? Math.min(...blockers.map(b => b.y)) - 2 : Math.max(...blockers.map(b => b.bottom)) + 2
      else slid.x = axis.anchor === 'start' ? Math.max(...blockers.map(b => b.right)) + 2 : Math.min(...blockers.map(b => b.x)) - 2
    }
    const box = quadrantAxisLabelBox(slid, turned)
    const middle = turned ? plotY + half : plotX + half
    const inHalf = turned
      ? (axis.anchor === 'start' ? box.y >= middle : box.bottom <= middle)
      : (axis.anchor === 'start' ? box.right <= middle : box.x >= middle)
    if (!hits(box).length && inHalf) { axis.x = round(slid.x); axis.y = round(slid.y); continue }
    const shift = turned
      ? Math.min(...blocking.map(b => b.x)) - 2 - original.right
      : Math.max(...blocking.map(b => b.bottom)) + 2 - original.y
    const pushed = turned ? { ...axis, x: axis.x + shift } : { ...axis, y: axis.y + shift }
    const pushedBox = quadrantAxisLabelBox(pushed, turned)
    if (pushedBox.x >= axisCanvas.x && pushedBox.bottom <= axisCanvas.bottom) { axis.x = round(pushed.x); axis.y = round(pushed.y) }
  }

  // Data coordinates are fixed. A section caption at its geometric center
  // must yield when a data point occupies that center; moving point labels
  // alone cannot stop the marker from covering the caption. Keep a safe
  // caption centered, otherwise search deterministically inside its region.
  const placedBoxes: Rectangle[] = []
  for (const region of regions) {
    if (!region.label) continue
    const w = region.labelBlock!.width, h = region.labelBlock!.height
    const centered = rectangleFromEdges(region.labelX - w / 2, region.labelY - h / 2, region.labelX + w / 2, region.labelY + h / 2)
    const candidates = function* () {
      yield centered
      for (const candidate of labelCandidates(region.labelX, region.labelY, 8, w, h)) yield candidate.box
    }
    const clear = (b: Rectangle) => b.x >= region.x + 4 && b.right <= region.x + region.width - 4 && b.y >= region.y + 4 && b.bottom <= region.y + region.height - 4
      && !pointBoxes.some(point => intersects(b, point)) && !placedBoxes.some(other => intersects(b, other))
    let chosen = centered
    for (const candidate of candidates()) if (clear(candidate)) { chosen = candidate; break }
    region.labelX = round((chosen.x + chosen.right) / 2)
    region.labelY = round((chosen.y + chosen.bottom) / 2)
    // Reserve a small text-ink allowance, also used by subsequent point labels.
    placedBoxes.push(inflateRectangle(chosen, 2))
  }
  // Axis labels and the title are obstacles too; the title keeps the band
  // above the plot across its width.
  for (const axis of axisLabels) placedBoxes.push(quadrantAxisLabelBox(axis, axis.x < plotX))
  if (titleBlock) placedBoxes.push(rectangleFromEdges(plotX + half - titleBlock.width / 2, 0, plotX + half + titleBlock.width / 2, plotY))
  const canvas = rectangleFromEdges(2, 2, width - 2, height - 2)
  // A point label never straddles the plot border: it lies inside the plot,
  // clear of the border's stroke, or wholly outside it. Inside is preferred.
  const borderReach = (visual.quadrantExternalBorderStrokeWidth ?? style.groupLineWidth) / 2 + 1
  const plotBox = rectangleFromEdges(plotX, plotY, plotX + size, plotY + size)
  const insetPlot = rectangleFromEdges(plotBox.x + borderReach, plotBox.y + borderReach, plotBox.right - borderReach, plotBox.bottom - borderReach)
  const insidePlot = (b: Rectangle): boolean => b.x >= insetPlot.x && b.y >= insetPlot.y && b.right <= insetPlot.right && b.bottom <= insetPlot.bottom
  const outsidePlot = (b: Rectangle): boolean => b.right <= plotBox.x - borderReach || b.bottom <= plotBox.y - borderReach || b.x >= plotBox.right + borderReach || b.y >= plotBox.bottom + borderReach
  // The quadrant dividers are rules a label should not straddle: a label
  // across one reads as struck through (official quadrantChart.md#0's
  // "Campaign F"). Slots clear of them are preferred; a label no such slot
  // inside the plot can take may still cross one rather than leave the plot.
  const dividerReach = (visual.quadrantInternalBorderStrokeWidth ?? style.lineWidth) / 2 + 1
  const dividers: Rectangle[] = [
    rectangleFromEdges(plotX + half - dividerReach, plotY, plotX + half + dividerReach, plotY + size),
    rectangleFromEdges(plotX, plotY + half - dividerReach, plotX + size, plotY + half + dividerReach),
  ]
  const routedLeaders: LeaderSegment[] = []
  const indexed = chart.points.length >= 128
  const labelIndex = indexed ? new CollisionIndex<Rectangle>() : undefined
  const pointIndex = indexed ? new CollisionIndex<Rectangle>() : undefined
  const leaderIndex = indexed ? new CollisionIndex<LeaderSegment>() : undefined
  if (labelIndex && pointIndex) {
    for (const box of placedBoxes) labelIndex.add(box, box)
    for (const box of pointBoxes) pointIndex.add(box, box)
  }
  const points: PositionedQuadrantPoint[] = chart.points.map((p, i) => {
    const vis = resolved[i]!
    const cx = round(plotX + p.x * size)
    const cy = round(plotY + (1 - p.y) * size)
    const labelBlock = preparePixelText(p.label, { display: 'formatted', transform: style.nodeTextTransform, fontSize: fs, fontWeight: fw, letterSpacing: style.nodeLetterSpacing })
    const label = labelBlock.text
    const w = labelBlock.width
    const h = labelBlock.height
    const gap = inkReach[i]! + lineGap
    const clear = (candidate: LabelCandidate, inside: boolean, offDividers: boolean): boolean => {
      const b = candidate.box
      if (!(b.x >= canvas.x && b.y >= canvas.y && b.right <= canvas.right && b.bottom <= canvas.bottom) ||
          !(inside ? insidePlot(b) : outsidePlot(b)) ||
          (offDividers && dividers.some(divider => intersects(b, divider))) ||
          (labelIndex ? labelIndex.some(b, o => intersects(b, o)) : placedBoxes.some(o => intersects(b, o))) ||
          (pointIndex ? pointIndex.some(b, o => intersects(b, o)) : pointBoxes.some(o => intersects(b, o)))) return false
      if (!candidate.far) return true
      const leader = leaderFor(cx, cy, vis.radius, candidate)
      // A leader drawn across another point would read as that point's (a
      // point overlapping this one is where the leader starts, not crossed).
      const own = pointBoxes[i]!
      if (!labelIndex || !leaderIndex || !pointIndex) return !placedBoxes.some(box => leaderCrossesBox(leader, box)) && !routedLeaders.some(existing => segmentsConflict(leader, existing)) && !pointBoxes.some(box => !intersects(box, own) && leaderCrossesBox(leader, box))
      const bounds = rectangleFromEdges(Math.min(leader.x1, leader.x2), Math.min(leader.y1, leader.y2), Math.max(leader.x1, leader.x2), Math.max(leader.y1, leader.y2))
      const labelQuery = inflateRectangle(bounds, 2)
      const leaderQuery = inflateRectangle(bounds, 3)
      return !labelIndex.some(labelQuery, box => leaderCrossesBox(leader, box)) && !leaderIndex.some(leaderQuery, existing => segmentsConflict(leader, existing)) && !pointIndex.some(labelQuery, box => !intersects(box, own) && leaderCrossesBox(leader, box))
    }
    let first: LabelCandidate | undefined
    let chosen: LabelCandidate | undefined
    for (const [inside, offDividers] of [[true, true], [true, false], [false, false]] as const) {
      for (const candidate of labelCandidates(cx, cy, gap, w, h, inside ? insetPlot : undefined, offDividers ? dividers : [])) {
        first ??= candidate
        if (clear(candidate, inside, offDividers)) { chosen = candidate; break }
      }
      if (chosen) break
    }

    const positioned: PositionedQuadrantPoint = {
      label,
      labelBlock,
      nx: p.x,
      ny: p.y,
      cx,
      cy,
      radius: vis.radius,
      labelX: round((chosen ?? first!).x),
      labelY: round((chosen ?? first!).y),
      labelAnchor: (chosen ?? first!).anchor,
    }
    positioned.tooltip = layoutTooltip(cx, cy - vis.radius, `${label}: [${p.x}, ${p.y}]`)
    if (vis.fill !== undefined) positioned.fill = vis.fill
    if (vis.stroke !== undefined) positioned.stroke = vis.stroke
    if (vis.strokeWidth !== undefined) positioned.strokeWidth = vis.strokeWidth
    if (p.className !== undefined) positioned.className = p.className

    if (chosen) {
      placedBoxes.push(chosen.box)
      labelIndex?.add(chosen.box, chosen.box)
      const labelBox: QuadrantLabelBox = {
        x0: round(chosen.box.x), y0: round(chosen.box.y),
        x1: round(chosen.box.right), y1: round(chosen.box.bottom),
      }
      positioned.labelBox = labelBox
      if (chosen.far) {
        positioned.leader = leaderFor(cx, cy, vis.radius, chosen)
        routedLeaders.push(positioned.leader)
        const line = positioned.leader
        leaderIndex?.add(rectangleFromEdges(Math.min(line.x1, line.x2), Math.min(line.y1, line.y2), Math.max(line.x1, line.x2), Math.max(line.y1, line.y2)), line)
      }
    } else {
      // Priority-based hiding: source order wins; the hidden label stays on
      // the model (data-label, tooltips, legends) — it is only not drawn.
      positioned.labelHidden = true
    }
    return positioned
  })

  return {
    width: round(width),
    height: round(height),
    title: titleText !== undefined
      ? { text: titleText, block: titleBlock, x: round(plotX + size / 2), y: round(paddingY + (titleHeight - titleGap) / 2), fontSize: titleFontSize }
      : undefined,
    accessibility: chart.accessibility ? { ...chart.accessibility } : undefined,
    plot: { x: round(plotX), y: round(plotY), size: round(size) },
    regions,
    points,
    axisLabels,
    visual,
  }
}

/** Historical layout constants (defaults; config overrides via
 *  quadrantStyleDefaults / layoutQuadrantChart). Kept exported for tests. */
export const QUADRANT_METRICS = {
  titleFontSize: Q.titleFontSize,
  axisFontSize: Q.axisFontSize,
  quadrantFontSize: Q.quadrantFontSize,
  pointFontSize: Q.pointFontSize,
} as const
