import { renderDisplayRuns } from '../../multiline-utils.ts'
import { paintedBox, paintedStrokeExtent, preparedTextInkAllowance, unionSceneBounds } from '../../scene/bounds.ts'
import { emittedTextBand } from '../../scene/emitted-text-bounds.ts'
import { textPaints } from '../../scene/inspection.ts'
import { HAS_FORMAT_TAGS } from '../../shared/inline-format.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import type { LeafPaint } from './written-attributes.ts'

/** The complete continuous-fit grammar. One positioned line, or a stack of
 * tspans at relative baselines. Bands use the cursor and advances from the
 * same writes. There is no second cursor walk and no emission event list.
 * Viewer shaping, tracking and explicit fragments require the general writer. */
export function writeContinuousText(block: PixelTextBlock, cx: number, cy: number, shift: number, anchor: string,
  attributes: string, family: string, fontSize: number, fontWeight: number, paint: LeafPaint) {
  const lines = block.lineBlocks
  if (block.letterSpacing !== 0 || !lines.length || lines.length !== block.lines.length) return undefined
  let preserve = false, visible = false
  const single = lines.length === 1
  for (const line of lines) {
    if (line.fragments) return undefined
    const label = line.runs.length === 1 ? line.runs[0]!.text : line.runs.map(run => run.text).join('')
    if (/[^\x20-\x7e]/.test(label)) return undefined
    if (/^ | $| {2}/.test(label)) preserve = true
    if (!single && label.trim()) visible = true
  }
  if (block.prepared.display === 'literal' && HAS_FORMAT_TAGS.test(block.text) && !/(?:^|\s)data-literal-text=/.test(attributes)) attributes += ' data-literal-text="true"'
  if (preserve && !/(?:^|\s)xml:space=/.test(attributes)) attributes += ' xml:space="preserve"'
  const sx = formatSvgNumber(cx), sy = formatSvgNumber(cy)
  let svg = '<text x="' + sx + '" y="' + sy + '"' + attributes + ' data-prepared-text="true"' + (single ? '' : '>')
  const hidden = !textPaints(single ? !!block.text.trim() : visible, paint)
  const height = block.lineHeight * (fontSize / block.fontSize)
  const first = single ? block.fontSize * shift : -((lines.length - 1) / 2) * block.lineHeight + block.fontSize * shift
  let cursor = Number(sy), bounds: Rectangle | undefined, gap = false
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!, width = line.glyphWidth ?? line.width
    const dy = formatSvgNumber(index === 0 ? first : block.lineHeight), length = formatSvgNumber(width)
    if (!single) svg += '<tspan x="' + sx + '"'
    svg += ' dy="' + dy + '" textLength="' + length + '" lengthAdjust="spacingAndGlyphs" data-font-metrics="deterministic-fit">' + renderDisplayRuns(line.runs, block.fontWeight)
    if (!single) svg += '</tspan>'
    if (hidden || gap) continue
    cursor += Number(dy)
    const advance = Number(length), scale = width > 0 ? advance / width : 1
    const text = single ? block.text : line.runs.length === 1 ? line.runs[0]!.text : line.runs.map(run => run.text).join('')
    const ink = preparedTextInkAllowance(block, fontSize, true, family, advance, fontSize, fontWeight, { line, text, fontFamily: family })
    const band = emittedTextBand(line.width * scale, height, Number(sx), cursor, fontSize, anchor, ink)
    if (!band) gap = true
    else bounds = unionSceneBounds(bounds, band.occupied)
  }
  const extent = bounds && !gap ? paintedStrokeExtent(paint, false) : undefined
  return { svg: svg + '</text>', hidden, gap, bounds: bounds && extent !== undefined ? paintedBox(bounds, extent, false, undefined) : undefined }
}
