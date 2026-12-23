import { finalFamilyReceipt, withFinalFamilyCheck } from '../../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import type { CertifiedRouteRead } from './candidate.ts'
import { assembledGraphFields, graphNodeMetadata, graphGroupMetadata, stateNoteMetadata } from '../../layout/positioned-metadata.ts'
import { routeProjectionRead } from './route/projection.ts'
import { projectGraphFields } from '../../agent/layout-to-rendered.ts'
import type { FlatFinalGraphProgram, FinalSourceValue } from '../../layout/positioned-values.ts'
import { transferConstructedBundleRoute } from '../../layout/bundle-routes.ts'
import type { GraphProjectionRead, GraphProjectionSink } from '../../agent/layout-to-rendered.ts'
import { assessRenderedLayoutHardViolations } from '../../family-rubric.ts'
import { projectionFromEntries } from '../../positioned-views/label-geometry.ts'
import type { RenderedLayout } from '../../agent/types.ts'
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'
import type { createSwimlaneStorage } from '../swimlane/storage.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'

// The Basalt Scene adapter's final fields: the selected slab encoded as a
// flat final-field programme, and that programme materialized once into the
// layout result every positioned consumer reads.

/** A field: a primitive value, or a reference to another row. */
export interface FinalFieldValue { readonly reference: boolean; readonly value: unknown }
export function finalFieldWriter() {
  const kind: FlatFinalGraphProgram['kind'][number][] = [], length: number[] = [], start: number[] = [], count: number[] = []
  const name: string[] = [], reference: boolean[] = [], value: unknown[] = [], immutable: unknown[] = [], witnesses: object[] = []
  const aliases = new WeakMap<object, FinalFieldValue>(), transferred = new Set<number>()
  const allocate = (type: FlatFinalGraphProgram['kind'][number], size = 0, retained?: object): FinalFieldValue => {
    const at = kind.length
    kind.push(type); length.push(size); immutable.push(retained); witnesses.push(({}))
    return ({ reference: true, value: at })
  }
  const fields = (target: FinalFieldValue, entries: readonly (readonly [string, FinalFieldValue])[]): FinalFieldValue => {
    if (!target.reference || typeof target.value !== 'number') throw new TypeError('Final encoding requires a record reference')
    start[target.value] = name.length; count[target.value] = entries.length
    for (const [key, entry] of entries) { name.push(key); reference.push(entry.reference); value.push(entry.value) }
    return target
  }
  const encode = (item: unknown): FinalFieldValue => {
    if (item === null || typeof item !== 'object') {
      if (typeof item === 'symbol' || typeof item === 'function') throw new TypeError('Final metadata requires source data fields')
      return ({ reference: false, value: item })
    }
    const prior = aliases.get(item)
    if (prior) return prior
    const opaque = isImmutablePixelTextPart(item)
    const target = allocate(opaque ? 'immutable' : Array.isArray(item) ? 'array' : 'record', Array.isArray(item) ? item.length : 0, opaque ? item : undefined)
    aliases.set(item, target)
    if (opaque) return fields(target, [])
    const entries: Array<readonly [string, FinalFieldValue]> = []
    for (const key of Object.keys(item)) {
      entries.push([key, encode((item as Record<string, unknown>)[key])])
    }
    return fields(target, entries)
  }
  const sink: GraphProjectionSink<FinalFieldValue> = {
    value: encode,
    record: entries => fields(allocate('record'), entries),
    list: entries => fields(allocate('array', entries.length), entries.map((entry, at) => [String(at), entry])),
  }
  return ({ ...sink,
    /** Actual opaque source references preserve equal-coordinate copies and
     * shared path/anchor aliases independently of their numeric values. */
    alias(token: object, create: () => FinalFieldValue): FinalFieldValue {
      const prior = aliases.get(token)
      if (prior) return prior
      const result = create(); aliases.set(token, result); return result
    },
    transferConstruction(target: FinalFieldValue, copy: (freshTarget: object) => void): void {
      if (!target.reference || typeof target.value !== 'number' || !witnesses[target.value] || transferred.has(target.value)) throw new TypeError('Construction needs its fresh encoded occurrence')
      transferred.add(target.value)
      copy(witnesses[target.value]!)
    },
    finish(root: FinalFieldValue): FlatFinalGraphProgram {
      if (!root.reference || typeof root.value !== 'number') throw new TypeError('Final program requires its root record')
      return ({ root: root.value, kind: (kind), length: (length), start: (start), count: (count), name: (name), reference: (reference), value: (value), immutable: (immutable), witnesses: (witnesses) })
    },
  })
}

