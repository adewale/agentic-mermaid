import type { ArchitectureDiagram } from '../architecture/types.ts'
import type { ClassDiagram, ClassNamespace } from '../class/types.ts'
import type { C4Body } from '../c4/types.ts'
import type { ErDiagram } from '../er/types.ts'
import type { BlockBody, Block } from '../block/types.ts'
import type { RequirementBody } from '../requirement/types.ts'
import type { MermaidGraph, MermaidSubgraph } from '../types.ts'

/** Host work budgets. Mermaid source, frontmatter, and Style cannot raise them.
 * `sourceCharacters` counts the authored and the normalized source together,
 * the two copies a render request receipt digests under its 2,000,000-character
 * data budget. */
export const DIAGRAM_WORK_LIMITS = Object.freeze({ nodes: 5_000, edges: 5_000, nesting: 64, sourceCharacters: 2_000_000 })
export type DiagramWorkResource = keyof typeof DIAGRAM_WORK_LIMITS
/** Aggregate budgets of the drawn Scene (SCENE_VALIDATION_LIMITS). A diagram
 * inside the graph budgets can still draw more than they admit. */
export type DrawnSceneResource = 'scenePoints' | 'sceneNodes' | 'sceneTextBytes' | 'sceneSerializationBytes'

const DRAWN_SCENE_LABELS: Readonly<Record<DrawnSceneResource, string>> = Object.freeze({
  scenePoints: 'points', sceneNodes: 'nodes', sceneTextBytes: 'text bytes', sceneSerializationBytes: 'serialized bytes',
})

export class DiagramWorkLimitError extends RangeError {
  readonly code = 'DIAGRAM_WORK_LIMIT'

  readonly resource: DiagramWorkResource | DrawnSceneResource
  readonly requested: number

  /** `withConfiguration`: the source fits alone, but not with the parsed
   * configuration the receipt digests beside it. A drawn-Scene resource
   * carries its own `limit`; `requested` is then the first count over it. */
  constructor(resource: DiagramWorkResource, requested: number, withConfiguration?: boolean)
  constructor(resource: DrawnSceneResource, requested: number, withConfiguration: false, limit: number)
  constructor(resource: DiagramWorkResource | DrawnSceneResource, requested: number, withConfiguration = false, limit?: number) {
    const message = resource in DRAWN_SCENE_LABELS
      ? `the drawn diagram needs more than ${limit} scene ${DRAWN_SCENE_LABELS[resource as DrawnSceneResource]}, the host limit; split the diagram or reduce its nodes and relationships`
      : `${resource === 'sourceCharacters'
        ? `authored plus normalized source of ${requested} characters${withConfiguration ? ', with its configuration,' : ''}`
        : `expanded graph ${resource} ${requested}`} exceeds the host limit of ${DIAGRAM_WORK_LIMITS[resource as DiagramWorkResource]}; split the diagram${resource === 'sourceCharacters' ? '' : ` or reduce its ${resource}`}`
    super(`DIAGRAM_WORK_LIMIT: ${message}`)
    this.name = 'DiagramWorkLimitError'
    this.resource = resource
    this.requested = requested
  }
}

export function assertDiagramWorkLimit(resource: DiagramWorkResource, requested: number): void {
  if (requested > DIAGRAM_WORK_LIMITS[resource]) throw new DiagramWorkLimitError(resource, requested)
}

export function assertRequirementDiagramWork(body: RequirementBody): void {
  assertDiagramWorkLimit('nodes', body.requirements.length + body.elements.length)
  assertDiagramWorkLimit('edges', body.relations.length)
}

/** The implicit Block root and leaf cells do not consume container depth. */
export function assertBlockDiagramWork(body: BlockBody): void {
  assertDiagramWorkLimit('edges', body.edges.length)
  assertDiagramWorkLimit('nodes', body.root.children?.length ?? 0)
  const pending: Array<{ node: Block; depth: number }> = (body.root.children ?? []).map(node => ({ node, depth: 0 }))
  const seen = new Set<Block>([body.root])
  let nodes = 0
  while (pending.length) {
    const { node, depth } = pending.pop()!
    if (seen.has(node)) throw new TypeError('Block children must form a tree without repeated objects')
    seen.add(node)
    const nesting = depth + (node.type === 'composite' ? 1 : 0)
    assertDiagramWorkLimit('nesting', nesting)
    assertDiagramWorkLimit('nodes', ++nodes + pending.length + (node.children?.length ?? 0))
    for (const child of node.children ?? []) pending.push({ node: child, depth: nesting })
  }
}

/** Admit programmatic graphs before recursive conversion, measurement, or layout. */
export function assertMermaidGraphWork(graph: MermaidGraph): void {
  assertDiagramWorkLimit('nodes', graph.nodes.size)
  assertDiagramWorkLimit('edges', graph.edges.length)
  assertDiagramWorkLimit('nodes', graph.nodes.size + graph.subgraphs.length)
  const pending: Array<{ group: MermaidSubgraph; depth: number }> = graph.subgraphs.map(group => ({ group, depth: 1 }))
  const seen = new Set<MermaidSubgraph>()
  let nodes = graph.nodes.size
  while (pending.length) {
    const { group, depth } = pending.pop()!
    if (seen.has(group)) throw new TypeError('Graph groups must form a tree without repeated group objects')
    seen.add(group)
    assertDiagramWorkLimit('nesting', depth)
    assertDiagramWorkLimit('nodes', ++nodes)
    assertDiagramWorkLimit('nodes', nodes + pending.length + group.children.length)
    for (const child of group.children) pending.push({ group: child, depth: depth + 1 })
  }
}

