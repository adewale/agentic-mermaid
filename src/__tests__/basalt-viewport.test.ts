import { expect, test } from 'bun:test'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import type { RenderOptions } from '../types.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { onBasalt, onOriginal } from './helpers/basalt-public.ts'

const options = { embedFontImport: false }

const wideViewport = 'flowchart LR\nViewportGateway[Very wide authentication and authorization gateway] --> ViewportOK[OK]\nViewportInput[Input] --> ViewportOK\nViewportGateway --> ViewportResponse[Persist the transaction and return a response]\nViewportOK --> ViewportDone[Done]\nViewportResponse --> ViewportDone'

const acceptedViewport = 'flowchart LR\nAcceptViewportA[Authentication and authorization gateway handles every received request] --> AcceptViewportB["Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row"]'

test.each<Array<[string, RenderOptions]>[number]>([
  [acceptedViewport, { graphLayout: { viewport: { width: 420, height: 600 } } }],
  [wideViewport, { graphLayout: { viewport: { width: 800, height: 600 } } }],
  ['---\ntitle: Actual joined viewport title\n---\n' + wideViewport, { graphLayout: { quality: 'balanced', viewport: { width: 800, height: 600 } } }],
  [wideViewport + '\nViewportDone --> ExplicitViewportWrap[Authored extra output]', { wrappingWidth: 140, graphLayout: { viewport: { width: 400, height: 300 } } }],
  ['stateDiagram-v2\nViewportIdle --> ViewportActive: Genuine State viewport no-op\nnote right of ViewportIdle : Actual State viewport note', { graphLayout: { viewport: { width: 800, height: 600 } } }],
])('a cold viewport search keeps the original selection, rejected work and decisions for %s', (source, selected) => {
  const render = () => renderMermaidSVGWithReceipt(source, { ...options, ...selected }), actual = onBasalt(render), expected = onOriginal(render)
  expect(actual.svg).toBe(expected.svg)
  expect(actual.receipt.layoutOptimization).toEqual(expected.receipt.layoutOptimization)
  expect(actual.receipt.layoutDecisions).toEqual(expected.receipt.layoutDecisions)
  expect(actual.receipt.layoutDecisions?.length).toBeGreaterThan(0)
  expect(actual.receipt.layoutCertification).not.toHaveProperty('geometry')
  if (source === acceptedViewport) {
    expect(actual.receipt.layoutOptimization?.selected).toEqual(['viewport-wrap:172px'])
    expect(/<svg[^>]*\bwidth="([^"]+)" height="([^"]+)"/.exec(actual.svg)?.slice(1)).toEqual(['473.796875', '235.203125'])
  }
})

test('a new discretionary hyphen rejects only its actual wrapping alternative before spending producer work', () => {
  const source = acceptedViewport.replaceAll('AcceptViewport', 'HyphenGuardViewport').replace('Authentication and authorization', 'Authentication\u00adauthorization')
  const render = () => renderMermaidSVGWithReceipt(source, { ...options, graphLayout: { viewport: { width: 420, height: 600 } } }), actual = onBasalt(render)
  expect(actual.svg).toBe(onOriginal(render).svg)
  expect(actual.receipt.layoutOptimization).toEqual({ additionalProducerLimit: 2, additionalProducerCalls: 1, primaryProducerCalls: 1, alternativesAttempted: 1, selected: ['viewport-wrap:239px'] })
})

