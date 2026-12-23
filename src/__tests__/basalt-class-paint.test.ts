import { expect, test } from 'bun:test'
import { parseClassDiagram } from '../class/parser.ts'
import { lowerClassScene } from '../class/renderer.ts'
import { resolveDiagramColors } from '../color-resolver.ts'
import { basaltClassDrawing, layoutClassModel, positionedClassView } from '../basalt/families/class/index.ts'
import { assertClassMarkerInk } from '../basalt/families/class/marker-ink.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { MAX_OCCLUSION_OPERATIONS } from '../scene/direct-paint-emission.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import type { Point, RenderOptions } from '../types.ts'

// Basalt's class drawing against the positioned class renderer, which still
// draws a positioned view the position cache copied (TODO.md TRANS-11), as
// backend bytes for one layout; and Basalt's marker admission.
const parse = (source: string, title?: string) => {
  const lines = source.split('\n').slice(1)
  return { ...parseClassDiagram(lines, lines), ...(title ? { title } : {}) }
}
const colors = { bg: '#ffffff', fg: '#111111' }

const DRAWINGS: Array<{ name: string; source: string; title?: string; options?: RenderOptions; styleFace?: InternalStyleFace }> = [
  {
    // Every mark kind: namespace frame, annotation, members with visibility,
    // static and abstract runs, a lollipop interface, a note, a caption,
    // cardinalities, a link with a tooltip and a classDef paint.
    name: 'cards, frames, members, notes and texts',
    source: 'classDiagram\nnamespace Shop {\n  class Order {\n    <<entity>>\n    +String id$\n    -total() Money*\n  }\n}\nclass Line~T~\nOrder "1" *-- "*" Line : has\nOrder ()-- Billing\nnote for Order "orders"\nclick Order href "https://example.com" "Open"\nclassDef hot fill:#fdd,stroke:#a00\nclass Line:::hot',
    title: 'Shop',
  },
  {
    name: 'rounded routes and markers on both ends',
    source: 'classDiagram\nA <|--|> B\nA ..> C : uses\nB o-- C',
    styleFace: { edge: { bendRadius: 6 } },
  },
]

for (const { name, source, title, options = {}, styleFace } of DRAWINGS) test(`class drawing writes the positioned renderer's bytes: ${name}`, () => {
  const diagram = parse(source, title), ctx = { colors, resolved: { renderOptions: options, ...(styleFace ? { styleFace } : {}) } } as never
  const placement = layoutClassModel(classModel(diagram, options, source, styleFace))
  const basalt = sceneLowering(basaltClassDrawing(placement))({ ...(ctx as object), positioned: undefined } as never)
  const positioned = lowerClassScene({ ...(ctx as object), positioned: positionedClassView(placement) } as never)
  expect(DefaultBackend.render(basalt, { seed: 0 })).toBe(DefaultBackend.render(positioned, { seed: 0 }))
})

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
