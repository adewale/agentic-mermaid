// Unicode extended-grapheme segmentation shared by pixel and terminal wraps.
// Intl.Segmenter follows UAX #29 and is deterministic for grapheme boundaries.
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
// Printable ASCII has no Extend, ZWJ, SpacingMark, Prepend or Regional
// Indicator characters, and UAX #29 joins only CR LF, which it excludes: every
// code unit is its own cluster. Most labels take this path, and segmenting
// them through ICU dominated typed parse time.
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/

/** Split text without separating ZWJ emoji, modifiers, or combining marks. */
export function graphemes(text: string): string[] {
  if (PRINTABLE_ASCII.test(text)) return text.split('')
  return Array.from(graphemeSegmenter.segment(text), segment => segment.segment)
}

/** Every emoji sequence that draws as one glyph holds one of these after its
 * base: ZWJ, the combining keycap, a second regional indicator, a skin-tone
 * modifier or a tag character. */
export const EMOJI_SEQUENCE_JOINER = /[\u200d\u20e3\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/u
const EMOJI_BASE = /^\p{Emoji}/u

/** One extended grapheme cluster that draws as a single emoji: an emoji base
 * (a pictograph, a regional indicator, or the digit, # or * of a keycap)
 * joined by a sequence joiner, e.g. 👨‍👩‍👧‍👦, 1️⃣, 🇳🇬, 👍🏽 or 🏴󠁧󠁢󠁳󠁣󠁴󠁿. A colour emoji
 * font and the PNG face draw it as one glyph, so it takes one emoji advance
 * rather than the sum of its code points. */
export function isEmojiSequenceCluster(cluster: string): boolean {
  const base = EMOJI_BASE.exec(cluster)
  return base !== null && EMOJI_SEQUENCE_JOINER.test(cluster.slice(base[0].length))
}
