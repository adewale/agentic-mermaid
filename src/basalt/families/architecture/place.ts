import type { MermaidGraph } from '../../../types.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { RouteProductionOptions } from '../../graph/prepared-producer.ts'
import { hasDirectedCycle } from '../../graph/place/setup.ts'
import { appendFinalRouteCanvas } from '../../graph/route/canvas.ts'
import { translateRouteOrigin } from '../../graph/route/origin.ts'
import { withFamilyPlacement, withUnroutedPlacement, type UnroutedPlacement } from '../../graph/place-families.ts'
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

// A backward edge may extend the canvas by an arrow margin. Parallel
// tracks and captions also affect the envelope even after Architecture
// replaces the paths. Preserve the full selector for all of these.
function needsRouteEnvelope(graph: MermaidGraph): boolean {
  const pairs = new Map<string, Set<string>>()
  for (const { source, target, label } of graph.edges) {
    if (label) return true
    const seen = pairs.get(source)
    if (seen?.has(target)) return true
    if (seen) seen.add(target)
    else pairs.set(source, new Set([target]))
  }
  return hasDirectedCycle(graph.edges)
}

/** ELK placement of the architecture graph on Basalt's slab: the graph
 * placement lifecycle (ELK kernel, bounded candidates, title preference and
 * post-selection text retention) without the original placement facade.
 * The selected candidate's service, junction and frame boxes become rows of
 * the layout's slab, owned by their identities; header heights and the canvas
 * size leave with them. Nodes without an authored unit (an empty group's
 * body) get no row. */
export function placeArchitectureGraph(graph: MermaidGraph, options: RouteProductionOptions, layout: ArchitectureLayout): ArchitecturePlacement {
  const take = (state: UnroutedPlacement['state'], text: UnroutedPlacement['text'], width: number, height: number): ArchitecturePlacement => {
    const boxes = state.geometry.boxes, groups = state.final.groups
    const row = (owner: number, role: 'node' | 'group', box: number) => layout.slab.appendBox({ owner, role, ...rectangleFromSize(boxes.x[box]!, boxes.y[box]!, boxes.width[box]!, boxes.height[box]!) })
    const group = (at: number): ArchitecturePlacedGroup => ({ id: groups[at]!.id, box: row(layout.owner(groups[at]!.id, 'group'), 'group', groups[at]!.box), headerHeight: text.groups[at]!.headerHeight, children: groups[at]!.children.map(group) })
    const nodes: ArchitecturePlacedNode[] = []
    for (const node of state.drawing.nodes) {
      const owner = layout.slab.identities.find(node.source.id, 'node')
      if (owner !== undefined) nodes.push({ id: node.source.id, box: row(owner, 'node', node.box) })
    }
    return { width, height, nodes, groups: state.final.groupRoots.map(group) }
  }
  if (needsRouteEnvelope(graph) || options.layoutHints || options.layoutSafety === 'strict') {
    return withFamilyPlacement(graph, options, p => take(p.produced.state, p.text, p.read.width(), p.read.height()))
  }
  // Architecture owns final contacts, routing and admission. Retain the
  // placement kernel's relative box adjustments and origin, but stop before
  // building and certifying ordinary connectors that the family discards.
  return withUnroutedPlacement(graph, options, ({ state, text }) => {
    translateRouteOrigin(state, state.setup.layoutPadding, state.setup.style)
    const canvas = appendFinalRouteCanvas(state), boxes = state.geometry.boxes
    return take(state, text, boxes.width[canvas]!, boxes.height[canvas]!)
  }, 'boxes')
}