test('viewport wrapping preserves an actual host failure and restores the surrounding execution', () => {
  const source = acceptedViewport.replaceAll('AcceptViewport', 'FailGuardViewport'), graphLayout = { viewport: { width: 420, height: 600 } }
  const failure = new Error('actual viewport wrapping measurement failure')
  for (const layoutSafety of ['report', 'strict'] as const) {
    let calls = 0, completedStages = 0, stagesAtFailure = 0
    const profile = { id: 'test:viewport/wrap-failure', version: '1.0.0', measure(input: { text: string }) {
      if (input.text === 'A') { calls++; stagesAtFailure = completedStages; throw failure }
      return input.text.length * 8
    } }
    expect(() => onBasalt(() => withRouteStageObserver(() => { completedStages++ }, () => createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVGWithReceipt(source, { ...options, layoutSafety, graphLayout })))).toThrow(failure)
    expect(calls).toBe(1)
    expect(stagesAtFailure).toBeGreaterThan(0)
    const normal = 'flowchart LR\nViewportAfterFailureA --> ViewportAfterFailureB'
    expect(onBasalt(() => renderMermaidSVG(normal, options))).toBe(onOriginal(() => renderMermaidSVG(normal, options)))
  }
})

// The drawn viewport holds every painted stroke, whatever the paint work
// allowance observed: the allowance belongs to the certificate (plan
// decision 45). At e9be4cde2 one hundred edge colours each wrote a marker
// definition whose characters spent the allowance, and the stroke of A left
// the viewBox. Since the writer's allowance and units were deleted
// (decisions 55, 56, 59) this input no longer spends it; the writer's spent case is
// basalt-writer.test.ts's "a very large drawing". This runs as a public
// render runs, with Scene assertions off.
test('the viewBox holds a stroke past the canvas, with one hundred edge colours', () => {
  const stroked = 'flowchart LR\nA((x)) --> B\nstyle A stroke-width:200px,stroke:#f00'
  const coloured = [stroked, ...Array.from({ length: 100 }, (_, i) => `B --> C${i}`),
    ...Array.from({ length: 100 }, (_, i) => `linkStyle ${i + 1} stroke:#${(0x100000 + i * 4099).toString(16).slice(-6)}`)].join('\n')
  const probe = `
    const { renderMermaidSVG, renderMermaidSVGWithReceipt } = await import(${JSON.stringify(new URL('../index.ts', import.meta.url).href)});
    console.log(JSON.stringify(${JSON.stringify([stroked, coloured])}.map(source => {
      const plain = renderMermaidSVG(source), asked = renderMermaidSVGWithReceipt(source), certificate = asked.receipt.layoutCertification;
      return { plain, asked: asked.svg, repairs: certificate.repairs, viewport: certificate.viewport };
    })));
  `
  const result = Bun.spawnSync([process.execPath, '-e', probe], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
  expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
  const rows = JSON.parse(new TextDecoder().decode(result.stdout)) as Array<{ plain: string; asked: string; repairs: string[]; viewport: object }>
  for (const row of rows) {
    expect(row.asked).toBe(row.plain)
    const [x, y, width, height] = /<svg[^>]*\bviewBox="([^"]+)"/.exec(row.plain)![1]!.split(' ').map(Number) as [number, number, number, number]
    const [cx, cy, r, stroke] = /<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"[^>]*stroke-width="([^"]+)px"[^>]*data-id="node-shape:A"/.exec(row.plain)!.slice(1).map(Number) as [number, number, number, number]
    const reach = r + stroke / 2
    expect([cx - reach >= x, cy - reach >= y, cx + reach <= x + width, cy + reach <= y + height]).toEqual([true, true, true, true])
    // The certificate a caller asks for reports the viewport that was drawn.
    expect(row.repairs).toEqual(['expand-viewport'])
    expect(row.viewport).toEqual({ x, y, width, height })
  }
}, 30000)

// The same contract on the Scene renderer's direct drawing (review R26-4),
// whose capture allowance a built-in producer cannot spend on a diagram
// anyone draws, but a drawing it did not write can: each copied node is paid
// for field by field. Twenty thousand notes spend it before a circle whose
// 200px stroke reaches past the canvas. The circle's capture fails, and it is
// written all the same, so the viewBox must hold it. This runs as a public
// render runs, with Scene assertions off.
test('the viewBox holds a stroke past the canvas once the Scene drawing allowance is spent', () => {
  const probe = `
    const root = ${JSON.stringify(new URL('..', import.meta.url).href)};
    const { getFamily, replaceFamilyForTest } = await import(root + 'agent/families.ts');
    const { directDrawingOf, sceneLowering } = await import(root + 'scene/drawing.ts');
    const { renderMermaidSVGWithReceipt } = await import(root + 'index.ts');
    const { withCertificationAsked } = await import(root + 'shared/certification-ask.ts');
    const family = getFamily('class'), drawn = directDrawingOf(family.lowerScene);
    replaceFamilyForTest('class', { ...family, lowerScene: sceneLowering((factory, context) => {
      const document = drawn(factory, context), close = document.parts.at(-1);
      const notes = Array.from({ length: 20000 }, (_, i) => factory.shape({ id: 'spend:' + i, role: 'note', geometry: { kind: 'rect', x: 1, y: 1, width: 1, height: 1 }, paint: { fill: '#ffffff' } }));
      const wide = factory.shape({ id: 'wide', role: 'note', geometry: { kind: 'circle', cx: 0, cy: 0, r: 5 }, paint: { fill: 'none', stroke: '#ff0000', strokeWidth: '200' } });
      return { ...document, parts: [...document.parts.slice(0, -1), ...notes, wide, close] };
    }) });
    const plain = renderMermaidSVGWithReceipt('classDiagram\\n  class A').svg;
    const asked = withCertificationAsked('report', () => renderMermaidSVGWithReceipt('classDiagram\\n  class A\\n%% asked'));
    const certificate = asked.receipt.layoutCertification;
    console.log(JSON.stringify({ plain, asked: asked.svg, repairs: certificate.repairs, viewport: certificate.viewport, codes: certificate.issues.map(issue => issue.code) }));
  `
  const result = Bun.spawnSync([process.execPath, '-e', probe], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
  expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
  const row = JSON.parse(new TextDecoder().decode(result.stdout)) as { plain: string; asked: string; repairs: string[]; viewport: object; codes: string[] }
  expect(row.codes).toContain('CHECK_BUDGET')
  for (const svg of [row.plain, row.asked]) {
    const [x, y, width, height] = /<svg[^>]*\bviewBox="([^"]+)"/.exec(svg)![1]!.split(' ').map(Number) as [number, number, number, number]
    // The circle at the origin reaches r + stroke / 2 = 105 in every direction.
    expect([x <= -105, y <= -105, x + width >= 105, y + height >= 105]).toEqual([true, true, true, true])
    expect(row.viewport).toEqual({ x, y, width, height })
  }
  expect(row.repairs).toEqual(['expand-viewport'])
}, 60000)

