// Basalt's graph writer, in one pass. Each paint call writes its mark: the
// call formats the mark's numbers once and puts them in the mark's SVG and in
// the read record the paint checker reads. A group holds its opening tag and
// its children. One walk then appends the strings in draw order, gives each
// mark its key, owner and ancestors, and joins the painted envelopes that size
// the viewBox, so the root tag is written last.
import { assertDrawnContent, createDrawnContentTally, type DrawnIdentity } from '../../scene/drawn-content.ts'
import { routeDrawingContent } from '../graph/route-content.ts'
import type { PreparedDisplayText } from '../../shared/display-text.ts'
import { toFinite } from '../../agent/types.ts'
import { renderMultilineText } from '../../multiline-utils.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { relationAccessibility } from '../../scene/accessibility.ts'
import { connectorMarkerPaintRegions, connectorPaintReadBounds, nodePaintBounds, ribbonCubicPointBounds, unmeasuredTextLine } from '../../scene/bounds.ts'
import { connectorPathContours, readConnectorContour, visitProjectedConnectorPoints, type ConnectorPathProjectionSegment } from '../../scene/connector-geometry.ts'
import { withDeferredTerminalProjections } from '../../scene/deferred-terminal-projection.ts'
import { retainDirectPaintReadEmission } from '../../scene/direct-paint-emission.ts'
import { drawingHeaderFields, type DrawingFactory, type GraphConnectorRecipe, type GraphDiamondNodeFactory, type GraphGroupDrawingFactory, type GraphHeaderBandRecipe, type GraphIconFallbackNodeFactory, type GraphImageNodeFactory, type GraphKnownIconNodeFactory, type GraphNumericNodeFactory, type GraphRectangleNodeFactory, type GraphSemanticPathNodeFactory, type GraphSemanticPathNodeRecipe, type GraphStateNoteLeaderRecipe } from '../../scene/drawing.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import { directPaintOccurrenceMatrix, leafPaintBounds, retainUnmeasuredPaintText, shapePaints, type DirectPaintReadSource, type PaintGeometryRead, type ScenePaintGeometryInspection, type UnmeasuredPaintText } from '../../scene/inspection.ts'
import type { ConnectorContourSemantics, ConnectorMark, ConnectorStroke, Geometry, MarkerDescriptor, MarkPaint, SceneDoc, SceneOwner, SceneRole, SceneTransform } from '../../scene/ir.ts'
import { connector as sceneConnector, writtenColours, writtenConnectorFields, writtenMarks, writtenPaint as writtenMarkPaint, writtenPoint, writtenTextFields } from '../../scene/marks.ts'
import { imageLandscapePathLiteral, roundedHeaderPathLiteral, squareHeaderPathLiteral, type NodePathLiteralWrite } from '../../scene/node-path-literals.ts'
import { PaintLayoutCertificationError, type PaintLabelVisitor, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { composeGeometryCertification } from '../../scene/geometry-certification.ts'
import { paintCertificationRefuses, secureFinalGraphicalSvg } from '../../shared/graphical-output.ts'
import { certificationAsked } from '../../shared/certification-ask.ts'
import { keepsLateCertificate } from '../../shared/late-certificate.ts'
import { paintViewportFromExtrema } from '../../scene/paint-viewport.ts'
import { assertFinalSvgByteBudget, createFinalSvgByteBudget, SCENE_VALIDATION_LIMITS as LIMITS, isLongPathData, validateDirectSceneHeader } from '../../scene/scene-validation-core.ts'
import { topRoundedRectOperands } from '../../scene/svg-writer.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import { iconPathLiteral } from '../../shared/curated-icon-programs.ts'
import { rectangleFromSize, type Rectangle } from '../../shared/rectangle.ts'
import { mapGroupLanePathProgram, visitGroupLanePathLiteral, type GroupLaneFrame, type GroupLanePathProgram } from '../../scene/group-lane-path.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { createCommonPaletteCssResolver } from '../../theme.ts'
import { serializeTransform, transformMatrix, type AffineMatrix } from '../../scene/transforms.ts'
import { chargeDrawnGraph, withinDrawnGraphLimits, type DrawnGraphBounds } from '../graph/drawn-limits.ts'
import type { ConnectorSource } from '../paint/connectors.ts'
import { refuse, type BasaltMarks } from '../paint/marks.ts'
import { routeSceneConnector, routeSceneLeader } from '../paint/scene-marks.ts'
import { writtenMarker } from '../paint/markers.ts'
import { commonHeader } from './common-header.ts'
import { writeConnectorPath } from './connector-literal.ts'
import { writeSvgDocument, type SvgDocumentChunk } from './document.ts'
import { attribute, type LeafPaint } from './written-attributes.ts'
import { writeMarkerDefinitions, type WrittenMarkerDefinitions } from './marker-definitions.ts'
import { certifyWrittenGraphPaint } from './paint-read.ts'
import { createReadPaintRecorder } from './paint-recorder.ts'
import { compoundRead, connectorPathRead, connectorRead, iconPathRead, pathRead, pointsRead, scalarRead } from './read-records.ts'
import { visitSemanticPathRefs } from './semantic-path.ts'
import { edgeLabelGroupTag, iconGroupTag, imageGroupTag, nodeGroupTag, stateNoteGroupTag, subgraphGroupTag } from './group-tags.ts'
import { keptDrawing, lowerRouteRectangleDrawing, partNames, prepareRouteDrawing, requestAppearance, routeDrawingReads, type RouteDrawingData, type RouteDrawingFactories, type RouteRectangleDrawing } from './route-graph-source.ts'

type Point = Readonly<{ x: number; y: number }>
type PieceKind = 'command' | 'number' | 'separator'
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
  /** A connector's ends, which drawn content reads. */
  readonly ends?: Readonly<{ from: string; to: string }>
  /** A text's source text and what its label parser yielded, and a
   * connector's count of route points, which drawn content reads. */
  readonly shown?: Readonly<{ text: string; prepared: PreparedDisplayText }>
  readonly points?: number
  /** One element per line; empty for the document's open and close. */
  readonly svg: string
  readonly elements: number
  readonly text: boolean
  readonly hidden: boolean
  readonly bounds?: Rectangle
  /** What the paint checker reads. A connector written for a render that
   * keeps no paint records has none. */
  readonly reads?: DirectPaintReadSource
  /** A connector's route as written, which the Scene limits charge. */
  readonly route?: Extract<PaintGeometryRead, { kind: 'path' | 'polyline' }>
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
  /** Its semantic identity, which drawn content counts, and for a caption
   * the connector it labels, which owns it there. */
  readonly identity?: DrawnIdentity
  readonly labels?: SceneOwner
  /** Children and the closing tag follow on the same line. */
  readonly inline: boolean
  readonly children: readonly { readonly node: Token; readonly indent: number }[]
}
export type Token = Mark | Group

