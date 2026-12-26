import { resolvedSubgraphDirections } from '../../../flowchart/subgraph-direction.ts'
import type { MermaidSubgraph } from '../../../types.ts'
import type { RouteStorage } from './model.ts'

/** Translate the actual raw slab subtree. Placed kernel pieces are immutable
 * local-coordinate inputs; extraction rebases them using the moved container. */
function translateSubtree(state: RouteStorage, root: number, dx: number, dy: number): void {
  const { placement, geometry } = state, inside = new Set<number>(), boxes = new Set<number>()
  const visit = (at: number): void => { inside.add(at); boxes.add(placement.nodes[at]!.box); for (const child of placement.nodes[at]!.children ?? []) visit(child) }
  visit(root)
  for (const [at, port] of placement.ports.entries()) if (inside.has(port.node)) {
    boxes.add(port.box)
    const index = state.portPoints[at]!, point = state.point(index)
    state.setAnchorPoint(index, { owner: geometry.points.owner[index]!, role: 'port', x: point.x + dx, y: point.y + dy })
  }
  for (const label of placement.labels) if (inside.has(label.frame)) boxes.add(label.box)
  for (const at of boxes) state.translateBox(at, dx, dy)
}

/**
 * A composite's concurrency regions read in authored order across its flow:
 * left to right in a TB or BT composite, top to bottom in an LR or RL one, as
 * the terminal draws them. Basalt's layered placement does not keep that
 * order. The regions share one layer with no edge between them, so only
 * crossing minimisation places them, and inside an INCLUDE_CHILDREN hierarchy
 * a nested scope takes no model order: the regions fall in the order of
 * random barycentres (official State #16 drew ScrollLock, NumLock, CapsLock).
 * A region moves with its placed subtree (boxes, port points and labels;
 * edge pieces are local to their container and follow it at extraction), so
 * the regions are put back in authored order in the slots placement left,
 * keeping its gaps. Regions an edge from outside reaches into, or that do not
 * lie apart across the flow, keep their placement: moving them would detach
 * that edge.
 *
 * Handles are the placement's: a node is its row in `placement.nodes`, a port
 * `placement.nodes.length` plus its row in `placement.ports`, the space edge
 * sources and targets use.
 */
export function orderRouteConcurrencyRegions(state: RouteStorage): void {
  const { placement, graph } = state, { nodes, edges } = placement
  const byId = new Map<string, number>()
  const index = (at: number): void => { byId.set(nodes[at]!.id, at); for (const child of nodes[at]!.children ?? []) index(child) }
  index(placement.root)
  const directions = resolvedSubgraphDirections(graph)
  // A node's x or y relative to its parent's box, or its width or height.
  const value = (at: number, field: 'x' | 'y' | 'width' | 'height'): number => {
    const node = nodes[at]!, box = state.box(node.box)
    return field === 'width' || field === 'height' ? box[field] : box[field] - (node.parent === undefined ? 0 : state.box(nodes[node.parent]!.box)[field])
  }
  // Whether an edge held outside the subtree reaches a node or port in it, or
  // one held inside reports its pieces relative to a container outside it.
  const reachedFromOutside = (region: number): boolean => {
    const inside = new Set<number>()
    const claim = (at: number): void => {
      inside.add(at)
      for (const port of nodes[at]!.ports) inside.add(nodes.length + port)
      for (const child of nodes[at]!.children ?? []) claim(child)
    }
    claim(region)
    const crosses = (at: number, held: boolean): boolean =>
      (nodes[at]!.edges ?? []).some(edge => held
        ? !inside.has(edges[edge]!.container)
        : edges[edge]!.sources.some(end => inside.has(end)) || edges[edge]!.targets.some(end => inside.has(end)))
      || (nodes[at]!.children ?? []).some(child => crosses(child, held || child === region))
    return crosses(placement.root, false)
  }
  const visit = (sg: MermaidSubgraph): void => {
    for (const child of sg.children) visit(child)
    const regions = sg.children.filter(child => child.concurrencyRegion).map(child => byId.get(child.id))
    if (regions.length < 2 || regions.some(region => region === undefined)) return
    const authored = regions as number[]
    const direction = directions.get(sg.id) ?? graph.direction
    const [at, size] = direction === 'LR' || direction === 'RL' ? ['y', 'height'] as const : ['x', 'width'] as const
    const placed = [...authored].sort((a, b) => value(a, at) - value(b, at))
    if (placed.every((region, i) => region === authored[i])) return
    const gaps = placed.slice(1).map((region, i) => value(region, at) - value(placed[i]!, at) - value(placed[i]!, size))
    if (gaps.some(gap => gap < -1e-6) || authored.some(reachedFromOutside)) return
    let cursor = value(placed[0]!, at)
    authored.forEach((region, i) => {
      const node = nodes[region]!, parent = node.parent === undefined ? 0 : state.box(nodes[node.parent]!.box)[at]
      const delta = cursor + parent - state.box(node.box)[at]
      translateSubtree(state, region, at === 'x' ? delta : 0, at === 'y' ? delta : 0)
      cursor += value(region, size) + (gaps[i] ?? 0)
    })
  }
  for (const sg of graph.subgraphs) visit(sg)
}
