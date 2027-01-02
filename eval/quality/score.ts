// The findings every quality tool reports for one layout, scored by this
// checkout's measureQuality so two revisions are judged by one scorer.

import { measureQuality, parseRegisteredMermaid } from '../../src/agent/index.ts'
import type { RenderedLayout } from '../../src/agent/types.ts'
import { compactnessFindings } from '../../src/layout/compactness.ts'
import { forwardLinkFlags } from '../../src/layout/forward-links.ts'
import { runsAlongOwnBorder, type OwnBorderBox } from '../../src/layout/own-border-runs.ts'
import { positionedEdgeFromAuthored } from '../../src/layout/passes/elk-edges.ts'
import { measureRouteContacts, ROUTE_CONTACT_RADIUS } from '../../src/shared/edge-crossings.ts'
import { edgeSelectorIndices } from '../../src/shared/edge-selectors.ts'
import { parseMermaid } from '../../src/parser.ts'
import type { MermaidGraph, PositionedEdge, PositionedNode } from '../../src/types.ts'
import { textCollisions, type Painting } from '../shared/painted-text.ts'

/** Misleading-route classes, caption conflicts and hidden label text: each
 * makes a reader believe something false or lose content
 * (docs/contributing/diagram-quality.md, "What we detect"). */
export const MISLEADING = ['touches', 'sharedRuns', 'nearRuns', 'borderRuns', 'shortShafts', 'bentArrowheads', 'cornerEnds', 'captionConflicts', 'detachedCaptions', 'ambiguousCaptions', 'clippedCaptions', 'labelInkOverlaps', 'textOverText', 'textOverMark'] as const
/** Placement defects: every route and label is still truthful, but the
 * drawing is harder to read than its structure allows (a subgraph drawn
 * against its authored direction, a cycle broken at another link than the
 * author's link back, a route underlining a group's title).
 * Ranked after crossings and before bends. */
export const PLACEMENT = ['siblingRowSplit', 'directionMismatch', 'authoredOrderReversed', 'groupDirection', 'underGroupTitle', 'sprawl'] as const
export const FINDINGS = [...MISLEADING, ...PLACEMENT] as const
export type Finding = typeof FINDINGS[number]

export interface Score extends Record<Finding, number> {
  crossings: number; bends: number; area: number
  /** Drawn extent per unit of node area against the family's corpus median,
   * for the layered families; `sprawl` is set when it is SPRAWL_FACTOR or more. */
  sprawlRatio?: number
}

/** What the scorer reads besides the layout: the rendered SVG, for paint the
 * layout does not retain (icon and image glyphs, arrowhead markers and the
 * rounded lines they sit on); the painting of that render
 * (eval/shared/painted-text.ts), for text covered by other text or by another
 * subject's mark in any family; and the source, for the authored direction
 * and Flowchart edge lengths. */
export interface ScoreInput { svg?: string; painting?: Painting; source?: string }

/** Families that paint an icon or image glyph inside a node beside its label:
 * the scorer reads glyph boxes from the SVG only for these. */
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

const numbers = (value: string) => (value.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)

/** The ink of each marker the SVG defines: how far its arrowhead reaches back
 * from the point it is attached at, in marker units, toward the line's end
 * (depth) and away from it, and its scale per stroke width. Markers drawn by a
 * circle or an arc have no straight outline to read and are left out. */
function markerDepths(svg: string): Map<string, { end: number; start: number; scale: number; units: 'strokeWidth' | 'userSpaceOnUse' }> {
  const out = new Map<string, { end: number; start: number; scale: number; units: 'strokeWidth' | 'userSpaceOnUse' }>()
  for (const [, open, body] of svg.matchAll(/<marker\b([^>]*)>([\s\S]*?)<\/marker>/g)) {
    const ink = body!.match(/<(?:polygon|polyline)\b[^>]*\spoints="([^"]*)"|<path\b[^>]*\sd="([MLZ\d\s.,eE+-]*)"/)
    const id = open!.match(/\sid="([^"]*)"/)?.[1], refX = attr(open!, 'refX')
    const coords = ink ? numbers(ink[1] ?? ink[2]!) : []
    if (!id || !Number.isFinite(refX) || coords.length < 4) continue
    const xs = coords.filter((_, i) => i % 2 === 0)
    const box = numbers(open!.match(/\sviewBox="([^"]*)"/)?.[1] ?? '')
    const width = attr(open!, 'markerWidth'), height = attr(open!, 'markerHeight')
    const scale = box.length === 4 && box[2]! > 0 && box[3]! > 0 ? Math.min(width / box[2]!, height / box[3]!) : 1
    const reverse = /\sorient="auto-start-reverse"/.test(open!)
    const back = refX - Math.min(...xs), ahead = Math.max(...xs) - refX
    out.set(id, { end: back, start: reverse ? back : ahead, scale: Number.isFinite(scale) ? scale : 1, units: /\smarkerUnits="userSpaceOnUse"/.test(open!) ? 'userSpaceOnUse' : 'strokeWidth' })
  }
  return out
}

/** The vertices a line element draws, in order: polyline points, line ends,
 * or the end point of each absolute path command (a curve's control points
 * are not on the line). Relative or arc paths are not read. */
function drawnVertices(tag: string): number[][] | undefined {
  const points = tag.match(/\spoints="([^"]*)"/)?.[1]
  if (points !== undefined) { const n = numbers(points); return n.length >= 4 ? Array.from({ length: n.length >> 1 }, (_, i) => [n[2 * i]!, n[2 * i + 1]!]) : undefined }
  if (tag.startsWith('<line')) return [[attr(tag, 'x1'), attr(tag, 'y1')], [attr(tag, 'x2'), attr(tag, 'y2')]]
  const d = tag.match(/\sd="([^"]*)"/)?.[1]
  if (!d || /[^MLQCZ\d\s.,eE+-]/.test(d)) return undefined
  return [...d.matchAll(/[MLQC]([^MLQCZ]*)/g)].map(match => numbers(match[1]!).slice(-2)).filter(pair => pair.length === 2)
}

/** Length of the straight run a line draws back from its end (or start): the
 * collinear vertices walked back from the tip until the line turns. */
