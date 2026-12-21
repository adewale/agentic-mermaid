import { decodeXML } from 'entities'
import { escapeAttr, escapeDisplayAttr } from '../../multiline-utils.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import { canonicalizeSceneNodeSerialization, indentLines } from '../../scene/serialization.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { scopeCss, createSvgStyleScopeHash, SVG_STYLE_SCOPE_PREFIX } from '../../svg-style-scope.ts'
import { buildStyleBlock, createCommonPaletteCssResolver, svgOpenTag, svgRootStyle } from '../../theme.ts'
import { isRecordedGraphDocument, writeGraphConnectors, type RecordedGraphDocument, type GraphWrapper, type WrittenGraphConnectors } from './graph-connectors.ts'
import type { LeafPaint } from './leaves.ts'

export interface GraphDocumentOptions { readonly pageBackdrop?: boolean }
export interface GraphFinalOptions extends GraphDocumentOptions { readonly idPrefix?: string; readonly compact?: boolean; readonly title?: string; readonly description?: string }
type Chunk = Readonly<{ kind: 'plain' | 'text'; value: string }>
export interface WrittenGraphDocument {
  readonly svg: string
  readonly components: WrittenGraphConnectors
  readonly source: WrittenGraphConnectors['source']
  /** Actual constructed scalar/template bytes; not a painted bounds proof. */
  readonly surfaces: readonly Readonly<{ kind: 'line' | 'top-band'; declaredOwner: number; emittedGeometry: string; paint: LeafPaint }>[]
  readonly viewport: Readonly<{ status: 'unverified'; relation: 'fixed-unrepaired'; x: 0; y: 0; width: number; height: number }>
  readonly limitations: readonly string[]
}
const outputs = new WeakSet<object>()
export function isConstructedGraphSvg(value: unknown): value is WrittenGraphDocument { return value !== null && typeof value === 'object' && outputs.has(value) }
function wrapperOpen(wrapper: GraphWrapper): string {
  if (wrapper.kind === 'edge-label') return `<g class="edge-label" data-from="${escapeAttr(wrapper.from!)}" data-to="${escapeAttr(wrapper.to!)}" data-label="${escapeDisplayAttr(wrapper.label!)}">`
  if (wrapper.kind === 'subgraph' || wrapper.kind === 'concurrency-region') return `<g class="${wrapper.kind}" data-id="${escapeAttr(wrapper.publicId!)}"${wrapper.kind === 'subgraph' ? ` data-region="subgraph" data-label="${escapeDisplayAttr(wrapper.label!)}"` : ''}${wrapper.parentId ? ` data-parent-id="${escapeAttr(wrapper.parentId)}"` : ''} data-role="group">`
  return `<g class="${wrapper.className}" data-id="${escapeAttr(wrapper.publicId!)}" data-label="${escapeDisplayAttr(wrapper.label!)}" data-shape="${escapeAttr(wrapper.shape!)}"${wrapper.semanticShape ? ` data-semantic-shape="${escapeAttr(wrapper.semanticShape)}"` : ''}${wrapper.href ? ` data-href="${escapeAttr(wrapper.href)}" role="link" tabindex="0"` : ''}${wrapper.floatingNoteId !== undefined ? ` data-floating-note-id="${escapeAttr(wrapper.floatingNoteId)}"` : ''} data-role="${wrapper.kind}">`
}
function body(recorded: RecordedGraphDocument, final: boolean, prefix: string, backdrop: boolean) {
  if (!isRecordedGraphDocument(recorded)) throw new TypeError('Graph document writer requires its recorded drawing')
  const components = writeGraphConnectors(recorded, { idPrefix: prefix, boundary: final ? 'final' : 'backend' })
  const palette = createCommonPaletteCssResolver(recorded.colors), chunks: Chunk[] = []
  const surfaces: Array<WrittenGraphDocument['surfaces'][number]> = []
  const plain = (value: string): void => { chunks.push({ kind: 'plain', value }) }
  const attribute = (name: string, value: string | number): string => {
    if (final && (name === 'fill' || name === 'stroke')) { value = palette.attribute(String(value)) ?? value; if (safeCssPaint(String(value)) === undefined) throw new TypeError('Unsafe resolved graph paint') }
    return ` ${name}="${escapeAttr(typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value))}"`
  }
  if (backdrop && !recorded.header.transparent) plain(`\n<rect width="${formatSvgNumber(recorded.header.width)}" height="${formatSvgNumber(recorded.header.height)}" fill="${final ? escapeAttr(palette.attribute('var(--bg)') ?? 'var(--bg)') : 'var(--bg)'}" data-backdrop="page" />`)
  for (const event of recorded.events) {
    plain('\n' + ' '.repeat(event.indent))
    if (event.kind === 'open') { plain(wrapperOpen(event.wrapper)); continue }
    if (event.kind === 'close') { plain('</g>'); continue }
    if (event.kind === 'defs') { plain(indentLines(components.definitions, event.indent).slice(event.indent)); continue }
    if (event.kind === 'connector') { plain(indentLines(components.connectors[event.index]!, event.indent).slice(event.indent)); continue }
    if (event.kind === 'leaf') {
      chunks.push({ kind: recorded.labelList.operations[event.index]!.kind === 'prepared-text' ? 'text' : 'plain', value: indentLines(components.labelLeaves!.leaves[event.index]!, event.indent).slice(event.indent) })
      continue
    }
    const op = recorded.surfaces[event.index]!, view = recorded.geometry
    let geometry: string, tag: string
    if (op.kind === 'line') {
      tag = 'line'
      geometry = attribute('x1', view.points.x[op.start]!) + attribute('y1', view.points.y[op.start]!) + attribute('x2', view.points.x[op.end]!) + attribute('y2', view.points.y[op.end]!)
    } else {
      tag = 'path'
      const x = view.boxes.x[op.box]!, y = view.boxes.y[op.box]!, width = view.boxes.width[op.box]!, height = view.boxes.height[op.box]!, r = Math.max(0, Math.min(op.radius, width / 2, height))
      const n = formatSvgNumber
      const d = r === 0 ? `M${n(x)},${n(y)} H${n(x + width)} V${n(y + height)} H${n(x)} Z`
        : `M${n(x + r)},${n(y)} H${n(x + width - r)} A${n(r)},${n(r)} 0 0 1 ${n(x + width)},${n(y + r)} V${n(y + height)} H${n(x)} V${n(y + r)} A${n(r)},${n(r)} 0 0 1 ${n(x + r)},${n(y)} Z`
      geometry = attribute('d', d)
    }
    let attrs = op.className ? attribute('class', op.className) : ''
    attrs += geometry
    const writtenPaint: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    for (const [key, name] of [['fill', 'fill'], ['stroke', 'stroke'], ['strokeWidth', 'stroke-width'], ['strokeDasharray', 'stroke-dasharray']] as const) {
      const value = op.paint[key]
      if (value !== undefined) { attrs += attribute(name, value); writtenPaint[key] = formatSvgNumericAttribute(name, final && (key === 'fill' || key === 'stroke') ? palette.attribute(value) ?? value : value) }
    }
    const identity = recorded.identities[op.identity]!
    if (hasDomSvgIdentityRole(identity.role)) attrs += attribute('data-id', identity.id) + attribute('data-role', identity.role)
    plain(`<${tag}${attrs} />`)
    surfaces.push(Object.freeze({ kind: op.kind, declaredOwner: op.owner, emittedGeometry: geometry, paint: Object.freeze(writtenPaint) }))
  }
  plain('\n</svg>')
  return { components, chunks, surfaces: Object.freeze(surfaces) }
}
function result(recorded: RecordedGraphDocument, svg: string, output: ReturnType<typeof body>): WrittenGraphDocument {
  const written = Object.freeze({ svg, components: output.components, source: output.components.source, surfaces: output.surfaces,
    viewport: Object.freeze({ status: 'unverified' as const, relation: 'fixed-unrepaired' as const, x: 0 as const, y: 0 as const, width: Number(formatSvgNumber(recorded.header.width)), height: Number(formatSvgNumber(recorded.header.height)) }),
    limitations: Object.freeze(['Closed graph document subset; unsupported shapes/artwork refuse the entire request. No public selection or family cutover.', 'Fixed/unrepaired viewport, glyph/curve/marker ink, computed CSS visibility, layout certification and final output-security admission remain unverified.']) })
  outputs.add(written)
  return written
}
/** Exact default backend document boundary for the admitted graph subset. */
export function writeGraphDocument(recorded: RecordedGraphDocument, options: GraphDocumentOptions = {}): WrittenGraphDocument {
  if (Object.keys(options).some(key => key !== 'pageBackdrop') || options.pageBackdrop !== undefined && typeof options.pageBackdrop !== 'boolean') throw new TypeError('Unsupported graph backend option')
  const output = body(recorded, false, '', options.pageBackdrop ?? false), recipe = recorded.header
  const open = canonicalizeSceneNodeSerialization(svgOpenTag(recipe.width, recipe.height, recipe.colors, recipe.transparent)) + '\n' + buildStyleBlock(recipe.font, false, recipe.colors.shadow, recipe.colors.embedFontImport)
  return result(recorded, open + output.chunks.map(chunk => chunk.value).join(''), output)
}
/** Static final construction, without old finishing scans or certificate reuse.
 * Public-byte equivalence requires an unchanged viewport; repairs are not inferred. */
