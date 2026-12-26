// Basalt's graph writer, in one pass into one sink. The paint program makes
// its parts bottom-up, a group after its children, but a part is not drawn
// when it is made: it is a function that writes itself when its parent
// reaches it. So the document is written top-down, in draw order, into one
// string: a group's opening tag, then each child at its indent, then the
// group's close. Each mark formats its numbers once, writes its bytes and
// folds its painted envelope into the extrema that size the viewBox, so the
// root tag is written last. A mark's paint record is built only for a request
// that asks for a certificate (plan decision 45); the record tree the Scene
// limits walk reads is described only when the drawing's upper bounds cannot
// rule a refusal out.
import { toFinite } from '../../agent/types.ts'
import { renderMultilineText, type PreparedTextEmission } from '../../multiline-utils.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { relationAccessibility } from '../../scene/accessibility.ts'
import { connectorMarkerReadRegions, connectorPaintReadBounds, createPathBoundsRead, paintedBox, paintedStrokeExtent, ribbonCubicPointBounds, typedPathArgumentCount } from '../../scene/bounds.ts'
import { connectorPathContours, readConnectorContour, visitProjectedConnectorPoints, type ConnectorPathProjectionSegment } from '../../scene/connector-geometry.ts'
import { retainDirectPaintReadEmission } from '../../scene/direct-paint-emission.ts'
import { drawingHeaderFields, type DrawingFactory, type GraphConnectorRecipe, type GraphDiamondNodeFactory, type GraphGroupDrawingFactory, type GraphHeaderBandRecipe, type GraphIconFallbackNodeFactory, type GraphImageNodeFactory, type GraphKnownIconNodeFactory, type GraphNumericNodeFactory, type GraphRectangleNodeFactory, type GraphSemanticPathNodeFactory, type GraphSemanticPathNodeRecipe, type GraphStateNoteLeaderRecipe } from '../../scene/drawing.ts'
import { writtenPreparedTextBounds } from '../../scene/emitted-text-bounds.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import { directPaintOccurrenceMatrix, retainUnmeasuredPaintText, shapePaints, textPaints, type ConnectorPaintRead, type DirectPaintReadSource, type PaintGeometryRead, type ScenePaintGeometryInspection, type UnmeasuredPaintText } from '../../scene/inspection.ts'
import type { ConnectorContourSemantics, ConnectorStroke, Geometry, MarkerDescriptor, MarkPaint, SceneDoc, SceneOwner, SceneRole, SceneTransform } from '../../scene/ir.ts'
import { writtenPoint } from '../../scene/marks.ts'
import { imageLandscapePathLiteral, roundedHeaderPathLiteral, squareHeaderPathLiteral, type NodePathLiteralWrite } from '../../scene/node-path-literals.ts'
import { PaintLayoutCertificationError, type PaintLabelVisitor, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { composeGeometryCertification } from '../../scene/geometry-certification.ts'
import { paintCertificationRefuses, secureFinalGraphicalSvg } from '../../shared/graphical-output.ts'
import { certificationAsked } from '../../shared/certification-ask.ts'
import { paintViewportFromExtrema } from '../../scene/paint-viewport.ts'
import { assertFinalSvgByteBudget, createFinalSvgByteBudget, SCENE_VALIDATION_LIMITS as LIMITS, isLongPathData, validateDirectSceneHeader } from '../../scene/scene-validation-core.ts'
import { topRoundedRectOperands } from '../../scene/svg-writer.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import { iconPathLiteral } from '../../shared/curated-icon-programs.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from '../../shared/rectangle.ts'
import { mapGroupLanePathProgram, visitGroupLanePathLiteral, type GroupLaneFrame, type GroupLanePathProgram } from '../../scene/group-lane-path.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { createCommonPaletteCssResolver } from '../../theme.ts'
import { serializeTransform, transformMatrix, type AffineMatrix } from '../../scene/transforms.ts'
import { chargeDrawnGraph, withinDrawnGraphLimits, type DrawnGraphBounds } from '../graph/drawn-limits.ts'
import type { ConnectorSource } from '../paint/connectors.ts'
import { refuse, type BasaltMarks } from '../paint/marks.ts'
import { commonHeader } from './common-header.ts'
import { writeConnectorPath } from './connector-literal.ts'
import { writeSvgDocument, type SvgDocumentChunk } from './document.ts'
import { attribute, type LeafPaint } from './written-attributes.ts'
import { writeMarkerDefinitions, type WrittenMarkerDefinitions } from './marker-definitions.ts'
import { certifyWrittenGraphPaint } from './paint-read.ts'
import { createReadPaintRecorder } from './paint-recorder.ts'
import { compoundRead, connectorPathRead, connectorRead, iconPathRead, pathRead, pointsRead, scalarRead } from './read-records.ts'
import { visitSemanticPathRefs } from './semantic-path.ts'
import { edgeLabelGroupTag, iconGroupTag, imageGroupTag, nodeGroupTag, subgraphGroupTag } from './group-tags.ts'
import { lowerRouteRectangleDrawing, partNames, prepareRouteDrawing, requestAppearance, routeDrawingReads, type RouteDrawingData, type RouteDrawingFactories, type RouteRectangleDrawing } from './route-graph-source.ts'

type Point = Readonly<{ x: number; y: number }>
type PieceKind2 = 'command' | 'number' | 'separator'
/** A written mark: its bytes, and what the walk needs to record its paint. */
export interface Mark {
  readonly group: false
  readonly kind: 'shape' | 'text' | 'connector' | 'document'
  readonly id: string
  readonly role: SceneRole
  /** The subject the paint program named, else the nearest group's. */
  readonly owner?: SceneOwner
  /** A connector's public identity, its owner outside any group. */
  readonly identity?: SceneOwner
  /** One element per line; empty for the document's open and close. */
  readonly svg: string
  readonly elements: number
  readonly text: boolean
  readonly hidden: boolean
  readonly bounds?: Rectangle
  readonly reads: DirectPaintReadSource
  /** The mark's matrix, for artwork drawn in a transformed group. */
  readonly matrix?: AffineMatrix
  /** A turned text's painted box in its own frame. */
  readonly ownBounds?: Rectangle
  readonly gaps?: readonly string[]
  readonly unmeasured?: Readonly<{ text: string; reason: string }>
  /** A connector's source markers, which the Scene validator charges. */
  readonly markerStart?: MarkerDescriptor
  readonly markerEnd?: MarkerDescriptor
  readonly definitions?: WrittenMarkerDefinitions
  /** What the Scene validator charges that the bytes and reads do not say: a
   * text, or a connector's label, and its route as the source declares it. */
  readonly costs?: Readonly<{ text?: string; samples?: number; contours?: readonly Pick<ConnectorContourSemantics, 'startTangent' | 'endTangent'>[]; anchored?: boolean }>
}
export interface Group {
  readonly group: true
  readonly open: string
  /** The ancestor its children's paint names. */
  readonly own: SceneOwner
  /** Children and the closing tag follow on the same line. */
  readonly inline: boolean
  readonly children: readonly { readonly node: WrittenPart; readonly indent: number }[]
}
/** A written part as its record, which the Scene limits walk reads. */
export type WrittenPart = Mark | Group
/** Where a part is written: its indent, whether its parent's line holds it,
 * and, for a certificate, its record key and the groups it sits in. */
interface Place { readonly indent: number; readonly inline: boolean; readonly key: string; readonly ancestors: readonly SceneOwner[] }
/** A part the paint program made: it writes itself at its place, or, while
 * the writer describes the drawing, returns its record. */
type Token = (place: Place) => WrittenPart | undefined

/** The fields a path geometry declares (visitPathGeometryFields). */
const PATH_FIELDS = ['kind', 'd'] as const
const DOCUMENT: DirectPaintReadSource = { kind: 'document' }
const NO_ANCESTORS: readonly SceneOwner[] = []
const DESCRIBED: Place = { indent: 0, inline: false, key: '', ancestors: NO_ANCESTORS }
const WORLD: SceneTransform = { kind: 'matrix', a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
const measured = (bounds: Rectangle | undefined): bounds is Rectangle => !!bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) && Number.isFinite(bounds.right) && Number.isFinite(bounds.bottom) && bounds.x <= bounds.right && bounds.y <= bounds.bottom
const n = (value: number): number => Number(formatSvgNumber(value))
/** A box grown on every side by a stroke's reach, as paintedBox grows an
 * untransformed one: nothing when an edge is not finite. */
function grown(left: number, top: number, right: number, bottom: number, reach: number): Rectangle | undefined {
  const by = Number.isFinite(reach) ? Math.max(0, reach) : 0, x = left - by, y = top - by, r = right + by, b = bottom + by
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(r) && Number.isFinite(b) ? rectangleFromEdges(x, y, r, b) : undefined
}
// The Scene's limits on a drawing (drawn-limits.ts): a UTF-16 code unit
// encodes to at most three UTF-8 bytes; beside its route and markers a
// connector is charged two endpoints, two route tangents and at most one
// label anchor; a contour its two ends and their two tangents.
const BYTES_PER_CHARACTER = 3, CONNECTOR_POINTS = 5, CONTOUR_POINTS = 4
// A path command is a letter and at most six numbers, each of at most 24
// characters, and their separators.
const COMMAND_CHARACTERS = 160
function markerPoints(marker: MarkerDescriptor | undefined): number { return marker ? 1 + geometryPoints(marker.geometry) : 0 }
function geometryPoints(geometry: Geometry | undefined): number {
  if (geometry?.kind === 'compound') return geometry.children.reduce((sum, child) => sum + geometryPoints(child), 0)
  return geometry && 'points' in geometry ? geometry.points?.length ?? 0 : 0
}

/** An open route's one contour, its tangents along its first and last chords. */
function chord(at: readonly Point[]): ConnectorContourSemantics | undefined {
  return readConnectorContour({ first: () => at[0], last: () => at.at(-1), closed: () => false, scalarLine: () => false,
    pairs(reverse, visit, proceed = true) { if (reverse) for (let i = at.length - 1; i > 0 && proceed; i--) proceed = visit(at[i - 1]!, at[i]!); else for (let i = 1; i < at.length && proceed; i++) proceed = visit(at[i - 1]!, at[i]!) } })
}
/** SVG gives a path of zero length the positive x direction, and draws its
 * markers: https://www.w3.org/TR/SVG2/paths.html#PathDirectionality */
function zeroLengthDirection(contours: readonly ConnectorContourSemantics[], at: readonly Point[]): readonly ConnectorContourSemantics[] {
  return at.every(point => point.x === at[0]!.x && point.y === at[0]!.y) ? contours.map(contour => ({ ...contour, startTangent: { x: 1, y: 0 }, endTangent: { x: 1, y: 0 } })) : contours
}

/** The bytes a render returns, after the refusal, the budgets and the final scan. */
export interface FinishedGraphSvg { readonly svg: string; readonly diagnostics: readonly Readonly<OutputSecurityDiagnostic>[] }
export interface WrittenGraphDocument {
  readonly svg: string
  readonly request: ResolvedRenderRequest
  readonly compact: boolean
  /** Admission of the style-scoped bytes, before optional compaction. */
  readonly admitPrecompact: () => void
  /** The header the Scene validator admits and the one paint is checked against. */
  readonly finalHeader: Omit<SceneDoc, 'parts'>
  readonly viewport: Readonly<{ expanded: boolean; viewport: Readonly<{ x: number; y: number; width: number; height: number }> }>
  /** The records the paint checker reads, kept only when the request asked
   * for certification when it was written (plan decision 45). */
  readonly paint?: WrittenGraphPaint
  readonly bound: DrawnGraphBounds
}

/** What the paint checker reads of a written drawing. */
export interface WrittenGraphPaint {
  readonly header: Omit<SceneDoc, 'parts'>
  /** Every mark's record, in paint order. */
  readonly inspection: ScenePaintGeometryInspection
  readonly gaps: readonly Readonly<{ id: string; message: string }>[]
  readonly labels: PaintLabelVisitor
  /** Whether the theme's shadow, which the checker does not describe, is drawn. */
  readonly shadow: boolean
}

/** Write a finished layout, whose title phase is done. */
export function writeRouteGraphSvg(data: RouteDrawingData, request: ResolvedRenderRequest): WrittenGraphDocument {
  const native = prepareRouteDrawing(data, requestAppearance(request)), { title, descr: description } = request.source.accessibility
  const prefix = request.renderOptions.idPrefix ?? '', compact = request.renderOptions.compact ?? false
  const slab = native.source.geometry, boxes = slab.boxes
  // The paint records only the certificate reads are kept for a request that
  // asks for it; a late read of an unasked render draws again.
  const asked = certificationAsked(request)
  // The running totals the Scene validator's limits are judged against.
  let points = 0, textCharacters = 0, longestPath = 0

  const recipe = native.header, shell = commonHeader(recipe)
  const colors = createCommonPaletteCssResolver(recipe.colors, [shell.attributes.style, shell.css])
  // Every graph family's finished document declares this one.
  const finalHeader = drawingHeaderFields('flowchart', recipe.width, recipe.height, recipe.colors, recipe.transparent)
  // The header the checker reads: the root as written.
  const header = { ...finalHeader, width: n(recipe.width), height: n(recipe.height) }
  let definitions: WrittenMarkerDefinitions | undefined

  // The sink. The parts write into `plain`; a compact document keeps each
  // text apart, so compaction leaves its whitespace alone.
  const chunks: SvgDocumentChunk[] = []
  let plain = '', elements = 0, occurrences = 0, depth = 0, deepest = 0
  // The canvas joined with every painted envelope.
  let x0 = 0, y0 = 0, x1 = header.width, y1 = header.height, enclosed = true
  // Whether the parts are describing their records for the Scene limits walk
  // instead of being written.
  let describing = false
  const recorder = asked ? createReadPaintRecorder(header) : undefined
  const gaps: Array<Readonly<{ id: string; message: string }>> = [], unmeasured: UnmeasuredPaintText[] = []

  const spellings = new Map<string, string>()
  /** A paint as the finished document spells it. */
  const colour = (value: string): string => {
    let found = spellings.get(value)
    if (found === undefined) spellings.set(value, found = colors.attribute(value) ?? value)
    return found
  }
  /** A paint as written, its attributes in written order, whether it paints a
   * shape, and its stroke's extent for a closed and an open outline. One
   * drawing repeats a handful of paints, so each is resolved once. */
  interface WrittenPaint { readonly written: LeafPaint; readonly attrs: string; readonly hidden: boolean; closed?: number | null; open?: number | null }
  const paints = new Map<string, WrittenPaint>()
  const part = (value: string | undefined): string => value === undefined ? '\u0000' : '\u0001' + value
  // The paint program hands most marks one of a few shared paint objects.
  const sameObject = new Map<LeafPaint, WrittenPaint>()
  const paintOf = (source: LeafPaint): WrittenPaint => {
    let found = sameObject.get(source)
    if (found) return found
    const { fill, stroke, strokeWidth, strokeDasharray } = source
    const key = part(fill) + part(stroke) + part(strokeWidth) + part(strokeDasharray)
    found = paints.get(key)
    if (found) { sameObject.set(source, found); return found }
    const written: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    if (fill !== undefined) written.fill = colour(fill)
    if (stroke !== undefined) written.stroke = colour(stroke)
    if (strokeWidth !== undefined) written.strokeWidth = formatSvgNumericAttribute('stroke-width', strokeWidth)
    if (strokeDasharray !== undefined) written.strokeDasharray = formatSvgNumericAttribute('stroke-dasharray', strokeDasharray)
    paints.set(key, found = { written, attrs: attribute('fill', written.fill) + attribute('stroke', written.stroke) + attribute('stroke-width', written.strokeWidth) + attribute('stroke-dasharray', written.strokeDasharray), hidden: !shapePaints(written) })
    sameObject.set(source, found)
    return found
  }
  /** The stroke's reach beyond an outline (paintedStrokeExtent), once per paint. */
  const extent = (paint: WrittenPaint, open: boolean): number | undefined => {
    let value = open ? paint.open : paint.closed
    if (value === undefined) {
      value = paintedStrokeExtent(paint.written, open) ?? null
      if (open) paint.open = value; else paint.closed = value
    }
    return value ?? undefined
  }
  /** A record's own copy of a written paint. */
  const recordPaint = (paint: WrittenPaint): LeafPaint => ({ ...paint.written })
  // The paint record of a part takes the name it is written with.
  const partId = partNames(native) ?? ((id: string) => id)
  const identity = (id: string, role: SceneRole): string => hasDomSvgIdentityRole(role) ? attribute('data-id', partId(id, role)) + attribute('data-role', role) : ''

  const pads: string[] = []
  const padOf = (indent: number): string => pads[indent] ??= '\n' + ' '.repeat(indent)
  /** Write one mark at its place. Its envelope joins the viewBox extrema;
   * for a certificate, its record joins the paint records. */
  const leaf = (place: Place, svg: string, count: number, text: boolean, hidden: boolean, bounds: Rectangle | undefined, record: (() => Mark) | undefined): Mark | undefined => {
    if (describing) return record!()
    occurrences++
    elements += count
    const has = !hidden && measured(bounds)
    if (asked) {
      const node = record!()
      if (node.gaps) for (const message of node.gaps) gaps.push({ id: node.id, message })
      if (node.unmeasured) unmeasured.push({ id: node.id, ...node.unmeasured })
      recorder!.read(node, place.key, place.ancestors, has)
    }
    if (has) { const { x, y, right, bottom } = bounds!; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, right); y1 = Math.max(y1, bottom) }
    else if (!hidden) enclosed = false
    if (count === 0) return undefined
    const indent = place.indent, pad = place.inline ? '' : padOf(indent)
    const lines = indent && svg.includes('\n') ? svg.replace(/\n/g, pad) : svg
    if (text && compact) { chunks.push({ kind: 'plain', value: plain + pad }, { kind: 'text', value: lines }); plain = '' } else plain += pad + lines
    return undefined
  }
  const records = (): boolean => asked || describing
  const group = (open: string, publicId: string | undefined, diagnosticId: string, role: SceneRole, children: readonly { readonly node: Token; readonly indent: number }[], inline = false): Token => place => {
    const own = { id: publicId ?? diagnosticId, role }
    if (describing) return { group: true, open, own, inline, children: children.map(child => ({ node: child.node(DESCRIBED)!, indent: child.indent })) }
    const pad = place.inline ? '' : padOf(place.indent)
    plain += pad + open
    elements += 2
    deepest = Math.max(deepest, ++depth)
    const ancestors = asked ? [...place.ancestors, own] : NO_ANCESTORS
    for (let at = 0; at < children.length; at++) {
      const child = children[at]!
      child.node({ indent: place.indent + child.indent, inline, key: asked ? `${place.key}.${at}` : '', ancestors })
    }
    depth--
    plain += (inline ? '' : pad) + '</g>'
    return undefined
  }

  /** One written element of a shape: its bytes, its paint, the box its
   * written numbers span, and the record of them, made only when asked. */
  type PieceKind = 'rect' | 'circle' | 'ellipse' | 'line' | 'polygon' | 'path'
  interface Piece { readonly svg: string; readonly kind: PieceKind; readonly local: Rectangle | undefined; readonly paint: WrittenPaint; readonly read: () => PaintGeometryRead }
  const piece = (kind: PieceKind, attrs: string, local: Rectangle | undefined, read: () => PaintGeometryRead, source: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    const paint = paintOf(source)
    return { svg: `<${kind}${attribute('class', className || undefined)}${attrs}${paint.attrs}${id === undefined ? '' : identity(id, role)} />`, kind, local, paint, read }
  }
  const rectPiece = (x: number, y: number, width: number, height: number, rx: number | undefined, ry: number | undefined, paint: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    const sx = formatSvgNumber(x), sy = formatSvgNumber(y), sw = formatSvgNumber(width), sh = formatSvgNumber(height)
    let attrs = ` x="${sx}" y="${sy}" width="${sw}" height="${sh}"`
    const values: { x: number; y: number; width: number; height: number; rx?: number; ry?: number } = { x: Number(sx), y: Number(sy), width: Number(sw), height: Number(sh) }
    if (rx !== undefined) { const s = formatSvgNumber(rx); attrs += ` rx="${s}"`; values.rx = Number(s) }
    if (ry !== undefined) { const s = formatSvgNumber(ry); attrs += ` ry="${s}"`; values.ry = Number(s) }
    return piece('rect', attrs, rectangleFromEdges(values.x, values.y, values.x + values.width, values.y + values.height), () => scalarRead('rect', values), paint, id, role, className)
  }
  const polygonPiece = (vertices: readonly Point[], paint: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    if (vertices.length < 3) refuse()
    const values: Point[] = []
    let list = '', left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const vertex of vertices) {
      const sx = formatSvgNumber(vertex.x), sy = formatSvgNumber(vertex.y), x = Number(sx), y = Number(sy)
      list += (values.length ? ' ' : '') + sx + ',' + sy
      values.push({ x, y })
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y)
    }
    if (!describing) points += values.length
    return piece('polygon', attribute('points', formatSvgNumericAttribute('points', list)), rectangleFromEdges(left, top, right, bottom), () => pointsRead('polygon', values), paint, id, role, className)
  }
  /** One primitive of a shape. `box` draws a rectangle as that slab frame. */
  const geometryPiece = (geometry: Geometry, paint: LeafPaint, id: string | undefined, role: SceneRole, className: string | undefined, box?: number): Piece => {
    switch (geometry.kind) {
      case 'rect': return box === undefined ? rectPiece(geometry.x, geometry.y, geometry.width, geometry.height, geometry.rx, geometry.ry, paint, id, role, className)
        : rectPiece(boxes.x[box]!, boxes.y[box]!, boxes.width[box]!, boxes.height[box]!, geometry.rx, geometry.ry, paint, id, role, className)
      case 'circle': {
        const cx = formatSvgNumber(geometry.cx), cy = formatSvgNumber(geometry.cy), r = formatSvgNumber(geometry.r), v = { cx: Number(cx), cy: Number(cy), r: Number(r) }
        return piece('circle', ` cx="${cx}" cy="${cy}" r="${r}"`, rectangleFromEdges(v.cx - v.r, v.cy - v.r, v.cx + v.r, v.cy + v.r), () => scalarRead('circle', v), paint, id, role, className)
      }
      case 'ellipse': {
        const cx = formatSvgNumber(geometry.cx), cy = formatSvgNumber(geometry.cy), rx = formatSvgNumber(geometry.rx), ry = formatSvgNumber(geometry.ry), v = { cx: Number(cx), cy: Number(cy), rx: Number(rx), ry: Number(ry) }
        return piece('ellipse', ` cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"`, rectangleFromEdges(v.cx - v.rx, v.cy - v.ry, v.cx + v.rx, v.cy + v.ry), () => scalarRead('ellipse', v), paint, id, role, className)
      }
      case 'line': {
        const x1 = formatSvgNumber(geometry.x1), y1 = formatSvgNumber(geometry.y1), x2 = formatSvgNumber(geometry.x2), y2 = formatSvgNumber(geometry.y2), v = { x1: Number(x1), y1: Number(y1), x2: Number(x2), y2: Number(y2) }
        return piece('line', ` x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`, rectangleFromEdges(Math.min(v.x1, v.x2), Math.min(v.y1, v.y2), Math.max(v.x1, v.x2), Math.max(v.y1, v.y2)), () => scalarRead('line', v), paint, id, role, className)
      }
      case 'polygon': return polygonPiece(geometry.points, paint, id, role, className)
      default: return refuse()
    }
  }
  /** A piece's painted envelope: the box its numbers span grown by its
   * stroke's reach (shapePaintReadBounds without a transform). A line's
   * butt-capped band and a transformed piece are read through the record. */
  const pieceEnvelope = (only: Piece, transform: SceneTransform | undefined): Rectangle | undefined => {
    if (transform || only.kind === 'line') return only.read().paintedBounds(only.paint.written, transform)
    const local = only.local, reach = local && extent(only.paint, only.kind === 'polygon' || only.kind === 'path')
    return reach === undefined ? undefined : grown(local!.x, local!.y, local!.right, local!.bottom, reach)
  }
  /** A shape of one piece. */
  const shapeMark = (id: string, role: SceneRole, owner: SceneOwner | undefined, make: () => Piece, transform?: SceneTransform): Token => place => {
    const only = make(), hidden = only.paint.hidden, bounds = hidden ? undefined : pieceEnvelope(only, transform)
    return leaf(place, only.svg, 1, false, hidden, bounds, records() ? () => ({ group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg: only.svg, elements: 1, text: false, hidden, ...(bounds ? { bounds } : {}),
      reads: { kind: 'shape', geometry: only.read(), paint: recordPaint(only.paint), ...(hidden ? {} : { pieceEnvelopes: [bounds] }) },
      ...(transform ? { matrix: transformMatrix(transform) } : {}) }) : undefined)
  }
  /** A rectangle written from its numbers: its envelope is its frame grown by
   * its stroke's reach (shapePaintReadBounds for an untransformed rectangle),
   * and its record is built only when asked. */
  const rectangle = (x: number, y: number, width: number, height: number, rx: number | undefined, ry: number | undefined, source: LeafPaint, id: string, role: SceneRole, owner: SceneOwner | undefined, className: string | undefined): Token => place => {
    const sx = formatSvgNumber(x), sy = formatSvgNumber(y), sw = formatSvgNumber(width), sh = formatSvgNumber(height)
    const srx = rx === undefined ? undefined : formatSvgNumber(rx), sry = ry === undefined ? undefined : formatSvgNumber(ry)
    const paint = paintOf(source), hidden = paint.hidden
    const svg = `<rect${attribute('class', className || undefined)} x="${sx}" y="${sy}" width="${sw}" height="${sh}"${srx === undefined ? '' : ` rx="${srx}"`}${sry === undefined ? '' : ` ry="${sry}"`}${paint.attrs}${identity(id, role)} />`
    const wx = Number(sx), wy = Number(sy), ww = Number(sw), wh = Number(sh)
    let bounds: Rectangle | undefined
    if (!hidden) {
      const reach = extent(paint, false)
      if (reach !== undefined) bounds = grown(wx, wy, wx + ww, wy + wh, reach)
    }
    return leaf(place, svg, 1, false, hidden, bounds, records() ? () => {
      const values: { x: number; y: number; width: number; height: number; rx?: number; ry?: number } = { x: wx, y: wy, width: ww, height: wh }
      if (srx !== undefined) values.rx = Number(srx)
      if (sry !== undefined) values.ry = Number(sry)
      return { group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg, elements: 1, text: false, hidden, ...(bounds ? { bounds } : {}),
        reads: { kind: 'shape', geometry: scalarRead('rect', values), paint: recordPaint(paint), ...(hidden ? {} : { pieceEnvelopes: [bounds] }) } }
    } : undefined)
  }
  /** A polygon written from its vertices: its envelope is their hull grown by
   * its stroke's reach for an open outline. */
  const polygon = (vertices: readonly Point[], source: LeafPaint, id: string, role: SceneRole, owner: SceneOwner | undefined, className: string | undefined): Token => {
    if (vertices.length < 3) refuse()
    return place => {
      const paint = paintOf(source), hidden = paint.hidden, values: Point[] = []
      let list = '', left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
      for (const vertex of vertices) {
        const sx = formatSvgNumber(vertex.x), sy = formatSvgNumber(vertex.y), x = Number(sx), y = Number(sy)
        list += (values.length ? ' ' : '') + sx + ',' + sy
        values.push({ x, y })
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y)
      }
      if (!describing) points += values.length
      const svg = `<polygon${attribute('class', className || undefined)}${attribute('points', formatSvgNumericAttribute('points', list))}${paint.attrs}${identity(id, role)} />`
      let bounds: Rectangle | undefined
      if (!hidden) {
        const reach = extent(paint, true)
        if (reach !== undefined) bounds = grown(left, top, right, bottom, reach)
      }
      return leaf(place, svg, 1, false, hidden, bounds, records() ? () => ({ group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg, elements: 1, text: false, hidden, ...(bounds ? { bounds } : {}),
        reads: { kind: 'shape', geometry: pointsRead('polygon', values), paint: recordPaint(paint), ...(hidden ? {} : { pieceEnvelopes: [bounds] }) } }) : undefined)
    }
  }
  /** A source compound as one mark. `fields` are each piece's declared
   * geometry fields, which its signature spells in that order. Its envelope
   * is the union of its pieces' boxes grown by the widest reach of its own
   * and its pieces' paints (paintedPathEnvelope). */
  const compoundMark = (id: string, role: SceneRole, owner: SceneOwner | undefined, make: () => readonly Piece[], fields: readonly (readonly string[])[], summary: MarkPaint): Token => place => {
    const pieces = make(), hidden = !shapePaints(summary) && pieces.every(each => each.paint.hidden), svg = pieces.map(each => each.svg).join('\n')
    let bounds: Rectangle | undefined
    if (!hidden) {
      if (summary.vectorEffect !== undefined) bounds = compoundRead(pieces.map(each => each.read()), fields, pieces.map(each => recordPaint(each.paint))).paintedBounds(summary, undefined)
      else bounds = compoundEnvelope(pieces, summary)
    }
    return leaf(place, svg, pieces.length, false, hidden, bounds, records() ? () => {
      const paints = pieces.map(each => recordPaint(each.paint)), children = pieces.map(each => each.read())
      return { group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg, elements: pieces.length, text: false, hidden, ...(bounds ? { bounds } : {}),
        reads: { kind: 'shape', geometry: compoundRead(children, fields, paints), paint: summary, childPaints: paints, ...(hidden ? {} : { pieceEnvelopes: children.map((child, at) => child.paintedBounds(paints[at]!, WORLD)) }) } }
    } : undefined)
  }
  const compoundEnvelope = (pieces: readonly Piece[], summary: MarkPaint): Rectangle | undefined => {
    let left = 0, top = 0, right = 0, bottom = 0
    for (let at = 0; at < pieces.length; at++) {
      const local = pieces[at]!.local
      if (!local) return undefined
      if (at === 0) { left = local.x; top = local.y; right = local.right; bottom = local.bottom }
      else { left = Math.min(left, local.x); top = Math.min(top, local.y); right = Math.max(right, local.right); bottom = Math.max(bottom, local.bottom) }
    }
    if (!pieces.length) return undefined
    let base = (() => { const reach = paintedStrokeExtent(summary, true); return reach === undefined ? undefined : grown(left, top, right, bottom, reach) })()
    if (!base) return undefined
    for (const each of pieces) {
      const reach = extent(each.paint, true), box = reach === undefined ? undefined : grown(left, top, right, bottom, reach)
      if (!box) return undefined
      base = rectangleFromEdges(Math.min(base.x, box.x), Math.min(base.y, box.y), Math.max(base.right, box.right), Math.max(base.bottom, box.bottom))
    }
    return base
  }
  type ShapeFields = Readonly<{ id: string; role: SceneRole; owner?: SceneOwner; geometry: Geometry; paint: MarkPaint; childPaints?: readonly MarkPaint[]; attributes?: Readonly<{ className?: string }>; transform?: unknown }>
  /** A shape as one mark. A source compound stays one mark, even with one
   * child: its summary paint is the source's, and each piece keeps its own. */
  const shape = (fields: ShapeFields, box?: number): Token => {
    if (fields.transform) refuse()
    const { id, role, owner, geometry } = fields, className = fields.attributes?.className
    if (geometry.kind === 'rect') return box === undefined ? rectangle(geometry.x, geometry.y, geometry.width, geometry.height, geometry.rx, geometry.ry, fields.paint, id, role, owner, className)
      : rectangle(boxes.x[box]!, boxes.y[box]!, boxes.width[box]!, boxes.height[box]!, geometry.rx, geometry.ry, fields.paint, id, role, owner, className)
    if (geometry.kind === 'polygon') return polygon(geometry.points, fields.paint, id, role, owner, className)
    if (geometry.kind !== 'compound') return shapeMark(id, role, owner, () => geometryPiece(geometry, fields.paint, id, role, className, box))
    return compoundMark(id, role, owner, () => geometry.children.map((child, at) => geometryPiece(child, fields.childPaints?.[at] ?? fields.paint, at ? undefined : id, role, at ? undefined : className, at ? undefined : box)),
      geometry.children.map(child => Object.keys(child)), fields.paint)
  }
  type TextFields = Parameters<DrawingFactory<Token>['text']>[0]
  const text = (fields: TextFields): Token => {
    const block = fields.block, owner = fields.owner
    if (!block) return refuse()
    return place => {
      // Only a side header's title is turned, about its own anchor as written.
      const turn = fields.transform && { kind: 'rotate' as const, angle: fields.transform.kind === 'rotate' ? fields.transform.angle : refuse(), cx: n(fields.x), cy: n(fields.y) }
      const matrix = turn && directPaintOccurrenceMatrix(undefined, () => turn)
      const paint = paintOf(fields.paint), className = fields.attributes?.className, icon = fields.attributes?.data?.icon
      const family = block.fontFamily ? formatSvgNumericAttribute('font-family', block.fontFamily) : undefined
      const fontSize = formatSvgNumber(block.fontSize), fontWeight = formatSvgNumber(block.fontWeight), spacing = block.letterSpacing !== 0 ? formatSvgNumber(block.letterSpacing) : undefined
      const attrs = attribute('class', className || undefined) + attribute('data-icon', icon) + attribute('text-anchor', fields.anchor) + attribute('font-family', family) + attribute('font-size', fontSize) + attribute('font-weight', fontWeight) + attribute('letter-spacing', spacing)
          + paint.attrs + attribute('transform', turn && formatSvgNumericAttribute('transform', serializeTransform(turn))) + identity(fields.id, fields.role)
      if (!describing) textCharacters += block.text.length
      const emissions: PreparedTextEmission[] = []
      const svg = renderMultilineText(block, fields.x, fields.y, block.fontSize, attrs.slice(1), fields.baselineShift ?? 0.35,
        block.prepared.display === 'literal', emission => { emissions.push(emission) })
      const root = emissions.find(emission => emission.kind === 'root')!, descendants = emissions.some(emission => emission.kind !== 'root')
      const hidden = !textPaints(emissions.some(emission => (!descendants || emission.kind !== 'root') && emission.text.trim() !== ''), paint.written)
      let bounds: Rectangle | undefined, ownBounds: Rectangle | undefined, gap: string | undefined, lost: Mark['unmeasured']
      if (!hidden) {
        const reach = extent(paint, false)
        const local = writtenPreparedTextBounds({ block: root.block, x: Number(root.x), y: Number(root.y!), fontSize: Number(fontSize), fontWeight: Number(fontWeight), fontFamily: family ?? recipe.font, letterSpacing: Number(spacing ?? 0), emissions })
        if (!local) gap = 'Actual written text line/fragment placement is unfinished'
        else {
          lost = local.unmeasured
          if (reach !== undefined) {
            bounds = paintedBox(local.occupied, reach, false, matrix && { kind: 'matrix', a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], e: matrix[4], f: matrix[5] })
            if (matrix) ownBounds = paintedBox(local.occupied, reach, false, undefined)
          }
        }
      }
      return leaf(place, svg, 1, true, hidden, bounds, records() ? () => ({ group: false, kind: 'text', id: partId(fields.id, fields.role), role: fields.role, ...(owner ? { owner } : {}), svg, elements: 1, text: true, hidden, ...(bounds ? { bounds } : {}),
        reads: { kind: 'text', paint: recordPaint(paint) }, costs: { text: block.text }, ...(gap ? { gaps: [gap] } : {}), ...(lost ? { unmeasured: lost } : {}),
        ...(matrix ? { matrix, ...(ownBounds ? { ownBounds } : {}) } : {}) }) : undefined)
    }
  }
  const document = (id: string, role: SceneRole): Mark => ({ group: false, kind: 'document', id, role, svg: '', elements: 0, text: false, hidden: true, reads: DOCUMENT })
  const documentPart = (id: string, role: SceneRole): Token => place => leaf(place, '', 0, false, true, undefined, records() ? () => document(id, role) : undefined)

  /** A path of one closed literal programme: its tokens are both the written
   * `d` and what the checker replays. One pass collects them and reads the
   * box their numbers span, as the checker's reader replays them
   * (ownedLiteralPathRead). A lane path spells its `d` from the layout's own
   * numbers, `raw`, and its tokens from the formatted ones. */
  const pathPiece = (literal: (write: NodePathLiteralWrite) => void, paint: LeafPaint, id: string | undefined, role: SceneRole, raw = false): Piece => {
    const tokens: string[] = [], kinds: PieceKind2[] = [], reader = createPathBoundsRead()
    let text = '', characters = 0, complete = true, command = '', args: number[] = []
    literal((source, kind) => {
      const part = raw && kind === 'number' ? formatSvgNumber(Number(source)) : source
      text += source; tokens.push(part); kinds.push(kind); characters += part.length
      if (!complete || kind === 'separator') return
      if (kind === 'command') {
        if (args.length) { complete = false; return }
        command = part
        if (part === 'Z' && !reader.command(part, args)) complete = false
        return
      }
      const value = Number(part)
      if (!Number.isFinite(value)) { complete = false; return }
      args.push(value)
      if (args.length === typedPathArgumentCount(command)) {
        if (!reader.command(command, args)) complete = false
        args = []
      }
    })
    const d = formatSvgNumericAttribute('d', text)
    if (characters !== d.length) throw new TypeError('Written path disagrees with its actual literal program')
    return piece('path', attribute('d', d), complete && args.length === 0 ? reader.bounds : undefined, () => pathRead(d, tokens, kinds), paint, id, role)
  }
  const writtenVertex = (point: Point): Point => ({ x: n(point.x), y: n(point.y) })
  const semanticPiece = (program: SemanticNodePathProgram<Point>, paint: LeafPaint, id: string | undefined): Piece =>
    pathPiece(write => visitSemanticPathRefs(program, writtenVertex, formatSvgNumber, write), paint, id, 'node')
  const semanticPath = (fields: GraphSemanticPathNodeRecipe): Token => {
    const { id, geometry, paint, childPaints } = fields
    if (geometry.kind !== 'document-stack-paths') return shapeMark(id, 'node', undefined, () => semanticPiece(geometry, paint, id))
    if (childPaints?.length !== 3) return refuse()
    return compoundMark(id, 'node', undefined, () => geometry.sheets.map((sheet, at) => semanticPiece(sheet, childPaints[at]!, at ? undefined : id)), geometry.sheets.map(() => PATH_FIELDS), paint)
  }

  /** The image placeholder: its frame, sun and landscape, on one line. */
  const placeholder: GraphImageNodeFactory<Token, number>['placeholder'] = (_marks, _at, image, source) => {
    const { imageFrame, landscape } = image, frameGeometry: Record<string, unknown> = {}
    source.frameGeometry((key, value) => { frameGeometry[String(key)] = value })
    const at = landscape.map(writtenVertex) as unknown as readonly [Point, Point, Point, Point, Point]
    const path = source.children[2]({ kind: 'path', d: '' })
    const children = [shape(source.children[0](frameGeometry as unknown as Extract<Geometry, { kind: 'rect' }>) as ShapeFields), shape(source.children[1]({ kind: 'circle', ...image.sun }) as ShapeFields),
      shapeMark(path.id, path.role, path.owner, () => pathPiece(write => imageLandscapePathLiteral(write, formatSvgNumber, at[0].x, at[0].y, at[1].x, at[1].y, at[2].x, at[2].y, at[3].x, at[3].y, at[4].x, at[4].y), path.paint, path.id, path.role))]
    return group(imageGroupTag(image.source, imageFrame),
      undefined, image.id, 'icon', children.map(node => ({ node, indent: 0 })), true)
  }
  /** A known icon's glyphs, drawn on one line in the group that places and
   * scales them; their paint is measured through the numbers it is written with. */
  const artwork: GraphKnownIconNodeFactory<Token, number>['artwork'] = (_marks, _at, icon, source) => {
    if (icon.scale < 0 || icon.size < 0) refuse()
    const x = n(icon.x), y = n(icon.y), scale = n(icon.size / 24), pose: SceneTransform = { kind: 'matrix', a: scale, b: 0, c: 0, d: scale, e: x, f: y }
    return source<Token, undefined>({
      shape(fields) {
        if (fields.geometry.kind !== 'path') return refuse()
        const program = fields.geometry.d
        return shapeMark(fields.id, 'icon', fields.owner, () => { const d = formatSvgNumericAttribute('d', iconPathLiteral(program)); return piece('path', attribute('d', d), undefined, () => iconPathRead(d, program), fields.paint, fields.id, 'icon') }, pose)
      },
      group: fields => group(iconGroupTag(icon.icon, x, y, scale), undefined, icon.id, 'icon', fields.children, true),
    }, undefined, undefined)
  }

  /** A pool lane's body, band or outline. Its template computes on the layout's
   * own numbers and its `d` is formatted afterwards, unlike every other path. */
  const lanePath = (id: string, role: SceneRole, program: GroupLanePathProgram<GroupLaneFrame, Rectangle>, paint: LeafPaint): Token =>
    shapeMark(id, role, undefined, () => pathPiece(write => visitGroupLanePathLiteral(program, write), paint, id, role, true))
  const band = (band: GraphHeaderBandRecipe): Token => {
    if (band.side !== undefined) return lanePath(band.id, 'group-header', { kind: 'side-band', frame: rectangleFromSize(band.x, band.y, band.width, band.height), radius: band.radius, side: band.side }, band.paint)
    return shapeMark(band.id, 'group-header', undefined, () => {
      const p = topRoundedRectOperands(band.x, band.y, band.width, band.height, band.radius), x = n(p.x), y = n(p.y), right = n(p.right), bottom = n(p.bottom)
      return pathPiece(write => p.r === 0 ? squareHeaderPathLiteral(write, formatSvgNumber, x, y, right, bottom)
        : roundedHeaderPathLiteral(write, formatSvgNumber, x, y, right, bottom, n(p.r), n(p.topStart), n(p.topEnd), n(p.shoulderY)), band.paint, band.id, 'group-header')
    })
  }

  /** The definition written for a connector's marker. */
  const defined = (marker: MarkerDescriptor | undefined): MarkerDescriptor | undefined => {
    if (!marker) return undefined
    const found = definitions?.markers.get(marker.id)
    if (found?.source !== marker) throw new TypeError('Connector marker does not belong to its definitions')
    return found.written
  }
  type Connector = Readonly<Pick<Mark, 'id' | 'costs' | 'identity' | 'svg' | 'hidden' | 'gaps' | 'markerStart' | 'markerEnd'>> & Readonly<{
    lineStyle: ConnectorPaintRead['lineStyle']; endpoints: ConnectorPaintRead['endpoints']; stroke: ConnectorStroke; markers: ConnectorPaintRead['markers']
    route: Extract<PaintGeometryRead, { kind: 'path' | 'polyline' }>; at: readonly Point[]; contours: readonly ConnectorContourSemantics[]; oriented: boolean; singleCubic?: () => Rectangle | undefined }>
  /** A written connector as one mark: its marker regions and envelope, from
   * the points, stroke and markers it was written with. */
  const connectorMark = (place: Place, mark: Connector): Mark | undefined => {
    const { lineStyle, endpoints, stroke, markers, route, at, contours, oriented, singleCubic } = mark
    const joins = route.kind === 'path' || at.length !== 2, anchors = { starts: [at[0]!], ends: [at.at(-1)!] }
    const written = { lineStyle, endpoints, stroke, markers, labels: [], route: { closed: false, contours } }
    const bounds = mark.hidden ? undefined : connectorPaintReadBounds(written, { bounds: () => route.bounds(), hasJoins: () => joins, anchors: () => anchors, midpoints: () => [], singleCubic: singleCubic ?? (() => undefined) }, undefined)
    return leaf(place, mark.svg, 1, false, mark.hidden, bounds, records() ? () => {
      const regions = mark.hidden || !oriented || !asked ? [] : connectorMarkerReadRegions(written, { endpoints: anchors, midpoints: [], geometrySignature: (): never => { throw new TypeError('Known marker orientation must not read a geometry signature') } }, WORLD)
      return { id: mark.id, identity: mark.identity, svg: mark.svg, hidden: mark.hidden, gaps: mark.gaps, costs: mark.costs, markerStart: mark.markerStart, markerEnd: mark.markerEnd,
        group: false, kind: 'connector', role: 'edge', elements: 1, text: false, ...(bounds ? { bounds } : {}),
        reads: connectorRead(lineStyle, endpoints, stroke, markers, { geometry: route, closed: false }, joins, regions) }
    } : undefined)
  }
  const connector = (r: GraphConnectorRecipe, label: string | undefined, anchored: boolean): Token => {
    const { geometry, stroke: authored, markers: resources } = r, invisible = r.style === 'invisible'
    if (invisible ? authored !== undefined || resources !== undefined : !authored) refuse()
    const start = defined(resources?.start), end = defined(resources?.end)
    const commands = geometry.kind === 'path' ? geometry.commands : undefined
    if (commands && commands.syntax !== 'rounded' && commands.syntax !== 'cubic') refuse()
    if (!commands && geometry.kind !== 'polyline') return refuse()
    return place => {
      // What the source declares: how many points the Scene would hold for this
      // route, and whether each end has a tangent to turn a marker along.
      let samples = 0
      let declared: readonly Pick<ConnectorContourSemantics, 'startTangent' | 'endTangent'>[]
      const sampled = (): Point[] => { const out: Point[] = []; visitProjectedConnectorPoints(commands!.start, commands!.segments, point => { out.push(writtenPoint(point)); return true }, 0.5); return out }
      // The written points: every operand formatted once. An invisible route is
      // not written, so its record keeps the layout's own numbers.
      const at: Point[] = []
      let read: Extract<PaintGeometryRead, { kind: 'path' | 'polyline' }>, value: string, contours: readonly ConnectorContourSemantics[], only: ConnectorPathProjectionSegment | undefined
      if (commands) {
        if (!describing) longestPath = Math.max(longestPath, (commands.segments.length + 1) * COMMAND_CHARACTERS)
        visitProjectedConnectorPoints(commands.start, commands.segments, () => { samples++; return true }, 0.5)
        const supplied = connectorPathContours(commands.start, commands.segments)
        const derived = supplied.every(contour => contour.startTangent && contour.endTangent) ? undefined : chord(sampled())
        declared = supplied.map((contour, index) => ({ startTangent: contour.startTangent ?? (index === 0 ? derived?.startTangent : undefined), endTangent: contour.endTangent ?? (index === 0 ? derived?.endTangent : undefined) }))
        const written = writeConnectorPath(commands)
        value = written.path.signature
        read = connectorPathRead(written.path)
        at.push(written.start, written.last)
        contours = connectorPathContours(written.start, written.segments)
        if (written.zeroLength && commands.segments.length) contours = zeroLengthDirection(contours, at)
        if (written.segments.length === 1) only = written.segments[0]
      } else {
        const polyline = geometry as Extract<GraphConnectorRecipe['geometry'], { kind: 'polyline' }>
        value = ''
        for (const point of polyline.points) {
          const x = formatSvgNumber(point.x), y = formatSvgNumber(point.y)
          value += (at.length ? ' ' : '') + x + ',' + y
          at.push(invisible ? { x: point.x, y: point.y } : { x: Number(x), y: Number(y) })
        }
        samples = at.length
        value = formatSvgNumericAttribute('points', value)
        read = pointsRead('polyline', at)
        const contour = chord(invisible ? polyline.points.map(writtenPoint) : at)
        contours = contour ? [contour] : []
        declared = contours
      }
      if (!describing) {
        points += CONNECTOR_POINTS + declared.length * CONTOUR_POINTS + (label ? 1 : 0) + markerPoints(resources?.start) + markerPoints(resources?.end) + samples
        // Sanitizing a label replaces characters one for one or two for one.
        if (label) textCharacters += label.length
      }
      if (!commands && at.length > 1) contours = zeroLengthDirection(contours, at)
      const gaps: string[] = []
      const markers = { start, end, mid: [] }
      const sourceUnknown = !!resources?.start && !declared[0]?.startTangent || !!resources?.end && !declared.at(-1)?.endTangent
      const unknownOrientation = sourceUnknown || !!start && !contours[0]?.startTangent || !!end && !contours.at(-1)?.endTangent
      if (unknownOrientation) gaps.push(sourceUnknown ? 'Original unknown-orientation marker signature has no scalar binding yet' : 'Actual emitted marker orientation has no scalar binding')
      const endpoints = { from: r.from, to: r.to, start: {}, end: {} }
      let svg = '', stroke: ConnectorStroke
      if (invisible) stroke = { color: 'var(--_line)', width: '1', lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false }
      else {
        const paint = colour(authored!.color), width = formatSvgNumericAttribute('stroke-width', authored!.width), dash = authored!.dash === undefined ? undefined : formatSvgNumericAttribute('stroke-dasharray', authored!.dash)
        stroke = { color: paint, width, ...(dash === undefined ? {} : { dash: { array: dash } }), lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false }
        const accessibility = relationAccessibility({ id: r.publicId, role: 'edge', from: r.from, to: r.to }, r.accessibleLabel, r.direction)!
        svg = `<${commands ? 'path' : 'polyline'}${attribute('class', ['edge', ...r.classNames].join(' ')) + attribute('data-style', r.style) + attribute('data-arrow-start', r.hasArrowStart) + attribute('data-arrow-end', r.hasArrowEnd)
          + attribute('data-marker-start', r.hasArrowStart ? r.startMarker : undefined) + attribute('data-marker-end', r.hasArrowEnd ? r.endMarker : undefined)
          + attribute('data-label', r.label || undefined) + attribute('data-curve', r.curve || undefined) + (r.animation ? attribute('data-animate', true) + attribute('data-animation', r.animation) : '')
          + attribute(commands ? 'd' : 'points', value) + attribute('fill', colour('none')) + attribute('stroke', paint) + attribute('stroke-width', width) + attribute('stroke-dasharray', dash)
          + attribute('marker-start', start && `url(#${start.id})`) + attribute('marker-end', end && `url(#${end.id})`)
          + attribute('data-relationship', 'flowchart-edge') + attribute('data-direction', r.direction) + attribute('data-id', r.publicId) + attribute('data-role', 'edge') + attribute('data-from', r.from) + attribute('data-to', r.to)
          + attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label)} />`
      }
      return connectorMark(place, { id: r.id, identity: { id: r.publicId, role: 'edge' }, svg, hidden: invisible, ...(gaps.length ? { gaps } : {}), costs: { ...(label ? { text: label } : {}), samples, contours: declared, anchored },
        ...(resources?.start ? { markerStart: resources.start } : {}), ...(resources?.end ? { markerEnd: resources.end } : {}),
        lineStyle: lineStyle(r.style), endpoints, stroke, markers, route: read, at, contours, oriented: !unknownOrientation,
        singleCubic() {
          return only?.kind === 'cubic' ? ribbonCubicPointBounds(at[0]!, only.control1, only.control2, only.end, Number.parseFloat(String(stroke.width)) / 2) : undefined
        } })
    }
  }

  /** An attached State note's dashed leader, from its target to the note. */
  const leader = (r: GraphStateNoteLeaderRecipe): Token => {
    if (r.points.length < 2) throw new TypeError('Invalid actual note-owned leader')
    return place => {
      const at = r.points.map(writtenVertex), contour = chord(r.points.map(writtenPoint)), written = chord(at)
      if (!describing) points += CONNECTOR_POINTS + (contour ? CONTOUR_POINTS : 0) + at.length
      const paint = colour(r.paint.stroke), width = formatSvgNumericAttribute('stroke-width', r.paint.strokeWidth), dash = r.paint.strokeDasharray
      const accessibility = relationAccessibility({ id: r.id, role: 'edge', from: r.from, to: r.to })!
      const id = partId(r.id, 'edge')
      return connectorMark(place, { id, hidden: false, lineStyle: 'dashed', costs: { samples: at.length, contours: contour ? [contour] : [] },
        svg: `<polyline${attribute('class', 'state-note-connector') + attribute('points', formatSvgNumericAttribute('points', at.map(point => `${formatSvgNumber(point.x)},${formatSvgNumber(point.y)}`).join(' '))) + attribute('fill', colour('none')) + attribute('stroke', paint) + attribute('stroke-width', width) + attribute('stroke-dasharray', dash)
          + attribute('data-relationship', 'edge') + attribute('data-direction', r.from === r.to ? 'self' : 'undirected') + attribute('data-id', id) + attribute('data-role', 'edge') + attribute('data-from', r.from) + attribute('data-to', r.to)
          + attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label)} />`,
        endpoints: { from: r.from, to: r.to, start: { owner: { id: r.from, role: r.targetRole } }, end: { owner: { id: r.to, role: 'note' } } },
        stroke: { color: paint, width, dash: { array: dash }, lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false },
        markers: { mid: [] }, route: pointsRead('polyline', at), at, contours: zeroLengthDirection(written ? [written] : [], at), oriented: true })
    }
  }

  // Keep only the two regions the certificate reads. The label painter
  // already selected the centre (including image and semantic offsets).
  type Region = Parameters<Parameters<PaintLabelVisitor>[0]>[1]
  const labels: Array<readonly [string, Region, Region]> = []
  const marks: BasaltMarks<Token> = {
    projectedLabel(id, block, centre, frame) {
      if (!asked) return
      if (!block) { labels.push([id, undefined, undefined]); return }
      labels.push([id, {
        x: toFinite(centre.x - block.width / 2), y: toFinite(centre.y - block.height / 2),
        w: toFinite(block.width), h: toFinite(block.height),
      }, { x: toFinite(frame.x), y: toFinite(frame.y), w: toFinite(frame.width), h: toFinite(frame.height) }])
    },
    graphDocumentOpen: () => documentPart('prelude', 'prelude'),
    graphMarkerDefinitions({ id, markerResources, colors: palette }) {
      if (definitions || id !== 'defs') refuse()
      for (const marker of markerResources) points += markerPoints(marker)
      const written = definitions = writeMarkerDefinitions(markerResources, palette, prefix, colors)
      return place => leaf(place, written.svg, 1, false, true, undefined, records() ? () => ({ ...document('defs', 'defs'), svg: written.svg, elements: 1, definitions: written }) : undefined)
    },
    documentClose: () => documentPart('svg-close', 'chrome'),
    shape: fields => shape(fields as ShapeFields),
    text: fields => text(fields),
    graphNodeGroup: r => group(nodeGroupTag(r, r.role), r.publicId, r.id, 'node', r.children),
    graphSubgraphGroup: r => group(subgraphGroupTag(r, 'group'), r.publicId, r.id, 'group', r.children),
    graphEdgeLabelGroup: r => group(edgeLabelGroupTag(r), undefined, r.id, 'edge-label', r.children),
    graphStateNoteGroup: r => group(`<g${attribute('class', 'state-note') + attribute('data-id', r.publicId) + attribute('data-target', r.target) + attribute('data-side', r.side) + attribute('data-role', 'note')}>`, r.publicId, r.id, 'note', r.children),
    graphHeaderBand: band,
    graphConnector: refuse, connector: refuse, group: refuse, pathArtwork: refuse, documentOpen: refuse, documentContent: refuse, documentText: refuse, definitions: refuse,
  }
  const reads = routeDrawingReads(native), frame = reads.frame
  const rectangles: GraphRectangleNodeFactory<Token, number> = { frame, rectangle: (_marks, at, fields) => rectangle(boxes.x[at]!, boxes.y[at]!, boxes.width[at]!, boxes.height[at]!, fields.rx, fields.ry, fields.paint, fields.id, fields.role, undefined, undefined) }
  const diamonds: GraphDiamondNodeFactory<Token, number> = { frame, diamond: (_marks, _at, fields) => { if (fields.vertices.length !== 4) refuse(); return polygon(fields.vertices, fields.paint, fields.id, 'node', undefined, undefined) } }
  const numerics: GraphNumericNodeFactory<Token, number> = { frame, outline: (_marks, at, fields, sourceBody) => shape(fields, sourceBody === 'full-frame' ? at : undefined) }
  const paths: GraphSemanticPathNodeFactory<Token, number> = { frame, path: (_marks, _at, fields) => semanticPath(fields) }
  const media = { frame, body: numerics.outline, path: paths.path }
  const images: GraphImageNodeFactory<Token, number> = { ...media, placeholder }, icons: GraphIconFallbackNodeFactory<Token, number> = { ...media, fallback: (_marks, _at, fields) => text(fields) }, knownIcons: GraphKnownIconNodeFactory<Token, number> = { ...media, artwork }
  const groups: GraphGroupDrawingFactory<Token, number> = { ...reads.groups,
    shape: (_marks, reference, fields, sourceBody, path) => path ? lanePath(fields.id, fields.role, mapGroupLanePathProgram(path, each => rectangleFromSize(each.x, each.y, each.width, each.height), each => each), fields.paint) : shape(fields as ShapeFields, sourceBody === 'full-frame' ? reads.group(reference).box : undefined),
    text: (_marks, _reference, fields) => text(fields),
    band: (_marks, _reference, recipe) => band(recipe),
  }
  const notes: RouteDrawingFactories<Token>['notes'] = { ...reads.notes, shape: (_marks, _reference, fields) => shape(fields as ShapeFields), text: (_marks, _reference, fields) => text(fields), leader: (_marks, _reference, recipe) => leader(recipe) }
  const edges: ConnectorSource<Token> = { ...reads.edges,
    connector: (reference, recipe) => connector(recipe, native.source.edges[reference]!.presentation.label, native.source.edges[reference]!.label !== undefined),
    text: (_marks, _reference, fields) => text(fields),
  }
  const parts = lowerRouteRectangleDrawing<Token>(marks, { rectangles, diamonds, numerics, paths, images, icons, knownIcons, groups, notes, edges, title: text }, native)
  if (!definitions) return refuse()
  const defs = definitions

  // The one pass: every part writes itself, top-down, in draw order.
  const backdrop = request.appearance.styled && request.appearance.style !== undefined && !recipe.transparent
  if (backdrop) plain += `\n<rect${attribute('width', recipe.width) + attribute('height', recipe.height) + attribute('fill', colour('var(--bg)')) + attribute('data-backdrop', 'page')} />`
  for (let at = 0; at < parts.length; at++) parts[at]!({ indent: 0, inline: false, key: asked ? `scene.${at}` : '', ancestors: NO_ANCESTORS })
  chunks.push({ kind: 'plain', value: plain + '\n</svg>' })
  const paint = asked ? writtenPaint() : undefined

  // The viewBox: the canvas joined with every painted envelope, unless some
  // paint is unmeasured.
  const decision = enclosed ? paintViewportFromExtrema(header.width, header.height, x0, y0, x1, y1) : undefined
  const policy: WrittenGraphDocument['viewport'] | undefined = decision && { expanded: decision.repaired, viewport: decision.viewport }
  const viewBox = policy ? [policy.viewport.x, policy.viewport.y, policy.viewport.width, policy.viewport.height].map(formatSvgNumber).join(' ') : shell.attributes.viewBox
  const budget = createFinalSvgByteBudget('style-scoped SVG output')
  const written = writeSvgDocument({ ...shell.attributes, viewBox, style: colors.css(shell.attributes.style), css: colors.css(shell.css), viewport: policy },
    chunks, { idPrefix: prefix, compact, title, description }, budget.start)

  // Each part is counted once: the body's chunks hold every mark, except that
  // the header and definitions are charged as the source declares them, not as
  // written. A compound shape joins its parts with fewer breaks than elements.
  const body = chunks.reduce((sum, chunk) => sum + chunk.value.length, 0) - defs.svg.length
  const serializationBytes = (body + elements + shell.source.length + defs.characters) * BYTES_PER_CHARACTER
  // The body holds every group less its own indent, and text is not measured
  // in a trusted drawing, only path data long enough for its reader.
  const bound: DrawnGraphBounds = { maxPoints: points, maxNodes: elements + occurrences, maxTextBytes: textCharacters * BYTES_PER_CHARACTER,
    maxAggregateSerializationBytes: serializationBytes, maxSerializationBytesPerNode: serializationBytes, maxFinalSvgBytes: serializationBytes,
    maxDepth: deepest, maxTextLength: isLongPathData(longestPath) ? Infinity : longestPath, maxExtent: Math.max(finalHeader.width, finalHeader.height) }
  if (!withinDrawnGraphLimits(bound)) {
    // The bounds cannot rule a refusal out: describe every part's record to
    // the Scene validator, which does the charging.
    describing = true
    const described = parts.map(part => part(DESCRIBED)!)
    describing = false
    chargeDrawnGraph(described, { header: shell.source, finalHeader, markers: defs.markers, colors: recipe.colors })
  }
  return { svg: written.svg, request, compact, admitPrecompact: budget.assert, finalHeader, ...(paint ? { paint } : {}),
    viewport: { expanded: policy?.expanded ?? false, viewport: { x: policy ? n(policy.viewport.x) : 0, y: policy ? n(policy.viewport.y) : 0, width: n(policy?.viewport.width ?? recipe.width), height: n(policy?.viewport.height ?? recipe.height) } },
    bound }

  /** The checker's records: every mark's record, and each labelled node's
   * label box and the frame it must stay in. */
  function writtenPaint(): WrittenGraphPaint {
    const inspection = recorder!.finish()
    retainUnmeasuredPaintText(inspection, unmeasured)
    retainDirectPaintReadEmission(inspection, { uncertain: false, header })
    return { header, inspection, gaps, labels: labelVisitor(labels), shadow: !!recipe.colors.shadow }
  }
}

type GraphLayoutPaint = Readonly<{ uncertifiedLayout?: PaintLayoutCertification['geometry']; layoutCost?: PaintLayoutCertification['layoutCost'] }>

/** A written drawing's certificate: computed once, on the first ask, from the
 * paint records the writer kept, and the same answer on every later ask. */
export function writtenGraphCertificate(output: WrittenGraphDocument, layout: GraphLayoutPaint | undefined): () => PaintLayoutCertification {
  let certificate: PaintLayoutCertification | undefined
  return () => certificate ??= composeGeometryCertification(certifyWrittenGraphPaint(output), layout?.uncertifiedLayout, layout?.layoutCost)
}

/** The checked paint, for a caller who asked (plan decision 45), then the
 * refusal and security the finished bytes pass before they are returned. */
export function withWrittenGraphSvgPaint<T>(output: WrittenGraphDocument, layout: GraphLayoutPaint | undefined,
  use: (paint: PaintLayoutCertification | undefined, secure: () => FinishedGraphSvg) => T): T {
  const request = output.request
  validateDirectSceneHeader(output.finalHeader)
  const paint = certificationAsked(request) ? writtenGraphCertificate(output, layout)() : undefined
  return use(paint, () => {
    if (paint && paintCertificationRefuses(request, paint)) throw new PaintLayoutCertificationError(paint)
    output.admitPrecompact()
    if (output.compact) assertFinalSvgByteBudget(output.svg, 'compacted SVG output')
    return secureFinalGraphicalSvg(request, output.svg)
  })
}

function lineStyle(style: GraphConnectorRecipe['style']): 'solid' | 'dotted' | 'thick' | 'invisible' { return style === 'dotted' || style === 'thick' || style === 'invisible' ? style : 'solid' }
function labelVisitor(labels: readonly (readonly [string, Parameters<Parameters<PaintLabelVisitor>[0]>[1], Parameters<Parameters<PaintLabelVisitor>[0]>[2]])[]): PaintLabelVisitor {
  return visit => { for (const label of labels) visit(label[0], label[1], label[2]) }
}
