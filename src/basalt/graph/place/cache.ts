import type { ElkNode } from 'elkjs'
import { ELK_CACHE_ENABLED, ELK_CACHE_MAX_RESIDENCY, elkCacheKey, readElkCache, storeElkCache, type ElkCacheKey } from '../../../elk-instance.ts'
import { estimatedResidency } from '../../../experimental/cache-residency.ts'
import { observeCache } from '../../../performance-observations.ts'
import { fitSizeToLayoutGrid, snapToLayoutGrid } from '../../../shared/layout-grid.ts'
import type { DensePlacementTopology } from './topology.ts'

type Point = Readonly<{ x: number; y: number }>
type ShapeEmission = Readonly<{ kind: 'graph' | 'node' | 'port' | 'label'; at: number; scope: number; x: number; y: number; width: number; height: number }>
type EdgeEmission = Readonly<{ kind: 'edge'; at: number; scope: number; container: number; points?: readonly Point[]; junctions?: readonly Point[]; incomingShape?: number; outgoingShape?: number }>
export type PlacementEmissionEvent = ShapeEmission | EdgeEmission
export interface PlacementEmission {
  readonly events: Iterable<PlacementEmissionEvent>
  readonly parents: readonly (number | undefined)[]
  readonly nodeLabels: readonly (readonly number[])[]
  readonly nodePorts: readonly (readonly number[])[]
  readonly ports: readonly Readonly<{ id: string; node: number; labels: readonly number[] }>[]
  readonly labels: readonly Readonly<{ id?: string; text?: string; frame: number; node?: number; edge?: number; port: boolean }>[]
  readonly edgeLabels: readonly (readonly number[])[]
}

type Ref = Readonly<{ ref: number }>
type Value = undefined | null | boolean | number | string | bigint | Ref
type FlatRecord = Readonly<{
  kind: 'object' | 'array' | 'map' | 'set' | 'opaque' | 'view' | 'error'
  length?: number
  fields: readonly (readonly [string, Value])[]
  entries?: readonly (readonly [Value, Value])[]
  values?: readonly Value[]
  opaque?: object
  buffer?: Value
  offset?: number
  viewKind?: string
  cause?: Value
  hasCause?: boolean
}>
/** One retained field program for both compatibility and direct consumers.
 * References are local object slots, never semantic owners or live inputs. */
export interface FlatElkResult {
  readonly root: Value
  readonly records: readonly FlatRecord[]
}

function isRef(value: Value): value is Ref {
  return value !== null && typeof value === 'object'
}
function fields(item: object): Iterable<readonly [string, unknown]> {
  return (function* () {
    for (const key of Object.keys(item)) yield [key, (item as Record<string, unknown>)[key]] as const
  })()
}

export function flattenElkResult(value: unknown, readFields: (item: object) => Iterable<readonly [string, unknown]> = fields): FlatElkResult {
  const records: FlatRecord[] = [],
    seen = new Map<object, number>()
  const visit = (value: unknown): Value => {
    if (value === null || typeof value !== 'object') {
      // Match the existing structuredClone failure before cache publication.
      if (typeof value === 'function' || typeof value === 'symbol') structuredClone(value)
      return value as Value
    }
    const prior = seen.get(value)
    if (prior !== undefined) return Object.freeze({ ref: prior })
    const at = records.length
    seen.set(value, at)
    records.push(undefined!)
    let row: FlatRecord
    if (value instanceof Map) row = { kind: 'map', fields: [], entries: Object.freeze([...value].map(([key, item]) => Object.freeze([visit(key), visit(item)] as const))) }
    else if (value instanceof Set) row = { kind: 'set', fields: [], values: Object.freeze([...value].map(visit)) }
    else if (ArrayBuffer.isView(value)) row = { kind: 'view', fields: [], buffer: visit(value.buffer), offset: value.byteOffset, length: value instanceof DataView ? value.byteLength : (Reflect.get(value, 'length') as number), viewKind: value.constructor.name }
    else if (value instanceof Error) {
      const shell = structuredClone(value),
        hasCause = Object.hasOwn(shell, 'cause')
      if (hasCause) delete shell.cause
      row = { kind: 'error', fields: [], opaque: shell, hasCause, ...(hasCause ? { cause: visit(value.cause) } : {}) }
    } else if (
      value instanceof Date ||
      value instanceof RegExp ||
      value instanceof ArrayBuffer ||
      (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer) ||
      value instanceof Boolean ||
      value instanceof Number ||
      value instanceof String ||
      Object.getPrototypeOf(value) === BigInt.prototype ||
      (typeof Blob !== 'undefined' && value instanceof Blob)
    )
      row = { kind: 'opaque', fields: [], opaque: structuredClone(value) }
    else if (readFields === fields && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null && !Array.isArray(value)) row = { kind: 'opaque', fields: [], opaque: structuredClone(value) }
    else {
      const entries: Array<readonly [string, Value]> = []
      for (const [key, item] of readFields(value)) entries.push(Object.freeze([key, visit(item)] as const))
      row = { kind: Array.isArray(value) ? 'array' : 'object', ...(Array.isArray(value) ? { length: value.length } : {}), fields: Object.freeze(entries) }
    }
    records[at] = Object.freeze(row)
    return Object.freeze({ ref: at })
  }
  const root = visit(value)
  return Object.freeze({ root, records: Object.freeze(records) })
}

