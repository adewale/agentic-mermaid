import { pathGeometry, documentStackGeometry } from './scene/path-geometry-fields.ts'
import { collectNodePathLiteral, rawNodePathNumber, documentPathLiteral, documentRulePathLiteral, taggedDocumentPathLiteral, flagPathLiteral, storedDataPathLiteral, cloudPathLiteral, bracePathLiteral, delayPathLiteral, textPathLiteral, type NodePathLiteralWrite } from './scene/node-path-literals.ts'
import { authoredRectRadii } from './graph-shape-style.ts'
import type { Geometry, MarkPaint } from './scene/ir.ts'
import { STROKE_WIDTHS } from './styles.ts'
import { noteOutline } from './note-outline.ts'
import type { Point, PortSide, PositionedNode } from './types.ts'
import { recordRevision, sameRevision, type RecordRevision } from './shared/record-revision.ts'
import { rectangleFromSize, type Rectangle } from './shared/rectangle.ts'
import { visitTypedPathSegments } from './scene/bounds.ts'
import { BRACE_DEPTH, CLOUD_SIDE, DISK_BAND, DISPLAY_END, DISPLAY_POINT, DIVIDED_BAND, DOCUMENT_STACK_OFFSET, H_CYL_CAP, LABEL_ROOM, MANUAL_INPUT_RISE, PANE_BAND, STACK_OFFSET, STORED_DATA_CURVE } from './shape-label-room.ts'

/** The exact source shape fields routing/outline arithmetic reads. */
export type ShapeRoutingInput = Pick<PositionedNode, 'x' | 'y' | 'width' | 'height' | 'shape' | 'semanticShape' | 'borders' | 'inlineStyle'>

/** Boundary consumed by routing. `envelope` is an explicit conservative
 * contract for open/decorated Bezier symbols: its box is what lanes and
 * obstacles see, never presented as the painted silhouette. Contact is still
 * made with the paint: `ink` is the outline of every painted piece, flattened,
 * and an edge ends on the outermost ink its lane meets before the box centre.
 * A lane that meets none there crosses an open side (a brace's text side, a
 * data store's ends) and ends at the box, the label's padded edge. */
export type ShapeRoutingBoundary =
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx?: number; ry?: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'stadium'; cx: number; cy: number; halfWidth: number; radius: number }
  /** `x` is the left wall as painted; the right wall is `x + width`, never `cx + width / 2`. */
  | { kind: 'cylinder'; x: number; cx: number; y: number; width: number; height: number; capRadiusY: number }
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'envelope'; x: number; y: number; width: number; height: number; reason: string; ink?: readonly (readonly Point[])[] }
  | { kind: 'none'; reason: string }

export interface RenderedShapeOutline {
  geometry: Geometry
  /** The outline's paint. A compound outline whose pieces paint differently
   * (a cylinder's body and caps) also gives one paint per piece. */
  paint: MarkPaint
  childPaints?: MarkPaint[]
  /** The symbol means by being filled (a pseudostate's dot or bar, a fork
   * bar, a stop circle), so every look paints its filled pieces solid. */
  solid?: true
  routing: ShapeRoutingBoundary
}

export interface ShapeCardinalPorts {
  N: Point
  E: Point
  S: Point
  W: Point
}

export type ShapeSideAttachment =
  | { kind: 'dynamic'; lo: number; hi: number; preferred: Point }
  | { kind: 'port'; point: Point; preferred: Point }
  | { kind: 'envelope'; lo: number; hi: number; preferred: Point }
  | { kind: 'none'; preferred: Point }

/** Routing and attachment are one declaration. Consumers may choose different
 * operations (paint, clip, lane proof), but cannot silently substitute a box
 * for an exact semantic outline. */
export interface ShapeRoutingProfile {
  boundary: ShapeRoutingBoundary
  sides: Readonly<Record<PortSide, ShapeSideAttachment>>
}

interface CachedShapeRoutingProfile {
  revision: RecordRevision
  profile: ShapeRoutingProfile
}

/** Route proofs ask for the same node profile many times. Positioned nodes do
 * move during layout, so identity alone is not a safe cache key: retain a weak
 * per-node entry and reuse it only while every field of the node is unchanged. */
const ROUTING_PROFILE_CACHE = new WeakMap<ShapeRoutingInput, CachedShapeRoutingProfile>()

interface Paint { fill: string; stroke: string; strokeWidth: string; strokeDasharray?: string }

const surface = (paint: Paint): MarkPaint => ({ fill: paint.fill, stroke: paint.stroke, strokeWidth: paint.strokeWidth })
const outline = (paint: Paint): MarkPaint => ({ stroke: paint.stroke, strokeWidth: paint.strokeWidth })
const polygon = (points: Point[], paint: Paint): RenderedShapeOutline => ({
  geometry: { kind: 'polygon', points },
  paint: surface(paint),
  routing: { kind: 'polygon', points },
})
const path = (
  node: ShapeRoutingInput,
  d: string,
  paint: Paint,
  options: { fill?: 'normal' | 'none'; reason?: string } = {},
): RenderedShapeOutline => ({
  geometry: pathGeometry(d),
  paint: { ...surface(paint), fill: options.fill === 'none' ? 'none' : paint.fill },
  routing: {
    kind: 'envelope', x: node.x, y: node.y, width: node.width, height: node.height,
    reason: options.reason ?? 'closed curved path uses a conservative routing envelope',
  },
})

/** Only the official Document shape's existing M/H/V/Q/Q/Z operands. */
export interface DocumentNodePathProgram<P> {
  readonly kind: 'document-path'
  readonly start: P
  readonly topRight: P
  readonly rightShoulder: P
  readonly firstControl: P
  readonly middle: P
  readonly secondControl: P
  readonly leftShoulder: P
}
export type DocumentNodePathOperands = DocumentNodePathProgram<Readonly<Point>>
/** Fixed source templates, never an authored/general command stream. */
export type SemanticNodePathProgram<P> = DocumentNodePathProgram<P>
  | { readonly kind: 'lined-document-path'; readonly sheet: DocumentNodePathProgram<P>; readonly ruleStart: P; readonly ruleEnd: P }
  | { readonly kind: 'tagged-document-path'; readonly vertices: readonly [P, P, P, P, P, P]; readonly controls: readonly [P, P] }
  | { readonly kind: 'flag-path'; readonly vertices: readonly [P, P, P, P, P, P]; readonly controls: readonly [P, P, P, P] }
  | { readonly kind: 'stored-data-path'; readonly vertices: readonly [P, P, P, P]; readonly controls: readonly [P, P] }
  | { readonly kind: 'cloud-path'; readonly vertices: readonly [P, P, P, P, P]; readonly controls: readonly [P, P, P, P, P, P, P, P] }
  | { readonly kind: 'brace-path' | 'brace-right-path'; readonly vertices: readonly [P, P, P]; readonly controls: readonly [P, P, P, P] }
  | { readonly kind: 'braces-path'; readonly vertices: readonly [P, P, P, P, P, P]; readonly controls: readonly [P, P, P, P, P, P, P, P] }
  | { readonly kind: 'delay-path'; readonly vertices: readonly [P, P, P, P]; readonly radius: number }
  | { readonly kind: 'text-path'; readonly at: P }
export type SemanticNodePathGeometry<P> = SemanticNodePathProgram<P> | { readonly kind: 'document-stack-paths'; readonly sheets: readonly [DocumentNodePathProgram<P>, DocumentNodePathProgram<P>, DocumentNodePathProgram<P>] }
export interface NumericSemanticNodePathOutline { readonly geometry: SemanticNodePathGeometry<Readonly<Point>>; readonly paint: MarkPaint; readonly childPaints?: readonly MarkPaint[] }
const SEMANTIC_PATH_PROGRAMS: ReadonlyMap<string, SemanticNodePathGeometry<never>['kind']> = new Map([['doc', 'document-path'], ['lin-doc', 'lined-document-path'], ['docs', 'document-stack-paths'], ['tag-doc', 'tagged-document-path'], ['flag', 'flag-path'], ['bow-rect', 'stored-data-path'], ['cloud', 'cloud-path'], ['brace', 'brace-path'], ['brace-r', 'brace-right-path'], ['braces', 'braces-path'], ['delay', 'delay-path'], ['text', 'text-path']])
export function semanticPathProgramKind(shape: string | undefined): SemanticNodePathGeometry<never>['kind'] | undefined { return shape === undefined ? undefined : SEMANTIC_PATH_PROGRAMS.get(shape) }
export function isSemanticPathShape(shape: string | undefined): boolean { return semanticPathProgramKind(shape) !== undefined }
/** Containment-only symbol backoff never needs an envelope's lazy ink. Full
 * routing profiles still call shapeRoutingBoundary and keep that authority. */
