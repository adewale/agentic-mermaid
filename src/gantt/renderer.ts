import { dependencyArrowMarker, dependencyStrokeWidth } from './dependency-paint.ts'
import { sceneLowering, type DrawingFactory, type DrawingDocument } from '../scene/drawing.ts'
import { type PixelTextBlock, pixelTextLine, preparePixelText } from '../shared/prepared-text.ts'
// ============================================================================
// Gantt SVG renderer (docs/design/families/gantt.md §4).
//
// Consumes the resolved GanttLayoutResult — never computes dates. The layout
// is first lowered to a SceneGraph (SPEC §3.1): every visual mark becomes a
// scene node carrying semantic fields (role, geometry, paint, channels,
// stable id). renderGanttSvg() uses DefaultBackend serialization of that scene;
// styled backends redraw the same
// scene — task bars carry status/progress channels so styled passes are never
// blind to done/active/crit semantics.
//
// Theme roles map to the shared CSS custom properties:
//   text  → axis/task/date labels  (var(--_text) / var(--_text-muted))
//   node  → bars + milestones      (var(--_arrow), the repaired accent)
//   edge  → grid lines, today/vert markers (var(--_line), the repaired line)
//   group → section bands          (var(--surface))
//
// Status classes: gantt-bar, gantt-bar-done, gantt-bar-active, gantt-bar-crit,
// gantt-milestone, gantt-vert-marker. Task labels live in the left label
// column (fg-on-bg), never on the bars, so text contrast holds in light and
// dark themes by construction.
//
// Deterministic: no Math.random, no Date.now. The today marker draws only
// when the caller supplied a clock (options.ganttToday → schedule.today).
// ============================================================================
import { DefaultBackend } from '../scene/backend.ts'
import type { MarkAttributes, MarkerDescriptor, MarkPaint, SceneNode, SemanticChannels } from '../scene/ir.ts'
import { serializeMarkerResources } from '../scene/marker-resources.ts'
import { hashId } from '../scene/seed.ts'
import { resolveRoleStyle } from '../scene/style-registry.ts'
import type { RoleStyleSpec } from '../scene/style-spec.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import { applyTextTransform } from '../styles.ts'
import { buildShadowDefs, buildStyleBlock, svgOpenTag } from '../theme.ts'
import type { RenderContext } from '../types.ts'
import { ganttAxisLabelOffset, ganttTitleFontSize, ganttTitleFontWeight, ganttTitleY, resolveGanttRenderStyle } from './layout.ts'
import { parseTodayMarkerStyle } from './today-marker.ts'
import type { GanttLayoutResult } from './types.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'

const GS = {
  barRadius: 3,
} as const

/** Dependency arrow opacity, shared by each line and its arrowhead. */
const DEP_ARROW_OPACITY = { plain: '0.6', critical: '0.95' } as const

/** Resolved paint tokens for the scene-mark paints, which the writer draws. */
interface GanttPalette {
  groupFill: string
  groupOpacity: string
  excludedFill: string
  edgeStroke: string
  nodeFill: string
  nodeBorder: string
  doneFill: string
  criticalStroke: string
  titleFill: string
  groupText: string
  taskText: string
  axisText: string
}

function ganttPalette(style: ResolvedRenderStyle, colors: RenderContext<GanttLayoutResult>['colors']): GanttPalette {
  // Theme line/accent/border ink is drawn through the renderer's repaired
  // tokens (--_line, --_arrow, --_node-stroke: lifted to 3:1 on the page), as
  // other families draw it, so an unreadable theme line or accent never
  // leaves the grid and bars faint. Unset tokens keep their own fallback.
  const line = colors.line !== undefined ? 'var(--_line)' : colors.border !== undefined ? 'var(--_node-stroke)' : 'var(--fg)'
  const accent = colors.accent !== undefined ? 'var(--_arrow)' : 'var(--fg)'
  const muted = colors.muted !== undefined ? 'var(--muted)' : colors.line !== undefined ? 'var(--_line)' : 'var(--fg)'
  return {
    groupFill: style.groupFillColor ?? 'var(--surface, var(--fg))',
    groupOpacity: style.groupFillColor ? '1' : '0.07',
    excludedFill: style.edgeStrokeColor ?? 'var(--muted, var(--line, var(--fg)))',
    edgeStroke: style.edgeStrokeColor ?? line,
    nodeFill: style.nodeFillColor ?? accent,
    nodeBorder: style.nodeBorderColor ?? 'var(--fg)',
    doneFill: style.nodeFillColor ?? muted,
    criticalStroke: style.nodeBorderColor ?? style.edgeStrokeColor ?? accent,
    // Text takes the theme's text tones, which are contrast-repaired against
    // the page and its tints; raw --fg/--muted are palette inputs and can sit
    // under WCAG AA on their own page (solarized, tokyo-night-light).
    titleFill: style.groupTextColor ?? style.nodeTextColor ?? 'var(--_text)',
    groupText: style.groupTextColor ?? style.nodeTextColor ?? 'var(--_text)',
    taskText: style.nodeTextColor ?? 'var(--_text)',
    axisText: style.edgeTextColor ?? style.groupTextColor ?? 'var(--_text-muted)',
  }
}

