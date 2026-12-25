
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { graphGroupHeader } from '../../graph-group-header.ts'
import { type ResolvedRenderRequest } from '../../render-contract.ts'
import { graphicalOutputColors } from '../../shared/graphical-output.ts'

import { paintNode, type NodePaintSource } from '../paint/nodes.ts'
import { connectorOccurrences, paintConnectors, type ConnectorOccurrence, type ConnectorSource } from '../paint/connectors.ts'
import { paintGroups } from '../paint/groups.ts'
import { connectorMarkers, paintMarkerDefinitions } from '../paint/markers.ts'
import { refuse, type BasaltMarks } from '../paint/marks.ts'
import { paintStateNote } from '../paint/notes.ts'
import type { ResolvedStateVisualConfig } from '../../state/config.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import type { SceneRole } from '../../scene/ir.ts'
import { diagramTitleFields, resolveRenderStyle } from '../../styles.ts'
import type { DiagramColors } from '../../theme.ts'
import type { RenderOptions, ResolvedFamilyRenderContext } from '../../types.ts'
import type { DrawingFactory, DrawingDocument, GraphRectangleNodeFactory, GraphDiamondNodeFactory, GraphNumericNodeFactory, GraphSemanticPathNodeFactory, GraphImageNodeFactory, GraphIconFallbackNodeFactory, GraphKnownIconNodeFactory, GraphGroupDrawingFactory, GraphGroupDrawingMetadata, GraphStateNoteDrawingFactory, GraphStateNoteDrawingMetadata, GraphEdgeDrawingMetadata } from '../../scene/drawing.ts'
import { type RouteDrawingInputs } from '../graph/route/model.ts'
import { type RouteTitle } from '../graph/route/title.ts'
export interface RouteRectangleDrawing {
  source: RouteDrawingInputs
  canvas: number
  title?: RouteTitle
  nodes: Array<{ owner: number; box: number; metadata: NodePaintSource }>
  groups: Array<{ reference: number; owner: number; box: number; metadata: GraphGroupDrawingMetadata; children: readonly number[] }>
  groupRoots: readonly number[]
  noteInputs: { notes: RouteDrawingInputs['notes'] }
  notes: Array<{ reference: number; owner: number; box: number; targetOwner: number; targetKind: 'node' | 'group'; metadata: GraphStateNoteDrawingMetadata }>
  edges: Array<{ reference: number; owner: number; metadata: GraphEdgeDrawingMetadata }>
  occurrences: readonly ConnectorOccurrence[]
  appearance: DrawingAppearance
}

export interface DrawingAppearance {
  readonly colors: DiagramColors
  readonly font: string
  readonly transparent: boolean
  readonly stateVisual?: ResolvedStateVisualConfig
  readonly style: ReturnType<typeof resolveRenderStyle>
  /** Whether an authored link is written; strict security leaves it out. */
  readonly interaction: boolean
}
/** A render's colours, font, backdrop, State look and resolved Style. */
export function drawingAppearance(context: Pick<ResolvedFamilyRenderContext, 'renderOptions' | 'familyAppearance' | 'styleFace'>, colors: DiagramColors): DrawingAppearance {
  const options = context.renderOptions
  const stateVisual = (context.familyAppearance as { visual?: ResolvedStateVisualConfig } | undefined)?.visual
    ?? (options as RenderOptions & { stateVisual?: ResolvedStateVisualConfig }).stateVisual
  return { colors, font: colors.font ?? 'Inter', transparent: options.transparent ?? false, stateVisual, interaction: options.security !== 'strict',
    style: resolveRenderStyle(options, stateVisual?.styleDefaults, context.styleFace) }
}

