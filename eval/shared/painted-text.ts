// ============================================================================
// Painted text: which reader-visible text other paint covers.
//
// Measured on the Scene the SVG is written from, in the same render call that
// writes it, for every family (all of them lower through the Scene). The Scene
// publishes what the SVG alone does not: which semantic subject owns each
// painted part (owner and enclosing groups), each text's prepared lines and
// each part's world transform. Text is measured as its glyph boxes, one per
// line: the line's advance wide and one font size tall around the line's
// centre, before any halo, turned with the text. A shape is measured by its
// outline (its typed geometry in world coordinates, curves sampled) and its
// painted bounds (src/scene/bounds.ts, the bounds paint certification uses).
//
// `quality:report`, `quality:impact` and `audit:ugly` read this one
// measurement. It imports nothing from src at load time: `paintedTextApi(root)`
// loads the renderer of the checkout at `root`, so quality:impact measures a
// base revision with that revision's renderer and this checkout's rules.
// ============================================================================

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Geometry, SceneDoc, SceneNode, SceneRole } from '../../src/scene/ir.ts'
import type { ScenePaintPrimitive } from '../../src/scene/inspection.ts'
import type { AffineMatrix } from '../../src/scene/transforms.ts'
import type { PaintLayoutCertification } from '../../src/scene/paint-certification.ts'
import type { RenderOptions } from '../../src/types.ts'

export interface Box { x0: number; y0: number; x1: number; y1: number }
type Point = readonly [number, number]
/** A glyph box in world coordinates, inset by half the graze tolerance: its
 * four corners in order (a turned text's box is not axis-aligned). */
export type Quad = readonly Point[]
/** A straight piece of a shape's outline in world coordinates: x0, y0, x1, y1. */
export type Segment = readonly [number, number, number, number]

/** One painted part: its own id, its semantic owner, every subject it is
 * drawn for (owner and enclosing groups), and its paint order. */
export interface Part { id: string; role: SceneRole; owner: string; subjects: string[]; order: number }
export interface PaintedText extends Part { text: string; lines: Quad[] }
/** A shape or a connector: its painted bounds, its outline, whether its fill
 * hides what is under it, and whether it is a stroke without an area (a
 * connector, or an unfilled line or polyline shape). */
export interface PaintedMark extends Part { box: Box; outline: Segment[]; opaque?: true; stroke?: 'connector' | 'line'; ends?: Point[] }
export interface Painting { family: string; texts: PaintedText[]; marks: PaintedMark[] }

const ROOT = resolve(import.meta.dir, '..', '..')

type Api = {
  prepareRenderInput: typeof import('../../src/agent/render-input.ts').prepareRenderInput
  resolveRenderRequestForExecution: typeof import('../../src/render-contract.ts').resolveRenderRequestForExecution
  positionFamilyForDirectRender: typeof import('../../src/positioning.ts').positionFamilyForDirectRender
  /** The same render adapter's name before 8d0c345d4 renamed it, for a
   * base revision older than that rename. */
  positionFamilyForNativeRender?: typeof import('../../src/positioning.ts').positionFamilyForDirectRender
  renderPositionedMermaidSVG: typeof import('../../src/graphical-render.ts').renderPositionedMermaidSVG
  createScenePartCapture: typeof import('../../src/scene/part-capture.ts').createScenePartCapture
  inspectScenePrimitives: typeof import('../../src/scene/inspection.ts').inspectScenePrimitives
  scenePrimitiveSource: typeof import('../../src/scene/inspection.ts').scenePrimitiveSource
  scenePrimitiveMatrix: typeof import('../../src/scene/inspection.ts').scenePrimitiveMatrix
  visitTypedPathSegments: typeof import('../../src/scene/bounds.ts').visitTypedPathSegments
}

/** What a render may vary besides the source: a registered look (a style
 * name such as `accessible-high-contrast`), which can change sizes, padding,
 * fonts and strokes, and so the layout; or any other render options
 * (`render`), for a gate that varies them. */
export interface PaintOptions { look?: string; render?: RenderOptions }

/** A function that renders one source with the renderer of the checkout at
 * `root` and returns its SVG (renderMermaidSVG's output with
 * `embedFontImport: false`, and `style: [look]` when a look is given), its
 * painting, and the final paint certification the render issued with that
 * SVG (absent for a family the Scene does not draw). */
