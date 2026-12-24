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
// decision 45). One hundred edge colours each write a marker definition,
// whose characters exhaust the allowance; before the fix the stroke of A left
// the viewBox once they did. Scene assertions lift the allowance, so this
// runs as a public render runs, with them off.
test('the viewBox holds a stroke past the canvas, before and after the paint allowance is spent', () => {
  const stroked = 'flowchart LR\nA((x)) --> B\nstyle A stroke-width:200px,stroke:#f00'
  const exhausting = [stroked, ...Array.from({ length: 100 }, (_, i) => `B --> C${i}`),
    ...Array.from({ length: 100 }, (_, i) => `linkStyle ${i + 1} stroke:#${(0x100000 + i * 4099).toString(16).slice(-6)}`)].join('\n')
  const probe = `
    const { renderMermaidSVG, renderMermaidSVGWithReceipt } = await import(${JSON.stringify(new URL('../index.ts', import.meta.url).href)});
    console.log(JSON.stringify(${JSON.stringify([stroked, exhausting])}.map(source => {
      const plain = renderMermaidSVG(source), asked = renderMermaidSVGWithReceipt(source), certificate = asked.receipt.layoutCertification;
      return { plain, asked: asked.svg, repairs: certificate.repairs, viewport: certificate.viewport, codes: certificate.issues.map(issue => issue.code) };
    })));
  `
  const result = Bun.spawnSync([process.execPath, '-e', probe], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
  expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
  const [shown, spent] = JSON.parse(new TextDecoder().decode(result.stdout)) as Array<{ plain: string; asked: string; repairs: string[]; viewport: object; codes: string[] }>
  expect(spent!.codes).toContain('CHECK_BUDGET')
  expect(shown!.codes).not.toContain('CHECK_BUDGET')
  for (const row of [shown!, spent!]) {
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
