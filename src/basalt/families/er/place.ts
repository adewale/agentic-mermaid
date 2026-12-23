/** er placement on Basalt's slab: entity tables sized from their measured
 * text, the cardinality reach reserved between layers, one ELK solve through
 * Basalt's direct kernel, and the entity boxes and relationship routes read
 * off the solve into the slab. Moved from src/er/layout.ts
 * (measureErEntities, buildErElkGraph). */
import type { LayoutOptions } from 'elkjs'
import { erCardinalityEnvelope } from '../../../er/cardinality-geometry.ts'
import { ErRouteGeometryError } from '../../../er/errors.ts'
import type { ErAttribute } from '../../../er/types.ts'
import { erCommentText } from '../../../er/text.ts'
import { directionToElk } from '../../../layout/backend.ts'
import { measureRenderStage } from '../../../render-stages.ts'
import { type DisplayTextInput, resolveLabelContent } from '../../../shared/display-text.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { measuredText, type MeasuredTextTable } from '../../../shared/measured-text.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { GeometrySlab } from '../../core/geometry.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { placeGraph } from '../../graph/place/direct.ts'
import { compilePlacementTopology, createPlacementTopology } from '../../graph/place/topology.ts'
import { erCharge, erRelationshipBlock, erRelationshipStyle, type ErWork } from './labels.ts'
import { ER_METRICS as M, type ErModel } from './model.ts'

export function erHeaderBlock(table: MeasuredTextTable, text: DisplayTextInput, style: ResolvedRenderStyle): PixelTextBlock {
  return measuredText(table, text, { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing })
}
export function erGroupBlock(table: MeasuredTextTable, text: DisplayTextInput, style: ResolvedRenderStyle): PixelTextBlock {
  return measuredText(table, text, { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing })
}
export function erAttributeBlocks(table: MeasuredTextTable, attr: ErAttribute) {
  const mono = { display: 'literal' as const, fontSize: M.attrFontSize, fontWeight: M.attrFontWeight, monospace: true }
  return {
    type: measuredText(table, attr.type, mono), name: measuredText(table, attr.name, mono),
    keys: measuredText(table, attr.keys.join(','), { display: 'literal', fontSize: 9, fontWeight: 600 }),
    ...(attr.comment ? { comment: erCommentBlock(table, attr) } : {}),
  }
}
function erCommentBlock(table: MeasuredTextTable, attr: ErAttribute): PixelTextBlock {
  return measuredText(table, erCommentText(attr.comment!, attr.commentContent), { display: 'literal', fontSize: M.attrFontSize, fontWeight: 400 })
}
export function erEmptyAttributeBlock(table: MeasuredTextTable): PixelTextBlock {
  return measuredText(table, '<i>(no attributes)</i>', { fontSize: M.attrFontSize, fontWeight: M.attrFontWeight })
}
export const ER_COMMENT_GAP = 12
/** Width of an entity's comment column, 0 when no attribute has one. */
export function erCommentColumnWidth(table: MeasuredTextTable, attributes: readonly ErAttribute[]): number {
  const widths = attributes.map(attr => attr.comment ? erCommentBlock(table, attr).width : 0)
  const widest = Math.max(0, ...widths)
  return widest > 0 ? widest + ER_COMMENT_GAP : 0
}

/** Measured table size by entity id. */
export type EntitySizeMap = Map<string, { width: number; height: number; headerHeight: number }>
export function measureErEntities(model: ErModel): EntitySizeMap {
  const { diagram, style, text } = model, sizes: EntitySizeMap = new Map()
  for (const entity of diagram.entities) {
    const labelBlock = erHeaderBlock(text, resolveLabelContent(entity.label, entity.labelContent), style)
    let maxAttrW = entity.attributes.length === 0 ? erEmptyAttributeBlock(text).width : 0
    const commentColumn = erCommentColumnWidth(text, entity.attributes)
    for (const attr of entity.attributes) {
      const blocks = erAttributeBlocks(text, attr)
      const keySlot = attr.keys.length ? blocks.keys.width + 14 : 0
      const w = blocks.type.width + blocks.name.width + keySlot + ER_COMMENT_GAP + commentColumn
      if (w > maxAttrW) maxAttrW = w
    }
    const width = Math.max(M.minWidth, labelBlock.width + style.nodePaddingX * 2, maxAttrW + Math.max(8, style.nodePaddingX) * 2)
    const headerHeight = Math.max(M.headerHeight, labelBlock.height + style.nodePaddingY * 2)
    sizes.set(entity.id, { width, height: headerHeight + Math.max(entity.attributes.length, 1) * M.rowHeight, headerHeight })
  }
  return sizes
}

/** The ELK solve on the slab: one box per placed entity (in solve order) and
 * one route path per relationship ELK routed. */
export interface ErKernelPlacement {
  slab: GeometrySlab<'raw-pixel'>
  width: number
  height: number
  /** Entity ids and their slab boxes, in the solve's child order. */
  entities: Array<{ id: string; box: number }>
  /** Route path rows by relationship index; absent when ELK routed none. */
  routes: Map<number, number>
}

/** Read a path row back as its points. */
export function pathPoints(slab: GeometrySlab<'raw-pixel'>, path: number): Array<{ x: number; y: number }> {
  const start = slab.paths.pointStart[path]!, count = slab.paths.pointCount[path]!, points: Array<{ x: number; y: number }> = []
  for (let i = 0; i < count; i++) points.push({ x: slab.points.x[start + i]!, y: slab.points.y[start + i]! })
  return points
}

