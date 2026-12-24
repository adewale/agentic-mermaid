/**
 * Tests for text-metrics module — variable-width character measurement.
 */
import { describe, it, expect } from 'bun:test'
import {
  getCharWidth,
  isKnownMonospaceFontFamily,
  MONO_FONT,
  measureMonospaceTextWidth,
  measureSystemFontSafeTextWidth,
  measureText,
  measureTextWidth,
  TEXT_MEASUREMENT_CONTRACT,
} from '../text-metrics'
import { readFileSync } from 'node:fs'
import { visualWidth } from '../ascii/width.ts'
import { renderMultilineText } from '../multiline-utils.ts'
import { NON_ASCII_RESERVE_EM, preparePixelText } from '../shared/prepared-text.ts'
import { INTER_SYMBOLS, INTER_SYMBOLS_RESERVE_EM } from '../inter-symbols.ts'
import { prepareResvgEmojiSequences } from '../resvg-emoji-sequences.ts'
import { isEmojiSequenceCluster } from '../shared/graphemes.ts'

describe('explicit font family classification', () => {
  it.each([MONO_FONT, " 'Share Tech Mono' , sans-serif", '"JetBrains Mono", serif', 'SHARE   TECH MONO, sans-serif', 'monospace, sans-serif', 'ui-monospace'])('recognizes the selected known mono family %s', font => {
    expect(isKnownMonospaceFontFamily(font)).toBe(true)
  })
  it.each(['Inter, monospace', 'Unknown Font, monospace', '"Unknown, JetBrains Mono", monospace', '"monospace", serif', '" Share Tech Mono ", monospace', '"Share  Tech Mono", monospace', '"JetBrains Mono" trailing, monospace', ''])('does not infer mono from an unknown name or fallback in %s', font => {
    expect(isKnownMonospaceFontFamily(font)).toBe(false)
  })
})

// ============================================================================
// Shared contract
// ============================================================================

describe('TEXT_MEASUREMENT_CONTRACT', () => {
  it('exposes the same width contract used by measureTextWidth', () => {
    const measured = measureText({ text: 'Hello中国🙂', fontSize: 14, fontWeight: 500 })
    expect(measured.contract).toBe(TEXT_MEASUREMENT_CONTRACT)
    expect(measured.contract.ambiguousWidth).toBe('single-cell')
    expect(measured.contract.version).toBe(6)
    expect(measured.contract.emojiSequences).toBe('one-emoji-advance-per-grapheme-cluster')
    expect(measured.contract.paintedAdvanceProjection).toBe('prepared-positions-or-svg-textLength-spacingAndGlyphs')
    expect(measured.contract.naturalAdvanceExemptions).toBe('prepared-non-ascii-shaping-runs')
    // Wide codepoints (CJK, emoji) take two monospace cells: 1 + 2 + 2 = 5 × 6px.
    expect(measureMonospaceTextWidth('A界🙂', 10)).toBe(30)
    expect(measured.width).toBe(measureTextWidth('Hello中国🙂', 14, 500))
    expect(measured.charWidthUnits).toBeGreaterThan(0)
    expect(measured.codePointCount).toBe(8)
  })
})

// ============================================================================
// Character width classification
// ============================================================================

