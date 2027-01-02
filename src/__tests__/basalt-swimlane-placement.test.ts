import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import type { SwimlaneAccess } from '../basalt/swimlane/access.ts'
import { createSwimlaneStorage } from '../basalt/swimlane/storage.ts'
import { withMeasuredGraph, withUnroutedPlacement } from '../basalt/graph/place-families.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution, type ProfileTextMeasurementInput } from '../text-measurement-profile.ts'
import type { MermaidGraph } from '../types.ts'

// Run Basalt's Swimlane producer with some of its lane access replaced.
type Access = SwimlaneAccess<any, any, any, any>
function probeLanes(graph: MermaidGraph, override: (access: Access) => Partial<Access>): void {
  const lanes = ((input, options, title, channelled, gaps, createAccess) => layoutSwimlaneGeometry(input, options, title, channelled, gaps, style => {
    const access = createAccess(style) as Access
    return { ...access, ...override(access) }
  })) as typeof layoutSwimlaneGeometry
  createSwimlaneStorage(lanes, graph)
}
// The lane's own tasks, groups and group members, as its model holds them.
function laneModel(lane: MermaidGraph) {
  const groups: Array<[string, string[]]> = []
  const visit = (values: MermaidGraph['subgraphs']): void => { for (const group of values) { groups.push([group.id, group.nodeIds]); visit(group.children) } }
  visit(lane.subgraphs)
  return { nodes: [...lane.nodes.keys()], groups }
}

const source = 'flowchart LR\nsubgraph One[First lane]\nA[Alpha] -->|actual caption| B[Beta]\nend\nsubgraph Two[Second lane]\nC[Gamma]\nend\nB --> C'

test.each([source, 'flowchart TD\nsubgraph One[First actual lane]\nsubgraph Child[Nested prepared title]\nA[Alpha] --> B[Beta]\nend\nend\nsubgraph Two[Second lane]\nC[Gamma]\nend\nB --> C'])('a lane is placed as the routed placement sizes and arranges it, without drawing a route: %s', source => {
  const stopped = {}, passes: string[] = []
  let measured = false
  try {
    probeLanes(parseMermaid(source), () => ({
      measure(lane, options) {
        const expected = laneModel(lane)
        withRouteStageObserver(pass => passes.push(pass), () => withUnroutedPlacement(lane, options, actual => {
          const { final: input, geometry: { boxes: slab } } = actual.state
          expect(input.nodes.map(row => row.source.id)).toEqual(expected.nodes)
          for (const [at, row] of input.nodes.entries()) {
            expect(slab.width[row.box]).toBeGreaterThan(0); expect(slab.height[row.box]).toBeGreaterThan(0)
            expect(actual.text.nodes[at]!.labelBlock).toBeDefined()
          }
          const groups: Array<[string, readonly string[] | undefined]> = []
          const group = (at: number): void => {
            groups.push([input.groups[at]!.id, actual.membership.get(at)])
            expect(actual.text.groups[at]!.labelBlock).toBeDefined()
            expect(actual.text.groups[at]!.headerHeight).toBeGreaterThan(0)
            input.groups[at]!.children.forEach(group)
          }
          input.groupRoots.forEach(group)
          expect(groups).toEqual(expected.groups)
          measured = true
        }))
        throw stopped
      },
      finish() { throw new Error('The lane probe must stop before whole Swimlane construction') },
    }))
  } catch (error) { if (error !== stopped) throw error }
  expect(measured).toBe(true)
  expect(passes.at(-1)).toBe('applySymmetricFanoutEmissions')
  for (const pass of ['applyRouteContracts', 'rerouteEdgesThroughNodes', 'settleEdgeLabels', 'closeRouteContracts']) expect(passes).not.toContain(pass)
})

test('only a lane holding a group without tasks is arranged; any other is measured, with the same sizes, text and membership', () => {
  const stopped = new Error('stopped'), arranged: boolean[] = []
  const graph = parseMermaid('flowchart LR\nsubgraph One[First lane]\nsubgraph Child[Nested title]\nA[Alpha] --> B[A longer task]\nend\nC{Choice}\nB --> C\nend\nsubgraph Two[Second lane]\nD[Delta]\nsubgraph Empty[No tasks here]\nend\nend\nC --> D')
  // The measured lane's sizes, text and membership are the routed placement's.
  const read = ({ state: { final: input, geometry: { boxes } }, text, membership }: Parameters<Parameters<typeof withMeasuredGraph>[2]>[0]) => ({
    nodes: input.nodes.map(({ source, box }, at) => [source.id, boxes.width[box], boxes.height[box], text.nodes[at]!.labelBlock]),
    groups: input.groupRoots.map(at => [input.groups[at]!.id, text.groups[at]!.headerHeight, text.groups[at]!.labelBlock, membership.get(at)]),
  })
  expect(() => probeLanes(graph, access => ({
    measure(lane, options, style, needsArranging) {
      arranged.push(needsArranging)
      if (!needsArranging) expect(withMeasuredGraph(lane, options, read)).toEqual(withUnroutedPlacement(lane, options, read))
      if (arranged.length === 2) throw stopped
      return access.measure(lane, options, style, needsArranging)
    },
    finish() { throw new Error('The lane probe must stop before whole Swimlane construction') },
  }))).toThrow(expect.objectContaining({ message: 'stopped' }))
  expect(arranged).toEqual([false, true])
})

test('lane placement retains the original post-selection text and known-icon/custom-profile query order', () => {
  const body = 'flowchart LR\nsubgraph G[Actual nested header]\nA@{ icon: "book", form: "square", label: "Actual icon label" } -->|Measured caption| B[Target]\nend'
  const options = { padding: 13.141592653589793 }
  const queries: ProfileTextMeasurementInput[][] = []
  const run = <T>(read: () => T): T => {
    const calls: ProfileTextMeasurementInput[] = []; queries.push(calls)
    return withTextMeasurementExecution(createTextMeasurementExecution({ id: 'test:swimlane/placement-retention', version: '1.0.0', measure(input) { calls.push(input); return input.text.length * 8.125 } }, 'Inter'), read)
  }
  run(() => withUnroutedPlacement(parseMermaid(body), options, actual => {
    expect(actual.text.nodes.map(row => row.labelBlock?.prepared.source)).toEqual(['Actual icon label', 'Target'])
    expect(actual.text.nodes[0]!.icon).toBe('book')
    expect(actual.text.nodes[0]!.iconFallbackBlock).toBeUndefined()
    expect(actual.text.groups[actual.state.final.groupRoots[0]!]!.headerHeight).toBeGreaterThan(0)
  }))
  // Every query went to the request's own profile, and a second placement
  // asks the same questions in the same order.
  run(() => withUnroutedPlacement(parseMermaid(body), options, () => undefined))
  expect(queries[0]!.length).toBeGreaterThan(0)
  expect(queries[1]).toEqual(queries[0])
})
