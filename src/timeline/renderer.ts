import { sceneLowering, type DrawingFactory, type DrawingDocument } from '../scene/drawing.ts'
import type { PositionedTimelineDiagram, PositionedTimelineSection, PositionedTimelinePeriod, PositionedTimelineEvent, TimelineRail } from './types.ts'
import type { RenderContext, RenderOptions } from '../types.ts'
import type { DiagramColors } from '../theme.ts'
import { svgOpenTag, buildStyleBlock, buildShadowDefs, opaqueFillValue } from '../theme.ts'
import { toneOnFill } from '../color-resolver.ts'
import { TIMELINE_STYLE_DEFAULTS } from './layout.ts'
import { buildAccessibilityAttrs } from '../shared/svg-a11y.ts'
import { escapeAttr, escapeDisplayAttr, escapeAccessibleText } from '../multiline-utils.ts'
import { STROKE_WIDTHS, resolveRenderStyle } from '../styles.ts'
import type { RenderStyleDefaults, ResolvedRenderStyle } from '../styles.ts'
import type { MermaidThemeVariables, TimelineRuntimeConfig } from '../mermaid-source.ts'
import { topRoundedRectPath } from '../scene/rounded-rect-paths.ts'
import type { MarkAttributes } from '../scene/ir.ts'
import { hashId } from '../scene/seed.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'

// ============================================================================
// Timeline diagram SVG renderer
//
// Visual language:
//   - crisp section frames aligned with the rest of Agentic Mermaid
//   - a single horizontal rail
//   - period pills above the rail
//   - stacked event cards below the rail
//   - color families only when explicitly configured by Mermaid/theme variables
//
// The positioned diagram is lowered to the SceneGraph IR (SPEC §3.1): every
// visual mark carries semantic fields (role, geometry, paint, channels,
// stable id). renderTimelineSvg() uses DefaultBackend serialization of that scene.
// ============================================================================

const TL = {
  titleFontSize: 18,
  titleFontWeight: 600,
  sectionFontSize: 12,
  sectionFontWeight: 600,
  pillFontSize: 12,
  pillFontWeight: 600,
  eventFontSize: 12,
  eventFontWeight: 400,
  markerOuterRadius: 8,
  markerInnerRadius: 4.5,
} as const

export interface TimelineFamilyPalette {
  accent: string
  fill: string
  label: string
  line: string
}

export interface TimelineRequestAppearance {
  timelineConfig: TimelineRuntimeConfig
  familyPalettes: readonly TimelineFamilyPalette[]
}

/**
 * Render a positioned timeline diagram as an SVG string.
 */
export function renderTimelineSvg(
  ctx: RenderContext<PositionedTimelineDiagram>,
): string {
  return DefaultBackend.render(lowerTimelineScene(ctx), { seed: 0 })
}

/**
 * Lower a positioned timeline diagram to the SceneGraph IR in canonical mark order.
 */
