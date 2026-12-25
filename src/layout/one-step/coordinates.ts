// Cross coordinates for the one-step layout engine by the vendored ELK
// Brandes–Köpf placement (four alignments, balanced), the placement today's
// path runs, fed from the engine's own layers, segments and ports.
//
// ELK's placement reads, of each node, its type, its extent across the flow,
// its layer and its ports' positions and edges; of each edge, its two ports.
// The engine's layers are already in that form, so each call builds those
// fields alone and reads the placed positions back, with no second model of
// the graph kept. ELK works in its own frame, where the cross axis is y.

import type { LayoutEdge, LayoutNode, LayoutPort } from '../../elk-layered/kernel/graph.ts'
import { placeNodes } from '../../elk-layered/kernel/node-placement.ts'

export interface CoordinateItem {
  readonly kind: 'node' | 'dummy' | 'label'
  readonly breadth: number
  readonly layer: number
  x: number
}

export interface CoordinateSegment {
  readonly upper: number
  readonly lower: number
  readonly upperOffset: number
  readonly lowerOffset: number
}

export interface CoordinateSpacing {
  readonly nodeNode: number
  readonly edgeNode: number
  readonly edgeEdge: number
}

/** Places every item across the flow (its `x`, a centre) by Brandes–Köpf,
 * keeping each layer's order. A caption is placed as an edge's dummy, so it
 * keeps an edge's spacing from nodes and other edges. */
export function placeAcross(layers: readonly (readonly number[])[], items: readonly CoordinateItem[], segments: readonly CoordinateSegment[], spacing: CoordinateSpacing): void {
  const shapes = new Map<number, LayoutNode>()
  const shape = (item: number): LayoutNode => {
    let node = shapes.get(item)
    if (node === undefined) {
      const at = items[item]!
      node = { type: at.kind === 'node' ? 'NORMAL' : 'LONG_EDGE', ports: [], margin: { top: 0, bottom: 0, left: 0, right: 0 }, height: at.breadth, rank: at.layer, y: 0, individualSpacings: new Map() } as unknown as LayoutNode
      shapes.set(item, node)
    }
    return node
  }
  const port = (item: number, offset: number): LayoutPort => {
    const node = shape(item)
    const created = { node, y: items[item]!.breadth / 2 + offset, anchorY: 0, incoming: [], outgoing: [] } as unknown as LayoutPort
    node.ports.push(created)
    return created
  }
  const ranked = layers.map(roster => roster.map(shape))
  for (const segment of segments) {
    const source = port(segment.upper, segment.upperOffset), target = port(segment.lower, segment.lowerOffset)
    const edge = { source, target, options: new Map() } as unknown as LayoutEdge
    source.outgoing.push(edge); target.incoming.push(edge)
  }
  const options = new Map<string, string>([
    ['layered.nodePlacement.bk.fixedAlignment', 'BALANCED'],
    ['spacing.nodeNode', String(spacing.nodeNode)],
    ['spacing.edgeNode', String(spacing.edgeNode)],
    ['spacing.edgeEdge', String(spacing.edgeEdge)],
  ])
  placeNodes(ranked, options)
  for (const [item, node] of shapes) items[item]!.x = node.y + items[item]!.breadth / 2
}
