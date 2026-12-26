import type { CommonDocumentRecipe } from '../../scene/drawing.ts'
import { scopeCssTemplate } from '../../svg-style-scope.ts'
import { buildStyleBlock, defaultCommonShell, visitSvgOpenTagParts } from '../../theme.ts'

/** The document's root and stylesheet before the palette is resolved: each
 * root attribute as its tag holds it, the stylesheet's rules, and both in the
 * source's own spelling, which the Scene limits charge. */
export interface CommonHeader {
  readonly attributes: Readonly<Record<'xmlns' | 'viewBox' | 'width' | 'height' | 'style', string>>
  readonly css: string
  readonly source: string
  /** Whether the root style and stylesheet are the default shell's. */
  readonly default: boolean
}
/** A default recipe's root style and stylesheet are the default shell's,
 * written once; only its size is the diagram's. */
export function commonHeader({ width, height, colors, transparent, font }: CommonDocumentRecipe): CommonHeader {
  const attributes: Record<string, string> = {}, shell = defaultCommonShell(colors, transparent, font)
  let root = ''
  visitSvgOpenTagParts(width, height, colors, transparent, undefined, part => { root += part }, (name, value) => { attributes[name] = value }, shell?.style)
  const style = shell?.stylesheet ?? buildStyleBlock(font, false, colors.shadow, colors.embedFontImport)
  return { attributes: attributes as CommonHeader['attributes'], css: shell?.css ?? style.slice('<style>'.length, -'</style>'.length), source: `${root}\n${style}`, default: shell !== undefined }
}

/** The default stylesheet as the colour phase writes it, which reads only the
 * default palette and shell, and its scoping template. The first default
 * render makes it; a stylesheet that is not this one is not kept. */
let defaultScoping: Readonly<{ css: string; scoped: (scope: string) => string }> | undefined
/** How a default shell's written stylesheet takes its scope. */
export function defaultShellScoping(css: string): ((scope: string) => string) | undefined {
  if (!defaultScoping) {
    const scoped = scopeCssTemplate(css)
    if (!scoped) return undefined
    defaultScoping = { css, scoped }
  }
  return defaultScoping.css === css ? defaultScoping.scoped : undefined
}
