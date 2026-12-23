import { serializeTransform } from '../../scene/transforms.ts'
import { escapeAttr, renderMultilineText, type PreparedTextEmission } from '../../multiline-utils.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import { authoredStrokeDasharray } from '../../graph-shape-style.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { safeCssPaint } from '../../shared/css-color.ts'

import { type PixelTextBlock } from '../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { decodeXML } from 'entities'

import { createCommonPaletteCssResolver, type DiagramColors } from '../../theme.ts'
import type { GeometrySlab, PixelGeometryUnit } from '../core/geometry.ts'
import type { PaintList, WrittenPaint } from '../core/paint-evidence.ts'
import { createGeometrySlab } from '../core/slab.ts'
import type { IdentityEntry, IdentityTable } from '../core/tables.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'

export interface LeafPaint { readonly fill?: string; readonly stroke?: string; readonly strokeWidth?: string; readonly strokeDasharray?: string }
export const ABSENT_OWN_SVG_PRESENTATION = ({ transform: 'absent', opacity: 'absent', display: 'absent', visibility: 'absent', paintOrder: 'absent' } as const)
export type WrittenIdentity = Readonly<Pick<IdentityEntry, 'id' | 'role'>>
interface LeafBase { readonly owner: number; readonly identity?: number; readonly className?: string; readonly paint: LeafPaint; readonly diagnosticIdentity?: WrittenIdentity }
export interface RectangleOperation extends LeafBase {
  readonly kind: 'rect'
  readonly primitive: Readonly<{ kind: 'box'; index: number }>
  /** Shape parameters in pixels, not coordinates in the slab's declared unit. */
  readonly rx?: number
  readonly ry?: number
}
export interface PreparedTextOperation extends LeafBase {
  readonly kind: 'prepared-text'
  readonly primitive: Readonly<{ kind: 'point'; index: number }>
  readonly text: number
  /** Actual source side-header rotation about this same raw anchor. */
  readonly rotation?: -90
  readonly baselineShift?: 0
  readonly dataIcon?: string
  readonly anchor: 'start' | 'middle' | 'end'
}
export type LeafOperation = RectangleOperation | PreparedTextOperation
export interface LeafPaintList<Unit extends PixelGeometryUnit> extends PaintList<Unit, LeafOperation> {
  readonly geometry: GeometrySlab<Unit>
  readonly identities: readonly IdentityEntry[]
  /** Genuine existing preparations, including their already-chosen wrapping.
   * Ownership brands do not prove the requested execution/profile provenance.
   */
  readonly texts: readonly PixelTextBlock[]
}
export interface WrittenLeafOperation {
  /** Actual own attribute presence/absence, not computed CSS presentation. */
  readonly ownAttributes: Omit<typeof ABSENT_OWN_SVG_PRESENTATION, 'transform'> & Readonly<{ transform: 'absent' | 'present' }>
  readonly transform?: Readonly<{ kind: 'rotate'; angle: -90; cx: number; cy: number; serialized: string }>
  readonly kind: 'rect' | 'prepared-text'
  readonly owner: number
  readonly primitive: LeafOperation['primitive']
  readonly sourcePrimitive: LeafOperation['primitive']
  /** Source diagnostic name and declared ownership are not emitted DOM ids. */
  readonly diagnosticIdentity?: WrittenIdentity
  readonly declaredOwner: Readonly<{ index: number; id: string; role: IdentityEntry['role'] }>
  readonly publicIdentity?: WrittenIdentity
  readonly className?: string
  /** Rectangle scalar observations are complete. Actual text root/line/fragment
   * attributes are retained below, but no independent glyph/ink containment or
   * paint proof may be inferred from this emission trace.
   */
  readonly complete: boolean
  readonly numbers: Readonly<Record<string, number>>
  readonly paint: LeafPaint
  /** Actual explicit typography attributes, not computed/installed font proof. */
  readonly typography?: Readonly<{ fontFamily?: string; fontSize: string; fontWeight: string; letterSpacing?: string }>
  readonly textEmission?: readonly PreparedTextEmission[]
}
export interface WrittenLeaves {
  readonly svg: string
  readonly leaves: readonly string[]
  readonly backendLeaves?: readonly string[]
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly observation: WrittenPaint<'raw-pixel', WrittenLeafOperation>
  readonly limitations: readonly string[]
}

const CLASS_TOKENS = /^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/
const NUMERIC = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/
/** Basalt's one attribute escape. Authored identities and data attributes
 * keep their text, but XML cannot carry C0 controls, U+FFFE/U+FFFF or lone
 * surrogates: each is written as the inert character display text draws, as
 * the public writer does. Display text is made safe at admission. */
