import { escapeAttr } from '../../multiline-utils.ts'
import { decodeXML } from 'entities'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { scopeCss, createSvgStyleScopeHash, SVG_STYLE_SCOPE_PREFIX } from '../../svg-style-scope.ts'
import { buildShadowDefs, buildStyleBlock, createCommonPaletteCssResolver, svgRootStyle } from '../../theme.ts'
import { isRecordedPacketDocument, type PacketDocument } from './packet-recorder.ts'
import { writeLeaves, type WrittenIdentity, type WrittenLeafOperation, type WrittenLeaves } from './leaves.ts'
import type { DiagramColors } from '../../theme.ts'

export interface PacketFinalOptions {
  readonly idPrefix?: string
  readonly title?: string
  readonly description?: string
  readonly compact?: boolean
  readonly pageBackdrop?: boolean
}
export interface ConstructedPacketSvg {
  readonly svg: string
  readonly leaves: WrittenLeaves
  readonly viewport: Readonly<{ status: 'unverified'; x: 0; y: 0; width: number; height: number }>
  readonly emission: Readonly<{
    readonly identity: symbol
    readonly sourceGeometry: WrittenLeaves['source']
    readonly writtenGeometry: Readonly<{ identity: symbol; revision: number }>
    /** Source palette is not a computed-paint or visibility observation. */
    readonly sourcePalette: Readonly<DiagramColors>
    /** Exact common style-builder argument, not installed/computed-face proof. */
    readonly fontFamily: string
    readonly root: Readonly<{ width: string; height: string; viewBox: string; style: string; className: string }>
    /** CSS character data exactly as written, including XML reference spelling. */
    readonly scopedCss: string
    readonly styling: Readonly<{ kind: 'common-packet'; shadow: boolean; fontImport: boolean }>
    readonly resourceIds: readonly string[]
    readonly viewportRelation: 'fixed-unrepaired'
    readonly backdrop?: Readonly<{ order: 0; width: number; height: number; fill: string }>
    readonly occurrences: readonly PacketWrittenOccurrence[]
  }>
  readonly limitations: readonly string[]
}
export interface PacketWrittenOccurrence {
  readonly operationIndex: number
  /** Written leaf order; an emitted backdrop occupies position zero first. */
  readonly order: number
  readonly kind: WrittenLeafOperation['kind']
  readonly diagnosticIdentity: WrittenIdentity
  readonly declaredOwner: WrittenLeafOperation['declaredOwner']
  readonly publicIdentity?: WrittenIdentity
  readonly className?: string
  /** Producer-declared label/frame; available is the actual formatted viewport.
   * This association alone is not an ink or containment proof. */
  readonly labelObligation?: Readonly<{ id: string; frame: 'document'; available: Readonly<{ x: 0; y: 0; width: number; height: number }> }>
  readonly ancestors: readonly WrittenIdentity[]
  /** Absence of own SVG attributes, NOT an assertion of computed visibility. */
  readonly ownAttributes: Readonly<{ transform: 'absent'; opacity: 'absent'; display: 'absent'; visibility: 'absent'; paintOrder: 'absent' }>
}
const constructed = new WeakSet<object>()
export function isConstructedPacketSvg(value: unknown): value is ConstructedPacketSvg { return value !== null && typeof value === 'object' && constructed.has(value) }
const absentOwnAttributes = Object.freeze({ transform: 'absent', opacity: 'absent', display: 'absent', visibility: 'absent', paintOrder: 'absent' } as const)
type Chunk = { kind: 'plain' | 'text'; value: string }

