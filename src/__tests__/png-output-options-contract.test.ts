import { describe, expect, test } from 'bun:test'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { renderMermaidPNGWithReceipt } from '../agent/png.ts'
import { renderErrorOrigin } from '../agent/error-origin.ts'
import {
  canonicalizeConcreteCssColor,
  MAX_PNG_FONT_DIRECTORIES,
  NATIVE_PNG_OUTPUT_POLICY_FIELDS,
  PNG_ARTIFACT_BACKGROUND_UNRESOLVED,
  PNG_DEFAULT_SCALE,
  PNG_OUTPUT_POLICY_VERSION,
  PNG_OUTPUT_OPTION_FIELDS,
  PNG_OUTPUT_OPTION_FIELD_DESCRIPTORS,
  PNG_WASM_RUNTIME,
  PORTABLE_PNG_OUTPUT_OPTION_FIELDS,
  normalizePortablePngBackground,
  omitPngOutputOptions,
  pngOutputOptionsJsonSchema,
  projectNativePngOutputPolicyInput,
  projectPortablePngOutputOptions,
  resolvePngOutputPolicy,
  resolvePortablePngOutputPolicy,
  assertHostedPngRasterBudget,
  assertPngRasterBudget,
  svgIntrinsicDimensions,
} from '../png-contract.ts'
import { renderPngGraphicalProjection, renderPortablePngGraphicalProjection } from '../png-graphical.ts'
import { decodePng } from './helpers/png-pixels.ts'
import { createRenderPngTool, mcpToolValidationSchema, validateMcpToolArguments } from '../mcp/tool-surface.ts'
import { PNG_CLI_FLAG_BINDINGS } from '../cli/index.ts'
import { useTestChildren } from './helpers/test-child.ts'

const SOURCE = 'flowchart LR\n  A[Start] --> B[Finish]'
const runChild = useTestChildren(30_000)

