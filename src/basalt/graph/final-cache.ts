import { finalFamilyReceipt, withFinalFamilyCheck } from '../../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { assessFamilyLayoutRead, isBox } from '../../family-rubric.ts'
import type { CertifiedRouteRead } from './candidate.ts'
import { assembledGraphFields, graphNodeMetadata, graphGroupMetadata, stateNoteMetadata, finalGraphProgramFields } from '../../layout/positioned-values.ts'
import { readRouteFinalInputs, readRouteDrawingInputs, type RouteStorage } from './route/model.ts'
import { projectGraphFields } from '../../agent/layout-to-rendered.ts'
import type { FlatFinalGraphProgram } from '../../layout/positioned-values.ts'
import type { GraphProjectionSink } from '../../agent/layout-to-rendered.ts'
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'

/** Encoding references are not geometry objects or authorization. The cache
 * manager alone may retain a completed source-equivalent final program. */
export interface FinalFieldValue { readonly reference: boolean; readonly value: unknown }
export function finalFieldWriter() {
  const kind: FlatFinalGraphProgram['kind'][number][] = [], length: number[] = [], nullPrototype: boolean[] = [], start: number[] = [], count: number[] = []
  const name: string[] = [], reference: boolean[] = [], value: unknown[] = [], immutable: unknown[] = [], witnesses: object[] = []
  const aliases = new WeakMap<object, FinalFieldValue>(), transferred = new Set<number>()
  const allocate = (type: FlatFinalGraphProgram['kind'][number], size = 0, nullProto = false, retained?: object): FinalFieldValue => {
    const at = kind.length
    kind.push(type); length.push(size); nullPrototype.push(nullProto); immutable.push(retained); witnesses.push(Object.freeze({}))
    return Object.freeze({ reference: true, value: at })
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
      return Object.freeze({ reference: false, value: item })
    }
    const prior = aliases.get(item)
    if (prior) return prior
    const opaque = isImmutablePixelTextPart(item), prototype = Object.getPrototypeOf(item)
    if (!opaque && !Array.isArray(item) && prototype !== Object.prototype && prototype !== null) throw new TypeError('Final metadata has no admitted field encoding')
    const target = allocate(opaque ? 'immutable' : Array.isArray(item) ? 'array' : 'record', Array.isArray(item) ? item.length : 0, prototype === null, opaque ? item : undefined)
    aliases.set(item, target)
    if (opaque) return fields(target, [])
    const entries: Array<readonly [string, FinalFieldValue]> = []
    for (const key of Object.keys(item)) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key)
      if (!descriptor || !('value' in descriptor)) throw new TypeError('Final metadata cannot execute a field accessor')
      entries.push([key, encode(descriptor.value)])
    }
    return fields(target, entries)
  }
  const sink: GraphProjectionSink<FinalFieldValue> = {
    value: encode,
    record: entries => fields(allocate('record'), entries),
    list: entries => fields(allocate('array', entries.length), entries.map((entry, at) => [String(at), entry])),
  }
  return Object.freeze({ ...sink,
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
      return Object.freeze({ root: root.value, kind, length, nullPrototype, start, count, name, reference, value, immutable, witnesses, weight: 0 })
    },
    finish(root: FinalFieldValue, weight: number): FlatFinalGraphProgram {
      if (!root.reference || typeof root.value !== 'number') throw new TypeError('Final program requires its root record')
      return Object.freeze({ root: root.value, kind: Object.freeze(kind), length: Object.freeze(length), nullPrototype: Object.freeze(nullPrototype), start: Object.freeze(start), count: Object.freeze(count), name: Object.freeze(name), reference: Object.freeze(reference), value: Object.freeze(value), immutable: Object.freeze(immutable), witnesses: Object.freeze(witnesses), weight })
    },
  })
}

export { finalProgramResidency } from '../../layout/positioned-values.ts'

/** Run the ORIGINAL final family projection over current constructor rows.
 * Its result is encoded directly, never a RenderedLayout/PositionedGraph. */
