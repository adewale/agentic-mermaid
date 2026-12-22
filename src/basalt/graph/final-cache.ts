import { finalFamilyReceipt, withFinalFamilyCheck } from '../../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { assessFamilyLayoutRead, isBox } from '../../family-rubric.ts'
import type { CertifiedRouteRead } from './candidate.ts'
import { assembledGraphFields, graphNodeMetadata, graphGroupMetadata, stateNoteMetadata } from '../../layout/positioned-metadata.ts'
import { finalGraphProgramFields } from '../../layout/final-graph-program.ts'
import { type RouteStorage } from './route/model.ts'
import { projectGraphFields } from '../../agent/layout-to-rendered.ts'
import type { FlatFinalGraphProgram } from '../../layout/positioned-values.ts'
import type { GraphProjectionSink } from '../../agent/layout-to-rendered.ts'
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'
import type { createSwimlaneStorage } from '../swimlane/storage.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'

/** Encoding references are not geometry objects or authorization. The cache
 * manager alone may retain a completed source-equivalent final program. */
export interface FinalFieldValue { readonly reference: boolean; readonly value: unknown }
export function finalFieldWriter() {
  const kind: FlatFinalGraphProgram['kind'][number][] = [], length: number[] = [], nullPrototype: boolean[] = [], start: number[] = [], count: number[] = []
  const name: string[] = [], reference: boolean[] = [], value: unknown[] = [], immutable: unknown[] = [], witnesses: object[] = []
  const aliases = new WeakMap<object, FinalFieldValue>(), transferred = new Set<number>()
  const allocate = (type: FlatFinalGraphProgram['kind'][number], size = 0, nullProto = false, retained?: object): FinalFieldValue => {
    const at = kind.length
    kind.push(type); length.push(size); nullPrototype.push(nullProto); immutable.push(retained); witnesses.push(({}))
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
    const target = allocate(opaque ? 'immutable' : Array.isArray(item) ? 'array' : 'record', Array.isArray(item) ? item.length : 0, false, opaque ? item : undefined)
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
    inspect(root: FinalFieldValue): FlatFinalGraphProgram {
      if (!root.reference || typeof root.value !== 'number') throw new TypeError('Final program requires its root record')
      return ({ root: root.value, kind, length, nullPrototype, start, count, name, reference, value, immutable, witnesses, weight: 0 })
    },
    finish(root: FinalFieldValue, weight: number): FlatFinalGraphProgram {
      if (!root.reference || typeof root.value !== 'number') throw new TypeError('Final program requires its root record')
      return ({ root: root.value, kind: (kind), length: (length), nullPrototype: (nullPrototype), start: (start), count: (count), name: (name), reference: (reference), value: (value), immutable: (immutable), witnesses: (witnesses), weight })
    },
  })
}

export { finalProgramResidency } from '../../layout/final-graph-program.ts'

/** Run the ORIGINAL final family projection over current constructor rows.
 * Its result is encoded directly, never a RenderedLayout/PositionedGraph. */
export function encodeRouteProjection(state: RouteStorage, canvas: number, membership: ReadonlyMap<number, readonly string[]>, writer: GraphProjectionSink<FinalFieldValue>, debug = false): FinalFieldValue {
  const input = (state).final, drawing = (state).drawing, geometry = input.geometry
  const frame = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]! })
  const value = projectGraphFields<number, number, number, FinalFieldValue>({
    nodes: () => drawing.nodes.map((_, at) => at), edges: () => input.edges.map((_, at) => at), groups: () => input.groupRoots,
    width: () => geometry.boxes.width[canvas]!, height: () => geometry.boxes.height[canvas]!,
    nodeId: at => drawing.nodes[at]!.source.id, nodeLabel: at => drawing.nodes[at]!.source.label, nodeShape: at => drawing.nodes[at]!.source.shape,
    nodeBlock: at => drawing.nodes[at]!.labelBlock,
    nodeFrame(at) { const row = drawing.nodes[at]!; return { ...frame(row.box), shape: row.source.shape, semanticShape: row.source.semanticShape, borders: row.source.borders, inlineStyle: row.inlineStyle } },
    image: at => drawing.nodes[at]!.source.image, icon: at => drawing.nodes[at]!.source.icon, imageFrame: at => drawing.nodes[at]!.source.imageFrame,
    edge: at => input.edges[at]!.presentation, edgeBlock: at => input.edges[at]!.labelBlock,
    points: at => input.pathPoints(input.edges[at]!.path), anchor(at) { const value = input.edges[at]!.label; return value === undefined ? undefined : input.point(value) },
    groupId: at => input.groups[at]!.id, groupLabel: at => input.groups[at]!.label, groupFrame: at => frame(input.groups[at]!.box),
    children: at => input.groups[at]!.children, members: at => membership.get(at) ?? input.groups[at]!.nodeIds,
    concurrency: at => input.groups[at]!.concurrencyRegion, headerHeight: at => input.groups[at]!.headerHeight,
  }, writer, { debug })
  return value
}

