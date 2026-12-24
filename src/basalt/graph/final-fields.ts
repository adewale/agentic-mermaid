import { finalFamilyReceipt, withFinalFamilyCheck } from '../../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import type { CertifiedRouteRead } from './resolved-candidate.ts'
import { assembledGraphFields, graphNodeMetadata, graphGroupMetadata, stateNoteMetadata } from '../../layout/positioned-metadata.ts'
import { routeProjectionRead } from './route/projection.ts'
import { projectGraphFields, projectedGroupMembers, projectedNodeLabelPoint } from '../../agent/layout-to-rendered.ts'
import { toFinite } from '../../agent/types.ts'
import { calculatePathMidpoint } from '../../layout/geometry.ts'
import type { FinalSourceValue } from '../../layout/positioned-values.ts'
import type { GraphProjectionRead, GraphProjectionSink } from '../../agent/layout-to-rendered.ts'
import type { FamilyLayoutResult, FamilyPositionedView } from '../../agent/families.ts'
import { assessFamilyLayoutRead, isBox, type FamilyHardRead } from '../../family-rubric.ts'
import { projectionFromEntries } from '../../positioned-views/label-geometry.ts'
import { isImmutablePixelTextPart, type PixelTextBlock } from '../../shared/prepared-text.ts'
import type { createSwimlaneStorage } from '../swimlane/storage.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'

// The final family check of the selected slab, and the Basalt Scene adapter's
// final fields: the layout result every positioned consumer reads, written
// from the slab once, and the projection it keeps.

/** The final family check's receipt. */
export interface FinalCheck { readonly uncertifiedLayout: UncertifiedLayoutReceipt | undefined }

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

type Rect = { x: number; y: number; w: number; h: number }

/** The hard fold's read of the selected rows: the numbers the normalized
 * projection (`projectGraphFields`) gives, each read once in its order, so a
 * non-finite value throws the projection's own error before any assessment.
 * No record is made; an edge id is the projection's, made only when a finding
 * names it. */
function graphHardRead<Node, Edge, Group>(read: GraphProjectionRead<Node, Edge, Group>, kind: string): FamilyHardRead<number, number, number, never> {
  const rect = (x: number, y: number, w: number, h: number): Rect => ({ x: toFinite(x), y: toFinite(y), w: toFinite(w), h: toFinite(h) })
  const label = (block: PixelTextBlock | undefined, at: { x: number; y: number }) => block && rect(at.x - block.width / 2, at.y - block.height / 2, block.width, block.height)
  const nodes = read.nodes(), edges = read.edges()
  const nodeRects: Rect[] = [], nodeLabels: (Rect | undefined)[] = [], paths: (readonly number[])[][] = [], edgeLabels: (Rect | undefined)[] = []
  for (const node of nodes) {
    const at = projectedNodeLabelPoint(read, node), frame = read.nodeFrame(node)
    nodeRects.push(rect(frame.x, frame.y, frame.width, frame.height))
    nodeLabels.push(label(read.nodeBlock(node), at))
  }
  for (const edge of edges) {
    const points = read.points(edge), at = read.edge(edge).label ? (read.anchor(edge) ?? calculatePathMidpoint(points)) : undefined
    paths.push(points.map(point => [toFinite(point.x), toFinite(point.y)]))
    edgeLabels.push(at && label(read.edgeBlock(edge), { x: toFinite(at.x), y: toFinite(at.y) }))
  }
  const groups: Group[] = [], parents: (string | undefined)[] = [], members: string[][] = [], groupRects: Rect[] = []
  const visit = (group: Group, parent?: string): void => {
    const frame = read.groupFrame(group), header = read.headerHeight(group)
    groups.push(group); parents.push(parent); members.push(projectedGroupMembers(read, group, nodes))
    groupRects.push(rect(frame.x, frame.y, frame.width, frame.height))
    if (!read.concurrency(group) && header !== undefined && header > 0) toFinite(header)
    for (const child of read.children(group)) visit(child, read.groupId(group))
  }
  for (const group of read.groups()) visit(group)
  const width = toFinite(read.width()), height = toFinite(read.height())
  const indices = (length: number) => Array.from({ length }, (_, at) => at)
  const nodeIndices = indices(nodes.length), edgeIndices = indices(edges.length), groupIndices = indices(groups.length)
  let edgeIds: string[] | undefined
  return {
    nodes: () => nodeIndices, edges: () => edgeIndices, groups: () => groupIndices, labels: () => [],
    width: () => width, height: () => height, kind: () => kind,
    nodeId: at => read.nodeId(nodes[at]!), nodeRect: at => nodeRects[at]!, nodeLabelBounds: at => nodeLabels[at], nodeLabelVisibility: () => undefined,
    nodeIsBox: at => isBox({ shape: read.nodeShape(nodes[at]!) }),
    edgeId: at => (edgeIds ??= (projectGraphFields(read, objectSink) as FamilyPositionedView).edges.map(edge => edge.id))[at]!,
    edgeLabelBounds: at => edgeLabels[at], points: at => paths[at]!,
    labelId: at => at, labelBounds: () => undefined, labelVisibility: () => undefined,
    groupId: at => read.groupId(groups[at]!), groupRect: at => groupRects[at]!, parent: at => parents[at], members: at => members[at]!,
  }
}