export async function paintedTextApi(root = ROOT): Promise<(source: string, options?: PaintOptions) => { svg: string; painting: Painting; certification?: PaintLayoutCertification }> {
  await import(`${root}/src/index.ts`)
  const api: Api = {
    ...await import(`${root}/src/agent/render-input.ts`),
    ...await import(`${root}/src/render-contract.ts`),
    ...await import(`${root}/src/positioning.ts`),
    ...await import(`${root}/src/graphical-render.ts`),
    ...await import(`${root}/src/scene/part-capture.ts`),
    ...await import(`${root}/src/scene/inspection.ts`),
    ...await import(`${root}/src/scene/bounds.ts`),
  }
  // Certification is opt-in from plan decision 45: ask for it, at a root that
  // has the ask; an older root certifies every render.
  const ask: <T>(run: () => T) => T = existsSync(`${root}/src/shared/certification-ask.ts`)
    ? (await import(`${root}/src/shared/certification-ask.ts`)).withCertificationAsked.bind(undefined, 'refuse') : run => run()
  return (source, options = {}) => ask(() => {
    const input = api.prepareRenderInput(source)
    const request = api.resolveRenderRequestForExecution(input.source, { embedFontImport: false, ...options.render, ...options.look ? { style: [options.look] } : {} }, 'svg', undefined, input.resolutionOptions)
    const layout = (api.positionFamilyForDirectRender ?? api.positionFamilyForNativeRender!)(request)
    const capture = api.createScenePartCapture()
    const { svg, layoutCertification } = api.renderPositionedMermaidSVG(request, layout, [], capture)
    if (!capture.scene) throw new Error('the renderer did not lower a Scene')
    return { svg, painting: painting(capture.scene, api), ...layoutCertification ? { certification: layoutCertification } : {} }
  })
}

/** Overlap (px) below which paint only grazes a glyph box. */
const TOLERANCE = 2
const INSET = TOLERANCE / 2

const apply = (m: AffineMatrix, x: number, y: number): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

/** The box inset by half the tolerance on every side (paint meets the inset
 * only where it reaches more than the tolerance into the box), in world
 * coordinates. */
const inset = (box: Box, m: AffineMatrix): Quad =>
  [apply(m, box.x0 + INSET, box.y0 + INSET), apply(m, box.x1 - INSET, box.y0 + INSET), apply(m, box.x1 - INSET, box.y1 - INSET), apply(m, box.x0 + INSET, box.y1 - INSET)]

/** Glyph boxes of a text, one per line, in the text's own coordinates: each
 * line its advance wide (placed by the anchor) and one font size tall around
 * the line's centre. Lines stack by line height around the block centre the
 * writer uses (src/scene/bounds.ts nodeWorldBounds). */
function lineBoxes(lines: readonly { width: number; text: string }[], x: number, centre: number, anchor: 'start' | 'middle' | 'end' | undefined, lineHeight: number, fontSize: number): Box[] {
  const top = centre - lines.length * lineHeight / 2
  return lines.flatMap((line, i) => {
    if (!line.text.trim() || !(line.width > 0)) return []
    const x0 = anchor === 'middle' ? x - line.width / 2 : anchor === 'end' ? x - line.width : x
    const mid = top + (i + 0.5) * lineHeight
    return [{ x0, y0: mid - fontSize / 2, x1: x0 + line.width, y1: mid + fontSize / 2 }]
  })
}

type TextNode = Extract<SceneNode, { kind: 'text' }>
type ConnectorNode = Extract<SceneNode, { kind: 'connector' }>
type Block = NonNullable<TextNode['block']>
const blockLines = (block: Block) => block.lineBlocks.map(line => ({ width: line.width, text: line.runs.map(run => run.text).join('') }))

function textLines(node: TextNode): Box[] {
  const block = node.block
  const layout = node.textLayout ?? (block ? { width: block.width, height: block.height, lineHeight: block.lineHeight, offsetY: -node.fontSize * 0.35 } : undefined)
  if (!layout) return []
  const lines = block ? blockLines(block) : Array.from({ length: Math.max(1, Math.round(layout.height / layout.lineHeight)) }, () => ({ width: layout.width, text: node.text }))
  return lineBoxes(lines, node.x, node.y + layout.offsetY, node.anchor, layout.lineHeight, node.fontSize)
}

function inlineLabelLines(node: ConnectorNode, index: number): Box[] {
  const label = node.labels[index]
  const block = label?.block
  if (!label?.anchor || !block) return []
  const centre = label.anchor.y - Math.max(0, label.clearance ?? 0) - block.fontSize * 0.35
  return lineBoxes(blockLines(block), label.anchor.x, centre, label.textAnchor, block.lineHeight, block.fontSize)
}