describe('canonical PNG output-option authority', () => {
  test('initializes the hosted styled PNG adapter in a fresh process', async () => {
    const adapter = join(import.meta.dir, '..', '..', 'website', 'src', 'png-wasm.ts')
    const probe = join(import.meta.dir, 'children', 'png-output-options-contract', 'hosted-styled-png-adapter.ts')
    const result = await runChild(process.execPath, [probe, adapter])
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({ backend: 'backend:rough' })
    expect(JSON.parse(result.stdout).bytes).toBeGreaterThan(0)
  }, 60000)

  test('portable fields are policy fields, and the callback stays out of policy and receipts', () => {
    expect(PORTABLE_PNG_OUTPUT_OPTION_FIELDS.every(field => NATIVE_PNG_OUTPUT_POLICY_FIELDS.includes(field))).toBe(true)
    expect(Object.isFrozen(PNG_OUTPUT_OPTION_FIELD_DESCRIPTORS)).toBe(true)
    expect(PNG_OUTPUT_OPTION_FIELD_DESCRIPTORS.onWarning).toMatchObject({
      scope: 'native-host-only',
      input: 'callback',
      policy: 'excluded',
      receipt: 'excluded',
    })

    const portable = pngOutputOptionsJsonSchema('portable') as {
      additionalProperties: boolean
      properties: Record<string, unknown>
    }
    const native = pngOutputOptionsJsonSchema('native') as {
      additionalProperties: boolean
      properties: Record<string, unknown>
    }
    expect(portable.additionalProperties).toBe(false)
    expect((portable as Record<string, unknown>).$id).toContain(`v${PNG_OUTPUT_POLICY_VERSION}-portable`)
    expect(Object.keys(portable.properties)).toEqual([...PORTABLE_PNG_OUTPUT_OPTION_FIELDS])
    expect(native.additionalProperties).toBe(false)
    expect(Object.keys(native.properties)).toEqual([...NATIVE_PNG_OUTPUT_POLICY_FIELDS])
    expect(native.properties).not.toHaveProperty('onWarning')
    expect(portable.properties.fitTo).toMatchObject({
      type: 'object',
      additionalProperties: false,
      oneOf: [{ required: ['width'] }, { required: ['height'] }],
    })
    expect(portable.properties.fitTo).toHaveProperty('properties.width.type', 'integer')
    expect(portable.properties.background).toHaveProperty('x-agentic-mermaid-runtime-validator', 'portablePngBackground')
  })

  test('admits only closed plain objects with substrate-appropriate fields', () => {
    const invalidRoots: unknown[] = [null, [], 'png', 1, Object.create({ inherited: true })]
    for (const input of invalidRoots) {
      expect(() => resolvePngOutputPolicy(input as never)).toThrow('plain object')
      expect(() => resolvePortablePngOutputPolicy(input as never)).toThrow('plain object')
    }

    for (const input of [
      { surprise: true },
      { onWarning: () => {} },
      { fitTo: [] },
      { fitTo: {} },
      { fitTo: { width: 10, height: 20 } },
      { fitTo: { width: 10, surprise: true } },
      { fitTo: { width: '10' } },
      { fitTo: { width: 10.5 } },
      { background: 42 },
      { scale: '2' },
      { fontDirs: 'fonts' },
      { fontDirs: [''] },
      { fontDirs: Array(MAX_PNG_FONT_DIRECTORIES + 1).fill('/tmp/fonts') },
      { loadSystemFonts: 'yes' },
    ]) {
      expect(() => resolvePngOutputPolicy(input as never), JSON.stringify(input)).toThrow()
    }

    const sparse: string[] = []
    sparse.length = 1
    expect(() => resolvePngOutputPolicy({ fontDirs: sparse })).toThrow(/dense array/)

    for (const hostOnly of [
      { fontDirs: ['/tmp/fonts'] },
      { loadSystemFonts: true },
      { onWarning: () => {} },
    ]) {
      expect(() => resolvePortablePngOutputPolicy(hostOnly as never)).toThrow('unknown option')
    }

    const native = resolvePngOutputPolicy({
      scale: 1.5,
      background: '#123456',
      fitTo: { height: 72 },
      fontDirs: ['/tmp/fonts'],
      loadSystemFonts: true,
    })
    expect(native).toMatchObject({
      scale: PNG_DEFAULT_SCALE,
      background: { mode: 'explicit', value: '#123456' },
      fitTo: { mode: 'height', value: 72 },
      fonts: { callerDirectories: ['/tmp/fonts'], systemFonts: 'all' },
    })
    expect(Object.isFrozen(native.fonts.callerDirectories)).toBe(true)
    // Omitted and explicit true load system fonts differently, so they differ in the receipt.
    expect(resolvePngOutputPolicy({}).fonts).toMatchObject({ systemFonts: 'fallback' })
    expect(resolvePngOutputPolicy({ loadSystemFonts: false }).fonts).toMatchObject({ systemFonts: 'none' })
    // The receipt's `fonts.loadSystemFonts` alias of `systemFonts` was removed in 0.6.0.
    expect(native.fonts).not.toHaveProperty('loadSystemFonts')
    expect(resolvePortablePngOutputPolicy({}).fonts).toEqual(resolvePngOutputPolicy({}).fonts)
  })

  test('projects the canonical substrate schemas into both MCP surfaces', () => {
    for (const [mode, substrate, fields] of [
      ['hosted', 'portable', PORTABLE_PNG_OUTPUT_OPTION_FIELDS],
      ['local', 'native', NATIVE_PNG_OUTPUT_POLICY_FIELDS],
    ] as const) {
      const tool = createRenderPngTool(mode)
      const expected = (pngOutputOptionsJsonSchema(substrate).properties ?? {}) as Record<string, Record<string, unknown>>
      // tools/list advertises the fields without vendor annotations; argument
      // validation enforces the annotated fields (the runtime validator that
      // rejects a non-portable background lives in an annotation).
      const withoutAnnotations = (node: unknown): unknown => Array.isArray(node) ? node.map(withoutAnnotations)
        : node && typeof node === 'object'
          ? Object.fromEntries(Object.entries(node).filter(([key]) => !key.startsWith('x-')).map(([key, child]) => [key, withoutAnnotations(child)]))
          : node
      for (const [schema, fieldsExpected] of [
        [tool.inputSchema, withoutAnnotations(expected)],
        [mcpToolValidationSchema(tool), expected],
      ] as const) {
        const properties = schema.properties as Record<string, Record<string, unknown>>
        expect(Object.fromEntries(fields.map(field => [field, properties[field]]))).toEqual(fieldsExpected as Record<string, Record<string, unknown>>)
        expect(properties).not.toHaveProperty('onWarning')
      }
    }
  })

  test('accounts for every canonical PNG option in the CLI projection', () => {
    expect(Object.keys(PNG_CLI_FLAG_BINDINGS)).toEqual([...PNG_OUTPUT_OPTION_FIELDS])
    expect(PNG_CLI_FLAG_BINDINGS).toEqual({
      scale: ['scale'],
      background: ['bg'],
      fitTo: ['fit-width', 'fit-height'],
      minLabelPx: ['min-label-px'],
      fontDirs: ['font-dirs'],
      loadSystemFonts: ['system-fonts', 'no-system-fonts'],
      onWarning: [],
    })
  })

  test('the live hosted MCP smoke payload conforms to the canonical render_png tool schema', () => {
    const script = readFileSync(join(import.meta.dir, '..', '..', 'website', 'e2e-mcp.sh'), 'utf8')
    const payload = script.match(/png_response="\$\(j '(\{[^\n]+\})'\)"/)?.[1]
    expect(payload).toBeDefined()
    const request = JSON.parse(payload!) as {
      jsonrpc: string
      method: string
      params: { name: string; arguments: Record<string, unknown> }
    }
    expect(request).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'render_png' },
    })
    const args = request.params.arguments
    expect(args.options).toMatchObject({
      padding: 19,
      security: 'strict',
      style: ['watercolor', 'paper'],
      seed: 13,
    })
    expect(validateMcpToolArguments(createRenderPngTool('hosted'), args)).toEqual([])
  })

  test('the hosted PNG parity helper bootstraps built-in families in a fresh process', async () => {
    const source = 'flowchart LR\n  A[Start 漢] --> B[Finish]'
    // The certificate is read, so the render asks for it (plan decision 45).
    const rendered = withCertificationAsked('report', () => renderMermaidPNGWithReceipt(source, {
      style: ['watercolor', 'paper'],
      seed: 13,
      padding: 19,
      security: 'strict',
      scale: 0.75,
      background: '#123456',
      fitTo: { width: 96 },
      onWarning: () => {},
    }))
    const projection = renderPortablePngGraphicalProjection(source, {
      style: ['watercolor', 'paper'],
      seed: 13,
      padding: 19,
      security: 'strict',
    }, {
      scale: 0.75,
      background: '#123456',
      fitTo: { width: 96 },
    })
    const response = {
      result: {
        content: [{
          text: JSON.stringify({
            ok: true,
            png_base64: Buffer.from(rendered.png).toString('base64'),
            receipt: rendered.receipt,
            runtime: PNG_WASM_RUNTIME,
            warnings: [
              { code: 'PNG_FONT_COVERAGE', script: 'Han' },
              ...projection.legibilityWarnings,
            ],
          }),
        }],
      },
    }
    const result = await runChild('bun', [
      'run',
      join(import.meta.dir, '..', '..', 'scripts', 'verify-hosted-png-e2e.ts'),
    ], {
      cwd: join(import.meta.dir, '..', '..'),
      input: JSON.stringify(response),
    })

    expect(result.status, result.stderr || result.stdout).toBe(0)
    // This boundary proves fresh-process bootstrap and portable parity. The
    // fitted height follows the prepared text's aspect ratio.
    expect(result.stdout).toMatch(/ok   render_png enforces portable WASM parity \(96x[1-9]\d*, sRGB, receipt, runtime, font and legibility warnings\)/)
  })

  test('MCP admission enforces the canonical fit and Native PNG font shapes', () => {
    const hosted = createRenderPngTool('hosted')
    const local = createRenderPngTool('local')
    expect(validateMcpToolArguments(hosted, { source: SOURCE, fitTo: {} }).join(' ')).toMatch(/exactly one/)
    expect(validateMcpToolArguments(hosted, {
      source: SOURCE,
      fitTo: { width: 100, height: 100 },
    }).join(' ')).toMatch(/exactly one/)
    expect(validateMcpToolArguments(hosted, { source: SOURCE, fitTo: { width: 100 } })).toEqual([])
    expect(validateMcpToolArguments(hosted, { source: SOURCE, fitTo: { width: 100.5 } }).join(' ')).toMatch(/integer/)
    expect(validateMcpToolArguments(hosted, { source: SOURCE, background: 'oklch(50% 0.2 30)' }).join(' ')).toMatch(/portable basic color/)
    expect(validateMcpToolArguments(hosted, { source: SOURCE, background: '#AbC' })).toEqual([])
    expect(validateMcpToolArguments(local, { source: SOURCE, fontDirs: ['   '] }).join(' ')).toMatch(/must match/)
    expect(validateMcpToolArguments(local, { source: SOURCE, fontDirs: ['/tmp/fonts'] })).toEqual([])
  })

  test('normalizes the closed portable background intersection and descriptor projections', () => {
    expect(normalizePortablePngBackground('#AbC')).toBe('#aabbcc')
    expect(normalizePortablePngBackground('#abcd')).toBe('#aabbccdd')
    expect(normalizePortablePngBackground('WHITE')).toBe('#ffffff')
    expect(normalizePortablePngBackground('transparent')).toBe('#00000000')
    expect(normalizePortablePngBackground('rebeccapurple')).toBeUndefined()
    expect(normalizePortablePngBackground('rgb(1 2 3)')).toBeUndefined()
    expect(canonicalizeConcreteCssColor('rgb(255 0 0)')).toBe('#ff0000')
    expect(canonicalizeConcreteCssColor('rgba(255, 0, 0, 0.5)')).toBe('#ff000080')
    expect(canonicalizeConcreteCssColor('hsl(0 100% 50%)')).toBe('#ff0000')
    expect(canonicalizeConcreteCssColor('transparent')).toBe('#00000000')
    expect(canonicalizeConcreteCssColor('var(--brand-bg)')).toBeUndefined()
    expect(canonicalizeConcreteCssColor('color-mix(in srgb, #f00 50%, #00f)')).toBeUndefined()

    const combined = {
      scale: 3,
      background: '#ABC',
      fitTo: { width: 64 },
      fontDirs: ['/tmp/fonts'],
      loadSystemFonts: true,
      onWarning: () => {},
      style: 'crisp',
    }
    expect(projectPortablePngOutputOptions(combined)).toEqual({
      scale: 3,
      background: '#ABC',
      fitTo: { width: 64 },
    })
    expect(projectNativePngOutputPolicyInput(combined)).toEqual({
      scale: 3,
      background: '#ABC',
      fitTo: { width: 64 },
      fontDirs: ['/tmp/fonts'],
      loadSystemFonts: true,
    })
    expect(omitPngOutputOptions(combined)).toEqual({ style: 'crisp' })

    const fitted = resolvePortablePngOutputPolicy({ scale: 9, fitTo: { width: 64 } })
    expect(fitted.scale).toBe(PNG_DEFAULT_SCALE)
    expect(fitted.fitTo).toEqual({ mode: 'width', value: 64 })
  })

  test('Native PNG rasterization applies width, height, and explicit background', () => {
    const width = decodePng(renderMermaidPNGWithReceipt(SOURCE, {
      fitTo: { width: 96 },
      background: '#123456',
      onWarning: () => {},
    }).png)
    const height = decodePng(renderMermaidPNGWithReceipt(SOURCE, {
      fitTo: { height: 72 },
      background: '#654321',
      onWarning: () => {},
    }).png)

    expect(width.width).toBe(96)
    expect([...width.rgba.slice(0, 4)]).toEqual([0x12, 0x34, 0x56, 0xff])
    expect(height.height).toBe(72)
    expect([...height.rgba.slice(0, 4)]).toEqual([0x65, 0x43, 0x21, 0xff])

    const onePixelWide = decodePng(renderMermaidPNGWithReceipt(SOURCE, {
      fitTo: { width: 1 },
      onWarning: () => {},
    }).png)
    expect(onePixelWide.width).toBe(1)
    expect(onePixelWide.height).toBeGreaterThanOrEqual(1)
  })

  test('all graphical PNG substrates share a concrete artifact background and receipt identity', () => {
    const options = { bg: 'hsl(0 100% 50%)', security: 'strict' } as const
    const native = withCertificationAsked('report', () => renderPngGraphicalProjection(SOURCE, options, { scale: 0.1 }))
    const portable = withCertificationAsked('report', () => renderPortablePngGraphicalProjection(SOURCE, options, { scale: 0.1 }))

    expect(native.rasterBackground).toBe('#ff0000')
    expect(portable.rasterBackground).toBe(native.rasterBackground)
    expect(portable.receipt).toEqual(native.receipt)
  })

  // The paint certificate holds down to the device scale it states. A raster
  // drawn smaller (a tiny scale or fit width) cannot carry its `passed`;
  // every substrate shares the one projection that knows the raster size.
  test.each([
    ['the default scale', {}, 'passed'],
    ['the stated minimum scale', { scale: 1 / 16 }, 'passed'],
    ['scale 0.05', { scale: 0.05 }, 'unverified'],
    ['an 8px fit width', { fitTo: { width: 8 } }, 'unverified'],
  ] as const)('a PNG rasterized at %s (%o) carries a %s paint certificate', (_name, output, status) => {
    const source = 'flowchart LR\n  A --> B'
    for (const projection of [withCertificationAsked('report', () => renderPngGraphicalProjection(source, {}, { ...output, minLabelPx: 0 })), withCertificationAsked('report', () => renderPortablePngGraphicalProjection(source, {}, { ...output, minLabelPx: 0 }))]) {
      const certification = projection.receipt.layoutCertification as unknown as { status: string; minimumDeviceScale: number; issues: { code: string }[] }
      const viewBox = projection.svg.match(/viewBox="[^"]*? [^"]*? ([^" ]+) ([^" ]+)"/)!.slice(1).map(Number)
      const scale = Math.min(projection.rasterDimensions.width / viewBox[0]!, projection.rasterDimensions.height / viewBox[1]!)
      expect(scale < certification.minimumDeviceScale).toBe(status === 'unverified')
      expect(certification.status).toBe(status)
      expect(certification.issues.some(issue => issue.code === 'DEVICE_SCALE')).toBe(status === 'unverified')
    }
  })

  test('a transparent artifact rasterizes unpainted on every substrate unless a PNG background mattes it', () => {
    const options = { style: 'dracula', transparent: true } as const
    expect(renderPngGraphicalProjection(SOURCE, options, { scale: 0.1 }).rasterBackground).toBe('#00000000')
    expect(renderPortablePngGraphicalProjection(SOURCE, options, { scale: 0.1 }).rasterBackground).toBe('#00000000')
    const unpainted = decodePng(renderMermaidPNGWithReceipt(SOURCE, { ...options, scale: 0.1, onWarning: () => {} }).png)
    expect([...unpainted.rgba.slice(0, 4)]).toEqual([0, 0, 0, 0])
    const matte = decodePng(renderMermaidPNGWithReceipt(SOURCE, { ...options, background: '#123456', scale: 0.1, onWarning: () => {} }).png)
    expect([...matte.rgba.slice(0, 4)]).toEqual([0x12, 0x34, 0x56, 0xff])
    // No page is painted, so a host-resolved page paint needs no PNG resolution.
    expect(renderPngGraphicalProjection(SOURCE, { bg: 'var(--brand-bg)', transparent: true }, { scale: 0.1 }).rasterBackground).toBe('#00000000')
  })

  test('Native PNG rasterization paints valid rgb() artifact backgrounds and rejects unresolved paints', () => {
    const red = decodePng(renderMermaidPNGWithReceipt(SOURCE, {
      bg: 'rgb(255 0 0)',
      scale: 0.1,
      onWarning: () => {},
    }).png)
    expect([...red.rgba.slice(0, 4)]).toEqual([0xff, 0x00, 0x00, 0xff])

    for (const paint of ['var(--brand-bg)', 'color-mix(in srgb, #f00 50%, #00f)']) {
      let unresolved: unknown
      try {
        renderMermaidPNGWithReceipt(SOURCE, {
          bg: paint,
          scale: 0.1,
          onWarning: () => {},
        })
      } catch (error) {
        unresolved = error
      }
      expect(unresolved).toMatchObject({ code: PNG_ARTIFACT_BACKGROUND_UNRESOLVED, paint })
      expect(String(unresolved)).toContain(PNG_ARTIFACT_BACKGROUND_UNRESOLVED)
      // The page paint is caller configuration, not authored diagram source.
      expect(renderErrorOrigin(unresolved)).toBe('config')
    }

    const transparent = decodePng(renderMermaidPNGWithReceipt(SOURCE, {
      bg: 'var(--brand-bg)',
      background: 'transparent',
      scale: 0.1,
      onWarning: () => {},
    }).png)
    expect([...transparent.rgba.slice(0, 4)]).toEqual([0, 0, 0, 0])
  })

  test('responsive SVG roots use their finite viewBox as the raster intrinsic size', () => {
    const responsive = '<svg viewBox="0 0 700 500" width="100%" height="100%"></svg>'
    expect(svgIntrinsicDimensions(responsive)).toEqual({ width: 700, height: 500 })
    for (const ambiguous of [
      '<svg viewBox="0 0 700 500" width="50%" height="50%"></svg>',
      '<svg viewBox="0 0 700 500" width="100%" height="500"></svg>',
    ]) {
      expect(() => svgIntrinsicDimensions(ambiguous)).toThrow(/absolute pixel length/)
    }
  })

  test('Native PNG rasterization rejects an extreme finite scale before allocation', () => {
    expect(() => renderMermaidPNGWithReceipt(SOURCE, {
      scale: 1e308,
      onWarning: () => {},
    })).toThrow(/budget/)
    expect(() => renderMermaidPNGWithReceipt(SOURCE, {
      onWarning: 'ignore' as never,
    })).toThrow('onWarning must be a function')
  })

  test('raster budget helpers reject malformed direct-call inputs with controlled errors', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"></svg>'
    for (const output of [null, {}, { scale: 1, fitTo: null }, { scale: Number.NaN, fitTo: { mode: 'zoom', value: 1 } }]) {
      expect(() => assertPngRasterBudget(svg, output as never)).toThrow(RangeError)
    }
    expect(() => assertPngRasterBudget(null as never, 1)).toThrow('SVG input must be a string')
    expect(() => assertHostedPngRasterBudget(null as never)).toThrow(RangeError)
    expect(() => assertHostedPngRasterBudget({ width: 1, height: 1, pixels: 2 })).toThrow(RangeError)
  })
})