export function writeFinalGraphSvg(recorded: RecordedGraphDocument, options: GraphFinalOptions = {}): WrittenGraphDocument {
  if (Object.keys(options).some(key => !['idPrefix', 'compact', 'pageBackdrop', 'title', 'description'].includes(key))) throw new TypeError('Unsupported graph finishing option')
  const prefix = options.idPrefix ?? '', compact = options.compact ?? false
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean' || options.pageBackdrop !== undefined && typeof options.pageBackdrop !== 'boolean' || options.title !== undefined && typeof options.title !== 'string' || options.description !== undefined && typeof options.description !== 'string') throw new TypeError('Invalid graph finishing option')
  const output = body(recorded, true, prefix, options.pageBackdrop ?? false), recipe = recorded.header, colors = createCommonPaletteCssResolver(recipe.colors)
  const width = formatSvgNumber(recipe.width), height = formatSvgNumber(recipe.height)
  let css = colors.css(buildStyleBlock(recipe.font, false, recipe.colors.shadow, recipe.colors.embedFontImport).slice(7, -8))
  const shadowId = 'bm-shadow'.startsWith(prefix) ? 'bm-shadow' : prefix + 'bm-shadow'
  if (shadowId !== 'bm-shadow' && css.includes('url(#bm-shadow)')) css = escapeAttr(decodeXML(css.replace(/\r\n?/g, '\n')).replaceAll('url(#bm-shadow)', `url(#${shadowId})`))
  let attrs = ` xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="${colors.css(svgRootStyle(recipe.colors, recipe.transparent))}"`
  const text = (value: string): string => sanitizeDisplayLines(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  let accessibility = ''
  if (options.title) { attrs += ` role="img" aria-labelledby="${prefix}svg-title"`; accessibility += `<title id="${prefix}svg-title">${text(options.title)}</title>` }
  if (options.description) { if (!options.title) attrs += ' role="img"'; attrs += ` aria-describedby="${prefix}svg-desc"`; accessibility += `<desc id="${prefix}svg-desc">${text(options.description)}</desc>` }
  const hash = createSvgStyleScopeHash(); hash.append(`<svg${attrs}>${accessibility}\n<style>${css}</style>`)
  for (const chunk of output.chunks) hash.append(chunk.value)
  const scope = SVG_STYLE_SCOPE_PREFIX + hash.finish(), root = `<svg${attrs} class="${scope}">`, style = `<style>${scopeCss(css, scope)}</style>`
  if (!compact) return result(recorded, root + accessibility + '\n' + style + output.chunks.map(chunk => chunk.value).join(''), output)
  const chunks: string[] = [], structural = (value: string): string => value.replace(/>\s*\r?\n\s*</g, '><')
  let pending = root
  const protectedChunk = (value: string): void => { chunks.push(structural(pending), value); pending = '' }
  if (options.title) protectedChunk(`<title id="${prefix}svg-title">${text(options.title)}</title>`)
  if (options.description) protectedChunk(`<desc id="${prefix}svg-desc">${text(options.description)}</desc>`)
  pending += '\n'; protectedChunk(style)
  for (const chunk of output.chunks) { if (chunk.kind === 'text') protectedChunk(chunk.value); else pending += chunk.value }
  chunks.push(structural(pending))
  return result(recorded, chunks.join(''), output)
}
