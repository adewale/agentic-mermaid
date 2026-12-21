import { expect, test } from 'bun:test'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { placeRouteStateNotes } from '../basalt/graph/route/notes.ts'
import { readRouteLayoutInputs, type RouteStorage } from '../basalt/graph/route/model.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { LAYOUT_PIPELINE, layoutGraphSync, withGraphPlacementInputObserver, type LayoutPassContext } from '../layout-engine.ts'
import { drawnStateNoteConnector } from '../state-note-connector.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { MermaidGraph, PositionedNode, PositionedGroup, PositionedEdge, PositionedStateNote } from '../types.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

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

/** Evaluation-only compatibility projection. It is never candidate input. */
function project(state: RouteStorage) {
  const frame = (at: number) => { const box = state.box(at); return { x: box.x, y: box.y, width: box.width, height: box.height } }
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { id: row.source.id, label: row.source.label, labelBlock: row.labelBlock, headerHeight: row.headerHeight, ...frame(row.box), children: row.children.map(group) } }
  const nodes: PositionedNode[] = state.nodes.map(row => ({ id: row.source.id, label: row.source.label, shape: row.source.shape, labelBlock: row.labelBlock, ...frame(row.box) }))
  const groups = state.groupRoots.map(group)
  const edges: PositionedEdge[] = state.edges.map(row => ({ ...row.presentation, labelBlock: row.labelBlock, points: state.pathPoints(row.path), ...(row.label === undefined ? {} : { labelPosition: state.point(row.label) }) }))
  const notes: PositionedStateNote[] = state.notes.map(row => ({ ...row.source, ...(row.across ? { across: true } : {}), textBlock: row.textBlock, ...frame(row.box) }))
  return { nodes, groups, edges, notes }
}

function compare(state: RouteStorage, padding = 0, gap = 18) {
  const expected = project(state)
  // The manifest runs the actual current scalar closure. Only that closure's
  // admitted context fields are needed for this evaluation projection.
  const context = { ...expected, graph: state.graph, style: state.setup.style, layoutPadding: padding, stateNoteMargin: gap } as LayoutPassContext
  const pass = LAYOUT_PIPELINE.find(pass => pass.id === 'placeStateNotes')
  if (!pass) throw new Error('Missing owning scalar note pass')
  pass.run(context)
  const placed = placeRouteStateNotes(state, padding, gap)
  expect(project(state)).toEqual({ ...expected, notes: context.notes })
  for (const at of placed) {
    const row = state.notes[at]!, note = context.notes.find(note => note.id === row.source.id)
    if (!note || row.textAnchor === undefined) throw new Error('Missing final note facts')
    expect(state.point(row.textAnchor)).toEqual({ x: note.x + note.width / 2, y: note.y + note.height / 2 })
    expect(row.leader === undefined ? undefined : state.pathPoints(row.leader)).toEqual(drawnStateNoteConnector({ ...expected, notes: context.notes }, note))
    expect(state.placement.identities.entries[row.owner]).toEqual({ id: row.source.id, role: 'note' })
    expect(state.geometry.boxes.owner[row.box]).toBe(row.owner)
    expect(state.geometry.points.role[row.textAnchor]).toBe('text-anchor')
    if (row.leader !== undefined) expect(state.geometry.paths.owner[row.leader]).toBe(row.owner)
  }
  return placed
}

const simple = 'stateDiagram-v2\nA --> B : retained transition\nnote left of A : Retained note\nnote right of B : Second note'

test('no-note requests make no writes and absent anchors keep authored identities without geometry', () => {
  const empty = routeSource('stateDiagram-v2\nA --> B'), revision = empty.geometry.revision
  expect(placeRouteStateNotes(empty, 0, 18)).toEqual([])
  expect(empty.geometry.revision).toBe(revision)
  const missing = routeSource('stateDiagram-v2\nA --> B\nnote right of A : Missing', graph => { graph.stateNotes![0]!.target = 'not-an-anchor' })
  const before = missing.geometry.revision
  expect(compare(missing)).toEqual([])
  expect(missing.geometry.revision).toBe(before)
  expect(missing.placement.identities.find('note#0', 'note')).toBeDefined()
  expect(missing.notes).toEqual([])
})

test('note-only origin uses layout padding without stage18 paint margin, preserves owners and final centres', () => {
  for (const padding of [0, 3.25, 40]) {
    const state = routeSource(simple), metrics = state.preContractMetrics, view = readRouteLayoutInputs(state)
    compare(state, padding)
    expect(Math.min(...state.notes.map(note => state.box(note.box).x))).toBe(padding)
    expect(state.preContractMetrics).toEqual(metrics)
    expect(readRouteLayoutInputs(state)).toBe(view)
    expect(state.notes.map(note => note.sourceIndex)).toEqual([0, 1])
    for (const note of state.notes) expect(state.placement.identities.entries[note.targetOwner]!.id).toBe(note.source.target)
  }
})

