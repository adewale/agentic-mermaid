// the one-step layout engine (Basalt plan decision 50, Phase B prototype).
//
// For a connected acyclic graph of a few nodes it decides ranks, order within
// each rank, ports, orthogonal routes and caption lanes in one step, instead
// of general placement followed by corrective routing passes:
//
// - ranks by longest path, a source pulled down next to its first successor;
// - a caption lane (its own layer) in each gap between ranks that holds a
//   caption, as tall as its tallest caption; every edge crossing that gap
//   passes the lane at its own item, the caption centred on its own line;
// - order by barycentre sweeps and adjacent exchanges over every layer,
//   ties kept in authored order;
// - ports, one per edge end on the face toward the flow, ordered by the far
//   end's order, so edges that share a node do not cross;
// - cross coordinates by weighted least squares under the order and spacing
//   constraints (isotonic regression), alternating down and up;
// - in each gap between layers a channel track per bent segment, tracks
//   ordered to avoid crossings and shared only by segments that do not
//   overlap; the gap is as deep as its tracks need.
//
// It works in an abstract frame (rank axis down, cross axis right) and maps
// the result to the graph's direction. It emits the same placement events as
// the ELK kernel, read from the same prepared placement input, so the
// ordinary slab materialization and route extraction consume it unchanged.
// It refuses, and the existing engine draws the graph, whenever the input is
// not one it can satisfy.

import type { DensePlacementTopology } from '../../basalt/graph/place/topology.ts'
import type { PlacementEmission, PlacementEmissionEvent } from '../../basalt/graph/place/direct.ts'
import { fitSizeToLayoutGrid, snapToLayoutGrid } from '../../shared/layout-grid.ts'
import { CLEARANCE, PORT_TOLERANCE } from '../route-geometry.ts'

export type OneStepEngineResult = { readonly emission: PlacementEmission } | { readonly refused: string }

type Direction = 'DOWN' | 'UP' | 'RIGHT' | 'LEFT'
const OUT_SIDE: Record<Direction, string> = { DOWN: 'SOUTH', UP: 'NORTH', RIGHT: 'EAST', LEFT: 'WEST' }
const IN_SIDE: Record<Direction, string> = { DOWN: 'NORTH', UP: 'SOUTH', RIGHT: 'WEST', LEFT: 'EAST' }

/** Spacing the engine uses beside ELK's own settings. A route keeps this
 * far from a node it passes, and a caption from a route it does not own. */
const EDGE_NODE_SPACING = 16
const LANE_TO_NODE_GAP = 24

interface Item {
  readonly kind: 'node' | 'dummy' | 'label'
  /** Topology node handle of a node item. */
  readonly node?: number
  /** Edge handle of a dummy or label item. */
  readonly edge?: number
  readonly breadth: number
  readonly depth: number
  readonly layer: number
  /** Authored rank for a stable tie order. */
  readonly authored: number
  order: number
  x: number
}

interface Segment {
  readonly edge: number
  readonly upper: number
  readonly lower: number
  upperOffset: number
  lowerOffset: number
}

const finite = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value)
  return value !== undefined && Number.isFinite(parsed) ? parsed : fallback
}

function readPadding(value: string | undefined): { top: number; left: number; bottom: number; right: number } | undefined {
  if (value === undefined) return { top: 12, left: 12, bottom: 12, right: 12 }
  const match = /^\[top=([\d.]+),left=([\d.]+),bottom=([\d.]+),right=([\d.]+)\]$/.exec(value.trim())
  if (!match) return undefined
  return { top: Number(match[1]), left: Number(match[2]), bottom: Number(match[3]), right: Number(match[4]) }
}

/** Place the graph directly, or say why not. `topology` is the prepared ELK
 * input of a graph that passed `oneStepScopeRefusal`, under the route rules
 * the drawing's contracts hold it to. */
export interface OneStepEngineRules {
  /** The terminal assignment's rule: whether two edge ends may meet at one terminal. */
  shares(a: number, b: number, end: 'start' | 'end'): boolean
  /** Where on a node's face toward (`out`) or from (`in`) the flow a straight
   * route may attach, relative to the face's start; null if nowhere. */
  span(node: number, face: 'out' | 'in', marked: boolean): { lo: number; hi: number } | null
  /** Whether the edge draws a marker at its start or its end. */
  marked(edge: number, end: 'start' | 'end'): boolean
  /** The straight shaft an end keeps before its route turns: the route
   * contracts' terminal hook (terminalHookLength). */
  hook(edge: number, end: 'start' | 'end'): number
  /** Whether the node is a diamond whose lines attach at its facets and vertices. */
  facets(node: number): boolean
  /** How far a caption's pill keeps from the edge's own end node: its halo,
   * marker and a visible run of line (labelEndpointClearance). */
  captionClearance(edge: number, end: 'start' | 'end'): number
  /** The caption's pill, across and along the flow (pillRectangle). */
  captionPill(edge: number): { breadth: number; depth: number }
  /** How far inside its box face toward (`out`) or from (`in`) the flow the
   * node's outline lies at `cross` from the face's start (anchorMain). */
  inset(node: number, face: 'out' | 'in', cross: number): number
}