/** Opt-in overlay flags (RenderOptions.gantt), pre-gated on the layout
 *  actually having something to draw. */
interface GanttOverlayFlags {
  dependencyArrows: boolean
  criticalBars: boolean
  criticalArrows: boolean
}

function statusClass(tags: readonly string[]): string {
  if (tags.includes('crit')) return 'gantt-bar gantt-bar-crit'
  if (tags.includes('active')) return 'gantt-bar gantt-bar-active'
  if (tags.includes('done')) return 'gantt-bar gantt-bar-done'
  return 'gantt-bar'
}

/** Semantic status channel — same precedence as statusClass(). */
function statusChannel(tags: readonly string[]): 'done' | 'active' | 'crit' | undefined {
  if (tags.includes('crit')) return 'crit'
  if (tags.includes('active')) return 'active'
  if (tags.includes('done')) return 'done'
  return undefined
}

/** `color` mixed with the page: an opaque lighter body, not a translucent one. */
function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, var(--bg))`
}

/** Bar and milestone paint per status, one distinct cue per terminal glyph
 *  (█ plain, ▓ active, ▒ crit, ░ done): plain is a solid body; active a
 *  lighter body inside an outline; crit a pale body inside a heavy outline;
 *  done a pale body inside a dashed outline. Plain, active and crit bodies
 *  are tints of one ink, so they stay apart whatever the palette (also one
 *  whose accent is its foreground); none differs by opacity alone. */
function statusPaint(status: 'done' | 'active' | 'crit' | undefined, p: GanttPalette, style: ResolvedRenderStyle): MarkPaint {
  switch (status) {
    case 'crit':
      return { fill: tint(p.nodeFill, 25), stroke: p.criticalStroke, strokeWidth: String(Math.max(2.5, style.nodeLineWidth * 2)) }
    case 'active':
      return { fill: tint(p.nodeFill, 60), stroke: p.nodeBorder, strokeWidth: String(Math.max(1.5, style.nodeLineWidth)) }
    case 'done':
      return { fill: tint(p.doneFill, 30), stroke: p.doneFill, strokeWidth: String(Math.max(1.25, style.nodeLineWidth)), strokeDasharray: '3 2' }
    default:
      return style.nodeBorderColor
        ? { fill: p.nodeFill, stroke: p.nodeBorder, strokeWidth: String(style.nodeLineWidth) }
        : { fill: p.nodeFill, stroke: 'none' }
  }
}

/** A literal label. A prepared block takes the shared baseline shift; an
 *  unprepared label is centred on y by its dominant baseline. */
function textMark<T>(marks: DrawingFactory<T>, id: string, role: SceneNode['role'], x: number, y: number, content: string, cls: string, size: number, weight: number, fill: string, anchor: 'start' | 'middle' | 'end' = 'start', letterSpacing = 0, channels?: SemanticChannels, block?: PixelTextBlock): T {
  return marks.text({
    id,
    role,
    text: content,
    x: r(x),
    y: r(y),
    fontSize: size,
    block,
    fontWeight: weight,
    letterSpacing,
    display: 'literal',
    anchor,
    paint: { fill },
    channels,
    attributes: { className: cls },
    ...(block ? {} : { baselineShift: 0, dominantBaseline: 'middle' as const }),
  })
}

/** The boxes the task labels are drawn in, from the anchors and measured
 * blocks the label marks use, padded by 2px: grid rules stop at them. */
function ganttTaskLabelBoxes(layout: GanttLayoutResult, style: ResolvedRenderStyle): Rectangle[] {
  const pad = 2
  return layout.bars.map(bar => {
    const block = bar.labelBlock ?? preparePixelText(bar.label, { display: 'literal', transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing })
    const position = bar.labelPosition ?? { x: 16, y: bar.y + bar.h / 2, anchor: 'start' as const }
    const lineHeight = block.lineHeight, lines = layout.compact ? 1 : Math.max(1, block.lines.length, bar.labelLines?.length ?? 0)
    const anchor = layout.compact ? position.anchor : 'start'
    const x0 = anchor === 'start' ? position.x : position.x - block.width
    return rectangleFromEdges(x0 - pad, position.y - lineHeight / 2 - pad, x0 + block.width + pad, position.y + (lines - 0.5) * lineHeight + pad)
  })
}

function rolePaint(style: Readonly<RoleStyleSpec> | undefined): MarkPaint {
  if (!style) return {}
  const width = style.lineWidth === undefined ? undefined : style.cue === 'outline' ? style.lineWidth + 1 : style.cue === 'double-line' ? style.lineWidth + 2 : style.lineWidth
  const dash = style.cue === 'pattern' ? '3 2' : style.cue === 'double-line' ? '8 2 2 2' : undefined
  return {
    ...(style.fillColor !== undefined ? { fill: style.fillColor } : {}),
    ...((style.strokeColor ?? style.borderColor) ? { stroke: style.strokeColor ?? style.borderColor } : {}),
    ...(width !== undefined ? { strokeWidth: String(width) } : {}),
    ...(dash !== undefined ? { strokeDasharray: dash } : {}),
  }
}

/** Inert hooks on a bar or milestone: its classes, task key, brand cue and
 *  sanitized link metadata. */
function taskHooks(className: string, task: string, style: Readonly<RoleStyleSpec> | undefined, href: string | undefined): MarkAttributes {
  return {
    className,
    data: {
      task,
      ...(style?.cue && style.cue !== 'none' ? { 'brand-cue': style.cue } : {}),
      // Static output exposes sanitized inert metadata for downstream
      // consumers; it must not claim keyboard-link semantics without an
      // executable anchor.
      ...(href ? { href } : {}),
    },
  }
}

function r(n: number): number {
  return Math.round(n * 100) / 100
}

export function renderGanttSvg(ctx: RenderContext<GanttLayoutResult>): string {
  return DefaultBackend.render(lowerGanttScene(ctx), { seed: 0 })
}

/**
 * Lower a gantt layout to the SceneGraph IR in canonical mark order.
 */
export function lowerGanttDrawing<T>(marks: DrawingFactory<T>, ctx: RenderContext<GanttLayoutResult>): DrawingDocument<T> {
  const { positioned: layout, colors, resolved } = ctx
  const options = resolved.renderOptions
  const font = colors.font ?? 'Inter'
  const transparent = options.transparent ?? false
  const style = resolveGanttRenderStyle(options, resolved.styleFace)
  const palette = ganttPalette(style, colors)
  const parts: T[] = []

  // Opt-in dependency/critical-path overlay (RenderOptions.gantt) — both
  // default OFF, and every overlay branch below is byte-inert when off.
  const ganttOptions = options.gantt ?? {}
  const overlay: GanttOverlayFlags = {
    dependencyArrows: ganttOptions.dependencyArrows === true && layout.dependencies.length > 0,
    criticalBars: ganttOptions.criticalPath === true && layout.criticalTaskIndexes.length > 0,
    criticalArrows: ganttOptions.dependencyArrows === true && ganttOptions.criticalPath === true && layout.dependencies.some(d => d.critical),
  }
  const criticalPathSet = new Set(overlay.criticalBars ? layout.criticalTaskIndexes : [])

  // SVG root with CSS variables + shared style block. Every gantt mark is
  // written with its own paint and typography, so there is no family
  // stylesheet.
  parts.push(
    marks.documentOpen(
      {
        id: 'prelude',
        width: layout.width,
        height: layout.height,
        colors,
        transparent,
        font,
        hasMonoFont: false,
      },
      svgOpenTag(layout.width, layout.height, colors, transparent) + '\n' + buildStyleBlock(font, false, colors.shadow, colors.embedFontImport),
    ),
  )

  const shadowDefs = buildShadowDefs(colors)
  if (shadowDefs) parts.push(marks.definitions({ id: 'shadow-defs' }, `<defs>${shadowDefs}</defs>`))

  // Dependency arrowhead defs — content-hashed ids (the journey id-namespacing
  // pattern) so two different gantt SVGs inlined into one page cannot collide.
  const depMarkerId = `${ganttNamespace(layout)}-dep-arrow`
  const depMarkerCritId = `${depMarkerId}-crit`
  const dependencyMarkers: readonly MarkerDescriptor[] = [dependencyArrowMarker(depMarkerId, palette.edgeStroke), ...(overlay.criticalArrows ? [dependencyArrowMarker(depMarkerCritId, palette.criticalStroke)] : [])]
  if (overlay.dependencyArrows) {
    parts.push(marks.definitions({ id: 'defs', markerResources: dependencyMarkers }, `<defs>\n${serializeMarkerResources(dependencyMarkers)}\n</defs>`))
  }

  const plot = layout.plot
  const plotBottom = plot.y + plot.h

  // Section bands (role: section) — alternating tint behind each section.
  const bandOccurrence = new Map<string, number>()
  layout.sections.forEach((s, i) => {
    if (i % 2 === 0) {
      const key = s.label ?? ''
      const k = bandOccurrence.get(key) ?? 0
      bandOccurrence.set(key, k + 1)
      parts.push(
        marks.shape({
          id: `section-band:${key}#${k}`,
          role: 'section',
          geometry: { kind: 'rect', x: r(plot.x), y: r(s.y), width: r(plot.w), height: r(s.h) },
          paint: { fill: palette.groupFill, opacity: palette.groupOpacity },
          channels: s.label !== undefined ? { category: s.label } : undefined,
          attributes: { className: 'gantt-section-band' },
        }),
      )
    }
  })

  // Excluded-day shading bands (role: grid) — default-on upstream parity,
  // drawn AFTER the section tint and BEFORE grid lines and bars, so bands sit
  // behind every bar by paint order (the z-order invariant gate). A quiet
  // tint slightly stronger than the section band, so weekends read as "off".
  const excludedPaint: MarkPaint = { fill: palette.excludedFill, opacity: '0.1' }
  for (const band of layout.excludedBands) {
    parts.push(
      marks.shape({
        id: `excluded:${band.start}`,
        role: 'grid',
        geometry: { kind: 'rect', x: r(band.x), y: r(plot.y), width: r(band.w), height: r(plot.h) },
        paint: excludedPaint,
        attributes: { className: 'gantt-excluded-band' },
      }),
    )
  }

  // Grid lines at each tick (role: grid). A task label drawn in the plot
  // (compact mode sets it beside its bar, outside it) is text on the chart's
  // own surface: the rule stops short of the label's box and resumes below
  // it rather than striking it, in every look (official gantt.md#7, #10).
  const gridPaint: MarkPaint = {
    stroke: palette.edgeStroke,
    strokeWidth: String(style.lineWidth),
    opacity: style.edgeStrokeColor ? '0.6' : '0.45',
  }
  const labelBoxes = ganttTaskLabelBoxes(layout, style)
  for (const tick of layout.ticks) {
    const spans: Array<[number, number]> = []
    let top = plot.y
    for (const box of labelBoxes.filter(box => box.x <= tick.x && box.right >= tick.x && box.bottom > plot.y && box.y < plotBottom).sort((a, b) => a.y - b.y)) {
      if (box.y > top) spans.push([top, box.y])
      top = Math.max(top, box.bottom)
    }
    if (top < plotBottom) spans.push([top, plotBottom])
    const x = r(tick.x)
    parts.push(
      marks.shape({
        id: `grid:${tick.time}`,
        role: 'grid',
        geometry: spans.length === 1 && spans[0]![0] === plot.y && spans[0]![1] === plotBottom
          ? { kind: 'line', x1: x, y1: r(plot.y), x2: x, y2: r(plotBottom) }
          : { kind: 'path', d: spans.map(([y0, y1]) => `M ${x} ${r(y0)} L ${x} ${r(y1)}`).join(' ') },
        paint: gridPaint,
        attributes: { className: 'gantt-grid-line' },
      }),
    )
  }

  // Axis labels: bottom always; top additionally under `topAxis`.
  const axisOffset = ganttAxisLabelOffset(style)
  const bottomAxisOffset = axisOffset === 10 && style.edgeLabelFontSize === 11 ? 12 : Math.max(12, axisOffset)
  for (const tick of layout.ticks) {
    const label = tick.labelBlock?.text ?? applyTextTransform(tick.label, style.edgeTextTransform)
    parts.push(textMark(marks, `axis:${tick.time}:bottom`, 'axis', tick.x, plotBottom + bottomAxisOffset, label, 'gantt-axis-label', style.edgeLabelFontSize, style.edgeLabelFontWeight, palette.axisText, 'middle', style.edgeLetterSpacing, undefined, tick.labelBlock))
    if (layout.topAxis) {
      parts.push(textMark(marks, `axis:${tick.time}:top`, 'axis', tick.x, plot.y - axisOffset, label, 'gantt-axis-label', style.edgeLabelFontSize, style.edgeLabelFontWeight, palette.axisText, 'middle', style.edgeLetterSpacing, undefined, tick.labelBlock))
    }
  }

  // Section + task labels in the left column (roles: section / label).
  // layout.labelLines (when present) are pre-wrapped AND pre-transformed —
  // drawn verbatim, one text element per line; single-line labels keep the
  // exact historical mark (byte-identical below the wrap budget).
  const sectionLineHeight = style.groupHeaderFontSize * 1.3
  const taskLineHeight = style.nodeLabelFontSize * 1.3
  const sectionLabelOccurrence = new Map<string, number>()
  for (const s of layout.sections) {
    if (s.label !== undefined) {
      const k = sectionLabelOccurrence.get(s.label) ?? 0
      sectionLabelOccurrence.set(s.label, k + 1)
      const lines = s.labelBlock?.lines ?? s.labelLines ?? [applyTextTransform(s.label, style.groupTextTransform)]
      lines.forEach((line, li) => {
        const id = li === 0 ? `section-label:${s.label}#${k}` : `section-label:${s.label}#${k}/${li}`
        parts.push(
          textMark(marks, id, 'section', 8, s.y + layout.barHeight / 2 + 4 + li * (s.labelBlock?.lineHeight ?? sectionLineHeight), line, 'gantt-section-label', style.groupHeaderFontSize, style.groupHeaderFontWeight, palette.groupText, 'start', style.groupLetterSpacing, { category: s.label }, pixelTextLine(s.labelBlock, li)),
        )
      })
    }
  }
  // Compact mode packs several tasks into one lane, so the fixed left-column
  // slot would print their labels on top of each other (2026-07 overlap
  // audit). Each compact label sits beside its own task instead, left of it
  // when the lane has room there, else right of it; lane packing reserves
  // that room (src/gantt/layout.ts packCompactLaneExtents), opening another lane
  // when neither side is free. The first task of a lane keeps the
  // left-column look because its left room starts at the plot edge.
  const labelIdOccurrence = new Map<string, number>()
  const taskLabelId = (key: string) => {
    const k = labelIdOccurrence.get(key) ?? 0
    labelIdOccurrence.set(key, k + 1)
    return k === 0 ? `task-label:${key}` : `task-label:${key}#${k}`
  }
  if (!layout.compact) {
    for (const bar of layout.bars) {
      const lines = bar.labelBlock?.lines ?? bar.labelLines ?? [applyTextTransform(bar.label, style.nodeTextTransform)]
      const baseId = taskLabelId(bar.id ?? bar.label)
      lines.forEach((line, li) => {
        const id = li === 0 ? baseId : `${baseId}/${li}`
        parts.push(
          textMark(marks,
            id,
            'label',
            bar.labelPosition?.x ?? 16,
            (bar.labelPosition?.y ?? bar.y + bar.h / 2) + li * (bar.labelBlock?.lineHeight ?? taskLineHeight),
            line,
            'gantt-task-label',
            style.nodeLabelFontSize,
            style.nodeLabelFontWeight,
            palette.taskText,
            'start',
            style.nodeLetterSpacing,
            undefined,
            pixelTextLine(bar.labelBlock, li),
          ),
        )
      })
    }
  } else {
    // Layout placed each compact label in the room its lane packing reserved.
    const byRow = new Map<number, typeof layout.bars>()
    for (const bar of layout.bars) {
      const row = byRow.get(bar.y) ?? []
      row.push(bar)
      byRow.set(bar.y, row)
    }
    for (const row of byRow.values()) {
      row.sort((a, b) => a.x - b.x)
      for (const bar of row) {
        const block = bar.labelBlock ?? preparePixelText(bar.label, { display: 'literal', transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing })
        const position = bar.labelPosition ?? { x: 16, y: bar.y + bar.h / 2, anchor: 'start' as const }
        parts.push(textMark(marks, taskLabelId(bar.id ?? bar.label), 'label', position.x, position.y, block.text, 'gantt-task-label', style.nodeLabelFontSize, style.nodeLabelFontWeight, palette.taskText, position.anchor, style.nodeLetterSpacing, undefined, block))
      }
    }
  }

  // Bars + milestones (roles: task / milestone). Status/progress channels are
  // the key semantic payload — styled backends must never be blind to
  // done/active/crit when redrawing bars.
  const taskIdOccurrence = new Map<string, number>()
  const taskSceneId = (key: string) => {
    const k = taskIdOccurrence.get(key) ?? 0
    taskIdOccurrence.set(key, k + 1)
    return k === 0 ? `task:${key}` : `task:${key}#${k}`
  }
  const hrefByTask = new Map(layout.links.map(link => [link.taskIndex, link.href]))
  for (const bar of layout.bars) {
    const section = layout.sections[bar.sectionIndex]?.label
    const safeHref = options.security === 'strict' ? undefined : hrefByTask.get(bar.taskIndex)
    const taskKey = bar.id ?? bar.label
    // Critical-path emphasis (opt-in): the analysis-backed stronger stroke.
    const onCriticalPath = criticalPathSet.has(bar.taskIndex)
    const criticalPathCls = onCriticalPath ? ' gantt-bar-critical-path' : ''
    const criticalPathPaint: Partial<MarkPaint> = onCriticalPath ? { stroke: palette.criticalStroke, strokeWidth: String(Math.max(2, style.nodeLineWidth * 1.5)) } : {}
    if (bar.milestoneX !== undefined) {
      const cx = bar.milestoneX
      const cy = bar.y + bar.h / 2
      const radius = bar.h / 2
      // Status classes mirror the bar convention (item 6): done/active/crit
      // milestones differentiate exactly like done/active/crit bars do.
      const status = statusChannel(bar.tags)
      const cls = 'gantt-milestone' + (status !== undefined ? ` gantt-milestone-${status}` : '') + criticalPathCls
      const d = `M ${r(cx)} ${r(cy - radius)} L ${r(cx + radius)} ${r(cy)} L ${r(cx)} ${r(cy + radius)} L ${r(cx - radius)} ${r(cy)} Z`
      const channels: SemanticChannels = {
        ...(status !== undefined ? { status } : {}),
        ...(status === 'done' ? { progress: 1 } : {}),
        ...(onCriticalPath ? { emphasis: true } : {}),
        ...(section !== undefined ? { category: section } : {}),
      }
      const semanticStyle = resolveRoleStyle(resolved.styleFace, 'milestone', channels, { includeFallback: false })
      // Binding paint refines family defaults. Critical-path emphasis remains
      // the final family-owned stroke/weight authority.
      const milestonePaint: MarkPaint = { ...statusPaint(status, palette, style), ...rolePaint(semanticStyle), ...criticalPathPaint }
      parts.push(
        marks.shape({
          id: taskSceneId(taskKey),
          role: 'milestone',
          geometry: { kind: 'path', d },
          paint: milestonePaint,
          channels,
          attributes: taskHooks(cls, taskKey, semanticStyle, safeHref),
        }),
      )
      continue
    }
    const status = statusChannel(bar.tags)
    const channels: SemanticChannels = {
      ...(status !== undefined ? { status } : {}),
      // The layout carries no per-task completion fraction; 'done' is the
      // only completion signal, and it lands on the status channel.
      ...(status === 'done' ? { progress: 1 } : {}),
      ...(onCriticalPath ? { emphasis: true } : {}),
      ...(section !== undefined ? { category: section } : {}),
    }
    const semanticStyle = resolveRoleStyle(resolved.styleFace, 'task', channels, { includeFallback: false })
    const taskPaint: MarkPaint = { ...statusPaint(status, palette, style), ...rolePaint(semanticStyle), ...criticalPathPaint }
    parts.push(
      marks.shape({
        id: taskSceneId(taskKey),
        role: 'task',
        geometry: { kind: 'rect', x: r(bar.x), y: r(bar.y), width: r(Math.max(2, bar.w)), height: r(bar.h), rx: GS.barRadius, ry: GS.barRadius },
        paint: taskPaint,
        channels,
        attributes: taskHooks(`${statusClass(bar.tags)}${criticalPathCls}`, taskKey, semanticStyle, safeHref),
      }),
    )
  }

  // Dependency connectors (opt-in): quiet elbow arrows from predecessor end to
  // successor start, drawn over the bars they anchor to but crossing no bar's
  // interior (the routing invariant lives in layout.ts, not here). The
  // connector is deliberately quieter than the bars (the journey curve's
  // restraint); critical-path emphasis is the stronger stroke, never a
  // hard-coded red. Each arrow's group fades its line and arrowhead together
  // (DEP_ARROW_OPACITY), so the line does not show through its own head.
  if (overlay.dependencyArrows) {
    const barByTask = new Map(layout.bars.map(b => [b.taskIndex, b]))
    const depOccurrence = new Map<string, number>()
    for (const dep of layout.dependencies) {
      const fromKey = depTaskKey(barByTask.get(dep.fromTaskIndex))
      const toKey = depTaskKey(barByTask.get(dep.toTaskIndex))
      const key = `${fromKey}->${toKey}:${dep.kind}`
      const k = depOccurrence.get(key) ?? 0
      depOccurrence.set(key, k + 1)
      const critical = overlay.criticalArrows && dep.critical
      const cls = critical ? 'gantt-dep-arrow gantt-dep-arrow-crit' : 'gantt-dep-arrow'
      const markerId = critical ? depMarkerCritId : depMarkerId
      const points = dep.points.map(p => ({ x: r(p.x), y: r(p.y) }))
      const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
      const id = k === 0 ? `dep:${key}` : `dep:${key}#${k}`
      const arrow = marks.connector({
        id,
        role: 'edge',
        geometry: { kind: 'path', d, points },
        lineStyle: 'solid',
        paint: critical ? { stroke: palette.criticalStroke, strokeWidth: String(dependencyStrokeWidth(style.lineWidth, true)) } : { stroke: palette.edgeStroke, strokeWidth: String(dependencyStrokeWidth(style.lineWidth, false)) },
        markers: { mid: [], end: dependencyMarkers.find(marker => marker.id === markerId) },
        endpoints: { from: fromKey, to: toKey },
        relationship: { kind: dep.kind, direction: 'forward' },
        route: { ownership: 'layout' },
        channels: critical ? { status: 'crit', emphasis: true } : undefined,
        attributes: { className: cls },
      })
      parts.push(
        marks.group({
          id: `${id}:fade`,
          role: 'chrome',
          open: '<g>',
          close: '</g>',
          paint: { opacity: critical ? DEP_ARROW_OPACITY.critical : DEP_ARROW_OPACITY.plain },
          children: [{ node: arrow, indent: 0 }],
        }),
      )
    }
  }

  // Vert markers (role: marker-line): full-height line + label at the top.
  const vertPaint: MarkPaint = {
    stroke: palette.edgeStroke,
    strokeWidth: String(Math.max(2, style.lineWidth)),
    strokeDasharray: '6 3',
  }
  const vertOccurrence = new Map<string, number>()
  for (const v of layout.verts) {
    const k = vertOccurrence.get(v.label) ?? 0
    vertOccurrence.set(v.label, k + 1)
    parts.push(
      marks.shape({
        id: `vert:${v.label}#${k}`,
        role: 'marker-line',
        geometry: { kind: 'line', x1: r(v.x), y1: r(plot.y), x2: r(v.x), y2: r(plotBottom) },
        paint: vertPaint,
        attributes: { className: 'gantt-vert-marker' },
      }),
    )
    const label = v.labelBlock?.text ?? applyTextTransform(v.label, style.edgeTextTransform)
    const vertOffset = layout.topAxis ? Math.max(24, axisOffset + style.edgeLabelFontSize * 1.25) : axisOffset === 10 && style.edgeLabelFontSize === 11 ? 8 : axisOffset
    parts.push(textMark(marks, `vert-label:${v.label}#${k}`, 'axis', v.x, plot.y - vertOffset, label, 'gantt-axis-label', style.edgeLabelFontSize, Math.max(style.edgeLabelFontWeight, 600), palette.axisText, 'middle', style.edgeLetterSpacing, undefined, v.labelBlock))
  }

  // Today marker — only with a supplied clock. The todayMarker directive's
  // sanitized style payload (item 3) overrides the canonical marker paint,
  // property by property. No payload uses the canonical marker styling.
  if (layout.todayX !== undefined) {
    const todayStyle = layout.todayMarkerStyle !== undefined ? parseTodayMarkerStyle(layout.todayMarkerStyle) : undefined
    const overrides: Record<string, string> = Object.fromEntries(todayStyle?.applied ?? [])
    parts.push(
      marks.shape({
        id: 'today-marker',
        role: 'marker-line',
        geometry: { kind: 'line', x1: r(layout.todayX), y1: r(plot.y), x2: r(layout.todayX), y2: r(plotBottom) },
        paint: {
          stroke: overrides['stroke'] ?? style.edgeStrokeColor ?? (colors.accent !== undefined ? 'var(--_arrow)' : 'var(--fg)'),
          strokeWidth: overrides['stroke-width'] ?? String(Math.max(2, style.lineWidth)),
          strokeDasharray: overrides['stroke-dasharray'] ?? '4 3',
          ...(overrides['opacity'] !== undefined ? { opacity: overrides['opacity'] } : {}),
        },
        attributes: { className: 'gantt-today-marker' },
      }),
    )
  }

  if (layout.title) {
    const title = layout.titleBlock?.text ?? applyTextTransform(layout.title, style.groupTextTransform)
    const y = layout.titleY ?? ganttTitleY(style)
    parts.push(textMark(marks, 'title', 'title', layout.width / 2, y, title, 'gantt-title', ganttTitleFontSize(style), ganttTitleFontWeight(style), palette.titleFill, 'middle', style.groupLetterSpacing, undefined, layout.titleBlock))
  }

  if (layout.emptyLabel) {
    const block = layout.emptyLabel
    parts.push(textMark(marks, 'empty-state', 'label', plot.x + plot.w / 2, plot.y + plot.h / 2, block.text, 'gantt-empty-state', block.fontSize, block.fontWeight, palette.axisText, 'middle', block.letterSpacing, undefined, block))
  }

  parts.push(marks.documentClose())

  return { family: 'gantt', width: layout.width, height: layout.height, colors, transparent, parts }
}

/** Content-hashed def-id namespace (the journey pattern, X5 id hygiene):
 *  derived from semantic layout content, never from render order or RNG. */
function ganttNamespace(layout: GanttLayoutResult): string {
  return `gantt-${hashId(layout.width, layout.height, ...layout.bars.map(b => `${b.taskIndex}:${b.id ?? b.label}`), ...layout.dependencies.map(d => `${d.fromTaskIndex}>${d.toTaskIndex}:${d.kind}`))}`
}

/** Stable task key for connector data attributes: the Mermaid task id when
 *  present (dependencies always reference ids), else the label. */
function depTaskKey(bar: { id?: string; label: string } | undefined): string {
  return bar === undefined ? '' : (bar.id ?? bar.label)
}

export const lowerGanttScene = sceneLowering<GanttLayoutResult>(lowerGanttDrawing)
