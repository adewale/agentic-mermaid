// ============================================================================
// Terminal display width helpers for ASCII/Unicode rendering.
//
// Range tables live in src/shared/unicode-ranges.ts so the SVG metrics
// module can share them without the ascii/ → core import that the
// substrate lint forbids.
//
// Variation selectors (U+FE0E / U+FE0F) modify the WIDTH of the preceding
// base codepoint, so `visualWidth` does a two-pass tally rather than a
// per-codepoint sum: it remembers the last-emitted width and rewrites it
// when a selector arrives. ZWJ (U+200D) and FE0E both have width 0; FE0F
// forces the previous base to width 2. An emoji sequence (a keycap, flag,
// modifier, tag or ZWJ sequence) takes two cells, by the rule text
// measurement and the PNG share (isEmojiSequenceCluster).
// ============================================================================

import { isWideRange, isZeroWidth, VS_TEXT, VS_EMOJI, ZWJ } from '../shared/unicode-ranges.ts'
import { EMOJI_SEQUENCE_JOINER, graphemes, isEmojiSequenceCluster } from '../shared/graphemes.ts'

/** Sentinel stored in the canvas cell following a fullwidth character. */
export const WIDE_CHAR_CONTINUATION = '\x00'

/**
 * Width of a single codepoint, with no knowledge of neighbours.
 * Variation selectors are reported as zero-width here; the per-string
 * `visualWidth` applies the selector's retroactive width override.
 */
export function charVisualWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  if (code >= 0x20 && code < 0x7f) return 1 // printable ASCII: no range below holds it
  if (code < 0x10000) {
    // Range scans run once per basic-plane code point; terminal drawing asks
    // for the same few glyphs once per painted cell.
    const widths = basicPlaneWidths ??= new Int8Array(0x10000).fill(-1)
    const known = widths[code]!
    return known >= 0 ? known : (widths[code] = codePointWidth(code))
  }
  return codePointWidth(code)
}
let basicPlaneWidths: Int8Array | undefined
function codePointWidth(code: number): number {
  if (code === VS_TEXT || code === VS_EMOJI || code === ZWJ) return 0
  if (isZeroWidth(code)) return 0
  if (isWideRange(code)) return 2
  return 1
}

/**
 * Terminal display width of a string, in cells.
 *
 * An emoji sequence cluster (isEmojiSequenceCluster) takes two cells. Every
 * other code point takes its own width, with these post-process rules:
 *   - FE0F  (emoji-presentation selector): force the preceding base to width 2
 *   - FE0E  (text-presentation selector):  force the preceding base to width 1
 *   - zero-width code points (ZWJ, combining marks, tags) take no cell
 */
export function visualWidth(text: string): number {
  // Text without a sequence joiner holds no emoji sequence.
  if (!EMOJI_SEQUENCE_JOINER.test(text)) return codePointsWidth(text)
  let total = 0
  for (const cluster of graphemes(text)) total += isEmojiSequenceCluster(cluster) ? 2 : codePointsWidth(cluster)
  return total
}

function codePointsWidth(text: string): number {
  let total = 0
  let lastBaseWidth = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code === VS_EMOJI) {
      if (lastBaseWidth === 1) {
        total += 1
        lastBaseWidth = 2
      }
      continue
    }
    if (code === VS_TEXT) {
      if (lastBaseWidth === 2) {
        total -= 1
        lastBaseWidth = 1
      }
      continue
    }
    if (code === ZWJ || isZeroWidth(code)) {
      lastBaseWidth = 0
      continue
    }
    const w = isWideRange(code) ? 2 : 1
    total += w
    lastBaseWidth = w
  }
  return total
}

/** Longest grapheme-safe prefix that occupies at most `maxWidth` cells. */
export function truncateToVisualWidth(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return ''
  let out = ''
  let width = 0
  for (const cluster of graphemes(text)) {
    const clusterWidth = visualWidth(cluster)
    if (width + clusterWidth > maxWidth) break
    out += cluster
    width += clusterWidth
  }
  return out
}

/** Pad without assuming one UTF-16 code unit equals one terminal cell. */
export function padEndToVisualWidth(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - visualWidth(text)))
}