export function shapeSymbolContainmentBoundary(node: ShapeRoutingInput): ShapeRoutingBoundary {
  return semanticPathBoundary(node) ?? shapeRoutingBoundary(node)
}
function semanticPathBoundary(node: ShapeRoutingInput): ShapeRoutingBoundary | undefined {
  if (!isSemanticPathShape(node.semanticShape)) return undefined
  if (node.semanticShape === 'text') return { kind: 'none', reason: 'text blocks have no painted enclosure' }
  const reason = node.semanticShape === 'docs' ? 'stacked documents use a conservative routing envelope' : ['brace', 'brace-r', 'braces'].includes(node.semanticShape!) ? 'open symbol routes to its layout envelope' : 'closed curved path uses a conservative routing envelope'
  return { kind: 'envelope', x: node.x, y: node.y, width: node.width, height: node.height, reason }
}
interface NumericDocumentNodeOutline { geometry: DocumentNodePathOperands; paint: MarkPaint }
function applyStrokeDash(mark: MarkPaint, dash: string): void {
  if (mark.stroke && mark.stroke !== 'none') mark.strokeDasharray = dash
}
/** Existing shape selection only; authored rx/ry still own their overrides. */
export function rectangleShapeRadius(shape: 'rectangle' | 'rounded' | 'service', cornerRadius?: number): number {
  return cornerRadius ?? (shape === 'rounded' ? 6 : 0)
}
/** Exact ordinary-rectangle parameters shared by source drawing consumers. */
export function rectangleDrawingRadii(style: Readonly<Record<string, string>> | undefined, width: number, height: number, radius: number): { rx: number; ry: number; authored: boolean } {
  const radii = authoredRectRadii(style, width, height)
  return { ...(radii ?? { rx: radius, ry: radius }), authored: radii !== undefined }
}
export { surface as shapeSurfacePaint, applyStrokeDash as applyShapeStrokeDash }
type DocumentFrame = Pick<ShapeRoutingInput, 'x' | 'y' | 'width' | 'height'>
function documentSheetPath(node: DocumentFrame, numeric: true): DocumentNodePathOperands
function documentSheetPath(node: DocumentFrame, numeric: false): string
function documentSheetPath(node: DocumentFrame, numeric: false, write: NodePathLiteralWrite): void
function documentSheetPath(node: DocumentFrame, numeric: boolean, write?: NodePathLiteralWrite): DocumentNodePathOperands | string | void {
  const { x, y, width: w, height: h } = node
  const right = x + w, bottom = y + h, cx = x + w / 2
  const shoulderY = bottom - 8, firstX = x + w * .75, firstY = bottom + 2, secondX = x + w * .25, secondY = bottom - 18
  if (numeric) return { kind: 'document-path', start: { x, y }, topRight: { x: right, y }, rightShoulder: { x: right, y: shoulderY }, firstControl: { x: firstX, y: firstY }, middle: { x: cx, y: shoulderY }, secondControl: { x: secondX, y: secondY }, leftShoulder: { x, y: shoulderY } }
  const emit = (output: NodePathLiteralWrite) => documentPathLiteral(output, rawNodePathNumber, x, y, right, shoulderY, firstX, firstY, cx, shoulderY, secondX, secondY, x, shoulderY)
  if (write) { emit(write); return }
  return collectNodePathLiteral(emit)
}
export function documentNodeOutline(node: ShapeRoutingInput, paint: Paint, numeric: true): NumericDocumentNodeOutline
export function documentNodeOutline(node: ShapeRoutingInput, paint: Paint, numeric?: false): RenderedShapeOutline
/** One operand authority. The selected numeric branch builds no d/Scene/ink. */
export function documentNodeOutline(node: ShapeRoutingInput, paint: Paint, numeric = false): NumericDocumentNodeOutline | RenderedShapeOutline {
  if (numeric) {
    const selectedPaint = surface(paint)
    if (paint.strokeDasharray !== undefined) applyStrokeDash(selectedPaint, paint.strokeDasharray)
    return { geometry: documentSheetPath(node, true), paint: selectedPaint }
  }
  return path(node, documentSheetPath(node, false), paint)
}
function numericSemanticPath(geometry: SemanticNodePathGeometry<Readonly<Point>>, paint: Paint, open = false): NumericSemanticNodePathOutline {
  const selected = { ...surface(paint), ...(open ? { fill: 'none' } : {}) }
  if (paint.strokeDasharray !== undefined) applyStrokeDash(selected, paint.strokeDasharray)
  return { geometry, paint: selected }
}
export function semanticNodePathOutline(node: ShapeRoutingInput, paint: Paint, numeric: true): NumericSemanticNodePathOutline | undefined
export function semanticNodePathOutline(node: ShapeRoutingInput, paint: Paint, numeric: false): RenderedShapeOutline | undefined
/** Existing source programs selected before serialization. Scalar locals are
 * shared by the old raw templates and the closed numeric branch. */
export function semanticNodePathOutline(node: ShapeRoutingInput, paint: Paint, numeric: boolean): NumericSemanticNodePathOutline | RenderedShapeOutline | undefined {
  if (!isSemanticPathShape(node.semanticShape)) return undefined
  const { x, y, width: w, height: h } = node
  const right = x + w, bottom = y + h, cx = x + w / 2, cy = y + h / 2
  switch (node.semanticShape) {
    case 'doc': return numeric ? documentNodeOutline(node, paint, true) : documentNodeOutline(node, paint)
    case 'lin-doc': {
      const ruleX = x + 8, ruleY = y + 8, ruleRight = right - 8
      if (numeric) return numericSemanticPath({ kind: 'lined-document-path', sheet: documentSheetPath(node, true), ruleStart: { x: ruleX, y: ruleY }, ruleEnd: { x: ruleRight, y: ruleY } }, paint)
      return path(node, collectNodePathLiteral(write => { documentSheetPath(node, false, write); documentRulePathLiteral(write, rawNodePathNumber, ruleX, ruleY, ruleRight) }), paint)
    }
    case 'docs': {
      const o = DOCUMENT_STACK_OFFSET, sheetW = w - o * 2, sheetH = h - o * 2
      const firstX = x + o * 2, secondX = x + o, secondY = y + o, thirdY = y + o * 2
      if (numeric) {
        const geometry = { kind: 'document-stack-paths' as const, sheets: [documentSheetPath({ x: firstX, y, width: sheetW, height: sheetH }, true), documentSheetPath({ x: secondX, y: secondY, width: sheetW, height: sheetH }, true), documentSheetPath({ x, y: thirdY, width: sheetW, height: sheetH }, true)] as const }
        const selected = numericSemanticPath(geometry, paint)
        return { ...selected, childPaints: [selected.paint, selected.paint, selected.paint] }
      }
      const sheet = (left: number, top: number) => pathGeometry(documentSheetPath({ x: left, y: top, width: sheetW, height: sheetH }, false))
      return { geometry: documentStackGeometry([sheet(firstX, y), sheet(secondX, secondY), sheet(x, thirdY)]), paint: surface(paint), childPaints: [surface(paint), surface(paint), surface(paint)], routing: semanticPathBoundary(node)! }
    }
    case 'tag-doc': {
      const tagX = x + 10, tagY = y + 10, waveY = bottom - 8, c1x = x + w * .7, c2x = x + w * .25, c2y = bottom - 16
      if (numeric) return numericSemanticPath({ kind: 'tagged-document-path', vertices: [{ x: tagX, y }, { x: right, y }, { x: right, y: waveY }, { x: cx, y: waveY }, { x, y: waveY }, { x, y: tagY }], controls: [{ x: c1x, y: bottom }, { x: c2x, y: c2y }] }, paint)
      return path(node, collectNodePathLiteral(write => taggedDocumentPathLiteral(write, rawNodePathNumber, tagX, y, right, waveY, c1x, bottom, cx, waveY, c2x, c2y, x, waveY, x, tagY)), paint)
    }
    case 'flag': {
      const top = y + 6, low = bottom - 6, q1 = x + w * .25, q2 = x + w * .75, c1y = y - 4, c2y = y + 16, c3y = bottom + 4, c4y = bottom - 16
      if (numeric) return numericSemanticPath({ kind: 'flag-path', vertices: [{ x, y: top }, { x: cx, y: top }, { x: right, y: top }, { x: right, y: low }, { x: cx, y: low }, { x, y: low }], controls: [{ x: q1, y: c1y }, { x: q2, y: c2y }, { x: q2, y: c3y }, { x: q1, y: c4y }] }, paint)
      return path(node, collectNodePathLiteral(write => flagPathLiteral(write, rawNodePathNumber, x, top, q1, c1y, cx, top, q2, c2y, right, top, low, q2, c3y, cx, low, q1, c4y, x, low)), paint)
    }
    case 'bow-rect': {
      const k = STORED_DATA_CURVE, left = x + k, c1x = right - k * 2, c2x = x - k
      if (numeric) return numericSemanticPath({ kind: 'stored-data-path', vertices: [{ x: left, y }, { x: right, y }, { x: right, y: bottom }, { x: left, y: bottom }], controls: [{ x: c1x, y: cy }, { x: c2x, y: cy }] }, paint)
      return path(node, collectNodePathLiteral(write => storedDataPathLiteral(write, rawNodePathNumber, left, y, right, c1x, cy, right, bottom, left, c2x, cy)), paint)
    }
    case 'cloud': {
      const start = x + w * .18, left = x - 4, join1 = x + w * CLOUD_SIDE, c2x = x + w * .08, c2y = y + h * .15, c3x = x + w * .38, c3y = y - 4, join2x = x + w * .48, join2y = y + h * .18, c4x = x + w * .65, c4y = y - 5, c5y = y + h * .16, join3 = x + w * (1 - CLOUD_SIDE), far = right + 5, end = x + w * .72
      if (numeric) return numericSemanticPath({ kind: 'cloud-path', vertices: [{ x: start, y: bottom }, { x: join1, y: cy }, { x: join2x, y: join2y }, { x: join3, y: cy }, { x: end, y: bottom }], controls: [{ x: left, y: bottom }, { x: left, y: cy }, { x: c2x, y: c2y }, { x: c3x, y: c3y }, { x: c4x, y: c4y }, { x: right, y: c5y }, { x: far, y: cy }, { x: far, y: bottom }] }, paint)
      return path(node, collectNodePathLiteral(write => cloudPathLiteral(write, rawNodePathNumber, start, bottom, left, bottom, left, cy, join1, cy, c2x, c2y, c3x, c3y, join2x, join2y, c4x, c4y, right, c5y, join3, cy, far, cy, far, bottom, end, bottom)), paint)
    }
    case 'brace': case 'brace-r': {
      const left = node.semanticShape === 'brace', tip = left ? x + BRACE_DEPTH : right - BRACE_DEPTH, bend = left ? x + BRACE_DEPTH * .6 : right - BRACE_DEPTH * .6, edge = left ? x : right
      if (numeric) return numericSemanticPath({ kind: left ? 'brace-path' : 'brace-right-path', vertices: [{ x: tip, y }, { x: edge, y: cy }, { x: tip, y: bottom }], controls: [{ x: edge, y }, { x: bend, y: cy }, { x: bend, y: cy }, { x: edge, y: bottom }] }, paint, true)
      return openPath(node, collectNodePathLiteral(write => bracePathLiteral(write, rawNodePathNumber, tip, y, edge, y, bend, cy, edge, cy, bend, cy, edge, bottom, tip, bottom)), paint)
    }
    case 'braces': {
      const lt = x + w * .25, lb = x + w * .15, rt = x + w * .75, rb = x + w * .85
      if (numeric) return numericSemanticPath({ kind: 'braces-path', vertices: [{ x: lt, y }, { x, y: cy }, { x: lt, y: bottom }, { x: rt, y }, { x: right, y: cy }, { x: rt, y: bottom }], controls: [{ x, y }, { x: lb, y: cy }, { x: lb, y: cy }, { x, y: bottom }, { x: right, y }, { x: rb, y: cy }, { x: rb, y: cy }, { x: right, y: bottom }] }, paint, true)
      return openPath(node, collectNodePathLiteral(write => { bracePathLiteral(write, rawNodePathNumber, lt, y, x, y, lb, cy, x, cy, lb, cy, x, bottom, lt, bottom); bracePathLiteral(write, rawNodePathNumber, rt, y, right, y, rb, cy, right, cy, rb, cy, right, bottom, rt, bottom) }), paint)
    }
    case 'delay': {
      const radius = h / 2, cap = right - h / 2
      if (numeric) return numericSemanticPath({ kind: 'delay-path', vertices: [{ x, y }, { x: cap, y }, { x: cap, y: bottom }, { x, y: bottom }], radius }, paint)
      return path(node, collectNodePathLiteral(write => delayPathLiteral(write, rawNodePathNumber, radius, x, y, cap, cap, bottom, x)), paint)
    }
    case 'text': return numeric ? { geometry: { kind: 'text-path', at: { x, y } }, paint: { fill: 'none', stroke: 'none' } } : { geometry: pathGeometry(collectNodePathLiteral(write => textPathLiteral(write, rawNodePathNumber, x, y))), paint: { fill: 'none', stroke: 'none' }, routing: semanticPathBoundary(node)! }
  }
}

