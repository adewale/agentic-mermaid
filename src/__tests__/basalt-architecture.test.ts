import { expect, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutArchitectureDiagram } from '../architecture/layout.ts'
import { architectureSourceLines, parseArchitectureDiagram } from '../architecture/parser.ts'
import { layoutArchitectureOnBasalt } from '../basalt/families/architecture/layout.ts'
import { normalizeMermaidRenderSource } from '../mermaid-source.ts'

// Until the public path switches, Basalt's architecture entry must draw what
// the original layout draws: placement on the slab and the moved stages
// together. A fix made to one copy and not the other fails here.
test('Basalt architecture layout equals the original on every real architecture diagram', async () => {
  const diagrams = (await realDiagrams()).filter(row => /^\s*architecture-beta/m.test(row.source))
  expect(diagrams.length).toBeGreaterThan(0)
  for (const row of diagrams) {
    const parse = () => parseArchitectureDiagram(architectureSourceLines(normalizeMermaidRenderSource(row.source)))
    expect(layoutArchitectureOnBasalt(parse(), { padding: 24 }), row.id).toEqual(layoutArchitectureDiagram(parse(), { padding: 24 }))
  }
})
