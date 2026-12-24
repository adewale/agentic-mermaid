// Unicode extended-grapheme segmentation shared by pixel and terminal wraps.
// Intl.Segmenter follows UAX #29 and is deterministic for grapheme boundaries.
// Creating it loads ICU's break rules, so the first text that needs it does.
let graphemeSegmenter: Intl.Segmenter | undefined
function segment(text: string): Intl.Segments {
  graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return graphemeSegmenter.segment(text)
}
// Printable ASCII has no Extend, ZWJ, SpacingMark, Prepend or Regional
// Indicator characters, and UAX #29 joins only CR LF, which it excludes: every
// code unit is its own cluster. Most labels take this path, and segmenting
// them through ICU dominated typed parse time.
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/

export function isPrintableAsciiText(text: string): boolean {
  return PRINTABLE_ASCII.test(text)
}

/** Split text without separating ZWJ emoji, modifiers, or combining marks. */
export function graphemes(text: string, sourceArrayFrom: (<T, U>(source: () => Iterable<T>, mapValue: (value: T, index: number) => U) => U[]) | undefined = undefined): string[] {
  if (PRINTABLE_ASCII.test(text)) return text.split('')
  if (typeof text === 'string' && sourceArrayFrom) return sourceArrayFrom(() => segment(text), cluster => cluster.segment)
  return Array.from(segment(text), cluster => cluster.segment)
}

/** Every emoji sequence that draws as one glyph holds one of these after its
 * base: ZWJ, the combining keycap, a second regional indicator, a skin-tone
 * modifier or a tag character. Text without one holds no sequence. */
export const EMOJI_SEQUENCE_JOINER = /[\u200d\u20e3\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/u

// UTS #51 (ED-14 to ED-17, ED-18/18a): the emoji sequences that draw as one
// glyph. A ZWJ or tag sequence must start with a qualified emoji: one that
// presents as emoji by default, an emoji with U+FE0F, or a modifier sequence.
// An unqualified start (❤ U+200D 🔥, without U+FE0F) or a lone trailing
// joiner (1 U+200D) is text, as is a keycap without U+FE0F (# U+20E3,
// unqualified in emoji-test.txt and drawn by a terminal as `#` with an
// enclosing mark).
// Alternatives in order: a keycap, a flag, a modifier sequence, then a
// qualified emoji (a modifier sequence, an Emoji_Presentation code point with
// an optional U+FE0F, or any emoji with U+FE0F) followed by a tag run or by
// ZWJ elements (each a modifier sequence or an emoji with an optional U+FE0F).
// One literal: the rule is a constant, so it is not assembled at run time.
const EMOJI_SEQUENCE = /^(?:[0-9#*]\ufe0f\u20e3|\p{Regional_Indicator}{2}|\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|(?:\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|\p{Emoji_Presentation}\ufe0f?|\p{Emoji}\ufe0f)(?:[\u{e0020}-\u{e007e}]+\u{e007f}|(?:\u200d(?:\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|\p{Emoji}\ufe0f?))+))$/u

/** One extended grapheme cluster that draws as a single emoji: a keycap
 * (1️⃣), a flag (🇳🇬), a modifier sequence (👍🏽), a tag sequence (🏴󠁧󠁢󠁳󠁣󠁴󠁿) or a ZWJ
 * sequence (👨‍👩‍👧‍👦). The one rule for every output: text measurement gives it
 * one emoji advance, the terminal two cells, and the PNG draws it as one
 * Noto Emoji glyph. Any other cluster is its characters, each measured and
 * drawn alone. */
export function isEmojiSequenceCluster(cluster: string): boolean {
  return EMOJI_SEQUENCE.test(cluster)
}
