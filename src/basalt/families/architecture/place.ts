import type { MermaidGraph } from '../../../types.ts'
import type { RouteProductionOptions } from '../../graph/produce.ts'
import { withSwimlanePlacement } from '../../swimlane/place.ts'
import type { LayoutGroup } from './shared.ts'

export interface ArchitecturePlacedNode { readonly id: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface ArchitecturePlacement {
  readonly width: number
  readonly height: number
  readonly nodes: readonly ArchitecturePlacedNode[]
  readonly groups: LayoutGroup[]
}

/** ELK placement of the architecture graph on Basalt's slab: the graph
 * placement lifecycle (ELK kernel, bounded candidates, title preference and
 * post-selection text retention) without the original placement facade.
 * Only node and group frames, header heights and the canvas leave it. */
export function placeArchitectureGraph(graph: MermaidGraph, options: RouteProductionOptions): ArchitecturePlacement {
  return withSwimlanePlacement(graph, options, placement => {
    const boxes = placement.geometry.boxes, groups = placement.input.groups
    const frame = (box: number) => ({ x: boxes.x[box]!, y: boxes.y[box]!, width: boxes.width[box]!, height: boxes.height[box]! })
    const group = (at: number): LayoutGroup => ({ ...frame(groups[at]!.box), id: groups[at]!.id, headerHeight: placement.text.groups[at]!.headerHeight, children: groups[at]!.children.map(group) })
    return {
      width: placement.read.width(), height: placement.read.height(),
      nodes: placement.drawing.nodes.map(row => ({ id: row.source.id, ...frame(row.box) })),
      groups: placement.input.groupRoots.map(group),
    }
  })
}
