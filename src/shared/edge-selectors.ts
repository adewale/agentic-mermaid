interface SelectableEdge {
  source: string
  target: string
  id?: string
}

/** Endpoint occurrences are counted per ordered pair, never by graph index. */
export function edgeEndpointSelectors(edges: readonly SelectableEdge[]): string[] {
  const occurrences = new Map<string, number>()
  return edges.map(edge => {
    const pair = `${edge.source}->${edge.target}`
    const occurrence = occurrences.get(pair) ?? 0
    occurrences.set(pair, occurrence + 1)
    return `${pair}#${occurrence}`
  })
}

/** Authored identities take precedence over generated selectors, and an
 * occurrence selector `A->B#k` over an alias `A->B`. A node id may end in
 * `#<digits>`, so the alias of the pair A->`B#1` is spelled like the second
 * A->B edge's selector; that spelling selects the second A->B edge. Occurrence
 * selectors are unique: the digits after the last `#` are the occurrence. */
export function edgeSelectorIndices(edges: readonly SelectableEdge[]): Map<string, number> {
  const indices = new Map<string, number>(), selectors = edgeEndpointSelectors(edges)
  selectors.forEach((selector, index) => indices.set(selector, index))
  selectors.forEach((selector, index) => {
    const alias = selector.slice(0, -2)
    if (selector.endsWith('#0') && !indices.has(alias)) indices.set(alias, index)
  })
  // Match the first authored identity, as mutation historically does, even
  // when another edge's generated alias has the same spelling.
  for (let index = edges.length - 1; index >= 0; index--) {
    const id = edges[index]!.id
    if (id) indices.set(id, index)
  }
  return indices
}

/** The ids that nodes and groups hold, which an authored edge id yields to. */
export interface HeldIds { readonly nodes: Iterable<string>; readonly groups: Iterable<string> }

/** Each edge's one public id, the name every surface gives it (SVG data-id,
 * certificates, layout JSON, ASCII regions, verify): its authored id when
 * that selects it and no node or group holds it; else its endpoint pair
 * `A->B`, when that selects it; else its occurrence `A->B#k`, k counted per
 * ordered pair in source order. Each id resolves through edgeSelectorIndices
 * to its own edge, so no two edges are named alike. A surface reads these
 * through graphEdgePublicIds or positionedGraphEdgePublicIds, or Basalt's
 * edge rows, which hold them; none spells the rule again. */
export function edgePublicIds(edges: readonly SelectableEdge[], ids: HeldIds): string[] {
  const indices = edgeSelectorIndices(edges), held = new Set([...ids.nodes, ...ids.groups])
  return edgeEndpointSelectors(edges).map((selector, index) => {
    const authored = edges[index]!.id, pair = selector.slice(0, selector.lastIndexOf('#'))
    if (authored && !held.has(authored) && indices.get(authored) === index) return authored
    return selector.endsWith('#0') && !held.has(pair) && indices.get(pair) === index ? pair : selector
  })
}

interface HeldGroup { readonly id: string; readonly children: readonly HeldGroup[] }
function* groupIds(groups: readonly HeldGroup[]): Generator<string> {
  for (const group of groups) { yield group.id; yield* groupIds(group.children) }
}

/** The public ids of a parsed graph's edges, in source order. */
export function graphEdgePublicIds(graph: { readonly edges: readonly SelectableEdge[]; readonly nodes: ReadonlyMap<string, unknown>; readonly subgraphs: readonly HeldGroup[] }): string[] {
  return edgePublicIds(graph.edges, { nodes: graph.nodes.keys(), groups: groupIds(graph.subgraphs) })
}

/** The public ids of a laid-out graph's edges. Occurrences count in source
 * order (`edgeIndex`), even when the layout collected the edges in another
 * order. */
export function positionedGraphEdgePublicIds<E extends SelectableEdge & { edgeIndex?: number }>(graph: { readonly edges: readonly E[]; readonly nodes: readonly { readonly id: string }[]; readonly groups: readonly HeldGroup[] }): Map<E, string> {
  const ordered = graph.edges.map((edge, index) => ({ edge, index }))
    .sort((a, b) => (a.edge.edgeIndex ?? a.index) - (b.edge.edgeIndex ?? b.index))
    .map(entry => entry.edge)
  const ids = edgePublicIds(ordered, { nodes: graph.nodes.map(node => node.id), groups: groupIds(graph.groups) })
  return new Map(ordered.map((edge, index) => [edge, ids[index]!]))
}