test('hover-only paint does not widen the viewBox, on the direct path or the Scene path', () => {
  // The hover target repeats the slice with a 40px emphasis stroke, painted
  // only on hover; the drawn slices have none past the canvas (review R28-1).
  const source = '---\nconfig:\n  pie:\n    highlightSlice: hover\n  themeVariables:\n    pieStrokeWidth: 40px\n    pieOuterStrokeWidth: 0px\n---\npie\n  "A" : 50\n  "B" : 30\n  "C" : 20'
  const probe = `
    const { renderMermaidSVG } = await import(${JSON.stringify(new URL('../index.ts', import.meta.url).href)});
    console.log(/<svg[^>]*\\bviewBox="([^"]+)"/.exec(renderMermaidSVG(${JSON.stringify(source)}))[1]);
  `
  const viewBoxes = ['0', '1'].map(assertions => {
    const result = Bun.spawnSync([process.execPath, '-e', probe], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: assertions }, stdout: 'pipe', stderr: 'pipe' })
    expect({ assertions, status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ assertions, status: 0, error: '' })
    return { assertions, viewBox: new TextDecoder().decode(result.stdout).trim() }
  })
  expect(viewBoxes).toEqual([{ assertions: '0', viewBox: '-57 -37 488.560136789 351' }, { assertions: '1', viewBox: '-57 -37 488.560136789 351' }])
}, 60000)
