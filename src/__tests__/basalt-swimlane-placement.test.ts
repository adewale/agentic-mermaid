import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutElkGraphPlacementSync } from '../layout-engine.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import { positionedSwimlaneAccess } from '../swimlane/positioned-access.ts'
import { withMeasuredGraph, withUnroutedPlacement } from '../basalt/graph/place-families.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution, type ProfileTextMeasurementInput } from '../text-measurement-profile.ts'
import type { PositionedNode, PositionedGroup, PositionedEdge } from '../types.ts'

const source = 'flowchart LR\nsubgraph One[First lane]\nA[Alpha] -->|actual caption| B[Beta]\nend\nsubgraph Two[Second lane]\nC[Gamma]\nend\nB --> C'

test.each([source, 'flowchart TD\nsubgraph One[First actual lane]\nsubgraph Child[Nested prepared title]\nA[Alpha] --> B[Beta]\nend\nend\nsubgraph Two[Second lane]\nC[Gamma]\nend\nB --> C'])('a lane is placed as the routed placement sizes and arranges it, without drawing a route: %s', source => {
  const stopped = {}, graph = parseMermaid(source), passes: string[] = []
  let measured = false
  try {
    layoutSwimlaneGeometry<PositionedNode, PositionedGroup, PositionedEdge, never>(graph, {}, undefined, new Set(), { kept: 'all', dropped: new Set() }, () => ({
      ...positionedSwimlaneAccess,
      measure(lane, options) {
        const expected = layoutElkGraphPlacementSync(lane, options)
        withRouteStageObserver(pass => passes.push(pass), () => withUnroutedPlacement(lane, options, actual => {
          const { final: input, geometry: { boxes: slab } } = actual.state
          expect(input.nodes.map(row => row.source.id)).toEqual(expected.nodes.map(node => node.id))
          // The routed placement also moves the whole drawing clear of its routes.
          const dx = slab.x[input.nodes[0]!.box]! - expected.nodes[0]!.x, dy = slab.y[input.nodes[0]!.box]! - expected.nodes[0]!.y
          const expectBox = (box: number, value: Readonly<{ x: number; y: number; width: number; height: number }>) => {
            expect([slab.width[box], slab.height[box]]).toEqual([value.width, value.height])
            expect(slab.x[box]! - dx).toBeCloseTo(value.x, 9); expect(slab.y[box]! - dy).toBeCloseTo(value.y, 9)
          }
          for (const [at, row] of input.nodes.entries()) {
            expectBox(row.box, expected.nodes[at]!)
            expect(actual.text.nodes[at]!.labelBlock).toEqual(expected.nodes[at]!.labelBlock)
          }
          const group = (at: number, expected: PositionedGroup): void => {
            const row = input.groups[at]!
            expect(row.id).toBe(expected.id)
            expectBox(row.box, expected)
            expect(actual.text.groups[at]!.labelBlock).toEqual(expected.labelBlock)
            expect(actual.text.groups[at]!.headerHeight).toBe(expected.headerHeight)
            expect(actual.membership.get(at)).toEqual(expected.nodeIds)
            row.children.forEach((child, index) => group(child, expected.children[index]!))
          }
          input.groupRoots.forEach((at, index) => group(at, expected.groups[index]!))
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
  expect(() => layoutSwimlaneGeometry<PositionedNode, PositionedGroup, PositionedEdge, never>(graph, {}, undefined, new Set(), { kept: 'all', dropped: new Set() }, () => ({
    ...positionedSwimlaneAccess,
    measure(lane, options, style, needsArranging) {
      arranged.push(needsArranging)
      const expected = layoutElkGraphPlacementSync(lane, options)
      if (!needsArranging) withMeasuredGraph(lane, options, ({ state: { final: input, geometry: { boxes } }, text, membership }) => {
        expect(input.nodes.map(({ source, box }, at) => [source.id, boxes.width[box], boxes.height[box], text.nodes[at]!.labelBlock]))
          .toEqual(expected.nodes.map(node => [node.id, node.width, node.height, node.labelBlock]))
        expect(input.groupRoots.map(at => [input.groups[at]!.id, text.groups[at]!.headerHeight, text.groups[at]!.labelBlock, membership.get(at)]))
          .toEqual(expected.groups.map(group => [group.id, group.headerHeight, group.labelBlock, group.nodeIds]))
      })
      if (arranged.length === 2) throw stopped
      return positionedSwimlaneAccess.measure(lane, options, style, needsArranging)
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
  const expected = run(() => layoutElkGraphPlacementSync(parseMermaid(body), options))
  run(() => withUnroutedPlacement(parseMermaid(body), options, actual => {
    expect(actual.text.nodes.map(row => row.labelBlock)).toEqual(expected.nodes.map(row => row.labelBlock))
    expect(actual.text.nodes[0]!.icon).toBe('book')
    expect(actual.text.nodes[0]!.iconFallbackBlock).toBeUndefined()
    expect(actual.text.groups[actual.state.final.groupRoots[0]!]!.headerHeight).toBe(expected.groups[0]!.headerHeight)
  }))
  expect(queries[1]).toEqual(queries[0])
  expect(queries[0]!.length).toBeGreaterThan(0)
})