/**
 * The single renderer/routing authority for flowchart and state node shapes.
 * Every output couples its Scene geometry, the paint of each piece, and route
 * boundary so a new shape cannot silently update only one consumer.
 */
export function shapeOutline(
  node: ShapeRoutingInput,
  paint: Paint,
  cornerRadius?: number,
): RenderedShapeOutline {
  const shape = buildShapeOutline(node, paint, cornerRadius)
  // Flattened only when a route asks for it: painting never reads the ink.
  if (shape.routing.kind === 'envelope') {
    const geometry = shape.geometry
    let ink: Point[][] | undefined
    Object.defineProperty(shape.routing, 'ink', { get: () => ink ??= paintedInk(geometry), enumerable: true })
  }
  const dash = paint.strokeDasharray
  if (dash !== undefined) {
    for (const mark of [shape.paint, ...shape.childPaints ?? []]) {
      applyStrokeDash(mark, dash)
    }
  }
  return shape
}

/** Existing diamond paint operands. Keep centre/half-size grouping distinct
 * from producer-owned rectangle corners, even when the values nearly agree. */
export function diamondDrawingVertices(cx: number, cy: number, width: number, height: number): [Point, Point, Point, Point] {
  return [
    { x: cx, y: cy - height / 2 }, { x: cx + width / 2, y: cy },
    { x: cx, y: cy + height / 2 }, { x: cx - width / 2, y: cy },
  ]
}

function buildShapeOutline(node: ShapeRoutingInput, paint: Paint, cornerRadius?: number): RenderedShapeOutline {
  const semantic = semanticOutline(node, paint)
  if (semantic) return semantic
  const { x, y, width: w, height: h } = node
  const cx = x + w / 2, cy = y + h / 2
  if (node.shape === 'rectangle' && node.borders !== undefined && !['l', 'r', 't', 'b'].every(side => node.borders!.includes(side))) {
    const sides: Array<[string, Geometry]> = [
      ['l', { kind: 'line', x1: x, y1: y, x2: x, y2: y + h }],
      ['r', { kind: 'line', x1: x + w, y1: y, x2: x + w, y2: y + h }],
      ['t', { kind: 'line', x1: x, y1: y, x2: x + w, y2: y }],
      ['b', { kind: 'line', x1: x, y1: y + h, x2: x + w, y2: y + h }],
    ]
    const selected = sides.filter(([side]) => node.borders!.includes(side))
    return {
      geometry: { kind: 'compound', children: [{ kind: 'rect', x, y, width: w, height: h }, ...selected.map(([, geometry]) => geometry)] },
      paint: surface(paint),
      childPaints: [{ fill: paint.fill, stroke: 'none' }, ...selected.map(() => outline(paint))],
      routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'Partial rectangle borders use the content envelope' },
    }
  }
  switch (node.shape) {
    case 'state-note': return polygon(noteOutline(x, y, w, h), paint)
    case 'diamond':
    case 'state-choice':
      // Retain the established arithmetic order so consolidating the authority
      // does not create meaningless floating-point SVG churn.
      return polygon(diamondDrawingVertices(cx, cy, w, h), paint)
    case 'stadium': {
      const r = h / 2
      return {
        geometry: { kind: 'rect', x, y, width: w, height: h, rx: r, ry: r },
        paint: surface(paint),
        routing: { kind: 'stadium', cx, cy, halfWidth: w / 2, radius: r },
      }
    }
    case 'ellipse': return { geometry: { kind: 'ellipse', cx, cy, rx: w / 2, ry: h / 2 }, paint: surface(paint), routing: { kind: 'ellipse', cx, cy, rx: w / 2, ry: h / 2 } }
    case 'circle':
    case 'state-history': return circle(cx, cy, Math.min(w, h) / 2, paint)
    case 'doublecircle': return doubleCircle(cx, cy, Math.min(w, h) / 2, paint)
    case 'hexagon': {
      const inset = h / 4
      return polygon([{ x: x + inset, y }, { x: x + w - inset, y }, { x: x + w, y: cy }, { x: x + w - inset, y: y + h }, { x: x + inset, y: y + h }, { x, y: cy }], paint)
    }
    case 'cylinder': return cylinder(x, y, w, h, paint)
    case 'asymmetric': return polygon([{ x: x + 12, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x: x + 12, y: y + h }, { x, y: cy }], paint)
    case 'trapezoid': {
      const inset = w * .15
      return polygon([{ x: x + inset, y }, { x: x + w - inset, y }, { x: x + w, y: y + h }, { x, y: y + h }], paint)
    }
    case 'trapezoid-alt': {
      const inset = w * .15
      return polygon([{ x, y }, { x: x + w, y }, { x: x + w - inset, y: y + h }, { x: x + inset, y: y + h }], paint)
    }
    case 'lean-r': {
      const inset = w * .15
      return polygon([{ x: x + inset, y }, { x: x + w, y }, { x: x + w - inset, y: y + h }, { x, y: y + h }], paint)
    }
    case 'lean-l': {
      const inset = w * .15
      return polygon([{ x, y }, { x: x + w - inset, y }, { x: x + w, y: y + h }, { x: x + inset, y: y + h }], paint)
    }
    case 'subroutine': return subroutine(x, y, w, h, paint, cornerRadius ?? 0)
    case 'state-start': return stateStart(cx, cy, Math.max(0, Math.min(w, h) / 2 - 2))
    case 'state-end': return stateEnd(cx, cy, Math.max(0, Math.min(w, h) / 2 - 2))
    case 'state-fork':
    case 'state-join': return stateBar(x, y, w, h)
    case 'rounded': return rect(node, paint, rectangleShapeRadius('rounded', cornerRadius))
    case 'service':
    case 'rectangle':
    default: return rect(node, paint, rectangleShapeRadius('rectangle', cornerRadius))
  }
}