export function escapeWrittenAttr(value: string): string { return escapeAttr(xmlCarriableText(value)) }
export function captureLeafPaint(input: LeafPaint): LeafPaint {
  const paint = input
  for (const value of [paint.fill, paint.stroke]) if (value !== undefined && safeCssPaint(value) === undefined) throw new TypeError('Writer paint must be non-fetching safe CSS')
  if (paint.strokeWidth !== undefined) {
    const value = typeof paint.strokeWidth === 'string' ? (NUMERIC.test(paint.strokeWidth) ? Number(paint.strokeWidth) : cssPixelLength(paint.strokeWidth)) : undefined
    if (value === undefined || !Number.isFinite(value) || value < 0) throw new TypeError('Writer stroke width must be finite and nonnegative')
  }
  if (paint.strokeDasharray !== undefined && (typeof paint.strokeDasharray !== 'string' || authoredStrokeDasharray(paint.strokeDasharray) !== paint.strokeDasharray)) throw new TypeError('Writer dash list must be a canonical finite positive pattern')
  return (paint)
}

/** Paint references the owned slab and prepared blocks used by the writer. */
export function createLeafPaintList<Unit extends PixelGeometryUnit>(slab: GeometrySlab<Unit>, identities: IdentityTable, texts: readonly PixelTextBlock[], operations: readonly LeafOperation[]): LeafPaintList<Unit> {
  return { geometry: slab, identities: identities.entries, texts, operations }
}

/** Writes only admitted typed leaves, without Scene reconstruction or SVG
 * finishing scans. Shared prepared typography is reused, not remeasured.
 */
