import { escapeAttr, escapeDisplayAttr } from '../../multiline-utils.ts'
import { isSafeActionHref } from '../../output-security.ts'
import { graphDrawingAppearance, renderNode } from '../../renderer.ts'
import type { DrawingFactory, GraphNodeGroupRecipe } from '../../scene/drawing.ts'
import { indentLines } from '../../scene/serialization.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import type { PositionedGraph, PositionedNode, RenderContext } from '../../types.ts'
import type { DiagramColors } from '../../theme.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { createLeafPaintList, writeLeaves, type LeafOperation, type LeafPaintList, type WrittenLeaves } from './leaves.ts'

type ShapeFields = Parameters<DrawingFactory<Token>['shape']>[0]
type TextFields = Parameters<DrawingFactory<Token>['text']>[0]
type Token = { kind: 'shape'; fields: ShapeFields } | { kind: 'text'; fields: TextFields } | { kind: 'group'; recipe: GraphNodeGroupRecipe<Token> }
export interface RecordedGraphNode {
  readonly recipe: Omit<GraphNodeGroupRecipe<never>, 'children' | 'labelChild' | 'frameChild' | 'labelObligation'>
  readonly list: LeafPaintList<'raw-pixel'>
}
export interface WrittenGraphNode {
  readonly svg: string
  readonly leaves: WrittenLeaves
  /** Source diagnostic wrapper id differs from its actually printed data-id. */
  readonly diagnosticIdentity: Readonly<{ id: string; role: 'node' | 'note' }>
  readonly publicIdentity: Readonly<{ id: string; role: 'node' | 'note' }>
  readonly limitations: readonly string[]
}
const recordedNodes = new WeakSet<object>()
function unsupported(): never { throw new TypeError('Graph node writer requires an admitted rectangular shape and prepared text only') }
function absent(input: object, fields: readonly string[]): void {
  for (const field of fields) if ((input as Record<string, unknown>)[field] !== undefined) unsupported()
}
function only(input: object, fields: readonly string[]): void {
  if (Object.keys(input).some(field => !fields.includes(field))) unsupported()
}

/** Invoke the SAME node subproducer as lowerGraphDrawing. Its typed wrapper
 * hook avoids constructing discarded opaque SVG. This is one node subtree,
 * not a graph document: paths, compound shapes, icons and images refuse.
 */
