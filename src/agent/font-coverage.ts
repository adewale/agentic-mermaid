// Node-only font discovery for caller-supplied and installed system font
// directories. Bundled resources enter through verified byte snapshots
// instead; this module must never scan the package font directory as an
// implicit source of truth.

import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { decodeXML } from 'entities'
import {
  findUncoveredScriptsFromFaceTiers,
  parseCompactCoverageFaces,
  parseCoverageFaces,
  scalarsUnmappedBy,
  selectFallbackCandidates,
  type CoverageFace,
  type CoverageFaceTiers,
  type FallbackCandidate,
  type UncoveredScript,
} from './font-coverage-core.ts'
import { WeightedLru } from '../experimental/weighted-lru.ts'
import type { PngSystemFontPolicy } from '../png-contract.ts'

/** The file this module's code was loaded from. */
export const FONT_COVERAGE_MODULE_URL = import.meta.url

// fontdb 0.14.1 (inside resvg-js 2.6.2) loads exactly these extensions.
const FONT_EXTENSIONS = new Set(['ttf', 'ttc', 'TTF', 'TTC', 'otf', 'otc', 'OTF', 'OTC'])

/** Mirror fontdb's recursive directory scan; symlinks are followed. */
function fontFilesUnder(directory: string, files: string[] = [], visited = new Set<string>()): string[] {
  let real: string
  let entries: string[]
  try {
    real = realpathSync(directory)
    if (visited.has(real)) return files
    visited.add(real)
    entries = readdirSync(directory).sort()
  } catch {
    return files
  }
  for (const entry of entries) {
    const path = join(directory, entry)
    try {
      const stat = statSync(path)
      if (stat.isFile()) {
        const dot = entry.lastIndexOf('.')
        if (dot > 0 && FONT_EXTENSIONS.has(entry.slice(dot + 1))) files.push(path)
      } else if (stat.isDirectory()) {
        fontFilesUnder(path, files, visited)
      }
    } catch {
      // A missing or unreadable file contributes no coverage.
    }
  }
  return files
}

const TTCF = 0x74746366
// Coverage reads only the font directory and these tables; glyph outlines
// themselves are never needed.
const COVERAGE_TABLES = new Set([0x636d6170, 0x68656164, 0x6d617870, 0x6c6f6361]) // cmap head maxp loca
const MAX_SFNT_ENTRIES = 4096

/**
 * Read the regions coverage parsing touches into an otherwise untouched,
 * file-sized buffer. Large system fonts (CJK, color emoji) cost kilobytes of
 * I/O instead of their full size; the unread zero pages stay non-resident.
 */
function readCoverageRegions(path: string): Uint8Array {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const bytes = new Uint8Array(size)
    const view = new DataView(bytes.buffer)
    const fill = (offset: number, length: number): boolean => {
      const end = Math.min(size, offset + length)
      for (let at = offset; at < end;) {
        const read = readSync(fd, bytes, at, end - at, at)
        if (read <= 0) return false
        at += read
      }
      return offset + length <= size
    }
    if (!fill(0, 12)) return bytes
    const faces = view.getUint32(0) === TTCF ? Math.min(view.getUint32(8), MAX_SFNT_ENTRIES) : 0
    if (faces > 0 && !fill(12, faces * 4)) return bytes
    const bases = faces > 0 ? Array.from({ length: faces }, (_, index) => view.getUint32(12 + index * 4)) : [0]
    for (const base of bases) {
      if (!fill(base, 12)) continue
      const tables = Math.min(view.getUint16(base + 4), MAX_SFNT_ENTRIES)
      if (!fill(base + 12, tables * 16)) continue
      for (let index = 0; index < tables; index++) {
        const record = base + 12 + index * 16
        if (COVERAGE_TABLES.has(view.getUint32(record))) fill(view.getUint32(record + 8), view.getUint32(record + 12))
      }
    }
    return bytes
  } finally {
    closeSync(fd)
  }
}

interface CachedFontFile {
  /** The file's absolute path. */
  readonly path: string
  /** Device, inode, size and mtime, or `missing`. */
  readonly version: string
  readonly faces: readonly CoverageFace[]
}