export function lowerTimelineDrawing<T>(
  marks: DrawingFactory<T>,
  ctx: RenderContext<PositionedTimelineDiagram>,
): DrawingDocument<T> {
  const { positioned: diagram, colors, resolved } = ctx
  const options = resolved.renderOptions
  const font = colors.font ?? 'Inter'
  const transparent = options.transparent ?? false
  const timelineAppearance = resolved.familyAppearance as TimelineRequestAppearance | undefined
  if (!timelineAppearance) throw new Error('Timeline rendering requires request-boundary family appearance resolution')
  const timelineConfig = timelineAppearance.timelineConfig
  const parts: T[] = []
  const style = resolveRenderStyle(options, TIMELINE_STYLE_DEFAULTS, resolved.styleFace)
  const familyPalettes = timelineAppearance.familyPalettes
  const paints = timelinePaints(style)
  const familyPaints = timelineFamilyPaints(style, colors, familyPalettes)
  const accessibleTitle = diagram.accessibilityTitle ?? diagram.title?.text.replace(/\n+/g, ' ')
  const accessibleDescription = diagram.accessibilityDescription
  // disableMulticolor collapses every color family to 0 — for per-period
  // families AND labeled per-section families (upstream semantics; the old
  // gate skipped labeled sections, plan §Timeline 3).
  const allowMulticolor = !timelineConfig.disableMulticolor
  const useSectionFamilies = allowMulticolor && diagram.sections.some(section => Boolean(section.label))
  const uid = `tl-${hashId(diagram.width, diagram.height, diagram.sections.map(s => s.periods.length).join(','))}`
  const titleId = `${uid}-title`
  const descId = `${uid}-desc`
  const rootAttrs = buildAccessibilityAttrs(accessibleTitle, accessibleDescription, titleId, descId)

  // SVG root with CSS variables + shared style block (+ optional shadow defs).
  // The shadow <defs> are re-derivable from prelude.colors, so styled backends
  // lose nothing by their living inside the prelude crisp. Every timeline mark
  // is written with its own paint and typography, so there is no family
  // stylesheet.
  const preludeSegments = [
    svgOpenTag(diagram.width, diagram.height, colors, transparent, rootAttrs),
    buildStyleBlock(font, false, colors.shadow, colors.embedFontImport),
  ]
  const shadowDefs = buildShadowDefs(colors)
  if (shadowDefs) preludeSegments.push(`<defs>${shadowDefs}</defs>`)
  parts.push(marks.documentOpen(
    {
      id: 'prelude',
      width: diagram.width,
      height: diagram.height,
      colors,
      transparent,
      font,
      hasMonoFont: false,
    },
    preludeSegments.join('\n'),
  ))

  if (accessibleTitle) {
    parts.push(marks.documentContent(
      { id: 'a11y-title', role: 'chrome', nonPaint: 'accessibility' },
      `<title id="${titleId}">${escapeAccessibleText(accessibleTitle)}</title>`,
    ))
  }
  if (accessibleDescription) {
    parts.push(marks.documentContent(
      { id: 'a11y-desc', role: 'chrome', nonPaint: 'accessibility' },
      `<desc id="${descId}">${escapeAccessibleText(accessibleDescription)}</desc>`,
    ))
  }

  for (let sectionIndex = 0; sectionIndex < diagram.sections.length; sectionIndex++) {
    const section = diagram.sections[sectionIndex]!
    const familyIndex = useSectionFamilies ? sectionIndex : 0
    if (section.framed) {
      parts.push(lowerSectionFrame(marks, section, familyIndex, familyPalettes, style, familyPaints(familyIndex)))
    }
  }

  // The rail segment is horizontal in LR (y1 === y2) and vertical in TD
  // (x1 === x2), drawn as the runs between the markers and section header
  // bands that lie across it.
  parts.push(marks.shape({
    id: 'rail',
    role: 'rail',
    geometry: railGeometry(diagram.rail, opaqueFillValue(MARKER_RING_FILL, colors) ? diagram.sections.flatMap(section => section.periods) : []),
    paint: paints.rail,
    attributes: { className: 'timeline-rail' },
  }))

  let periodFamilyIndex = 0
  for (let sectionIndex = 0; sectionIndex < diagram.sections.length; sectionIndex++) {
    const section = diagram.sections[sectionIndex]!
    const sectionFamilyIndex = useSectionFamilies ? sectionIndex : undefined
    for (const period of section.periods) {
      const familyIndex = sectionFamilyIndex ?? (allowMulticolor ? periodFamilyIndex++ : 0)
      parts.push(lowerPeriod(marks, period, section.label, familyIndex, familyPalettes, style, familyPaints(familyIndex)))
    }
  }

  if (diagram.title) {
    parts.push(marks.text({
      id: 'title',
      role: 'title',
      text: diagram.title.text,
      block: diagram.title.block,
      x: diagram.title.x,
      y: diagram.title.y,
      fontSize: TL.titleFontSize,
      fontWeight: TL.titleFontWeight,
      display: 'literal',
      anchor: 'middle',
      paint: paints.title,
      attributes: literalTextHooks('timeline-title'),
    }))
  }

  parts.push(marks.documentClose())

  return { family: 'timeline', width: diagram.width, height: diagram.height, colors, transparent, parts }
}

