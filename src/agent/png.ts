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
import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs'
import type { Resvg } from '@resvg/resvg-js'
import type { ParsedDiagram } from './types.ts'
import type { RenderOptions } from '../types.ts'
import { prepareRenderInput, type PreparedRenderInput } from './render-input.ts'
import type { GraphicalLayoutConsumer } from '../graphical-render.ts'
import type { RenderRequestReceipt } from '../render-contract.ts'
import { inlineFontVarForRaster } from '../theme.ts'
import { prepareResvgMarkerOrientation } from '../resvg-marker-orientation.ts'
import { prepareResvgEmojiSequences } from '../resvg-emoji-sequences.ts'
import { assessPngFontCoverage, type FallbackFileRequest } from './font-coverage.ts'
import { maskFallbackFont, parseCoverageFaces } from './font-coverage-core.ts'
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

// ---------------------------------------------------------------------------
// Font file cache.
//
// resvg's synchronous N-API binding accepts font paths rather than buffers, so
// every face it loads must be a file. Those files live in one directory per
// user under the OS temp directory, in entries named by a digest of
// everything their bytes depend on, and every process reuses them: a render
// writes a font file only when no earlier render left it. An entry is built
// in a staging directory and renamed into place whole, so a reader never sees
// a partial entry and concurrent writers of one entry leave one copy. Each
// process, on its first use, removes staging directories abandoned for an
// hour (by a process killed mid-write), entries no render has used for a
// week, and fallback entries whose font file is gone, so what dead processes
// leave is bounded by what renders use.
//
// Nothing changes an entry once it is in place, and nothing moves one back:
// removal renames it aside, and the renamed directory is deleted only an hour
// later, so its inode cannot name a new entry meanwhile. A render records the
// identity of each entry it uses when it validates it; if after rasterizing
// an entry is not still that directory with its files, a sweep moved it
// while the rasterizer may have been loading it, and the render is drawn
// again (see renderMermaidPNGWithReceiptForHost).
//
// The cache directory is trusted only while it is a directory this user owns
// that no one else can open; otherwise the process keeps a private directory
// of its own, removed at exit.
// ---------------------------------------------------------------------------

/** Changes whenever entry contents change meaning. */
const FONT_CACHE_FORMAT = 1
const DAY_MS = 24 * 60 * 60 * 1000
/** An entry unused this long is removed; renders refresh entries they use. */
const ENTRY_IDLE_MS = 7 * DAY_MS
/** A staging directory this old was abandoned: writing an entry takes seconds. */
const STAGING_ABANDONED_MS = 60 * 60 * 1000
const STAGING_PREFIX = '.staging-'
/** In a fallback entry, the path of the file it was made from. */
const SOURCE_RECORD = 'source.txt'
const DISCARD_PREFIX = '.discard-'
/** A removed entry is deleted this long after it was moved aside. */
const DISCARD_DELAY_MS = 60 * 60 * 1000

let fontCacheDirectory: string | undefined

/** Move `path` aside, named for when, to be deleted DISCARD_DELAY_MS later. */
function discard(root: string, path: string): void {
  try {
    renameSync(path, join(root, `${DISCARD_PREFIX}${Date.now()}-${process.pid}-${randomBytes(6).toString('hex')}`))
  } catch {
    // Another process moved it first, or the host holds it open.
  }
}

/** A fallback entry whose source file is gone can never be used again. */
function sourceIsGone(entry: string): boolean {
  let source: string
  try {
    source = readFileSync(join(entry, SOURCE_RECORD), 'utf8')
  } catch {
    return false
  }
  return !existsSync(source)
}

function sweepFontCache(root: string): void {
  const now = Date.now()
  for (const name of readdirSync(root)) {
    const path = join(root, name)
    try {
      if (name.startsWith(DISCARD_PREFIX)) {
        const movedAt = Number(name.slice(DISCARD_PREFIX.length).split('-')[0])
        if (!(now - movedAt < DISCARD_DELAY_MS)) rmSync(path, { recursive: true, force: true })
        continue
      }
      const age = now - lstatSync(path).mtimeMs
      if (name.startsWith(STAGING_PREFIX)) {
        if (age > STAGING_ABANDONED_MS) rmSync(path, { recursive: true, force: true })
      } else if (age > ENTRY_IDLE_MS || sourceIsGone(path)) {
        discard(root, path)
      }
    } catch {
      // Removed by another process meanwhile.
    }
  }
}