function terminalRun(vertices: readonly number[][], start: boolean): number {
  const pairs = start ? [...vertices].reverse() : vertices
  const tip = pairs.at(-1)!
  let k = pairs.length - 2
  while (k >= 0 && Math.hypot(pairs[k]![0]! - tip[0]!, pairs[k]![1]! - tip[1]!) <= 0.01) k--
  if (k < 0) return 0
  const dx = pairs[k]![0]! - tip[0]!, dy = pairs[k]![1]! - tip[1]!, length = Math.hypot(dx, dy)
  let run = 0
  for (let i = k; i >= 0; i--) {
    const x = pairs[i]![0]! - tip[0]!, y = pairs[i]![1]! - tip[1]!
    if (Math.abs(x * dy - y * dx) / length > 1e-6) break
    const along = (x * dx + y * dy) / length
    if (along < run) break
    run = along
  }
  return run
}

/** Slack (px) before an arrowhead counts as reaching past its line's turn. */
const ARROWHEAD_SLACK = 0.5

/** Arrowheads drawn on a bend: a line end whose straight terminal run is
 * shorter than its marker's depth, so the head reaches back past the turn and
 * points along neither leg. Read from the SVG: each marker's ink and refX give
 * its depth, scaled by its viewBox and, for stroke-width units, by the line's
 * stroke width. A line with no measurable terminal (a curve to its tip, an arc
 * path, a circle marker) is not judged. */
export function bentArrowheads(svg: string): number {
  const markers = markerDepths(svg)
  let count = 0
  for (const [tag] of svg.matchAll(/<(?:path|polyline|line)\b[^>]*\smarker-(?:start|end)="[^"]*"[^>]*>/g)) {
    let vertices: number[][] | undefined
    for (const end of ['start', 'end'] as const) {
      const marker = markers.get(tag.match(new RegExp(`\\smarker-${end}="url\\(#([^)]+)\\)"`))?.[1] ?? '')
      if (!marker) continue
      vertices ??= drawnVertices(tag)
      if (!vertices || vertices.length < 2 || vertices.flat().some(n => !Number.isFinite(n))) break
      const stroke = Number.parseFloat(tag.match(/\sstroke-width="([^"]*)"/)?.[1] ?? '')
      const depth = marker[end] * marker.scale * (marker.units === 'userSpaceOnUse' ? 1 : Number.isFinite(stroke) ? stroke : 1)
      if (depth > 0 && terminalRun(vertices, end === 'start') + ARROWHEAD_SLACK < depth) count++
    }
  }
  return count
}

/** Route clearance (px): unrelated routes this close along a run read as one. */
const CLEARANCE = 4
/** Minimum shared extent (px) for two runs to read as running together. */
const NEAR_RUN_EXTENT = 20

type LayoutEdge = RenderedLayout['edges'][number]
/** Whether two routes' shared ink reads only real edges (a bus). */
type Bus = (a: LayoutEdge, b: LayoutEdge) => boolean

/** Two edges draw the same shaft: identical stroke, curve, animation, inline
 * style and authored classes. One shared shaft paints over any difference. */
function paintsAlike(a: PositionedEdge, b: PositionedEdge): boolean {
  if (a.style !== b.style || a.curve !== b.curve || a.animate !== b.animate || a.animation !== b.animation) return false
  const styleA = a.inlineStyle ?? {}, styleB = b.inlineStyle ?? {}
  for (const key in styleA) { if (!(key in styleB) || styleB[key] !== styleA[key]) return false }
  for (const key in styleB) { if (!(key in styleA)) return false }
  const classesA = a.classNames ?? [], classesB = b.classNames ?? []
  if (classesA.length !== classesB.length) return false
  for (let index = 0; index < classesA.length; index++) { if (classesA[index] !== classesB[index]) return false }
  return true
}

/**
 * Whether ink two routes share misleads. Routes whose ink meets read as each
 * reaching the other's target. That reading is true only when the two paint
 * alike and both crossed readings are real edges painted alike, with the same
 * markers: a complete bipartite join drawn as one bus (official
 * flowchart.md#83's `A & B --> C & D`, as the removed edge bundler drew it).
 */
export function sharedInkMisleads(a: PositionedEdge, b: PositionedEdge, edges: readonly PositionedEdge[]): boolean {
  const realEdge = (source: string, target: string, paint: PositionedEdge) => edges.some(edge => edge.source === source && edge.target === target
    && edge.style !== 'invisible' && paintsAlike(paint, edge)
    && edge.hasArrowStart === paint.hasArrowStart && edge.hasArrowEnd === paint.hasArrowEnd
    && (edge.startMarker ?? 'arrow') === (paint.startMarker ?? 'arrow') && (edge.endMarker ?? 'arrow') === (paint.endMarker ?? 'arrow'))
  return !paintsAlike(a, b) || !realEdge(a.source, b.target, a) || !realEdge(b.source, a.target, b)
}

/** Pairs of Flowchart routes whose shared ink does not mislead
 * (`sharedInkMisleads`): both paint alike and both
 * crossed readings are real edges painted alike, so the bus they draw reads
 * only edges that exist (official flowchart.md#83's `A & B --> C & D`). Each
 * layout edge's paint is its authored edge's, resolved from the source by its
 * id as the edge operations resolve it, from the graph `flowchartGraph` reads
 * (the renderer's own parse where the typed body is opaque). Undefined outside
 * Flowchart, or when the source does not parse; an edge that does not resolve
 * to an authored edge with its ends is never part of a bus. */
export function busPairs(layout: RenderedLayout, source = ''): Bus | undefined {
  const graph = layout.kind === 'flowchart' ? flowchartGraph(source) : undefined
  if (!graph) return undefined
  const authored = graph.edges.map((_, index) => positionedEdgeFromAuthored(graph, index, [], undefined))
  const indices = edgeSelectorIndices(graph.edges)
  const paint = (edge: LayoutEdge): PositionedEdge | undefined => {
    const found = authored[indices.get(edge.id) ?? -1]
    return found && found.source === edge.from && found.target === edge.to ? found : undefined
  }
  return (a, b) => {
    const pa = paint(a), pb = paint(b)
    return !!pa && !!pb && !sharedInkMisleads(pa, pb, authored)
  }
}

/** Contacts (touches and shared runs) between unrelated routes that form a
 * bus, which measureQuality's route contacts count but do not mislead. A
 * contact is judged per pair of routes, so each pair is measured alone. */
function busContacts(layout: RenderedLayout, bus: Bus | undefined): { touches: number; overlaps: number } {
  const out = { touches: 0, overlaps: 0 }
  if (!bus) return out
  const routes = layout.edges.filter(e => e.visibility !== 'hidden')
  for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) {
    const a = routes[i]!, b = routes[j]!
    if (a.from === b.from || a.to === b.to || a.from === b.to || a.to === b.from || !bus(a, b)) continue
    const met = measureRouteContacts([a, b].map(e => ({ points: e.path.map(([x, y]) => ({ x, y })), ends: [e.from, e.to] as [string, string] })))
    out.touches += met.touches
    out.overlaps += met.overlaps
  }
  return out
}

