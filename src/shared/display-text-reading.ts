// How a label's text is read for display: its runs, formatting and source
// spans. Every family's marks read it, so it stays in the shared browser core;
// the token, concatenation and writing helpers that only some parsers use
// live in display-text.ts, which re-exports this module.
import { discretionaryBreakKind } from './discretionary-breaks.ts'
import { performanceExperimentEnabled } from '../experimental-performance.ts'
import { RequestLocalMap } from './request-local.ts'
import type { LabelDisplay } from '../multiline-utils.ts'
import type { TextTransform } from '../types.ts'
import { openInlineFormat, parseInlineFormatting, FORMAT_TAG_SOURCE, HAS_FORMAT_TAGS, type StyledSegment } from './inline-format.ts'
import { graphemes, isPrintableAsciiText } from './graphemes.ts'
import { sanitizeTextControls } from './text-controls.ts'

export interface DisplayRun extends Readonly<StyledSegment> {
  readonly sourceStart: number
  readonly sourceEnd: number
  readonly clusters?: readonly { readonly text: string; readonly sourceStart: number; readonly sourceEnd: number }[]
}

export interface PreparedDisplayText {
  readonly source: string
  readonly display: LabelDisplay
  readonly transform?: TextTransform
  readonly lines: readonly (readonly DisplayRun[])[]
  readonly lineStarts: readonly number[]
}

const displayPlans = new RequestLocalMap<string, PreparedDisplayText>()
type DisplayCluster = NonNullable<DisplayRun['clusters']>[number]

// The finished plans this module and display-text.ts built, from strings and
// numbers they own. Our stages share them through readonly types. A plan that
// leaves our code is frozen where it leaves: by `freezeDisplayPlan` for a parsed
// body, by scene/owned-data.ts for the document a host backend is given, and by
// agent/public-family.ts for what a built-in family's hooks return to a host.
const retainedPlans = new WeakSet<object>()
export function isRetainedDisplayPlan(value: object): boolean { return retainedPlans.has(value) }
export function filterDiscretionaryDisplayClusters(clusters: readonly DisplayCluster[]): readonly DisplayCluster[] {
  return clusters.filter(cluster => !discretionaryBreakKind(cluster.text))
}
export function retainDisplayPlan(plan: PreparedDisplayText): PreparedDisplayText { retainedPlans.add(plan); return plan }

export function sourceSpan(text: string, sourceStart: number, sourceEnd: number): DisplayCluster {
  return { text, sourceStart, sourceEnd }
}

function codeUnitSpans(text: string, start: number): readonly DisplayCluster[] {
  const spans: DisplayCluster[] = []
  for (let i = 0; i < text.length; i++) spans.push(sourceSpan(text[i]!, start + i, start + i + 1))
  return spans
}

/** A supplied span or run is somebody else's object: take the named fields,
 * once each, and nothing its owner could still change. */
function capturedSpan({ text, sourceStart, sourceEnd }: DisplayCluster): DisplayCluster {
  if (typeof text !== 'string' || typeof sourceStart !== 'number' || typeof sourceEnd !== 'number') throw new TypeError('Prepared display text requires scalar text and offsets')
  return sourceSpan(text, sourceStart, sourceEnd)
}
function capturedRun({ clusters, bold, italic, underline, strikethrough, ...run }: DisplayRun): DisplayRun {
  const { text, sourceStart, sourceEnd } = capturedSpan(run)
  return {
    text, bold: !!bold, italic: !!italic, underline: !!underline, strikethrough: !!strikethrough, sourceStart, sourceEnd,
    ...(clusters ? { clusters: Array.from(clusters, capturedSpan) } : {}),
  }
}

/** Capture a supplied interpretation without reading its source a second time. */
export function ownedDisplayPlan(plan: PreparedDisplayText): PreparedDisplayText {
  if (retainedPlans.has(plan)) return plan
  const { source, display, transform } = plan, lineStarts = Array.from(plan.lineStarts)
  if ([source, display, transform ?? ''].some(value => typeof value !== 'string') || lineStarts.some(start => typeof start !== 'number')) throw new TypeError('Prepared display text requires scalar text and offsets')
  return retainDisplayPlan({
    source, display, ...(transform ? { transform } : {}), lineStarts,
    lines: Array.from(plan.lines, line => Array.from(line, capturedRun)),
  })
}

/** Freeze a plan a parsed body keeps. A caller holds that body and hands it
 * back to later renders, which read this plan again. */
export function freezeDisplayPlan(plan: PreparedDisplayText): PreparedDisplayText {
  for (const line of plan.lines) {
    for (const run of line) {
      for (const cluster of run.clusters ?? []) Object.freeze(cluster)
      Object.freeze(run.clusters)
      Object.freeze(run)
    }
    Object.freeze(line)
  }
  Object.freeze(plan.lines)
  Object.freeze(plan.lineStarts)
  return Object.freeze(plan)
}

/** A family's public string and the display reading that produced it. The
 * snapshot prevents a later direct string edit from reusing stale runs. */
export interface LabelContent {
  readonly value: string
  readonly prepared: PreparedDisplayText
  /** Family lexical payload before display/entity normalization, with its
   * quoting removed. This is not an original diagram source coordinate. */
  readonly authored?: string
}

