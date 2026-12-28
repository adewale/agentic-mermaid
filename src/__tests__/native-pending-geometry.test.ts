// Read both public receipts as the package does. Count layouts, not elapsed
// time, so a correct but accidental replay cannot masquerade as reuse.
import { expect, spyOn, test } from 'bun:test'
import { layoutMermaidWithReceipt, renderMermaidSVGWithReceipt, verifyMermaid } from '../agent/index.ts'
import { nativeEnabled } from '../basalt/native-options.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../experimental-performance.ts'
import { withPerformanceObserver } from '../performance-observations.ts'
import * as assertions from '../scene/assertions.ts'
import { PaintLayoutCertificationError } from '../scene/paint-certification.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

const architecture = 'architecture-beta\nservice a(server)[A]\nservice b(database)[B]\na:R --> L:b'
const c4 = 'C4Context\nSystem(a,"A")\nSystem(b,"B")\nRel(a,b,"Uses")'
const enabled = nativeEnabled('evidence')

function asPackaged(run: () => void) {
  const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => false)
  try { withPerformanceExperiments(PERFORMANCE_EXPERIMENTS, run) } finally { switched.mockRestore() }
}

function count<T>(run: () => T) {
  let layouts = 0, proofs = 0
  const result = withPerformanceObserver(event => {
    if (event.kind !== 'work') return
    if (event.owner === 'request-layout') layouts += event.units
    if (event.owner === 'paint-certification') proofs += event.units
  }, run)
  return { result, layouts, proofs }
}

// An uncached, eager reference, including the pipeline's own operation count.
function reference(source: string) {
  return withPerformanceExperiments(['text-spans'], () => withCertificationAsked('report', () => ({
    svg: renderMermaidSVGWithReceipt(source),
    layout: layoutMermaidWithReceipt(source),
  })))
}

for (const [family, example] of Object.entries({ architecture, c4 })) {
  for (const surface of ['svg', 'layout'] as const) {
    test(`${family} cold ${surface} certifies the original geometry once on first read`, () => asPackaged(() => {
      const source = `${example}\n%% pending cold ${surface}`
      const eager = reference(source)
      const cold = count(() => surface === 'svg' ? renderMermaidSVGWithReceipt(source) : layoutMermaidWithReceipt(source))
      expect(cold.layouts).toBe(1)
      expect(cold.proofs).toBe(0)
      if ('layout' in cold.result) {
        expect(cold.result.layout).toEqual(eager.layout.layout)
        // Even the first reader can change the public geometry before asking.
        cold.result.layout.nodes[0]!.x = cold.result.layout.nodes[1]!.x
      } else expect(cold.result.svg).toBe(eager.svg.svg)
      const first = count(() => cold.result.receipt.layoutCertification)
      expect(first.result?.status).toBe('passed')
      expect(first.result).toEqual(eager[surface].receipt.layoutCertification)
      expect(first.layouts).toBe(enabled ? 0 : 1)
      expect(first.proofs).toBe(1)
      expect(count(() => cold.result.receipt.layoutCertification)).toEqual({ ...first, layouts: 0, proofs: 0 })
    }))
  }

  test(`${family} verify supplies both late readers across intervening edits`, () => asPackaged(() => {
    const source = `${example}\n%% pending verified`
    const eager = reference(source)
    const step = count(() => {
      expect(verifyMermaid(source).ok).toBe(true)
      return { svg: renderMermaidSVGWithReceipt(source), layout: layoutMermaidWithReceipt(source) }
    })
    expect(step.layouts).toBe(1)
    expect(step.result.svg.svg).toBe(eager.svg.svg)
    expect(step.result.layout.layout).toEqual(eager.layout.layout)
    const other = layoutMermaidWithReceipt(source, { padding: 91 })
    expect(other.layout.nodes[0]!.x).not.toBe(eager.layout.layout.nodes[0]!.x)
    const late = count(() => [step.result.layout.receipt.layoutCertification, step.result.svg.receipt.layoutCertification])
    expect(late.layouts).toBe(enabled ? 0 : 2)
    expect(late.result).toEqual([eager.layout.receipt.layoutCertification, eager.svg.receipt.layoutCertification])
    // The graphical output now has its own certificate, so even a new
    // receipt for this drawing should require no further paint proof.
    expect(count(() => renderMermaidSVGWithReceipt(source).receipt.layoutCertification))
      .toEqual({ layouts: 0, proofs: 0, result: eager.svg.receipt.layoutCertification })
  }))

  test(`${family} late proof keeps ink uncertainty and never weakens a strict refusal`, () => asPackaged(() => {
    const source = example.replace(family === 'c4' ? '"A"' : '[A]', family === 'c4' ? '"A界"' : '[A界]')
    const eager = reference(source)
    const svg = renderMermaidSVGWithReceipt(source), layout = layoutMermaidWithReceipt(source)
    const late = count(() => [svg.receipt.layoutCertification, layout.receipt.layoutCertification])
    expect(late.layouts).toBe(enabled ? 0 : 2)
    expect(late.result.map(proof => proof?.status)).toEqual(['unverified', 'unverified'])
    expect(late.result).toEqual([eager.svg.receipt.layoutCertification, eager.layout.receipt.layoutCertification])
    expect(() => renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })).toThrow(PaintLayoutCertificationError)
    expect(() => layoutMermaidWithReceipt(source, { layoutSafety: 'strict' })).toThrow(PaintLayoutCertificationError)
  }))

  test(`${family} strict and explicitly certified renders settle before receipt access`, () => asPackaged(() => {
    for (const options of [{ layoutSafety: 'strict' }, { certify: true }] as const) {
      const source = `${example}\n%% pending eager ${JSON.stringify(options)}`
      const step = count(() => [renderMermaidSVGWithReceipt(source, options), layoutMermaidWithReceipt(source, options)])
      expect(step.proofs).toBe(2)
      expect(count(() => step.result.map(entry => entry.receipt.layoutCertification?.status)))
        .toEqual({ layouts: 0, proofs: 0, result: ['passed', 'passed'] })
    }
  }))
}

