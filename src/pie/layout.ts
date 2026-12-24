import { layoutTooltip } from '../shared/tooltip-layout.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { formatChartValue } from '../shared/chart-value-format.ts'
import { pieTotal } from './semantics.ts'
import type {
  PieChart,
  PositionedPieChart,
  PositionedPieSlice,
  PositionedPieLegendItem,
  PieSliceLabel,
} from './types.ts'
import type { RenderOptions } from '../types.ts'
import type { PieVisualConfig } from './config.ts'
import { DEFAULT_PIE_VISUAL_CONFIG } from './config.ts'
import { measureTextWidth } from '../text-metrics.ts'
import { STROKE_WIDTHS, resolveRenderStyle } from '../styles.ts'
import type { RenderStyleDefaults } from '../styles.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { preparePixelText, type PixelTextBlock } from '../shared/prepared-text.ts'
import { layoutTextColumns } from '../shared/text-rows.ts'
import { fitChartWidth } from '../shared/chart-width.ts'

// ============================================================================
// Pie chart layout engine
//
// Lays out a circle and a legend column arranged by the resolved
// `pie.legendPosition` config (right = the classic layout: circle left,
// legend right). Slice angles run clockwise from 12 o'clock, in source order,
// so the rendered order matches Mermaid. All coordinates are direct pixel
// positions — the renderer never recomputes geometry.
//
// Slice percentage labels (upstream parity, mermaid#1027) are placed here
// too: at the slice mid-angle, radius * textPosition from the center
// (upstream's zero-thickness label arc centroid), slid along the mid-angle
// until the label clears its wedge's edges, or outside the disk on a leader
// when it fits nowhere inside (the canvas makes room for it). A label is
// suppressed when it would read "0%" or when it finds no spot clear of other
// labels (larger slices win; ties resolve to source order). The canvas is
// also sized so the title never overhangs it.
// ============================================================================

const PIE = {
  paddingX: 24,
  paddingY: 24,
  titleFontSize: 18,
  titleFontWeight: 600,
  titleGap: 20,
  radius: 95,
  /** Gap between the circle and a left/right legend column. */
  circleToLegendGap: 32,
  /** Gap between the circle and a top/bottom legend block. */
  circleToLegendStackGap: 24,
  legendFontSize: 13,
  legendFontWeight: 500,
  sliceStrokeWidth: 1.5,
  /** Line advance inside a multiline legend row (matches renderMultilineText). */
  legendLineHeight: 13 * 1.3,
  legendSwatch: 14,
  legendRowGap: 8,
  legendColumnGap: 16,
  legendSwatchToText: 8,
  /** General 700-weight fallback allowance, composed with safe W/M metrics. */
  legendHighlightWidthScale: 1.1,
  sliceLabelFontSize: 12,
  sliceLabelFontWeight: 500,
  /** Leader from the rim to a slice label placed outside the disk. */
  sliceLeaderLength: 10,
} as const

/** On-slice label weight — the renderer must emit what the layout measured. */
export const PIE_SLICE_LABEL_FONT_WEIGHT: number = PIE.sliceLabelFontWeight

/** Selected legend-row weight — shared so layout and rendering cannot drift. */
export const PIE_LEGEND_HIGHLIGHT_FONT_WEIGHT = 700

/** Shared by layout and rendering so role typography reserves the exact canvas
 * that the renderer consumes. */
