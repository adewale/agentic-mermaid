import { expect, test } from 'bun:test'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { placeRouteStateNotes } from '../basalt/graph/route/notes.ts'
import { appendFinalRouteCanvas } from '../basalt/graph/route/canvas.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { rectangleFromEdges, rectangleFromSize } from '../shared/rectangle.ts'
import { labelRectangle } from '../shared/edge-label-geometry.ts'
import type { MermaidGraph } from '../types.ts'

function routeSource(source: string, alter?: (graph: MermaidGraph) => void): RouteStorage {
  let selected: RouteStorage | undefined
  withGraphPlacementInputObserver(event => {
    if (selected) return
    alter?.(event.graph)
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => {
      for (const group of values) {
        const at = identities.intern({ id: group.id, role: 'group', parent })
        for (const id of group.nodeIds) parents.set(id, at)
        groups(group.children, at)
      }
    }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    selected = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (!selected) throw new Error('Source did not execute real direct placement')
  return selected
}


const simple = 'flowchart LR\nA --> B'
function finalBox(state: RouteStorage) { return state.box(appendFinalRouteCanvas(state)) }

test('empty, singleton and ordinary requests retain the original placement canvas as their lower bound', () => {
  for (const source of ['flowchart TD', 'flowchart TD\nA', simple]) {
    const state = routeSource(source), root = state.placement.nodes[state.placement.root]!, seed = state.placement.geometry.boxes
    const before = { width: seed.width[root.box]! / 128, height: seed.height[root.box]! / 128 }, boxCount = state.geometry.boxes.owner.length
    const at = appendFinalRouteCanvas(state), frame = state.box(at)
    expect(frame.width).toBeGreaterThanOrEqual(before.width)
    expect(frame.height).toBeGreaterThanOrEqual(before.height)
    expect(frame.x).toBe(0)
    expect(frame.y).toBe(0)
    expect(state.geometry.boxes.owner[at]).toBe(root.owner)
    expect(state.geometry.boxes.role[at]).toBe('region')
    expect(at).toBe(boxCount)
    expect(state.placement.geometry.boxes.width[root.box]).toBe(before.width * 128)
  }
})

test('current node supports enlarge the canvas with the original corner-size-padding arithmetic', () => {
  const state = routeSource(simple), node = state.nodes[0]!
  state.geometry.setBox(node.box, { owner: node.owner, role: state.geometry.boxes.role[node.box]!, ...rectangleFromSize(1000.125, 2000.25, 20.5, 30.75) })
  expect(finalBox(state)).toEqual(rectangleFromSize(0, 0, 1060.625, 2071))
})

test('nested group bounds derive current edges rather than substituting authoritative slab corners', () => {
  const state = routeSource('flowchart LR\nsubgraph outer\nsubgraph inner\nA --> B\nend\nend'), group = state.groups.find(group => group.source.id === 'inner')!
  const frame = rectangleFromEdges(-1e16, -1e16, 1024.2, 2048.3)
  expect(frame.x + frame.width).toBe(1024)
  expect(frame.y + frame.height).toBe(2048)
  state.geometry.setBox(group.box, { owner: group.owner, role: 'group', ...frame })
  expect(finalBox(state)).toEqual(rectangleFromSize(0, 0, 1064, 2088))
})

test('invisible route points still expand the canvas with arrow margin and only active spans count', () => {
  const invisible = routeSource('flowchart LR\nA ~~~ B')
  expect(invisible.edges[0]!.presentation.style).toBe('invisible')
  invisible.setRoute(0, [{ x: 0, y: 0 }, { x: 1200.25, y: 1800.5 }])
  expect(finalBox(invisible)).toEqual(rectangleFromSize(0, 0, 1248.25, 1848.5))
  const retired = routeSource(simple), edge = retired.edges[0]!
  retired.setRoute(0, [{ x: 0, y: 0 }, { x: 1e6, y: 1e6 }, { x: 2e6, y: 2e6 }])
  const oldStart = retired.geometry.paths.pointStart[edge.path]!
  retired.setRoute(0, [{ x: 0, y: 0 }, { x: 400.25, y: 500.5 }])
  expect(retired.geometry.points.active[oldStart + 2]).toBe(0)
  expect(finalBox(retired)).toEqual(rectangleFromSize(0, 0, 448.25, 548.5))
})

test('prepared pills preserve both legacy anchor floors and genuinely wider measured support', () => {
  const short = routeSource('flowchart LR\nA -->|x| B')
  short.setLabel(0, { x: 500, y: 600 })
  expect(finalBox(short)).toEqual(rectangleFromSize(0, 0, 600, 660))
  const long = routeSource('flowchart LR\nA -->|A much longer retained caption with a genuinely wider prepared footprint| B'), edge = long.edges[0]!
  long.setLabel(0, { x: 1500, y: 1600 })
  const pill = labelRectangle({ ...edge.presentation, labelBlock: edge.labelBlock, labelPosition: long.point(long.edges[0]!.label!) }, long.setup.style)
  if (!pill) throw new Error('Missing genuine prepared pill')
  expect(pill.right).toBeGreaterThan(1560)
  const frame = finalBox(long)
  expect(frame.width).toBe(pill.right + 40)
  expect(frame.width).toBeGreaterThan(1600)
  expect(frame.height).toBeGreaterThanOrEqual(1660)
})

test('actual placed notes contribute their frames without promoting anchors or leader ink into canvas facts', () => {
  const state = routeSource('stateDiagram-v2\nA --> B\nnote left of A : note')
  placeRouteStateNotes(state, 0, 18)
  const note = state.notes[0]!
  state.setNoteBox(0, rectangleFromSize(1500.125, 1600.25, 20, 30))
  // The final canvas authority uses the note frame. Stale later-edited ink is
  // deliberately not certified by publishing that layout-support frame.
  state.setNoteAnchor(0, { x: 1e6, y: 1e6 })
  state.setNoteLeader(0, [{ x: 0, y: 0 }, { x: 2e6, y: 2e6 }])
  expect(finalBox(state)).toEqual(rectangleFromSize(0, 0, 1560.125, 1670.25))
  expect(state.geometry.boxes.owner[note.box]).toBe(note.owner)
})

test('the sole final frame participates in rollback and never overwrites or translates the immutable seed', () => {
  const state = routeSource(simple), root = state.placement.nodes[state.placement.root]!, seed = state.box(root.box), original = state.placement.geometry.snapshot(), checkpoint = state.checkpoint()
  const at = appendFinalRouteCanvas(state), box = state.box(at)
  expect(() => appendFinalRouteCanvas(state)).toThrow('already exists')
  expect(state.box(root.box)).toEqual(seed)
  expect(Array.from(state.placement.geometry.boxes.x)).toEqual(Array.from(original.boxes.x))
  state.rollback(checkpoint)
  expect(state.geometry.boxes.owner.length).toBe(at)
  expect(appendFinalRouteCanvas(state)).toBe(at)
  expect(state.box(at)).toEqual(box)
})
