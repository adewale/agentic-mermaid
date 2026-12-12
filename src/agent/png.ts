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
import { basename, dirname, join, sep } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  lutimesSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import type { Stats } from 'node:fs'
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
// in a staging directory, each file flushed to disk, and renamed into place
// whole, so a reader never sees a partial entry and concurrent writers of
// one entry leave one copy.
//
// An entry keeps its files in a subdirectory named by a random token chosen
// when the entry is written, so no file path is ever used by two entries:
// an entry written again under the same key has new paths. Nothing changes
// an entry once it is in place. Removal renames the entry aside and deletes
// it at once. A render records the identity of each token directory it uses
// when it validates it; if after rasterizing a file it named is gone, or its
// directory is not the one validated, the entry was removed while the
// rasterizer may have been loading it, and the render is drawn again (see
// renderMermaidPNGWithReceiptForHost).
//
// Each process sweeps the cache when it first uses it and after it writes an
// entry. A sweep deletes entries moved aside, staging directories abandoned
// for ten minutes (by a process killed mid-write), entries no render has used
// for a week and fallback entries any file of whose key is gone or changed.
// It then removes the least recently used entries while the entries exceed
// CACHE_SIZE_LIMIT, sparing entries used in the last minute up to
// CACHE_HARD_LIMIT, and never removing an entry the sweeping process's own
// render in progress has chosen. What a sweep cannot or will not delete
// (entries moved aside whose files the host holds open or protects, staging
// directories still being written, what another user left; see below) is
// not counted: removing entries would not free it.
//
// The shared directory is used only while it is a directory this user owns
// that no one else can open, checked again (owner and mode included) whenever
// an entry is looked up and after every draw. Where that cannot be checked
// (no user id, as on Windows) or does not hold, the process keeps a private
// directory of its own, named for its process id: removed at exit, or by the
// next process to keep one once this process has ended.
//
// The shared directory is this user's alone. The checks below exist so that
// a directory that was open to other users for a while is still read safely
// afterwards; they do not make cleanup of what was planted in that window
// free or complete.
//
// In the shared directory a render reads and draws only from what a
// completed write by this user put under that key. An entry is used only if
// it and its token directory are this user's with no access for others, each
// file it reads is this user's, writable by no one else and has no other
// link, and it holds the completion record its writer puts there last, after
// flushing every file: a staging directory abandoned mid-write and moved into
// an entry's place lacks it. Another user can move whole entries while the
// directory is open, but not into or within one, so a token directory names
// the key it was written for, and an entry moved to another key's name is
// not used. Nothing is written through a name before it is checked, and
// dating an entry does not follow a link put in its place.
//
// Cleanup there lists, opens or reads nothing under a top-level name unless
// that name is this user's directory with no access for others, and reads a
// dependency record only if it is this user's regular single-link file.
// Anything else at the top, a name that is not UTF-8 included, is moved aside
// under a `.discard-` name unread. There a file, link or FIFO is then deleted
// (deleting does not follow links), and so is a directory that is this
// user's alone; any other directory is left, as deleting what another user
// planted in it could take any time. So directories planted while the
// directory was open stay, unread, until someone deletes them, and this
// user's own directories under names no key uses stay until they idle out or
// the size limit removes them.
//
// Owner checks compare with the effective user id, the one new files get;
// where this user's fresh entries do not pass them (a file system that
// forces owners or modes), the process keeps to its private directory. The
// private directory needs none of this: this process made it, under an
// unpredictable name, with no access for others.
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
/** Written last into an entry, once every file of it is flushed. */
const COMPLETION_RECORD = 'complete'
const DISCARD_PREFIX = '.discard-'

interface Directory { readonly path: string; readonly identity: string; readonly shared: boolean }

let sharedCacheRoot: Directory | undefined
let privateCacheRoot: Directory | undefined
/** This user's fresh entries failed the ownership rule in the shared
 * directory: this process keeps to its private one. */
let sharedRefused = false

/** The user id new files get, or undefined where there are no user ids. */
function fileOwner(): number | undefined {
  return typeof process.geteuid === 'function' ? process.geteuid() : undefined
}

/** A directory this user owns, which no one else can open. */
function ownDirectory(stat: Stats): boolean {
  return stat.isDirectory() && stat.uid === fileOwner() && (stat.mode & 0o077) === 0
}

