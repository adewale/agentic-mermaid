import type { CommonDocumentRecipe, DrawingFactory } from '../../scene/drawing.ts'
import type { SceneOwner } from '../../scene/ir.ts'
import { lowerPacketDrawing, type PacketDrawingFactory, type PacketFieldGroupRecipe } from '../../packet/renderer.ts'
import type { PositionedPacketDiagram } from '../../packet/types.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import type { RenderContext } from '../../types.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { createLeafPaintList, type LeafOperation, type LeafPaintList } from './leaves.ts'
import { captureCommonHeader } from './common-header.ts'

type ShapeFields = Parameters<DrawingFactory<Token>['shape']>[0]
type TextFields = Parameters<DrawingFactory<Token>['text']>[0]
type Token =
  | { kind: 'shape'; fields: ShapeFields }
  | { kind: 'text'; fields: TextFields }
  | { kind: 'group'; recipe: PacketFieldGroupRecipe<Token> }
  | { kind: 'open'; recipe: CommonDocumentRecipe }
  | { kind: 'close' }

export interface PacketGroupSpan {
  readonly owner: number
  readonly first: number
  readonly count: number
  readonly fieldId: string
  readonly start: number
  readonly end: number
  readonly label: string
  readonly labelOperation: number
  readonly labelObligation?: Readonly<{ id: string; frame: 'document' }>
}
export interface PacketDocument {
  readonly header: CommonDocumentRecipe
  readonly list: LeafPaintList<'raw-pixel'>
  readonly groups: readonly PacketGroupSpan[]
  readonly parts: readonly (Readonly<{ kind: 'leaf'; index: number }> | Readonly<{ kind: 'field'; index: number }>)[]
}
const documents = new WeakSet<object>()
export function isRecordedPacketDocument(document: PacketDocument): boolean { return documents.has(document) }

function unsupported(): never { throw new TypeError('Packet leaf recorder encountered an unsupported primitive or presentation') }
function requireAbsent(input: object, fields: readonly string[]): void {
  for (const key of fields) if ((input as Record<string, unknown>)[key] !== undefined) unsupported()
}
function classHooks(attributes: ShapeFields['attributes']): ShapeFields['attributes'] {
  if (!attributes) return undefined
  requireAbsent(attributes, ['data', 'ariaHidden', 'tabIndex', 'ariaLabel'])
  if (Object.keys(attributes).some(key => key !== 'className')) unsupported()
  return Object.freeze({ ...(attributes.className !== undefined ? { className: attributes.className } : {}) })
}
const ownerCopy = (owner: SceneOwner | undefined): SceneOwner | undefined => owner ? Object.freeze({ id: owner.id, role: owner.role }) : undefined

/** Recording adapter for the actual packet producer's typed recipes. Flat
 * field spans retain group semantics around slab-backed leaves, not a second
 * Scene tree. Unexpected opaque shell/group content is explicitly refused.
 */
