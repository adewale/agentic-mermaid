import { resolvedSubgraphDirections } from '../../../flowchart/subgraph-direction.ts'
import type { MermaidGraph, MermaidSubgraph } from '../../../types.ts'

export interface ConcurrencyRegionAccess<Node, Edge> {
  id(node: Node): string
  children(node: Node): readonly Node[]
  ports(node: Node): readonly string[]
  edges(node: Node): readonly Edge[]
  container(edge: Edge): string | undefined
  ends(edge: Edge): readonly string[]
  value(node: Node, field: 'x' | 'y' | 'width' | 'height'): number
  setAxis(node: Node, axis: 'x' | 'y', value: number): void
}

/**
 * A composite's concurrency regions read in authored order across its flow:
 * left to right in a TB or BT composite, top to bottom in an LR or RL one, as
 * the terminal draws them. ELK does not keep that order. The regions share
 * one layer with no edge between them, so only crossing minimisation places
 * them, and inside an INCLUDE_CHILDREN hierarchy a nested scope cannot take
 * a model order (ELK's importer gives it no model-order count, so the option
 * throws): the regions fall in the order of random barycentres (official
 * State #16 drew ScrollLock, NumLock, CapsLock). A region moves with its
 * ELK subtree, whose positions and edge sections are relative to it, so the
 * regions are put back in authored order in the slots ELK left, keeping its
 * gaps. Regions an edge from outside reaches into, or that do not lie apart
 * across the flow, keep ELK's placement: moving them would detach that edge.
 */
export function orderPlacementConcurrencyRegions<Node, Edge>(elkResult: Node, graph: MermaidGraph, access: ConcurrencyRegionAccess<Node, Edge>): void {
  const elkNodes = new Map<string, Node>()
  const index = (node: Node): void => { elkNodes.set(access.id(node), node); for (const child of access.children(node)) index(child) }
  index(elkResult)
  const directions = resolvedSubgraphDirections(graph)
  // Whether an edge held outside the subtree reaches a node or port in it, or
  // one held inside reports its sections relative to a container outside it.
  const reachedFromOutside = (region: Node): boolean => {
    const inside = new Set<string>()
    const claim = (node: Node): void => {
      inside.add(access.id(node))
      for (const port of access.ports(node)) inside.add(port)
      for (const child of access.children(node)) claim(child)
    }
    claim(region)
    const crosses = (node: Node, held: boolean): boolean =>
      (access.edges(node)).some(edge => held
        ? access.container(edge) !== undefined && !inside.has(access.container(edge)!)
        : access.ends(edge).some(end => inside.has(end)))
      || (access.children(node)).some(child => crosses(child, held || child === region))
    return crosses(elkResult, false)
  }
  const visit = (sg: MermaidSubgraph): void => {
    for (const child of sg.children) visit(child)
    const regions = sg.children.filter(child => child.concurrencyRegion).map(child => elkNodes.get(child.id))
    if (regions.length < 2 || regions.some(region => region === undefined)) return
    const authored = regions as Node[]
    const direction = directions.get(sg.id) ?? graph.direction
    const [at, size] = direction === 'LR' || direction === 'RL' ? ['y', 'height'] as const : ['x', 'width'] as const
    const placed = [...authored].sort((a, b) => access.value(a, at) - access.value(b, at))
    if (placed.every((region, i) => region === authored[i])) return
    const gaps = placed.slice(1).map((region, i) => access.value(region, at) - access.value(placed[i]!, at) - access.value(placed[i]!, size))
    if (gaps.some(gap => gap < -1e-6) || authored.some(reachedFromOutside)) return
    let cursor = access.value(placed[0]!, at)
    authored.forEach((region, i) => {
      access.setAxis(region, at, cursor)
      cursor += access.value(region, size) + (gaps[i] ?? 0)
    })
  }
  for (const sg of graph.subgraphs) visit(sg)
}
