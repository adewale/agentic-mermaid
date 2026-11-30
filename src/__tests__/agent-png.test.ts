// Loop 8 P: PNG export — basic validity tests.

import { describe, test, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createMermaidPNGRenderer, renderMermaidPNG } from '../agent/png.ts'
import { DefaultBackend, registerBackend } from '../scene/backend.ts'
import { decodePng } from './helpers/png-pixels.ts'
import { colorPixelBoxInRaster, redPixel } from './helpers/raster.ts'

const PNG_MAGIC = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]

function checkMagic(png: Uint8Array): boolean {
  return PNG_MAGIC.every((b, i) => png[i] === b)
}

/** Read big-endian uint32 from PNG IHDR (bytes 16..20 = width, 20..24 = height). */
function readPngDimensions(png: Uint8Array): { width: number; height: number } {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: dv.getUint32(16), height: dv.getUint32(20) }
}

describe('renderMermaidPNG', () => {
  test('loads the native rasterizer only when the public agent surface renders PNG', () => {
    const child = spawnSync(process.execPath, ['--eval', `
      import { createRequire } from 'node:module'
      const require = createRequire(import.meta.url)
      const loaded = () => Object.keys(require.cache).some(path => path.includes('@resvg/resvg-js'))
      const agent = await import(${JSON.stringify(new URL('../agent/index.ts', import.meta.url).href)})
      const imported = loaded()
      const source = 'flowchart LR\\n A --> B'
      const parsed = agent.parseRegisteredMermaid(source).ok
      const verified = agent.verifyMermaid(source).ok
      const svg = agent.renderMermaidSVG(source).includes('<svg')
      const beforePng = loaded()
      const first = agent.renderMermaidPNG(source)
      const second = agent.renderMermaidPNG(source)
      process.stdout.write(JSON.stringify({ imported, parsed, verified, svg, beforePng, afterPng: loaded(),
        synchronous: first instanceof Uint8Array, repeated: Buffer.from(first).equals(Buffer.from(second)),
        magic: Array.from(first.subarray(0, 8)) }))
    `], { encoding: 'utf8' })
    expect(child.status, child.stderr).toBe(0)
    expect(JSON.parse(child.stdout)).toEqual({
      imported: false, parsed: true, verified: true, svg: true, beforePng: false,
      afterPng: true, synchronous: true, repeated: true, magic: PNG_MAGIC,
    })
  })

  test('sustained renders do not hold one native pixmap per render', () => {
    // resvg's native RGBA pixmap is invisible to the JS engine. Without
    // accounting, Bun's collector lagged far behind and this loop peaked at
    // 23–44 large pixmaps resident at once; accounted, it peaks near 10. A
    // fresh process keeps unrelated tests' allocations out of the RSS signal.
    const child = spawnSync(process.execPath, ['--eval', `
      const { renderMermaidPNG } = await import(${JSON.stringify(new URL('../agent/png.ts', import.meta.url).href)})
      const source = 'flowchart LR\\n A --> B'
      const options = { fitTo: { width: 2000 }, onWarning() {} }
      const turn = () => new Promise(resolve => setImmediate(resolve))
      const first = renderMermaidPNG(source, options)
      const view = new DataView(first.buffer, first.byteOffset, first.byteLength)
      const pixmapBytes = view.getUint32(16) * view.getUint32(20) * 4
      await turn()
      const baseline = process.memoryUsage().rss
      let peak = baseline
      for (let i = 0; i < 60; i++) {
        renderMermaidPNG(source, options)
        await turn()
        peak = Math.max(peak, process.memoryUsage().rss)
      }
      process.stdout.write(JSON.stringify({ pixmapBytes, peakPixmaps: (peak - baseline) / pixmapBytes }))
    `], { encoding: 'utf8' })
    expect(child.status, child.stderr).toBe(0)
    const { pixmapBytes, peakPixmaps } = JSON.parse(child.stdout) as { pixmapBytes: number; peakPixmaps: number }
    expect(pixmapBytes).toBeGreaterThan(5_000_000)
    expect(peakPixmaps).toBeLessThan(17)
  }, 60_000)

  test('checks font-projected raster input before native PNG rendering', () => {
    const id = 'backend:test/native-png-font-joining'
    const triggerSeed = 991_339
    const unregister = registerBackend({
      ...DefaultBackend,
      id,
      capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })),
      render(document, context) {
        const svg = DefaultBackend.render(document, context)
        return context.seed === triggerSeed
          ? svg.replace('</svg>', '<style>.probe{font-family:var(--font, java)script:alert(1)}</style></svg>')
          : svg
      },
    }, {
      compatibility: { core: '^0.5.0', scene: '^2.0.0' },
      provenance: { owner: 'native-png-contract-test', source: 'test' },
    })
    try {
      const renderer = createMermaidPNGRenderer({ backendPolicy: { selectBackend: () => id } })
      expect(checkMagic(renderer.renderMermaidPNG('flowchart LR\n A --> B', {
        style: 'hand-drawn', scale: 0.1, onWarning: () => {},
      }))).toBe(true)
      for (const security of ['default', 'strict'] as const) {
        expect(() => renderer.renderMermaidPNG('flowchart LR\n A --> B', {
          style: 'hand-drawn', seed: triggerSeed, security, scale: 0.1, onWarning: () => {},
        })).toThrow('OutputSecurityPolicy rejected active content')
      }
    } finally {
      unregister()
    }
  })

  test('Class and Sequence source markers occupy the node-facing side of the shaft, not the node interior', () => {
    for (const [source, left, top, bottom] of [
      ['classDiagram\ndirection LR\nA *-- B', 160, 55, 74],
      ['sequenceDiagram\nA<<->>B: hello', 70, 90, 102],
    ] as const) {
      const png = decodePng(renderMermaidPNG(source, { scale: 1, style: { roles: { edge: { strokeColor: '#ff0000' } } } }))
      const ink = colorPixelBoxInRaster({ ...png, pixels: png.rgba }, redPixel, { left: left - 20, right: left + 25, top, bottom })
      // Explicit source fixtures have their contacts at x=160 (class) and 70
      // (sequence). Reversed markers must extend right, away from that surface.
      expect(ink.left).toBeGreaterThanOrEqual(left - 1)
      expect(ink.height).toBeGreaterThan(2)
    }
  })
  test('produces valid PNG bytes with magic header', async () => {
    const png = await renderMermaidPNG('flowchart LR\n  A --> B')
    expect(checkMagic(png)).toBe(true)
    expect(png).toBeInstanceOf(Uint8Array)
  })

  test('PNG size is reasonable (between 100B and 1MB for a small graph)', async () => {
    const png = await renderMermaidPNG('flowchart LR\n  A --> B --> C')
    expect(png.length).toBeGreaterThan(100)
    expect(png.length).toBeLessThan(1024 * 1024)
  })

  test('default scale is 2x (retina)', async () => {
    const png1 = await renderMermaidPNG('flowchart LR\n  A --> B', { scale: 1 })
    const png2 = await renderMermaidPNG('flowchart LR\n  A --> B') // default
    const d1 = readPngDimensions(png1)
    const d2 = readPngDimensions(png2)
    expect(d2.width).toBe(d1.width * 2)
    expect(d2.height).toBe(d1.height * 2)
  })

  test('explicit scale produces proportional output', async () => {
    const png1 = await renderMermaidPNG('flowchart LR\n  A --> B', { scale: 1 })
    const png4 = await renderMermaidPNG('flowchart LR\n  A --> B', { scale: 4 })
    const d1 = readPngDimensions(png1)
    const d4 = readPngDimensions(png4)
    expect(d4.width).toBe(d1.width * 4)
    expect(d4.height).toBe(d1.height * 4)
  })

  test('accepts ValidDiagram input as well as string', async () => {
    const { parseRegisteredMermaid: parseMermaid } = await import('../agent/parse.ts')
    const r = parseMermaid('flowchart LR\n  A --> B')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const png = await renderMermaidPNG(r.value)
    // The parsed diagram and its source string rasterize to the same bytes.
    expect(Buffer.from(png).equals(Buffer.from(await renderMermaidPNG('flowchart LR\n  A --> B')))).toBe(true)
  })

  test('background option paints the canvas in the requested colour', async () => {
    const corner = async (background: string) =>
      Array.from(decodePng(await renderMermaidPNG('flowchart LR\n  A --> B', { background })).rgba.slice(0, 4))
    expect({ white: await corner('white'), black: await corner('black'), red: await corner('#ff0000') })
      .toEqual({ white: [255, 255, 255, 255], black: [0, 0, 0, 255], red: [255, 0, 0, 255] })
  })
})
