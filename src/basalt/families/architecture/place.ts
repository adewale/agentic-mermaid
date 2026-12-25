import type { MermaidGraph } from '../../../types.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { RouteProductionOptions } from '../../graph/prepared-producer.ts'
import { withFamilyPlacement } from '../../graph/place-families.ts'
import type { ArchitectureLayout } from './positioned.ts'

/** A placed node's box row in the layout's slab. */
export interface ArchitecturePlacedNode { readonly id: string; readonly box: number }
/** A placed frame's box row, measured header height and nested frames. */
export interface ArchitecturePlacedGroup { readonly id: string; readonly box: number; readonly headerHeight: number | undefined; readonly children: readonly ArchitecturePlacedGroup[] }
export interface ArchitecturePlacement {
  readonly width: number
  readonly height: number
  readonly nodes: readonly ArchitecturePlacedNode[]
  readonly groups: readonly ArchitecturePlacedGroup[]
}

/** ELK placement of the architecture graph on Basalt's slab: the graph
 * placement lifecycle (ELK kernel, bounded candidates, title preference and
 * post-selection text retention) without the original placement facade.
 * The selected candidate's service, junction and frame boxes become rows of
 * the layout's slab, owned by their identities; header heights and the canvas
 * size leave with them. Nodes without an authored unit (an empty group's
 * body) get no row. */
export function placeArchitectureGraph(graph: MermaidGraph, options: RouteProductionOptions, layout: ArchitectureLayout): ArchitecturePlacement {
  return withFamilyPlacement(graph, options, placement => {
    const boxes = placement.geometry.boxes, groups = placement.input.groups
    const row = (owner: number, role: 'node' | 'group', box: number) => layout.slab.appendBox({ owner, role, ...rectangleFromSize(boxes.x[box]!, boxes.y[box]!, boxes.width[box]!, boxes.height[box]!) })
    const group = (at: number): ArchitecturePlacedGroup => ({ id: groups[at]!.id, box: row(layout.owner(groups[at]!.id, 'group'), 'group', groups[at]!.box), headerHeight: placement.text.groups[at]!.headerHeight, children: groups[at]!.children.map(group) })
    const nodes: ArchitecturePlacedNode[] = []
    for (const node of placement.drawing.nodes) {
      const owner = layout.slab.identities.find(node.source.id, 'node')
      if (owner !== undefined) nodes.push({ id: node.source.id, box: row(owner, 'node', node.box) })
    }
    return { width: placement.read.width(), height: placement.read.height(), nodes, groups: placement.input.groupRoots.map(group) }
  })
}
