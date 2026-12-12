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

// In-process renders keep their font cache under a private temp directory,
// so entries left in the real one cannot reach these tests.
const realTmp = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP }
const privateTmp = temp.dir('am-png-fonts-tmp-')
Object.assign(process.env, { TMPDIR: privateTmp, TEMP: privateTmp, TMP: privateTmp })
afterAll(() => {
  for (const [name, value] of Object.entries(realTmp)) {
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
  const child = spawnSync(process.execPath, [join(import.meta.dir, 'children', 'png-fonts', 'render-with-system-fonts.ts'), JSON.stringify(renders), source], { encoding: 'utf8', env: { ...process.env, FONTCONFIG_FILE: config, HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, ...env } })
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
    // A real link-and-copy failure: the private fallback directories live
    // under TMPDIR, deep enough that a 240-character font name pushes the
    // link path past PATH_MAX while a short name and the bundled snapshot fit.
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
    const alone = renderWithSystemFonts([blocked], { bundled: HERMETIC, first: {}, second: {} }, CJK_SRC, { TMPDIR: deep })
    for (const render of [alone.first!, alone.second!]) {
      expect(render.error).toBeUndefined()
      expect(render.sha).toBe(alone.bundled!.sha)
      expect(render.fontSources).toEqual(['verified-files'])
      expect(render.warnings.find(w => w.script === 'CJK')?.message).toContain('could not be linked or copied')
    }

    // Another installed file covers the same text: it draws in its place, as
    // it would had the unlinkable file never been installed.
    const reference = renderWithSystemFonts([CJK_FONT_DIR], { auto: {} }).auto!
    const fallback = renderWithSystemFonts([usable], { first: {}, second: {} }, CJK_SRC, { TMPDIR: deep })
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
// per-user cache under the OS temp directory. A process writes a file only
// when no earlier process left it, and the cache drops what can no longer be
// used: entries a killed process abandoned, entries unused for a week, and
// copies whose font files are gone or changed.
describe('PNG font files are cached across processes', () => {
  interface Written { readonly path: string; readonly ino: number; readonly mtimeMs: number }
  const filesUnder = (directory: string): Written[] => readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() || entry.isSymbolicLink())
    .map(entry => join(entry.parentPath, entry.name))
    .map(path => { const stat = lstatSync(path); return { path, ino: stat.ino, mtimeMs: stat.mtimeMs } })
    .sort((a, b) => a.path.localeCompare(b.path))
  const copiesOf = (tmp: string, name: string) => filesUnder(tmp).filter(file => basename(file.path) === name && !file.path.includes(`${sep}.discard-`))
  const dejavu = readFileSync(join(import.meta.dir, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf'))
  const probe = (name: string, codepoints: readonly number[] = [0x767b]) => {
    const dir = temp.dir('am-font-cache-probe-')
    writeFileSync(join(dir, name), cmapFace(renamedFace(dejavu, 'Fallback Probe'), codepoints, 100))
    return dir
  }
  // With `pause`, the process renders twice, pausing between the renders
  // until `resume` appears in that directory (see the child).
  interface Spawn { tmp: string; options: Record<string, unknown>; source?: string; env?: Record<string, string>; cwd?: string; script?: string; pause?: string }
  const render = async ({ tmp, options, source = 'flowchart LR\n  A["Login 登"]', env = {}, cwd, script = 'render-with-system-fonts.ts', pause }: Spawn): Promise<ChildRender> => {
    const renders = pause ? { first: options, r: options } : { r: options }
    // A render that never finishes fails here rather than at the test's timeout.
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'children', 'png-fonts', script), JSON.stringify(renders), source], {
      env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...(pause ? { AM_PAUSE_BETWEEN: pause } : {}), ...env }, cwd, stdout: 'pipe', stderr: 'pipe', timeout: 60_000,
    })
    const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    expect(status, stderr).toBe(0)
    const result = (JSON.parse(stdout) as Record<string, ChildRender>).r!
    expect(result.error).toBeUndefined()
    return result
  }

  test('racing first renders leave one copy of each font; a later process reuses every file; abandoned, idle and orphaned entries are removed', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const kept = probe('kept.ttf')
    const removed = probe('removed.ttf')
    const options = (fontDir: string) => ({ ...HERMETIC, fontDirs: [fontDir] })

    const racing = await Promise.all([render({ tmp, options: options(kept) }), render({ tmp, options: options(kept) }), render({ tmp, options: options(kept) })])
    for (const result of racing) expect(result.sha).toBe(racing[0]!.sha)
    await render({ tmp, options: options(removed) })
    const written = filesUnder(tmp)
    const fonts = written.map(file => basename(file.path)).filter(name => /\.ttf$/.test(name))
    expect(fonts.filter(name => name === 'kept.ttf')).toHaveLength(1)
    expect(new Set(fonts).size).toBe(fonts.length)

    // The font file of one copy is removed; a killed process abandoned a
    // staging directory; and no render has used an entry for a month.
    rmSync(removed, { recursive: true })
    const orphaned = dirname(dirname(written.find(file => basename(file.path) === 'removed.ttf')!.path))
    const root = dirname(orphaned)
    const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    // A removed entry is moved aside and deleted; this one was left aside.
    const stale = [join(root, '.staging-0-abandoned'), join(root, '0'.repeat(32)), join(root, '.discard-0-0-moved')]
    for (const directory of stale) {
      mkdirSync(directory, { mode: 0o700 })
      writeFileSync(join(directory, 'font.ttf'), 'stale')
      utimesSync(directory, monthAgo, monthAgo)
    }

    expect((await render({ tmp, options: options(kept) })).sha).toBe(racing[0]!.sha)
    const inUse = (files: readonly Written[]) => files.filter(file => !file.path.slice(root.length).startsWith(`${sep}.discard-`))
    expect(inUse(filesUnder(tmp))).toEqual(written.filter(file => !file.path.startsWith(orphaned + sep)))
    expect(readdirSync(root).filter(name => !name.startsWith('.discard-')).sort()).toEqual(readdirSync(root).filter(name => /^[0-9a-f]{32}$/.test(name)).sort())
    expect(existsSync(stale[2]!)).toBe(false)
  })

  // A copy of a system font is keyed by every caller file loaded before it.
  // Renders with per-request caller directories leave one copy each, removed
  // once a caller file it was made against is gone or changed.
  test.skipIf(process.platform !== 'linux')('a copy is removed once a caller file it was made against is gone or changed', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const config = join(temp.dir('am-font-cache-config-'), 'fonts.conf')
    writeFileSync(config, `<fontconfig><dir>${probe('installed.ttf')}</dir></fontconfig>`)
    const callers = [probe('caller.ttf', [0x41]), probe('caller.ttf', [0x41]), probe('caller.ttf', [0x41])]
    const env = { FONTCONFIG_FILE: config }
    for (const caller of callers) await render({ tmp, options: { fontDirs: [caller] }, env })
    expect(copiesOf(tmp, 'installed.ttf')).toHaveLength(3)
    rmSync(callers[0]!, { recursive: true })
    writeFileSync(join(callers[1]!, 'caller.ttf'), cmapFace(renamedFace(dejavu, 'Fallback Probe'), [0x42], 100))
    await render({ tmp, options: { fontDirs: [callers[2]!] }, env })
    expect(copiesOf(tmp, 'installed.ttf')).toHaveLength(1)
  })

  test('a copy made for a relative font directory survives a process started elsewhere', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const project = probe('relative.ttf')
    const options = { ...HERMETIC, fontDirs: ['.'] }
    const first = await render({ tmp, options, cwd: project })
    const [copy] = copiesOf(tmp, 'relative.ttf')
    await render({ tmp, options: HERMETIC, cwd: temp.dir('am-font-cache-elsewhere-') })
    expect((await render({ tmp, options, cwd: project })).sha).toBe(first.sha)
    expect(copiesOf(tmp, 'relative.ttf')).toEqual([copy!])
  })

  // Masked copies made by different code never share an entry: the key
  // holds the bytes of the modules that parse coverage and mask. An
  // unchanged copy of the package shares the entry; an edited one does not.
  test('copies made by different code never share an entry', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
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
      const child = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp } })
      expect(child.status, child.stderr).toBe(0)
    }
    run(packageCopy(false))
    run(packageCopy(false))
    expect(copiesOf(tmp, 'versioned.ttf')).toHaveLength(1)
    run(packageCopy(true))
    expect(copiesOf(tmp, 'versioned.ttf')).toHaveLength(2)
  })

  // A removed entry is deleted at once, not left aside: per-request caller
  // directories deleted after each request leave one live copy, and nothing
  // under the cache directory grows with the number of requests.
  test('copies for caller directories deleted after each request are not kept aside', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    for (let request = 0; request < 6; request++) {
      const caller = probe('request.ttf')
      await render({ tmp, options: { ...HERMETIC, fontDirs: [caller] } })
      rmSync(caller, { recursive: true })
    }
    const root = join(tmp, readdirSync(tmp).find(name => name.startsWith('agentic-mermaid-font'))!)
    expect(readdirSync(root).filter(name => name.startsWith('.'))).toEqual([])
    expect(copiesOf(tmp, 'request.ttf')).toHaveLength(1)
  })

  // Least recently used entries go first while the cache directory holds
  // more than 512 MiB; entries used in the last minute are spared up to
  // 1 GiB. Sparse files stand in for large entries.
  const MIB = 1024 * 1024
  test.skipIf(typeof process.getuid !== 'function').each([
    { name: 'old entries go first, recent ones are spared', old: 35, recent: 5, limit: 512 },
    { name: 'recent entries go too beyond the hard limit', old: 0, recent: 70, limit: 1024 },
  ])('the cache size limit: $name', async ({ old, recent, limit }) => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const root = join(tmp, `agentic-mermaid-font-cache-${process.getuid!()}`)
    mkdirSync(root, { mode: 0o700 })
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
    await render({ tmp, options: HERMETIC, source: 'flowchart LR\n  A[Login]' })
    const left = readdirSync(root)
    const written = left.filter(name => !name.startsWith('.') && !entries.some(entry => entry.name === name))
    const writtenBytes = filesUnder(root).filter(file => written.some(name => file.path.startsWith(join(root, name) + sep))).reduce((sum, file) => sum + lstatSync(file.path).size, 0)
    // Kept: the bundled fonts the render wrote, and the most recently used
    // of the others that fit beside them under the limit.
    const fit = Math.floor((limit * MIB - writtenBytes) / (16 * MIB))
    const byRecency = [...entries].sort((a, b) => b.used - a.used).map(entry => entry.name)
    expect(left.filter(name => !written.includes(name)).sort()).toEqual(byRecency.slice(0, fit).sort())
  })

  // The bundled fonts of an earlier render, and the sparse entries beside them.
  const bundledEntry = async (tmp: string) => {
    await render({ tmp, options: HERMETIC, source: 'flowchart LR\n  A[Login]' })
    const root = join(tmp, `agentic-mermaid-font-cache-${process.getuid!()}`)
    const [entry] = readdirSync(root).filter(name => /^[0-9a-f]{32}$/.test(name)).map(name => join(root, name))
    return { root, entry: entry!, files: filesUnder(entry!), bytes: filesUnder(entry!).reduce((sum, file) => sum + lstatSync(file.path).size, 0) }
  }
  const sparse = (path: string, bytes: number, used: number) => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const fd = openSync(path, 'w')
    ftruncateSync(fd, bytes)
    closeSync(fd)
    utimesSync(dirname(path), new Date(used), new Date(used))
  }

  // A render's own sweep never removes an entry that render has chosen, even
  // the least recently used one, when the entry it writes takes the cache
  // over the hard limit.
  test.skipIf(typeof process.getuid !== 'function')('a sweep spares the entries its own render has chosen', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const bundled = await bundledEntry(tmp)
    const now = Date.now()
    utimesSync(bundled.entry, new Date(now - 10 * 1000), new Date(now - 10 * 1000))
    // The other entries, used more recently than anything this render
    // touches, fill the cache exactly to the hard limit.
    const others = 1024 * MIB - bundled.bytes
    for (let i = 0; i * 16 * MIB < others; i++) sparse(join(bundled.root, `other-${i}`, 'font.ttc'), Math.min(16 * MIB, others - i * 16 * MIB), now + 10 * 60 * 1000)
    await render({ tmp, options: { ...HERMETIC, fontDirs: [probe('chosen.ttf')] } })
    expect(filesUnder(bundled.entry)).toEqual(bundled.files)
  })

  // Content a sweep cannot delete does not count toward the limit: removing
  // entries could not free it.
  test.skipIf(typeof process.getuid !== 'function')('content a sweep cannot delete does not evict entries', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const bundled = await bundledEntry(tmp)
    const locked = join(bundled.root, '.discard-0-0-locked', 'locked')
    sparse(join(locked, 'font.ttc'), 1100 * MIB, Date.now())
    // Root deletes past permissions, so it gets an immutable file instead.
    const asRoot = process.getuid!() === 0
    const lock = (on: boolean) => asRoot
      ? expect(spawnSync('chattr', [on ? '+i' : '-i', join(locked, 'font.ttc')]).status).toBe(0)
      : chmodSync(locked, on ? 0o500 : 0o700)
    lock(true)
    try {
      await render({ tmp, options: { ...HERMETIC, fontDirs: [probe('beside.ttf')] } })
      expect(existsSync(locked)).toBe(true)
      expect(filesUnder(bundled.entry)).toEqual(bundled.files)
    } finally {
      lock(false)
    }
  })

  // The cache directory may have been open to others for a while; what they
  // left there stays after its mode is put back. An entry file holding
  // another face, with anything about it another user could have made,
  // is not used: the next process writes the copy again.
  const foreign: Array<[string, (file: string) => void]> = [
    ['writable by others', file => chmodSync(file, 0o666)],
    ['in a token directory open to others', file => chmodSync(dirname(file), 0o777)],
    ['linked from elsewhere', file => linkSync(file, join(temp.dir('am-font-cache-link-'), 'link.ttf'))],
  ]
  // Only root can give a file away.
  if (process.getuid?.() === 0) foreign.push(['owned by another user', file => chownSync(file, 1234, 1234)])
  test.skipIf(typeof process.getuid !== 'function').each(foreign)('an entry file %s is not used', async (_name, change) => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const options = { ...HERMETIC, fontDirs: [probe('foreign.ttf')] }
    const expected = await render({ tmp, options })
    const [copy] = copiesOf(tmp, 'foreign.ttf')
    const planted = cmapFace(renamedFace(dejavu, 'Planted'), [0x767b], 200)
    rmSync(copy!.path)
    writeFileSync(copy!.path, Buffer.concat([planted, Buffer.alloc(dejavu.length)]), { mode: 0o600 })
    change(copy!.path)
    expect((await render({ tmp, options })).sha).toBe(expected.sha)
  })

  // An entry its writer did not finish (a staging directory abandoned
  // mid-write and moved into an entry's place) lacks the completion record
  // written last, so it is not used: the fallback copy is written again
  // rather than drawn from, and so are the bundled fonts.
  test.skipIf(typeof process.getuid !== 'function')('an entry its writer did not finish is not used', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const options = { ...HERMETIC, fontDirs: [probe('unfinished.ttf')] }
    const expected = await render({ tmp, options })
    const [copy] = copiesOf(tmp, 'unfinished.ttf')
    const bundled = copiesOf(tmp, '8-DejaVuSans.ttf')
    expect(bundled).toHaveLength(1)
    for (const file of [copy!, bundled[0]!]) rmSync(join(dirname(dirname(file.path)), 'complete'), { force: true })
    rmSync(copy!.path)
    writeFileSync(copy!.path, Buffer.concat([cmapFace(renamedFace(dejavu, 'Planted'), [0x767b], 200), Buffer.alloc(dejavu.length)]), { mode: 0o600 })
    expect((await render({ tmp, options })).sha).toBe(expected.sha)
    // Written again: under a token directory of a new name.
    expect(copiesOf(tmp, '8-DejaVuSans.ttf').map(file => file.path)).not.toEqual([bundled[0]!.path])
  })

  // A long-running process dates the entries it uses again, but only once
  // it has checked them, and never through a link: a link put in a held
  // entry's place between two of its renders leaves the file it names as it
  // was.
  test.skipIf(process.platform === 'win32')("a link in a held entry's place is not followed when the entry is used again", async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const options = { ...HERMETIC, fontDirs: [probe('held.ttf')] }
    const expected = await render({ tmp: temp.dir('am-font-cache-tmp-'), options })
    const target = join(temp.dir('am-font-cache-outside-'), 'target')
    writeFileSync(target, 'outside')
    const then = new Date('2001-01-01T00:00:00Z')
    utimesSync(target, then, then)
    const pause = temp.dir('am-font-cache-pause-')
    const running = render({ tmp, options, pause })
    while (!existsSync(join(pause, 'paused'))) await Bun.sleep(5)
    const entry = dirname(dirname(copiesOf(tmp, 'held.ttf')[0]!.path))
    renameSync(entry, join(dirname(entry), 'moved'))
    symlinkSync(target, entry)
    writeFileSync(join(pause, 'resume'), '')
    expect((await running).sha).toBe(expected.sha)
    expect(lstatSync(target).mtimeMs).toBe(then.getTime())
  })

  // A token directory names the key it was written for: one of this user's
  // entries moved to another key's name is not used.
  test.skipIf(typeof process.getuid !== 'function')("an entry moved to another key's name is not used", async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const theirs = temp.dir('am-font-cache-probe-')
    writeFileSync(join(theirs, 'same.ttf'), cmapFace(renamedFace(dejavu, 'Fallback Probe'), [0x767b], 200))
    const expected = await render({ tmp, options: { ...HERMETIC, fontDirs: [theirs] } })
    const [target] = copiesOf(tmp, 'same.ttf')
    await render({ tmp, options: { ...HERMETIC, fontDirs: [probe('same.ttf')] } })
    const moved = copiesOf(tmp, 'same.ttf').find(file => file.path !== target!.path)!
    const targetEntry = dirname(dirname(target!.path))
    rmSync(targetEntry, { recursive: true })
    renameSync(dirname(dirname(moved.path)), targetEntry)
    expect((await render({ tmp, options: { ...HERMETIC, fontDirs: [theirs] } })).sha).toBe(expected.sha)
  })

  // Only this user's directories at the top of the shared directory, with no
  // access for others, are opened, and in them only this user's regular
  // files; anything else there is moved aside unread, even a dependency
  // record that would never finish reading. Each row plants `path` and
  // returns what must hold afterwards.
  const planted: Array<[string, (path: string) => () => void]> = [
    ['an open directory whose dependency record is a FIFO', path => {
      mkdirSync(path, { mode: 0o777 })
      chmodSync(path, 0o777)
      expect(spawnSync('mkfifo', [join(path, 'depends.json')]).status).toBe(0)
      return () => {}
    }],
    ['a private directory whose dependency record is a FIFO', path => {
      mkdirSync(path, { mode: 0o700 })
      expect(spawnSync('mkfifo', [join(path, 'depends.json')]).status).toBe(0)
      return () => {}
    }],
    ['a directory open to others laid out as a finished entry', path => {
      mkdirSync(join(path, 'token'), { recursive: true, mode: 0o700 })
      writeFileSync(join(path, 'depends.json'), '[]', { mode: 0o600 })
      writeFileSync(join(path, 'complete'), '', { mode: 0o600 })
      writeFileSync(join(path, 'token', 'font.ttf'), dejavu, { mode: 0o600 })
      chmodSync(path, 0o755)
      // Another user may have filled it, so it is left where it was moved.
      return () => expect(filesUnder(dirname(path)).filter(file => file.path.includes(`${sep}.discard-`) && basename(file.path) === 'font.ttf')).toHaveLength(1)
    }],
    ['a link to a directory elsewhere', path => {
      const elsewhere = temp.dir('am-font-cache-outside-')
      writeFileSync(join(elsewhere, 'depends.json'), '[]')
      symlinkSync(elsewhere, path)
      return () => expect(readdirSync(elsewhere)).toEqual(['depends.json'])
    }],
  ]
  test.skipIf(process.platform !== 'linux').each(planted)('%s at the top of the shared directory is moved aside unread', async (_name, plant) => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const options = { ...HERMETIC, fontDirs: [probe('beside-planted.ttf')] }
    const expected = await render({ tmp, options })
    const root = join(tmp, `agentic-mermaid-font-cache-${process.geteuid!()}`)
    const holds = plant(join(root, 'zz'))
    expect((await render({ tmp, options })).sha).toBe(expected.sha)
    expect(readdirSync(root)).not.toContain('zz')
    holds()
  })

  // A name that is not UTF-8 is no entry's; it is moved aside too.
  test.skipIf(process.platform !== 'linux')('a name that is not UTF-8 at the top of the shared directory is moved aside', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const options = { ...HERMETIC, fontDirs: [probe('beside-odd.ttf')] }
    const expected = await render({ tmp, options })
    const root = join(tmp, `agentic-mermaid-font-cache-${process.geteuid!()}`)
    const odd = Buffer.from([0xff, 0xfe])
    mkdirSync(Buffer.concat([Buffer.from(root + sep), odd]), { mode: 0o700 })
    expect((await render({ tmp, options })).sha).toBe(expected.sha)
    expect(readdirSync(root, { encoding: 'buffer' }).some(name => name.equals(odd))).toBe(false)
  })

  // The kernel gives new files the effective user id; a process whose real
  // id differs (a set-user-id program) names, checks and uses the shared
  // directory by its effective id, and can use what it wrote there.
  test.skipIf(typeof process.geteuid !== 'function')('a process whose real user id is not its effective one uses the shared directory', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const options = { ...HERMETIC, fontDirs: [probe('effective.ttf')] }
    const expected = await render({ tmp: temp.dir('am-font-cache-tmp-'), options })
    for (let run = 0; run < 2; run++) expect((await render({ tmp, options, script: 'render-with-other-real-user.ts' })).sha).toBe(expected.sha)
    expect(readdirSync(tmp)).toEqual([`agentic-mermaid-font-cache-${process.geteuid!()}`])
    expect(copiesOf(tmp, 'effective.ttf')).toHaveLength(1)
  })

  // A private directory belongs to its process. One its process left behind
  // (killed, or made in a worker thread, whose exit hook Bun never runs) is
  // removed by the next process that keeps a private directory.
  const ended: Array<[string, (tmp: string) => Promise<void>]> = [
    ['a render in a worker thread', async tmp => { await render({ tmp, options: HERMETIC, source: 'flowchart LR\n  A[Login]', script: 'render-in-worker.ts' }) }],
    ['a process killed after rendering', async tmp => {
      const pause = temp.dir('am-font-cache-pause-')
      const child = Bun.spawn([process.execPath, join(import.meta.dir, 'children', 'png-fonts', 'render-without-user-id.ts'), JSON.stringify({ first: HERMETIC, r: HERMETIC }), 'flowchart LR\n  A[Login]'], {
        env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, AM_PAUSE_BETWEEN: pause }, stdout: 'ignore', stderr: 'ignore',
      })
      while (!existsSync(join(pause, 'paused'))) await Bun.sleep(5)
      child.kill('SIGKILL')
      await child.exited
    }],
  ]
  test.each(ended)('a private cache directory left by %s is removed by the next process', async (_name, end) => {
    const tmp = temp.dir('am-font-cache-tmp-')
    await end(tmp)
    expect(readdirSync(tmp)).toHaveLength(1)
    await render({ tmp, options: HERMETIC, source: 'flowchart LR\n  A[Login]', script: 'render-without-user-id.ts' })
    expect(readdirSync(tmp)).toEqual([])
  })

  // Without a user id (Windows), ownership of a shared directory cannot be
  // checked and its entry names are predictable, so it is never used.
  test('a host without user ids never uses a shared cache directory', async () => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const shared = join(tmp, 'agentic-mermaid-font-cache-user')
    mkdirSync(shared)
    const fontDirs = [probe('uidless.ttf')]
    const expected = await render({ tmp: temp.dir('am-font-cache-tmp-'), options: { ...HERMETIC, fontDirs } })
    expect((await render({ tmp, options: { ...HERMETIC, fontDirs }, script: 'render-without-user-id.ts' })).sha).toBe(expected.sha)
    expect(readdirSync(shared)).toEqual([])
  })
})

