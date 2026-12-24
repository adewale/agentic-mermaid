import { discretionaryBreakKind, stripDiscretionaryBreaks } from './discretionary-breaks.ts'
import { asciiAdvanceSpans } from '../experimental/ascii-advances.ts'
import { performanceExperimentEnabled } from '../experimental-performance.ts'
import { RequestLocalMap } from './request-local.ts'
import type { LabelDisplay } from '../multiline-utils.ts'
import type { TextTransform } from '../types.ts'
import { LINE_HEIGHT_RATIO, measureFittedTextWidth, measureTextWidth, measureSystemFontSafeTextWidth, measureMonospaceTextWidth, getCharWidth, isKnownMonospaceFontFamily } from '../text-metrics.ts'
import { EMOJI_SEQUENCE_JOINER, graphemes, isEmojiSequenceCluster } from './graphemes.ts'
import { serializeStyledSegment } from './inline-format.ts'
import { isRetainedDisplayPlan, filterDiscretionaryDisplayClusters, prepareDisplayText, type DisplayRun, type DisplayTextInput, type PreparedDisplayText } from './display-text-reading.ts'
import { customTextMeasurementActive, withTextMeasurementExecution } from '../text-measurement-profile.ts'

export interface PixelTextOptions {
  display?: LabelDisplay
  transform?: TextTransform
  fontSize: number
  fontWeight: number
  letterSpacing?: number
  maxWidth?: number
  safeFont?: boolean
  monospace?: boolean
  fontFamily?: string
}

export interface TextBreak {
  readonly kind: 'authored' | 'wrap' | 'hyphen'
  readonly sourceOffset: number
  readonly replacedText?: string
}

export interface PixelTextLine {
  readonly runs: readonly DisplayRun[]
  readonly text: string
  readonly width: number
  /** The advance SVG fits this printable-ASCII line's glyphs to (its
   * textLength): `width` without the estimate's padding and system-font
   * reserve, which stay as space after the glyphs. */
  readonly glyphWidth?: number
  readonly baseline: number
  readonly originX: number
  /** ASCII tracking and styled runs use these exact allocations during emission. */
  readonly fragments?: readonly PixelTextFragment[]
}

export interface PixelTextFragment {
  readonly runIndex: number
  readonly text: string
  readonly x: number
  readonly width: number
  /** The advance SVG fits this fragment's glyphs to, as for a line. */
  readonly glyphWidth?: number
}

export interface PixelTextBlock {
  readonly unit: 'px'
  readonly prepared: PreparedDisplayText
  readonly text: string
  readonly lines: readonly string[]
  readonly lineBlocks: readonly PixelTextLine[]
  readonly breaks: readonly TextBreak[]
  readonly width: number
  readonly height: number
  readonly lineHeight: number
  readonly fontSize: number
  readonly fontWeight: number
  readonly letterSpacing: number
  readonly monospace: boolean
  readonly safeFont: boolean
  readonly fontFamily?: string
}

// This evidence belongs to actual preparation, not to a caller-supplied copy
// of the metrics. Scene admission carries it across its own immutable snapshot.
const pixelBlocks = new RequestLocalMap<string, PixelTextBlock>()
const preparedBlocks = new WeakSet<object>()
// Execution provenance is narrower than retention. Exported brand transfer
// must not authorize a different genuine block measured by a host profile.
const defaultMeasuredBlocks = new WeakSet<object>()
export function hasDefaultPixelTextMeasurement(value: object): boolean { return defaultMeasuredBlocks.has(value) }
// The finished blocks built here, never the transferable measurement brand.
const builtBlocks = new WeakSet<object>()
/** Whether a value is a finished block or display plan built by our own
 * constructors, which our own stages may share instead of copying: their types
 * are readonly and none writes to one. It is frozen only once it has left our
 * code, so a boundary checks that too. A line or run inside one answers false. */
export function isImmutablePixelTextPart(value: object): boolean { return builtBlocks.has(value) || isRetainedDisplayPlan(value) }
/** Freeze the prepared text a value holds, and nothing else of the value. For a
 * result of ours that goes to a host as our own stages use it. */
