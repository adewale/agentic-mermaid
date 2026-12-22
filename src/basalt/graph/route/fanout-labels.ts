import type { Point } from '../../../types.ts'
import { measureLabelGeometryPaint, type LabelPaintRoute } from '../../../layout/graph-paint-support.ts'
import { ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { assignBundledGeometryLabels } from '../../../layout/passes/bundled-labels.ts'
import { seatGroupedFanoutGeometry } from '../../../layout/passes/fanout.ts'
import { seatCaptionGeometry } from '../../../layout/label-seat.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { createRouteAccess } from './access.ts'
import { type RouteStorage } from './model.ts'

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
export function routeFanoutLabelPaint(state: RouteStorage, access: ReturnType<typeof createRouteAccess>, values: readonly (readonly Point[])[], peers: readonly number[], pay: (units: number) => boolean) {
  const read = (edge: number): LabelPaintRoute => ({ ...access.edge(edge), points: values[edge]!, labelPosition: access.label(edge) })
  return measureLabelGeometryPaint({ ...access, edge: read,
    group: at => ({ ...access.group(at), inlineStyle: state.groups[at]!.inlineStyle }),
    owned: () => ownsLayoutRouteInputs(peers, state.setup.style),
    revision: edge => recordRevision(read(edge), 'labelPosition'),
    sameRevision: (revision, edge) => sameRevision(revision, read(edge), 'labelPosition'),
  }, state.setup.style, pay)
}
