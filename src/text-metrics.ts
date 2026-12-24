// ============================================================================
// Text Metrics — Variable-width character measurement for SVG layout
// ============================================================================
//
// Printable ASCII takes the natural advance of the bundled Inter face for the
// weight (400, 500, 600 or 700; other weights take the nearest lighter face,
// and weights under 400 take 400), without pair kerning. Every other character
// takes a character-class estimate: 0 for combining marks, 2 units for CJK and
// emoji, 1 unit otherwise, where one unit is `baseRatio` em.
// Final pixel width = sum(advances) * fontSize + 0.15em padding.
//
// CJK / emoji / combining-mark codepoint range tables live in
// src/shared/unicode-ranges.ts (shared with the ASCII renderer so both
// modules agree on which codepoints are wide).
// ============================================================================

import { isWideRange, isZeroWidth, VS_EMOJI, VS_TEXT } from './shared/unicode-ranges.ts'
import { HAS_FORMAT_TAGS, openInlineFormat, parseInlineFormatting, type InlineFormatState } from './shared/inline-format.ts'
import { EMOJI_SEQUENCE_JOINER, graphemes, isEmojiSequenceCluster } from './shared/graphemes.ts'
import type { DisplayTextInput } from './shared/display-text.ts'
import { customTextMeasurementActive, profileTextWidth } from './text-measurement-profile.ts'
import { INTER_ASCII_ADVANCES } from './inter-advances.ts'

/** Monospace family used for code-like text; styles re-export this authority. */
export const MONO_FONT = "'JetBrains Mono'" as const

/** Classify the selected CSS family, not a later fallback whose availability
 * we cannot know. Quoted commas belong to a family name, never the stack. */
export function isKnownMonospaceFontFamily(fontFamily: string): boolean {
  const first = /^\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^,'"]+?))\s*(?:,|$)/.exec(fontFamily)
  if (!first) return false
  const name = (first[3] === undefined ? first[1] ?? first[2]! : first[3].trim().replace(/\s+/g, ' ')).toLowerCase()
  return name === MONO_FONT.slice(1, -1).toLowerCase() || name === 'share tech mono'
    || (first[3] !== undefined && (name === 'monospace' || name === 'ui-monospace'))
}

/** W and M are the widest Latin glyphs; a system fallback face draws them
 * wider than Inter does. */
const VERY_WIDE_CHARS = new Set(['W', 'M'])

// Combining-mark / zero-width and CJK-fullwidth checks delegate to the
// shared range tables so the ASCII renderer and the SVG metrics module
// can never drift on what counts as wide / zero-width.
function isCombiningMark(code: number): boolean {
  return isZeroWidth(code) || code === VS_TEXT || code === VS_EMOJI
}

function isFullwidth(code: number): boolean {
  return isWideRange(code)
}

/**
 * Regex for emoji detection using Unicode property escapes.
 * Uses Emoji_Presentation and Extended_Pictographic (not just Emoji)
 * because \p{Emoji} includes digits and # which we don't want as fullwidth.
 */
const EMOJI_REGEX = /\p{Emoji_Presentation}|\p{Extended_Pictographic}/u

/**
 * Check if a character is an emoji (fullwidth)
 */
function isEmoji(char: string): boolean {
  return EMOJI_REGEX.test(char)
}

/** Width units of one emoji, and of an emoji sequence drawn as one glyph. */
const EMOJI_WIDTH = 2.0

/**
 * Estimated width of a character that is not printable ASCII, in units of
 * `baseRatio` em: 0 for combining marks and variation selectors, 2 for CJK,
 * fullwidth and emoji, and 1 for anything else. Printable ASCII is measured
 * from the bundled Inter advances instead (see `charAdvanceEm`).
 */
export function getCharWidth(char: string): number {
  const code = char.codePointAt(0)
  if (code === undefined) return 0
  if (isCombiningMark(code)) return 0
  if (isFullwidth(code) || isEmoji(char)) return EMOJI_WIDTH
  return 1.0
}

const INTER_UNITS_PER_EM = 2048

/** The bundled Inter face whose advances measure this weight. */
function interAdvances(fontWeight: number): readonly number[] {
  return INTER_ASCII_ADVANCES[fontWeight >= 700 ? 700 : fontWeight >= 600 ? 600 : fontWeight >= 500 ? 500 : 400]
}

