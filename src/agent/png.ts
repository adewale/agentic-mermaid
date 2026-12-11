// ============================================================================
// renderMermaidPNG — rasterize a Mermaid diagram to a PNG byte array.
//
// Uses @resvg/resvg-js (napi-rs build, pinned 2.6.2) for deterministic
// rasterization. Critical choices from the Loop 8 5-critic plan-hardening:
//
// - napi-rs build (NOT WASM) — same prebuilt .node binary under Bun and
//   Node via N-API compat, eliminates WASM-init differences.
// - Bundled fonts in assets/fonts/ load first and decide every glyph they
//   cover; resvg's own system-font scan stays off, so fontconfig differences
//   between OSes and CI images cannot change that text. Only installed files
//   chosen for glyphs no bundled or caller face covers load after them, and
//   `loadSystemFonts: false` disables even that. An explicit
//   `loadSystemFonts: true` restores resvg's full scan so a diagram can name
//   an installed family. Priority is bundled, then caller directories in
//   order, then installed fonts: as a fallback, a face draws only scalars no
//   earlier face maps; a face whose family the diagram names draws all of
//   its text.
// - SVG input rendered with embedFontImport: false so resvg doesn't fetch
//   from Google Fonts at rasterization time (offline / CSP / sandbox safe).
// - PNG bytes returned as Uint8Array (runtime-neutral, Code Mode friendly).
//
// What's tested: in-process determinism (5x same-input SHA-256 stable),
// cross-runtime determinism (bun ≡ node on same-machine x86_64/ARM64 when
// Node + built dist are present), basic PNG validity.
// What's NOT tested: direct x86_64-vs-ARM64 byte equality, resvg version drift
// across npm install runs. See docs/quality.md "PNG determinism".
// ============================================================================

import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import type { Resvg } from '@resvg/resvg-js'
import type { ParsedDiagram } from './types.ts'
import type { RenderOptions } from '../types.ts'
import { prepareRenderInput, type PreparedRenderInput } from './render-input.ts'
import type { GraphicalLayoutConsumer } from '../graphical-render.ts'
import type { RenderRequestReceipt } from '../render-contract.ts'
import { inlineFontVarForRaster } from '../theme.ts'
import { prepareResvgMarkerOrientation } from '../resvg-marker-orientation.ts'
import { prepareResvgEmojiSequences } from '../resvg-emoji-sequences.ts'
import { assessPngFontCoverage } from './font-coverage.ts'
import { maskFallbackFont, type CoverageFaceTiers } from './font-coverage-core.ts'
import { buildPngFontWarnings } from '../shared/png-font-warnings.ts'
import type { PngRasterWarning } from '../shared/png-font-warnings.ts'
import { applyPngColorProfile, inspectPngDimensions } from '../output-color-profile.ts'
import {
  omitPngOutputOptions,
  pngNapiRuntimeProvenance,
  projectNativePngOutputPolicyInput,
  type PngOutputPolicyInput,
  type PngRuntimeProvenance,
  nativePngRasterizerLoadStage,
  PngRasterizerError,
  withPngRasterizer,
} from '../png-contract.ts'
import { finalizePngRasterSvg, renderPngGraphicalProjection } from '../png-graphical.ts'
import { RESOURCE_MANIFEST } from '../font-manifest.ts'
import { NodeResourceResolver } from '../node-resource-resolver.ts'
import { verifyRegisteredEmbeddedFontResources } from './embedded-font-resources.ts'
import { snapshotHostBackendPolicy, type HostBackendPolicy } from '../scene/backend.ts'
import { snapshotTextMeasurementProfile, type TextMeasurementProfile } from '../text-measurement-profile.ts'
export type { PngFontWarning, PngRasterWarning } from '../shared/png-font-warnings.ts'
export type { PngLegibilityWarning } from '../shared/png-legibility-warnings.ts'

/** The rasterizer loads on the first PNG, so a missing install fails here and
 * nowhere else. */
function loadNativeRasterizer(): typeof import('@resvg/resvg-js') {
  try {
    // Bun needs a literal require to embed the addon in the standalone CLI.
    return (typeof Bun !== 'undefined'
      ? require('@resvg/resvg-js')
      : createRequire(import.meta.url)('@resvg/resvg-js')) as typeof import('@resvg/resvg-js')
  } catch (error) {
    throw new PngRasterizerError(nativePngRasterizerLoadStage(error), error)
  }
}

export interface PngOptions extends RenderOptions, PngOutputPolicyInput {
  /** Receives glyph-coverage and legibility warnings instead of the default
   *  stderr write. Warnings never change the PNG bytes; identical inputs
   *  render identically whether or not a handler is installed. */
  onWarning?: (warning: PngRasterWarning) => void
}

