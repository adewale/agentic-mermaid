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

type Scalar = undefined | null | boolean | number | string
/** One retained field program for both compatibility and direct consumers.
 * References are local object slots, never semantic owners or live inputs.
 * Columns, not a record object per slot: record `at` owns field slots
 * `starts[at]` to `starts[at + 1]`; a slot is a scalar `values[slot]` when
 * `refs[slot]` is -1, else a reference to that record. `lengths[at]` is an
 * array's length, -1 for an object. Record 0 is the root. A cache entry is
 * retained for the cache's lifetime, so its shape is its memory cost. */
export interface FlatElkResult {
  readonly lengths: Int32Array
  readonly starts: Int32Array
  readonly keys: readonly string[]
  readonly values: readonly Scalar[]
  readonly refs: Int32Array
}
function fields(item: object): Iterable<readonly [string, unknown]> {
  return (function* () {
    for (const key of Object.keys(item)) yield [key, (item as Record<string, unknown>)[key]] as const
  })()
}

/** Copy the admitted ELK field programme once into cache-owned records.
 * Kernel emission adds only plain records/arrays and primitive operands.
 * Object slots preserve aliases and holes without another geometry tree. */
export function flattenElkResult(value: object, readFields: (item: object) => Iterable<readonly [string, unknown]> = fields): FlatElkResult {
  // Breadth-first: records are numbered as first seen, and each record's
  // fields are written in record order, so every record's slots are contiguous.
  const order: object[] = [value], seen = new Map<object, number>([[value, 0]])
  const lengths: number[] = [], starts: number[] = [], keys: string[] = [], values: Scalar[] = [], refs: number[] = []
  for (let at = 0; at < order.length; at++) {
    const item = order[at]!
    lengths.push(Array.isArray(item) ? item.length : -1)
    starts.push(keys.length)
    for (const [key, field] of readFields(item)) {
      keys.push(key)
      if (field === null || typeof field !== 'object') {
        values.push(field as Scalar)
        refs.push(-1)
        continue
      }
      let ref = seen.get(field)
      if (ref === undefined) {
        ref = order.length
        seen.set(field, ref)
        order.push(field)
      }
      values.push(undefined)
      refs.push(ref)
    }
  }
  starts.push(keys.length)
  return { lengths: Int32Array.from(lengths), starts: Int32Array.from(starts), keys, values, refs: Int32Array.from(refs) }
}

/** Only the original JSON compatibility export materializes these records. */
export function materializeElkResult(snapshot: FlatElkResult): ElkNode {
  const { lengths, starts, keys, values, refs } = snapshot
  const objects: Array<Record<string, unknown> | unknown[]> = Array.from(lengths, length => length < 0 ? {} : new Array(length))
  for (let at = 0; at < objects.length; at++) {
    const target = objects[at] as Record<string, unknown>
    for (let slot = starts[at]!; slot < starts[at + 1]!; slot++) target[keys[slot]!] = refs[slot]! < 0 ? values[slot] : objects[refs[slot]!]
  }
  return objects[0] as unknown as ElkNode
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

/** A record index into a flat result; -1 is a missing or scalar field. */
type Value = number

function readPlacementEmission(topology: DensePlacementTopology, snapshot: FlatElkResult): PlacementEmission {
  const { lengths, starts, keys, values, refs } = snapshot
  const slot = (value: Value, name: string): number => {
    if (value < 0) return -1
    for (let at = starts[value]!; at < starts[value + 1]!; at++) if (keys[at] === name) return at
    return -1
  }
  const field = (value: Value, name: string): Value => {
    const at = slot(value, name)
    return at < 0 ? -1 : refs[at]!
  }
  const scalar = (value: Value, name: string): Scalar => {
    const at = slot(value, name)
    return at < 0 ? undefined : values[at]
  }
  const items = (value: Value): Value[] => {
    if (value < 0) return []
    return Array.from({ length: Math.max(lengths[value]!, 0) }, (_, at) => field(value, String(at)))
  }
  const number = (value: Value, name: string): number => scalar(value, name) as number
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
      labels.push({ id: scalar(value, 'id') as string | undefined, text: scalar(value, 'text') as string | undefined, frame, ...owner, port })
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
        ports.push({ id: scalar(port, 'id') as string, node: at, labels: handles })
        portRefs.push(port)
        nodePorts[at]!.push(portAt)
      }
      nodeLabels[at] = addLabels(field(value, 'labels'), at, { node: at })
    }
    for (const [index, child] of (topology.nodes[at]!.children ?? []).entries()) register(child, items(field(value, 'children'))[index]!, at)
    for (const [index, edge] of (topology.nodes[at]!.edges ?? []).entries()) edgeRefs[edge] = items(field(value, 'edges'))[index]!
  }
  register(topology.root, 0)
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
        ...(section !== undefined && section >= 0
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
