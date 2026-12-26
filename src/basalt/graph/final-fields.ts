import { finalFamilyReceipt, withFinalFamilyCheck } from '../../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import type { CertifiedRouteRead } from './candidate-selection.ts'
import { assembledGraphFields, graphNodeMetadata, graphGroupMetadata, stateNoteMetadata } from '../../layout/positioned-metadata.ts'
import { routeProjectionRead } from './route/projection.ts'
import { projectGraphFields, projectedNodeLabelPoint } from '../../agent/layout-to-rendered.ts'
import type { FinalSourceValue } from '../../layout/positioned-values.ts'
import type { GraphProjectionRead, GraphProjectionSink } from '../../agent/layout-to-rendered.ts'
import type { FamilyLayoutResult, FamilyPositionedView } from '../../agent/families.ts'
import { assessFamilyLayoutRead, assessRenderedLayoutHardViolations, isBox } from '../../family-rubric.ts'
import { calculatePathMidpoint } from '../../layout/geometry.ts'
import { projectionFromEntries } from '../../positioned-views/label-geometry.ts'
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'
import type { createSwimlaneStorage } from '../swimlane/storage.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import type { PositionedGraph } from '../../types.ts'

// The Basalt Scene adapter's final fields: the final family check over the
// projection of the selected slab, and the layout result every positioned
// consumer reads, written from the slab once.

/** A checked projection: the view the final family check read, and its
 * receipt. The view is the one the layout result keeps. */
export interface FinalCheck { readonly projection: FamilyPositionedView; readonly uncertifiedLayout: UncertifiedLayoutReceipt | undefined }

type Fields = Array<readonly [string, unknown]>

/** Writes a layout result's records. A value is copied, each object once, so
 * the caller owns every record and an object reached twice is one copy (a
 * point shared by a path and an anchor stays shared); prepared text parts
 * are kept as they are. `alias` makes the record for a slab token once. */
function finalRecords() {
  const copies = new Map<object, unknown>()
  const value = (item: unknown): unknown => {
    if (item === null || typeof item !== 'object' || isImmutablePixelTextPart(item)) return item
    const prior = copies.get(item)
    if (prior) return prior
    const copy: Record<string, unknown> = Array.isArray(item) ? new Array(item.length) as unknown as Record<string, unknown> : {}
    copies.set(item, copy)
    for (const key of Object.keys(item)) field(copy, key, value((item as Record<string, unknown>)[key]))
    return copy
  }
  return {
    value,
    record: (fields: Fields): Record<string, unknown> => Object.fromEntries(fields),
    alias<T>(token: object, create: () => T): T {
      let made = copies.get(token) as T | undefined
      if (made === undefined) copies.set(token, made = create())
      return made
    },
  }
}

/** An own field, `__proto__` included. */
function field(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })
  else target[key] = value
}

const objectSink: GraphProjectionSink<unknown> = { value: value => value, record: fields => projectionFromEntries(fields), list: values => values }

/** The original final family check over the normalized projection of the
 * selected rows (`projectGraphFields`). A non-finite value throws the
 * projection's own error before any assessment. */
function finalCheck<Node, Edge, Group>(read: GraphProjectionRead<Node, Edge, Group>, request: ResolvedRenderRequest, strategy: string, previous: () => UncertifiedLayoutReceipt | undefined): FinalCheck {
  const kind = resolvedRenderExecutionPlanOf(request).family.id as 'flowchart' | 'state' | 'swimlane' | 'agentflow'
  return withFinalFamilyCheck(strategy, () => {
    const projection = projectGraphFields(read, objectSink) as FamilyPositionedView
    return { projection, uncertifiedLayout: finalFamilyReceipt(request, strategy, assessRenderedLayoutHardViolations({ ...projection, kind }), () => {}, previous) }
  })
}

function finalResult(positioned: PositionedGraph, check: FinalCheck, records = finalRecords()): Required<FinalSourceValue> {
  const result: Fields = [['positioned', positioned]]
  if (check.uncertifiedLayout) result.push(['uncertifiedLayout', records.value(check.uncertifiedLayout)])
  return { result: records.record(result) as unknown as FamilyLayoutResult, projection: check.projection }
}

/** The final family check of the selected route slab, with the projection
 * the layout result keeps. */
