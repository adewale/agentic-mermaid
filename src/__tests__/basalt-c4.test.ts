import { expect, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutC4OnBasalt } from '../basalt/families/c4/layout.ts'
import { lowerC4OnBasalt } from '../basalt/families/c4/paint.ts'
import { layoutC4Diagram } from '../c4/layout.ts'
import { lowerC4Scene } from '../c4/renderer.ts'
import type { C4Body } from '../c4/types.ts'
import { normalizeMermaidRenderSource } from '../mermaid-source.ts'
import { C4_SVG_HOOKS } from '../svg-family-hooks/c4.ts'

// Until the public path switches, Basalt's C4 entry must draw what the
// original draws: the moved routing, caption and compaction stages, and the
// moved paint program. A fix made to one copy and not the other fails here.
test('Basalt C4 layout and paint equal the original on every real C4 diagram', async () => {
  const diagrams = (await realDiagrams()).filter(row => /^\s*C4(?:Context|Container|Component|Dynamic|Deployment)\b/m.test(row.source))
  expect(diagrams.length).toBeGreaterThan(0)
  for (const row of diagrams) {
    const request = () => {
      const normalized = C4_SVG_HOOKS.normalizeRequest({ source: normalizeMermaidRenderSource(row.source), renderOptions: {}, colors: { bg: '#FFFFFF', fg: '#27272A' } })
      return normalized!.familyConfig as { model: C4Body; c4: Record<string, unknown>; themeVariables: Record<string, unknown> }
    }
    const original = request(), basalt = request()
    const positioned = layoutC4Diagram(original.model, {}, undefined, original.c4, original.themeVariables)
    expect(layoutC4OnBasalt(basalt.model, {}, undefined, basalt.c4, basalt.themeVariables), row.id).toEqual(positioned)
    const context = { positioned, colors: { bg: '#FFFFFF', fg: '#27272A' }, resolved: { renderOptions: {} } }
    expect(lowerC4OnBasalt(context), row.id).toEqual(lowerC4Scene(context))
  }
})
