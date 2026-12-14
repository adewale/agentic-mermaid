// PNG font fidelity — the raster font must BE the metrics font.
//
// Text metrics (src/text-metrics.ts) model Inter, and the SVG output requests
// Inter; if the rasterizer draws with a wider face (DejaVu Sans is ~14% wider)
// long labels escape the boxes that were sized for them. The discriminating
// test renders a journey with a long task label and pixel-scans the decoded
// PNG: no glyph ink may appear beyond the task box's right border. Nothing
// legitimate renders right of a single-section, single-task journey box, so
// any ink there is label overflow.

import { afterAll, describe, test, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  appendFileSync, chmodSync, chownSync, closeSync, constants as fsConstants, copyFileSync, cpSync, existsSync, ftruncateSync, lstatSync, mkdirSync,
  linkSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync, writeSync,
} from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { renderMermaidPNG, type PngFontWarning } from '../agent/png.ts'
import { renderMermaidSVG } from '../index.ts'
import { runCli } from '../cli/index.ts'
import { PNG_NAPI_RUNTIME, PNG_WASM_RUNTIME, pngNapiRuntimeProvenance } from '../png-contract.ts'
import { decodePng, inkColumns } from './helpers/png-pixels.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

const temp = useTempDirs()

/**
 * Environment giving a process `home` as its home, its OS cache directory and,
 * under `tmp`, its OS temp directory: its shared font cache is
 * `fontCacheRoot(home)` and its private ones are made in `tempOf(home)`.
 */
function homeEnv(home: string): Record<string, string> {
  mkdirSync(tempOf(home), { recursive: true })
  return { HOME: home, XDG_CACHE_HOME: home, LOCALAPPDATA: home, TMPDIR: tempOf(home), TEMP: tempOf(home), TMP: tempOf(home) }
}
function tempOf(home: string): string {
  return join(home, 'tmp')
}
function fontCacheRoot(home: string): string {
  return join(home, ...(process.platform === 'darwin' ? ['Library', 'Caches'] : []), 'agentic-mermaid', 'fonts')
}