// Coverage is cached as compact scalar ranges keyed by file identity, so
// repeated renders neither re-read font files nor retain their bytes. A render
// that needs a system font reads every installed one, so the bound holds a
// large installation whole; a process given ever new files drops the oldest.
const fontFileCoverage = new WeightedLru<string, CachedFontFile>(4096, 16 * 1024 * 1024)

/** A font file's absolute path and version, and its faces' coverage at that version. */
function fontFile(relativeOrAbsolute: string): CachedFontFile {
  const path = resolve(relativeOrAbsolute)
  try {
    const stat = statSync(path)
    const version = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`
    const cached = fontFileCoverage.get(path)
    if (cached?.version === version) return cached
    const faces = parseCompactCoverageFaces(readCoverageRegions(path))
    const file = { path, version, faces }
    fontFileCoverage.set(path, file, faces.reduce((bytes, face) => bytes + face.retainedBytes, 1024 + path.length * 2))
    return file
  } catch {
    return { path, version: 'missing', faces: [] }
  }
}

function facesForFile(path: string): readonly CoverageFace[] {
  return fontFile(path).faces
}

/** One fallback tier per directory, in the order the rasterizer loads them. */
function tiersUnder(directories: readonly string[]): CoverageFaceTiers {
  return directories.map(directory => fontFilesUnder(directory).flatMap(facesForFile))
}

/** The font files of each directory, as `fontFile` reads them, in load order. */
function filesUnder(directories: readonly string[]): readonly (readonly CachedFontFile[])[] {
  return directories.map(directory => fontFilesUnder(directory).map(fontFile))
}

const verifiedBufferFaces = new WeakMap<Uint8Array, readonly CoverageFace[]>()

function facesForVerifiedBuffer(bytes: Uint8Array): readonly CoverageFace[] {
  let faces = verifiedBufferFaces.get(bytes)
  if (!faces) {
    faces = Object.freeze(parseCoverageFaces(bytes))
    verifiedBufferFaces.set(bytes, faces)
  }
  return faces
}

type Env = Readonly<Record<string, string | undefined>>

function expandHome(path: string, home: string | undefined): string | undefined {
  if (path !== '~' && !path.startsWith('~/')) return path
  return home === undefined ? undefined : join(home, path.slice(1))
}

interface FontconfigState { dirs: string[]; readonly visiting: Set<string> }

function xmlAttribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes)
  return match ? decodeXML(match[1] ?? match[2] ?? '') : undefined
}

/**
 * Collect <dir> entries the way fontconfig-parser 0.5 does for fontdb:
 * a default-prefixed relative path stays relative to the working directory
 * (including `<include>conf.d</include>`), `xdg` prefixes XDG_DATA_HOME or
 * XDG_CONFIG_HOME, `relative` resolves against the config file, and a
 * leading `~` expands to HOME (or `/`).
 */
function mergeFontconfig(file: string, state: FontconfigState, env: Env): boolean {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return false
  }
  if (!/<fontconfig\b/.test(text)) return false
  const canonical = (() => { try { return realpathSync(file) } catch { return file } })()
  if (state.visiting.has(canonical)) return true
  state.visiting.add(canonical)
  const home = env.HOME
  // Rust's Path::join replaces the base when the joined path is absolute.
  const under = (base: string, raw: string) => isAbsolute(raw) ? raw : join(base, raw)
  const resolvePath = (raw: string, prefix: string | undefined, xdgVariable: string, xdgFallback: string): string => {
    const path = prefix === 'xdg'
      ? under(env[xdgVariable] ?? xdgFallback, raw)
      : prefix === 'relative'
        ? under(dirname(file), raw)
        : prefix === 'cwd' ? under('.', raw) : raw
    return expandHome(path, home ?? '/') ?? path
  }
  const body = text.replace(/<!--[\s\S]*?-->/g, '')
  for (const match of body.matchAll(/<(dir|include)\b([^>]*)>([^<]*)<\/\1\s*>|<reset-dirs\s*\/>/g)) {
    if (match[0].startsWith('<reset-dirs')) {
      state.dirs = []
      continue
    }
    const raw = decodeXML(match[3]!)
    const prefix = xmlAttribute(match[2]!, 'prefix')
    if (match[1] === 'dir') {
      state.dirs.push(resolvePath(raw, prefix, 'XDG_DATA_HOME', '~/.local/share'))
      continue
    }
    const expanded = expandHome(raw, home ?? '/') ?? raw
    const target = isAbsolute(expanded) ? expanded : resolvePath(raw, prefix, 'XDG_CONFIG_HOME', '~/.config')
    try {
      const stat = statSync(target)
      if (stat.isFile()) mergeFontconfig(target, state, env)
      else if (stat.isDirectory()) {
        for (const entry of readdirSync(target).sort()) mergeFontconfig(join(target, entry), state, env)
      }
    } catch {
      // fontconfig-parser skips a missing include.
    }
  }
  state.visiting.delete(canonical)
  return true
}

/**
 * The installed system font directories, as resvg-js 2.6.2's own fontdb
 * system scan would find them, or undefined where that set cannot be
 * reproduced. Mirrors fontdb 0.14.1's `load_system_fonts` with its fontconfig
 * feature. System fallback faces are chosen from these directories.
 */
export function systemFontDirectories(platform: NodeJS.Platform = process.platform, env: Env = process.env): readonly string[] | undefined {
  if (platform === 'win32') {
    const dirs = ['C:\\Windows\\Fonts\\']
    if (env.USERPROFILE !== undefined) {
      dirs.push(join(env.USERPROFILE, 'AppData\\Local\\Microsoft\\Windows\\Fonts'))
      dirs.push(join(env.USERPROFILE, 'AppData\\Roaming\\Microsoft\\Windows\\Fonts'))
    }
    return dirs
  }
  if (platform === 'darwin') {
    const dirs = ['/Library/Fonts', '/System/Library/Fonts']
    try {
      for (const entry of readdirSync('/System/Library/AssetsV2').sort()) {
        if (entry.startsWith('com_apple_MobileAsset_Font')) dirs.push(join('/System/Library/AssetsV2', entry))
      }
    } catch {
      // Older macOS releases keep no downloadable font assets here.
    }
    dirs.push('/Network/Library/Fonts')
    if (env.HOME !== undefined) dirs.push(join(env.HOME, 'Library/Fonts'))
    return dirs
  }
  if (platform === 'android') return []
  if (!['linux', 'freebsd', 'openbsd', 'netbsd', 'sunos', 'aix'].includes(platform)) return undefined
  const state: FontconfigState = { dirs: [], visiting: new Set() }
  if (env.FONTCONFIG_FILE !== undefined) {
    mergeFontconfig(env.FONTCONFIG_FILE, state, env)
  } else {
    const configHome = env.XDG_CONFIG_HOME ?? (env.HOME === undefined ? undefined : join(env.HOME, '.config'))
    const readGlobal = configHome === undefined || !mergeFontconfig(join(configHome, 'fontconfig/fonts.conf'), state, env)
    if (readGlobal) mergeFontconfig('/etc/fonts/local.conf', state, env)
    mergeFontconfig('/etc/fonts/fonts.conf', state, env)
  }
  return state.dirs.map(dir => resolve(dir))
}

export type SystemFontCoverage =
  /** System fonts could draw text and the installed set was part of the check. */
  | 'loaded'
  /** Every installed font was loaded, but the set cannot be reproduced here. */
  | 'unknown'
  /** Fallback was allowed, but this platform's set cannot be enumerated, so none was used. */
  | 'unavailable'
  /** System fonts were disabled (`loadSystemFonts: false`). */
  | 'not-loaded'

export interface PngFontCoverage {
  readonly uncovered: readonly UncoveredScript[]
  readonly systemFonts: SystemFontCoverage
  /** Uncovered scripts an installed system font would cover if fallback were allowed. */
  readonly coveredBySystemFonts: ReadonlySet<string>
  /** Prepared fallback copies of caller font files, in load order: loaded
   * after the bundled files and before the caller directories themselves. */
  readonly callerFallbackDirectories: readonly string[]
  /** Installed system font files to load after the bundled and caller fonts, in order. */
  readonly systemFontFiles: readonly string[]
  /** The prepared directory of each of `systemFontFiles`, in the same order. */
  readonly systemFontDirectories: readonly string[]
  /** Uncovered scripts an installed system font covers but could not be prepared to draw. */
  readonly unpreparedBySystemFonts: ReadonlySet<string>
}

/** A font file to load as a fallback copy (see assessPngFontCoverage). */
export interface FallbackFileRequest {
  /** The file's absolute path. */
  readonly file: string
  /** The faces loaded before the copy: the bundled faces, then earlier caller directories. */
  readonly earlier: CoverageFaceTiers
  /** The absolute path and version of every caller font file whose faces
   * are in `earlier`, in load order. With the bundled files, `file`'s own
   * version and the code that reads and masks them, they determine the copy. */
  readonly earlierCallerFiles: readonly (readonly [string, string])[]
  /** A caller file that cannot be masked gets no copy; a system file that
   * cannot be masked is loaded as it is. */
  readonly source: 'caller' | 'system'
}

/** Every installed system font file, once, in the order fontdb scans them. */
function systemFontCandidates(directories: readonly string[]): FallbackCandidate<string>[] {
  const seen = new Set<string>()
  const candidates: FallbackCandidate<string>[] = []
  for (const directory of directories) {
    for (const file of fontFilesUnder(directory)) {
      let real: string
      try {
        real = realpathSync(file)
      } catch {
        continue
      }
      if (seen.has(real)) continue
      seen.add(real)
      const faces = facesForFile(real)
      if (faces.length > 0) candidates.push({ key: real, faces })
    }
  }
  return candidates
}

/**
 * A fallback face draws only scalars that no earlier face maps. Faces load in
 * priority order: the bundled files, then the caller directories in order,
 * then installed system files. resvg 2.6.2 looks a missing glyph up in the
 * first loaded face that maps it and, when that face maps every glyph of the
 * text chunk, redraws the whole chunk in it, so an unmasked later face that
 * also maps Latin would redraw Latin an earlier face covers.
 *
 * `prepareFallbackFile` loads a copy of a file that maps only the scalars the
 * tiers in `earlier` leave unmapped and answers no family query
 * (`maskFallbackFont`); it returns the directory holding the copy, or
 * undefined when it cannot.
 *
 * Caller files: each file of caller directory k that maps a text scalar no
 * bundled face and no face of directories 0..k-1 maps gets a copy, and the
 * copies load before every caller directory. Fallback lookup reaches the copy
 * first, so it can only fill glyphs earlier faces lack; the original file,
 * loaded after, still answers a diagram that names its family. A caller file
 * that cannot be masked gets no copy: it loads only from its own directory,
 * after the earlier ones, as a fallback face as it is.
 *
 * System files: under `fallback`, choose the installed files that draw what
 * the bundled and caller faces leave uncovered; only their copies load, after
 * every bundled and caller face, and a render whose text those faces cover
 * loads none. Under `all` the same copies load, and the rasterizer then loads
 * every installed font itself, after them, so diagrams can name installed
 * families while fallback still reaches the copies first. Under `none`
 * nothing is loaded, but the result still names the scripts an installed font
 * would cover, so the warning can say so. A system file that cannot be
 * prepared is dropped and the choice is made again from the remaining files;
 * what none can draw stays uncovered and is named in `unpreparedBySystemFonts`.
 */
export function assessPngFontCoverage(
  svg: string,
  callerFontDirectories: readonly string[],
  verifiedFontBuffers: readonly Uint8Array[],
  policy: PngSystemFontPolicy,
  prepareFallbackFile: (request: FallbackFileRequest) => string | undefined,
): PngFontCoverage {
  // Bundled files load first in a fixed order, then caller directories.
  const bundled: CoverageFaceTiers = verifiedFontBuffers.flatMap(facesForVerifiedBuffer).map(face => [face])
  const callerFiles = filesUnder(callerFontDirectories)
  const callerTiers: CoverageFaceTiers = callerFiles.map(files => files.flatMap(file => file.faces))
  const callerVersions = (directories: number) => callerFiles.slice(0, directories).flatMap(files => files.map(file => [file.path, file.version] as const))
  const loaded: CoverageFaceTiers = [...bundled, ...callerTiers]
  const callerFallbackDirectories: string[] = []
  callerFiles.forEach((files, index) => {
    const earlier = [...bundled, ...callerTiers.slice(0, index)]
    const unmapped = scalarsUnmappedBy(svg, earlier)
    if (unmapped.size === 0) return
    for (const { path: file, faces } of files) {
      if (!faces.some(face => [...unmapped].some(codepoint => face.maps(codepoint)))) continue
      const prepared = prepareFallbackFile({ file, earlier, earlierCallerFiles: callerVersions(index), source: 'caller' })
      if (prepared !== undefined) callerFallbackDirectories.push(prepared)
    }
  })
  const uncovered = findUncoveredScriptsFromFaceTiers(svg, loaded)
  const none: ReadonlySet<string> = new Set()
  const systemFonts: SystemFontCoverage = policy === 'none' ? 'not-loaded' : 'loaded'
  const result = (fields: Omit<PngFontCoverage, 'callerFallbackDirectories' | 'systemFonts'> & { systemFonts?: SystemFontCoverage }): PngFontCoverage =>
    ({ systemFonts, callerFallbackDirectories: Object.freeze(callerFallbackDirectories), ...fields })
  if (uncovered.length === 0) return result({ uncovered, coveredBySystemFonts: none, systemFontFiles: [], systemFontDirectories: [], unpreparedBySystemFonts: none })
  const systemDirectories = systemFontDirectories()
  if (systemDirectories === undefined) {
    const unreproduced = policy === 'all' ? 'unknown' : policy === 'fallback' ? 'unavailable' : 'not-loaded'
    return result({ uncovered, systemFonts: unreproduced, coveredBySystemFonts: none, systemFontFiles: [], systemFontDirectories: [], unpreparedBySystemFonts: none })
  }
  const candidates = systemFontCandidates(systemDirectories)
  const byFile = new Map(candidates.map(candidate => [candidate.key, candidate.faces]))
  const tiersWith = (files: readonly string[]): CoverageFaceTiers => [...loaded, ...files.flatMap(file => byFile.get(file)!.map(face => [face]))]
  const scriptsCoveredBy = (files: readonly string[], before: readonly UncoveredScript[]): ReadonlySet<string> => {
    const stillUncovered = new Set(findUncoveredScriptsFromFaceTiers(svg, tiersWith(files)).map(entry => entry.script))
    return new Set(before.map(entry => entry.script).filter(name => !stillUncovered.has(name)))
  }
  if (policy === 'none') {
    const chosen = selectFallbackCandidates(svg, loaded, candidates)
    return result({ uncovered, coveredBySystemFonts: scriptsCoveredBy(chosen, uncovered), systemFontFiles: [], systemFontDirectories: [], unpreparedBySystemFonts: none })
  }
  // Each refusal removes one candidate, so this ends within candidates.length rounds.
  const refused: string[] = []
  const prepared = new Map<string, string>()
  const prepare = (file: string) => {
    const directory = prepared.get(file) ?? prepareFallbackFile({ file, earlier: loaded, earlierCallerFiles: callerVersions(callerFiles.length), source: 'system' })
    if (directory !== undefined) prepared.set(file, directory)
    return directory !== undefined
  }
  let chosen = selectFallbackCandidates(svg, loaded, candidates)
  for (let failed = chosen.filter(file => !prepare(file)); failed.length > 0; failed = chosen.filter(file => !prepare(file))) {
    refused.push(...failed)
    chosen = selectFallbackCandidates(svg, loaded, candidates.filter(candidate => !refused.includes(candidate.key)))
  }
  const withSystem = findUncoveredScriptsFromFaceTiers(svg, policy === 'all' ? [...tiersWith(chosen), ...tiersUnder(systemDirectories)] : tiersWith(chosen))
  return result({
    uncovered: withSystem,
    coveredBySystemFonts: none,
    systemFontFiles: Object.freeze(chosen),
    systemFontDirectories: Object.freeze(chosen.map(file => prepared.get(file)!)),
    unpreparedBySystemFonts: refused.length === 0 || policy === 'all' ? none : scriptsCoveredBy([...chosen, ...refused], withSystem),
  })
}