test('nested headers, across-flow stacking, route pills and authored reversal use current scalar arithmetic', () => {
  for (const direction of ['TB', 'BT', 'LR', 'RL']) {
    const source = `stateDiagram-v2\ndirection ${direction}\n[*] --> A\nA --> K\nstate K {\n[*] --> P\nP --> Q : label pill\nP --> R\nP --> P\nR --> [*]\n}\nK --> [*]\nnote left of R : a somewhat longer note text\nnote right of P : a somewhat longer note text\nnote right of K : composite`
    const state = routeSource(source)
    compare(state, 13.125, 23.5)
    expect(state.notes.map(note => note.source.id)).toEqual(state.graph.stateNotes!.map(note => note.id))
    expect(new Set(state.notes.map(note => note.box)).size).toBe(3)
    expect(state.notes.map(note => note.across)).toEqual(Array(3).fill(direction === 'LR' || direction === 'RL' ? true : undefined))
  }
})

test('an enclosing journal restores actual note rows, graph translation, route evidence and retained source identities', () => {
  const state = routeSource(simple), before = project(state), snapshot = state.geometry.snapshot(), metrics = state.preContractMetrics
  const ids = state.placement.identities.entries.length, outer = state.checkpoint()
  compare(state, 17)
  const blocks = state.notes.map(note => note.textBlock)
  expect(blocks.length).toBe(2)
  expect(() => { (state.notes as unknown as unknown[]).push({}) }).toThrow('read-only')
  state.rollback(outer)
  expect(project(state)).toEqual(before)
  expect(state.geometry.boxes.owner.length).toBe(snapshot.boxes.owner.length)
  expect(state.geometry.points.owner.length).toBe(snapshot.points.owner.length)
  expect(state.geometry.paths.owner.length).toBe(snapshot.paths.owner.length)
  expect(state.preContractMetrics).toEqual(metrics)
  expect(state.placement.identities.entries.length).toBe(ids)
  compare(state, 17)
  expect(state.notes.map(note => note.sourceIndex)).toEqual([0, 1])
})

test('finite-storage rejection rolls back the entire placement attempt instead of retaining a partial note', () => {
  const state = routeSource(simple), before = project(state), boxCount = state.geometry.boxes.owner.length, pointCount = state.geometry.points.owner.length
  expect(() => placeRouteStateNotes(state, Infinity, 18)).toThrow()
  expect(project(state)).toEqual(before)
  expect(state.geometry.boxes.owner.length).toBe(boxCount)
  expect(state.geometry.points.owner.length).toBe(pointCount)
  expect(state.notes).toEqual([])
})

test('fractional source boxes keep final centre addition order and detached geometry snapshots', () => {
  const state = routeSource(simple), first = state.nodes[0]!, box = state.box(first.box)
  state.geometry.setBox(first.box, { owner: first.owner, role: state.geometry.boxes.role[first.box]!, ...rectangleFromSize(.1, .2, box.width + .3, box.height + .7) })
  compare(state, .123456789012345)
  const note = state.notes[0]!, block = note.textBlock, frame = state.box(note.box), snapshot = state.geometry.snapshot()
  const checkpoint = state.checkpoint()
  state.setNoteBox(0, rectangleFromSize(frame.x + 1, frame.y + 2, frame.width, frame.height))
  expect(snapshot.boxes.x[note.box]).toBe(frame.x)
  expect(state.notes[0]!.textBlock).toBe(block)
  state.rollback(checkpoint)
  expect(state.box(note.box)).toEqual(frame)
})

test('an actually blocked declared side keeps the fallback frame and omits its conditional leader', () => {
  const state = routeSource('stateDiagram-v2\nA --> B\nnote right of A : Blocked side')
  const anchor = state.nodes.find(node => node.source.id === 'A')!, blocker = state.nodes.find(node => node.source.id === 'B')!, box = state.box(anchor.box)
  // The unrelated card covers every right-side departure but does not
  // enclose the target; the current policy keeps a note without a false line.
  state.geometry.setBox(blocker.box, { owner: blocker.owner, role: state.geometry.boxes.role[blocker.box]!, ...rectangleFromSize(box.x + box.width / 2, box.y - 20, box.width * 3, box.height + 40) })
  compare(state)
  expect(state.notes.length).toBe(1)
  expect(state.notes[0]!.leader).toBeUndefined()
  expect(state.notes[0]!.textAnchor).toBeDefined()
})

test('real current direct State inputs with notes agree with the actual compatibility closure', () => {
  const examples = officialDiagrams().filter(diagram => diagram.family === 'state' && /\bnote\s+(?:left|right)\b/i.test(diagram.source))
  expect(examples.length).toBeGreaterThan(0)
  for (const example of examples) compare(routeSource(example.source), 21.5, 18)
})