/** Pairs of parallel runs of unrelated visible routes (no shared endpoint)
 * closer than the route clearance but not touching, along at least
 * NEAR_RUN_EXTENT px: a near-contact a reader cannot tell apart. Routes that
 * form a bus read only real edges, so their runs are not counted. */
export function nearRuns(layout: RenderedLayout, bus?: Bus): number {
  type Run = { edge: LayoutEdge; from: string; to: string; fixed: number; lo: number; hi: number; vertical: boolean }
  const runs: Run[] = []
  for (const e of layout.edges) {
    if (e.visibility === 'hidden') continue
    for (let i = 1; i < e.path.length; i++) {
      const [ax, ay] = e.path[i - 1]!, [bx, by] = e.path[i]!
      if (ax === bx && ay !== by) runs.push({ edge: e, from: e.from, to: e.to, fixed: ax, lo: Math.min(ay, by), hi: Math.max(ay, by), vertical: true })
      else if (ay === by && ax !== bx) runs.push({ edge: e, from: e.from, to: e.to, fixed: ay, lo: Math.min(ax, bx), hi: Math.max(ax, bx), vertical: false })
    }
  }
  let count = 0
  for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
    const a = runs[i]!, b = runs[j]!
    if (a.vertical !== b.vertical || a.from === b.from || a.to === b.to || a.from === b.to || a.to === b.from) continue
    if (bus?.(a.edge, b.edge)) continue
    const gap = Math.abs(a.fixed - b.fixed)
    if (gap > 0.5 && gap < CLEARANCE && Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) >= NEAR_RUN_EXTENT) count++
  }
  return count
}

type XY = readonly [number, number]

/** A route's corners: repeated points and straight-through points dropped. */
function corners(path: readonly XY[]): XY[] {
  const out: XY[] = []
  for (const point of path) {
    const last = out.at(-1), before = out.at(-2)
    if (last && last[0] === point[0] && last[1] === point[1]) continue
    if (before && last && ((before[0] === last[0] && last[0] === point[0]) || (before[1] === last[1] && last[1] === point[1]))) out.pop()
    out.push(point)
  }
  return out
}

const routeLength = (route: readonly XY[]): number => route.slice(1).reduce((sum, point, i) => sum + Math.hypot(point[0] - route[i]![0], point[1] - route[i]![1]), 0)

/** Length two collinear axis-aligned segments share, within the contact radius. */
function collinearShare(a0: XY, a1: XY, b0: XY, b1: XY): number {
  for (const [fixed, along] of [[1, 0], [0, 1]] as const) {
    if (a0[fixed] !== a1[fixed] || b0[fixed] !== b1[fixed] || Math.abs(a0[fixed] - b0[fixed]) > ROUTE_CONTACT_RADIUS) continue
    const lo = Math.max(Math.min(a0[along], a1[along]), Math.min(b0[along], b1[along]))
    const hi = Math.min(Math.max(a0[along], a1[along]), Math.max(b0[along], b1[along]))
    if (hi - lo > ROUTE_CONTACT_RADIUS) return hi - lo
  }
  return 0
}

/** How far two routes ending at one tip run together back from it, and the
 * earliest segment of each that run reaches (1 is the segment leaving its source),
 * and the junction where it starts. */
function arrivalTail(a: readonly XY[], b: readonly XY[]): { length: number; reaches: [number, number]; junction: XY } {
  const tipA = a.at(-1)!, tipB = b.at(-1)!
  if (Math.hypot(tipA[0] - tipB[0], tipA[1] - tipB[1]) > ROUTE_CONTACT_RADIUS) return { length: 0, reaches: [a.length, b.length], junction: tipA }
  let i = a.length - 1, j = b.length - 1, at: XY = tipA, length = 0, reachA = a.length, reachB = b.length
  while (i > 0 && j > 0) {
    const nextA = a[i - 1]!, nextB = b[j - 1]!
    const toA = Math.hypot(nextA[0] - at[0], nextA[1] - at[1]), toB = Math.hypot(nextB[0] - at[0], nextB[1] - at[1])
    if (toA <= ROUTE_CONTACT_RADIUS) { i--; continue }
    if (toB <= ROUTE_CONTACT_RADIUS) { j--; continue }
    const dirA = [(nextA[0] - at[0]) / toA, (nextA[1] - at[1]) / toA] as const, dirB = [(nextB[0] - at[0]) / toB, (nextB[1] - at[1]) / toB] as const
    if (Math.abs(dirA[0] - dirB[0]) > 1e-3 || Math.abs(dirA[1] - dirB[1]) > 1e-3) break
    const step = Math.min(toA, toB)
    length += step
    reachA = i
    reachB = j
    at = [at[0] + dirA[0] * step, at[1] + dirA[1] * step]
    if (toA - step <= ROUTE_CONTACT_RADIUS) i--
    if (toB - step <= ROUTE_CONTACT_RADIUS) j--
  }
  return { length, reaches: [reachA, reachB], junction: at }
}

/** Routes with a run along one of their own ends' borders, other than the
 * shaft that enters or leaves it (runsAlongOwnBorder); each route counts once. */
export function ownBorderRuns(layout: RenderedLayout): RenderedLayout['edges'] {
  const boxes = new Map<string, OwnBorderBox>()
  for (const group of layout.groups) boxes.set(group.id, { id: group.id, x: group.x, y: group.y, width: group.w, height: group.h, group: true })
  for (const node of layout.nodes) boxes.set(node.id, { id: node.id, x: node.x, y: node.y, width: node.w, height: node.h, ...(node.shape ? { shape: node.shape as PositionedNode['shape'] } : {}) })
  return layout.edges.filter(edge => edge.visibility !== 'hidden' && edge.from !== edge.to
    && runsAlongOwnBorder(edge.path.map(([x, y]) => ({ x, y })), boxes.get(edge.from), boxes.get(edge.to)))
}

/** Route pairs into one target, from different sources, whose shared run
 * misleads: measureQuality's contacts skip any pair sharing an end. A fan-in
 * that joins and runs on into one shared arrowhead is sanctioned. A shared
 * run elsewhere is not, nor is an arrival tail that reaches back into one
 * route's first segment and runs on longer than that route's own way from its
 * source to the junction, joining it in the channel outside that source's
 * face: the shared line then reads as that route leaving its source (an
 * arrival riding mermaid-v13#674's Act --> LLM API 61px out of Act). A join
 * past a node that begins between the source face and the junction is an
 * ordinary fan-in further down the flow (mermaid#6476's Nine --> Twelve
 * joining Six's straight drop below Nine's own rank). */
