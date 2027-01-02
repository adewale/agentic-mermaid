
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
import type { CommonDocumentRecipe, DrawingFactory, GraphRectangleNodeFactory, GraphDiamondNodeFactory, GraphNumericNodeFactory, GraphSemanticPathNodeFactory, GraphImageNodeFactory, GraphIconFallbackNodeFactory, GraphKnownIconNodeFactory, GraphGroupDrawingFactory, GraphGroupDrawingMetadata, GraphStateNoteDrawingFactory, GraphStateNoteDrawingMetadata } from '../../scene/drawing.ts'
import { type RouteDrawingInputs } from '../graph/route/model.ts'
import { type RouteTitle } from '../graph/route/title.ts'
import type { DrawnContentList } from '../../scene/drawn-content.ts'
export interface RouteRectangleDrawing {
  source: RouteDrawingRows
  header: CommonDocumentRecipe
  title?: RouteTitle
  nodes: Array<{ owner: number; box: number; metadata: NodePaintSource }>
  groups: Array<{ reference: number; owner: number; box: number; metadata: GraphGroupDrawingMetadata; children: readonly number[] }>
  groupRoots: readonly number[]
  noteInputs: { notes: RouteDrawingInputs['notes'] }
  notes: Array<{ reference: number; owner: number; box: number; targetOwner: number; targetKind: 'node' | 'group'; metadata: GraphStateNoteDrawingMetadata }>
  references: readonly number[]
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

function prepareDrawingNodes(source: RouteDrawingRows) {
  return source.nodes.map(row => {
    const { id, label, shape, semanticShape, borders, icon, image, imageFrame, floatingNoteId } = row.source
    const metadata: NodePaintSource = { id, label, shape, semanticShape, borders, labelBlock: row.labelBlock, icon, iconFallbackBlock: icon === undefined ? undefined : row.iconFallbackBlock, image, imageFrame,
      inlineStyle: row.inlineStyle, classNames: row.classNames, href: row.link, floatingNoteId }
    return { owner: row.owner, box: row.box, metadata }
  })
}
function prepareDrawingGroupMetadata(row: RouteDrawingInputs['groups'][number]): GraphGroupDrawingMetadata {
  const { id, label, concurrencyRegion, poolLane, sideHeader } = row.source
  return { id, label, labelBlock: row.labelBlock, headerHeight: row.headerHeight, concurrencyRegion, inlineStyle: row.inlineStyle, poolLane, sideHeader }
}
type Columns<K extends string> = Readonly<Record<K, ArrayLike<number>> & { length: number }>
/** What a drawing reads of a finished layout: its rows, and the coordinate
 * columns they refer to. The live route model has both; `keptDrawing` copies
 * them out of it. */
export interface RouteDrawingRows extends Pick<RouteDrawingInputs, 'notes'> {
  readonly geometry: {
    readonly boxes: Columns<typeof BOX_COLUMNS[number]>
    readonly points: Columns<typeof POINT_COLUMNS[number]>
    readonly paths: Columns<typeof PATH_COLUMNS[number]>
  }
  readonly nodes: RouteDrawingInputs['nodes']
  readonly groups: RouteDrawingInputs['groups']
  readonly edges: readonly Pick<RouteDrawingInputs['edges'][number], 'owner' | 'path' | 'label' | 'labelBlock' | 'presentation'>[]
}
const BOX_COLUMNS = ['x', 'y', 'width', 'height', 'right', 'bottom'] as const, POINT_COLUMNS = ['x', 'y'] as const, PATH_COLUMNS = ['pointStart', 'pointCount'] as const
/** A finished layout whose title phase is done. */
export interface RouteDrawingData {
  readonly drawing: RouteDrawingRows
  readonly groupRoots: readonly number[]
  readonly canvas: number
  readonly title?: RouteTitle
}
/** The same drawing without the route model behind it, for a layout that
 * outlives its production: a host may hold many. */
export function keptDrawing({ drawing: { geometry: { boxes, points, paths }, nodes, groups, edges, notes }, groupRoots, canvas, title }: RouteDrawingData): RouteDrawingData {
  const columns = <K extends string>(source: Columns<K>, keys: readonly K[]): Columns<K> =>
    Object.assign({ length: source.length }, Object.fromEntries(keys.map(key => [key, Array.from({ length: source.length }, (_, at) => source[key][at]!)])) as Record<K, number[]>)
  return {
    drawing: {
      geometry: { boxes: columns(boxes, BOX_COLUMNS), points: columns(points, POINT_COLUMNS), paths: columns(paths, PATH_COLUMNS) },
      nodes, groups, notes, edges: edges.map(({ owner, path, label, labelBlock, presentation }) => ({ owner, path, label, labelBlock, presentation })),
    },
    groupRoots, canvas, ...(title ? { title } : {}),
  }
}
/** The appearance the SVG writer draws a request with. */
export function requestAppearance(request: ResolvedRenderRequest): DrawingAppearance {
  return drawingAppearance(effectiveFamilyLayoutContext(request), graphicalOutputColors(request))
}
/** The rows as their paint program reads them, on a canvas of `size` or the
 * layout's own. */
export function prepareRouteDrawing({ drawing: source, groupRoots, canvas, title }: RouteDrawingData, appearance: DrawingAppearance, size?: Readonly<{ width: number; height: number }>): RouteRectangleDrawing {
  const nodes = prepareDrawingNodes(source)
  const groups = source.groups.map((row, reference) => ({ reference, owner: row.owner, box: row.box, metadata: prepareDrawingGroupMetadata(row), children: row.children }))
  const notes = source.notes.map((row, reference) => ({ reference, owner: row.owner, box: row.box, targetOwner: row.targetOwner, targetKind: row.targetKind,
    metadata: { id: row.source.id, target: row.source.target, side: row.source.side, text: row.source.text, textBlock: row.textBlock } }))
  const references = source.edges.map((_, index) => index)
  const occurrences = connectorOccurrences(references, reference => source.edges[reference]!.presentation, reference => source.geometry.paths.pointCount[source.edges[reference]!.path]!, reference => source.edges[reference]!.presentation.publicId)
  const { width, height } = size ?? { width: source.geometry.boxes.width[canvas]!, height: source.geometry.boxes.height[canvas]! }
  const header: CommonDocumentRecipe = { id: 'prelude', width, height, colors: appearance.colors, transparent: appearance.transparent, font: appearance.font, hasMonoFont: false }
  return { source, header, ...(title ? { title } : {}), nodes, groups, groupRoots, noteInputs: { notes: source.notes }, notes, references, occurrences, appearance }
}
/** The id each drawn part is written and reported with, or nothing when every
 * part keeps the id it is made with. A part's id is made from its owner's
 * (`node-shape:A`), which an author may also have given a node, group, edge or
 * note. The authored name keeps the id, and the part's gets a suffix no
 * authored id can hold, so it is not taken either. Every made id has a colon. */
export function partNames({ nodes, groups, notes, source }: RouteRectangleDrawing): ((id: string, role: SceneRole) => string) | undefined {
  const authored = new Set<string>()
  for (const rows of [nodes, groups, notes]) for (const { metadata: { id } } of rows) if (id.includes(':')) authored.add(id)
  // Edge rows are read in place.
  for (const { presentation: { id } } of source.edges) if (id?.includes(':')) authored.add(id)
  return authored.size ? (id, role) => hasDomSvgIdentityRole(role) && authored.has(id) ? `${id}(part)` : id : undefined
}
/** What a paint program reads of the rows and the slab, whichever marks it
 * draws: the writer and the Scene marks add only how each mark is made. */
export function routeDrawingReads(native: RouteRectangleDrawing) {
  const { source } = native, { boxes, paths, points } = source.geometry
  const point = (at: number) => ({ x: points.x[at]!, y: points.y[at]! })
  const frame = (at: number) => ({ x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]! })
  const group = (reference: number) => native.groups[reference] ?? refuse(), note = (reference: number) => native.notes[reference] ?? refuse()
  const pathPoints = (path: number): Array<{ x: number; y: number }> => {
    const start = paths.pointStart[path]!, count = paths.pointCount[path]!, out: Array<{ x: number; y: number }> = []
    for (let at = start; at < start + count; at++) out.push(point(at))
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
      anchor(reference: number) { const at = native.noteInputs.notes[reference]!.textAnchor; return at === undefined ? refuse() : point(at) },
      connection(reference: number) { const path = native.noteInputs.notes[reference]!.leader; return path === undefined ? undefined : { points: pathPoints(path), role: note(reference).targetKind } },
    },
    edges: {
      // An edge row's presentation is its drawing metadata, read in place.
      metadata: (reference: number) => source.edges[reference]?.presentation ?? refuse(),
      points: (reference: number) => pathPoints(source.edges[reference]!.path),
      anchor(reference: number) { const label = source.edges[reference]!.label; return label === undefined ? undefined : point(label) },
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
 * or node is materialized, and all prepared blocks retain their exact identity. */
export function lowerRouteRectangleDrawing<T>(marks: BasaltMarks<T>, factories: RouteDrawingFactories<T>, input: RouteRectangleDrawing): T[] {
  const { groups, notes, edges } = factories
  const { source, appearance } = input, { colors, style, transparent, interaction } = appearance
  const references = input.references, nodesById = new Map(input.nodes.map(node => [node.metadata.id, node]))
  const markers = connectorMarkers(references, edges, id => {
    const node = nodesById.get(id)
    if (!node) return undefined
    const boxes = source.geometry.boxes, at = node.box
    // Authenticated source columns, including producer-owned corners. A
    // replaceable convenience method cannot supply marker placement geometry.
    return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]!, right: boxes.right[at]!, bottom: boxes.bottom[at]!, shape: node.metadata.shape, semanticShape: node.metadata.semanticShape, borders: node.metadata.borders, inlineStyle: node.metadata.inlineStyle }
  }, style)
  const parts = [marks.graphDocumentOpen(input.header), paintMarkerDefinitions(marks, markers, colors)]
  if (input.title) {
    const title = input.title, { x, y } = source.geometry.points, at = title.anchor
    parts.push(factories.title(diagramTitleFields({ text: title.text, block: title.block, x: x[at]!, y: y[at]! }, style)))
  }
  parts.push(...paintGroups(marks, input.groupRoots, groups, style, colors, !appearance.stateVisual, transparent))
  paintConnectors(marks, edges, input.occurrences, style, markers, parts)
  for (const node of input.nodes) parts.push(paintNode(marks, factories, node.box, node.metadata, style, colors, interaction))
  for (const note of input.notes) parts.push(paintStateNote(marks, notes, note.reference, style, notes.connection(note.reference)))
  parts.push(marks.documentClose())
  return parts
}

/** The content a drawing of these rows must show (drawn-content.ts): the
 * fields the graph projection reads of them (`routeProjectionRead`), with the
 * arrowheads each edge's presentation states. */
export function routeDrawingContent(rows: Pick<RouteDrawingRows, 'nodes' | 'groups' | 'edges'>): DrawnContentList {
  return {
    items: [
      ...rows.nodes.map(({ source: { id, label } }) => label ? { id, text: label } : { id }),
      ...rows.groups.map(({ source: { id, label } }) => label ? { id, text: label } : { id }),
    ],
    relations: rows.edges.map(({ presentation: { source, target, label, style, hasArrowStart, hasArrowEnd } }) => ({
      from: source, to: target, ...(label ? { text: label } : {}), ...(style === 'invisible' ? { hidden: true } : {}), start: !!hasArrowStart, end: !!hasArrowEnd,
    })),
  }
}
