import type { CommonDocumentRecipe } from '../../scene/drawing.ts'
import { canonicalizeSceneNodeSerialization } from '../../scene/serialization.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { safeCssFontFamily } from '../../shared/css-font.ts'
import { buildShadowDefs, buildStyleBlock, svgOpenTag, type DiagramColors } from '../../theme.ts'

const headers = new WeakSet<object>()

/** Capture the common source-owned recipe, not an SVG/CSS serialization. */
export function captureCommonHeader(input: CommonDocumentRecipe): CommonDocumentRecipe {
  if (Object.keys(input).some(key => !['id', 'width', 'height', 'colors', 'transparent', 'font', 'hasMonoFont'].includes(key))) throw new TypeError('Unsupported common header field')
  const { id, width, height, transparent, font, hasMonoFont } = input
  if (id !== 'prelude' || hasMonoFont !== false || typeof transparent !== 'boolean' || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) throw new TypeError('Unsupported common header recipe')
  if (safeCssFontFamily(font) === undefined) throw new TypeError('Common header requires a safe font')
  const colors: DiagramColors = { bg: input.colors.bg, fg: input.colors.fg }
  for (const key of ['line', 'accent', 'muted', 'surface', 'border', 'font', 'shadow', 'embedFontImport'] as const) {
    const value = input.colors[key]
    if (value !== undefined) Object.defineProperty(colors, key, { value, enumerable: true })
  }
  for (const key of ['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border'] as const) if ((key === 'bg' || key === 'fg' || colors[key] !== undefined) && safeCssPaint(colors[key]) === undefined) throw new TypeError('Common header requires safe palette values')
  if (font !== (colors.font ?? 'Inter') || colors.font !== undefined && safeCssFontFamily(colors.font) === undefined) throw new TypeError('Common header font disagrees with palette')
  for (const flag of [colors.shadow, colors.embedFontImport]) if (flag !== undefined && typeof flag !== 'boolean') throw new TypeError('Common header resource flags must be boolean')
  const captured = Object.freeze({ id, width, height, colors: Object.freeze(colors), transparent, font, hasMonoFont })
  headers.add(captured)
  return captured
}

/** Compile only this closed recipe through existing legitimate theme/font
 * constructors. Canonicalization sees the root tag alone, never the document.
 * No externally supplied SVG, CSS or root override is admitted by this API.
 */
export function writeCommonHeader(recipe: CommonDocumentRecipe): string {
  if (!headers.has(recipe)) throw new TypeError('Common header must be constructor-owned')
  const root = canonicalizeSceneNodeSerialization(svgOpenTag(recipe.width, recipe.height, recipe.colors, recipe.transparent))
  const style = buildStyleBlock(recipe.font, false, recipe.colors.shadow, recipe.colors.embedFontImport)
  const shadow = buildShadowDefs(recipe.colors)
  return `${root}\n${style}${shadow ? `\n<defs>${shadow}</defs>` : ''}`
}