export function sameTargetRuns(layout: RenderedLayout): number {
  const routes = layout.edges.filter(e => e.visibility !== 'hidden' && e.from !== e.to && e.path.length >= 2).map(e => ({ from: e.from, to: e.to, route: corners(e.path) }))
  const nodes = layout.nodes ?? []
  // Whether a node other than the route's own ends begins on the route's
  // first segment's axis strictly between its source point and the junction.
  const pastNode = (route: readonly XY[], from: string, to: string, junction: XY): boolean => {
    const [s] = route, axis = s![0] === junction[0] ? 1 : 0, forward = junction[axis] > s![axis]
    const lo = Math.min(s![axis], junction[axis]) + ROUTE_CONTACT_RADIUS, hi = Math.max(s![axis], junction[axis]) - ROUTE_CONTACT_RADIUS
    return nodes.some(node => {
      if (node.id === from || node.id === to) return false
      const face = axis === 1 ? (forward ? node.y : node.y + node.h) : (forward ? node.x : node.x + node.w)
      return face > lo && face < hi
    })
  }
  let count = 0
  for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) {
    const a = routes[i]!, b = routes[j]!
    if (a.to !== b.to || a.from === b.from) continue
    let shared = 0
    for (let p = 1; p < a.route.length; p++) for (let q = 1; q < b.route.length; q++) shared += collinearShare(a.route[p - 1]!, a.route[p]!, b.route[q - 1]!, b.route[q]!)
    if (shared <= ROUTE_CONTACT_RADIUS) continue
    const tail = arrivalTail(a.route, b.route)
    if (shared - tail.length > ROUTE_CONTACT_RADIUS
      || [a, b].some(({ route, from, to }, k) => tail.reaches[k]! <= 1 && tail.length > routeLength(route) - tail.length + ROUTE_CONTACT_RADIUS && !pastNode(route, from, to, tail.junction))) count++
  }
  return count
}

/** Default caption pill padding (px) around the caption text. */
const PILL_PADDING = 8
/** The opaque halo painted around a caption's pill at the default line width
 * (labelHaloExtension), which knocks out any line under it. */
const HALO = 4
/** How far beyond its halo a caption seated beside its line sits from that
 * line's centre: half a 1px or 2px stroke and a half-pixel gap, with half a
 * pixel to spare (captionBesideOffset). */
const BESIDE_REACH = 2

/** Gap from a caption's text box to an orthogonal segment, per axis. */
const boxGap = (box: Box, [ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): number =>
  Math.hypot(Math.max(box.x - Math.max(ax, bx), 0, Math.min(ax, bx) - (box.x + box.w)), Math.max(box.y - Math.max(ay, by), 0, Math.min(ay, by) - (box.y + box.h)))

/** Gap from a caption's text box to the nearest run of a route. */
const routeGap = (box: Box, path: readonly XY[]): number => Math.min(...path.slice(1).map((b, i) => boxGap(box, path[i]!, b)))

/** Flowchart and State captions whose halo does not reach their own route, so
 * a reader cannot tell which route they name. A caption seated beside its
 * line, its halo against it, is attached; a self-loop's caption is judged
 * against its loop like any other (mermaid#5060's caption 14.4px off B's
 * loop). */
export function detachedCaptions(layout: RenderedLayout): number {
  if (layout.kind !== 'flowchart' && layout.kind !== 'state') return 0
  let count = 0
  for (const e of layout.edges) {
    const box = e.label?.bounds
    if (!box || e.visibility === 'hidden' || e.path.length < 2) continue
    if (routeGap(box, e.path) > PILL_PADDING + HALO + BESIDE_REACH) count++
  }
  return count
}

/** Captions seated off their own line and no nearer it than to another
 * visible route, in any routed family: the reader cannot tell which line they
 * label, even when the halo reaches their own (nullean/mermaider#49's nested
 * self-loop captions beside a sibling loop at 5b530cc4b). It compares
 * distances only, so no family's pill or halo enters it. A caption whose own
 * line passes under its text is on that line; another line through it is
 * captionConflicts'. */
export function ambiguousCaptions(layout: RenderedLayout): number {
  const routes = layout.edges.filter(e => e.visibility !== 'hidden' && e.path.length >= 2)
  let count = 0
  for (const e of routes) {
    const box = e.label?.bounds
    if (!box) continue
    const own = routeGap(box, e.path)
    if (own > 0 && routes.some(other => other !== e && routeGap(box, other.path) <= own)) count++
  }
  return count
}

/** Flowchart, State and UseCase captions whose halo covers part of their own
 * line without the line passing under the middle half of the text: the halo cuts a
 * strip out of the line beside the text, which reads as a gap in the route
 * (official UseCase #1's «include»). A caption on its run, the line knocked
 * out evenly about its text, or beside it with its halo against the line, is
 * not counted. */
export function clippedCaptions(layout: RenderedLayout): number {
  if (layout.kind !== 'flowchart' && layout.kind !== 'state' && layout.kind !== 'usecase') return 0
  let count = 0
  for (const e of layout.edges) {
    const box = e.label?.bounds
    if (!box || e.from === e.to || e.visibility === 'hidden' || e.path.length < 2) continue
    const { x, y } = e.label!, runs = e.path.slice(1).map((b, i) => [e.path[i]!, b] as const)
    const centred = runs.some(([[ax, ay], [bx, by]]) => Math.abs(ax - bx) < 0.01 ? Math.abs(x - ax) <= Math.max(1, box.w / 4) + 0.01 && (y - ay) * (y - by) <= 0 : Math.abs(ay - by) < 0.01 && Math.abs(y - ay) <= Math.max(1, box.h / 4) + 0.01 && (x - ax) * (x - bx) <= 0)
    // On the run: it passes under the middle half of the text (at least
    // within a pixel of its centre); a 1px line's ink reaches half a pixel
    // either side of its centre.
    if (!centred && runs.some(([a, b]) => boxGap(box, a, b) < PILL_PADDING + HALO + 0.5)) count++
  }
  return count
}

/** Overlap (px, on both axes) below which ink only grazes a label's text box. */
const INK_TOLERANCE = 2

const coversText = (text: Box, ink: Box) =>
  Math.min(text.x + text.w, ink.x + ink.w) - Math.max(text.x, ink.x) > INK_TOLERANCE &&
  Math.min(text.y + text.h, ink.y + ink.h) - Math.max(text.y, ink.y) > INK_TOLERANCE

/** Node labels and edge captions whose text box is covered by ink the
 * painting's covered-text findings (textOverText, textOverMark) do not judge:
 * an icon or image glyph, the node's own included (the painting counts a
 * node's own artwork as the surface its label is written on, yet an image
 * placeholder drawn over the label hides it). Each covered label counts once.
 * Routes through text, another node, and another caption's pill are
 * textOverMark's, which reads glyph boxes, outlines and paint order the
 * layout boxes lack (a caption's opaque pill masks its route). */
export function labelInkOverlaps(layout: RenderedLayout, glyphs: readonly PaintedGlyph[] = []): number {
  const texts: Box[] = [
    ...layout.nodes.filter(node => node.role !== 'mark').flatMap(node => node.label && node.labelBounds && (node.labelVisibility ?? 'visible') === 'visible' ? [node.labelBounds] : []),
    ...layout.edges.flatMap(edge => edge.label?.text && edge.label.bounds ? [edge.label.bounds] : []),
  ]
  return texts.filter(text => glyphs.some(glyph => coversText(text, glyph.box))).length
}

type Direction = 'TB' | 'BT' | 'LR' | 'RL'
const HEADER_DIRECTION = /^(?:flowchart|graph|swimlane-beta)\s+(TB|TD|BT|LR|RL)\b/
const DIRECTION_STATEMENT = /^direction\s+(TB|TD|BT|LR|RL)\b/

/** The source's statement lines: no front matter, init directives or comments. */
const statements = (source: string) => source.replace(/\r\n/g, '\n').replace(/^\s*---\n[\s\S]*?\n---\n/, '').replace(/%%\{[\s\S]*?\}%%/g, '')
  .split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('%%'))