export type DisplayTextInput = string | PreparedDisplayText

export function resolveLabelContent(value: string, content?: LabelContent): DisplayTextInput {
  return content?.value === value ? content.prepared : value
}

/** Transform visible characters, never serialized formatting instructions. */
export function transformDisplayText(text: string, transform?: TextTransform): string {
  if (transform === 'uppercase') return text.toUpperCase()
  if (transform === 'lowercase') return text.toLowerCase()
  if (transform === 'capitalize') return text.replace(/(?<![\p{L}\p{M}\p{N}\p{Pc}])\p{L}/gu, ch => ch.toUpperCase())
  return text
}

/** Input is the family's already normalized label. No entity decoding, grammar
 * normalization, whitespace trimming or interpretation of decoded tag-like text.
 * Display controls become inert before either cell or pixel fitting; authored
 * source and cluster ranges retain their original values. */
export function prepareDisplayText(source: DisplayTextInput, display: LabelDisplay = 'formatted', transform?: TextTransform): PreparedDisplayText {
  if (typeof source !== 'string') {
    source = ownedDisplayPlan(source)
    if (!transform || source.transform === transform) return source
    if (source.transform) throw new TypeError('A prepared display transform cannot be replaced without its original runs')
    return transformPreparedDisplayText(source, transform)
  }
  const cacheKey = performanceExperimentEnabled('text-spans') && source.length <= 16384 ? JSON.stringify([source, display, transform]) : undefined
  if (cacheKey !== undefined) { const cached = displayPlans.get(cacheKey); if (cached) return cached }
  let offset = 0
  const lineStarts: number[] = []
  const empty: readonly DisplayRun[] = []
  // Styles opened on one line stay open on the next until their closing tag.
  const open = openInlineFormat()
  const lines = source.split('\n').map(line => {
    lineStarts.push(offset)
    if (line === '') { offset++; return empty }
    let runs: DisplayRun[]
    if (display === 'literal' || !HAS_FORMAT_TAGS.test(line)) {
      const style = display === 'literal' ? openInlineFormat() : open
      runs = [{ text: line, bold: style.bold, italic: style.italic, underline: style.underline, strikethrough: style.strikethrough, sourceStart: offset, sourceEnd: offset + line.length }]
    } else {
      const tags = new RegExp(FORMAT_TAG_SOURCE, 'gi')
      const spans: Array<{ start: number; end: number }> = []
      let cursor = 0
      for (const tag of line.matchAll(tags)) {
        if (tag.index! > cursor) spans.push({ start: cursor, end: tag.index! })
        cursor = tag.index! + tag[0].length
      }
      if (cursor < line.length) spans.push({ start: cursor, end: line.length })
      runs = parseInlineFormatting(line, open).map((run, i) => ({ ...run, sourceStart: offset + spans[i]!.start, sourceEnd: offset + spans[i]!.end }))
    }
    runs = runs.map(run => {
      // Printable ASCII has one grapheme per code unit and no display
      // controls. Formatting already established each run's source offset.
      if (isPrintableAsciiText(run.text)) {
        const clusters = codeUnitSpans(run.text, run.sourceStart)
        return { ...run, clusters }
      }
      let sourceAt = run.sourceStart
      const clusters = graphemes(run.text).map(cluster => {
        const result = sourceSpan(sanitizeTextControls(cluster), sourceAt, sourceAt + cluster.length)
        sourceAt += cluster.length
        return result
      })
      return { ...run, text: clusters.map(cluster => cluster.text).join(''), clusters }
    })
    offset += line.length + 1
    return runs
  })
  const prepared = retainDisplayPlan({ source, display, lines, lineStarts })
  const result = transform ? transformPreparedDisplayText(prepared, transform) : prepared
  if (cacheKey !== undefined) displayPlans.set(cacheKey, result)
  return result
}

function transformPreparedDisplayText(prepared: PreparedDisplayText, transform: TextTransform): PreparedDisplayText {
  const lines = prepared.lines.map(line => {
    const visible = line.map(run => run.text).join('')
    const transformed = transformDisplayText(visible, transform)
    const capitalized = transform === 'capitalize' ? new Set([...visible.matchAll(/(?<![\p{L}\p{M}\p{N}\p{Pc}])\p{L}/gu)].map(match => match.index!)) : undefined
    let at = 0, transformedAt = 0
    return line.map(run => {
      const start = transformedAt
      const clusters = (run.clusters ?? [{ text: run.text, sourceStart: run.sourceStart, sourceEnd: run.sourceEnd }]).map(cluster => {
        const length = transform === 'uppercase' || capitalized?.has(at) ? cluster.text.toUpperCase().length : transform === 'lowercase' ? cluster.text.toLowerCase().length : cluster.text.length
        const text = transformed.slice(transformedAt, transformedAt + length)
        at += cluster.text.length; transformedAt += length
        return { ...cluster, text }
      })
      return { ...run, text: transformed.slice(start, transformedAt), clusters }
    })
  })
  return retainDisplayPlan({ ...prepared, transform, lines })
}
