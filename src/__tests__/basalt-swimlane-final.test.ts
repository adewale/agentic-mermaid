import { constructSwimlaneFinalGraph } from '../swimlane/positioned-access.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlane } from '../swimlane/layout.ts'
import { resolveRenderStyle } from '../styles.ts'
import { graphGroupHeader } from '../graph-group-header.ts'
import { positionedHeaderRouteFindings } from '../layout/certification.ts'
import { scenePrimitiveUntransformed } from '../scene/inspection.ts'
import { onOriginal, paintRecords, renderOnBasalt } from './helpers/basalt-public.ts'

const body = 'flowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B'
const source = '---\nconfig:\n  layout: swimlane\n---\n' + body

test('the same Swimlane final constructor preserves actual header report/strict payloads', () => {
  const graph = layoutSwimlane(parseMermaid(body)), style = resolveRenderStyle({}), band = graphGroupHeader(graph.groups[0]!, style).band
  const edge = { ...graph.edges[0]!, points: [{ x: band.x + band.width / 4, y: band.y + band.height / 4 }, { x: band.x + band.width / 2, y: band.y + band.height / 2 }] }
  const seeded = { ...graph, edges: [edge] }, findings = positionedHeaderRouteFindings(seeded, style, false)
  expect(findings.length).toBeGreaterThan(0)
  const read = { width: () => graph.width, height: () => graph.height, nodes: () => graph.nodes, groups: () => graph.groups, edges: () => [edge] }
  const report = constructSwimlaneFinalGraph(read, style, 'report')
  expect(report.uncertifiedLayout?.violations).toEqual(findings.map(finding => finding.drawable!))
  expect(Object.keys(report)).toEqual(['width', 'height', 'nodes', 'groups', 'edges', 'uncertifiedLayout'])
  expect(() => constructSwimlaneFinalGraph(read, style, 'strict')).toThrow(findings[0]!.text)
})

test('source-filled lane groups use the original path and turned-title programmes on the fresh drawing slab', () => {
  for (const direction of ['LR', 'RL', 'TD', 'BT']) {
    const input = source.replace('flowchart LR', `flowchart ${direction}`)
    const options = { padding: 13.125, embedFontImport: false }
    const expected = onOriginal(() => renderMermaidSVGWithReceipt(input, options)), result = renderOnBasalt(input, options)
    expect(result.svg).toBe(expected.svg)
    expect(result.receipt.layoutCertification!.status).toBe(expected.receipt.layoutCertification!.status)
    const records = paintRecords(result.output)
    expect(records.some(({ primitive, read }) => primitive.id.startsWith('group-outline:') && read.kind === 'shape' && read.geometry.kind === 'path')).toBe(true)
    const turned = records.filter(({ primitive }) => !scenePrimitiveUntransformed(primitive))
    expect(turned.map(({ primitive }) => primitive.kind)).toEqual(direction === 'LR' || direction === 'RL' ? ['text', 'text'] : [])
    expect(result.svg.match(/ transform="rotate\(-90 /g)?.length ?? 0).toBe(turned.length)
  }
})

test('wide lane strokes keep the original path envelope and turned-text viewport policy', () => {
  const input = '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[Long First lane header]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA -->|caption| B\nstyle One stroke:#663399,stroke-width:128px\nstyle Two stroke:#336699,stroke-width:96px'
  const options = { embedFontImport: false, padding: 0 }
  const expected = onOriginal(() => renderMermaidSVGWithReceipt(input, options)), result = renderOnBasalt(input, options)
  // Observed from the unchanged original source, before the direct repair.
  expect(expected.svg).toContain('viewBox="-248 -248 701 823.12543554"')
  expect(result.svg).toBe(expected.svg)
  expect(result.output.viewport.expanded).toBe(true)
  expect(result.receipt.layoutCertification!.status).toBe(expected.receipt.layoutCertification!.status)
})
