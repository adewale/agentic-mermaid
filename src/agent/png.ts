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

// A PNG draws a graph-kit family on Basalt, also when this module loads alone.
import '../basalt/graph-kit.ts'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  lutimesSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { isMainThread } from 'node:worker_threads'
import type { Resvg } from '@resvg/resvg-js'
import type { ParsedDiagram } from './types.ts'
import type { RenderOptions } from '../types.ts'
import { prepareRenderInput, type PreparedRenderInput } from './render-input.ts'
import type { GraphicalLayoutConsumer } from '../graphical-render.ts'
import type { RenderRequestReceipt } from '../render-contract.ts'
import { inlineFontVarForRaster } from '../theme.ts'
import { prepareResvgMarkerOrientation } from '../resvg-marker-orientation.ts'
import { prepareResvgEmojiSequences } from '../resvg-emoji-sequences.ts'
import { assessPngFontCoverage, FONT_COVERAGE_MODULE_URL, type FallbackFileRequest } from './font-coverage.ts'
import { FONT_COVERAGE_CORE_MODULE_URL, maskFallbackFont } from './font-coverage-core.ts'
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
import { WeightedLru } from '../experimental/weighted-lru.ts'
import { RESOURCE_MANIFEST } from '../font-manifest.ts'
import { NodeResourceResolver } from '../node-resource-resolver.ts'
import { verifyRegisteredEmbeddedFontResources } from './embedded-font-resources.ts'
import { snapshotHostBackendPolicy, type HostBackendPolicy } from '../scene/backend.ts'
import { snapshotTextMeasurementProfile, type TextMeasurementProfile } from '../text-measurement-profile.ts'
import { admitEntryRenderOptions } from '../render-options-snapshot.ts'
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
// every face it loads must be a file. Those files live in this user's cache
// directory, under `agentic-mermaid/fonts`: `$XDG_CACHE_HOME` or `~/.cache`
// on Linux and BSD, `~/Library/Caches` on macOS, `%LOCALAPPDATA%` on Windows.
// Entries are named by a digest of everything their bytes depend on, and
// every process of the user reuses them: a render writes a font file only
// when no earlier render left it. An entry is built in a staging directory,
// each file flushed to disk, and renamed into place whole, so a reader never
// sees a partial entry and concurrent writers of one entry leave one copy.
//
// The cache directory is used only while it is this user's and not
// writable by everyone, and `agentic-mermaid/fonts` is made with no access
// for others, so no other user can put anything in it. (Group write follows
// the user's own umask, as for the rest of their home; anyone who can write
// to the home itself can already act as the user, so that is not defended.)
// A cache directory that fails this (an `XDG_CACHE_HOME` naming /tmp, a
// process run as root under another user's home), or that cannot be made (no
// home, a read-only one), is not used: the process keeps a private directory
// of its own under the OS temp directory, named for its process id, removed
// at exit or by the next process to keep one once this process has ended.
//
// An entry keeps its files in a subdirectory with a random name chosen when
// the entry is written, so no file path is ever used by two entries. Nothing
// changes an entry once it is in place; removal renames it aside and deletes
// it. So a render that, after drawing, still finds every file it named drew
// from those files, and one that does not draws again (see
// renderMermaidPNGWithReceiptForHost).
//
// Each process sweeps the cache when it first uses it and after it writes an
// entry. A sweep deletes entries moved aside, staging directories abandoned
// for ten minutes (by a process killed mid-write), entries no render has used
// for a week and fallback entries any file of whose key is gone or changed.
// It then removes the least recently used entries while the entries exceed
// CACHE_SIZE_LIMIT, sparing entries used in the last minute up to
// CACHE_HARD_LIMIT. Entries moved aside that the host will not delete yet
// (files another process holds open, on Windows) are not counted: removing
// entries would not free them.
// ---------------------------------------------------------------------------

/** Changes whenever entry contents change meaning. */
const FONT_CACHE_FORMAT = 5
const DAY_MS = 24 * 60 * 60 * 1000
/** An entry unused this long is removed; renders refresh entries they use. */
const ENTRY_IDLE_MS = 7 * DAY_MS
/** Beyond this total size, least recently used entries are removed. A
 * render's working set is the bundled fonts (5 MB) and a few fallback copies
 * (up to about 60 MB each for the largest CJK collections), so this keeps
 * several working sets while bounding what per-request caller directories
 * can accumulate. */
