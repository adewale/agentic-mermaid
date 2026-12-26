import { directElkSolver } from '../../../elk-solver.ts'
import type { LayerReuse, LayoutGraph, LayoutLabel, LayoutNode, LayoutPort } from '../../../elk-layered/kernel/graph.ts'
import type { GeometrySlab } from '../../core/geometry.ts'
import type { IdentityTable } from '../../core/tables.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { assertLayoutGraphWorkBy } from '../../../shared/family-work-limits.ts'
import { fitSizeToLayoutGrid, snapToLayoutGrid } from '../../../shared/layout-grid.ts'
import type { DensePlacementTopology } from './topology.ts'
import { singleLeafOuterSize, type PlacementOwner } from './target.ts'

import type { LayoutEdgeGeometry, LayoutShapeGeometry } from '../../../elk-layered/kernel/layout.ts'

interface PlacementRows {
  readonly parents: readonly (number | undefined)[]
  readonly nodeLabels: readonly (readonly number[])[]
  readonly nodePorts: readonly (readonly number[])[]
  readonly ports: readonly Readonly<{ id: string; node: number; labels: readonly number[] }>[]
  readonly labels: readonly Readonly<{ id?: string; text?: string; frame: number; node?: number; edge?: number; port: boolean }>[]
  readonly edgeLabels: readonly (readonly number[])[]
}

export interface PlacementOwners {
  readonly identities: IdentityTable
  readonly root: number
  /** Dense semantic edge owners in original source occurrence order. */
  readonly edges: readonly number[]
}
export interface PlacedLabel { readonly id?: string; readonly text?: string; readonly frame: number; readonly box: number }
export interface PlacedPort { readonly id: string; readonly node: number; readonly box: number; readonly point: number; readonly labels: readonly number[] }
export interface PlacedNode {
  readonly id: string
  readonly owner: number
  readonly parent?: number
  readonly box: number
  readonly children?: readonly number[]
  readonly edges?: readonly number[]
  readonly labels: readonly number[]
  readonly ports: readonly number[]
}
export interface PlacedEdge {
  readonly id: string
  readonly owner: number
  readonly host: number
  readonly sources: readonly number[]
  readonly targets: readonly number[]
  readonly container: number
  readonly labels: readonly number[]
  readonly path?: number
  readonly junctions: readonly number[]
  readonly incomingShape?: number
  readonly outgoingShape?: number
}
/** Retained placement is numeric slab geometry plus ordered local references.
 * No kernel objects, JSON result tree or PositionedGraph escapes this boundary. */
export interface DirectPlacement {
  readonly identities: IdentityTable
  readonly geometry: GeometrySlab<'layout-grid'>
  readonly root: number
  readonly nodes: readonly PlacedNode[]
  readonly ports: readonly PlacedPort[]
  readonly labels: readonly PlacedLabel[]
  readonly edges: readonly PlacedEdge[]
}

/** Only actual emitted non-finite kernel geometry is a degradable result.
 * Other slab/topology/ownership failures retain their original error kind. */
export class NonFiniteDirectPlacementError extends Error {
  constructor() { super('ELK returned non-finite layout geometry'); this.name = 'NonFiniteDirectPlacementError' }
}

/** A placed node's owner: a node, or a floating State note. */
function nodeIdentity(owners: PlacementOwners, id: string): number | undefined {
  return owners.identities.find(id, 'node') ?? owners.identities.find(id, 'note')
}
function finiteEmission(...values: number[]): void {
  if (values.some(value => !Number.isFinite(value))) throw new NonFiniteDirectPlacementError()
}

/** Source dimensions are fitted before kernel primitive admission. Missing
 * and non-finite fields are zero; a genuinely present undefined keeps the
 * source error. The rule is stated here, not imported from the kernel's JSON
 * adapter, which a browser fetches with the solver only when a solve needs it. */
function inputNumber(input: { x?: number; y?: number; width?: number; height?: number }, key: 'x' | 'y' | 'width' | 'height', fit = false): number {
  if (!(key in input)) return 0
  // Fitting materializes an inherited dimension just as the source fitBox
  // does. Unfitted members retain the legacy adapter's own-member read.
  const value = fit || Object.hasOwn(input, key) ? input[key] : undefined
  if (value === undefined) throw new TypeError("Cannot read properties of null (reading 'isNumber')")
  const admitted = fit ? fitSizeToLayoutGrid(value) : value
  return typeof admitted === 'number' && Number.isFinite(admitted) ? admitted : 0
}

