import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import type { DrawingProducer } from '../scene/drawing.ts'
import { serializeMarkerResources, tipAnchoredArrow } from '../scene/marker-resources.ts'
import { xmlCarriableText } from '../shared/text-controls.ts'
import { formatSvgNumbers } from '../svg-postprocess.ts'
import { buildStyleBlock, inlineResolvedColors, svgOpenTag } from '../theme.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { paintEnvelopeExtrema } from '../scene/paint-viewport.ts'

const runChild = useTestChildren(20_000)
const program = (name: string): string => join(import.meta.dir, 'children', 'crisp-drawing', name)

// Run with production admission: the ordinary test preload intentionally asks
// for full Scene cross-checks, which must keep exercising the Scene adapter.
test('ordinary direct crisp rendering constructs no populated Scene groups and retains paint safety', async () => {
  const child = await runChild(process.execPath, [program('direct-render-builds-no-scene-groups.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
  expect(child.stdout).toContain('direct crisp and Scene consumers passed')
}, 30_000)

test('direct fragment reuse cannot exceed the emitted node budget', async () => {
  const { drawDirect } = await import('../scene/direct-drawing.ts')
  const { SCENE_VALIDATION_LIMITS } = await import('../scene/scene-validation.ts')
  expect(() => drawDirect(factory => {
    const fragment = factory.shape({ id: 'reused', role: 'icon', geometry: { kind: 'rect', x: 0, y: 0, width: 1, height: 1 }, paint: {} })
    return { family: 'flowchart', width: 10, height: 10, transparent: false, colors: { bg: '#fff', fg: '#111' }, parts: Array(SCENE_VALIDATION_LIMITS.maxNodes + 1).fill(fragment) }
  }, { positioned: { width: 10, height: 10 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }, 'flowchart')).toThrow('too many emitted nodes')
})

test('first backend proof uses default measurements under a custom caller profile', async () => {
  const child = await runChild(process.execPath, [program('first-proof-uses-default-measurements.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

// W5.14: a built-in producer's direct drawing is written with its colours
// resolved against the document's own stylesheets and its numbers spelled,
// so finishing skips both passes for it. The oracle is the same producer's
// drawing written as given, finished by the whole-document colour pass and
// number spelling that other backends still get.
describe('a written direct drawing carries its finished colours', () => {
  const colors = { bg: '#ffffff', fg: '#27272a', line: 'rgb(10 20 30)' }
  const arrow = tipAnchoredArrow('arrow', { width: 8, height: 8 }, 'end', { fill: 'var(--_arrow)' }, 'userSpaceOnUse')
  const late = '<style>svg { --late: #00ff00 }</style>'
  const producer = (order: 'sheets-first' | 'sheet-after-mark'): DrawingProducer => f => {
    const header = f.documentOpen({ id: 'prelude', width: 120, height: 80, colors, transparent: false, font: 'Inter', hasMonoFont: false }, svgOpenTag(120, 80, colors, false))
    const sheets = [
      f.documentContent({ id: 'style', role: 'chrome', nonPaint: 'stylesheet' }, buildStyleBlock('Inter', false)),
      // A family token defined only in the family's stylesheet, as xychart's
      // series colours are, and one that is itself a mix.
      f.documentContent({ id: 'family-style', role: 'chrome', nonPaint: 'stylesheet' }, '<style>svg { --series: #ff8800; --wash: color-mix(in srgb, var(--fg) 40%, var(--bg)) } .x { stroke: var(--series, red) }</style>'),
    ]
    const box = f.shape({ id: 'box', role: 'node', geometry: { kind: 'rect', x: 10, y: 10, width: 40, height: 20 }, paint: { fill: 'var(--series)', stroke: 'var(--wash)', strokeWidth: '1' } })
    const parts = order === 'sheets-first' ? [header, ...sheets, box] : [header, box, f.documentContent({ id: 'late', role: 'chrome', nonPaint: 'stylesheet' }, late)]
    parts.push(
      f.definitions({ id: 'defs', markerResources: [arrow] }, `<defs>${serializeMarkerResources([arrow])}</defs>`),
      f.text({ id: 'label', role: 'label', text: 'A', x: 30, y: 20, fontSize: 12, anchor: 'middle', paint: { fill: 'var(--_text)' } }),
      f.connector({ id: 'edge', role: 'edge', geometry: { kind: 'polyline', points: [{ x: 50, y: 20 }, { x: 100, y: 20 }] }, lineStyle: 'solid', paint: { stroke: 'var(--line, var(--_line))', strokeWidth: '1' }, markers: { end: arrow } }),
      f.group({ id: 'turned', role: 'node', open: '<g transform="translate(60.123456789012345,5)">', close: '</g>',
        transform: { kind: 'matrix', a: 1, b: 0, c: 0, d: 1, e: 60.123456789012345, f: 5 },
        children: [{ node: f.shape({ id: 'dot', role: 'icon', geometry: { kind: 'circle', cx: 0, cy: 0, r: 2 }, paint: { fill: 'color-mix(in srgb, var(--series) 50%, transparent)' } }), indent: 2 }] }),
      f.documentClose(),
    )
    return { family: 'flowchart', width: 120, height: 80, colors, transparent: false, parts }
  }
  const draw = (order: 'sheets-first' | 'sheet-after-mark', owned: boolean) =>
    drawDirect(producer(order), { positioned: { width: 120, height: 80 }, colors, resolved: { renderOptions: {} } } as never, 'flowchart', undefined, owned)

  test('equals the given drawing after the whole-document passes', () => {
    const written = draw('sheets-first', true), given = draw('sheets-first', false)
    expect(written.written).toBe(true)
    expect(given.written).toBe(false)
    const finished = formatSvgNumbers(inlineResolvedColors(xmlCarriableText(given.svg), colors))
    expect(finished).not.toBe(given.svg)
    expect(written.svg).toBe(finished)
    expect(written.svg).toContain('fill="#ff8800"')
    // Paint inspection still reads the producer's marker bytes: the marker
    // resource is verified, not left uncertain.
    expect(written.paint.primitives.length).toBe(given.paint.primitives.length)
  })

  test('refuses a custom property declared after the first mark', () => {
    expect(() => draw('sheet-after-mark', true)).toThrow('declares a custom property after its first mark')
    expect(draw('sheet-after-mark', false).svg).toContain(late)
  })
})

// A drawing no certificate was asked of folds only its envelopes and builds
// its records when a certificate first reads them, after the drawing
// returns; one asked builds them as it draws. Both must describe the drawing
// as written: text measured in the caller's profile, and the same viewport
// the records' unconditional envelopes give.
test('a direct drawing read for its certificate later describes the drawing as written', () => {
  const colors = { bg: '#ffffff', fg: '#27272a' }
  const wide = createTextMeasurementExecution({ id: 'wide-test-glyphs', version: '1.0.0', measure: input => Array.from(input.text).length * 50 }, 'Inter')
  const draw = (certified: boolean) => withTextMeasurementExecution(wide, () => drawDirect(f => ({ family: 'flowchart', width: 120, height: 80, colors, transparent: false, parts: [
    f.documentOpen({ id: 'prelude', width: 120, height: 80, colors, transparent: false, font: 'Inter', hasMonoFont: false }, svgOpenTag(120, 80, colors, false)),
    f.text({ id: 'wide', role: 'label', text: 'WWWW', x: 100, y: 20, fontSize: 12, anchor: 'start', paint: { fill: 'var(--_text)' } }),
    f.group({ id: 'moved', role: 'node', open: '<g transform="translate(-30,0)">', close: '</g>',
      transform: { kind: 'matrix', a: 1, b: 0, c: 0, d: 1, e: -30, f: 0 },
      children: [{ node: f.shape({ id: 'box', role: 'node', geometry: { kind: 'rect', x: 0, y: 40, width: 20, height: 20 }, paint: { fill: '#888' } }), indent: 2 }] }),
    f.documentClose(),
  ] }), { positioned: { width: 120, height: 80 }, colors, resolved: { renderOptions: {} } } as never, 'flowchart', undefined, true, certified))
  const late = draw(false), asked = draw(true)
  const text = late.paint.primitives.find(primitive => primitive.id === 'wide')!
  expect(text.bounds!.right - text.bounds!.x).toBeGreaterThanOrEqual(4 * 50)
  expect(late.paint.primitives.find(primitive => primitive.id === 'box')!.bounds!.x).toBeLessThanOrEqual(-30)
  expect(late.extrema).toEqual(paintEnvelopeExtrema(120, 80, late.paint.primitives))
  expect(asked.extrema).toEqual(late.extrema)
  expect(asked.paint).toEqual(late.paint)
})