function prepareDrawingNodes(source: RouteDrawingInputs) {
  return source.nodes.map(row => {
    const { id, label, shape, semanticShape, borders, icon, image, imageFrame, href, floatingNoteId } = row.source
    const { inlineStyle, classNames } = row
    const metadata: NodePaintSource = { id, label, shape, ...(semanticShape !== undefined ? { semanticShape } : {}), ...(borders !== undefined ? { borders } : {}), labelBlock: row.labelBlock,
      ...(icon !== undefined ? { icon, iconFallbackBlock: row.iconFallbackBlock } : {}), ...(image !== undefined ? { image } : {}), ...(imageFrame !== undefined ? { imageFrame } : {}),
      ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(href ? { href } : {}), ...(floatingNoteId !== undefined ? { floatingNoteId } : {}) }
    return { owner: row.owner, box: row.box, metadata }
  })
}
function prepareDrawingGroupMetadata(row: RouteDrawingInputs['groups'][number]): GraphGroupDrawingMetadata {
  const source = row.source, inlineStyle = row.inlineStyle
  return { id: source.id, label: source.label, labelBlock: row.labelBlock, headerHeight: row.headerHeight,
    ...(source.concurrencyRegion ? { concurrencyRegion: true } : {}), ...(inlineStyle ? { inlineStyle } : {}),
    ...(source.poolLane ? { poolLane: source.poolLane } : {}), ...(source.sideHeader ? { sideHeader: source.sideHeader } : {}) }
}
function prepareDrawingEdgeMetadata(row: RouteDrawingInputs['edges'][number]): GraphEdgeDrawingMetadata {
  const { id, source, target, label, style, hasArrowStart, hasArrowEnd, startMarker, endMarker, curve, animate, animation, inlineStyle, classNames, labelContent } = row.presentation
  return { id, source, target, label, style, hasArrowStart, hasArrowEnd, startMarker, endMarker, curve, animate, animation,
    ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(labelContent ? { labelContent } : {}) }
}
/** A finished layout whose title phase is done. */
export interface RouteDrawingData {
  readonly drawing: RouteDrawingInputs
  readonly groupRoots: readonly number[]
  readonly canvas: number
  readonly title?: RouteTitle
}
/** The appearance the SVG writer draws a request with. */
export function requestAppearance(request: ResolvedRenderRequest): DrawingAppearance {
  return drawingAppearance(effectiveFamilyLayoutContext(request), graphicalOutputColors(request))
}
export function prepareRouteDrawing({ drawing: source, groupRoots, canvas, title }: RouteDrawingData, appearance: DrawingAppearance): RouteRectangleDrawing {
  const nodes = prepareDrawingNodes(source)
  const groups = source.groups.map((row, reference) => ({ reference, owner: row.owner, box: row.box, metadata: prepareDrawingGroupMetadata(row), children: row.children }))
  const notes = source.notes.map((row, reference) => ({ reference, owner: row.owner, box: row.box, targetOwner: row.targetOwner, targetKind: row.targetKind,
    metadata: { id: row.source.id, target: row.source.target, side: row.source.side, text: row.source.text, textBlock: row.textBlock } }))
  const edges = source.edges.map((row, reference) => ({ reference, owner: row.owner, metadata: prepareDrawingEdgeMetadata(row) }))
  const occurrences = connectorOccurrences(edges.map(edge => edge.reference), reference => edges[reference]!.metadata, reference => source.geometry.paths.pointCount[source.edges[reference]!.path]!, new Set([...nodes.map(node => node.metadata.id), ...groups.map(group => group.metadata.id)]))
  return { source, canvas, ...(title ? { title } : {}), nodes, groups, groupRoots, noteInputs: { notes: source.notes }, notes, edges, occurrences, appearance }
}
/** The id each drawn part is written and reported with. A part's id is made
 * from its owner's (`node-shape:A`), which an author may also have given a
 * node, group, edge or note. The authored name keeps the id, and the part's
 * gets a suffix no authored id can hold, so it is not taken either. Every made
 * id has a colon. */
export function partNames({ nodes, groups, notes, edges }: RouteRectangleDrawing): (id: string, role: SceneRole) => string {
  const authored = new Set([...nodes, ...groups, ...notes, ...edges].flatMap(({ metadata: { id } }) => id?.includes(':') ? [id] : []))
  return (id, role) => hasDomSvgIdentityRole(role) && authored.has(id) ? `${id}(part)` : id
}
/** What a paint program reads of the rows and the slab, whichever marks it
 * draws: the writer and the Scene marks add only how each mark is made. */
