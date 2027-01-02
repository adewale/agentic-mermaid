import { serializeTransform } from './transforms.ts'
import { markerDestinations } from './marker-order.ts'
import { capturedPart } from './part-capture.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
// ============================================================================
// RoughBackend (SPEC §3.2/§11 phase 3) — rough.js-backed sketch serialization
// of the SceneGraph. Headless (RoughGenerator + opsToPath, no DOM), version-
// pinned, and deterministic: every stochastic mark is seeded per the §8
// contract — hash(options.seed, stableSceneNodeId, substream) — so identical
// input yields identical bytes.
//
// Role-aware by design (the Freestyle select→perturb shape): diagram shapes
// and connectors are redrawn as sketchy strokes; axes, grids, chrome, icons,
// legends, and ALL text stay crisp so charts remain readable. Labels get a
// page-colored paint-order halo (cartographic practice: text drawn last,
// never perturbed — SPEC §7). Marker defs pass through with
// their authored markerUnits (including SVG's strokeWidth default). The
// original connector
// element is kept as an invisible carrier (stroke-opacity="0"), preserving
// class/data-* attributes and hit geometry under the sketch; its markers move
// to an identity-free invisible twin painted after the sketch, so arrowheads
// lie over their own line as in crisp.
//
// Shape paint truth still comes from the mark's owned-format element attributes
// with semantic MarkPaint as the fallback for class-painted marks. Connector
// paint/stroke/route truth is wholly typed: styled backends never inspect a
// connector's backend-private serialization. A shape child with
// stroke="none" — or an author-suppressed stroke-width of 0 — never grows a
// synthesized outline, and fills keep their semantic colors (gantt status,
// pie slices) unless the style's fill policy redraws them. A solid mark
// (ShapeMark.solidFill) keeps its filled pieces crisp in every look.
// ============================================================================

import { RoughGenerator } from 'roughjs/bin/generator'
import type { Geometry, MarkPaint, SceneDoc, SceneNode, ScenePoint, SceneTransform, ShapeMark, ConnectorMark, TextMark } from './ir.ts'
import { connectorSubpaths } from './connector-geometry.ts'
import type { StyleBackend, StyleBackendContext } from './backend.ts'
import { composeGroup, pageRectFor } from './backend.ts'
import { PAINT_MARGIN } from './paint-margin.ts'
import { expandSceneBounds, geometryBounds, unionSceneBounds, visitTypedPathSegments } from './bounds.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { nodeSeed } from './seed.ts'
import { topLevelElements } from './fidelity.ts'
import type { StyleSpec } from './style-registry.ts'
import { ensureSvgIdentity } from './identity.ts'
import { sceneRoleTraits } from './roles.ts'
import { graphicalBackendCapabilityClaims } from './capabilities.ts'
import { admitBackendSceneDocument } from './external-data-snapshot.ts'
import { sceneNodeSerialization } from './serialization.ts'
import { hideOccludedInk, occluderOf, type Occluder } from './sketch-occlusion.ts'
import { registerSketchEvidenceRenderer, type SketchInk, type SketchPaintLeaf, type SketchStrokeProjection } from './sketch-evidence.ts'
export type { SketchInk, SketchStrokeProjection } from './sketch-evidence.ts'
import { escapeAttr } from '../multiline-utils.ts'
import { contrastRatio, WCAG_AA_LARGE_TEXT_CONTRAST, WCAG_AA_TEXT_CONTRAST } from '../shared/color-math.ts'
import { resolvedColorValue, type DiagramColors } from '../theme.ts'

const gen = new RoughGenerator()

export interface RoughParams {
  roughness: number
  bowing: number
  passes: number
  strokeWidth: number
  fill: 'none' | 'hachure' | 'solid' | 'wash'
  hachureAngle: number
  hachureGap: number
  fillWeight: number
  /** Keep every vertex where the geometry puts it (a line's ends meet the
   * marks it runs between); otherwise ends jitter like the rest. */
  preserveVertices?: boolean
}

/** Semantic opacity of a replacement geometry's fill and of its stroke: a
 * mark's whole opacity times its fill- or stroke-opacity. */
export interface SketchOpacity {
  fill?: string | number
  stroke?: string | number
}

/** The opacities an element of a shape's serialization paints with. */
function elementOpacity(attrs: ReadonlyMap<string, string>, paint: MarkPaint): SketchOpacity | undefined {
  const whole = attrs.get('opacity') ?? paint.opacity
  const fill = attrs.get('fill-opacity') ?? paint.fillOpacity
  const stroke = attrs.get('stroke-opacity') ?? paint.strokeOpacity
  if (whole === undefined && fill === undefined && stroke === undefined) return undefined
  const combine = (part: string | undefined) => part === undefined ? whole : whole === undefined ? part : Number(whole) * Number(part)
  return { fill: combine(fill), stroke: combine(stroke) }
}

/** Whether an element of a shape's serialization paints a fill that hides
 * what is under it. */
function opaqueFill(attrs: ReadonlyMap<string, string>, paint: MarkPaint): boolean {
  const fill = attrOrPaint(attrs.get('fill'), paint.fill)
  if (fill === undefined || fill === 'none' || fill === 'transparent') return false
  const opacity = elementOpacity(attrs, paint)?.fill
  return opacity === undefined || Number(opacity) >= 1
}

/** The one writer of a sketch path's markup. */
export function writeSketchInk(ink: SketchInk): string {
  const strokeOpacity = ink.strokeOpacity === undefined ? '' : ` stroke-opacity="${escapeAttr(ink.strokeOpacity)}"`
  switch (ink.form) {
    case 'stroke': return `<path d="${ink.d}" fill="none" stroke="${ink.stroke}" stroke-width="${ink.strokeWidth}" ${projectedStrokeAttributes(ink.projection)}${strokeOpacity} />`
    case 'fill': return `<path d="${ink.d}" fill="${ink.fill}" fill-opacity="${escapeAttr(ink.fillOpacity!)}" stroke="none" />`
    case 'line': return `<path d="${ink.d}" fill="${ink.fill}" stroke="${ink.stroke}" stroke-width="${ink.strokeWidth}"${strokeOpacity} />`
    case 'glaze': return `<path d="${ink.d}" fill="${ink.fill}" fill-opacity="${escapeAttr(ink.fillOpacity!)}" stroke="${ink.stroke}" stroke-width="${ink.strokeWidth}"${strokeOpacity} />`
    case 'ribbon': {
      const projection = ink.projection
      const attrs = projection ? [
        ...(projection.opacity !== undefined ? [`opacity="${escapeAttr(String(projection.opacity))}"`] : []),
        ...(projection.paintOrder !== undefined ? [`paint-order="${escapeAttr(projection.paintOrder)}"`] : []),
        ...(projection.mixBlendMode !== undefined ? [`style="mix-blend-mode:${projection.mixBlendMode}"`] : []),
      ].join(' ') : ''
      const fillOpacity = ink.fillOpacity === undefined ? '' : ` fill-opacity="${escapeAttr(ink.fillOpacity)}"`
      return `<path d="${ink.d}" fill="${ink.fill}" stroke="none"${fillOpacity}${attrs ? ` ${attrs}` : ''} />`
    }
  }
}

