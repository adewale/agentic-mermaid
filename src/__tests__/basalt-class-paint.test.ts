import { expect, spyOn, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutMermaidWithReceipt, renderMermaidSVGWithReceipt, verifyMermaid } from '../agent/core.ts'
import { renderResolvedScene } from '../index.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { resolveDiagramColors } from '../color-resolver.ts'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import * as markerInk from '../basalt/families/class/marker-ink.ts'
import { assertClassMarkerInk } from '../basalt/families/class/marker-ink.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import * as assertions from '../scene/assertions.ts'
import { connectorMarkerPaintRegions } from '../scene/bounds.ts'
import { MAX_OCCLUSION_OPERATIONS } from '../scene/direct-paint-emission.ts'
import type { ConnectorMark } from '../scene/ir.ts'
import { VISIBLE_SHAFT } from '../shared/edge-label-geometry.ts'
import type { Point, RenderOptions } from '../types.ts'

const parse = (source: string) => {
  const lines = source.split('\n').slice(1)
  return parseClassDiagram(lines, lines)
}

// Two hollow markers meeting the same card: the later one's background fill
// hides the earlier one's stroke unless the two stand apart. The check
// returns the cover in every layout safety, recorded for the layout's receipt.
test.each([
  ['a later marker covering an earlier marker stroke is found', 3, '#ffffff', true],
  ['a translucent marker covers nothing', 3, '#ffffff80', false],
  ['markers standing apart are admitted', 40, '#ffffff', false],
] as const)('class marker admission: %s', (_, gap, bg, covered) => {
  const source = 'classDiagram\nA o-- B\nA o-- C'
  const diagram = parse(source)
  const place = (options: RenderOptions) => {
    const placement = layoutClassModel(classModel(diagram, options, source))
    const routes: Point[][] = [[{ x: 100, y: 100 }, { x: 100, y: 200 }], [{ x: 100 + gap, y: 100 }, { x: 100 + gap, y: 200 }]]
    routes.forEach((points, i) => placement.slab.replacePathPoints(placement.routes[i]!.path, placement.model.relationOwners[i]!, points))
    return placement
  }
  const placement = place({}), strict = place({ layoutSafety: 'strict' })
  const palette = resolveDiagramColors({ bg }, {})
  if (covered) {
    expect(assertClassMarkerInk(placement, palette, createClassWork())).toEqual({ covered: 'Later marker relationship 1 A->C start covers actual stroke ink of relationship 0 A->B start', targets: ['A->B', 'A->C'] })
    expect(assertClassMarkerInk(strict, palette, createClassWork())).toEqual(assertClassMarkerInk(placement, palette, createClassWork()))
  } else for (const laid of [placement, strict]) expect(assertClassMarkerInk(laid, palette, createClassWork())).toBe('passed')
  // Decision 15: a check stopped by the work limit is never passed. With
  // too little work left to finish, the refusal is not found and the
  // verdict is unverified, at every remaining allowance.
  for (const remaining of [0, 1, 5, 20]) {
    const work = createClassWork()
    work.operations = MAX_OCCLUSION_OPERATIONS - remaining
    expect(assertClassMarkerInk(placement, palette, work)).toBe('unverified')
  }
})

// The Class layer gap holds both ends' markers as the look scales them, with
// a visible shaft between: official/class:classDiagram.md#14 in
// accessible-high-contrast drew two 2.6-wide inheritance heads across the
// fixed 60px gap, one's fill over the other's stroke, and its final paint
// certificate failed.
test('a class relationship\'s two markers stand apart in a look that scales them', async () => {
  const { source } = (await realDiagrams()).find(row => row.id === 'official/class:classDiagram.md#14')!
  const options: RenderOptions = { style: ['accessible-high-contrast'] }
  expect(renderMermaidSVGWithReceipt(source, { ...options, certify: true }).receipt.layoutCertification?.status).toBe('passed')
  const connectors: ConnectorMark[] = []
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    if ((node as { kind?: unknown }).kind === 'connector' && (node as { role?: unknown }).role === 'relationship' && 'route' in node) connectors.push(node as ConnectorMark)
    for (const value of Object.values(node)) visit(value)
  }
  visit(renderResolvedScene(source, options))
  expect(connectors).toHaveLength(1)
  const [start, end] = connectorMarkerPaintRegions(connectors[0]!)
  expect([start?.position, end?.position]).toEqual(['start', 'end'])
  // The route runs down from Animal to Zebra: each head's painted ink, its
  // stroke included, ends a visible shaft before the other's begins.
  expect(end!.bounds!.y - start!.bounds!.bottom).toBeGreaterThanOrEqual(VISIBLE_SHAFT)
})