describe('getCharWidth', () => {
  describe('combining marks (zero-width)', () => {
    it('returns 0 for combining diacritical marks', () => {
      // U+0301 = combining acute accent
      expect(getCharWidth('\u0301')).toBe(0)
      // U+0308 = combining diaeresis
      expect(getCharWidth('\u0308')).toBe(0)
      // U+0327 = combining cedilla
      expect(getCharWidth('\u0327')).toBe(0)
    })
  })


  describe('CJK characters (fullwidth)', () => {
    it('returns 2.0 for CJK ideographs', () => {
      expect(getCharWidth('中')).toBe(2.0) // U+4E2D
      expect(getCharWidth('国')).toBe(2.0) // U+56FD
      expect(getCharWidth('字')).toBe(2.0) // U+5B57
    })

    it('returns 2.0 for Japanese hiragana/katakana', () => {
      expect(getCharWidth('あ')).toBe(2.0) // Hiragana
      expect(getCharWidth('ア')).toBe(2.0) // Katakana
    })

    it('returns 2.0 for Korean hangul', () => {
      expect(getCharWidth('한')).toBe(2.0) // U+D55C
      expect(getCharWidth('글')).toBe(2.0) // U+AE00
    })
  })

  describe('emoji (fullwidth)', () => {
    it('returns 2.0 for common emoji', () => {
      expect(getCharWidth('😀')).toBe(2.0)
      expect(getCharWidth('🚀')).toBe(2.0)
      expect(getCharWidth('❤')).toBe(2.0)
    })

    it('treats emoji/text presentation selectors as zero-width modifiers', () => {
      expect(getCharWidth('\uFE0F')).toBe(0)
      expect(getCharWidth('\uFE0E')).toBe(0)
    })
  })

  describe('East Asian ambiguous-width symbols', () => {
    it('keeps ambiguous-width symbols in the ordinary-width bucket', () => {
      expect(getCharWidth('Ω')).toBe(1.0)
      expect(getCharWidth('·')).toBe(1.0)
      expect(getCharWidth('±')).toBe(1.0)
      expect(getCharWidth('×')).toBe(1.0)
    })
  })

  describe('edge cases', () => {
    it('returns 0 for empty string', () => {
      expect(getCharWidth('')).toBe(0)
    })
  })
})

// ============================================================================
// Printable ASCII at the bundled Inter advances
// ============================================================================

/** Natural advance of printable ASCII in a bundled Inter face, read from the
 * font file's own cmap (format 4) and hmtx tables, without pair kerning. */
function interAdvance(file: string): (text: string, fontSize: number) => number {
  const font = readFileSync(new URL(`../../assets/fonts/${file}`, import.meta.url))
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength)
  const tables = new Map<string, number>()
  for (let i = 0; i < view.getUint16(4); i++) tables.set(font.toString('latin1', 12 + i * 16, 16 + i * 16), view.getUint32(20 + i * 16))
  const unitsPerEm = view.getUint16(tables.get('head')! + 18)
  const metrics = view.getUint16(tables.get('hhea')! + 34)
  const cmap = tables.get('cmap')!
  let format4 = 0
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const record = cmap + 4 + i * 8, subtable = cmap + view.getUint32(record + 4)
    if (view.getUint16(record) === 3 && view.getUint16(record + 2) === 1 && view.getUint16(subtable) === 4) format4 = subtable
  }
  const segments = view.getUint16(format4 + 6) / 2
  const ends = format4 + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2
  const glyph = (code: number): number => {
    for (let i = 0; i < segments; i++) {
      if (view.getUint16(ends + i * 2) < code) continue
      if (view.getUint16(starts + i * 2) > code) return 0
      const range = view.getUint16(ranges + i * 2)
      const id = range === 0 ? code : view.getUint16(ranges + i * 2 + range + (code - view.getUint16(starts + i * 2)) * 2)
      return (id + view.getInt16(deltas + i * 2)) & 0xffff
    }
    return 0
  }
  const advance = (id: number) => view.getUint16(tables.get('hmtx')! + Math.min(id, metrics - 1) * 4)
  return (text, fontSize) => [...text].reduce((sum, char) => sum + advance(glyph(char.codePointAt(0)!)), 0) * fontSize / unitsPerEm
}