export function writeSketchInks(inks: readonly SketchInk[]): string {
  return inks.map(writeSketchInk).join('\n')
}

/** A pluggable geometry renderer: return null to fall back to rough.js.
 *  HybridBackend supplies perfect-freehand ribbons and watercolor washes;
 *  RoughBackend uses pure rough.js. */
export type GeometrySketcher = (
  geom: Geometry,
  opts: {
    seed: number
    stroke: string
    width: number
    fill: string | undefined
    p: RoughParams
    style: StyleSpec | undefined
    dash: string | undefined
    strokeProjection: SketchStrokeProjection | undefined
    /** Semantic opacity for shape replacement geometry. */
    opacity: SketchOpacity | undefined
  },
) => readonly SketchInk[] | null

/** Per-render walk state — threaded, never module-global, so backends can
 *  nest or interleave without clobbering each other's sketcher. */
interface Walk {
  ctx: StyleBackendContext
  p: RoughParams
  sketcher?: GeometrySketcher
  /** The document palette, which resolves the page a text halo paints. */
  colors?: DiagramColors
  /** Top-level marker twins to place once the body ink is known. */
  twins?: Map<number, string>
  /** Typed leaves for ordering and certification. */
  evidence?: { leaves: Map<string, readonly SketchPaintLeaf[]>; after?: Map<number, SketchPaintLeaf[]>; unproved: { id: string; message: string }[] }
}

/** Opacities as written: a whole opacity times a part's own. */
function opacityProduct(whole: string | number | undefined, part: string | number | undefined): string | undefined {
  if (whole === undefined) return part === undefined ? undefined : String(part)
  return part === undefined ? String(whole) : String(Number(whole) * Number(part))
}

/** Whether a path has a join: two segments meeting at a point, where its
 * stroke-linejoin paints. Rough sketches draw each stroke pass as its own
 * single-segment subpath, where the join attribute paints nothing. Data that
 * cannot be read counts as joined. */
function inkHasJoins(d: string): boolean {
  let last: ScenePoint | undefined, joined = false
  const read = visitTypedPathSegments(d, segment => {
    const ends = segment.line ?? (segment.cubic ? [segment.cubic[0], segment.cubic[3]] as const : undefined)
    if (!ends || last && last.x === ends[0].x && last.y === ends[0].y) { joined = true; return false }
    last = ends[1]
    return true
  })
  return !read || joined
}

/** The paint a sketch path's markup writes. A join that the path never
 * paints is reported as round, which paints the same. */
function inkPaint(ink: SketchInk): MarkPaint {
  const paint = writtenInkPaint(ink)
  return paint.stroke !== 'none' && paint.strokeLinejoin !== 'round' && !inkHasJoins(ink.d)
    ? { ...paint, strokeLinejoin: 'round' }
    : paint
}

function writtenInkPaint(ink: SketchInk): MarkPaint {
  const projection = ink.projection ?? {}
  const strokeOpacity = opacityProduct(projection.opacity, ink.strokeOpacity)
  switch (ink.form) {
    case 'stroke': return {
      fill: 'none', stroke: ink.stroke, strokeWidth: ink.strokeWidth!,
      strokeLinecap: projection.lineCap ?? 'round', strokeLinejoin: projection.lineJoin ?? 'round',
      ...(projection.miterLimit !== undefined ? { strokeMiterlimit: String(projection.miterLimit) } : {}),
      ...(projection.dashArray !== undefined ? { strokeDasharray: projection.dashArray } : {}),
      ...(projection.dashOffset !== undefined ? { strokeDashoffset: String(projection.dashOffset) } : {}),
      ...(strokeOpacity !== undefined ? { strokeOpacity } : {}),
      ...(projection.paintOrder !== undefined ? { paintOrder: projection.paintOrder } : {}),
      ...(projection.nonScaling ? { vectorEffect: 'non-scaling-stroke' as const } : {}),
    }
    case 'fill': return { fill: ink.fill, fillOpacity: ink.fillOpacity!, stroke: 'none' }
    case 'line': return { fill: ink.fill, stroke: ink.stroke, strokeWidth: ink.strokeWidth!, ...(ink.strokeOpacity !== undefined ? { strokeOpacity: ink.strokeOpacity } : {}) }
    case 'glaze': return { fill: ink.fill, fillOpacity: ink.fillOpacity!, stroke: ink.stroke, strokeWidth: ink.strokeWidth!, ...(ink.strokeOpacity !== undefined ? { strokeOpacity: ink.strokeOpacity } : {}) }
    case 'ribbon': return {
      fill: ink.fill, stroke: 'none',
      ...(ink.fillOpacity !== undefined ? { fillOpacity: ink.fillOpacity } : {}),
      ...(projection.opacity !== undefined ? { opacity: String(projection.opacity) } : {}),
      ...(projection.paintOrder !== undefined ? { paintOrder: projection.paintOrder } : {}),
    }
  }
}

/** Which line ink a sketch path is: a stroke along its data, or a ribbon
 * filling the outline its data traces. A plain fill is not line ink. */
function inkKind(ink: SketchInk): SketchPaintLeaf['ink'] {
  return ink.form === 'ribbon' ? 'filled' : ink.stroke !== 'none' ? 'stroke' : undefined
}

/** A shape's sketch path as the mark it paints: the shape's own identity,
 * ownership and transform, with exactly the path and paint written. */
function shapeInkLeaf(node: ShapeMark, ink: SketchInk): SketchPaintLeaf {
  const kind = inkKind(ink)
  return { node: { ...node, geometry: { kind: 'path', d: ink.d }, paint: inkPaint(ink), childPaints: undefined }, ...(kind ? { ink: kind } : {}) }
}

/** One crisp element of a shape, drawn as its writer draws it. */
function shapePieceLeaf(node: ShapeMark, index: number, paint?: MarkPaint): SketchPaintLeaf {
  if (node.geometry.kind !== 'compound' && !paint) return { node }
  const piece = node.geometry.kind === 'compound' ? node.geometry.children[index]! : node.geometry
  const piecePaint = node.geometry.kind === 'compound' ? node.childPaints?.[index] ?? node.paint : node.paint
  return { node: { ...node, geometry: piece, paint: paint ?? piecePaint, childPaints: undefined } }
}