export function routeDrawingReads(native: RouteRectangleDrawing) {
  const { source } = native, { boxes, paths } = source.geometry
  const frame = (at: number) => ({ x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]! })
  const group = (reference: number) => native.groups[reference] ?? refuse(), note = (reference: number) => native.notes[reference] ?? refuse()
  const pathPoints = (path: number): Array<{ x: number; y: number }> => {
    const start = paths.pointStart[path]!, count = paths.pointCount[path]!, out: Array<{ x: number; y: number }> = []
    for (let at = start; at < start + count; at++) out.push(source.point(at))
    return out
  }
  return {
    frame, group,
    groups: {
      metadata: (reference: number) => group(reference).metadata, frame: (reference: number) => frame(group(reference).box), children: (reference: number) => group(reference).children,
      header(reference: number, style: Parameters<typeof graphGroupHeader>[1]) { const { metadata, box } = group(reference); return graphGroupHeader({ ...frame(box), label: metadata.label, labelBlock: metadata.labelBlock, headerHeight: metadata.headerHeight, sideHeader: metadata.sideHeader }, style) },
    },
    notes: {
      metadata: (reference: number) => note(reference).metadata, frame: (reference: number) => frame(note(reference).box),
      anchor(reference: number) { const at = native.noteInputs.notes[reference]!.textAnchor; return at === undefined ? refuse() : source.point(at) },
      connection(reference: number) { const path = native.noteInputs.notes[reference]!.leader; return path === undefined ? undefined : { points: pathPoints(path), role: note(reference).targetKind } },
    },
    edges: {
      metadata: (reference: number) => native.edges[reference]?.metadata ?? refuse(),
      points: (reference: number) => pathPoints(source.edges[reference]!.path),
      sourcePoint() {},
      anchor(reference: number) { const label = source.edges[reference]!.label; return label === undefined ? undefined : source.point(label) },
      block: (reference: number) => source.edges[reference]?.labelBlock,
    },
  }
}
/** How each kind of mark is drawn from its slab reference. */
export interface RouteDrawingFactories<T> {
  readonly rectangles: GraphRectangleNodeFactory<T, number>
  readonly diamonds: GraphDiamondNodeFactory<T, number>
  readonly numerics: GraphNumericNodeFactory<T, number>
  readonly paths: GraphSemanticPathNodeFactory<T, number>
  readonly images: GraphImageNodeFactory<T, number>
  readonly icons: GraphIconFallbackNodeFactory<T, number>
  readonly knownIcons: GraphKnownIconNodeFactory<T, number>
  readonly groups: GraphGroupDrawingFactory<T, number>
  readonly notes: GraphStateNoteDrawingFactory<T, number> & { connection(reference: number): { points: Array<{ x: number; y: number }>; role: 'node' | 'group' } | undefined }
  readonly edges: ConnectorSource<T>
  readonly title: DrawingFactory<T>['text']
}

/** One genuine source program over numeric frame references. No legacy graph
 * or node is materialized, and all prepared blocks retain their exact identity.
 * `size` is the canvas the drawing is made on, the layout's own by default. */
export function lowerRouteRectangleDrawing<T>(marks: BasaltMarks<T>, factories: RouteDrawingFactories<T>, input: RouteRectangleDrawing, size = routeCanvasSize(input)): DrawingDocument<T> {
  const { groups, notes, edges } = factories
  const { source, appearance } = input, { colors, style, font, transparent, interaction } = appearance, { width, height } = size
  const references = input.edges.map(edge => edge.reference), nodesById = new Map(input.nodes.map(node => [node.metadata.id, node]))
  const markers = connectorMarkers(references, edges, id => {
    const node = nodesById.get(id)
    if (!node) return undefined
    const boxes = source.geometry.boxes, at = node.box
    // Authenticated source columns, including producer-owned corners. A
    // replaceable convenience method cannot supply marker placement geometry.
    return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]!, right: boxes.right[at]!, bottom: boxes.bottom[at]!, shape: node.metadata.shape, semanticShape: node.metadata.semanticShape, borders: node.metadata.borders, inlineStyle: node.metadata.inlineStyle }
  }, style)
  const parts = [marks.graphDocumentOpen({ id: 'prelude', width, height, colors, transparent, font, hasMonoFont: false }), paintMarkerDefinitions(marks, markers, colors)]
  if (input.title) {
    const title = input.title, point = source.point(title.anchor)
    parts.push(factories.title(diagramTitleFields({ text: title.text, block: title.block, x: point.x, y: point.y }, style)))
  }
  parts.push(...paintGroups(marks, input.groupRoots, groups, style, colors, !appearance.stateVisual, transparent))
  paintConnectors(marks, edges, input.occurrences, style, markers, parts)
  for (const node of input.nodes) parts.push(paintNode(marks, factories, node.box, node.metadata, style, colors, interaction))
  for (const note of input.notes) parts.push(paintStateNote(marks, notes, note.reference, style, notes.connection(note.reference)))
  parts.push(marks.documentClose())
  return { family: 'flowchart', width, height, colors, transparent, parts }
}
function routeCanvasSize({ source, canvas }: RouteRectangleDrawing): Readonly<{ width: number; height: number }> {
  return { width: source.geometry.boxes.width[canvas]!, height: source.geometry.boxes.height[canvas]! }
}