export function freezePreparedText<T>(value: T): T {
  const seen = new Set<unknown>(), text = new Set<unknown>()
  const visit = (item: unknown, inText: boolean): void => {
    if (item === null || typeof item !== 'object') return
    const isText = inText || 'lineStarts' in item || 'lineBlocks' in item
    // A record can hold a block's lines before the block that owns them, so
    // text is followed again when it is reached as text.
    const visited = isText ? text : seen
    if (visited.has(item)) return
    visited.add(item)
    // A deferred field stays unread: only own data values are visited.
    if (item instanceof Map) for (const child of item.values()) visit(child, isText)
    else for (const { value: child } of Object.values(Object.getOwnPropertyDescriptors(item))) visit(child, isText)
    if (isText) Object.freeze(item)
  }
  visit(value, false)
  return value
}
export function isRetainedPixelText(value: object): boolean { return preparedBlocks.has(value) }
export function transferRetainedPixelText(source: object, snapshot: object): void {
  if (preparedBlocks.has(source)) preparedBlocks.add(snapshot)
}

function sameStyle(a: DisplayRun, b: DisplayRun): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.strikethrough === b.strikethrough
}

function coalesce(runs: readonly DisplayRun[]): DisplayRun[] {
  const result: DisplayRun[] = []
  let prior: { -readonly [Key in keyof DisplayRun]: DisplayRun[Key] } | undefined
  for (const input of runs.flatMap(run => (run as WrapGlyph).fragments ?? run)) {
    const text = stripDiscretionaryBreaks(input.text)
    if (!text) continue
    const run = text === input.text ? input : { ...input, text, ...(input.clusters ? { clusters: filterDiscretionaryDisplayClusters(input.clusters) } : {}) }
    if (prior && sameStyle(prior, run)) {
      // Only the newly copied accumulator is mutable; input runs stay retained.
      prior.text += run.text
      prior.clusters = prior.clusters && run.clusters ? [...prior.clusters, ...run.clusters] : undefined
      prior.sourceEnd = run.sourceEnd
    } else {
      prior = { ...run }
      result.push(prior)
    }
  }
  return result
}

/** Width, in em, layout reserves for each glyph outside printable ASCII, whose
 * face it cannot know. Certificates rely on it: a symbol counts as measured
 * only because Inter draws it no wider than this (src/inter-symbols.ts), so a
 * new value needs scripts/build/generate-inter-symbols.py run again. */
export const NON_ASCII_RESERVE_EM = 1.2

function advance(runs: readonly DisplayRun[], options: PixelTextOptions): number {
  if (runs.length === 0) return 0
  const measure = options.safeFont ? measureSystemFontSafeTextWidth : measureTextWidth
  const grouped = runs.length === 1 && !(runs[0] as WrapGlyph).fragments && stripDiscretionaryBreaks(runs[0]!.text) === runs[0]!.text ? runs : coalesce(runs)
  const text = grouped.length === 1 ? grouped[0]!.text : grouped.map(run => run.text).join('')
  const custom = customTextMeasurementActive() && grouped.every(run => customTextMeasurementActive({ text: run.text, fontSize: options.fontSize, fontWeight: run.bold ? Math.max(700, options.fontWeight) : options.fontWeight, fontStyle: run.italic ? 'italic' : 'normal', fontFamily: options.fontFamily, monospace: options.monospace ?? false }))
  if ((options.letterSpacing ?? 0) !== 0 && !/[^\x20-\x7e]/u.test(text)) return trackedBounds(grouped, options).width
  const width = options.monospace
    ? custom
      ? grouped.reduce((sum, run) => sum + measureMonospaceTextWidth(run.text, options.fontSize, 0, run.bold ? Math.max(700, options.fontWeight) : options.fontWeight, run.italic ? 'italic' : 'normal', options.fontFamily), 0)
      : measureMonospaceTextWidth(text, options.fontSize)
    : grouped.reduce((sum, run) => sum + measure(run.text, options.fontSize, run.bold ? Math.max(700, options.fontWeight) : options.fontWeight, run.italic ? 'italic' : 'normal', options.fontFamily), 0)
  // Viewer shaping may apply tracking to several code points in a cluster
  // (flags are a common example). Negative tracking can reverse occupied
  // intervals; reserve their envelope rather than shrinking to final advance.
  if (!custom && /[^\x20-\x7e]/u.test(text)) {
    // Unknown fallback faces need an em envelope, rather than the Latin bucket
    // for Ω/Ш/etc. Count visible code points, except that an emoji sequence (a
    // keycap, flag, ZWJ or skin-tone sequence) is one glyph, as the PNG face
    // and colour emoji fonts draw it. Zero-width marks stay attached to their
    // base. ASCII sharing this shaping run uses safe metrics.
    const glyphs = (text: string) => EMOJI_SEQUENCE_JOINER.test(text) ? graphemes(text).flatMap(cluster => isEmojiSequenceCluster(cluster) ? [cluster] : [...cluster]) : [...text]
    const naturalWidth = withTextMeasurementExecution(undefined, () => grouped.reduce((sum, run) => sum + glyphs(run.text).reduce((line, glyph) => line + (isEmojiSequenceCluster(glyph) ? options.fontSize * NON_ASCII_RESERVE_EM : getCharWidth(glyph) === 0 ? 0 : /[^\x20-\x7e]/u.test(glyph) ? options.fontSize * NON_ASCII_RESERVE_EM : measureSystemFontSafeTextWidth(glyph, options.fontSize, run.bold ? Math.max(700, options.fontWeight) : options.fontWeight)), 0), 0))
    const orphanMarks = graphemes(text).filter(cluster => /\p{M}/u.test(cluster) && [...cluster].every(char => getCharWidth(char) === 0)).length
    return Math.max(width, naturalWidth + orphanMarks * options.fontSize * NON_ASCII_RESERVE_EM) + Math.max(0, glyphs(text).length - 1) * Math.abs(options.letterSpacing ?? 0)
  }
  if ((options.letterSpacing ?? 0) < 0) return trackedBounds(grouped, options).width
  const letterSpacing = options.letterSpacing ?? 0
  return Math.max(0, width + (letterSpacing === 0 ? 0 : Math.max(0, graphemes(text).length - 1) * letterSpacing))
}