/** Compatibility-only reconstruction. The direct consumer reads slots. */
export function materializeElkResult(snapshot: FlatElkResult): ElkNode {
  const objects: unknown[] = snapshot.records.map(row => (row.kind === 'array' ? new Array(row.length) : row.kind === 'map' ? new Map() : row.kind === 'set' ? new Set() : row.kind === 'opaque' || row.kind === 'error' ? structuredClone(row.opaque) : row.kind === 'view' ? undefined : {}))
  const resolve = (value: Value): unknown => {
    if (!isRef(value)) return value
    if (objects[value.ref] === undefined) {
      const row = snapshot.records[value.ref]!
      const constructors = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array, DataView }
      const construct = constructors[row.viewKind as keyof typeof constructors] as (new (buffer: ArrayBufferLike, byteOffset?: number, length?: number) => ArrayBufferView) | undefined
      if (!construct) throw new TypeError('Unknown cached ELK binary view')
      objects[value.ref] = new construct(resolve(row.buffer!) as ArrayBuffer, row.offset, row.length)
    }
    return objects[value.ref]
  }
  for (const [at, row] of snapshot.records.entries()) {
    const target = resolve({ ref: at })
    if (row.kind === 'map') for (const [key, value] of row.entries!) (target as Map<unknown, unknown>).set(resolve(key), resolve(value))
    else if (row.kind === 'set') for (const value of row.values!) (target as Set<unknown>).add(resolve(value))
    else if (row.kind === 'error' && row.hasCause) Object.defineProperty(target, 'cause', { value: resolve(row.cause), configurable: true, writable: true })
    else for (const [key, value] of row.fields) Object.defineProperty(target, key, { value: resolve(value), enumerable: true, configurable: true, writable: true })
  }
  return resolve(snapshot.root) as ElkNode
}

/** Admit the maintained direct builder's field program, not arbitrary JS
 * metadata extensions. Scalar fields remain untouched: fitting/inputNumber
 * keep their current getter/valueOf and missing/undefined interpretation.
 * The original JSON compatibility boundary has its own native clone admission. */