/**
 * Locate and integrity-check the installed font manifest. Rasterization gets
 * the exact verified file set rather than trusting every file in a directory.
 */
interface BundledFonts {
  readonly snapshotDirectory: string
  readonly buffers: readonly Uint8Array[]
  readonly files: readonly string[]
}

let cachedBundledFonts: BundledFonts | undefined
let cleanupRegistered = false

function materializeVerifiedFontSnapshot(
  resources: ReturnType<NodeResourceResolver['verifyInstalled']>['resources'],
): BundledFonts {
  // resvg's synchronous N-API binding accepts paths rather than font buffers.
  // Materialize private files from the verified snapshots, never from the
  // original package paths; coverage continues to consume the buffers below.
  const snapshotDirectory = mkdtempSync(join(tmpdir(), 'agentic-mermaid-fonts-'))
  try {
    const buffers = resources.map(resource => resource.readBytes())
    const files = buffers.map((bytes, index) => {
      const file = join(snapshotDirectory, `${index}-${basename(resources[index]!.entry.path)}`)
      writeFileSync(file, bytes, { flag: 'wx', mode: 0o400 })
      return file
    })
    return Object.freeze({
      snapshotDirectory,
      buffers: Object.freeze(buffers),
      files: Object.freeze(files),
    })
  } catch (error) {
    try { rmSync(snapshotDirectory, { recursive: true, force: true }) } catch { /* retain the original materialization error */ }
    throw error
  }
}

function resolveBundledFonts(): BundledFonts {
  if (cachedBundledFonts) return cachedBundledFonts
  // import.meta.url works under Bun + Node ESM
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const here = typeof (import.meta as any).url === 'string' ? fileURLToPath((import.meta as any).url) : __filename
  let dir = dirname(here)
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, 'assets', 'fonts')
    if (existsSync(candidate)) {
      const verified = new NodeResourceResolver(dir, RESOURCE_MANIFEST).verifyInstalled()
      cachedBundledFonts = materializeVerifiedFontSnapshot(verified.resources)
      break
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  if (!cachedBundledFonts) {
    const embedded = verifyRegisteredEmbeddedFontResources(RESOURCE_MANIFEST)
    if (embedded) cachedBundledFonts = materializeVerifiedFontSnapshot(embedded.resources)
  }
  if (!cachedBundledFonts) throw new Error('RESOURCE_MISSING: required bundled font manifest could not be located')
  if (!cleanupRegistered) {
    cleanupRegistered = true
    process.once('exit', () => {
      try {
        if (cachedBundledFonts) rmSync(cachedBundledFonts.snapshotDirectory, { recursive: true, force: true })
      } catch {
        // Process exit must not be made exceptional by best-effort cleanup.
      }
    })
  }
  return cachedBundledFonts
}

let fallbackRoot: string | undefined
const fallbackDirectories = new Map<string, string>()

/**
 * A private directory holding a fallback copy of a font file: a copy whose
 * faces map only the scalars the faces loaded before it (`earlier`: the
 * bundled files, then the caller directories `earlierDirectories`) leave
 * unmapped, and answer no family query (see maskFallbackFont). It fills their
 * missing glyphs and never redraws text they cover. A file that copy cannot
 * be made of is linked as it is. resvg-js loads `fontFiles` before
 * `fontDirs`, so each copy gets its own directory, placed in `fontDirs`
 * where its priority puts it: one file per directory keeps the load order
 * exact. Copies are cached per file version and earlier caller directories.
 *
 * Every directory gets a fresh mkdtemp name and enters the cache only once
 * its file is in place, so an attempt that fails part-way is removed and can
 * never collide with a later one. A file that cannot be linked or copied
 * yields undefined: that render goes without it, and later renders try again.
 */
function fallbackDirectory(file: string, earlier: CoverageFaceTiers, earlierDirectories: readonly string[]): string | undefined {
  let key: string
  try {
    const stat = statSync(file)
    key = JSON.stringify([file, `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`, ...earlierDirectories])
  } catch {
    return undefined
  }
  const cached = fallbackDirectories.get(key)
  if (cached) return cached
  let directory: string | undefined
  try {
    if (!fallbackRoot) {
      const root = mkdtempSync(join(tmpdir(), 'agentic-mermaid-system-fonts-'))
      fallbackRoot = root
      process.once('exit', () => {
        try { rmSync(root, { recursive: true, force: true }) } catch { /* best-effort cleanup */ }
      })
    }
    directory = mkdtempSync(join(fallbackRoot, 'font-'))
    const link = join(directory, basename(file))
    const masked = maskFallbackFont(readFileSync(file), earlier)
    if (masked) {
      writeFileSync(link, masked, { flag: 'wx', mode: 0o400 })
    } else {
      try {
        symlinkSync(file, link)
      } catch {
        // Hosts that refuse unprivileged symlinks (Windows) get a private copy.
        copyFileSync(file, link)
      }
    }
  } catch {
    if (directory) {
      try { rmSync(directory, { recursive: true, force: true }) } catch { /* the uncached name is never reused */ }
    }
    return undefined
  }
  fallbackDirectories.set(key, directory)
  return directory
}