const isPrintableAscii = (code: number): boolean => code >= 0x20 && code <= 0x7e

/** Advance of one code point in em: the bundled Inter advance for printable
 * ASCII and for a letter that decomposes to one with combining marks (é is e,
 * as it is decomposed and as Inter draws it), else the character-class
 * estimate. */
export function charAdvanceEm(char: string, fontWeight: number): number {
  const code = char.charCodeAt(0)
  if (char.length === 1 && isPrintableAscii(code)) return interAdvances(fontWeight)[code - 0x20]! / INTER_UNITS_PER_EM
  if (code >= 0xc0 && code < 0x2000) {
    const decomposed = char.normalize('NFD')
    const base = decomposed.charCodeAt(0)
    if (decomposed.length > 1 && isPrintableAscii(base) && [...decomposed.slice(1)].every(mark => isCombiningMark(mark.codePointAt(0)!))) {
      return interAdvances(fontWeight)[base - 0x20]! / INTER_UNITS_PER_EM
    }
  }
  return getCharWidth(char) * textBaseRatio(fontWeight)
}

/** Extra em a system fallback face needs for this character beyond
 * `charAdvanceEm`. Inter and DejaVu browser probes put W/M at up to 1.10em at
 * weight 700; 1.85 units reserve 1.11em there. */
export function systemFontSafeExtraEm(char: string, fontWeight: number): number {
  return VERY_WIDE_CHARS.has(char) ? Math.max(0, 1.85 * textBaseRatio(fontWeight) - charAdvanceEm(char, fontWeight)) : 0
}

/**
 * Measure the pixel width of a text string.
 *
 * Printable ASCII takes the bundled Inter advances; other characters take
 * character-class estimates.
 *
 * @param text - The text to measure
 * @param fontSize - Font size in pixels
 * @param fontWeight - Font weight (affects width slightly)
 * @returns Estimated width in pixels
 */
export interface TextMeasurementContract {
  version: 6
  unit: 'px'
  fontCalibration: 'bundled-Inter-ascii-advances-else-class-estimate'
  monospaceCalibration: '0.6em-per-cell'
  wideCodepoints: 'src/shared/unicode-ranges.ts'
  emojiDetection: 'Emoji_Presentation-or-Extended_Pictographic'
  emojiSequences: 'one-emoji-advance-per-grapheme-cluster'
  ambiguousWidth: 'single-cell'
  paintedAdvanceProjection: 'prepared-positions-or-svg-textLength-spacingAndGlyphs'
  naturalAdvanceExemptions: 'prepared-non-ascii-shaping-runs'
}

export const TEXT_MEASUREMENT_CONTRACT: TextMeasurementContract = {
  version: 6,
  unit: 'px',
  fontCalibration: 'bundled-Inter-ascii-advances-else-class-estimate',
  monospaceCalibration: '0.6em-per-cell',
  wideCodepoints: 'src/shared/unicode-ranges.ts',
  emojiDetection: 'Emoji_Presentation-or-Extended_Pictographic',
  emojiSequences: 'one-emoji-advance-per-grapheme-cluster',
  ambiguousWidth: 'single-cell',
  paintedAdvanceProjection: 'prepared-positions-or-svg-textLength-spacingAndGlyphs',
  naturalAdvanceExemptions: 'prepared-non-ascii-shaping-runs',
}

export interface TextMeasurementInput {
  text: string
  fontSize: number
  fontWeight: number
  fontStyle?: 'normal' | 'italic'
  fontFamily?: string
}

export interface TextMeasurementResult {
  contract: TextMeasurementContract
  width: number
  /** The unpadded advance in units of `baseRatio` em. */
  charWidthUnits: number
  codePointCount: number
  fontSize: number
  fontWeight: number
  baseRatio: number
  minPadding: number
}

function textBaseRatio(fontWeight: number): number {
  // Em per estimated unit for characters outside printable ASCII.
  // Heavier weights are slightly wider.
  return fontWeight >= 600 ? 0.60 : fontWeight >= 500 ? 0.57 : 0.54
}

