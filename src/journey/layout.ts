import { safeCssFontFamily } from '../shared/css-font.ts'
import { preparePixelText, type PixelTextBlock } from '../shared/prepared-text.ts'
import { resolveLabelContent, type DisplayTextInput, type LabelContent } from '../shared/display-text.ts'
import { journeyActorKey } from './parse-core.ts'
import type {
  JourneyDiagram,
  PositionedJourneyActor,
  PositionedJourneyActorDot,
  PositionedJourneyDiagram,
  PositionedJourneySection,
  PositionedJourneyTask,
} from './types.ts'
import type { RenderOptions } from '../types.ts'
import { STROKE_WIDTHS, resolveRenderStyle } from '../styles.ts'
import type { RenderStyleDefaults, ResolvedRenderStyle } from '../styles.ts'
import type { JourneyRuntimeConfig } from '../mermaid-source.ts'
import { boolean, configValue, nonEmptyString, positiveCssSize, positiveSpacing, safeFontFamily, stringArray, type ConfigValueRule } from '../shared/config-value-rules.ts'
import { resolveRoleStyle, type InternalStyleFace } from '../scene/style-registry.ts'

// ============================================================================
// Journey diagram layout engine
//
// Mermaid-style visual metaphor:
//   - tasks are laid out left-to-right in source order
//   - sections span the horizontal range of their tasks
//   - actors live in a left legend and are referenced by per-task dots
//   - scores map to vertical positions on an experience curve
// ============================================================================

const JY = {
  paddingX: 32,
  paddingY: 28,
  titleFontSize: 18,
  titleFontWeight: 600,
  titleGap: 22,
  sectionFontSize: 12,
  sectionFontWeight: 600,
  sectionHeaderMinHeight: 36,
  sectionHeaderPadX: 16,
  sectionTaskGap: 30,
  sectionSpanPadX: 10,
  sectionGap: 8,
  legendGap: 26,
  legendMinWidth: 96,
  legendTitleGap: 26,
  legendRowGap: 22,
  legendDotRadius: 5,
  legendDotLabelGap: 12,
  scoreLabelGutter: 22,
  scoreLabelGap: 12,
  taskGap: 26,
  taskMinWidth: 124,
  taskMinHeight: 58,
  taskFontSize: 13,
  taskFontWeight: 500,
  taskPadX: 14,
  taskPadY: 12,
  actorDotRadius: 4,
  actorDotGap: 8,
  taskToGuideGap: 56,
  scoreStep: 40,
  markerRadius: 16,
  baselineGap: 32,
  baselineClearance: 6,
  arrowOverhang: 28,
  minPlotWidth: 200,
} as const

export interface JourneyVisualConfig {
  paddingX: number
  paddingY: number
  legendMinWidth: number
  maxLabelWidth: number
  taskGap: number
  taskMinWidth: number
  taskMinHeight: number
  titleFontSize: number
  titleFontSizeCss: string
  titleFontFamily?: string
  titleColor?: string
  taskFontFamily?: string
  actorColours: string[]
  sectionFills: string[]
  sectionColours: string[]
}

export interface JourneyRequestAppearance {
  visual: JourneyVisualConfig
  styleDefaults: RenderStyleDefaults
  useMaxWidth: boolean
}

