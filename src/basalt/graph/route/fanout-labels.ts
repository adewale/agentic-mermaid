import type { Point } from '../../../types.ts'
import { graphNodeMetadata, graphGroupMetadata } from '../../../layout/positioned-values.ts'
import { paintMetadataInputsStable, measureLabelGeometryPaint, type LabelPaintRoute } from '../../../layout/graph-paint-support.ts'
import { ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { assignBundledGeometryLabels } from '../../../layout/passes/bundled-labels.ts'
import { seatGroupedFanoutGeometry } from '../../../layout/passes/fanout.ts'
import { seatCaptionGeometry } from '../../../layout/label-seat.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { createRouteAccess } from './access.ts'
import { readRouteLaneInputs, type RouteStorage } from './model.ts'

/** Strict source object identity, read only through constructor-owned opaque
 * references. Numeric equality and replaceable public provenance methods do
 * not establish a duplicate point-record visit in the paid metadata walk. */
export function routeAnchorAliasesVertex(storage: unknown): (at: number) => boolean {
  const input = readRouteLaneInputs(storage)
  return at => {
    const refs = input.sourceReferences(at)
    if (refs.label === undefined) return false
    for (let vertex = 0; vertex < refs.vertices.length; vertex++) if (refs.vertices[vertex] === refs.label) return true
    return false
  }
}

/** Metadata-only source validation. Coordinate values are slab numbers; charge
 * their own-field/primitive visits without constructing positioned records.
 * Route arrays/vertices stay disjoint through the current producers. An own
 * anchor may borrow one live vertex; its journalled provenance saves exactly
 * the duplicate x/y descriptor and value visits. */
export function fanoutMetadataStable(state: RouteStorage, routes: readonly (readonly Point[])[], anchors: readonly (Point | undefined)[], pay: (units: number) => boolean): boolean {
  const aliasesVertex = routeAnchorAliasesVertex(state)
  const nodes = state.nodes.map(node => {
    const metadata = graphNodeMetadata(state.placement.nodes[node.placed]!.id, node.source, node.inlineStyle, node.classNames)
    return { ...metadata.beforeGeometry, ...metadata.afterGeometry,
      ...(!node.source.labelBlock ? { labelBlock: node.labelBlock } : {}),
      ...(node.iconFallbackBlock ? { iconFallbackBlock: node.iconFallbackBlock } : {}),
    }
  })
  const group = (at: number): object => {
    const value = state.groups[at]!, metadata = graphGroupMetadata(state.placement.nodes[value.placed]!.id, value.source, value.labelBlock, value.inlineStyle)
    return { ...metadata.beforeGeometry, children: value.children.map(group), ...metadata.afterGeometry, headerHeight: value.headerHeight }
  }
  const groups = state.groupRoots.map(group)
  const edges = state.edges.map(edge => ({ ...edge.presentation, ...(edge.labelBlock ? { labelBlock: edge.labelBlock } : {}) }))
  // Four numeric body/frame fields: a descriptor and primitive visit each.
  // points: descriptor + array visit, length descriptor/value, then each
  // point index, object, two descriptors and two scalar values. labelPosition
  // always exists on source edges, with a point or the primitive undefined.
  const scalarWork = 8 * (state.nodes.length + state.groups.length)
    + routes.reduce((sum, points, at) => {
      const anchorWork = anchors[at] && !aliasesVertex(at) ? 6 : 2
      return sum + 4 + 6 * points.length + anchorWork
    }, 0)
  return pay(scalarWork) && paintMetadataInputsStable([nodes, edges, groups, state.setup.style], pay)
}

/** Stage9's private staged-peer factory is a nested proposal in direct
 * storage. Its routes/anchors are restored before publishing selected seats. */
export function stageRouteFanoutLabels(state: RouteStorage, proposed: Array<{ edge: number; points: Point[] }>, routeOnly: boolean): readonly (Point | undefined)[] | undefined {
  const access = createRouteAccess(state), trial = access.begin(), peers = [...access.edges]
  try {
    const routes = new Map(proposed.map(({ edge, points }) => [edge, points]))
    for (const { edge, points } of proposed) access.setPoints(edge, points)
    const staged = { ...access, ownsInputs: () => ownsLayoutRouteInputs(peers, state.setup.style) }
    if (routeOnly && proposed.some(({ edge }) => access.edge(edge).label)) {
      let remaining = 4_000_000
      const pay = (units: number) => (remaining -= units) >= 0
      const values = access.edges.map(edge => routes.get(edge) ?? access.points(edge))
      const paint = routeFanoutLabelPaint(state, access, values, peers, pay)
      if (!paint || !seatGroupedFanoutGeometry(proposed, staged, state.graph.direction, state.setup.style,
        (edge, point, ignored) => paint.clear(edge, point, new Map(), undefined, ignored))) return undefined
    } else assignBundledGeometryLabels(proposed, {
      nodes: access.nodes.map(access.shape), edge: access.edge, setLabel: access.setLabel,
      seat: (edge, preferred) => seatCaptionGeometry(staged, edge, state.setup.style, preferred),
    }, state.graph.direction, state.setup.style)
    return proposed.map(({ edge }) => access.label(edge))
  } finally { trial.rollback() }
}


/** Actual grouped-fork paint admission over the staged numeric ranges. */
export function routeFanoutLabelPaint(state: RouteStorage, access: ReturnType<typeof createRouteAccess>, values: readonly Point[][], peers: readonly number[], pay: (units: number) => boolean) {
  const read = (edge: number): LabelPaintRoute => ({ ...access.edge(edge), points: values[edge]!, labelPosition: access.label(edge) })
  return measureLabelGeometryPaint({ ...access, edge: read,
    group: at => ({ ...access.group(at), inlineStyle: state.groups[at]!.inlineStyle }),
    stable: pay => fanoutMetadataStable(state, values, access.edges.map(access.label), pay),
    owned: () => ownsLayoutRouteInputs(peers, state.setup.style),
    revision: edge => recordRevision(read(edge), 'labelPosition'),
    sameRevision: (revision, edge) => sameRevision(revision, read(edge), 'labelPosition'),
  }, state.setup.style, pay)
}