export function measureText(input: TextMeasurementInput): TextMeasurementResult {
  const baseRatio = textBaseRatio(input.fontWeight)
  let advanceEm = 0
  let codePointCount = 0
  // Iterate over code points (handles surrogate pairs for emoji/CJK). An
  // emoji sequence (a keycap, flag, ZWJ, skin-tone or tag sequence) draws as
  // one glyph, so its grapheme cluster takes one emoji advance. Text without
  // a sequence joiner holds no sequence and is not segmented.
  const sequences = EMOJI_SEQUENCE_JOINER.test(input.text)
  for (const cluster of sequences ? graphemes(input.text) : [input.text]) {
    const sequence = sequences && isEmojiSequenceCluster(cluster)
    if (sequence) advanceEm += EMOJI_WIDTH * baseRatio
    for (const char of cluster) {
      if (!sequence) advanceEm += charAdvanceEm(char, input.fontWeight)
      codePointCount++
    }
  }
  const minPadding = input.fontSize * 0.15
  return {
    contract: TEXT_MEASUREMENT_CONTRACT,
    width: profileTextWidth({ ...input, fontStyle: input.fontStyle ?? 'normal', monospace: false })
      ?? advanceEm * input.fontSize + minPadding,
    charWidthUnits: advanceEm / baseRatio,
    codePointCount,
    fontSize: input.fontSize,
    fontWeight: input.fontWeight,
    baseRatio,
    minPadding,
  }
}

export function measureTextWidth(text: string, fontSize: number, fontWeight: number, fontStyle: 'normal' | 'italic' = 'normal', fontFamily?: string): number {
  return measureText({ text, fontSize, fontWeight, fontStyle, fontFamily }).width
}

/**
 * Measure text that must remain contained when an offline/CSP-safe SVG falls
 * back from Inter to a wider system font: W and M reserve their
 * system-font-safe advance (see `systemFontSafeExtraEm`).
 */
export function measureSystemFontSafeTextWidth(text: string, fontSize: number, fontWeight: number, fontStyle: 'normal' | 'italic' = 'normal', fontFamily?: string): number {
  const measured = measureText({ text, fontSize, fontWeight, fontStyle, fontFamily })
  if (customTextMeasurementActive() && customTextMeasurementActive({ text, fontSize, fontWeight, fontStyle, fontFamily, monospace: false })) return measured.width
  let extraEm = 0
  for (const char of text) extraEm += systemFontSafeExtraEm(char, fontWeight)
  return measured.width + extraEm * fontSize
}

/** The advance SVG fits a measured run's glyphs to. A measurement profile's
 * width is the run's natural advance. The estimate's 0.15em padding is layout
 * space after the glyphs, not part of them: fitting the glyphs to it would
 * stretch every label by 0.15em. */
export function measureFittedTextWidth(text: string, fontSize: number, fontWeight: number, fontStyle: 'normal' | 'italic' = 'normal', fontFamily?: string): number {
  const measured = measureText({ text, fontSize, fontWeight, fontStyle, fontFamily })
  if (customTextMeasurementActive() && customTextMeasurementActive({ text, fontSize, fontWeight, fontStyle, fontFamily, monospace: false })) return measured.width
  return Math.max(0, measured.width - measured.minPadding)
}

/** Measure normalized inline formatting with the actual weight of each run.
 * Italic/decorations do not materially change this estimator's advance width;
 * bold runs use at least weight 700. */
/** Deterministic advance for code-like monospace runs. One ordinary
 * grapheme occupies 0.6em; CJK/emoji graphemes, emoji sequences included,
 * occupy two cells. */
export function measureMonospaceTextWidth(
  text: string,
  fontSize: number,
  letterSpacing = 0,
  fontWeight = 400,
  fontStyle: 'normal' | 'italic' = 'normal',
  fontFamily?: string,
): number {
  const clusters = graphemes(text)
  const tracking = Math.max(0, clusters.length - 1) * letterSpacing
  const custom = profileTextWidth({ text, fontSize, fontWeight, fontStyle, fontFamily, monospace: true })
  if (custom !== undefined) return Math.max(0, custom + tracking)
  let cells = 0
  const sequences = EMOJI_SEQUENCE_JOINER.test(text)
  for (const cluster of clusters) {
    // A keycap is an emoji, not its digit.
    if (sequences && isEmojiSequenceCluster(cluster)) { cells += 2; continue }
    // A joiner outside an emoji sequence joins nothing: 🎉 then a skin-tone
    // swatch is two glyphs, as in the proportional and terminal widths.
    const joined = !(sequences && EMOJI_SEQUENCE_JOINER.test(cluster))
    let width = 0
    for (const char of cluster) {
      const code = char.codePointAt(0)
      if (code === undefined || isCombiningMark(code)) continue
      const cell = isFullwidth(code) || isEmoji(char) ? 2 : 1
      width = joined ? Math.max(width, cell) : width + cell
    }
    cells += width
  }
  return Math.max(0, cells * fontSize * 0.6 + tracking)
}