/** Actual selected post-title source fields. This produces data only: cache
 * publication remains the closed candidate/manager operation's authority. */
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
    const row = drawing.groups[at]!, source = graphGroupMetadata(row.source.id, row.source, row.labelBlock, row.inlineStyle)
    const fields: Array<readonly [string, FinalFieldValue]> = [...entries(source.beforeGeometry), ...frame(row.box), ['children', writer.list(row.children.map(groups))], ...entries(source.afterGeometry), ['headerHeight', writer.value(row.headerHeight)]]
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
  const graph = writer.record(rootFields), projection = encodeRouteProjection(read.state, read.canvas, read.membership, writer)
  checkRouteFinalRequest(read, request)
  return finishFinalFields(writer, graph, projection, request, strategy, () => read.uncertifiedLayout)
}

/** Assess the actual selected post-title fields without constructing a cache
 * graph root. The normalized projection and final-family policy are shared. */
export function assessRouteFinalLayout(read: CertifiedRouteRead, metadata: readonly (readonly [string, unknown])[], request: ResolvedRenderRequest, strategy: string): UncertifiedLayoutReceipt | undefined {
  for (const [key, value] of metadata) checkRouteFinalMetadataField(read, key, value)
  const writer = finalFieldWriter(), projection = encodeRouteProjection(read.state, read.canvas, read.membership, writer)
  checkRouteFinalRequest(read, request)
  return finalProjectionReceipt(writer, projection, request, strategy, () => read.uncertifiedLayout).uncertifiedLayout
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
  const projection = encodeSwimlaneProjection(read, writer, geometry)
  const captured = finishFinalFields(writer, root, projection, request, strategy, () => read.uncertifiedLayout)
  return { ...captured, program: { ...captured.program, mutable: true as const } }
}

/** Cold rendering needs the same final-family assessment, without a retained
 * graph/cache root. The normalized projection and policy are unchanged. */
export function assessSwimlaneFinalLayout(read: ReturnType<typeof createSwimlaneStorage>, request: ResolvedRenderRequest, strategy: string): UncertifiedLayoutReceipt | undefined {
  const writer = finalFieldWriter(), projection = encodeSwimlaneProjection(read, writer, read.geometry)
  return finalProjectionReceipt(writer, projection, request, strategy, () => read.uncertifiedLayout).uncertifiedLayout
}

function encodeSwimlaneProjection(read: ReturnType<typeof createSwimlaneStorage>, writer: ReturnType<typeof finalFieldWriter>, geometry: typeof read.geometry): FinalFieldValue {
  return projectGraphFields<typeof read.nodes[number], typeof read.edges[number], typeof read.groups[number], FinalFieldValue>({
    nodes: () => read.nodes, edges: () => read.edges, groups: () => read.groups,
    width: () => geometry.boxes.width[read.canvas]!, height: () => geometry.boxes.height[read.canvas]!,
    nodeId: node => node.id, nodeShape: node => node.shape, nodeLabel: node => node.label, nodeBlock: node => node.labelBlock,
    nodeFrame: node => ({ ...read.frame(node), shape: node.shape, semanticShape: node.semanticShape, borders: node.borders, inlineStyle: node.inlineStyle }), image: node => node.image, icon: node => node.icon, imageFrame: node => node.imageFrame,
    edge: edge => edge, edgeBlock: edge => edge.labelBlock, points: read.points, anchor: read.label,
    groupId: group => group.id, groupLabel: group => group.label, groupFrame: read.frame, children: group => group.children,
    members: group => group.nodeIds, concurrency: group => group.concurrencyRegion, headerHeight: group => group.headerHeight,
  }, writer)
}

