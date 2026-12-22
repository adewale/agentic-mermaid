import { readConstructedGraphPaintInputs } from '../basalt/svg/graph-document.ts'
import { certifyGraphPaint } from '../basalt/certify/graph-paint.ts'
import { renderMermaidSVG } from '../index.ts'
import { writeCertifiedRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { expect, test } from 'bun:test'
import '../index.ts'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlane } from '../swimlane/layout.ts'
import { resolveRenderStyle } from '../styles.ts'
import { graphGroupHeader } from '../graph-group-header.ts'
import { positionedHeaderRouteFindings } from '../layout/certification.ts'
import { captureFinalGraphProgram, constructSwimlaneFinalGraph, hasMutableFinalGraphProgramme, isFinishedPositionedGraph, materializeFinalGraphProgram } from '../layout/positioned-values.ts'
import { clonePositioned, readCachedFinalGraphProgram, withCachedFinalGraphProgram } from '../experimental/position-cache.ts'
import { positionResolvedFamily, positionedCachePolicy } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { hasConstructedBundleRoute } from '../layout/bundle-routes.ts'
import type { PositionedGraph } from '../types.ts'

const body = 'flowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B'
const source = '---\nconfig:\n  layout: swimlane\n---\n' + body

test('actual mutable Swimlane fields and private clone preserve order, floats, aliases and construction without source sharing', () => {
  const graph = layoutSwimlane(parseMermaid(body), { padding: 13.125 }, 'Actual title'), original = { result: { positioned: graph } }
  expect(Object.keys(graph)).toEqual(['width', 'height', 'nodes', 'groups', 'edges', 'title'])
  expect(isFinishedPositionedGraph(graph)).toBe(false)
  expect(hasMutableFinalGraphProgramme(graph)).toBe(true)
  expect(Object.isFrozen(graph)).toBe(false)
  // Actual current fields govern capture, including raw Float64 values and
  // a source reference replacement after the mutable constructor returned.
  graph.nodes[0]!.x = -0
  graph.nodes[1]!.x = 1.23456789012345
  graph.edges[0]!.labelPosition = graph.edges[0]!.points[0]
  const copied = clonePositioned(original, true, true)
  expect(hasMutableFinalGraphProgramme(copied.result.positioned)).toBe(false)
  expect(() => captureFinalGraphProgram(copied, 17, [])).toThrow('actual finished graph')
  const program = captureFinalGraphProgram(copied, 17, [], original)
  if (!program) throw new Error('Expected actual constructor and private-copy programme')
  expect(program.mutable).toBe(true)
  const restored = materializeFinalGraphProgram(program, []), value = restored.result.positioned as PositionedGraph
  expect(restored).toEqual(original)
  expect(Object.keys(value)).toEqual(Object.keys(graph))
  expect(isFinishedPositionedGraph(value)).toBe(false)
  expect(Object.isFrozen(value)).toBe(false)
  expect(Object.is(value.nodes[0]!.x, -0)).toBe(true)
  expect(value.nodes[1]!.x).toBe(1.23456789012345)
  expect(value.edges[0]!.labelPosition).toBe(value.edges[0]!.points[0])
  for (const [at, edge] of value.edges.entries()) {
    const prior = graph.edges[at]!
    expect(hasConstructedBundleRoute(edge)).toBe(hasConstructedBundleRoute(prior))
    for (const [index, point] of edge.points.entries()) expect(edge.labelPosition === point).toBe(prior.labelPosition === prior.points[index])
  }
  const before = value.nodes[0]!.x
  value.nodes[0]!.x += .125
  expect((materializeFinalGraphProgram(program, []).result.positioned as PositionedGraph).nodes[0]!.x).toBe(before)
  copied.result.positioned.nodes[0]!.x += .125
  expect(captureFinalGraphProgram(copied, 17, [], original)).toBeUndefined()
})

test('public mutable copies never alter the retained Swimlane flat fields or inherit source constructor ownership', () => {
  const request = resolveRenderRequestForExecution(source, { padding: 13.125 }, 'svg')
  const first = positionResolvedFamily('flowchart', request), graph = first.positioned as PositionedGraph, x = graph.nodes[0]!.x, width = graph.width
  expect(isFinishedPositionedGraph(graph)).toBe(false)
  graph.nodes[0]!.x += 123; graph.width = -1
  const again = positionResolvedFamily('flowchart', request), next = again.positioned as PositionedGraph
  expect(next).not.toBe(graph); expect(next.nodes[0]).not.toBe(graph.nodes[0])
  expect(next.nodes[0]!.x).toBe(x); expect(next.width).toBe(width)
  expect(isFinishedPositionedGraph(next)).toBe(false)
  expect(hasMutableFinalGraphProgramme(next)).toBe(false)
  const policy = positionedCachePolicy('flowchart', request)
  if (!policy.boundedKey) throw new Error('Expected original complete-layout key')
  const program = withCachedFinalGraphProgram(policy.descriptor, policy.boundedKey, request, op => readCachedFinalGraphProgram(op, request))
  expect(program?.mutable).toBe(true)
})