/**
 * Complete production routing profile. Exact boundaries expose only attachment
 * positions that lie on that boundary: straight side spans are dynamic,
 * curved/irregular sides use their cardinal point, and diamond facets retain a
 * bounded dynamic span. Envelopes and unenclosed text are explicit non-proofs.
 */
export function shapeRoutingProfile(node: ShapeRoutingInput): ShapeRoutingProfile {
  const cached = ROUTING_PROFILE_CACHE.get(node)
  if (cached && sameRevision(cached.revision, node)) return cached.profile
  // A node revised in a field the outline does not read (a label, a route
  // hint) or a copy of a node keeps the same outline: share its profile, and
  // with it the flattened ink and the ink queries remembered on it.
  const key = outlineKey(node)
  let profile = key === undefined ? undefined : PROFILE_BY_OUTLINE.get(key)
  if (!profile) {
    profile = buildRoutingProfile(node)
    if (key !== undefined) {
      if (PROFILE_BY_OUTLINE.size >= PROFILE_BY_OUTLINE_LIMIT) PROFILE_BY_OUTLINE.delete(PROFILE_BY_OUTLINE.keys().next().value!)
      PROFILE_BY_OUTLINE.set(key, profile)
    }
  }
  ROUTING_PROFILE_CACHE.set(node, { revision: recordRevision(node), profile })
  return profile
}

/** Authored strings can contain separators or spell "undefined". Frame them
 * by length and keep numbers distinct under the same Object.is rule as the
 * per-node revision. Unexpected values bypass sharing across nodes. */
function outlineKey(node: ShapeRoutingInput): string | undefined {
  let key = ''
  for (const value of [node.shape, node.semanticShape, node.x, node.y, node.width, node.height, node.borders, node.inlineStyle?.rx, node.inlineStyle?.ry]) {
    if (value === undefined) key += '?'
    else if (typeof value === 'string') key += `${value.length}:${value}`
    else if (typeof value === 'number') key += Object.is(value, -0) ? '-0;' : `${value};`
    else return undefined
  }
  return key
}

/** Profiles by the node fields the outline reads, oldest dropped first past
 * the limit. Each is a pure function of its key, so what is remembered never
 * changes a result. */
const PROFILE_BY_OUTLINE = new Map<string, ShapeRoutingProfile>()
const PROFILE_BY_OUTLINE_LIMIT = 4096

/** Actual boundary choice without realizing cardinal-side or envelope-ink
 * projections. Consumers needing those projections still use the full profile. */
export function shapeRoutingBoundary(node: ShapeRoutingInput): ShapeRoutingBoundary {
  return shapeOutline(node, { fill: '', stroke: '', strokeWidth: '' }).routing
}

function buildRoutingProfile(node: ShapeRoutingInput): ShapeRoutingProfile {
  const boundary = shapeRoutingBoundary(node)
  const fallback = boxCardinalPorts(node)
  // The freshly built boundary is private to this profile until all four sides are complete.
  const bounds = routingBounds(boundary)
  const sides = {} as Record<PortSide, ShapeSideAttachment>
  for (const side of ['N', 'E', 'S', 'W'] as const) {
    if (boundary.kind === 'none' || !bounds) {
      sides[side] = { kind: 'none', preferred: fallback[side] }
      continue
    }
    const horizontal = side === 'E' || side === 'W'
    const lo = horizontal ? bounds.y : bounds.x
    const hi = horizontal ? bounds.bottom : bounds.right
    const cross = lo + (horizontal ? bounds.height : bounds.width) / 2
    const preferred = pointOnRoutingBoundary(boundary, side, cross) ?? fallback[side]
    if (boundary.kind === 'envelope') {
      sides[side] = { kind: 'envelope', lo, hi, preferred }
      continue
    }
    const dynamic = dynamicSideSpan(boundary, side, bounds, lo, hi)
    sides[side] = dynamic
      ? { kind: 'dynamic', ...dynamic, preferred }
      : { kind: 'port', point: preferred, preferred }
  }
  return { boundary, sides }
}

/** Cardinal-point projection used by ELK and certificate metadata. For
 * envelope/none policies these are layout fallbacks, not painted-outline
 * certificates; callers that need proof must inspect `shapeRoutingProfile`. */
export function shapeCardinalPorts(node: ShapeRoutingInput): ShapeCardinalPorts {
  const profile = shapeRoutingProfile(node)
  return {
    // Routes own and later translate their point objects. Never let that
    // in-place mutation alias the cached geometry authority.
    N: { ...profile.sides.N.preferred },
    E: { ...profile.sides.E.preferred },
    S: { ...profile.sides.S.preferred },
    W: { ...profile.sides.W.preferred },
  }
}

/** Exact boundary intersection, independent of preferred attachment policies. */
export function pointOnRoutingBoundary(boundary: ShapeRoutingBoundary, side: PortSide, crossCoordinate: number, front: EndFront = 'box'): Point | null {
  return boundaryIntersection(boundary, side === 'E' || side === 'W' ? 'x' : 'y', crossCoordinate, side === 'E' || side === 'S', front)
}

/** Exact point on a declared attachment side, including port-only policies. */
export function pointOnShapeSide(
  profile: ShapeRoutingProfile,
  side: PortSide,
  crossCoordinate: number,
): Point | null {
  const attachment = profile.sides[side]
  if (attachment.kind === 'none') return null
  if (attachment.kind === 'port') return attachment.point
  return pointOnRoutingBoundary(profile.boundary, side, crossCoordinate)
}

function dynamicSideSpan(
  boundary: Exclude<ShapeRoutingBoundary, { kind: 'envelope' | 'none' }>,
  side: PortSide,
  bounds: Rectangle,
  crossLo: number,
  crossHi: number,
): { lo: number; hi: number } | null {
  if (boundary.kind === 'rect') {
    const radius = side === 'E' || side === 'W' ? boundary.ry : boundary.rx
    return insetSpan(crossLo, crossHi, Math.max(4, radius ?? 0))
  }
  if (boundary.kind === 'stadium' && (side === 'N' || side === 'S')) {
    return insetSpan(boundary.cx - (boundary.halfWidth - boundary.radius), boundary.cx + (boundary.halfWidth - boundary.radius), 2)
  }
  if (boundary.kind === 'cylinder' && (side === 'E' || side === 'W')) {
    return insetSpan(boundary.y + boundary.capRadiusY, boundary.y + boundary.height - boundary.capRadiusY, 2)
  }
  if (boundary.kind !== 'polygon') return null

  const mainAxis = side === 'E' || side === 'W' ? 'x' : 'y'
  const extreme = mainAxis === 'x'
    ? (side === 'E' ? bounds.right : bounds.x)
    : (side === 'S' ? bounds.bottom : bounds.y)
  const flat: Array<[number, number]> = []
  for (let index = 0; index < boundary.points.length; index++) {
    const first = boundary.points[index]!
    const second = boundary.points[(index + 1) % boundary.points.length]!
    if (Math.abs(first[mainAxis] - extreme) > 1e-9 || Math.abs(second[mainAxis] - extreme) > 1e-9) continue
    const a = mainAxis === 'x' ? first.y : first.x
    const b = mainAxis === 'x' ? second.y : second.x
    flat.push([Math.min(a, b), Math.max(a, b)])
  }
  if (flat.length > 0) {
    const longest = flat.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0]!
    return insetSpan(longest[0], longest[1], 2)
  }

  // A true diamond has no flat extreme side, but its facets intentionally
  // accept dynamic glue away from vertices. Semantic polygons that merely use
  // a diamond layout box do not qualify: the four boundary points themselves
  // must be the cardinal extrema.
  if (boundary.points.length === 4 && isCardinalDiamond(boundary.points, bounds)) {
    const size = crossHi - crossLo
    const margin = size <= 40 ? size / 4 : 10
    return insetSpan(crossLo, crossHi, margin)
  }
  return null
}

function insetSpan(lo: number, hi: number, margin: number): { lo: number; hi: number } | null {
  return hi - lo > margin * 2 ? { lo: lo + margin, hi: hi - margin } : null
}

