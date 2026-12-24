import { constructSwimlaneFinalGraph } from '../swimlane/positioned-access.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlane } from '../swimlane/layout.ts'
import { resolveRenderStyle } from '../styles.ts'
import { graphGroupHeader } from '../graph-group-header.ts'
import { positionedHeaderRouteFindings } from '../layout/certification.ts'
import { onOriginal, renderOnBasalt } from './helpers/basalt-public.ts'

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
    const recorded = (result.output).inputs.recorded
    for (const surface of recorded.surfaces) if (surface.kind === 'group-lane-path') {
      // The genuine programme declares these paint operands derived, even
      // when an outline's numbers coincide with its semantic source frame.
      expect(surface.program.frame).not.toBe(surface.sourceBox)
      if (surface.program.kind === 'pool-lane-outline') expect(surface.program.band).not.toBe(surface.sourceBox)
    }
    for (const surface of result.output.surfaces.filter(surface => surface.geometry.kind === 'group-lane-path')) {
      if (surface.geometry.kind !== 'group-lane-path') throw new Error('Expected actual lane programme operands')
      expect(result.output.emission.surfaceGeometry.boxes.owner[surface.geometry.program.frame]).toBe(surface.declaredOwner)
      expect(surface.pathData).toBeDefined()
      expect(Object.isFrozen(surface.geometry.program)).toBe(true)
    }
    expect(result.output.surfaces.some(surface => surface.geometry.kind === 'group-lane-path')).toBe(true)
    const rotated = [...result.output.components.labelLeaves?.observation.operations.entries() ?? []].filter(([, operation]) => operation.transform)
    if (direction === 'LR' || direction === 'RL') {
      expect(rotated.length).toBe(2)
      for (const [at, operation] of rotated) {
        expect(operation.transform?.angle).toBe(-90)
        if (!operation.transform) throw new Error('Expected actual source rotation')
        const raw = recorded.geometry.points, anchor = recorded.labelList.operations[at]!.primitive.index
        expect(operation.transform.cx).toBe(raw.x[anchor]!)
        expect(operation.transform.cy).toBe(raw.y[anchor]!)
        expect(result.output.svg).toContain(`transform="${operation.transform.serialized}"`)
      }
    } else expect(rotated.length).toBe(0)
  }
})

test('wide lane strokes keep the original path envelope and turned-text viewport policy', () => {
  const input = '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[Long First lane header]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA -->|caption| B\nstyle One stroke:#663399,stroke-width:128px\nstyle Two stroke:#336699,stroke-width:96px'
  const options = { embedFontImport: false, padding: 0 }
  const expected = onOriginal(() => renderMermaidSVGWithReceipt(input, options)), result = renderOnBasalt(input, options)
  // Observed from the unchanged original source, before the direct repair.
  expect(expected.svg).toContain('viewBox="-248 -248 701 823.12543554"')
  expect(result.svg).toBe(expected.svg)
  expect(result.output.viewport.relation).toBe('source-policy-expanded')
  expect(result.receipt.layoutCertification!.status).toBe(expected.receipt.layoutCertification!.status)
})
