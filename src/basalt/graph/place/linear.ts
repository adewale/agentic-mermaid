import { assertLayoutGraphWorkBy } from '../../../shared/family-work-limits.ts'
import { fitSizeToLayoutGrid } from '../../../shared/layout-grid.ts'
import { placementSink, type PlacementOwners, type DirectPlacement } from './direct.ts'
import type { DensePlacementTopology } from './topology.ts'

const noBends = () => []
const noJunctions = () => undefined
const empty = { x: 0, y: 0, width: 0, height: 0 }

/** For the ordinary graph producer's one-node-per-rank path the network
 * simplex, crossing sweeps and compactor have no choices. Each caption
 * occupies its own rank. A single prefix sum and axis reflection yield
 * the same port positions as the balanced straight alignment. This runs
 * only on producer-owned topology, never on the generic ELK input API. */
export function placeLinearRanks(t: DensePlacementTopology, owners: PlacementOwners): DirectPlacement | undefined {
  const { nodes, edges, root } = t
  const order = nodes[root]!.children, count = edges.length
  if (!count || !order || count + 1 !== order.length || nodes.length !== count + 2 || t.ports.length !== count * 2) return
  const options = nodes[root]!.input.layoutOptions!
  const direction = options['elk.direction']
  const vertical = direction === 'DOWN' || direction === 'UP', reverse = direction === 'LEFT' || direction === 'UP'
  const positive = vertical ? 'SOUTH' : 'EAST', negative = vertical ? 'NORTH' : 'WEST'
  const gap = Number(options['elk.layered.spacing.nodeNodeBetweenLayers'])
  // Leave floating, compact or custom spacing and advanced rank hints
  // with the kernel. Do not infer these constraints from the source text.
  if (!Number.isSafeInteger(gap) || gap < 32 || gap > 4096 || options['elk.padding'] !== '[top=40,left=40,bottom=40,right=40]'
    || Number(options['elk.layered.spacing.edgeNodeBetweenLayers']) * 2 > gap
    || options['elk.hierarchyHandling'] !== 'INCLUDE_CHILDREN' || options['elk.layered.crossingMinimization.forceNodeModelOrder'] !== 'true') return
  const sizes: { width: number; height: number; start: number }[] = []
  const ports: { id: string; node: number; labels: number[]; forward: boolean }[] = []
  const parents: number[] = [], nodePorts: number[][] = [], nodeLabels: number[][] = [], edgeLabels: number[][] = []
  const labels: { text?: string; frame: number; port: boolean; node?: number; edge?: number }[] = []
  const captions: { width: number; height: number; start: number; index: number }[] = []
  nodePorts[root] = []
  nodeLabels[root] = []
  let depth = 0, breadth = 0
  for (const at of order) {
    const row = nodes[at]!, n = row.input
    if (row.owner.kind !== 'node' || row.children || n.individualSpacings || n.layoutOptions?.['elk.portConstraints'] !== 'FIXED_SIDE'
      || Object.keys(n.layoutOptions).length !== 1 || n.labels?.length !== 1 || !n.ports || n.ports.length > 2) return
    const label = n.labels[0]!
    if (label.layoutOptions || label.x || label.y || label.width || label.height || label.id !== undefined) return
    nodeLabels[at] = [labels.length]
    labels.push({ text: label.text, frame: at, node: at, port: false })
    parents[at] = root
    const handles: number[] = []
    for (const port of n.ports) {
      const side = port.layoutOptions?.['elk.port.side']
      if ((side !== positive && side !== negative) || port.width || port.height || port.labels?.length) return
      handles.push(ports.length)
      ports.push({ id: port.id, node: at, labels: [], forward: side === (reverse ? negative : positive) })
    }
    nodePorts[at] = handles
    const width = fitSizeToLayoutGrid(n.width!), height = fitSizeToLayoutGrid(n.height!)
    if (!(width >= 1 && height >= 1 && width <= 65536 && height <= 65536)) return
    sizes.push({ width, height, start: 0 })
    breadth = Math.max(breadth, vertical ? width : height)
  }
  for (let i = 0; i <= count; ++i) {
    const size = sizes[i]!
    size.start = depth
    depth += vertical ? size.height : size.width
    if (i === count) break
    const edge = edges[i]!.input
    const start = ports[t.sources[i]![0]! - nodes.length], end = ports[t.targets[i]![0]! - nodes.length]
    if (start?.node !== order[i] || !start?.forward || end?.node !== order[i + 1] || end?.forward
      || edge.layoutOptions || edge.hierarchySegment || (edge.labels?.length ?? 0) > 1) return
    depth += gap
    const label = edge.labels?.[0]
    if (!label) { edgeLabels[i] = []; continue }
    if (label.layoutOptions?.['elk.edgeLabels.inline'] !== 'true' || label.layoutOptions['elk.edgeLabels.placement'] !== 'CENTER' || label.id !== undefined) return
    const width = fitSizeToLayoutGrid(label.width!), height = fitSizeToLayoutGrid(label.height!)
    // Inline captions use the kernel's ceil(breadth)/2 port offset. If
    // a caption would set the outer cross-axis extent, leave its shift to ELK.
    if (!(width >= 1 && height >= 1 && width <= 65536 && height <= 65536) || Math.ceil(vertical ? width : height + 1) > breadth) return
    edgeLabels[i] = [labels.length]
    captions.push({ width, height, start: depth, index: labels.length })
    labels.push({ text: label.text, frame: root, edge: i, port: false })
    depth += gap + (vertical ? height : width)
  }
  assertLayoutGraphWorkBy(root, { children: at => nodes[at]!.children, edgeCount: at => nodes[at]!.edges?.length ?? 0 })
  const sink = placementSink(t, owners, { parents, nodePorts, nodeLabels, edgeLabels, labels, ports: ports.map(({ id, node, labels }) => ({ id, node, labels })) })
  const middle = 40 + breadth / 2
  const main = (d: number) => 40 + (reverse ? depth - d : d)
  const point = (d: number) => vertical ? { x: middle, y: main(d) } : { x: main(d), y: middle }
  sink.shape('graph', root, root, { x: 0, y: 0, width: 80 + (vertical ? breadth : depth), height: 80 + (vertical ? depth : breadth) })
  for (const [i, at] of order.entries()) {
    const { width, height, start } = sizes[i]!
    const x = vertical ? middle - width / 2 : main(start) - (reverse ? width : 0)
    const y = vertical ? main(start) - (reverse ? height : 0) : middle - height / 2
    sink.shape('node', at, root, { x, y, width, height })
    for (const p of nodePorts[at]!) {
      const far = ports[p]!.forward !== reverse
      sink.shape('port', p, root, { x: vertical ? width / 2 : far ? width : 0, y: vertical ? far ? height : 0 : height / 2, width: 0, height: 0 })
    }
  }
  for (let i = 0; i < count; ++i) {
    const { start, width, height } = sizes[i]!
    sink.edge(i, root, root, { startPoint: point(start + (vertical ? height : width)), endPoint: point(sizes[i + 1]!.start),
      incomingShape: t.sources[i]![0]!, outgoingShape: t.targets[i]![0]!, bendPoints: noBends, junctionPoints: noJunctions })
  }
  for (let i = 0; i < order.length; i++) sink.shape('label', i, root, empty)
  for (const { width, height, start, index } of captions) {
    const x = vertical ? middle - Math.ceil(width) / 2 : main(start) - (reverse ? width : 0)
    const y = vertical ? main(start) - (reverse ? height : 0) : middle - (Math.ceil(height) + 1) / 2
    sink.shape('label', index, root, { x, y, width, height })
  }
  return sink.finish()
}
