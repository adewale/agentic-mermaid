import type { TextMark } from './ir.ts'

/** Actual source text-layout arithmetic used by marks.text. No measurement or
 * emitted glyph coverage is inferred from this numeric placement alone. */
export function preparedTextLayout(measured: Readonly<{ width: number; height: number; lineHeight: number; lines: readonly string[] }>, fontSize: number, writtenLineHeight: number, shift: number, dominantBaseline?: TextMark['dominantBaseline']) {
  const lines = measured.lines.length
  const firstDy = (lines === 1 ? 0 : -((lines - 1) / 2) * writtenLineHeight) + fontSize * shift
  const firstLineCentre = dominantBaseline === 'hanging' ? measured.lineHeight / 2
    : dominantBaseline === 'middle' || dominantBaseline === 'central' ? 0
      : -fontSize * 0.35
  const offsetY = firstDy + (lines - 1) * measured.lineHeight / 2 + firstLineCentre
  return { width: measured.width, height: measured.height, lineHeight: measured.lineHeight, offsetY }
}