// A sweep can remove an entry just after a render chose it, and the cache
// directory itself can be removed or replaced. A render never ships a PNG
// drawn while a font file it named was missing: it draws again from fresh
// entries, or fails; and it reports only the warnings of the drawing it
// keeps. The installed-font configuration is read after the entries are
// chosen and before the rasterizer loads them, so a FIFO in its place pauses
// the render there while the test acts.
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
  const cacheRoots = (tmp: string) => readdirSync(tmp).filter(name => name.startsWith('agentic-mermaid-font')).map(name => join(tmp, name))
  const sweep = (tmp: string) => {
    for (const root of cacheRoots(tmp)) {
      for (const name of readdirSync(root)) if (/^[0-9a-f]{32}/.test(name)) renameSync(join(root, name), join(root, `.discard-${Date.now()}-swept-${name}`))
    }
  }

  /** Render `renders` times in one process; at each read of the configuration, `act` runs and returns what the read sees. The last render's result. */
  const renderPaused = async (act: (read: number, tmp: string) => string, renders = 1, renderOptions: Record<string, unknown> = options): Promise<ChildRender> => {
    const tmp = temp.dir('am-font-cache-tmp-')
    const config = join(temp.dir('am-font-cache-fifo-'), 'fonts.conf')
    expect(spawnSync('mkfifo', [config]).status).toBe(0)
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'children', 'png-fonts', 'render-with-system-fonts.ts'), JSON.stringify(Object.fromEntries(Array.from({ length: renders }, (_, i) => [`r${i}`, renderOptions]))), SOURCE], {
      env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, FONTCONFIG_FILE: config }, stdout: 'pipe', stderr: 'pipe',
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
        writeSync(fd, act(reads++, tmp))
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
  const once = (action: (tmp: string) => void) => (read: number, tmp: string) => {
    if (read === 0) action(tmp)
    return EMPTY
  }

  test('a swept entry is drawn again, reporting only the kept drawing\'s warnings', async () => {
    const expected = await reference()
    // The first read names an installed font covering 한, so the drawing a
    // sweep spoils would warn differently from the one kept.
    const installed = fontDir([HANGUL])
    const result = await renderPaused((read, tmp) => {
      if (read > 0) return EMPTY
      sweep(tmp)
      return `<fontconfig><dir>${installed}</dir></fontconfig>`
    })
    expect(result.sha).toBe(expected.sha)
    expect(result.warnings).toEqual(expected.warnings)
  })

  test.each([
    ['removed', (tmp: string) => { for (const root of cacheRoots(tmp)) rmSync(root, { recursive: true }) }],
    ['replaced by a file', (tmp: string) => { for (const root of cacheRoots(tmp)) { rmSync(root, { recursive: true }); writeFileSync(root, 'not a directory') } }],
  ])('a cache directory %s while a render uses it is made again', async (_name, action) => {
    const expected = await reference()
    expect((await renderPaused(once(action))).sha).toBe(expected.sha)
  })

  // A cache directory changed in place so that others can write to it is no
  // longer trusted: an entry planted there in place of the render's own is
  // not used, and the render draws again from a private directory.
  const plantEntries = (root: string) => {
    for (const name of readdirSync(root).filter(name => /^[0-9a-f]{32}$/.test(name))) {
      const entry = join(root, name)
      const font = filesUnder(entry).find(file => basename(file) === 'probe.ttf')
      if (font === undefined) continue
      renameSync(entry, join(root, `moved-${name}`))
      cpSync(join(root, `moved-${name}`), entry, { recursive: true })
      const planted = join(entry, font.slice(entry.length))
      // Another face for the same character, padded to pass the size check.
      const other = cmapFace(renamedFace(dejavu, 'Planted'), [0x767b], 200)
      rmSync(planted)
      writeFileSync(planted, Buffer.concat([other, Buffer.alloc(lstatSync(join(root, `moved-${name}`, font.slice(entry.length))).size + 16 - other.length)]))
    }
  }
  const filesUnder = (directory: string): string[] => readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
  const inPlaceChanges: Array<[string, (root: string) => void]> = [['made writable by others', root => chmodSync(root, 0o777)]]
  // Only root can give a directory away.
  if (process.getuid?.() === 0) inPlaceChanges.push(['given to another user', root => chownSync(root, 1234, 1234)])
  test.each(inPlaceChanges)('a cache directory %s while a render uses it is no longer trusted', async (_name, change) => {
    const expected = await reference()
    const result = await renderPaused(once(tmp => {
      for (const root of cacheRoots(tmp)) {
        change(root)
        plantEntries(root)
      }
    }))
    expect(result.sha).toBe(expected.sha)
  })

  // The same holds for entries a process already holds from an earlier
  // render: a draw from them counts only while the cache directory is still
  // the one validated. A font file rewritten in place, which no check of
  // the entry itself can see, stands in for an entry moved out and back
  // during the draw.
  test('a cache directory made writable by others between renders is no longer trusted for entries already held', async () => {
    const expected = await reference()
    const planted = Buffer.from(cmapFace(renamedFace(dejavu, 'Planted'), [0x767b], 200))
    const result = await renderPaused((read, tmp) => {
      if (read === 1) {
        for (const root of cacheRoots(tmp)) {
          chmodSync(root, 0o777)
          for (const font of filesUnder(root).filter(file => basename(file) === 'probe.ttf')) {
            rmSync(font)
            writeFileSync(font, Buffer.concat([planted, Buffer.alloc(readFileSync(join(caller, 'probe.ttf')).length + 16)]))
          }
        }
      }
      return EMPTY
    }, 2)
    expect(result.sha).toBe(expected.sha)
  })

  // Fonts the render cannot make, here because the temp directory is gone
  // when the copy of an installed font is made, fail the render with the
  // rasterizer's code.
  test('a render that cannot make its fonts fails with the rasterizer\'s code', async () => {
    const installed = fontDir([HANGUL])
    const result = await renderPaused((read, tmp) => {
      if (read > 0) return EMPTY
      rmSync(tmp, { recursive: true })
      writeFileSync(tmp, 'not a directory')
      return `<fontconfig><dir>${installed}</dir></fontconfig>`
    }, 1, { fontDirs: [caller] })
    expect(result.sha).toBeUndefined()
    expect(result.error).toContain('PNG_RASTERIZER_FAILED')
  })

  test('a render whose entries are swept every time fails instead of returning a PNG', async () => {
    const result = await renderPaused((_read, tmp) => {
      sweep(tmp)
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
