import { preparePixelText, type PixelTextBlock, type PixelTextOptions } from './shared/prepared-text.ts'
import { measuredText, type MeasuredTextTable } from './shared/measured-text.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import type { DisplayTextInput } from './shared/display-text.ts'

export function graphEdgeTextBlock(text: DisplayTextInput, style: Pick<ResolvedRenderStyle, 'edgeLabelFontSize' | 'edgeLabelFontWeight'> & Partial<Pick<ResolvedRenderStyle, 'edgeTextTransform' | 'edgeLetterSpacing'>>): PixelTextBlock {
  return preparePixelText(text, { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing })
}

/** `options.maxWidth` wraps a group title to that width; `options.fontFamily`
 * is a node's authored font (group titles keep the style's group face). */
function graphTextOptions(style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group' | 'note', options: { readonly maxWidth?: number; readonly fontFamily?: string }): PixelTextOptions {
  const { maxWidth, fontFamily } = options
  if (role === 'group') return { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, ...(maxWidth === undefined ? {} : { maxWidth }) }
  if (role === 'edge') return { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing }
  if (role === 'note') return { transform: style.nodeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing }
  return { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, fontFamily }
}

export function graphTextBlock(text: DisplayTextInput, style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group' | 'note', options: { readonly maxWidth?: number; readonly fontFamily?: string } = {}): PixelTextBlock {
  return preparePixelText(text, graphTextOptions(style, role, options))
}

/** graphTextBlock read from the request's measured-text table. */
export function graphText(table: MeasuredTextTable, text: DisplayTextInput, style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group' | 'note', options: { readonly maxWidth?: number; readonly fontFamily?: string } = {}): PixelTextBlock {
  return measuredText(table, text, graphTextOptions(style, role, options))
}
