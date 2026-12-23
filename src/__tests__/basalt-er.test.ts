import { expect, test } from 'bun:test'
import { bundledInterMetrics } from '../builtin-font-metrics.ts'
import { basaltErDrawing, layoutErModel, positionedErView } from '../basalt/families/er/index.ts'
import { erModel } from '../basalt/families/er/model.ts'
import { layoutErDiagram } from '../er/layout.ts'
import { parseErDiagram } from '../er/parser.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import { lowerErScene } from '../er/renderer.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import type { RenderOptions } from '../types.ts'

// Basalt's er stages (ELK through the direct kernel onto the slab, frames,
// corridors, self-relationship arches, frame-route repair, contacts,
// obstacle rerouting, caption seats) and its drawing, against the positioned
// er layout and renderer, the oracle, on cases where those rules interact.
const parse = (source: string, title?: string) => ({ ...parseErDiagram(source.split('\n').map(line => line.trim()).filter(Boolean)), ...(title ? { title } : {}) })
const colors = { bg: '#ffffff', fg: '#111111' }
// The positioned layout leaves terminal-zone fields (id, label, shape and a
// zero size) on some route points; no projection reads them, and Basalt's
// slab keeps a point's x and y only.
const routePointsOnly = (positioned: PositionedErDiagram): PositionedErDiagram => ({ ...positioned, relationships: positioned.relationships.map(rel => ({ ...rel, points: rel.points.map(({ x, y }) => ({ x, y })) })) })
// The public request's text measurement, so the cases see its geometry.
const INTER = createTextMeasurementExecution(bundledInterMetrics(), 'Inter')

const CASES: Array<{ name: string; source: string; title?: string; options?: RenderOptions; styleFace?: InternalStyleFace }> = [
  {
    // Keys, comments, an empty table, captions and a title band.
    name: 'entity tables with keys, comments and captions',
    source: 'erDiagram\nCUSTOMER ||--o{ ORDER : places\nORDER ||--|{ LINE-ITEM : contains\nCUSTOMER }|..|{ DELIVERY-ADDRESS : uses\nCUSTOMER {\n  string id PK "the key"\n  string name\n  int age "years"\n}\nORDER {\n  int id PK, FK\n}',
    title: 'Orders',
  },
  {
    // Nested frames with their own directions, relationships to frames and
    // between frames: frame derivation and interior corridors.
    name: 'nested frames joined to entities and to each other',
    source: 'erDiagram\ndirection LR\nsubgraph TOP\n direction TB\n subgraph B1\n  direction RL\n  I1 ||--|| F1 : links\n end\n subgraph B2\n  direction BT\n  I2 ||--|| F2 : links\n end\nend\nA ||--|| TOP : links\nTOP ||--|| B : links\nB1 ||--|| B2 : links',
  },
  {
    // official er #18: sibling frames joined to each other and to a member
    // of another frame: contact canonicalisation.
    name: 'sibling frames joined to a member of another frame',
    source: 'erDiagram\n    subgraph title1\n        A1 ||--|| A2 : links\n    end\n\n    subgraph title2\n        B1 ||--|| B2 : links\n    end\n\n    subgraph title3\n        C1 ||--|| C2 : links\n    end\n\n    title1 ||--|| title2 : links\n    title2 ||--|| title3 : links\n    title2 ||--|| C2 : links',
  },
  {
    // A frame related to the frame that holds it: frame-route repair.
    name: 'a nested frame related to its ancestor',
    source: 'erDiagram\nsubgraph commerce\nCUSTOMER\nsubgraph orders\nORDER\nend\nend\norders }o--|| commerce : belongs',
  },
  {
    // Frames and no entities: the frames-only placement.
    name: 'frames only',
    source: 'erDiagram\ndirection LR\nsubgraph Tall\n subgraph N0\n  subgraph N1\n  end\n end\nend\nsubgraph Flat\nend\nTall ||--|| Flat : links',
  },
  {
    // Several self-relationships on one entity beside another's, under
    // rounded routes and spacing options.
    name: 'self-relationship arches with rounded routes',
    source: 'erDiagram\n  direction TB\n  EMPLOYEE ||--o{ EMPLOYEE : manages\n  EMPLOYEE ||--o| EMPLOYEE : mentors\n  EMPLOYEE }o--o{ EMPLOYEE : ""\n  EMPLOYEE }o--|| DEPARTMENT : "works in"\n  DEPARTMENT ||--|| DEPARTMENT : twin\n  EMPLOYEE {\n    string id PK\n  }',
    options: { nodeSpacing: 40, layerSpacing: 60 } as RenderOptions,
    styleFace: { edge: { bendRadius: 10 } },
  },
]

for (const { name, source, title, options = {}, styleFace } of CASES) {
  test(`er layout on Basalt equals the positioned er layout: ${name}`, () => {
    const diagram = parse(source, title)
    withTextMeasurementExecution(INTER, () => expect(positionedErView(layoutErModel(erModel(diagram, options, source, styleFace)))).toStrictEqual(routePointsOnly(layoutErDiagram(structuredClone(diagram), options, styleFace))))
  })
  test(`er drawing on Basalt writes the positioned renderer's bytes: ${name}`, () => {
    const diagram = parse(source, title), ctx = { colors, resolved: { renderOptions: options, ...(styleFace ? { styleFace } : {}) } }
    const [basaltLayout, positionedLayout] = withTextMeasurementExecution(INTER, () => [layoutErModel(erModel(diagram, options, source, styleFace)), layoutErDiagram(structuredClone(diagram), options, styleFace)])
    // A render draws under the same measurement it laid out with.
    const [basalt, positioned] = withTextMeasurementExecution(INTER, () => [
      sceneLowering(basaltErDrawing(basaltLayout))({ ...ctx, positioned: undefined } as never),
      lowerErScene({ ...ctx, positioned: positionedLayout } as never),
    ])
    expect(DefaultBackend.render(basalt, { seed: 0 })).toBe(DefaultBackend.render(positioned, { seed: 0 }))
  })
}