const CACHE_SIZE_LIMIT = 512 * 1024 * 1024
/** An entry used this recently is in use: the size limit spares it, but not
 * beyond CACHE_HARD_LIMIT. A render whose entry another process removes
 * draws again. */
const ENTRY_IN_USE_MS = 60 * 1000
const CACHE_HARD_LIMIT = 2 * CACHE_SIZE_LIMIT
/** A staging directory this old was abandoned: writing an entry takes seconds. */
const STAGING_ABANDONED_MS = 10 * 60 * 1000
const STAGING_PREFIX = '.staging-'
/** In a fallback entry, the path and version of each file its key names. */
const DEPENDENCY_RECORD = 'depends.json'
const DISCARD_PREFIX = '.discard-'

/** The user id new files get, or undefined where there are no user ids. */
function fileOwner(): number | undefined {
  return typeof process.geteuid === 'function' ? process.geteuid() : undefined
}

/** A file's version as the cache keys it: device, inode, size and mtime. */
function fileVersion(stat: { dev: number; ino: number; size: number; mtimeMs: number }): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`
}

function currentVersion(path: string): string {
  try {
    return fileVersion(statSync(path))
  } catch {
    return 'missing'
  }
}

/** Remove an entry: move it aside whole, so no reader sees part of it, and
 * delete it. What the host will not delete yet (files held open, on Windows)
 * stays aside for a later sweep. */
function discard(root: string, path: string): void {
  const aside = join(root, `${DISCARD_PREFIX}${process.pid}-${randomBytes(6).toString('hex')}`)
  try {
    renameSync(path, aside)
  } catch {
    // Another process moved it first, or the host holds it open.
    return
  }
  try {
    rmSync(aside, { recursive: true, force: true })
  } catch {
    // Held open: a later sweep retries.
  }
}

/** A fallback entry is stale once a file its key names is gone or changed. */
function dependencyChanged(entry: string): boolean {
  try {
    const dependencies = JSON.parse(readFileSync(join(entry, DEPENDENCY_RECORD), 'utf8')) as Array<[string, string]>
    return dependencies.some(([path, version]) => currentVersion(path) !== version)
  } catch {
    // No record: the bundled fonts.
    return false
  }
}

/** Bytes held under `path`, a file or a directory tree. */
function treeBytes(path: string): number {
  const stat = lstatSync(path)
  if (!stat.isDirectory()) return stat.size
  let total = 0
  for (const name of readdirSync(path)) {
    try {
      total += treeBytes(join(path, name))
    } catch {
      // Removed meanwhile.
    }
  }
  return total
}

function sweepFontCache(root: string): void {
  const now = Date.now()
  // Entries only: what is left aside could not be deleted, and staging
  // directories still being written cannot be; removing entries for them
  // would free nothing they hold.
  let total = 0
  const removable: Array<{ path: string; used: number; bytes: number }> = []
  for (const name of readdirSync(root)) {
    const path = join(root, name)
    try {
      if (name.startsWith(DISCARD_PREFIX)) {
        rmSync(path, { recursive: true, force: true })
        continue
      }
      const used = lstatSync(path).mtimeMs
      if (name.startsWith(STAGING_PREFIX)) {
        if (now - used > STAGING_ABANDONED_MS) rmSync(path, { recursive: true, force: true })
      } else if (now - used > ENTRY_IDLE_MS || dependencyChanged(path)) {
        discard(root, path)
      } else {
        const bytes = treeBytes(path)
        total += bytes
        removable.push({ path, used, bytes })
      }
    } catch {
      // Removed by another process meanwhile, or held open.
    }
  }
  for (const entry of removable.sort((a, b) => a.used - b.used)) {
    if (total <= CACHE_SIZE_LIMIT || (now - entry.used < ENTRY_IN_USE_MS && total <= CACHE_HARD_LIMIT)) break
    discard(root, entry.path)
    total -= entry.bytes
  }
}

/** The OS's cache directory for this user, or undefined where there is none. */
function userCacheDirectory(): string | undefined {
  let home = ''
  try { home = homedir() } catch { /* no home directory */ }
  const xdg = process.env.XDG_CACHE_HOME
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA
    : process.platform === 'darwin' ? join(home, 'Library', 'Caches')
      : xdg && isAbsolute(xdg) ? xdg : join(home, '.cache')
  return base && isAbsolute(base) ? base : undefined
}

/** Cache directories this process has swept. */
const sweptRoots = new Set<string>()

/**
 * The shared cache directory, made if missing, or undefined while the user's
 * cache directory is missing, cannot be written, or is not this user's alone
 * to write (see the cache comment).
 */
function sharedRoot(): string | undefined {
  const base = userCacheDirectory()
  if (base === undefined) return undefined
  const root = join(base, 'agentic-mermaid', 'fonts')
  try {
    mkdirSync(base, { recursive: true, mode: 0o700 })
    // Hosts without user ids (Windows) keep the user's cache directory to
    // the user.
    const owner = fileOwner()
    const stat = statSync(base)
    if (owner !== undefined && (stat.uid !== owner || (stat.mode & 0o002) !== 0)) return undefined
    mkdirSync(root, { recursive: true, mode: 0o700 })
    if (!sweptRoots.has(root)) {
      sweptRoots.add(root)
      sweepFontCache(root)
    }
    return root
  } catch {
    return undefined
  }
}

let privateCacheRoot: string | undefined

/** A directory this user owns, which no one else can open. */
function ownDirectory(path: string): boolean {
  const stat = lstatSync(path)
  // Without user ids (Windows) the temp directory is the user's own.
  return stat.isDirectory() && (fileOwner() === undefined || (stat.uid === fileOwner() && (stat.mode & 0o077) === 0))
}

/** A private directory's name carries the id of the process that made it. */
const PRIVATE_ROOT_NAME = /^agentic-mermaid-fonts-(\d+)-[A-Za-z0-9]+$/

/** `pid` names a running process (one of another user's included). */
function processRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * This process's own cache directory, under the shared OS temp directory,
 * made again if it was removed. It belongs to the process, not to a thread:
 * every thread uses the one named for this process's id. The main thread
 * removes it at exit. One whose process has ended without removing it
 * (killed, or a worker thread's directory, whose exit hook Bun never runs) is
 * removed by the next process that looks for its own; a running process's is
 * never touched.
 */
function privateRoot(): string {
  try {
    if (privateCacheRoot !== undefined && ownDirectory(privateCacheRoot)) return privateCacheRoot
  } catch {
    // Removed: made again below.
  }
  const base = tmpdir()
  let path: string | undefined
  let names: string[] = []
  try { names = readdirSync(base) } catch { /* a temp directory that cannot be listed */ }
  for (const name of names) {
    const pid = Number(PRIVATE_ROOT_NAME.exec(name)?.[1])
    if (!pid) continue
    try {
      if (!ownDirectory(join(base, name))) continue
      if (pid === process.pid) path ??= join(base, name)
      else if (!processRunning(pid)) rmSync(join(base, name), { recursive: true, force: true })
    } catch {
      // Removed meanwhile, or held open: a later process retries.
    }
  }
  path ??= mkdtempSync(join(base, `agentic-mermaid-fonts-${process.pid}-`))
  if (isMainThread) {
    const used = path
    process.once('exit', () => {
      try { rmSync(used, { recursive: true, force: true }) } catch { /* the next process removes it */ }
    })
  }
  privateCacheRoot = path
  return path
}

/** Mark an entry used, so no process removes it as idle. */
function refreshEntry(directory: string): void {
  try {
    const now = new Date()
    lutimesSync(directory, now, now)
  } catch {
    // Gone, or a host that cannot date directories: the caller checks its files.
  }
}

/** A cache entry as a render validated it. */
interface CacheEntry {
  /** The entry, named for its key: what sweeps date and remove. */
  readonly entry: string
  /** Its file directory, named when the entry was written. */
  readonly directory: string
  /** The files of the entry the rasterizer loads. */
  readonly files: readonly string[]
}

/** Every file of `entry` is still in place. Its paths are unique to the
 * entry as it was written, so they cannot name the files of a later one. */
function entryIntact(entry: CacheEntry): boolean {
  try {
    for (const file of entry.files) lstatSync(file)
    return true
  } catch {
    return false
  }
}

/** Refresh an entry a render uses again; false when it is no longer intact. */
function reuseEntry(entry: CacheEntry): boolean {
  if (!entryIntact(entry)) return false
  refreshEntry(entry.entry)
  return true
}

/** Write a new file and flush it to disk before it can be renamed into place.
 * Files are not made read-only: nothing writes an entry once it is placed,
 * and read-only files can keep a Windows host from deleting them. */
function writeFlushed(path: string, bytes: Uint8Array | string): void {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, bytes)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/**
 * The cache entry for `key`: a directory `fill` writes, holding `names`, and
 * for a fallback copy a record of `dependencies` (path and version of each
 * file the key names). An existing entry is used only when `valid` accepts
 * it; one it rejects is replaced. Undefined when the entry can be neither
 * found nor written.
 */
function fontCacheEntry(
  key: unknown,
  names: readonly string[],
  fill: (directory: string) => void,
  valid: (directory: string) => boolean,
  dependencies?: readonly (readonly [string, string])[],
): CacheEntry | undefined {
  let root: string
  try {
    root = sharedRoot() ?? privateRoot()
  } catch {
    // Not even a private directory can be made.
    return undefined
  }
  const digest = createHash('sha256').update(JSON.stringify([FONT_CACHE_FORMAT, key])).digest('hex').slice(0, 32)
  const usable = (entry: string): CacheEntry | undefined => {
    try {
      const token = readdirSync(entry).find(name => name !== DEPENDENCY_RECORD)
      if (token === undefined) return undefined
      const directory = join(entry, token)
      if (!valid(directory)) return undefined
      refreshEntry(entry)
      return Object.freeze({ entry, directory, files: Object.freeze(names.map(name => join(directory, name))) })
    } catch {
      return undefined
    }
  }
  const directory = join(root, digest)
  const found = usable(directory)
  if (found) return found
  if (existsSync(directory)) discard(root, directory)
  let staging: string | undefined
  try {
    staging = mkdtempSync(join(root, `${STAGING_PREFIX}${process.pid}-`))
    const files = join(staging, randomBytes(16).toString('hex'))
    mkdirSync(files)
    fill(files)
    if (dependencies) writeFlushed(join(staging, DEPENDENCY_RECORD), JSON.stringify(dependencies))
    try {
      renameSync(staging, directory)
    } catch (error) {
      // A concurrent writer placed the entry first.
      const theirs = usable(directory)
      if (theirs) return theirs
      throw error
    }
    staging = undefined
    sweepFontCache(root)
    return usable(directory)
  } catch {
    return undefined
  } finally {
    if (staging) {
      try { rmSync(staging, { recursive: true, force: true }) } catch { /* swept by a later process */ }
    }
  }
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
    staging => buffers.forEach((bytes, index) => writeFlushed(join(staging, names[index]!), bytes)),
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
  // A bundle moves the code away from the package's assets/fonts, which no
  // bundler carries: say so rather than report a rasterizer fault.
  if (!cachedBundledFonts) {
    throw new PngRasterizerError(
      `loading bundled fonts: no assets/fonts was found in ${dirname(here)} or the 5 directories above it. PNG reads its fonts from the installed agentic-mermaid package; a bundle that moved the code away from that package cannot render PNG (SVG and terminal output do not need the fonts)`,
      new Error('RESOURCE_MISSING: required bundled font manifest could not be located'),
    )
  }
  return cachedBundledFonts
}

let maskerCode: string | undefined

/**
 * A digest of the shipped code that reads font coverage and writes masked
 * copies: the module files it was loaded from (in the standalone binary, the
 * embedded bundle, hashed whole). Copies made by different code never share
 * an entry. Where a module is not a readable file, the running executable's
 * path and version stand in. Computed once per process, when the first
 * fallback copy is looked up.
 */
function fallbackMaskerCode(): string {
  if (maskerCode === undefined) {
    const hash = createHash('sha256')
    for (const url of new Set([FONT_COVERAGE_CORE_MODULE_URL, FONT_COVERAGE_MODULE_URL, import.meta.url])) {
      try {
        hash.update(readFileSync(fileURLToPath(url)))
      } catch {
        hash.update(`${url}\0${process.execPath}\0${currentVersion(process.execPath)}`)
      }
    }
    maskerCode = hash.digest('hex')
  }
  return maskerCode
}

/** Prepared fallback entries, or null for a caller file that cannot be masked.
 * One dropped here is found again on disk, or the file is read again. */
const fallbackEntries = new WeightedLru<string, CacheEntry | null>(256, 1024 * 1024)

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
 * The copy is a cache entry keyed by the file's absolute path and version,
 * the bundled files, the path and version of each earlier caller file, and
 * the code that reads and masks them, which together determine its bytes.
 * The entry records the files it depends on, so a sweep removes it once any
 * of them is gone or changed. A system file that cannot be masked is linked
 * as it is; a caller file that cannot be masked gets no copy. A file that
 * cannot be read, linked or copied yields undefined: that render goes
 * without it, and later renders try again.
 */
function fallbackEntry({ file, earlier, earlierCallerFiles, source }: FallbackFileRequest, bundled: BundledFonts): CacheEntry | undefined {
  let version: string
  let fileSize: number
  try {
    const stat = statSync(file)
    version = fileVersion(stat)
    fileSize = stat.size
  } catch {
    return undefined
  }
  const key = JSON.stringify(['fallback', source, file, version, bundled.identity, earlierCallerFiles, fallbackMaskerCode()])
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
        if (fileVersion(fstatSync(fd)) !== version) throw new Error('font file changed while it was read')
        bytes = readFileSync(fd)
      } finally {
        closeSync(fd)
      }
      const masked = maskFallbackFont(bytes, earlier)
      if (masked) {
        writeFlushed(target, masked)
      } else if (source === 'caller') {
        unmaskable = true
        throw new Error('caller font file cannot be masked')
      } else {
        try {
          symlinkSync(file, target)
        } catch {
          // Hosts that refuse unprivileged symlinks (Windows) get a private copy.
          writeFlushed(target, bytes)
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
    [[file, version], ...earlierCallerFiles],
  )
  if (entry !== undefined || unmaskable) fallbackEntries.set(key, entry ?? null, key.length * 2 + 1024)
  return entry
}

const PNG_EXECUTABLE_OPTIONS: readonly string[] = ['onWarning']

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
  // The PNG entry reads its output options before the render contract reads
  // the rest, so the caller's are admitted here, once, by the render's rule.
  opts = admitEntryRenderOptions(opts, PNG_EXECUTABLE_OPTIONS)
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

  // A cache entry can be removed (by another process's sweep, or by someone
  // clearing the cache) after it is validated and before the rasterizer has
  // loaded it; a PNG drawn then could lack its glyphs. The render is returned
  // only when, after drawing, every file it named is still in place: entry
  // file paths are never reused and nothing puts a removed entry back, so the
  // files were in place throughout. Otherwise the render is drawn again from
  // fresh lookups. Bundled fonts that cannot be made fail the render at once.
  // Only the kept attempt's warnings are reported.
  for (let attempt = 1; ; attempt++) {
    const bundledFonts = withPngRasterizer('loading bundled fonts', resolveBundledFonts)
    const entries: CacheEntry[] = [bundledFonts.entry]

    // Choose the installed system files, if any, that draw what the bundled and
    // caller faces leave uncovered; the coverage that remains is reported
    // before bytes ship. With system fallback disabled, an installed font that
    // would cover a script is named as a remedy; it never changes the bytes.
    const coverage = assessPngFontCoverage(
      svg,
      outputPolicy.fonts.callerDirectories,
      bundledFonts.buffers,
      outputPolicy.fonts.systemFonts,
      request => {
        const entry = fallbackEntry(request, bundledFonts)
        if (entry) entries.push(entry)
        return entry?.directory
      },
    )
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
    const used = entries.filter(entry => entry === bundledFonts.entry || fontDirs.has(entry.directory))
    if (used.every(entryIntact)) {
      for (const warning of buildPngFontWarnings(coverage.uncovered, coverage)) emit(warning)
      for (const warning of graphical.legibilityWarnings) emit(warning)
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