function isCardinalDiamond(points: readonly Point[], bounds: Rectangle): boolean {
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  const expected = [
    { x: cx, y: bounds.y }, { x: bounds.right, y: cy },
    { x: cx, y: bounds.bottom }, { x: bounds.x, y: cy },
  ]
  return points.every(point => expected.some(candidate =>
    Math.abs(point.x - candidate.x) < 1e-8 && Math.abs(point.y - candidate.y) < 1e-8))
}

function routingBounds(boundary: ShapeRoutingBoundary): Rectangle | null {
  switch (boundary.kind) {
    case 'rect':
    case 'envelope': return rectangleFromSize(boundary.x, boundary.y, boundary.width, boundary.height)
    case 'ellipse': return rectangleFromSize(boundary.cx - boundary.rx, boundary.cy - boundary.ry, boundary.rx * 2, boundary.ry * 2)
    case 'stadium': return rectangleFromSize(boundary.cx - boundary.halfWidth, boundary.cy - boundary.radius, boundary.halfWidth * 2, boundary.radius * 2)
    case 'cylinder': return rectangleFromSize(boundary.x, boundary.y, boundary.width, boundary.height)
    case 'polygon': {
      if (boundary.points.length === 0) return null
      const xs = boundary.points.map(point => point.x)
      const ys = boundary.points.map(point => point.y)
      const x = Math.min(...xs), y = Math.min(...ys)
      return rectangleFromSize(x, y, Math.max(...xs) - x, Math.max(...ys) - y)
    }
    case 'none': return null
  }
}

function boundaryIntersection(
  boundary: ShapeRoutingBoundary,
  mainAxis: 'x' | 'y',
  cross: number,
  positive: boolean,
  front: EndFront = 'box',
): Point | null {
  const choose = (values: number[]): number | null => values.length === 0 ? null : (positive ? Math.max(...values) : Math.min(...values))
  const point = (main: number): Point => mainAxis === 'x' ? { x: main, y: cross } : { x: cross, y: main }
  switch (boundary.kind) {
    case 'rect':
    case 'envelope': {
      const lo = mainAxis === 'x' ? boundary.y : boundary.x
      const hi = lo + (mainAxis === 'x' ? boundary.height : boundary.width)
      if (cross < lo - 1e-9 || cross > hi + 1e-9) return null
      const low = mainAxis === 'x' ? boundary.x : boundary.y
      const high = low + (mainAxis === 'x' ? boundary.width : boundary.height)
      if (boundary.kind === 'envelope') return point(outermostInk(boundary.ink ?? [], mainAxis, cross, positive, (low + high) / 2, front) ?? (positive ? high : low))
      let inset = 0
      if (boundary.kind === 'rect' && boundary.rx && boundary.ry) {
        const mainRadius = mainAxis === 'x' ? boundary.rx : boundary.ry
        const crossRadius = mainAxis === 'x' ? boundary.ry : boundary.rx
        const distance = Math.max(0, lo + crossRadius - cross, cross - (hi - crossRadius))
        const ratio = Math.min(1, distance / crossRadius)
        inset = mainRadius * (1 - Math.sqrt(1 - ratio * ratio))
      }
      return point(positive ? high - inset : low + inset)
    }
    case 'ellipse': {
      const crossCenter = mainAxis === 'x' ? boundary.cy : boundary.cx
      const crossRadius = mainAxis === 'x' ? boundary.ry : boundary.rx
      const mainCenter = mainAxis === 'x' ? boundary.cx : boundary.cy
      const mainRadius = mainAxis === 'x' ? boundary.rx : boundary.ry
      if (crossRadius <= 0 || mainRadius <= 0) return null
      const scaled = (cross - crossCenter) / crossRadius
      if (Math.abs(scaled) > 1 + 1e-9) return null
      return point(mainCenter + (positive ? 1 : -1) * mainRadius * Math.sqrt(Math.max(0, 1 - scaled * scaled)))
    }
    case 'stadium': {
      if (mainAxis === 'x') {
        const dy = cross - boundary.cy
        if (Math.abs(dy) > boundary.radius + 1e-9) return null
        const main = (boundary.halfWidth - boundary.radius) + Math.sqrt(Math.max(0, boundary.radius ** 2 - dy ** 2))
        return point(boundary.cx + (positive ? main : -main))
      }
      const dx = Math.abs(cross - boundary.cx)
      if (dx > boundary.halfWidth + 1e-9) return null
      const capX = Math.max(0, dx - (boundary.halfWidth - boundary.radius))
      return point(boundary.cy + (positive ? 1 : -1) * Math.sqrt(Math.max(0, boundary.radius ** 2 - capX ** 2)))
    }
    case 'cylinder': {
      const halfWidth = boundary.width / 2
      const top = boundary.y + boundary.capRadiusY
      const bottom = boundary.y + boundary.height - boundary.capRadiusY
      if (mainAxis === 'x') {
        if (cross < boundary.y - 1e-9 || cross > boundary.y + boundary.height + 1e-9) return null
        const capCenter = cross < top ? top : cross > bottom ? bottom : cross
        // A wall contact sits on the wall as painted, not one roundoff off it.
        if (capCenter === cross) return point(positive ? boundary.x + boundary.width : boundary.x)
        const scaled = (cross - capCenter) / boundary.capRadiusY
        return point(boundary.cx + (positive ? 1 : -1) * halfWidth * Math.sqrt(Math.max(0, 1 - scaled * scaled)))
      }
      const scaled = (cross - boundary.cx) / halfWidth
      if (Math.abs(scaled) > 1 + 1e-9) return null
      const span = boundary.capRadiusY * Math.sqrt(Math.max(0, 1 - scaled * scaled))
      return point(positive ? bottom + span : top - span)
    }
    case 'polygon': {
      const main = choose(boundary.points.length ? inkCrossings([...boundary.points, boundary.points[0]!], mainAxis, cross) : [])
      return main === null ? null : point(main)
    }
    case 'none': return null
  }
}

/** Where one line (an ink line, or a closed polygon) crosses the lane `cross`
 * on the other axis; a run lying along the lane counts at both ends. A line
 * flattened from an ellipse or a cubic is crossed where the curve itself
 * crosses: its chords lie inside a convex curve, so an end seated on them
 * would rest under the painted stroke. */
export function inkCrossings(line: readonly Point[], mainAxis: 'x' | 'y', cross: number): number[] {
  const crossAxis = mainAxis === 'x' ? 'y' : 'x'
  const curve = EXACT_INK.get(line)
  if (curve) return curveCrossings(curve, mainAxis, cross)
  const values: number[] = []
  for (let index = 1; index < line.length; index++) {
    const first = line[index - 1]!, second = line[index]!
    const delta = second[crossAxis] - first[crossAxis]
    if (Math.abs(delta) < 1e-9) {
      if (Math.abs(cross - first[crossAxis]) < 1e-9) values.push(first[mainAxis], second[mainAxis])
      continue
    }
    const ratio = (cross - first[crossAxis]) / delta
    if (ratio >= -1e-9 && ratio <= 1 + 1e-9) values.push(first[mainAxis] + ratio * (second[mainAxis] - first[mainAxis]))
  }
  return values
}

/** Half the width of an arrowhead, with its stroke, across its line. */
export const MARKER_REACH = 3

/** How far outside a curve an end rests: under any visible gap, and more
 * than the chord slack paint certification allows for when it proves a
 * marker clear of a curved fill, so a seated end can be proved. */
export const CURVE_CLEARANCE = 0.02

/** What an end draws in front of its line, which decides how close to
 * envelope ink its tip may rest. `box`: anything up to MARKER_REACH wide
 * whose front is square (a cross, a circle, a marker not known): the
 * outermost ink under its whole width. `arrow`: the flowchart arrowhead, a
 * triangle 8 long and 5 wide with a 0.75 round-joined stroke, whose flanks
 * fall back from the tip, so at a lane `s` off its axis the ink may come
 * as near as the flank does. `bare`: no marker, only the line, which rests
 * on the ink its own lane meets. */
export type EndFront = 'box' | 'arrow' | 'bare'

/** The front of an edge end: bare without a marker, an arrow for the
 * flowchart arrowhead (the default marker), a box for any other. */
export function endFront(marked: boolean, marker?: 'arrow' | 'circle' | 'cross'): EndFront {
  return !marked ? 'bare' : (marker ?? 'arrow') === 'arrow' ? 'arrow' : 'box'
}

/** How far behind the tip the stroked arrowhead's flank lies at lateral
 * offset `s`: the flank falls 8/2.5 along per unit across, and its stroke
 * edge lies 0.375 out from it, which moves it 0.375 * hypot(1, 3.2) nearer
 * the tip. Never negative: ink on the axis is the tip's own contact. */
function arrowFlank(s: number): number {
  const slope = 8 / 2.5
  return Math.max(0, slope * Math.abs(s) - 0.375 * Math.hypot(1, slope))
}

