import { describe, expect, test } from 'bun:test'
import { erCaptionInk, erRelationshipBlock, placeRelationshipLabels } from '../basalt/families/er/labels.ts'
import { ER_STYLE } from '../basalt/families/er/model.ts'
import { layoutEr } from './helpers/er-layout.ts'
import { parseErDiagram } from '../er/parser.ts'
import { ER_SVG_HOOKS } from '../svg-family-hooks/er.ts'
import { projectErPositioned } from '../positioned-views/er.ts'
import { f } from '../positioned-views/geometry.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import type { PositionedErDiagram, PositionedErRelationship } from '../er/types.ts'
import { toMermaidLines } from '../mermaid-source.ts'
import { pillRectangle, segmentEntersLabelRectangle } from '../shared/edge-label-geometry.ts'
import { resolveRenderStyle } from '../styles.ts'
import { visitSceneNodes } from '../scene/walk.ts'
import type { SceneNode } from '../scene/ir.ts'

const style = resolveRenderStyle({}, ER_STYLE)
/** The centres the caption search finds for a hand-built diagram. */
const searched = (placed: PositionedErDiagram) => new Map([...placeRelationshipLabels({
  width: placed.width, height: placed.height, ink: () => erCaptionInk(placed.entities, placed.groups, style), relationships: placed.relationships,
  points: index => placed.relationships[index]!.points, preferred: index => placed.relationships[index]!.labelPosition,
}, style, undefined, { operations: 0 })].map(([index, center]) => [placed.relationships[index]!, center]))
/** The centres a layout settled. */
const settled = (placed: PositionedErDiagram) => new Map(placed.relationships.map(rel => [rel, rel.finalLabelPosition!]))
const relationship = (points: PositionedErRelationship['points'], label = 'owns'): PositionedErRelationship => ({
  entity1: 'A', entity2: 'B', cardinality1: 'one', cardinality2: 'zero-many', identifying: true, label, points,
})
const diagram = (relationships: PositionedErRelationship[]): PositionedErDiagram => ({
  width: 600, height: 300, entities: [], groups: [], relationships,
})

function foreignConflicts(placed: PositionedErDiagram, positions: ReadonlyMap<PositionedErRelationship, { x: number; y: number }>): number {
  let conflicts = 0
  for (const [owner, center] of positions) {
    const rect = pillRectangle(center.x, center.y, owner.labelBlock ?? erRelationshipBlock(owner, style))
    for (const other of placed.relationships) if (other !== owner && other.points.slice(1).some((b, i) => segmentEntersLabelRectangle(other.points[i]!, b, rect))) conflicts++
  }
  return conflicts
}

