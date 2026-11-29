// The findings every quality tool reports for one layout, scored by this
// checkout's measureQuality so two revisions are judged by one scorer.

import { measureQuality } from '../../src/agent/index.ts'
import type { RenderedLayout } from '../../src/agent/types.ts'

/** Misleading-route classes, caption conflicts and hidden label text: each is
 * a reader-visible defect on a real diagram (docs/contributing/diagram-quality.md,
 * "What we detect"). */
export const FINDINGS = ['touches', 'sharedRuns', 'nearRuns', 'borderRuns', 'shortShafts', 'cornerEnds', 'captionConflicts', 'detachedCaptions', 'labelInkOverlaps'] as const
export type Finding = typeof FINDINGS[number]

export interface Score extends Record<Finding, number> { crossings: number; bends: number; area: number }

/** What the scorer reads besides the layout: the rendered SVG, for paint the
 * layout does not retain (icon and image glyphs). */
export interface ScoreInput { svg?: string }

/** Families that paint an icon or image glyph inside a node beside its label.
 * The tools render the SVG only for these, to read the glyph boxes. */
export const GLYPH_FAMILIES: ReadonlySet<string> = new Set(['flowchart', 'mindmap'])

type Box = { x: number; y: number; w: number; h: number }
export interface PaintedGlyph { owner: string; box: Box }

const NUMBER = '(-?[\\d.]+(?:e[+-]?\\d+)?)'
const attr = (tag: string, name: string) => Number(tag.match(new RegExp(`\\s${name}="${NUMBER}"`))?.[1] ?? NaN)
const GLYPH = new RegExp([
  '<g class="node[" ][^>]*data-id="([^"]*)"',
  `<g class="(?:flowchart-icon|mindmap-icon-glyph)"[^>]*transform="translate\\(${NUMBER}[ ,]${NUMBER}\\) scale\\(${NUMBER}\\)"`,
  '<g class="flowchart-image-placeholder"[^>]*>\\s*<rect([^>]*)>',
  '<text([^>]*class="[^"]*icon-fallback[^"]*"[^>]*)>',
].join('|'), 'g')

/** Icon and image glyph boxes painted inside nodes, read from the SVG: a
 * Flowchart or Mindmap icon (a 24-unit glyph under translate/scale), an image
 * placeholder (its frame rect) and an icon fallback token (its fitted text).
 * Each is attributed to the node group it is painted in. */
export function paintedGlyphs(svg: string): PaintedGlyph[] {
  const glyphs: PaintedGlyph[] = []
  let owner = ''
  for (const m of svg.matchAll(GLYPH)) {
    if (m[1] !== undefined) owner = m[1]
    else if (m[2] !== undefined) { const s = Number(m[4]); glyphs.push({ owner, box: { x: Number(m[2]), y: Number(m[3]), w: 24 * s, h: 24 * s } }) }
    else if (m[5] !== undefined) glyphs.push({ owner, box: { x: attr(m[5], 'x'), y: attr(m[5], 'y'), w: attr(m[5], 'width'), h: attr(m[5], 'height') } })
    else if (m[6] !== undefined) {
      const size = attr(m[6], 'font-size'), width = attr(m[6], 'textLength'), x = attr(m[6], 'x'), y = attr(m[6], 'y')
      glyphs.push({ owner, box: { x: x - width / 2, y: y - size / 2, w: width, h: size } })
    }
  }
  return glyphs.filter(glyph => Object.values(glyph.box).every(Number.isFinite))
}

/** Route clearance (px): unrelated routes this close along a run read as one. */
const CLEARANCE = 4
/** Minimum shared extent (px) for two runs to read as running together. */
const NEAR_RUN_EXTENT = 20

/** Pairs of parallel runs of unrelated visible routes (no shared endpoint)
 * closer than the route clearance but not touching, along at least
 * NEAR_RUN_EXTENT px: a near-contact a reader cannot tell apart. */
export function nearRuns(layout: RenderedLayout): number {
  type Run = { from: string; to: string; fixed: number; lo: number; hi: number; vertical: boolean }
  const runs: Run[] = []
  for (const e of layout.edges) {
    if (e.visibility === 'hidden') continue
    for (let i = 1; i < e.path.length; i++) {
      const [ax, ay] = e.path[i - 1]!, [bx, by] = e.path[i]!
      if (ax === bx && ay !== by) runs.push({ from: e.from, to: e.to, fixed: ax, lo: Math.min(ay, by), hi: Math.max(ay, by), vertical: true })
      else if (ay === by && ax !== bx) runs.push({ from: e.from, to: e.to, fixed: ay, lo: Math.min(ax, bx), hi: Math.max(ax, bx), vertical: false })
    }
  }
  let count = 0
  for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
    const a = runs[i]!, b = runs[j]!
    if (a.vertical !== b.vertical || a.from === b.from || a.to === b.to || a.from === b.to || a.to === b.from) continue
    const gap = Math.abs(a.fixed - b.fixed)
    if (gap > 0.5 && gap < CLEARANCE && Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) >= NEAR_RUN_EXTENT) count++
  }
  return count
}

/** Default caption pill padding (px) around the caption text. */
const PILL_PADDING = 8

/** Flowchart and State captions whose pill does not touch their own route, so
 * a reader cannot tell which route they name. Self-loop captions sit beside
 * their loop by design and are not counted. */