/** Shared by layout (sizing) and renderer (drawing) — keep it single-sourced. */
export const JOURNEY_STYLE_DEFAULTS: RenderStyleDefaults = {
  nodeLabelFontSize: JY.taskFontSize,
  edgeLabelFontSize: 11,
  groupHeaderFontSize: JY.sectionFontSize,
  nodeLabelFontWeight: JY.taskFontWeight,
  edgeLabelFontWeight: 600,
  groupHeaderFontWeight: JY.sectionFontWeight,
  nodePaddingX: JY.taskPadX,
  nodePaddingY: JY.taskPadY,
  nodeCornerRadius: 5,
  nodeLineWidth: STROKE_WIDTHS.outerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 6,
  groupPaddingX: JY.sectionHeaderPadX,
  groupPaddingY: 10,
  groupLabelPaddingX: JY.sectionHeaderPadX,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

/** The `journey` keys this renderer reads, and the values it admits; its
 * diagnostics read the same table. Sizes and gaps stop at the Scene extent. */
export const JOURNEY_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = Object.fromEntries([
  ...['diagramMarginX', 'diagramMarginY', 'leftMargin', 'maxLabelWidth', 'width', 'height', 'taskMargin'].map(key => [key, positiveSpacing]),
  ...['taskFontSize', 'titleFontSize'].map(key => [key, positiveCssSize]),
  ...['taskFontFamily', 'titleFontFamily'].map(key => [key, safeFontFamily]),
  ['titleColor', nonEmptyString],
  ...['actorColours', 'sectionFills', 'sectionColours'].map(key => [key, stringArray]),
  ['useMaxWidth', boolean],
])

function resolveJourneyRequestAppearanceRaw(options: RenderOptions): JourneyRequestAppearance {
  const config = options.mermaidConfig?.journey
  const number = (key: string, fallback: number): number => configValue<number>(JOURNEY_VALUE_RULES, config, key) ?? fallback
  const authoredTitleFontSize = configValue<string | number>(JOURNEY_VALUE_RULES, config, 'titleFontSize')
  const titleFontSize = cssFontSizeToPx(authoredTitleFontSize, JY.titleFontSize)

  const visual: JourneyVisualConfig = {
    paddingX: number('diagramMarginX', JY.paddingX),
    paddingY: number('diagramMarginY', JY.paddingY),
    legendMinWidth: number('leftMargin', JY.legendMinWidth),
    maxLabelWidth: number('maxLabelWidth', 360),
    taskGap: number('taskMargin', JY.taskGap),
    taskMinWidth: number('width', JY.taskMinWidth),
    taskMinHeight: number('height', JY.taskMinHeight),
    titleFontSize,
    titleFontSizeCss: String(authoredTitleFontSize ?? titleFontSize),
    titleFontFamily: safeCssFontFamily(config?.titleFontFamily),
    titleColor: nonEmptyConfigString(config?.titleColor),
    // Both reach CSS; an unsafe family is ignored, and config diagnostics warn.
    taskFontFamily: safeCssFontFamily(config?.taskFontFamily),
    actorColours: config?.actorColours ?? [],
    sectionFills: config?.sectionFills ?? [],
    sectionColours: config?.sectionColours ?? [],
  }
  return {
    visual,
    styleDefaults: journeyStyleDefaults(config),
    useMaxWidth: config?.useMaxWidth === true,
  }
}

/** Compile raw Journey config at the request boundary. */
export function resolveJourneyRequestAppearance(options: RenderOptions = {}): JourneyRequestAppearance {
  return resolveJourneyRequestAppearanceRaw(options)
}

function journeyStyleDefaults(config: JourneyRuntimeConfig | undefined): RenderStyleDefaults {
  return {
    ...JOURNEY_STYLE_DEFAULTS,
    nodeLabelFontSize: cssFontSizeToPx(configValue<string | number>(JOURNEY_VALUE_RULES, config, 'taskFontSize'), JOURNEY_STYLE_DEFAULTS.nodeLabelFontSize),
  }
}

interface TaskMetric {
  block: PixelTextBlock
  text: string
  textWidth: number
  textHeight: number
  actorDotsWidth: number
  width: number
  height: number
}

interface SectionMetric {
  block?: PixelTextBlock
  category: string
  label?: string
  labelWidth: number
  labelHeight: number
  tasks: TaskMetric[]
  emptyWidth: number
}

/**
 * Lay out a parsed journey diagram.
 */
export function layoutJourneyDiagram(
  diagram: JourneyDiagram,
  appearance: JourneyRequestAppearance,
  options: RenderOptions = {},
  styleFace?: Readonly<InternalStyleFace>,
): PositionedJourneyDiagram {
  const visual = appearance.visual
  const style = resolveRenderStyle(options, appearance.styleDefaults, styleFace)
  const hasNamedSections = diagram.sections.some(section => !!section.label)

  const titleBlock = diagram.title ? preparePixelText(resolveLabelContent(diagram.title, diagram.titleContent), { transform: style.groupTextTransform, fontSize: visual.titleFontSize, fontWeight: JY.titleFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: visual.titleFontFamily }) : undefined
  const titleText = titleBlock?.text
  const titleMetrics = titleBlock
  const actorLabels = collectActors(diagram).map(actor => {
    const block = preparePixelText(resolveLabelContent(actor.value, actor.content), { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, maxWidth: visual.maxLabelWidth })
    return { raw: actor.value, key: journeyActorKey(actor.value, actor.content), label: block.text, block }
  })
  const actorIndex = new Map(actorLabels.map((actor, index) => [actor.key, index]))
  const legendLabelMetrics = actorLabels.map(actor => actor.block)
  const actorLegendTitle = preparePixelText('Actors', { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing })
  const scoreBlocks = [5, 4, 3, 2, 1].map(score => preparePixelText(String(score), { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing }))
  const legendWidth = actorLabels.length > 0
    ? Math.max(
        visual.legendMinWidth,
        JY.legendDotRadius * 2
          + JY.legendDotLabelGap
          + Math.max(
            actorLegendTitle.width,
            ...legendLabelMetrics.map(metric => metric.width),
          ),
      )
    : 0

  const sectionMetrics: SectionMetric[] = diagram.sections.map(section => {
    const category = section.label ?? section.id
    const semanticStyle = resolveRoleStyle(styleFace, 'group-header', { category }, { includeFallback: false })
    const fontSize = semanticStyle?.fontSize ?? style.groupHeaderFontSize
    const fontWeight = semanticStyle?.fontWeight ?? style.groupHeaderFontWeight
    const letterSpacing = semanticStyle?.letterSpacing ?? style.groupLetterSpacing
    const block = section.label ? preparePixelText(resolveLabelContent(section.label, section.labelContent), { transform: semanticStyle?.textTransform ?? style.groupTextTransform, fontSize, fontWeight, letterSpacing, fontFamily: semanticStyle?.fontFamily ?? style.groupFont, maxWidth: visual.maxLabelWidth }) : undefined
    const label = block?.text
    const labelMetrics = block
    const labelWidth = labelMetrics?.width ?? 0
    const labelHeight = labelMetrics?.height ?? 0
    const tasks = section.tasks.map(task => measureTask(resolveLabelContent(task.text, task.textContent), task.actors.length, style, visual))
    const emptyWidth = Math.max(visual.taskMinWidth, labelWidth + JY.sectionHeaderPadX * 2)

    return { category, label, block, labelWidth, labelHeight, tasks, emptyWidth }
  })

  const maxTaskHeight = Math.max(
    visual.taskMinHeight,
    ...sectionMetrics.flatMap(section => section.tasks.map(task => task.height)),
  )

  let contentTop = visual.paddingY
  if (titleMetrics) contentTop += titleMetrics.height + JY.titleGap

  const sectionHeaderHeight = hasNamedSections
    ? Math.max(
        JY.sectionHeaderMinHeight,
        ...sectionMetrics.map(section => section.label
          ? section.labelHeight + style.groupPaddingY * 2
          : 0),
      )
    : 0

  const sectionY = contentTop
  const taskY = Math.max(sectionY + (hasNamedSections ? sectionHeaderHeight + JY.sectionTaskGap : 0), actorLabels.length > 0 ? JY.legendTitleGap - JY.legendDotRadius + actorLegendTitle.height / 2 : 0)
  const guideTop = taskY + maxTaskHeight + JY.taskToGuideGap
  const guideHeight = JY.scoreStep * 4
  const guideBottom = guideTop + guideHeight
  const baselineY = guideBottom + JY.baselineGap
  const plotLeft = visual.paddingX
    + legendWidth
    + (legendWidth > 0 ? JY.legendGap : 0)
    + Math.max(JY.scoreLabelGutter, ...scoreBlocks.map(block => block.width + JY.scoreLabelGap))

  // Sections are tiled blocks: each span is wide enough for both its tasks
  // and its header label, and tasks center inside the span. The next span
  // starts after this one's right edge BY CONSTRUCTION, so a section label
  // wider than its tasks widens the tile instead of overhanging its neighbor.
  let cursorX = plotLeft
  const sections: PositionedJourneySection[] = []

  for (let sectionIndex = 0; sectionIndex < diagram.sections.length; sectionIndex++) {
    const section = diagram.sections[sectionIndex]!
    const metric = sectionMetrics[sectionIndex]!
    const framed = !!metric.label
    if (sectionIndex > 0) cursorX += JY.sectionGap

    const taskSpan = metric.tasks.length > 0
      ? metric.tasks.reduce((sum, task) => sum + task.width, 0) + (metric.tasks.length - 1) * visual.taskGap
      : 0
    const spanWidth = framed
      ? Math.max(
          taskSpan > 0 ? taskSpan + JY.sectionSpanPadX * 2 : metric.emptyWidth,
          metric.labelWidth + JY.sectionHeaderPadX * 2,
        )
      : Math.max(taskSpan, metric.tasks.length === 0 ? metric.emptyWidth : 0)
    const spanX = cursorX

    const tasks: PositionedJourneyTask[] = []
    let taskX = spanX + (spanWidth - taskSpan) / 2

    for (let taskIndex = 0; taskIndex < section.tasks.length; taskIndex++) {
      const task = section.tasks[taskIndex]!
      const taskMetric = metric.tasks[taskIndex]!
      if (taskIndex > 0) taskX += visual.taskGap

      const x = taskX
      const centerX = x + taskMetric.width / 2
      const markerY = scoreToY(task.score, guideTop)
      const actorDots = positionActorDots(task, actorIndex, centerX, taskY + taskMetric.height - style.nodePaddingY - JY.actorDotRadius)

      tasks.push({
        id: task.id,
        sectionId: section.id,
        text: taskMetric.text,
        block: taskMetric.block,
        score: task.score,
        actors: task.actors,
        x,
        y: taskY,
        width: taskMetric.width,
        height: taskMetric.height,
        textX: centerX,
        textY: taskY + style.nodePaddingY + taskMetric.textHeight / 2,
        centerX,
        track: {
          x: centerX,
          y1: taskY + taskMetric.height,
          y2: baselineY,
        },
        marker: {
          cx: centerX,
          cy: markerY,
          r: JY.markerRadius,
          score: task.score,
        },
        actorDots,
      })

      taskX += taskMetric.width
    }

    cursorX = spanX + spanWidth

    sections.push({
      id: section.id,
      category: metric.category,
      label: metric.label,
      block: metric.block,
      x: spanX,
      y: sectionY,
      width: spanWidth,
      height: framed ? sectionHeaderHeight : 0,
      labelX: spanX + spanWidth / 2,
      labelY: sectionY + sectionHeaderHeight / 2,
      framed,
      headerHeight: framed ? sectionHeaderHeight : 0,
      tasks,
    })
  }

  // The progression arrow overshoots the last section slightly; tiny journeys
  // still get a readable minimum axis rather than a page-wide one.
  const naturalPlotRight = cursorX + JY.arrowOverhang
  const plotRight = Math.max(naturalPlotRight, plotLeft + JY.minPlotWidth)
  const maxSectionRight = Math.max(plotRight, ...sections.map(section => section.x + section.width))
  // The title is centered over the canvas, so the canvas is at least as wide
  // as the title and its padding; a long title never runs off both edges.
  const width = Math.max(maxSectionRight + visual.paddingX, titleMetrics ? titleMetrics.width + 2 * visual.paddingX : 0)

  let actorY = taskY + JY.legendDotRadius
  const actors: PositionedJourneyActor[] = actorLabels.map((actor, index) => {
    const metric = legendLabelMetrics[index]!
    const positioned = {
      category: actor.raw,
      key: actor.key,
      label: actor.label,
      block: actor.block,
      x: visual.paddingX + JY.legendDotRadius,
      y: actorY,
      colorIndex: index,
    }
    const isMultiline = actor.label.includes('\n')
    actorY += isMultiline ? Math.max(JY.legendRowGap, metric.height + 8) : JY.legendRowGap
    return positioned
  })

  const legendBottom = actors.length > 0
    ? Math.max(...actors.map(actor => actor.y + Math.max(JY.legendDotRadius, (actor.block?.height ?? 0) / 2)))
    : 0
  // Nothing renders below the baseline except the arrowhead, so the canvas
  // reserves only its clearance (upstream Mermaid's #3501 bottom-whitespace
  // complaint is the anti-goal here).
  const height = Math.max(
    baselineY + JY.baselineClearance + visual.paddingY,
    legendBottom + visual.paddingY,
  )

  return {
    width,
    height,
    title: titleText
      ? {
          text: titleText,
          block: titleBlock,
          x: width / 2,
          y: visual.paddingY + titleMetrics!.height / 2,
        }
      : undefined,
    accessibilityTitle: diagram.accessibilityTitle,
    accessibilityDescription: diagram.accessibilityDescription,
    actors,
    actorLegendTitle,
    scoreGuide: {
      x: plotLeft,
      y: guideTop,
      width: plotRight - plotLeft,
      height: guideHeight,
      ticks: [5, 4, 3, 2, 1].map((score, index) => {
        const y = scoreToY(score, guideTop)
        return {
          score,
          block: scoreBlocks[index],
          x1: plotLeft,
          x2: plotRight,
          y,
          labelX: plotLeft - JY.scoreLabelGap,
          labelY: y,
        }
      }),
      baseline: {
        x1: plotLeft,
        y1: baselineY,
        x2: plotRight,
        y2: baselineY,
      },
    },
    sections,
  }
}

function measureTask(
  text: DisplayTextInput,
  actorCount: number,
  style: ResolvedRenderStyle,
  visual: JourneyVisualConfig,
): TaskMetric {
  // Task labels share the actor-legend wrap cap: a long label wraps into a
  // taller box instead of stretching the whole plot (Mermaid clips here —
  // upstream issue #6243; we wrap).
  const block = preparePixelText(text, { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, fontFamily: visual.taskFontFamily, maxWidth: visual.maxLabelWidth })
  const taskText = block.text
  const textMetrics = block
  const actorDotsWidth = actorCount > 0
    ? actorCount * JY.actorDotRadius * 2 + (actorCount - 1) * JY.actorDotGap
    : 0
  const width = Math.max(
    visual.taskMinWidth,
    textMetrics.width + style.nodePaddingX * 2,
    actorDotsWidth + style.nodePaddingX * 2,
  )
  const actorRowHeight = actorCount > 0 ? JY.actorDotRadius * 2 : 0
  const height = Math.max(
    visual.taskMinHeight,
    style.nodePaddingY * 2 + textMetrics.height + (actorRowHeight > 0 ? 12 + actorRowHeight : 0),
  )

  return {
    text: taskText,
    block,
    textWidth: textMetrics.width,
    textHeight: textMetrics.height,
    actorDotsWidth,
    width,
    height,
  }
}

function collectActors(diagram: JourneyDiagram): Array<{ value: string; content?: LabelContent }> {
  const labels: Array<{ value: string; content?: LabelContent }> = []
  const seen = new Set<string>()

  for (const section of diagram.sections) {
    for (const task of section.tasks) {
      for (const [index, actor] of task.actors.entries()) {
        const key = journeyActorKey(actor, task.actorContents?.[index])
        if (seen.has(key)) continue
        seen.add(key)
        labels.push({ value: actor, content: task.actorContents?.[index] })
      }
    }
  }

  return labels
}

function cssFontSizeToPx(value: string | number | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  const parsed = Number.parseFloat(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  if (/^[0-9.]+(?:px)?$/i.test(trimmed)) return parsed
  if (/^[0-9.]+ex$/i.test(trimmed)) return parsed * 8
  if (/^[0-9.]+em$/i.test(trimmed)) return parsed * fallback
  return fallback
}

function nonEmptyConfigString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function positionActorDots(
  task: { actors: string[]; actorContents?: Array<LabelContent | undefined> },
  actorIndex: Map<string, number>,
  centerX: number,
  y: number,
): PositionedJourneyActorDot[] {
  const count = task.actors.length
  if (count === 0) return []

  const totalWidth = count * JY.actorDotRadius * 2 + (count - 1) * JY.actorDotGap
  let cursorX = centerX - totalWidth / 2 + JY.actorDotRadius

  return task.actors.map((actor, index) => {
    const dot = {
      label: actor,
      key: journeyActorKey(actor, task.actorContents?.[index]),
      colorIndex: actorIndex.get(journeyActorKey(actor, task.actorContents?.[index])) ?? 0,
      x: cursorX,
      y,
      r: JY.actorDotRadius,
    }
    cursorX += JY.actorDotRadius * 2 + JY.actorDotGap
    return dot
  })
}

function scoreToY(score: number, guideTop: number): number {
  return guideTop + (JOURNEY_MAX_SCORE - score) * JY.scoreStep
}

const JOURNEY_MAX_SCORE = 5