/** The diagram-level direction the author wrote: a Flowchart or Swimlane
 * header direction, or a top-level `direction` statement (State, Class, ER).
 * Undefined when the author wrote none, so a family default is never judged. */
export function authoredDirection(source: string): Direction | undefined {
  const lines = statements(source)
  const header = lines[0]?.match(HEADER_DIRECTION)?.[1]
  if (header) return header === 'TD' ? 'TB' : header as Direction
  let depth = 0
  for (const line of lines.slice(1)) {
    const statement = depth === 0 ? line.match(DIRECTION_STATEMENT)?.[1] : undefined
    if (statement) return statement === 'TD' ? 'TB' : statement as Direction
    depth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0)
  }
  return undefined
}

/** A box's near and far edge along the flow, both growing in the authored direction. */
const flowExtent = (direction: Direction) => (n: Box): [number, number] =>
  direction === 'TB' ? [n.y, n.y + n.h] : direction === 'BT' ? [-(n.y + n.h), -n.y] : direction === 'LR' ? [n.x, n.x + n.w] : [-(n.x + n.w), -n.x]

/** Layered graph families, whose ranks run along the authored direction. */
const LAYERED = new Set(['flowchart', 'state', 'class', 'er'])

/** Parents whose free children are drawn on different ranks. A child is free
 * when every other predecessor sits wholly before the first child rank, so
 * nothing but the parent fixes its rank. Children are compared only with
 * siblings in the same group whose edges from the parent are drawn forward and
 * are alike: the same Flowchart length (`-->` against `--->`) and all labelled
 * or all unlabelled. A child that also depends on a sibling has that sibling
 * as a predecessor at the child rank, so it is not free and may sit lower. A
 * split is a free child whose extent along the flow starts at or after the far
 * edge of the first free child. Counts parents with a split. */
export function siblingRowSplit(layout: RenderedLayout, source = ''): number {
  if (!LAYERED.has(layout.kind)) return 0
  const extent = flowExtent(authoredDirection(source) ?? 'TB')
  const lengths = new Map<string, number>()
  if (layout.kind === 'flowchart') for (const e of flowchartGraph(source)?.edges ?? []) {
    const key = `${e.source}->${e.target}`
    lengths.set(key, Math.max(lengths.get(key) ?? 1, e.length ?? 1))
  }
  const nodes = new Map(layout.nodes.map(node => [node.id, node]))
  const visible = layout.edges.filter(edge => edge.from !== edge.to && edge.visibility !== 'hidden' && nodes.has(edge.from) && nodes.has(edge.to))
  const predecessors = new Map<string, string[]>()
  for (const edge of visible) predecessors.set(edge.to, [...predecessors.get(edge.to) ?? [], edge.from])
  let count = 0
  for (const parent of new Set(visible.map(edge => edge.from))) {
    const parentFar = extent(nodes.get(parent)!)[1]
    const groups = new Map<string, Set<string>>()
    for (const edge of visible) {
      if (edge.from !== parent || extent(nodes.get(edge.to)!)[0] < parentFar) continue
      const key = `${nodes.get(edge.to)!.parentId ?? ''}|${lengths.get(`${parent}->${edge.to}`) ?? 1}|${!!edge.label?.text}`
      groups.set(key, (groups.get(key) ?? new Set()).add(edge.to))
    }
    for (const children of groups.values()) {
      if (children.size < 2) continue
      const top = Math.min(...[...children].map(id => extent(nodes.get(id)!)[0]))
      const free = [...children].filter(id => (predecessors.get(id) ?? []).every(p => p === parent || extent(nodes.get(p)!)[1] <= top))
      if (free.length < 2) continue
      const first = free.map(id => extent(nodes.get(id)!)).reduce((a, b) => (b[0] < a[0] ? b : a))
      if (free.some(id => extent(nodes.get(id)!)[0] >= first[1])) count++
    }
  }
  return count
}

/** Families whose edges are directed flow, so the authored direction says
 * which way a reader follows them. Class and ER relations are read both ways. */
const FLOW = new Set(['flowchart', 'state', 'swimlane'])

/** Nodes inside a Flowchart or Swimlane subgraph that declares its own
 * direction, keyed to the outermost such subgraph: edges between them follow
 * that direction, not the diagram's. */
function ownDirectionScopes(layout: RenderedLayout, source: string): Map<string, string> {
  const open: string[] = [], own = new Set<string>()
  for (const line of statements(source)) {
    const subgraph = line.match(/^subgraph\s+"?([^\s["]+)/)?.[1]
    if (subgraph) open.push(subgraph)
    else if (/^end\b/.test(line)) open.pop()
    else if (open.length && DIRECTION_STATEMENT.test(line)) own.add(open[open.length - 1]!)
  }
  const parents = new Map(layout.groups.map(group => [group.id, group.parentId]))
  const scopes = new Map<string, string>()
  for (const node of layout.nodes) {
    let scope: string | undefined
    for (let group = node.parentId; group; group = parents.get(group)) if (own.has(group)) scope = group
    if (scope) scopes.set(node.id, scope)
  }
  return scopes
}