describe('ER label reservations and foreign shafts', () => {
  test.each([0, 64])('moves a label clear of an unrelated shaft among %s distant routes', distant => {
    const owner = relationship([{ x: 20, y: 150 }, { x: 580, y: 150 }])
    const foreign = relationship([{ x: 300, y: 30 }, { x: 300, y: 270 }], '')
    const remote = Array.from({ length: distant }, (_, i) => relationship([{ x: 1000 + i * 40, y: -600 }, { x: 1000 + i * 40, y: -100 }], ''))
    const placed = diagram([owner, foreign, ...remote]), original = structuredClone(placed)
    const center = searched(placed).get(owner)!
    expect(center.x).not.toBe(300)
    expect(center.y).toBe(150)
    expect(foreignConflicts(placed, searched(placed))).toBe(0)
    expect(placed).toEqual(original)
  })

  test('retains a clear producer reservation and ignores one left off a changed route', () => {
    const owner = relationship([{ x: 20, y: 150 }, { x: 580, y: 150 }])
    owner.labelPosition = { x: 180, y: 150 }
    const placed = diagram([owner])
    expect(searched(placed).get(owner)).toEqual({ x: 180, y: 150 })
    owner.points = [{ x: 20, y: 200 }, { x: 580, y: 200 }]
    expect(searched(placed).get(owner)).toEqual({ x: 300, y: 200 })
  })

  test('rejects a reserved label that covers a cardinality endpoint or a foreign shaft', () => {
    const owner = relationship([{ x: 20, y: 150 }, { x: 580, y: 150 }])
    const foreign = relationship([{ x: 300, y: 30 }, { x: 300, y: 270 }], '')
    const placed = diagram([owner, foreign])
    for (const x of [24, 300]) {
      owner.labelPosition = { x, y: 150 }
      expect(searched(placed).get(owner)!.x).not.toBe(x)
      expect(foreignConflicts(placed, searched(placed))).toBe(0)
    }
  })

  test('uses exact interval subtraction when every center-out sample meets a foreign shaft', () => {
    const owner = relationship([{ x: 50, y: 150 }, { x: 550, y: 150 }])
    const foreign = [125, 150, 175, 200, 250, 300, 350, 400, 425, 450, 475].map(x => relationship([{ x, y: 30 }, { x, y: 270 }], ''))
    const placed = diagram([owner, ...foreign])
    expect(foreignConflicts(placed, searched(placed))).toBe(0)
  })

  test.each(['TB', 'BT', 'LR', 'RL'])('reserves title space above final labels and routes in %s', direction => {
    const source = `erDiagram\ndirection ${direction}\nA ||--o{ B : owns\nB ||--o{ C : contains`
    const parsed = parseErDiagram(toMermaidLines(source))
    parsed.title = 'Account ownership'
    const placed = layoutEr(parsed, { graphLayout: {} })
    expect(placed.title!.text).toBe('Account ownership')
    const bottom = placed.title!.y + placed.title!.block!.height / 2
    for (const entity of placed.entities) expect(entity.y).toBeGreaterThan(bottom)
    expect(placed.relationships.map(rel => [rel.entity1, rel.entity2, rel.label])).toEqual([['A', 'B', 'owns'], ['B', 'C', 'contains']])
    for (const rel of placed.relationships) {
      for (const point of rel.points) expect(point.y).toBeGreaterThan(bottom)
      expect(rel.finalLabelPosition!.y).toBeGreaterThan(bottom)
    }
    expect(foreignConflicts(placed, settled(placed))).toBe(0)
  })

  const styleFaces: [string, Readonly<InternalStyleFace>][] = [
    ['edge width and bend radius', { edge: { lineWidth: 7, bendRadius: 18 } }],
    ['relationship role override', { roles: { relationship: { lineWidth: 11, bendRadius: 24, fontSize: 18 } } }],
    ['identifying category override', {
      roles: { relationship: { lineWidth: 3, bendRadius: 10 } },
      semanticSlots: { identifying: { lineWidth: 13, bendRadius: 28, fontSize: 19 } },
      bindings: [{ role: 'relationship', channel: 'category', value: 'identifying', slot: 'identifying' }],
    }],
  ]
  test.each(styleFaces)('shares final label centers between projection and paint with %s', (_, styleFace) => {
    const source = 'erDiagram\nA ||--o{ B : owns\nA ||..o{ C : references\nB ||--o{ D : contains\nC ||..o{ D : finds'
    const options = { graphLayout: {} }
    const placed = layoutEr(parseErDiagram(toMermaidLines(source)), options, styleFace)
    const original = structuredClone(placed)
    const projected = projectErPositioned({ positioned: placed, options: {} })
    const scene = ER_SVG_HOOKS.lowerScene({ positioned: placed, colors: { bg: '#ffffff', fg: '#222222' }, resolved: { renderOptions: options, styleFace } })
    for (const [index, rel] of placed.relationships.entries()) {
      let mark: SceneNode | undefined
      visitSceneNodes(scene.parts, part => { if (!mark && part.kind === 'text' && part.id.startsWith('rel-label:') && part.text === rel.label) mark = part })
      if (!mark || mark.kind !== 'text') throw new Error('relationship label must be painted')
      expect({ x: mark.x, y: mark.y }).toEqual(rel.finalLabelPosition!)
      expect(projected.edges![index]!.label).toEqual(expect.objectContaining({ x: f(mark.x), y: f(mark.y), text: rel.label }))
    }
    expect(placed).toEqual(original)
  })

  test('a layout without a settled caption centre is refused by projection and paint alike', () => {
    const placed = layoutEr(parseErDiagram(toMermaidLines('erDiagram\nA ||--o{ B : owns')))
    delete placed.relationships[0]!.finalLabelPosition
    expect(() => projectErPositioned({ positioned: placed, options: {} })).toThrow('ER_LABEL_LAYOUT_MISSING')
    expect(() => ER_SVG_HOOKS.lowerScene({ positioned: placed, colors: { bg: '#ffffff', fg: '#222222' }, resolved: { renderOptions: {} } })).toThrow('ER_LABEL_LAYOUT_MISSING')
  })

  test('clears the forty-entity qualification workload without changing relationship semantics', () => {
    const source = ['erDiagram', ...Array.from({ length: 40 }, (_, i) => [
      `  E${i} {`, '    int id PK', `    string name${i}`, '  }',
      ...(i > 0 ? [`  E${Math.floor((i - 1) / 2)} ||--o{ E${i} : has`] : []),
    ]).flat()].join('\n')
    const parsed = parseErDiagram(toMermaidLines(source))
    const placed = layoutEr(parsed, { graphLayout: {} })
    expect(placed.relationships.map(({ entity1, entity2, cardinality1, cardinality2, identifying, label }) => ({ entity1, entity2, cardinality1, cardinality2, identifying, label }))).toEqual(parsed.relationships)
    expect(foreignConflicts(placed, settled(placed))).toBe(0)
  })
})