export function placeInOneStep(topology: DensePlacementTopology, rules: OneStepEngineRules): OneStepEngineResult {
  const { shares } = rules
  const root = topology.root, rootRow = topology.nodes[root]!
  const options = rootRow.input.layoutOptions ?? {}
  const direction = options['elk.direction'] as Direction | undefined
  if (direction !== 'DOWN' && direction !== 'UP' && direction !== 'RIGHT' && direction !== 'LEFT') return { refused: 'direction' }
  if (rootRow.input.labels?.length || rootRow.input.ports?.length) return { refused: 'root labels or ports' }
  const padding = readPadding(options['elk.padding'])
  if (!padding) return { refused: 'padding' }
  const nodeNode = finite(options['elk.spacing.nodeNode'], 20)
  const betweenLayers = finite(options['elk.layered.spacing.nodeNodeBetweenLayers'], 20)
  const edgeEdge = finite(options['elk.spacing.edgeEdge'], 10)
  const stub = finite(options['elk.layered.spacing.edgeNodeBetweenLayers'], 10)
  const horizontal = direction === 'RIGHT' || direction === 'LEFT'

  // ---- Nodes and their ports ------------------------------------------------
  const children = rootRow.children ?? []
  const nodeCount = topology.nodes.length
  const width = new Map<number, number>(), height = new Map<number, number>()
  for (const handle of children) {
    const row = topology.nodes[handle]!
    if (row.children?.length || row.edges?.length) return { refused: 'compound node' }
    const align = row.input.layoutOptions?.['elk.portAlignment.default']
    if (align !== undefined && align !== 'CENTER') return { refused: 'port alignment' }
    if (Object.keys(row.input.layoutOptions ?? {}).some(key => key.startsWith('elk.portAlignment.') && key !== 'elk.portAlignment.default')) return { refused: 'face port alignment' }
    width.set(handle, fitSizeToLayoutGrid(row.input.width ?? 0))
    height.set(handle, fitSizeToLayoutGrid(row.input.height ?? 0))
  }
  const owningNode = (shape: number): number => shape < nodeCount ? shape : topology.ports[shape - nodeCount]!.node
  const portSide = (shape: number): string | undefined => {
    if (shape < nodeCount) return undefined
    const port = topology.ports[shape - nodeCount]!
    return topology.nodes[port.node]!.input.ports![port.index]!.layoutOptions?.['elk.port.side']
  }
  const edges = rootRow.edges ?? []
  if (edges.length !== topology.edges.length) return { refused: 'edges outside the root' }
  const source = new Map<number, number>(), target = new Map<number, number>()
  const portUse = new Map<number, number>()
  for (const at of edges) {
    const row = topology.edges[at]!
    if (row.input.hierarchySegment) return { refused: 'hierarchy segment' }
    if (topology.sources[at]!.length !== 1 || topology.targets[at]!.length !== 1) return { refused: 'hyperedge' }
    if ((row.input.labels?.length ?? 0) > 1) return { refused: 'several captions on one edge' }
    const from = topology.sources[at]![0]!, to = topology.targets[at]![0]!
    const sideFrom = portSide(from), sideTo = portSide(to)
    if (sideFrom !== undefined && sideFrom !== OUT_SIDE[direction]) return { refused: 'port off the flow side' }
    if (sideTo !== undefined && sideTo !== IN_SIDE[direction]) return { refused: 'port off the flow side' }
    for (const shape of [from, to]) if (shape >= nodeCount) portUse.set(shape, (portUse.get(shape) ?? 0) + 1)
    const u = owningNode(from), v = owningNode(to)
    if (!width.has(u) || !width.has(v) || u === v) return { refused: 'edge endpoint' }
    source.set(at, u); target.set(at, v)
  }
  if ([...portUse.values()].some(count => count > 1)) return { refused: 'shared port' }

  // ---- Ranks -----------------------------------------------------------------
  const authored = new Map(children.map((handle, index) => [handle, index]))
  const outgoing = new Map<number, number[]>(children.map(handle => [handle, []]))
  const incoming = new Map<number, number[]>(children.map(handle => [handle, []]))
  for (const at of edges) { outgoing.get(source.get(at)!)!.push(at); incoming.get(target.get(at)!)!.push(at) }
  const rank = new Map<number, number>()
  const rankOf = (handle: number, seen = new Set<number>()): number => {
    const known = rank.get(handle)
    if (known !== undefined) return known
    if (seen.has(handle)) throw new Error('One-step layout scope admitted a cycle')
    seen.add(handle)
    const value = Math.max(0, ...incoming.get(handle)!.map(at => rankOf(source.get(at)!, seen) + 1))
    rank.set(handle, value)
    return value
  }
  for (const handle of children) rankOf(handle)
  // A source sits one rank above its nearest successor, not at the top.
  for (const handle of children) {
    if (incoming.get(handle)!.length || !outgoing.get(handle)!.length) continue
    rank.set(handle, Math.min(...outgoing.get(handle)!.map(at => rank.get(target.get(at)!)!)) - 1)
  }
  const ranks = Math.max(...rank.values()) + 1

  // ---- Caption lanes and layers ------------------------------------------------
  const caption = new Map<number, { width: number; height: number }>()
  const captionGap = new Map<number, number>()
  for (const at of edges) {
    const label = topology.edges[at]!.input.labels?.[0]
    if (!label) continue
    const span = rank.get(target.get(at)!)! - rank.get(source.get(at)!)!
    caption.set(at, { width: fitSizeToLayoutGrid(label.width ?? 0), height: fitSizeToLayoutGrid(label.height ?? 0) })
    captionGap.set(at, rank.get(source.get(at)!)! + Math.floor((span - 1) / 2))
  }
  const laned = new Set(captionGap.values())
  const rankLayer: number[] = [], laneLayer = new Map<number, number>()
  let layerCount = 0
  for (let r = 0; r < ranks; r++) {
    rankLayer[r] = layerCount++
    if (laned.has(r)) laneLayer.set(r, layerCount++)
  }
  const isLane: boolean[] = Array.from({ length: layerCount }, () => false)
  for (const layer of laneLayer.values()) isLane[layer] = true

  const items: Item[] = []
  const layers: number[][] = Array.from({ length: layerCount }, () => [])
  const addItem = (item: Omit<Item, 'order' | 'x'>): number => {
    const at = items.length
    items.push({ ...item, order: layers[item.layer]!.length, x: 0 })
    layers[item.layer]!.push(at)
    return at
  }
  const nodeItem = new Map<number, number>()
  for (const handle of [...children].sort((a, b) => rank.get(a)! - rank.get(b)! || authored.get(a)! - authored.get(b)!)) {
    nodeItem.set(handle, addItem({ kind: 'node', node: handle, breadth: horizontal ? height.get(handle)! : width.get(handle)!, depth: horizontal ? width.get(handle)! : height.get(handle)!, layer: rankLayer[rank.get(handle)!]!, authored: authored.get(handle)! }))
  }
  // Each edge is a chain of items from its source to its target.
  const chains = new Map<number, number[]>()
  const segments: Segment[] = []
  for (const at of edges) {
    const from = rank.get(source.get(at)!)!, to = rank.get(target.get(at)!)!
    const chain = [nodeItem.get(source.get(at)!)!]
    const order = authored.get(source.get(at)!)! + at / (edges.length + 1)
    for (let r = from; r < to; r++) {
      const lane = laneLayer.get(r)
      if (lane !== undefined) {
        const box = captionGap.get(at) === r ? caption.get(at) : undefined
        chain.push(addItem({ kind: box ? 'label' : 'dummy', edge: at, breadth: box ? (horizontal ? box.height : box.width) : 0, depth: box ? (horizontal ? box.width : box.height) : 0, layer: lane, authored: order }))
      }
      if (r + 1 < to) chain.push(addItem({ kind: 'dummy', edge: at, breadth: 0, depth: 0, layer: rankLayer[r + 1]!, authored: order }))
    }
    chain.push(nodeItem.get(target.get(at)!)!)
    chains.set(at, chain)
    for (let i = 0; i + 1 < chain.length; i++) segments.push({ edge: at, upper: chain[i]!, lower: chain[i + 1]!, upperOffset: 0, lowerOffset: 0 })
  }
  const down = new Map<number, Segment[]>(), up = new Map<number, Segment[]>()
  for (const item of items.keys()) { down.set(item, []); up.set(item, []) }
  for (const segment of segments) { down.get(segment.upper)!.push(segment); up.get(segment.lower)!.push(segment) }

  // ---- Order ---------------------------------------------------------------------
  const reorder = (layer: number, key: (item: number) => number | undefined): void => {
    const roster = layers[layer]!
    const keyed = roster.map(item => ({ item, key: key(item) ?? items[item]!.order }))
    keyed.sort((a, b) => a.key - b.key || items[a.item]!.order - items[b.item]!.order)
    roster.splice(0, roster.length, ...keyed.map(entry => entry.item))
    roster.forEach((item, order) => { items[item]!.order = order })
  }
  const barycentre = (neighbours: Segment[], far: (segment: Segment) => number): number | undefined =>
    neighbours.length ? neighbours.reduce((sum, segment) => sum + items[far(segment)]!.order, 0) / neighbours.length : undefined
  const crossingsBetween = (layer: number): number => {
    const between = segments.filter(segment => items[segment.upper]!.layer === layer)
    let count = 0
    for (let i = 0; i < between.length; i++) for (let j = i + 1; j < between.length; j++) {
      const a = between[i]!, b = between[j]!
      if (a.upper === b.upper || a.lower === b.lower) continue
      const above = items[a.upper]!.order - items[b.upper]!.order, below = items[a.lower]!.order - items[b.lower]!.order
      if (above * below < 0) count++
    }
    return count
  }
  const crossings = (): number => { let total = 0; for (let layer = 0; layer + 1 < layerCount; layer++) total += crossingsBetween(layer); return total }
  // Initial order: each layer by barycentre of the one above, ties authored.
  for (let layer = 0; layer < layerCount; layer++) {
    const roster = layers[layer]!
    roster.sort((a, b) => items[a]!.authored - items[b]!.authored)
    roster.forEach((item, order) => { items[item]!.order = order })
    if (layer > 0) reorder(layer, item => barycentre(up.get(item)!, segment => segment.upper))
  }
  const snapshot = (): number[][] => layers.map(roster => [...roster])
  const restore = (saved: number[][]): void => saved.forEach((roster, layer) => { layers[layer]!.splice(0, layers[layer]!.length, ...roster); roster.forEach((item, order) => { items[item]!.order = order }) })
  let best = snapshot(), bestCrossings = crossings()
  for (let sweep = 0; sweep < 8 && bestCrossings > 0; sweep++) {
    if (sweep % 2 === 0) for (let layer = 1; layer < layerCount; layer++) reorder(layer, item => barycentre(up.get(item)!, segment => segment.upper))
    else for (let layer = layerCount - 2; layer >= 0; layer--) reorder(layer, item => barycentre(down.get(item)!, segment => segment.lower))
    const count = crossings()
    if (count < bestCrossings) { bestCrossings = count; best = snapshot() }
  }
  restore(best)
  // Adjacent exchanges while one removes a crossing.
  for (let improved = true, rounds = 0; improved && bestCrossings > 0 && rounds < 16; rounds++) {
    improved = false
    for (let layer = 0; layer < layerCount; layer++) {
      const roster = layers[layer]!
      for (let i = 0; i + 1 < roster.length; i++) {
        const local = (): number => (layer > 0 ? crossingsBetween(layer - 1) : 0) + (layer + 1 < layerCount ? crossingsBetween(layer) : 0)
        const before = local()
        ;[roster[i], roster[i + 1]] = [roster[i + 1]!, roster[i]!]
        items[roster[i]!]!.order = i; items[roster[i + 1]!]!.order = i + 1
        if (local() < before) { improved = true; continue }
        ;[roster[i], roster[i + 1]] = [roster[i + 1]!, roster[i]!]
        items[roster[i]!]!.order = i; items[roster[i + 1]!]!.order = i + 1
      }
    }
    bestCrossings = crossings()
  }

  // ---- Ports -----------------------------------------------------------------------
  const pitchOf = (handle: number): number | undefined => {
    const row = topology.nodes[handle]!
    if (row.input.layoutOptions?.['elk.portAlignment.default'] !== 'CENTER') return undefined
    return finite(row.input.individualSpacings?.['elk.spacing.portPort'], 10)
  }
  // A node face carrying several segments is a fan: they leave (or arrive)
  // together at the face centre and share one channel track, so a fan-out
  // reads as one trunk that branches and a fan-in as one shared arrowhead.
  // A segment already in a fan-out does not join a fan-in; a face whose
  // segments cannot all join one fan spreads its ports over the face.
  const fanOf = new Map<Segment, { upper?: number; lower?: number }>()
  for (const segment of segments) fanOf.set(segment, {})
  const alike = (list: Segment[], end: 'start' | 'end'): boolean => list.every((a, i) => list.every((b, j) => j <= i || shares(a.edge, b.edge, end)))
  // A complete join between sources and targets drawn alike (`A & B --> C & D`)
  // is one bus: every member leaves its source's centre, runs on one shared
  // track and drops into its target's centre, the bus the scorer reads as
  // intended rather than as contacts between unrelated routes.
  const busOf = new Map<Segment, number>()
  const groupsByTargets = new Map<string, number[]>()
  for (const [item, list] of down) {
    if (items[item]!.kind !== 'node' || list.length < 2 || list.some(segment => items[segment.lower]!.kind !== 'node')) continue
    const key = list.map(segment => segment.lower).sort((a, b) => a - b).join(',')
    groupsByTargets.set(key, [...(groupsByTargets.get(key) ?? []), item])
  }
  for (const [key, sources] of groupsByTargets) {
    const targets = key.split(',').map(Number)
    if (sources.length < 2 || !targets.every(target => up.get(target)!.length === sources.length && up.get(target)!.every(segment => sources.includes(segment.upper)))) continue
    const members = sources.flatMap(source => down.get(source)!)
    if (!sources.every(source => alike(down.get(source)!, 'start')) || !targets.every(target => alike(up.get(target)!, 'end'))) continue
    for (const segment of members) { busOf.set(segment, sources[0]!); fanOf.get(segment)!.upper = segment.upper; fanOf.get(segment)!.lower = segment.lower }
  }
  for (const [item, list] of down) if (items[item]!.kind === 'node' && list.length > 1 && alike(list, 'start') && !list.some(segment => busOf.has(segment))) for (const segment of list) fanOf.get(segment)!.upper = item
  for (const [item, list] of up) if (items[item]!.kind === 'node' && list.length > 1 && alike(list, 'end') && list.every(segment => fanOf.get(segment)!.upper === undefined && !busOf.has(segment))) for (const segment of list) fanOf.get(segment)!.lower = item
  const assignPorts = (item: number, list: Segment[], far: (segment: Segment) => number, fanned: (segment: Segment) => boolean, write: (segment: Segment, offset: number) => void): void => {
    const node = items[item]!
    if (node.kind !== 'node' || list.every(fanned)) { for (const segment of list) write(segment, 0); return }
    const sorted = [...list].sort((a, b) => items[far(a)]!.order - items[far(b)]!.order)
    const count = sorted.length, pitch = pitchOf(node.node!)
    sorted.forEach((segment, index) => {
      const offset = pitch !== undefined ? (index - (count - 1) / 2) * pitch : node.breadth * (index + 1) / (count + 1) - node.breadth / 2
      write(segment, snapToLayoutGrid(offset))
    })
  }
  for (const item of items.keys()) {
    assignPorts(item, down.get(item)!, segment => segment.lower, segment => fanOf.get(segment)!.upper !== undefined, (segment, offset) => { segment.upperOffset = offset })
    assignPorts(item, up.get(item)!, segment => segment.upper, segment => fanOf.get(segment)!.lower !== undefined, (segment, offset) => { segment.lowerOffset = offset })
  }

  // ---- Cross coordinates -----------------------------------------------------------------
  const separation = (a: Item, b: Item): number => {
    const gap = a.kind === 'node' && b.kind === 'node' ? nodeNode : a.kind === 'node' || b.kind === 'node' ? EDGE_NODE_SPACING : edgeEdge
    return (a.breadth + b.breadth) / 2 + gap
  }
  for (const roster of layers) {
    let x = 0
    roster.forEach((item, index) => { if (index > 0) x += separation(items[roster[index - 1]!]!, items[item]!); items[item]!.x = x })
    const shift = x / 2
    for (const item of roster) items[item]!.x -= shift
  }
  const weight = (segment: Segment): number => {
    const a = items[segment.upper]!.kind, b = items[segment.lower]!.kind
    return a !== 'node' && b !== 'node' ? 8 : a !== 'node' || b !== 'node' ? 2 : 1
  }
  /** Closest positions to `targets` in least squares under the layer's order
   * and spacing: pool adjacent violators over the separation-shifted values. */
  const settle = (layer: number, targets: (item: number) => { value: number; weight: number }): void => {
    const roster = layers[layer]!
    const shifts: number[] = []
    roster.forEach((item, index) => { shifts.push(index === 0 ? 0 : shifts[index - 1]! + separation(items[roster[index - 1]!]!, items[item]!)) })
    const blocks: { value: number; weight: number; count: number }[] = []
    roster.forEach((item, index) => {
      const wanted = targets(item)
      blocks.push({ value: wanted.value - shifts[index]!, weight: wanted.weight, count: 1 })
      while (blocks.length > 1 && blocks[blocks.length - 2]!.value > blocks[blocks.length - 1]!.value) {
        const last = blocks.pop()!, previous = blocks.pop()!
        const total = previous.weight + last.weight
        blocks.push({ value: (previous.value * previous.weight + last.value * last.weight) / total, weight: total, count: previous.count + last.count })
      }
    })
    let index = 0
    for (const block of blocks) for (let i = 0; i < block.count; i++, index++) items[roster[index]!]!.x = block.value + shifts[index]!
  }
  const wanted = (item: number, useUp: boolean, useDown: boolean): { value: number; weight: number } => {
    let sum = 0, total = 0
    // A dummy or caption item follows its edge's target side, so the edge
    // bends once, before the lane, and runs straight on into its target.
    if (items[item]!.kind !== 'node' && useDown && down.get(item)!.length) useUp = false
    if (useUp) for (const segment of up.get(item)!) { const w = weight(segment); sum += w * (items[segment.upper]!.x + segment.upperOffset - segment.lowerOffset); total += w }
    if (useDown) for (const segment of down.get(item)!) { const w = weight(segment); sum += w * (items[segment.lower]!.x + segment.lowerOffset - segment.upperOffset); total += w }
    return total > 0 ? { value: sum / total, weight: total } : { value: items[item]!.x, weight: 0.01 }
  }
  for (let round = 0; round < 6; round++) {
    for (let layer = 1; layer < layerCount; layer++) settle(layer, item => wanted(item, true, false))
    for (let layer = layerCount - 2; layer >= 0; layer--) settle(layer, item => wanted(item, false, true))
  }
  for (let round = 0; round < 4; round++) {
    for (let layer = 0; layer < layerCount; layer++) settle(layer, item => wanted(item, true, true))
    for (let layer = layerCount - 1; layer >= 0; layer--) settle(layer, item => wanted(item, true, true))
  }
  // A fan-in target sits centred between its sources, so its centre lane
  // lies between them: no source can reach it straight and the arrivals
  // join as one arrowhead rather than one riding another's exit.
  for (let layer = 1; layer < layerCount; layer++) settle(layer, item => items[item]!.kind === 'node' && up.get(item)!.length > 1 ? wanted(item, true, false) : wanted(item, true, true))
  for (const item of items) item.x = snapToLayoutGrid(item.x)
  // Two consecutive dummies or captions of one edge share a line where their
  // layers leave room: the settling above can leave them a few pixels apart,
  // a jog on a clear lane. The upstream item moves first, so the run keeps
  // the line it enters its target on.
  // With `lane`, a straight edge's bare dummy keeps only the lane proof's
  // clearance from a node, caption or route beside it
  // (collectLaneGeometryBlockers).
  // With `join`, a dummy may run on one line with a dummy already there of
  // an edge sharing its target terminal: the two arrive as one shaft.
  const fits = (item: number, x: number, lane = false, join = false): boolean => {
    const roster = layers[items[item]!.layer]!, index = roster.indexOf(item)
    const merges = (other: number): boolean => join && items[other]!.kind === 'dummy' && items[item]!.kind === 'dummy' && Math.abs(items[other]!.x - x) < 1e-6 && shares(items[other]!.edge!, items[item]!.edge!, 'end')
    let low = index - 1, high = index + 1
    while (low >= 0 && merges(roster[low]!)) low--
    while (high < roster.length && merges(roster[high]!)) high++
    const before = roster[low], after = roster[high]
    const apart = (a: Item, b: Item): number => lane && (a.kind === 'dummy' || b.kind === 'dummy') ? (a.breadth + b.breadth) / 2 + CLEARANCE + 1e-3 : separation(a, b)
    return (before === undefined || x - items[before]!.x >= apart(items[before]!, items[item]!) - 1e-6)
      && (after === undefined || items[after]!.x - x >= apart(items[item]!, items[after]!) - 1e-6)
  }
  // A long edge's dummies and caption run on one line where every layer they
  // pass leaves room: its target port's line first, so the edge arrives
  // without a jog, else the line of one of its own items, last first. A
  // fan-in's arrivals keep their joint junction.
  for (let round = 0; round < 2; round++) for (const at of edges) {
    const chain = chains.get(at)!, run = chain.filter(item => items[item]!.kind !== 'node')
    if (!run.length) continue
    const last = segments.find(segment => segment.edge === at && segment.lower === chain[chain.length - 1])!
    const target = items[last.lower]!.x + last.lowerOffset, lines = [target, ...run.map(item => items[item]!.x).reverse()]
    const line = lines.find(value => run.every(item => items[item]!.x === value || fits(item, value, false, value === target && fanOf.get(last)!.lower !== undefined)))
    if (line !== undefined) for (const item of run) items[item]!.x = line
  }
  for (let pass = 0, moved = true; moved && pass < 4; pass++) {
    moved = false
    for (let index = segments.length - 1; index >= 0; index--) {
      const segment = segments[index]!, upper = items[segment.upper]!, lower = items[segment.lower]!
      if (upper.kind === 'node' || lower.kind === 'node' || upper.x === lower.x) continue
      if (fits(segment.upper, lower.x)) upper.x = lower.x
      else if (fits(segment.lower, upper.x)) lower.x = upper.x
      else continue
      moved = true
    }
  }

  // ---- Straight lanes -------------------------------------------------------------------------
  // The route contracts straighten a segment between two nodes onto the
  // first clear lane both faces can attach to: the target's centre, then the
  // source's, then the middle of the overlap. Decide that lane here, so the
  // contracts find it already drawn. A straight segment leaves its fan-out.
  const faceSpan = (item: Item, face: 'out' | 'in', marked: boolean): [number, number] | undefined => {
    const span = rules.span(item.node!, face, marked)
    return span ? [item.x - item.breadth / 2 + span.lo, item.x - item.breadth / 2 + span.hi] : undefined
  }
  const taken = new Map<number, number[]>()
  const claim = (item: number, face: 'out' | 'in', lane: number): void => { const key = item * 2 + (face === 'out' ? 0 : 1); taken.set(key, [...(taken.get(key) ?? []), lane]) }
  // A straight lane keeps clear of the face's other ports by the lane
  // proof's clearance (collectLaneGeometryBlockers), as the contracts do.
  const free = (item: number, face: 'out' | 'in', lane: number, except: Segment, gap = CLEARANCE): boolean => {
    const list = face === 'out' ? down.get(item)! : up.get(item)!
    if ((taken.get(item * 2 + (face === 'out' ? 0 : 1)) ?? []).some(other => Math.abs(other - lane) < gap)) return false
    // Ports still drawn at their spread or fan positions on this face; an
    // end that may share this one's terminal holds nothing against it.
    return list.every(segment => segment === except || shares(segment.edge, except.edge, face === 'out' ? 'start' : 'end') || Math.abs((face === 'out' ? items[segment.upper]!.x + segment.upperOffset : items[segment.lower]!.x + segment.lowerOffset) - lane) >= gap)
  }
  // A diamond's two or three forward lines leave from its facets (and its
  // vertex), in their targets' order (diamondSpreadPortSet). With every
  // target on one rank and no straight pair, each runs from its facet to its
  // target's centre and turns one hook past the facet, the Z the route
  // contracts pin it to (diamondSpreadGeometryTargetPortConstraint); else
  // its facet is the first lane it may straighten on.
  const facetLane = new Map<Segment, number>(), facetDrop = new Map<Segment, number>(), vertexPairs: [number, Segment[]][] = []
  const far = (segment: Segment): Item => items[chains.get(segment.edge)![chains.get(segment.edge)!.length - 1]!]!
  const absolute = (item: Item, span: { lo: number; hi: number } | null): [number, number] | undefined => span ? [item.x - item.breadth / 2 + span.lo, item.x - item.breadth / 2 + span.hi] : undefined
  for (const [item, list] of down) {
    const node = items[item]!
    if (node.kind !== 'node' || !rules.facets(node.node!) || (list.length !== 2 && list.length !== 3)) continue
    const sorted = [...list].sort((a, b) => far(a).x - far(b).x || a.edge - b.edge)
    const offsets = sorted.length === 2 ? [-node.breadth / 4, node.breadth / 4] : [-node.breadth / 4, 0, node.breadth / 4]
    sorted.forEach((segment, index) => facetLane.set(segment, node.x + offsets[index]!))
    // A line with captions or dummies before its target runs them on the
    // target's centre line, so it turns once, below the facet.
    const inner = (segment: Segment): number[] => chains.get(segment.edge)!.slice(1, -1)
    const overFace = (segment: Segment, lane: number): boolean => { const face = absolute(far(segment), rules.span(far(segment).node!, 'in', rules.marked(segment.edge, 'end'))); return Math.abs(lane - far(segment).x) <= PORT_TOLERANCE || (!!face && lane >= face[0] - 1e-6 && lane <= face[1] + 1e-6) }
    if (!sorted.every(segment => far(segment).layer === far(sorted[0]!).layer && inner(segment).every(at => items[at]!.x === far(segment).x || fits(at, far(segment).x)))) {
      if (sorted.length === 2) vertexPairs.push([item, sorted])
      continue
    }
    const own = absolute(node, rules.span(node.node!, 'out', false))
    const straightPair = sorted.length === 2 && !!own && sorted.every(segment => { const span = absolute(far(segment), rules.span(far(segment).node!, 'in', false)); return !!span && Math.min(span[1], own[1]) - Math.max(span[0], own[0]) > 1e-6 })
    if (straightPair) continue
    sorted.forEach((segment, index) => {
      // A facet over its target's face is a straight lane, tried first.
      if (overFace(segment, node.x + offsets[index]!)) return
      segment.upperOffset = snapToLayoutGrid(offsets[index]!)
      for (const at of inner(segment)) items[at]!.x = far(segment).x
      for (const other of segments) if (other.edge === segment.edge) { if (other !== segment) other.upperOffset = 0; other.lowerOffset = 0; fanOf.set(other, {}) }
      facetDrop.set(segment, offsets[index] === 0 ? 0 : node.depth / 4)
    })
  }
  // A whole edge runs straight, its captions and dummies on its lane, when
  // the lane meets both faces where they are free and every item on it fits
  // its layer: the route contracts straighten an edge, caption and all.
  const ends = (at: number): [Segment, Segment] => {
    const chain = chains.get(at)!
    return [segments.find(segment => segment.edge === at && segment.upper === chain[0])!, segments.find(segment => segment.edge === at && segment.lower === chain[chain.length - 1])!]
  }
  const straighten = (at: number): boolean => {
    const [first, last] = ends(at), chain = chains.get(at)!, inner = chain.slice(1, -1)
    const upper = items[first.upper]!, lower = items[last.lower]!
    const from = faceSpan(upper, 'out', rules.marked(at, 'start')), to = faceSpan(lower, 'in', rules.marked(at, 'end'))
    if (!from || !to) return false
    const low = Math.max(from[0], to[0]), high = Math.min(from[1], to[1])
    if (low > high) return false
    // The route contracts' lane order (laneSearchGeometry): a diamond's
    // facet, the ports' centres, the route's own ends and extremes, the
    // overlap's middle, then its quartiles.
    const own = [upper.x + first.upperOffset, lower.x + last.lowerOffset], middle = (low + high) / 2, crossing = [...own, ...inner.map(item => items[item]!.x)]
    const lanes = [...(facetLane.has(first) ? [facetLane.get(first)!] : []), lower.x, upper.x, own[1]!, own[0]!, Math.min(...crossing), Math.max(...crossing), middle, (low + middle) / 2, (middle + high) / 2]
    const lane = lanes.find(value => value >= low - 1e-6 && value <= high + 1e-6 && free(first.upper, 'out', value, first) && free(last.lower, 'in', value, last) && inner.every(item => items[item]!.x === value || fits(item, value, true)))
    if (lane === undefined) return false
    first.upperOffset = snapToLayoutGrid(lane - upper.x)
    const line = upper.x + first.upperOffset
    last.lowerOffset = line - lower.x
    for (const item of inner) items[item]!.x = line
    fanOf.set(first, {}); fanOf.set(last, {})
    claim(first.upper, 'out', line); claim(last.lower, 'in', line)
    return true
  }
  // A fan-in straightens whole or not at all: a member left joining at the
  // target's centre would cross its straightened siblings' lanes.
  const groups = new Map<string, number[]>()
  for (const at of edges) {
    const [first, last] = ends(at)
    if (busOf.has(first) || busOf.has(last) || facetDrop.has(first)) continue
    const key = fanOf.get(last)!.lower !== undefined ? `l${fanOf.get(last)!.lower}` : `e${at}`
    groups.set(key, [...(groups.get(key) ?? []), at])
  }
  for (const group of groups.values()) {
    const touched = group.flatMap(at => ends(at)), moved = group.flatMap(at => chains.get(at)!.slice(1, -1))
    const saved = touched.map(segment => [segment.upperOffset, segment.lowerOffset, fanOf.get(segment)!] as const), savedX = moved.map(item => items[item]!.x)
    const savedTaken = new Map([...taken].map(([key, lanes]) => [key, [...lanes]]))
    const all = group.map(straighten).every(Boolean)
    if (all || group.length === 1) continue
    touched.forEach((segment, index) => { [segment.upperOffset, segment.lowerOffset] = saved[index]!; fanOf.set(segment, saved[index]![2]) })
    moved.forEach((item, index) => { items[item]!.x = savedX[index]! })
    taken.clear(); for (const [key, lanes] of savedTaken) taken.set(key, lanes)
  }
  // A diamond's two lines to different ranks: once one has straightened,
  // the other leaves from the vertex, if it is free, and turns one hook
  // below it (attemptStraighten's emitFromVertex).
  for (const [item, pair] of vertexPairs) {
    const node = items[item]!, line = (segment: Segment): number => node.x + segment.upperOffset
    const done = pair.filter(segment => { const [, last] = ends(segment.edge); return Math.abs(line(segment) - items[last.lower]!.x - last.lowerOffset) < 1e-6 && chains.get(segment.edge)!.slice(1, -1).every(at => items[at]!.x === line(segment)) })
    if (done.length !== 1) continue
    const rest = pair.find(segment => segment !== done[0])!
    if (Math.abs(line(done[0]!) - node.x) < CLEARANCE) continue
    rest.upperOffset = 0; fanOf.set(rest, {}); facetDrop.set(rest, 0)
  }
  // A segment between a node and a long edge's dummy or caption runs on that
  // item's line: when the line meets the node's face where the port is free,
  // the port moves onto it, else the route keeps a jog (a hitch when short).
  for (const segment of segments) {
    const upper = items[segment.upper]!, lower = items[segment.lower]!
    if ((upper.kind === 'node') === (lower.kind === 'node')) continue
    const fan = fanOf.get(segment)!
    if (fan.upper !== undefined || fan.lower !== undefined) continue
    const [at, line, face] = upper.kind === 'node' ? [segment.upper, lower.x, 'out' as const] : [segment.lower, upper.x, 'in' as const]
    const span = faceSpan(items[at]!, face, rules.marked(segment.edge, face === 'out' ? 'start' : 'end'))
    if (!span || line < span[0] - 1e-6 || line > span[1] + 1e-6 || !free(at, face, line, segment, edgeEdge)) continue
    if (face === 'out') segment.upperOffset = snapToLayoutGrid(line - upper.x)
    else segment.lowerOffset = snapToLayoutGrid(line - lower.x)
    claim(at, face, line)
  }

  // Ends that stayed bent keep the order of their far ends among the straight
  // lanes on their face (a long edge's dummy run arriving on its own line
  // counts as straight): each is moved, as one fan where it is one, between
  // its straight neighbours, an edge spacing clear, so no exit crosses a
  // sibling's straight lane.
  const straight = new Set<Segment>()
  for (const segment of segments) {
    const upper = items[segment.upper]!, lower = items[segment.lower]!
    if ((upper.kind === 'node' || lower.kind === 'node') && Math.abs(upper.x + segment.upperOffset - lower.x - segment.lowerOffset) < 1e-6) straight.add(segment)
  }
  for (const [item, face] of items.flatMap((_, index) => [[index, 'out'], [index, 'in']] as const)) {
    if (items[item]!.kind !== 'node') continue
    const list = face === 'out' ? down.get(item)! : up.get(item)!
    if (list.length < 2 || !list.some(segment => straight.has(segment))) continue
    const far = (segment: Segment): number => face === 'out' ? items[segment.lower]!.x + segment.lowerOffset : items[segment.upper]!.x + segment.upperOffset
    const near = (segment: Segment): number => face === 'out' ? segment.upperOffset : segment.lowerOffset
    const set = (segment: Segment, offset: number): void => { if (face === 'out') segment.upperOffset = offset; else segment.lowerOffset = offset }
    const node = items[item]!, fixed = list.filter(segment => straight.has(segment)).sort((a, b) => near(a) - near(b))
    for (const segment of list) {
      if (straight.has(segment)) continue
      // An arrival sharing its terminal with a straight one joins it there,
      // one arrowhead, and turns with the target's fan-in.
      const joint = face === 'in' && items[segment.upper]!.kind === 'node' ? fixed.find(other => shares(other.edge, segment.edge, 'end')) : undefined
      if (joint) { set(segment, near(joint)); if (fanOf.get(segment)!.upper === undefined) fanOf.set(segment, { lower: item }); continue }
      const before = fixed.filter(other => far(other) < far(segment)), after = fixed.filter(other => far(other) > far(segment))
      const low = before.length ? near(before[before.length - 1]!) + edgeEdge : -Infinity, high = after.length ? near(after[0]!) - edgeEdge : Infinity
      if (low > high) continue
      const span = faceSpan(node, face, rules.marked(segment.edge, face === 'out' ? 'start' : 'end'))
      const clamped = Math.min(high, Math.max(low, near(segment)))
      if (span && (node.x + clamped < span[0] - 1e-6 || node.x + clamped > span[1] + 1e-6)) continue
      set(segment, snapToLayoutGrid(clamped))
    }
  }

  // A target whose flow-side port holds a straight arrival this route may not
  // share: a route whose source port line runs beside the target carries that
  // line on to the target's middle and enters the facing side port, one bend
  // and no jog, where the route contracts put it (tryCrossSideEntry).
  const sideEntry = new Map<number, 'low' | 'high'>()
  const sideOrder = [...edges].sort((a, b) => {
    // Routes beside their target first, so a crowded face frees its centre.
    const away = (at: number): number => { const [first, last] = ends(at), target = items[last.lower]!; return Math.abs(items[first.upper]!.x + first.upperOffset - target.x) - target.breadth / 2 }
    return away(b) - away(a) || a - b
  })
  // A bent arrival off its target's centre turns into the centre when no
  // other port is there (tryZRoute tries the target's centre first).
  const centre = (at: number): void => {
    const [, last] = ends(at), target = items[last.lower]!
    if (Math.abs(last.lowerOffset) < 1e-6 || busOf.has(last) || fanOf.get(last)!.lower !== undefined || items[last.upper]!.x + last.upperOffset === target.x + last.lowerOffset) return
    if (up.get(last.lower)!.some(other => other !== last && !sideEntry.has(other.edge) && Math.abs(other.lowerOffset) < CLEARANCE)) return
    last.lowerOffset = 0
  }
  const enterSide = (at: number, held: boolean): void => {
    const [first, last] = ends(at), chain = chains.get(at)!, inner = chain.slice(1, -1)
    const target = items[last.lower]!
    if (sideEntry.has(at) || busOf.has(first) || facetDrop.has(first) || Math.abs(items[last.upper]!.x + last.upperOffset - target.x - last.lowerOffset) < 1e-6) return
    const others = up.get(last.lower)!.filter(other => other.edge !== at && !sideEntry.has(other.edge) && !shares(other.edge, at, 'end'))
    if (held ? !others.some(other => Math.abs(other.lowerOffset) < 1e-6) || Math.abs(last.lowerOffset) < 1e-6 : others.length < 2) return
    // The last run beside the target: an item's line, last first, else the
    // source port's; the items after it move onto it.
    const sideOf = (line: number): 'low' | 'high' | undefined => line <= target.x - target.breadth / 2 - CLEARANCE ? 'low' : line >= target.x + target.breadth / 2 + CLEARANCE ? 'high' : undefined
    const runs = [...inner.map((item, index) => ({ line: items[item]!.x, after: inner.slice(index + 1) })).reverse(), { line: items[first.upper]!.x + first.upperOffset, after: inner }]
    const run = runs.find(value => sideOf(value.line) !== undefined)
    if (!run) return
    const side = sideOf(run.line)!, line = run.line
    if ([...sideEntry].some(([other, used]) => used === side && ends(other)[1].lower === last.lower)) return
    // The run passes the target's layer beside it: nothing between.
    const roster = layers[target.layer]!, index = roster.indexOf(last.lower), beside = roster[side === 'low' ? index - 1 : index + 1]
    if (beside !== undefined && (side === 'low' ? line - (items[beside]!.x + items[beside]!.breadth / 2) : items[beside]!.x - items[beside]!.breadth / 2 - line) < CLEARANCE) return
    if (!run.after.every(item => items[item]!.x === line || fits(item, line, true))) return
    // Nor may its run cross another route's turn in the gap before the
    // target.
    const gap = items[last.upper]!.layer
    if (segments.some(other => other.edge !== at && items[other.upper]!.layer === gap && Math.min(items[other.upper]!.x + other.upperOffset, items[other.lower]!.x + other.lowerOffset) < line - 1e-6 && Math.max(items[other.upper]!.x + other.upperOffset, items[other.lower]!.x + other.lowerOffset) > line + 1e-6)) return
    for (const item of run.after) items[item]!.x = line
    const moved = new Set(run.after)
    for (const segment of segments) if (segment.edge === at) {
      if (moved.has(segment.upper)) segment.upperOffset = 0
      if (moved.has(segment.lower) || segment === last) { segment.lowerOffset = 0; fanOf.set(segment, {}) }
      if (segment === first && run.after.length === inner.length && inner.length) fanOf.set(segment, fanOf.get(segment)!.upper !== undefined ? { upper: fanOf.get(segment)!.upper } : {})
    }
    last.lowerOffset = line - target.x
    sideEntry.set(at, side)
  }
  for (const at of sideOrder) enterSide(at, false)
  for (const at of edges) if (!sideEntry.has(at)) centre(at)
  // A target whose centre is now held turns another arrival in at its side.
  for (const at of sideOrder) enterSide(at, true)

  // ---- Channel tracks and rank coordinates --------------------------------------------------
  const layerDepth = layers.map(roster => Math.max(0, ...roster.map(item => items[item]!.depth)))
  const portX = (segment: Segment, end: 'upper' | 'lower'): number => end === 'upper' ? items[segment.upper]!.x + segment.upperOffset : items[segment.lower]!.x + segment.lowerOffset
  const trackOf = new Map<Segment, number>()
  const gapDepth: number[] = []
  for (let layer = 0; layer + 1 < layerCount; layer++) {
    const bent = segments.filter(segment => items[segment.upper]!.layer === layer && !facetDrop.has(segment) && Math.abs(portX(segment, 'upper') - portX(segment, 'lower')) > 1e-6)
    // A fan's bent segments share one track: one unit per fan.
    const units = new Map<string, Segment[]>()
    for (const segment of bent) {
      const fan = fanOf.get(segment)!, key = busOf.has(segment) ? `b${busOf.get(segment)}` : fan.upper !== undefined ? `u${fan.upper}` : fan.lower !== undefined ? `l${fan.lower}` : `s${segments.indexOf(segment)}`
      units.set(key, [...(units.get(key) ?? []), segment])
    }
    const unitList = [...units.values()]
    const span = (segment: Segment): [number, number] => { const a = portX(segment, 'upper'), b = portX(segment, 'lower'); return [Math.min(a, b), Math.max(a, b)] }
    const unitSpan = (unit: Segment[]): [number, number] => [Math.min(...unit.map(segment => span(segment)[0])), Math.max(...unit.map(segment => span(segment)[1]))]
    const within = (value: number, [low, high]: [number, number]): boolean => value >= low - 1e-6 && value <= high + 1e-6
    const overlaps = (a: Segment[], b: Segment[]): boolean => { const [a0, a1] = unitSpan(a), [b0, b1] = unitSpan(b); return a0 <= b1 + edgeEdge && b0 <= a1 + edgeEdge }
    // Crossings if unit `a` takes the higher track: b's upper shafts run down
    // through a's runs, and a's lower shafts run down through b's runs.
    const cost = (a: Segment[], b: Segment[]): number => {
      let total = 0
      for (const x of a) for (const y of b) total += (within(portX(y, 'upper'), span(x)) ? 1 : 0) + (within(portX(x, 'lower'), span(y)) ? 1 : 0)
      return total
    }
    const above = new Map<Segment[], Set<Segment[]>>(unitList.map(unit => [unit, new Set()]))
    for (let i = 0; i < unitList.length; i++) for (let j = i + 1; j < unitList.length; j++) {
      const a = unitList[i]!, b = unitList[j]!
      if (!overlaps(a, b)) continue
      if (cost(b, a) < cost(a, b)) above.get(b)!.add(a)
      else above.get(a)!.add(b)
    }
    // Levels by longest path over the "above" relation; a cycle keeps the
    // earlier unit above.
    const level = new Map<Segment[], number>()
    const visit = (unit: Segment[], path: Set<Segment[]>): number => {
      const known = level.get(unit)
      if (known !== undefined) return known
      path.add(unit)
      let value = 0
      for (const [other, below] of above) if (below.has(unit) && !path.has(other)) value = Math.max(value, visit(other, path) + 1)
      path.delete(unit)
      level.set(unit, value)
      return value
    }
    for (const unit of unitList) visit(unit, new Set())
    // A fan-in joins just above its arrowhead: its track is counted from the
    // bottom of the gap, below every other track, so the shared stretch is
    // the arrival shaft and never a source's exit (a shared run otherwise).
    // So does a lone route between two nodes leaving or entering off its
    // face's centre, with no other route in the gap beside it: the route
    // contracts rebuild it as a Z that turns one hook above its target
    // first (tryZRoute).
    const offCentre = (segment: Segment): boolean => items[segment.upper]!.kind === 'node' && items[segment.lower]!.kind === 'node' && !busOf.has(segment) && (Math.abs(segment.upperOffset) > 1e-6 && !facetLane.has(segment) || Math.abs(segment.lowerOffset) > 1e-6)
    const fanIn = (unit: Segment[]): boolean => fanOf.get(unit[0]!)!.lower !== undefined || (unit.length === 1 && offCentre(unit[0]!) && unitList.every(other => other === unit || !overlaps(unit, other)))
    const upperLevels = Math.max(0, ...unitList.filter(unit => !fanIn(unit)).map(unit => level.get(unit)! + 1))
    const lowerUnits = unitList.filter(fanIn).sort((a, b) => level.get(a)! - level.get(b)! || unitList.indexOf(a) - unitList.indexOf(b))
    const tracks = upperLevels + lowerUnits.length
    for (const unit of unitList) for (const segment of unit) trackOf.set(segment, fanIn(unit) ? -(lowerUnits.length - lowerUnits.indexOf(unit)) : level.get(unit)!)
    // Below a caption lane the arrival keeps the full rank gap: its shaft
    // must hold the arrowhead (a thick edge's included) clear of the
    // caption's halo. Above a lane, routes only leave and turn.
    const nearest = isLane[layer + 1] ? LANE_TO_NODE_GAP : betweenLayers
    const topHook = Math.max(0, ...bent.filter(segment => trackOf.get(segment)! >= 0).map(segment => rules.hook(segment.edge, 'start')))
    const bottomHook = Math.max(0, ...bent.filter(segment => trackOf.get(segment)! < 0).map(segment => rules.hook(segment.edge, 'end')))
    gapDepth[layer] = Math.max(nearest, tracks ? (upperLevels ? topHook : stub) + (lowerUnits.length ? bottomHook : stub) + (tracks - 1) * edgeEdge : 0)
  }
  const layerTop: number[] = []
  let cursor = 0
  for (let layer = 0; layer < layerCount; layer++) { layerTop[layer] = cursor; cursor += layerDepth[layer]! + (gapDepth[layer] ?? 0) }
  const rankExtent = cursor
  const trackY = (segment: Segment): number => {
    const layer = items[segment.upper]!.layer, gapTop = layerTop[layer]! + layerDepth[layer]!
    // Tracks start one stub past the upper layer: a route turns as soon as
    // it has cleared its source, the jog the route contracts prefer.
    // Fan-in tracks (negative) count up from the bottom of the gap.
    // The first turns one terminal hook past the layer's deepest face, where
    // the route contracts' Z puts the jog from a source of that depth; a
    // shallower source keeps that line, clear of its deeper neighbours.
    const track = trackOf.get(segment)!
    if (track >= 0) return snapToLayoutGrid(gapTop + rules.hook(segment.edge, 'start') + track * edgeEdge)
    return snapToLayoutGrid(gapTop + gapDepth[layer]! - rules.hook(segment.edge, 'end') + (track + 1) * edgeEdge)
  }
  const itemTop = (item: Item): number => layerTop[item.layer]! + (layerDepth[item.layer]! - item.depth) / 2

  // ---- Routes in the abstract frame ---------------------------------------------------------
  type Point = { c: number; r: number }
  const routes = new Map<number, Point[]>()
  for (const at of edges) {
    const chain = chains.get(at)!, points: Point[] = []
    const push = (point: Point): void => {
      const last = points[points.length - 1], before = points[points.length - 2]
      if (last && Math.abs(last.c - point.c) < 1e-9 && Math.abs(last.r - point.r) < 1e-9) return
      if (last && before && ((Math.abs(before.c - last.c) < 1e-9 && Math.abs(last.c - point.c) < 1e-9) || (Math.abs(before.r - last.r) < 1e-9 && Math.abs(last.r - point.r) < 1e-9))) points.pop()
      points.push(point)
    }
    for (let i = 0; i + 1 < chain.length; i++) {
      const segment = segments.find(value => value.edge === at && value.upper === chain[i] && value.lower === chain[i + 1])!
      const upper = items[segment.upper]!, lower = items[segment.lower]!
      const startC = portX(segment, 'upper'), endC = portX(segment, 'lower')
      const startR = upper.kind === 'node' ? itemTop(upper) + upper.depth : layerTop[upper.layer]! + layerDepth[upper.layer]!
      const endR = lower.kind === 'node' ? itemTop(lower) : layerTop[lower.layer]!
      if (i === 0) push({ c: startC, r: startR })
      else push({ c: startC, r: startR })
      if (i + 2 === chain.length && sideEntry.has(at)) {
        const middle = itemTop(lower) + lower.depth / 2
        push({ c: startC, r: middle }); push({ c: lower.x + (sideEntry.get(at) === 'low' ? -1 : 1) * lower.breadth / 2, r: middle })
        continue
      }
      if (trackOf.has(segment)) { const r = trackY(segment); push({ c: startC, r }); push({ c: endC, r }) }
      else if (facetDrop.has(segment)) { const r = snapToLayoutGrid(startR - facetDrop.get(segment)! + rules.hook(segment.edge, 'start')); push({ c: startC, r }); push({ c: endC, r }) }
      push({ c: endC, r: endR })
    }
    routes.set(at, points)
  }

  // ---- Map to the graph's direction and emit ----------------------------------------------------
  let minC = Infinity, maxC = -Infinity
  for (const item of items) { minC = Math.min(minC, item.x - item.breadth / 2); maxC = Math.max(maxC, item.x + item.breadth / 2) }
  for (const points of routes.values()) for (const point of points) { minC = Math.min(minC, point.c); maxC = Math.max(maxC, point.c) }
  const crossExtent = maxC - minC
  const lead = horizontal ? padding.left : padding.top, side = horizontal ? padding.top : padding.left
  const mapPoint = (c: number, r: number): { x: number; y: number } => {
    const along = direction === 'UP' || direction === 'LEFT' ? rankExtent - r : r
    const across = c - minC
    return horizontal ? { x: lead + along, y: side + across } : { x: side + across, y: lead + along }
  }
  const mapBox = (c: number, r: number, breadth: number, depth: number): { x: number; y: number; width: number; height: number } => {
    const corner = mapPoint(c - breadth / 2, direction === 'UP' || direction === 'LEFT' ? r + depth : r)
    return horizontal ? { x: corner.x, y: corner.y, width: depth, height: breadth } : { x: corner.x, y: corner.y, width: breadth, height: depth }
  }
  const totalWidth = horizontal ? padding.left + rankExtent + padding.right : padding.left + crossExtent + padding.right
  const totalHeight = horizontal ? padding.top + crossExtent + padding.bottom : padding.top + rankExtent + padding.bottom

  const events: PlacementEmissionEvent[] = []
  const parents: (number | undefined)[] = []
  const nodeLabels: number[][] = [], nodePorts: number[][] = []
  const ports: { id: string; node: number; labels: number[] }[] = []
  const labels: { id?: string; text?: string; frame: number; node?: number; edge?: number; port: boolean }[] = []
  const edgeLabels: number[][] = []
  events.push({ kind: 'graph', at: root, scope: root, x: 0, y: 0, width: totalWidth, height: totalHeight })
  nodeLabels[root] = []; nodePorts[root] = []
  const frames = new Map<number, { x: number; y: number }>()
  for (const handle of children) {
    const item = items[nodeItem.get(handle)!]!
    const box = mapBox(item.x, itemTop(item), item.breadth, item.depth)
    frames.set(handle, box)
    parents[handle] = root
    events.push({ kind: 'node', at: handle, scope: root, ...box })
  }
  // Port positions: each edge end's point on its node's flow face.
  const endPoint = new Map<number, { x: number; y: number }>()
  for (const [at, points] of routes) {
    const first = points[0]!, last = points[points.length - 1]!
    const from = topology.sources[at]![0]!, to = topology.targets[at]![0]!
    if (from >= nodeCount) endPoint.set(from, mapPoint(first.c, first.r))
    if (to >= nodeCount) endPoint.set(to, mapPoint(last.c, last.r))
  }
  topology.ports.forEach((port, index) => {
    const handle = nodeCount + index, frame = frames.get(port.node)
    if (!frame) throw new Error('One-step layout port without a placed node')
    const point = endPoint.get(handle)
    // A port no edge uses keeps the face centre on the flow side.
    const at = point ?? { x: frame.x, y: frame.y }
    const input = topology.nodes[port.node]!.input.ports![port.index]!
    const portLabels: number[] = []
    for (const label of input.labels ?? []) { portLabels.push(labels.length); labels.push({ id: label.id, text: label.text, frame: port.node, node: port.node, port: true }) }
    if (portLabels.length) throw new Error('One-step layout does not place port labels')
    ports[index] = { id: input.id, node: port.node, labels: portLabels }
    ;(nodePorts[port.node] ??= []).push(index)
    events.push({ kind: 'port', at: index, scope: root, x: at.x - frame.x, y: at.y - frame.y, width: 0, height: 0 })
  })
  for (const handle of children) {
    nodePorts[handle] ??= []
    nodeLabels[handle] = []
    for (const label of topology.nodes[handle]!.input.labels ?? []) {
      const at = labels.length
      labels.push({ id: label.id, text: label.text, frame: handle, node: handle, port: false })
      nodeLabels[handle]!.push(at)
      events.push({ kind: 'label', at, scope: root, x: 0, y: 0, width: 0, height: 0 })
    }
  }
  // A caption sits on its route's longest run along the flow (the first of
  // equals), between the outlines, at the first seat of the route contracts'
  // label slot search (searchLabelGeometrySlot) that keeps its pill clear of
  // the nodes (its own ends by its endpoint clearance), the other captions
  // and the other routes. A route whose longest run is not on its caption's
  // lane keeps the caption at its lane, which reserved the room.
  type Box = { c0: number; c1: number; r0: number; r1: number; gap: number }
  const seat = new Map<number, { c: number; r: number }>()
  const runs = new Map<number, { c: number; r0: number; r1: number }>()
  for (const at of topology.edges.keys()) {
    const labelAt = chains.get(at)!.find(value => items[value]!.kind === 'label')
    if (labelAt === undefined || !topology.edges[at]!.input.labels?.length) continue
    const item = items[labelAt]!
    const points = routes.get(at)!.map(point => ({ ...point }))
    const source = items[chains.get(at)![0]!]!, target = items[chains.get(at)![chains.get(at)!.length - 1]!]!
    points[0]!.r -= rules.inset(source.node!, 'out', points[0]!.c - (source.x - source.breadth / 2))
    if (!sideEntry.has(at)) points[points.length - 1]!.r += rules.inset(target.node!, 'in', points[points.length - 1]!.c - (target.x - target.breadth / 2))
    let run: { c: number; r0: number; r1: number } | undefined
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!
      if (Math.abs(a.c - b.c) > 1e-9) continue
      if (!run || Math.abs(b.r - a.r) > run.r1 - run.r0 + 1e-9) run = { c: a.c, r0: Math.min(a.r, b.r), r1: Math.max(a.r, b.r) }
    }
    seat.set(at, { c: item.x, r: itemTop(item) + item.depth / 2 })
    if (run && Math.abs(run.c - item.x) < 1e-6) runs.set(at, run)
  }
  const PAD = 2
  for (const [at, run] of runs) {
    const item = items[chains.get(at)!.find(value => items[value]!.kind === 'label')!]!
    const [sourceAt, targetAt] = [chains.get(at)![0]!, chains.get(at)![chains.get(at)!.length - 1]!]
    const obstacles: Box[] = []
    items.forEach((node, index) => {
      if (node.kind !== 'node') return
      const gap = Math.max(PAD, index === sourceAt ? rules.captionClearance(at, 'start') : 0, index === targetAt ? rules.captionClearance(at, 'end') : 0)
      obstacles.push({ c0: node.x - node.breadth / 2, c1: node.x + node.breadth / 2, r0: itemTop(node), r1: itemTop(node) + node.depth, gap })
    })
    for (const [other, place] of seat) {
      if (other === at) continue
      const box = rules.captionPill(other)
      obstacles.push({ c0: place.c - box.breadth / 2, c1: place.c + box.breadth / 2, r0: place.r - box.depth / 2, r1: place.r + box.depth / 2, gap: PAD })
    }
    for (const [other, points] of routes) {
      if (other === at) continue
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
        obstacles.push({ c0: Math.min(a.c, b.c), c1: Math.max(a.c, b.c), r0: Math.min(a.r, b.r), r1: Math.max(a.r, b.r), gap: PAD })
      }
    }
    const pill = rules.captionPill(at)
    const clear = (r: number): boolean => obstacles.every(o => !(run.c - pill.breadth / 2 < o.c1 + o.gap && run.c + pill.breadth / 2 + o.gap > o.c0 && r - pill.depth / 2 < o.r1 + o.gap && r + pill.depth / 2 + o.gap > o.r0))
    let found = [0.5, 1 / 3, 2 / 3, 0.25, 0.75, 1 / 6, 5 / 6].map(t => run.r0 + (run.r1 - run.r0) * t).find(clear)
    if (found === undefined && run.r1 - run.r0 >= pill.depth - 1e-6) {
      // The seats just beside each obstacle across the pill's band, nearest
      // the middle first.
      const middle = (run.r0 + run.r1) / 2, half = pill.depth / 2, seats = [middle]
      for (const o of obstacles) if (!(o.c1 + o.gap <= run.c - pill.breadth / 2 || o.c0 - o.gap >= run.c + pill.breadth / 2)) seats.push(o.r0 - o.gap - half - 1e-6, o.r1 + o.gap + half + 1e-6)
      found = seats.filter(value => value >= run.r0 + half - 1e-6 && value <= run.r1 - half + 1e-6).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b).slice(0, 16).find(clear)
    }
    if (found !== undefined) seat.set(at, { c: run.c, r: found })
  }
  for (const at of topology.edges.keys()) {
    edgeLabels[at] = []
    const box = caption.get(at), input = topology.edges[at]!.input.labels?.[0]
    if (!box || !input) continue
    const item = items[chains.get(at)!.find(value => items[value]!.kind === 'label')!]!
    const placed = mapBox(item.x, seat.get(at)!.r - item.depth / 2, item.breadth, item.depth)
    const label = labels.length
    labels.push({ id: input.id, text: input.text, frame: root, edge: at, port: false })
    edgeLabels[at]!.push(label)
    events.push({ kind: 'label', at: label, scope: root, ...placed })
  }
  for (const [at, points] of routes) {
    events.push({ kind: 'edge', at, scope: root, container: root, points: points.map(point => mapPoint(point.c, point.r)), junctions: [], incomingShape: topology.sources[at]![0]!, outgoingShape: topology.targets[at]![0]! })
  }
  return { emission: { events, parents, nodeLabels, nodePorts, ports, labels, edgeLabels } }
}