function recordLeaves(walk: Walk, key: string | undefined, leaves: readonly SketchPaintLeaf[]): void {
  if (key !== undefined) walk.evidence?.leaves.set(key, leaves)
}

function paramsOf(style: StyleSpec | undefined): RoughParams {
  return {
    roughness: style?.roughness ?? 1.0,
    bowing: style?.bowing ?? 1,
    passes: style?.passes ?? 2,
    strokeWidth: style?.strokeWidth ?? 1.6,
    fill: style?.fill ?? 'none',
    hachureAngle: style?.hachureAngle ?? -41,
    hachureGap: style?.hachureGap ?? 5,
    fillWeight: style?.fillWeight ?? 0.9,
  }
}

function roughOptions(p: RoughParams, seed: number, stroke: string, strokeWidth: number, fill?: string) {
  return {
    seed,
    roughness: p.roughness,
    bowing: p.bowing,
    stroke,
    strokeWidth,
    disableMultiStroke: p.passes < 2,
    ...(fill ? { fill, fillStyle: p.fill === 'solid' ? 'solid' : 'hachure', fillWeight: p.fillWeight, hachureGap: p.hachureGap, hachureAngle: p.hachureAngle } : {}),
    preserveVertices: p.preserveVertices ?? false,
  }
}

function projectedStrokeAttributes(projection: SketchStrokeProjection = {}): string {
  const attrs = [
    `stroke-linecap="${projection.lineCap ?? 'round'}"`,
    `stroke-linejoin="${projection.lineJoin ?? 'round'}"`,
    ...(projection.miterLimit !== undefined ? [`stroke-miterlimit="${escapeAttr(String(projection.miterLimit))}"`] : []),
    ...(projection.dashArray !== undefined ? [`stroke-dasharray="${escapeAttr(projection.dashArray)}"`] : []),
    ...(projection.dashOffset !== undefined ? [`stroke-dashoffset="${escapeAttr(String(projection.dashOffset))}"`] : []),
    ...(projection.opacity !== undefined ? [`stroke-opacity="${escapeAttr(String(projection.opacity))}"`] : []),
    ...(projection.pathLength !== undefined ? [`pathLength="${escapeAttr(String(projection.pathLength))}"`] : []),
    ...(projection.paintOrder !== undefined ? [`paint-order="${escapeAttr(projection.paintOrder)}"`] : []),
    ...(projection.mixBlendMode !== undefined ? [`style="mix-blend-mode:${projection.mixBlendMode}"`] : []),
    ...(projection.nonScaling ? ['vector-effect="non-scaling-stroke"'] : []),
  ]
  return attrs.join(' ')
}

/** A rough Drawable's OpSets as typed sketch paths. */
function opsToInk(
  sets: Array<{ type: string; ops: unknown[] }>,
  stroke: string,
  strokeWidth: number,
  fill: string | undefined,
  p: RoughParams,
  projection: SketchStrokeProjection = {},
  opacity?: SketchOpacity,
): SketchInk[] {
  const out: SketchInk[] = []
  for (const set of sets) {
    const d = gen.opsToPath(set as Parameters<typeof gen.opsToPath>[0], 2)
    if (!d) continue
    if (set.type === 'path') {
      out.push({ form: 'stroke', d, fill: 'none', stroke, strokeWidth: formatSvgNumber(strokeWidth), projection, ...(opacity?.stroke === undefined ? {} : { strokeOpacity: String(opacity.stroke) }) })
    } else if (set.type === 'fillPath') {
      out.push({ form: 'fill', d, fill: fill!, fillOpacity: String(opacity?.fill ?? 0.92), stroke: 'none' })
    } else if (set.type === 'fillSketch') {
      out.push({ form: 'line', d, fill: 'none', stroke: fill!, strokeWidth: formatSvgNumber(p.fillWeight), ...(opacity?.fill === undefined ? {} : { strokeOpacity: String(opacity.fill) }) })
    }
  }
  return out
}

function roundedRectPath(x: number, y: number, w: number, h: number, rx: number, ry: number): string {
  if (rx === ry) {
    // Keep the established sketch and seeded rough strokes for circular corners.
    const rr = rx
    return `M ${x + rr} ${y} L ${x + w - rr} ${y} Q ${x + w} ${y} ${x + w} ${y + rr} L ${x + w} ${y + h - rr} Q ${x + w} ${y + h} ${x + w - rr} ${y + h} L ${x + rr} ${y + h} Q ${x} ${y + h} ${x} ${y + h - rr} L ${x} ${y + rr} Q ${x} ${y} ${x + rr} ${y} Z`
  }
  const right = x + w, bottom = y + h
  return `M ${x + rx} ${y} H ${right - rx} A ${rx} ${ry} 0 0 1 ${right} ${y + ry} V ${bottom - ry} A ${rx} ${ry} 0 0 1 ${right - rx} ${bottom} H ${x + rx} A ${rx} ${ry} 0 0 1 ${x} ${bottom - ry} V ${y + ry} A ${rx} ${ry} 0 0 1 ${x + rx} ${y} Z`
}

/** Draw one geometry with rough.js. `fill` undefined means outline-only.
 *  Exported for HybridBackend's fallback path. */
export function sketchGeometryRough(
  geom: Geometry,
  seed: number,
  stroke: string,
  strokeWidth: number,
  fill: string | undefined,
  p: RoughParams,
  dash?: string,
  strokeProjection?: SketchStrokeProjection,
  opacity?: SketchOpacity,
): SketchInk[] {
  return sketchGeometry(geom, seed, stroke, strokeWidth, fill, p, dash, strokeProjection, opacity)
}

