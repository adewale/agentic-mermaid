import { expect, test } from 'bun:test'
import { createFinalSvgByteBudget, assertFinalSvgByteBudget, SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { recordRouteGraphDocument } from '../basalt/svg/graph-connectors.ts'
import { finishWrittenGraphSvg, writeFinalGraphSvg } from '../basalt/svg/graph-document.ts'
import { writeSvgDocument } from '../basalt/svg/document.ts'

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

test.each([false, true])('an oversized emitted precompact programme keeps paint-first refusal with shadow=%s', shadow => {
  withRouteGraphProducer('flowchart LR\nA[Actual target]', { embedFontImport: false, shadow, layoutSafety: shadow ? 'strict' : 'report' }, {}, producer => {
    const produced = producer.produce(), recorded = recordRouteGraphDocument(produced.state, produced.canvas, produced.request)
    // Seed excessive structural indentation in the genuine recorded programme.
    // Both outputs still consume its real rows/owners/blocks and actual emitter.
    const first = recorded.events.findIndex((event, at) => !event.inline && recorded.events[at - 1]?.kind === 'open')
    expect(first).toBeGreaterThanOrEqual(0)
    const enlarged = { ...recorded, events: recorded.events.map((event, at) => at === first ? { ...event, indent: SCENE_VALIDATION_LIMITS.maxFinalSvgBytes } : event) }
    const original = writeFinalGraphSvg(enlarged), compact = writeFinalGraphSvg(enlarged, { compact: true })
    const stage = 'style-scoped SVG output'
    expect(compact.backendSvg).toBeUndefined()
    expect(() => assertFinalSvgByteBudget(compact.svg, 'compacted SVG output')).not.toThrow()
    expect(() => assertFinalSvgByteBudget(original.svg, stage)).toThrow(`${stage} exceeds the ${SCENE_VALIDATION_LIMITS.maxFinalSvgBytes}-byte final SVG limit`)
    expect(() => finishWrittenGraphSvg(compact)).toThrow(shadow ? 'Final paint certification failed' : `${stage} exceeds the ${SCENE_VALIDATION_LIMITS.maxFinalSvgBytes}-byte final SVG limit`)
    expect(compact.completion).toBeUndefined()
  })
})
