// Basalt's graph writer, in one pass. Each paint call writes its mark: the
// call formats the mark's numbers once and puts them in the mark's SVG and in
// the read record the paint checker reads. A group holds its opening tag and
// its children. One walk then appends the strings in draw order, gives each
// mark its key, owner and ancestors, and joins the painted envelopes that size
// the viewBox, so the root tag is written last.
import { decodeXML } from 'entities'
import { projectedNodeLabelPoint, retainedLabelGeometry } from '../../agent/layout-to-rendered.ts'
import { graphGroupHeader } from '../../graph-group-header.ts'
import { escapeAttr, renderMultilineText, type PreparedTextEmission } from '../../multiline-utils.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { relationAccessibility } from '../../scene/accessibility.ts'
import { sceneAssertionsEnabled } from '../../scene/assertions.ts'
import { connectorMarkerReadRegions, connectorPaintReadBounds, paintedBox, paintedStrokeExtent, ribbonCubicPointBounds } from '../../scene/bounds.ts'
import { connectorPathContours, readConnectorContour, visitProjectedConnectorPoints, type ConnectorPathProjectionSegment } from '../../scene/connector-geometry.ts'
import { createPaintWork, MAX_OCCLUSION_OPERATIONS, retainDirectPaintReadEmission } from '../../scene/direct-paint-emission.ts'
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
import { paintViewportFromExtrema } from '../../scene/paint-viewport.ts'
import { assertFinalSvgByteBudget, createFinalSvgByteBudget, SCENE_VALIDATION_LIMITS as LIMITS, isLongPathData, validateDirectSceneHeader } from '../../scene/scene-validation-core.ts'
import { topRoundedRectOperands } from '../../scene/svg-writer.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import { iconPathLiteral } from '../../shared/curated-icon-programs.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { rectangleFromSize, type Rectangle } from '../../shared/rectangle.ts'
import { mapGroupLanePathProgram, visitGroupLanePathLiteral, type GroupLaneFrame, type GroupLanePathProgram } from '../../scene/group-lane-path.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { createCommonPaletteCssResolver } from '../../theme.ts'
import { serializeTransform, transformMatrix, type AffineMatrix } from '../../scene/transforms.ts'
import { chargeDrawnGraph, withinDrawnGraphLimits, type DrawnGraphBounds } from '../graph/drawn-limits.ts'
import type { ConnectorSource } from '../paint/connectors.ts'
import { refuse, type BasaltMarks } from '../paint/marks.ts'
import { captureCommonHeader, commonHeader } from './common-header.ts'
import { visitGraphConnectorPathLiteral, type GraphConnectorPathLiteral } from './connector-literal.ts'
import { writeSvgDocument, type SvgDocumentChunk } from './document.ts'
import { captureLeafPaint, escapeWrittenAttr as esc, type LeafPaint } from './written-attributes.ts'
import { writeMarkerDefinitions, type WrittenMarkerDefinitions } from './marker-definitions.ts'
import { certifyWrittenGraphPaint } from './paint-read.ts'
import { createReadPaintRecorder } from './paint-recorder.ts'
import { compoundRead, connectorRead, iconPathRead, pathRead, pointsRead, scalarRead } from './read-records.ts'
import { visitSemanticPathRefs } from './semantic-path.ts'
import { lowerRouteRectangleDrawing, prepareRouteDrawing, type RouteDrawingData, type RouteDrawingFactories, type RouteRectangleDrawing } from './route-graph-source.ts'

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
  /** One element per line; empty for the document's open and close. */
  readonly svg: string
  readonly elements: number
  readonly text: boolean
  /** Whether the paint work could pay for this mark's capture. */
  readonly captured: boolean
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
  readonly captured: boolean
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
const IDENTITY = [1, 0, 0, 1, 0, 0] as const
const measured = (bounds: Rectangle | undefined): bounds is Rectangle => !!bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) && Number.isFinite(bounds.right) && Number.isFinite(bounds.bottom) && bounds.x <= bounds.right && bounds.y <= bounds.bottom
const n = (value: number): number => Number(formatSvgNumber(value))
// Basalt's own work for a drawing, in fixed units (owner decision 56). They
// are spent as marks are written, from an allowance beside the one the checker
// spends; a mark written after it runs out is conditional, and the drawing is
// never certified. A route's points are read as its geometry, its route and hit
// records and its terminal projection, so about 12,000 of them in one drawing
// use the whole allowance.
const MARK_UNITS = 4, GROUP_UNITS = 6, MARKER_UNITS = 16, ROUTE_POINT_UNITS = 32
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
  readonly header: Omit<SceneDoc, 'parts'>
  readonly viewport: Readonly<{ expanded: boolean; viewport: Readonly<{ x: number; y: number; width: number; height: number }> }>
  /** What the paint checker reads: every mark's record, in paint order. */
  readonly inspection: ScenePaintGeometryInspection
  readonly gaps: readonly Readonly<{ id: string; message: string }>[]
  readonly labels: PaintLabelVisitor
  /** Whether the theme's shadow, which the checker does not describe, is drawn. */
  readonly shadow: boolean
  readonly bound: DrawnGraphBounds
}

