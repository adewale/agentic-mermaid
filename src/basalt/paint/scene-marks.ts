// Basalt's paint programs drawn with the Scene's own mark constructors, for
// every output that needs a Scene or its direct drawing (layout JSON, verify,
// strict safety, sketch looks, the resolved Scene). The programs and the rows
// they read are the SVG writer's, and so are the group tags, which the
// constructors take as text; only the marks differ.
import { graphMarkerDefinitions } from '../../graph-edge-drawing.ts'
import { connectorPolylineGeometry, projectConnectorPath } from '../../scene/connector-path-projection.ts'
import { connectorPathContours, type ConnectorPathCommands, type ConnectorPathProjectionSegment } from '../../scene/connector-geometry.ts'
import { writtenPoint } from '../../scene/marks.ts'
import { formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { serializeConnectorPathCommands } from '../../scene/rounded-connector-path.ts'
import { calculatePathMidpoint } from '../../layout/geometry.ts'
import type { DrawingDocument, DrawingFactory, GraphConnectorRecipe, GraphConnectorSourceProgram, GraphEdgeDrawingMetadata, GraphGroupDrawingFactory, GraphHeaderBandRecipe, GraphImageNodeFactory, GraphKnownIconNodeFactory, GraphStateNoteLeaderRecipe } from '../../scene/drawing.ts'
import type { ConnectorContourSemantics, ConnectorLabelDescriptor, Geometry, MarkAttributes, MarkPaint } from '../../scene/ir.ts'
import { prepareDisplayText, resolveLabelContent } from '../../shared/display-text.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import { collectNodePathLiteral, imageLandscapePathLiteral, rawNodePathNumber } from '../../scene/node-path-literals.ts'
import { documentStackGeometry, pathGeometry } from '../../scene/path-geometry-fields.ts'
import { sideRoundedRectPath, topRoundedRectPath } from '../../scene/rounded-rect-paths.ts'
import { iconPathLiteral } from '../../shared/curated-icon-programs.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import { buildStyleBlock, svgOpenTag } from '../../theme.ts'
import type { Point } from '../../types.ts'
import { visitSemanticPathRefs } from '../svg/semantic-path.ts'
import { edgeLabelGroupTag, iconGroupTag, imageGroupTag, nodeGroupTag, stateNoteGroupTag, subgraphGroupTag } from '../svg/group-tags.ts'
import { lowerRouteRectangleDrawing, partNames, routeDrawingReads, type RouteDrawingFactories, type RouteRectangleDrawing } from '../svg/route-graph-source.ts'
import { connectorLabelId, type ConnectorSource } from './connectors.ts'
import { refuse, type BasaltMarks } from './marks.ts'
import { sceneAttribute } from '../svg/written-attributes.ts'
import { noteLeaderFields } from './notes.ts'
import { writtenMarker } from './markers.ts'

/** The typed graph calls over the plain mark constructors. */
function sceneMarks<T>(marks: DrawingFactory<T>): BasaltMarks<T> {
  return { ...marks,
    graphDocumentOpen: header => marks.documentOpen(header, svgOpenTag(header.width, header.height, header.colors, header.transparent) + '\n' + buildStyleBlock(header.font, false, header.colors.shadow, header.colors.embedFontImport)),
    graphMarkerDefinitions: ({ markerResources, colors }) => graphMarkerDefinitions(marks, markerResources, colors),
    graphNodeGroup: r => marks.group({ id: r.id, role: r.role, close: '</g>', children: [...r.children], channels: r.channels, open: nodeGroupTag(r, undefined, sceneAttribute) }),
    graphSubgraphGroup: r => marks.group({ id: r.id, role: 'group', close: '</g>', children: [...r.children], open: subgraphGroupTag(r, undefined, sceneAttribute) }),
    graphEdgeLabelGroup: r => marks.group({ id: r.id, role: 'edge-label', owner: { id: r.connectorId, role: 'edge' }, close: '</g>', children: [...r.children], open: edgeLabelGroupTag(r, sceneAttribute) }),
    graphHeaderBand: r => band(marks, r),
    graphStateNoteGroup: r => marks.group({ id: r.id, role: 'note', close: '</g>', children: [...r.children], open: stateNoteGroupTag(r, undefined, sceneAttribute) }),
    graphConnector: refuse,
  }
}
function band<T>(marks: DrawingFactory<T>, r: GraphHeaderBandRecipe): T {
  const d = r.side ? sideRoundedRectPath(r.x, r.y, r.width, r.height, r.radius, r.side) : topRoundedRectPath(r.x, r.y, r.width, r.height, r.radius)
  return marks.shape({ id: r.id, role: 'group-header', geometry: pathGeometry(d), paint: r.paint })
}
/** The geometry a field program writes, with its fields in the program's order. */
function geometryOf<G extends Geometry>(program: (write: (key: PropertyKey, value: unknown) => void) => void): G {
  const geometry: Record<PropertyKey, unknown> = {}
  program((key, value) => { geometry[key] = value })
  return geometry as unknown as G
}
const semanticPath = (program: SemanticNodePathProgram<Readonly<Point>>) => pathGeometry(collectNodePathLiteral(write => visitSemanticPathRefs(program, point => point, rawNodePathNumber, write)))

/** A connector's Scene fields: the recipe the writer draws, with the
 * semantics only a Scene carries (endpoints, relationship, route ownership
 * and the companion label's descriptor). */
function sceneConnectorFields(recipe: GraphConnectorRecipe, edge: GraphEdgeDrawingMetadata, points: readonly Point[], anchor: Point | undefined, style: ResolvedRenderStyle): GraphConnectorSourceProgram {
  const lineStyle = edge.style === 'dotted' || edge.style === 'thick' || edge.style === 'invisible' ? edge.style : 'solid'
  const labelPlan = edge.label ? prepareDisplayText(resolveLabelContent(edge.label, edge.labelContent)) : undefined
  const labelAnchor = edge.label ? anchor ?? calculatePathMidpoint([...points]) : undefined
  const labels = (): readonly ConnectorLabelDescriptor[] => edge.label ? [{
    id: `${recipe.id}:label`, text: edge.label, textContent: { value: edge.label, prepared: labelPlan! }, anchor: labelAnchor!,
    paint: { fill: style.edgeTextColor ?? 'var(--_text-sec)' }, fontSize: style.edgeLabelFontSize, textAnchor: 'middle',
    visual: { kind: 'companion', markId: `${connectorLabelId(recipe.id)}:text` },
  }] : []
  const classNames = recipe.classNames ?? []
  // Each source program call reads fresh semantic fields.
  const semantics = () => ({
    identity: { id: recipe.publicId, ...(classNames.length ? { classNames } : {}) },
    endpoints: { from: recipe.from, to: recipe.to },
    relationship: { kind: 'flowchart-edge', direction: recipe.direction },
    route: { ownership: 'layout', bendRadius: style.edgeBendRadius, labelAnchors: anchor ? [anchor] : [] },
    labels: labels(),
  } as const)
  if (!recipe.stroke) return geometry => ({ id: recipe.id, role: 'edge', geometry, lineStyle: 'invisible', paint: {}, ...semantics() })
  const { color, width, dash } = recipe.stroke, start = recipe.markers?.start && writtenMarker(recipe.markers.start), end = recipe.markers?.end && writtenMarker(recipe.markers.end)
  const paint = writtenStroke({ stroke: color, strokeWidth: width, ...(dash ? { strokeDasharray: dash } : {}) })
  const attributes: MarkAttributes = {
    className: ['edge', ...classNames].join(' '),
    data: {
      style: edge.style, 'arrow-start': String(edge.hasArrowStart), 'arrow-end': String(edge.hasArrowEnd),
      ...(recipe.startMarker ? { 'marker-start': recipe.startMarker } : {}),
      ...(recipe.endMarker ? { 'marker-end': recipe.endMarker } : {}),
      ...(recipe.label ? { label: recipe.label } : {}),
      ...(recipe.curve ? { curve: recipe.curve } : {}),
      ...(recipe.animation ? { animate: 'true', animation: recipe.animation } : {}),
    },
  }
  return (geometry, contours) => {
    const fields = semantics()
    return { id: recipe.id, role: 'edge', geometry, lineStyle, paint,
      markers: { ...(start ? { start } : {}), mid: [], ...(end ? { end } : {}) },
      ...fields, ...(contours ? { route: { ...fields.route, contours } } : {}), attributes }
  }
}

/** A stroke's width and dash as the writer spells them. */
function writtenStroke(paint: MarkPaint): MarkPaint {
  const { strokeWidth, strokeDasharray } = paint
  return { ...paint, ...(strokeWidth !== undefined ? { strokeWidth: formatSvgNumericAttribute('stroke-width', strokeWidth) } : {}),
    ...(strokeDasharray !== undefined ? { strokeDasharray: formatSvgNumericAttribute('stroke-dasharray', strokeDasharray) } : {}) }
}
/** A written route's endpoint directions, from its written operands: SVG
 * turns a marker along the path it draws, which is the source's only when
 * the spelled operands agree. A written route of zero length is turned along
 * positive x (https://www.w3.org/TR/SVG2/paths.html#PathDirectionality); one
 * whose source had no direction either keeps none, as an unknown orientation. */
function writtenContours(commands: ConnectorPathCommands, source: readonly ConnectorContourSemantics[]): readonly ConnectorContourSemantics[] {
  const segments = commands.segments.map((segment): ConnectorPathProjectionSegment => segment.kind === 'line' ? { kind: 'line', end: writtenPoint(segment.end) }
    : segment.kind === 'quadratic' ? { kind: 'quadratic', control: writtenPoint(segment.control), end: writtenPoint(segment.end) }
      : { kind: 'cubic', control1: writtenPoint(segment.control1), control2: writtenPoint(segment.control2), end: writtenPoint(segment.end) })
  return connectorPathContours(writtenPoint(commands.start), segments).map((contour, index) => {
    const was = source[index]
    if (!was || contour.startTangent || contour.endTangent || !was.startTangent && !was.endTangent) return contour
    return { ...contour, ...(was.startTangent ? { startTangent: { x: 1, y: 0 } } : {}), ...(was.endTangent ? { endTangent: { x: 1, y: 0 } } : {}) }
  })
}

/** One edge's connector as the Scene draws it: its stroke, markers and
 * marker directions are the SVG's written ones. The SVG writer draws its
 * record of the connector with this function too, through a factory that
 * spells the colours and marker ids as its document does, so verify's Scene
 * and the writer hold one connector. */
export function routeSceneConnector<T>(marks: Pick<DrawingFactory<T>, 'connector'>, edges: ReturnType<typeof routeDrawingReads>['edges'], style: ResolvedRenderStyle, reference: number, recipe: GraphConnectorRecipe): T {
  const fields = sceneConnectorFields(recipe, edges.metadata(reference), edges.points(reference), edges.anchor(reference), style)
  const { geometry } = recipe
  if (geometry.kind === 'polyline') return marks.connector(fields(connectorPolylineGeometry(geometry.points)))
  const { commands } = geometry, projected = projectConnectorPath(serializeConnectorPathCommands(commands), commands.start, commands.segments)
  return marks.connector(fields(projected.geometry, writtenContours(commands, projected.contours)))
}

/** A State note's leader as the Scene draws it, for the Scene and the writer alike. */
export function routeSceneLeader<T>(marks: Pick<DrawingFactory<T>, 'connector'>, recipe: GraphStateNoteLeaderRecipe): T {
  const fields = noteLeaderFields(recipe, connectorPolylineGeometry(recipe.points))
  return marks.connector({ ...fields, paint: writtenStroke(fields.paint) })
}

/** Draw prepared rows with the Scene's marks. */
export function drawRouteScene<T>(plain: DrawingFactory<T>, native: RouteRectangleDrawing): DrawingDocument<T> {
  // A part takes the writer's name for it, in the drawing and in every report.
  const partId = partNames(native), marks: DrawingFactory<T> = partId ? { ...plain,
    shape: fields => plain.shape({ ...fields, id: partId(fields.id, fields.role) }), text: fields => plain.text({ ...fields, id: partId(fields.id, fields.role) }) } : plain
  const reads = routeDrawingReads(native), { frame } = reads
  const body: GraphImageNodeFactory<T, number>['body'] = (marks, _at, fields) => marks.shape(fields)
  const path: GraphImageNodeFactory<T, number>['path'] = (marks, _at, { id, role, geometry, paint, childPaints }) => marks.shape({ id, role, paint, ...(childPaints ? { childPaints } : {}),
    geometry: geometry.kind === 'document-stack-paths' ? documentStackGeometry([semanticPath(geometry.sheets[0]), semanticPath(geometry.sheets[1]), semanticPath(geometry.sheets[2])]) : semanticPath(geometry) })
  const placeholder: GraphImageNodeFactory<T, number>['placeholder'] = (marks, _at, { id, source, imageFrame, landscape }, program) => {
    const [frameFields, sunFields, landscapeFields] = program.children, [a, b, c, d, e] = landscape
    const frameShape = frameFields(geometryOf<Extract<Geometry, { kind: 'rect' }>>(program.frameGeometry))
    return marks.group({ id, role: 'icon', owner: frameShape.owner, close: '</g>', join: '', open: imageGroupTag(source, imageFrame, sceneAttribute),
      children: [
        marks.shape(frameShape),
        marks.shape(sunFields(geometryOf<Extract<Geometry, { kind: 'circle' }>>(program.sunGeometry))),
        marks.shape(landscapeFields(pathGeometry(collectNodePathLiteral(write => imageLandscapePathLiteral(write, String, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y, e.x, e.y))))),
      ].map(node => ({ indent: 0, node })) })
  }
  const artwork: GraphKnownIconNodeFactory<T, number>['artwork'] = (marks, _at, { icon, x, y, scale }, program) => program({
    shape: ({ geometry, ...fields }) => marks.shape({ ...fields, geometry: pathGeometry(iconPathLiteral(geometry.d)) }),
    group: fields => marks.group(fields),
  }, iconGroupTag(icon, x, y, scale, sceneAttribute), '</g>')
  const groups: GraphGroupDrawingFactory<T, number> = { ...reads.groups, shape: (marks, _at, fields) => marks.shape(fields), text: (marks, _at, fields) => marks.text(fields), band: (marks, _at, recipe) => band(marks, recipe) }
  const style = native.appearance.style
  const edges: ConnectorSource<T> = { ...reads.edges, text: (marks, _at, fields) => marks.text(fields),
    connector: (reference, recipe) => routeSceneConnector(marks, reads.edges, style, reference, recipe) }
  const factories: RouteDrawingFactories<T> = {
    rectangles: { frame, rectangle: (marks, _at, { id, role, paint }, geometry) => marks.shape({ id, role, geometry: geometryOf<Extract<Geometry, { kind: 'rect' }>>(geometry), paint }) },
    diamonds: { frame, diamond: (marks, _at, { id, role, paint }, geometry) => marks.shape({ id, role, geometry: geometryOf<Extract<Geometry, { kind: 'polygon' }>>(geometry), paint }) },
    numerics: { frame, outline: body }, paths: { frame, path }, images: { frame, body, path, placeholder },
    icons: { frame, body, path, fallback: (marks, _at, fields) => marks.text(fields) }, knownIcons: { frame, body, path, artwork },
    groups, edges,
    notes: { ...reads.notes, shape: (marks, _at, fields) => marks.shape(fields), text: (marks, _at, fields) => marks.text(fields),
      leader: (marks, _at, recipe) => routeSceneLeader(marks, recipe) }, title: fields => marks.text(fields),
  }
  const { width, height, colors, transparent } = native.header
  return { family: 'flowchart', width, height, colors, transparent, parts: lowerRouteRectangleDrawing(sceneMarks(marks), factories, native) }
}
