import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import type { SwimlaneAccess } from '../basalt/swimlane/access.ts'
import { createSwimlaneStorage } from '../basalt/swimlane/storage.ts'
import { LayoutCertificationError } from '../layout/certification-error.ts'
import { scenePrimitiveUntransformed } from '../scene/inspection.ts'
import { paintRecords, renderOnBasalt } from './helpers/basalt-public.ts'

const body = 'flowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B'
const source = '---\nconfig:\n  layout: swimlane\n---\n' + body

// A route seeded through the first lane's header band, just before the final
// constructor reads the routes.
function withSeededHeaderRoute(layoutSafety: 'report' | 'strict') {
  type Access = SwimlaneAccess<any, any, any, any>
  const lanes = ((input, options, title, channelled, gaps, createAccess) => layoutSwimlaneGeometry(input, options, title, channelled, gaps, style => {
    const access = createAccess(style) as Access
    return { ...access, finish(read, finishStyle, safety) {
      const edges = read.edges(), band = access.header(read.groups()[0]!, finishStyle).band
      access.route(edges[0]!, [{ x: band.x + band.width / 4, y: band.y + band.height / 4 }, { x: band.x + band.width / 2, y: band.y + band.height / 2 }], undefined, undefined)
      return access.finish({ ...read, edges: () => edges }, finishStyle, safety)
    } } satisfies Access
  })) as typeof layoutSwimlaneGeometry
  return createSwimlaneStorage(lanes, parseMermaid(body), { layoutSafety })
}

test('the Swimlane final constructor reports a route through a header band, or refuses it when strict', () => {
  const report = withSeededHeaderRoute('report')
  const violations = report.uncertifiedLayout?.violations ?? []
  expect(violations.length).toBeGreaterThan(0)
  expect(report.rootFields).toEqual(['width', 'height', 'nodes', 'groups', 'edges', 'uncertifiedLayout'])
  let refused: unknown
  try { withSeededHeaderRoute('strict') } catch (error) { refused = error }
  expect(refused).toBeInstanceOf(LayoutCertificationError)
  expect((refused as LayoutCertificationError).attempts.map(attempt => [attempt.strategy, attempt.violations.length])).toEqual([['swimlane:header-bands', violations.length]])
})

test('source-filled lane groups use the original path and turned-title programmes on the fresh drawing slab', () => {
  for (const direction of ['LR', 'RL', 'TD', 'BT']) {
    const input = source.replace('flowchart LR', `flowchart ${direction}`)
    const options = { padding: 13.125, embedFontImport: false }
    const result = renderOnBasalt(input, options)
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
  const result = renderOnBasalt(input, options)
  // Observed from the unchanged original source, before the direct repair.
  expect(result.svg).toContain('viewBox="-248 -248 701 823.12543554"')
  expect(result.output.viewport.expanded).toBe(true)
})