/** The strongly connected component of each node over visible non-loop
 * edges (of the layout, or of the given edges, hidden ones included). */
function components(layout: RenderedLayout, edges?: readonly LayoutEdge[]): Map<string, number> {
  const out = new Map<string, string[]>()
  for (const e of edges ?? layout.edges.filter(e => e.visibility !== 'hidden')) if (e.from !== e.to) out.set(e.from, [...out.get(e.from) ?? [], e.to])
  const index = new Map<string, number>(), low = new Map<string, number>(), component = new Map<string, number>()
  const stack: string[] = [], onStack = new Set<string>()
  let next = 0, count = 0
  const visit = (v: string): void => {
    index.set(v, next); low.set(v, next++); stack.push(v); onStack.add(v)
    for (const w of out.get(v) ?? []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)) } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!))
    }
    if (low.get(v) === index.get(v)) { let w: string; do { w = stack.pop()!; onStack.delete(w); component.set(w, count) } while (w !== v); count++ }
  }
  for (const id of [...layout.nodes.map(node => node.id), ...out.keys()]) if (!index.has(id)) visit(id)
  return component
}

/** Edges that do not advance in the authored direction, when they are at
 * least half of the edges that should. Only edges outside cycles are judged
 * (any order of a cycle's edges is legitimate), and only between nodes that
 * no own-direction subgraph holds together. An edge advances when its target
 * starts at or after its source's far edge along the flow. The diagram is
 * flagged when at most half advance and at least two do not; the count is the
 * edges that do not. A family default direction is never judged. */
/** Edges classified along the authored flow (exported for measurement). */
export function directionCounts(layout: RenderedLayout, source = ''): { advancing: number; level: number; backward: number } | undefined {
  const direction = FLOW.has(layout.kind) ? authoredDirection(source) : undefined
  if (!direction) return undefined
  const extent = flowExtent(direction)
  const nodes = new Map(layout.nodes.map(node => [node.id, node]))
  const scopes = ownDirectionScopes(layout, source), component = components(layout)
  // An edge advances when its target starts past its source, runs level when
  // the two overlap along the flow (a hand-off straight across lanes at one
  // step, or side-by-side peers), and runs backward when its target ends
  // before its source starts. Only backward edges run against the authored
  // direction; level ones are how a Swimlane draws a same-step hand-off.
  let advancing = 0, level = 0, backward = 0
  for (const edge of layout.edges) {
    const from = nodes.get(edge.from), to = nodes.get(edge.to)
    if (!from || !to || edge.from === edge.to || edge.visibility === 'hidden') continue
    if (component.get(edge.from) === component.get(edge.to)) continue
    if (scopes.has(edge.from) && scopes.get(edge.from) === scopes.get(edge.to)) continue
    const [fromStart, fromEnd] = extent(from), [toStart, toEnd] = extent(to)
    if (toStart >= fromEnd - 0.5) advancing++
    else if (toEnd <= fromStart + 0.5) backward++
    else level++
  }
  return { advancing, level, backward }
}

export function directionMismatch(layout: RenderedLayout, source = ''): number {
  const counts = directionCounts(layout, source)
  if (!counts) return 0
  const { advancing, level, backward } = counts
  // A Swimlane draws a hand-off at the same step straight across lanes, so a
  // level edge there follows the flow; only backward edges run against it.
  // In other families a level edge (peers side by side where the authored
  // direction would place them in sequence) also fails to follow it, and a
  // single deliberate back-route is not a mismatch: at least two edges must
  // fail to advance, and they must not be outnumbered by advancing ones.
  if (layout.kind === 'swimlane') return backward >= 2 || (backward >= 1 && advancing <= level + backward) ? backward : 0
  const other = level + backward
  return other >= 2 && advancing <= other ? other : 0
}

/** Groups that declare their own direction: a Flowchart `subgraph` or a
 * State composite (`state X {`) with a `direction` statement directly in it. */
function ownDirectionGroups(source: string): Map<string, Direction> {
  const open: string[] = [], own = new Map<string, Direction>()
  for (const line of statements(source)) {
    const group = line.match(/^subgraph\s+"?([^\s["]+)/)?.[1] ?? line.match(/^state\s+(?:"[^"]*"\s+as\s+)?([^\s{"]+)\s*\{/)?.[1]
    const direction = line.match(DIRECTION_STATEMENT)?.[1]
    if (group) open.push(group)
    else if (/^(?:end\b|\})/.test(line)) open.pop()
    else if (open.length && direction) own.set(open[open.length - 1]!, direction === 'TD' ? 'TB' : direction as Direction)
  }
  return own
}

/** Links of a cycle the author wrote forward that the drawing runs backward
 * along the flow: the drawing broke the cycle at another link than the one
 * the author wrote closing it (mermaid#660's earn group drew `receive wage`
 * before `work`, so work --> receive wage ran back and the link back to work
 * ran forward). A link is read in the innermost group holding both its ends,
 * where an end inside a nested group stands for that group, as both layouts
 * read it (the CI/CD Pipeline sample's `F --> D` into its `ci` group is the
 * link back from F to the group). Links are read in source order as the
 * layout reads them (forwardLinkFlags): a link is the author's link back when
 * its target already reaches its source through the forward links read before
 * it in that group, and every other link is forward (a self-loop is neither);
 * a link from a node not yet reached into one that is, whose source has at
 * least as many links in as out, is read after the links that reach it
 * (mermaid#3856's choices). Only forward links on a cycle are judged;
 * one outside every cycle that runs backward is `directionMismatch`'s. A link
 * runs backward when the box its target stands for ends before the box its
 * source stands for starts, along the group's flow: its own direction, else
 * its nearest enclosing group's (mermaid#6337's LR StateSyncFlow in a TB
 * chart), else the authored direction, else the family default, top to
 * bottom. A link between a group and its own member is not judged.
 * Flowchart and State; counts links. */
