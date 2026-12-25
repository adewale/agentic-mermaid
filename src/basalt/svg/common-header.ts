import type { CommonDocumentRecipe } from '../../scene/drawing.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { safeCssFontFamily } from '../../shared/css-font.ts'
import { buildStyleBlock, visitSvgOpenTagParts } from '../../theme.ts'

/** Capture the common source-owned recipe, not an SVG/CSS serialization. */
export function captureCommonHeader(input: CommonDocumentRecipe): CommonDocumentRecipe {
  if (Object.keys(input).some(key => !['id', 'width', 'height', 'colors', 'transparent', 'font', 'hasMonoFont'].includes(key))) throw new TypeError('Unsupported common header field')
  const { id, width, height, transparent, font, hasMonoFont } = input
  if (id !== 'prelude' || hasMonoFont !== false || typeof transparent !== 'boolean' || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) throw new TypeError('Unsupported common header recipe')
  if (safeCssFontFamily(font) === undefined) throw new TypeError('Common header requires a safe font')
  const colors = input.colors
  for (const key of ['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border'] as const) if ((key === 'bg' || key === 'fg' || colors[key] !== undefined) && safeCssPaint(colors[key]) === undefined) throw new TypeError('Common header requires safe palette values')
  if (font !== (colors.font ?? 'Inter') || colors.font !== undefined && safeCssFontFamily(colors.font) === undefined) throw new TypeError('Common header font disagrees with palette')
  for (const flag of [colors.shadow, colors.embedFontImport]) if (flag !== undefined && typeof flag !== 'boolean') throw new TypeError('Common header resource flags must be boolean')
  return input
}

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