/** Where an end on the lane `cross` meets envelope ink from the `positive`
 * side of `centre`, or null when the lane meets none there (an open side).
 * An arrowhead is wider than its line: its tip rests where no part of what
 * the end draws (`front`) sinks under the ink, so on a curve or a slant no
 * flank sinks under the shape's later-painted fill. On a face square to the
 * lane this is the lane's own ink. */
export function outermostInk(ink: readonly (readonly Point[])[], mainAxis: 'x' | 'y', cross: number, positive: boolean, centre: number, front: EndFront = 'box'): number | null {
  // A pure function of its arguments, remembered per ink: routing and its
  // audit ask the same lanes many times.
  let memo = OUTERMOST_INK.get(ink)
  if (!memo) OUTERMOST_INK.set(ink, memo = { spans: ink.map(line => {
    // A cubic's control points hold the whole curve; its samples may not.
    const curve = EXACT_INK.get(line), hull = curve?.kind === 'cubic' ? [...line, ...curve.points] : line
    return ['x', 'y'].map(k => [Math.min(...hull.map(p => p[k as 'x'])), Math.max(...hull.map(p => p[k as 'x']))])
  }), known: new Map() })
  const query = `${mainAxis}${positive ? '+' : '-'}${front}`
  let byCentre = memo.known.get(query)
  if (!byCentre) memo.known.set(query, byCentre = new Map())
  let byCross = byCentre.get(centre)
  if (!byCross) byCentre.set(centre, byCross = new Map())
  const known = byCross.get(cross)
  if (known !== undefined) return known
  const spans = memo.spans, across = mainAxis === 'x' ? 1 : 0
  const sign = positive ? 1 : -1
  // Each crossing, and whether a curve made it.
  const met = (lane: number) => ink.flatMap((line, i) => spans[i]![across]![0]! - 1e-9 <= lane && lane <= spans[i]![across]![1]! + 1e-9
    ? inkCrossings(line, mainAxis, lane).map(main => ({ main, curved: EXACT_INK.has(line) })) : [])
    .filter(({ main }) => sign * (main - centre) >= 0)
  // A curve is met CURVE_CLEARANCE outside where it crosses the lane.
  const own = met(cross).map(({ main, curved }) => main + (curved ? sign * CURVE_CLEARANCE : 0))
  let rest: number | null = null
  if (own.length) {
    // Each lane's ink, moved back by how far behind the tip the end's front
    // lies on that lane; the tip rests at the outermost of these. Straight
    // ink alone takes an arrowhead's falling flank: between two lanes a
    // curve can bend nearer than either, a straight run cannot.
    const lanes = front === 'bare' ? [] : front === 'arrow' ? [-1, -.75, -.5, -.25, .25, .5, .75, 1] : [-1, -.5, .5, 1]
    const under = [...own, ...lanes.flatMap(step => {
      const offset = step * MARKER_REACH, back = front === 'arrow' ? arrowFlank(offset) : 0
      return met(cross + offset).map(({ main, curved }) => main + sign * (curved ? CURVE_CLEARANCE : -back))
    })]
    rest = positive ? Math.max(...under) : Math.min(...under)
  }
  byCross.set(cross, rest)
  return rest
}
/** Per ink: each line's extent on both axes, and the answers by axis, side
 * and front, then by centre, then by lane (Map keys compare numbers by value). */
const OUTERMOST_INK = new WeakMap<readonly (readonly Point[])[], { spans: number[][][]; known: Map<string, Map<number, Map<number, number | null>>> }>()

/** Curves and ellipses are flattened in this many steps: under 0.1px from
 * the curve at node sizes. The flattened line answers distance and extent
 * questions; where an end crosses it, the curve it came from answers. */
const INK_STEPS = 32

/** The exact curve an ink line was flattened from. */
type ExactInk = { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number } | { kind: 'cubic'; points: readonly [Point, Point, Point, Point] }
const EXACT_INK = new WeakMap<readonly Point[], ExactInk>()

/** Where an ellipse or a cubic crosses the lane `cross`: an ellipse in
 * closed form, a cubic at each root of its cross coordinate, bracketed on
 * 64 intervals and bisected to the last bit. A root where the curve only
 * touches the lane is kept when it falls on a sample within 1e-9. */
function curveCrossings(curve: ExactInk, mainAxis: 'x' | 'y', cross: number): number[] {
  const crossAxis = mainAxis === 'x' ? 'y' : 'x'
  if (curve.kind === 'ellipse') {
    const centre = mainAxis === 'x' ? curve.cx : curve.cy, along = mainAxis === 'x' ? curve.rx : curve.ry
    const at = mainAxis === 'x' ? curve.cy : curve.cx, radius = mainAxis === 'x' ? curve.ry : curve.rx
    const offset = (cross - at) / radius
    if (!(radius > 0) || Math.abs(offset) > 1 + 1e-12) return []
    const half = along * Math.sqrt(Math.max(0, 1 - offset * offset))
    return [centre - half, centre + half]
  }
  const [p0, p1, p2, p3] = curve.points
  const value = (t: number, k: 'x' | 'y'): number => { const u = 1 - t; return u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k] }
  const f = (t: number): number => value(t, crossAxis) - cross
  const roots: number[] = [], steps = 64
  let previous = f(0)
  if (Math.abs(previous) <= 1e-9) roots.push(0)
  for (let index = 1; index <= steps; index++) {
    const t = index / steps, current = f(t)
    if (Math.abs(current) <= 1e-9) roots.push(t)
    else if (previous !== 0 && Math.abs(previous) > 1e-9 && Math.sign(previous) !== Math.sign(current)) {
      let low = (index - 1) / steps, high = t, flow = previous
      for (let k = 0; k < 60 && high - low > 1e-15; k++) {
        const middle = (low + high) / 2, fm = f(middle)
        if (Math.sign(fm) === Math.sign(flow)) { low = middle; flow = fm } else high = middle
      }
      roots.push((low + high) / 2)
    }
    previous = current
  }
  return roots.map(t => value(t, mainAxis))
}

/** The outline of every painted piece (each paints a stroke, a fill or
 * both), flattened to polylines. Hidden lines need no special case: contact
 * takes the outermost ink a lane meets, which is always in front. An arc
 * contributes its whole ellipse: the only one drawn (the delay's end) is a
 * half whose other half lies inside the shape, never outermost. */
function paintedInk(geometry: Geometry): Point[][] {
  const lines: Point[][] = []
  const sample = (at: (t: number) => Point) => Array.from({ length: INK_STEPS + 1 }, (_, i) => at(i / INK_STEPS))
  const ring = (cx: number, cy: number, rx: number, ry: number) => sample(t => ({ x: cx + rx * Math.cos(t * Math.PI * 2), y: cy + ry * Math.sin(t * Math.PI * 2) }))
  const exact = (line: Point[], curve: ExactInk): Point[] => { EXACT_INK.set(line, curve); return line }
  const add = (g: Geometry): void => {
    if (g.kind === 'line') lines.push([{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }])
    else if (g.kind === 'polygon') lines.push([...g.points, g.points[0]!])
    else if (g.kind === 'polyline') lines.push(g.points)
    else if (g.kind === 'ellipse') lines.push(exact(ring(g.cx, g.cy, g.rx, g.ry), { kind: 'ellipse', cx: g.cx, cy: g.cy, rx: g.rx, ry: g.ry }))
    else if (g.kind === 'circle') lines.push(exact(ring(g.cx, g.cy, g.r, g.r), { kind: 'ellipse', cx: g.cx, cy: g.cy, rx: g.r, ry: g.r }))
    else if (g.kind === 'rect') lines.push([{ x: g.x, y: g.y }, { x: g.x + g.width, y: g.y }, { x: g.x + g.width, y: g.y + g.height }, { x: g.x, y: g.y + g.height }, { x: g.x, y: g.y }])
    else if (g.kind === 'path') visitTypedPathSegments(g.d, ({ bounds: b, line, cubic: c }) => {
      const bezier = (t: number, k: 'x' | 'y') => (1 - t) ** 3 * c![0][k] + 3 * (1 - t) ** 2 * t * c![1][k] + 3 * (1 - t) * t * t * c![2][k] + t ** 3 * c![3][k]
      lines.push(line ? [...line] : c ? exact(sample(t => ({ x: bezier(t, 'x'), y: bezier(t, 'y') })), { kind: 'cubic', points: [c[0], c[1], c[2], c[3]] }) : ring(b.x + b.width / 2, b.y + b.height / 2, b.width / 2, b.height / 2))
      return true
    })
    else g.children.forEach(add)
  }
  add(geometry)
  return lines
}

function boxCardinalPorts(box: { x: number; y: number; width: number; height: number }): ShapeCardinalPorts {
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  return {
    N: { x: cx, y: box.y }, E: { x: box.x + box.width, y: cy },
    S: { x: cx, y: box.y + box.height }, W: { x: box.x, y: cy },
  }
}