type Frame = { x: number; y: number; snappedX: number; snappedY: number }
const origin: Frame = { x: 0, y: 0, snappedX: 0, snappedY: 0 }

/** Build directly from dense authored topology. The solver's floating scratch
 * and emission addition order stay unchanged; only final geometry enters slab. */
export function placeGraph(topology: DensePlacementTopology, owners: PlacementOwners, reuse?: LayerReuse, singleNodePadding?: number): DirectPlacement {
  if (singleNodePadding !== undefined) return placeSingleNode(topology, owners, singleNodePadding)
  assertLayoutGraphWorkBy(topology.root, { children: at => topology.nodes[at]!.children, edgeCount: at => topology.nodes[at]!.edges?.length ?? 0 })
  return directElkSolver().withParsedOptionValues(() => emitPlacement(topology, owners, reuse))
}

function emitPlacement(topology: DensePlacementTopology, owners: PlacementOwners, reuse?: LayerReuse): DirectPlacement {
  const root = topology.root,
    solver = directElkSolver()
  const parentHandles: Array<number | undefined> = [],
    nodeLabels: number[][] = [],
    nodePorts: number[][] = []
  const portInputs: Array<{ id: string; node: number; labels: number[] }> = []
  const labelInputs: Array<{ id?: string; text?: string; frame: number; node?: number; edge?: number; port: boolean }> = []
  const labelHandles = new Map<LayoutLabel, number>()
  const edgeHandles = new Map<object, number>(),
    edgeLabels: number[][] = []
  const shapes: Array<LayoutNode | LayoutPort> = []
  const labels = (values: (typeof topology.nodes)[number]['input']['labels'], frame: number, owner: { node?: number; edge?: number }, port = false): { values: LayoutLabel[]; handles: number[] } => {
    const handles: number[] = []
    const result = (values ?? []).map(input => {
      const label = solver.createLabel({ data: null, text: input.text ?? null, options: solver.readOptions(input.layoutOptions ?? {}), x: inputNumber(input, 'x'), y: inputNumber(input, 'y'), width: inputNumber(input, 'width', !port), height: inputNumber(input, 'height', !port) })
      const at = labelInputs.length
      labelInputs.push({ id: input.id, text: input.text, frame, ...owner, port })
      labelHandles.set(label, at)
      handles.push(at)
      return label
    })
    return { values: result, handles }
  }
  const create = (handle: number, sourceIndex: number, parent?: LayoutNode): LayoutNode => {
    const row = topology.nodes[handle]!,
      input = row.input
    const node = solver.createNode({
      data: null,
      id: input.id,
      key: handle,
      sourceIndex,
      options: solver.readOptions(input.layoutOptions ?? {}),
      individualSpacings: solver.readOptions(input.individualSpacings ?? {}),
      x: inputNumber(input, 'x'),
      y: inputNumber(input, 'y'),
      width: inputNumber(input, 'width', true),
      height: inputNumber(input, 'height', true),
    })
    if (parent) {
      node.parent = parent
      parentHandles[handle] = parent.key as number
    }
    shapes[handle] = node
    nodePorts[handle] = []
    for (const [index, inputPort] of (input.ports ?? []).entries()) {
      const sourceLabels = labels(inputPort.labels, handle, { node: handle }, true)
      const key = topology.nodePorts[handle]![index]!
      const port = solver.createSourcePort(
        { data: null, id: inputPort.id, key, options: solver.readOptions(inputPort.layoutOptions ?? {}), sourceLabels: sourceLabels.values, x: inputNumber(inputPort, 'x'), y: inputNumber(inputPort, 'y'), width: inputNumber(inputPort, 'width', true), height: inputNumber(inputPort, 'height', true) },
        node,
      )
      const at = portInputs.length
      portInputs.push({ id: inputPort.id, node: handle, labels: sourceLabels.handles })
      nodePorts[handle]!.push(at)
      node.sourcePorts.push(port)
      // Authored noLayout ports stay in the source roster but not phase arrays.
      if (solver.portActive(port)) node.ports.push(port)
      shapes[key] = port
    }
    const sourceLabels = labels(input.labels, handle, { node: handle })
    node.sourceLabels = sourceLabels.values
    node.labels = node.sourceLabels.filter(label => label.active)
    nodeLabels[handle] = sourceLabels.handles
    for (const [index, child] of (row.children ?? []).entries()) node.children.push(create(child, index, node))
    return node
  }
  const rootRow = topology.nodes[root]
  if (!rootRow || rootRow.owner.kind !== 'root') throw new Error('Placement root is not a root handle')
  const rootLabels = labels(rootRow.input.labels, root, { node: root })
  nodeLabels[root] = rootLabels.handles
  nodePorts[root] = []
  const graph = solver.createGraph({
    data: null,
    id: rootRow.input.id,
    nodes: (rootRow.children ?? []).map((child, index) => {
      const node = create(child, index)
      parentHandles[child] = root
      return node
    }),
    options: solver.readOptions(rootRow.input.layoutOptions ?? {}),
    labels: rootLabels.values,
    x: inputNumber(rootRow.input, 'x'),
    y: inputNumber(rootRow.input, 'y'),
    width: inputNumber(rootRow.input, 'width', true),
    height: inputNumber(rootRow.input, 'height', true),
  })
  const scopeHandle = (scope: LayoutGraph): number => (scope.ownerNode ? scope.ownerNode.key as number : root)
  solver.initializeGraph(graph, reuse, scope => {
    const handle = scopeHandle(scope)
    for (const at of topology.nodes[handle]!.edges ?? []) {
      const row = topology.edges[at]!,
        input = row.input
      const sourceLabels = labels(input.labels, handle, { edge: at })
      edgeLabels[at] = sourceLabels.handles
      const edge = solver.connectEdge(scope, { data: null, id: input.id, identifier: input.id, sources: topology.sources[at]!.map(handle => shapes[handle]!), targets: topology.targets[at]!.map(handle => shapes[handle]!), options: solver.readOptions(input.layoutOptions ?? {}), sourceLabels: sourceLabels.values })
      edgeHandles.set(edge, at)
    }
  })
  solver.layout(graph)
  // Shape keys were allocated in authored DFS order before the solver ran.
  // Node keys are the handles themselves. Port keys follow all node keys.
  const sink = placementSink(topology, owners, { parents: parentHandles, nodeLabels, nodePorts, ports: portInputs, labels: labelInputs, edgeLabels })
  solver.emit(graph, {
    shape(element, value, kind, scope) {
      const at = kind === 'graph' ? root : kind === 'node' ? (element as LayoutNode).key as number
        : kind === 'port' ? ((element as LayoutPort).key as number) - topology.nodes.length : labelHandles.get(element as LayoutLabel)!
      sink.shape(kind, at, scopeHandle(scope), value)
    },
    edge(edge, value, scope) {
      sink.edge(edgeHandles.get(edge)!, scopeHandle(scope), scopeHandle(edge.containerGraph ?? scope), value)
    },
  })
  return sink.finish()
}