function finalProjectionReceipt(writer: ReturnType<typeof finalFieldWriter>, projection: FinalFieldValue, request: ResolvedRenderRequest, strategy: string, previous: () => UncertifiedLayoutReceipt | undefined) {
  const family = resolvedRenderExecutionPlanOf(request).family.id
  if (family !== 'flowchart' && family !== 'state') throw new TypeError('Final family fields require the actual graph family')
  let retainedProjection: FinalFieldValue | undefined
  const uncertifiedLayout = withFinalFamilyCheck(strategy, () => finalFamilyReceipt(request, strategy, assessFinalProjection(writer.inspect(projection), family).violations, () => { retainedProjection = projection }, previous))
  if (!retainedProjection) throw new TypeError('Final family projection was not retained')
  return { retainedProjection, uncertifiedLayout }
}

function finishFinalFields(writer: ReturnType<typeof finalFieldWriter>, graph: FinalFieldValue, projection: FinalFieldValue, request: ResolvedRenderRequest, strategy: string, previous: () => UncertifiedLayoutReceipt | undefined) {
  const { retainedProjection, uncertifiedLayout } = finalProjectionReceipt(writer, projection, request, strategy, previous)
  const resultFields: Array<readonly [string, FinalFieldValue]> = [['positioned', graph]]
  if (uncertifiedLayout) resultFields.push(['uncertifiedLayout', writer.value(uncertifiedLayout)])
  const root = writer.record([['result', writer.record(resultFields)], ['projection', retainedProjection]])
  return ({ program: writer.finish(root, 0), uncertifiedLayout })
}

/** The complete EXISTING normalized-family fold, over encoded source fields.
 * This is distinct from both candidate route assessment and paint evidence. */
export function assessFinalProjection(program: FlatFinalGraphProgram, family: 'flowchart' | 'state') {
  const fields = finalGraphProgramFields(program), projection = program.root
  const ref = (at: number, key: string): number => { const value = fields.reference(at, key); if (value === undefined) throw new TypeError('Final projection field is unavailable'); return value }
  const members = (key: string) => { const value = fields.reference(projection, key); return value === undefined ? [] : fields.list(value) }
  const bounds = ref(projection, 'bounds')
  const rect = (at: number) => ({ x: fields.number(at, 'x'), y: fields.number(at, 'y'), w: fields.number(at, 'w'), h: fields.number(at, 'h') })
  const optionalRect = (at: number, key: string) => { const value = fields.reference(at, key); return value === undefined ? undefined : rect(value) }
  const visibility = (at: number, key: string): 'visible' | 'hidden' | 'semantic' | undefined => {
    const value = fields.scalar(at, key)
    if (value !== undefined && value !== 'visible' && value !== 'hidden' && value !== 'semantic') throw new TypeError('Final projection visibility is unavailable')
    return value
  }
  return assessFamilyLayoutRead<number, number, number, number>({
    nodes: () => members('nodes'), edges: () => members('edges'), groups: () => members('groups'), labels: () => members('labels'),
    kind: () => family, width: () => fields.number(bounds, 'w'), height: () => fields.number(bounds, 'h'),
    nodeId: at => fields.string(at, 'id'), nodeRect: rect, nodeLabelBounds: at => optionalRect(at, 'labelBounds'), nodeLabelVisibility: at => visibility(at, 'labelVisibility'),
    nodeIsBox: at => isBox({ shape: fields.string(at, 'shape') }), edgeId: at => fields.string(at, 'id'),
    edgeLabelBounds(at) { const label = fields.reference(at, 'label'); return label === undefined ? undefined : optionalRect(label, 'bounds') },
    *points(at) { for (const point of fields.list(ref(at, 'path'))) yield [fields.number(point, '0'), fields.number(point, '1')] },
    labelId: at => fields.string(at, 'id'), labelBounds: at => optionalRect(at, 'bounds'), labelVisibility: at => visibility(at, 'visibility'),
    groupId: at => fields.string(at, 'id'), groupRect: rect,
    parent(at) { const value = fields.scalar(at, 'parentId'); if (value !== undefined && typeof value !== 'string') throw new TypeError('Final parent identity is unavailable'); return value },
    members(at) { const value = fields.value(at, 'members'); if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new TypeError('Final source group membership is unavailable'); return value },
  })
}
