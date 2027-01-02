import type { CommonDocumentRecipe } from '../../scene/drawing.ts'
import { scopeCssTemplate } from '../../svg-style-scope.ts'
import { buildStyleBlock, createCommonColorPhaseResolver, defaultCommonShell, visitSvgOpenTagParts } from '../../theme.ts'

/** The document's root and stylesheet before the palette is resolved: each
 * root attribute as its tag holds it, the stylesheet's rules, and both in the
 * source's own spelling, which the Scene limits charge. */
export interface CommonHeader {
  readonly attributes: Readonly<Record<'xmlns' | 'viewBox' | 'width' | 'height' | 'style', string>>
  readonly css: string
  readonly source: string
  /** The default shell's stylesheet as the colour phase writes it, and its
   * scope template (scopeCss of it for any scope). */
  readonly phased?: Readonly<{ css: string; scoped?: (scope: string) => string }>
}
/** Written once, with the first default header: the default shell, its
 * palette and its contexts are constants. */
let defaultPhased: CommonHeader['phased']

/** A default recipe's root style and stylesheet are the default shell's,
 * written once; only its size is the diagram's. */
export function commonHeader({ width, height, colors, transparent, font }: CommonDocumentRecipe): CommonHeader {
  const attributes: Record<string, string> = {}, shell = defaultCommonShell(colors, transparent, font)
  let root = ''
  visitSvgOpenTagParts(width, height, colors, transparent, undefined, part => { root += part }, (name, value) => { attributes[name] = value }, shell?.style)
  const style = shell?.stylesheet ?? buildStyleBlock(font, false, colors.shadow, colors.embedFontImport), css = shell?.css ?? style.slice('<style>'.length, -'</style>'.length)
  if (shell && !defaultPhased) {
    const phased = createCommonColorPhaseResolver(colors, [shell.style, css])(css)
    defaultPhased = { css: phased, scoped: scopeCssTemplate(phased) }
  }
  return { attributes: attributes as CommonHeader['attributes'], css, source: `${root}\n${style}`, phased: shell && defaultPhased }
}
