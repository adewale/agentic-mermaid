import { describe, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'
import { knownBuiltinFamilies, getFamily } from '../agent/families.ts'
import { renderMermaidSVG, renderMermaidSVGWithReceipt as complete } from '../index.ts'
import { renderMermaidSVGWithReceipt as focused } from '../svg.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { withRenderStageObserver, type RenderStageSample } from '../render-stages.ts'
import { convertToElkFormat, layoutGraphSync } from '../layout-engine.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import { parseMermaid } from '../parser.ts'
import { canonicalTextDigest } from '../render-contract.ts'
import { FAMILY_CONFORMANCE_PROFILES } from './helpers/family-conformance-profiles.ts'

describe('focused SVG entry', () => {
  test('plain SVG does not hash unused output evidence, and consumed receipts hash it once', () => {
    const source = 'sequenceDiagram\n  Alice->>Bob: request'
    // Finish first-use work before observing this request.
    renderMermaidSVG(source)
    const stringify = JSON.stringify
    const serializedSvg: string[] = []
    const observed = spyOn(JSON, 'stringify').mockImplementation(((value: unknown, ...args: unknown[]) => {
      if (typeof value === 'string' && value.startsWith('<svg')) serializedSvg.push(value)
      return Reflect.apply(stringify, JSON, [value, ...args])
    }) as typeof JSON.stringify)
    try {
      const plain = renderMermaidSVG(source)
      const artifact = complete(source)
      expect(artifact.svg).toBe(plain)
      expect(serializedSvg).toEqual([])
      const receipt = artifact.receipt
      expect(receipt.graphicalProjectionDigest).toBe(canonicalTextDigest(stringify(plain)))
      expect(serializedSvg).toEqual([plain])
      expect(artifact.receipt).toBe(receipt)
      expect(serializedSvg).toEqual([plain])
    } finally {
      observed.mockRestore()
    }
  })

  test('deferred receipts retain admitted evidence when optional prototype fields change after rendering', () => {
    const source = 'sequenceDiagram\n  Alice->>Bob: request'
    // The whole receipt is compared, so both renders ask for its certificate.
    const expected = withCertificationAsked('report', () => focused(source)).receipt
    const artifact = withCertificationAsked('report', () => focused(source))
    const injected = {
      resolutionDiagnostics: [{ code: 'INJECTED_AFTER_RENDER' }],
      textMeasurement: { identity: { id: 'injected-after-render', version: '9.9.9' } },
    }
    const descriptors = Object.getOwnPropertyDescriptors(Object.prototype)
    let reads = 0
    let actual: typeof expected | undefined
    try {
      for (const [key, value] of Object.entries(injected)) {
        Object.defineProperty(Object.prototype, key, {
          configurable: true,
          get() { reads++; return value },
        })
      }
      actual = artifact.receipt
    } finally {
      for (const key of Object.keys(injected)) {
        if (Object.hasOwn(descriptors, key)) Object.defineProperty(Object.prototype, key, descriptors[key]!)
        else Reflect.deleteProperty(Object.prototype, key)
      }
    }
    expect(reads).toBe(0)
    expect(actual).toEqual(expected)
    expect(artifact.receipt).toBe(actual)
  })

  test('preserves full receipts and ownership for simple and rich inputs in every built-in family', () => {
    for (const id of knownBuiltinFamilies()) {
      const witness = FAMILY_CONFORMANCE_PROFILES[id].citizenship
      for (const source of [getFamily(id)!.example, witness.source]) {
        const options = { ...witness.options, security: 'strict' as const, idPrefix: 'receipt-check-', embedFontImport: false }
        const callerOptions = { ...options }
        // Whole receipts are serialized, so every render asks for its certificate.
        const artifact = withCertificationAsked('report', () => focused(source, callerOptions))
        callerOptions.idPrefix = 'changed-after-render-'
        const serialized = JSON.stringify(artifact)
        expect(serialized, id).toBe(JSON.stringify(withCertificationAsked('report', () => complete(source, options))))

        // Independent FNV-1a reference over the actual final SVG's UTF-16
        // JSON code units; production uses two 32-bit halves.
        const text = JSON.stringify(artifact.svg)
        let hash = 0xcbf29ce484222325n
        for (let index = 0; index < text.length; index++) hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n)
        const digest = `fnv1a64:${hash.toString(16).padStart(16, '0')}`
        expect(artifact.receipt.graphicalProjectionDigest, id).toBe(digest)
        expect(artifact.receipt.layoutCertification?.outputDigest, id).toBe(digest)
        // A consumer's attempted write must not poison later render evidence.
        Reflect.set(artifact.receipt, 'graphicalProjectionDigest', 'poisoned-receipt')
        const alternate = { ...options, idPrefix: 'other-receipt-', bg: options.bg === '#e0f2fe' ? '#f1f5f9' : '#e0f2fe' }
        expect(focused(source, alternate).receipt.graphicalProjectionDigest, id).not.toBe(digest)
        expect(JSON.stringify(withCertificationAsked('report', () => focused(source, options))), id).toBe(serialized)
      }
    }
  }, 30_000)

  test('loads optional sketch support explicitly in an isolated consumer', async () => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'children', 'svg-entry', 'sketch-support-loads-explicitly.ts')], { stdout: 'pipe', stderr: 'pipe' })
    const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited])
    expect(exitCode, stderr).toBe(0)
  })

  test('places unconnected leaves identically to ELK without invoking its solver', () => {
    for (const direction of ['TD', 'BT', 'LR', 'RL'] as const) {
      for (const label of ['A[One]', 'A{Two lines<br>of text}', 'A((Round))']) {
        const graph = parseMermaid(`flowchart ${direction}\n ${label}`)
        const options = { padding: 29, font: 'Inter' }
        const reference = elkLayoutSync(convertToElkFormat(graph, options))
        const stages: RenderStageSample[] = []
        const positioned = withRenderStageObserver(sample => stages.push(sample), () => layoutGraphSync(graph, options))
        // ELK mirrors BT and RL by subtracting from the graph's extent, so a
        // measured size with a long binary tail (the diamond's 125.541796875 at
        // Inter advances) comes back at 29 - 1.4e-14; the leaf sits at the
        // padding exactly. Identity is read to 1e-9px.
        expect(positioned.nodes[0]!.x).toBeCloseTo(reference.children![0]!.x!, 9)
        expect(positioned.nodes[0]!.y).toBeCloseTo(reference.children![0]!.y!, 9)
        expect(positioned.width).toBeCloseTo(reference.width!, 9)
        expect(positioned.height).toBeCloseTo(reference.height!, 9)
        expect(positioned.edges).toEqual([])
        expect(stages.some(sample => sample.stage === 'elk')).toBe(false)
      }
    }
    const stages: RenderStageSample[] = []
    withRenderStageObserver(sample => stages.push(sample), () => focused('flowchart LR\n A -->|ELK control| B'))
    expect(stages.some(sample => sample.stage === 'elk')).toBe(true)
    for (const source of ['classDiagram\n A <|-- B', 'classDiagram-v2\n A <|-- B', 'erDiagram\n A ||--o{ B : has']) {
      const samples: RenderStageSample[] = []
      withRenderStageObserver(sample => samples.push(sample), () => focused(source))
      expect(samples.filter(sample => sample.stage === 'elk').length).toBeGreaterThan(0)
      // Certification is opt-in (plan decision 45): a render that asks runs it.
      expect(samples.some(sample => sample.stage === 'paint-certification')).toBe(false)
      const asked: RenderStageSample[] = []
      withRenderStageObserver(sample => asked.push(sample), () => withCertificationAsked('refuse', () => focused(source)))
      expect(asked.some(sample => sample.stage === 'paint-certification')).toBe(true)
    }
  })
})