// In-process renders keep their font cache under a private home, so entries
// left in the real one cannot reach these tests.
const realEnv = Object.fromEntries(['HOME', 'XDG_CACHE_HOME', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP'].map(name => [name, process.env[name]]))
Object.assign(process.env, homeEnv(temp.dir('am-png-fonts-home-')))
afterAll(() => {
  for (const [name, value] of Object.entries(realEnv)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const JOURNEY_LONG_LABEL = `journey
  title Onboarding
  section Signup
    Complete the extremely long registration questionnaire form: 3: User
`

describe('PNG font provenance', () => {
  test('distinguishes verified, caller-directory, system, and buffer inputs', () => {
    expect(PNG_NAPI_RUNTIME.fontSources).toEqual(['verified-files'])
    expect(PNG_WASM_RUNTIME.fontSources).toEqual(['verified-buffers'])
    expect(PNG_NAPI_RUNTIME.reproducibility).toBe('content-addressed')
    expect(PNG_WASM_RUNTIME.reproducibility).toBe('content-addressed')
    expect(pngNapiRuntimeProvenance({ callerDirectories: ['/host/fonts'] }).fontSources)
      .toEqual(['verified-files', 'caller-directories'])
    expect(pngNapiRuntimeProvenance({ callerDirectories: ['/host/fonts'] }).reproducibility)
      .toBe('host-dependent')
    expect(pngNapiRuntimeProvenance({ loadSystemFonts: true }).fontSources)
      .toEqual(['verified-files', 'system-fonts'])
    expect(pngNapiRuntimeProvenance({ callerDirectories: ['/host/fonts'], loadSystemFonts: true }).fontSources)
      .toEqual(['verified-files', 'caller-directories', 'system-fonts'])
  })
})

/** The journey task box rect carries explicit geometry in the SVG output. */
function taskBox(svg: string): { x: number; y: number; w: number; h: number } {
  const m = svg.match(/<rect class="journey-task-box" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/)
  if (!m) throw new Error('journey-task-box rect not found in SVG output')
  return { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }
}

describe('PNG raster font matches the metrics font', () => {
  test('long journey task label rasterizes inside its measured task box', () => {
    // Same geometry as the PNG path (embedFontImport only toggles CSS).
    const svg = renderMermaidSVG(JOURNEY_LONG_LABEL, { embedFontImport: false })
    const box = taskBox(svg)

    const scale = 2
    const img = decodePng(renderMermaidPNG(JOURNEY_LONG_LABEL, { scale }))

    // Scan strictly right of the box (3 CSS px of slack for the border stroke
    // and its antialiasing), within the box's rows. The actor legend sits LEFT
    // of the box, so only the right side is unambiguous.
    const pad = 3 * scale
    const overflow = inkColumns(
      img,
      (box.x + box.w) * scale + pad,
      img.width,
      box.y * scale + pad,
      (box.y + box.h) * scale - pad,
    )
    expect({ overflowColumns: overflow.length, firstColumns: overflow.slice(0, 5) })
      .toEqual({ overflowColumns: 0, firstColumns: [] })
  })

  // The PNG draws each emoji sequence as one Noto Emoji glyph, so its task box
  // must keep the padding a label with a single emoji in each place gets: a
  // keycap measured as its digit overflowed the box, and a family or flag
  // measured per component left a wide empty margin.
  test.each([
    ['Rate 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ #️⃣ please', 'Rate 🎉 🎉 🎉 🎉 🎉 🎉 🎉 🎉 🎉 🎉 please'],
    ['Families 👨‍👩‍👧‍👦 and flags 🇳🇬 🇯🇵 👍🏽 done', 'Families 🎉 and flags 🎉 🎉 🎉 done'],
  ])('emoji sequences in "%s" rasterize inside their task box with its padding', (label, single) => {
    const scale = 4
    const margins = (text: string) => {
      const source = JOURNEY_LONG_LABEL.replace(/^ {4}.*$/m, `    ${text}: 3: User`)
      const box = taskBox(renderMermaidSVG(source, { embedFontImport: false }))
      const img = decodePng(renderMermaidPNG(source, { scale, loadSystemFonts: false }))
      const rows = [(box.y + 3) * scale, (box.y + box.h - 3) * scale] as const
      const ink = inkColumns(img, (box.x + 3) * scale, img.width, ...rows)
      return { width: box.w, left: ink[0]! / scale - box.x, right: box.x + box.w - (ink.at(-1)! + 1) / scale }
    }
    const drawn = margins(label), expected = margins(single)
    expect(drawn.right).toBeGreaterThan(0)
    expect(drawn.width).toBe(expected.width)
    expect(Math.abs(drawn.left - expected.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(drawn.right - expected.right)).toBeLessThanOrEqual(1)
  })
})

// ---------------------------------------------------------------------------
// Glyph-coverage warnings — CJK/emoji must be loud, never silent tofu.
// ---------------------------------------------------------------------------

const CJK_SRC = 'flowchart LR\n  A[日本語のラベル] --> B[漢字]'
const EMOJI_SRC = 'flowchart LR\n  A[🚀 Launch] --> B[Done]'

// CI installs WenQuanYi; local hosts may select another CJK-capable font directory.
const CJK_FONT_DIR = process.env.AM_CJK_FONT_DIR ?? '/usr/share/fonts/truetype/wqy'
const HAS_CJK_FONT = existsSync(CJK_FONT_DIR)
if (process.env.CI === 'true' && !HAS_CJK_FONT) throw new Error('CI requires a CJK font: install fonts-wqy-zenhei or set AM_CJK_FONT_DIR')

/** Bundled faces only, so the outcome cannot depend on this host's fonts. */
const HERMETIC = { loadSystemFonts: false } as const

function collectWarnings(source: string, opts: Parameters<typeof renderMermaidPNG>[1] = {}): { png: Uint8Array; warnings: PngFontWarning[] } {
  const warnings: PngFontWarning[] = []
  const png = renderMermaidPNG(source, { ...opts, onWarning: w => { if (w.code === 'PNG_FONT_COVERAGE') warnings.push(w) } })
  return { png, warnings }
}

/** Inked column runs [start, width] across the middle band of a one-node
 * flowchart drawn at 4x, left to right: the label's glyphs. */
function labelInkRuns(label: string): [number, number][] {
  const image = decodePng(renderMermaidPNG(`flowchart LR\n  A["${label}"]`, { ...HERMETIC, scale: 4, onWarning: () => {} }))
  const runs: [number, number][] = []
  let start = -1
  for (let x = 0; x <= image.width; x++) {
    let ink = false
    for (let y = Math.floor(image.height * 0.4); x < image.width && y < Math.floor(image.height * 0.6); y++) {
      if (image.rgba[(y * image.width + x) * 4]! < 128) ink = true
    }
    if (ink && start < 0) start = x
    if (!ink && start >= 0) { runs.push([start, x - start]); start = -1 }
  }
  return runs
}

/** Runs measured from the first run's start. */
function relativeRuns(runs: readonly [number, number][]): [number, number][] {
  return runs.map(([start, width]) => [start - runs[0]![0], width])
}

describe('PNG glyph-coverage warnings', () => {
  test('CJK text without a covering font warns, naming the script and the escape hatch', () => {
    const { png, warnings } = collectWarnings(CJK_SRC, HERMETIC)
    expect(png.length).toBeGreaterThan(100)
    const cjk = warnings.find(w => w.script === 'CJK')
    expect(cjk?.code).toBe('PNG_FONT_COVERAGE')
    expect(cjk?.chars).toContain('日')
    expect(cjk?.message).toContain('CJK')
    expect(cjk?.message).toContain('--font-dirs')
    expect(cjk?.message).toContain('fontDirs')
  })

  test('bundled Noto Emoji draws emoji without host fonts', () => {
    // Undrawn emoji all rasterize as the same notdef box; drawn ones differ.
    const rocket = collectWarnings(EMOJI_SRC, { loadSystemFonts: false })
    const party = collectWarnings(EMOJI_SRC.replace('🚀', '🎉'), { loadSystemFonts: false })
    expect([...rocket.warnings, ...party.warnings]).toEqual([])
    expect(Buffer.from(rocket.png).equals(Buffer.from(party.png))).toBe(false)
  })

  test.each(['12 🎉', '12 1️⃣'])('digits beside an emoji stay in the text face: %s', label => {
    // resvg reshapes a whole run with the first fallback face that covers all
    // of it, so a Noto Emoji mapping digits would draw "12 🎉" in its own wide
    // digits (11 px wide, a 62 px gap). No bundled face draws U+1F000, so
    // "12 🀀" keeps text-face digits (15 px, a 23 px gap). A keycap measures
    // narrower, so its label sits at another subpixel offset: each edge may
    // move by one pixel.
    const digitRuns = (text: string) => {
      const [one, two] = labelInkRuns(text)
      return [one![1], two![0] - one![0], two![1]]
    }
    const reference = digitRuns('12 \u{1F000}')
    const drawn = digitRuns(label)
    expect(Math.max(...drawn.map((edge, index) => Math.abs(edge - reference[index]!))), `${drawn} vs ${reference}`).toBeLessThanOrEqual(1)
  })

  // resvg merges a fallback face's shaping into a run only glyph for glyph, so
  // a sequence Noto Emoji ligates drew as empty boxes beside text, and keycaps
  // never drew once their digit left the face's cmap. Each sequence must draw
  // the face's own glyph: the family as it draws alone, a keycap as the glyph
  // the face maps at its private-use codepoint.
  test.each([
    ['Family', '👨‍👩‍👧‍👦', 'trip', '👨‍👩‍👧‍👦'],
    ['Step', '1️⃣', 'then', '\u{FE82E}'],
    ['then', '#️⃣', 'done', '\u{FE82C}'],
  ])('%s %s %s draws the sequence as one emoji', (before, sequence, after, reference) => {
    const { warnings } = collectWarnings(`flowchart LR\n  A["${before} ${sequence} ${after}"]`, HERMETIC)
    expect(warnings).toEqual([])
    const runs = labelInkRuns(`${before} ${sequence} ${after}`)
    const prefix = labelInkRuns(before).length
    const expected = relativeRuns(labelInkRuns(reference))
    const drawn = relativeRuns(runs.slice(prefix, prefix + expected.length))
    expect(runs.length).toBe(prefix + expected.length + labelInkRuns(after).length)
    // The label places the glyph at another subpixel offset, so each run edge
    // may move by one pixel.
    const deviation = Math.max(...drawn.flatMap((run, index) => run.map((edge, at) => Math.abs(edge - expected[index]![at]!))))
    expect(deviation).toBeLessThanOrEqual(1)
  })

  test('an emoji outside every bundled face still warns with the emoji script bucket', () => {
    // Noto Emoji has no Mahjong tiles; U+1F000 is in the emoji block range.
    const { warnings } = collectWarnings('flowchart LR\n  A[\u{1F000} East wind] --> B[Done]', { loadSystemFonts: false })
    const emoji = warnings.find(w => w.script === 'emoji')
    expect(emoji?.code).toBe('PNG_FONT_COVERAGE')
    expect(emoji?.chars).toEqual(['\u{1F000}'])
  })

  test('Latin labels plus DejaVu-covered symbols produce no warning', () => {
    // ∮ is missing from Inter but present in bundled DejaVu Sans — the
    // coverage check must honor the whole bundled fallback chain.
    const { warnings } = collectWarnings('flowchart LR\n  A[Contour ∮ integral] --> B[plain]')
    expect(warnings).toEqual([])
  })

  test('warnings are deterministic across identical renders', () => {
    const a = collectWarnings(CJK_SRC, HERMETIC)
    const b = collectWarnings(CJK_SRC, HERMETIC)
    expect(a.warnings).toEqual(b.warnings)
    const hash = (png: Uint8Array) => createHash('sha256').update(png).digest('hex')
    expect(hash(a.png)).toBe(hash(b.png))
  })
})

describe('fontDirs escape hatch', () => {
  test.skipIf(!HAS_CJK_FONT)('a CJK-capable fontDirs clears the warning and changes the rendered bytes', () => {
    const bare = collectWarnings(CJK_SRC, HERMETIC)
    const withFonts = collectWarnings(CJK_SRC, { ...HERMETIC, fontDirs: [CJK_FONT_DIR] })
    expect(withFonts.warnings.filter(w => w.script === 'CJK')).toEqual([])
    // Real glyphs instead of tofu — the extra directory reached the rasterizer.
    expect(Buffer.compare(Buffer.from(bare.png), Buffer.from(withFonts.png))).not.toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Coverage follows what the rasterizer actually draws: the first loaded face
// whose cmap maps a scalar wins fallback, and only outline glyphs paint.
// ---------------------------------------------------------------------------

/** Minimal sfnt: a format-12 cmap, maxp, and optionally TrueType outlines. */
function syntheticFont(map: readonly [number, number][], glyphLengths?: readonly number[]): Uint8Array {
  const glyphCount = 1 + Math.max(...map.map(([, glyph]) => glyph))
  const u16 = (...values: number[]) => values.flatMap(value => [value >> 8 & 0xff, value & 0xff])
  const u32 = (...values: number[]) => values.flatMap(value => [value >>> 24 & 0xff, value >>> 16 & 0xff, value >>> 8 & 0xff, value & 0xff])
  const tables: Record<string, number[]> = {
    cmap: [...u16(0, 1, 3, 10), ...u32(12), ...u16(12, 0), ...u32(16 + map.length * 12, 0, map.length),
      ...map.flatMap(([codepoint, glyph]) => u32(codepoint, codepoint, glyph))],
    maxp: [...u32(0x00005000), ...u16(glyphCount)],
  }
  if (glyphLengths) {
    const offsets = glyphLengths.reduce((acc, length) => [...acc, acc.at(-1)! + length], [0])
    tables.head = Array.from({ length: 54 }, () => 0) // indexToLocFormat 0: short loca
    tables.loca = u16(...offsets.map(offset => offset / 2))
    tables.glyf = Array.from({ length: offsets.at(-1)! }, () => 0)
  }
  const tags = Object.keys(tables).sort()
  const records: number[] = []
  const data: number[] = []
  for (const tag of tags) {
    records.push(...[...tag].map(char => char.charCodeAt(0)), ...u32(0, 12 + tags.length * 16 + data.length, tables[tag]!.length))
    data.push(...tables[tag]!, ...Array.from({ length: (4 - tables[tag]!.length % 4) % 4 }, () => 0))
  }
  return Uint8Array.from([...u32(0x00010000), ...u16(tags.length, 0, 0, 0), ...records, ...data])
}

describe('PNG glyph coverage counts only drawn glyphs', () => {
  const ROCKET = 0x1f680
  const IDEOGRAPHIC_SPACE = 0x3000
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><text>🚀\u3000</text></svg>`
  // A color-bitmap emoji face maps the scalar but has no outline to paint.
  // cmap groups are sorted by scalar.
  const bitmapOnly = syntheticFont([[IDEOGRAPHIC_SPACE, 2], [ROCKET, 1]])
  const outlined = syntheticFont([[IDEOGRAPHIC_SPACE, 2], [ROCKET, 1]], [0, 10, 0])

  test.each([
    ['an outline face', [outlined], []],
    ['a bitmap-only face (whitespace needs no ink)', [bitmapOnly], [{ script: 'emoji', chars: ['🚀'] }]],
    ['a bitmap-only face loaded before an outline face', [bitmapOnly, outlined], [{ script: 'emoji', chars: ['🚀'] }]],
    ['an outline face loaded before a bitmap-only face', [outlined, bitmapOnly], []],
  ])('%s', async (_name, fonts, expected) => {
    const { findUncoveredScriptsFromBuffers } = await import('../agent/font-coverage-core.ts')
    expect(findUncoveredScriptsFromBuffers(svg, fonts)).toEqual(expected)
  })

  // ⚙ and 🛠 draw from bundled faces; VS16 only asks for emoji presentation,
  // which the shaper hides. ZWJ sequences and combining marks still need
  // shaping this check cannot verify (resvg drops a ligated ZWJ family in a
  // mixed run); the PNG adapter draws the ones Noto Emoji ligates through
  // single-character aliases before this check reads its text.
  test.each([
    ['a VS16 emoji is as certain as its base', '⚙️ 🛠️', []],
    ['a ZWJ sequence stays unverified', '👨‍👩‍👧', [{ script: 'emoji', chars: ['👧', '👨', '👩'] }]],
    ['a keycap stays unverified', '1️⃣', [{ script: 'other', chars: ['1', '⃣'] }]],
  ])('%s', async (_name, text, expected) => {
    const { findUncoveredScriptsFromBuffers } = await import('../agent/font-coverage-core.ts')
    const bundled = ['Inter-Regular.ttf', 'DejaVuSans.ttf', 'NotoEmoji-Regular.ttf']
      .map(file => new Uint8Array(readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', file))))
    expect(findUncoveredScriptsFromBuffers(`<svg xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>`, bundled)).toEqual(expected)
  })
})

describe('system font directories mirror the rasterizer', () => {
  test('fontconfig dirs resolve as fontdb 0.14.1 resolves them', async () => {
    const { systemFontDirectories } = await import('../agent/font-coverage.ts')
    const root = temp.dir('am-fontconfig-')
    const extra = join(root, 'extra.conf')
    writeFileSync(extra, '<fontconfig><dir>/from-include</dir></fontconfig>')
    const config = join(root, 'fonts.conf')
    writeFileSync(config, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>/dropped-by-reset</dir>
  <reset-dirs />
  <dir>/usr/share/fonts</dir>
  <dir prefix="xdg">fonts</dir>
  <dir>~/.fonts</dir>
  <dir prefix="relative">beside</dir>
  <!-- <dir>/commented-out</dir> -->
  <include ignore_missing="yes">conf.d</include>
  <include>${extra}</include>
</fontconfig>`)
    const env = { FONTCONFIG_FILE: config, HOME: '/home/someone', XDG_DATA_HOME: '/data' }
    // A relative include resolves against the working directory, not the
    // config file, so conf.d beside the config is not read.
    writeFileSync(join(root, 'conf.d'), '<fontconfig><dir>/must-not-appear</dir></fontconfig>')
    expect(systemFontDirectories('linux', env)).toEqual([
      '/usr/share/fonts', '/data/fonts', '/home/someone/.fonts', join(root, 'beside'), '/from-include',
    ])
    expect(systemFontDirectories('win32', { USERPROFILE: 'C:\\Users\\a' })?.[0]).toBe('C:\\Windows\\Fonts\\')
    expect(systemFontDirectories('android', {})).toEqual([])
    expect(systemFontDirectories('haiku', {})).toBeUndefined()
  })
})

// Bun cannot change the operating-system process environment after start-up, so system
// font sets are pinned in a child process through FONTCONFIG_FILE.
interface ChildRender { sha: string; warnings: PngFontWarning[]; fontSources: string[]; reproducibility: string; error?: string }
function renderWithSystemFonts(
  systemFontDirs: readonly string[],
  renders: Record<string, Record<string, unknown>>,
  source = CJK_SRC,
  env: Record<string, string> = {},
): Record<string, ChildRender> {
  const root = temp.dir('am-system-fonts-')
  const config = join(root, 'fonts.conf')
  writeFileSync(config, `<fontconfig>${systemFontDirs.map(dir => `<dir>${dir}</dir>`).join('')}</fontconfig>`)
  const child = spawnSync(process.execPath, [join(import.meta.dir, 'children', 'png-fonts', 'render-with-system-fonts.ts'), JSON.stringify(renders), source], { encoding: 'utf8', env: { ...process.env, ...homeEnv(root), FONTCONFIG_FILE: config, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, ...env } })
  expect(child.status, child.stderr).toBe(0)
  return JSON.parse(child.stdout)
}

/** Replace a TrueType face's name table so the face claims `family`. */
function renamedFace(bytes: Uint8Array, family: string): Uint8Array {
  const records: [number, string][] = [[1, family], [2, 'Regular'], [4, family], [6, `${family.replace(/\s+/g, '')}-Regular`]]
  const strings = records.map(([, text]) => Buffer.from(text, 'utf16le').swap16())
  const header = 6 + records.length * 12
  const name = Buffer.alloc(header + strings.reduce((sum, text) => sum + text.length, 0))
  name.writeUInt16BE(records.length, 2)
  name.writeUInt16BE(header, 4)
  let offset = 0
  records.forEach(([id], index) => {
    const at = 6 + index * 12
    name.writeUInt16BE(3, at)
    name.writeUInt16BE(1, at + 2)
    name.writeUInt16BE(0x409, at + 4)
    name.writeUInt16BE(id, at + 6)
    name.writeUInt16BE(strings[index]!.length, at + 8)
    name.writeUInt16BE(offset, at + 10)
    strings[index]!.copy(name, header + offset)
    offset += strings[index]!.length
  })
  const font = Buffer.from(bytes)
  const tableOffset = (font.length + 3) & ~3
  for (let index = 0; index < font.readUInt16BE(4); index++) {
    const record = 12 + index * 16
    if (font.toString('latin1', record, record + 4) !== 'name') continue
    font.writeUInt32BE(tableOffset, record + 8)
    font.writeUInt32BE(name.length, record + 12)
  }
  return Buffer.concat([font, Buffer.alloc(tableOffset - font.length), name])
}

/** Replace a TrueType face's cmap with one format 12 subtable mapping each
 *  of `codepoints` to `glyph`. */
function cmapFace(bytes: Uint8Array, codepoints: readonly number[], glyph: number): Uint8Array {
  const cmap = Buffer.alloc(28 + codepoints.length * 12)
  cmap.writeUInt16BE(1, 2)
  cmap.writeUInt16BE(3, 4)
  cmap.writeUInt16BE(10, 6)
  cmap.writeUInt32BE(12, 8)
  cmap.writeUInt16BE(12, 12)
  cmap.writeUInt32BE(16 + codepoints.length * 12, 16)
  cmap.writeUInt32BE(codepoints.length, 24)
  ;[...codepoints].sort((a, b) => a - b).forEach((codepoint, index) => {
    cmap.writeUInt32BE(codepoint, 28 + index * 12)
    cmap.writeUInt32BE(codepoint, 32 + index * 12)
    cmap.writeUInt32BE(glyph, 36 + index * 12)
  })
  const font = Buffer.from(bytes)
  const tableOffset = (font.length + 3) & ~3
  for (let index = 0; index < font.readUInt16BE(4); index++) {
    const record = 12 + index * 16
    if (font.toString('latin1', record, record + 4) !== 'cmap') continue
    font.writeUInt32BE(tableOffset, record + 8)
    font.writeUInt32BE(cmap.length, record + 12)
  }
  return Buffer.concat([font, Buffer.alloc(tableOffset - font.length), cmap])
}

describe.skipIf(process.platform !== 'linux')('system font fallback', () => {
  // resvg shapes a whole text chunk with the fallback face its first missing
  // glyph picks and keeps every glyph when that face maps them all, so a CJK
  // face that also maps Latin drew the Latin of "Login 登录" in its own
  // glyphs. Faces have a priority order (bundled, then caller directories in
  // order, then installed faces), and a fallback face draws only what every
  // earlier face lacks, wherever it is loaded from. In each row two probe
  // faces draw the gap scalars alike; the greedy one also maps every
  // printable ASCII scalar and what earlier faces map, to the same glyph.
  // Both render the same bytes, and differ from a probe that maps nothing.
  const ASCII = Array.from({ length: 0x7e - 0x20 + 1 }, (_, index) => 0x20 + index)
  const DENG = 0x767b, LU = 0x5f55
  const MIXED = 'flowchart LR\n  A["Login 登 page"]'
  const fallbackRows: Array<{ name: string; gap: number[]; greedy: number[]; render: (probe: string, empty: string) => ChildRender }> = [
    { name: 'an installed face', gap: [DENG], greedy: [DENG, ...ASCII], render: probe => renderWithSystemFonts([probe], { r: {} }, MIXED).r! },
    { name: 'an installed face when every installed font loads', gap: [DENG], greedy: [DENG, ...ASCII], render: probe => renderWithSystemFonts([probe], { r: { loadSystemFonts: true } }, MIXED).r! },
    { name: 'a caller directory face', gap: [DENG], greedy: [DENG, ...ASCII], render: (probe, empty) => renderWithSystemFonts([empty], { r: { fontDirs: [probe] } }, MIXED).r! },
    {
      name: 'a later caller directory face',
      gap: [LU],
      greedy: [LU, DENG, ...ASCII],
      render: (probe, empty) => {
        const first = temp.dir('am-fallback-first-')
        writeFileSync(join(first, 'first.ttf'), cmapFace(renamedFace(readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf')), 'First Probe'), [DENG], 100))
        return renderWithSystemFonts([empty], { r: { fontDirs: [first, probe] } }, 'flowchart LR\n  A["Login 登 page 录"]').r!
      },
    },
  ]
  test.each(fallbackRows)('$name draws only what earlier faces lack', ({ gap, greedy, render }) => {
    const dejavu = renamedFace(readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf')), 'Fallback Probe')
    const empty = temp.dir('am-no-fonts-')
    const draw = (codepoints: readonly number[]) => {
      const dir = temp.dir('am-fallback-probe-')
      writeFileSync(join(dir, 'probe.ttf'), cmapFace(dejavu, codepoints, 100))
      const result = render(dir, empty)
      expect(result.error).toBeUndefined()
      return result.sha
    }
    const shas = { gap: draw(gap), greedy: draw(greedy), nothing: draw([]) }
    expect(shas.greedy).toBe(shas.gap)
    expect(shas.gap).not.toBe(shas.nothing)
  })

  // The fallback copy of a caller file answers no family query: a diagram
  // that names the caller family gets the whole original face, Latin too.
  // Two named faces differ only in whether they map Latin: the one that does
  // draws the Latin in its own glyph, so the renders differ.
  test('a caller face named by the diagram draws all of its text', () => {
    const dejavu = renamedFace(readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf')), 'Fallback Probe')
    const empty = temp.dir('am-no-fonts-')
    const named = (codepoints: readonly number[]) => {
      const probe = temp.dir('am-named-probe-')
      writeFileSync(join(probe, 'probe.ttf'), cmapFace(dejavu, codepoints, 100))
      const result = renderWithSystemFonts([empty], { r: { fontDirs: [probe], font: 'Fallback Probe' } }, MIXED).r!
      expect(result.error).toBeUndefined()
      return result.sha
    }
    expect(named([DENG, ...ASCII])).not.toBe(named([DENG]))
  })

  test('by default installed families answer no family request; an explicit true lets them', () => {
    // The raster mono stack names JetBrains Mono before bundled Share Tech
    // Mono, so an installed face of that family captures member text whenever
    // system faces can answer family queries.
    const decoys = temp.dir('am-decoy-fonts-')
    writeFileSync(join(decoys, 'decoy.ttf'), renamedFace(readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf')), 'JetBrains Mono'))
    const source = 'classDiagram\n  class Animal {\n    +String name\n    +eat() void\n  }\n  Animal <|-- Duck : Hello world'
    const renders = renderWithSystemFonts([decoys], {
      bundled: HERMETIC, auto: {}, explicit: { loadSystemFonts: true }, decoyDirectory: { ...HERMETIC, fontDirs: [decoys] },
    }, source)
    // A caller directory does answer family queries: the decoy is a live face.
    expect(renders.decoyDirectory!.sha).not.toBe(renders.bundled!.sha)
    // The default never loads it: text the bundled faces cover is unchanged.
    expect(renders.auto!.sha).toBe(renders.bundled!.sha)
    expect(renders.auto!.fontSources).toEqual(['verified-files'])
    expect(renders.auto!.reproducibility).toBe('content-addressed')
    // An explicit opt-in loads every installed font, so the diagram gets the
    // installed family it names, exactly as from a caller directory.
    expect(renders.explicit!.sha).toBe(renders.decoyDirectory!.sha)
    expect(renders.explicit!.fontSources).toEqual(['verified-files', 'system-fonts'])
    expect(renders.explicit!.reproducibility).toBe('host-dependent')
  })

  test('without a covering system font the warning is definite and the bytes match the bundled render', () => {
    const empty = temp.dir('am-no-system-fonts-')
    const { bundled, auto } = renderWithSystemFonts([empty], { bundled: HERMETIC, auto: {} })
    const cjk = auto!.warnings.find(w => w.script === 'CJK')
    expect(cjk?.message).toContain('installed system face covers')
    expect(cjk?.message).not.toContain('--no-system-fonts')
    expect(auto!.sha).toBe(bundled!.sha)
    expect(auto!.fontSources).toEqual(['verified-files'])
  })

  test.skipIf(!HAS_CJK_FONT)('a covering system font draws CJK by default and is named as the remedy when disabled', () => {
    const { bundled, auto } = renderWithSystemFonts([CJK_FONT_DIR], { bundled: HERMETIC, auto: {} })
    expect(auto!.warnings.filter(w => w.script === 'CJK')).toEqual([])
    expect(auto!.sha).not.toBe(bundled!.sha)
    expect(auto!.fontSources).toEqual(['verified-files', 'system-fonts'])
    expect(auto!.reproducibility).toBe('host-dependent')
    const cjk = bundled!.warnings.find(w => w.script === 'CJK')
    expect(cjk?.message).toContain('An installed system font covers them')
    expect(cjk?.message).toContain('--no-system-fonts')
  })

  test.skipIf(!HAS_CJK_FONT)('a caller directory that covers the text loads no system font', () => {
    const { directory, auto } = renderWithSystemFonts([CJK_FONT_DIR], {
      directory: { ...HERMETIC, fontDirs: [CJK_FONT_DIR] }, auto: { fontDirs: [CJK_FONT_DIR] },
    })
    expect(auto!.sha).toBe(directory!.sha)
    expect(auto!.fontSources).toEqual(['verified-files', 'caller-directories'])
  })

  test.skipIf(!HAS_CJK_FONT)('a system font that cannot be linked or copied is skipped, render after render', () => {
    // A real link-and-copy failure: the font cache lives under the cache
    // directory, deep enough that a 240-character font name pushes the link
    // path past PATH_MAX while a short name and the bundled snapshot fit.
    const cjkFile = readdirSync(CJK_FONT_DIR).find(name => /\.(ttf|ttc|otf|otc)$/i.test(name))!
    const extension = cjkFile.slice(cjkFile.lastIndexOf('.'))
    const unlinkable = `a${'x'.repeat(239 - extension.length)}${extension}`
    const blocked = temp.dir('am-unlinkable-font-')
    copyFileSync(join(CJK_FONT_DIR, cjkFile), join(blocked, unlinkable))
    const usable = temp.dir('am-unlinkable-and-usable-fonts-')
    copyFileSync(join(CJK_FONT_DIR, cjkFile), join(usable, unlinkable))
    copyFileSync(join(CJK_FONT_DIR, cjkFile), join(usable, `b${extension}`))
    let deep = temp.dir('am-deep-tmp-')
    while (deep.length < 3860) deep = join(deep, 'd'.repeat(Math.min(200, 3860 - deep.length)))
    mkdirSync(deep, { recursive: true })

    // Only the unlinkable file covers CJK: every render succeeds, warns, and
    // matches the bundled bytes; the next render does not inherit a failure.
    const alone = renderWithSystemFonts([blocked], { bundled: HERMETIC, first: {}, second: {} }, CJK_SRC, { XDG_CACHE_HOME: deep })
    for (const render of [alone.first!, alone.second!]) {
      expect(render.error).toBeUndefined()
      expect(render.sha).toBe(alone.bundled!.sha)
      expect(render.fontSources).toEqual(['verified-files'])
      expect(render.warnings.find(w => w.script === 'CJK')?.message).toContain('could not be linked or copied')
    }

    // Another installed file covers the same text: it draws in its place, as
    // it would had the unlinkable file never been installed.
    const reference = renderWithSystemFonts([CJK_FONT_DIR], { auto: {} }).auto!
    const fallback = renderWithSystemFonts([usable], { first: {}, second: {} }, CJK_SRC, { XDG_CACHE_HOME: deep })
    for (const render of [fallback.first!, fallback.second!]) {
      expect(render.error).toBeUndefined()
      expect(render.warnings.filter(w => w.script === 'CJK')).toEqual([])
      expect(render.sha).toBe(reference.sha)
      expect(render.fontSources).toEqual(['verified-files', 'system-fonts'])
    }
  })
})

/** A font collection of `faces`, each a whole sfnt file, in order. */
function fontCollection(faces: readonly Uint8Array[]): Uint8Array {
  const bases: number[] = []
  let end = (12 + faces.length * 4 + 3) & ~3
  for (const face of faces) {
    bases.push(end)
    end = (end + face.byteLength + 3) & ~3
  }
  const out = Buffer.alloc(end)
  out.write('ttcf', 0, 'latin1')
  out.writeUInt32BE(0x00010000, 4)
  out.writeUInt32BE(faces.length, 8)
  faces.forEach((face, index) => {
    const base = bases[index]!
    out.writeUInt32BE(base, 12 + index * 4)
    out.set(face, base)
    // Table offsets in a collection count from the start of the file.
    for (let table = 0; table < Math.min(out.readUInt16BE(base + 4), (face.byteLength - 12) >> 4); table++) {
      const record = base + 12 + table * 16
      out.writeUInt32BE(out.readUInt32BE(record + 8) + base, record + 8)
    }
  })
  return out
}

// Caller directories load in order: a caller file loads before a later
// directory's faces only as a fallback copy that draws what the bundled faces
// and every earlier directory lack (see maskFallbackFont).
describe('caller fallback copies follow the earlier caller directories', () => {
  const DENG = 0x767b, LU = 0x5f55
  const ASCII = Array.from({ length: 0x7e - 0x20 + 1 }, (_, index) => 0x20 + index)
  const dejavu = readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf'))
  const probe = (family: string, codepoints: readonly number[], glyph: number) => cmapFace(renamedFace(dejavu, family), codepoints, glyph)
  // A face the coverage parser rejects, so a collection holding it cannot be masked.
  const BROKEN_FACE = Uint8Array.from([0xde, 0xad, 0xbe, 0xef, 0, 0, 0, 0, 0, 0, 0, 0])
  const fontDir = (name?: string, bytes?: Uint8Array) => {
    const dir = temp.dir('am-caller-fallback-')
    if (name && bytes) writeFileSync(join(dir, name), bytes)
    return dir
  }
  const render = (source: string, fontDirs: readonly string[], font?: string) => createHash('sha256')
    .update(renderMermaidPNG(source, { ...HERMETIC, fontDirs: [...fontDirs], ...(font ? { font } : {}), onWarning: () => {} }))
    .digest('hex')

  // Both directories hold a face of the family the diagram names. The first
  // directory's must answer it ("Login"); the later one draws only 登.
  test('a caller file that cannot be masked loads only from its own directory', () => {
    const source = 'flowchart LR\n  A[Login] --> B[登]'
    const first = fontDir('first.ttf', probe('Shared Probe', ASCII, 100))
    const later = probe('Shared Probe', [...ASCII, DENG], 200)
    const unmaskable = render(source, [first, fontDir('later.ttc', fontCollection([BROKEN_FACE, later]))], 'Shared Probe')
    expect(unmaskable).toBe(render(source, [first, fontDir('later.ttf', later)], 'Shared Probe'))
    expect(unmaskable).not.toBe(render(source, [fontDir('later.ttf', later)], 'Shared Probe'))
  })

  // resvg shapes a run with the face its first missing glyph (录) picks and
  // keeps every glyph that face maps, so a copy that still maps 登 draws it.
  test('a face added to an earlier directory takes its scalars back from a copy made before', () => {
    const source = 'flowchart LR\n  A["录 登"]'
    const first = probe('First Probe', [DENG], 100)
    const later = probe('Second Probe', [DENG, LU], 200)
    const earlier = fontDir()
    const laterDir = fontDir('later.ttf', later)
    const before = render(source, [earlier, laterDir])
    writeFileSync(join(earlier, 'first.ttf'), first)
    const after = render(source, [earlier, laterDir])
    expect(after).toBe(render(source, [fontDir('first.ttf', first), fontDir('later.ttf', later)]))
    expect(after).not.toBe(before)
  })
})

// resvg-js loads fonts from paths, so every font it draws from is a file in a
// cache in the user's OS cache directory, shared by the user's processes. A
// process writes a file only when no earlier process left it, and the cache
// drops what can no longer be used: entries a killed process abandoned,
// entries unused for a week, and copies whose font files are gone or changed.
describe('PNG font files are cached across processes', () => {
  interface Written { readonly path: string; readonly ino: number; readonly mtimeMs: number }
  const filesUnder = (directory: string): Written[] => readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() || entry.isSymbolicLink())
    .map(entry => join(entry.parentPath, entry.name))
    .map(path => { const stat = lstatSync(path); return { path, ino: stat.ino, mtimeMs: stat.mtimeMs } })
    .sort((a, b) => a.path.localeCompare(b.path))
  const copiesOf = (home: string, name: string) => filesUnder(fontCacheRoot(home)).filter(file => basename(file.path) === name)
  const dejavu = readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf'))
  const probe = (name: string, codepoints: readonly number[] = [0x767b]) => {
    const dir = temp.dir('am-font-cache-probe-')
    writeFileSync(join(dir, name), cmapFace(renamedFace(dejavu, 'Fallback Probe'), codepoints, 100))
    return dir
  }
  // A process whose home is `home`. With `pause`, the process renders twice,
  // pausing between the renders until `resume` appears in that directory
  // (see the child).
  interface Spawn { home: string; options: Record<string, unknown>; source?: string; env?: Record<string, string>; cwd?: string; script?: string; pause?: string }
  const render = async ({ home, options, source = 'flowchart LR\n  A["Login 登"]', env = {}, cwd, script = 'render-with-system-fonts.ts', pause }: Spawn): Promise<ChildRender> => {
    const renders = pause ? { first: options, r: options } : { r: options }
    // A render that never finishes fails here rather than at the test's timeout.
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'children', 'png-fonts', script), JSON.stringify(renders), source], {
      env: { ...process.env, ...homeEnv(home), ...(pause ? { AM_PAUSE_BETWEEN: pause } : {}), ...env }, cwd, stdout: 'pipe', stderr: 'pipe', timeout: 60_000,
    })
    const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    expect(status, stderr).toBe(0)
    const result = (JSON.parse(stdout) as Record<string, ChildRender>).r!
    expect(result.error).toBeUndefined()
    return result
  }

  test('racing first renders leave one copy of each font; a later process reuses every file; abandoned, idle and orphaned entries are removed', async () => {
    const home = temp.dir('am-font-cache-home-')
    const root = fontCacheRoot(home)
    const kept = probe('kept.ttf')
    const removed = probe('removed.ttf')
    const options = (fontDir: string) => ({ ...HERMETIC, fontDirs: [fontDir] })

    const racing = await Promise.all([render({ home, options: options(kept) }), render({ home, options: options(kept) }), render({ home, options: options(kept) })])
    for (const result of racing) expect(result.sha).toBe(racing[0]!.sha)
    await render({ home, options: options(removed) })
    const written = filesUnder(root)
    const fonts = written.map(file => basename(file.path)).filter(name => /\.ttf$/.test(name))
    expect(fonts.filter(name => name === 'kept.ttf')).toHaveLength(1)
    expect(new Set(fonts).size).toBe(fonts.length)
    // Nothing is kept in the OS temp directory.
    expect(readdirSync(tempOf(home))).toEqual([])

    // The font file of one copy is removed; a killed process abandoned a
    // staging directory; and no render has used an entry for a month.
    rmSync(removed, { recursive: true })
    const orphaned = dirname(dirname(written.find(file => basename(file.path) === 'removed.ttf')!.path))
    const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    // A removed entry is moved aside and deleted; this one was left aside.
    const stale = [join(root, '.staging-0-abandoned'), join(root, '0'.repeat(32)), join(root, '.discard-0-0-moved')]
    for (const directory of stale) {
      mkdirSync(directory, { mode: 0o700 })
      writeFileSync(join(directory, 'font.ttf'), 'stale')
      utimesSync(directory, monthAgo, monthAgo)
    }

    expect((await render({ home, options: options(kept) })).sha).toBe(racing[0]!.sha)
    expect(filesUnder(root)).toEqual(written.filter(file => !file.path.startsWith(orphaned + sep)))
    expect(readdirSync(root).sort()).toEqual(readdirSync(root).filter(name => /^[0-9a-f]{32}$/.test(name)).sort())
  })

  // A copy of a system font is keyed by every caller file loaded before it.
  // Renders with per-request caller directories leave one copy each, removed
  // once a caller file it was made against is gone or changed.
  test.skipIf(process.platform !== 'linux')('a copy is removed once a caller file it was made against is gone or changed', async () => {
    const home = temp.dir('am-font-cache-home-')
    const config = join(temp.dir('am-font-cache-config-'), 'fonts.conf')
    writeFileSync(config, `<fontconfig><dir>${probe('installed.ttf')}</dir></fontconfig>`)
    const callers = [probe('caller.ttf', [0x41]), probe('caller.ttf', [0x41]), probe('caller.ttf', [0x41])]
    const env = { FONTCONFIG_FILE: config }
    for (const caller of callers) await render({ home, options: { fontDirs: [caller] }, env })
    expect(copiesOf(home, 'installed.ttf')).toHaveLength(3)
    rmSync(callers[0]!, { recursive: true })
    writeFileSync(join(callers[1]!, 'caller.ttf'), cmapFace(renamedFace(dejavu, 'Fallback Probe'), [0x42], 100))
    await render({ home, options: { fontDirs: [callers[2]!] }, env })
    expect(copiesOf(home, 'installed.ttf')).toHaveLength(1)
  })

  test('a copy made for a relative font directory survives a process started elsewhere', async () => {
    const home = temp.dir('am-font-cache-home-')
    const project = probe('relative.ttf')
    const options = { ...HERMETIC, fontDirs: ['.'] }
    const first = await render({ home, options, cwd: project })
    const [copy] = copiesOf(home, 'relative.ttf')
    await render({ home, options: HERMETIC, cwd: temp.dir('am-font-cache-elsewhere-') })
    expect((await render({ home, options, cwd: project })).sha).toBe(first.sha)
    expect(copiesOf(home, 'relative.ttf')).toEqual([copy!])
  })

  // Masked copies made by different code never share an entry: the key
  // holds the bytes of the modules that parse coverage and mask. An
  // unchanged copy of the package shares the entry; an edited one does not.
  test('copies made by different code never share an entry', async () => {
    const home = temp.dir('am-font-cache-home-')
    const repo = join(import.meta.dir, '..', '..')
    const fontDir = probe('versioned.ttf')
    const packageCopy = (edit: boolean) => {
      const root = temp.dir('am-font-cache-package-')
      cpSync(join(repo, 'src'), join(root, 'src'), { recursive: true, filter: path => !path.includes(`${sep}__tests__`) })
      cpSync(join(repo, 'assets', 'fonts'), join(root, 'assets', 'fonts'), { recursive: true })
      for (const file of ['package.json', 'tsconfig.json']) copyFileSync(join(repo, file), join(root, file))
      symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction')
      if (edit) appendFileSync(join(root, 'src', 'agent', 'font-coverage-core.ts'), '\n// edited\n')
      const script = join(root, 'render.ts')
      writeFileSync(script, `const { renderMermaidPNG } = await import('./src/agent/png.ts')
renderMermaidPNG('flowchart LR\\n  A["Login 登"]', { loadSystemFonts: false, fontDirs: [${JSON.stringify(fontDir)}], onWarning: () => {} })\n`)
      return script
    }
    const run = (script: string) => {
      const child = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, ...homeEnv(home) } })
      expect(child.status, child.stderr).toBe(0)
    }
    run(packageCopy(false))
    run(packageCopy(false))
    expect(copiesOf(home, 'versioned.ttf')).toHaveLength(1)
    run(packageCopy(true))
    expect(copiesOf(home, 'versioned.ttf')).toHaveLength(2)
  })

  // A removed entry is deleted at once, not left aside: per-request caller
  // directories deleted after each request leave one live copy, and nothing
  // under the cache directory grows with the number of requests.
  test('copies for caller directories deleted after each request are not kept aside', async () => {
    const home = temp.dir('am-font-cache-home-')
    for (let request = 0; request < 6; request++) {
      const caller = probe('request.ttf')
      await render({ home, options: { ...HERMETIC, fontDirs: [caller] } })
      rmSync(caller, { recursive: true })
    }
    expect(readdirSync(fontCacheRoot(home)).filter(name => name.startsWith('.'))).toEqual([])
    expect(copiesOf(home, 'request.ttf')).toHaveLength(1)
  })

  // Least recently used entries go first while the cache directory holds
  // more than 512 MiB; entries used in the last minute are spared up to
  // 1 GiB. Sparse files stand in for large entries.
  const MIB = 1024 * 1024
  test.skipIf(process.platform === 'win32').each([
    { name: 'old entries go first, recent ones are spared', old: 35, recent: 5, limit: 512 },
    { name: 'recent entries go too beyond the hard limit', old: 0, recent: 70, limit: 1024 },
  ])('the cache size limit: $name', async ({ old, recent, limit }) => {
    const home = temp.dir('am-font-cache-home-')
    const root = fontCacheRoot(home)
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const now = Date.now()
    // Entry i was used i seconds before the others of its group: lower i is
    // more recent.
    const entries = [
      ...Array.from({ length: old }, (_, i) => ({ name: `old-${String(i).padStart(3, '0')}`, used: now - 60 * 60 * 1000 - i * 1000 })),
      ...Array.from({ length: recent }, (_, i) => ({ name: `recent-${String(i).padStart(3, '0')}`, used: now - 10 * 1000 - i * 100 })),
    ]
    for (const { name, used } of entries) {
      mkdirSync(join(root, name), { mode: 0o700 })
      const fd = openSync(join(root, name, 'font.ttc'), 'w')
      ftruncateSync(fd, 16 * MIB)
      closeSync(fd)
      utimesSync(join(root, name), new Date(used), new Date(used))
    }
    await render({ home, options: HERMETIC, source: 'flowchart LR\n  A[Login]' })
    const left = readdirSync(root)
    const written = left.filter(name => !name.startsWith('.') && !entries.some(entry => entry.name === name))
    const writtenBytes = filesUnder(root).filter(file => written.some(name => file.path.startsWith(join(root, name) + sep))).reduce((sum, file) => sum + lstatSync(file.path).size, 0)
    // Kept: the bundled fonts the render wrote, and the most recently used
    // of the others that fit beside them under the limit.
    const fit = Math.floor((limit * MIB - writtenBytes) / (16 * MIB))
    const byRecency = [...entries].sort((a, b) => b.used - a.used).map(entry => entry.name)
    expect(left.filter(name => !written.includes(name)).sort()).toEqual(byRecency.slice(0, fit).sort())
  })

  // Content a sweep cannot delete (on Windows, files another process holds
  // open) does not count toward the limit: removing entries could not free
  // it. Sparse files stand in for large entries.
  test.skipIf(process.platform === 'win32')('content a sweep cannot delete does not evict entries', async () => {
    const home = temp.dir('am-font-cache-home-')
    await render({ home, options: HERMETIC, source: 'flowchart LR\n  A[Login]' })
    const root = fontCacheRoot(home)
    const [entry] = readdirSync(root).map(name => join(root, name))
    const files = filesUnder(entry!)
    const locked = join(root, '.discard-0-0-locked', 'locked')
    mkdirSync(locked, { recursive: true, mode: 0o700 })
    const fd = openSync(join(locked, 'font.ttc'), 'w')
    ftruncateSync(fd, 1100 * MIB)
    closeSync(fd)
    // Root deletes past permissions, so it gets an immutable file instead.
    const asRoot = process.getuid?.() === 0
    const lock = (on: boolean) => asRoot
      ? expect(spawnSync('chattr', [on ? '+i' : '-i', join(locked, 'font.ttc')]).status).toBe(0)
      : chmodSync(locked, on ? 0o500 : 0o700)
    lock(true)
    try {
      await render({ home, options: { ...HERMETIC, fontDirs: [probe('beside.ttf')] } })
      expect(existsSync(locked)).toBe(true)
      expect(filesUnder(entry!)).toEqual(files)
    } finally {
      lock(false)
    }
  })

  // Hosts without user ids (Windows) share the cache too: a second process
  // reuses every file the first wrote.
  test('a host without user ids shares the cache between processes', async () => {
    const home = temp.dir('am-font-cache-home-')
    const options = { ...HERMETIC, fontDirs: [probe('uidless.ttf')] }
    const first = await render({ home, options, script: 'render-without-user-id.ts' })
    const written = filesUnder(fontCacheRoot(home))
    expect(copiesOf(home, 'uidless.ttf')).toHaveLength(1)
    expect((await render({ home, options, script: 'render-without-user-id.ts' })).sha).toBe(first.sha)
    expect(filesUnder(fontCacheRoot(home))).toEqual(written)
    expect(readdirSync(tempOf(home))).toEqual([])
  })

  // Under `home`, an OS cache directory `make` prepares: the environment
  // naming it, and the directory the font cache would be made in.
  const cacheAt = (home: string, make: (base: string) => void) => {
    const cacheHome = join(home, 'cache-home')
    const base = process.platform === 'darwin' ? join(cacheHome, 'Library', 'Caches') : cacheHome
    mkdirSync(dirname(base), { recursive: true })
    make(base)
    return { app: join(base, 'agentic-mermaid'), env: { XDG_CACHE_HOME: cacheHome, LOCALAPPDATA: cacheHome, ...(process.platform === 'darwin' ? { HOME: cacheHome } : {}) } }
  }
  const cannotBeMade = (base: string) => writeFileSync(base, 'not a directory')

  // A cache directory this user does not own, or others can write to, is
  // not used, and neither is one that cannot be made: the process renders
  // from a private cache directory, removed at exit, and writes nothing to
  // the cache directory.
  const unusable: Array<[string, (base: string) => void]> = [['that cannot be made', cannotBeMade]]
  // Hosts without user ids (Windows) have no such owners or modes.
  if (process.platform !== 'win32') {
    unusable.push(['open to others', base => {
      mkdirSync(base)
      chmodSync(base, 0o777)
    }])
  }
  // Only root can give a directory away.
  if (process.getuid?.() === 0) {
    unusable.push(['owned by another user', base => {
      mkdirSync(base, { mode: 0o755 })
      chownSync(base, 1234, 1234)
    }])
  }
  test.each(unusable)('a cache directory %s is not used: the render keeps a private cache directory', async (_name, make) => {
    const options = { ...HERMETIC, fontDirs: [probe('unshared.ttf')] }
    const expected = await render({ home: temp.dir('am-font-cache-home-'), options })
    const home = temp.dir('am-font-cache-home-')
    const { app, env } = cacheAt(home, make)
    expect((await render({ home, options, env })).sha).toBe(expected.sha)
    expect(existsSync(app)).toBe(false)
    expect(readdirSync(tempOf(home))).toEqual([])
  })

  // A private directory belongs to its process. One its process left behind
  // (killed, or made in a worker thread, whose exit hook Bun never runs) is
  // removed by the next process that keeps a private directory.
  const ended: Array<[string, (home: string, env: Record<string, string>) => Promise<void>]> = [
    ['a render in a worker thread', async (home, env) => { await render({ home, env, options: HERMETIC, source: 'flowchart LR\n  A[Login]', script: 'render-in-worker.ts' }) }],
    ['a process killed after rendering', async (home, env) => {
      const pause = temp.dir('am-font-cache-pause-')
      const child = Bun.spawn([process.execPath, join(import.meta.dir, 'children', 'png-fonts', 'render-with-system-fonts.ts'), JSON.stringify({ first: HERMETIC, r: HERMETIC }), 'flowchart LR\n  A[Login]'], {
        env: { ...process.env, ...homeEnv(home), ...env, AM_PAUSE_BETWEEN: pause }, stdout: 'ignore', stderr: 'ignore',
      })
      while (!existsSync(join(pause, 'paused'))) await Bun.sleep(5)
      child.kill('SIGKILL')
      await child.exited
    }],
  ]
  test.each(ended)('a private cache directory left by %s is removed by the next process', async (_name, end) => {
    const home = temp.dir('am-font-cache-home-')
    const { env } = cacheAt(home, cannotBeMade)
    await end(home, env)
    expect(readdirSync(tempOf(home))).toHaveLength(1)
    await render({ home, env, options: HERMETIC, source: 'flowchart LR\n  A[Login]' })
    expect(readdirSync(tempOf(home))).toEqual([])
  })
})

// A sweep can remove an entry just after a render chose it, and the cache
// directory itself can be removed. A render never ships a PNG drawn while a
// font file it named was missing: it draws again from fresh entries, or
// fails; and it reports only the warnings of the drawing it keeps. The
// installed-font configuration is read after the entries are chosen and
// before the rasterizer loads them, so a FIFO in its place pauses the render
// there while the test acts.
describe.skipIf(process.platform !== 'linux')('font cache entries removed while a render uses them', () => {
  const HANGUL = 0xd55c
  const SOURCE = 'flowchart LR\n  A["Login 登 한"]'
  const dejavu = readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf'))
  const fontDir = (codepoints: readonly number[]) => {
    const dir = temp.dir('am-font-cache-probe-')
    writeFileSync(join(dir, 'probe.ttf'), cmapFace(renamedFace(dejavu, 'Fallback Probe'), codepoints, 100))
    return dir
  }
  const caller = fontDir([0x767b])
  const options = { ...HERMETIC, fontDirs: [caller] }
  const EMPTY = '<fontconfig></fontconfig>'
  // Moves every entry aside, as a sweep does.
  const sweep = (home: string) => {
    const root = fontCacheRoot(home)
    for (const name of readdirSync(root)) if (/^[0-9a-f]{32}$/.test(name)) renameSync(join(root, name), join(root, `.discard-${Date.now()}-swept-${name}`))
  }

  /** Render `renders` times in one process; at each read of the configuration, `act` runs and returns what the read sees. The last render's result. */
  const renderPaused = async (act: (read: number, home: string) => string, renders = 1, renderOptions: Record<string, unknown> = options): Promise<ChildRender> => {
    const home = temp.dir('am-font-cache-home-')
    const config = join(temp.dir('am-font-cache-fifo-'), 'fonts.conf')
    expect(spawnSync('mkfifo', [config]).status).toBe(0)
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'children', 'png-fonts', 'render-with-system-fonts.ts'), JSON.stringify(Object.fromEntries(Array.from({ length: renders }, (_, i) => [`r${i}`, renderOptions]))), SOURCE], {
      env: { ...process.env, ...homeEnv(home), FONTCONFIG_FILE: config }, stdout: 'pipe', stderr: 'pipe',
    })
    const output = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    // A reader blocked opening the FIFO holds no descriptor yet; one that
    // has it open does. The answer's writer stays open until the reader is
    // seen holding the FIFO (it cannot reach end of file before then), and
    // the next answer waits until that reader has closed it, so every read
    // sees exactly one answer.
    const readerHoldsConfig = () => {
      try {
        return readdirSync(`/proc/${child.pid}/fd`).some(fd => {
          try { return readlinkSync(`/proc/${child.pid}/fd/${fd}`) === config } catch { return false }
        })
      } catch {
        return false
      }
    }
    let reads = 0
    while (child.exitCode === null) {
      let fd: number
      try {
        fd = openSync(config, fsConstants.O_WRONLY | fsConstants.O_NONBLOCK)
      } catch {
        await Bun.sleep(2)
        continue
      }
      try {
        writeSync(fd, act(reads++, home))
        while (child.exitCode === null && !readerHoldsConfig()) await Bun.sleep(2)
      } finally {
        closeSync(fd)
      }
      while (child.exitCode === null && readerHoldsConfig()) await Bun.sleep(2)
    }
    const [stdout, stderr, status] = await output
    expect(status, stderr).toBe(0)
    return (JSON.parse(stdout) as Record<string, ChildRender>)[`r${renders - 1}`]!
  }
  const reference = () => renderPaused(() => EMPTY)

  test('a swept entry is drawn again, reporting only the kept drawing\'s warnings', async () => {
    const expected = await reference()
    // The first read names an installed font covering 한, so the drawing a
    // sweep spoils would warn differently from the one kept.
    const installed = fontDir([HANGUL])
    const result = await renderPaused((read, home) => {
      if (read > 0) return EMPTY
      sweep(home)
      return `<fontconfig><dir>${installed}</dir></fontconfig>`
    })
    expect(result.sha).toBe(expected.sha)
    expect(result.warnings).toEqual(expected.warnings)
  })

  test('a cache directory removed while a render uses it is made again', async () => {
    const expected = await reference()
    const result = await renderPaused((read, home) => {
      if (read === 0) rmSync(fontCacheRoot(home), { recursive: true })
      return EMPTY
    })
    expect(result.sha).toBe(expected.sha)
  })

  // Fonts the render cannot make, here because the home and temp
  // directories are gone when the copy of an installed font is made, fail
  // the render with the rasterizer's code.
  test('a render that cannot make its fonts fails with the rasterizer\'s code', async () => {
    const installed = fontDir([HANGUL])
    const result = await renderPaused((read, home) => {
      if (read > 0) return EMPTY
      rmSync(home, { recursive: true })
      writeFileSync(home, 'not a directory')
      return `<fontconfig><dir>${installed}</dir></fontconfig>`
    }, 1, { fontDirs: [caller] })
    expect(result.sha).toBeUndefined()
    expect(result.error).toContain('PNG_RASTERIZER_FAILED')
  })

  test('a render whose entries are swept every time fails instead of returning a PNG', async () => {
    const result = await renderPaused((_read, home) => {
      sweep(home)
      return EMPTY
    })
    expect(result.sha).toBeUndefined()
    expect(result.error).toContain('PNG_RASTERIZER_FAILED')
  })
})

// ---------------------------------------------------------------------------
// CLI plumbing: --font-dirs / --system-fonts and the stderr warning channel.
// ---------------------------------------------------------------------------

function captureCli(argv: string[]): { code: number; out: string; err: string } {
  const outChunks: string[] = []
  const errChunks: string[] = []
  const origOut = process.stdout.write.bind(process.stdout)
  const origErr = process.stderr.write.bind(process.stderr)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(process.stdout as any).write = (s: unknown) => { outChunks.push(String(s)); return true }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(process.stderr as any).write = (s: unknown) => { errChunks.push(String(s)); return true }
  let code: number
  try {
    const result = runCli(argv)
    if (typeof result !== 'number') throw new Error('Expected a synchronous command')
    code = result
  } finally {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(process.stdout as any).write = origOut
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(process.stderr as any).write = origErr
  }
  return { code, out: outChunks.join(''), err: errChunks.join('') }
}

function tmpPngRun(source: string, extraFlags: string[] = []): { code: number; out: string; err: string; outFile: string } {
  const dir = temp.dir('am-png-fonts-')
  const inFile = join(dir, 'in.mmd')
  const outFile = join(dir, 'out.png')
  writeFileSync(inFile, source)
  const r = captureCli(['render', inFile, '--format', 'png', '--output', outFile, ...extraFlags])
  return { ...r, outFile }
}

describe('am render --format png font flags', () => {
  test('PNG-only controls are rejected for non-PNG formats', () => {
    const dir = temp.dir('am-png-only-flags-')
    const input = join(dir, 'in.mmd')
    writeFileSync(input, 'flowchart LR\n  A --> B')
    for (const flag of [['--scale', '2'], ['--bg', '#fff'], ['--fit-width', '64'], ['--system-fonts'], ['--no-system-fonts']]) {
      const { code, err } = captureCli(['render', input, '--format', 'svg', ...flag])
      expect(code).toBe(2)
      expect(err).toContain('valid only with --format png')
    }
  })

  test('fit dimensions are integer pixels', () => {
    const { code, err } = tmpPngRun('flowchart LR\n  A --> B', ['--fit-width', '96.5'])
    expect(code).toBe(2)
    expect(err).toContain('positive integer pixel value')
  })

  test('CJK render warns on stderr and reports warnings in the --json envelope', () => {
    const { code, out, err, outFile } = tmpPngRun(CJK_SRC, ['--json', '--no-system-fonts'])
    expect(code).toBe(0)
    expect(existsSync(outFile)).toBe(true)
    expect(err).toContain('PNG_FONT_COVERAGE')
    expect(err).toContain('--font-dirs')
    const payload = JSON.parse(out) as { ok: boolean; warnings: PngFontWarning[] }
    expect(payload.ok).toBe(true)
    expect(payload.warnings.map(w => w.script)).toContain('CJK')
  })

  test('pure-Latin render prints no coverage warning', () => {
    const { code, err } = tmpPngRun('flowchart LR\n  A --> B')
    expect(code).toBe(0)
    expect(err).not.toContain('PNG_FONT_COVERAGE')
  })

  test.skipIf(!HAS_CJK_FONT)('--font-dirs silences the CJK warning', () => {
    const { code, err, outFile } = tmpPngRun(CJK_SRC, ['--font-dirs', CJK_FONT_DIR])
    expect(code).toBe(0)
    expect(err).not.toContain('PNG_FONT_COVERAGE')
    expect(readFileSync(outFile).length).toBeGreaterThan(100)
  })

  test.each([
    [[], {}],
    [['--system-fonts'], { loadSystemFonts: true }],
    [['--no-system-fonts'], { loadSystemFonts: false }],
  ] as const)('%p renders and warns exactly like the library with %p', (flags, options) => {
    const { code, err, outFile } = tmpPngRun(CJK_SRC, [...flags])
    expect(code).toBe(0)
    const library = collectWarnings(CJK_SRC, options)
    expect(Buffer.from(readFileSync(outFile)).equals(Buffer.from(library.png))).toBe(true)
    for (const warning of library.warnings) expect(err).toContain(warning.message)
    expect(err.includes('PNG_FONT_COVERAGE')).toBe(library.warnings.length > 0)
  })

  test('--system-fonts and --no-system-fonts are exclusive', () => {
    const { code, err } = tmpPngRun('flowchart LR\n  A --> B', ['--system-fonts', '--no-system-fonts'])
    expect(code).toBe(2)
    expect(err).toContain('not both')
  })
})
