import { preparedTextInkAllowance } from './bounds.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { hasDefaultPixelTextMeasurement, type PixelTextBlock } from '../shared/prepared-text.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'

/** Actual single-line fitted attributes, not a second Scene or a caller's
 * claim about preparation. Other faces, shaping and fragments need their own
 * emitted-ink contract and return no bounds here. */
export interface EmittedDefaultTextPlacement {
  readonly block: PixelTextBlock
  readonly x: string
  readonly y: string
  readonly dy: string
  readonly textLength: string
  readonly anchor: string
  readonly fontFamily: string
  readonly fontSize: string
  readonly fontWeight: string
  readonly letterSpacing?: string
}
export function emittedDefaultTextBands(input: EmittedDefaultTextPlacement): Readonly<{ allocation: Rectangle; occupied: Rectangle }> | undefined {
  const { block } = input
  if (!hasDefaultPixelTextMeasurement(block) || block.lineBlocks.length !== 1 || block.monospace || block.letterSpacing !== 0) return undefined
  const line = block.lineBlocks[0]!, text = line.runs.map(run => run.text).join('')
  if (line.fragments || !text.trim() || /[^\x20-\x7e]/u.test(text) || line.runs.some(run => run.bold || run.italic || run.underline || run.strikethrough)) return undefined
  if (input.fontFamily.trim().replace(/^(["'])(.*)\1$/, '$2').toLowerCase() !== 'inter' || !['start', 'middle', 'end'].includes(input.anchor)) return undefined
  const x = Number(input.x), y = Number(input.y), dy = Number(input.dy), advance = Number(input.textLength), fontSize = Number(input.fontSize), fontWeight = Number(input.fontWeight)
  if (![x, y, dy, advance, fontSize, fontWeight].every(Number.isFinite) || !(advance > 0 && fontSize > 0) || Number(input.letterSpacing ?? '0') !== 0) return undefined
  if (fontSize !== Number(formatSvgNumber(block.fontSize)) || fontWeight !== Number(formatSvgNumber(block.fontWeight))) return undefined
  const retainedAdvance = line.glyphWidth ?? line.width
  if (!(retainedAdvance > 0)) return undefined
  // The old occupied band includes the preparer's reserve around fitted ink.
  // Scale that band with the actual textLength rather than reusing an advance
  // that the emitter rounded or a placement the SVG did not write.
  const width = block.width * (advance / retainedAdvance), height = block.height * (fontSize / block.fontSize)
  const ink = preparedTextInkAllowance(block, fontSize, true, input.fontFamily, advance, fontSize, fontWeight)
  return emittedTextBand(width, height, x, y + dy, fontSize, input.anchor, ink)
}

/** Existing fitted-band arithmetic. The genuine preparation retains
 * allocation reserves. */
function emittedTextBand(width: number, height: number, x: number, baseline: number, fontSize: number, anchor: string, ink: Readonly<{ left: number; right: number; below: number }>): Readonly<{ allocation: Rectangle; occupied: Rectangle }> | undefined {
  const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x
  const centre = baseline - fontSize * 0.35
  const allocation = rectangleFromEdges(left, centre - height / 2, left + width, centre + height / 2)
  const bounds = rectangleFromEdges(left - ink.left, centre - height / 2, left + width + ink.right, centre + height / 2 + ink.below)
  return [bounds.x, bounds.y, bounds.width, bounds.height, bounds.right, bounds.bottom].every(Number.isFinite) ? { allocation, occupied: bounds } : undefined
}
