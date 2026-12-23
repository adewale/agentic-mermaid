import { rectangleFromSize } from '../shared/rectangle.ts'
import { parseMermaid } from '../parser.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { withGraphLayoutDecisionObserver } from '../layout/backend.ts'
import { finalFieldWriter, encodeRouteFinalFields, assessRouteFinalLayout } from '../basalt/graph/final-fields.ts'
import { withCertifiedColdRouteGraph, withCertifiedRouteCandidates } from '../basalt/graph/candidate.ts'
import { expect, test } from 'bun:test'
import '../index.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { assessFamilyLayoutRead, isBox, type FamilyHardRead } from '../family-rubric.ts'
import { toFinite } from '../agent/types.ts'
import { positionFamilyForDirectRender, retainedFamilyProjection, withFinalFamilyCheck, finalFamilyReceipt } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { hasConstructedGeometryRoute } from '../layout/bundle-routes.ts'
import type { RenderOptions } from '../types.ts'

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

test('flat edge witnesses copy only current genuine construction and restore after the actual journal rollback', () => {
  const fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!fan) throw new Error('Expected real constructed source fan')
  withCertifiedColdRouteGraph(fan.source, {}, {}, selected => {
    const { state } = selected.read(), source = (state).drawing, points = (at: number) => {
      const row = source.edges[at]!, start = source.geometry.paths.pointStart[row.path]!, count = source.geometry.paths.pointCount[row.path]!
      return Array.from({ length: count }, (_, index) => source.point(start + index))
    }
    const copied = source.edges.map((row, at) => { const token = {}; source.transferConstruction(at, token); return hasConstructedGeometryRoute(token, row.presentation, points(at)) })
    expect(copied.filter(Boolean)).toHaveLength(4)
    const at = copied.indexOf(true), original = points(at), frame = state.checkpoint()
    state.setRoute(at, original.map((point, index) => index === 1 ? { x: point.x + 2, y: point.y + 1 } : point))
    const rejected = {}; source.transferConstruction(at, rejected)
    expect(hasConstructedGeometryRoute(rejected, source.edges[at]!.presentation, points(at))).toBe(false)
    state.rollback(frame)
    const restored = {}; source.transferConstruction(at, restored)
    expect(hasConstructedGeometryRoute(restored, source.edges[at]!.presentation, points(at))).toBe(true)
    const writer = finalFieldWriter(), edge = writer.record([])
    writer.transferConstruction(edge, target => source.transferConstruction(at, target))
    expect(() => writer.transferConstruction(edge, () => { throw new Error('Repeated target callback must not run') })).toThrow('fresh encoded occurrence')
  })
  withCertifiedColdRouteGraph('flowchart LR\nNoBundleAlpha --> NoBundleBeta', {}, {}, selected => {
    const source = (selected.read().state).drawing, row = source.edges[0]!, token = {}, start = source.geometry.paths.pointStart[row.path]!, count = source.geometry.paths.pointCount[row.path]!
    source.transferConstruction(0, token)
    expect(hasConstructedGeometryRoute(token, row.presentation, Array.from({ length: count }, (_, at) => source.point(start + at)))).toBe(false)
  })
})

test('direct final facts retain the actual source backend decision only for explicit policy', () => {
  const body = 'flowchart TD\nActualPolicyAlpha --> ActualPolicyBeta'
  const cases: RenderOptions[] = [{}, { graphLayout: {} }, { graphLayout: { quality: 'balanced' } }]
  for (const options of cases) {
    const expectedEvents: unknown[] = [], actualEvents: unknown[] = []
    const expected = withGraphLayoutDecisionObserver(value => expectedEvents.push(value), () => layoutGraphSync(parseMermaid(body), options))
    withGraphLayoutDecisionObserver(value => actualEvents.push(value), () => withCertifiedColdRouteGraph(body, options, {}, selected => {
      expect(selected.read().layoutDecision).toEqual(expected.layoutDecision)
      actualEvents.push('selected-after-title')
    }))
    expect(actualEvents).toEqual([...expectedEvents, 'selected-after-title'])
    expect(expectedEvents).toHaveLength(options.graphLayout ? 1 : 0)
  }
})

test('final edge field presence follows genuine ordinary writes and joined source deletion, including metadata rollback', () => {
  const fan = (prefix: string) => Array.from({ length: 20 }, (_, at) => `${prefix}${at}`).join(' & ')
  const source = `flowchart LR\n${fan('a')} --> ${fan('b')}\nam-junction-0 kept@-->|external caption| a0`
  withRouteGraphProducer(source, {}, {}, producer => {
    const options = { ...producer.options, separateHierarchy: true, disableCorankFanIn: true, linkRankFallback: 'unmoved' as const }
    const produced = (producer.produce(options)), expected = layoutGraphSync(producer.graph, options), read = (produced.state).drawing
    expect(produced.options.layoutCost?.relaxed).toEqual(['junction-contraction'])
    expect(read.edges.map(row => row.labelPositionPresent)).toEqual(expected.edges.map(row => Object.hasOwn(row, 'labelPosition')))
    expect(read.edges.filter(row => !row.labelPositionPresent)).toHaveLength(400)
    expect(read.edges.filter(row => row.labelPositionPresent)).toHaveLength(1)
    const at = read.edges.findIndex(row => !row.labelPositionPresent), checkpoint = produced.state.checkpoint()
    produced.state.setLabel(at, undefined)
    expect(read.edges[at]!.labelPositionPresent).toBe(true)
    produced.state.clearRouteCertificate(at)
    expect(read.edges[at]!.labelPositionPresent).toBe(true)
    produced.state.rollback(checkpoint)
    expect(read.edges[at]!.labelPositionPresent).toBe(false)
  })
})

test('the actual final-family report and strict veto consume genuinely failed selected slab geometry', () => {
  const source = 'flowchart LR\nActualVetoAlpha --> ActualVetoBeta'
  withCertifiedRouteCandidates(source, {}, {}, producer => ({ candidates: [{ strategy: 'actual-overlap-report', produce() {
    const handle = producer.produce(), { state } = (handle), input = (state).final, a = input.nodes[0]!, b = input.nodes[1]!
    state.geometry.setBox(b.box, { owner: b.owner, role: 'node', ...rectangleFromSize(input.geometry.boxes.x[a.box]!, input.geometry.boxes.y[a.box]!, input.geometry.boxes.width[a.box]!, input.geometry.boxes.height[a.box]!) })
    return handle
  } }] }), selected => {
    const read = selected.read()
    expect(read.certification).toBeUndefined()
    expect(read.uncertifiedLayout?.violations.some(row => row.kind === 'nodeOverlaps')).toBe(true)
    const metadata = [['uncertifiedLayout', read.uncertifiedLayout]] as const, report = resolveRenderRequestForExecution(source, {}, 'svg'), strict = resolveRenderRequestForExecution(source, { layoutSafety: 'strict' }, 'svg')
    const captured = encodeRouteFinalFields(read, metadata, report, 'flowchart:final')
    expect(captured.uncertifiedLayout?.violations.some(row => row.kind === 'nodeOverlaps')).toBe(true)
    expect(assessRouteFinalLayout(read, metadata, report, 'flowchart:final')).toEqual(captured.uncertifiedLayout)
    expect(() => assessRouteFinalLayout(read, metadata, strict, 'flowchart:final')).toThrow('nodeOverlaps:')
    expect(() => encodeRouteFinalFields(read, metadata, strict, 'flowchart:final')).toThrow('nodeOverlaps:')
  })
})
