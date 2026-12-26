import { expect, test } from 'bun:test'
import '../index.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { assessFamilyLayoutRead, isBox, type FamilyHardRead } from '../family-rubric.ts'
import { toFinite } from '../agent/types.ts'
import { positionFamilyForDirectRender, retainedFamilyProjection, withFinalFamilyCheck, finalFamilyReceipt, withRequestLayoutOptimization } from '../positioning.ts'
import { routeFinalCheck, routeFinalReceipt } from '../basalt/graph/final-fields.ts'
import { withSelectedColdRoute } from '../basalt/graph/candidate-selection.ts'
import { withResolvedRouteGraphRequest } from '../basalt/graph/resolved-produce.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { applyRouteTitle } from '../basalt/graph/route/title.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'
import { expectOriginalRender } from './helpers/basalt-public.ts'

test('the complete final-family fold keeps an actual normalized overlap report distinct from strict and fatal findings', () => {
  const fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!fan) throw new Error('Expected actual source fan')
  const source = fan.source + '\n%% actual final-family invariant seed'
  const report = resolveRenderRequestForExecution(source, {}, 'svg'), strict = resolveRenderRequestForExecution(source, { layoutSafety: 'strict' }, 'svg')
  const result = positionFamilyForDirectRender(report), view = retainedFamilyProjection(result)
  if (!view || view.nodes.length < 2) throw new Error('Expected authentic normalized source projection')
  const node = (at: number) => view.nodes[at]!, edge = (at: number) => view.edges[at]!, group = (at: number) => view.groups[at]!
  const read: FamilyHardRead<number, number, number, number> = {
    nodes: () => view.nodes.map((_, at) => at), edges: () => view.edges.map((_, at) => at), groups: () => view.groups.map((_, at) => at), labels: () => [],
    width: () => view.bounds.w, height: () => view.bounds.h, kind: () => 'flowchart',
    nodeId: at => node(at).id, nodeRect: node, nodeLabelBounds: at => node(at).labelBounds, nodeLabelVisibility: at => node(at).labelVisibility, nodeIsBox: at => isBox(node(at)),
    edgeId: at => edge(at).id, edgeLabelBounds: at => edge(at).label?.bounds, points: at => edge(at).path,
    labelId() { throw new Error('No independent labels') }, labelBounds() { throw new Error('No independent labels') }, labelVisibility() { throw new Error('No independent labels') },
    groupId: at => group(at).id, groupRect: group, parent: at => group(at).parentId, members: at => group(at).members,
  }
  expect(assessFamilyLayoutRead(read).violations).toEqual([])
  const first = node(0), second = node(1)
  second.x = first.x; second.y = first.y
  const violations = assessFamilyLayoutRead(read).violations
  expect(violations).toEqual([{ metric: 'nodeOverlaps', detail: `${first.id} overlaps ${second.id}`, targets: [first.id, second.id] }])
  const events: string[] = []
  const receipt = withFinalFamilyCheck('flowchart:final', () => finalFamilyReceipt(report, 'flowchart:final', violations, () => { events.push('retain') }, () => { events.push('previous'); return undefined }))
  expect(events).toEqual(['retain', 'previous'])
  expect(receipt).toEqual({ status: 'uncertified', strategy: 'flowchart:final', attempts: 1, violations: [{ kind: 'nodeOverlaps', targets: [first.id, second.id], detail: `${first.id} overlaps ${second.id}` }] })
  events.length = 0
  expect(() => withFinalFamilyCheck('flowchart:final', () => finalFamilyReceipt(strict, 'flowchart:final', violations, () => { events.push('retain') }, () => { events.push('previous'); return undefined }))).toThrow('nodeOverlaps:')
  expect(events).toEqual([])
  second.x = toFinite(view.bounds.w + 10)
  const fatal = assessFamilyLayoutRead(read).violations
  expect(fatal.map(value => value.metric)).toEqual(['offCanvas'])
  expect(() => withFinalFamilyCheck('flowchart:final', () => finalFamilyReceipt(report, 'flowchart:final', fatal, () => { events.push('retain') }, () => undefined))).toThrow('offCanvas:')
  expect(events).toEqual([])
  expect(() => withFinalFamilyCheck('flowchart:final', () => { throw new RangeError('source normalization failure') })).toThrow('flowchart:final: source normalization failure')
})

