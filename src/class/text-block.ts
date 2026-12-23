import { type DisplayTextInput, resolveLabelContent } from '../shared/display-text.ts'
import { type PixelTextBlock, preparePixelText } from '../shared/prepared-text.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import type { PositionedClassNamespace } from './types.ts'

/** The measured block of a class title, relationship caption or namespace
 * header, as the positioned class renderer draws it. */
export function classTextBlock(text: DisplayTextInput, style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group', maxWidth?: number): PixelTextBlock {
  return role === 'node'
    ? preparePixelText(text, { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, maxWidth })
    : role === 'edge'
      ? preparePixelText(text, { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, maxWidth })
      : preparePixelText(text, { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, maxWidth })
}

/** The header text a namespace paints, wrapped to its width when the label
 * would run past the frame (renderer.ts draws this block). */
export function classNamespaceTitleBlock(ns: PositionedClassNamespace, style: ResolvedRenderStyle): PixelTextBlock {
  return ns.labelBlock ?? classTextBlock(resolveLabelContent(ns.label, ns.labelContent), style, 'group', ns.width - 2 * style.groupLabelPaddingX)
}
