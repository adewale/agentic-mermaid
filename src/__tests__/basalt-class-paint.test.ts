import { expect, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { renderResolvedScene } from '../index.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { resolveDiagramColors } from '../color-resolver.ts'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import { assertClassMarkerInk } from '../basalt/families/class/marker-ink.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import { MAX_OCCLUSION_OPERATIONS } from '../scene/direct-paint-emission.ts'
import type { Point } from '../types.ts'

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