/** Build the programme's records once. The caller owns every record. */
export function materializeFinalGraphProgram(program: FlatFinalGraphProgram): FinalSourceValue {
  const records: unknown[] = program.kind.map((kind, at) => kind === 'immutable' ? program.immutable[at] : kind === 'array' ? new Array(program.length[at]) : {})
  const item = (at: number): unknown => program.reference[at] ? records[program.value[at] as number] : program.value[at]
  for (let at = 0; at < records.length; at++) {
    if (program.kind[at] === 'immutable') continue
    const target = records[at] as Record<string, unknown>, first = program.start[at]!, end = first + program.count[at]!
    for (let field = first; field < end; field++) Object.defineProperty(target, program.name[field]!, { value: item(field), writable: true, enumerable: true, configurable: true })
    transferConstructedBundleRoute(program.witnesses[at]!, target)
  }
  return records[program.root] as FinalSourceValue
}

/** Actual selected post-title source fields, as data only. */
export function encodeRouteFinalFields(read: CertifiedRouteRead, metadata: readonly (readonly [string, unknown])[], request: ResolvedRenderRequest, strategy: string) {
  const input = (read.state).final, drawing = (read.state).drawing, geometry = input.geometry, writer = finalFieldWriter()
  const entries = (item: object): Array<readonly [string, FinalFieldValue]> => Object.entries(item).map(([key, value]) => [key, writer.value(value)])
  const frame = (at: number): Array<readonly [string, FinalFieldValue]> => [
    ['x', writer.value(geometry.boxes.x[at]!)], ['y', writer.value(geometry.boxes.y[at]!)],
    ['width', writer.value(geometry.boxes.width[at]!)], ['height', writer.value(geometry.boxes.height[at]!)],
  ]
  const nodes = drawing.nodes.map(row => {
    const source = graphNodeMetadata(row.source.id, row.source, row.inlineStyle, row.classNames), fields = [...entries(source.beforeGeometry), ...frame(row.box), ...entries(source.afterGeometry)]
    if (!source.beforeGeometry.labelBlock) fields.push(['labelBlock', writer.value(row.labelBlock)])
    if (row.iconFallbackBlock) fields.push(['iconFallbackBlock', writer.value(row.iconFallbackBlock)])
    return writer.record(fields)
  })
  const groups = (at: number): FinalFieldValue => {
    // A titled group is measured before placement (graphGroupTitleBlocks);
    // any other group's block is retained after its geometry (retainGraphText).
    const row = drawing.groups[at]!, titled = Boolean(row.source.label) && !row.source.concurrencyRegion
    const source = graphGroupMetadata(row.source.id, row.source, titled ? row.labelBlock : undefined, row.inlineStyle)
    const fields: Array<readonly [string, FinalFieldValue]> = [...entries(source.beforeGeometry), ...frame(row.box), ['children', writer.list(row.children.map(groups))], ...entries(source.afterGeometry)]
    if (!titled) fields.push(['labelBlock', writer.value(row.labelBlock)])
    fields.push(['headerHeight', writer.value(row.headerHeight)])
    const members = read.membership.get(at)
    if (members !== undefined) fields.push(['nodeIds', writer.value(members)])
    return writer.record(fields)
  }
  const point = (at: number, token: object) => writer.alias(token, () => writer.record([['x', writer.value(geometry.points.x[at]!)], ['y', writer.value(geometry.points.y[at]!)]]))
  const edges = drawing.edges.map((row, at) => {
    const references = input.sourceReferences(at), start = geometry.paths.pointStart[row.path]!, count = geometry.paths.pointCount[row.path]!
    if (references.vertices.length !== count) throw new TypeError('Final source point references changed length')
    const fields: Array<readonly [string, FinalFieldValue]> = []
    for (const key of Object.keys(row.presentation)) if (key !== 'routeCertificate') {
      fields.push([key, writer.value(row.presentation[key as keyof typeof row.presentation])])
    }
    fields.push(['points', writer.alias(references.points, () => writer.list(Array.from({ length: count }, (_, index) => point(start + index, references.vertices[index]!))))])
    if (row.labelPositionPresent) {
      if (row.label !== undefined && references.label === undefined) throw new TypeError('Final source anchor reference is unavailable')
      fields.push(['labelPosition', row.label === undefined ? writer.value(undefined) : point(row.label, references.label!)])
    } else if (row.label !== undefined) throw new TypeError('Absent final source field has an anchor')
    if (row.labelBlock !== undefined) fields.push(['labelBlock', writer.value(row.labelBlock)])
    if (Object.hasOwn(row.presentation, 'routeCertificate')) fields.push(['routeCertificate', writer.value(row.presentation.routeCertificate)])
    const result = writer.record(fields)
    writer.transferConstruction(result, target => drawing.transferConstruction(at, target))
    return result
  })
  const notes = drawing.notes.map(row => writer.record([...entries(stateNoteMetadata(row.source, row.textBlock, Boolean(row.across))), ...frame(row.box)]))
  const rootFields: Array<readonly [string, FinalFieldValue]> = assembledGraphFields<FinalFieldValue, Array<readonly [string, FinalFieldValue]>>({
    width: () => writer.value(geometry.boxes.width[read.canvas]!), height: () => writer.value(geometry.boxes.height[read.canvas]!),
    nodes: () => writer.list(nodes), edges: () => writer.list(edges), groups: () => writer.list(input.groupRoots.map(groups)), noteCount: () => notes.length, notes: () => writer.list(notes),
  }, fields => [...fields])
  for (const [key, value] of metadata) {
    checkRouteFinalMetadataField(read, key, value)
    if (key === 'title') {
      const title = read.title!
      const at = title.anchor
      rootFields.push(['title', writer.record([['text', writer.value(title.text)], ['x', writer.value(geometry.points.x[at]!)], ['y', writer.value(geometry.points.y[at]!)], ['block', writer.value(title.block)]])])
    } else rootFields.push([key, writer.value(value)])
  }
  const graph = writer.record(rootFields), projectionRead = routeProjectionRead(read.state, read.canvas, read.membership), projection = projectGraphFields(projectionRead, writer)
  checkRouteFinalRequest(read, request)
  return finishFinalFields(writer, graph, projection, projectionRead, request, strategy, () => read.uncertifiedLayout)
}