/** The rail's visible runs. It is not drawn where something lies across it:
 *  a TD section header band, or a period marker given in `covering`, whose
 *  ring hides the rail only while its fill is opaque. Sketch looks hatch or
 *  glaze that fill, so the hidden run is left out rather than painted over;
 *  under a ring whose resolved fill does not hide it, the rail stays drawn. */
function railGeometry(rail: TimelineRail, covering: readonly PositionedTimelinePeriod[]) {
  const vertical = rail.x1 === rail.x2
  const [start, end] = vertical ? [rail.y1, rail.y2] : [rail.x1, rail.x2]
  const hidden = [
    ...(rail.gaps ?? []),
    ...covering.map(period => {
      const center = vertical ? period.markerY : period.markerX
      return { start: center - TL.markerOuterRadius, end: center + TL.markerOuterRadius }
    }),
  ].sort((a, b) => a.start - b.start)
  const n = formatSvgNumber, runs: string[] = []
  const point = (main: number) => vertical ? `${n(rail.x1)} ${n(main)}` : `${n(main)} ${n(rail.y1)}`
  let from = start
  for (const gap of hidden) {
    if (gap.start > from) runs.push(`M${point(from)} L${point(Math.min(gap.start, end))}`)
    from = Math.max(from, gap.end)
    if (from >= end) break
  }
  if (from < end) runs.push(`M${point(from)} L${point(end)}`)
  return { kind: 'path' as const, d: runs.join(' ') }
}

/** The paint of event text, which sits on its card: the style's node fill or
 *  the theme's, which is what a default-family card is painted with. A custom
 *  surface can put that fill far from the page the theme tones are repaired
 *  against, so the theme label is inked for it. A Style's text color and an
 *  authored section label color are kept, like any authored paint. */
function eventTextFill(style: ResolvedRenderStyle, colors: DiagramColors, familyPalettes: readonly TimelineFamilyPalette[], palette: TimelineFamilyPalette): string {
  const themed = style.nodeTextColor ?? palette.label
  if (style.nodeTextColor !== undefined || familyPalettes.some(family => family.label !== 'var(--_text)')) return themed
  const inked = toneOnFill('var(--_text)', style.nodeFillColor ?? 'var(--_node-fill)', colors)
  return inked === 'var(--_text)' ? themed : inked
}

/** A period marker's ring is filled with the page in every color family. */
const MARKER_RING_FILL = 'var(--bg)'

/** Paints shared by every color family. */
function timelinePaints(style: ResolvedRenderStyle) {
  return {
    title: { fill: style.groupTextColor ?? style.nodeTextColor ?? 'var(--_text)' },
    rail: { stroke: style.edgeStrokeColor ?? 'var(--_line)', strokeWidth: String(style.lineWidth), strokeLinecap: 'round' as const },
  }
}

/** Resolved per-role paints of one color family, written on each mark. A
 *  family group carries no custom properties: the paint a mark shows must not
 *  depend on a group scope that color inlining and paint certification cannot
 *  see. Lines, labels, accents and event cards take the family's palette; the
 *  section, band and pill surfaces keep the theme's tints. */