// Decision 15 at the receipt: a marker-ink check that did not pass never
// certifies the layout as passed. Placement keeps a relationship's two
// markers apart (the 2.6 and 4 lines below certify), so a cover is drawn
// where the markers are not admitted: hand-drawn with a note, whose two
// 5-wide heads on Animal's face overlap and the later one's fill hides the
// earlier one's base stroke. The paint proof finds it (a later opaque
// endpoint-marker fill covers the stroke of a distinct marker), and report layout safety
// draws the layout recorded as uncertified while strict refuses it as the
// paint refusal, at rounded and square bends alike, on SVG and layout JSON,
// never as an engine defect (review R78-1); the layout receipt reads the
// sketched paint the SVG call draws (owner decision 108(4)). Rounded routes
// whose markers stand apart pass (R76-2). Every receipt surface, read up
// front or late, on the direct and the Scene path.
const sketchedFan = 'classDiagram\n    direction LR\n    Animal <|-- Duck\n    Animal <|-- Fish\n    note "hi"'
test.each([
  ['two markers at rounded bends', 'classDiagram\n    Animal <|--|> Zebra', { lineWidth: 2.6, bendRadius: 8 }, 'passed', [], false],
  ['two markers at square bends', 'classDiagram\n    Animal <|--|> Zebra', { lineWidth: 2.6, bendRadius: 0 }, 'passed', [], false],
  // A 4-wide head's envelope reaches its card's text: unverified, not covered.
  ['two markers at rounded bends, wide line', 'classDiagram\n    Animal <|--|> Zebra', { lineWidth: 4, bendRadius: 8 }, 'unverified', [], false],
  ['one marker at rounded bends', 'classDiagram\n    Animal <|-- Zebra', { lineWidth: 2.6, bendRadius: 8 }, 'passed', [], false],
  ['markers apart at rounded bends', 'classDiagram\n    Animal <|-- Duck\n    Duck <|-- Fish\n    Animal --> Fish', { lineWidth: 2.6, bendRadius: 10 }, 'passed', [], false],
  // The paint proof leaves these markers' envelopes unverified on its own.
  ['markers near at rounded bends', 'classDiagram\n    Animal <|-- Duck\n    Animal <|-- Fish\n    Duck --> Fish', { lineWidth: 2.6, bendRadius: 10 }, 'unverified', [], false],
  ['markers not admitted at square bends', sketchedFan, ['hand-drawn', { roles: { edge: { lineWidth: 5, bendRadius: 0 } } }], 'failed', ['MARKER_OCCLUDED'], true],
  ['markers not admitted at rounded bends', sketchedFan, ['hand-drawn', { roles: { edge: { lineWidth: 5, bendRadius: 8 } } }], 'unverified', ['POTENTIAL_OCCLUSION'], true],
] as const)('class receipts and the marker-ink check: %s', (_, source, style, certified, issued, covered) => {
  const options = { style: Array.isArray(style) ? style : { roles: { edge: style } } } as RenderOptions
  type Receipt = { layoutCertification?: { status: string; issues: readonly { code: string; message: string }[] }; uncertifiedLayout?: { violations: readonly { kind: string }[] } }
  // Each read renders its own source, so none is answered from another's output.
  const read = (path: string, scene: boolean, receiptOf: (source: string) => Receipt) => {
    const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => scene)
    try {
      const receipt = receiptOf(`${source}\n%% ${path} ${scene}`), { status, issues } = receipt.layoutCertification!
      const marker = issues.filter(issue => issue.code === 'MARKER_OCCLUDED' || /Class marker-ink|^Later marker/.test(issue.message)).map(issue => issue.code)
      return [path, scene, status, marker, receipt.uncertifiedLayout?.violations.map(violation => violation.kind) ?? []] as unknown[]
    } finally { switched.mockRestore() }
  }
  const reads = [true, false].flatMap(scene => [
    read('svg', scene, text => renderMermaidSVGWithReceipt(text, { ...options, certify: true }).receipt),
    read('layout', scene, text => layoutMermaidWithReceipt(text, { ...options, certify: true }).receipt),
    read('svg late', scene, text => renderMermaidSVGWithReceipt(text, options).receipt),
    read('layout late', scene, text => layoutMermaidWithReceipt(text, options).receipt),
  ])
  const drawn = covered ? ['markerCovers'] : []
  expect(reads).toEqual([true, false].flatMap(scene => ['svg', 'layout', 'svg late', 'layout late'].map(path => [path, scene, certified, issued, drawn] as unknown[])))
  // Verify names a cover once, by the relationships the marker-ink check
  // names, not again by the marks that paint it (plan decision 104(1)).
  const verification = verifyMermaid(`${source}\n%% verify`, { renderOptions: options })
  expect(verification.warnings.flatMap(warning => warning.code === 'LAYOUT_UNCERTIFIED' ? [warning.violation] : [])).toEqual(drawn)
  expect(verification.ok).toBe(!covered && certified !== 'failed')
  // Strict layout safety refuses whatever report records as uncertified,
  // with the paint refusal on every path: the source, not the engine.
  const strict = { ...options, layoutSafety: 'strict' } as const
  const refusal = (draw: () => unknown): unknown => { try { return draw() && 'drawn' } catch (error) { return (error as { code?: unknown }).code } }
  const refusals = [
    refusal(() => renderMermaidSVGWithReceipt(`${source}\n%% strict svg`, strict)),
    refusal(() => layoutMermaidWithReceipt(`${source}\n%% strict layout`, strict)),
    verifyMermaid(`${source}\n%% strict verify`, { renderOptions: strict }).warnings.filter(warning => warning.code !== 'LAYOUT_UNCERTIFIED').map(warning => [warning.code, 'origin' in warning ? warning.origin : undefined]),
  ]
  const refused = covered || certified !== 'passed'
  expect(refusals).toEqual(refused ? ['PAINT_LAYOUT_CERTIFICATION_FAILED', 'PAINT_LAYOUT_CERTIFICATION_FAILED', [['RENDER_FAILED', 'source']]] : ['drawn', 'drawn', []])
})