/** The advance SVG fits a measured ASCII run's glyphs to: its width without
 * the estimate's 0.15em padding and system-font reserve. A measurement
 * profile's width and a monospace width have neither. */
function glyphWidth(text: string, run: DisplayRun | undefined, width: number, options: PixelTextOptions): number {
  if (options.monospace) return width
  const weight = run?.bold ? Math.max(700, options.fontWeight) : options.fontWeight
  return Math.min(width, measureFittedTextWidth(text, options.fontSize, weight, run?.italic ? 'italic' : 'normal', options.fontFamily))
}

/** Positioned graphemes must be measured as the same graphemes that SVG will
 * paint. Whole-run metrics may include kerning or a nonadditive host profile. */
function trackingLayout(runs: readonly DisplayRun[], options: PixelTextOptions): { width: number; originX: number; fragments: readonly PixelTextFragment[] } {
  const clusters = runs.flatMap((run, runIndex) => graphemes(run.text).map(text => ({ runIndex, text })))
  let x = 0, min = 0, max = 0
  const fragments = clusters.map((cluster, index) => {
    const run = runs[cluster.runIndex]!, next = clusters[index + 1]
    const lastInStyle = !next || !sameStyle(run, runs[next.runIndex]!)
    const width = trackedGlyphWidth(cluster.text, run, lastInStyle, options)
    const fragment = { ...cluster, x, width, glyphWidth: glyphWidth(cluster.text, run, width, options) }
    min = Math.min(min, x); max = Math.max(max, x + width)
    x += width + (options.letterSpacing ?? 0)
    return fragment
  })
  return { width: max - min, originX: -min, fragments }
}

/** Fit each style run itself: fitting a parent containing style descendants is
 * not applied consistently by SVG rasterizers. Keep whole-run shaping
 * and its authored whitespace, rather than measuring these glyphs separately. */
function styledRunLayout(runs: readonly DisplayRun[], options: PixelTextOptions): { width: number; originX: number; fragments: readonly PixelTextFragment[] } {
  const groups: { runIndex: number; text: string }[] = []
  for (const [runIndex, run] of runs.entries()) {
    const prior = groups.at(-1)
    if (prior && sameStyle(runs[prior.runIndex]!, run)) prior.text += run.text
    else groups.push({ runIndex, text: run.text })
  }
  let x = 0
  const fragments = groups.map(({ runIndex, text }) => {
    const width = advance([{ ...runs[runIndex]!, text }], options)
    const fragment = { runIndex, text, x, width, glyphWidth: glyphWidth(text, runs[runIndex], width, options) }
    x += width
    return fragment
  })
  return { width: x, originX: 0, fragments }
}