test('the public receipt carries the layout backend decision only for an explicit policy', () => {
  const cases: RenderOptions[] = [{}, { graphLayout: {} }, { graphLayout: { quality: 'balanced' } }]
  for (const options of cases) {
    const { receipt } = expectOriginalRender('flowchart TD\nActualPolicyAlpha --> ActualPolicyBeta', options)
    expect(receipt.layoutDecisions?.length ?? 0).toBe(options.graphLayout ? 1 : 0)
  }
})

// Defects a producer writes into its slab, each read by the evidence that
// owns it: the candidate check refuses a covered defect before selection, and
// the final family check reads, on a certified slab, only what the candidate
// does not (node label bounds, group headers, partial group overlaps). A
// covered defect the candidate stopped catching would be drawn here. A
// `selected` defect is written after selection, where only the final check
// reads it before the writer grows its view box to hold stray ink.
test('a produced slab defect is refused or reported by the check that owns it', () => {
  const source = 'flowchart TD\n  subgraph G1[Group one]\n    A[Alpha] -->|first| B[Beta]\n  end\n  subgraph G2[Group two]\n    C[Gamma]\n  end\n  B -->|second| C\n  C --> D[Delta]'
  type State = RouteStorage
  const boxes = (state: State) => state.final.geometry.boxes
  const moveTo = (state: State, at: number, x: number, y = boxes(state).y[at]!) => { boxes(state).x[at] = x; boxes(state).y[at] = y }
  const width = (state: State, canvas: number) => boxes(state).width[canvas]!
  const firstRoute = (state: State) => state.final.pathPoints(state.final.edges[0]!.path)
  const labelled = (state: State) => state.final.edges.findIndex(edge => edge.label !== undefined)
  const cases: Array<{ name: string; plant: (state: State, canvas: number) => void; selected?: true; refuses?: string; reports?: unknown }> = [
    { name: 'nothing', plant: () => {}, reports: undefined },
    { name: 'a non-finite node', plant: state => moveTo(state, state.final.nodes[0]!.box, NaN), refuses: 'default: member A: outside authored group G1; node A: non-finite or negative geometry' },
    { name: 'a node off the canvas', plant: (state, canvas) => moveTo(state, state.final.nodes[3]!.box, width(state, canvas) + 10), refuses: 'default: node D: outside canvas' },
    { name: 'a node of negative width', plant: state => { boxes(state).width[state.final.nodes[3]!.box] = -5 }, refuses: 'default: node D: non-finite or negative geometry' },
    { name: 'a node label wider than the canvas', plant: (state, canvas) => { const row = state.final.nodes as Array<typeof state.final.nodes[number]>; row[3] = { ...row[3]!, labelBlock: { ...row[3]!.labelBlock!, width: width(state, canvas) + 50 } } }, refuses: 'flowchart:final: offCanvas: label D' },
    { name: 'an edge point off the canvas', plant: (state, canvas) => state.setRoute(0, [{ x: width(state, canvas) + 20, y: firstRoute(state)[0]!.y }, ...firstRoute(state).slice(1)]), refuses: 'default: edge B->C: outside canvas' },
    { name: 'an edge label off the canvas', plant: (state, canvas) => state.setLabel(labelled(state), { x: width(state, canvas) + 200, y: 20 }), refuses: 'default: label B->C: outside canvas' },
    { name: 'a non-finite group header', plant: state => { const row = state.final.groups as Array<typeof state.final.groups[number]>; row[0] = { ...row[0]!, headerHeight: Infinity } }, refuses: 'default: group-header G1: invalid retained height' },
    { name: 'a negative canvas', plant: (state, canvas) => { boxes(state).width[canvas] = -1 }, refuses: 'default: non-finite or negative canvas' },
    { name: 'one node drawn on another', plant: state => moveTo(state, state.final.nodes[1]!.box, boxes(state).x[state.final.nodes[0]!.box]!, boxes(state).y[state.final.nodes[0]!.box]!),
      reports: expect.objectContaining({ status: 'uncertified', strategy: 'default', violations: expect.arrayContaining([{ kind: 'nodeOverlaps', targets: ['A', 'B'], detail: 'A overlaps B' }]) }) },
    { name: 'a group drawn across its sibling', plant: state => {
      const [first, second] = state.final.groups.map(group => group.box), bottom = boxes(state).y[second!]! + boxes(state).height[second!]!
      boxes(state).y[second!] = boxes(state).y[first!]! + boxes(state).height[first!]! / 2
      boxes(state).height[second!] = bottom - boxes(state).y[second!]!
    }, reports: { status: 'uncertified', strategy: 'flowchart:final', attempts: 1, violations: [{ kind: 'groupOverlaps', targets: ['G1', 'G2'], detail: 'G1 partially overlaps G2' }] } },
    { name: 'an edge end moved off the canvas after selection', selected: true, plant: (state, canvas) => { const route = firstRoute(state); state.setRoute(0, [...route.slice(0, -1), { x: width(state, canvas) + 40, y: -60 }]) }, refuses: 'flowchart:final: offCanvas: edge B->C point (' },
    { name: 'an edge label moved off the canvas after selection', selected: true, plant: (state, canvas) => state.setLabel(labelled(state), { x: width(state, canvas) + 200, y: 20 }), refuses: 'flowchart:final: offCanvas: label B->C' },
    { name: 'a non-finite edge point after selection', selected: true, plant: state => state.setRoute(0, [{ x: NaN, y: firstRoute(state)[0]!.y }, ...firstRoute(state).slice(1)]), refuses: 'flowchart:final: expected a finite number, got NaN' },
    { name: 'a node of negative width after selection', selected: true, plant: state => { boxes(state).width[state.final.nodes[3]!.box] = -5 }, refuses: 'flowchart:final: nonFiniteGeometry: node D' },
    { name: 'an unlabelled node moved off the canvas after selection', selected: true, plant: (state, canvas) => {
      const row = state.final.nodes as Array<typeof state.final.nodes[number]>
      row[3] = { ...row[3]!, labelBlock: undefined }
      moveTo(state, row[3].box, width(state, canvas) + 10)
    }, refuses: 'flowchart:final: offCanvas: node D at (' },
    { name: 'one node drawn on another after selection', selected: true, plant: state => moveTo(state, state.final.nodes[1]!.box, boxes(state).x[state.final.nodes[0]!.box]!, boxes(state).y[state.final.nodes[0]!.box]!),
      reports: { status: 'uncertified', strategy: 'flowchart:final', attempts: 1, violations: [{ kind: 'nodeOverlaps', targets: ['A', 'B'], detail: 'A overlaps B' }] } },
  ]
  // The receipt alone is what a drawing takes; the check also keeps the
  // projection, which refuses a non-finite value on its own.
  const finals = [routeFinalReceipt, (...args: Parameters<typeof routeFinalCheck>) => routeFinalCheck(...args).uncertifiedLayout]
  for (const { name, plant, selected, refuses, reports } of cases) for (const final of finals) {
    const request = resolveRenderRequestForExecution(source, {}, 'svg')
    const check = () => withResolvedRouteGraphRequest(request, scope => withRequestLayoutOptimization(request, () => scope.withProducer(producer => {
      const planted = { graph: producer.graph, options: producer.options, style: producer.style, produce: (...args: Parameters<typeof producer.produce>) => { const produced = producer.produce(...args); if (!selected) plant(produced.state, produced.canvas); return produced } }
      return withSelectedColdRoute(planted, (state, canvas) => applyRouteTitle(state, canvas, request), read => {
        if (selected) plant(read.state, read.canvas)
        return final(read, request, 'flowchart:final')
      })
    })))
    if (refuses) expect(check, name).toThrow(refuses)
    else expect(check(), name).toEqual(reports as never)
  }
})
