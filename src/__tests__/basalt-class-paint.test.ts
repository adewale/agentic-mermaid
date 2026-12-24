import { expect, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutClassDiagram } from '../class/layout.ts'
import { assertClassMarkerMeaning } from '../class/marker-admission.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { renderResolvedScene } from '../index.ts'
import { basaltGraphKitSelection, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import { lowerClassScene } from '../class/renderer.ts'
import { resolveDiagramColors } from '../color-resolver.ts'
import { basaltClassDrawing, layoutClassModel, positionedClassView } from '../basalt/families/class/index.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { assertClassMarkerInk } from '../basalt/families/class/marker-ink.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { MAX_OCCLUSION_OPERATIONS } from '../scene/direct-paint-emission.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import type { Point, RenderOptions } from '../types.ts'

// Basalt's class drawing against the positioned class renderer, the oracle,
// as backend bytes; its positioned view against the positioned layout; and
// Basalt's marker admission against the positioned one.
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
  const basalt = sceneLowering(basaltClassDrawing(layoutClassModel(classModel(diagram, options, source, styleFace))))({ ...(ctx as object), positioned: undefined } as never)
  const positioned = lowerClassScene({ ...(ctx as object), positioned: layoutClassDiagram(structuredClone(diagram), options, styleFace) } as never)
  expect(DefaultBackend.render(basalt, { seed: 0 })).toBe(DefaultBackend.render(positioned, { seed: 0 }))
})

// A custom measurement profile installed around layout measures Basalt's text
// as it measures the positioned layout's (italic text far wider here).
const WIDE_ITALIC = createTextMeasurementExecution({ id: 'test:class-italic', version: '1.0.0', measure: input => input.fontStyle === 'italic' ? 320 : input.text.length * 7 }, 'Inter')
for (const { name, source, title, options = {}, styleFace } of DRAWINGS) for (const [profile, execution] of [['default', undefined], ['custom', WIDE_ITALIC]] as const) test(`class positioned view equals the positioned layout: ${name}, ${profile} measurement`, () => {
  const diagram = parse(source, title)
  withTextMeasurementExecution(execution, () => expect(positionedClassView(layoutClassModel(classModel(diagram, options, source, styleFace)))).toStrictEqual(layoutClassDiagram(structuredClone(diagram), options, styleFace)))
})

// Two hollow markers meeting the same card: the later one's background fill
// hides the earlier one's stroke unless the two stand apart.
test.each([
  ['a later marker covering an earlier marker stroke is refused', 3, true],
  ['markers standing apart are admitted', 40, false],
] as const)('class marker admission: %s', (_, gap, refused) => {
  const source = 'classDiagram\nA o-- B\nA o-- C'
  const diagram = parse(source)
  const placement = layoutClassModel(classModel(diagram, {}, source)), positioned = layoutClassDiagram(structuredClone(diagram), {})
  const routes: Point[][] = [[{ x: 100, y: 100 }, { x: 100, y: 200 }], [{ x: 100 + gap, y: 100 }, { x: 100 + gap, y: 200 }]]
  routes.forEach((points, i) => {
    placement.slab.replacePathPoints(placement.routes[i]!.path, placement.model.relationOwners[i]!, points)
    positioned.relationships[i]!.points = points
  })
  const palette = resolveDiagramColors({}, {})
  const basalt = () => assertClassMarkerInk(placement, palette, createClassWork())
  const oracle = () => assertClassMarkerMeaning(positioned, placement.model.style, palette)
  if (refused) { expect(oracle).toThrow('covers actual stroke ink'); expect(basalt).toThrow('covers actual stroke ink') }
  else { expect(oracle).not.toThrow(); expect(basalt()).toBe('passed') }
  // Decision 15: a check stopped by the work limit is never passed. With
  // too little work left to finish, the refusal is not found and the
  // verdict is unverified, at every remaining allowance.
  for (const remaining of [0, 1, 5, 20]) {
    const work = createClassWork()
    work.operations = MAX_OCCLUSION_OPERATIONS - remaining
    expect(assertClassMarkerInk(placement, palette, work)).toBe('unverified')
  }
})

// The resolved Scene is a public surface of its own: equal SVG bytes do not
// show a record whose fields the two pipelines write in a different order.
test('the resolved Scene of every real Class diagram is the same JSON on Basalt and on the current pipeline', async () => {
  const diagrams = (await realDiagrams()).filter(row => row.family === 'class'), selected = basaltGraphKitSelection()
  expect(diagrams.length).toBeGreaterThan(0)
  const scene = (pipeline: 'kit' | 'current', source: string): string => {
    selectBasaltGraphKit(pipeline)
    try { return JSON.stringify(renderResolvedScene(source)) } finally { selectBasaltGraphKit(selected) }
  }
  const differing = diagrams.filter(row => scene('kit', row.source) !== scene('current', row.source)).map(row => row.id)
  expect(differing).toEqual([])
})