/** Write a finished layout, whose title phase is done. */
export function writeRouteGraphSvg(data: RouteDrawingData, request: ResolvedRenderRequest): WrittenGraphDocument {
  const native = prepareRouteDrawing(data, request), { title, descr: description } = request.source.accessibility
  const prefix = request.renderOptions.idPrefix ?? '', compact = request.renderOptions.compact ?? false
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean') throw new TypeError('Invalid graph finishing option')
  const slab = native.source.geometry, boxes = slab.boxes
  // A request that lowers a retained Scene (strict, asserted) has no allowance.
  const work = createPaintWork(sceneAssertionsEnabled(request) ? Infinity : MAX_OCCLUSION_OPERATIONS), pay = work.pay
  // The running totals the Scene validator's limits are judged against.
  let points = 0, textCharacters = 0, longestPath = 0

  const recipe = captureCommonHeader(native.header), shell = commonHeader(recipe)
  const colors = createCommonPaletteCssResolver(recipe.colors, [shell.attributes.style, shell.css])
  // Every graph family's finished document declares this one.
  const finalHeader = drawingHeaderFields('flowchart', recipe.width, recipe.height, recipe.colors, recipe.transparent)
  // The header the checker reads: the root as written.
  const header = { ...finalHeader, width: n(recipe.width), height: n(recipe.height) }
  let definitions: WrittenMarkerDefinitions | undefined

  const spellings = new Map<string, { text: string; attr: string }>()
  /** A paint as the final document spells it, and as its attribute holds it. */
  const colour = (value: string): { text: string; attr: string } => {
    let found = spellings.get(value)
    if (!found) {
      const attr = colors.css(escapeAttr(value)), text = decodeXML(attr)
      if (safeCssPaint(text) === undefined) throw new TypeError('Resolved writer paint must remain non-fetching safe CSS')
      spellings.set(value, found = { text, attr })
    }
    return found
  }
  /** A paint as written, and its attributes in written order. */
  const paintOf = (paint: LeafPaint): Readonly<{ written: LeafPaint; attrs: string }> => {
    captureLeafPaint(paint)
    const written: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    let attrs = ''
    if (paint.fill !== undefined) { const c = colour(paint.fill); written.fill = c.text; attrs += ` fill="${c.attr}"` }
    if (paint.stroke !== undefined) { const c = colour(paint.stroke); written.stroke = c.text; attrs += ` stroke="${c.attr}"` }
    if (paint.strokeWidth !== undefined) { written.strokeWidth = formatSvgNumericAttribute('stroke-width', paint.strokeWidth); attrs += ` stroke-width="${esc(written.strokeWidth)}"` }
    if (paint.strokeDasharray !== undefined) { written.strokeDasharray = formatSvgNumericAttribute('stroke-dasharray', paint.strokeDasharray); attrs += ` stroke-dasharray="${esc(written.strokeDasharray)}"` }
    return { written, attrs }
  }
  // A part is written with an id made from its owner's (`node-shape:A`), which
  // an author may also have given a node, group, edge or note. The authored
  // name keeps the id, and the part's gets a suffix no authored id can hold, so
  // it is not taken either. Every made id has a colon.
  const authored = new Set([...native.nodes, ...native.groups, ...native.notes, ...native.edges].flatMap(({ metadata: { id } }) => id?.includes(':') ? [id] : []))
  // The paint record of a part takes the name it is written with.
  const partId = (id: string, role: SceneRole): string => hasDomSvgIdentityRole(role) && authored.has(id) ? `${id}(part)` : id
  const identity = (id: string, role: SceneRole): string => hasDomSvgIdentityRole(role) ? ` data-id="${esc(partId(id, role))}" data-role="${esc(role)}"` : ''

  /** One written element of a shape: its bytes, its record and its paint. */
  interface Piece { readonly svg: string; readonly geometry: PaintGeometryRead; readonly paint: LeafPaint }
  const piece = (tag: string, attrs: string, geometry: PaintGeometryRead, source: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    const paint = paintOf(source)
    return { svg: `<${tag}${className ? ` class="${esc(className)}"` : ''}${attrs}${paint.attrs}${id === undefined ? '' : identity(id, role)} />`, geometry, paint: paint.written }
  }
  const rectPiece = (x: number, y: number, width: number, height: number, rx: number | undefined, ry: number | undefined, paint: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    const sx = formatSvgNumber(x), sy = formatSvgNumber(y), sw = formatSvgNumber(width), sh = formatSvgNumber(height)
    let attrs = ` x="${sx}" y="${sy}" width="${sw}" height="${sh}"`
    const values: { x: number; y: number; width: number; height: number; rx?: number; ry?: number } = { x: Number(sx), y: Number(sy), width: Number(sw), height: Number(sh) }
    if (rx !== undefined) { const s = formatSvgNumber(rx); attrs += ` rx="${s}"`; values.rx = Number(s) }
    if (ry !== undefined) { const s = formatSvgNumber(ry); attrs += ` ry="${s}"`; values.ry = Number(s) }
    return piece('rect', attrs, scalarRead('rect', values), paint, id, role, className)
  }
  const polygonPiece = (vertices: readonly Point[], paint: LeafPaint, id: string | undefined, role: SceneRole, className?: string): Piece => {
    if (vertices.length < 3) refuse()
    const values = vertices.map(vertex => ({ x: n(vertex.x), y: n(vertex.y) }))
    points += values.length
    return piece('polygon', ` points="${esc(formatSvgNumericAttribute('points', values.map(value => `${value.x},${value.y}`).join(' ')))}"`, pointsRead('polygon', values), paint, id, role, className)
  }
  /** One primitive of a shape. `box` draws a rectangle as that slab frame. */
  const geometryPiece = (geometry: Geometry, paint: LeafPaint, id: string | undefined, role: SceneRole, className: string | undefined, box?: number): Piece => {
    switch (geometry.kind) {
      case 'rect': return box === undefined ? rectPiece(geometry.x, geometry.y, geometry.width, geometry.height, geometry.rx, geometry.ry, paint, id, role, className)
        : rectPiece(boxes.x[box]!, boxes.y[box]!, boxes.width[box]!, boxes.height[box]!, geometry.rx, geometry.ry, paint, id, role, className)
      case 'circle': { const v = { cx: n(geometry.cx), cy: n(geometry.cy), r: n(geometry.r) }; return piece('circle', ` cx="${formatSvgNumber(v.cx)}" cy="${formatSvgNumber(v.cy)}" r="${formatSvgNumber(v.r)}"`, scalarRead('circle', v), paint, id, role, className) }
      case 'ellipse': { const v = { cx: n(geometry.cx), cy: n(geometry.cy), rx: n(geometry.rx), ry: n(geometry.ry) }; return piece('ellipse', ` cx="${formatSvgNumber(v.cx)}" cy="${formatSvgNumber(v.cy)}" rx="${formatSvgNumber(v.rx)}" ry="${formatSvgNumber(v.ry)}"`, scalarRead('ellipse', v), paint, id, role, className) }
      case 'line': { const v = { x1: n(geometry.x1), y1: n(geometry.y1), x2: n(geometry.x2), y2: n(geometry.y2) }; return piece('line', ` x1="${formatSvgNumber(v.x1)}" y1="${formatSvgNumber(v.y1)}" x2="${formatSvgNumber(v.x2)}" y2="${formatSvgNumber(v.y2)}"`, scalarRead('line', v), paint, id, role, className) }
      case 'polygon': return polygonPiece(geometry.points, paint, id, role, className)
      default: return refuse()
    }
  }
  const shapeMark = (id: string, role: SceneRole, owner: SceneOwner | undefined, only: Piece, transform?: SceneTransform): Mark => {
    const hidden = !shapePaints(only.paint), bounds = hidden ? undefined : only.geometry.paintedBounds(only.paint, transform)
    return { group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg: only.svg, elements: 1, text: false, captured: pay(MARK_UNITS), hidden, ...(bounds ? { bounds } : {}),
      reads: { kind: 'shape', geometry: only.geometry, paint: only.paint, ...(hidden ? {} : { pieceEnvelopes: [bounds] }) },
      ...(transform ? { matrix: transformMatrix(transform) } : {}) }
  }
  /** A source compound as one mark. `fields` are each piece's declared
   * geometry fields, which its signature spells in that order. */
  const compoundMark = (id: string, role: SceneRole, owner: SceneOwner | undefined, pieces: readonly Piece[], fields: readonly (readonly string[])[], summary: MarkPaint): Mark => {
    const paints = pieces.map(each => each.paint), hidden = [summary, ...paints].every(paint => !shapePaints(paint))
    const read = compoundRead(pieces.map(each => each.geometry), fields, paints)
    const bounds = hidden ? undefined : read.paintedBounds(summary, undefined)
    return { group: false, kind: 'shape', id: partId(id, role), role, ...(owner ? { owner } : {}), svg: pieces.map(each => each.svg).join('\n'), elements: pieces.length, text: false, captured: pay(MARK_UNITS), hidden, ...(bounds ? { bounds } : {}),
      reads: { kind: 'shape', geometry: read, paint: summary, childPaints: paints, ...(hidden ? {} : { pieceEnvelopes: pieces.map(each => each.geometry.paintedBounds(each.paint, WORLD)) }) } }
  }
  type ShapeFields = Readonly<{ id: string; role: SceneRole; owner?: SceneOwner; geometry: Geometry; paint: MarkPaint; childPaints?: readonly MarkPaint[]; attributes?: Readonly<{ className?: string }>; transform?: unknown }>
  /** A shape as one mark. A source compound stays one mark, even with one
   * child: its summary paint is the source's, and each piece keeps its own. */
  const shape = (fields: ShapeFields, box?: number): Mark => {
    if (fields.transform) refuse()
    const { id, role, owner, geometry } = fields, className = fields.attributes?.className
    if (geometry.kind !== 'compound') return shapeMark(id, role, owner, geometryPiece(geometry, fields.paint, id, role, className, box))
    const pieces = geometry.children.map((child, at) => geometryPiece(child, fields.childPaints?.[at] ?? fields.paint, at ? undefined : id, role, at ? undefined : className, at ? undefined : box))
    return compoundMark(id, role, owner, pieces, geometry.children.map(child => Object.keys(child)), fields.paint)
  }
  type TextFields = Parameters<DrawingFactory<Token>['text']>[0]
  const text = (fields: TextFields): Mark => {
    const block = fields.block, owner = fields.owner
    if (!block) return refuse()
    // Only a side header's title is turned, about its own anchor as written.
    const turn = fields.transform && { kind: 'rotate' as const, angle: fields.transform.kind === 'rotate' ? fields.transform.angle : refuse(), cx: n(fields.x), cy: n(fields.y) }
    const matrix = turn && directPaintOccurrenceMatrix(undefined, () => turn)
    const { written: paint, attrs: paintAttrs } = paintOf(fields.paint), className = fields.attributes?.className, icon = fields.attributes?.data?.icon
    const family = block.fontFamily ? formatSvgNumericAttribute('font-family', block.fontFamily) : undefined
    const fontSize = formatSvgNumber(block.fontSize), fontWeight = formatSvgNumber(block.fontWeight), spacing = block.letterSpacing !== 0 ? formatSvgNumber(block.letterSpacing) : undefined
    const emissions: PreparedTextEmission[] = []
    const svg = renderMultilineText(block, fields.x, fields.y, block.fontSize,
      `${className ? `class="${esc(className)}" ` : ''}${icon === undefined ? '' : `data-icon="${esc(icon)}" `}text-anchor="${esc(fields.anchor)}"${family === undefined ? '' : ` font-family="${esc(family)}"`} font-size="${fontSize}" font-weight="${fontWeight}"${spacing === undefined ? '' : ` letter-spacing="${spacing}"`}${paintAttrs}${turn ? ` transform="${esc(formatSvgNumericAttribute('transform', serializeTransform(turn)))}"` : ''}${identity(fields.id, fields.role)}`,
      fields.baselineShift ?? 0.35, block.prepared.display === 'literal', emission => { emissions.push(emission) })
    const root = emissions.find(emission => emission.kind === 'root')!, descendants = emissions.some(emission => emission.kind !== 'root')
    const hidden = !textPaints(emissions.some(emission => (!descendants || emission.kind !== 'root') && emission.text.trim() !== ''), paint)
    let bounds: Rectangle | undefined, ownBounds: Rectangle | undefined, gap: string | undefined, unmeasured: Mark['unmeasured']
    if (!hidden) {
      const extent = paintedStrokeExtent(paint, false)
      const local = writtenPreparedTextBounds({ block: root.block, x: Number(root.x), y: Number(root.y!), fontSize: Number(fontSize), fontWeight: Number(fontWeight), fontFamily: family ?? recipe.font, letterSpacing: Number(spacing ?? 0), emissions })
      if (!local) gap = 'Actual written text line/fragment placement is unfinished'
      else {
        unmeasured = local.unmeasured
        if (extent !== undefined) {
          bounds = paintedBox(local.occupied, extent, false, matrix && { kind: 'matrix', a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], e: matrix[4], f: matrix[5] })
          if (matrix) ownBounds = paintedBox(local.occupied, extent, false, undefined)
        }
      }
    }
    textCharacters += block.text.length
    return { group: false, kind: 'text', id: partId(fields.id, fields.role), role: fields.role, ...(owner ? { owner } : {}), svg, elements: 1, text: true, captured: pay(MARK_UNITS), hidden, ...(bounds ? { bounds } : {}),
      reads: { kind: 'text', paint }, costs: { text: block.text }, ...(gap ? { gaps: [gap] } : {}), ...(unmeasured ? { unmeasured } : {}),
      ...(matrix ? { matrix, ...(ownBounds ? { ownBounds } : {}) } : {}) }
  }
  const document = (id: string, role: SceneRole, units = 0): Mark => ({ group: false, kind: 'document', id, role, svg: '', elements: 0, text: false, captured: pay(MARK_UNITS + units), hidden: true, reads: DOCUMENT })
  const group = (open: string, publicId: string | undefined, diagnosticId: string, role: SceneRole, children: Group['children'], inline = false): Group =>
    ({ group: true, open, own: { id: publicId ?? diagnosticId, role }, captured: pay(GROUP_UNITS), inline, children })

  /** A path of one closed literal programme: its tokens are both the written
   * `d` and what the checker replays. */
  const pathPiece = (literal: (write: NodePathLiteralWrite) => void, paint: LeafPaint, id: string | undefined, role: SceneRole): Piece => {
    const tokens: string[] = [], kinds: PieceKind[] = []
    literal((part, kind) => { tokens.push(part); kinds.push(kind) })
    const d = formatSvgNumericAttribute('d', tokens.join(''))
    return piece('path', ` d="${esc(d)}"`, pathRead(d, tokens, kinds), paint, id, role)
  }
  const writtenVertex = (point: Point): Point => ({ x: n(point.x), y: n(point.y) })
  const semanticPiece = (program: SemanticNodePathProgram<Point>, paint: LeafPaint, id: string | undefined): Piece =>
    pathPiece(write => visitSemanticPathRefs(program, writtenVertex, formatSvgNumber, write), paint, id, 'node')
  const semanticPath = (fields: GraphSemanticPathNodeRecipe): Mark => {
    const { id, geometry, paint, childPaints } = fields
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
      shapeMark(path.id, path.role, path.owner, pathPiece(write => imageLandscapePathLiteral(write, formatSvgNumber, at[0].x, at[0].y, at[1].x, at[1].y, at[2].x, at[2].y, at[3].x, at[3].y, at[4].x, at[4].y), path.paint, path.id, path.role))]
    return group(`<g class="flowchart-image-placeholder" data-image-src="${esc(image.source)}" data-image-width="${esc(String(imageFrame.width))}" data-image-height="${esc(String(imageFrame.height))}" data-image-pos="${imageFrame.pos}" data-image-constraint="${imageFrame.constraint}">`,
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
        return shapeMark(fields.id, 'icon', fields.owner, piece('path', ` d="${esc(d)}"`, iconPathRead(d, program), fields.paint, fields.id, 'icon'), pose)
      },
      group: fields => group(`<g class="flowchart-icon" data-icon="${esc(icon.icon)}" transform="translate(${x} ${y}) scale(${scale})">`, undefined, icon.id, 'icon', fields.children, true),
    }, undefined, undefined)
  }

  /** A pool lane's body, band or outline. Its template computes on the layout's
   * own numbers and its `d` is formatted afterwards, unlike every other path. */
  const lanePath = (id: string, role: SceneRole, program: GroupLanePathProgram<GroupLaneFrame, Rectangle>, paint: LeafPaint): Mark => {
    let raw = ''
    const tokens: string[] = [], kinds: PieceKind[] = []
    visitGroupLanePathLiteral(program, (part, kind) => { raw += part; tokens.push(kind === 'number' ? formatSvgNumber(Number(part)) : part); kinds.push(kind) })
    const d = formatSvgNumericAttribute('d', raw)
    return shapeMark(id, role, undefined, piece('path', ` d="${esc(d)}"`, pathRead(d, tokens, kinds), paint, id, role))
  }
  const band = (band: GraphHeaderBandRecipe): Mark => {
    if (band.side !== undefined) return lanePath(band.id, 'group-header', { kind: 'side-band', frame: rectangleFromSize(band.x, band.y, band.width, band.height), radius: band.radius, side: band.side }, band.paint)
    const p = topRoundedRectOperands(band.x, band.y, band.width, band.height, band.radius), x = n(p.x), y = n(p.y), right = n(p.right), bottom = n(p.bottom)
    return shapeMark(band.id, 'group-header', undefined, pathPiece(write => p.r === 0 ? squareHeaderPathLiteral(write, formatSvgNumber, x, y, right, bottom)
      : roundedHeaderPathLiteral(write, formatSvgNumber, x, y, right, bottom, n(p.r), n(p.topStart), n(p.topEnd), n(p.shoulderY)), band.paint, band.id, 'group-header'))
  }

  /** The definition written for a connector's marker. */
  const defined = (marker: MarkerDescriptor | undefined): MarkerDescriptor | undefined => {
    if (!marker) return undefined
    const found = definitions?.markers.get(marker.id)
    if (found?.source !== marker) throw new TypeError('Connector marker does not belong to its definitions')
    return found.written
  }
  type Connector = Readonly<Pick<Mark, 'id' | 'costs' | 'identity' | 'svg' | 'captured' | 'hidden' | 'gaps' | 'markerStart' | 'markerEnd'>> & Readonly<{
    lineStyle: ConnectorPaintRead['lineStyle']; endpoints: ConnectorPaintRead['endpoints']; stroke: ConnectorStroke; markers: ConnectorPaintRead['markers']
    route: Extract<PaintGeometryRead, { kind: 'path' | 'polyline' }>; at: readonly Point[]; contours: readonly ConnectorContourSemantics[]; oriented: boolean; singleCubic?: () => Rectangle | undefined }>
  /** A written connector as one mark: its marker regions and envelope, from
   * the points, stroke and markers it was written with. */
  const connectorMark = ({ lineStyle, endpoints, stroke, markers, route, at, contours, oriented, singleCubic, ...mark }: Connector): Mark => {
    const joins = route.kind === 'path' || at.length !== 2, anchors = { starts: [at[0]!], ends: [at.at(-1)!] }
    const written = { lineStyle, endpoints, stroke, markers, labels: [], route: { closed: false, contours } }
    const regions = mark.hidden || !oriented ? [] : connectorMarkerReadRegions(written, { endpoints: anchors, midpoints: [], geometrySignature: (): never => { throw new TypeError('Known marker orientation must not read a geometry signature') } }, WORLD)
    const bounds = mark.hidden ? undefined : connectorPaintReadBounds(written, { bounds: () => route.bounds(), hasJoins: () => joins, anchors: () => anchors, midpoints: () => [], singleCubic: singleCubic ?? (() => undefined) }, undefined)
    return { ...mark, group: false, kind: 'connector', role: 'edge', elements: 1, text: false, ...(bounds ? { bounds } : {}),
      reads: connectorRead(lineStyle, endpoints, stroke, markers, { geometry: route, closed: false }, joins, regions) }
  }
  const connector = (r: GraphConnectorRecipe, label: string | undefined, anchored: boolean): Mark => {
    const { geometry, stroke: authored, markers: resources } = r, invisible = r.style === 'invisible'
    if (authored) {
      if (safeCssPaint(authored.color) === undefined || cssPixelLength(authored.width) === undefined || cssPixelLength(authored.width)! < 0) refuse()
      if (authored.dash !== undefined && !/^(?:4 4|8 4)$/.test(authored.dash)) refuse()
    }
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
    const at: Point[] = [], store = (point: Point): number => at.push(invisible ? { x: point.x, y: point.y } : { x: n(point.x), y: n(point.y) }) - 1
    let read: Extract<PaintGeometryRead, { kind: 'path' | 'polyline' }>, value: string, contours: readonly ConnectorContourSemantics[], path: GraphConnectorPathLiteral | undefined
    if (commands) {
      longestPath = Math.max(longestPath, (commands.segments.length + 1) * COMMAND_CHARACTERS)
      visitProjectedConnectorPoints(commands.start, commands.segments, () => { samples++; return true }, 0.5)
      const supplied = connectorPathContours(commands.start, commands.segments)
      const derived = supplied.every(contour => contour.startTangent && contour.endTangent) ? undefined : chord(sampled())
      declared = supplied.map((contour, index) => ({ startTangent: contour.startTangent ?? (index === 0 ? derived?.startTangent : undefined), endTangent: contour.endTangent ?? (index === 0 ? derived?.endTangent : undefined) }))
      path = { syntax: commands.syntax as 'rounded' | 'cubic', start: store(commands.start), commands: commands.segments.map(segment => segment.kind === 'line' ? { kind: 'line', end: store(segment.end) }
        : segment.kind === 'quadratic' ? { kind: 'quadratic', control: store(segment.control), end: store(segment.end) }
          : { kind: 'cubic', control1: store(segment.control1), control2: store(segment.control2), end: store(segment.end) }) }
      const tokens: string[] = [], kinds: PieceKind[] = [], write: NodePathLiteralWrite = (part, kind) => { tokens.push(part); kinds.push(kind) }
      visitGraphConnectorPathLiteral(path, (index, delimiter) => { write(formatSvgNumber(at[index]!.x), 'number'); write(delimiter, 'separator'); write(formatSvgNumber(at[index]!.y), 'number') }, write)
      value = formatSvgNumericAttribute('d', tokens.join(''))
      read = pathRead(value, tokens, kinds)
      const segments = path.commands.map((command): ConnectorPathProjectionSegment => command.kind === 'line' ? { kind: 'line', end: at[command.end]! }
        : command.kind === 'quadratic' ? { kind: 'quadratic', control: at[command.control]!, end: at[command.end]! }
          : { kind: 'cubic', control1: at[command.control1]!, control2: at[command.control2]!, end: at[command.end]! })
      contours = connectorPathContours(at[path.start]!, segments)
    } else {
      if (geometry.kind !== 'polyline') return refuse()
      for (const point of geometry.points) store(point)
      samples = at.length
      value = formatSvgNumericAttribute('points', at.map(point => `${formatSvgNumber(point.x)},${formatSvgNumber(point.y)}`).join(' '))
      read = pointsRead('polyline', at)
      const contour = chord(invisible ? geometry.points.map(writtenPoint) : at)
      contours = contour ? [contour] : []
      declared = contours
    }
    const captured = pay(MARK_UNITS + ROUTE_POINT_UNITS * samples)
    points += CONNECTOR_POINTS + declared.length * CONTOUR_POINTS + (label ? 1 : 0) + markerPoints(resources?.start) + markerPoints(resources?.end) + samples
    // Sanitizing a label replaces characters one for one or two for one.
    if (label) textCharacters += label.length
    if (commands ? commands.segments.length > 0 : at.length > 1) contours = zeroLengthDirection(contours, at)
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
      stroke = { color: paint.text, width, ...(dash === undefined ? {} : { dash: { array: dash } }), lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false }
      const accessibility = relationAccessibility({ id: r.publicId, role: 'edge', from: r.from, to: r.to }, r.accessibleLabel, r.direction)!
      svg = `<${commands ? 'path' : 'polyline'} class="${esc(['edge', ...r.classNames].join(' '))}" data-style="${esc(r.style)}" data-arrow-start="${r.hasArrowStart}" data-arrow-end="${r.hasArrowEnd}"`
        + (r.hasArrowStart ? ` data-marker-start="${esc(r.startMarker!)}"` : '') + (r.hasArrowEnd ? ` data-marker-end="${esc(r.endMarker!)}"` : '')
        + (r.label ? ` data-label="${esc(r.label)}"` : '') + (r.curve ? ` data-curve="${esc(r.curve)}"` : '') + (r.animation ? ` data-animate="true" data-animation="${esc(r.animation)}"` : '')
        + ` ${commands ? 'd' : 'points'}="${esc(value)}" fill="${colour('none').attr}" stroke="${paint.attr}" stroke-width="${esc(width)}"` + (dash === undefined ? '' : ` stroke-dasharray="${esc(dash)}"`)
        + (start ? ` marker-start="${esc(`url(#${start.id})`)}"` : '') + (end ? ` marker-end="${esc(`url(#${end.id})`)}"` : '')
        + ` data-relationship="flowchart-edge" data-direction="${esc(r.direction)}" data-id="${esc(r.publicId)}" data-role="edge" data-from="${esc(r.from)}" data-to="${esc(r.to)}"`
        + ` role="${esc(accessibility.role)}" aria-roledescription="${esc(accessibility.roleDescription)}" aria-label="${esc(accessibility.label)}" />`
    }
    return connectorMark({ id: r.id, identity: { id: r.publicId, role: 'edge' }, svg, captured, hidden: invisible, ...(gaps.length ? { gaps } : {}), costs: { ...(label ? { text: label } : {}), samples, contours: declared, anchored },
      ...(resources?.start ? { markerStart: resources.start } : {}), ...(resources?.end ? { markerEnd: resources.end } : {}),
      lineStyle: lineStyle(r.style), endpoints, stroke, markers, route: read, at, contours, oriented: !unknownOrientation,
      singleCubic() {
        const only = path?.commands.length === 1 ? path.commands[0] : undefined
        return only?.kind === 'cubic' ? ribbonCubicPointBounds(at[path!.start]!, at[only.control1]!, at[only.control2]!, at[only.end]!, Number.parseFloat(String(stroke.width)) / 2) : undefined
      } })
  }

  /** An attached State note's dashed leader, from its target to the note. */
  const leader = (r: GraphStateNoteLeaderRecipe): Mark => {
    if (r.points.length < 2) throw new TypeError('Invalid actual note-owned leader')
    const at = r.points.map(writtenVertex), contour = chord(r.points.map(writtenPoint)), written = chord(at)
    const captured = pay(MARK_UNITS + ROUTE_POINT_UNITS * at.length)
    points += CONNECTOR_POINTS + (contour ? CONTOUR_POINTS : 0) + at.length
    const paint = colour(r.paint.stroke), width = formatSvgNumericAttribute('stroke-width', r.paint.strokeWidth), dash = r.paint.strokeDasharray
    const accessibility = relationAccessibility({ id: r.id, role: 'edge', from: r.from, to: r.to })!
    const id = partId(r.id, 'edge')
    return connectorMark({ id, captured, hidden: false, lineStyle: 'dashed', costs: { samples: at.length, contours: contour ? [contour] : [] },
      svg: `<polyline class="state-note-connector" points="${esc(formatSvgNumericAttribute('points', at.map(point => `${formatSvgNumber(point.x)},${formatSvgNumber(point.y)}`).join(' ')))}" fill="${colour('none').attr}" stroke="${paint.attr}" stroke-width="${esc(width)}" stroke-dasharray="${dash}"`
        + ` data-relationship="edge" data-direction="${r.from === r.to ? 'self' : 'undirected'}" data-id="${esc(id)}" data-role="edge" data-from="${esc(r.from)}" data-to="${esc(r.to)}"`
        + ` role="${esc(accessibility.role)}" aria-roledescription="${esc(accessibility.roleDescription)}" aria-label="${esc(accessibility.label)}" />`,
      endpoints: { from: r.from, to: r.to, start: { owner: { id: r.from, role: r.targetRole } }, end: { owner: { id: r.to, role: 'note' } } },
      stroke: { color: paint.text, width, dash: { array: dash }, lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, nonScaling: false },
      markers: { mid: [] }, route: pointsRead('polyline', at), at, contours: zeroLengthDirection(written ? [written] : [], at), oriented: true })
  }

  const marks: BasaltMarks<Token> = {
    graphDocumentOpen: () => document('prelude', 'prelude'),
    graphMarkerDefinitions({ id, markerResources, colors: palette }) {
      if (definitions || id !== 'defs') refuse()
      for (const marker of markerResources) points += markerPoints(marker)
      definitions = writeMarkerDefinitions(markerResources, palette, prefix, colors)
      return { ...document('defs', 'defs', MARKER_UNITS * markerResources.length), svg: definitions.svg, elements: 1, definitions }
    },
    documentClose: () => document('svg-close', 'chrome'),
    shape: fields => shape(fields as ShapeFields),
    text: fields => text(fields),
    graphNodeGroup(r) {
      // The parser's own rule for a link; a control character in one is escaped.
      if (r.href && !/^(?:https?:|mailto:)/i.test(r.href)) throw new TypeError('Graph node interaction must be a safe inert href')
      return group(`<g class="${esc(r.className)}" data-id="${esc(r.publicId)}" data-label="${esc(sanitizeDisplayLines(r.label))}" data-shape="${esc(r.shape)}"${r.semanticShape ? ` data-semantic-shape="${esc(r.semanticShape)}"` : ''}${r.href ? ` data-href="${esc(r.href)}" role="link" tabindex="0"` : ''}${r.floatingNoteId !== undefined ? ` data-floating-note-id="${esc(r.floatingNoteId)}"` : ''} data-role="${r.role}">`,
        r.publicId, r.id, 'node', r.children)
    },
    graphSubgraphGroup(r) {
      return group(`<g class="${r.kind}" data-id="${esc(r.publicId)}"${r.kind === 'subgraph' ? ` data-region="subgraph" data-label="${esc(sanitizeDisplayLines(r.label!))}"` : ''}${r.parentId ? ` data-parent-id="${esc(r.parentId)}"` : ''} data-role="group">`,
        r.publicId, r.id, 'group', r.children)
    },
    graphEdgeLabelGroup(r) {
      return group(`<g class="edge-label" data-from="${esc(r.from)}" data-to="${esc(r.to)}" data-label="${esc(sanitizeDisplayLines(r.label))}">`, undefined, r.id, 'edge-label', r.children)
    },
    graphStateNoteGroup: r => group(`<g class="state-note" data-id="${esc(r.publicId)}" data-target="${esc(r.target)}" data-side="${r.side}" data-role="note">`, r.publicId, r.id, 'note', r.children),
    graphHeaderBand: band,
    graphConnector: refuse, connector: refuse, group: refuse, pathArtwork: refuse, documentOpen: refuse, documentContent: refuse, documentText: refuse, definitions: refuse,
  }
  const frame = (at: number) => ({ x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]! })
  const rectangles: GraphRectangleNodeFactory<Token, number> = { frame, rectangle: (_marks, at, fields) => shapeMark(fields.id, fields.role, undefined, rectPiece(boxes.x[at]!, boxes.y[at]!, boxes.width[at]!, boxes.height[at]!, fields.rx, fields.ry, fields.paint, fields.id, fields.role)) }
  const diamonds: GraphDiamondNodeFactory<Token, number> = { frame, diamond: (_marks, _at, fields) => { if (fields.vertices.length !== 4) refuse(); return shapeMark(fields.id, 'node', undefined, polygonPiece(fields.vertices, fields.paint, fields.id, 'node')) } }
  const numerics: GraphNumericNodeFactory<Token, number> = { frame, outline: (_marks, at, fields, sourceBody) => shape(fields, sourceBody === 'full-frame' ? at : undefined) }
  const paths: GraphSemanticPathNodeFactory<Token, number> = { frame, path: (_marks, _at, fields) => semanticPath(fields) }
  const media = { frame, body: numerics.outline, path: paths.path }
  const images: GraphImageNodeFactory<Token, number> = { ...media, placeholder }, icons: GraphIconFallbackNodeFactory<Token, number> = { ...media, fallback: (_marks, _at, fields) => text(fields) }, knownIcons: GraphKnownIconNodeFactory<Token, number> = { ...media, artwork }
  const row = (reference: number) => native.groups[reference] ?? refuse()
  const groups: GraphGroupDrawingFactory<Token, number> = {
    metadata: reference => row(reference).metadata, frame: reference => frame(row(reference).box), children: reference => row(reference).children,
    header(reference, style) { const metadata = row(reference).metadata; return graphGroupHeader({ ...frame(row(reference).box), label: metadata.label, labelBlock: metadata.labelBlock, headerHeight: metadata.headerHeight, sideHeader: metadata.sideHeader }, style) },
    shape: (_marks, reference, fields, sourceBody, path) => path ? lanePath(fields.id, fields.role, mapGroupLanePathProgram(path, each => rectangleFromSize(each.x, each.y, each.width, each.height), each => each), fields.paint) : shape(fields as ShapeFields, sourceBody === 'full-frame' ? row(reference).box : undefined),
    text: (_marks, _reference, fields) => text(fields),
    band: (_marks, _reference, recipe) => band(recipe),
  }
  const note = (reference: number) => native.notes[reference] ?? refuse()
  const pathPoints = (path: number): Array<{ x: number; y: number }> => {
    const start = slab.paths.pointStart[path]!, count = slab.paths.pointCount[path]!, out: Array<{ x: number; y: number }> = []
    for (let at = start; at < start + count; at++) out.push(native.source.point(at))
    return out
  }
  const notes: RouteDrawingFactories<Token>['notes'] = {
    metadata: reference => note(reference).metadata, frame: reference => frame(note(reference).box),
    anchor: reference => { const at = native.noteInputs.notes[reference]!.textAnchor; return at === undefined ? refuse() : native.source.point(at) },
    connection: reference => { const path = native.noteInputs.notes[reference]!.leader; return path === undefined ? undefined : { points: pathPoints(path), role: note(reference).targetKind } },
    shape: (_marks, _reference, fields) => shape(fields as ShapeFields), text: (_marks, _reference, fields) => text(fields), leader: (_marks, _reference, recipe) => leader(recipe),
  }
  const edges: ConnectorSource<Token> = {
    metadata: reference => native.edges[reference]?.metadata ?? refuse(),
    points: reference => pathPoints(native.source.edges[reference]!.path),
    sourcePoint() {},
    anchor: reference => { const label = native.source.edges[reference]!.label; return label === undefined ? undefined : native.source.point(label) },
    block: reference => native.source.edges[reference]?.labelBlock,
    connector: (_marks, reference, recipe) => connector(recipe, native.edges[reference]!.metadata.label, native.source.edges[reference]!.label !== undefined),
    text: (_marks, _reference, fields) => text(fields),
  }
  const parts = lowerRouteRectangleDrawing<Token>(marks, { rectangles, diamonds, numerics, paths, images, icons, knownIcons, groups, notes, edges, title: text }, native)
  if (!definitions) return refuse()
  const defs = definitions

  // The one walk: bytes in draw order, and each mark's paint record.
  const recorder = createReadPaintRecorder(header), chunks: SvgDocumentChunk[] = []
  const gaps: Array<Readonly<{ id: string; message: string }>> = [], unmeasured: UnmeasuredPaintText[] = []
  let plain = '', elements = 0, occurrences = 0, depth = 0, deepest = 0
  // The canvas joined with every unconditional painted envelope.
  let x0 = 0, y0 = 0, x1 = header.width, y1 = header.height, enclosed = true
  const visit = (node: Token, key: string, indent: number, ancestors: readonly SceneOwner[], conditional: boolean, inline = false): void => {
    const pad = inline ? '' : '\n' + ' '.repeat(indent)
    if (node.group) {
      plain += pad + node.open
      elements += 2
      deepest = Math.max(deepest, ++depth)
      const inner = [...ancestors, node.own], within = conditional || !node.captured, children = node.children
      for (let at = 0; at < children.length; at++) visit(children[at]!.node, `${key}.${at}`, indent + children[at]!.indent, inner, within, node.inline)
      depth--
      plain += (node.inline ? '' : pad) + '</g>'
      return
    }
    occurrences++
    elements += node.elements
    if (node.gaps) for (const message of node.gaps) gaps.push({ id: node.id, message })
    if (node.unmeasured) unmeasured.push({ id: node.id, ...node.unmeasured })
    const owner = node.owner ?? ancestors.at(-1) ?? node.identity ?? node
    const has = !node.hidden && measured(node.bounds)
    recorder.read({ key, id: node.id, role: node.role, kind: node.kind, owner: { id: owner.id, role: owner.role }, ancestors, coverage: node.hidden ? 'non-painting' : has ? 'measured' : 'unmeasured',
      ...(has ? { bounds: node.bounds } : {}), ...(!node.hidden && !has ? { reason: 'missing-paint-geometry' } : {}), ...(conditional || !node.captured ? { visibility: 'conditional' as const } : {}),
      ...(node.kind === 'text' ? { text: { measurement: 'prepared' as const } } : {}) }, node.reads, node.matrix ?? IDENTITY, !node.matrix, node.ownBounds && (() => node.ownBounds))
    if (!conditional && node.captured) {
      if (has) { const { x, y, right, bottom } = node.bounds!; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, right); y1 = Math.max(y1, bottom) }
      else if (!node.hidden) enclosed = false
    }
    if (node.elements === 0) return
    const svg = indent && node.svg.includes('\n') ? node.svg.replace(/\n/g, pad) : node.svg
    if (node.text && compact) { chunks.push({ kind: 'plain', value: plain + pad }, { kind: 'text', value: svg }); plain = '' } else plain += pad + svg
  }
  const backdrop = request.appearance.styled && request.appearance.style !== undefined && !recipe.transparent
  if (backdrop) plain += `\n<rect width="${n(recipe.width)}" height="${n(recipe.height)}" fill="${esc(colors.attribute('var(--bg)') ?? 'var(--bg)')}" data-backdrop="page" />`
  for (let at = 0; at < parts.length; at++) visit(parts[at]!, `scene.${at}`, 0, NO_ANCESTORS, false)
  chunks.push({ kind: 'plain', value: plain + '\n</svg>' })
  const inspection = recorder.finish()
  retainUnmeasuredPaintText(inspection, unmeasured)
  retainDirectPaintReadEmission(inspection, { operations: work.operations, exhausted: work.exhausted, uncertain: work.exhausted, header })

  // The viewBox: the canvas joined with every painted envelope, unless some
  // unconditional paint is unmeasured.
  const decision = enclosed ? paintViewportFromExtrema(header.width, header.height, x0, y0, x1, y1) : undefined
  const policy: WrittenGraphDocument['viewport'] | undefined = decision && { expanded: decision.repaired, viewport: decision.viewport }
  const viewBox = policy ? [policy.viewport.x, policy.viewport.y, policy.viewport.width, policy.viewport.height].map(formatSvgNumber).join(' ') : shell.attributes.viewBox
  const budget = createFinalSvgByteBudget('style-scoped SVG output')
  const written = writeSvgDocument({ ...shell.attributes, viewBox, style: colors.css(shell.attributes.style), css: colors.css(shell.css), viewport: policy },
    chunks, { idPrefix: prefix, compact, title, description }, budget.start)

  // Each labelled node's label box and the frame it must stay in.
  const labels: Array<readonly [string, ReturnType<typeof retainedLabelGeometry>['labelBounds'], ReturnType<typeof retainedLabelGeometry>['labelContainer']]> = []
  const labelFrame = (node: RouteRectangleDrawing['nodes'][number]) => ({ ...frame(node.box), shape: node.metadata.shape, semanticShape: node.metadata.semanticShape, borders: node.metadata.borders, inlineStyle: node.metadata.inlineStyle })
  for (const node of native.nodes) {
    if (!node.metadata.label.trim()) continue
    const at = projectedNodeLabelPoint({ nodeFrame: labelFrame, nodeBlock: each => each.metadata.labelBlock, image: each => each.metadata.image, icon: each => each.metadata.icon, imageFrame: each => each.metadata.imageFrame }, node)
    const fields = retainedLabelGeometry(node.metadata.labelBlock, at.x, at.y, labelFrame(node))
    labels.push([node.metadata.id, fields.labelBounds, fields.labelContainer])
  }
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
  return { svg: written.svg, request, compact, admitPrecompact: budget.assert, finalHeader, header,
    viewport: { expanded: policy?.expanded ?? false, viewport: { x: policy ? n(policy.viewport.x) : 0, y: policy ? n(policy.viewport.y) : 0, width: n(policy?.viewport.width ?? recipe.width), height: n(policy?.viewport.height ?? recipe.height) } },
    inspection, gaps, labels: labelVisitor(labels), shadow: !!recipe.colors.shadow, bound }
}