function semanticOutline(node: ShapeRoutingInput, paint: Paint): RenderedShapeOutline | null {
  const sourcePath = semanticNodePathOutline(node, paint, false)
  if (sourcePath) return sourcePath
  const { x, y, width: w, height: h } = node
  const right = x + w, bottom = y + h, cx = x + w / 2, cy = y + h / 2
  switch (node.semanticShape) {
    case 'bang': return polygon(Array.from({ length: 16 }, (_, index) => {
      const angle = -Math.PI / 2 + index * Math.PI / 8
      const radius = index % 2 === 0 ? 1 : .62
      return { x: cx + Math.cos(angle) * w / 2 * radius, y: cy + Math.sin(angle) * h / 2 * radius }
    }), paint)
    case 'notch-rect': return polygon([{ x: x + 10, y }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }, { x, y: y + 10 }], paint)
    case 'hourglass': {
      const m = symbolBox(node, LABEL_ROOM.hourglass as { width: number; height: number })
      const r = m.x + m.width, b = m.y + m.height
      return polygon([{ x: m.x, y: m.y }, { x: r, y: m.y }, { x: m.x + m.width * .62, y: cy }, { x: r, y: b }, { x: m.x, y: b }, { x: m.x + m.width * .38, y: cy }], paint)
    }
    case 'bolt': {
      const m = symbolBox(node, LABEL_ROOM.bolt as { width: number; height: number })
      const at = (fx: number, fy: number): Point => ({ x: m.x + m.width * fx, y: m.y + m.height * fy })
      // Its extremes balance about the box centre, where straight routes run.
      return polygon([at(.535, 0), at(.235, .5), at(.465, .5), at(.335, 1), at(.765, .4), at(.535, .4)], paint)
    }
    // A comment brace stands in its own strip beside the text it annotates.


    // The data-flow data store: two parallel lines, open at both ends.
    case 'datastore': return {
      geometry: { kind: 'compound', children: [{ kind: 'line', x1: x, y1: y, x2: right, y2: y }, { kind: 'line', x1: x, y1: bottom, x2: right, y2: bottom }] },
      paint: outline(paint),
      childPaints: [outline(paint), outline(paint)],
      routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'open symbol routes to its layout envelope' },
    }
    // A cylinder on its side, painted back to front: the far cap, the body
    // that hides the cap's inner half, the body's rims, then the near cap.
    case 'h-cyl': {
      const ry = h / 2
      return {
        geometry: { kind: 'compound', children: [
          { kind: 'ellipse', cx: x + H_CYL_CAP, cy, rx: H_CYL_CAP, ry },
          { kind: 'rect', x: x + H_CYL_CAP, y, width: w - H_CYL_CAP * 2, height: h },
          { kind: 'line', x1: x + H_CYL_CAP, y1: y, x2: right - H_CYL_CAP, y2: y },
          { kind: 'line', x1: x + H_CYL_CAP, y1: bottom, x2: right - H_CYL_CAP, y2: bottom },
          { kind: 'ellipse', cx: right - H_CYL_CAP, cy, rx: H_CYL_CAP, ry },
        ] },
        paint: surface(paint),
        childPaints: [surface(paint), { fill: paint.fill, stroke: 'none' }, outline(paint), outline(paint), surface(paint)],
        routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'a horizontal cylinder uses a conservative routing envelope' },
      }
    }
    case 'lin-cyl': return diskStorage(node, paint)
    // The display symbol: pointed on the left, a curved end on the right.
    // The end cap is painted first; the body's fill hides its inner half, and
    // the body's four straight edges are drawn on top.
    case 'curv-trap': {
      const tip = x + DISPLAY_POINT, end = right - DISPLAY_END
      return {
        geometry: { kind: 'compound', children: [
          { kind: 'ellipse', cx: end, cy, rx: DISPLAY_END, ry: h / 2 },
          { kind: 'polygon', points: [{ x, y: cy }, { x: tip, y }, { x: end, y }, { x: end, y: bottom }, { x: tip, y: bottom }] },
          { kind: 'line', x1: tip, y1: y, x2: end, y2: y },
          { kind: 'line', x1: tip, y1: bottom, x2: end, y2: bottom },
          { kind: 'line', x1: x, y1: cy, x2: tip, y2: y },
          { kind: 'line', x1: x, y1: cy, x2: tip, y2: bottom },
        ] },
        paint: surface(paint),
        childPaints: [surface(paint), { fill: paint.fill, stroke: 'none' }, outline(paint), outline(paint), outline(paint), outline(paint)],
        routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'a display symbol uses a conservative routing envelope' },
      }
    }
    case 'div-rect': return decoratedRect(node, [{ kind: 'line', x1: x, y1: y + DIVIDED_BAND, x2: right, y2: y + DIVIDED_BAND }], paint)
    case 'tri': return polygon([{ x: cx, y }, { x: right, y: bottom }, { x, y: bottom }], paint)
    case 'fork': {
      const m = symbolBox(node, LABEL_ROOM.fork as { width: number; height: number })
      return solidRect(m.x, m.y, m.width, m.height, paint.stroke, paint.strokeWidth)
    }
    case 'win-pane': return decoratedRect(node, [
      { kind: 'line', x1: x + PANE_BAND, y1: y, x2: x + PANE_BAND, y2: bottom },
      { kind: 'line', x1: x, y1: y + PANE_BAND, x2: right, y2: y + PANE_BAND },
    ], paint)
    case 'f-circ': return solidCircle(cx, cy, (LABEL_ROOM['f-circ'] as { width: number }).width / 2, paint.stroke, paint.strokeWidth)
    // One rule down the left side; the subroutine has a pair.
    case 'lin-rect': return decoratedRect(node, [{ kind: 'line', x1: x + LINED_RULE, y1: y, x2: x + LINED_RULE, y2: bottom }], paint)
    // A quadrilateral whose top edge slopes up from left to right.
    case 'sl-rect': return polygon([{ x, y: y + MANUAL_INPUT_RISE }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }], paint)
    // A ring around a filled disc: the framed stop point.
    case 'fr-circ': {
      const r = (LABEL_ROOM['fr-circ'] as { width: number }).width / 2
      return {
        geometry: { kind: 'compound', children: [{ kind: 'circle', cx, cy, r }, { kind: 'circle', cx, cy, r: r - 4 }] },
        paint: surface(paint),
        childPaints: [surface(paint), { fill: paint.stroke, stroke: 'none' }],
        solid: true,
        routing: { kind: 'ellipse', cx, cy, rx: r, ry: r },
      }
    }
    // The loop limit: a box with its two top corners cut.
    case 'notch-pent': return polygon([{ x: x + LOOP_LIMIT_CUT, y }, { x: right - LOOP_LIMIT_CUT, y }, { x: right, y: y + LOOP_LIMIT_CUT }, { x: right, y: bottom }, { x, y: bottom }, { x, y: y + LOOP_LIMIT_CUT }], paint)
    case 'flip-tri': return polygon([{ x, y }, { x: right, y }, { x: cx, y: bottom }], paint)
    // Stacked sheets are painted back to front, so each front sheet's fill
    // hides the lines of the sheets behind it.

    case 'st-rect': return {
      geometry: { kind: 'compound', children: [
        { kind: 'rect', x: x + STACK_OFFSET, y, width: w - STACK_OFFSET, height: h - STACK_OFFSET },
        { kind: 'rect', x, y: y + STACK_OFFSET, width: w - STACK_OFFSET, height: h - STACK_OFFSET },
      ] },
      paint: surface(paint),
      childPaints: [surface(paint), surface(paint)],
      routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'stacked rectangles use a conservative routing envelope' },
    }
    case 'sm-circ': return circle(cx, cy, (LABEL_ROOM['sm-circ'] as { width: number }).width / 2, paint)
    case 'cross-circ': {
      const r = (LABEL_ROOM['cross-circ'] as { width: number }).width / 2, arm = r * Math.SQRT1_2
      return {
        geometry: { kind: 'compound', children: [
          { kind: 'circle', cx, cy, r },
          { kind: 'line', x1: cx - arm, y1: cy - arm, x2: cx + arm, y2: cy + arm },
          { kind: 'line', x1: cx + arm, y1: cy - arm, x2: cx - arm, y2: cy + arm },
        ] },
        paint: surface(paint),
        childPaints: [surface(paint), outline(paint), outline(paint)],
        routing: { kind: 'ellipse', cx, cy, rx: r, ry: r },
      }
    }
    // Stored data: a convex left side and a right side curving the same way.

    // A process box carrying a triangular tag in its bottom-right corner.
    case 'tag-rect': return {
      geometry: { kind: 'compound', children: [
        { kind: 'rect', x, y, width: w, height: h },
        { kind: 'polygon', points: [{ x: right - PROCESS_TAG, y: bottom }, { x: right, y: bottom - PROCESS_TAG }, { x: right, y: bottom }] },
      ] },
      paint: surface(paint),
      childPaints: [surface(paint), surface(paint)],
      routing: { kind: 'rect', x, y, width: w, height: h },
    }
    default: return null
  }
}

