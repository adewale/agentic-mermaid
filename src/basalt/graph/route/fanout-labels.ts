import type { Point } from '../../../types.ts'
import { graphNodeMetadata, graphGroupMetadata } from '../../../layout/positioned-values.ts'
import { paintMetadataInputsStable, measureLabelGeometryPaint, type LabelPaintRoute } from '../../../layout/graph-paint-support.ts'
import { ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { assignBundledGeometryLabels } from '../../../layout/passes/bundled-labels.ts'
import { seatGroupedFanoutGeometry } from '../../../layout/passes/fanout.ts'
import { seatCaptionGeometry } from '../../../layout/label-seat.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Metadata-only source validation. Coordinate values are slab numbers; charge
 * their own-field/primitive visits without constructing positioned records.
 * Route arrays and anchors are private, distinct values at this producer. */
export function fanoutMetadataStable(state: RouteStorage, routes: readonly (readonly Point[])[], anchors: readonly (Point | undefined)[], pay: (units: number) => boolean): boolean {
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
    + routes.reduce((sum, points, at) => sum + 4 + 6 * points.length + (anchors[at] ? 6 : 2), 0)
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
      const read = (edge: number): LabelPaintRoute => ({ ...access.edge(edge), points: values[edge]!, labelPosition: access.label(edge) })
      const paint = measureLabelGeometryPaint({ ...staged, edge: read,
        group: at => ({ ...access.group(at), inlineStyle: state.groups[at]!.inlineStyle }),
        stable: pay => fanoutMetadataStable(state, values, access.edges.map(access.label), pay),
        owned: staged.ownsInputs,
        revision: edge => recordRevision(read(edge), 'labelPosition'),
        sameRevision: (revision, edge) => sameRevision(revision, read(edge), 'labelPosition'),
      }, state.setup.style, pay)
      if (!paint || !seatGroupedFanoutGeometry(proposed, staged, state.graph.direction, state.setup.style,
        (edge, point, ignored) => paint.clear(edge, point, new Map(), undefined, ignored))) return undefined
    } else assignBundledGeometryLabels(proposed, {
      nodes: access.nodes.map(access.shape), edge: access.edge, setLabel: access.setLabel,
      seat: (edge, preferred) => seatCaptionGeometry(staged, edge, state.setup.style, preferred),
    }, state.graph.direction, state.setup.style)
    return proposed.map(({ edge }) => access.label(edge))
  } finally { trial.rollback() }
}