function timelineFamilyPaints(style: ResolvedRenderStyle, colors: DiagramColors, familyPalettes: readonly TimelineFamilyPalette[]) {
  const families = new Map<number, ReturnType<typeof familyPaints>>()
  const familyPaints = (palette: TimelineFamilyPalette) => ({
    sectionBg: {
      fill: style.groupFillColor ?? 'color-mix(in srgb, var(--_node-fill) 88%, var(--bg))',
      stroke: style.groupBorderColor ?? palette.line,
      strokeWidth: String(style.groupLineWidth),
    },
    sectionBand: {
      fill: style.groupHeaderFillColor ?? 'color-mix(in srgb, var(--_arrow) 8%, var(--bg))',
      stroke: style.groupBorderColor ?? palette.line,
      strokeWidth: String(style.groupLineWidth),
    },
    sectionLabel: { fill: style.groupTextColor ?? palette.label },
    stem: {
      stroke: style.edgeStrokeColor ?? palette.line,
      strokeWidth: String(Math.max(1, style.lineWidth * 0.75)),
      strokeDasharray: '3 4',
    },
    markerRing: {
      fill: MARKER_RING_FILL,
      stroke: style.edgeStrokeColor ?? palette.line,
      strokeWidth: '1.5',
    },
    markerCore: { fill: style.edgeStrokeColor ?? palette.accent },
    pill: {
      fill: style.nodeFillColor ?? 'color-mix(in srgb, var(--_arrow) 7%, var(--bg))',
      stroke: style.nodeBorderColor ?? 'color-mix(in srgb, var(--_arrow) 20%, var(--bg))',
      strokeWidth: String(style.nodeLineWidth),
    },
    periodText: { fill: style.nodeTextColor ?? palette.label },
    eventCard: {
      fill: style.nodeFillColor ?? mix(palette.fill, 'var(--_node-fill)', 16),
      stroke: style.nodeBorderColor ?? palette.line,
      strokeWidth: String(style.nodeLineWidth),
    },
    eventText: { fill: eventTextFill(style, colors, familyPalettes, palette) },
  })
  return (familyIndex: number) => {
    const family = familyIndex % familyPalettes.length
    let paints = families.get(family)
    if (!paints) families.set(family, paints = familyPaints(familyPalettes[family]!))
    return paints
  }
}

type TimelineFamilyPaints = ReturnType<ReturnType<typeof timelineFamilyPaints>>

/** Timeline labels are literal; the hook keeps that visible on the element. */
function literalTextHooks(className: string): MarkAttributes {
  return { className, data: { 'literal-text': 'true' } }
}

function lowerSectionFrame<T>(
  marks: DrawingFactory<T>,
  section: PositionedTimelineSection,
  familyIndex: number,
  familyPalettes: readonly TimelineFamilyPalette[],
  style: ResolvedRenderStyle,
  paints: TimelineFamilyPaints,
): T {
  const sectionName = section.label ?? section.id
  const labelAttr = section.label ? ` data-label="${escapeDisplayAttr(section.label)}"` : ''
  const familyAttr = renderFamilyAttr(familyIndex, familyPalettes)
  const children: Array<{ node: T; indent: number }> = []

  children.push({
    indent: 2,
    node: marks.shape({
      id: `section-bg:${sectionName}`,
      role: 'section',
      geometry: { kind: 'rect', x: section.x, y: section.y, width: section.width, height: section.height, rx: style.groupCornerRadius, ry: style.groupCornerRadius },
      paint: paints.sectionBg,
      attributes: { className: 'timeline-section-bg' },
    }),
  })

  if (section.headerHeight > 0) {
    const bandPath = topRoundedRectPath(section.x, section.y, section.width, section.headerHeight, style.groupCornerRadius)
    children.push({
      indent: 2,
      node: marks.shape({
        id: `section-band:${sectionName}`,
        role: 'group-header',
        geometry: { kind: 'path', d: bandPath },
        paint: paints.sectionBand,
        attributes: { className: 'timeline-section-band' },
      }),
    })
    if (section.label) {
      children.push({
        indent: 2,
        // The group font family is written from the prepared block.
        node: marks.text({
          id: `section-label:${sectionName}`,
          role: 'group-header',
          text: section.label,
          block: section.block,
          x: section.x + style.groupLabelPaddingX,
          y: section.y + section.headerHeight / 2,
          fontSize: style.groupHeaderFontSize,
          fontWeight: style.groupHeaderFontWeight,
          letterSpacing: style.groupLetterSpacing,
          display: 'literal',
          anchor: 'start',
          paint: paints.sectionLabel,
          attributes: literalTextHooks('timeline-section-label'),
        }),
      })
    }
  }

  return marks.group({
    id: `section:${sectionName}`,
    role: 'section',
    open: `<g class="timeline-section" data-id="${escapeAttr(section.id)}"${labelAttr}${familyAttr}>`,
    close: '</g>',
    children,
    channels: { category: sectionName },
  })
}

