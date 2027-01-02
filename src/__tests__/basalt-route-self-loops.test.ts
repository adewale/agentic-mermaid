import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { runRoutePlacementStages } from '../basalt/graph/route/pipeline.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { createRouteSelfLoopRouter } from '../basalt/graph/route/self-loops.ts'
import type { PortSide, RouteBlocker } from '../types.ts'
import { routeBounds } from '../shape-footprint-crossing.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { RenderExecutionResolutionOptions } from '../render-contract.ts'
import { withPlacedRoutes } from './helpers/placed-routes.ts'

/** Actual placement and genuine current direct prefix1–9 of the first
 * candidate. No frozen route capture initializes candidate geometry. */
function actual(source: string, visit: (state: RouteStorage) => void, resolution: RenderExecutionResolutionOptions = {}) {
  withPlacedRoutes(source, ({ state }) => { runRoutePlacementStages(state); visit(state) }, {}, resolution)
}

// Each loop's side and route as the deleted positioned router chose them is
// G1a/G1b's against the reference checkout (eval/basalt/reference.ts).
function compare(state: RouteStorage) {
  const input = state.lanes, before = state.geometry.snapshot(), rows = [...state.edges], refs = state.edges.map((_, at) => state.sourceReferences(at)), checkpoint = state.checkpoint()
  const actualReserved = new Set<number>(), actualBlockers: RouteBlocker[] = []
  const candidate = createRouteSelfLoopRouter(state, actualReserved, actualBlockers), loops = state.edges.map((edge, at) => ({ edge, at })).filter(({ edge }) => edge.presentation.source === edge.presentation.target)
  const sides: Array<PortSide | null> = []
  for (const { at } of loops) {
    sides.push(candidate(at))
    for (const { at: current } of loops) {
      expect(input.pathPoints(state.edges[current]!.path)).toBe(state.sourceReferences(current).points)
      expect(state.edges[current]!.label === undefined ? undefined : input.point(state.edges[current]!.label!)).toBe(state.sourceReferences(current).label)
    }
  }
  expect(loops.length).toBeGreaterThan(0)
  state.rollback(checkpoint)
  const { revision: oldRevision, ...oldColumns } = before, { revision: restoredRevision, ...restoredColumns } = state.geometry.snapshot()
  expect(restoredColumns).toEqual(oldColumns); expect(restoredRevision).toBeGreaterThanOrEqual(oldRevision)
  for (const [at, row] of rows.entries()) {
    expect(state.edges[at]).toBe(row)
    const ref = state.sourceReferences(at)
    expect(ref.points).toBe(refs[at]!.points); expect(ref.label).toBe(refs[at]!.label)
    for (const [index, point] of ref.vertices.entries()) expect(point).toBe(refs[at]!.vertices[index]!)
  }
  // The source-copy14 lifetime discards its allocation factory on rollback;
  // retry with a new one, not a reused private rank/nest cache.
  const retry = createRouteSelfLoopRouter(state), repeat = state.checkpoint()
  for (const { at } of loops) expect(retry(at)).toBe(sides[loops.findIndex(loop => loop.at === at)]!)
  state.rollback(repeat)
  return sides
}

for (const name of ['nullean-mermaider-49', 'mermaid-5876', 'mermaid-5060']) test(`numeric loop lifecycle on genuine ${name} input rolls back exact identities and repeats its decisions`, () => {
  const text = readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')
  actual(text, state => { expect((state).lanes.ownsInputs()).toBe(true); compare(state) })
})

test('numeric handle zero and actual custom measurement retain the source loop decision', () => {
  actual('flowchart TD\nA -->|again| A\nA --> B', state => { expect(state.edges[0]!.presentation.source).toBe(state.nodes[0]!.source.id); expect(compare(state)[0]).not.toBeNull() })
  const profile = { id: 'numeric-loop-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
  actual('flowchart TD\nA -->|again| A', state => {
    expect((state).lanes.ownsInputs()).toBe(false); compare(state)
  }, { textMeasurement: profile })
})

test('a genuine group-owner zero fallback uses a frame subject, and symbolic input retains actual prepared node text', () => {
  actual('flowchart LR\nsubgraph G[Group frame]\nA[Card]\nend\nG --> G', state => {
    const group = (state).lanes.groups[0]!, node = state.nodes[0]!, box = state.box(node.box)
    expect(group.id).toBe('G')
    state.setRoute(0, [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 10, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 10, y: box.y + box.height / 2 + 10 }])
    expect(compare(state)[0]).not.toBeNull()
  })
  actual('flowchart TD\nB@{ shape: hourglass, label: "Symbol" }\nB -->|again| B', state => {
    expect((state).lanes.nodes[0]!.labelBlock).toBe(state.nodes[0]!.labelBlock)
    expect(compare(state)[0]).not.toBeNull()
  })
})

test('actual blocked marker seats preserve geometry and references across repeated attempts', () => {
  actual('flowchart TD\nB --> B\nB --> C\nC --> D\nD --> E\nE --> F', state => {
    for (const [at, node] of state.nodes.entries()) state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(node.source.id === 'B' ? 0 : 1000 + at * 200, node.source.id === 'B' ? 0 : 1000, 80, 80) })
    const contacts = [
      [{ x: -10, y: 50 }, { x: 0, y: 50 }], [{ x: 90, y: 50 }, { x: 80, y: 50 }],
      [{ x: 50, y: -10 }, { x: 50, y: 0 }], [{ x: 50, y: 90 }, { x: 50, y: 80 }],
    ]
    state.setRoute(0, [{ x: 0, y: 20 }, { x: -10, y: 20 }, { x: -10, y: 40 }, { x: 0, y: 40 }])
    for (let at = 1; at < state.edges.length; at++) state.setRoute(at, contacts[at - 1]!)
    expect(compare(state)).toEqual([null])
    const before = state.geometry.snapshot(), references = state.sourceReferences(0), reserved = new Set<number>(), blockers: RouteBlocker[] = [], router = createRouteSelfLoopRouter(state, reserved, blockers)
    expect(router(0)).toBeNull(); expect(router(0)).toBeNull()
    expect(blockers.length).toBeGreaterThanOrEqual(4); expect(reserved.size).toBe(0)
    expect(state.geometry.snapshot()).toEqual(before); expect(state.sourceReferences(0).points).toBe(references.points)
  })
})

test('published source-loop paths refresh the actual slab index without synthesizing a certificate', () => {
  actual('flowchart TD\nA -->|again| A', state => {
    const row = state.edges[0]!, presentation = row.presentation, before = state.geometry.revision, router = createRouteSelfLoopRouter(state)
    expect(router(0)).not.toBeNull()
    expect(state.geometry.revision).toBeGreaterThan(before)
    const bounds = routeBounds(state.pathPoints(row.path))
    expect(state.index.pathsTouching(bounds)).toContain(row.path)
    expect(state.edges[0]!.presentation).toBe(presentation)
    expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(Object.hasOwn(presentation, 'routeCertificate'))
  })
})