export function writeLeaves<Unit extends PixelGeometryUnit>(list: LeafPaintList<Unit>, palette?: DiagramColors, captureBackend = false, commonColors?: ReturnType<typeof createCommonPaletteCssResolver>): WrittenLeaves {
  const emitted = createGeometrySlab('raw-pixel', list.geometry.identities)
  const observed: WrittenLeafOperation[] = [], leaves: string[] = [], backendLeaves: string[] | undefined = captureBackend ? [] : undefined
  const scale = list.geometry.unit === 'layout-grid' ? 1 / 128 : 1
  const resolveColor = commonColors ?? (palette ? createCommonPaletteCssResolver(palette) : undefined)
  for (const op of list.operations) {
    captureLeafPaint(op.paint)
    if (op.className !== undefined && !CLASS_TOKENS.test(op.className)) throw new TypeError('Writer class names must be inert CSS tokens')
    const numbers: Record<string, number> = {}
    const typography: Record<string, string> = {}
    const writtenPaint: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    let publicIdentity: WrittenIdentity | undefined, emittedClass: string | undefined
    let backendAttributes = ''
    const attribute = (name: string, value: string | number): string => {
      // Only a resolved paint differs from its source operand.
      const repainted = typeof value === 'string' && (name === 'fill' || name === 'stroke') && resolveColor !== undefined
      const source = repainted && captureBackend ? escapeAttr(formatSvgNumericAttribute(name, value as string)) : undefined
      const color = typeof value === 'string' && commonColors && (name === 'fill' || name === 'stroke') ? commonColors.css(escapeAttr(value)) : undefined
      if (typeof value === 'string' && (name === 'fill' || name === 'stroke') && resolveColor) {
        value = color === undefined ? resolveColor.attribute(value) ?? value : decodeXML(color)
        if (safeCssPaint(value) === undefined) throw new TypeError('Resolved writer paint must remain non-fetching safe CSS')
      }
      const text = typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)
      if (typeof value === 'number') numbers[name] = Number(text)
      if (name === 'stroke-width') numbers[name] = cssPixelLength(text) ?? Number(text)
      if (name === 'fill' || name === 'stroke') writtenPaint[name] = text
      if (name === 'stroke-width') writtenPaint.strokeWidth = text
      if (name === 'stroke-dasharray') writtenPaint.strokeDasharray = text
      if (name === 'font-family') typography.fontFamily = text
      if (name === 'font-size') typography.fontSize = text
      if (name === 'font-weight') typography.fontWeight = text
      if (name === 'letter-spacing') typography.letterSpacing = text
      const encoded = color ?? escapeWrittenAttr(text)
      if (captureBackend) backendAttributes += ` ${name}="${source ?? encoded}"`
      return ` ${name}="${encoded}"`
    }
    const hooks = (): string => op.className !== undefined ? attribute('class', emittedClass = op.className) : ''
    const paint = (): string => (op.paint.fill !== undefined ? attribute('fill', op.paint.fill) : '') + (op.paint.stroke !== undefined ? attribute('stroke', op.paint.stroke) : '') + (op.paint.strokeWidth !== undefined ? attribute('stroke-width', op.paint.strokeWidth) : '') + (op.paint.strokeDasharray !== undefined ? attribute('stroke-dasharray', op.paint.strokeDasharray) : '')
    const identity = (): string => {
      if (op.identity === undefined) return ''
      const entry = list.identities[op.identity]!
      if (!hasDomSvgIdentityRole(entry.role)) return ''
      publicIdentity = ({ id: entry.id, role: entry.role })
      return attribute('data-id', entry.id) + attribute('data-role', entry.role)
    }
    let transform: WrittenLeafOperation['transform']
    let svg: string, primitive: LeafOperation['primitive']
    const textEmission: PreparedTextEmission[] = []
    if (op.kind === 'rect') {
      const at = op.primitive.index, box = list.geometry.boxes
      let attrs = hooks() + attribute('x', box.x[at]! * scale) + attribute('y', box.y[at]! * scale) + attribute('width', box.width[at]! * scale) + attribute('height', box.height[at]! * scale)
      if (op.rx !== undefined) attrs += attribute('rx', op.rx)
      if (op.ry !== undefined) attrs += attribute('ry', op.ry)
      svg = `<rect${attrs}${paint()}${identity()} />`
      backendLeaves?.push(`<rect${backendAttributes} />`)
      primitive = ({ kind: 'box', index: emitted.appendBox({ owner: op.owner, role: box.role[at]!, ...rectangleFromSize(numbers.x!, numbers.y!, numbers.width!, numbers.height!) }) })
    } else {
      const at = op.primitive.index, block = list.texts[op.text]!
      const x = list.geometry.points.x[at]! * scale, y = list.geometry.points.y[at]! * scale
      let attrs = hooks() + (op.dataIcon !== undefined ? attribute('data-icon', op.dataIcon) : '') + attribute('text-anchor', op.anchor)
      if (block.fontFamily) attrs += attribute('font-family', block.fontFamily)
      attrs += attribute('font-size', block.fontSize) + attribute('font-weight', block.fontWeight)
      if (block.letterSpacing !== 0) attrs += attribute('letter-spacing', block.letterSpacing)
      attrs += paint()
      if (op.rotation !== undefined) {
        const value = { kind: 'rotate' as const, angle: op.rotation, cx: Number(formatSvgNumber(x)), cy: Number(formatSvgNumber(y)) }
        const serialized = serializeTransform(value)
        transform = ({ ...value, serialized })
        attrs += attribute('transform', serialized)
      }
      attrs += identity()
      svg = renderMultilineText(block, x, y, block.fontSize, attrs.slice(1), op.baselineShift ?? 0.35, block.prepared.display === 'literal', emission => textEmission.push(emission), undefined,
        backendLeaves ? (before, automatic, after) => backendLeaves.push(before + backendAttributes.slice(1) + automatic + after) : undefined)
      // Read the actual emitter's root spelling. Descendant records remain
      // attached below; their presence does not constitute a glyph/ink proof.
      const root = textEmission.find(emission => emission.kind === 'root')!
      numbers.x = Number(root.x); numbers.y = Number(root.y!)
      primitive = ({ kind: 'point', index: emitted.appendPoint({ owner: op.owner, role: 'text-anchor', x: numbers.x, y: numbers.y }) })
    }
    leaves.push(svg)
    const declared = list.identities[op.owner]!
    observed.push(({ ownAttributes: transform ? ({ ...ABSENT_OWN_SVG_PRESENTATION, transform: 'present' as const }) : ABSENT_OWN_SVG_PRESENTATION, ...(transform ? { transform } : {}), kind: op.kind, owner: op.owner, primitive, sourcePrimitive: op.primitive, ...(op.diagnosticIdentity ? { diagnosticIdentity: op.diagnosticIdentity } : {}), declaredOwner: ({ index: op.owner, id: declared.id, role: declared.role }), ...(publicIdentity ? { publicIdentity } : {}), ...(emittedClass !== undefined ? { className: emittedClass } : {}), complete: op.kind === 'rect', numbers: (numbers), paint: (writtenPaint), ...(op.kind === 'prepared-text' ? { textEmission: (textEmission), typography: ({ fontSize: typography.fontSize!, fontWeight: typography.fontWeight!, ...(typography.fontFamily !== undefined ? { fontFamily: typography.fontFamily } : {}), ...(typography.letterSpacing !== undefined ? { letterSpacing: typography.letterSpacing } : {}) }) } : {}) }))
  }

  return ({ svg: leaves.join('\n'), leaves: (leaves), ...(backendLeaves ? { backendLeaves } : {}), source: ({ identity: list.geometry.identity, revision: list.geometry.revision }), observation: ({ geometry: emitted, operations: (observed) }), limitations: (['Leaf output only; document shell, style/font resources, accessibility injection, namespaces and final security policy are not implemented by this leaf emitter.', 'Prepared text observations include actual root/line/fragment attributes; descendant glyph ink and independent paint certification remain unverified.', 'Retained prepared-block ownership does not establish measurement execution/profile provenance.']) })
}