export function routeFinalCheck(read: CertifiedRouteRead, request: ResolvedRenderRequest, strategy: string): FinalCheck {
  const projected = routeProjectionRead(read.state, read.canvas, read.membership)
  if (!routeFoldNeeded(read, request, projected)) return { projection: withFinalFamilyCheck(strategy, () => projectGraphFields(projected, objectSink) as FamilyPositionedView), uncertifiedLayout: undefined }
  return finalCheck(projected, request, strategy, () => read.uncertifiedLayout)
}

/** The final family check's receipt for the selected route slab, without a
 * projection: what a drawing that keeps no layout result needs. */
export function routeFinalReceipt(read: CertifiedRouteRead, request: ResolvedRenderRequest, strategy: string): UncertifiedLayoutReceipt | undefined {
  const projected = routeProjectionRead(read.state, read.canvas, read.membership)
  return routeFoldNeeded(read, request, projected) ? finalCheck(projected, request, strategy, () => read.uncertifiedLayout).uncertifiedLayout : undefined
}

/** Whether the family hard fold can find anything the selected candidate's
 * evidence has not already ruled out. A certified candidate read this same
 * slab (a production owns its slab) and passed, at the fold's tolerances or
 * tighter: groups inside their authored parents and authored members inside
 * their groups. Nothing but the title writes the slab after certification,
 * and a title translates every row after the candidate's pairwise checks, so
 * a titled selection, like an uncertified one (whose receipt merges the
 * fold's own findings), runs the complete fold. A certified, untitled
 * selection folds, on the slab itself and without the projection, every
 * other fold check: finite, non-negative, in-canvas node boxes and their
 * label bounds; finite, in-canvas route points and edge-label boxes, against
 * the layout canvas before the writer grows its view box; no two box nodes
 * overlapping; finite group headers; groups finite, in canvas, and not
 * partially overlapping. These are what a write after selection can break
 * that the paint certificate cannot see. Any finding runs the complete fold,
 * which names and receipts it as before. */
function routeFoldNeeded(read: CertifiedRouteRead, request: ResolvedRenderRequest, projected: ReturnType<typeof routeProjectionRead>): boolean {
  if (read.certification === undefined || read.uncertifiedLayout !== undefined || read.title !== undefined) return true
  const groups: number[] = [], parents = new Map<number, string>()
  let unprojectable = false
  const visit = (at: number, parent?: string): void => {
    groups.push(at)
    if (parent !== undefined) parents.set(at, parent)
    // The projection writes a positive header height only as a finite number.
    const header = projected.concurrency(at) ? undefined : projected.headerHeight(at)
    if (header !== undefined && header > 0 && !Number.isFinite(header)) unprojectable = true
    for (const child of projected.children(at)) visit(child, projected.groupId(at))
  }
  for (const at of projected.groups()) visit(at)
  if (unprojectable) return true
  const frame = (at: number) => { const value = projected.groupFrame(at); return { x: value.x, y: value.y, w: value.width, h: value.height } }
  const nodes = projected.nodes(), rects = nodes.map(at => { const value = projected.nodeFrame(at); return { x: value.x, y: value.y, w: value.width, h: value.height } })
  // A finding's detail is discarded here, so an edge is named by its ends
  // rather than by the projection's derived id.
  const edgeId = (at: number) => `${projected.edge(at).source}->${projected.edge(at).target}`
  return assessFamilyLayoutRead<number, number, number, never>({
    nodes: () => nodes, edges: projected.edges, groups: () => groups, labels: () => [],
    width: projected.width, height: projected.height, kind: () => resolvedRenderExecutionPlanOf(request).family.id,
    nodeId: projected.nodeId, nodeRect: at => rects[at]!, nodeLabelVisibility: () => undefined, nodeIsBox: at => isBox({ shape: projected.nodeShape(at) }),
    // The projection's labelBounds: the block centred on the node's label point.
    nodeLabelBounds(at) {
      const block = projected.nodeBlock(at)
      if (block === undefined) return undefined
      const point = projectedNodeLabelPoint(projected, at)
      return { x: point.x - block.width / 2, y: point.y - block.height / 2, w: block.width, h: block.height }
    },
    edgeId, points: at => projected.points(at).map(point => [point.x, point.y]),
    // The projection's label bounds: the block centred on the label anchor, or
    // on the path midpoint without one.
    edgeLabelBounds(at) {
      const block = projected.edgeBlock(at)
      if (block === undefined || !projected.edge(at).label) return undefined
      const point = projected.anchor(at) ?? calculatePathMidpoint(projected.points(at))
      return { x: point.x - block.width / 2, y: point.y - block.height / 2, w: block.width, h: block.height }
    },
    labelId: () => '', labelBounds: () => undefined, labelVisibility: () => undefined,
    groupId: projected.groupId, groupRect: frame, parent: at => parents.get(at), members: () => [],
  }).violations.length > 0
}

