/**
 * Crow's-foot glyph correction (bundled in plan §ER 6).
 *
 * Upstream reference (mermaid erMarkers.js, verified 2026-07):
 *   ONLY_ONE      = two ticks
 *   ZERO_OR_ONE   = one tick + circle
 *   ONE_OR_MORE   = crow's foot (3 fan lines) + one tick
 *   ZERO_OR_MORE  = crow's foot + circle (no tick)
 *
 * The shipped renderer drew ZERO_OR_ONE with TWO ticks (indistinguishable
 * from "exactly one" plus a circle) and ONE_OR_MORE with no tick
 * (indistinguishable from a bare "many"). These invariants judge the
 * regenerated goldens (P5): each cardinality's marker is asserted by its
 * exact primitive counts in the scene geometry; the four expected signatures
 * (2L0C, 1L1C, 4L0C, 3L1C) are pairwise distinct by construction.
 */
import { describe, it, expect } from 'bun:test'
import { createRequire } from 'node:module'
import { parseErDiagram } from '../er/parser.ts'
import { layoutErOnBasalt } from '../basalt/families/er/index.ts'
import { ER_SVG_HOOKS } from '../svg-family-hooks/er.ts'
import { toMermaidLines } from '../mermaid-source.ts'
import { visitSceneNodes } from '../scene/walk.ts'
import type { SceneNode } from '../scene/ir.ts'
import { parseRegisteredMermaid, serializeMermaid, mutate, renderMermaidSVG, renderMermaidASCII } from '../agent/core.ts'

const { JSDOM } = createRequire(import.meta.url)('jsdom')

/** Lower `A <glyphs> B : x` and return the marker geometry at entity1's end. */
function markerFor(glyphs: string): { lines: number; circles: number; category: string } {
  const lines = toMermaidLines(`erDiagram\nA ${glyphs} B : x`)
  const scene = ER_SVG_HOOKS.lowerScene({
    positioned: layoutErOnBasalt(parseErDiagram(lines)),
    colors: { bg: '#ffffff', fg: '#27272A' },
    resolved: { renderOptions: {} },
  })
  let mark: SceneNode | undefined
  visitSceneNodes(scene.parts, node => { if (!mark && node.kind === 'shape' && node.role === 'cardinality' && node.id.endsWith(':1')) mark = node })
  if (!mark || mark.kind !== 'shape' || mark.geometry.kind !== 'compound') throw new Error('marker not found')
  const kinds = mark.geometry.children.map(g => g.kind)
  return {
    lines: kinds.filter(k => k === 'line').length,
    circles: kinds.filter(k => k === 'circle').length,
    category: String(mark.channels?.category),
  }
}

