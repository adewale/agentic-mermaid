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

/** Each edge's one public id, the name every surface gives it (SVG data-id,
 * certificates, layout JSON, ASCII regions, verify): its authored id when
 * that selects it and no node or group in `held` has it; else its endpoint
 * pair `A->B`, when that selects it; else its occurrence `A->B#k`, k counted
 * per ordered pair in source order. Each id resolves through
 * edgeSelectorIndices to its own edge, so parallel edges and self-loops are
 * never named alike. */
export function edgePublicIds(edges: readonly SelectableEdge[], held: ReadonlySet<string> = NONE_HELD): string[] {
  const indices = edgeSelectorIndices(edges)
  return edgeEndpointSelectors(edges).map((selector, index) => {
    const authored = edges[index]!.id, pair = selector.slice(0, selector.lastIndexOf('#'))
    if (authored && !held.has(authored) && indices.get(authored) === index) return authored
    return selector.endsWith('#0') && !held.has(pair) && indices.get(pair) === index ? pair : selector
  })
}
const NONE_HELD: ReadonlySet<string> = new Set()

/** edgePublicIds for laid-out edges. Occurrences count in source order
 * (`edgeIndex`), even when the layout collected the edges in another order. */
export function positionedEdgePublicIds<E extends SelectableEdge & { edgeIndex?: number }>(edges: readonly E[], held?: ReadonlySet<string>): Map<E, string> {
  const ordered = edges.map((edge, index) => ({ edge, index }))
    .sort((a, b) => (a.edge.edgeIndex ?? a.index) - (b.edge.edgeIndex ?? b.index))
    .map(entry => entry.edge)
  const ids = edgePublicIds(ordered, held)
  return new Map(ordered.map((edge, index) => [edge, ids[index]!]))
}

interface HeldGroup { readonly id: string; readonly children: readonly HeldGroup[] }
const holdGroups = (held: Set<string>, groups: readonly HeldGroup[]): Set<string> => {
  for (const group of groups) { held.add(group.id); holdGroups(held, group.children) }
  return held
}
/** The node and group ids of a parsed graph, which an authored edge id yields to. */
export function graphHeldIds(graph: { readonly nodes: ReadonlyMap<string, unknown>; readonly subgraphs: readonly HeldGroup[] }): Set<string> {
  return holdGroups(new Set(graph.nodes.keys()), graph.subgraphs)
}
/** The node and group ids of a laid-out graph, which an authored edge id yields to. */
export function positionedHeldIds(graph: { readonly nodes: readonly { readonly id: string }[]; readonly groups: readonly HeldGroup[] }): Set<string> {
  return holdGroups(new Set(graph.nodes.map(node => node.id)), graph.groups)
}
