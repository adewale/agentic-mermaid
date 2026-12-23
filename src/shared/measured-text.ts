import type { DisplayTextInput } from './display-text-reading.ts'
import { type PixelTextBlock, type PixelTextOptions, preparePixelText } from './prepared-text.ts'

/** One request's measured text (Basalt plan §4.1). Each distinct block is
 * prepared once and every later stage of the request reads it from here.
 * A block is keyed by every input that determines it: its face (display
 * mode, transform, typography and wrap width), then its text, a string by
 * value and a prepared display plan by identity. The table belongs to one
 * request and is measured under that request's measurement profile. */
export interface MeasuredTextTable {
  readonly blocks: PixelTextBlock[]
  readonly faces: Map<string, Map<DisplayTextInput, number>>
  /** Display plans the request derived from a string, by derivation key, so
   * an equal derivation is one plan and so keys one block. */
  readonly plans: Map<string, DisplayTextInput>
}

export function createMeasuredTextTable(): MeasuredTextTable {
  return { blocks: [], faces: new Map(), plans: new Map() }
}

/** The index in `table.blocks` of `text` measured with `options`. */
export function measureText(table: MeasuredTextTable, text: DisplayTextInput, options: PixelTextOptions): number {
  // The font family is the one free-text field, so it closes the key, marked
  // so that no family name reads as an absent one.
  const face = `${options.display}|${options.transform}|${options.fontSize}|${options.fontWeight}|${options.letterSpacing}|${options.maxWidth}|${options.safeFont}|${options.monospace}|${options.fontFamily === undefined ? '' : `=${options.fontFamily}`}`
  let texts = table.faces.get(face)
  if (texts === undefined) table.faces.set(face, texts = new Map())
  let at = texts.get(text)
  if (at === undefined) { at = table.blocks.push(preparePixelText(text, options)) - 1; texts.set(text, at) }
  return at
}

/** The block of `text` measured with `options`. */
export function measuredText(table: MeasuredTextTable, text: DisplayTextInput, options: PixelTextOptions): PixelTextBlock {
  return table.blocks[measureText(table, text, options)]!
}

/** The plan `derive` makes, made once per `key` in this request. */
export function derivedPlan(table: MeasuredTextTable, key: string, derive: () => DisplayTextInput): DisplayTextInput {
  let plan = table.plans.get(key)
  if (plan === undefined) table.plans.set(key, plan = derive())
  return plan
}