const NATIVE_PIXMAP_ACCOUNT = Symbol('agentic-mermaid.nativePixmapAccount')

/**
 * resvg-js's N-API `RenderedImage` owns a native RGBA pixmap (width × height ×
 * 4 bytes) that it never reports to the JavaScript engine and cannot release
 * explicitly. Bun and Node free it only after a collection finalizes the small
 * JS wrapper and the event loop then runs the queued native finalizer. Seeing
 * only the wrapper, the engine's heuristics collected late, so sustained
 * renders held many pixmaps at once. A never-written ArrayBuffer of the same
 * size, owned by the wrapper, is an engine-visible external allocation with
 * exactly the pixmap's lifetime; its zero pages stay non-resident. Synchronous
 * back-to-back renders still release their pixmaps only once the caller
 * yields to the event loop.
 */
function reportNativePixmapToGc(image: { readonly width: number; readonly height: number }): void {
  Object.defineProperty(image, NATIVE_PIXMAP_ACCOUNT, { value: new ArrayBuffer(image.width * image.height * 4) })
}

/**
 * Render a Mermaid diagram (source string or ParsedDiagram) to a PNG byte array.
 * Deterministic within one runtime; cross-runtime parity is guarded for
 * same-machine Bun ≡ Node on x86_64/ARM64 when Node + built dist are present.
 *
 * Synchronous: the native rasterizer loads on the first PNG render. Importing
 * the agent surface for parsing, verification or SVG does not load its addon.
 */
export function renderMermaidPNG(input: ParsedDiagram | string, opts: PngOptions = {}): Uint8Array {
  return renderMermaidPNGWithReceipt(input, opts).png
}

export interface RenderedPng {
  png: Uint8Array
  receipt: RenderRequestReceipt
  /** Artifact/runtime provenance; deliberately excluded from request digests. */
  runtime: PngRuntimeProvenance
}

export function renderMermaidPNGWithReceipt(input: ParsedDiagram | string, opts: PngOptions = {}): RenderedPng {
  return renderMermaidPNGWithReceiptForHost(input, opts, {})
}

/** Trusted Node/Bun host policy; never copied into RenderOptions or receipts. */
export interface MermaidPNGRendererHostOptions {
  readonly backendPolicy?: HostBackendPolicy
  readonly textMeasurement?: TextMeasurementProfile
}

export interface MermaidPNGRenderer {
  renderMermaidPNG(input: ParsedDiagram | string, opts?: PngOptions): Uint8Array
  renderMermaidPNGWithReceipt(input: ParsedDiagram | string, opts?: PngOptions): RenderedPng
}

/** Bind the native PNG adapter to a trusted in-process graphical backend. */
export function createMermaidPNGRenderer(
  hostOptions: MermaidPNGRendererHostOptions = {},
): MermaidPNGRenderer {
  const backendPolicy = snapshotHostBackendPolicy(hostOptions.backendPolicy)
  const textMeasurement = snapshotTextMeasurementProfile(hostOptions.textMeasurement)
  const host = Object.freeze({ ...(backendPolicy ? { backendPolicy } : {}), ...(textMeasurement ? { textMeasurement } : {}) })
  return Object.freeze({
    renderMermaidPNG(input: ParsedDiagram | string, opts: PngOptions = {}): Uint8Array {
      return renderMermaidPNGWithReceiptForHost(input, opts, host).png
    },
    renderMermaidPNGWithReceipt(input: ParsedDiagram | string, opts: PngOptions = {}): RenderedPng {
      return renderMermaidPNGWithReceiptForHost(input, opts, host)
    },
  })
}