export function detachedCaptions(layout: RenderedLayout): number {
  if (layout.kind !== 'flowchart' && layout.kind !== 'state') return 0
  let count = 0
  for (const e of layout.edges) {
    const box = e.label?.bounds
    if (!box || e.from === e.to || e.visibility === 'hidden' || e.path.length < 2) continue
    let nearest = Infinity
    for (let i = 1; i < e.path.length; i++) {
      const [ax, ay] = e.path[i - 1]!, [bx, by] = e.path[i]!
      // Orthogonal segment against an axis-aligned box: the gap per axis.
      const dx = Math.max(box.x - Math.max(ax, bx), 0, Math.min(ax, bx) - (box.x + box.w))
      const dy = Math.max(box.y - Math.max(ay, by), 0, Math.min(ay, by) - (box.y + box.h))
      nearest = Math.min(nearest, Math.hypot(dx, dy))
    }
    if (nearest >= PILL_PADDING) count++
  }
  return count
}

/** Overlap (px, on both axes) below which ink only grazes a label's text box. */
const INK_TOLERANCE = 2

const coversText = (text: Box, ink: Box) =>
  Math.min(text.x + text.w, ink.x + ink.w) - Math.max(text.x, ink.x) > INK_TOLERANCE &&
  Math.min(text.y + text.h, ink.y + ink.h) - Math.max(text.y, ink.y) > INK_TOLERANCE

/** The segment passes through the text box shrunk by the ink tolerance. */
function segmentCrossesText([ax, ay]: [number, number], [bx, by]: [number, number], text: Box): boolean {
  const x0 = text.x + INK_TOLERANCE, x1 = text.x + text.w - INK_TOLERANCE, y0 = text.y + INK_TOLERANCE, y1 = text.y + text.h - INK_TOLERANCE
  if (x0 >= x1 || y0 >= y1) return false
  let t0 = 0, t1 = 1
  const dx = bx - ax, dy = by - ay
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]] as const) {
    if (p === 0) { if (q < 0) return false; continue }
    const r = q / p
    if (p < 0) { if (r > t1) return false; t0 = Math.max(t0, r) } else { if (r < t0) return false; t1 = Math.min(t1, r) }
  }
  return t1 > t0
}

/** Node labels and edge captions whose text box is covered by other painted
 * ink: another caption's pill, another node, an icon or image glyph (the
 * node's own included), or a route that does not end at the labelled node.
 * Each covered label counts once. A caption painted on an opaque pill
 * (Flowchart, State) masks the routes under it, so routes are not counted
 * against it; captionConflicts reports that contact. */
export function labelInkOverlaps(layout: RenderedLayout, glyphs: readonly PaintedGlyph[] = []): number {
  const pad = layout.kind === 'flowchart' || layout.kind === 'state' ? PILL_PADDING : 0
  const pills = layout.edges.map(edge => {
    const b = edge.label?.text ? edge.label.bounds : undefined
    return b ? { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad } : undefined
  })
  // Chart marks are data, not boxes: a labelled mark's caption is text, its
  // mark is not counted as ink over another label.
  const boxes = layout.nodes.filter(node => node.role !== 'mark' && node.role !== 'labelled-mark')
  const texts: { box: Box; node?: string; edge?: number }[] = [
    ...layout.nodes.filter(node => node.role !== 'mark').flatMap(node => node.label && node.labelBounds && (node.labelVisibility ?? 'visible') === 'visible' ? [{ box: node.labelBounds, node: node.id }] : []),
    ...layout.edges.flatMap((edge, index) => edge.label?.text && edge.label.bounds ? [{ box: edge.label.bounds, edge: index }] : []),
  ]
  let count = 0
  for (const text of texts) {
    const covered =
      pills.some((pill, index) => index !== text.edge && pill !== undefined && coversText(text.box, pill)) ||
      boxes.some(node => node.id !== text.node && coversText(text.box, node)) ||
      glyphs.some(glyph => coversText(text.box, glyph.box)) ||
      ((text.edge === undefined || pad === 0) && layout.edges.some((edge, index) =>
        index !== text.edge && edge.visibility !== 'hidden' && (text.node === undefined || (edge.from !== text.node && edge.to !== text.node)) &&
        edge.path.some((point, i) => i > 0 && segmentCrossesText(edge.path[i - 1]!, point, text.box))))
    if (covered) count++
  }
  return count
}

/** Families whose edges are not routed connectors: Sankey draws flows as
 * ribbons that cross by design, and sequence and ZenUML messages are straight
 * runs that start and end on lifelines and activation bars. Route findings do
 * not describe what a reader sees there, so they score none. */
const UNROUTED = new Set(['sankey', 'sequence', 'zenuml'])

export function score(layout: RenderedLayout, input: ScoreInput = {}): Score {
  if (UNROUTED.has(layout.kind)) return { ...Object.fromEntries(FINDINGS.map(key => [key, 0])) as Record<Finding, number>, crossings: 0, bends: 0, area: 0 }
  const q = measureQuality(layout)
  return {
    touches: q.routeContacts?.touches ?? 0,
    sharedRuns: q.routeContacts?.overlaps ?? 0,
    nearRuns: nearRuns(layout),
    detachedCaptions: detachedCaptions(layout),
    borderRuns: q.routeClearance?.borderRuns ?? 0,
    shortShafts: q.routeClearance?.terminalShafts ?? 0,
    cornerEnds: q.routeClearance?.cornerEnds ?? 0,
    captionConflicts: q.labelConflicts?.total ?? 0,
    labelInkOverlaps: labelInkOverlaps(layout, input.svg && GLYPH_FAMILIES.has(layout.kind) ? paintedGlyphs(input.svg) : []),
    crossings: q.edgeCrossings,
    bends: q.routeGeometry?.bends ?? 0,
    area: Math.round(q.routeGeometry?.area ?? 0),
  }
}

export const findingCount = (s: Score): number => FINDINGS.reduce((sum, key) => sum + s[key], 0)