/** Entities sized for their incidences' cardinality ink, laid out by ELK
 * layered (no compounds: frames are derived after placement). */
export function placeEr(model: ErModel, sizes: EntitySizeMap, work: ErWork): ErKernelPlacement {
  const { diagram, options, style, styleFace } = model
  // Cardinalities are real endpoint ink, unlike ELK's zero-sized ports:
  // reserve their normal reach between layers and their face capacity.
  let markerClearance = 0
  const spans = new Map<string, number>()
  for (const rel of diagram.relationships) {
    const role = erRelationshipStyle(rel, styleFace)
    for (const [id, cardinality] of [[rel.entity1, rel.cardinality1], [rel.entity2, rel.cardinality2]] as const) {
      erCharge(work, 12)
      const bound = erCardinalityEnvelope(cardinality, style.lineWidth)
      if (!bound) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      markerClearance = Math.max(markerClearance, bound.right + (role?.bendRadius ?? style.edgeBendRadius) + (role?.lineWidth ?? style.lineWidth) / 2)
      if (sizes.has(id)) spans.set(id, (spans.get(id) ?? 0) + bound.bottom - bound.y + style.lineWidth + .25)
    }
  }
  const rootOptions: LayoutOptions = {
    'elk.algorithm': 'layered',
    'elk.direction': directionToElk(diagram.direction ?? 'LR'),
    'elk.spacing.nodeNode': String(options.nodeSpacing ?? M.nodeSpacing),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(options.layerSpacing ?? M.layerSpacing),
    'elk.padding': `[top=${M.padding},left=${M.padding},bottom=${M.padding},right=${M.padding}]`,
    'elk.edgeRouting': 'ORTHOGONAL',
    // ELK's default 10px already holds the ink when it is wide enough.
    ...(markerClearance > 10 ? { 'elk.layered.spacing.edgeNodeBetweenLayers': String(markerClearance) } : {}),
    'elk.edgeLabels.placement': 'CENTER',
  }
  const { target, topology } = createPlacementTopology()
  const root = target.createNode({ id: 'root', layoutOptions: rootOptions }, { kind: 'root' }, true)
  for (const entity of diagram.entities) {
    const size = sizes.get(entity.id)!, span = (spans.get(entity.id) ?? 0) + 2 * Math.max(8, style.cornerRadius ?? 0)
    erCharge(work)
    target.addChild(root, target.createNode({ id: entity.id, width: Math.max(size.width, span), height: Math.max(size.height, span) }, { kind: 'node', id: entity.id }))
  }
  const entityIds = new Set(diagram.entities.map(entity => entity.id))
  for (const [index, rel] of diagram.relationships.entries()) {
    if (!entityIds.has(rel.entity1) || !entityIds.has(rel.entity2)) continue
    const edge: Parameters<typeof target.createEdge>[0] = { id: `e${index}`, sources: [rel.entity1], targets: [rel.entity2] }
    if (rel.label) {
      const metrics = erRelationshipBlock(model.text, rel, style, styleFace)
      edge.labels = [{ text: metrics.text, width: metrics.width + 8, height: metrics.height + 6 }]
    }
    target.addEdge(root, target.createEdge(edge, index))
  }
  const slab = createGeometrySlab('raw-pixel', model.identities)
  const result: ErKernelPlacement = { slab, width: 0, height: 0, entities: [], routes: new Map() }
  const dense = compilePlacementTopology(topology, root)
  const canvas = model.identities.intern({ id: 'er-canvas', role: 'chrome' })
  const entityIndex = new Map(diagram.entities.map((entity, index) => [entity.id, index]))
  const placed = measureRenderStage('elk', () => placeGraph(dense, { identities: model.identities, root: canvas, edges: model.relationOwners }))
  const grid = placed.geometry.boxes
  result.width = grid.width[placed.nodes[root]!.box]! / 128
  result.height = grid.height[placed.nodes[root]!.box]! / 128
  for (const child of placed.nodes[root]!.children ?? []) {
    const node = placed.nodes[child]!, box = node.box
    result.entities.push({ id: node.id, box: slab.appendBox({ owner: model.entityOwners[entityIndex.get(node.id)!]!, role: 'node', ...rectangleFromSize(grid.x[box]! / 128, grid.y[box]! / 128, grid.width[box]! / 128, grid.height[box]! / 128) }) })
  }
  for (const at of placed.nodes[root]!.edges ?? []) {
    const edge = placed.edges[at]!, index = dense.edges[at]!.sourceIndex, owner = model.relationOwners[index]!, pointStart = slab.points.length
    if (edge.path === undefined) { result.routes.set(index, slab.appendPath({ owner, pointStart, pointCount: 0 })); continue }
    const start = placed.geometry.paths.pointStart[edge.path]!, count = placed.geometry.paths.pointCount[edge.path]!
    for (let i = 0; i < count; i++) slab.appendPoint({ owner, role: 'route', x: placed.geometry.points.x[start + i]! / 128, y: placed.geometry.points.y[start + i]! / 128 })
    result.routes.set(index, slab.appendPath({ owner, pointStart, pointCount: count }))
  }
  return result
}