/** Pieces per sampled curve or ellipse quarter. */
const STEPS = 8

/** A geometry's outline as straight pieces in world coordinates. Curves are
 * sampled; an arc, which the typed path reader bounds but does not trace, is
 * outlined by its bounds. */
function outline(geometry: Geometry, m: AffineMatrix, api: Api): Segment[] {
  const ring = (points: readonly Point[], closed: boolean): Segment[] => {
    const world = points.map(([x, y]) => apply(m, x, y))
    return world.slice(closed ? 0 : 1).map((p, i) => { const q = closed ? world[(i + 1) % world.length]! : world[i]!; return [q[0], q[1], p[0], p[1]] as const })
  }
  const box = (x0: number, y0: number, x1: number, y1: number) => ring([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true)
  const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
    ring(Array.from({ length: 4 * STEPS }, (_, i) => [cx + rx * Math.cos(i * Math.PI / (2 * STEPS)), cy + ry * Math.sin(i * Math.PI / (2 * STEPS))] as const), true)
  switch (geometry.kind) {
    case 'rect': return box(geometry.x, geometry.y, geometry.x + geometry.width, geometry.y + geometry.height)
    case 'circle': return ellipse(geometry.cx, geometry.cy, geometry.r, geometry.r)
    case 'ellipse': return ellipse(geometry.cx, geometry.cy, geometry.rx, geometry.ry)
    case 'line': return ring([[geometry.x1, geometry.y1], [geometry.x2, geometry.y2]], false)
    case 'polygon': return ring(geometry.points.map(p => [p.x, p.y] as const), true)
    case 'polyline': return ring(geometry.points.map(p => [p.x, p.y] as const), false)
    case 'compound': return geometry.children.flatMap(child => outline(child, m, api))
    case 'path': {
      const out: Segment[] = []
      api.visitTypedPathSegments(geometry.d, segment => {
        if (segment.line) out.push(...ring(segment.line.map(p => [p.x, p.y] as const), false))
        else if (segment.cubic) {
          const [a, b, c, d] = segment.cubic
          out.push(...ring(Array.from({ length: STEPS + 1 }, (_, i) => {
            const t = i / STEPS, u = 1 - t
            return [u ** 3 * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t ** 3 * d.x, u ** 3 * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t ** 3 * d.y] as const
          }), false))
        } else out.push(...box(segment.bounds.x, segment.bounds.y, segment.bounds.right, segment.bounds.bottom))
        return true
      })
      return out
    }
  }
}

/** The two ends of an open line or polyline, in world coordinates. */
function ends(geometry: Extract<Geometry, { kind: 'line' | 'polyline' }>, m: AffineMatrix): Point[] {
  const points = geometry.kind === 'line' ? [{ x: geometry.x1, y: geometry.y1 }, { x: geometry.x2, y: geometry.y2 }] : geometry.points
  return points.length ? [apply(m, points[0]!.x, points[0]!.y), apply(m, points.at(-1)!.x, points.at(-1)!.y)] : []
}

/** Paint that hides what is under it: a fill neither absent nor transparent. */
export const opaque =(paint: { fill?: string; fillOpacity?: string; opacity?: string }) =>
  !!paint.fill && !/^(?:none|transparent)$/i.test(paint.fill.trim()) && Number(paint.fillOpacity ?? 1) !== 0 && Number(paint.opacity ?? 1) !== 0

function painting(scene: SceneDoc, api: Api): Painting {
  const texts: PaintedText[] = [], marks: PaintedMark[] = []
  // Tooltips and other state-only artwork are not on the page a reader sees.
  const stateOnly = new Set<SceneNode>()
  const walk = (nodes: readonly SceneNode[], conditional: boolean): void => nodes.forEach(node => {
    const hidden = conditional || node.visibility === 'conditional'
    if (node.kind === 'group') walk(node.children.map(child => child.node), hidden)
    else if (hidden) stateOnly.add(node)
  })
  walk(scene.parts, false)
  for (const primitive of api.inspectScenePrimitives(scene).primitives as readonly ScenePaintPrimitive[]) {
    if (primitive.coverage !== 'measured' || !primitive.bounds) continue
    const source = api.scenePrimitiveSource(primitive)
    if (!source || stateOnly.has(source)) continue
    const part: Part = { id: primitive.id, role: primitive.role, owner: primitive.owner.id, subjects: [primitive.owner.id, ...primitive.ancestors.map(a => a.id)], order: primitive.order }
    const matrix = api.scenePrimitiveMatrix(primitive) ?? [1, 0, 0, 1, 0, 0]
    if (primitive.kind === 'text') {
      const inline = primitive.key.match(/\.label\.(\d+)$/)
      const local = source.kind === 'text' ? textLines(source) : source.kind === 'connector' && inline ? inlineLabelLines(source, Number(inline[1])) : []
      const lines = local.filter(box => box.x1 - box.x0 > TOLERANCE && box.y1 - box.y0 > TOLERANCE).map(box => inset(box, matrix))
      if (lines.length) texts.push({ ...part, text: primitive.text?.displayed ?? '', lines })
    } else if (source.kind === 'shape') {
      const b = primitive.bounds
      const filled = [source.paint, ...source.childPaints ?? []].some(opaque)
      marks.push({
        ...part, box: { x0: b.x, y0: b.y, x1: b.right, y1: b.bottom }, outline: outline(source.geometry, matrix, api),
        ...(filled ? { opaque: true as const } : source.geometry.kind === 'line' || source.geometry.kind === 'polyline' ? { stroke: 'line' as const, ends: ends(source.geometry, matrix) } : {}),
      })
    } else if (source.kind === 'connector' && primitive.kind === 'connector') {
      // A connector is measured along its routed points (a curve's
      // deterministic polyline projection), one run per subpath.
      const g = source.route.geometry, b = primitive.bounds
      const runs = g.kind === 'line' ? [[{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }]] : g.kind === 'path' && g.subpaths?.length ? g.subpaths.map(sub => sub.points) : [g.points]
      marks.push({
        ...part, box: { x0: b.x, y0: b.y, x1: b.right, y1: b.bottom }, outline: runs.flatMap(run => outline({ kind: 'polyline', points: run }, matrix, api)),
        stroke: 'connector', ends: runs.flatMap(run => ends({ kind: 'polyline', points: run }, matrix)),
      })
    }
  }
  return { family: scene.family, texts, marks }
}

/** Two convex polygons (a segment is a two-point one) share more than a point
 * on every axis: no edge normal of either separates them. */
function overlaps(a: readonly Point[], b: readonly Point[]): boolean {
  for (const shape of [a, b]) for (let i = 0; i < shape.length; i++) {
    const [x0, y0] = shape[i]!, [x1, y1] = shape[(i + 1) % shape.length]!
    const nx = y0 - y1, ny = x1 - x0
    if (nx === 0 && ny === 0) continue
    const pa = a.map(([x, y]) => x * nx + y * ny), pb = b.map(([x, y]) => x * nx + y * ny)
    if (Math.max(...pa) <= Math.min(...pb) + 1e-9 || Math.max(...pb) <= Math.min(...pa) + 1e-9) return false
  }
  return true
}

/** The mark's outline runs through the glyph box. A glyph box that reaches
 * into a shape without lying wholly inside it crosses its outline, and a
 * shape wholly inside the box has its whole outline there. */
const crosses = (m: PaintedMark, line: Quad) => m.outline.some(([x0, y0, x1, y1]) => overlaps(line, [[x0, y0], [x1, y1]]))

/** The point lies inside the mark's outline (nonzero winding over its
 * pieces), not merely inside its bounds: a turned pill's axis-aligned box
 * covers corners the pill does not paint. */
function within(m: PaintedMark, [x, y]: Point): boolean {
  if (x < m.box.x0 || x > m.box.x1 || y < m.box.y0 || y > m.box.y1) return false
  let winding = 0
  for (const [x0, y0, x1, y1] of m.outline) {
    if ((y0 <= y) === (y1 <= y)) continue
    const side = (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)
    if (y1 > y0 && side > 0) winding++
    else if (y1 < y0 && side < 0) winding--
  }
  return winding !== 0
}

/** The point lies inside a glyph box (a convex quad). */
function inQuad(quad: Quad, [x, y]: Point): boolean {
  let sign = 0
  for (let i = 0; i < quad.length; i++) {
    const [x0, y0] = quad[i]!, [x1, y1] = quad[(i + 1) % quad.length]!
    const side = Math.sign((x1 - x0) * (y - y0) - (x - x0) * (y1 - y0))
    if (side && sign && side !== sign) return false
    sign ||= side
  }
  return true
}

/** The glyph box lies inside the mark: within its outline, which it does not cross. */
const holds = (m: PaintedMark, line: Quad) => line.every(point => within(m, point)) && !crosses(m, line)

/** Hairlines: painted bounds within the tolerance on one axis (grid, rail
 * and divider rules). Like connectors they have no area to write on, so they
 * count only where they run through a glyph box. Plates are abutting
 * background tiles whose shared edge is not drawn (Quadrant). */
const hairline = (m: PaintedMark) => m.box.x1 - m.box.x0 <= TOLERANCE || m.box.y1 - m.box.y0 <= TOLERANCE
const SURFACES: ReadonlySet<string> = new Set(['plate'])
/** Families whose connectors are flow bands that labels sit over behind a
 * halo by design (Sankey). */
const BANDS: ReadonlySet<string> = new Set(['sankey'])

const related = (a: Part, b: Part) => a.subjects.includes(b.owner) || b.subjects.includes(a.owner)

export interface TextCollision { kind: 'text-over-text' | 'text-over-mark'; text: PaintedText; other: Part; detail: string }

/** Text a reader cannot read whole because other paint covers its glyphs or
 * runs through them:
 *
 * - `text-over-text`: the glyph boxes of two texts overlap. The same text
 *   painted twice in one place (a halo copy) is one text.
 * - `text-over-mark`: the outline of a shape drawn for another subject (a
 *   node, a bar, a point, a frame, a leader line) runs through a glyph box,
 *   or an opaque one is painted over the text and hides it. A shape the text
 *   lies inside without its outline crossing is the surface it is written on
 *   (a group frame, a bar holding its value, a Venn label inside another
 *   set's circle). A stroke without an area (a connector, an unfilled line or
 *   polyline, a hairline rule) counts where it runs through a glyph box,
 *   whoever it is drawn for: a Wardley component's own link through its
 *   label, a Timeline rail through a section title, an XY series line
 *   through a point label. Not counted: areas drawn for the text's own
 *   subject or for a group it is drawn in (its own artwork, whose outline
 *   ends at or touches the label's frame); a connector the text is a caption
 *   of (it sits on its own route by design); a shape that the text's own
 *   opaque surface is painted over (a caption's pill over its route, a note
 *   card laid over an activation bar, a commit label's pill over a branch
 *   rail); plates; and Sankey flow bands, which labels sit over behind a
 *   halo.
 *
 * Each pair counts once.
 */
export function textCollisions(p: Painting): TextCollision[] {
  const out: TextCollision[] = []
  const describe = (t: PaintedText) => JSON.stringify(t.text.length > 40 ? `${t.text.slice(0, 39)}…` : t.text)
  p.texts.forEach((a, i) => {
    for (const b of p.texts.slice(i + 1)) {
      const copy = a.text === b.text && a.lines.length === b.lines.length
        && a.lines.every((line, k) => line.every(([x, y], c) => Math.hypot(x - b.lines[k]![c]![0], y - b.lines[k]![c]![1]) < 0.5))
      if (!copy && a.lines.some(la => b.lines.some(lb => overlaps(la, lb)))) out.push({ kind: 'text-over-text', text: a, other: b, detail: `${describe(a)} overlaps ${describe(b)}` })
    }
  })
  for (const t of p.texts) {
    const seen = new Set<string>()
    const surfaces = p.marks.filter(m => m.opaque && related(t, m) && t.lines.every(line => holds(m, line)))
    for (const m of p.marks) {
      if (SURFACES.has(m.role) || seen.has(m.owner)) continue
      if (m.stroke || hairline(m)) {
        if (m.stroke === 'connector' && (BANDS.has(p.family) || related(t, m))) continue
        // Through a glyph box: not ending in it (a leader pointing at its
        // label), and not masked there by an opaque surface painted over the
        // stroke and under the text (a bar over a grid rule).
        if (!t.lines.some(line => crosses(m, line) && !m.ends?.some(end => inQuad(line, end))
          && !p.marks.some(s => s.opaque && s.order > m.order && s.order < t.order && holds(s, line)))) continue
      } else {
        if (related(t, m)) continue
        const hidden = m.opaque && m.order > t.order && t.lines.some(line => holds(m, line))
        if (!hidden && !t.lines.some(line => crosses(m, line))) continue
      }
      if (surfaces.some(surface => surface.order > m.order)) continue
      seen.add(m.owner)
      out.push({ kind: 'text-over-mark', text: t, other: m, detail: `${describe(t)} over ${m.role} ${JSON.stringify(m.owner)}` })
    }
  }
  return out
}