/** Assess the actual selected post-title fields without constructing a cache
 * graph root or encoding the projection: the check reads the slab through the
 * projection's accessors. The final-family policy is shared. */
export function assessRouteFinalLayout(read: CertifiedRouteRead, metadata: readonly (readonly [string, unknown])[], request: ResolvedRenderRequest, strategy: string): UncertifiedLayoutReceipt | undefined {
  for (const [key, value] of metadata) checkRouteFinalMetadataField(read, key, value)
  checkRouteFinalRequest(read, request)
  return finalProjectionReceipt(routeProjectionRead(read.state, read.canvas, read.membership), () => undefined, request, strategy, () => read.uncertifiedLayout)
}

function checkRouteFinalMetadataField(read: CertifiedRouteRead, key: string, value: unknown): void {
  if (key === 'title') {
    if (!read.title || value !== read.title) throw new TypeError('Final title fields require the actual checked title')
  } else if (key !== 'certification' && key !== 'uncertifiedLayout' && key !== 'layoutCost' && key !== 'layoutDecision') throw new TypeError('Unexpected final source metadata field')
}

function checkRouteFinalRequest(read: CertifiedRouteRead, request: ResolvedRenderRequest): void {
  if (request.source.originalText !== read.state.drawing.identities.source) throw new TypeError('Final family fields require this actual graph request')
}

/** The actual mutable Swimlane final-field programme and the same normalized
 * family projection/fold used by the original positioning controller. */