function trackedGlyphWidth(text: string, run: DisplayRun, lastInStyle: boolean, options: PixelTextOptions): number {
  const weight = run.bold ? Math.max(700, options.fontWeight) : options.fontWeight
  const fontStyle = run.italic ? 'italic' : 'normal'
  const measure = options.safeFont ? measureSystemFontSafeTextWidth : measureTextWidth
  return options.monospace ? measureMonospaceTextWidth(text, options.fontSize, 0, weight, fontStyle, options.fontFamily)
    : measure(text, options.fontSize, weight, fontStyle, options.fontFamily) - (lastInStyle || customTextMeasurementActive() && customTextMeasurementActive({ text, fontSize: options.fontSize, fontWeight: weight, fontStyle, fontFamily: options.fontFamily, monospace: false }) ? 0 : options.fontSize * 0.15)
}

/** With negative tracking, total advance can be zero while glyph intervals
 * still occupy space. Bounds enclose every interval rather than clamping the
 * final pen position and pretending that nothing is drawn. */
function trackedBounds(runs: readonly DisplayRun[], options: PixelTextOptions): { width: number; originX: number } {
  let x = 0, min = 0, max = 0
  for (const run of runs) {
    const clusters = graphemes(run.text)
    for (const [i, cluster] of clusters.entries()) {
      const width = trackedGlyphWidth(cluster, run, i === clusters.length - 1, options)
      min = Math.min(min, x); max = Math.max(max, x + width)
      x += width + (options.letterSpacing ?? 0)
    }
  }
  return { width: max - min, originX: -min }
}

/** A run can expand under casing (ß → SS), so its retained source span is
 * authoritative; transformed offsets are never mistaken for source offsets. */
interface WrapGlyph extends DisplayRun { readonly fragments?: readonly DisplayRun[] }

function glyphs(runs: readonly DisplayRun[]): WrapGlyph[] {
  const pieces = runs.flatMap(run => (run.clusters ?? graphemes(run.text).map(text => ({ text, sourceStart: run.sourceStart, sourceEnd: run.sourceEnd }))).map(cluster => ({ ...run, ...cluster, clusters: undefined })))
  let pieceIndex = 0
  let pieceOffset = 0
  return graphemes(pieces.map(piece => piece.text).join('')).map(text => {
    let remaining = text.length
    const fragments: DisplayRun[] = []
    while (remaining > 0) {
      const piece = pieces[pieceIndex]!
      const take = Math.min(remaining, piece.text.length - pieceOffset)
      fragments.push({ ...piece, text: piece.text.slice(pieceOffset, pieceOffset + take) })
      remaining -= take; pieceOffset += take
      if (pieceOffset === piece.text.length) { pieceIndex++; pieceOffset = 0 }
    }
    return { ...fragments[0]!, text, sourceEnd: fragments.at(-1)!.sourceEnd, ...(fragments.length > 1 ? { fragments } : {}) }
  })
}

function hyphenRun(glyph: WrapGlyph): DisplayRun {
  const { fragments: _fragments, ...run } = (glyph.fragments?.at(-1) ?? glyph) as WrapGlyph
  return { ...run, text: '-', clusters: undefined }
}

/** Prepared text is the layout authority. Soft breaks retain every authored
 * space, and inserted hyphens have an explicit provenance record. */