export const PIE_STYLE_DEFAULTS: RenderStyleDefaults = {
  nodeLabelFontSize: PIE.legendFontSize,
  edgeLabelFontSize: PIE.legendFontSize,
  groupHeaderFontSize: PIE.titleFontSize,
  nodeLabelFontWeight: PIE.legendFontWeight,
  edgeLabelFontWeight: PIE.legendFontWeight,
  groupHeaderFontWeight: PIE.titleFontWeight,
  nodePaddingX: 0,
  nodePaddingY: 0,
  nodeLineWidth: PIE.sliceStrokeWidth,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: 0,
  groupPaddingY: 0,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

/** Format a numeric value compactly (drops trailing `.0`). */
export function formatPieValue(value: number): string {
  return formatChartValue(value)
}

/**
 * Format a fraction in [0,1] as a legend percentage with one decimal.
 * Rounds half-up; nonzero fractions floor at 0.1% so a real slice can never
 * display as "(0.0%)" (the pie-15 probe defect).
 */
export function formatPiePercent(fraction: number): string {
  if (!(fraction > 0)) return '0.0%'
  const pct = Math.max(0.1, Math.round(fraction * 1000) / 10)
  return `${pct.toFixed(1)}%`
}

/**
 * Format a fraction as an on-slice label — upstream's exact contract
 * (pieRenderer.ts): `((value/sum) * 100).toFixed(0) + '%'`.
 */
export function formatPieSlicePercent(fraction: number): string {
  return `${(fraction * 100).toFixed(0)}%`
}

/**
 * Build the SVG `d` for a pie wedge from `startAngle` to `endAngle`
 * (radians, clockwise from 12 o'clock). A full-circle slice (single entry)
 * is emitted as two arcs so it renders as a closed circle. A positive
 * `innerRadius` produces the annular (donut) form: outer arc + inner return
 * arc, or two opposite-winding rings for the full circle.
 */
export function slicePath(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  innerRadius: number = 0,
): string {
  const sweep = endAngle - startAngle
  const ir = innerRadius > 0 ? Math.min(innerRadius, r) : 0
  // Full circle: SVG arcs can't draw a 360° arc in one segment.
  if (sweep >= Math.PI * 2 - 1e-9) {
    const x0 = round(cx)
    const top = round(cy - r)
    const bottom = round(cy + r)
    const outer = `M ${x0} ${top} A ${round(r)} ${round(r)} 0 1 1 ${x0} ${bottom} A ${round(r)} ${round(r)} 0 1 1 ${x0} ${top} Z`
    if (ir <= 0) return outer
    // Inner ring wound counter-clockwise so the nonzero fill rule cuts the hole.
    const iTop = round(cy - ir)
    const iBottom = round(cy + ir)
    const inner = `M ${x0} ${iTop} A ${round(ir)} ${round(ir)} 0 1 0 ${x0} ${iBottom} A ${round(ir)} ${round(ir)} 0 1 0 ${x0} ${iTop} Z`
    return `${outer} ${inner}`
  }
  const start = pointOnCircle(cx, cy, r, startAngle)
  const end = pointOnCircle(cx, cy, r, endAngle)
  const largeArc = sweep > Math.PI ? 1 : 0
  if (ir <= 0) {
    return `M ${round(cx)} ${round(cy)} L ${round(start.x)} ${round(start.y)} ` +
      `A ${round(r)} ${round(r)} 0 ${largeArc} 1 ${round(end.x)} ${round(end.y)} Z`
  }
  const innerStart = pointOnCircle(cx, cy, ir, startAngle)
  const innerEnd = pointOnCircle(cx, cy, ir, endAngle)
  return `M ${round(start.x)} ${round(start.y)} ` +
    `A ${round(r)} ${round(r)} 0 ${largeArc} 1 ${round(end.x)} ${round(end.y)} ` +
    `L ${round(innerEnd.x)} ${round(innerEnd.y)} ` +
    `A ${round(ir)} ${round(ir)} 0 ${largeArc} 0 ${round(innerStart.x)} ${round(innerStart.y)} Z`
}

function pointOnCircle(cx: number, cy: number, r: number, angle: number): { x: number; y: number } {
  // angle 0 = 12 o'clock (straight up); positive = clockwise.
  return {
    x: cx + r * Math.sin(angle),
    y: cy - r * Math.cos(angle),
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}

interface LegendRowMetrics {
  block: PixelTextBlock
  lines: readonly string[]
  fraction: number
  textWidth: number
  reservedWidth: number
}

/**
 * Lay out a parsed pie chart. Sorting is intentionally NOT applied — slices
 * follow source order, matching Mermaid's documented clockwise ordering.
 */
export function layoutPieChart(
  chart: PieChart,
  options: RenderOptions = {},
  visual: PieVisualConfig = DEFAULT_PIE_VISUAL_CONFIG,
  styleFace?: Readonly<InternalStyleFace>,
): PositionedPieChart {
  const natural = placePieChart(chart, options, visual, styleFace)
  const maxWidth = options.pie?.maxWidth
  if (maxWidth === undefined) return natural
  return fitChartWidth(natural, maxWidth, attempt => {
    if (attempt !== 1) return undefined
    const legendPosition = visual.legendPositionExplicit || visual.legendPosition !== 'right' ? visual.legendPosition : 'bottom'
    return placePieChart(chart, options, { ...visual, legendPosition }, styleFace, maxWidth)
  })
}

function placePieChart(chart: PieChart, options: RenderOptions, visual: PieVisualConfig, styleFace?: Readonly<InternalStyleFace>, maxWidth?: number): PositionedPieChart {
  const style = resolveRenderStyle(options, PIE_STYLE_DEFAULTS, styleFace)
  const total = pieTotal(chart.entries)

  const radius = PIE.radius
  const innerRadius = visual.donutHole > 0 ? round(visual.donutHole * radius) : 0
  // Slice angles: clockwise from 12 o'clock, source order.
  const angles: SliceAngles[] = []
  for (let i = 0, angle = 0; i < chart.entries.length; i++) {
    const fraction = total > 0 ? chart.entries[i]!.value / total : 0
    const endAngle = total > 0 ? angle + fraction * Math.PI * 2 : angle
    angles.push({ fraction, startAngle: angle, endAngle })
    angle = endAngle
  }
  // Slice labels are planned first: one that goes outside the disk needs
  // room past the radius on its side, which the canvas reserves around it.
  const outerRing = visual.outerStrokeWidth !== undefined || visual.outerStrokeColor !== undefined ? visual.outerStrokeWidth ?? 2 : 0
  const sliceStroke = (visual.strokeWidth ?? style.nodeLineWidth) / 2
  const labelPlan = planSliceLabels(angles, radius, innerRadius, radius + Math.max(outerRing, sliceStroke), sliceStroke, visual)
  const disk = { left: radius + labelPlan.band.left, right: radius + labelPlan.band.right, top: radius + labelPlan.band.top, bottom: radius + labelPlan.band.bottom }
  const diskWidth = disk.left + disk.right
  const diskHeight = disk.top + disk.bottom
  // Wrapping cannot make the circle narrower. An infeasible request should
  // not create a taller legend than this unavoidable canvas needs.
  const wrapWidth = maxWidth === undefined ? undefined : Math.max(maxWidth, diskWidth + PIE.paddingX * 2)
  const legendOverhead = PIE.paddingX * 2 + PIE.legendSwatch + PIE.legendSwatchToText +
    (visual.legendPosition === 'left' || visual.legendPosition === 'right' ? diskWidth + PIE.circleToLegendGap : 0)
  const legendWrapWidth = wrapWidth === undefined || wrapWidth <= legendOverhead ? undefined : wrapWidth - legendOverhead

  // Title/legend typography comes from the same resolved config the renderer
  // uses, so larger documented theme sizes reserve geometry by construction.
  const titleFontSize = visual.titleTextSize ?? style.groupHeaderFontSize
  const legendFontSize = visual.legendTextSize ?? style.nodeLabelFontSize
  const legendLineHeight = legendFontSize * 1.3
  let titleBlock = chart.title ? preparePixelText(chart.displayTitle ?? chart.title, {
    display: chart.displayTitle === undefined ? 'formatted' : 'literal', transform: style.groupTextTransform,
    fontSize: titleFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, safeFont: true,
    ...(wrapWidth === undefined ? {} : { maxWidth: wrapWidth - PIE.paddingX * 2 }),
  }) : undefined
  if (titleBlock && wrapWidth !== undefined && titleBlock.width > wrapWidth - PIE.paddingX * 2 + 0.01) {
    titleBlock = preparePixelText(titleBlock.prepared, titleBlock)
  }
  const renderedTitle = titleBlock?.text
  const titleBlockHeight = titleBlock ? titleBlock.height : 0
  const titleHeight = titleBlock ? titleBlockHeight + PIE.titleGap : 0
  const titleWidth = titleBlock?.width ?? 0
  const staticHighlight = visual.highlightSlice === 'hover' ? undefined : visual.highlightSlice

  // Legend metrics — one row per entry. Only actual newline characters span
  // multiple lines; authored `<br/>` is literal Pie text. The value/percent
  // suffix rides on the last line, and each line is measured independently.
  const rows: LegendRowMetrics[] = chart.entries.map(e => {
    const fraction = total > 0 ? e.value / total : 0
    const valuePart = chart.showData ? ` [${formatPieValue(e.value)}]` : ''
    const suffix = `${valuePart} (${formatPiePercent(fraction)})`
    const labelLines = (e.displayLabel ?? e.label).split('\n')
    const fontWeight = staticHighlight === e.label
      ? PIE_LEGEND_HIGHLIGHT_FONT_WEIGHT
      : style.nodeLabelFontWeight
    const source = labelLines.map((line, k) => k === labelLines.length - 1 ? `${line}${suffix}` : line).join('\n')
    const highlightScale = fontWeight === PIE_LEGEND_HIGHLIGHT_FONT_WEIGHT ? PIE.legendHighlightWidthScale : 1
    const textBudget = visual.legendPosition === 'center' ? undefined : legendWrapWidth === undefined ? undefined : legendWrapWidth / highlightScale
    let block = preparePixelText(source, {
      display: e.displayLabel === undefined ? 'formatted' : 'literal', transform: style.nodeTextTransform,
      fontSize: legendFontSize, fontWeight, letterSpacing: style.nodeLetterSpacing, safeFont: true,
      ...(textBudget === undefined ? {} : { maxWidth: textBudget }),
    })
    // A grapheme wider than the column makes this wrapping request infeasible.
    // Keep its prepared display interpretation and typography without wrapping.
    if (textBudget !== undefined && block.width > textBudget + 0.01) block = preparePixelText(block.prepared, block)
    const lines = block.lines
    const measuredTextWidth = block.width
    const textWidth = fontWeight === PIE_LEGEND_HIGHLIGHT_FONT_WEIGHT
      ? measuredTextWidth * PIE.legendHighlightWidthScale
      : measuredTextWidth
    return { block, lines, fraction, textWidth, reservedWidth: textWidth }
  })
  const legendRowOptions = {
    gap: PIE.legendRowGap, minRowHeight: PIE.legendSwatch,
    leadingWidth: PIE.legendSwatch + PIE.legendSwatchToText, columnGap: PIE.legendColumnGap,
    ...(wrapWidth !== undefined && (visual.legendPosition === 'top' || visual.legendPosition === 'bottom') ? { maxWidth: wrapWidth - PIE.paddingX * 2 } : {}),
  }
  const legendRows = layoutTextColumns(rows, legendRowOptions)
  const legendWidth = legendRows.width
  const legendHeight = legendRows.height

  // Geometry: circle + legend arranged by legendPosition; the canvas always
  // contains both plus the title (a repositioned legend must never clip).
  const contentTop = PIE.paddingY + titleHeight
  const position = visual.legendPosition

  let cx: number
  let cy: number
  let legendX: number
  let legendTop: number
  let width: number
  let height: number

  if (position === 'left' || position === 'right') {
    const contentHeight = Math.max(diskHeight, legendHeight)
    cy = contentTop + (contentHeight - diskHeight) / 2 + disk.top
    legendTop = contentTop + (contentHeight - legendHeight) / 2
    if (position === 'right') {
      cx = PIE.paddingX + disk.left
      legendX = cx + disk.right + PIE.circleToLegendGap
      width = legendX + legendWidth + PIE.paddingX
    } else {
      legendX = PIE.paddingX
      cx = PIE.paddingX + legendWidth + PIE.circleToLegendGap + disk.left
      width = cx + disk.right + PIE.paddingX
    }
    width = Math.max(width, titleWidth + 2 * PIE.paddingX)
    height = contentTop + contentHeight + PIE.paddingY
  } else {
    // Stacked (top/bottom) and centered layouts share a centered content column.
    const contentWidth = Math.max(diskWidth, legendWidth)
    width = Math.max(PIE.paddingX * 2 + contentWidth, titleWidth + 2 * PIE.paddingX)
    const contentLeft = (width - contentWidth) / 2
    cx = contentLeft + (contentWidth - diskWidth) / 2 + disk.left
    legendX = contentLeft + (contentWidth - legendWidth) / 2
    if (position === 'top') {
      legendTop = contentTop
      cy = contentTop + legendHeight + PIE.circleToLegendStackGap + disk.top
      height = cy + disk.bottom + PIE.paddingY
    } else if (position === 'bottom') {
      cy = contentTop + disk.top
      legendTop = cy + disk.bottom + PIE.circleToLegendStackGap
      height = legendTop + legendHeight + PIE.paddingY
    } else {
      // center: the legend block overlays the circle center (pairs with a
      // donut hole large enough to hold it).
      const contentHeight = Math.max(diskHeight, legendHeight)
      cy = contentTop + (contentHeight - diskHeight) / 2 + disk.top
      legendTop = cy - legendHeight / 2
      height = contentTop + contentHeight + PIE.paddingY
    }
  }

  const slices: PositionedPieSlice[] = chart.entries.map((entry, i) => {
    const { fraction, startAngle, endAngle } = angles[i]!
    return {
      label: entry.label,
      ...(entry.displayLabel === undefined ? {} : { displayLabel: entry.displayLabel }),
      value: entry.value,
      fraction,
      startAngle,
      endAngle,
      path: slicePath(cx, cy, radius, startAngle, endAngle, innerRadius),
    }
  })

  for (const slice of slices) {
    const mid = (slice.startAngle + slice.endAngle) / 2
    const labelRadius = radius * visual.textPosition
    const text = `${(slice.displayLabel ?? slice.label).replace(/\n/g, ' ')}: ${formatPieValue(slice.value)} (${formatPiePercent(slice.fraction)})`
    slice.tooltip = layoutTooltip(round(round(cx) + labelRadius * Math.sin(mid)), round(round(cy) - labelRadius * Math.cos(mid)), text)
  }
  // Legend rows.
  const placedLegendRows = layoutTextColumns(rows, { ...legendRowOptions, top: legendTop })
  const legend: PositionedPieLegendItem[] = placedLegendRows.rows.map(({ item: row, x = 0, top, textY }, i) => {
    const entry = chart.entries[i]!
    const item: PositionedPieLegendItem = {
      label: entry.label,
      ...(entry.displayLabel === undefined ? {} : { literalText: true as const }),
      value: entry.value,
      fraction: row.fraction,
      x: round(legendX + x),
      y: round(top),
      swatchSize: PIE.legendSwatch,
      textX: round(legendX + x + PIE.legendSwatch + PIE.legendSwatchToText),
      textY: round(textY),
      lines: row.lines,
      block: row.block,
      textWidth: round(row.textWidth),
    }
    return item
  })

  // Slice labels on the placed disk: one outside it keeps clear of the
  // title and the legend rows too.
  const legendBoxes = legend.map(item => rectangleFromEdges(
    item.x, Math.min(item.y, item.textY - (item.block?.height ?? legendLineHeight) / 2),
    item.textX + item.textWidth, Math.max(item.y + item.swatchSize, item.textY + (item.block?.height ?? legendLineHeight) / 2),
  ))
  const titleBox = titleBlock ? [rectangleFromEdges(width / 2 - titleWidth / 2, PIE.paddingY, width / 2 + titleWidth / 2, PIE.paddingY + titleBlockHeight)] : []
  placeSliceLabels(labelPlan, slices, cx, cy, [...titleBox, ...legendBoxes], rectangleFromEdges(2, 2, width - 2, height - 2))
  for (const slice of slices) if (slice.pctLabel) slice.pctLabel.block = preparePixelText(slice.pctLabel.text, { display: 'literal', fontSize: slice.pctLabel.fontSize, fontWeight: PIE.sliceLabelFontWeight })

  return {
    width: round(width),
    height: round(height),
    title: chart.title
      ? {
        text: renderedTitle!, block: titleBlock, x: round(width / 2), y: PIE.paddingY + titleBlockHeight / 2,
        ...(chart.displayTitle === undefined ? {} : { literalText: true as const }),
      }
      : undefined,
    cx: round(cx),
    cy: round(cy),
    radius,
    innerRadius,
    slices,
    legend,
    showData: chart.showData,
    total,
    visual,
  }
}

// ---------------------------------------------------------------------------
// Slice label placement (single home for the small-slice policy)
// ---------------------------------------------------------------------------

const overlaps = (a: Rectangle, b: Rectangle): boolean =>
  Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1

const pointBoxDistance = (x: number, y: number, box: Rectangle): number =>
  Math.hypot(Math.max(box.x - x, 0, x - box.right), Math.max(box.y - y, 0, y - box.bottom))

/** Distance from the segment (ax, ay)-(bx, by) to a box; 0 when it enters it. */
function segmentBoxDistance(ax: number, ay: number, bx: number, by: number, box: Rectangle): number {
  // Liang-Barsky: does the segment enter the box?
  let t0 = 0, t1 = 1
  const dx = bx - ax, dy = by - ay
  const enters = ([[-dx, ax - box.x], [dx, box.right - ax], [-dy, ay - box.y], [dy, box.bottom - ay]] as const).every(([p, q]) => {
    if (p === 0) return q >= 0
    const t = q / p
    if (p < 0) t0 = Math.max(t0, t)
    else t1 = Math.min(t1, t)
    return t0 <= t1
  })
  if (enters) return 0
  const toSegment = (x: number, y: number): number => {
    const len = dx * dx + dy * dy
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len))
    return Math.hypot(x - (ax + t * dx), y - (ay + t * dy))
  }
  return Math.min(pointBoxDistance(ax, ay, box), pointBoxDistance(bx, by, box),
    toSegment(box.x, box.y), toSegment(box.right, box.y), toSegment(box.right, box.bottom), toSegment(box.x, box.bottom))
}