/** The fields a path geometry declares (visitPathGeometryFields). */
const PATH_FIELDS = ['kind', 'd'] as const
const DOCUMENT: DirectPaintReadSource = { kind: 'document' }
const NO_ANCESTORS: readonly SceneOwner[] = []
const WORLD: SceneTransform = { kind: 'matrix', a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
/** What a connector's envelope reads besides its route. */
type Painted = Pick<ConnectorMark, 'stroke' | 'markers' | 'labels'>
/** An invisible route's: it is not painted, so no envelope reads it. */
const INVISIBLE: Painted = { stroke: { color: 'var(--_line)', width: '1', lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false }, markers: { mid: [] }, labels: [] }
const measured = (bounds: Rectangle | undefined): bounds is Rectangle => !!bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) && Number.isFinite(bounds.right) && Number.isFinite(bounds.bottom) && bounds.x <= bounds.right && bounds.y <= bounds.bottom
const n = (value: number): number => Number(formatSvgNumber(value))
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
  /** Without those records: the same drawing written again with them, for
   * one late certificate read (plan decision 98). */
  readonly repaint?: () => WrittenGraphPaint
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
  // asks for it; a late read of an unasked render writes them again, from the
  // rows kept within the byte bound (plan decision 98), else from a new render.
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

  /** A colour as the finished document spells it: the direct writer's
   * resolution (marks.ts), so the two writers read one paint. Each mark's
   * fields are resolved once, as it enters. */
  const colour = writtenColours(colors.attribute)
  /** A paint whose colours are resolved, as written, and its attributes in
   * written order. */
  const paintOf = ({ fill, stroke, strokeWidth, strokeDasharray }: LeafPaint): Readonly<{ written: LeafPaint; attrs: string }> => {
    const written: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    if (fill !== undefined) written.fill = fill
    if (stroke !== undefined) written.stroke = stroke
    if (strokeWidth !== undefined) written.strokeWidth = formatSvgNumericAttribute('stroke-width', strokeWidth)
    if (strokeDasharray !== undefined) written.strokeDasharray = formatSvgNumericAttribute('stroke-dasharray', strokeDasharray)
    return { written, attrs: attribute('fill', written.fill) + attribute('stroke', written.stroke) + attribute('stroke-width', written.strokeWidth) + attribute('stroke-dasharray', written.strokeDasharray) }
  }
  // The paint record of a part takes the name it is written with.
  const partId = partNames(native) ?? ((id: string) => id)
  const identity = (id: string, role: SceneRole): string => hasDomSvgIdentityRole(role) ? attribute('data-id', partId(id, role)) + attribute('data-role', role) : ''

  /** One written element of a shape: its bytes, its record and its paint. */
  interface Piece { readonly svg: string; readonly geometry: PaintGeometryRead; readonly paint: LeafPaint }
  const piece = (tag: 'rect' | 'circle' | 'ellipse' | 'line' | 'polygon' | 'path', attrs: string, geometry: PaintGeometryRead, source: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    const paint = paintOf(source)
    return { svg: `<${tag}${attribute('class', className || undefined)}${attrs}${paint.attrs}${id === undefined ? '' : identity(id, role)} />`, geometry, paint: paint.written }
  }
  const rectPiece = (x: number, y: number, width: number, height: number, rx: number | undefined, ry: number | undefined, paint: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    const sx = formatSvgNumber(x), sy = formatSvgNumber(y), sw = formatSvgNumber(width), sh = formatSvgNumber(height)
    let attrs = attribute('x', sx) + attribute('y', sy) + attribute('width', sw) + attribute('height', sh)
    const values: { x: number; y: number; width: number; height: number; rx?: number; ry?: number } = { x: Number(sx), y: Number(sy), width: Number(sw), height: Number(sh) }
    if (rx !== undefined) { const s = formatSvgNumber(rx); attrs += attribute('rx', s); values.rx = Number(s) }
    if (ry !== undefined) { const s = formatSvgNumber(ry); attrs += attribute('ry', s); values.ry = Number(s) }
    return piece('rect', attrs, scalarRead('rect', values), paint, id, role, className)
  }
  const polygonPiece = (vertices: readonly Point[], paint: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    if (vertices.length < 3) refuse()
    const values = vertices.map(vertex => ({ x: n(vertex.x), y: n(vertex.y) }))
    points += values.length
    return piece('polygon', attribute('points', formatSvgNumericAttribute('points', values.map(value => `${value.x},${value.y}`).join(' '))), pointsRead('polygon', values), paint, id, role, className)
  }
  /** One primitive of a shape. `box` draws a rectangle as that slab frame. */
  const geometryPiece = (geometry: Geometry, paint: LeafPaint, id: string | undefined, role: SceneRole, className: string | undefined, box?: number): Piece => {
    switch (geometry.kind) {
      case 'rect': return box === undefined ? rectPiece(geometry.x, geometry.y, geometry.width, geometry.height, geometry.rx, geometry.ry, paint, id, role, className)
        : rectPiece(boxes.x[box]!, boxes.y[box]!, boxes.width[box]!, boxes.height[box]!, geometry.rx, geometry.ry, paint, id, role, className)
      case 'circle': { const v = { cx: n(geometry.cx), cy: n(geometry.cy), r: n(geometry.r) }; return piece('circle', attribute('cx', v.cx) + attribute('cy', v.cy) + attribute('r', v.r), scalarRead('circle', v), paint, id, role, className) }
      case 'ellipse': { const v = { cx: n(geometry.cx), cy: n(geometry.cy), rx: n(geometry.rx), ry: n(geometry.ry) }; return piece('ellipse', attribute('cx', v.cx) + attribute('cy', v.cy) + attribute('rx', v.rx) + attribute('ry', v.ry), scalarRead('ellipse', v), paint, id, role, className) }
      case 'line': { const v = { x1: n(geometry.x1), y1: n(geometry.y1), x2: n(geometry.x2), y2: n(geometry.y2) }; return piece('line', attribute('x1', v.x1) + attribute('y1', v.y1) + attribute('x2', v.x2) + attribute('y2', v.y2), scalarRead('line', v), paint, id, role, className) }
      case 'polygon': return polygonPiece(geometry.points, paint, id, role, className)
      default: return refuse()
    }
  }
  const shapeMark = (id: string, role: SceneRole, owner: SceneOwner | undefined, only: Piece, transform?: SceneTransform): Mark => {
    const hidden = !shapePaints(only.paint), bounds = hidden ? undefined : only.geometry.paintedBounds(only.paint, transform)
    return { group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg: only.svg, elements: 1, text: false, hidden, ...(bounds ? { bounds } : {}),
      reads: { kind: 'shape', geometry: only.geometry, paint: only.paint, ...(hidden ? {} : { pieceEnvelopes: [bounds] }) },
      ...(transform ? { matrix: transformMatrix(transform) } : {}) }
  }
  /** A source compound as one mark. `fields` are each piece's declared
   * geometry fields, which its signature spells in that order. */
  const compoundMark = (id: string, role: SceneRole, owner: SceneOwner | undefined, pieces: readonly Piece[], fields: readonly (readonly string[])[], summary: MarkPaint): Mark => {
    const paints = pieces.map(each => each.paint), hidden = [summary, ...paints].every(paint => !shapePaints(paint))
    const read = compoundRead(pieces.map(each => each.geometry), fields, paints)
    const bounds = hidden ? undefined : read.paintedBounds(summary, undefined)
    return { group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg: pieces.map(each => each.svg).join('\n'), elements: pieces.length, text: false, hidden, ...(bounds ? { bounds } : {}),
      reads: { kind: 'shape', geometry: read, paint: summary, childPaints: paints, ...(hidden ? {} : { pieceEnvelopes: pieces.map(each => each.geometry.paintedBounds(each.paint, WORLD)) }) } }
  }
  type ShapeFields = Readonly<{ id: string; role: SceneRole; owner?: SceneOwner; geometry: Geometry; paint: MarkPaint; childPaints?: readonly MarkPaint[]; attributes?: Readonly<{ className?: string }>; transform?: SceneTransform }>
  /** A shape as one mark. A source compound stays one mark, even with one
   * child: its summary paint is the source's, and each piece keeps its own. */
  const shape = (source: ShapeFields, box?: number): Mark => {
    if (source.transform) refuse()
    // Only the colours need this document's spelling: geometryPiece writes
    // the numbers.
    const { id, role, owner, geometry } = source, className = source.attributes?.className
    const paint = writtenMarkPaint(source.paint, colour), childPaints = source.childPaints?.map(each => writtenMarkPaint(each, colour))
    if (geometry.kind !== 'compound') return shapeMark(id, role, owner, geometryPiece(geometry, paint, id, role, className, box))
    const pieces = geometry.children.map((child, at) => geometryPiece(child, childPaints?.[at] ?? paint, at ? undefined : id, role, at ? undefined : className, at ? undefined : box))
    return compoundMark(id, role, owner, pieces, geometry.children.map(child => Object.keys(child)), paint)
  }
  type TextFields = Parameters<DrawingFactory<Token>['text']>[0]
  const text = (source: TextFields): Mark => {
    const fields = writtenTextFields(source, colour), block = fields.block, owner = fields.owner
    if (!block) return refuse()
    // Only a side header's title is turned, about its own anchor as written.
    const turn = fields.transform && { kind: 'rotate' as const, angle: fields.transform.kind === 'rotate' ? fields.transform.angle : refuse(), cx: n(fields.x), cy: n(fields.y) }
    const { written: paint, attrs: paintAttrs } = paintOf(fields.paint), className = fields.attributes?.className, icon = fields.attributes?.data?.icon
    const family = block.fontFamily ? formatSvgNumericAttribute('font-family', block.fontFamily) : undefined
    const fontSize = formatSvgNumber(block.fontSize), fontWeight = formatSvgNumber(block.fontWeight), spacing = block.letterSpacing !== 0 ? formatSvgNumber(block.letterSpacing) : undefined
    const attrs = attribute('class', className || undefined) + attribute('data-icon', icon) + attribute('text-anchor', fields.anchor) + attribute('font-family', family) + attribute('font-size', fontSize) + attribute('font-weight', fontWeight) + attribute('letter-spacing', spacing)
        + paintAttrs + attribute('transform', turn && formatSvgNumericAttribute('transform', serializeTransform(turn))) + identity(fields.id, fields.role)
    textCharacters += block.text.length
    const svg = renderMultilineText(block, fields.x, fields.y, block.fontSize, attrs.slice(1), fields.baselineShift ?? 0.35, block.prepared.display === 'literal')
    // The paint record is the Scene recorder's for the Scene's own text node,
    // its colours as written: the same function over the same mark, so
    // verify's drawing and this one record the same text (plan decision
    // 106(3)). This reverses 3ee04346a for
    // text, which read the band back from the written textLength and anchors:
    // over the real diagrams and sequence steps the two bands were at most
    // 5e-9 px apart, but a text index's sort could count other ties.
    const node = writtenMarks.text(fields), documentFont = header.colors?.font
    const { hidden, bounds, measured } = leafPaintBounds(node, undefined, 1, documentFont)
    const matrix = node.transform && directPaintOccurrenceMatrix(undefined, () => node.transform)
    const ownBounds = measured && matrix && (matrix[1] !== 0 || matrix[2] !== 0) && node.paint.vectorEffect !== 'non-scaling-stroke' ? nodePaintBounds({ ...node, transform: undefined }, undefined, documentFont) : undefined
    const unmeasured = hidden ? undefined : unmeasuredTextLine(node, documentFont)
    return { group: false, kind: 'text', id: partId(fields.id, fields.role), role: fields.role, ...(owner ? { owner } : {}), shown: { text: fields.text, prepared: block.prepared }, svg, elements: 1, text: true, hidden, ...(bounds ? { bounds } : {}),
      reads: { kind: 'text', paint }, costs: { text: block.text }, ...(unmeasured ? { unmeasured } : {}),
      ...(matrix ? { matrix, ...(ownBounds ? { ownBounds } : {}) } : {}) }
  }
  const document = (id: string, role: SceneRole): Mark => ({ group: false, kind: 'document', id, role, svg: '', elements: 0, text: false, hidden: true, reads: DOCUMENT })
  const group = (open: string, publicId: string | undefined, diagnosticId: string, role: SceneRole, children: Group['children'], inline = false, identity?: DrawnIdentity, labels?: SceneOwner): Group =>
    ({ group: true, open, own: { id: publicId ?? diagnosticId, role }, inline, children, ...(identity ? { identity } : {}), ...(labels ? { labels } : {}) })

  /** A path of one closed literal programme: its tokens are both the written
   * `d` and what the checker replays. */
  const pathPiece = (literal: (write: NodePathLiteralWrite) => void, paint: LeafPaint, id: string | undefined, role: SceneRole): Piece => {
    const tokens: string[] = [], kinds: PieceKind[] = []
    literal((part, kind) => { tokens.push(part); kinds.push(kind) })
    const d = formatSvgNumericAttribute('d', tokens.join(''))
    return piece('path', attribute('d', d), pathRead(d, tokens, kinds), paint, id, role)
  }
  const writtenVertex = (point: Point): Point => ({ x: n(point.x), y: n(point.y) })
  const semanticPiece = (program: SemanticNodePathProgram<Point>, paint: LeafPaint, id: string | undefined): Piece =>
    pathPiece(write => visitSemanticPathRefs(program, writtenVertex, formatSvgNumber, write), paint, id, 'node')
  const semanticPath = (fields: GraphSemanticPathNodeRecipe): Mark => {
    const { id, geometry } = fields, paint = writtenMarkPaint(fields.paint, colour), childPaints = fields.childPaints?.map(each => writtenMarkPaint(each, colour))
    if (geometry.kind !== 'document-stack-paths') return shapeMark(id, 'node', undefined, semanticPiece(geometry, paint, id))
    if (childPaints?.length !== 3) return refuse()
    return compoundMark(id, 'node', undefined, geometry.sheets.map((sheet, at) => semanticPiece(sheet, childPaints[at]!, at ? undefined : id)), geometry.sheets.map(() => PATH_FIELDS), paint)
  }

  /** The image placeholder: its frame, sun and landscape, on one line. */
  const placeholder: GraphImageNodeFactory<Token, number>['placeholder'] = (_marks, _at, image, source) => {
    const { imageFrame, landscape } = image, frameGeometry: Record<string, unknown> = {}
    source.frameGeometry((key, value) => { frameGeometry[String(key)] = value })
    const at = landscape.map(writtenVertex) as unknown as readonly [Point, Point, Point, Point, Point]
    const path = source.children[2]({ kind: 'path', d: '' })
    const children = [shape(source.children[0](frameGeometry as unknown as Extract<Geometry, { kind: 'rect' }>) as ShapeFields), shape(source.children[1]({ kind: 'circle', ...image.sun }) as ShapeFields),
      shapeMark(path.id, path.role, path.owner, pathPiece(write => imageLandscapePathLiteral(write, formatSvgNumber, at[0].x, at[0].y, at[1].x, at[1].y, at[2].x, at[2].y, at[3].x, at[3].y, at[4].x, at[4].y), writtenMarkPaint(path.paint, colour), path.id, path.role))]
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
        const program = fields.geometry.d, d = formatSvgNumericAttribute('d', iconPathLiteral(program))
        return shapeMark(fields.id, 'icon', fields.owner, piece('path', attribute('d', d), iconPathRead(d, program), writtenMarkPaint(fields.paint, colour), fields.id, 'icon'), pose)
      },
      group: fields => group(iconGroupTag(icon.icon, x, y, scale), undefined, icon.id, 'icon', fields.children, true),
    }, undefined, undefined)
  }

  /** A pool lane's body, band or outline. Its template computes on the layout's
   * own numbers and its `d` is formatted afterwards, unlike every other path. */
  const lanePath = (id: string, role: SceneRole, program: GroupLanePathProgram<GroupLaneFrame, Rectangle>, paint: LeafPaint): Mark => {
    let raw = ''
    const tokens: string[] = [], kinds: PieceKind[] = []
    visitGroupLanePathLiteral(program, (part, kind) => { raw += part; tokens.push(kind === 'number' ? formatSvgNumber(Number(part)) : part); kinds.push(kind) })
    const d = formatSvgNumericAttribute('d', raw)
    return shapeMark(id, role, undefined, piece('path', attribute('d', d), pathRead(d, tokens, kinds), writtenMarkPaint(paint, colour), id, role))
  }
  const band = (band: GraphHeaderBandRecipe): Mark => {
    if (band.side !== undefined) return lanePath(band.id, 'group-header', { kind: 'side-band', frame: rectangleFromSize(band.x, band.y, band.width, band.height), radius: band.radius, side: band.side }, band.paint)
    const p = topRoundedRectOperands(band.x, band.y, band.width, band.height, band.radius), x = n(p.x), y = n(p.y), right = n(p.right), bottom = n(p.bottom)
    return shapeMark(band.id, 'group-header', undefined, pathPiece(write => p.r === 0 ? squareHeaderPathLiteral(write, formatSvgNumber, x, y, right, bottom)
      : roundedHeaderPathLiteral(write, formatSvgNumber, x, y, right, bottom, n(p.r), n(p.topStart), n(p.topEnd), n(p.shoulderY)), writtenMarkPaint(band.paint, colour), band.id, 'group-header'))
  }

  /** The definition written for a connector's marker, given as its source or
   * as the Scene's written form of it. */
  const defined = (marker: MarkerDescriptor | undefined): MarkerDescriptor | undefined => {
    if (!marker) return undefined
    const found = definitions?.markers.get(marker.id)
    if (!found || writtenMarker(found.source) !== writtenMarker(marker)) throw new TypeError('Connector marker does not belong to its definitions')
    return found.written
  }
  /** The Scene's connector, spelled as this document writes it: its colours
   * through the palette and its markers as their definitions are written,
   * which already hold this document's colours. */
  const spelled: Pick<DrawingFactory<ConnectorMark>, 'connector'> = { connector: ({ markers, ...fields }) => sceneConnector({ ...writtenConnectorFields(fields, colour),
    ...(markers ? { markers: { ...(markers.start ? { start: defined(markers.start) } : {}), mid: (markers.mid ?? []).map(marker => defined(marker)!), ...(markers.end ? { end: defined(markers.end) } : {}) } } : {}) }) }
  /** A connector's stroke as this document writes it, with the defaults the
   * Scene's connector takes for a paint that names none. */
  const writtenStroke = (color: string, width: string, dash: string | undefined): ConnectorStroke => ({ color: colour(color), width, ...(dash === undefined ? {} : { dash: { array: dash } }), lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false })
  type Connector = Readonly<Pick<Mark, 'id' | 'costs' | 'identity' | 'ends' | 'svg' | 'hidden' | 'gaps' | 'markerStart' | 'markerEnd'>> & Readonly<{
    painted: Painted; node?: ConnectorMark; route: Extract<PaintGeometryRead, { kind: 'path' | 'polyline' }>; at: readonly Point[]; oriented: boolean; singleCubic?: () => Rectangle | undefined }>
  /** A written connector as one mark. Its envelope, which the viewBox joins
   * on every render, reads its written route, stroke and markers (`painted`).
   * When the request keeps paint records, `node` is the Scene's own
   * connector mark, drawn by the Scene's function in this document's
   * spelling, and the record holds that mark's stroke, markers, endpoints and
   * marker regions, so verify's drawing and this one record the same
   * connector (plan decision 106(3)). */
  const connectorMark = (mark: Connector): Mark => {
    const { node, route, at, oriented, singleCubic } = mark
    const joins = route.kind === 'path' || at.length !== 2, anchors = { starts: [at[0]!], ends: [at.at(-1)!] }
    const bounds = mark.hidden ? undefined : connectorPaintReadBounds(mark.painted, { bounds: () => route.bounds(), hasJoins: () => joins, anchors: () => anchors, midpoints: () => [], singleCubic: singleCubic ?? (() => undefined) }, undefined)
    const regions = !node || mark.hidden || !oriented ? [] : connectorMarkerPaintRegions(node, WORLD)
    return { id: mark.id, identity: mark.identity, ends: mark.ends, points: at.length, svg: mark.svg, hidden: mark.hidden, gaps: mark.gaps, costs: mark.costs, markerStart: mark.markerStart, markerEnd: mark.markerEnd,
      group: false, kind: 'connector', role: 'edge', elements: 1, text: false, ...(bounds ? { bounds } : {}), route,
      ...(node ? { reads: connectorRead(node.lineStyle, node.endpoints, node.stroke, node.markers, { geometry: route, closed: false }, joins, regions) } : {}) }
  }
  const connector = (reference: number, r: GraphConnectorRecipe, label: string | undefined, anchored: boolean): Mark => {
    const { geometry, stroke: authored, markers: resources } = r, invisible = r.style === 'invisible'
    if (invisible ? authored !== undefined || resources !== undefined : !authored) refuse()
    const start = defined(resources?.start), end = defined(resources?.end)
    const commands = geometry.kind === 'path' ? geometry.commands : undefined
    if (commands && commands.syntax !== 'rounded' && commands.syntax !== 'cubic') refuse()
    // What the source declares: how many points the Scene would hold for this
    // route, and whether each end has a tangent to turn a marker along.
    let samples = 0
    let declared: readonly Pick<ConnectorContourSemantics, 'startTangent' | 'endTangent'>[]
    const sampled = (): Point[] => { const out: Point[] = []; visitProjectedConnectorPoints(commands!.start, commands!.segments, point => { out.push(writtenPoint(point)); return true }, 0.5); return out }
    // The written points: every operand formatted once. An invisible route is
    // not written, so its record keeps the layout's own numbers.
    const at: Point[] = []
    let read: Extract<PaintGeometryRead, { kind: 'path' | 'polyline' }>, value: string, only: ConnectorPathProjectionSegment | undefined
    if (commands) {
      longestPath = Math.max(longestPath, (commands.segments.length + 1) * COMMAND_CHARACTERS)
      visitProjectedConnectorPoints(commands.start, commands.segments, () => { samples++; return true }, 0.5)
      const supplied = connectorPathContours(commands.start, commands.segments)
      const derived = supplied.every(contour => contour.startTangent && contour.endTangent) ? undefined : chord(sampled())
      declared = supplied.map((contour, index) => ({ startTangent: contour.startTangent ?? (index === 0 ? derived?.startTangent : undefined), endTangent: contour.endTangent ?? (index === 0 ? derived?.endTangent : undefined) }))
      const written = writeConnectorPath(commands)
      value = written.path.signature
      read = connectorPathRead(written.path)
      at.push(written.start, written.last)
      if (written.segments.length === 1) only = written.segments[0]
    } else {
      if (geometry.kind !== 'polyline') return refuse()
      value = ''
      for (const point of geometry.points) {
        const x = formatSvgNumber(point.x), y = formatSvgNumber(point.y)
        value += (at.length ? ' ' : '') + x + ',' + y
        at.push(invisible ? { x: point.x, y: point.y } : { x: Number(x), y: Number(y) })
      }
      samples = at.length
      value = formatSvgNumericAttribute('points', value)
      read = pointsRead('polyline', at)
      const contour = chord(invisible ? geometry.points.map(writtenPoint) : at)
      declared = contour ? [contour] : []
    }
    points += CONNECTOR_POINTS + declared.length * CONTOUR_POINTS + (label ? 1 : 0) + markerPoints(resources?.start) + markerPoints(resources?.end) + samples
    // Sanitizing a label replaces characters one for one or two for one.
    if (label) textCharacters += label.length
    // The Scene's connector and its marker directions, only for a record. It
    // is drawn in the scope verify's Scene is drawn in, so the terminal
    // projection no record reads is not built.
    const gaps: string[] = [], node = asked ? withDeferredTerminalProjections(() => routeSceneConnector(spelled, reads.edges, native.appearance.style, reference, r)) : undefined
    let oriented = true
    if (node) {
      const contours = node.route.contours
      const sourceUnknown = !!resources?.start && !declared[0]?.startTangent || !!resources?.end && !declared.at(-1)?.endTangent
      oriented = !(sourceUnknown || !!start && !contours[0]?.startTangent || !!end && !contours.at(-1)?.endTangent)
      if (!oriented) gaps.push(sourceUnknown ? 'Original unknown-orientation marker signature has no scalar binding yet' : 'Actual emitted marker orientation has no scalar binding')
    }
    let svg = '', painted: Painted = INVISIBLE
    if (!invisible) {
      const paint = colour(authored!.color), width = formatSvgNumericAttribute('stroke-width', authored!.width), dash = authored!.dash === undefined ? undefined : formatSvgNumericAttribute('stroke-dasharray', authored!.dash)
      painted = { stroke: writtenStroke(authored!.color, width, dash), markers: { ...(start ? { start } : {}), mid: [], ...(end ? { end } : {}) }, labels: [] }
      const accessibility = relationAccessibility({ id: r.publicId, role: 'edge', from: r.from, to: r.to }, r.accessibleLabel, r.direction)!
      svg = `<${commands ? 'path' : 'polyline'}${attribute('class', ['edge', ...r.classNames].join(' ')) + attribute('data-style', r.style) + attribute('data-arrow-start', r.hasArrowStart) + attribute('data-arrow-end', r.hasArrowEnd)
        + attribute('data-marker-start', r.hasArrowStart ? r.startMarker : undefined) + attribute('data-marker-end', r.hasArrowEnd ? r.endMarker : undefined)
        + attribute('data-label', r.label || undefined) + attribute('data-curve', r.curve || undefined) + (r.animation ? attribute('data-animate', true) + attribute('data-animation', r.animation) : '')
        + attribute(commands ? 'd' : 'points', value) + attribute('fill', colour('none')) + attribute('stroke', paint) + attribute('stroke-width', width) + attribute('stroke-dasharray', dash)
        + attribute('marker-start', start && `url(#${start.id})`) + attribute('marker-end', end && `url(#${end.id})`)
        + attribute('data-relationship', 'flowchart-edge') + attribute('data-direction', r.direction) + attribute('data-id', r.publicId) + attribute('data-role', 'edge') + attribute('data-from', r.from) + attribute('data-to', r.to)
        + attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label)} />`
    }
    return connectorMark({ id: r.id, identity: { id: r.publicId, role: 'edge' }, ends: { from: r.from, to: r.to }, svg, hidden: invisible, ...(gaps.length ? { gaps } : {}), costs: { ...(label ? { text: label } : {}), samples, contours: declared, anchored },
      ...(resources?.start ? { markerStart: resources.start } : {}), ...(resources?.end ? { markerEnd: resources.end } : {}),
      painted, ...(node ? { node } : {}), route: read, at, oriented,
      singleCubic: () => only?.kind === 'cubic' ? ribbonCubicPointBounds(at[0]!, only.control1, only.control2, only.end, Number.parseFloat(String(painted.stroke.width)) / 2) : undefined })
  }

  /** An attached State note's dashed leader, from its target to the note. */
  const leader = (r: GraphStateNoteLeaderRecipe): Mark => {
    if (r.points.length < 2) throw new TypeError('Invalid actual note-owned leader')
    const at = r.points.map(writtenVertex), contour = chord(r.points.map(writtenPoint))
    points += CONNECTOR_POINTS + (contour ? CONTOUR_POINTS : 0) + at.length
    const paint = colour(r.paint.stroke), width = formatSvgNumericAttribute('stroke-width', r.paint.strokeWidth), dash = r.paint.strokeDasharray
    const node = asked ? withDeferredTerminalProjections(() => routeSceneLeader(spelled, r)) : undefined
    const accessibility = relationAccessibility({ id: r.id, role: 'edge', from: r.from, to: r.to })!
    const id = partId(r.id, 'edge')
    return connectorMark({ id, identity: { id, role: 'edge' }, ends: { from: r.from, to: r.to }, hidden: false, costs: { samples: at.length, contours: contour ? [contour] : [] },
      svg: `<polyline${attribute('class', 'state-note-connector') + attribute('points', formatSvgNumericAttribute('points', at.map(point => `${formatSvgNumber(point.x)},${formatSvgNumber(point.y)}`).join(' '))) + attribute('fill', colour('none')) + attribute('stroke', paint) + attribute('stroke-width', width) + attribute('stroke-dasharray', dash)
        + attribute('data-relationship', 'edge') + attribute('data-direction', r.from === r.to ? 'self' : 'undirected') + attribute('data-id', id) + attribute('data-role', 'edge') + attribute('data-from', r.from) + attribute('data-to', r.to)
        + attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label)} />`,
      painted: { stroke: writtenStroke(r.paint.stroke, width, dash), markers: { mid: [] }, labels: [] }, ...(node ? { node } : {}), route: pointsRead('polyline', at), at, oriented: true })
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
    graphDocumentOpen: () => document('prelude', 'prelude'),
    graphMarkerDefinitions({ id, markerResources, colors: palette }) {
      if (definitions || id !== 'defs') refuse()
      for (const marker of markerResources) points += markerPoints(marker)
      definitions = writeMarkerDefinitions(markerResources, palette, prefix, colors)
      return { ...document('defs', 'defs'), svg: definitions.svg, elements: 1, definitions }
    },
    documentClose: () => document('svg-close', 'chrome'),
    shape: fields => shape(fields as ShapeFields),
    text: fields => text(fields),
    graphNodeGroup: r => group(nodeGroupTag(r, r.role), r.publicId, r.id, 'node', r.children, false, { id: r.publicId, role: r.role }),
    graphSubgraphGroup: r => group(subgraphGroupTag(r, 'group'), r.publicId, r.id, 'group', r.children, false, { id: r.publicId, role: 'group' }),
    graphEdgeLabelGroup: r => group(edgeLabelGroupTag(r), undefined, r.id, 'edge-label', r.children, false, { id: r.id, role: 'edge-label' }, { id: r.connectorId, role: 'edge' }),
    graphStateNoteGroup: r => group(stateNoteGroupTag(r, 'note'), r.publicId, r.id, 'note', r.children, false, { id: r.publicId, role: 'note' }),
    graphHeaderBand: band,
    graphConnector: refuse, connector: refuse, group: refuse, pathArtwork: refuse, documentOpen: refuse, documentContent: refuse, documentText: refuse, definitions: refuse,
  }
  const reads = routeDrawingReads(native), frame = reads.frame
  const rectangles: GraphRectangleNodeFactory<Token, number> = { frame, rectangle: (_marks, at, fields) => shapeMark(fields.id, fields.role, undefined, rectPiece(boxes.x[at]!, boxes.y[at]!, boxes.width[at]!, boxes.height[at]!, fields.rx, fields.ry, writtenMarkPaint(fields.paint, colour), fields.id, fields.role)) }
  const diamonds: GraphDiamondNodeFactory<Token, number> = { frame, diamond: (_marks, _at, fields) => { if (fields.vertices.length !== 4) refuse(); return shapeMark(fields.id, 'node', undefined, polygonPiece(fields.vertices, writtenMarkPaint(fields.paint, colour), fields.id, 'node')) } }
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
    connector: (reference, recipe) => connector(reference, recipe, native.source.edges[reference]!.presentation.label, native.source.edges[reference]!.label !== undefined),
    text: (_marks, _reference, fields) => text(fields),
  }
  const parts = lowerRouteRectangleDrawing<Token>(marks, { rectangles, diamonds, numerics, paths, images, icons, knownIcons, groups, notes, edges, title: text }, native)
  if (!definitions) return refuse()
  const defs = definitions

  // The one walk: bytes in draw order, and each mark's paint record.
  const recorder = createReadPaintRecorder(header), chunks: SvgDocumentChunk[] = [], content = createDrawnContentTally()
  const gaps: Array<Readonly<{ id: string; message: string }>> = [], unmeasured: UnmeasuredPaintText[] = []
  let plain = '', elements = 0, occurrences = 0, depth = 0, deepest = 0
  // The canvas joined with every painted envelope.
  let x0 = 0, y0 = 0, x1 = header.width, y1 = header.height, enclosed = true
  // `owner` is the nearest identity's, which owns a text that names none.
  const visit = (node: Token, key: string, indent: number, ancestors: readonly SceneOwner[], owner: SceneOwner | undefined, inline = false): void => {
    const pad = inline ? '' : '\n' + ' '.repeat(indent)
    if (node.group) {
      plain += pad + node.open
      elements += 2
      deepest = Math.max(deepest, ++depth)
      content.group(node.identity, node.labels, owner)
      const inner = [...ancestors, node.own], children = node.children, own = node.identity ? { id: node.identity.id, role: node.identity.role } : owner
      for (let at = 0; at < children.length; at++) visit(children[at]!.node, `${key}.${at}`, indent + children[at]!.indent, inner, own, node.inline)
      depth--
      plain += (node.inline ? '' : pad) + '</g>'
      return
    }
    occurrences++
    elements += node.elements
    content.leaf({ kind: node.kind, id: node.id, role: node.role, identity: node.identity && { ...node.identity, ...node.ends }, owner: node.owner, text: node.shown?.text, block: node.shown, ...(node.shown ? { measurement: 'prepared' } : {}), markers: { start: node.markerStart, end: node.markerEnd },
      ...(node.kind === 'connector' ? { lineStyle: node.hidden ? 'invisible' : 'solid', pathless: (node.points ?? 0) < 2 } : {}) }, owner)
    if (node.gaps) for (const message of node.gaps) gaps.push({ id: node.id, message })
    if (node.unmeasured) unmeasured.push({ id: node.id, ...node.unmeasured })
    const has = !node.hidden && measured(node.bounds)
    if (asked) recorder.read(node, key, ancestors, has)
    if (has) { const { x, y, right, bottom } = node.bounds!; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, right); y1 = Math.max(y1, bottom) }
    else if (!node.hidden) enclosed = false
    if (node.elements === 0) return
    const svg = indent && node.svg.includes('\n') ? node.svg.replace(/\n/g, pad) : node.svg
    if (node.text && compact) { chunks.push({ kind: 'plain', value: plain + pad }, { kind: 'text', value: svg }); plain = '' } else plain += pad + svg
  }
  const backdrop = request.appearance.styled && request.appearance.style !== undefined && !recipe.transparent
  if (backdrop) plain += `\n<rect${attribute('width', recipe.width) + attribute('height', recipe.height) + attribute('fill', colour('var(--bg)')) + attribute('data-backdrop', 'page')} />`
  for (let at = 0; at < parts.length; at++) visit(parts[at]!, `scene.${at}`, 0, NO_ANCESTORS, undefined)
  assertDrawnContent(routeDrawingContent(data.drawing, data.title), content)
  chunks.push({ kind: 'plain', value: plain + '\n</svg>' })
  const paint = asked ? writtenPaint() : undefined

  // The viewBox: the canvas joined with every painted envelope, unless some
  // paint is unmeasured.
  const decision = enclosed ? paintViewportFromExtrema(header.width, header.height, x0, y0, x1, y1) : undefined
  const policy: WrittenGraphDocument['viewport'] | undefined = decision && { expanded: decision.repaired, viewport: decision.viewport }
  const viewBox = policy ? [policy.viewport.x, policy.viewport.y, policy.viewport.width, policy.viewport.height].map(formatSvgNumber).join(' ') : shell.attributes.viewBox
  const budget = createFinalSvgByteBudget('style-scoped SVG output')
  const written = writeSvgDocument({ ...shell.attributes, viewBox, style: colors.css(shell.attributes.style), css: shell.phased?.css ?? colors.css(shell.css), viewport: policy, scoped: shell.phased?.scoped },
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
  if (!withinDrawnGraphLimits(bound)) chargeDrawnGraph(parts, { header: shell.source, finalHeader, markers: defs.markers, colors: recipe.colors })
  return { svg: written.svg, request, compact, admitPrecompact: budget.assert, finalHeader,
    ...(paint ? { paint } : lateRepaint(data, written.svg.length, request)),
    viewport: { expanded: policy?.expanded ?? false, viewport: { x: policy ? n(policy.viewport.x) : 0, y: policy ? n(policy.viewport.y) : 0, width: n(policy?.viewport.width ?? recipe.width), height: n(policy?.viewport.height ?? recipe.height) } },
    bound }

  /** The checker's records: every mark's record, and each labelled node's
   * label box and the frame it must stay in. */
  function writtenPaint(): WrittenGraphPaint {
    const inspection = recorder.finish()
    retainUnmeasuredPaintText(inspection, unmeasured)
    retainDirectPaintReadEmission(inspection, { uncertain: false, header })
    return { header, inspection, gaps, labels: labelVisitor(labels), shadow: !!recipe.colors.shadow }
  }
}

type GraphLayoutPaint = Readonly<{ uncertifiedLayout?: PaintLayoutCertification['geometry']; layoutCost?: PaintLayoutCertification['layoutCost'] }>

/** A written drawing's certificate: computed once, on the first ask, from the
 * paint records the writer kept, and the same answer on every later ask. */
export function writtenGraphCertificate(output: Pick<WrittenGraphDocument, 'paint' | 'viewport'>, layout: GraphLayoutPaint | undefined): () => PaintLayoutCertification {
  let certificate: PaintLayoutCertification | undefined
  return () => certificate ??= composeGeometryCertification(certifyWrittenGraphPaint(output), layout?.uncertifiedLayout, layout?.layoutCost)
}

/** The checked paint, for a caller who asked (plan decision 45), then the
 * refusal and security the finished bytes pass before they are returned.
 * Unasked, the result's `certify` writes the paint again for a late read
 * (plan decision 98), keeping only the writer's input until its holder, a
 * receipt, lets it go once a read returns. */
export function withWrittenGraphSvgPaint<T extends object>(output: WrittenGraphDocument, layout: GraphLayoutPaint | undefined,
  use: (paint: PaintLayoutCertification | undefined, secure: () => FinishedGraphSvg) => T): T {
  const request = output.request
  validateDirectSceneHeader(output.finalHeader)
  const paint = certificationAsked(request) ? writtenGraphCertificate(output, layout)() : undefined
  const result = use(paint, () => {
    if (paint && paintCertificationRefuses(request, paint)) throw new PaintLayoutCertificationError(paint)
    output.admitPrecompact()
    if (output.compact) assertFinalSvgByteBudget(output.svg, 'compacted SVG output')
    return secureFinalGraphicalSvg(request, output.svg)
  })
  return paint || !output.repaint ? result : { ...result, certify: lateWrittenCertificate(output.repaint, output.viewport, layout) }
}

// Their own functions, so each closure holds only its arguments and not the
// writer's scope, the drawing and its marks.
// The bound weighs the rows the drawing keeps and the request's text
// (reviews R72-1, R73-1, R73-2).
function lateRepaint(data: RouteDrawingData, svgBytes: number, request: ResolvedRenderRequest): { repaint?: () => WrittenGraphPaint } {
  const { nodes, edges, groups, notes } = data.drawing
  if (!keepsLateCertificate(request, nodes.length + edges.length + groups.length + notes.length, svgBytes)) return {}
  const kept = keptDrawing(data)
  return { repaint: () => withTextMeasurementExecution(resolvedRenderExecutionPlanOf(request).textMeasurement, () => writeRouteGraphSvg(kept, request).paint!) }
}
function lateWrittenCertificate(repaint: () => WrittenGraphPaint, viewport: WrittenGraphDocument['viewport'], layout: GraphLayoutPaint | undefined): () => PaintLayoutCertification {
  return () => writtenGraphCertificate({ paint: repaint(), viewport }, layout)()
}

function labelVisitor(labels: readonly (readonly [string, Parameters<Parameters<PaintLabelVisitor>[0]>[1], Parameters<Parameters<PaintLabelVisitor>[0]>[2]])[]): PaintLabelVisitor {
  return visit => { for (const label of labels) visit(label[0], label[1], label[2]) }
}
