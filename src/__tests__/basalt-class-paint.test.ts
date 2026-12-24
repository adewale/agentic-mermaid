import { expect, test } from 'bun:test'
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
  ['a later marker covering an earlier marker stroke is refused', 3, true],
  ['markers standing apart are admitted', 40, false],
] as const)('class marker admission: %s', (_, gap, refused) => {
  const source = 'classDiagram\nA o-- B\nA o-- C'
  const diagram = parse(source)
  const placement = layoutClassModel(classModel(diagram, {}, source))
  const routes: Point[][] = [[{ x: 100, y: 100 }, { x: 100, y: 200 }], [{ x: 100 + gap, y: 100 }, { x: 100 + gap, y: 200 }]]
  routes.forEach((points, i) => placement.slab.replacePathPoints(placement.routes[i]!.path, placement.model.relationOwners[i]!, points))
  const palette = resolveDiagramColors({}, {})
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