export function encodeSwimlaneFinalFields(read: ReturnType<typeof createSwimlaneStorage>, request: ResolvedRenderRequest, strategy: string) {
  const writer = finalFieldWriter(), geometry = read.geometry
  type Node = typeof read.nodes[number]
  type Group = typeof read.groups[number]
  type Edge = typeof read.edges[number]
  const body = (item: Node | Group): FinalFieldValue => writer.alias(item, () => writer.record(read.fields(item).filter((key): key is string => typeof key === 'string').map(key => {
    const value = key === 'x' || key === 'y' || key === 'width' || key === 'height' ? read.frame(item)[key]
      : key === 'children' ? undefined : item[key as keyof typeof item]
    return [key, key === 'children' ? writer.alias((item as Group).children, () => writer.list((item as Group).children.map(body))) : writer.value(value)]
  })))
  const edge = (item: Edge): FinalFieldValue => writer.alias(item, () => writer.record(read.fields(item).filter((key): key is string => typeof key === 'string').map(key => [key,
    writer.value(key === 'points' ? read.points(item) : key === 'labelPosition' ? read.label(item) : item[key as keyof Edge]),
  ])))
  const root = writer.record(read.rootFields!.map(key => {
    let value: FinalFieldValue
    if (key === 'width' || key === 'height') value = writer.value(geometry.boxes[key][read.canvas]!)
    else if (key === 'nodes') value = writer.alias(read.nodes, () => writer.list(read.nodes.map(body)))
    else if (key === 'groups') value = writer.alias(read.groups, () => writer.list(read.groups.map(body)))
    else if (key === 'edges') value = writer.alias(read.edges, () => writer.list(read.edges.map(edge)))
    else if (key === 'title') value = writer.record(read.titleFields!.filter((key): key is string => typeof key === 'string').map(field => [field, writer.value(field === 'x' || field === 'y' ? geometry.points[field][read.title!.anchor]! : read.title![field as 'text' | 'block'])]))
    else value = writer.value(read.uncertifiedLayout)
    return [key, value]
  }))
  const projectionRead = swimlaneProjectionRead(read), projection = projectGraphFields(projectionRead, writer)
  const captured = finishFinalFields(writer, root, projection, projectionRead, request, strategy, () => read.uncertifiedLayout)
  return { ...captured, program: { ...captured.program, mutable: true as const } }
}

/** Cold rendering needs the same final-family assessment, without a retained
 * graph/cache root. The normalized projection and policy are unchanged. */
export function assessSwimlaneFinalLayout(read: ReturnType<typeof createSwimlaneStorage>, request: ResolvedRenderRequest, strategy: string): UncertifiedLayoutReceipt | undefined {
  return finalProjectionReceipt(swimlaneProjectionRead(read), () => undefined, request, strategy, () => read.uncertifiedLayout)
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

const objectSink: GraphProjectionSink<unknown> = { value: value => value, record: fields => projectionFromEntries(fields), list: values => values }

/** The original final family check over the normalized projection of the
 * selected rows (`projectGraphFields`), read as plain records. A non-finite
 * value throws the projection's own error before any assessment. */
function finalProjectionReceipt<Node, Edge, Group>(read: GraphProjectionRead<Node, Edge, Group>, retain: () => void, request: ResolvedRenderRequest, strategy: string, previous: () => UncertifiedLayoutReceipt | undefined): UncertifiedLayoutReceipt | undefined {
  const family = resolvedRenderExecutionPlanOf(request).family.id
  if (family !== 'flowchart' && family !== 'state' && family !== 'swimlane') throw new TypeError('Final family fields require the actual graph family')
  const projected = projectGraphFields(read, objectSink) as Omit<RenderedLayout, 'kind'>
  return withFinalFamilyCheck(strategy, () => finalFamilyReceipt(request, strategy, assessRenderedLayoutHardViolations({ ...projected, kind: family }), retain, previous))
}

function finishFinalFields<Node, Edge, Group>(writer: ReturnType<typeof finalFieldWriter>, graph: FinalFieldValue, projection: FinalFieldValue, read: GraphProjectionRead<Node, Edge, Group>, request: ResolvedRenderRequest, strategy: string, previous: () => UncertifiedLayoutReceipt | undefined) {
  let retainedProjection: FinalFieldValue | undefined
  const uncertifiedLayout = finalProjectionReceipt(read, () => { retainedProjection = projection }, request, strategy, previous)
  if (!retainedProjection) throw new TypeError('Final family projection was not retained')
  const resultFields: Array<readonly [string, FinalFieldValue]> = [['positioned', graph]]
  if (uncertifiedLayout) resultFields.push(['uncertifiedLayout', writer.value(uncertifiedLayout)])
  const root = writer.record([['result', writer.record(resultFields)], ['projection', retainedProjection]])
  return ({ program: writer.finish(root), uncertifiedLayout })
}