export function recordGraphNode(context: RenderContext<PositionedGraph>, node: PositionedNode, source: string): RecordedGraphNode {
  const factory: DrawingFactory<Token> = {
    shape: fields => ({ kind: 'shape', fields }), text: fields => ({ kind: 'text', fields }),
    graphNodeGroup: recipe => ({ kind: 'group', recipe }),
    group: unsupported, connector: unsupported, pathArtwork: unsupported,
    documentOpen: unsupported, documentContent: unsupported, documentText: unsupported, definitions: unsupported, documentClose: unsupported,
  }
  const { font, style } = graphDrawingAppearance(context)
  const token = renderNode(factory, node, font, style, context.colors, context.resolved.renderOptions.security !== 'strict')
  if (token.kind !== 'group') unsupported()
  const input = token.recipe
  only(input, ['id', 'publicId', 'role', 'className', 'label', 'shape', 'semanticShape', 'href', 'floatingNoteId', 'channels', 'children', 'labelChild', 'frameChild', 'labelObligation'])
  if (input.role !== 'node' && input.role !== 'note') unsupported()
  if (input.channels !== undefined || !/^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/.test(input.className)) unsupported()
  for (const value of [input.id, input.publicId, input.label, input.shape, input.semanticShape, input.href, input.floatingNoteId]) if (value !== undefined && (typeof value !== 'string' || xmlCarriableText(value) !== value)) unsupported()
  if (input.href !== undefined && !isSafeActionHref(input.href)) throw new TypeError('Graph node interaction must be a safe inert href')
  const identities = createIdentityTable(source), slab = createGeometrySlab('raw-pixel', identities)
  const owner = identities.intern({ id: input.publicId, role: input.role, classNames: input.className.split(' ') })
  const operations: LeafOperation[] = [], texts: PixelTextBlock[] = []
  for (const child of input.children) {
    if (child.indent !== 2 || child.node.kind === 'group') unsupported()
    const fields = child.node.fields
    absent(fields, ['visibility', 'conditionalPaint', 'surfaceFragment', 'solidFill', 'overlapGroup', 'channels', 'transform', 'childPaints', 'owner'])
    if (fields.attributes !== undefined) unsupported()
    const identity = fields.identity
    if (identity && (identity.from !== undefined || identity.to !== undefined || identity.classNames !== undefined)) unsupported()
    const publicIdentity = identity === false ? undefined : identities.intern({ id: identity ? identity.id : fields.id, role: fields.role, parent: owner })
    const base = { owner, ...(publicIdentity !== undefined ? { identity: publicIdentity } : {}), diagnosticIdentity: { id: fields.id, role: fields.role }, paint: fields.paint }
    if (child.node.kind === 'shape') {
      const geometry = child.node.fields.geometry
      if (geometry.kind !== 'rect') unsupported()
      only(geometry, ['kind', 'x', 'y', 'width', 'height', 'rx', 'ry'])
      const index = slab.appendBox({ owner, role: 'node', ...rectangleFromSize(geometry.x, geometry.y, geometry.width, geometry.height) })
      operations.push({ ...base, kind: 'rect', primitive: { kind: 'box', index }, ...(geometry.rx !== undefined ? { rx: geometry.rx } : {}), ...(geometry.ry !== undefined ? { ry: geometry.ry } : {}) })
    } else {
      const text = child.node.fields, block = text.block
      absent(text, ['pageFill', 'baselineShift', 'dominantBaseline', 'fontStyle', 'textDecoration', 'spans'])
      if (!block) unsupported()
      for (const key of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (text[key] !== undefined && text[key] !== block[key]) unsupported()
      const index = slab.appendPoint({ owner, role: 'text-anchor', x: text.x, y: text.y })
      operations.push({ ...base, kind: 'prepared-text', primitive: { kind: 'point', index }, text: texts.length, anchor: text.anchor })
      texts.push(block)
    }
  }
  const recipe = Object.freeze({ id: input.id, publicId: input.publicId, role: input.role, className: input.className, label: input.label, shape: input.shape,
    ...(input.semanticShape !== undefined ? { semanticShape: input.semanticShape } : {}), ...(input.href !== undefined ? { href: input.href } : {}), ...(input.floatingNoteId !== undefined ? { floatingNoteId: input.floatingNoteId } : {}) })
  const result = Object.freeze({ recipe, list: createLeafPaintList(slab, identities, texts, operations) })
  recordedNodes.add(result)
  return result
}

/** Direct typed emission at the existing node-subtree boundary. An optional
 * genuine palette resolves common paint values as public finishing does; it
 * does not authorize computed CSS, shadows, glyph ink or viewport claims.
 */
export function writeGraphNode(node: RecordedGraphNode, palette?: DiagramColors): WrittenGraphNode {
  if (!recordedNodes.has(node)) throw new TypeError('Graph writer requires a recorded node')
  const recipe = node.recipe, leaves = writeLeaves(node.list, palette)
  let open = `<g class="${recipe.className}" data-id="${escapeAttr(recipe.publicId)}" data-label="${escapeDisplayAttr(recipe.label)}" data-shape="${escapeAttr(recipe.shape)}"`
  if (recipe.semanticShape) open += ` data-semantic-shape="${escapeAttr(recipe.semanticShape)}"`
  if (recipe.href) open += ` data-href="${escapeAttr(recipe.href)}" role="link" tabindex="0"`
  if (recipe.floatingNoteId !== undefined) open += ` data-floating-note-id="${escapeAttr(recipe.floatingNoteId)}"`
  const svg = [open + ` data-role="${recipe.role}">`, ...leaves.leaves.map(leaf => indentLines(leaf, 2)), '</g>'].join('\n')
  return Object.freeze({ svg, leaves, diagnosticIdentity: Object.freeze({ id: recipe.id, role: recipe.role }), publicIdentity: Object.freeze({ id: recipe.publicId, role: recipe.role }),
    limitations: Object.freeze(['Node subtree only: graph shell, group surfaces, connectors, notes, resources and public finishing are not implemented here.', 'Source declared ownership and diagnostic names are distinct from emitted identity; no complete glyph/ink, CSS visibility, paint or viewport certification is claimed.']) })
}