interface LayoutWorkNode {
  children?: readonly LayoutWorkNode[]
  edges?: readonly unknown[]
}

/** Also covers Class/ER and other adapters that construct ELK input directly. */
export function assertLayoutGraphWork(root: LayoutWorkNode): void {
  assertLayoutGraphWorkBy(root, { children: node => node.children, edgeCount: node => node.edges?.length ?? 0 })
}

/** Same ordered work accounting over a producer's actual tree handles. The
 * default adapter returns original nodes, preserving descriptor/Get order. */
export function assertLayoutGraphWorkBy<Node>(root: Node, read: { children(node: Node): readonly Node[] | undefined; edgeCount(node: Node): number }): void {
  assertDiagramWorkLimit('nodes', read.children(root)?.length ?? 0)
  const pending = (read.children(root) ?? []).map(node => ({ node, depth: 1 }))
  const seen = new Set<Node>([root])
  let nodes = 0
  let edges = read.edgeCount(root)
  assertDiagramWorkLimit('edges', edges)
  while (pending.length) {
    const { node, depth } = pending.pop()!
    if (seen.has(node)) throw new TypeError('Layout graph must form a tree without repeated node objects')
    seen.add(node)
    // Leaves consume node work, but only containers add syntactic nesting.
    assertDiagramWorkLimit('nesting', read.children(node) === undefined ? depth - 1 : depth)
    assertDiagramWorkLimit('nodes', ++nodes)
    edges += read.edgeCount(node)
    assertDiagramWorkLimit('edges', edges)
    assertDiagramWorkLimit('nodes', nodes + pending.length + (read.children(node)?.length ?? 0))
    for (const child of read.children(node) ?? []) pending.push({ node: child, depth: depth + 1 })
  }
}

/** Count authored namespaces before Class measurement or recursive ELK conversion. */
export function assertClassDiagramWork(diagram: ClassDiagram): void {
  let nodes = diagram.classes.length + diagram.notes.length
  assertDiagramWorkLimit('nodes', nodes + diagram.namespaces.length)
  assertDiagramWorkLimit('edges', diagram.relationships.length)
  const pending: Array<{ namespace: ClassNamespace; depth: number }> = diagram.namespaces.map(namespace => ({ namespace, depth: 1 }))
  const seen = new Set<ClassNamespace>()
  while (pending.length) {
    const { namespace, depth } = pending.pop()!
    if (seen.has(namespace)) throw new TypeError('Class namespaces must form a tree without repeated namespace objects')
    seen.add(namespace)
    assertDiagramWorkLimit('nesting', depth)
    assertDiagramWorkLimit('nodes', ++nodes + pending.length + namespace.children.length)
    for (const child of namespace.children) pending.push({ namespace: child, depth: depth + 1 })
  }
}

/** ER frames are authored work even when their entities use a flat ELK graph. */
export function assertErDiagramWork(diagram: ErDiagram): void {
  assertFlatGroupWork(diagram.entities.length, diagram.relationships.length, diagram.groups, 'ER')
}

export function assertArchitectureDiagramWork(diagram: ArchitectureDiagram): void {
  assertFlatGroupWork(diagram.services.length + diagram.junctions.length, diagram.edges.length, diagram.groups, 'Architecture')
}

/** C4 lays out relationships and authored direction constraints independently. */
export function assertC4DiagramWork(diagram: C4Body): void {
  assertFlatGroupWork(diagram.elements.length, diagram.relationships.length + diagram.layout.hints.length, diagram.boundaries, 'C4')
  const boundaries = new Set(diagram.boundaries.map(boundary => boundary.id))
  const identities = new Set(boundaries)
  for (const element of diagram.elements) {
    if (identities.has(element.id)) throw new TypeError(`C4 elements and boundaries must have distinct identities: ${element.id}`)
    identities.add(element.id)
  }
  for (const item of [...diagram.elements, ...diagram.boundaries]) {
    if (item.parentId !== undefined && !boundaries.has(item.parentId)) throw new TypeError(`C4 ${item.id} has no boundary parent ${item.parentId}`)
  }
}

function assertFlatGroupWork(leaves: number, edges: number, authoredGroups: readonly { id: string; parentId?: string }[], family: string): void {
  assertDiagramWorkLimit('nodes', leaves + authoredGroups.length)
  assertDiagramWorkLimit('edges', edges)
  const groups = new Map(authoredGroups.map(group => [group.id, group]))
  if (groups.size !== authoredGroups.length) throw new TypeError(`${family} groups must have distinct identities`)
  const depths = new Map<string, number>()
  for (const group of authoredGroups) {
    const path: string[] = []
    const seen = new Set<string>()
    let current: typeof group | undefined = group
    while (current && !depths.has(current.id)) {
      if (seen.has(current.id)) throw new TypeError(`${family} groups must form an acyclic hierarchy`)
      seen.add(current.id)
      path.push(current.id)
      assertDiagramWorkLimit('nesting', path.length)
      current = current.parentId === undefined ? undefined : groups.get(current.parentId)
    }
    let depth = current ? depths.get(current.id)! : 0
    for (const id of path.reverse()) {
      assertDiagramWorkLimit('nesting', ++depth)
      depths.set(id, depth)
    }
  }
}
