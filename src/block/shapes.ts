import type { NodeShape, PositionedNode } from '../types.ts'
import type { PositionedBlock } from './types.ts'

// Block's shape table, shared by the pixel kit (basalt/families/block), the
// renderer and ASCII. Block is laid out on Basalt (layoutBlockOnBasalt).
export const BLOCK_SHAPES: Record<string, NodeShape> = {
  na: 'rectangle',
  square: 'rectangle',
  round: 'rounded',
  circle: 'circle',
  rect_left_inv_arrow: 'asymmetric',
  diamond: 'diamond',
  hexagon: 'hexagon',
  stadium: 'stadium',
  subroutine: 'subroutine',
  cylinder: 'cylinder',
  doublecircle: 'doublecircle',
  lean_right: 'lean-r',
  lean_left: 'lean-l',
  trapezoid: 'trapezoid',
  inv_trapezoid: 'trapezoid-alt',
}
export function blockShapeNode(node: PositionedBlock): PositionedNode {
  return { id: node.id, label: node.block.label ?? node.id, shape: BLOCK_SHAPES[node.block.type ?? 'na'] ?? 'rectangle', x: node.x, y: node.y, width: node.width, height: node.height }
}
