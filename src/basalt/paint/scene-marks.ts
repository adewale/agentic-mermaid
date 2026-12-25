// Basalt's paint programs drawn with the Scene's own mark constructors, for
// every output that needs a Scene or its direct drawing (layout JSON, verify,
// strict safety, sketch looks, the resolved Scene). The programs and the rows
// they read are the SVG writer's; only the marks differ. A mark's group tag is
// spelled here once, because the constructors take it as text.
import { graphMarkerDefinitions } from '../../graph-edge-drawing.ts'
import { connectorPolylineGeometry, projectConnectorPath } from '../../scene/connector-path-projection.ts'
import { serializeConnectorPathCommands } from '../../scene/rounded-connector-path.ts'
import type { DrawingDocument, DrawingFactory, GraphGroupDrawingFactory, GraphHeaderBandRecipe, GraphImageNodeFactory, GraphKnownIconNodeFactory } from '../../scene/drawing.ts'
import type { Geometry } from '../../scene/ir.ts'
import { collectNodePathLiteral, imageLandscapePathLiteral, rawNodePathNumber } from '../../scene/node-path-literals.ts'
import { documentStackGeometry, pathGeometry } from '../../scene/path-geometry-fields.ts'
import { sideRoundedRectPath, topRoundedRectPath } from '../../scene/rounded-rect-paths.ts'
import { iconPathLiteral } from '../../shared/curated-icon-programs.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import { escapeAttr, escapeDisplayAttr } from '../../multiline-utils.ts'
import { buildStyleBlock, svgOpenTag } from '../../theme.ts'
import type { Point } from '../../types.ts'
import { visitSemanticPathRefs } from '../svg/semantic-path.ts'
import { lowerRouteRectangleDrawing, partNames, routeDrawingReads, type RouteDrawingFactories, type RouteRectangleDrawing } from '../svg/route-graph-source.ts'
import type { ConnectorSource } from './connectors.ts'
import { refuse, type BasaltMarks } from './marks.ts'

/** The typed graph calls over the plain mark constructors. */
function sceneMarks<T>(marks: DrawingFactory<T>): BasaltMarks<T> {
  return { ...marks,
    graphDocumentOpen: header => marks.documentOpen(header, svgOpenTag(header.width, header.height, header.colors, header.transparent) + '\n' + buildStyleBlock(header.font, false, header.colors.shadow, header.colors.embedFontImport)),
    graphMarkerDefinitions: ({ markerResources, colors }) => graphMarkerDefinitions(marks, markerResources, colors),
    graphNodeGroup: r => marks.group({ id: r.id, role: r.role, close: '</g>', children: [...r.children], channels: r.channels,
      open: `<g class="${r.className}" data-id="${escapeAttr(r.publicId)}" data-label="${escapeDisplayAttr(r.label)}" data-shape="${r.shape}"${r.semanticShape ? ` data-semantic-shape="${escapeAttr(r.semanticShape)}"` : ''}${r.href ? ` data-href="${escapeAttr(r.href)}" role="link" tabindex="0"` : ''}${r.floatingNoteId === undefined ? '' : ` data-floating-note-id="${escapeAttr(r.floatingNoteId)}"`}>` }),
    graphSubgraphGroup: r => marks.group({ id: r.id, role: 'group', close: '</g>', children: [...r.children],
      open: `<g class="${r.kind}" data-id="${escapeAttr(r.publicId)}"${r.kind === 'subgraph' ? ` data-region="subgraph" data-label="${escapeDisplayAttr(r.label!)}"` : ''}${r.parentId ? ` data-parent-id="${escapeAttr(r.parentId)}"` : ''}>` }),
    graphEdgeLabelGroup: r => marks.group({ id: r.id, role: 'edge-label', close: '</g>', children: [...r.children],
      open: `<g class="edge-label" data-from="${escapeAttr(r.from)}" data-to="${escapeAttr(r.to)}" data-label="${escapeDisplayAttr(r.label)}">` }),
    graphHeaderBand: r => band(marks, r),
    // Swimlane and Agentflow have no State notes.
    graphStateNoteGroup: refuse, graphConnector: refuse,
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
    return marks.group({ id, role: 'icon', owner: frameShape.owner, close: '</g>', join: '',
      open: `<g class="flowchart-image-placeholder" data-image-src="${escapeAttr(source)}" data-image-width="${imageFrame.width}" data-image-height="${imageFrame.height}" data-image-pos="${imageFrame.pos}" data-image-constraint="${imageFrame.constraint}">`,
      children: [
        marks.shape(frameShape),
        marks.shape(sunFields(geometryOf<Extract<Geometry, { kind: 'circle' }>>(program.sunGeometry))),
        marks.shape(landscapeFields(pathGeometry(collectNodePathLiteral(write => imageLandscapePathLiteral(write, String, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y, e.x, e.y))))),
      ].map(node => ({ indent: 0, node })) })
  }
  const artwork: GraphKnownIconNodeFactory<T, number>['artwork'] = (marks, _at, { icon, x, y, scale }, program) => program({
    shape: ({ geometry, ...fields }) => marks.shape({ ...fields, geometry: pathGeometry(iconPathLiteral(geometry.d)) }),
    group: fields => marks.group(fields),
  }, `<g class="flowchart-icon" data-icon="${escapeAttr(icon)}" transform="translate(${x} ${y}) scale(${scale})">`, '</g>')
  const groups: GraphGroupDrawingFactory<T, number> = { ...reads.groups, shape: (marks, _at, fields) => marks.shape(fields), text: (marks, _at, fields) => marks.text(fields), band: (marks, _at, recipe) => band(marks, recipe) }
  const edges: ConnectorSource<T> = { ...reads.edges, text: (marks, _at, fields) => marks.text(fields),
    connector(marks, _at, { geometry }, fields) {
      if (geometry.kind === 'polyline') return marks.connector(fields(connectorPolylineGeometry(geometry.points)))
      const { commands } = geometry, projected = projectConnectorPath(serializeConnectorPathCommands(commands), commands.start, commands.segments)
      return marks.connector(fields(projected.geometry, projected.contours))
    } }
  const factories: RouteDrawingFactories<T> = {
    rectangles: { frame, rectangle: (marks, _at, { id, role, paint }, geometry) => marks.shape({ id, role, geometry: geometryOf<Extract<Geometry, { kind: 'rect' }>>(geometry), paint }) },
    diamonds: { frame, diamond: (marks, _at, { id, role, paint }, geometry) => marks.shape({ id, role, geometry: geometryOf<Extract<Geometry, { kind: 'polygon' }>>(geometry), paint }) },
    numerics: { frame, outline: body }, paths: { frame, path }, images: { frame, body, path, placeholder },
    icons: { frame, body, path, fallback: (marks, _at, fields) => marks.text(fields) }, knownIcons: { frame, body, path, artwork },
    groups, notes: { ...reads.notes, shape: refuse, text: refuse, leader: refuse }, edges, title: fields => marks.text(fields),
  }
  const { width, height, colors, transparent } = native.header
  return { family: 'flowchart', width, height, colors, transparent, parts: lowerRouteRectangleDrawing(sceneMarks(marks), factories, native) }
}
