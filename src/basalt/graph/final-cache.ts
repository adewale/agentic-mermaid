import { readRouteFinalInputs, readRouteDrawingInputs, type RouteStorage } from './route/model.ts'
import { projectGraphFields } from '../../agent/layout-to-rendered.ts'
import { estimatedResidency } from '../../experimental/cache-residency.ts'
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
    finish(root: FinalFieldValue, weight: number): FlatFinalGraphProgram {
      if (!root.reference || typeof root.value !== 'number') throw new TypeError('Final program requires its root record')
      return Object.freeze({ root: root.value, kind: Object.freeze(kind), length: Object.freeze(length), nullPrototype: Object.freeze(nullPrototype), start: Object.freeze(start), count: Object.freeze(count), name: Object.freeze(name), reference: Object.freeze(reference), value: Object.freeze(value), immutable: Object.freeze(immutable), witnesses: Object.freeze(witnesses), weight })
    },
  })
}

/** Reuse the ORIGINAL residency walker. Field tokens carry only identity;
 * coordinates remain primitive values in the final program columns. */
export function finalProgramResidency(program: FlatFinalGraphProgram, limit: number, opaque?: (item: object) => number | undefined): number {
  const rows = new Map<object, number>(), handles: object[] = []
  for (const [at, kind] of program.kind.entries()) {
    if (kind !== 'record' && kind !== 'array' && kind !== 'immutable') throw new TypeError('Final field residency requires its admitted record program')
    const handle = kind === 'immutable' ? program.immutable[at] : program.witnesses[at]
    if (!handle || typeof handle !== 'object') throw new TypeError('Final residency record is unavailable')
    handles.push(handle); if (kind !== 'immutable') rows.set(handle, at)
  }
  const fields = function* (item: object): Iterable<readonly [string, unknown]> {
    const at = rows.get(item)
    if (at === undefined) throw new TypeError('Final residency received an unrelated record')
    const start = program.start[at]!, end = start + program.count[at]!
    for (let index = start; index < end; index++) yield [program.name[index]!, program.reference[index] ? handles[program.value[index] as number] : program.value[index]]
  }
  return estimatedResidency(handles[program.root], limit, opaque, fields)
}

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