/** The checked paint, then the refusal and security the finished bytes pass
 * before they are returned. */
export function withWrittenGraphSvgPaint<T>(output: WrittenGraphDocument, layout: Readonly<{ uncertifiedLayout?: PaintLayoutCertification['geometry']; layoutCost?: PaintLayoutCertification['layoutCost'] }> | undefined,
  use: (paint: PaintLayoutCertification, secure: () => FinishedGraphSvg) => T): T {
  const request = output.request
  validateDirectSceneHeader(output.finalHeader)
  const paint = composeGeometryCertification(certifyWrittenGraphPaint(output), layout?.uncertifiedLayout, layout?.layoutCost)
  return use(paint, () => {
    if (paintCertificationRefuses(request, paint)) throw new PaintLayoutCertificationError(paint)
    output.admitPrecompact()
    if (output.compact) assertFinalSvgByteBudget(output.svg, 'compacted SVG output')
    return secureFinalGraphicalSvg(request, output.svg)
  })
}

function lineStyle(style: GraphConnectorRecipe['style']): 'solid' | 'dotted' | 'thick' | 'invisible' { return style === 'dotted' || style === 'thick' || style === 'invisible' ? style : 'solid' }
function labelVisitor(labels: readonly (readonly [string, Parameters<Parameters<PaintLabelVisitor>[0]>[1], Parameters<Parameters<PaintLabelVisitor>[0]>[2]])[]): PaintLabelVisitor {
  return visit => { for (const label of labels) visit(label[0], label[1], label[2]) }
}