function assertPlacementSourceFields(topology: DensePlacementTopology): void {
  const unsupported = (): never => { throw new TypeError('Unsupported internal direct placement source field program') }
  type Schema = 'node' | 'edge' | 'label' | 'port' | 'section' | 'point' | 'segment' | 'options'
  const shape = ['id', 'labels', 'layoutOptions', 'x', 'y', 'width', 'height']
  const names: Record<Exclude<Schema, 'options'>, readonly string[]> = {
    node: [...shape, 'ports', 'individualSpacings'],
    edge: ['id', 'labels', 'layoutOptions', 'container', 'junctionPoints', 'sources', 'targets', 'sections', 'hierarchySegment'],
    label: [...shape, 'text'], port: shape,
    section: ['id', 'labels', 'layoutOptions', 'startPoint', 'endPoint', 'bendPoints', 'incomingShape', 'outgoingShape', 'incomingSections', 'outgoingSections'],
    point: ['x', 'y'], segment: ['edgeIndex', 'order'],
  }
  const seen = new WeakMap<object, Set<Schema>>(), atomKey = {}
  const array = (value: unknown, schema?: Schema): void => {
    if (value === undefined) return
    if (!Array.isArray(value)) unsupported()
    for (const key of Reflect.ownKeys(value as object)) {
      if (key === 'length') continue
      if (typeof key !== 'string' || String(Number(key) >>> 0) !== key || key === '4294967295') unsupported()
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!
      if ('value' in descriptor && schema) record(descriptor.value, schema)
    }
  }
  const record = (value: unknown, schema: Schema): void => {
    if (value === undefined) return
    if (value === null || typeof value !== 'object') unsupported()
    const input = value as object, prior = seen.get(input)
    if (prior?.has(schema)) return
    if (prior) prior.add(schema); else seen.set(input, new Set([schema]))
    // Native slot probes protect malformed record inputs without authored
    // tag/iterator/constructor access. Coercible scalar leaves are not records.
    for (const probe of [() => WeakMap.prototype.has.call(input, atomKey), () => WeakSet.prototype.has.call(input, atomKey), () => Symbol.prototype.valueOf.call(input)]) {
      let atom = false
      try { probe(); atom = true } catch {}
      if (atom) unsupported()
    }
    const prototypes = new Set<object>()
    for (let current: object | null = input; current && current !== Object.prototype; current = Object.getPrototypeOf(current)) {
      if (prototypes.has(current) || Array.isArray(current)) unsupported()
      prototypes.add(current)
      for (const key of Reflect.ownKeys(current)) {
        if (typeof key !== 'string' || schema !== 'options' && !names[schema].includes(key)) unsupported()
        const descriptor = Object.getOwnPropertyDescriptor(current, key)!
        if (schema === 'options') {
          // Literal option values keep their original primitiveString path.
          if (current !== input && !descriptor.enumerable) unsupported()
          continue
        }
        if (!('value' in descriptor)) continue
        const item: unknown = descriptor.value
        if (key === 'layoutOptions' || key === 'individualSpacings') record(item, 'options')
        else if (key === 'labels') array(item, 'label')
        else if (key === 'ports') array(item, 'port')
        else if (key === 'sections') array(item, 'section')
        else if (key === 'junctionPoints' || key === 'bendPoints') array(item, 'point')
        else if (key === 'startPoint' || key === 'endPoint') record(item, 'point')
        else if (key === 'hierarchySegment') record(item, 'segment')
        else if (key === 'sources' || key === 'targets' || key === 'incomingSections' || key === 'outgoingSections') array(item)
      }
    }
  }
  for (const row of topology.nodes) record(row.input, 'node')
  for (const row of topology.edges) record(row.input, 'edge')
}

/** Source record identity and property order survive the virtual fitted/output
 * writes. Child/edge rosters contain borrowed input records, not graph copies. */
class SourceFields {
  readonly #orders = new WeakMap<object, readonly string[]>()
  order(item: object, keys: readonly string[]): void {
    this.#orders.set(item, keys)
  }
  readonly #overlays = new WeakMap<object, Map<string, unknown>>()
  set(item: object, key: string, value: unknown): void {
    let fields = this.#overlays.get(item)
    if (!fields) this.#overlays.set(item, (fields = new Map()))
    fields.set(key, value)
  }
  get(item: object, key: string): unknown {
    const overlay = this.#overlays.get(item)
    return overlay?.has(key) ? overlay.get(key) : (item as Record<string, unknown>)[key]
  }
  keys(item: object): readonly string[] {
    const current = Object.keys(item), overlay = this.#overlays.get(item), initial = this.#orders.get(item)
    const keys = initial ? [...initial.filter(key => current.includes(key) || overlay?.has(key)), ...current.filter(key => !initial.includes(key))] : current
    for (const key of overlay?.keys() ?? []) if (!keys.includes(key)) keys.push(key)
    const indices = keys.filter(key => String(Number(key) >>> 0) === key && key !== '4294967295').sort((a, b) => Number(a) - Number(b))
    return [...indices, ...keys.filter(key => !indices.includes(key))]
  }
  *fields(item: object): Iterable<readonly [string, unknown]> {
    for (const key of this.keys(item)) yield [key, this.get(item, key)]
  }
  key(root: object): ElkCacheKey { return elkCacheKey(root, { keys: item => this.keys(item), get: (item, key) => this.get(item, key) }) }

}