const displayText = (value: string) => sanitizeDisplayLines(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Construct final-format packet bytes from owned recipes and typed leaves.
 * No completed SVG is reparsed, rewritten, scoped or compacted. The viewport
 * remains explicitly unverified: emitted text positions are observed, but an
 * independent glyph/ink sweep has not established containment or repairs.
 */
export function writeFinalPacketSvg(document: PacketDocument, supplied: PacketFinalOptions = {}): ConstructedPacketSvg {
  if (!isRecordedPacketDocument(document)) throw new TypeError('Final packet writer requires a recorded document')
  if (Object.keys(supplied).some(key => !['idPrefix', 'title', 'description', 'compact', 'pageBackdrop'].includes(key))) throw new TypeError('Unsupported packet finishing option')
  const options = { idPrefix: supplied.idPrefix ?? '', title: supplied.title, description: supplied.description, compact: supplied.compact ?? false, pageBackdrop: supplied.pageBackdrop ?? false }
  if (typeof options.idPrefix !== 'string' || options.idPrefix && !/^[A-Za-z0-9_.:-]+$/.test(options.idPrefix)) throw new TypeError('Invalid SVG id prefix')
  if (typeof options.compact !== 'boolean' || typeof options.pageBackdrop !== 'boolean' || options.title !== undefined && typeof options.title !== 'string' || options.description !== undefined && typeof options.description !== 'string') throw new TypeError('Invalid packet finishing options')
  const recipe = document.header, colors = createCommonPaletteCssResolver(recipe.colors)
  const leaves = writeLeaves(document.list, recipe.colors)
  const width = formatSvgNumber(recipe.width), height = formatSvgNumber(recipe.height)
  const shadowId = 'bm-shadow'.startsWith(options.idPrefix) ? 'bm-shadow' : options.idPrefix + 'bm-shadow'
  let css = buildStyleBlock(recipe.font, false, recipe.colors.shadow, recipe.colors.embedFontImport).slice('<style>'.length, -'</style>'.length)
  css = colors.css(css)
  // namespaceSvgIds preserves an unchanged stylesheet verbatim, but when a
  // resource URL changes it writes the entire non-CDATA CSS range with the
  // attribute escaper (including quotes/newlines). Preserve those actual wire
  // bytes BEFORE scope hashing/scoping; do not silently normalize that boundary.
  if (shadowId !== 'bm-shadow' && css.includes('url(#bm-shadow)')) css = escapeAttr(decodeXML(css.replace(/\r\n?/g, '\n')).replaceAll('url(#bm-shadow)', `url(#${shadowId})`))
  const shadow = buildShadowDefs(recipe.colors).replace('id="bm-shadow"', `id="${shadowId}"`)
  const rootStyle = colors.css(svgRootStyle(recipe.colors, recipe.transparent))
  let rootAttributes = ` xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="${rootStyle}"`
  let accessibility = ''
  if (options.title) { rootAttributes += ` role="img" aria-labelledby="${options.idPrefix}svg-title"`; accessibility += `<title id="${options.idPrefix}svg-title">${displayText(options.title)}</title>` }
  if (options.description) { if (!options.title) rootAttributes += ' role="img"'; rootAttributes += ` aria-describedby="${options.idPrefix}svg-desc"`; accessibility += `<desc id="${options.idPrefix}svg-desc">${displayText(options.description)}</desc>` }
  const body: Chunk[] = []
  const occurrences: PacketWrittenOccurrence[] = []
  const hasBackdrop = options.pageBackdrop && !recipe.transparent
  const backdropFill = hasBackdrop ? colors.attribute('var(--bg)') ?? 'var(--bg)' : undefined
  const plain = (value: string): void => { body.push({ kind: 'plain', value }) }
  const leaf = (index: number, indent: string, ancestors: readonly WrittenIdentity[], labelObligation?: Readonly<{ id: string; frame: 'document' }>): void => {
    const op = document.list.operations[index]!
    plain(indent)
    body.push({ kind: op.kind === 'prepared-text' ? 'text' : 'plain', value: leaves.leaves[index]! })
    const observation = leaves.observation.operations[index]!
    if (!observation.diagnosticIdentity) throw new TypeError('Packet occurrence lacks its source diagnostic identity')
    occurrences.push(Object.freeze({ operationIndex: index, order: occurrences.length + (hasBackdrop ? 1 : 0), kind: observation.kind, diagnosticIdentity: observation.diagnosticIdentity, declaredOwner: observation.declaredOwner, ...(observation.publicIdentity ? { publicIdentity: observation.publicIdentity } : {}), ...(observation.className !== undefined ? { className: observation.className } : {}), ancestors, ...(labelObligation ? { labelObligation: Object.freeze({ ...labelObligation, available: Object.freeze({ x: 0 as const, y: 0 as const, width: Number(width), height: Number(height) }) }) } : {}), ownAttributes: absentOwnAttributes }))
  }
  if (shadow) plain(`\n<defs>${shadow}</defs>`)
  if (hasBackdrop) plain(`\n<rect width="${width}" height="${height}" fill="${escapeAttr(backdropFill!)}" data-backdrop="page" />`)
  for (const part of document.parts) {
    plain('\n')
    if (part.kind === 'leaf') { leaf(part.index, '', Object.freeze([])); continue }
    const group = document.groups[part.index]!, owner = document.list.identities[group.owner]!
    plain(`<g data-id="${escapeAttr(owner.id)}" data-field-id="${escapeAttr(group.fieldId)}" data-start="${group.start}" data-end="${group.end}" data-field-label="${escapeAttr(group.label)}" data-role="node">`)
    const ancestors: readonly WrittenIdentity[] = Object.freeze([Object.freeze({ id: owner.id, role: 'node' as const })])
    for (let index = group.first; index < group.first + group.count; index++) { plain('\n'); leaf(index, '  ', ancestors, index === group.labelOperation ? group.labelObligation : undefined) }
    plain('\n</g>')
  }
  plain('\n</svg>')
  const hash = createSvgStyleScopeHash()
  hash.append(`<svg${rootAttributes}>${accessibility}\n<style>${css}</style>`)
  for (const chunk of body) hash.append(chunk.value)
  const scope = SVG_STYLE_SCOPE_PREFIX + hash.finish()
  const root = `<svg${rootAttributes} class="${scope}">`
  const scopedCss = scopeCss(css, scope), scopedStyle = `<style>${scopedCss}</style>`
  if (!options.compact) return result(root + accessibility + '\n' + scopedStyle + body.map(chunk => chunk.value).join(''))
  // Match compactSvg's protected-region boundaries: text/style/title/desc are
  // separate complete chunks. Only pending structural pieces are compacted.
  const output: string[] = [], compactPlain = (value: string) => value.replace(/>\s*\r?\n\s*</g, '><')
  let pending = root
  const protect = (value: string): void => { output.push(compactPlain(pending), value); pending = '' }
  if (options.title) protect(`<title id="${options.idPrefix}svg-title">${displayText(options.title)}</title>`)
  if (options.description) protect(`<desc id="${options.idPrefix}svg-desc">${displayText(options.description)}</desc>`)
  pending += '\n'; protect(scopedStyle)
  for (const chunk of body) { if (chunk.kind === 'text') protect(chunk.value); else pending += chunk.value }
  output.push(compactPlain(pending))
  return result(output.join(''))

  function result(svg: string): ConstructedPacketSvg {
    const written = Object.freeze({ svg, leaves, viewport: Object.freeze({ status: 'unverified' as const, x: 0 as const, y: 0 as const, width: Number(width), height: Number(height) }), emission: Object.freeze({
      identity: Symbol('packet emission'), sourceGeometry: leaves.source,
      writtenGeometry: Object.freeze({ identity: leaves.observation.geometry.identity, revision: leaves.observation.geometry.revision }),
      sourcePalette: recipe.colors, fontFamily: recipe.font,
      root: Object.freeze({ width, height, viewBox: `0 0 ${width} ${height}`, style: rootStyle, className: scope }),
      scopedCss, styling: Object.freeze({ kind: 'common-packet' as const, shadow: Boolean(shadow), fontImport: css.includes('@import ') }),
      resourceIds: Object.freeze(shadow ? [shadowId] : []), viewportRelation: 'fixed-unrepaired' as const,
      ...(hasBackdrop ? { backdrop: Object.freeze({ order: 0 as const, width: Number(width), height: Number(height), fill: backdropFill! }) } : {}),
      occurrences: Object.freeze(occurrences),
    }), limitations: Object.freeze(['No independent complete glyph/ink containment or paint sweep; viewport repairs and strict layout certification remain unverified.', 'This experimental writer does not select public rendering or issue an output-security certificate; optional source-owned font imports retain their explicit external-resource behavior.', 'Diagnostic identity and declared ownership are source data; emitted public identities/ancestors are separate facts. Absent own attributes do not establish computed CSS visibility or paint order.']) })
    constructed.add(written)
    return written
  }
}
