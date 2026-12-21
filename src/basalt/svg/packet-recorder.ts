import type { DrawingFactory } from '../../scene/drawing.ts'
import type { SceneOwner } from '../../scene/ir.ts'
import { lowerPacketDrawing } from '../../packet/renderer.ts'
import type { PositionedPacketDiagram } from '../../packet/types.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import type { RenderContext } from '../../types.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { createLeafPaintList, type LeafOperation, type LeafPaintList } from './leaves.ts'

type ShapeFields = Parameters<DrawingFactory<Token>['shape']>[0]
type TextFields = Parameters<DrawingFactory<Token>['text']>[0]
type Token =
  | { kind: 'shape'; fields: ShapeFields }
  | { kind: 'text'; fields: TextFields }
  | { kind: 'group'; id: string; role: SceneOwner['role']; owner?: SceneOwner; children: readonly Token[] }
  | { kind: 'shell' }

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

/** Recording adapter for the ACTUAL packet producer's current typed leaves.
 * Group shells are not serialized here; ownership is resolved before leaf
 * flattening. This is not a general DrawingFactory adapter: added producer
 * features must be admitted explicitly, never silently omitted.
 */
export function recordPacketLeaves(context: RenderContext<PositionedPacketDiagram>, source: string): LeafPaintList<'raw-pixel'> {
  const factory: DrawingFactory<Token> = {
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
    group(fields) {
      requireAbsent(fields, ['owner', 'visibility', 'transform', 'paint', 'channels'])
      if (fields.close !== '</g>' || fields.join !== undefined && fields.join !== '\n') unsupported()
      // Packet's fixed group shell supplies only inert field metadata. Refuse
      // unexpected shell semantics without admitting arbitrary group markup.
      if (!/^<g data-id="[^"<>]*" data-field-id="[^"<>]*" data-start="\d+" data-end="\d+" data-field-label="[^"<>]*">$/.test(fields.open)) unsupported()
      return { kind: 'group', id: fields.id, role: fields.role, children: Object.freeze(fields.children.map(child => child.node)) }
    },
    documentOpen: () => ({ kind: 'shell' }), documentClose: () => ({ kind: 'shell' }),
    documentContent: unsupported, documentText: unsupported, definitions: unsupported, connector: unsupported, pathArtwork: unsupported,
  }
  const document = lowerPacketDrawing(factory, context)
  const identities = createIdentityTable(source), slab = createGeometrySlab('raw-pixel', identities)
  const operations: LeafOperation[] = [], texts: PixelTextBlock[] = []
  const textIndices = new Map<PixelTextBlock, number>()
  const identity = (fields: ShapeFields | TextFields, parent: number | undefined): number | undefined => {
    if (fields.identity === false) return undefined
    const specified = fields.identity
    if (specified && (specified.from !== undefined || specified.to !== undefined)) unsupported()
    const classNames = specified ? specified.classNames : fields.attributes?.className?.split(' ')
    return identities.intern({ id: specified ? specified.id : fields.id, role: fields.role, ...(parent !== undefined ? { parent } : {}), ...(classNames ? { classNames } : {}) })
  }
  const visit = (token: Token, parent?: number): void => {
    if (token.kind === 'shell') return
    if (token.kind === 'group') {
      const group = identities.intern({ id: token.id, role: token.role, ...(parent !== undefined ? { parent } : {}) })
      for (const child of token.children) visit(child, group)
      return
    }
    const fields = token.fields
    const explicitOwner = fields.owner
    const publicIdentity = identity(fields, parent)
    const owner = explicitOwner ? identities.find(explicitOwner.id, explicitOwner.role) ?? identities.intern(explicitOwner) : parent ?? publicIdentity
    if (owner === undefined) unsupported()
    if (fields.identity === false && explicitOwner?.role !== fields.role) unsupported()
    const base = { owner, ...(publicIdentity !== undefined ? { identity: publicIdentity } : {}), ...(fields.attributes?.className !== undefined ? { className: fields.attributes.className } : {}), paint: fields.paint }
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
  }
  for (const part of document.parts) visit(part)
  return createLeafPaintList(slab, identities, texts, operations)
}
