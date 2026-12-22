import { serializeTransform } from '../../scene/transforms.ts'
import { escapeAttr, renderMultilineText, type PreparedTextEmission } from '../../multiline-utils.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import { authoredStrokeDasharray } from '../../graph-shape-style.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { safeCssFontFamily } from '../../shared/css-font.ts'
import { isImmutablePixelTextPart, isRetainedPixelText, type PixelTextBlock } from '../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import { createCommonPaletteCssResolver, type DiagramColors } from '../../theme.ts'
import type { GeometrySlab, PixelGeometryUnit } from '../core/geometry.ts'
import type { PaintList, WrittenPaint } from '../core/paint-evidence.ts'
import { createGeometrySlab, slabUsesIdentityTable } from '../core/slab.ts'
import type { IdentityEntry, IdentityTable } from '../core/tables.ts'

export interface LeafPaint { readonly fill?: string; readonly stroke?: string; readonly strokeWidth?: string; readonly strokeDasharray?: string }
export const ABSENT_OWN_SVG_PRESENTATION = Object.freeze({ transform: 'absent', opacity: 'absent', display: 'absent', visibility: 'absent', paintOrder: 'absent' } as const)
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
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly observation: WrittenPaint<'raw-pixel', WrittenLeafOperation>
  readonly limitations: readonly string[]
}

const ownedLists = new WeakSet<object>()
const liveLists = new WeakMap<object, { readonly slab: GeometrySlab<PixelGeometryUnit>; readonly identities: IdentityTable; readonly revision: number; readonly ownerCount: number }>()
/** Native records borrow source columns. They are usable only at the captured
 * revision/association; detached post-format observations remain separate. */
export function assertLeafPaintListCurrent(list: LeafPaintList<PixelGeometryUnit>): void {
  if (!ownedLists.has(list)) throw new TypeError('Writer requires its owned paint list')
  const live = liveLists.get(list)
  if (live && (live.slab.revision !== live.revision || live.slab.identity !== list.geometry.identity || !slabUsesIdentityTable(live.slab, live.identities) || live.identities.entries !== list.identities || live.identities.entries.length !== live.ownerCount)) throw new TypeError('Native paint list source is stale or its owner association changed')
}
const CLASS_TOKENS = /^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/
const NUMERIC = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/
const reference = (index: number, count: number): void => {
  if (!Number.isSafeInteger(index) || index < 0 || index >= count) throw new RangeError('Writer reference is outside its table')
}
const carriable = (value: string): void => {
  if (typeof value !== 'string' || xmlCarriableText(value) !== value) throw new TypeError('Writer metadata must be XML-carriable text')
}
const numeric = (value: number): void => { if (!Number.isFinite(value) || value < 0) throw new RangeError('Writer size must be finite and nonnegative') }
function keys(input: object, allowed: readonly string[]): void {
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new TypeError('Unsupported writer field')
}
export function captureLeafPaint(input: LeafPaint): LeafPaint {
  keys(input, ['fill', 'stroke', 'strokeWidth', 'strokeDasharray'])
  const paint = { fill: input.fill, stroke: input.stroke, strokeWidth: input.strokeWidth, strokeDasharray: input.strokeDasharray }
  for (const value of [paint.fill, paint.stroke]) if (value !== undefined && safeCssPaint(value) === undefined) throw new TypeError('Writer paint must be non-fetching safe CSS')
  if (paint.strokeWidth !== undefined) {
    const value = typeof paint.strokeWidth === 'string' ? (NUMERIC.test(paint.strokeWidth) ? Number(paint.strokeWidth) : cssPixelLength(paint.strokeWidth)) : undefined
    if (value === undefined || !Number.isFinite(value) || value < 0) throw new TypeError('Writer stroke width must be finite and nonnegative')
  }
  if (paint.strokeDasharray !== undefined && (typeof paint.strokeDasharray !== 'string' || authoredStrokeDasharray(paint.strokeDasharray) !== paint.strokeDasharray)) throw new TypeError('Writer dash list must be a canonical finite positive pattern')
  return Object.freeze(paint)
}