export function measureFormattedTextWidth(
  text: string,
  fontSize: number,
  fontWeight: number,
  letterSpacing = 0,
  fontStyle: 'normal' | 'italic' = 'normal',
  fontFamily?: string,
  state?: InlineFormatState,
): number {
  const segments = state || HAS_FORMAT_TAGS.test(text) ? parseInlineFormatting(text, state) : [{ text, bold: false }]
  const glyphText = segments.map(segment => segment.text).join('')
  // Untracked text (the common case) needs no grapheme segmentation.
  const tracking = letterSpacing === 0 ? 0 : Math.max(0, graphemes(glyphText).length - 1) * letterSpacing
  const measured = segments.reduce((width, segment) =>
    width + measureTextWidth(segment.text, fontSize, segment.bold ? Math.max(700, fontWeight) : fontWeight, ('italic' in segment && segment.italic) || fontStyle === 'italic' ? 'italic' : 'normal', fontFamily), 0)
  return Math.max(0, measured + tracking)
}

// ============================================================================
// Multi-line Text Measurement
// ============================================================================

/** Standard line height ratio for multi-line text (1.3 = 130% of font size) */
export const LINE_HEIGHT_RATIO = 1.3

/** Metrics for multi-line text measurement */
export interface MultilineMetrics {
  /** Maximum line width in pixels */
  width: number
  /** Total height in pixels (lines × lineHeight) */
  height: number
  /** Individual lines after splitting */
  lines: readonly string[]
  /** Computed line height in pixels */
  lineHeight: number
}

/**
 * Measure multi-line text dimensions.
 *
 * Splits text on newlines and returns the maximum width across all lines,
 * total height based on line count, and the split lines for rendering.
 *
 * @param text - The text to measure (may contain \n)
 * @param fontSize - Font size in pixels
 * @param fontWeight - Font weight (affects width slightly)
 * @param letterSpacing - CSS/SVG tracking applied between rendered grapheme clusters
 * @returns Metrics including width, height, lines array, and lineHeight
 */
export function measureMultilineText(
  text: DisplayTextInput,
  fontSize: number,
  fontWeight: number,
  letterSpacing = 0,
): MultilineMetrics {
  if (typeof text !== 'string') {
    const lines = text.lines.map(runs => runs.map(run => run.text).join(''))
    const width = text.lines.reduce((widest, runs, index) => {
      const tracking = letterSpacing === 0 ? 0 : Math.max(0, graphemes(lines[index]!).length - 1) * letterSpacing
      const measured = runs.reduce((sum, run) => sum + measureTextWidth(run.text, fontSize, run.bold ? Math.max(700, fontWeight) : fontWeight), 0)
      return Math.max(widest, measured + tracking)
    }, 0)
    const lineHeight = fontSize * LINE_HEIGHT_RATIO
    return { width, height: lines.length * lineHeight, lines, lineHeight }
  }
  const lines = text.split('\n')
  const lineHeight = fontSize * LINE_HEIGHT_RATIO

  // Width = max of all line widths
  let maxWidth = 0
  // A style opened on one line stays open on the next, as it is drawn.
  const state = HAS_FORMAT_TAGS.test(text) ? openInlineFormat() : undefined
  for (const line of lines) {
    const w = measureFormattedTextWidth(line, fontSize, fontWeight, letterSpacing, 'normal', undefined, state)
    if (w > maxWidth) maxWidth = w
  }

  return {
    width: maxWidth,
    height: lines.length * lineHeight,
    lines,
    lineHeight,
  }
}
