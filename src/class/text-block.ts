import { type DisplayTextInput, prepareDisplayText } from '../shared/display-text.ts'
import { derivedPlan, measuredText, type MeasuredTextTable } from '../shared/measured-text.ts'
import { type PixelTextBlock, type PixelTextOptions, preparePixelText } from '../shared/prepared-text.ts'
import type { ResolvedRenderStyle } from '../styles.ts'

function classTextOptions(style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group', maxWidth: number | undefined): PixelTextOptions {
  return role === 'node'
    ? { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, maxWidth }
    : role === 'edge'
      ? { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, maxWidth }
      : { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, maxWidth }
}

/** The measured block of a class title, relationship caption or namespace
 * header. Layout sizing, owned-surface repair and drawing all read this one
 * rule. */
export function classTextBlock(text: DisplayTextInput, style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group', maxWidth?: number): PixelTextBlock {
  return preparePixelText(text, classTextOptions(style, role, maxWidth))
}

/** classTextBlock read from the request's measured-text table. */
export function classText(table: MeasuredTextTable, text: DisplayTextInput, style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group', maxWidth?: number): PixelTextBlock {
  return measuredText(table, text, classTextOptions(style, role, maxWidth))
}

/** Literal display of `text`, italic for an abstract member or a stereotype.
 * An upright line stays a string, which measures the same as its literal
 * plan; an italic one is a plan made once per request. */
export function classLiteral(table: MeasuredTextTable, text: string, italic = false): DisplayTextInput {
  return italic ? derivedPlan(table, `italic-literal:${text}`, () => italicLiteral(text)) : text
}

/** classLiteral outside a request's table. */
export function classLiteralPlan(text: string, italic = false): DisplayTextInput {
  return italic ? italicLiteral(text) : text
}

function italicLiteral(text: string): DisplayTextInput {
  const prepared = prepareDisplayText(text, 'literal')
  return { ...prepared, lines: prepared.lines.map(line => line.map(run => ({ ...run, italic: true }))) }
}
