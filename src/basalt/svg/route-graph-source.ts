import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import { graphDrawingAppearance, drawGraphDocumentHeader, drawGraphMarkerDefinitions, graphMarkersWithoutEdges, graphNodeShapePaint, graphNodeTextInk, isPlainRectangleNode, renderPlainRectangleNode, type GraphNodeDrawingMetadata } from '../../renderer.ts'
import { diagramTitleFields } from '../../styles.ts'
import type { DrawingFactory, DrawingDocument, GraphRectangleNodeFactory } from '../../scene/drawing.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { isSafeActionHref } from '../../output-security.ts'
import { isImmutablePixelTextPart, isRetainedPixelText } from '../../shared/prepared-text.ts'
import { safeCssFontFamily } from '../../shared/css-font.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import { readRouteLayoutInputs, type RouteStorage } from '../graph/route/model.ts'
import type { RouteTitle } from '../graph/route/title.ts'
import { slabUsesIdentityTable } from '../core/slab.ts'
import { captureLeafPaint } from './leaves.ts'

export interface RouteRectangleDrawing {
  readonly state: RouteStorage
  readonly canvas: number
  readonly request: ResolvedRenderRequest
  readonly title?: RouteTitle
  readonly nodes: readonly Readonly<{ owner: number; box: number; metadata: GraphNodeDrawingMetadata }>[]
  readonly appearance: ReturnType<typeof graphDrawingAppearance>
  readonly colors: ResolvedRenderRequest['appearance']['colors']
  /** Recheck concrete source facts after a host measurement callback. */
  readonly verify: () => void
}
function refused(): never { throw new TypeError('Direct graph writer supports only empty or flat unconnected ordinary rectangles and a projected title') }
/** Data reads cannot execute an authored metadata accessor. These are only
 * the concrete source fields consumed by this closed paint producer. */
function dataField(value: object, key: string): unknown {
  const seen = new Set<object>()
  for (let owner: object | null = value; owner !== null; owner = Object.getPrototypeOf(owner)) {
    if (seen.has(owner)) refused()
    seen.add(owner)
    const field = Object.getOwnPropertyDescriptor(owner, key)
    if (field) { if (!('value' in field)) refused(); return field.value }
  }
  return undefined
}
function string(value: unknown): string {
  if (typeof value !== 'string' || xmlCarriableText(value) !== value) refused()
  return value
}
function optionalString(value: unknown): string | undefined { return value === undefined ? undefined : string(value) }

/** Validate the entire admitted roster before any drawing identities or paint
 * rows are written. The original authentic state alone supplies slab/table.
 * Supplied request authenticity does not attest prior measurement pairing. */
