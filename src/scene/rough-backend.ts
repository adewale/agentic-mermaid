import { serializeTransform } from './transforms.ts'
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

/** SVG stroke fields that survive semantic connector lowering into a visible
 * sketch path. Shape sketching leaves these unspecified and retains the
 * long-standing round-cap/round-join defaults. */
export interface SketchStrokeProjection {
  dashArray?: string
  dashOffset?: string | number
  lineCap?: 'butt' | 'round' | 'square'
  lineJoin?: 'arcs' | 'bevel' | 'miter' | 'miter-clip' | 'round'
  miterLimit?: number
  opacity?: string | number
  pathLength?: number
  paintOrder?: string
  mixBlendMode?: 'normal' | 'multiply'
  nonScaling?: boolean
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
) => string | null

/** Per-render walk state — threaded, never module-global, so backends can
 *  nest or interleave without clobbering each other's sketcher. */
interface Walk {
  ctx: StyleBackendContext
  p: RoughParams
  sketcher?: GeometrySketcher
  /** The document palette, which resolves the page a text halo paints. */
  colors?: DiagramColors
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

/** Serialize a rough Drawable's OpSets into <path> elements. */
function opsToSvg(
  sets: Array<{ type: string; ops: unknown[] }>,
  stroke: string,
  strokeWidth: number,
  fill: string | undefined,
  p: RoughParams,
  projection: SketchStrokeProjection = {},
  opacity?: SketchOpacity,
): string {
  const out: string[] = []
  const strokeAttrs = projectedStrokeAttributes(projection)
  // Preserve the historical whitespace for projection-free paths; only add
  // the missing separator when projected attributes and semantic opacity
  // are both present.
  const projectedAttrs = strokeAttrs ? ` ${strokeAttrs}` : ' '
  const opacityAttr = opacity?.stroke === undefined ? '' : ` stroke-opacity="${escapeAttr(String(opacity.stroke))}"`
  const fillSketchOpacityAttr = opacity?.fill === undefined ? '' : ` stroke-opacity="${escapeAttr(String(opacity.fill))}"`
  for (const set of sets) {
    const d = gen.opsToPath(set as Parameters<typeof gen.opsToPath>[0], 2)
    if (!d) continue
    if (set.type === 'path') {
      out.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${formatSvgNumber(strokeWidth)}"${projectedAttrs}${opacityAttr} />`)
    } else if (set.type === 'fillPath') {
      out.push(`<path d="${d}" fill="${fill}" fill-opacity="${escapeAttr(String(opacity?.fill ?? 0.92))}" stroke="none" />`)
    } else if (set.type === 'fillSketch') {
      out.push(`<path d="${d}" fill="none" stroke="${fill}" stroke-width="${formatSvgNumber(p.fillWeight)}"${fillSketchOpacityAttr} />`)
    }
  }
  return out.join('\n')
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
): string {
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
): string {
  const projection = { ...strokeProjection, ...(dash !== undefined ? { dashArray: dash } : {}) }
  const opts = roughOptions(p, seed, stroke, strokeWidth, fill)
  try {
    switch (geom.kind) {
      case 'rect': {
        const rx = Math.min(geom.rx ?? geom.ry ?? 0, geom.width / 2)
        const ry = Math.min(geom.ry ?? geom.rx ?? 0, geom.height / 2)
        if (rx > 0 && ry > 0) {
          return opsToSvg(gen.path(roundedRectPath(geom.x, geom.y, geom.width, geom.height, rx, ry), opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
        }
        return opsToSvg(gen.rectangle(geom.x, geom.y, geom.width, geom.height, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      }
      case 'circle':
        return opsToSvg(gen.circle(geom.cx, geom.cy, geom.r * 2, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'ellipse':
        return opsToSvg(gen.ellipse(geom.cx, geom.cy, geom.rx * 2, geom.ry * 2, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'line':
        return opsToSvg(gen.line(geom.x1, geom.y1, geom.x2, geom.y2, opts).sets, stroke, strokeWidth, undefined, p, projection, opacity)
      case 'polygon':
        return opsToSvg(gen.polygon(geom.points.map(q => [q.x, q.y] as [number, number]), opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'polyline':
        return opsToSvg(gen.linearPath(geom.points.map(q => [q.x, q.y] as [number, number]), opts).sets, stroke, strokeWidth, undefined, p, projection, opacity)
      case 'path':
        return opsToSvg(gen.path(geom.d, opts).sets, stroke, strokeWidth, fill, p, projection, opacity)
      case 'compound':
        // Callers handle compound per-child (per-child paint differs).
        return ''
    }
  } catch {
    return '' // unsupported path command → caller falls back to crisp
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
): string {
  const canonical = geometryBounds(geom)
  // Canonical paint is the geometry widened by half its own stroke.
  const allowed = canonical && expandSceneBounds(canonical, width / 2 + PAINT_MARGIN)
  const fits = (sketched: string): boolean => !allowed || sketchInkWithin(sketched, allowed)
  if (walk.sketcher) {
    const out = walk.sketcher(geom, { seed, stroke, width, fill, p: walk.p, style: walk.ctx.style, dash, strokeProjection, opacity })
    if (out !== null && fits(out)) return out
  }
  // Bowing and jitter grow with a mark's size. A sketch that would ink past
  // the paint margin is redrawn tamer; if none fits, the caller draws it crisp.
  for (const tame of [1, 0.5, 0.25]) {
    const p = tame === 1 ? walk.p : { ...walk.p, roughness: walk.p.roughness * tame, bowing: walk.p.bowing * tame }
    const out = sketchGeometry(geom, seed, stroke, width, fill, p, dash, strokeProjection, opacity)
    if (!out || fits(out)) return out
  }
  return ''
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

/** A `<path>` start tag; quoted values may hold `>`. */
const PATH_TAG = /<path\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g
/** One attribute of a start tag, in either quote. */
const TAG_ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/** Whether every path a sketcher emitted, widened by half its stroke, stays
 * inside `allowed`. Its attributes are read in any order; a path whose data
 * is missing or cannot be read does not fit. */
function sketchInkWithin(sketched: string, allowed: Rectangle): boolean {
  for (const [, body] of sketched.matchAll(PATH_TAG)) {
    const attrs = new Map<string, string>()
    for (const [, name, double, single] of body!.matchAll(TAG_ATTRIBUTE)) attrs.set(name!, double ?? single!)
    const d = attrs.get('d')
    let ink: Rectangle | undefined
    if (d === undefined || !visitTypedPathSegments(d, segment => { ink = unionSceneBounds(ink, segment.cubic ? cubicInkBounds(segment.cubic) : segment.bounds); return true }) || !ink) return false
    const half = attrs.get('stroke') === 'none' ? 0 : strokeWidthRatio(attrs.get('stroke-width')) / 2
    const box = expandSceneBounds(ink, half)
    if (box.x < allowed.x || box.y < allowed.y || box.right > allowed.right || box.bottom > allowed.bottom) return false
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

function sketchShape(node: ShapeMark, walk: Walk, line?: { readonly projection: SketchStrokeProjection }): string {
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
  const hideBehind = (i: number, sketched: string): string => {
    const later = regions.slice(i + 1).filter((region): region is Occluder => region !== undefined)
    return later.length === 0 ? sketched : hideOccludedInk(sketched, later).split('\n').filter(Boolean).join('\n')
  }
  const out: string[] = []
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
      out.push(crispElementOf(i))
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
        if (sketchedFill) {
          out.push(withHooks(transformedStyledGeometry(hideBehind(i, sketchedFill), node.transform), el.attrs))
          continue
        }
      }
      out.push(crispElementOf(i))
      continue
    }
    const width = Math.max(0.6, Math.min(p.strokeWidth * widthRatio, p.strokeWidth * 4))
    const sketched = sketchGeometryVia(walk, geoms[i]!, seed, stroke!, width, wantFill, dash, line?.projection, opacity)
    if (!sketched) { out.push(crispElementOf(i)); continue }
    // Value-colored solid fills stay: when the style suppresses sketch fills
    // but the element carries a non-default fill, under-paint it crisply so
    // semantic color survives (status bars, quadrant plates).
    if (hasFill && p.fill === 'none' && !isBoxFill(fill!)) {
      out.push(suppressStroke(crispElementOf(i), el.tag))
    }
    out.push(withHooks(transformedStyledGeometry(hideBehind(i, sketched), node.transform), el.attrs))
  }
  const serialized = out.filter(Boolean).join('\n')
  return !line && node.identity && !/\sdata-id=/.test(serialized)
    ? ensureSvgIdentity(serialized, node.identity)
    : serialized
}

/** A line role drawn as a shape (a timeline rail, a gitGraph branch line) is
 * realized as a connector of that role is: its sketched stroke over the crisp
 * element kept as an invisible carrier of its identity and hit geometry. */
function sketchLineShape(node: ShapeMark, walk: Walk): string {
  const crisp = sceneNodeSerialization(node)
  // Its runs end at the marks it runs between (a timeline period's ring, a
  // commit), which are not opaque in every look: the sketch keeps every vertex
  // and ends square on it, so no ink reaches past an end into a mark.
  const projection: SketchStrokeProjection = { lineCap: 'butt' }
  const sketched = sketchShape(node, { ...walk, p: { ...walk.p, preserveVertices: true } }, { projection })
  if (sketched === crisp) return crisp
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

function sketchConnector(node: ConnectorMark, walk: Walk): string {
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
  let sketched = ''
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
    if (!sketched && geom.points.length > 1) {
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
      sketched = projected.every(Boolean) ? projected.join('\n') : ''
    }
  }
  if (!sketched) return serialized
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
  const visible = withHooks(transformedStyledGeometry(sketched, node.transform), topLevelElements(serialized)[0]?.attrs)
  // An arrowhead is painted over its own line, as crisp paints a marker after
  // its stroke: the carrier gives its markers to an invisible twin drawn
  // after the sketch. The twin repeats only what places the markers
  // (geometry, transform and stroke width, for markerUnits), carries no
  // identity and takes no pointer events, so the carrier stays the
  // connector's one semantic element.
  const opening = carrier.match(/^<[^>]*>/)?.[0] ?? ''
  if (!MARKER_ATTRIBUTE.test(opening)) return `${carrier}\n${visible}`
  return `${carrier.replace(opening, opening.replace(MARKER_ATTRIBUTES, ''))}\n${visible}\n${markerTwin(opening, node.stroke.width)}`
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
function haloText(node: TextMark, walk: Walk): string {
  const serialized = node.pageFill !== undefined
    ? withTextFill(sceneNodeSerialization(node), node.pageFill)
    : legibleOnPage(sceneNodeSerialization(node), node, walk)
  // A family's own halo (a sankey label's outline) gives way to this one
  // rather than duplicating its attributes.
  return serialized.replace(/<text\b[^>]*>/g, tag => tag
    .replace(/\s(?:paint-order|stroke|stroke-width|stroke-linejoin|stroke-linecap)="[^"]*"/g, '')
    .replace(/^<text/, '<text paint-order="stroke" stroke="var(--bg)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"'))
}

/** Re-ink the text, and any tspan painted separately, that would not read on
 * the page; inks that already read keep their tone. */
function legibleOnPage(serialized: string, node: TextMark, walk: Walk): string {
  const colors = walk.colors
  const page = colors === undefined ? undefined : resolvedColorValue('var(--bg)', colors)
  if (colors === undefined || page === undefined) return serialized
  const minimum = node.fontSize >= 24 ? WCAG_AA_LARGE_TEXT_CONTRAST : WCAG_AA_TEXT_CONTRAST
  const fails = (fill: string): boolean => {
    const ink = resolvedColorValue(fill, colors)
    return ink !== undefined && (contrastRatio(ink, page) ?? minimum) < minimum
  }
  const text = node.paint.fill !== undefined && fails(node.paint.fill)
    ? withTextFill(serialized, 'var(--_text)')
    : serialized
  return text.replace(/(<tspan\b[^>]*?\sfill=")([^"]*)(")/g, (match, open: string, fill: string, close: string) =>
    fails(fill) ? `${open}var(--_text)${close}` : match)
}

function withTextFill(serialized: string, fill: string): string {
  return /<text\b[^>]*?\sfill="/.test(serialized)
    ? serialized.replace(/(<text\b[^>]*?\sfill=")[^"]*(")/, `$1${escapeAttr(fill)}$2`)
    : serialized.replace(/<text /, `<text fill="${escapeAttr(fill)}" `)
}

function backdropFor(style: StyleSpec | undefined, doc: SceneDoc): string {
  const kind = style?.backdrop ?? 'plain'
  if (kind === 'paper-ruled') {
    const lines: string[] = ['<g data-backdrop="paper-ruled">']
    for (let y = 26; y < doc.height; y += 26) {
      lines.push(`  <line x1="0" y1="${y}" x2="${doc.width}" y2="${y}" stroke="var(--_line)" stroke-width="0.5" opacity="0.14" />`)
    }
    lines.push('</g>')
    return lines.join('\n')
  }
  if (kind === 'grid') {
    const lines: string[] = ['<g data-backdrop="grid">']
    for (let x = 22; x < doc.width; x += 22) lines.push(`  <line x1="${x}" y1="0" x2="${x}" y2="${doc.height}" stroke="var(--_line)" stroke-width="0.5" opacity="0.10" />`)
    for (let y = 22; y < doc.height; y += 22) lines.push(`  <line x1="0" y1="${y}" x2="${doc.width}" y2="${y}" stroke="var(--_line)" stroke-width="0.5" opacity="0.10" />`)
    lines.push('</g>')
    return lines.join('\n')
  }
  return ''
}

function drawNodeStyled(node: SceneNode, walk: Walk): string {
  switch (node.kind) {
    case 'document':
      return sceneNodeSerialization(node)
    // The role decides whether and how a mark is sketched, whatever the mark's
    // kind: a role drawn as a shape in one family and as a connector in
    // another (a rail, a sequence fragment and its dividers) looks the same in
    // both. A connector is always drawn as a line.
    case 'shape': {
      const policy = sceneRoleTraits(node.role).sketch
      return policy === 'shape' ? sketchShape(node, walk) : policy === 'connector' ? sketchLineShape(node, walk) : sceneNodeSerialization(node)
    }
    case 'connector':
      return sceneRoleTraits(node.role).sketch !== 'none' ? sketchConnector(node, walk) : sceneNodeSerialization(node)
    case 'text':
      return sceneRoleTraits(node.role).textHalo ? haloText(node, walk) : sceneNodeSerialization(node)
    case 'group':
      return composeGroup(
        node.open,
        node.close,
        node.join,
        node.children.map(child => ({ serialized: drawNodeStyled(child.node, walk), indent: child.indent })),
      )
  }
}

export function createSketchBackend(id: string, sketcher?: GeometrySketcher): StyleBackend {
  return {
    id,
    capabilities: graphicalBackendCapabilityClaims(`backend:${id}`, 'sketch', sketcher ? 'hybrid' : 'rough'),
    drawNode(node: SceneNode, ctx: StyleBackendContext): string {
      return drawNodeStyled(node, { ctx, p: paramsOf(ctx.style), sketcher })
    },
    render(doc: SceneDoc, ctx: StyleBackendContext): string {
      const admitted = admitBackendSceneDocument(doc)
      const walk: Walk = { ctx, p: paramsOf(ctx.style), sketcher, colors: admitted.colors }
      const out: string[] = []
      for (let i = 0; i < admitted.parts.length; i++) {
        const part = admitted.parts[i]!
        out.push(capturedPart(ctx, part, drawNodeStyled(part, walk)))
        if (i === 0 && part.kind === 'document' && part.element === 'open') {
          const pageRect = pageRectFor(admitted, ctx)
          if (pageRect) out.push(pageRect)
          const backdrop = backdropFor(ctx.style, admitted)
          if (backdrop) out.push(backdrop)
        }
      }
      return out.join('\n')
    },
  }
}

export const RoughBackend: StyleBackend = createSketchBackend('rough')
