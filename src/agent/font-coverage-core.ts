// Runtime-neutral sfnt cmap coverage used by both Node and workerd PNG paths.
import { decodeXML } from 'entities'
import { graphemes } from '../shared/graphemes.ts'

/** The file this module's code was loaded from; Node hosts hash it to tell
 * apart masked copies made by different versions of this code. */
export const FONT_COVERAGE_CORE_MODULE_URL = import.meta.url

/** One loaded face as the pinned rasterizer sees it. */
export interface CoverageFace {
  /** The cmap maps the scalar, so font fallback may select this face for it. */
  maps(codepoint: number): boolean
  /** The face also has ink for it (or it is whitespace, which needs none). */
  draws(codepoint: number): boolean
}

/** Coverage held as scalar ranges, without the font's bytes. */
export interface CompactCoverageFace extends CoverageFace { readonly retainedBytes: number }

interface CmapLookup {
  glyph(codepoint: number): number
  /** Inclusive scalar ranges this subtable may map; callers re-check glyph(). */
  ranges(): Iterable<readonly [number, number]>
}

interface SfntFace extends CoverageFace { readonly lookups: readonly CmapLookup[] }

const CMAP = 0x636d6170
const GLYF = 0x676c7966
const LOCA = 0x6c6f6361
const HEAD = 0x68656164
const MAXP = 0x6d617870
const CFF = 0x43464620
const CFF2 = 0x43464632
const NAME = 0x6e616d65
const TTCF = 0x74746366
const OTTO = 0x4f54544f
const TRUE = 0x74727565

function parseFont(bytes: Uint8Array): SfntFace[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  try {
    if (view.getUint32(0) === TTCF) {
      const faces: SfntFace[] = []
      for (let i = 0; i < view.getUint32(8); i++) {
        const face = parseSfnt(view, view.getUint32(12 + i * 4))
        if (face) faces.push(face)
      }
      return faces
    }
    const face = parseSfnt(view, 0)
    return face ? [face] : []
  } catch {
    return []
  }
}

function parseSfnt(view: DataView, base: number): SfntFace | undefined {
  const version = view.getUint32(base)
  if (version !== 0x00010000 && version !== OTTO && version !== TRUE) return undefined
  const tables = new Map<number, number>()
  for (let i = 0; i < view.getUint16(base + 4); i++) {
    const record = base + 12 + i * 16
    tables.set(view.getUint32(record), view.getUint32(record + 8))
  }
  const cmap = tables.get(CMAP)
  if (cmap === undefined) return undefined
  const lookups = parseCmap(view, cmap)
  if (lookups.length === 0) return undefined
  const drawable = outlineCheck(view, tables)
  return {
    lookups,
    maps: codepoint => lookups.some(lookup => lookup.glyph(codepoint) !== 0),
    draws(codepoint) {
      for (const lookup of lookups) {
        const glyph = lookup.glyph(codepoint)
        // Whitespace draws no ink, so an empty glyph still covers it.
        if (glyph !== 0 && (drawable(glyph) || isWhitespace(codepoint))) return true
      }
      return false
    },
  }
}

/**
 * resvg 2.6.2 paints glyph outlines only. A cmap entry whose glyph has no
 * TrueType or CFF outline (color-bitmap CBDT/sbix emoji faces, empty COLR base
 * glyphs) rasterizes as nothing, so it must not count as coverage.
 */
function outlineCheck(view: DataView, tables: ReadonlyMap<number, number>): (glyph: number) => boolean {
  const maxp = tables.get(MAXP)
  const glyphCount = maxp === undefined ? 0x10000 : view.getUint16(maxp + 4)
  const glyf = tables.get(GLYF)
  const loca = tables.get(LOCA)
  const head = tables.get(HEAD)
  if (glyf !== undefined && loca !== undefined && head !== undefined) {
    const long = view.getInt16(head + 50) === 1
    const offset = (index: number) => long ? view.getUint32(loca + index * 4) : view.getUint16(loca + index * 2) * 2
    return glyph => glyph < glyphCount && offset(glyph + 1) > offset(glyph)
  }
  if (tables.has(CFF) || tables.has(CFF2)) return glyph => glyph < glyphCount
  return () => false
}

