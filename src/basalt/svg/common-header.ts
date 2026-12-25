import type { CommonDocumentRecipe } from '../../scene/drawing.ts'
import { buildStyleBlock, visitSvgOpenTagParts } from '../../theme.ts'

/** The document's root and stylesheet before the palette is resolved: each
 * root attribute as its tag holds it, the stylesheet's rules, and both in the
 * source's own spelling, which the Scene limits charge. */
export interface CommonHeader {
  readonly attributes: Readonly<Record<'xmlns' | 'viewBox' | 'width' | 'height' | 'style', string>>
  readonly css: string
  readonly source: string
}
export function commonHeader({ width, height, colors, transparent, font }: CommonDocumentRecipe): CommonHeader {
  const attributes: Record<string, string> = {}
  let root = ''
  visitSvgOpenTagParts(width, height, colors, transparent, undefined, part => { root += part }, (name, value) => { attributes[name] = value })
  const style = buildStyleBlock(font, false, colors.shadow, colors.embedFontImport)
  return { attributes: attributes as CommonHeader['attributes'], css: style.slice('<style>'.length, -'</style>'.length), source: `${root}\n${style}` }
}