test('the same Swimlane final constructor preserves actual header report/strict payloads and refuses plain source association', () => {
  const graph = layoutSwimlane(parseMermaid(body)), style = resolveRenderStyle({}), band = graphGroupHeader(graph.groups[0]!, style).band
  const edge = { ...graph.edges[0]!, points: [{ x: band.x + band.width / 4, y: band.y + band.height / 4 }, { x: band.x + band.width / 2, y: band.y + band.height / 2 }] }
  const seeded = { ...graph, edges: [edge] }, findings = positionedHeaderRouteFindings(seeded, style, false)
  expect(findings.length).toBeGreaterThan(0)
  const read = { width: () => graph.width, height: () => graph.height, nodes: () => graph.nodes, groups: () => graph.groups, edges: () => [edge] }
  const report = constructSwimlaneFinalGraph(read, style, 'report')
  expect(report.uncertifiedLayout?.violations).toEqual(findings.map(finding => finding.drawable!))
  expect(Object.keys(report)).toEqual(['width', 'height', 'nodes', 'groups', 'edges', 'uncertifiedLayout'])
  expect(hasMutableFinalGraphProgramme(report)).toBe(true)
  expect(() => constructSwimlaneFinalGraph(read, style, 'strict')).toThrow(findings[0]!.text)
  expect(hasMutableFinalGraphProgramme(seeded)).toBe(false)
  expect(() => captureFinalGraphProgram({ result: { positioned: seeded } }, 17, [])).toThrow('actual finished graph')
})

test('private-copy custody observes a source getter once and never treats its unproven snapshot as a constructor programme', () => {
  const graph = layoutSwimlane(parseMermaid(body)), original = { result: { positioned: graph } }
  let gets = 0
  Object.defineProperty(graph.nodes[0]!, 'extra', { enumerable: true, get() { gets++; return 99 } })
  const copy = clonePositioned(original, true, true)
  expect(gets).toBe(1)
  expect(captureFinalGraphProgram(copy, 17, [], original)).toBeUndefined()
  expect(gets).toBe(1)
})

test('source-filled lane groups use the original path and turned-title programmes on the fresh drawing slab', () => {
  for (const direction of ['LR', 'RL', 'TD', 'BT']) {
    const input = source.replace('flowchart LR', `flowchart ${direction}`)
    const options = { padding: 13.125, embedFontImport: false }
    const expected = renderMermaidSVG(input, options)
    const result = writeCertifiedRouteGraphSvg(input, options, {})
    expect(result.output.svg).toBe(expected)
    expect(result.output.viewport.status).toBe('unverified')
    expect(certifyGraphPaint(result.output).receipt.status).toBe('unverified')
    const recorded = readConstructedGraphPaintInputs(result.output).recorded
    for (const surface of recorded.surfaces) if (surface.kind === 'group-lane-path') {
      // The genuine programme declares these paint operands derived, even
      // when an outline's numbers coincide with its semantic source frame.
      expect(surface.program.frame).not.toBe(surface.sourceBox)
      if (surface.program.kind === 'pool-lane-outline') expect(surface.program.band).not.toBe(surface.sourceBox)
    }
    for (const surface of result.output.surfaces.filter(surface => surface.kind === 'group-lane-path')) {
      if (surface.geometry.kind !== 'group-lane-path') throw new Error('Expected actual lane programme operands')
      expect(surface.primitive).toBeUndefined()
      expect(result.output.emission.surfaceGeometry.boxes.owner[surface.geometry.program.frame]).toBe(surface.declaredOwner)
      expect(surface.pathData).toBeDefined()
      expect(Object.isFrozen(surface.geometry.program)).toBe(true)
    }
    expect(recorded.geometry.identity).toBe(result.output.source.identity)
    expect(result.output.surfaces.some(surface => surface.kind === 'group-lane-path')).toBe(true)
    const rotated = result.output.components.labelLeaves?.observation.operations.filter(operation => operation.transform)
    if (direction === 'LR' || direction === 'RL') {
      expect(rotated?.length).toBe(2)
      for (const operation of rotated ?? []) {
        expect(operation.transform?.angle).toBe(-90)
        expect(operation.ownAttributes.transform).toBe('present')
        if (!operation.transform) throw new Error('Expected actual source rotation')
        const raw = recorded.geometry.points
        expect(operation.transform.cx).toBe(raw.x[operation.sourcePrimitive.index]!)
        expect(operation.transform.cy).toBe(raw.y[operation.sourcePrimitive.index]!)
        expect(result.output.svg).toContain(`transform="${operation.transform.serialized}"`)
      }
    } else expect(rotated?.length).toBe(0)
  }
})

test('wide lane strokes keep the original path envelope and turned-text viewport policy', () => {
  const input = '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[Long First lane header]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA -->|caption| B\nstyle One stroke:#663399,stroke-width:128px\nstyle Two stroke:#336699,stroke-width:96px'
  const options = { embedFontImport: false, padding: 0 }
  const expected = renderMermaidSVG(input, options), result = writeCertifiedRouteGraphSvg(input, options, {}).output
  // Observed from the unchanged original source, before the direct repair.
  expect(expected).toContain('viewBox="-248 -248 701 823.12543554"')
  expect(result.svg).toBe(expected)
  expect(result.viewport.relation).toBe('source-policy-expanded')
  expect(result.viewport.status).toBe('unverified')
  expect(certifyGraphPaint(result).receipt.status).not.toBe('passed')
})