export function encodeRouteProjection(state: RouteStorage, canvas: number, membership: ReadonlyMap<number, readonly string[]>, writer: GraphProjectionSink<FinalFieldValue>, debug = false): FinalFieldValue {
  const input = readRouteFinalInputs(state), drawing = readRouteDrawingInputs(state), geometry = input.geometry, revision = geometry.revision
  if (drawing.geometry.identity !== geometry.identity) throw new TypeError('Final projection source changed columns')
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
  input.verify(); drawing.verify()
  if (geometry.revision !== revision) throw new TypeError('Final projection geometry changed during its field program')
  return value
}

/** Actual selected post-title source fields. This produces data only: cache
 * publication remains the closed candidate/manager operation's authority. */
export function encodeRouteFinalFields(read: CertifiedRouteRead, metadata: readonly (readonly [string, unknown])[], request: ResolvedRenderRequest, strategy: string) {
  const input = readRouteFinalInputs(read.state), drawing = readRouteDrawingInputs(read.state), geometry = input.geometry, revision = geometry.revision, writer = finalFieldWriter()
  const entries = (item: object): Array<readonly [string, FinalFieldValue]> => Object.keys(item).map(key => {
    const descriptor = Object.getOwnPropertyDescriptor(item, key)
    if (!descriptor || !('value' in descriptor)) throw new TypeError('Final source fields require data properties')
    return [key, writer.value(descriptor.value)]
  })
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
      const descriptor = Object.getOwnPropertyDescriptor(row.presentation, key)
      if (!descriptor || !('value' in descriptor)) throw new TypeError('Final edge metadata cannot execute an accessor')
      fields.push([key, writer.value(descriptor.value)])
    }
    fields.push(['points', writer.alias(references.points, () => writer.list(Array.from({ length: count }, (_, index) => point(start + index, references.vertices[index]!))))])
    if (row.labelPositionPresent) {
      if (row.label !== undefined && references.label === undefined) throw new TypeError('Final source anchor reference is unavailable')
      fields.push(['labelPosition', row.label === undefined ? writer.value(undefined) : point(row.label, references.label!)])
    } else if (row.label !== undefined) throw new TypeError('Absent final source field has an anchor')
    if (row.labelBlock !== undefined) fields.push(['labelBlock', writer.value(row.labelBlock)])
    const certificate = Object.getOwnPropertyDescriptor(row.presentation, 'routeCertificate')
    if (certificate) {
      if (!('value' in certificate)) throw new TypeError('Final source claim is not a data field')
      fields.push(['routeCertificate', writer.value(certificate.value)])
    }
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
    if (key === 'title') {
      const title = read.title
      if (!title || value !== title) throw new TypeError('Final title fields require the actual checked title')
      const at = title.anchor
      rootFields.push(['title', writer.record([['text', writer.value(title.text)], ['x', writer.value(geometry.points.x[at]!)], ['y', writer.value(geometry.points.y[at]!)], ['block', writer.value(title.block)]])])
    } else if (key === 'certification' || key === 'uncertifiedLayout' || key === 'layoutCost' || key === 'layoutDecision') rootFields.push([key, writer.value(value)])
    else throw new TypeError('Unexpected final source metadata field')
  }
  const graph = writer.record(rootFields), projection = encodeRouteProjection(read.state, read.canvas, read.membership, writer)
  const family = resolvedRenderExecutionPlanOf(request).family.id
  if (family !== 'flowchart' && family !== 'state' || request.source.originalText !== drawing.identities.source) throw new TypeError('Final family fields require this actual graph request')
  let retainedProjection: FinalFieldValue | undefined
  const uncertifiedLayout = withFinalFamilyCheck(strategy, () => finalFamilyReceipt(request, strategy, assessFinalProjection(writer.inspect(projection), family).violations, () => { retainedProjection = projection }, () => read.uncertifiedLayout))
  if (!retainedProjection) throw new TypeError('Final family projection was not retained')
  const resultFields: Array<readonly [string, FinalFieldValue]> = [['positioned', graph]]
  if (uncertifiedLayout) resultFields.push(['uncertifiedLayout', writer.value(uncertifiedLayout)])
  const root = writer.record([['result', writer.record(resultFields)], ['projection', retainedProjection]])
  input.verify(); drawing.verify()
  if (geometry.revision !== revision) throw new TypeError('Final source changed during flat capture')
  return Object.freeze({ program: writer.finish(root, 0), uncertifiedLayout })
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