/** Draw one geometry with rough.js. `fill` undefined means outline-only. */
function sketchGeometry(
  geom: Geometry,
  seed: number,
  stroke: string,
  strokeWidth: number,
  fill: string | undefined,
  p: RoughParams,
  dash?: string,
  strokeProjection?: SketchStrokeProjection,
  opacity?: SketchOpacity,
): SketchInk[] {
  const projection = { ...strokeProjection, ...(dash !== undefined ? { dashArray: dash } : {}) }
  const opts = roughOptions(p, seed, stroke, strokeWidth, fill)
  try {
    switch (geom.kind) {
      case 'rect': {
        const rx = Math.min(geom.rx ?? geom.ry ?? 0, geom.width / 2)
        const ry = Math.min(geom.ry ?? geom.rx ?? 0, geom.height / 2)
        if (rx > 0 && ry > 0) {
          return opsToInk(gen.path(roundedRectPath(geom.x, geom.y, geom.width, geom.height, rx, ry), opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
        }
        return opsToInk(gen.rectangle(geom.x, geom.y, geom.width, geom.height, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      }
      case 'circle':
        return opsToInk(gen.circle(geom.cx, geom.cy, geom.r * 2, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'ellipse':
        return opsToInk(gen.ellipse(geom.cx, geom.cy, geom.rx * 2, geom.ry * 2, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'line':
        return opsToInk(gen.line(geom.x1, geom.y1, geom.x2, geom.y2, opts).sets, stroke, strokeWidth, undefined, p, projection, opacity)
      case 'polygon':
        return opsToInk(gen.polygon(geom.points.map(q => [q.x, q.y] as [number, number]), opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'polyline':
        return opsToInk(gen.linearPath(geom.points.map(q => [q.x, q.y] as [number, number]), opts).sets, stroke, strokeWidth, undefined, p, projection, opacity)
      case 'path':
        return opsToInk(gen.path(geom.d, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'compound':
        // Callers handle compound per-child (per-child paint differs).
        return []
    }
  } catch {
    return [] // unsupported path command → caller falls back to crisp
  }
}

function sketchGeometryVia(
  walk: Walk,
  geom: Geometry,
  seed: number,
  stroke: string,
  width: number,
  fill: string | undefined,
  dash?: string,
  strokeProjection?: SketchStrokeProjection,
  opacity?: SketchOpacity,
): readonly SketchInk[] {
  const canonical = geometryBounds(geom)
  // Canonical paint is the geometry widened by half its own stroke.
  const allowed = canonical && expandSceneBounds(canonical, width / 2 + PAINT_MARGIN)
  const fits = (sketched: readonly SketchInk[]): boolean => !allowed || sketchInkWithin(sketched, allowed)
  if (walk.sketcher) {
    const out = walk.sketcher(geom, { seed, stroke, width, fill, p: walk.p, style: walk.ctx.style, dash, strokeProjection, opacity })
    if (out !== null && fits(out)) return out
  }
  // Bowing and jitter grow with a mark's size. A sketch that would ink past
  // the paint margin is redrawn tamer; if none fits, the caller draws it crisp.
  for (const tame of [1, 0.5, 0.25]) {
    const p = tame === 1 ? walk.p : { ...walk.p, roughness: walk.p.roughness * tame, bowing: walk.p.bowing * tame }
    const out = sketchGeometry(geom, seed, stroke, width, fill, p, dash, strokeProjection, opacity)
    if (out.length === 0 || fits(out)) return out
  }
  return []
}

/** A cubic's exact extent: its ends plus the interior extrema where the
 * derivative vanishes. Sketch control points overshoot the drawn curve, so the
 * control hull would reject sketches whose ink fits. */
function cubicInkBounds([p0, p1, p2, p3]: readonly [ScenePoint, ScenePoint, ScenePoint, ScenePoint]): Rectangle {
  const at = (t: number, a: number, b: number, c: number, d: number): number => {
    const u = 1 - t
    return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d
  }
  const range = (a: number, b: number, c: number, d: number): [number, number] => {
    let low = Math.min(a, d), high = Math.max(a, d)
    // B'(t)/3 = qa t² + qb t + qc
    const qa = -a + 3 * b - 3 * c + d, qb = 2 * (a - 2 * b + c), qc = b - a
    const roots: number[] = []
    if (Math.abs(qa) < 1e-12) { if (Math.abs(qb) > 1e-12) roots.push(-qc / qb) }
    else {
      const disc = qb * qb - 4 * qa * qc
      if (disc >= 0) { const r = Math.sqrt(disc); roots.push((-qb + r) / (2 * qa), (-qb - r) / (2 * qa)) }
    }
    for (const t of roots) if (t > 0 && t < 1) { const v = at(t, a, b, c, d); low = Math.min(low, v); high = Math.max(high, v) }
    return [low, high]
  }
  const [x0, x1] = range(p0.x, p1.x, p2.x, p3.x), [y0, y1] = range(p0.y, p1.y, p2.y, p3.y)
  return rectangleFromEdges(x0, y0, x1, y1)
}

/** Whether every sketched path, widened by half its stroke, stays inside
 * `allowed`. A path whose data cannot be read does not fit. */
function sketchInkWithin(sketched: readonly SketchInk[], allowed: Rectangle): boolean {
  for (const ink of sketched) {
    let box: Rectangle | undefined
    if (!visitTypedPathSegments(ink.d, segment => { box = unionSceneBounds(box, segment.cubic ? cubicInkBounds(segment.cubic) : segment.bounds); return true }) || !box) return false
    const half = ink.stroke === 'none' ? 0 : strokeWidthRatio(ink.strokeWidth) / 2
    const painted = expandSceneBounds(box, half)
    if (painted.x < allowed.x || painted.y < allowed.y || painted.right > allowed.right || painted.bottom > allowed.bottom) return false
  }
  return true
}

/** Inject attributes right after the opening tag of an owned-format element.
 *  The emitters always follow the tag name with a space, so a plain string
 *  replace suffices (no per-call RegExp construction). */
function injectAttrs(element: string, tag: string, attrs: string): string {
  return element.replace(`<${tag} `, `<${tag} ${attrs} `)
}

/** Effective stroke-width ratio from a crisp attribute. Handles the cases
 *  Number() gets wrong: unit suffixes ('4px' → 4) and an explicit 0 (an
 *  author-suppressed border must NOT fall back to 1 — return 0 so the caller
 *  skips outline synthesis entirely). */
function strokeWidthRatio(attr: string | number | undefined): number {
  if (attr === undefined) return 1
  const parsed = typeof attr === 'number' ? attr : parseFloat(attr)
  if (Number.isNaN(parsed)) return 1
  return parsed
}

function attrOrPaint(attrValue: string | undefined, paintValue: string | undefined): string | undefined {
  return attrValue !== undefined ? attrValue : paintValue
}

function suppressStroke(element: string, tag: string): string {
  if (/style="/.test(element)) {
    return element.replace(/style="([^"]*)"/, (_match, style: string) => {
      const separator = style.trim().length === 0 || /;\s*$/.test(style) ? '' : ';'
      return `style="${style}${separator}stroke:none"`
    })
  }

  return injectAttrs(element, tag, 'style="stroke:none"')
}

function transformedStyledGeometry(svg: string, transform: SceneTransform | undefined): string {
  if (!transform || svg === '') return svg
  return `<g transform="${serializeTransform(transform)}">${svg}</g>`
}

function sketchShape(node: ShapeMark, walk: Walk, key: string | undefined, line?: { readonly projection: SketchStrokeProjection }): string {
  const p = walk.p
  const sourceSvg = sceneNodeSerialization(node)
  const els = topLevelElements(sourceSvg)
  const geoms: Geometry[] = node.geometry.kind === 'compound' ? node.geometry.children : [node.geometry]
  if (els.length < geoms.length) return sourceSvg
  // Multi-element crisps in this codebase place one element per line.
  const crispLines = sourceSvg.split('\n')
  const crispElementOf = (i: number) => (crispLines.length === 1 && i === 0 ? sourceSvg : crispLines[i] ?? '')
  // A compound is painted back to front: a piece with an opaque fill hides
  // the ink of earlier pieces under it. Sketch fills do not hide, and open
  // boxes have none, so that ink is cut away instead.
  const regions = geoms.map((geom, i) => i > 0 && opaqueFill(els[i]!.attrs, node.paint) ? occluderOf(geom) : undefined)
  const hideBehind = (i: number, sketched: readonly SketchInk[]): readonly SketchInk[] => {
    const later = regions.slice(i + 1).filter((region): region is Occluder => region !== undefined)
    return later.length === 0 ? sketched : hideOccludedInk(sketched, later)
  }
  const out: string[] = []
  const leaves: SketchPaintLeaf[] = []
  const crisp = (i: number, paint?: MarkPaint): void => {
    out.push(paint ? suppressStroke(crispElementOf(i), els[i]!.tag) : crispElementOf(i))
    leaves.push(shapePieceLeaf(node, i, paint))
  }
  const ink = (i: number, sketched: readonly SketchInk[]): void => {
    out.push(withHooks(transformedStyledGeometry(writeSketchInks(sketched), node.transform), els[i]!.attrs))
    for (const path of sketched) leaves.push(shapeInkLeaf(node, path))
  }
  for (let i = 0; i < geoms.length; i++) {
    const el = els[i]!
    const stroke = attrOrPaint(el.attrs.get('stroke'), node.paint.stroke)
    const fill = attrOrPaint(el.attrs.get('fill'), node.paint.fill)
    const seed = nodeSeed(walk.ctx.seed, node.id, `outline:${i}`) || 1
    const widthRatio = strokeWidthRatio(attrOrPaint(el.attrs.get('stroke-width'), node.paint.strokeWidth))
    const dash = attrOrPaint(el.attrs.get('stroke-dasharray'), node.paint.strokeDasharray)
    const hasStroke = stroke !== undefined && stroke !== 'none' && widthRatio > 0
    const hasFill = fill !== undefined && fill !== 'none'
    // A solid mark (a start dot, a fork bar, an actor dot) means by being
    // filled: hachure strokes or a glaze read as a different mark, and a
    // sketched outline, wide and wobbling on a mark this small, eats into it
    // (a page-colored separation ring most of all). Its filled pieces are
    // drawn as the crisp element in every look. A piece painted with the
    // default surface (a framed dot's ring) is not what such a mark means and
    // is sketched as usual.
    if (node.solidFill && hasFill && !isBoxFill(fill!)) {
      crisp(i)
      continue
    }
    // Fill policy: 'none' keeps boxes open (people write inside them);
    // semantic value fills (status colors, slice hues) are preserved either
    // solid-crisp (fill:'none' style keeps the region honest via the crisp
    // element) or re-rendered as hachure/solid sketch fill.
    const wantFill = hasFill && p.fill !== 'none' ? fill : undefined
    const opacity = elementOpacity(el.attrs, node.paint) ?? {}
    // Keyed data and legend marks must retain the same categorical paint.
    // Explicit authored opacity still wins over this decorative-style default.
    if (p.fill === 'wash' && node.channels?.category !== undefined && ['pie-slice', 'actor', 'legend', 'point', 'bar'].includes(node.role)) opacity.fill ??= '1'

    if (!hasStroke) {
      // Decomposing an outlined surface must not turn its fill-only pieces
      // into semantic color plates: the pieces of one outline (a cylinder's
      // body under its stroked caps) and a surface fragment follow the
      // outline's fill policy. Open-box looks suppress the default surface,
      // while authored concrete colors retain their existing policy.
      const outlinePiece = node.surfaceFragment || node.geometry.kind === 'compound'
      if (outlinePiece && hasFill && p.fill === 'none' && isBoxFill(fill!)) continue
      // Stroke-less element (gantt bands, halo chips, width-0 borders): never
      // synthesize an outline (Phase 0 lesson b).
      if (wantFill) {
        const sketchedFill = sketchGeometryVia(walk, geoms[i]!, seed, 'none', 0, wantFill, dash, undefined, opacity)
        if (sketchedFill.length) {
          ink(i, hideBehind(i, sketchedFill))
          continue
        }
      }
      crisp(i)
      continue
    }
    const width = Math.max(0.6, Math.min(p.strokeWidth * widthRatio, p.strokeWidth * 4))
    const sketched = sketchGeometryVia(walk, geoms[i]!, seed, stroke!, width, wantFill, dash, line?.projection, opacity)
    if (!sketched.length) { crisp(i); continue }
    // Value-colored solid fills stay: when the style suppresses sketch fills
    // but the element carries a non-default fill, under-paint it crisply so
    // semantic color survives (status bars, quadrant plates).
    if (hasFill && p.fill === 'none' && !isBoxFill(fill!)) {
      const piece = shapePieceLeaf(node, i).node as ShapeMark
      crisp(i, { ...piece.paint, stroke: 'none' })
    }
    ink(i, hideBehind(i, sketched))
  }
  recordLeaves(walk, key, leaves)
  const serialized = out.filter(Boolean).join('\n')
  return !line && node.identity && !/\sdata-id=/.test(serialized)
    ? ensureSvgIdentity(serialized, node.identity)
    : serialized
}

/** A line role drawn as a shape (a timeline rail, a gitGraph branch line) is
 * realized as a connector of that role is: its sketched stroke over the crisp
 * element kept as an invisible carrier of its identity and hit geometry. */
function sketchLineShape(node: ShapeMark, walk: Walk, key: string | undefined): string {
  const crisp = sceneNodeSerialization(node)
  // Its runs end at the marks it runs between (a timeline period's ring, a
  // commit), which are not opaque in every look: the sketch keeps every vertex
  // and ends square on it, so no ink reaches past an end into a mark.
  const projection: SketchStrokeProjection = { lineCap: 'butt' }
  const sketched = sketchShape(node, { ...walk, p: { ...walk.p, preserveVertices: true } }, key, { projection })
  if (sketched === crisp) { if (key !== undefined) walk.evidence?.leaves.delete(key); return crisp }
  // The carrier paints nothing (stroke and fill opacity 0): only the sketch
  // drawn over it is evidence.
  const carrier = crisp.replace(/<([\w-]+)\b([^>]*?)\s*(\/?)>/g, (_tag, tag: string, attrs: string, close: string) =>
    `<${tag}${attrs.replace(/\s(?:stroke|fill)-opacity=(?:"[^"]*"|'[^']*')/g, '')} stroke-opacity="0" fill-opacity="0"${close ? ' />' : '>'}`)
  return `${carrier}\n${sketched}`
}

/** Attributes that name one mark: they stay on its single semantic element. */
const IDENTITY_ATTRIBUTES = new Set(['id', 'data-id', 'data-role', 'role'])

/** The drawn ink of a mark answers the same public selectors as its crisp
 * element: every element a sketch draws in place of a crisp element carries
 * that element's class and data-* hooks. Identity (id, data-id, data-role,
 * role, aria-*) stays on the one element that has it, so ids remain unique. */
function withHooks(ink: string, crisp: ReadonlyMap<string, string> | undefined): string {
  if (!crisp || ink === '') return ink
  const hooks = [...crisp].filter(([name]) => (name === 'class' || name.startsWith('data-')) && !IDENTITY_ATTRIBUTES.has(name))
  if (hooks.length === 0) return ink
  return ink.replace(/<(path|line|polyline|polygon|rect|circle|ellipse)\b([^>]*?)(\s*\/?)>/g, (element, tag: string, attrs: string, close: string) => {
    const missing = hooks.filter(([name]) => !new RegExp(`\\s${name}=`).test(attrs))
    return missing.length === 0 ? element : `<${tag}${attrs} ${missing.map(([name, value]) => `${name}="${value}"`).join(' ')}${close}>`
  })
}

/** Default node-surface fills we may drop when a style wants open boxes;
 *  anything else (status colors, series hues, inline styles) is semantic. */
function isBoxFill(fill: string): boolean {
  return fill.startsWith('var(--_node-fill') || fill.startsWith('var(--_group') || fill === 'var(--bg)' || fill === 'var(--surface)'
}

/** On-curve points of path data, in order. */
function pathPoints(d: string): ScenePoint[] {
  const points: ScenePoint[] = []
  visitTypedPathSegments(d, segment => {
    const ends = segment.line ?? (segment.cubic ? [segment.cubic[0], segment.cubic[3]] as const : undefined)
    if (ends) { if (points.length === 0) points.push(ends[0]); points.push(ends[1]) }
    return true
  })
  return points
}

function sketchConnector(node: ConnectorMark, walk: Walk, key: string | undefined): string {
  const serialized = sceneNodeSerialization(node)
  if (node.lineStyle === 'invisible' || serialized === '') return serialized
  const stroke = node.stroke.color
  const widthRatio = strokeWidthRatio(node.stroke.width)
  if (widthRatio <= 0) return serialized
  // A look's pen width restyles a line, but a width that encodes a quantity
  // (a sankey flow) is data and is drawn exactly.
  const width = node.stroke.encodesValue ? widthRatio : walk.p.strokeWidth * widthRatio
  const seed = nodeSeed(walk.ctx.seed, node.id, 'stroke') || 1
  const dash = node.stroke.dash
    ? typeof node.stroke.dash.array === 'string' ? node.stroke.dash.array : node.stroke.dash.array.join(' ')
    : undefined
  const strokeProjection: SketchStrokeProjection = {
    ...(dash !== undefined ? { dashArray: dash } : {}),
    ...(node.stroke.dash?.offset !== undefined ? { dashOffset: node.stroke.dash.offset } : {}),
    lineCap: node.stroke.lineCap,
    lineJoin: node.stroke.lineJoin,
    miterLimit: node.stroke.miterLimit,
    ...(node.stroke.opacity !== undefined ? { opacity: node.stroke.opacity } : {}),
    ...(node.stroke.pathLength !== undefined ? { pathLength: node.stroke.pathLength } : {}),
    ...(node.stroke.paintOrder !== undefined ? { paintOrder: node.stroke.paintOrder } : {}),
    ...(node.stroke.mixBlendMode !== undefined ? { mixBlendMode: node.stroke.mixBlendMode } : {}),
    nonScaling: node.stroke.nonScaling,
  }
  let sketched: readonly SketchInk[] = []
  const geom = node.route.geometry
  if (geom.kind === 'polyline') {
    sketched = sketchGeometryVia(walk, { kind: 'polyline', points: geom.points }, seed, stroke, width, undefined, dash, strokeProjection)
  } else if (geom.kind === 'line') {
    sketched = sketchGeometryVia(walk, geom, seed, stroke, width, undefined, dash, strokeProjection)
  } else {
    const subpaths = connectorSubpaths(geom, node.route.closed)
    if (subpaths.length === 1) {
      // Preserve the authored curve exactly when there is no multi-contour
      // bridge risk. The typed routed polyline remains the authority for
      // bounds and hit testing, not a replacement drawing path.
      sketched = sketchGeometryVia(walk, { kind: 'path', d: geom.d }, seed, stroke, width, undefined, dash, strokeProjection)
    }
    if (!sketched.length && geom.points.length > 1) {
      // Sketch multiple typed contours independently so an SVG `M` can never
      // become a visible bridge. This also provides a bounded fallback when
      // rough.js cannot consume a supported single-contour path command.
      const projected = subpaths.map((subpath, index) => {
        const first = subpath.points[0]
        const last = subpath.points.at(-1)
        const points = subpath.closed && first && last && (first.x !== last.x || first.y !== last.y)
          ? [...subpath.points, first]
          : subpath.points
        return sketchGeometryVia(
          walk,
          { kind: 'polyline', points: [...points] },
          seed + index,
          stroke,
          width,
          undefined,
          dash,
          strokeProjection,
        )
      })
      sketched = projected.every(inks => inks.length > 0) ? projected.flat() : []
    }
  }
  if (!sketched.length) return serialized
  // Keep the original element as an invisible carrier: class/data-*
  // attributes and hit geometry survive (stroke-opacity 0 hides the crisp
  // stroke).
  const hidden = serialized.replace(
    /\sstroke-opacity=(?:"[^"]*"|'[^']*')/,
    ' stroke-opacity="0"',
  )
  const carrier = hidden === serialized
    ? injectAttrs(serialized, node.route.geometry.kind, 'stroke-opacity="0"')
    : hidden
  const visible = withHooks(transformedStyledGeometry(writeSketchInks(sketched), node.transform), topLevelElements(serialized)[0]?.attrs)
  // An arrowhead is painted over its own line, as crisp paints a marker after
  // its stroke: the carrier gives its markers to an invisible twin drawn
  // after the sketch. The twin repeats only what places the markers
  // (geometry, transform and stroke width, for markerUnits), carries no
  // identity and takes no pointer events, so the carrier stays the
  // connector's one semantic element.
  const opening = carrier.match(/^<[^>]*>/)?.[0] ?? ''
  const twinned = MARKER_ATTRIBUTE.test(opening)
  recordConnectorLeaves(node, walk, key, sketched, twinned)
  if (!twinned) return `${carrier}\n${visible}`
  const body = `${carrier.replace(opening, opening.replace(MARKER_ATTRIBUTES, ''))}\n${visible}`
  const twin = markerTwin(opening, node.stroke.width)
  if (walk.twins && key && /^scene\.\d+$/.test(key)) {
    walk.twins.set(Number(key.slice(6)), twin)
    return body
  }
  return `${body}\n${twin}`
}

/** What a sketched connector paints, in order: the carrier (its labels, no
 * stroke), each sketched shaft path, then the twin that paints its markers
 * on the exact route. */
function recordConnectorLeaves(node: ConnectorMark, walk: Walk, key: string | undefined, sketched: readonly SketchInk[], twinned: boolean): void {
  if (key === undefined || !walk.evidence) return
  const none = { mid: [] }
  const hiddenStroke = { ...node.stroke, opacity: 0 }
  // A label the carrier draws lies under the sketched shaft, which no proof
  // here reads; Scene families draw their labels as separate marks.
  if (node.labels.some(label => label.visual?.kind === 'inline')) walk.evidence.unproved.push({ id: node.id, message: 'A sketched connector paints its shaft over the labels its carrier draws' })
  const leaves: SketchPaintLeaf[] = [{ node: { ...node, stroke: hiddenStroke, ...(twinned ? { markers: none } : {}) } }]
  for (const ink of sketched) {
    const paint = inkPaint(ink)
    const filled = ink.form === 'ribbon'
    leaves.push({
      node: {
        ...node,
        route: { ...node.route, geometry: { kind: 'path', d: ink.d, points: pathPoints(ink.d) }, closed: filled },
        stroke: filled
          // A ribbon fills the outline it traces; its route is that outline.
          ? { ...node.stroke, color: ink.fill, width: 0, ...(opacityProduct(paint.opacity, ink.fillOpacity) !== undefined ? { opacity: opacityProduct(paint.opacity, ink.fillOpacity)! } : { opacity: undefined }), dash: undefined, lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false }
          : { ...node.stroke, color: ink.stroke, width: Number(ink.strokeWidth), opacity: paint.strokeOpacity, lineCap: paint.strokeLinecap!, lineJoin: paint.strokeLinejoin!, miterLimit: Number(paint.strokeMiterlimit ?? 4) },
        markers: none,
        labels: [],
      },
      ink: filled ? 'filled' : 'stroke',
    })
  }
  if (twinned) leaves.push({ node: { ...node, stroke: hiddenStroke, labels: [] } })
  walk.evidence.leaves.set(key, leaves)
}

const MARKER_ATTRIBUTE = /\smarker-(?:start|mid|end)=(?:"[^"]*"|'[^']*')/
const MARKER_ATTRIBUTES = new RegExp(MARKER_ATTRIBUTE.source, 'g')
/** The attributes a connector's twin keeps from its carrier. */
const MARKER_TWIN_ATTRIBUTES = new Set(['d', 'points', 'x1', 'y1', 'x2', 'y2', 'transform', 'stroke', 'stroke-width', 'vector-effect', 'marker-start', 'marker-mid', 'marker-end'])

/** An invisible copy of a connector carrier's opening tag that draws only its markers. */
function markerTwin(opening: string, strokeWidth: string | number | undefined): string {
  const tag = opening.match(/^<([\w-]+)/)![1]!
  const kept = [...opening.matchAll(/\s([\w:-]+)=("[^"]*"|'[^']*')/g)]
    .filter(([, name]) => MARKER_TWIN_ATTRIBUTES.has(name!))
    .map(([, name, value]) => ` ${name}=${value}`)
  // A class-painted carrier's width comes from its class: give it explicitly.
  if (strokeWidth !== undefined && !kept.some(attribute => attribute.startsWith(' stroke-width='))) kept.push(` stroke-width="${strokeWidth}"`)
  return `<${tag}${kept.join('')} fill="none" stroke-opacity="0" pointer-events="none" />`
}

// Cartographic halo: knock the text out to the page so glyphs never sit
// directly on strokes/fills. Injected on every <text> in the chunk; tspans
// inherit. paint-order draws the stroke behind the glyph.
// The halo puts glyphs on the page, so text whose ink was chosen against the
// mark beneath it takes page ink instead: the family's own page ink
// (TextMark.pageFill) when it names one, else the page text color whenever the
// ink would not read on the page (white on a hatched bar is white on paper).
/** The halo every haloed text element is written with. */
const TEXT_HALO = { paintOrder: 'stroke', stroke: 'var(--bg)', strokeWidth: '3', strokeLinejoin: 'round', strokeLinecap: 'round' } as const

function haloText(node: TextMark, walk: Walk, key: string | undefined): string {
  const fill = node.pageFill !== undefined ? node.pageFill : illegibleOnPage(node.paint.fill, node, walk) ? 'var(--_text)' : undefined
  const serialized = node.pageFill !== undefined
    ? withTextFill(sceneNodeSerialization(node), node.pageFill)
    : legibleOnPage(sceneNodeSerialization(node), node, walk)
  recordLeaves(walk, key, [{ node: { ...node, paint: { ...node.paint, ...(fill !== undefined ? { fill } : {}), ...TEXT_HALO } } }])
  // A family's own halo (a sankey label's outline) gives way to this one
  // rather than duplicating its attributes.
  return serialized.replace(/<text\b[^>]*>/g, tag => tag
    .replace(/\s(?:paint-order|stroke|stroke-width|stroke-linejoin|stroke-linecap)="[^"]*"/g, '')
    .replace(/^<text/, `<text paint-order="${TEXT_HALO.paintOrder}" stroke="${TEXT_HALO.stroke}" stroke-width="${TEXT_HALO.strokeWidth}" stroke-linejoin="${TEXT_HALO.strokeLinejoin}" stroke-linecap="${TEXT_HALO.strokeLinecap}"`))
}

/** Whether a text ink would not read on the page. */
function illegibleOnPage(fill: string | undefined, node: TextMark, walk: Walk): boolean {
  const colors = walk.colors
  const page = colors === undefined ? undefined : resolvedColorValue('var(--bg)', colors)
  if (colors === undefined || page === undefined || fill === undefined) return false
  const minimum = node.fontSize >= 24 ? WCAG_AA_LARGE_TEXT_CONTRAST : WCAG_AA_TEXT_CONTRAST
  const ink = resolvedColorValue(fill, colors)
  return ink !== undefined && (contrastRatio(ink, page) ?? minimum) < minimum
}

/** Re-ink the text, and any tspan painted separately, that would not read on
 * the page; inks that already read keep their tone. */
function legibleOnPage(serialized: string, node: TextMark, walk: Walk): string {
  const text = illegibleOnPage(node.paint.fill, node, walk)
    ? withTextFill(serialized, 'var(--_text)')
    : serialized
  return text.replace(/(<tspan\b[^>]*?\sfill=")([^"]*)(")/g, (match, open: string, fill: string, close: string) =>
    illegibleOnPage(fill, node, walk) ? `${open}var(--_text)${close}` : match)
}

function withTextFill(serialized: string, fill: string): string {
  return /<text\b[^>]*?\sfill="/.test(serialized)
    ? serialized.replace(/(<text\b[^>]*?\sfill=")[^"]*(")/, `$1${escapeAttr(fill)}$2`)
    : serialized.replace(/<text /, `<text fill="${escapeAttr(fill)}" `)
}

/** A look's ruled or grid lines, drawn under every part. */
function backdropLines(style: StyleSpec | undefined, doc: SceneDoc): { kind: string; opacity: string; lines: { x1: number; y1: number; x2: number; y2: number }[] } | undefined {
  const kind = style?.backdrop ?? 'plain'
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = []
  if (kind === 'paper-ruled') {
    for (let y = 26; y < doc.height; y += 26) lines.push({ x1: 0, y1: y, x2: doc.width, y2: y })
    return { kind, opacity: '0.14', lines }
  }
  if (kind === 'grid') {
    for (let x = 22; x < doc.width; x += 22) lines.push({ x1: x, y1: 0, x2: x, y2: doc.height })
    for (let y = 22; y < doc.height; y += 22) lines.push({ x1: 0, y1: y, x2: doc.width, y2: y })
    return { kind, opacity: '0.10', lines }
  }
  return undefined
}

const BACKDROP_PAINT = { stroke: 'var(--_line)', strokeWidth: '0.5' } as const

function backdropFor(backdrop: ReturnType<typeof backdropLines>): string {
  if (!backdrop) return ''
  return [
    `<g data-backdrop="${backdrop.kind}">`,
    ...backdrop.lines.map(line => `  <line x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}" stroke="${BACKDROP_PAINT.stroke}" stroke-width="${BACKDROP_PAINT.strokeWidth}" opacity="${backdrop.opacity}" />`),
    '</g>',
  ].join('\n')
}

function backdropLeaves(backdrop: ReturnType<typeof backdropLines>): SketchPaintLeaf[] {
  return (backdrop?.lines ?? []).map((line, index) => ({
    node: { kind: 'shape', id: `backdrop:${index}`, role: 'chrome', owner: { id: 'backdrop', role: 'chrome' }, geometry: { kind: 'line', ...line }, paint: { ...BACKDROP_PAINT, opacity: backdrop!.opacity } },
    ink: 'stroke',
  }))
}

function drawNodeStyled(node: SceneNode, walk: Walk, key?: string): string {
  switch (node.kind) {
    case 'document':
      return sceneNodeSerialization(node)
    // The role decides whether and how a mark is sketched, whatever the mark's
    // kind: a role drawn as a shape in one family and as a connector in
    // another (a rail, a sequence fragment and its dividers) looks the same in
    // both. A connector is always drawn as a line.
    case 'shape': {
      const policy = sceneRoleTraits(node.role).sketch
      return policy === 'shape' ? sketchShape(node, walk, key) : policy === 'connector' ? sketchLineShape(node, walk, key) : sceneNodeSerialization(node)
    }
    case 'connector':
      return sceneRoleTraits(node.role).sketch !== 'none' ? sketchConnector(node, walk, key) : sceneNodeSerialization(node)
    case 'text':
      return sceneRoleTraits(node.role).textHalo ? haloText(node, walk, key) : sceneNodeSerialization(node)
    case 'group':
      return composeGroup(
        node.open,
        node.close,
        node.join,
        node.children.map((child, index) => ({ serialized: drawNodeStyled(child.node, walk, key === undefined ? undefined : `${key}.${index}`), indent: child.indent })),
      )
  }
}

export function createSketchBackend(id: string, sketcher?: GeometrySketcher): StyleBackend {
  const render = (doc: SceneDoc, ctx: StyleBackendContext, evidence?: Walk['evidence']): { svg: string; backdrop: ReturnType<typeof backdropLines> } => {
    const admitted = admitBackendSceneDocument(doc)
    const twins = admitted.family === 'flowchart' && admitted.parts.some(part => part.kind === 'connector' && part.markers.end)
      ? new Map<number, string>() : undefined
    const walk: Walk = { ctx, p: paramsOf(ctx.style), sketcher, colors: admitted.colors, twins,
      evidence: evidence ?? (twins ? { leaves: new Map(), unproved: [] } : undefined) }
    const out: string[] = []
    let drawnBackdrop: ReturnType<typeof backdropLines>
    for (let i = 0; i < admitted.parts.length; i++) {
      const part = admitted.parts[i]!
      out.push(capturedPart(ctx, part, drawNodeStyled(part, walk, `scene.${i}`)))
      if (i === 0 && part.kind === 'document' && part.element === 'open') {
        const pageRect = pageRectFor(admitted, ctx)
        if (pageRect) out.push(pageRect)
        drawnBackdrop = backdropLines(ctx.style, admitted)
        const backdrop = backdropFor(drawnBackdrop)
        if (backdrop) out.push(backdrop)
      }
    }
    if (twins?.size) {
      const destinations = markerDestinations(admitted, walk.evidence!.leaves, twins)
      // Only the prelude can insert extra parts (page and backdrop).
      const offset = out.length - admitted.parts.length
      for (const [source, twin] of twins) {
        const target = destinations?.get(source) ?? source
        out[target + offset] += '\n' + capturedPart(ctx, admitted.parts[source]!, twin)
        if (evidence && target !== source) {
          const original = `scene.${source}`, parts = evidence.leaves.get(original)!
          evidence.leaves.set(original, parts.slice(0, -1))
          const after = evidence.after ??= new Map<number, SketchPaintLeaf[]>()
          const group = after.get(target)
          if (group) group.push(parts.at(-1)!)
          else after.set(target, [parts.at(-1)!])
        }
      }
    }
    return { svg: out.join('\n'), backdrop: drawnBackdrop }
  }
  const backend: StyleBackend = {
    id,
    capabilities: graphicalBackendCapabilityClaims(`backend:${id}`, 'sketch', sketcher ? 'hybrid' : 'rough'),
    drawNode(node: SceneNode, ctx: StyleBackendContext): string {
      return drawNodeStyled(node, { ctx, p: paramsOf(ctx.style), sketcher })
    },
    render(doc: SceneDoc, ctx: StyleBackendContext): string {
      return render(doc, ctx).svg
    },
  }
  registerSketchEvidenceRenderer(backend, (doc, ctx) => {
    const evidence: NonNullable<Walk['evidence']> = { leaves: new Map<string, readonly SketchPaintLeaf[]>(), unproved: [] as { id: string; message: string }[] }
    const drawn = render(doc, ctx, evidence)
    return { svg: drawn.svg, evidence: { ...evidence, backdrop: backdropLeaves(drawn.backdrop) } }
  })
  return backend
}

export const RoughBackend: StyleBackend = createSketchBackend('rough')