export function authoredOrderReversed(layout: RenderedLayout, source = ''): number {
  const graph = layout.kind === 'flowchart' || layout.kind === 'state' ? flowchartGraph(source) : undefined
  if (!graph) return 0
  const boxes = new Map<string, Box & { parentId?: string }>([...layout.groups, ...layout.nodes].map(box => [box.id, box]))
  const own = ownDirectionGroups(source), direction = authoredDirection(source) ?? 'TB'
  const chain = (id: string): string[] => { const ids = [id]; for (let at = boxes.get(id)?.parentId; at; at = boxes.get(at)?.parentId) ids.push(at); return ids }
  const flowOf = (group: string | undefined): Direction => { for (let at = group; at; at = boxes.get(at)?.parentId) if (own.has(at)) return own.get(at)!; return direction }
  // Each link as the pair of boxes it joins in the innermost group holding both ends.
  type Link = { from: string; to: string; group?: string; visible: boolean }
  const links: Link[] = []
  for (const edge of graph.edges) {
    if (edge.source === edge.target || !boxes.has(edge.source) || !boxes.has(edge.target)) continue
    const from = chain(edge.source), to = chain(edge.target)
    if (from.includes(edge.target) || to.includes(edge.source)) continue
    const group = from.slice(1).find(id => to.includes(id))
    const stand = (ids: string[]) => group === undefined ? ids[ids.length - 1]! : ids[ids.indexOf(group) - 1]!
    links.push({ from: stand(from), to: stand(to), group, visible: edge.style !== 'invisible' })
  }
  // A box takes part only in links of its parent group, so one reading holds
  // them all; the layout reads its links forward by the same rule.
  const flags = forwardLinkFlags(links.map(link => ({ source: link.from, target: link.to })))
  const forward = links.filter((_, index) => flags[index])
  const component = components(layout, links.map(link => ({ from: link.from, to: link.to }) as LayoutEdge))
  return forward.filter(link => {
    if (!link.visible || component.get(link.from) !== component.get(link.to)) return false
    const extent = flowExtent(flowOf(link.group))
    return extent(boxes.get(link.to)!)[1] <= extent(boxes.get(link.from)!)[0] + 0.5
  }).length
}

/** The graph a Flowchart or State source draws: a Flowchart's typed body,
 * or, where the typed body keeps the source opaque (Markdown strings, for
 * one) or is not a Flowchart's, the renderer's own parse of it, whose
 * subgraphs are a State diagram's composites and concurrency regions.
 * Undefined when neither parses. */
export function flowchartGraph(source: string): MermaidGraph | undefined {
  if (!source) return undefined
  const parsed = parseRegisteredMermaid(source)
  if (parsed.ok && parsed.value.body.kind === 'flowchart') return parsed.value.body.graph
  try { return parseMermaid(source.replace(/\r\n/g, '\n').replace(/^\s*---\n[\s\S]*?\n---\n/, '')) } catch { return undefined }
}

/** Flowchart subgraphs and State composites with an authored `direction`
 * whose internal edges are drawn mostly against it (official State #17's
 * `B`, LR with a --> b). An internal edge joins two of the subgraph's
 * recursive members (an edge to the subgraph itself is not one; `~~~` links
 * count, since authors place members with them). It follows the direction
 * when its target starts at or after its source's far edge along the authored
 * axis and sense, as `directionMismatch` reads an advancing edge; a target
 * beside its source (a row drawn for TB, a column for LR) or behind it does
 * not. Edges inside a nested subgraph that declares its own direction are
 * that subgraph's, and an edge on a cycle of the subgraph's own internal
 * edges is not judged (some edge of such a cycle must run back; a cycle
 * through outside nodes is broken outside). A subgraph is counted when the
 * edges that do not follow outnumber those that do. A subgraph with no
 * internal edge gives the drawing nothing to follow, so it is never judged:
 * this reads the drawing against the author's statement, not against the
 * layout's own rule for when to honour it. */
export function groupDirection(layout: RenderedLayout, source = ''): number {
  const graph = layout.kind === 'flowchart' || layout.kind === 'state' ? flowchartGraph(source) : undefined
  if (!graph) return 0
  type Subgraph = typeof graph.subgraphs[number]
  const boxes = new Map<string, Box>([...layout.groups, ...layout.nodes].map(box => [box.id, box]))
  const members = new Map<string, Set<string>>()
  const collect = (subgraph: Subgraph): Set<string> => {
    const own = new Set(subgraph.nodeIds)
    for (const child of subgraph.children) { own.add(child.id); for (const id of collect(child)) own.add(id) }
    members.set(subgraph.id, own)
    return own
  }
  graph.subgraphs.forEach(collect)
  // The member sets of the nearest nested subgraphs that declare their own direction.
  const ownDirection = (subgraph: Subgraph): Set<string>[] => subgraph.children.flatMap(child => child.direction ? [members.get(child.id)!] : ownDirection(child))
  let count = 0
  const judge = (subgraph: Subgraph): void => {
    subgraph.children.forEach(judge)
    if (!subgraph.direction) return
    const own = members.get(subgraph.id)!, inner = ownDirection(subgraph)
    const internal = layout.edges.filter(edge => edge.from !== edge.to && own.has(edge.from) && own.has(edge.to) && boxes.has(edge.from) && boxes.has(edge.to)
      && !inner.some(set => set.has(edge.from) && set.has(edge.to)))
    const component = components(layout, internal)
    const extent = flowExtent(subgraph.direction === 'TD' ? 'TB' : subgraph.direction)
    let follow = 0, other = 0
    for (const edge of internal) {
      if (component.get(edge.from) === component.get(edge.to)) continue
      if (extent(boxes.get(edge.to)!)[0] >= extent(boxes.get(edge.from)!)[1] - 0.5) follow++
      else other++
    }
    if (other > follow) count++
  }
  graph.subgraphs.forEach(judge)
  return count
}

/** Routes drawn against a group's title so that they read as part of it.
 * A route that runs level inside the title strip, between the title band and
 * the first member, underlines the title: the predicate verify reports as
 * EDGE_UNDER_GROUP_TITLE (`compactnessFindings` in src/layout/compactness.ts),
 * over each group's reserved title band as the layout projects it (a State
 * concurrency region projects none). Every top-level Swimlane group is a pool
 * lane whose members sit on ranks shared across the pool, so, as verify reads
 * it, a lane's strip ends at the pool's first row. A route that passes the
 * title's painted text within the route clearance without running through its
 * glyphs (which `textOverMark` counts) abuts the title: zombie-mermaid#2110's
 * Request --> A crosses the band 1.9px past "Cluster" and reads as a bar after
 * it. A crossing at the router's own clearance from the title (9px, mermaid#6131's
 * and pele-3's arrivals) reads as entering the group and is not counted. One
 * per route and group. */