function parseCmap(view: DataView, offset: number): CmapLookup[] {
  const lookups: CmapLookup[] = []
  const count = view.getUint16(offset + 2)
  for (let i = 0; i < count; i++) {
    const record = offset + 4 + i * 8
    const platform = view.getUint16(record)
    const encoding = view.getUint16(record + 2)
    if (!(platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) continue
    const subtable = offset + view.getUint32(record + 4)
    const format = view.getUint16(subtable)
    if (format === 4) lookups.push(format4(view, subtable))
    else if (format === 12) lookups.push(format12(view, subtable))
    else if (format === 6) lookups.push(format6(view, subtable))
    else if (format === 0) lookups.push(format0(view, subtable))
  }
  return lookups
}

function format4(view: DataView, subtable: number): CmapLookup {
  const count = view.getUint16(subtable + 6) / 2
  const ends = subtable + 14
  const starts = ends + count * 2 + 2
  const deltas = starts + count * 2
  const offsets = deltas + count * 2
  return {
    glyph(codepoint) {
      if (codepoint > 0xffff) return 0
      let low = 0, high = count - 1
      while (low < high) {
        const mid = (low + high) >> 1
        if (view.getUint16(ends + mid * 2) < codepoint) low = mid + 1
        else high = mid
      }
      if (view.getUint16(starts + low * 2) > codepoint || codepoint === 0xffff) return 0
      const rangeOffset = view.getUint16(offsets + low * 2)
      if (rangeOffset === 0) return (codepoint + view.getInt16(deltas + low * 2)) & 0xffff
      const glyphOffset = offsets + low * 2 + rangeOffset + (codepoint - view.getUint16(starts + low * 2)) * 2
      if (glyphOffset + 2 > view.byteLength) return 0
      const glyph = view.getUint16(glyphOffset)
      return glyph === 0 ? 0 : (glyph + view.getInt16(deltas + low * 2)) & 0xffff
    },
    *ranges() {
      for (let i = 0; i < count; i++) yield [view.getUint16(starts + i * 2), view.getUint16(ends + i * 2)] as const
    },
  }
}

function format12(view: DataView, subtable: number): CmapLookup {
  const count = view.getUint32(subtable + 12)
  const groups = subtable + 16
  return {
    glyph(codepoint) {
      let low = 0, high = count - 1
      while (low <= high) {
        const mid = (low + high) >> 1
        const at = groups + mid * 12
        if (codepoint < view.getUint32(at)) high = mid - 1
        else if (codepoint > view.getUint32(at + 4)) low = mid + 1
        else return view.getUint32(at + 8) + codepoint - view.getUint32(at)
      }
      return 0
    },
    *ranges() {
      for (let i = 0; i < count; i++) {
        const at = groups + i * 12
        yield [view.getUint32(at), Math.min(view.getUint32(at + 4), 0x10ffff)] as const
      }
    },
  }
}

function format6(view: DataView, subtable: number): CmapLookup {
  const first = view.getUint16(subtable + 6)
  const count = view.getUint16(subtable + 8)
  return {
    glyph: codepoint => codepoint >= first && codepoint < first + count ? view.getUint16(subtable + 10 + (codepoint - first) * 2) : 0,
    *ranges() { if (count > 0) yield [first, first + count - 1] as const },
  }
}

function format0(view: DataView, subtable: number): CmapLookup {
  return {
    glyph: codepoint => codepoint < 256 ? view.getUint8(subtable + 6 + codepoint) : 0,
    *ranges() { yield [0, 255] as const },
  }
}

function isWhitespace(codepoint: number): boolean {
  return /\s/u.test(String.fromCodePoint(codepoint))
}

/** Parse every face of a font file into drawable-coverage lookups. */
export function parseCoverageFaces(bytes: Uint8Array): CoverageFace[] {
  return parseFont(bytes)
}

/**
 * Parse a font file and snapshot each face's drawable coverage as sorted
 * scalar ranges, so a host can cache coverage without retaining font bytes.
 */
export function parseCompactCoverageFaces(bytes: Uint8Array): CompactCoverageFace[] {
  return parseFont(bytes).map(compactCoverageFace)
}

function compactCoverageFace(face: SfntFace): CompactCoverageFace {
  // Visit each candidate scalar once, in ascending order, across every
  // subtable's (possibly overlapping) declared ranges.
  const candidates = face.lookups.flatMap(lookup => [...lookup.ranges()]).sort((a, b) => a[0] - b[0])
  const mapped = new RangeBuilder()
  const drawn = new RangeBuilder()
  let next = 0
  for (const [start, end] of candidates) {
    for (let codepoint = Math.max(start, next); codepoint <= end; codepoint++) {
      if (!face.maps(codepoint)) continue
      mapped.add(codepoint)
      if (face.draws(codepoint)) drawn.add(codepoint)
    }
    next = Math.max(next, end + 1)
  }
  const draws = drawn.lookup(), shared = mapped.equals(drawn)
  return { maps: shared ? draws : mapped.lookup(), draws, retainedBytes: drawn.byteLength + (shared ? 0 : mapped.byteLength) }
}

class RangeBuilder {
  readonly #bounds: number[] = []

  add(codepoint: number): void {
    const last = this.#bounds.length - 1
    if (last > 0 && this.#bounds[last] === codepoint - 1) this.#bounds[last] = codepoint
    else this.#bounds.push(codepoint, codepoint)
  }

  equals(other: RangeBuilder): boolean {
    return this.#bounds.length === other.#bounds.length && this.#bounds.every((value, index) => value === other.#bounds[index])
  }

  /** Bytes of the ranges `lookup` keeps. */
  get byteLength(): number { return this.#bounds.length * Uint32Array.BYTES_PER_ELEMENT }

  lookup(): (codepoint: number) => boolean {
    const ranges = Uint32Array.from(this.#bounds)
    return codepoint => {
      let low = 0, high = ranges.length / 2 - 1
      while (low <= high) {
        const mid = (low + high) >> 1
        if (codepoint < ranges[mid * 2]!) high = mid - 1
        else if (codepoint > ranges[mid * 2 + 1]!) low = mid + 1
        else return true
      }
      return false
    }
  }
}

export function extractSvgTextContent(svg: string): string {
  let text = ''
  for (const match of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) text += match[1]!.replace(/<[^>]*>/g, '')
  return decodeXML(text)
}

function ignorable(codepoint: number): boolean {
  return codepoint <= 0x20 || codepoint === 0x7f ||
    (codepoint >= 0x200b && codepoint <= 0x200f) || codepoint === 0x2028 || codepoint === 0x2029 ||
    (codepoint >= 0xfe00 && codepoint <= 0xfe0f) || codepoint === 0xfeff
}

function script(codepoint: number): string {
  if ((codepoint >= 0x2e80 && codepoint <= 0x9fff) || (codepoint >= 0xac00 && codepoint <= 0xd7ff) || (codepoint >= 0xf900 && codepoint <= 0xfaff) || (codepoint >= 0x20000 && codepoint <= 0x3ffff)) return 'CJK'
  if ((codepoint >= 0x2600 && codepoint <= 0x27bf) || (codepoint >= 0x1f000 && codepoint <= 0x1faff)) return 'emoji'
  if (codepoint >= 0x0590 && codepoint <= 0x05ff) return 'Hebrew'
  if (codepoint >= 0x0600 && codepoint <= 0x077f) return 'Arabic'
  if (codepoint >= 0x0900 && codepoint <= 0x097f) return 'Devanagari'
  return 'other'
}

export interface UncoveredScript { script: string; chars: string[] }

/**
 * Faces in rasterizer load order. Fallback takes the first loaded face whose
 * cmap maps a scalar, so a scalar is drawn only if that face has ink for it.
 * Faces within one tier have no reproducible relative order (one recursively
 * scanned directory), so every mapping face in the first mapping tier must
 * draw it.
 */
export type CoverageFaceTiers = readonly (readonly CoverageFace[])[]

/** Whether the rasterizer's fallback over `tiers` draws a scalar. */
function fallbackDrawer(tiers: CoverageFaceTiers): (codepoint: number) => boolean {
  const fallbackDraws = new Map<number, boolean>()
  return codepoint => {
    let drawn = fallbackDraws.get(codepoint)
    if (drawn === undefined) {
      drawn = false
      for (const tier of tiers) {
        const mapping = tier.filter(face => face.maps(codepoint))
        if (mapping.length === 0) continue
        drawn = mapping.every(face => face.draws(codepoint))
        break
      }
      fallbackDraws.set(codepoint, drawn)
    }
    return drawn
  }
}

/** Require every non-format scalar in one grapheme cluster to exist in one
 * face. This avoids incorrectly certifying a cluster by unioning unrelated
 * fallback faces. ZWJ/combining clusters remain conservatively unverified.
 * Returns each unverified cluster's non-format scalars. */
function findUncoveredClusters(svg: string, tiers: CoverageFaceTiers): number[][] {
  const drawnByFallback = fallbackDrawer(tiers)
  const uncovered: number[][] = []
  for (const cluster of graphemes(extractSvgTextContent(svg))) {
    const codepoints = [...cluster].map(char => char.codePointAt(0)!).filter(codepoint => !ignorable(codepoint))
    if (codepoints.length === 0) continue
    const oneFaceCovers = codepoints.every(drawnByFallback)
      && tiers.some(tier => tier.some(face => codepoints.every(codepoint => face.draws(codepoint))))
    // Variation selectors (VS16 after an emoji) only pick a presentation; the
    // shaper hides them, so they leave the cluster as certain as its base.
    const shapingUncertain = cluster.includes('\u200d') || /\p{Mark}/u.test(cluster.replace(/[\ufe00-\ufe0f]/gu, ''))
    if (!oneFaceCovers || shapingUncertain) uncovered.push(codepoints)
  }
  return uncovered
}

export function findUncoveredScriptsFromFaceTiers(svg: string, tiers: CoverageFaceTiers): UncoveredScript[] {
  const byScript = new Map<string, Set<number>>()
  for (const codepoints of findUncoveredClusters(svg, tiers)) {
    for (const codepoint of codepoints) {
      const bucket = byScript.get(script(codepoint)) ?? new Set<number>()
      bucket.add(codepoint)
      byScript.set(script(codepoint), bucket)
    }
  }
  return [...byScript].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([name, values]) => ({
    script: name,
    chars: [...values].sort((a, b) => a - b).map(codepoint => String.fromCodePoint(codepoint)),
  }))
}

/** The text's drawable scalars that no face of `tiers` maps: the scalars
 * the rasterizer looks up a fallback face for. */
export function scalarsUnmappedBy(svg: string, tiers: CoverageFaceTiers): ReadonlySet<number> {
  const unmapped = new Set<number>()
  for (const char of extractSvgTextContent(svg)) {
    const codepoint = char.codePointAt(0)!
    if (!ignorable(codepoint) && !tiers.some(tier => tier.some(face => face.maps(codepoint)))) unmapped.add(codepoint)
  }
  return unmapped
}

/** One fallback font file: its faces in collection order. */
export interface FallbackCandidate<K> {
  readonly key: K
  readonly faces: readonly CoverageFace[]
}

/**
 * Choose fallback files to load after `tiers` for the text's scalars that no
 * loaded face maps. Files are taken greedily, the one drawing the most
 * still-needed scalars first and the earlier candidate on a tie, and are
 * returned in that load order. A file whose first face mapping a needed
 * scalar cannot draw it (a colour-bitmap emoji face) is never taken, since it
 * would shadow later files. Appended files are reached only for scalars no
 * earlier face maps, so they never change what `tiers` already decide.
 */
export function selectFallbackCandidates<K>(svg: string, tiers: CoverageFaceTiers, candidates: readonly FallbackCandidate<K>[]): K[] {
  const needed = new Set<number>()
  for (const codepoints of findUncoveredClusters(svg, tiers)) {
    for (const codepoint of codepoints) {
      if (!tiers.some(tier => tier.some(face => face.maps(codepoint)))) needed.add(codepoint)
    }
  }
  if (needed.size === 0) return []
  const firstMapping = (faces: readonly CoverageFace[], codepoint: number) => faces.find(face => face.maps(codepoint))
  const usable = candidates.filter(candidate => [...needed].every(codepoint => firstMapping(candidate.faces, codepoint)?.draws(codepoint) ?? true))
  const chosen: K[] = []
  const taken = new Set<FallbackCandidate<K>>()
  while (needed.size > 0) {
    let best: { candidate: FallbackCandidate<K>; drawn: number[] } | undefined
    for (const candidate of usable) {
      if (taken.has(candidate)) continue
      const drawn = [...needed].filter(codepoint => firstMapping(candidate.faces, codepoint) !== undefined)
      if (drawn.length > (best?.drawn.length ?? 0)) best = { candidate, drawn }
    }
    if (!best) break
    taken.add(best.candidate)
    chosen.push(best.candidate.key)
    for (const codepoint of best.drawn) needed.delete(codepoint)
  }
  return chosen
}

/** Buffers in load order; each face keeps its exact fallback position. */
export function findUncoveredScriptsFromBuffers(svg: string, fontBuffers: readonly Uint8Array[]): UncoveredScript[] {
  return findUncoveredScriptsFromFaceTiers(svg, fontBuffers.flatMap(parseFont).map(face => [face]))
}

/**
 * A copy of a fallback font file whose faces map only the scalars no face of
 * `earlier` maps. resvg 2.6.2 shapes a whole text chunk with the fallback face
 * picked for its first missing glyph and, when that face maps every glyph of
 * the chunk, keeps all of them: a CJK face that also maps Latin redrew the
 * Latin of a mixed label ("Login 登录") in its own Latin glyphs. A face that
 * maps nothing an earlier face maps can only fill the glyphs those faces
 * lack, which is what a fallback file is loaded for. The copy also names
 * every face FALLBACK_FAMILY, so it answers no family query: a diagram that
 * names the original family gets the original face, loaded after the copy,
 * with its whole map. Every other table keeps its bytes; the copy appends a
 * format 12 cmap per face and the shared name table, and points each face's
 * records at them. Undefined when the file is not a font this can rewrite.
 */
export function maskFallbackFont(bytes: Uint8Array, earlier: CoverageFaceTiers): Uint8Array | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const mappedEarlier = (codepoint: number) => earlier.some(tier => tier.some(face => face.maps(codepoint)))
  try {
    const collection = view.getUint32(0) === TTCF
    const bases = collection ? Array.from({ length: view.getUint32(8) }, (_, index) => view.getUint32(12 + index * 4)) : [0]
    const faces = bases.map(base => {
      const records = Array.from({ length: view.getUint16(base + 4) }, (_, index) => {
        const record = base + 12 + index * 16
        return { tag: view.getUint32(record), checksum: view.getUint32(record + 4), offset: view.getUint32(record + 8), length: view.getUint32(record + 12) }
      })
      const face = parseSfnt(view, base)
      return { base, records, cmap: face ? maskedCmap(face, mappedEarlier) : undefined }
    })
    if (faces.some(face => face.cmap === undefined)) return undefined
    const align = (offset: number) => (offset + 3) & ~3
    let header = collection ? 12 + bases.length * 4 : 0
    const directories = faces.map(face => { const at = header; header += 12 + face.records.length * 16; return at })
    const original = align(header)
    let end = align(original + bytes.byteLength)
    const cmaps = faces.map(face => { const at = end; end = align(end + face.cmap!.byteLength); return at })
    const names = end
    end = align(end + FALLBACK_NAME_TABLE.byteLength)
    const out = new Uint8Array(end)
    const write = new DataView(out.buffer)
    if (collection) {
      write.setUint32(0, TTCF)
      write.setUint32(4, 0x00010000)
      write.setUint32(8, bases.length)
      directories.forEach((at, index) => write.setUint32(12 + index * 4, at))
    }
    out.set(bytes, original)
    faces.forEach((face, index) => {
      const at = directories[index]!
      out.set(bytes.subarray(face.base, face.base + 12), at)
      face.records.forEach((record, k) => {
        const entry = at + 12 + k * 16
        const cmap = record.tag === CMAP, name = record.tag === NAME
        write.setUint32(entry, record.tag)
        write.setUint32(entry + 4, record.checksum)
        write.setUint32(entry + 8, cmap ? cmaps[index]! : name ? names : original + record.offset)
        write.setUint32(entry + 12, cmap ? face.cmap!.byteLength : name ? FALLBACK_NAME_TABLE.byteLength : record.length)
      })
      out.set(face.cmap!, cmaps[index]!)
    })
    out.set(FALLBACK_NAME_TABLE, names)
    return out
  } catch {
    return undefined
  }
}

/** The family every masked fallback copy claims. No diagram names it. */
export const FALLBACK_FAMILY = 'Agentic Mermaid Fallback'

/** A name table naming a face FALLBACK_FAMILY Regular (Windows, Unicode BMP, en-US). */
const FALLBACK_NAME_TABLE = ((): Uint8Array => {
  const records: Array<[number, string]> = [[1, FALLBACK_FAMILY], [2, 'Regular'], [4, FALLBACK_FAMILY], [6, FALLBACK_FAMILY.replace(/\s+/g, '')]]
  const strings = records.map(([, text]) => Uint8Array.from([...text].flatMap(char => [0, char.charCodeAt(0)])))
  const header = 6 + records.length * 12
  const out = new Uint8Array(header + strings.reduce((sum, text) => sum + text.byteLength, 0))
  const view = new DataView(out.buffer)
  view.setUint16(2, records.length)
  view.setUint16(4, header)
  let offset = 0
  records.forEach(([id], index) => {
    const at = 6 + index * 12
    view.setUint16(at, 3)
    view.setUint16(at + 2, 1)
    view.setUint16(at + 4, 0x409)
    view.setUint16(at + 6, id)
    view.setUint16(at + 8, strings[index]!.byteLength)
    view.setUint16(at + 10, offset)
    out.set(strings[index]!, header + offset)
    offset += strings[index]!.byteLength
  })
  return out
})()

/** A cmap table with one format 12 subtable: the face's Unicode map less what an earlier face maps. */
function maskedCmap(face: SfntFace, mappedEarlier: (codepoint: number) => boolean): Uint8Array {
  const groups: Array<[number, number, number]> = []
  const candidates = face.lookups.flatMap(lookup => [...lookup.ranges()]).sort((a, b) => a[0] - b[0])
  let next = 0
  for (const [start, end] of candidates) {
    for (let codepoint = Math.max(start, next); codepoint <= end; codepoint++) {
      let glyph = 0
      for (const lookup of face.lookups) if ((glyph = lookup.glyph(codepoint)) !== 0) break
      if (glyph === 0 || mappedEarlier(codepoint)) continue
      const last = groups.at(-1)
      if (last && last[1] === codepoint - 1 && last[2] + codepoint - last[0] === glyph) last[1] = codepoint
      else groups.push([codepoint, codepoint, glyph])
    }
    next = Math.max(next, end + 1)
  }
  const out = new Uint8Array(12 + 16 + groups.length * 12)
  const view = new DataView(out.buffer)
  view.setUint16(2, 1) // version 0, one encoding record
  view.setUint16(4, 3) // Windows
  view.setUint16(6, 10) // Unicode full repertoire
  view.setUint32(8, 12)
  view.setUint16(12, 12) // format 12
  view.setUint32(16, 16 + groups.length * 12)
  view.setUint32(24, groups.length)
  groups.forEach(([start, end, glyph], index) => {
    view.setUint32(28 + index * 12, start)
    view.setUint32(32 + index * 12, end)
    view.setUint32(36 + index * 12, glyph)
  })
  return out
}