describe('printable ASCII takes the bundled Inter advances', () => {
  const faces: Record<number, (text: string, fontSize: number) => number> = {
    400: interAdvance('Inter-Regular.ttf'), 500: interAdvance('Inter-Medium.ttf'), 600: interAdvance('Inter-SemiBold.ttf'), 700: interAdvance('Inter-Bold.ttf'),
  }
  // Labels from the real-diagram corpus, at the weight and size their family
  // draws them. The default estimate drew these up to 26% wider or 35%
  // narrower than Inter, and SVG stretched or squeezed the glyphs to match.
  it.each([
    ['EEEE', 500, 13], // fixture/beautiful-mermaid-64.mmd
    ['F?', 500, 13], // fixture/beautiful-mermaid-64.mmd
    ['111', 400, 11], // Mermaid packet docs, example 0
    ['t11', 500, 13], // fixture/pele-100.mmd
    ['01-14', 500, 11], // Mermaid gantt docs, example 3
    ['PF', 500, 13], // fixture/mermaid-3430.mmd
    ['L2', 600, 12], // fixture/swimlane-self-loop-8622.mmd
    ['I1', 700, 13], // Mermaid entity-relationship docs, example 19
    ['Get money', 400, 11], // Mermaid flowchart docs: edge label
    ['Let me think', 500, 13], // Mermaid flowchart docs: node label
  ] as const)('%s at weight %i, %ipx: measured and fitted at its natural advance', (text, fontWeight, fontSize) => {
    const natural = faces[fontWeight]!(text, fontSize)
    // Layout keeps the 0.15em padding after the glyphs.
    expect(measureTextWidth(text, fontSize, fontWeight)).toBeCloseTo(natural + fontSize * 0.15, 6)
    // SVG draws the glyphs at their natural advance, not over the padding.
    const svg = renderMultilineText(preparePixelText(text, { fontSize, fontWeight }), 0, 0, fontSize, 'text-anchor="middle"')
    expect(Number(svg.match(/textLength="([^"]+)"/)?.[1])).toBeCloseTo(natural, 6)
  })

  // A certificate counts these symbols as measured because layout reserves at
  // least their width. Read back from the fonts, so a smaller reserve, or a
  // list generated against another one, fails here.
  it('draws every symbol it certifies inside the width layout reserves for it', () => {
    expect(INTER_SYMBOLS_RESERVE_EM).toBe(NON_ASCII_RESERVE_EM)
    const listed = new RegExp(`^[${INTER_SYMBOLS}]$`, 'u'), wider: string[] = []
    for (let code = 0; code <= 0xffff; code++) {
      const char = String.fromCodePoint(code)
      if (!listed.test(char)) continue
      for (const fontWeight of [400, 500, 600, 700]) {
        const reserved = preparePixelText(char.repeat(10), { fontSize: 100, fontWeight }).width
        if (faces[fontWeight]!(char.repeat(10), 100) > reserved) wider.push(`${char} at ${fontWeight}`)
      }
    }
    expect(wider).toEqual([])
  })
})

// ============================================================================
// Text width measurement
// ============================================================================

describe('measureTextWidth', () => {
  const fontSize = 13
  const fontWeight = 500
  const baseRatio = 0.57 // em per estimated unit outside printable ASCII at weight 500
  const minPadding = fontSize * 0.15 // minimum padding added to prevent truncation (increased for label separation)

  it('returns minPadding for empty text', () => {
    // Empty text still gets minimum padding to prevent edge truncation
    expect(measureTextWidth('', fontSize, fontWeight)).toBeCloseTo(minPadding, 1)
  })

  it('narrow text is narrower than uniform estimate', () => {
    // "illiterate" has many narrow chars (i, l, t)
    const narrow = measureTextWidth('illicit', fontSize, fontWeight)
    const uniform = 'illicit'.length * fontSize * baseRatio
    expect(narrow).toBeLessThan(uniform)
  })

  it('wide text is wider than uniform estimate', () => {
    // "MAMMOTH" has wide chars (M, A, O)
    const wide = measureTextWidth('MAMMOTH', fontSize, fontWeight)
    const uniform = 'MAMMOTH'.length * fontSize * baseRatio
    expect(wide).toBeGreaterThan(uniform)
  })

  it('reserves 1.11em for W and M at weight 700 when a system font may replace Inter', () => {
    // Inter and DejaVu browser probes draw W/M at up to 1.10em at weight 700.
    expect(measureSystemFontSafeTextWidth('W', fontSize, 700) - minPadding).toBeCloseTo(1.11 * fontSize, 8)
    expect(measureSystemFontSafeTextWidth('M', fontSize, 700) - minPadding).toBeCloseTo(1.11 * fontSize, 8)
    expect(measureSystemFontSafeTextWidth('ix', fontSize, 700)).toBe(measureTextWidth('ix', fontSize, 700))
  })

  it('handles decomposed accents (base + combining mark)', () => {
    // "café" with decomposed é = c + a + f + e + combining accent
    // Should be same width as "cafe" since combining mark is zero-width
    const decomposed = 'cafe\u0301' // e + combining acute
    const precomposed = 'café'
    const widthDecomposed = measureTextWidth(decomposed, fontSize, fontWeight)
    const widthPrecomposed = measureTextWidth(precomposed, fontSize, fontWeight)
    expect(widthDecomposed).toBeCloseTo(widthPrecomposed, 1)
  })

  it('handles CJK text', () => {
    // "中国" = 2 chars × 2.0 width = 4.0
    const width = measureTextWidth('中国', fontSize, fontWeight)
    expect(width).toBeCloseTo(4.0 * fontSize * baseRatio + minPadding, 1)
  })

  it('handles mixed Latin and CJK', () => {
    // The Latin part keeps its own advance; each ideograph adds 2 units.
    const width = measureTextWidth('Hello中国', fontSize, fontWeight)
    expect(width).toBeCloseTo(measureTextWidth('Hello', fontSize, fontWeight) + 4.0 * fontSize * baseRatio, 8)
  })

  it('does not double-count emoji presentation selectors', () => {
    const textHeart = measureTextWidth('❤', fontSize, fontWeight)
    const emojiHeart = measureTextWidth('❤️', fontSize, fontWeight)
    expect(emojiHeart).toBeCloseTo(textHeart, 1)
  })

  // The PNG face and colour emoji fonts draw each of these sequences as one
  // glyph, as wide as a single emoji such as 🎉: a keycap is not its digit, and
  // a family, flag or toned emoji is not the sum of its components.
  it.each([
    ['Step 1️⃣ then', 'Step 🎉 then'],
    ['#️⃣', '🎉'],
    ['Family 👨‍👩‍👧‍👦 trip', 'Family 🎉 trip'],
    ['🇳🇬', '🎉'],
    ['👍🏽', '🎉'],
    ['❤️‍🔥 and 🏴󠁧󠁢󠁳󠁣󠁴󠁿', '🎉 and 🎉'],
  ])('measures the emoji sequence in %s as one emoji advance', (text, single) => {
    for (const weight of [400, 500, 700]) {
      expect(measureTextWidth(text, fontSize, weight)).toBe(measureTextWidth(single, fontSize, weight))
      expect(measureSystemFontSafeTextWidth(text, fontSize, weight)).toBe(measureSystemFontSafeTextWidth(single, fontSize, weight))
    }
    expect(measureMonospaceTextWidth(text, fontSize)).toBe(measureMonospaceTextWidth(single, fontSize))
  })

  // A cluster is one emoji glyph everywhere or nowhere (UTS #51 emoji
  // sequences: a keycap needs U+FE0F, a ZWJ or tag sequence a qualified first
  // emoji, a modifier sequence a modifier base). As one emoji it measures as
  // 🎉 does, takes two terminal cells and the PNG draws its Noto Emoji glyph;
  // otherwise each output measures it as its characters, each alone, and the
  // PNG leaves it as written.
  it.each([
    ['#⃣', false], ['1‍', false], ['©‍', false], ['\u{1f389}\u{1f3fd}', false], ['❤‍\u{1f525}', false],
    ['1️⃣', true], ['#️⃣', true], ['👨‍👩‍👧‍👦', true], ['🇳🇬', true], ['👍🏽', true], ['☝\u{1f3fd}', true], ['🏴󠁧󠁢󠁳󠁣󠁴󠁿', true],
  ] as const)('%s is one emoji: %p, in every output', (cluster, emoji) => {
    const units = (text: string) => measureText({ text, fontSize, fontWeight }).charWidthUnits
    const cells = (text: string) => measureMonospaceTextWidth(text, fontSize) / (fontSize * 0.6)
    const sum = (measure: (text: string) => number) => [...cluster].reduce((total, char) => total + measure(char), 0)
    const svg = `<text>${cluster}</text>`
    expect(isEmojiSequenceCluster(cluster)).toBe(emoji)
    expect(units(cluster)).toBe(emoji ? units('🎉') : sum(units))
    expect(cells(cluster)).toBe(emoji ? 2 : sum(cells))
    expect(visualWidth(cluster)).toBe(emoji ? 2 : sum(visualWidth))
    expect(prepareResvgEmojiSequences(svg) !== svg).toBe(emoji)
  })

  it('distinguishes ambiguous-width symbols from fullwidth and emoji labels', () => {
    const ambiguous = measureTextWidth('Ω·±×', fontSize, fontWeight)
    const fullwidth = measureTextWidth('ＡＢ＋＝', fontSize, fontWeight)
    const emoji = measureTextWidth('😀🚀💡🧪', fontSize, fontWeight)
    expect(ambiguous).toBeLessThan(fullwidth)
    expect(ambiguous).toBeLessThan(emoji)
  })

  it('heavier weights produce wider estimates', () => {
    const regular = measureTextWidth('Test', fontSize, 400)
    const medium = measureTextWidth('Test', fontSize, 500)
    const bold = measureTextWidth('Test', fontSize, 600)

    expect(medium).toBeGreaterThan(regular)
    expect(bold).toBeGreaterThan(medium)
  })

  it('scales with font size', () => {
    const small = measureTextWidth('Test', 11, fontWeight)
    const large = measureTextWidth('Test', 16, fontWeight)

    expect(large).toBeGreaterThan(small)
    expect(large / small).toBeCloseTo(16 / 11, 1)
  })
})

// ============================================================================
// Real-world examples
// ============================================================================

describe('real-world text examples', () => {
  const fontSize = 13
  const fontWeight = 500

  it('handles typical node labels', () => {
    const labels = ['User', 'Database', 'API Gateway', 'Load Balancer']
    for (const label of labels) {
      const width = measureTextWidth(label, fontSize, fontWeight)
      expect(width).toBeGreaterThan(0)
      // Width should be reasonable (not too small or too large)
      expect(width).toBeGreaterThan(label.length * 3)
      expect(width).toBeLessThan(label.length * 15)
    }
  })

  it('handles Japanese labels', () => {
    const width = measureTextWidth('データベース', fontSize, fontWeight)
    // 6 CJK chars × 2.0 × 13 × 0.57 + minPadding
    const baseRatio = 0.57
    const minPadding = fontSize * 0.15
    expect(width).toBeCloseTo(6 * 2.0 * fontSize * baseRatio + minPadding, 1)
  })

  it('handles Hungarian text with accents', () => {
    const width = measureTextWidth('Üdvözöljük', fontSize, fontWeight)
    expect(width).toBeGreaterThan(0)
    // Should be similar to unaccented version (within 5% difference)
    const unaccented = measureTextWidth('Udvozoljuk', fontSize, fontWeight)
    const percentDiff = Math.abs(width - unaccented) / unaccented
    expect(percentDiff).toBeLessThan(0.05)
  })
})


it('gives unused discretionary line-break hints no glyph advance', () => {
  expect(getCharWidth('\u00ad')).toBe(0)
  expect(getCharWidth('\u200b')).toBe(0)
  expect(measureTextWidth('ab\u00adcd', 14, 400)).toBe(measureTextWidth('abcd', 14, 400))
})