/** Whether a label box lies inside its own wedge, `pad` clear of the rim, the
 * hole and both straight edges. A connected box inside the disk that touches
 * neither edge and whose centre is in the wedge lies wholly in the wedge. */
function fitsWedge(box: Rectangle, cx: number, cy: number, start: number, end: number, inner: number, outer: number, pad: number): boolean {
  const corners = [[box.x, box.y], [box.right, box.y], [box.right, box.bottom], [box.x, box.bottom]] as const
  if (corners.some(([x, y]) => Math.hypot(x - cx, y - cy) > outer - pad)) return false
  if (inner > 0 && pointBoxDistance(cx, cy, box) < inner + pad) return false
  if (end - start >= Math.PI * 2 - 1e-9) return true
  const mx = (box.x + box.right) / 2, my = (box.y + box.bottom) / 2
  const angle = (Math.atan2(mx - cx, cy - my) + Math.PI * 2) % (Math.PI * 2)
  if (angle < start || angle > end) return false
  return [start, end].every(edge => segmentBoxDistance(cx, cy, cx + outer * Math.sin(edge), cy - outer * Math.cos(edge), box) >= pad)
}

interface SliceAngles { fraction: number; startAngle: number; endAngle: number }

interface SliceLabelPlan {
  fontSize: number
  boxHeight: number
  /** Where paint around the disk ends: the rim, or the outer ring's edge. */
  rim: number
  /** Admitted inside labels (offset from the centre) and, after them, the
   * labels that go outside, each in admission order. */
  labels: Array<{ index: number; text: string; halfWidth: number; mid: number; inside?: { dx: number; dy: number } }>
  /** Room the outside labels need past the radius on each side. */
  band: { left: number; right: number; top: number; bottom: number }
}

