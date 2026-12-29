import { expect, spyOn, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutMermaidWithReceipt, renderMermaidSVGWithReceipt } from '../agent/core.ts'
import { renderResolvedScene } from '../index.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { resolveDiagramColors } from '../color-resolver.ts'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import { assertClassMarkerInk } from '../basalt/families/class/marker-ink.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import * as assertions from '../scene/assertions.ts'
import { MAX_OCCLUSION_OPERATIONS } from '../scene/direct-paint-emission.ts'
import type { Point, RenderOptions } from '../types.ts'

const parse = (source: string) => {
  const lines = source.split('\n').slice(1)
  return parseClassDiagram(lines, lines)
}

// Two hollow markers meeting the same card: the later one's background fill
// hides the earlier one's stroke unless the two stand apart.
test.each([
  ['a later marker covering an earlier marker stroke is refused', 3, '#ffffff', true],
  ['a translucent marker covers nothing', 3, '#ffffff80', false],
  ['markers standing apart are admitted', 40, '#ffffff', false],
] as const)('class marker admission: %s', (_, gap, bg, refused) => {
  const source = 'classDiagram\nA o-- B\nA o-- C'
  const diagram = parse(source)
  const placement = layoutClassModel(classModel(diagram, {}, source))
  const routes: Point[][] = [[{ x: 100, y: 100 }, { x: 100, y: 200 }], [{ x: 100 + gap, y: 100 }, { x: 100 + gap, y: 200 }]]
  routes.forEach((points, i) => placement.slab.replacePathPoints(placement.routes[i]!.path, placement.model.relationOwners[i]!, points))
  const palette = resolveDiagramColors({ bg }, {})
  const basalt = () => assertClassMarkerInk(placement, palette, createClassWork())
  if (refused) expect(basalt).toThrow('covers actual stroke ink')
  else expect(basalt()).toBe('passed')
  // Decision 15: a check stopped by the work limit is never passed. With
  // too little work left to finish, the refusal is not found and the
  // verdict is unverified, at every remaining allowance.
  for (const remaining of [0, 1, 5, 20]) {
    const work = createClassWork()
    work.operations = MAX_OCCLUSION_OPERATIONS - remaining
    expect(assertClassMarkerInk(placement, palette, work)).toBe('unverified')
  }
})

// Decision 15 at the receipt: a marker-ink check that did not pass never
// certifies the layout as passed. With a 2.6 line and rounded bends, the two
// inheritance markers of official/class:classDiagram.md#14 overlap and the
// later one's fill hides the earlier one's base stroke; the paint proof
// alone passes it, and the check reports the cover, as rounded routes end on
// straight legs (review R76-2). A hand-drawn diagram with a note draws
// markers the check does not admit (R76-1). Rounded routes whose markers
// stand apart pass. Every receipt surface, read up front or late, on the
// direct and the Scene path.
test.each([
  ['two markers at rounded bends', 'classDiagram\n    Animal <|--|> Zebra', { lineWidth: 2.6, bendRadius: 8 }, 'unverified', true],
  ['one marker at rounded bends', 'classDiagram\n    Animal <|-- Zebra', { lineWidth: 2.6, bendRadius: 8 }, 'passed', false],
  ['two markers at square bends', 'classDiagram\n    Animal <|--|> Zebra', { lineWidth: 2, bendRadius: 0 }, 'passed', false],
  ['markers apart at rounded bends', 'classDiagram\n    Animal <|-- Duck\n    Duck <|-- Fish\n    Animal --> Fish', { lineWidth: 2.6, bendRadius: 10 }, 'passed', false],
  // The paint proof leaves these markers' envelopes unverified on its own.
  ['markers near at rounded bends', 'classDiagram\n    Animal <|-- Duck\n    Animal <|-- Fish\n    Duck --> Fish', { lineWidth: 2.6, bendRadius: 10 }, 'unverified', false],
  ['markers not admitted', 'classDiagram\n    direction LR\n    Animal <|--|> Zebra\n    note "hi"', ['hand-drawn', { roles: { edge: { lineWidth: 3 } } }], 'unverified', true],
] as const)('class receipts and an unfinished marker-ink check: %s', (_, source, style, status, named) => {
  const options = { style: Array.isArray(style) ? style : { roles: { edge: style } } } as RenderOptions
  // Each read renders its own source, so none is answered from another's output.
  const read = (path: string, scene: boolean, certificate: (source: string) => { status: string; issues: readonly { code: string; message: string }[] } | undefined) => {
    const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => scene)
    try {
      const { status, issues } = certificate(`${source}\n%% ${path} ${scene}`)!
      return [path, scene, status, issues.filter(issue => /Class marker-ink|^Later marker/.test(issue.message)).map(issue => issue.code)]
    } finally { switched.mockRestore() }
  }
  const reads = [true, false].flatMap(scene => [
    read('svg', scene, text => renderMermaidSVGWithReceipt(text, { ...options, certify: true }).receipt.layoutCertification),
    read('layout', scene, text => layoutMermaidWithReceipt(text, { ...options, certify: true }).receipt.layoutCertification),
    read('svg late', scene, text => { const { receipt } = renderMermaidSVGWithReceipt(text, options); return receipt.layoutCertification }),
    read('layout late', scene, text => { const { receipt } = layoutMermaidWithReceipt(text, options); return receipt.layoutCertification }),
  ])
  const reason = named ? ['POTENTIAL_OCCLUSION'] : []
  expect(reads).toEqual([true, false].flatMap(scene => ['svg', 'layout', 'svg late', 'layout late'].map(path => [path, scene, status, reason])))
})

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
