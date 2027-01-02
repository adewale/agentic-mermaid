import type { PlacementEdgeInput, PlacementNodeInput, PlacementOwner, PlacementTarget } from './target.ts'
import { BasaltInvariantError } from '../../invariant-error.ts'

export interface PlacementNodeRecord {
  readonly input: PlacementNodeInput
  readonly owner: PlacementOwner
  /** Actual createNode insertion point for the legacy compound rosters. */
  readonly compoundFieldOrder?: readonly string[]
  readonly children?: number[]
  readonly edges?: number[]
}
export interface PlacementEdgeRecord {
  readonly input: PlacementEdgeInput
  /** Original semantic edge index, including every hierarchy segment. */
  readonly sourceIndex: number
}
export interface PlacementTopology {
  readonly nodes: readonly PlacementNodeRecord[]
  readonly edges: readonly PlacementEdgeRecord[]
}

/** Request-local authored topology. Handles index these rosters, never the
 * semantic identity table. Geometry is only requested input at this boundary. */
export function createPlacementTopology(): { target: PlacementTarget<number, number>; topology: PlacementTopology } {
  const nodes: PlacementNodeRecord[] = [], edges: PlacementEdgeRecord[] = []
  const node = (at: number): PlacementNodeRecord => {
    const row = nodes[at]
    if (!Number.isSafeInteger(at) || !row) throw new RangeError('Placement node handle is outside this topology')
    return row
  }
  const edge = (at: number): PlacementEdgeRecord => {
    const row = edges[at]
    if (!Number.isSafeInteger(at) || !row) throw new RangeError('Placement edge handle is outside this topology')
    return row
  }
  const target: PlacementTarget<number, number> = {
    createNode(input, owner, compound) { const at = nodes.length; nodes.push({ input, owner, ...(compound ? { compoundFieldOrder: [...new Set([...Object.keys(input), 'children', 'edges'])], children: [], edges: [] } : {}) }); return at },
    createEdge(input, sourceIndex) { const at = edges.length; edges.push({ input, sourceIndex }); return at },
    node(at) { return node(at).input },
    edge(at) { return edge(at).input },
    children(at) { return node(at).children },
    edges(at) { return node(at).edges },
    addChild(parent, child) { node(child); node(parent).children!.push(child) },
    setChildren(parent, children) { for (const child of children) node(child); const roster = node(parent).children!; roster.splice(0, roster.length, ...children) },
    addEdge(parent, child) { edge(child); node(parent).edges!.push(child) },
  }
  return { target, topology: { nodes, edges } }
}

export interface DensePlacementTopology extends PlacementTopology {
  readonly root: number
  readonly ports: readonly { node: number; index: number }[]
  readonly nodePorts: readonly (readonly number[])[]
  /** Shape handles use node handles first, then explicit source ports. */
  readonly sources: readonly (readonly number[])[]
  readonly targets: readonly (readonly number[])[]
}

/** Resolve the authored string frontier once, in the JSON front-end's exact
 * registration order and node-before-port lookup precedence. The solver sees
 * only dense endpoint references; semantic owners remain a separate table. */
export function compilePlacementTopology(topology: PlacementTopology, root: number): DensePlacementTopology {
  const rootRow = topology.nodes[root]
  if (!rootRow || rootRow.owner.kind !== 'root') throw new BasaltInvariantError('Placement root is not a root handle')
  if (rootRow.input.ports?.length) throw new BasaltInvariantError('ELK TypeScript port: graph ports are not implemented yet')
  const ids = new Map<string, number>(), portIds = new Map<string, number>()
  const ports: Array<{ node: number; index: number }> = [], nodePorts: number[][] = []
  nodePorts[root] = []
  const visit = (at: number): void => {
    const node = topology.nodes[at]!
    ids.set(node.input.id, at); nodePorts[at] = []
    for (const [index, port] of (node.input.ports ?? []).entries()) {
      const handle = topology.nodes.length + ports.length
      ports.push({ node: at, index }); nodePorts[at]!.push(handle); portIds.set(port.id, handle)
    }
    for (const child of node.children ?? []) visit(child)
  }
  for (const child of rootRow.children ?? []) visit(child)
  const resolve = (values: readonly string[]): number[] => [...new Set(values.map(id => {
    const handle = ids.get(id) ?? portIds.get(id)
    if (handle === undefined) throw new BasaltInvariantError('Referenced shape does not exist: ' + id)
    return handle
  }))]
  return { ...topology, root, ports, nodePorts, sources: topology.edges.map(row => resolve(row.input.sources)), targets: topology.edges.map(row => resolve(row.input.targets)) }
}