/** Internal action projection shares this native adapter's admitted request. */
export function renderMermaidPNGWithReceiptForHost(
  input: ParsedDiagram | string,
  opts: PngOptions,
  hostOptions: MermaidPNGRendererHostOptions,
  projection?: { input: PreparedRenderInput; consumeLayout: GraphicalLayoutConsumer },
): RenderedPng {
  // SVG input: embedFontImport=false so resvg doesn't try to fetch from
  // Google Fonts during rasterization. CSS-variable fonts (Loop 8 M2) means
  // the SVG still declares its font-family preference via --font.
  const preparedInput = projection?.input ?? prepareRenderInput(input)
  const source = preparedInput.source
  const onWarning = opts.onWarning
  if (onWarning !== undefined && typeof onWarning !== 'function') {
    throw new TypeError('PNG onWarning must be a function')
  }
  const outputOptions = projectNativePngOutputPolicyInput(opts as unknown as Readonly<Record<string, unknown>>)
  const renderOptions = omitPngOutputOptions(opts as unknown as Readonly<Record<string, unknown>>) as RenderOptions
  const graphical = renderPngGraphicalProjection(
    source,
    renderOptions,
    outputOptions,
    { backendPolicy: hostOptions.backendPolicy, textMeasurement: hostOptions.textMeasurement, ...preparedInput.resolutionOptions },
    projection?.consumeLayout,
  )
  const outputPolicy = graphical.outputPolicy
  const svg = finalizePngRasterSvg(
    prepareResvgEmojiSequences(prepareResvgMarkerOrientation(inlineFontVarForRaster(graphical.svg))),
    graphical.rasterDimensions,
  )

  const bundledFonts = withPngRasterizer('loading bundled fonts', resolveBundledFonts)

  // Choose the installed system files, if any, that draw what the bundled and
  // caller faces leave uncovered, and surface the coverage that remains
  // before bytes ship. With system fallback disabled, an installed font that
  // would cover a script is named as a remedy; it never changes the bytes.
  const emit = onWarning ?? ((w: PngRasterWarning) => process.stderr.write(`agentic-mermaid renderMermaidPNG: warning ${w.code}: ${w.message}\n`))
  const coverage = assessPngFontCoverage(
    svg,
    outputPolicy.fonts.callerDirectories,
    bundledFonts.buffers,
    outputPolicy.fonts.systemFonts,
    fallbackDirectory,
  )
  for (const warning of buildPngFontWarnings(coverage.uncovered, coverage)) emit(warning)
  for (const warning of graphical.legibilityWarnings) emit(warning)
  const systemFontDirs = coverage.systemFontDirectories

  const resvgOpts: ConstructorParameters<typeof Resvg>[1] = {
    background: graphical.rasterBackground,
    // The shared contract already projected and pinned exact integer root
    // dimensions. Rendering at zoom 1 avoids resvg-specific ratio rounding.
    fitTo: { mode: 'zoom', value: 1 },
    font: {
      // resvg's own system scan loads every installed face, each able to
      // answer family queries, so it runs only for an explicit
      // loadSystemFonts: true, after every directory below. By default only
      // the fallback copies of the chosen system files load.
      loadSystemFonts: outputPolicy.fonts.systemFonts === 'all',
      // These private files were materialized from the exact verified byte
      // snapshots. Explicit caller directories remain a host-controlled input.
      fontFiles: [...bundledFonts.files],
      // Priority order: fallback copies of caller files (before the caller
      // directories, so fallback reaches them first and each draws only what
      // earlier faces lack), the caller directories (which answer family
      // queries), then fallback copies of the chosen system files.
      fontDirs: [...coverage.callerFallbackDirectories, ...outputPolicy.fonts.callerDirectories, ...systemFontDirs],
      // Inter is the metrics font: src/text-metrics.ts is calibrated for it
      // and the SVG @import requests it, so rasterizing with anything else
      // (DejaVu is ~14% wider) pushes long labels outside their measured
      // boxes. resvg falls back per-glyph across every loaded font, so
      // DejaVu still covers glyphs Inter lacks (arrows, math, Armenian, …).
      // resvg-js also maps every generic family (serif, sans-serif,
      // monospace, cursive, fantasy) to this family, and family queries take
      // the first loaded match, so generics resolve to bundled Inter whatever
      // fallback files follow it.
      defaultFontFamily: outputPolicy.fonts.defaultFamily,
    },
  }

  const { Resvg: NativeResvg } = loadNativeRasterizer()
  const png = withPngRasterizer('rasterizing', () => {
    const image = new NativeResvg(svg, resvgOpts).render()
    reportNativePixmapToGc(image)
    const rasterized = applyPngColorProfile(image.asPng())
    const actualDimensions = inspectPngDimensions(rasterized)
    if (actualDimensions.width !== graphical.rasterDimensions.width
      || actualDimensions.height !== graphical.rasterDimensions.height) {
      throw new Error(
        `native PNG rasterizer returned ${actualDimensions.width}×${actualDimensions.height}; `
        + `expected ${graphical.rasterDimensions.width}×${graphical.rasterDimensions.height}`,
      )
    }
    return rasterized
  })
  // resvg returns Buffer in Node; ensure we surface Uint8Array consistently.
  return {
    png: new Uint8Array(png.buffer, png.byteOffset, png.byteLength),
    receipt: graphical.receipt,
    runtime: pngNapiRuntimeProvenance({
      callerDirectories: outputPolicy.fonts.callerDirectories,
      loadSystemFonts: outputPolicy.fonts.systemFonts === 'all' || systemFontDirs.length > 0,
    }),
  }
}