/**
 * Plan slice percentage labels, relative to the centre (so the canvas can
 * make room before the disk is placed). A label sits in its own wedge,
 * centred at radius * textPosition along the mid-angle (upstream's label-arc
 * centroid); when its box would cross the wedge's edges there it slides along
 * the mid-angle to the nearest radius where it fits. A label that fits
 * nowhere inside its wedge goes outside the disk on the mid-angle, with a
 * leader back to the rim. Policy:
 *   1. slices under 1% of the total get no label — upstream removes sub-1%
 *      slices from the drawing entirely (pieRenderer.ts `>= 1` filter), so its
 *      labels only ever exist for slices >= 1%; we keep the wedge (our
 *      faithfulness contract forbids dropping data) and suppress only the
 *      label. This also covers upstream's explicit "0%"-text filter.
 *   2. inside labels are admitted largest-slice-first (ties: source order); a
 *      label whose inside spot overlaps an admitted label goes outside, where
 *      labels are admitted in the same order and one that finds no clear
 *      spot is suppressed, so no two rendered labels collide — the guarantee
 *      upstream lacks for runs of thin slices.
 */
function planSliceLabels(slices: readonly SliceAngles[], radius: number, innerRadius: number, rim: number, sliceStroke: number, visual: PieVisualConfig): SliceLabelPlan {
  const labelRadius = radius * visual.textPosition
  const fontSize = visual.sectionTextSize ?? PIE.sliceLabelFontSize
  const boxHeight = fontSize * 1.1
  const pad = sliceStroke + 1
  interface Candidate { index: number; fraction: number; text: string; halfWidth: number; mid: number; inside?: { dx: number; dy: number } }
  const candidates: Candidate[] = []
  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i]!
    if (slice.fraction < 0.01) continue
    const text = formatPieSlicePercent(slice.fraction)
    if (text === '0%') continue
    if (!(slice.endAngle - slice.startAngle > 0)) continue
    const halfWidth = measureTextWidth(text, fontSize, PIE.sliceLabelFontWeight) / 2
    const mid = (slice.startAngle + slice.endAngle) / 2
    const candidate: Candidate = { index: i, fraction: slice.fraction, text, halfWidth, mid }
    // The textPosition radius first, then the nearest radii either way.
    for (let k = 0; k <= Math.ceil(radius / 2) && !candidate.inside; k++) {
      for (const r of k === 0 ? [labelRadius] : [labelRadius + 2 * k, labelRadius - 2 * k]) {
        if (r <= innerRadius || r >= radius) continue
        const dx = r * Math.sin(mid), dy = -r * Math.cos(mid)
        if (fitsWedge(labelBox(dx, dy, halfWidth, boxHeight), 0, 0, slice.startAngle, slice.endAngle, innerRadius, radius, pad)) { candidate.inside = { dx, dy }; break }
      }
    }
    candidates.push(candidate)
  }
  // Largest-first admission; source order breaks ties deterministically.
  candidates.sort((a, b) => (b.fraction - a.fraction) || (a.index - b.index))
  const placed: Rectangle[] = []
  const inside: Candidate[] = []
  const outside: Candidate[] = []
  for (const candidate of candidates) {
    const box = candidate.inside && labelBox(candidate.inside.dx, candidate.inside.dy, candidate.halfWidth, boxHeight)
    if (box && !placed.some(other => overlaps(box, other))) { placed.push(box); inside.push(candidate); continue }
    outside.push({ ...candidate, inside: undefined })
  }
  const band = { left: 0, right: 0, top: 0, bottom: 0 }
  for (const candidate of outside) {
    const { x, y } = outsideCentre(candidate.mid, candidate.halfWidth, boxHeight, rim, 0)
    band.left = Math.max(band.left, candidate.halfWidth - x - radius)
    band.right = Math.max(band.right, x + candidate.halfWidth - radius)
    band.top = Math.max(band.top, boxHeight / 2 - y - radius)
    band.bottom = Math.max(band.bottom, y + boxHeight / 2 - radius)
  }
  return { fontSize, boxHeight, rim, labels: [...inside, ...outside], band }
}