describe('crow\'s-foot marker vocabulary (upstream reference)', () => {
  it('keeps delimiter-bearing endpoint tuples independent of unrelated relationship insertion', () => {
    const first = '"A-B" ||--o{ C : first', other = 'A }|--o| "B-C" : other', second = '"A-B" ||--|| C : second'
    const observe = (relations: string[]) => {
      const dom = new JSDOM(renderMermaidSVG('erDiagram\n' + relations.join('\n')), { contentType: 'image/svg+xml' })
      try {
        return [...(dom.window.document as Document).querySelectorAll('[data-role="relationship"]')].map(carrier => [carrier.getAttribute('data-label'), carrier.getAttribute('data-id')])
      } finally { dom.window.close() }
    }
    const original = observe([first, second])
    const inserted = observe([first, other, second])
    expect(inserted.filter(([label]) => label !== 'other')).toEqual(original)
    expect(new Set(inserted.map(([, id]) => id)).size).toBe(3)
  })

  it('escapes only delimiters inside endpoint names, keeping ids readable and distinct', () => {
    const cases = [
      ['CUSTOMER ||--o{ ORDER : places', 'rel:CUSTOMER-ORDER#0'],
      ['ORDER ||--|{ LINE-ITEM : contains', 'rel:ORDER-LINE%2DITEM#0'],
      ['ORDER ||--|{ "LINE%2DITEM" : escaped', 'rel:ORDER-LINE%252DITEM#0'],
    ] as const
    const ids = (relations: readonly string[]) => {
      const dom = new JSDOM(renderMermaidSVG('erDiagram\n' + relations.join('\n')), { contentType: 'image/svg+xml' })
      try {
        return [...(dom.window.document as Document).querySelectorAll('[data-role="relationship"]')].map(carrier => carrier.getAttribute('data-id'))
      } finally { dom.window.close() }
    }
    expect(ids(cases.map(([relation]) => relation))).toEqual(cases.map(([, id]) => id))
    for (const [relation, id] of cases) expect(ids([relation])).toEqual([id])
  })

  it.each([{}, { style: 'hand-drawn' }])('every relationship label element resolves to its relationship (%j)', options => {
    // Parallel labels between one pair and a delimiter-bearing endpoint name.
    const source = 'erDiagram\nCUSTOMER ||--o{ ORDER : places\nCUSTOMER ||--o{ ORDER : returns\nORDER ||--|{ "LINE-ITEM" : contains'
    const dom = new JSDOM(renderMermaidSVG(source, options), { contentType: 'image/svg+xml' })
    try {
      const document = dom.window.document as Document
      const relationships = new Map([...document.querySelectorAll('[data-role="relationship"]')].map(carrier => [carrier.getAttribute('data-id'), carrier.getAttribute('data-label')]))
      expect([...relationships.values()].sort()).toEqual(['contains', 'places', 'returns'])
      const owners = [...document.querySelectorAll('text')].filter(text => relationships.size && [...relationships.values()].includes(text.textContent))
      expect(owners).toHaveLength(3)
      for (const text of owners) {
        const group = text.parentElement!.closest('[data-id]')!
        expect(group.getAttribute('data-id')).toMatch(/^rel-label:/)
        expect(group.getAttribute('data-owner-role')).toBe('relationship')
        expect(relationships.get(group.getAttribute('data-owner-id'))).toBe(text.textContent)
        // Every element drawn for the label (its pill and its text) is inside that group.
        const drawn = [...group.querySelectorAll('*')].filter(element => !['tspan', 'g'].includes(element.tagName))
        expect(drawn.map(element => element.tagName).sort()).toEqual(['rect', 'text'])
        for (const element of drawn) expect(element.parentElement!.closest('[data-id]')).toBe(group)
      }
      expect(new Set(owners.map(text => text.parentElement!.closest('[data-id]')!.getAttribute('data-id'))).size).toBe(3)
    } finally { dom.window.close() }
  })

  it('the parent endpoint remains distinct through parsing, editing, writing and both renderers', () => {
    const source = 'erDiagram\nPROJECT u--o{ TEAM_MEMBER : "parent"'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'er') throw new Error('Expected structured ER')
    expect(parsed.value.body.relations[0]).toMatchObject({ leftCard: 'parent', rightCard: 'zero-or-many' })
    const renamed = mutate(parsed.value, { kind: 'rename_entity', from: 'PROJECT', to: 'RELEASE' })
    if (!renamed.ok) throw new Error('rename failed')
    const written = serializeMermaid(renamed.value)
    const model = parseErDiagram(toMermaidLines(written))
    expect(model.relationships[0]).toMatchObject({ entity1: 'RELEASE', cardinality1: 'parent', cardinality2: 'zero-many' })
    const scene = ER_SVG_HOOKS.lowerScene({ positioned: layoutErOnBasalt(model), colors: { bg: '#ffffff', fg: '#27272A' }, resolved: { renderOptions: {} } })
    let marker: SceneNode | undefined
    visitSceneNodes(scene.parts, part => { if (!marker && part.kind === 'shape' && part.role === 'cardinality' && part.id.endsWith(':1')) marker = part })
    if (!marker || marker.kind !== 'shape' || marker.geometry.kind !== 'compound') throw new Error('Expected parent geometry')
    expect(marker.channels?.category).toBe('parent')
    expect(marker.geometry.children.map(piece => piece.kind)).toEqual(['polygon'])
    expect(renderMermaidSVG(written)).toContain('data-cardinality1="parent"')
    expect(renderMermaidASCII(written, { colorMode: 'none' })).toContain('◇')
    const added = mutate(renamed.value, { kind: 'add_relation', from: 'RELEASE', to: 'TEAM_MEMBER', leftCard: 'parent', rightCard: 'one-only', label: 'owns' })
    if (!added.ok) throw new Error('add parent relation failed')
    expect(parseErDiagram(toMermaidLines(serializeMermaid(added.value))).relationships[1]).toMatchObject({ cardinality1: 'parent', cardinality2: 'one' })
    expect(mutate(renamed.value, { kind: 'add_relation', from: 'RELEASE', to: 'TEAM_MEMBER', leftCard: 'one-only', rightCard: 'parent', label: 'invalid' } as never)).toMatchObject({ ok: false, error: { code: 'INVALID_OP' } })
    expect(parseErDiagram(toMermaidLines('erDiagram\nMenu'))!.entities[0]?.id).toBe('Menu')
    expect(() => parseErDiagram(toMermaidLines('erDiagram\nPROJECTu--o{ TEAM_MEMBER : x'))).toThrow()
  })

  it('|| (exactly one) draws two ticks, no circle', () => {
    expect(markerFor('||--|| ')).toEqual({ lines: 2, circles: 0, category: 'one' })
  })

  it('|o (zero or one) draws exactly one tick + one circle', () => {
    expect(markerFor('|o--o|')).toEqual({ lines: 1, circles: 1, category: 'zero-one' })
  })

  it('}| (one or more) draws the crow\'s foot + one tick', () => {
    expect(markerFor('}|--|{')).toEqual({ lines: 4, circles: 0, category: 'many' })
  })

  it('}o (zero or more) draws the crow\'s foot + circle, no tick', () => {
    expect(markerFor('}o--o{')).toEqual({ lines: 3, circles: 1, category: 'zero-many' })
  })
})
