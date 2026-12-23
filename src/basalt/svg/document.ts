import { decodeXML } from 'entities'
import { escapeAttr, escapeDisplayText, type XmlScalarObserver } from '../../multiline-utils.ts'
import { createSvgStyleScopeHash, scopeCss, SVG_STYLE_SCOPE_PREFIX } from '../../svg-style-scope.ts'
import { hasOnlyXmlCharacters } from '../../output-security.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'

export interface SvgDocumentChunk {
  readonly kind: 'plain' | 'text'
  readonly value: string
}
export interface SvgDocumentHeader {
  readonly xmlns: string
  readonly width: string
  readonly height: string
  readonly viewBox: string
  readonly style: string
  readonly css: string
  /** The existing source policy inserts an expanded viewBox after style. */
  readonly viewport?: Readonly<{ expanded: boolean }>
}
interface SvgDocumentOptions {
  readonly idPrefix: string
  readonly compact: boolean
  readonly title?: string
  readonly description?: string
  readonly observe?: XmlScalarObserver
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

/** Authored identities and data attributes keep their text verbatim, but XML
 * cannot carry C0 controls, U+FFFE/U+FFFF or lone surrogates. As the public
 * writer does for its raw SVG, write each as the inert character display text
 * draws. Every replacement is one UTF-16 unit for one, so the repaired body is
 * cut back at the same chunk boundaries, and a surrogate pair split across two
 * chunks stays a pair. */
function xmlCarriableChunks(body: readonly SvgDocumentChunk[]): readonly SvgDocumentChunk[] {
  if (body.every(chunk => hasOnlyXmlCharacters(chunk.value))) return body
  const repaired = xmlCarriableText(body.map(chunk => chunk.value).join(''))
  let at = 0
  return body.map(chunk => ({ kind: chunk.kind, value: repaired.slice(at, at += chunk.value.length) }))
}

/** Fixed final shell over the actual typed body chunks. Resource CSS spelling,
 * accessibility, style hashing and protected compaction share one programme. */
export function writeSvgDocument(header: SvgDocumentHeader, source: readonly SvgDocumentChunk[], options: SvgDocumentOptions, precompact?: (characters: number, root: string, accessibility: string, style: string, accessibilityAttributes: string) => ((part: string) => void) | undefined) {
  const prefix = options.idPrefix, shadowId = svgShadowId(prefix), body = xmlCarriableChunks(source)
  let css = header.css
  // A rewritten resource URL causes the original namespace writer to escape
  // the entire CSS character range before style hashing and scoping.
  css = namespaceCommonShadowCss(css, prefix)
  options.observe?.(header.style); options.observe?.(css)
  let attrs = ` xmlns="${header.xmlns}" width="${header.width}" height="${header.height}"`
  attrs += header.viewport?.expanded ? ` style="${header.style}" viewBox="${header.viewBox}"` : ` viewBox="${header.viewBox}" style="${header.style}"`
  const baseAttributesLength = attrs.length
  const text = (value: string): string => escapeDisplayText(value, options.observe)
  let accessibility = ''
  if (options.title) { attrs += ` role="img" aria-labelledby="${prefix}svg-title"`; accessibility += `<title id="${prefix}svg-title">${text(options.title)}</title>` }
  if (options.description) { if (!options.title) attrs += ' role="img"'; attrs += ` aria-describedby="${prefix}svg-desc"`; accessibility += `<desc id="${prefix}svg-desc">${text(options.description)}</desc>` }
  const hash = createSvgStyleScopeHash()
  hash.append(`<svg${attrs}>${accessibility}\n<style>${css}</style>`)
  let bodyCharacters = 0
  for (const chunk of body) { const value = chunk.value; hash.append(value); if (precompact) bodyCharacters += value.length }
  const scope = SVG_STYLE_SCOPE_PREFIX + hash.finish(), root = `<svg${attrs} class="${scope}">`
  const scopedCss = scopeCss(css, scope), style = `<style>${scopedCss}</style>`
  const append = precompact?.(root.length + accessibility.length + 1 + style.length + bodyCharacters, root, accessibility, style, attrs.slice(baseAttributesLength))
  append?.(root); append?.(accessibility); append?.('\n'); append?.(style)
  let svg: string
  if (!options.compact) svg = root + accessibility + '\n' + style + body.map(chunk => { const value = chunk.value; append?.(value); return value }).join('')
  else {
    const chunks: string[] = [], structural = (value: string): string => value.replace(/>\s*\r?\n\s*</g, '><')
    let pending = root
    const protect = (value: string): void => { chunks.push(structural(pending), value); pending = '' }
    if (options.title) protect(`<title id="${prefix}svg-title">${text(options.title)}</title>`)
    if (options.description) protect(`<desc id="${prefix}svg-desc">${text(options.description)}</desc>`)
    pending += '\n'; protect(style)
    for (const chunk of body) { const text = chunk.kind === 'text', value = chunk.value; append?.(value); if (text) protect(value); else pending += value }
    chunks.push(structural(pending))
    svg = chunks.join('')
  }
  return { svg, css, shadowId, scopedCss, repaired: body !== source, root: { width: header.width, height: header.height, viewBox: header.viewBox, style: header.style, className: scope } }
}