/** The checked route slab's post-title fields, as the layout result. */
export function routeFinalResult(read: CertifiedRouteRead, check: FinalCheck): Required<FinalSourceValue> {
  const records = finalRecords()
  return finalResult(routePositionedGraph(read, records), check, records)
}

/** The selected layout's evidence fields. A field the selection never wrote
 * stays absent rather than an own undefined. */
const METADATA = ['certification', 'uncertifiedLayout', 'layoutCost', 'layoutDecision', 'title'] as const

/** The route slab's post-title fields, as a positioned graph. */
export function routePositionedGraph(read: CertifiedRouteRead, records = finalRecords()): PositionedGraph {
  const input = read.state.final, drawing = read.state.drawing, geometry = input.geometry
  const entries = (item: object): Fields => Object.entries(item).map(([key, value]) => [key, records.value(value)])
  const frame = (at: number): Fields => [['x', geometry.boxes.x[at]!], ['y', geometry.boxes.y[at]!], ['width', geometry.boxes.width[at]!], ['height', geometry.boxes.height[at]!]]
  const nodes = drawing.nodes.map(row => {
    const source = graphNodeMetadata(row.source.id, row.source, row.inlineStyle, row.classNames), fields = [...entries(source.beforeGeometry), ...frame(row.box), ...entries(source.afterGeometry)]
    if (!source.beforeGeometry.labelBlock) fields.push(['labelBlock', records.value(row.labelBlock)])
    if (row.iconFallbackBlock) fields.push(['iconFallbackBlock', records.value(row.iconFallbackBlock)])
    return records.record(fields)
  })
  const groups = (at: number): unknown => {
    // A titled group is measured before placement (graphGroupTitleBlocks);
    // any other group's block is retained after its geometry (retainGraphText).
    const row = drawing.groups[at]!, titled = Boolean(row.source.label) && !row.source.concurrencyRegion
    const source = graphGroupMetadata(row.source.id, row.source, titled ? row.labelBlock : undefined, row.inlineStyle)
    const fields: Fields = [...entries(source.beforeGeometry), ...frame(row.box), ['children', row.children.map(groups)], ...entries(source.afterGeometry)]
    if (!titled) fields.push(['labelBlock', records.value(row.labelBlock)])
    fields.push(['headerHeight', row.headerHeight])
    const members = read.membership.get(at)
    if (members !== undefined) fields.push(['nodeIds', records.value(members)])
    return records.record(fields)
  }
  const point = (at: number, token: object) => records.alias(token, () => ({ x: geometry.points.x[at]!, y: geometry.points.y[at]! }))
  const edges = drawing.edges.map((row, at) => {
    const references = input.sourceReferences(at), start = geometry.paths.pointStart[row.path]!, count = geometry.paths.pointCount[row.path]!
    const fields: Fields = []
    for (const key of Object.keys(row.presentation)) if (key !== 'routeCertificate') {
      fields.push([key, records.value(row.presentation[key as keyof typeof row.presentation])])
    }
    fields.push(['points', records.alias(references.points, () => Array.from({ length: count }, (_, index) => point(start + index, references.vertices[index]!)))])
    if (row.labelPositionPresent) fields.push(['labelPosition', row.label === undefined ? undefined : point(row.label, references.label!)])
    if (row.labelBlock !== undefined) fields.push(['labelBlock', records.value(row.labelBlock)])
    if (Object.hasOwn(row.presentation, 'routeCertificate')) fields.push(['routeCertificate', records.value(row.presentation.routeCertificate)])
    const edge = records.record(fields)
    drawing.transferConstruction(at, edge)
    return edge
  })
  const notes = drawing.notes.map(row => records.record([...entries(stateNoteMetadata(row.source, row.textBlock, Boolean(row.across))), ...frame(row.box)]))
  const rootFields: Fields = assembledGraphFields<unknown, Fields>({
    width: () => geometry.boxes.width[read.canvas]!, height: () => geometry.boxes.height[read.canvas]!,
    nodes: () => nodes, edges: () => edges, groups: () => input.groupRoots.map(groups), noteCount: () => notes.length, notes: () => notes,
  }, fields => [...fields])
  for (const key of METADATA) {
    const value = read[key]
    if (value === undefined) continue
    if (key === 'title') {
      const title = read.title!, at = title.anchor
      rootFields.push(['title', { text: title.text, x: geometry.points.x[at]!, y: geometry.points.y[at]!, block: records.value(title.block) }])
    } else rootFields.push([key, records.value(value)])
  }
  return records.record(rootFields) as unknown as PositionedGraph
}