export function underGroupTitle(layout: RenderedLayout, painting?: Painting): number {
  const lanes = layout.kind === 'swimlane' ? layout.groups.filter(group => !group.parentId) : []
  const tops = new Map(layout.nodes.map(node => [node.id, node.y]))
  const laneTops = lanes.flatMap(lane => [...lane.members.flatMap(id => tops.has(id) ? [tops.get(id)!] : []), ...layout.groups.filter(child => child.parentId === lane.id).map(child => child.y)])
  const poolTop = laneTops.length ? Math.min(...laneTops) : undefined
  const groups = layout.groups.map(group => ({ ...group, headerHeight: group.headerHeight ?? 0, ...lanes.includes(group) && poolTop !== undefined ? { contentTop: poolTop } : {} }))
  const marked = new Set(compactnessFindings({ nodes: layout.nodes, edges: layout.edges, groups }).titleStripRoutes.map(f => `${f.edge}\n${f.group}`))
  const ids = new Set(layout.groups.map(group => group.id))
  const titles = (painting?.texts ?? []).filter(text => text.role === 'group-header' && ids.has(text.owner)).flatMap(text => text.lines.map(quad => {
    const xs = quad.map(p => p[0]), ys = quad.map(p => p[1])
    return { group: text.owner, box: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } }
  }))
  for (const edge of layout.edges) {
    if (edge.visibility === 'hidden') continue
    for (const { group, box } of titles) {
      const gaps = edge.path.slice(1).map((b, i) => boxGap(box, edge.path[i]!, b))
      if (gaps.length && Math.min(...gaps) < CLEARANCE && gaps.every(gap => gap > 0)) marked.add(`${edge.id}\n${group}`)
    }
  }
  return marked.size
}

/** Median drawn extent per unit of node area (spread, below) over the real
 * diagrams with at least SPRAWL_MIN_NODES nodes, measured on the 638-diagram
 * corpus at ef7d73140 (n: flowchart 72, state 27, ER 18, swimlane 16, class 14;
 * p95 is 2.9x, 3.4x, 2.8x, 1.9x and 2.2x the median). */
const SPREAD_MEDIAN: Readonly<Record<string, number>> = { flowchart: 5.6, state: 7.0, class: 3.3, er: 3.8, swimlane: 7.2 }
/** Spread this many times the family median marks a clear outlier: it is
 * above the 95th percentile of Flowchart, Class, ER and Swimlane, and in State
 * it separates the three diagrams at 3.1x to 5.1x from the next at 2.2x. */
const SPRAWL_FACTOR = 3
/** Smaller graphs are dominated by a single node or edge's size. */
const SPRAWL_MIN_NODES = 3

/** Area of the box around everything drawn (nodes, groups, visible routes,
 * captions), canvas padding excluded, divided by the total node area: how
 * much space the drawing takes for the boxes it shows. */
export function spread(layout: RenderedLayout): number | undefined {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, nodeArea = 0
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  const addBox = (b: Box) => { add(b.x, b.y); add(b.x + b.w, b.y + b.h) }
  for (const node of layout.nodes) { addBox(node); nodeArea += node.w * node.h }
  layout.groups.forEach(addBox)
  for (const edge of layout.edges) {
    if (edge.visibility === 'hidden') continue
    for (const [x, y] of edge.path) add(x, y)
    if (edge.label?.bounds) addBox(edge.label.bounds)
  }
  return nodeArea > 0 ? (x1 - x0) * (y1 - y0) / nodeArea : undefined
}

/** Families whose edges are not routed connectors: Sankey draws flows as
 * ribbons that cross by design, and sequence and ZenUML messages are straight
 * runs that start and end on lifelines and activation bars. Route findings do
 * not describe what a reader sees there, so they score none; covered text
 * does, so the painting's text findings still count. */
const UNROUTED = new Set(['sankey', 'sequence', 'zenuml'])

/** Texts whose glyphs another text covers, and texts drawn over another
 * subject's mark, in the painting of any family. */
function textOverlaps(painting: Painting | undefined): { textOverText: number; textOverMark: number } {
  const collisions = painting ? textCollisions(painting) : []
  return { textOverText: collisions.filter(c => c.kind === 'text-over-text').length, textOverMark: collisions.filter(c => c.kind === 'text-over-mark').length }
}

export function score(layout: RenderedLayout, input: ScoreInput = {}): Score {
  if (UNROUTED.has(layout.kind)) return { ...Object.fromEntries(FINDINGS.map(key => [key, 0])) as Record<Finding, number>, ...textOverlaps(input.painting), crossings: 0, bends: 0, area: 0 }
  const q = measureQuality(layout)
  const bus = busPairs(layout, input.source), exempt = busContacts(layout, bus)
  return {
    ...textOverlaps(input.painting),
    touches: (q.routeContacts?.touches ?? 0) - exempt.touches,
    sharedRuns: (q.routeContacts?.overlaps ?? 0) - exempt.overlaps + sameTargetRuns(layout),
    nearRuns: nearRuns(layout, bus),
    detachedCaptions: detachedCaptions(layout),
    ambiguousCaptions: ambiguousCaptions(layout),
    clippedCaptions: clippedCaptions(layout),
    borderRuns: (q.routeClearance?.borderRuns ?? 0) + ownBorderRuns(layout).length,
    shortShafts: q.routeClearance?.terminalShafts ?? 0,
    bentArrowheads: input.svg ? bentArrowheads(input.svg) : 0,
    cornerEnds: q.routeClearance?.cornerEnds ?? 0,
    captionConflicts: q.labelConflicts?.total ?? 0,
    labelInkOverlaps: labelInkOverlaps(layout, input.svg && GLYPH_FAMILIES.has(layout.kind) ? paintedGlyphs(input.svg) : []),
    siblingRowSplit: siblingRowSplit(layout, input.source),
    directionMismatch: directionMismatch(layout, input.source),
    authoredOrderReversed: authoredOrderReversed(layout, input.source),
    groupDirection: groupDirection(layout, input.source),
    underGroupTitle: underGroupTitle(layout, input.painting),
    crossings: q.edgeCrossings,
    bends: q.routeGeometry?.bends ?? 0,
    area: Math.round(q.routeGeometry?.area ?? 0),
    ...sprawl(layout),
  }
}

function sprawl(layout: RenderedLayout): { sprawl: number; sprawlRatio?: number } {
  const median = SPREAD_MEDIAN[layout.kind], value = layout.nodes.length >= SPRAWL_MIN_NODES ? spread(layout) : undefined
  if (median === undefined || value === undefined) return { sprawl: 0 }
  const sprawlRatio = Math.round(value / median * 10) / 10
  return { sprawl: sprawlRatio >= SPRAWL_FACTOR ? 1 : 0, sprawlRatio }
}

const total = (keys: readonly Finding[]) => (s: Score): number => keys.reduce((sum, key) => sum + s[key], 0)
export const findingCount = total(FINDINGS)
export const misleadingCount = total(MISLEADING)
export const placementCount = total(PLACEMENT)