export function preparePixelText(source: DisplayTextInput, options: PixelTextOptions): PixelTextBlock {
  const defaultMeasurement = !customTextMeasurementActive()
  if (performanceExperimentEnabled('text-spans')) options = {
    display: options.display, transform: options.transform, fontSize: options.fontSize, fontWeight: options.fontWeight,
    letterSpacing: options.letterSpacing, maxWidth: options.maxWidth, safeFont: options.safeFont, monospace: options.monospace, fontFamily: options.fontFamily,
  }
  if (options.monospace === undefined && options.fontFamily && isKnownMonospaceFontFamily(options.fontFamily)) options = { ...options, monospace: true }
  if (!Number.isFinite(options.fontSize) || options.fontSize <= 0 || !Number.isFinite(options.fontWeight) || !Number.isFinite(options.letterSpacing ?? 0)) throw new RangeError('Prepared text requires finite typography and a positive font size')
  const cacheKey = performanceExperimentEnabled('text-spans') && !customTextMeasurementActive() && typeof source === 'string' && source.length <= 16384
    ? JSON.stringify([source, options]) : undefined
  if (cacheKey !== undefined) { const cached = pixelBlocks.get(cacheKey); if (cached) return cached }
  const prepared = prepareDisplayText(source, options.display, options.transform)
  const maxWidth = options.maxWidth
  const broken: DisplayRun[][] = []
  const breaks: TextBreak[] = []
  for (const [lineIndex, original] of prepared.lines.entries()) {
    if (lineIndex > 0) breaks.push({ kind: 'authored', sourceOffset: prepared.lineStarts[lineIndex]! - 1 })
    if (original.length === 0) { broken.push([]); continue }
    if (!maxWidth || !Number.isFinite(maxWidth) || maxWidth <= 0 || advance(original, options) <= maxWidth) {
      broken.push(original.some(run => stripDiscretionaryBreaks(run.text) !== run.text) ? coalesce(original) : [...original]); continue
    }
    const clusters = glyphs(original)
    const textSpans = performanceExperimentEnabled('text-spans')
    const spans = textSpans && !customTextMeasurementActive() ? asciiAdvanceSpans(original, options) : undefined
    const fits = textSpans ? (from: number, to: number): boolean => {
      const estimate = spans?.width(from, to)
      // Prefix subtraction can differ by an ulp from a fresh left-fold. Keep
      // the exact predicate near a wrapping boundary, including authored ties.
      if (estimate !== undefined && Math.abs(estimate - maxWidth) > 1e-8 * Math.max(1, Math.abs(estimate), Math.abs(maxWidth))) return estimate < maxWidth
      return advance(clusters.slice(from, to), options) <= maxWidth
    } : undefined
    let start = 0
    while (start < clusters.length) {
      while (start < clusters.length && discretionaryBreakKind(clusters[start]!.text)) start++
      if (start === clusters.length) break
      let end = start
      let whitespace = -1
      let hint = -1
      const rememberHint = (at: number): void => {
        const kind = discretionaryBreakKind(clusters[at]!.text)
        if (kind && at > start && advance([...clusters.slice(start, at), ...(kind === 'hyphen' ? [hyphenRun(clusters[at]!)] : [])], options) <= maxWidth) hint = at + 1
      }
      if (fits) {
        while (end < clusters.length && fits(start, end + 1)) {
          if (/\s/u.test(clusters[end]!.text)) whitespace = end + 1
          rememberHint(end)
          end++
        }
      } else {
        while (end < clusters.length && advance(clusters.slice(start, end + 1), options) <= maxWidth) {
          if (/\s/u.test(clusters[end]!.text)) whitespace = end + 1
          rememberHint(end)
          end++
        }
      }
      if (end === clusters.length) { broken.push(coalesce(clusters.slice(start))); break }
      if (end > start && !/\s/u.test(clusters[end - 1]!.text) && /\s/u.test(clusters[end]?.text ?? '')) {
        whitespace = end
        while (whitespace < clusters.length && /\s/u.test(clusters[whitespace]!.text)) whitespace++
      }
      let hyphen = false
      let paintEnd: number | undefined
      let replacedText: string | undefined
      if (hint > start && hint >= whitespace) {
        end = hint
        paintEnd = end - 1
        replacedText = clusters[end - 1]!.text
        hyphen = discretionaryBreakKind(replacedText) === 'hyphen'
      } else if (whitespace > start) {
        if (clusters.slice(start, whitespace).some(cluster => !/\s/u.test(cluster.text))) while (whitespace < clusters.length && /\s/u.test(clusters[whitespace]!.text)) whitespace++
        end = whitespace
        paintEnd = end
        while (paintEnd > start && /\s/u.test(clusters[paintEnd - 1]!.text)) paintEnd--
        if (paintEnd === start) paintEnd = end
        else replacedText = clusters.slice(paintEnd, end).map(run => run.text).join('')
      }
      else {
        // Emergency wrapping is a grapheme boundary, not an authored soft
        // hyphen. Inserting '-' here changes the visible/copyable word (for
        // example rectangle becomes rectangl-e). The explicit discretionary
        // break branch above remains the only producer of inserted hyphens.
        end = Math.max(start + 1, end)
      }
      const line = coalesce(clusters.slice(start, paintEnd ?? end))
      const sourceOffset = spans?.offsets[end] ?? clusters[end]?.sourceStart ?? prepared.source.length
      if (hyphen) {
        const authored = end === hint ? clusters[end - 1] : undefined
        line.push({ ...hyphenRun(clusters[end - 1]!), sourceStart: authored?.sourceStart ?? sourceOffset, sourceEnd: authored?.sourceEnd ?? sourceOffset })
      }
      broken.push(line)
      if (end < clusters.length) breaks.push({ kind: hyphen ? 'hyphen' : 'wrap', sourceOffset, ...(replacedText ? { replacedText } : {}) })
      start = end
    }
    if (clusters.length === 0) broken.push([])
  }
  // The Latin baseline band cannot enclose joining-script ascents or stacked
  // diacritics. Reserve a viewer shaping band before family placement; marks
  // may extend ink even when they contribute no horizontal advance.
  const visible = prepared.lines.map(runs => runs.map(run => run.text).join('')).join('\n')
  const maxMarks = /\p{M}/u.test(visible.normalize('NFD').replace(/[\uFE0E\uFE0F]/g, '')) ? graphemes(visible.normalize('NFD')).reduce((max, cluster) => Math.max(max, (cluster.replace(/[\uFE0E\uFE0F]/g, '').match(/\p{M}/gu) ?? []).length), 0) : 0
  const lineHeight = options.fontSize * Math.max(LINE_HEIGHT_RATIO, /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(visible) ? 2.4 : 0, maxMarks ? LINE_HEIGHT_RATIO + maxMarks * 0.6 : 0)
  const lineBlocks = broken.map((runs, i) => {
    const text = runs.map(run => prepared.display === 'literal' ? run.text : serializeStyledSegment(run)).join('')
    const ascii = !/[^\x20-\x7e]/u.test(text)
    const styled = runs.some(run => run.bold || run.italic || run.underline || run.strikethrough)
    const allocation = ascii ? (options.letterSpacing ?? 0) !== 0 ? trackingLayout(runs, options) : styled ? styledRunLayout(runs, options) : undefined : undefined
    const width = allocation?.width ?? advance(runs, options)
    const fitted = ascii && !allocation && runs.length ? { glyphWidth: glyphWidth(runs.map(run => run.text).join(''), undefined, width, options) } : {}
    return { runs, text, width, ...fitted, baseline: i * lineHeight + options.fontSize * 0.35, originX: allocation?.originX ?? 0, ...(allocation ? { fragments: allocation.fragments } : {}) }
  })
  const lines = lineBlocks.map(line => line.text)
  const width = lineBlocks.reduce((max, line) => Math.max(max, line.width), 0)
  const block: PixelTextBlock = { unit: 'px', prepared, text: lines.join('\n'), lines, lineBlocks, breaks, width, height: lines.length * lineHeight, lineHeight, fontSize: options.fontSize, fontWeight: options.fontWeight, letterSpacing: options.letterSpacing ?? 0, monospace: options.monospace ?? false, safeFont: options.safeFont ?? false, ...(options.fontFamily ? { fontFamily: options.fontFamily } : {}) }
  builtBlocks.add(block)
  preparedBlocks.add(block)
  if (defaultMeasurement) defaultMeasuredBlocks.add(block)
  if (cacheKey !== undefined) pixelBlocks.set(cacheKey, block)
  return block
}

