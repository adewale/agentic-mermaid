// How a label's text is read for display: its runs, formatting and source
// spans. Every family's marks read it, so it stays in the shared browser core;
// the token, concatenation and writing helpers that only some parsers use
// live in display-text.ts, which re-exports this module.
import { discretionaryBreakKind } from './discretionary-breaks.ts'
import { performanceExperimentEnabled } from '../experimental-performance.ts'
import { WeightedLru } from '../experimental/weighted-lru.ts'
import { requestLocal } from './request-local.ts'
import type { LabelDisplay } from '../multiline-utils.ts'
import type { TextTransform } from '../types.ts'
import { openInlineFormat, parseInlineFormatting, FORMAT_TAG_SOURCE, HAS_FORMAT_TAGS, type StyledSegment } from './inline-format.ts'
import { graphemes, isPrintableAsciiText } from './graphemes.ts'
import { createImmutableParts } from './immutable-parts.ts'
import { sanitizeTextControls } from './text-controls.ts'

export interface DisplayRun extends Readonly<StyledSegment> {
  readonly sourceStart: number
  readonly sourceEnd: number
  readonly clusters?: readonly { text: string; sourceStart: number; sourceEnd: number }[]
}

export interface PreparedDisplayText {
  readonly source: string
  readonly display: LabelDisplay
  readonly transform?: TextTransform
  readonly lines: readonly (readonly DisplayRun[])[]
  readonly lineStarts: readonly number[]
}

const displayPlans = requestLocal(new WeightedLru<string, PreparedDisplayText>(512, 4 * 1024 * 1024))
const retainedPlans = new WeakSet<object>()
export const immutableDisplayParts = createImmutableParts()
export function isImmutableDisplayTextPart(value: object): boolean { return immutableDisplayParts.has(value) }
/** Only a real source array/default species result receives immutable custody. */
export function filterDiscretionaryDisplayClusters(clusters: NonNullable<DisplayRun['clusters']>): readonly NonNullable<DisplayRun['clusters']>[number][] {
  return immutableDisplayParts.filter(clusters, cluster => !discretionaryBreakKind(cluster.text))
}
export function retainDisplayPlan(plan: PreparedDisplayText): PreparedDisplayText { retainedPlans.add(plan); return plan }

/** Capture a supplied interpretation without reading its source a second time. */
export function immutableDisplayPlan(plan: PreparedDisplayText): PreparedDisplayText {
  if (retainedPlans.has(plan)) return plan
  return retainDisplayPlan(immutableDisplayParts.freeze({
    source: plan.source, display: plan.display, ...(plan.transform ? { transform: plan.transform } : {}),
    lineStarts: immutableDisplayParts.freeze([...plan.lineStarts]),
    lines: immutableDisplayParts.freeze(plan.lines.map(line => immutableDisplayParts.freeze(line.map(run => immutableDisplayParts.freeze({
      ...run, ...(run.clusters ? { clusters: immutableDisplayParts.freeze(immutableDisplayParts.map(run.clusters, cluster => immutableDisplayParts.freeze({ ...cluster }))) } : {}),
    }))))),
  }))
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
    source = immutableDisplayPlan(source)
    if (!transform || source.transform === transform) return source
    if (source.transform) throw new TypeError('A prepared display transform cannot be replaced without its original runs')
    return transformPreparedDisplayText(source, transform)
  }
  const cacheKey = performanceExperimentEnabled('text-spans') && source.length <= 16384 ? JSON.stringify([source, display, transform]) : undefined
  if (cacheKey !== undefined) { const cached = displayPlans.get(cacheKey); if (cached) return cached }
  let offset = 0
  const lineStarts: number[] = []
  const empty = immutableDisplayParts.freeze([]) as readonly DisplayRun[]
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
        const clusters = immutableDisplayParts.codeUnitSpans(run.text, run.sourceStart)
        return immutableDisplayParts.freeze({ ...run, clusters })
      }
      let sourceAt = run.sourceStart
      const clusters = immutableDisplayParts.map(graphemes(run.text, immutableDisplayParts.from), cluster => {
        const result = immutableDisplayParts.sourceSpan(sanitizeTextControls(cluster), sourceAt, sourceAt + cluster.length)
        sourceAt += cluster.length
        return result
      })
      return immutableDisplayParts.freeze({ ...run, text: clusters.map(cluster => cluster.text).join(''), clusters: immutableDisplayParts.freeze(clusters) })
    })
    offset += line.length + 1
    return immutableDisplayParts.freeze(runs)
  })
  const prepared = retainDisplayPlan(immutableDisplayParts.freeze({ source, display, lines: immutableDisplayParts.freeze(lines), lineStarts: immutableDisplayParts.freeze(lineStarts) }))
  const result = transform ? transformPreparedDisplayText(prepared, transform) : prepared
  if (cacheKey !== undefined) displayPlans.set(cacheKey, result, cacheKey.length * 2 + source.length * 96 + 256)
  return result
}

function transformPreparedDisplayText(prepared: PreparedDisplayText, transform: TextTransform): PreparedDisplayText {
  const lines = prepared.lines.map(line => {
    const visible = line.map(run => run.text).join('')
    const transformed = transformDisplayText(visible, transform)
    const capitalized = transform === 'capitalize' ? new Set([...visible.matchAll(/(?<![\p{L}\p{M}\p{N}\p{Pc}])\p{L}/gu)].map(match => match.index!)) : undefined
    let at = 0, transformedAt = 0
    return immutableDisplayParts.freeze(line.map(run => {
      const start = transformedAt
      const clusters = immutableDisplayParts.map(run.clusters ?? immutableDisplayParts.array({ text: run.text, sourceStart: run.sourceStart, sourceEnd: run.sourceEnd }), cluster => {
        const length = transform === 'uppercase' || capitalized?.has(at) ? cluster.text.toUpperCase().length : transform === 'lowercase' ? cluster.text.toLowerCase().length : cluster.text.length
        const text = transformed.slice(transformedAt, transformedAt + length)
        at += cluster.text.length; transformedAt += length
        return immutableDisplayParts.freeze({ ...cluster, text })
      })
      return immutableDisplayParts.freeze({ ...run, text: transformed.slice(start, transformedAt), clusters: immutableDisplayParts.freeze(clusters) })
    }))
  })
  return retainDisplayPlan(immutableDisplayParts.freeze({ ...prepared, transform, lines: immutableDisplayParts.freeze(lines) }))
}