function sourceFields(topology: DensePlacementTopology): SourceFields {
  const source = new SourceFields()
  for (const row of topology.nodes) {
    if (row.compoundFieldOrder) source.order(row.input, row.compoundFieldOrder)
    if (row.children)
      source.set(
        row.input,
        'children',
        row.children.map(at => topology.nodes[at]!.input),
      )
    if (row.edges)
      source.set(
        row.input,
        'edges',
        row.edges.map(at => topology.edges[at]!.input),
      )
  }
  const fitBox = (item: { width?: number; height?: number }): void => {
    if (item.width !== undefined) source.set(item, 'width', fitSizeToLayoutGrid(item.width))
    if (item.height !== undefined) source.set(item, 'height', fitSizeToLayoutGrid(item.height))
  }
  const visit = (at: number): void => {
    const row = topology.nodes[at]!,
      input = row.input
    fitBox(input)
    for (const label of input.labels ?? []) fitBox(label)
    for (const port of input.ports ?? []) fitBox(port)
    for (const edge of row.edges ?? []) for (const label of topology.edges[edge]!.input.labels ?? []) fitBox(label)
    for (const child of row.children ?? []) visit(child)
  }
  visit(topology.root)
  return source
}

/** Exposed internally for differential admission/quota checks, not a public key. */
export function placementCacheKey(topology: DensePlacementTopology): ElkCacheKey {
  return sourceFields(topology).key(topology.nodes[topology.root]!.input)
}

function sourceOutput(topology: DensePlacementTopology, emission: PlacementEmission, source: SourceFields): void {
  const shapeId = (at: number | undefined): string | undefined => {
    if (at === undefined) return undefined
    if (at < topology.nodes.length) return topology.nodes[at]!.input.id
    const port = topology.ports[at - topology.nodes.length]!
    return topology.nodes[port.node]!.input.ports![port.index]!.id
  }
  // First reproduce kernel writes. Snapping is a separate ordered traversal:
  // aliases see the same final writes and repeated visits as the source.
  for (const event of emission.events) {
    if (event.kind === 'edge') {
      const input = topology.edges[event.at]!.input
      if (event.points) {
        const values = event.points.map(value => ({ x: value.x, y: value.y }))
        source.set(input, 'sections', [{ id: input.id + '_s0', startPoint: values[0]!, endPoint: values[values.length - 1]!, incomingShape: shapeId(event.incomingShape), outgoingShape: shapeId(event.outgoingShape), ...(values.length > 2 ? { bendPoints: values.slice(1, -1) } : {}) }])
        if (event.junctions?.length)
          source.set(
            input,
            'junctionPoints',
            event.junctions.map(value => ({ x: value.x, y: value.y })),
          )
      }
      source.set(input, 'container', topology.nodes[event.container]!.input.id)
      continue
    }
    const label = event.kind === 'label' ? emission.labels[event.at]! : undefined
    const port = event.kind === 'port' ? emission.ports[event.at]! : undefined
    let input: { x?: number; y?: number; width?: number; height?: number }
    if (event.kind === 'graph' || event.kind === 'node') input = topology.nodes[event.at]!.input
    else if (port) {
      const at = topology.ports[event.at]!
      input = topology.nodes[at.node]!.input.ports![at.index]!
    } else if (label?.node !== undefined && !label.port) input = topology.nodes[label.node]!.input.labels![emission.nodeLabels[label.node]!.indexOf(event.at)]!
    else if (label?.port) {
      const at = emission.ports.findIndex(port => port.labels.includes(event.at)),
        sourcePort = topology.ports[at]!
      input = topology.nodes[sourcePort.node]!.input.ports![sourcePort.index]!.labels![emission.ports[at]!.labels.indexOf(event.at)]!
    } else input = topology.edges[label!.edge!]!.input.labels![emission.edgeLabels[label!.edge!]!.indexOf(event.at)]!
    for (const key of ['x', 'y', 'width', 'height'] as const) source.set(input, key, event[key])
  }
  type Frame = { x: number; y: number; snappedX: number; snappedY: number }
  const box = (input: object, computed: boolean, frame: Frame): Frame => {
    const x = frame.x + ((source.get(input, 'x') as number | undefined) ?? 0),
      y = frame.y + ((source.get(input, 'y') as number | undefined) ?? 0),
      left = snapToLayoutGrid(x),
      top = snapToLayoutGrid(y)
    for (const [key, coordinate, snapped] of [
      ['width', x, left],
      ['height', y, top],
    ] as const) {
      const size = source.get(input, key) as number | undefined
      if (size !== undefined && (computed || fitSizeToLayoutGrid(size) !== size)) source.set(input, key, snapToLayoutGrid(coordinate + size) - snapped)
    }
    if (source.get(input, 'x') !== undefined) source.set(input, 'x', left - frame.snappedX)
    if (source.get(input, 'y') !== undefined) source.set(input, 'y', top - frame.snappedY)
    return { x, y, snappedX: left, snappedY: top }
  }
  const point = (input: object, frame: Frame): void => {
    source.set(input, 'x', snapToLayoutGrid(frame.x + (source.get(input, 'x') as number)) - frame.snappedX)
    source.set(input, 'y', snapToLayoutGrid(frame.y + (source.get(input, 'y') as number)) - frame.snappedY)
  }
  const visit = (at: number, parent: Frame): void => {
    const row = topology.nodes[at]!,
      input = row.input,
      frame = box(input, at === topology.root || !!row.children?.length, parent)
    for (const label of input.labels ?? []) box(label, false, frame)
    for (const port of input.ports ?? []) box(port, false, frame)
    for (const edgeAt of row.edges ?? []) {
      const edge = topology.edges[edgeAt]!.input
      for (const label of edge.labels ?? []) box(label, false, frame)
      for (const section of (source.get(edge, 'sections') as Array<{ startPoint: Point; endPoint: Point; bendPoints?: Point[] }> | undefined) ?? []) {
        point(section.startPoint, frame)
        point(section.endPoint, frame)
        for (const bend of section.bendPoints ?? []) point(bend, frame)
      }
      for (const junction of (source.get(edge, 'junctionPoints') as Point[] | undefined) ?? []) point(junction, frame)
    }
    for (const child of row.children ?? []) visit(child, frame)
  }
  visit(topology.root, { x: 0, y: 0, snappedX: 0, snappedY: 0 })
}