function rect(node: ShapeRoutingInput, paint: Paint, radius: number): RenderedShapeOutline {
  const { x, y, width, height } = node
  const radii = rectangleDrawingRadii(node.inlineStyle, width, height, radius)
  return {
    geometry: { kind: 'rect', x, y, width, height, rx: radii.rx, ry: radii.ry },
    paint: surface(paint),
    routing: { kind: 'rect', x, y, width, height, ...(radii.authored && radii.rx && radii.ry ? { rx: radii.rx, ry: radii.ry } : {}) },
  }
}
function circle(cx: number, cy: number, r: number, paint: Paint): RenderedShapeOutline {
  return { geometry: { kind: 'circle', cx, cy, r }, paint: surface(paint), routing: { kind: 'ellipse', cx, cy, rx: r, ry: r } }
}
function solidCircle(cx: number, cy: number, r: number, color: string, strokeWidth: string): RenderedShapeOutline {
  return { geometry: { kind: 'circle', cx, cy, r }, paint: { fill: color, stroke: color, strokeWidth }, solid: true, routing: { kind: 'ellipse', cx, cy, rx: r, ry: r } }
}
function doubleCircle(cx: number, cy: number, outerR: number, paint: Paint): RenderedShapeOutline {
  const innerR = Math.max(0, outerR - 5)
  return { geometry: { kind: 'compound', children: [{ kind: 'circle', cx, cy, r: outerR }, { kind: 'circle', cx, cy, r: innerR }] }, paint: surface(paint), routing: { kind: 'ellipse', cx, cy, rx: outerR, ry: outerR } }
}
function subroutine(x: number, y: number, w: number, h: number, paint: Paint, radius: number): RenderedShapeOutline {
  const inset = 8
  return { geometry: { kind: 'compound', children: [{ kind: 'rect', x, y, width: w, height: h, rx: radius, ry: radius }, { kind: 'line', x1: x + inset, y1: y, x2: x + inset, y2: y + h }, { kind: 'line', x1: x + w - inset, y1: y, x2: x + w - inset, y2: y + h }] }, paint: surface(paint), childPaints: [surface(paint), outline(paint), outline(paint)], routing: { kind: 'rect', x, y, width: w, height: h } }
}
/** Painted back to front, so the body hides the far half of the bottom cap:
 * a filled cylinder shows its whole top rim and only the near arc of its base. */
function cylinder(x: number, y: number, w: number, h: number, paint: Paint): RenderedShapeOutline {
  const ry = 7, cx = x + w / 2, bodyTop = y + ry, bodyH = h - 2 * ry
  return { geometry: { kind: 'compound', children: [{ kind: 'ellipse', cx, cy: y + h - ry, rx: w / 2, ry }, { kind: 'rect', x, y: bodyTop, width: w, height: bodyH }, { kind: 'line', x1: x, y1: bodyTop, x2: x, y2: bodyTop + bodyH }, { kind: 'line', x1: x + w, y1: bodyTop, x2: x + w, y2: bodyTop + bodyH }, { kind: 'ellipse', cx, cy: bodyTop, rx: w / 2, ry }] }, paint: surface(paint), childPaints: [surface(paint), { fill: paint.fill, stroke: 'none' }, outline(paint), outline(paint), surface(paint)], routing: { kind: 'cylinder', x, cx, y, width: w, height: h, capRadiusY: ry } }
}
/** A cylinder with a band just below its top rim. The band is the front
 * half of an ellipse: a fill-only strip painted over its back half (inset by
 * half a stroke so the walls stay whole) hides that half before the top cap. */
function diskStorage(node: ShapeRoutingInput, paint: Paint): RenderedShapeOutline {
  const base = cylinder(node.x, node.y, node.width, node.height, paint)
  if (base.geometry.kind !== 'compound' || base.routing.kind !== 'cylinder') return base
  const pieces = base.geometry.children, paints = base.childPaints!
  const { cx, capRadiusY: ry } = base.routing
  const rimY = node.y + ry, half = (Number.parseFloat(paint.strokeWidth) || 1) / 2
  const band: Geometry = { kind: 'ellipse', cx, cy: rimY + DISK_BAND, rx: node.width / 2, ry }
  const cover: Geometry = { kind: 'rect', x: node.x + half, y: rimY, width: node.width - half * 2, height: DISK_BAND }
  return {
    ...base,
    geometry: { kind: 'compound', children: [...pieces.slice(0, -1), band, cover, pieces.at(-1)!] },
    childPaints: [...paints.slice(0, -1), { ...outline(paint), fill: 'none' }, { fill: paint.fill, stroke: 'none' }, paints.at(-1)!],
    routing: { kind: 'envelope', x: node.x, y: node.y, width: node.width, height: node.height, reason: 'disk storage uses a conservative routing envelope' },
  }
}
function stateStart(cx: number, cy: number, r: number): RenderedShapeOutline {
  return { geometry: { kind: 'circle', cx, cy, r }, paint: { fill: 'var(--_text)', stroke: 'none' }, solid: true, routing: { kind: 'ellipse', cx, cy, rx: r, ry: r } }
}
function stateEnd(cx: number, cy: number, outerR: number): RenderedShapeOutline {
  const innerR = Math.max(0, outerR - 4)
  return { geometry: { kind: 'compound', children: [{ kind: 'circle', cx, cy, r: outerR }, { kind: 'circle', cx, cy, r: innerR }] }, paint: { fill: 'var(--_text)', stroke: 'var(--_text)' }, childPaints: [{ fill: 'none', stroke: 'var(--_text)', strokeWidth: String(STROKE_WIDTHS.innerBox * 2) }, { fill: 'var(--_text)', stroke: 'none' }], solid: true, routing: { kind: 'ellipse', cx, cy, rx: outerR, ry: outerR } }
}
function stateBar(x: number, y: number, w: number, h: number): RenderedShapeOutline {
  const r = Math.min(w, h) / 2
  return { geometry: { kind: 'rect', x, y, width: w, height: h, rx: r, ry: r }, paint: { fill: 'var(--_text)', stroke: 'none' }, solid: true, routing: { kind: 'rect', x, y, width: w, height: h } }
}
function solidRect(x: number, y: number, w: number, h: number, color: string, strokeWidth: string): RenderedShapeOutline {
  return { geometry: { kind: 'rect', x, y, width: w, height: h }, paint: { fill: color, stroke: color, strokeWidth }, solid: true, routing: { kind: 'rect', x, y, width: w, height: h } }
}

/** The lined process's single rule, in from its left side. */
const LINED_RULE = 8
/** The tagged process's corner tag. */
const PROCESS_TAG = 12
/** The loop limit's cut top corners. */
const LOOP_LIMIT_CUT = 10

/** The box a fixed-size symbol paints in (its label sits beside it, inside the
 * node box), or undefined for a shape drawn across its whole box. */
export function symbolPaintBox(node: ShapeRoutingInput): { x: number; y: number; width: number; height: number } | undefined {
  const room = node.semanticShape === undefined ? undefined : LABEL_ROOM[node.semanticShape]
  return room?.kind === 'symbol' ? symbolBox(node, room) : undefined
}

/** The box a symbol occupies: centred in its node box. */
function symbolBox(node: ShapeRoutingInput, room: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  return { x: node.x + (node.width - room.width) / 2, y: node.y + (node.height - room.height) / 2, width: room.width, height: room.height }
}

/** Shapes whose outline does not paint the node's fill, so a label drawn in
 * them sits on something else: text blocks and open symbols (drawn with
 * `openPath`) leave it on whatever lies beneath, and the solid marks (the fork
 * bar, the filled circle, the state pseudostates) are painted in a line or
 * text tone. Semantic shapes and geometries share the one set. */
const SHAPES_WITHOUT_NODE_FILL: ReadonlySet<string> = new Set([
  'text', 'brace', 'brace-r', 'braces', 'datastore', 'fork', 'f-circ',
  'state-start', 'state-end', 'state-fork', 'state-join',
])

/** Whether a node's outline paints the node's fill, so its label sits on it. */
export function paintsNodeFill(node: Pick<ShapeRoutingInput, 'shape' | 'semanticShape'>): boolean {
  return !SHAPES_WITHOUT_NODE_FILL.has(node.semanticShape ?? node.shape)
}
function openPath(node: ShapeRoutingInput, d: string, paint: Paint): RenderedShapeOutline {
  const value = path(node, d, paint, { fill: 'none', reason: 'open symbol has no enclosing painted boundary' })
  value.routing = { kind: 'envelope', x: node.x, y: node.y, width: node.width, height: node.height, reason: 'open symbol routes to its layout envelope' }
  return value
}
/** A rectangle with interior rules: the box, then its rules painted on it. */
function decoratedRect(node: ShapeRoutingInput, rules: Geometry[], paint: Paint): RenderedShapeOutline {
  const { x, y, width, height } = node
  return {
    geometry: { kind: 'compound', children: [{ kind: 'rect', x, y, width, height }, ...rules] },
    paint: surface(paint),
    childPaints: [surface(paint), ...rules.map(() => outline(paint))],
    routing: { kind: 'rect', x, y, width, height },
  }
}