/** Capture one immutable list from request-owned geometry and genuine existing
 * prepared blocks. No SVG, raw attribute bag, or opaque serialization enters.
 */
export function createLeafPaintList<Unit extends PixelGeometryUnit>(slab: GeometrySlab<Unit>, identities: IdentityTable, texts: readonly PixelTextBlock[], operations: readonly LeafOperation[]): LeafPaintList<Unit> {
  return captureLeafPaintList(slab, identities, texts, operations, false)
}
/** Direct request boundary only: retain actual readonly source columns, with
 * no source snapshot or second raw geometry store. Callers finish mutation
 * before capturing; edits/rollback invalidate this record for emission. */
export function createLiveLeafPaintList<Unit extends PixelGeometryUnit>(slab: GeometrySlab<Unit>, identities: IdentityTable, texts: readonly PixelTextBlock[], operations: readonly LeafOperation[]): LeafPaintList<Unit> {
  return captureLeafPaintList(slab, identities, texts, operations, true)
}
function captureLeafPaintList<Unit extends PixelGeometryUnit>(slab: GeometrySlab<Unit>, identities: IdentityTable, texts: readonly PixelTextBlock[], operations: readonly LeafOperation[], live: boolean): LeafPaintList<Unit> {
  if (!slabUsesIdentityTable(slab, identities)) throw new TypeError('Writer identity table does not own this slab')
  if (slab.unit !== 'layout-grid' && slab.unit !== 'raw-pixel') throw new TypeError('Leaf writer requires pixel geometry')
  const geometry = live ? Object.freeze({ identity: slab.identity, unit: slab.unit, get revision() { return slab.revision }, boxes: slab.boxes, points: slab.points, paths: slab.paths, ellipses: slab.ellipses }) : slab.snapshot()
  const roster = live ? identities.entries : Object.freeze([...identities.entries])
  for (const entry of roster) { carriable(entry.id); carriable(entry.role) }
  const retained = Object.freeze([...texts])
  for (const block of retained) if (!isRetainedPixelText(block) || !isImmutablePixelTextPart(block)) throw new TypeError('Writer requires genuine immutable prepared pixel text')
  const captured = operations.map(input => {
    keys(input, input.kind === 'rect' ? ['kind', 'owner', 'identity', 'className', 'paint', 'primitive', 'rx', 'ry', 'diagnosticIdentity'] : ['kind', 'owner', 'identity', 'className', 'paint', 'primitive', 'text', 'anchor', 'diagnosticIdentity', 'baselineShift', 'dataIcon', 'rotation'])
    reference(input.owner, roster.length)
    if (input.identity !== undefined) {
      reference(input.identity, roster.length)
      const entry = roster[input.identity]!
      if (entry.from !== undefined || entry.to !== undefined) throw new TypeError('Leaf relation accessibility is not implemented')
    }
    keys(input.primitive, ['kind', 'index'])
    const className = input.className
    if (className !== undefined && (typeof className !== 'string' || !CLASS_TOKENS.test(className))) throw new TypeError('Writer class names must be inert CSS tokens')
    const diagnostic = input.diagnosticIdentity ? { id: input.diagnosticIdentity.id, role: input.diagnosticIdentity.role } : undefined
    if (diagnostic) { keys(input.diagnosticIdentity!, ['id', 'role']); carriable(diagnostic.id); carriable(diagnostic.role) }
    const base = { owner: input.owner, ...(input.identity !== undefined ? { identity: input.identity } : {}), ...(className !== undefined ? { className } : {}), ...(diagnostic ? { diagnosticIdentity: Object.freeze(diagnostic) } : {}), paint: captureLeafPaint(input.paint) }
    if (input.kind === 'rect') {
      if (input.primitive.kind !== 'box') throw new TypeError('Rectangle must reference a box')
      reference(input.primitive.index, geometry.boxes.owner.length)
      if (geometry.boxes.owner[input.primitive.index] !== input.owner) throw new TypeError('Rectangle ownership disagrees with slab')
      if (input.rx !== undefined) numeric(input.rx)
      if (input.ry !== undefined) numeric(input.ry)
      return Object.freeze({ ...base, kind: 'rect' as const, primitive: Object.freeze({ kind: 'box' as const, index: input.primitive.index }), ...(input.rx !== undefined ? { rx: input.rx } : {}), ...(input.ry !== undefined ? { ry: input.ry } : {}) })
    }
    if (input.kind !== 'prepared-text' || input.primitive.kind !== 'point') throw new TypeError('Unsupported leaf operation')
    reference(input.primitive.index, geometry.points.owner.length); reference(input.text, retained.length)
    if (geometry.points.owner[input.primitive.index] !== input.owner || geometry.points.role[input.primitive.index] !== 'text-anchor') throw new TypeError('Text anchor ownership or role disagrees with slab')
    if (!['start', 'middle', 'end'].includes(input.anchor)) throw new TypeError('Unsupported text anchor')
    if (input.baselineShift !== undefined && input.baselineShift !== 0) throw new TypeError('Unsupported text baseline')
    if (input.dataIcon !== undefined) carriable(input.dataIcon)
    if (input.rotation !== undefined && input.rotation !== -90) throw new TypeError('Unsupported text rotation')
    const block = retained[input.text]!
    if (block.fontFamily && safeCssFontFamily(block.fontFamily) === undefined) throw new TypeError('Writer font family must be non-fetching safe CSS')
    return Object.freeze({ ...base, kind: 'prepared-text' as const, primitive: Object.freeze({ kind: 'point' as const, index: input.primitive.index }), text: input.text, anchor: input.anchor, ...(input.baselineShift !== undefined ? { baselineShift: input.baselineShift } : {}), ...(input.dataIcon !== undefined ? { dataIcon: input.dataIcon } : {}), ...(input.rotation !== undefined ? { rotation: input.rotation } : {}) })
  })
  const list = Object.freeze({ geometry, identities: roster, texts: retained, operations: Object.freeze(captured) })
  ownedLists.add(list)
  if (live) liveLists.set(list, { slab, identities, revision: slab.revision, ownerCount: identities.entries.length })
  return list
}