/** A file this user owns, which no one else can write and no other name
 * links to (a link another user made to some file of this user's is not an
 * entry file). A symbolic link, to a system font, is checked by its owner
 * only: a link's own mode means nothing. */
function ownFile(stat: Stats): boolean {
  return stat.uid === fileOwner() && stat.nlink === 1 && (stat.isSymbolicLink() || (stat.isFile() && (stat.mode & 0o022) === 0))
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

/**
 * Remove an entry: move it aside whole, so no reader sees part of it, and
 * delete it. What the host refuses to delete (files held open, on Windows)
 * stays aside for a later sweep to retry. In the shared directory, a
 * directory that is not this user's alone is only moved aside, never
 * deleted: what another user put in it could take any time to delete (see
 * the cache comment).
 */
function discard(root: string, path: string | Buffer, shared: boolean): void {
  const aside = join(root, `${DISCARD_PREFIX}${Date.now()}-${process.pid}-${randomBytes(6).toString('hex')}`)
  try {
    renameSync(path, aside)
  } catch {
    // Another process moved it first, or the host holds it open.
    return
  }
  deleteAside(aside, shared)
}

/** Delete what was moved aside, unless it is a directory not this user's
 * alone: a file, link or FIFO is removed by its name in one step. */
function deleteAside(aside: string, shared: boolean): void {
  try {
    const stat = lstatSync(aside)
    if (shared && stat.isDirectory() && !ownDirectory(stat)) return
    rmSync(aside, { recursive: true, force: true })
  } catch {
    // Held open or protected: a later sweep retries.
  }
}

/** A fallback entry is stale once a file its key names is gone or changed. */
function dependencyChanged(entry: string, shared: boolean): boolean {
  let dependencies: unknown
  try {
    const record = join(entry, DEPENDENCY_RECORD)
    const stat = lstatSync(record)
    if (!stat.isFile() || (shared && !ownFile(stat))) return true
    dependencies = JSON.parse(readFileSync(record, 'utf8'))
  } catch {
    return false
  }
  return !Array.isArray(dependencies)
    || dependencies.some(dependency => !Array.isArray(dependency) || currentVersion(String(dependency[0])) !== dependency[1])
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

/** Entry directories the render in progress in this process has chosen. */
const heldEntries = new Set<string>()

function sweepFontCache(root: string, shared: boolean): void {
  const now = Date.now()
  // Entries only: what is left aside could not be deleted, and staging
  // directories still being written cannot be; removing entries for them
  // would free nothing they hold.
  let total = 0
  const removable: Array<{ path: string; used: number; bytes: number }> = []
  for (const raw of readdirSync(root, { encoding: 'buffer' })) {
    const name = raw.toString('utf8')
    const path = join(root, name)
    try {
      // A name that is not UTF-8 is no entry's, and has no string path.
      if (!Buffer.from(name, 'utf8').equals(raw)) {
        discard(root, Buffer.concat([Buffer.from(root + sep), raw]), shared)
        continue
      }
      if (name.startsWith(DISCARD_PREFIX)) {
        deleteAside(path, shared)
        continue
      }
      const stat = lstatSync(path)
      if (shared && !ownDirectory(stat)) {
        discard(root, path, shared)
        continue
      }
      const used = stat.mtimeMs
      if (name.startsWith(STAGING_PREFIX)) {
        if (now - used > STAGING_ABANDONED_MS) rmSync(path, { recursive: true, force: true })
      } else if (!heldEntries.has(path) && (now - used > ENTRY_IDLE_MS || dependencyChanged(path, shared))) {
        discard(root, path, shared)
      } else {
        const bytes = treeBytes(path)
        total += bytes
        if (!heldEntries.has(path)) removable.push({ path, used, bytes })
      }
    } catch {
      // Removed by another process meanwhile.
    }
  }
  for (const entry of removable.sort((a, b) => a.used - b.used)) {
    if (total <= CACHE_SIZE_LIMIT || (now - entry.used < ENTRY_IN_USE_MS && total <= CACHE_HARD_LIMIT)) break
    discard(root, entry.path, shared)
    total -= entry.bytes
  }
}

/** A directory's identity, owner and permissions included: any change to it
 * means it must be checked again. */
function directoryIdentity(directory: string): string | undefined {
  const stat = lstatSync(directory)
  return stat.isDirectory() ? `${stat.dev}:${stat.ino}:${stat.birthtimeMs}:${stat.uid}:${stat.mode}` : undefined
}

/** `directory` is still `expected`. */
function stillDirectory(expected: Directory | undefined): expected is Directory {
  try {
    return expected !== undefined && directoryIdentity(expected.path) === expected.identity
  } catch {
    return false
  }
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
 * This process's own cache directory, made again if it was removed. It
 * belongs to the process, not to a thread: every thread uses the one named
 * for this process's id. The main thread removes it at exit. One whose
 * process has ended without removing it (killed, or a worker thread's
 * directory, whose exit hook Bun never runs) is removed by the next process
 * that looks for its own; a running process's is never touched.
 */
function privateRoot(): Directory {
  if (stillDirectory(privateCacheRoot)) return privateCacheRoot
  const base = tmpdir()
  let path: string | undefined
  let names: string[] = []
  try { names = readdirSync(base) } catch { /* a temp directory that cannot be listed */ }
  for (const name of names) {
    const pid = Number(PRIVATE_ROOT_NAME.exec(name)?.[1])
    if (!pid) continue
    try {
      const stat = lstatSync(join(base, name))
      // Without user ids (Windows) the temp directory is the user's own.
      if (!stat.isDirectory() || (fileOwner() !== undefined && !ownDirectory(stat))) continue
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
  privateCacheRoot = { path, identity: directoryIdentity(path)!, shared: false }
  return privateCacheRoot
}

/**
 * The cache directory: the shared one while it is provably this user's
 * alone, made again if it was removed; otherwise this process's own.
 */
function fontCacheRoot(): Directory {
  // Without a user id, ownership of a shared directory cannot be checked, and
  // its entry names are predictable: it is never trusted.
  const uid = fileOwner()
  if (uid === undefined || sharedRefused) return privateRoot()
  const path = join(tmpdir(), `agentic-mermaid-font-cache-${uid}`)
  if (sharedCacheRoot?.path === path && stillDirectory(sharedCacheRoot)) return sharedCacheRoot
  try {
    try {
      mkdirSync(path, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    if (!ownDirectory(lstatSync(path))) throw new Error('font cache is not private')
    sweepFontCache(path, true)
    sharedCacheRoot = { path, identity: directoryIdentity(path)!, shared: true }
    return sharedCacheRoot
  } catch {
    sharedCacheRoot = undefined
    return privateRoot()
  }
}

/** Mark an entry used, so no process removes it as idle. */
function refreshEntry(directory: string): void {
  try {
    const now = new Date()
    // Dates the name itself: a link put in an entry's place is not followed.
    lutimesSync(directory, now, now)
  } catch {
    // Gone, or a host that cannot date directories: the caller checks its files.
  }
}

/** A cache entry as a render validated it. */
interface CacheEntry {
  /** The cache directory holding it, as validated when it was looked up. */
  readonly root: Directory
  /** The entry, named for its key: what sweeps date and remove. */
  readonly entry: string
  /** Its token directory, holding the files: unique to this writing. */
  readonly directory: string
  /** The token directory's identity when it was validated. */
  readonly identity: string
  /** The files of the entry the rasterizer loads. */
  readonly files: readonly string[]
}

/** `entry` is still the token directory that was validated, with its files.
 * Its paths are unique to the entry as it was written, so they cannot name
 * the files of a later one; its identity tells a directory planted at the
 * same path apart. */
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
  if (!entryIntact(entry)) return false
  refreshEntry(entry.entry)
  heldEntries.add(entry.entry)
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
  let root: Directory
  try {
    root = fontCacheRoot()
  } catch {
    // Not even a private directory can be made.
    return undefined
  }
  const digest = createHash('sha256').update(JSON.stringify([FONT_CACHE_FORMAT, key])).digest('hex').slice(0, 32)
  // The token directory of a finished entry written for this key, or
  // undefined. In the shared directory nothing is read that the ownership
  // rule has not passed (see the cache comment).
  const trusted = (entry: string): string | undefined => {
    const owned = (path: string, directory: boolean) => {
      if (!root.shared) return directory || lstatSync(path).isFile()
      const stat = lstatSync(path)
      return directory ? ownDirectory(stat) : ownFile(stat) && !stat.isSymbolicLink()
    }
    if (!owned(entry, true) || !owned(join(entry, COMPLETION_RECORD), false)) return undefined
    const tokens = readdirSync(entry).filter(name => name !== DEPENDENCY_RECORD && name !== COMPLETION_RECORD)
    if (tokens.length !== 1 || !tokens[0]!.startsWith(`${digest}.`)) return undefined
    const directory = join(entry, tokens[0]!)
    if (root.shared && !(owned(directory, true) && names.every(name => ownFile(lstatSync(join(directory, name)))))) return undefined
    return directory
  }
  const usable = (entry: string): CacheEntry | undefined => {
    try {
      const directory = trusted(entry)
      if (directory === undefined) return undefined
      // The identity is read first: whatever `valid` then reads, a render
      // that finds this identity again afterwards used this directory.
      const identity = directoryIdentity(directory)
      if (identity === undefined || !valid(directory)) return undefined
      refreshEntry(entry)
      heldEntries.add(entry)
      return Object.freeze({ root, entry, directory, identity, files: Object.freeze(names.map(name => join(directory, name))) })
    } catch {
      return undefined
    }
  }
  const directory = join(root.path, digest)
  const found = usable(directory)
  if (found) return found
  if (existsSync(directory)) discard(root.path, directory, root.shared)
  let staging: string | undefined
  try {
    staging = mkdtempSync(join(root.path, `${STAGING_PREFIX}${process.pid}-`))
    const files = join(staging, `${digest}.${randomBytes(16).toString('hex')}`)
    mkdirSync(files, { mode: 0o700 })
    fill(files)
    if (dependencies) writeFlushed(join(staging, DEPENDENCY_RECORD), JSON.stringify(dependencies))
    writeFlushed(join(staging, COMPLETION_RECORD), '')
    let placed = directory
    try {
      renameSync(staging, directory)
    } catch {
      // A concurrent writer placed the entry first, or a rejected entry the
      // host holds open (Windows) could not be moved aside: then this copy
      // goes in place under a name of its own.
      const theirs = usable(directory)
      if (theirs) return theirs
      placed = join(root.path, `${digest}-${randomBytes(6).toString('hex')}`)
      renameSync(staging, placed)
    }
    staging = undefined
    let ours: string | undefined
    try { ours = trusted(placed) } catch { /* removed meanwhile */ }
    if (ours === undefined && root.shared && existsSync(placed)) {
      // What this process just wrote fails the ownership rule here (a file
      // system that forces owners or modes): it must not be unable to use
      // its own write, so it keeps to its private directory from now on.
      sharedRefused = true
      discard(root.path, placed, false)
      return fontCacheEntry(key, names, fill, valid, dependencies)
    }
    heldEntries.add(placed)
    sweepFontCache(root.path, root.shared)
    return usable(placed)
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
  if (!cachedBundledFonts) throw new Error('RESOURCE_MISSING: required bundled font manifest could not be located')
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

/** Prepared fallback entries, or null for a caller file that cannot be masked. */
const fallbackEntries = new Map<string, CacheEntry | null>()

/** Drop every entry held in memory: the next lookups start from the cache
 * directory, checked again. */
function forgetCachedEntries(): void {
  cachedBundledFonts = undefined
  fallbackEntries.clear()
}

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

  // A cache entry can be swept after it is validated and before the
  // rasterizer has loaded it; a PNG drawn then could lack its glyphs. The
  // render is returned only when, after drawing, each cache directory it
  // drew from is still the one validated (owner and mode included), and
  // every entry it named is still the token directory it validated, with its
  // files. Only this user's processes can write such a directory, and they
  // never put an entry back once it is moved, so the files were in place
  // throughout. Otherwise the entries held in memory are dropped and the
  // render is drawn again from fresh lookups. Bundled fonts that cannot be
  // made fail the render at once. Only the kept attempt's warnings are
  // reported. While it runs, this process's own sweeps never remove the
  // entries it has chosen.
  try {
    for (let attempt = 1; ; attempt++) {
      heldEntries.clear()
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
      const trusted = [...new Set(used.map(entry => entry.root))].every(stillDirectory)
      if (!trusted) forgetCachedEntries()
      if (trusted && used.every(entryIntact)) {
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
  } finally {
    heldEntries.clear()
  }
}
