/** The Block layout on Basalt, and the positioned Block diagram read back
 * from its slab rows: the public layout shape that the layout JSON
 * projection, the agent surfaces, paint certification and the drawing read.
 * Geometry comes only from the slab; authored fields and text blocks come
 * from the model and the placement. */
import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import type { PositionedBlockDiagram } from '../../../block/types.ts'
import { boxOf, pathPoints, pointOf, type PlacedLayout } from '../../kits/placed/layout.ts'
import { admitBlockModel, blockModel, type BlockModel } from './model.ts'
import { placeBlocks, type BlockPlacement } from './place.ts'
import { routeBlocks } from './route.ts'

export interface BlockLayout {
  model: BlockModel
  placement: BlockPlacement
  layout: PlacedLayout
}

/** Internal entry, not wired into the public API: the Block family on
 * Basalt's own stages, from admission through grid placement, routing and
 * fitting, on the slab. */
export function layoutBasaltBlock(ctx: FamilyLayoutContext): BlockLayout {
  return layoutBlockModel(admitBlockModel(ctx))
}

export function layoutBlockModel(model: BlockModel): BlockLayout {
  const placement = placeBlocks(model)
  routeBlocks(model, placement)
  return { model, placement, layout: placement.layout }
}

/** The positioned Block diagram whose geometry is the slab's. */
export function positionedBlockView({ model, placement, layout }: BlockLayout): PositionedBlockDiagram {
  const canvas = boxOf(layout, layout.canvas), band = placement.band
  return {
    model: model.body,
    width: canvas.width,
    height: canvas.height,
    nodes: placement.cells.map((cell, index) => {
      const box = boxOf(layout, layout.boxes[index]!)
      return { id: cell.id, block: cell.block, parentId: cell.parentId, x: box.x, y: box.y, width: box.width, height: box.height, label: cell.label, style: cell.style }
    }),
    edges: model.body.edges.map((edge, index) => ({ ...edge, points: pathPoints(layout, layout.routes[index]!), labelBlock: placement.edgeLabels[index]!, labelPosition: pointOf(layout, layout.captions[index]!) })),
    style: model.style,
    ...(band ? { title: { text: band.text, ...pointOf(layout, layout.title), ...(band.block ? { block: band.block } : {}) } } : {}),
  }
}

/** The Block layout of a parsed body, as `layoutBlockDiagram` takes one; the
 * drift test compares the two. */
export function layoutBlockOnBasalt(body: BlockModel['body'], options?: BlockModel['options'], face?: BlockModel['styleFace'], config?: BlockModel['config']): PositionedBlockDiagram {
  return positionedBlockView(layoutBlockModel(blockModel(body, options, '', face, config)))
}