export function cachedPlacementEmission(topology: DensePlacementTopology, produce: () => PlacementEmission): PlacementEmission {
  if (!ELK_CACHE_ENABLED) {
    observeCache('elk-layout', 'bypass', 'disabled')
    return produce()
  }
  assertPlacementSourceFields(topology)
  const source = sourceFields(topology),
    key = source.key(topology.nodes[topology.root]!.input),
    cached = readElkCache(key)
  if (cached) {
    observeCache('elk-layout', 'hit')
    return readPlacementEmission(topology, cached)
  }
  observeCache('elk-layout', 'miss')
  const emission = produce()
  sourceOutput(topology, emission, source)
  const root = topology.nodes[topology.root]!.input
  storeElkCache(
    key,
    () => flattenElkResult(root, item => source.fields(item)),
    () => estimatedResidency(root, ELK_CACHE_MAX_RESIDENCY, undefined, item => source.fields(item)),
  )
  return emission
}

function readPlacementEmission(topology: DensePlacementTopology, snapshot: FlatElkResult): PlacementEmission {
  const field = (value: Value, name: string): Value => {
    if (!isRef(value)) return undefined
    return snapshot.records[value.ref]!.fields.find(([key]) => key === name)?.[1]
  }
  const items = (value: Value): Value[] => {
    if (!isRef(value)) return []
    const row = snapshot.records[value.ref]!
    return Array.from({ length: row.length ?? 0 }, (_, at) => field(value, String(at)))
  }
  const number = (value: Value, name: string): number => field(value, name) as number
  const point = (value: Value): Point => ({ x: number(value, 'x'), y: number(value, 'y') })
  const nodeRefs: Value[] = [],
    edgeRefs: Value[] = [],
    labelRefs: Value[] = [],
    portRefs: Value[] = []
  const parents: Array<number | undefined> = [],
    nodeLabels: number[][] = [],
    nodePorts: number[][] = [],
    edgeLabels: number[][] = []
  const ports: Array<{ id: string; node: number; labels: number[] }> = []
  const labels: Array<{ id?: string; text?: string; frame: number; node?: number; edge?: number; port: boolean }> = []
  const addLabels = (values: Value, frame: number, owner: { node?: number; edge?: number }, port = false): number[] =>
    items(values).map(value => {
      const at = labels.length
      labels.push({ id: field(value, 'id') as string | undefined, text: field(value, 'text') as string | undefined, frame, ...owner, port })
      labelRefs.push(value)
      return at
    })
  const register = (at: number, value: Value, parent?: number): void => {
    nodeRefs[at] = value
    parents[at] = parent
    nodePorts[at] = []
    if (at === topology.root) nodeLabels[at] = addLabels(field(value, 'labels'), at, { node: at })
    else {
      for (const port of items(field(value, 'ports'))) {
        const portAt = ports.length,
          handles = addLabels(field(port, 'labels'), at, { node: at }, true)
        ports.push({ id: field(port, 'id') as string, node: at, labels: handles })
        portRefs.push(port)
        nodePorts[at]!.push(portAt)
      }
      nodeLabels[at] = addLabels(field(value, 'labels'), at, { node: at })
    }
    for (const [index, child] of (topology.nodes[at]!.children ?? []).entries()) register(child, items(field(value, 'children'))[index]!, at)
    for (const [index, edge] of (topology.nodes[at]!.edges ?? []).entries()) edgeRefs[edge] = items(field(value, 'edges'))[index]!
  }
  register(topology.root, snapshot.root)
  const scopes = (at: number): void => {
    for (const edge of topology.nodes[at]!.edges ?? []) edgeLabels[edge] = addLabels(field(edgeRefs[edge]!, 'labels'), at, { edge })
    for (const child of topology.nodes[at]!.children ?? []) if (topology.nodes[child]!.children?.length) scopes(child)
  }
  scopes(topology.root)
  const shape = (kind: ShapeEmission['kind'], at: number, scope: number, value: Value): ShapeEmission => ({ kind, at, scope, x: number(value, 'x'), y: number(value, 'y'), width: number(value, 'width'), height: number(value, 'height') })
  const container = (edge: number): number => {
    const node = (shape: number): number => (shape < topology.nodes.length ? shape : topology.ports[shape - topology.nodes.length]!.node)
    const incident = [...topology.sources[edge]!, ...topology.targets[edge]!].map(node)
    if (incident.length === 2 && parents[incident[0]!] === parents[incident[1]!]) return parents[incident[0]!] ?? topology.root
    let owner: number | undefined = incident[0]
    for (const next of incident.slice(1)) {
      const ancestors = new Set<number>()
      for (let at: number | undefined = next; at !== undefined; at = parents[at]) ancestors.add(at)
      while (owner !== undefined && !ancestors.has(owner)) owner = parents[owner]
    }
    return owner ?? topology.root
  }
  function* events(at: number, root = false): Iterable<PlacementEmissionEvent> {
    if (root) yield shape('graph', at, at, nodeRefs[at]!)
    for (const child of topology.nodes[at]!.children ?? []) {
      yield shape('node', child, at, nodeRefs[child]!)
      for (const port of nodePorts[child]!) yield shape('port', port, at, portRefs[port]!)
    }
    for (const edge of topology.nodes[at]!.edges ?? []) {
      const value = edgeRefs[edge]!,
        sections = items(field(value, 'sections')),
        section = sections[0]
      yield {
        kind: 'edge',
        at: edge,
        scope: at,
        container: container(edge),
        ...(section
          ? {
              points: [point(field(section, 'startPoint')), ...items(field(section, 'bendPoints')).map(point), point(field(section, 'endPoint'))],
              junctions: items(field(value, 'junctionPoints')).map(point),
              incomingShape: topology.sources[edge]![0],
              outgoingShape: topology.targets[edge]![0],
            }
          : {}),
      }
    }
    for (const child of topology.nodes[at]!.children ?? []) if (topology.nodes[child]!.children?.length) yield* events(child)
    // Root graph labels precede node labels; nested graphs have none.
    if (root) for (const label of nodeLabels[at]!) yield shape('label', label, at, labelRefs[label]!)
    for (const child of topology.nodes[at]!.children ?? []) {
      for (const label of nodeLabels[child]!) yield shape('label', label, at, labelRefs[label]!)
      for (const port of nodePorts[child]!) for (const label of ports[port]!.labels) yield shape('label', label, at, labelRefs[label]!)
    }
    for (const edge of topology.nodes[at]!.edges ?? []) for (const label of edgeLabels[edge]!) yield shape('label', label, at, labelRefs[label]!)
  }
  return { events: events(topology.root, true), parents, nodeLabels, nodePorts, ports, labels, edgeLabels }
}