/** Write the kernel's final operands straight to the candidate. The kernel
 * emits parents before children. Consume the scoped edge projection here,
 * so neither event records nor a second copy of the bend arrays survive. */
export function placementSink(topology: DensePlacementTopology, owners: PlacementOwners, emission: PlacementRows) {
  const root = topology.root,
    slab = createGeometrySlab('layout-grid', owners.identities)
  const ownerAt = (at: number | undefined): number => {
    if (at === undefined || !Number.isSafeInteger(at) || at < 0 || at >= owners.identities.entries.length) throw new RangeError('Placement owner is outside the identity table')
    return at
  }
  const nodeOwner = (owner: PlacementOwner): number => (owner.kind === 'root' ? ownerAt(owners.root) : owner.kind === 'empty-body' ? ownerAt(owners.identities.find(owner.group, 'group')) : ownerAt(owner.kind === 'node' ? nodeIdentity(owners, owner.id) : owners.identities.find(owner.id, owner.kind)))
  const nodeOwners = topology.nodes.map(row => nodeOwner(row.owner))
  const edgeOwner = (at: number): number => {
    const owner = ownerAt(owners.edges[topology.edges[at]!.sourceIndex])
    if (owners.identities.entries[owner]!.role !== 'edge') throw new TypeError('Placement edge owner must have edge role')
    return owner
  }
  const { nodeLabels, nodePorts, ports: portInputs, labels: labelInputs, edgeLabels } = emission
  const labelBoxes: number[] = [],
    nodeBoxes: number[] = [],
    portBoxes: number[] = [],
    portPoints: number[] = []
  const frames: Frame[] = [],
    placedEdges: PlacedEdge[] = []
  const box = (value: { x: number; y: number; width: number; height: number }, frame: Frame, computed: boolean, owner: number, role: 'region' | 'node' | 'group' | 'label', portLabel = false): { at: number; frame: Frame } => {
    if (portLabel) throw new Error('Direct placement does not yet retain unsnapped port-label geometry')
    const x = frame.x + value.x,
      y = frame.y + value.y,
      left = snapToLayoutGrid(x),
      top = snapToLayoutGrid(y)
    const width = computed || fitSizeToLayoutGrid(value.width) !== value.width ? snapToLayoutGrid(x + value.width) - left : value.width
    const height = computed || fitSizeToLayoutGrid(value.height) !== value.height ? snapToLayoutGrid(y + value.height) - top : value.height
    finiteEmission(left, top, width, height, left + width, top + height)
    const at = slab.appendBox({ owner, role, x: left * 128, y: top * 128, width: width * 128, height: height * 128, right: (left + width) * 128, bottom: (top + height) * 128 })
    return { at, frame: { x, y, snappedX: left, snappedY: top } }
  }
  function shape(kind: 'graph' | 'node' | 'port' | 'label', at: number, scope: number, value: LayoutShapeGeometry) {
    if (kind === 'graph') {
      const placed = box(value, origin, true, nodeOwners[root]!, 'region')
      nodeBoxes[root] = placed.at
      frames[root] = placed.frame
      return
    }
    if (kind === 'node') {
      const handle = at,
        row = topology.nodes[handle]!
      const placed = box(value, frames[scope]!, !!row.children?.length, nodeOwners[handle]!, row.owner.kind === 'node' ? 'node' : row.owner.kind === 'group' ? 'group' : 'region')
      nodeBoxes[handle] = placed.at
      frames[handle] = placed.frame
      return
    }
    if (kind === 'port') {
      const input = portInputs[at]!,
        frame = frames[input.node]!
      const placed = box(value, frame, false, nodeOwners[input.node]!, 'region')
      portBoxes[at] = placed.at
      portPoints[at] = slab.appendPoint({ owner: nodeOwners[input.node]!, role: 'port', x: placed.frame.snappedX * 128, y: placed.frame.snappedY * 128 })
      return
    }
    const input = labelInputs[at]!
    labelBoxes[at] = box(value, frames[input.frame]!, false, input.node !== undefined ? nodeOwners[input.node]! : edgeOwner(input.edge!), 'label', input.port).at
  }
  function edge(at: number, scope: number, container: number, value: LayoutEdgeGeometry | undefined) {
    const row = topology.edges[at]!, owner = edgeOwner(at), frame = frames[scope]!
    let path: number | undefined
    const point = (value: { x: number; y: number }): number => {
      const x = snapToLayoutGrid(frame.x + value.x),
        y = snapToLayoutGrid(frame.y + value.y)
      finiteEmission(x, y)
      return slab.appendPoint({ owner, role: 'route', x: x * 128, y: y * 128 })
    }
    const junctions: number[] = []
    if (value) {
      const pointStart = slab.points.length
      point(value.startPoint)
      for (const bend of value.bendPoints()) point(bend)
      point(value.endPoint)
      path = slab.appendPath({ owner, pointStart, pointCount: slab.points.length - pointStart })
      for (const junction of value.junctionPoints() ?? []) junctions.push(point(junction))
    }
    placedEdges[at] = ({
      id: row.input.id,
      owner,
      host: scope,
      sources: ([...topology.sources[at]!]),
      targets: ([...topology.targets[at]!]),
      container,
      labels: (edgeLabels[at]!),
      ...(path !== undefined ? { path } : {}),
      junctions: (junctions),
      ...(value ? { incomingShape: value.incomingShape as number, outgoingShape: value.outgoingShape as number } : {}),
    })
  }
  function finish(): DirectPlacement {
    for (const at of topology.nodes.keys()) if (nodeBoxes[at] === undefined) throw new Error('Direct kernel omitted an authored node')
    for (const at of topology.edges.keys()) if (!placedEdges[at]) throw new Error('Direct kernel omitted an authored edge')
    return ({
      identities: owners.identities,
      geometry: slab,
      root,
      nodes: (topology.nodes.map((row, at) =>
          ({
            id: row.input.id,
            owner: nodeOwners[at]!,
            parent: emission.parents[at],
            box: nodeBoxes[at]!,
            ...(row.children ? { children: ([...row.children]) } : {}),
            ...(row.edges ? { edges: ([...row.edges]) } : {}),
            labels: (nodeLabels[at]!),
            ports: (nodePorts[at]!),
          }),
        )),
      ports: (portInputs.map((input, at) => ({ ...input, box: portBoxes[at]!, point: portPoints[at]!, labels: (input.labels) }))),
      labels: (labelInputs.map((input, at) => ({ ...(input.id !== undefined ? { id: input.id } : {}), ...(input.text !== undefined ? { text: input.text } : {}), frame: input.frame, box: labelBoxes[at]! }))),
      edges: (placedEdges),
    })
  }
  return { shape, edge, finish }
}

