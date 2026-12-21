import type { ElkExtendedEdge, ElkLabel, ElkNode, ElkPort, LayoutOptions } from 'elkjs'

/** Authored placement inputs, never a positioned output tree. Individual
 * records can feed the existing JSON frontend or flat direct kernel handles. */
export interface PlacementNodeInput {
  id: string
  x?: number
  y?: number
  width?: number
  height?: number
  layoutOptions?: LayoutOptions
  individualSpacings?: Record<string, string>
  labels?: ElkLabel[]
  ports?: ElkPort[]
}
export interface PlacementEdgeInput extends ElkExtendedEdge {
  hierarchySegment?: { edgeIndex: number; order: number }
}
export type PlacementOwner =
  | { kind: 'root' }
  | { kind: 'node' | 'group'; id: string }
  | { kind: 'empty-body'; group: string }

/** Mutable only while the existing authored-input rules run. A direct target
 * keeps ordered handle rosters separately from its flat scalar input records. */
export interface PlacementTarget<Node, Edge> {
  createNode(input: PlacementNodeInput, owner: PlacementOwner, compound?: boolean): Node
  createEdge(input: PlacementEdgeInput, sourceIndex: number): Edge
  node(node: Node): PlacementNodeInput
  edge(edge: Edge): PlacementEdgeInput
  children(node: Node): Node[] | undefined
  edges(node: Node): Edge[] | undefined
  addChild(parent: Node, child: Node): void
  setChildren(parent: Node, children: Node[]): void
  addEdge(parent: Node, edge: Edge): void
}

/** The default producer still builds its original tree directly; there is no
 * intermediate flat request or extra geometry copy on this path. */
export const elkPlacementTarget: PlacementTarget<ElkNode, ElkExtendedEdge> = {
  createNode(input, _owner, compound) {
    const node: ElkNode = input
    if (compound) { node.children = []; node.edges = [] }
    return node
  },
  createEdge(input) { return input },
  node(node) { return node },
  edge(edge) { return edge },
  children(node) { return node.children },
  edges(node) { return node.edges },
  addChild(parent, child) { parent.children!.push(child) },
  setChildren(parent, children) { parent.children = children },
  addEdge(parent, edge) { parent.edges!.push(edge) },
}


/** The existing unconnected-leaf producer's exact outer-size arithmetic. */
export function singleLeafOuterSize(width: number, height: number, padding: number): { width: number; height: number } {
  return { width: width + 2 * padding, height: height + 2 * padding }
}
