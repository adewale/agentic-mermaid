import { preparedTextInkAllowance, unionSceneBounds, unmeasuredUnfittedText } from './bounds.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { hasDefaultPixelTextMeasurement, type PixelTextBlock, type PixelTextFragment } from '../shared/prepared-text.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import type { PreparedTextEmission } from '../multiline-utils.ts'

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


/** Existing fitted-band arithmetic, also used for each actual written line or
 * positioned fragment. The genuine preparation retains allocation reserves. */
function emittedTextBand(width: number, height: number, x: number, baseline: number, fontSize: number, anchor: string, ink: Readonly<{ left: number; right: number; below: number }>): Readonly<{ allocation: Rectangle; occupied: Rectangle }> | undefined {
  const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x
  const centre = baseline - fontSize * 0.35
  const allocation = rectangleFromEdges(left, centre - height / 2, left + width, centre + height / 2)
  const bounds = rectangleFromEdges(left - ink.left, centre - height / 2, left + width + ink.right, centre + height / 2 + ink.below)
  return [bounds.x, bounds.y, bounds.width, bounds.height, bounds.right, bounds.bottom].every(Number.isFinite) ? { allocation, occupied: bounds } : undefined
}

export interface WrittenPreparedTextPlacement {
  readonly block: PixelTextBlock
  readonly x: number
  readonly y: number
  readonly fontSize: number
  readonly fontWeight: number
  readonly fontFamily: string
  readonly letterSpacing: number
  readonly emissions: readonly PreparedTextEmission[]
}
/** Same fitted-line arithmetic for a direct scalar cursor and for a line
 * inside the general cursor. The advance is what the SVG actually spells. */
export function writtenFittedBand(block: PixelTextBlock, line: PixelTextBlock['lineBlocks'][number], text: string,
  x: number, baseline: number, advance: number, anchor: string, fontFamily: string, fontSize: number, fontWeight: number): Rectangle | undefined {
  const retained = line.glyphWidth ?? line.width
  const ink = preparedTextInkAllowance(block, fontSize, true, fontFamily, advance, fontSize, fontWeight, { line, text, fontFamily })
  return emittedTextBand(line.width * (retained > 0 ? advance / retained : 1), block.lineHeight * (fontSize / block.fontSize), x, baseline, fontSize, anchor, ink)?.occupied
}

/** Read the actual text cursor, fitted advances and fragment positions. No
 * text is measured again or projected into a replacement prepared block.
 * Viewer shaping keeps only the existing allocation-envelope policy.
 * `unmeasured` names the first line written without a fitted advance whose
 * ink that policy was not measured on (unmeasuredUnfittedText), with the
 * reason for the whole line, as the Scene certificate states it: its band is
 * only an estimate. */
export function writtenPreparedTextBounds(input: WrittenPreparedTextPlacement): Readonly<{ occupied: Rectangle; unmeasured?: Readonly<{ text: string; reason: string }> }> | undefined {
  const { block, fontSize, fontWeight, fontFamily } = input
  let cursor = input.y, occupied: Rectangle | undefined, unmeasured: Readonly<{ text: string; reason: string }> | undefined
  let pending: { event: PreparedTextEmission; line: number; baseline: number; children: number; fragments: number } | undefined
  const band = (event: PreparedTextEmission, lineIndex: number, baseline: number, fragment?: PixelTextFragment): boolean => {
    const line = block.lineBlocks[lineIndex]
    if (!line) return false
    const advance = event.textLength === undefined ? undefined : Number(event.textLength)
    if (advance !== undefined && !fragment && input.letterSpacing === 0) {
      const bounds = writtenFittedBand(block, line, event.text, event.kind === 'root' ? input.x : Number(event.x), baseline, advance, event.anchor, fontFamily, fontSize, fontWeight)
      if (!bounds) return false
      occupied = unionSceneBounds(occupied, bounds)
      return true
    }
    const retained = fragment ? fragment.glyphWidth ?? fragment.width : line.glyphWidth ?? line.width
    const reserve = fragment ? fragment.width : line.width
    const scale = advance === undefined ? fontSize / block.fontSize : retained > 0 ? advance / retained : 1
    const fitted = advance !== undefined && (fragment !== undefined || input.letterSpacing === 0)
    const ink = preparedTextInkAllowance(block, fontSize, fitted, fontFamily, advance, fontSize, fontWeight, { line, ...(fragment ? { fragment } : {}), text: event.text, fontFamily })
    const next = emittedTextBand(reserve * scale, block.lineHeight * (fontSize / block.fontSize), event.kind === 'root' ? input.x : Number(event.x), baseline, fontSize, event.anchor, ink)
    if (!next) return false
    occupied = unionSceneBounds(occupied, next.occupied)
    if (!unmeasured && !fitted && event.text.trim() && unmeasuredUnfittedText(event.text, fontFamily)) {
      const text = line.runs.map(run => run.text).join('')
      unmeasured = { text, reason: unmeasuredUnfittedText(text, fontFamily)! }
    }
    return true
  }
  const flush = (): boolean => {
    if (!pending) return true
    const line = block.lineBlocks[pending.line]
    if (!line || (line.fragments?.length ?? 0) !== pending.fragments) return false
    return pending.children > 0 || band(pending.event, pending.line, pending.baseline)
  }
  for (const event of input.emissions) {
    if (event.kind === 'root') {
      cursor = input.y + Number(event.dy ?? 0)
      if (block.lineBlocks.length === 1) pending = { event, line: 0, baseline: cursor, children: 0, fragments: 0 }
    } else if (event.kind === 'line') {
      if (!flush()) return undefined
      cursor = event.y === undefined ? cursor + Number(event.dy ?? 0) : Number(event.y)
      pending = { event, line: event.line!, baseline: cursor, children: 0, fragments: 0 }
    } else {
      if (!pending || event.line !== pending.line) return undefined
      const line = block.lineBlocks[pending.line], fragment = event.kind === 'fragment' ? line?.fragments?.[event.fragment!] : undefined
      if (!line || event.kind === 'fragment' && !fragment) return undefined
      if (event.y !== undefined) cursor = Number(event.y)
      if (!band(event, pending.line, cursor, fragment)) return undefined
      pending.children++
      if (fragment) pending.fragments++
    }
  }
  if (!flush() || !occupied) return undefined
  return { occupied, ...(unmeasured ? { unmeasured } : {}) }
}