export function prepareRouteRectangleDrawing(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RouteRectangleDrawing {
  const inputs = readRouteLayoutInputs(state), plan = resolvedRenderExecutionPlanOf(request)
  if ((plan.family.id !== 'flowchart' && plan.family.id !== 'state') || request.output !== 'svg' || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) refused()
  if (request.source.originalText !== state.placement.identities.source || !slabUsesIdentityTable(state.geometry, state.placement.identities) || inputs.geometry.identity !== state.geometry.identity) refused()
  if (state.edges.length || state.graph.edges.length || state.groups.length || state.groupRoots.length || state.graph.subgraphs.length || state.notes.length || state.graph.stateNotes?.length || state.nodes.length !== state.graph.nodes.size) refused()
  const root = state.placement.nodes[state.placement.root], boxes = state.geometry.boxes
  if (!root || canvas === root.box || boxes.owner[canvas] !== root.owner || boxes.role[canvas] !== 'region') refused()
  for (let at = 0; at < boxes.owner.length; at++) if (at !== root.box && at !== canvas && boxes.owner[at] === root.owner && boxes.role[at] === 'region') refused()
  const context = effectiveFamilyLayoutContext(request), colors = request.appearance.colors, appearance = graphDrawingAppearance({ colors, resolved: context })
  for (const key of Object.keys(appearance.style) as Array<keyof typeof appearance.style>) if (!Object.is(appearance.style[key], state.setup.style[key])) refused()
  if (context.renderOptions.padding !== undefined && context.renderOptions.padding !== state.setup.layoutPadding) refused()
  const sourceTitle = frontmatterTitle(request.source.frontmatter)
  if (sourceTitle !== undefined && (appearance.style.groupFont && safeCssFontFamily(appearance.style.groupFont) === undefined || appearance.style.groupTextColor !== undefined && safeCssPaint(appearance.style.groupTextColor) === undefined)) refused()
  const priorTitle = state.placement.identities.find('diagram-title', 'title')
  if (priorTitle !== undefined) for (let at = 0; at < state.geometry.points.owner.length; at++) if (state.geometry.points.active[at] && state.geometry.points.owner[at] === priorTitle && state.geometry.points.role[at] === 'text-anchor') throw new TypeError('Direct graph writer requires an untitled final canvas')
  const guards: Array<() => void> = []
  const capture = (value: object, key: string): unknown => { const expected = dataField(value, key); guards.push(() => { if (dataField(value, key) !== expected) refused() }); return expected }
  const sourceCount = state.nodes.length
  const ids = new Set<string>(), frames = new Set<number>()
  const nodes = state.nodes.map(row => {
    const source = capture(row, 'source')
    if (!source || typeof source !== 'object') refused()
    const id = string(capture(source, 'id')), label = string(capture(source, 'label')), shape = capture(source, 'shape')
    const semanticShape = optionalString(capture(source, 'semanticShape')), borders = optionalString(capture(source, 'borders'))
    if (shape !== 'rectangle' || semanticShape !== undefined || capture(source, 'icon') !== undefined || capture(source, 'image') !== undefined || capture(source, 'imageFrame') !== undefined) refused()
    if (ids.has(id) || frames.has(row.box) || boxes.owner[row.box] !== row.owner || boxes.role[row.box] !== 'node' || state.placement.identities.entries[row.owner]?.id !== id || state.placement.identities.entries[row.owner]?.role !== 'node') refused()
    ids.add(id); frames.add(row.box)
    const rawStyle = capture(row, 'inlineStyle')
    if (rawStyle !== undefined && (!rawStyle || typeof rawStyle !== 'object')) refused()
    const inlineStyle = rawStyle ? Object.freeze(Object.fromEntries(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'color', 'rx', 'ry'].flatMap(key => { const value = optionalString(capture(rawStyle, key)); return value === undefined ? [] : [[key, value]] }))) : undefined
    const rawClasses = capture(row, 'classNames')
    if (rawClasses !== undefined && !Array.isArray(rawClasses)) refused()
    const classNames = rawClasses ? Object.freeze(Array.from({ length: Number(capture(rawClasses, 'length')) }, (_, at) => string(capture(rawClasses, String(at))))) : undefined
    const href = optionalString(capture(source, 'href')), floatingNoteId = optionalString(capture(source, 'floatingNoteId'))
    if (href && context.renderOptions.security !== 'strict' && !isSafeActionHref(href)) refused()
    const block = row.labelBlock
    if (!isRetainedPixelText(block) || !isImmutablePixelTextPart(block) || block.fontSize !== appearance.style.nodeLabelFontSize || block.fontFamily && safeCssFontFamily(block.fontFamily) === undefined) refused()
    if (!Number.isFinite(boxes.x[row.box]! + boxes.width[row.box]! / 2) || !Number.isFinite(boxes.y[row.box]! + boxes.height[row.box]! / 2)) refused()
    const metadata: GraphNodeDrawingMetadata = Object.freeze({ id, label, shape: 'rectangle', ...(borders !== undefined ? { borders } : {}), labelBlock: block, ...(inlineStyle ? { inlineStyle } : {}), ...(classNames ? { classNames } : {}), ...(href ? { href } : {}), ...(floatingNoteId !== undefined ? { floatingNoteId } : {}) })
    if (!isPlainRectangleNode(metadata)) refused()
    captureLeafPaint(graphNodeShapePaint(inlineStyle, appearance.style))
    if (safeCssPaint(graphNodeTextInk(metadata, appearance.style, colors)) === undefined) refused()
    return Object.freeze({ owner: row.owner, box: row.box, metadata })
  })
  const nodeOwners = new Set(nodes.map(node => node.owner))
  for (let at = 0; at < state.geometry.points.owner.length; at++) if (state.geometry.points.active[at] && state.geometry.points.role[at] === 'text-anchor' && nodeOwners.has(state.geometry.points.owner[at]!)) throw new TypeError('Direct graph paint was already recorded; roll back that phase before retrying')
  const verify = (): void => {
    readRouteLayoutInputs(state)
    if (state.nodes.length !== sourceCount || state.graph.nodes.size !== sourceCount || state.edges.length || state.graph.edges.length || state.groups.length || state.groupRoots.length || state.graph.subgraphs.length || state.notes.length || state.graph.stateNotes?.length || frontmatterTitle(request.source.frontmatter) !== sourceTitle) refused()
    for (const node of nodes) if (boxes.owner[node.box] !== node.owner || boxes.role[node.box] !== 'node' || state.placement.identities.entries[node.owner]?.id !== node.metadata.id || state.placement.identities.entries[node.owner]?.role !== 'node') refused()
    for (const guard of guards) guard()
  }
  verify()
  return Object.freeze({ state, canvas, request, nodes: Object.freeze(nodes), appearance, colors, verify })
}

/** One genuine source program over numeric frame references. No legacy graph
 * or node is materialized, and all prepared blocks retain their exact identity. */
export function lowerRouteRectangleDrawing<T>(marks: DrawingFactory<T>, rectangles: GraphRectangleNodeFactory<T, number>, boundTitle: (title: RouteTitle, fields: Parameters<DrawingFactory<T>['text']>[0]) => T, input: RouteRectangleDrawing): DrawingDocument<T> {
  const { state, canvas, appearance, colors } = input, { style, font, transparent } = appearance
  input.verify()
  const width = state.geometry.boxes.width[canvas]!, height = state.geometry.boxes.height[canvas]!
  const parts = [drawGraphDocumentHeader(marks, width, height, colors, font, transparent), drawGraphMarkerDefinitions(marks, graphMarkersWithoutEdges(style), colors)]
  if (input.title) {
    const title = input.title, point = state.point(title.anchor)
    parts.push(boundTitle(title, diagramTitleFields({ text: title.text, block: title.block, x: point.x, y: point.y }, style)))
  }
  for (const node of input.nodes) parts.push(renderPlainRectangleNode(marks, rectangles, node.box, node.metadata, style, colors, input.request.renderOptions.security !== 'strict'))
  parts.push(marks.documentClose())
  return { family: 'flowchart', width, height, colors, transparent, parts }
}