test('the scene assertions switch leaves both receipts on the checked replay path', () => {
  const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => true)
  try {
    const source = `${architecture}\n%% pending checked`
    const eager = reference(source)
    const svg = renderMermaidSVGWithReceipt(source), layout = layoutMermaidWithReceipt(source)
    const late = count(() => [svg.receipt.layoutCertification, layout.receipt.layoutCertification])
    expect(late.layouts).toBe(2)
    expect(late.result).toEqual([eager.svg.receipt.layoutCertification, eager.layout.receipt.layoutCertification])
  } finally { switched.mockRestore() }
})

test('both receipts replay safely after byte pressure below the entry cap', () => asPackaged(() => {
  const source = `${c4}\n%% pending oldest`
  const eager = reference(source)
  const svg = renderMermaidSVGWithReceipt(source), layout = layoutMermaidWithReceipt(source)
  // Each key alone charges at least 116 KiB. Even a tiny diagram's older
  // geometry must leave the 6 MiB cache well before the 128th entry.
  const comment = 'x'.repeat(60_000)
  let recent = layout
  for (let i = 0; i < 56; i++) recent = layoutMermaidWithReceipt(`${architecture}\n%% ${i} ${comment}`)
  const late = count(() => [svg.receipt.layoutCertification, layout.receipt.layoutCertification])
  expect(late.layouts).toBe(2)
  expect(late.result).toEqual([eager.svg.receipt.layoutCertification, eager.layout.receipt.layoutCertification])
  const hot = count(() => recent.receipt.layoutCertification)
  expect(hot.layouts).toBe(enabled ? 0 : 1)
  expect(hot.result?.status).toBe('passed')
}), 30_000)

test('upgrading a hit with a late proof keeps the original layout decisions', () => asPackaged(() => {
  const read = () => renderMermaidSVGWithReceipt(`${architecture}\n%% proof upgrade`, { graphLayout: { quality: 'balanced' } }).receipt
  const original = read()
  expect(original.layoutDecisions).toEqual([expect.objectContaining({ selected: 'elk' })])
  const cached = read()
  expect(cached.layoutCertification?.status).toBe('passed')
  const upgraded = read()
  expect(upgraded.layoutDecisions).toEqual(original.layoutDecisions)
  expect(upgraded.layoutOptimization).toEqual(original.layoutOptimization)
  expect(upgraded.layoutCertification).toEqual(cached.layoutCertification)
}))