/** Writes only admitted typed leaves, without Scene reconstruction or SVG
 * finishing scans. Shared prepared typography is reused, not remeasured.
 */
export function writeLeaves<Unit extends PixelGeometryUnit>(list: LeafPaintList<Unit>, palette?: DiagramColors): WrittenLeaves {
  assertLeafPaintListCurrent(list)
  const identities: IdentityTable = { source: '', entries: list.identities, find: () => undefined, intern: () => { throw new Error('Observation identities are fixed') } }
  const emitted = createGeometrySlab('raw-pixel', identities)
  const observed: WrittenLeafOperation[] = [], leaves: string[] = []
  const scale = list.geometry.unit === 'layout-grid' ? 1 / 128 : 1
  const resolveColor = palette ? createCommonPaletteCssResolver(palette) : undefined
  for (const op of list.operations) {
    const numbers: Record<string, number> = {}
    const typography: Record<string, string> = {}
    const writtenPaint: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    let publicIdentity: WrittenIdentity | undefined, emittedClass: string | undefined
    const attribute = (name: string, value: string | number): string => {
      if (typeof value === 'string' && (name === 'fill' || name === 'stroke') && resolveColor) {
        value = resolveColor.attribute(value) ?? value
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
      return ` ${name}="${escapeAttr(text)}"`
    }
    const hooks = (): string => op.className !== undefined ? attribute('class', emittedClass = op.className) : ''
    const paint = (): string => (op.paint.fill !== undefined ? attribute('fill', op.paint.fill) : '') + (op.paint.stroke !== undefined ? attribute('stroke', op.paint.stroke) : '') + (op.paint.strokeWidth !== undefined ? attribute('stroke-width', op.paint.strokeWidth) : '') + (op.paint.strokeDasharray !== undefined ? attribute('stroke-dasharray', op.paint.strokeDasharray) : '')
    const identity = (): string => {
      if (op.identity === undefined) return ''
      const entry = list.identities[op.identity]!
      if (!hasDomSvgIdentityRole(entry.role)) return ''
      publicIdentity = Object.freeze({ id: entry.id, role: entry.role })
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
      primitive = Object.freeze({ kind: 'box', index: emitted.appendBox({ owner: op.owner, role: box.role[at]!, ...rectangleFromSize(numbers.x!, numbers.y!, numbers.width!, numbers.height!) }) })
    } else {
      const at = op.primitive.index, block = list.texts[op.text]!
      const x = list.geometry.points.x[at]! * scale, y = list.geometry.points.y[at]! * scale
      let attrs = hooks() + (op.dataIcon !== undefined ? attribute('data-icon', op.dataIcon) : '') + attribute('text-anchor', op.anchor)
      if (block.fontFamily) attrs += attribute('font-family', block.fontFamily)
      attrs += attribute('font-size', block.fontSize) + attribute('font-weight', block.fontWeight)
      if (block.letterSpacing !== 0) attrs += attribute('letter-spacing', block.letterSpacing)
      attrs += paint()
      if (op.rotation !== undefined) {
        const value = { kind: 'rotate' as const, angle: op.rotation, cx: x, cy: y }
        const serialized = serializeTransform(value)
        transform = Object.freeze({ ...value, serialized })
        attrs += attribute('transform', serialized)
      }
      attrs += identity()
      svg = renderMultilineText(block, x, y, block.fontSize, attrs.slice(1), op.baselineShift ?? 0.35, block.prepared.display === 'literal', emission => textEmission.push(emission))
      // Read the actual emitter's root spelling. Descendant records remain
      // attached below; their presence does not constitute a glyph/ink proof.
      const root = textEmission.find(emission => emission.kind === 'root')!
      numbers.x = Number(root.x); numbers.y = Number(root.y!)
      primitive = Object.freeze({ kind: 'point', index: emitted.appendPoint({ owner: op.owner, role: 'text-anchor', x: numbers.x, y: numbers.y }) })
    }
    leaves.push(svg)
    const declared = list.identities[op.owner]!
    observed.push(Object.freeze({ ownAttributes: transform ? Object.freeze({ ...ABSENT_OWN_SVG_PRESENTATION, transform: 'present' as const }) : ABSENT_OWN_SVG_PRESENTATION, ...(transform ? { transform } : {}), kind: op.kind, owner: op.owner, primitive, sourcePrimitive: op.primitive, ...(op.diagnosticIdentity ? { diagnosticIdentity: op.diagnosticIdentity } : {}), declaredOwner: Object.freeze({ index: op.owner, id: declared.id, role: declared.role }), ...(publicIdentity ? { publicIdentity } : {}), ...(emittedClass !== undefined ? { className: emittedClass } : {}), complete: op.kind === 'rect', numbers: Object.freeze(numbers), paint: Object.freeze(writtenPaint), ...(op.kind === 'prepared-text' ? { textEmission: Object.freeze(textEmission), typography: Object.freeze({ fontSize: typography.fontSize!, fontWeight: typography.fontWeight!, ...(typography.fontFamily !== undefined ? { fontFamily: typography.fontFamily } : {}), ...(typography.letterSpacing !== undefined ? { letterSpacing: typography.letterSpacing } : {}) }) } : {}) }))
  }
  assertLeafPaintListCurrent(list)
  return Object.freeze({ svg: leaves.join('\n'), leaves: Object.freeze(leaves), source: Object.freeze({ identity: list.geometry.identity, revision: list.geometry.revision }), observation: Object.freeze({ geometry: emitted.snapshot(), operations: Object.freeze(observed) }), limitations: Object.freeze(['Leaf output only; document shell, style/font resources, accessibility injection, namespaces and final security policy are not implemented by this leaf emitter.', 'Prepared text observations include actual root/line/fragment attributes; descendant glyph ink and independent paint certification remain unverified.', 'Retained prepared-block ownership does not establish measurement execution/profile provenance.']) })
}
