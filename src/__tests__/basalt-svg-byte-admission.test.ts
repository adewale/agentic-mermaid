import { expect, spyOn, test } from 'bun:test'
import { createFinalSvgByteBudget, assertFinalSvgByteBudget, SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'
import { renderMermaidSVG } from '../index.ts'
import type { RecordedGraphDocument } from '../basalt/svg/graph-connectors.ts'
import * as graphDocument from '../basalt/svg/graph-document.ts'
import { writeSvgDocument } from '../basalt/svg/document.ts'
import { onBasalt } from './helpers/basalt-public.ts'

test('style-scoped admission counts actual shell and body bytes across UTF-16 chunk joins', () => {
  const limit = SCENE_VALIDATION_LIMITS.maxFinalSvgBytes, stage = 'style-scoped SVG output'
  const header = { xmlns: 'http://www.w3.org/2000/svg', width: '10', height: '20', viewBox: '0 0 10 20', style: '--bg:#fff', css: 'svg{fill:var(--bg)}' }
  const options = { idPrefix: 'actual-', compact: false, title: 'Actual & title', description: 'Actual description' }
  const base = writeSvgDocument(header, [{ kind: 'plain', value: '</svg>' }], options)
  // The scope class has fixed-width spelling. The inserted scalar
  // pair is genuinely split across emitted chunks, not separately encoded.
  const padding = 'x'.repeat(limit - new TextEncoder().encode(base.svg).length - 4)
  for (const extra of ['', 'x']) {
    const budget = createFinalSvgByteBudget(stage)
    const written = writeSvgDocument(header, [{ kind: 'text', value: padding + '\ud83c' }, { kind: 'text', value: '\udf10' + extra }, { kind: 'plain', value: '</svg>' }], options, budget.start)
    expect(new TextEncoder().encode(written.svg).length).toBe(limit + extra.length)
    const outcome = (run: () => void): string => { try { run(); return 'admitted' } catch (error) { return String(error) } }
    expect(outcome(budget.assert)).toBe(outcome(() => assertFinalSvgByteBudget(written.svg, stage)))
  }
})

test('a compact public render refuses a drawing whose size before compaction is over the limit', () => {
  const write = graphDocument.writeFinalGraphSvg, stage = 'style-scoped SVG output'
  let enlarged: RecordedGraphDocument | undefined
  // Enlarge one structural indent in the recorded programme; the writer still
  // reads its real rows, owners and blocks.
  const seam = spyOn(graphDocument, 'writeFinalGraphSvg').mockImplementation((recorded, options) => {
    const first = recorded.events.findIndex((event, at) => !event.inline && recorded.events[at - 1]?.kind === 'open')
    enlarged = { ...recorded, events: recorded.events.map((event, at) => at === first ? { ...event, indent: SCENE_VALIDATION_LIMITS.maxFinalSvgBytes } : event) }
    return write(enlarged, options)
  })
  try {
    expect(() => onBasalt(() => renderMermaidSVG('flowchart LR\nA[Actual target]', { embedFontImport: false, compact: true }))).toThrow(`${stage} exceeds the ${SCENE_VALIDATION_LIMITS.maxFinalSvgBytes}-byte final SVG limit`)
  } finally { seam.mockRestore() }
  if (!enlarged) throw new Error('Expected the public render to write the enlarged programme')
  expect(() => assertFinalSvgByteBudget(write(enlarged!, { compact: true }).svg, 'compacted SVG output')).not.toThrow()
})
