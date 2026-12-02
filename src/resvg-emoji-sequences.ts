import { NOTO_EMOJI_SEQUENCE_ALIASES } from './noto-emoji-sequence-aliases.ts'
import { EMOJI_SEQUENCE_JOINER, graphemes, isEmojiSequenceCluster } from './shared/graphemes.ts'

const SKIN_TONES = /[\u{1f3fb}-\u{1f3ff}]/gu

let aliases: ReadonlyMap<string, string> | undefined

function sequenceAliases(): ReadonlyMap<string, string> {
  if (aliases) return aliases
  const table = new Map<string, string>()
  const chars = (hex: string) => String.fromCodePoint(...hex.split('.').map(codepoint => parseInt(codepoint, 16)))
  for (const entry of NOTO_EMOJI_SEQUENCE_ALIASES.split(',')) {
    const [alias, keys] = entry.split(':') as [string, string]
    for (const key of keys.split(' ')) table.set(chars(key), chars(alias))
  }
  return aliases = table
}

function aliasEmojiSequences(text: string): string {
  if (!EMOJI_SEQUENCE_JOINER.test(text)) return text
  const table = sequenceAliases()
  return graphemes(text).map(cluster => {
    // Only an emoji sequence draws as one glyph (a keycap without U+FE0F,
    // a key the table holds, is text).
    if (!isEmojiSequenceCluster(cluster)) return cluster
    const exact = cluster.replace(/️/g, '')
    return table.get(exact) ?? table.get(exact.replace(SKIN_TONES, '')) ?? cluster
  }).join('')
}

/** resvg 2.6.2 merges a fallback face's shaping into a text run only glyph
 * for glyph, so a sequence that face ligates (a ZWJ family, a keycap, a flag)
 * beside text from another face drew as empty boxes. Raster copies replace
 * each such sequence with the private-use alias the bundled Noto Emoji maps
 * to its glyph: one character only that face maps, so it draws whatever the
 * surrounding run. Shared by N-API and hosted WASM; SVG output is unchanged. */
export function prepareResvgEmojiSequences(svg: string): string {
  if (!EMOJI_SEQUENCE_JOINER.test(svg)) return svg
  return svg.replace(/(<text\b[^>]*>)([\s\S]*?)(<\/text>)/g, (_match, open: string, body: string, close: string) =>
    open + body.replace(/(^|>)([^<]+)/g, (_text, lead: string, chars: string) => lead + aliasEmojiSequences(chars)) + close)
}
