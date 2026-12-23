import { expect, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutArchitectureDiagram } from '../architecture/layout.ts'
import { architectureSourceLines, parseArchitectureDiagram } from '../architecture/parser.ts'
import { lowerArchitectureScene } from '../architecture/renderer.ts'
import { layoutArchitectureOnBasalt } from '../basalt/families/architecture/layout.ts'
import { lowerArchitectureOnBasalt } from '../basalt/families/architecture/paint.ts'
import { normalizeMermaidRenderSource } from '../mermaid-source.ts'

// Until the public path switches, Basalt's architecture entry must draw what
// the original draws: placement on the slab with the moved stages, and the
// moved paint program. A fix made to one copy and not the other fails here.
test('Basalt architecture layout and paint equal the original on every real architecture diagram', async () => {
  const diagrams = (await realDiagrams()).filter(row => /^\s*architecture-beta/m.test(row.source))
  expect(diagrams.length).toBeGreaterThan(0)
  for (const row of diagrams) {
    const parse = () => parseArchitectureDiagram(architectureSourceLines(normalizeMermaidRenderSource(row.source)))
    const positioned = layoutArchitectureDiagram(parse(), { padding: 24 })
    expect(layoutArchitectureOnBasalt(parse(), { padding: 24 }), row.id).toEqual(positioned)
    const context = { positioned, colors: { bg: '#FFFFFF', fg: '#27272A' }, resolved: { renderOptions: {} } }
    expect(lowerArchitectureOnBasalt(context), row.id).toEqual(lowerArchitectureScene(context))
  }
})
