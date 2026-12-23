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