/** The original final family check over the selected rows. */
function finalCheck<Node, Edge, Group>(read: GraphProjectionRead<Node, Edge, Group>, request: ResolvedRenderRequest, strategy: string, previous: () => UncertifiedLayoutReceipt | undefined): FinalCheck {
  const kind = resolvedRenderExecutionPlanOf(request).family.id
  return { uncertifiedLayout: withFinalFamilyCheck(strategy, () =>
    finalFamilyReceipt(request, strategy, assessFamilyLayoutRead(graphHardRead(read, kind)).violations, () => {}, previous)) }
}

/** A checked layout's result and its normalized projection. */
function finalResult<Node, Edge, Group>(records: ReturnType<typeof finalRecords>, positioned: unknown, check: FinalCheck, read: GraphProjectionRead<Node, Edge, Group>): Required<FinalSourceValue> {
  const result: Fields = [['positioned', positioned]]
  if (check.uncertifiedLayout) result.push(['uncertifiedLayout', records.value(check.uncertifiedLayout)])
  return { result: records.record(result) as unknown as FamilyLayoutResult, projection: projectGraphFields(read, objectSink) as FamilyPositionedView }
}

/** The final family check of the selected route slab. */
export function routeFinalCheck(read: CertifiedRouteRead, request: ResolvedRenderRequest, strategy: string): FinalCheck {
  return finalCheck(routeProjectionRead(read.state, read.canvas, read.membership), request, strategy, () => read.uncertifiedLayout)
}

/** The checked route slab's post-title fields, as the layout result. */
export function routeFinalResult(read: CertifiedRouteRead, metadata: readonly (readonly [string, unknown])[], check: FinalCheck): Required<FinalSourceValue> {
  const input = read.state.final, drawing = read.state.drawing, geometry = input.geometry, records = finalRecords()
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
  for (const [key, value] of metadata) {
    if (key === 'title') {
      const title = read.title!, at = title.anchor
      rootFields.push(['title', { text: title.text, x: geometry.points.x[at]!, y: geometry.points.y[at]!, block: records.value(title.block) }])
    } else rootFields.push([key, records.value(value)])
  }
  return finalResult(records, records.record(rootFields), check, routeProjectionRead(read.state, read.canvas, read.membership))
}

/** The final family check of a Swimlane drawing. */
export function swimlaneFinalCheck(read: ReturnType<typeof createSwimlaneStorage>, request: ResolvedRenderRequest, strategy: string): FinalCheck {
  return finalCheck(swimlaneProjectionRead(read), request, strategy, () => read.uncertifiedLayout)
}

/** The checked Swimlane drawing's fields, as the layout result. Positioned
 * consumers may still edit a Swimlane graph. */
export function swimlaneFinalResult(read: ReturnType<typeof createSwimlaneStorage>, check: FinalCheck): Required<FinalSourceValue> {
  const records = finalRecords(), geometry = read.geometry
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
  const root = records.record(read.rootFields!.map(key => [key,
    key === 'width' || key === 'height' ? geometry.boxes[key][read.canvas]!
      : key === 'nodes' ? records.alias(read.nodes, () => read.nodes.map(body))
        : key === 'groups' ? records.alias(read.groups, () => read.groups.map(body))
          : key === 'edges' ? records.alias(read.edges, () => read.edges.map(edge))
            : key === 'title' ? records.record(read.titleFields!.filter((field): field is string => typeof field === 'string').map(field => [field, field === 'x' || field === 'y' ? geometry.points[field][read.title!.anchor]! : records.value(read.title![field as 'text' | 'block'])]))
              : records.value(read.uncertifiedLayout),
  ]))
  return finalResult(records, root, check, swimlaneProjectionRead(read))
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
