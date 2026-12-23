import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutElkGraphPlacementSync } from '../layout-engine.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import { positionedSwimlaneAccess } from '../swimlane/positioned-access.ts'
import { withSwimlanePlacement } from '../basalt/swimlane/place.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution, type ProfileTextMeasurementInput } from '../text-measurement-profile.ts'
import type { PositionedNode, PositionedGroup, PositionedEdge } from '../types.ts'

const source = 'flowchart LR\nsubgraph One[First lane]\nA[Alpha] -->|actual caption| B[Beta]\nend\nsubgraph Two[Second lane]\nC[Gamma]\nend\nB --> C'

test.each([source, 'flowchart TD\nsubgraph One[First actual lane]\nsubgraph Child[Nested prepared title]\nA[Alpha] --> B[Beta]\nend\nend\nsubgraph Two[Second lane]\nC[Gamma]\nend\nB --> C'])('a source-created lane runs the genuine temporary route pipeline and placement-purpose selector: %s', source => {
  const stopped = {}, graph = parseMermaid(source), passes: string[] = []
  let measured = false
  try {
    layoutSwimlaneGeometry<PositionedNode, PositionedGroup, PositionedEdge, never>(graph, {}, undefined, new Set(), { kept: 'all', dropped: new Set() }, () => ({
      ...positionedSwimlaneAccess,
      measure(lane, options) {
        const expected = layoutElkGraphPlacementSync(lane, options)
        withRouteStageObserver(pass => passes.push(pass), () => withSwimlanePlacement(lane, options, actual => {
          expect(actual.read.width()).toBe(expected.width)
          expect(actual.read.height()).toBe(expected.height)
          expect(actual.input.nodes.map(row => row.source.id)).toEqual(expected.nodes.map(node => node.id))
          for (const [at, row] of actual.input.nodes.entries()) {
            const value = expected.nodes[at]!, box = row.box, slab = actual.geometry.boxes
            expect([slab.x[box], slab.y[box], slab.width[box], slab.height[box]]).toEqual([value.x, value.y, value.width, value.height])
            expect(actual.text.nodes[at]!.labelBlock).toEqual(value.labelBlock)
          }
          const group = (at: number, expected: PositionedGroup): void => {
            const row = actual.input.groups[at]!, box = row.box, slab = actual.geometry.boxes
            expect(row.id).toBe(expected.id)
            expect([slab.x[box], slab.y[box], slab.width[box], slab.height[box]]).toEqual([expected.x, expected.y, expected.width, expected.height])
            expect(actual.text.groups[at]!.labelBlock).toEqual(expected.labelBlock)
            expect(actual.text.groups[at]!.headerHeight).toBe(expected.headerHeight)
            expect(actual.retained.membership.get(at)).toEqual(expected.nodeIds)
            row.children.forEach((child, index) => group(child, expected.children[index]!))
          }
          actual.input.groupRoots.forEach((at, index) => group(at, expected.groups[index]!))
          expect(actual.retained.certification).toBeUndefined()
          expect(actual.retained.uncertifiedLayout).toBeUndefined()
          expect(actual.retained.title).toBeUndefined()
          measured = true
        }))
        throw stopped
      },
      finish() { throw new Error('The lane probe must stop before whole Swimlane construction') },
    }))
  } catch (error) { if (error !== stopped) throw error }
  expect(measured).toBe(true)
  expect(passes.length).toBeGreaterThanOrEqual(19)
  expect(passes.length % 19).toBe(0)
  expect(passes.at(-1)).toBe('placeStateNotes')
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
  run(() => withSwimlanePlacement(parseMermaid(body), options, actual => {
    expect(actual.read.width()).toBe(expected.width)
    expect(actual.read.height()).toBe(expected.height)
    expect(actual.text.nodes.map(row => row.labelBlock)).toEqual(expected.nodes.map(row => row.labelBlock))
    expect(actual.text.nodes[0]!.icon).toBe('book')
    expect(actual.text.nodes[0]!.iconFallbackBlock).toBeUndefined()
    expect(actual.text.groups[actual.input.groupRoots[0]!]!.headerHeight).toBe(expected.groups[0]!.headerHeight)
  }))
  expect(queries[1]).toEqual(queries[0])
  expect(queries[0]!.length).toBeGreaterThan(0)
})
