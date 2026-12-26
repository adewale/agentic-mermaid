import { decodeXML } from 'entities'
import { escapeAttr, escapeDisplayText } from '../../multiline-utils.ts'
import { createSvgStyleScopeHash, scopeCss, SVG_STYLE_SCOPE_PREFIX } from '../../svg-style-scope.ts'
import { attribute } from './written-attributes.ts'

export interface SvgDocumentChunk {
  readonly kind: 'plain' | 'text'
  readonly value: string
}
export interface SvgDocumentHeader {
  readonly xmlns: string
  readonly width: string
  readonly height: string
  readonly viewBox: string
  /** The root style and the stylesheet, as XML. */
  readonly style: string
  readonly css: string
  /** The existing source policy inserts an expanded viewBox after style. */
  readonly viewport?: Readonly<{ expanded: boolean }>
  /** scopeCss of `css` for a scope, when the caller holds it as a template.
   * Such a stylesheet holds no shadow reference to namespace. */
  readonly scoped?: (scope: string) => string
}
interface SvgDocumentOptions {
  readonly idPrefix: string
  readonly compact: boolean
  readonly title?: string
  readonly description?: string
}

export function svgShadowId(prefix: string): string {
  return 'bm-shadow'.startsWith(prefix) ? 'bm-shadow' : prefix + 'bm-shadow'
}

/** Original closed common stylesheet namespace rewrite, shared with passive
 * phase accounting before late numeric formatting and style scoping. */
export function namespaceCommonShadowCss(css: string, prefix: string): string {
  const shadowId = svgShadowId(prefix)
  return shadowId !== 'bm-shadow' && css.includes('url(#bm-shadow)') ? escapeAttr(decodeXML(css.replace(/\r\n?/g, '\n')).replaceAll('url(#bm-shadow)', `url(#${shadowId})`)) : css
}

/** Fixed final shell over the actual typed body chunks. Resource CSS spelling,
 * accessibility, style hashing and protected compaction share one programme. */
export function writeSvgDocument(header: SvgDocumentHeader, source: readonly SvgDocumentChunk[], options: SvgDocumentOptions, precompact?: (characters: number, root: string, accessibility: string, style: string, accessibilityAttributes: string) => ((part: string) => void) | undefined) {
  const prefix = options.idPrefix, body = source
  let css = header.css
  // A rewritten resource URL causes the original namespace writer to escape
  // the entire CSS character range before style hashing and scoping.
  css = namespaceCommonShadowCss(css, prefix)
  const style = attribute('style', { xml: header.style }), viewBox = attribute('viewBox', header.viewBox)
  let attrs = attribute('xmlns', header.xmlns) + attribute('width', header.width) + attribute('height', header.height) + (header.viewport?.expanded ? style + viewBox : viewBox + style)
  const baseAttributesLength = attrs.length
  const text = (value: string): string => escapeDisplayText(value)
  const title = options.title ? `<title${attribute('id', `${prefix}svg-title`)}>${text(options.title)}</title>` : ''
  const description = options.description ? `<desc${attribute('id', `${prefix}svg-desc`)}>${text(options.description)}</desc>` : '', accessibility = title + description
  if (accessibility) attrs += attribute('role', 'img') + (title && attribute('aria-labelledby', `${prefix}svg-title`)) + (description && attribute('aria-describedby', `${prefix}svg-desc`))
  const hash = createSvgStyleScopeHash()
  // The unscoped head, in its pieces: the hash reads characters in order.
  hash.append('<svg'); hash.append(attrs); hash.append('>'); hash.append(accessibility); hash.append('\n<style>'); hash.append(css); hash.append('</style>')
  let bodyCharacters = 0
  for (const chunk of body) { const value = chunk.value; hash.append(value); if (precompact) bodyCharacters += value.length }
  const scope = SVG_STYLE_SCOPE_PREFIX + hash.finish(), root = `<svg${attrs}${attribute('class', scope)}>`
  const scopedCss = header.scoped ? header.scoped(scope) : scopeCss(css, scope), stylesheet = `<style>${scopedCss}</style>`
  const append = precompact?.(root.length + accessibility.length + 1 + stylesheet.length + bodyCharacters, root, accessibility, stylesheet, attrs.slice(baseAttributesLength))
  append?.(root); append?.(accessibility); append?.('\n'); append?.(stylesheet)
  let svg: string
  if (!options.compact) svg = root + accessibility + '\n' + stylesheet + body.map(chunk => { const value = chunk.value; append?.(value); return value }).join('')
  else {
    const chunks: string[] = [], structural = (value: string): string => value.replace(/>\s*\r?\n\s*</g, '><')
    let pending = root
    const protect = (value: string): void => { chunks.push(structural(pending), value); pending = '' }
    if (title) protect(title)
    if (description) protect(description)
    pending += '\n'; protect(stylesheet)
    for (const chunk of body) { const text = chunk.kind === 'text', value = chunk.value; append?.(value); if (text) protect(value); else pending += value }
    chunks.push(structural(pending))
    svg = chunks.join('')
  }
  return { svg }
}