function lowerPeriod<T>(
  marks: DrawingFactory<T>,
  period: PositionedTimelinePeriod,
  sectionLabel: string | undefined,
  familyIndex: number,
  familyPalettes: readonly TimelineFamilyPalette[],
  style: ResolvedRenderStyle,
  paints: TimelineFamilyPaints,
): T {
  const sectionAttr = sectionLabel ? ` data-section="${escapeAttr(sectionLabel)}"` : ''
  const familyAttr = renderFamilyAttr(familyIndex, familyPalettes)
  const children: Array<{ node: T; indent: number }> = []

  children.push({
    indent: 2,
    node: marks.shape({
      id: `period-stem:${period.id}`,
      role: 'period',
      geometry: { kind: 'line', x1: period.stem.x1, y1: period.stem.y1, x2: period.stem.x2, y2: period.stem.y2 },
      paint: paints.stem,
      attributes: { className: 'timeline-stem' },
    }),
  })
  children.push({
    indent: 2,
    node: marks.shape({
      id: `period-pill:${period.id}`,
      role: 'period',
      geometry: { kind: 'rect', x: period.pillX, y: period.pillY, width: period.pillWidth, height: period.pillHeight, rx: style.cornerRadius ?? 0, ry: style.cornerRadius ?? 0 },
      paint: paints.pill,
      attributes: { className: 'timeline-period-pill' },
    }),
  })
  children.push({
    indent: 2,
    node: marks.text({
      id: `period-label:${period.id}`,
      role: 'label',
      text: period.label,
      block: period.block,
      x: period.centerX,
      y: period.pillY + period.pillHeight / 2,
      fontSize: style.edgeLabelFontSize,
      fontWeight: style.edgeLabelFontWeight,
      letterSpacing: style.edgeLetterSpacing,
      display: 'literal',
      anchor: 'middle',
      paint: paints.periodText,
      attributes: literalTextHooks('timeline-period-text'),
    }),
  })
  children.push({
    indent: 2,
    node: marks.shape({
      id: `period-marker-ring:${period.id}`,
      role: 'period',
      geometry: { kind: 'circle', cx: period.markerX, cy: period.markerY, r: TL.markerOuterRadius },
      paint: paints.markerRing,
      attributes: { className: 'timeline-marker-ring' },
    }),
  })
  children.push({
    indent: 2,
    node: marks.shape({
      id: `period-marker-core:${period.id}`,
      role: 'period',
      geometry: { kind: 'circle', cx: period.markerX, cy: period.markerY, r: TL.markerInnerRadius },
      paint: paints.markerCore,
      solidFill: true,
      attributes: { className: 'timeline-marker-core' },
    }),
  })

  // Event cards are nested inside the period <g> without extra indentation
  // (the string renderer pushed them unindented) — hence indent 0.
  for (let k = 0; k < period.events.length; k++) {
    children.push({
      indent: 0,
      node: lowerEvent(marks, period.events[k]!, sectionLabel, familyIndex, familyPalettes, style, paints),
    })
  }

  return marks.group({
    id: `period:${period.id}`,
    role: 'period',
    open: `<g class="timeline-period" data-id="${escapeAttr(period.id)}" data-label="${escapeDisplayAttr(period.label)}"${sectionAttr}${familyAttr}>`,
    close: '</g>',
    children,
  })
}