function fontCacheRoot(): string {
  if (fontCacheDirectory) return fontCacheDirectory
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined
  const shared = join(tmpdir(), `agentic-mermaid-font-cache-${uid ?? 'user'}`)
  try {
    try {
      mkdirSync(shared, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const stat = lstatSync(shared)
    if (!stat.isDirectory()) throw new Error('font cache is not a directory')
    if (uid !== undefined && (stat.uid !== uid || (stat.mode & 0o077) !== 0)) throw new Error('font cache is not private')
    sweepFontCache(shared)
    fontCacheDirectory = shared
  } catch {
    const own = mkdtempSync(join(tmpdir(), 'agentic-mermaid-fonts-'))
    process.once('exit', () => {
      try { rmSync(own, { recursive: true, force: true }) } catch { /* best-effort cleanup */ }
    })
    fontCacheDirectory = own
  }
  return fontCacheDirectory
}

/** Mark an entry used, so no process removes it as idle. */
function refreshEntry(directory: string): void {
  try {
    const now = new Date()
    utimesSync(directory, now, now)
  } catch {
    // Gone, or a host that cannot date directories: the caller checks its files.
  }
}

/** A cache entry as a render validated it. */
interface CacheEntry {
  readonly directory: string
  /** Device, inode and birth time of the directory when it was validated. */
  readonly identity: string
  /** The files of the entry the rasterizer loads. */
  readonly files: readonly string[]
}

function directoryIdentity(directory: string): string | undefined {
  const stat = lstatSync(directory)
  return stat.isDirectory() ? `${stat.dev}:${stat.ino}:${stat.birthtimeMs}` : undefined
}

/** `entry` is still the directory that was validated, with its files. */
function entryIntact(entry: CacheEntry): boolean {
  try {
    if (directoryIdentity(entry.directory) !== entry.identity) return false
    for (const file of entry.files) lstatSync(file)
    return true
  } catch {
    return false
  }
}

/** Refresh an entry a render uses again; false when it is no longer intact. */
function reuseEntry(entry: CacheEntry): boolean {
  refreshEntry(entry.directory)
  return entryIntact(entry)
}

/**
 * The cache entry for `key`: a directory `fill` writes, holding `names`. An
 * existing entry is used only when `valid` accepts it; one it rejects is
 * replaced. Undefined when the entry can be neither found nor written.
 */
function fontCacheEntry(
  key: unknown,
  names: readonly string[],
  fill: (directory: string) => void,
  valid: (directory: string) => boolean,
): CacheEntry | undefined {
  const root = fontCacheRoot()
  const digest = createHash('sha256').update(JSON.stringify([FONT_CACHE_FORMAT, key])).digest('hex').slice(0, 32)
  const directory = join(root, digest)
  const usable = (): CacheEntry | undefined => {
    try {
      // The identity is read first: whatever `valid` then reads, a render
      // that finds this identity again afterwards used this directory.
      const identity = directoryIdentity(directory)
      if (identity === undefined || !valid(directory)) return undefined
      refreshEntry(directory)
      return Object.freeze({ directory, identity, files: Object.freeze(names.map(name => join(directory, name))) })
    } catch {
      return undefined
    }
  }
  const found = usable()
  if (found) return found
  if (existsSync(directory)) discard(root, directory)
  let staging: string | undefined
  try {
    staging = mkdtempSync(join(root, `${STAGING_PREFIX}${process.pid}-`))
    fill(staging)
    renameSync(staging, directory)
    staging = undefined
  } catch {
    // Another process may have placed the entry first.
  } finally {
    if (staging) {
      try { rmSync(staging, { recursive: true, force: true }) } catch { /* swept by a later process */ }
    }
  }
  return usable()
}

/** `path` is a regular file holding exactly `bytes`. */
function holdsBytes(path: string, bytes: Uint8Array): boolean {
  const stat = lstatSync(path)
  return stat.isFile() && stat.size === bytes.byteLength && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).equals(readFileSync(path))
}

/**
 * Locate and integrity-check the installed font manifest. Rasterization gets
 * the exact verified file set rather than trusting every file in a directory.
 */
interface BundledFonts {
  readonly entry: CacheEntry
  /** Manifest path and digest of each file, in load order. */
  readonly identity: readonly (readonly [string, string])[]
  readonly buffers: readonly Uint8Array[]
  readonly files: readonly string[]
}

let cachedBundledFonts: BundledFonts | undefined

function materializeVerifiedFontSnapshot(
  resources: ReturnType<NodeResourceResolver['verifyInstalled']>['resources'],
): BundledFonts {
  // Cache files are written from, and on reuse compared with, the verified
  // byte snapshots, never the original package paths; coverage continues to
  // consume the buffers below.
  const buffers = resources.map(resource => resource.readBytes())
  const names = resources.map((resource, index) => `${index}-${basename(resource.entry.path)}`)
  const identity = resources.map(resource => [resource.entry.path, resource.entry.sha256] as const)
  const entry = fontCacheEntry(
    ['bundled', identity],
    names,
    staging => buffers.forEach((bytes, index) => writeFileSync(join(staging, names[index]!), bytes, { flag: 'wx', mode: 0o400 })),
    entry => names.every((name, index) => holdsBytes(join(entry, name), buffers[index]!)),
  )
  if (entry === undefined) throw new Error('bundled fonts could not be written to the font cache')
  return Object.freeze({
    entry,
    identity: Object.freeze(identity),
    buffers: Object.freeze(buffers),
    files: entry.files,
  })
}

function resolveBundledFonts(): BundledFonts {
  if (cachedBundledFonts) {
    // A long-lived process keeps its entry fresh, and rewrites it if removed.
    if (reuseEntry(cachedBundledFonts.entry)) return cachedBundledFonts
    cachedBundledFonts = undefined
  }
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
  return cachedBundledFonts
}

let maskerFingerprint: string | undefined

/**
 * A digest of what maskFallbackFont makes of a fixed input (the smallest
 * bundled file against the others), so copies an older masker wrote to the
 * cache are not reused once its output changes.
 */
function fallbackMaskerFingerprint(bundled: BundledFonts): string {
  if (maskerFingerprint === undefined) {
    const smallest = bundled.buffers.reduce((min, bytes) => bytes.byteLength < min.byteLength ? bytes : min)
    const others = bundled.buffers.filter(bytes => bytes !== smallest).flatMap(bytes => parseCoverageFaces(bytes))
    const probe = maskFallbackFont(smallest, [others])
    maskerFingerprint = probe ? createHash('sha256').update(probe).digest('hex') : 'none'
  }
  return maskerFingerprint
}

/** Prepared fallback entries, or null for a caller file that cannot be masked. */
const fallbackEntries = new Map<string, CacheEntry | null>()

/**
 * A directory holding the fallback copy of a font file: a copy whose faces
 * map only the scalars the faces loaded before it (`earlier`: the bundled
 * files, then earlier caller directories) leave unmapped, and answer no
 * family query (see maskFallbackFont). It fills their missing glyphs and
 * never redraws text they cover. resvg-js loads `fontFiles` before
 * `fontDirs`, so each copy gets its own directory, placed in `fontDirs`
 * where its priority puts it: one file per directory keeps the load order
 * exact.
 *
 * The copy is a cache entry keyed by the file's path and version, the
 * versions of the bundled and earlier caller files, and the masker, which
 * together determine its bytes. A system file that cannot be masked is
 * linked as it is; a caller file that cannot be masked gets no copy. A file
 * that cannot be read, linked or copied yields undefined: that render goes
 * without it, and later renders try again.
 */
function fallbackEntry({ file, earlier, earlierCallerFiles, source }: FallbackFileRequest): CacheEntry | undefined {
  const version = (stat: { dev: number; ino: number; size: number; mtimeMs: number }) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`
  let fileVersion: string
  let fileSize: number
  try {
    const stat = statSync(file)
    fileVersion = version(stat)
    fileSize = stat.size
  } catch {
    return undefined
  }
  const bundled = resolveBundledFonts()
  const key = JSON.stringify(['fallback', source, file, fileVersion, bundled.identity, earlierCallerFiles, fallbackMaskerFingerprint(bundled)])
  const cached = fallbackEntries.get(key)
  if (cached === null) return undefined
  if (cached !== undefined && reuseEntry(cached)) return cached
  fallbackEntries.delete(key)
  let unmaskable = false
  const entry = fontCacheEntry(
    key,
    [basename(file)],
    staging => {
      const target = join(staging, basename(file))
      const fd = openSync(file, 'r')
      let bytes: Uint8Array
      try {
        // The key names the version read here, or nothing is written.
        if (version(fstatSync(fd)) !== fileVersion) throw new Error('font file changed while it was read')
        bytes = readFileSync(fd)
      } finally {
        closeSync(fd)
      }
      const masked = maskFallbackFont(bytes, earlier)
      writeFileSync(join(staging, SOURCE_RECORD), file, { flag: 'wx', mode: 0o400 })
      if (masked) {
        writeFileSync(target, masked, { flag: 'wx', mode: 0o400 })
      } else if (source === 'caller') {
        unmaskable = true
        throw new Error('caller font file cannot be masked')
      } else {
        try {
          symlinkSync(file, target)
        } catch {
          // Hosts that refuse unprivileged symlinks (Windows) get a private copy.
          copyFileSync(file, target)
        }
      }
    },
    entry => {
      const target = join(entry, basename(file))
      // A masked copy holds the whole file and more; a system file that
      // cannot be masked is a link to it or, where links are refused, a copy.
      const stat = lstatSync(target)
      if (stat.isSymbolicLink()) return source === 'system' && readlinkSync(target) === file
      return stat.isFile() && (stat.size > fileSize || (source === 'system' && stat.size === fileSize))
    },
  )
  if (entry !== undefined) fallbackEntries.set(key, entry)
  else if (unmaskable) fallbackEntries.set(key, null)
  return entry
}

/** Renders drawn while an entry was swept are retried this many times in all. */
const MAX_RENDER_ATTEMPTS = 3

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

  const emit = onWarning ?? ((w: PngRasterWarning) => process.stderr.write(`agentic-mermaid renderMermaidPNG: warning ${w.code}: ${w.message}\n`))
  const emitted = new Set<string>()
  const emitOnce = (warning: PngRasterWarning) => {
    const key = JSON.stringify(warning)
    if (emitted.has(key)) return
    emitted.add(key)
    emit(warning)
  }

  // A cache entry can be swept after it is validated and before the
  // rasterizer has loaded it; a PNG drawn then could lack its glyphs. The
  // render is returned only when every entry it named is still the directory
  // it validated, so its files were in place throughout; otherwise it is
  // drawn again from fresh entries.
  for (let attempt = 1; ; attempt++) {
    const bundledFonts = withPngRasterizer('loading bundled fonts', resolveBundledFonts)
    const entries: CacheEntry[] = [bundledFonts.entry]

    // Choose the installed system files, if any, that draw what the bundled and
    // caller faces leave uncovered, and surface the coverage that remains
    // before bytes ship. With system fallback disabled, an installed font that
    // would cover a script is named as a remedy; it never changes the bytes.
    const coverage = assessPngFontCoverage(
      svg,
      outputPolicy.fonts.callerDirectories,
      bundledFonts.buffers,
      outputPolicy.fonts.systemFonts,
      request => {
        const entry = fallbackEntry(request)
        if (entry) entries.push(entry)
        return entry?.directory
      },
    )
    for (const warning of buildPngFontWarnings(coverage.uncovered, coverage)) emitOnce(warning)
    for (const warning of graphical.legibilityWarnings) emitOnce(warning)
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

    const fontDirs = new Set(resvgOpts.font!.fontDirs)
    if (entries.filter(entry => entry === bundledFonts.entry || fontDirs.has(entry.directory)).every(entryIntact)) {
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
    if (attempt === MAX_RENDER_ATTEMPTS) {
      throw new PngRasterizerError('loading fonts', new Error('font cache entries were removed while the rasterizer loaded them'))
    }
  }
}