/** Every prepared node and group at the origin, at its prepared size: the rows
 * of a graph whose caller arranges it, without the kernel. A group's box has
 * no size; edges, ports and labels get no row. */
export function placeUnarranged(topology: DensePlacementTopology, owners: PlacementOwners): DirectPlacement {
  const { root } = topology, parents: Array<number | undefined> = [], none = topology.nodes.map(() => [])
  // The sink reads the parent rows only in finish(), so it may fill them
  // while the walk emits each parent before its children.
  const sink = placementSink({ ...topology, edges: [] }, owners, { parents, nodeLabels: none, nodePorts: none, ports: [], labels: [], edgeLabels: [] })
  sink.shape('graph', root, root, { x: 0, y: 0, width: 0, height: 0 })
  const visit = (parent: number): void => { for (const at of topology.nodes[parent]!.children ?? []) {
    const { input } = topology.nodes[at]!
    parents[at] = parent
    sink.shape('node', at, parent, { x: 0, y: 0, width: inputNumber(input, 'width', true), height: inputNumber(input, 'height', true) })
    visit(at)
  } }
  visit(root)
  return sink.finish()
}

/** Same established bypass, without resolving the deferred kernel provider. */
function placeSingleNode(topology: DensePlacementTopology, owners: PlacementOwners, padding: number): DirectPlacement {
  const root = topology.root, row = topology.nodes[root]!, child = row.children?.[0]
  if (child === undefined || row.children?.length !== 1 || topology.edges.length || topology.ports.length || row.input.labels?.length || topology.nodes[child]!.children?.length) throw new Error('Direct singleton placement requires one unconnected leaf')
  const input = topology.nodes[child]!, identity = input.owner.kind === 'node' ? nodeIdentity(owners, input.owner.id) : undefined
  if (identity === undefined) throw new Error('Direct singleton leaf has no semantic owner')
  const slab = createGeometrySlab('layout-grid', owners.identities), width = fitSizeToLayoutGrid(input.input.width ?? 0), height = fitSizeToLayoutGrid(input.input.height ?? 0), outer = singleLeafOuterSize(width, height, padding)
  const append = (owner: number, role: 'region' | 'node' | 'label', x: number, y: number, width: number, height: number): number => slab.appendBox({ owner, role, x: x * 128, y: y * 128, width: width * 128, height: height * 128, right: (x + width) * 128, bottom: (y + height) * 128 })
  const rootX = row.input.x ?? 0, rootY = row.input.y ?? 0, rootLeft = snapToLayoutGrid(rootX), rootTop = snapToLayoutGrid(rootY), nodeX = rootX + padding, nodeY = rootY + padding
  const rootBox = append(owners.root, 'region', rootLeft, rootTop, snapToLayoutGrid(rootX + outer.width) - rootLeft, snapToLayoutGrid(rootY + outer.height) - rootTop), left = snapToLayoutGrid(nodeX), top = snapToLayoutGrid(nodeY)
  const childBox = append(identity, 'node', left, top, width, height)
  const labels: PlacedLabel[] = (input.input.labels ?? []).map(value => ({ id: value.id, text: value.text, frame: child, box: append(identity, 'label', snapToLayoutGrid(nodeX + (value.x ?? 0)), snapToLayoutGrid(nodeY + (value.y ?? 0)), fitSizeToLayoutGrid(value.width ?? 0), fitSizeToLayoutGrid(value.height ?? 0)) }))
  const nodes: PlacedNode[] = []
  nodes[root] = ({ id: row.input.id, owner: owners.root, box: rootBox, children: ([child]), edges: ([]), labels: ([]), ports: ([]) })
  nodes[child] = ({ id: input.input.id, owner: identity, parent: root, box: childBox, labels: (labels.map((_, i) => i)), ports: ([]) })
  if (nodes.length !== topology.nodes.length || topology.nodes.some((_, at) => !nodes[at])) throw new Error('Direct singleton topology has unreachable nodes')
  return ({ identities: owners.identities, geometry: slab, root, nodes: (nodes), labels: (labels), ports: ([]), edges: ([]) })
}