/** A line projection keeps the measured runs and their original preparation. */
export function pixelTextLine(block: PixelTextBlock | undefined, index: number): PixelTextBlock | undefined {
  const line = block?.lineBlocks[index]
  if (!block || !line) return undefined
  if (!isRetainedPixelText(block)) throw new TypeError('Pixel line projection requires retained preparation')
  const lines = [line.text]
  const projected: PixelTextBlock = { ...block, text: line.text, lines, lineBlocks: [{ ...line, baseline: block.fontSize * 0.35 }], breaks: [], width: line.width, height: block.lineHeight }
  // A line of an admitted copy keeps that copy's parts, which are not ours.
  if (builtBlocks.has(block)) builtBlocks.add(projected)
  preparedBlocks.add(projected)
  if (defaultMeasuredBlocks.has(block)) defaultMeasuredBlocks.add(projected)
  return projected
}

export type PixelTextFit =
  | { readonly kind: 'placed'; readonly block: PixelTextBlock }
  | { readonly kind: 'needs-space'; readonly block: PixelTextBlock; readonly required: { width: number; height: number } }

/** The primitive reports insufficient space. The family decides whether its
 * canvas may grow or an owned omission must be reported. */
export function fitPixelText(source: DisplayTextInput, options: PixelTextOptions, available: { width: number; height: number }): PixelTextFit {
  const block = preparePixelText(source, { ...options, maxWidth: available.width })
  return block.width <= available.width && block.height <= available.height
    ? { kind: 'placed', block }
    : { kind: 'needs-space', block, required: { width: block.width, height: block.height } }
}