/** The final family check of a Swimlane drawing. */
export function swimlaneFinalCheck(read: ReturnType<typeof createSwimlaneStorage>, request: ResolvedRenderRequest, strategy: string): FinalCheck {
  return finalCheck(swimlaneProjectionRead(read), request, strategy, () => read.uncertifiedLayout)
}

/** The checked Swimlane drawing's fields, as the layout result. Positioned
 * consumers may still edit a Swimlane graph. */
export function swimlaneFinalResult(read: ReturnType<typeof createSwimlaneStorage>, check: FinalCheck): Required<FinalSourceValue> {
  const records = finalRecords()
  return finalResult(swimlanePositionedGraph(read, records), check, records)
}

/** A Swimlane drawing's fields, as a positioned graph. */
export function swimlanePositionedGraph(read: ReturnType<typeof createSwimlaneStorage>, records = finalRecords()): PositionedGraph {
  const geometry = read.geometry
  type Node = typeof read.nodes[number]
  type Group = typeof read.groups[number]
  type Edge = typeof read.edges[number]
  const keys = (item: Node | Group | Edge) => read.fields(item).filter((key): key is string => typeof key === 'string')
  const body = (item: Node | Group): unknown => records.alias(item, () => records.record(keys(item).map(key => [key,
    key === 'x' || key === 'y' || key === 'width' || key === 'height' ? read.frame(item)[key]
      : key === 'children' ? records.alias((item as Group).children, () => (item as Group).children.map(body))
        : records.value(item[key as keyof typeof item])])))
  const edge = (item: Edge): unknown => records.alias(item, () => records.record(keys(item).map(key => [key,
    records.value(key === 'points' ? read.points(item) : key === 'labelPosition' ? read.label(item) : item[key as keyof Edge]),
  ])))
  return records.record(read.rootFields!.map(key => [key,
    key === 'width' || key === 'height' ? geometry.boxes[key][read.canvas]!
      : key === 'nodes' ? records.alias(read.nodes, () => read.nodes.map(body))
        : key === 'groups' ? records.alias(read.groups, () => read.groups.map(body))
          : key === 'edges' ? records.alias(read.edges, () => read.edges.map(edge))
            : key === 'title' ? records.record(read.titleFields!.filter((field): field is string => typeof field === 'string').map(field => [field, field === 'x' || field === 'y' ? geometry.points[field][read.title!.anchor]! : records.value(read.title![field as 'text' | 'block'])]))
              : records.value(read.uncertifiedLayout),
  ])) as unknown as PositionedGraph
}

function swimlaneProjectionRead(read: ReturnType<typeof createSwimlaneStorage>): GraphProjectionRead<typeof read.nodes[number], typeof read.edges[number], typeof read.groups[number]> {
  const geometry = read.geometry
  return {
    nodes: () => read.nodes, edges: () => read.edges, groups: () => read.groups,
    width: () => geometry.boxes.width[read.canvas]!, height: () => geometry.boxes.height[read.canvas]!,
    nodeId: node => node.id, nodeShape: node => node.shape, nodeLabel: node => node.label, nodeBlock: node => node.labelBlock,
    nodeFrame: node => ({ ...read.frame(node), shape: node.shape, semanticShape: node.semanticShape, borders: node.borders, inlineStyle: node.inlineStyle }), image: node => node.image, icon: node => node.icon, imageFrame: node => node.imageFrame,
    edge: edge => edge, edgeBlock: edge => edge.labelBlock, points: read.points, anchor: read.label,
    groupId: group => group.id, groupLabel: group => group.label, groupFrame: read.frame, children: group => group.children,
    members: group => group.nodeIds, concurrency: group => group.concurrencyRegion, headerHeight: group => group.headerHeight,
  }
}