// Review R77-2: on the rough and hybrid backends verify reports a failed,
// drawable paint certificate as on the default one, so a cover the paint
// proof finds fails verify without the Class marker-ink check. Here the
// paint proof finds two covers of relationship 0's marker, by relationships
// 1 and 2; the check finds the first and names it by relationships and ends,
// and verify does not repeat that one as MARKER_OCCLUDED, only the other.
test.each(['hand-drawn', 'freehand'])('verify fails a %s Class drawing whose paint certificate failed', async look => {
  const { source } = (await realDiagrams()).find(row => row.id === 'official/class:classDiagram.md#0')!
  const options = { style: [look, { roles: { edge: { lineWidth: 5, bendRadius: 0 } } }] } as RenderOptions
  const checked = verifyMermaid(`${source}\n%% checked`, { renderOptions: options })
  expect(checked.ok).toBe(false)
  expect(coverWarnings(checked)).toEqual([['markerCovers', ['Animal->Duck', 'Animal->Fish']], ['MARKER_OCCLUDED', ['marker-overlay:0', 'marker-overlay:2']]])
  const unchecked = spyOn(markerInk, 'assertClassMarkerInk').mockImplementation(() => 'passed')
  try {
    const verification = verifyMermaid(`${source}\n%% unchecked`, { renderOptions: options })
    expect(verification.layoutCertification?.status).toBe('failed')
    expect(verification.ok).toBe(false)
    expect(coverWarnings(verification)).toEqual([['MARKER_OCCLUDED', ['marker-overlay:0', 'marker-overlay:1', 'marker-overlay:2']]])
  } finally { unchecked.mockRestore() }
})

// Each relationship occurrence's cover warns once: of three parallel
// relationships whose markers cover each other in turn, the check names the
// first cover, and the paint proof's cover of the second by the third still
// warns, though all three share one name.
test('verify warns once for each covered relationship occurrence', () => {
  const options = { style: ['hand-drawn', { roles: { edge: { lineWidth: 5, bendRadius: 0 } } }] } as RenderOptions
  const verification = verifyMermaid('classDiagram\n    Animal <|-- Duck\n    Animal <|-- Duck\n    Animal <|-- Duck\n    note "hi"', { renderOptions: options })
  expect(coverWarnings(verification)).toEqual([['markerCovers', ['Animal->Duck']], ['MARKER_OCCLUDED', ['marker-overlay:1', 'marker-overlay:2']]])
})

const coverWarnings = (verification: ReturnType<typeof verifyMermaid>) => verification.warnings.flatMap(warning => warning.code === 'LAYOUT_UNCERTIFIED' ? [[warning.violation, warning.targets]] : [])

// The resolved Scene is public JSON, so its field order is output that SVG
// bytes do not show.
test('a note\'s resolved Scene children carry their mark before their indent', async () => {
  const { source } = (await realDiagrams()).find(row => row.id.endsWith('classDiagram.md#28'))!
  const parts = JSON.parse(JSON.stringify(renderResolvedScene(source))).parts as Array<{ node: { role?: string; children?: object[] } }>
  const notes = parts.filter(({ node }) => node.role === 'note')
  expect(notes.length).toBeGreaterThan(0)
  for (const { node } of notes) {
    expect(node.children!.length).toBeGreaterThan(1)
    for (const child of node.children!) expect(Object.keys(child)).toEqual(['node', 'indent'])
  }
})