function lowerEvent<T>(
  marks: DrawingFactory<T>,
  event: PositionedTimelineEvent,
  sectionLabel: string | undefined,
  familyIndex: number,
  familyPalettes: readonly TimelineFamilyPalette[],
  style: ResolvedRenderStyle,
  paints: TimelineFamilyPaints,
): T {
  const sectionAttr = sectionLabel ? ` data-section="${escapeAttr(sectionLabel)}"` : ''
  const familyAttr = renderFamilyAttr(familyIndex, familyPalettes)
  const idBase = `event:${event.id}`

  const card = marks.shape({
    id: idBase,
    role: 'event',
    geometry: { kind: 'rect', x: event.x, y: event.y, width: event.width, height: event.height, rx: style.cornerRadius ?? 0, ry: style.cornerRadius ?? 0 },
    paint: paints.eventCard,
    attributes: { className: 'timeline-event-card' },
  })

  const label = marks.text({
    id: `${idBase}:label`,
    role: 'label',
    text: event.text,
    block: event.block,
    x: event.labelX ?? event.x + style.nodePaddingX,
    y: event.y + event.height / 2,
    fontSize: style.nodeLabelFontSize,
    fontWeight: style.nodeLabelFontWeight,
    letterSpacing: style.nodeLetterSpacing,
    display: 'literal',
    anchor: 'start',
    paint: paints.eventText,
    attributes: literalTextHooks('timeline-event-text'),
  })

  return marks.group({
    id: `${idBase}:group`,
    role: 'event',
    open: `<g class="timeline-event" data-id="${escapeAttr(event.id)}" data-period="${escapeAttr(event.periodLabel)}"${sectionAttr}${familyAttr}>`,
    close: '</g>',
    children: [
      { indent: 2, node: card },
      { indent: 2, node: label },
    ],
  })
}

function renderFamilyAttr(familyIndex: number, familyPalettes: readonly TimelineFamilyPalette[]): string {
  return ` data-family="${familyIndex % familyPalettes.length}"`
}

export function resolveTimelineRequestAppearance(options: RenderOptions = {}): TimelineRequestAppearance {
  const timelineConfig = options.mermaidConfig?.timeline ?? {}
  return {
    timelineConfig,
    familyPalettes: getTimelineFamilyPalettes(timelineConfig, options.mermaidConfig?.themeVariables),
  }
}

function getTimelineFamilyPalettes(
  timelineConfig: TimelineRuntimeConfig,
  themeVariables?: MermaidThemeVariables,
): readonly TimelineFamilyPalette[] {
  const customFills = timelineConfig.sectionFills ?? []
  const customLabels = timelineConfig.sectionColours ?? []

  return Array.from({ length: 12 }, (_, index) => {
    const explicitFill = customFills[index % Math.max(customFills.length, 1)]
      ?? readTimelineScale(themeVariables, 'cScale', index)
    const fill = explicitFill ?? 'var(--_node-fill)'
    const label = customLabels[index % Math.max(customLabels.length, 1)]
      ?? readTimelineScale(themeVariables, 'cScaleLabel', index)
      ?? 'var(--_text)'
    const line = readTimelineScale(themeVariables, 'cScaleInv', index)
      ?? (explicitFill ? mix(fill, 'var(--_line)', 48) : 'var(--_line)')
    const accent = explicitFill ?? 'var(--_arrow)'

    return { accent, fill, label, line }
  })
}

function mix(primary: string, secondary: string, amount: number): string {
  return `color-mix(in srgb, ${primary} ${amount}%, ${secondary})`
}

function readTimelineScale(
  themeVariables: MermaidThemeVariables | undefined,
  prefix: 'cScale' | 'cScaleLabel' | 'cScaleInv',
  index: number,
): string | undefined {
  if (!themeVariables) return undefined
  const value = themeVariables[`${prefix}${index}`]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export const lowerTimelineScene = sceneLowering<PositionedTimelineDiagram>(lowerTimelineDrawing)