const labelBox = (x: number, y: number, halfWidth: number, height: number): Rectangle => rectangleFromEdges(x - halfWidth, y - height / 2, x + halfWidth, y + height / 2)

/** An outside label's centre, from the disk's centre: its box's near side
 * meets the mid-angle ray a leader's length past the rim, or `step` half
 * label heights farther. Returns the reach where its leader ends. */
function outsideCentre(mid: number, halfWidth: number, boxHeight: number, rim: number, step: number): { x: number; y: number; reach: number } {
  const ux = Math.sin(mid), uy = -Math.cos(mid)
  const entry = Math.min(Math.abs(ux) > 1e-9 ? halfWidth / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-9 ? boxHeight / 2 / Math.abs(uy) : Infinity)
  const reach = rim + PIE.sliceLeaderLength + step * boxHeight / 2
  return { x: (reach + entry) * ux, y: (reach + entry) * uy, reach }
}

/** Put the planned labels on the placed disk. An outside label keeps clear of
 * the canvas edge, the disk, the title, the legend and other labels and
 * leaders, trying farther spots on its ray before it is suppressed. */
function placeSliceLabels(plan: SliceLabelPlan, slices: PositionedPieSlice[], cx: number, cy: number, obstacles: readonly Rectangle[], canvas: Rectangle): void {
  const { fontSize, boxHeight, rim } = plan
  const placed: Rectangle[] = []
  const leaders: Array<readonly [number, number, number, number]> = []
  for (const candidate of plan.labels) {
    if (candidate.inside) {
      const x = round(cx + candidate.inside.dx), y = round(cy + candidate.inside.dy)
      placed.push(labelBox(x, y, candidate.halfWidth, boxHeight))
      slices[candidate.index]!.pctLabel = { text: candidate.text, x, y, fontSize }
      continue
    }
    const ux = Math.sin(candidate.mid), uy = -Math.cos(candidate.mid)
    for (let step = 0; step < 4; step++) {
      const centre = outsideCentre(candidate.mid, candidate.halfWidth, boxHeight, rim, step)
      const x = round(cx + centre.x), y = round(cy + centre.y)
      const box = labelBox(x, y, candidate.halfWidth, boxHeight)
      if (box.x < canvas.x || box.y < canvas.y || box.right > canvas.right || box.bottom > canvas.bottom) continue
      if (pointBoxDistance(cx, cy, box) < rim + 2 || [...placed, ...obstacles].some(other => overlaps(box, other))) continue
      const leader = { x1: round(cx + (rim + 1) * ux), y1: round(cy + (rim + 1) * uy), x2: round(cx + (centre.reach - 2) * ux), y2: round(cy + (centre.reach - 2) * uy) }
      // The leader is ink too: it clears the labels, title and legend its box
      // clears. Leaders are radial from one centre, so two never cross.
      if ([...placed, ...obstacles].some(other => segmentBoxDistance(leader.x1, leader.y1, leader.x2, leader.y2, other) < 1)) continue
      if (leaders.some(([x1, y1, x2, y2]) => segmentBoxDistance(x1, y1, x2, y2, box) < 1)) continue
      placed.push(box)
      leaders.push([leader.x1, leader.y1, leader.x2, leader.y2])
      slices[candidate.index]!.pctLabel = { text: candidate.text, x, y, fontSize, leader }
      break
    }
  }
}