export function recordPacketDocument(context: RenderContext<PositionedPacketDiagram>, source: string): PacketDocument {
  const factory: PacketDrawingFactory<Token> = {
    shape(fields) {
      requireAbsent(fields, ['visibility', 'conditionalPaint', 'surfaceFragment', 'solidFill', 'overlapGroup', 'channels', 'transform', 'childPaints'])
      if (fields.geometry.kind !== 'rect') unsupported()
      const geometry = fields.geometry
      return { kind: 'shape', fields: Object.freeze({ id: fields.id, role: fields.role,
        ...(fields.identity !== undefined ? { identity: fields.identity === false ? false : Object.freeze({ ...fields.identity }) } : {}),
        owner: ownerCopy(fields.owner), geometry: Object.freeze({ kind: 'rect', x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, ...(geometry.rx !== undefined ? { rx: geometry.rx } : {}), ...(geometry.ry !== undefined ? { ry: geometry.ry } : {}) }),
        paint: Object.freeze({ ...fields.paint }), attributes: classHooks(fields.attributes),
      }) }
    },
    text(fields) {
      requireAbsent(fields, ['visibility', 'pageFill', 'channels', 'transform', 'baselineShift', 'dominantBaseline', 'fontStyle', 'textDecoration', 'spans'])
      if (!fields.block) unsupported()
      for (const field of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (fields[field] !== undefined && fields[field] !== fields.block[field]) throw new TypeError('Recorded typography disagrees with prepared block')
      return { kind: 'text', fields: Object.freeze({ id: fields.id, role: fields.role, text: fields.text, block: fields.block, x: fields.x, y: fields.y, fontSize: fields.fontSize, fontWeight: fields.fontWeight, letterSpacing: fields.letterSpacing, anchor: fields.anchor,
        ...(fields.identity ? { identity: Object.freeze({ ...fields.identity }) } : {}), owner: ownerCopy(fields.owner), paint: Object.freeze({ ...fields.paint }), attributes: classHooks(fields.attributes),
      }) }
    },
    packetFieldGroup(input) {
      if (!Number.isSafeInteger(input.start) || !Number.isSafeInteger(input.end) || input.start < 0 || input.end < input.start) unsupported()
      if (Object.keys(input).some(key => !['id', 'fieldId', 'start', 'end', 'label', 'children', 'labelChild', 'labelObligation'].includes(key))) unsupported()
      if (input.labelChild.kind !== 'text' || input.children.filter(child => child === input.labelChild).length !== 1 || input.labelObligation && (input.labelObligation.frame !== 'document' || Object.keys(input.labelObligation).some(key => key !== 'id' && key !== 'frame'))) unsupported()
      const labelObligation = input.labelObligation ? Object.freeze({ id: input.labelObligation.id, frame: 'document' as const }) : undefined
      if (labelObligation && (typeof labelObligation.id !== 'string' || xmlCarriableText(labelObligation.id) !== labelObligation.id)) unsupported()
      const recipe = Object.freeze({ labelChild: input.labelChild, labelObligation, id: input.id, fieldId: input.fieldId, start: input.start, end: input.end, label: input.label, children: Object.freeze([...input.children]) })
      for (const value of [recipe.id, recipe.fieldId, recipe.label]) if (typeof value !== 'string' || xmlCarriableText(value) !== value) unsupported()
      return { kind: 'group', recipe }
    },
    commonDocumentOpen: recipe => ({ kind: 'open', recipe: captureCommonHeader(recipe) }),
    documentClose: () => ({ kind: 'close' }),
    group: unsupported, documentOpen: unsupported, documentContent: unsupported, documentText: unsupported, definitions: unsupported, connector: unsupported, pathArtwork: unsupported,
  }
  const document = lowerPacketDrawing(factory, context)
  const identities = createIdentityTable(source), slab = createGeometrySlab('raw-pixel', identities)
  const operations: LeafOperation[] = [], texts: PixelTextBlock[] = []
  const groups: PacketGroupSpan[] = [], parts: Array<PacketDocument['parts'][number]> = []
  const textIndices = new Map<PixelTextBlock, number>()
  const identity = (fields: ShapeFields | TextFields, parent: number | undefined): number | undefined => {
    if (fields.identity === false) return undefined
    const specified = fields.identity
    if (specified && (specified.from !== undefined || specified.to !== undefined)) unsupported()
    const classNames = specified ? specified.classNames : fields.attributes?.className?.split(' ')
    return identities.intern({ id: specified ? specified.id : fields.id, role: fields.role, ...(parent !== undefined ? { parent } : {}), ...(classNames ? { classNames } : {}) })
  }
  const visit = (token: Token, parent?: number): void => {
    if (token.kind === 'open' || token.kind === 'close') unsupported()
    if (token.kind === 'group') {
      if (parent !== undefined) unsupported()
      const recipe = token.recipe
      const group = identities.intern({ id: recipe.id, role: 'node' })
      const first = operations.length
      let labelOperation: number | undefined
      for (const child of recipe.children) {
        if (child.kind !== 'shape' && child.kind !== 'text') unsupported()
        const at = operations.length
        visit(child, group)
        if (child === recipe.labelChild) {
          if (operations.length !== at + 1 || operations[at]!.kind !== 'prepared-text') unsupported()
          labelOperation = at
        }
      }
      if (labelOperation === undefined) unsupported()
      groups.push(Object.freeze({ owner: group, first, count: operations.length - first, fieldId: recipe.fieldId, start: recipe.start, end: recipe.end, label: recipe.label, labelOperation, labelObligation: recipe.labelObligation }))
      parts.push(Object.freeze({ kind: 'field', index: groups.length - 1 }))
      return
    }
    const fields = token.fields
    const explicitOwner = fields.owner
    const publicIdentity = identity(fields, parent)
    const owner = explicitOwner ? identities.find(explicitOwner.id, explicitOwner.role) ?? identities.intern(explicitOwner) : parent ?? publicIdentity
    if (owner === undefined) unsupported()
    if (fields.identity === false && explicitOwner?.role !== fields.role) unsupported()
    const base = { owner, diagnosticIdentity: { id: fields.id, role: fields.role }, ...(publicIdentity !== undefined ? { identity: publicIdentity } : {}), ...(fields.attributes?.className !== undefined ? { className: fields.attributes.className } : {}), paint: fields.paint }
    if (token.kind === 'shape') {
      const geometry = token.fields.geometry
      if (geometry.kind !== 'rect') unsupported()
      const at = slab.appendBox({ owner, role: 'node', ...rectangleFromSize(geometry.x, geometry.y, geometry.width, geometry.height) })
      operations.push({ ...base, kind: 'rect', primitive: { kind: 'box', index: at }, ...(geometry.rx !== undefined ? { rx: geometry.rx } : {}), ...(geometry.ry !== undefined ? { ry: geometry.ry } : {}) })
    } else {
      const block = token.fields.block!
      let text = textIndices.get(block)
      if (text === undefined) { text = texts.length; texts.push(block); textIndices.set(block, text) }
      const at = slab.appendPoint({ owner, role: 'text-anchor', x: token.fields.x, y: token.fields.y })
      operations.push({ ...base, kind: 'prepared-text', primitive: { kind: 'point', index: at }, text, anchor: token.fields.anchor })
    }
    if (parent === undefined) parts.push(Object.freeze({ kind: 'leaf', index: operations.length - 1 }))
  }
  const open = document.parts[0], close = document.parts.at(-1)
  if (open?.kind !== 'open' || close?.kind !== 'close') unsupported()
  for (let index = 1; index < document.parts.length - 1; index++) visit(document.parts[index]!)
  const recorded: PacketDocument = Object.freeze({ header: open.recipe, list: createLeafPaintList(slab, identities, texts, operations), groups: Object.freeze(groups), parts: Object.freeze(parts) })
  documents.add(recorded)
  return recorded
}

export function recordPacketLeaves(context: RenderContext<PositionedPacketDiagram>, source: string): LeafPaintList<'raw-pixel'> { return recordPacketDocument(context, source).list }
