import { exchangeReturnTails } from './return-exchange.ts'
import { reserveSketchClearance } from './sketch-clearance.ts'
import { liveBoxViews } from './data.ts'
import { rerouteObstacleGeometry, repairInwardApproachGeometry, endpointRepairMoves } from '../../../layout/passes/obstacle-routing.ts'
import { repairMarkerTerminalGeometry, captionKeptOffMovedTurnGeometry, recertifyReroutedGeometry } from '../../../route-finishing.ts'
import { captionGeometryMasksLine, seatCaptionGeometry, labelGeometryPaintClearance, labelHaloPadding } from '../../../layout/label-seat.ts'
import { measureLabelGeometryConflicts } from '../../../layout/label-conflicts.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { invalidEndpointApproaches, steepArrivals, portAt, terminalHookLength } from '../../../layout/route-geometry.ts'
import { runsAlongOwnBorder } from '../../../layout/own-border-runs.ts'
import { routeClearOfNodes, segmentClearOfNodes } from '../../../layout/passes/shared.ts'
import { calculatePathMidpoint } from '../../../layout/geometry.ts'
import { graphEdgeTerminalClearance } from '../../../graph-connectors.ts'
import { extendTerminalRuns } from '../../../layout/terminal-clearance.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { countEdgeCrossings } from '../../../layout-rubric.ts'
import { type RouteStorage } from './model.ts'
import { createRouteBaseLanes } from './contract-lanes.ts'
import type { Point, RouteCertificate } from '../../../types.ts'
import type { RouteLaneInputs } from './lane-inputs.ts'

type Metadata = RouteLaneInputs['edges'][number]['presentation'] & { labelBlock?: RouteLaneInputs['edges'][number]['labelBlock'] }
type Subject = Query & { owner: number }
type Member = number | Subject
interface Query { readonly metadata: Metadata; readonly points: readonly Point[]; readonly label?: Point }
const TRIAL_ROUTE: ReadonlySet<number> = new Set([0])

/** Whole source15 order. It owns no replacement candidate or global rollback:
 * the enclosing actual candidate/private trial owns its storage journal.
 * Full sequential qualification still requires the genuine source14 producer. */
export function repairRoutePostFreeze(state: RouteStorage, chargeWork?: (operations: number) => void): { titleBandRepairs: number; repaired: number; inwardRepairs: number } {
  const input = (state).lanes, producer = (state), nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), groups = input.groupRoots
  const owner = (member: Member): number => typeof member === 'number' ? member : member.owner
  const metadata = (member: Member): Metadata => typeof member === 'number' ? input.edges[member]!.presentation : member.metadata
  // Caption readers also consume the separately retained prepared block.
  const captionMetadata = (member: Member): Metadata => typeof member === 'number' ? input.edges[member]!.data : member.metadata
  const points = (member: Member): readonly Point[] => typeof member === 'number' ? input.pathPoints(input.edges[member]!.path) : member.points
  const label = (member: Member): Point | undefined => {
    if (typeof member !== 'number') return member.label
    const at = input.edges[member]!.label
    return at === undefined ? undefined : input.point(at)
  }
  const pointsReference = (values: readonly Point[]): object => values
  const anchorReference = (value: Point | undefined): object | undefined => value
  const route = (member: Member) => ({ ...captionMetadata(member), points: points(member), labelPosition: label(member) })
  const copy = (member: Member, changes: { points: readonly Point[]; label?: undefined; labelPosition?: Point | undefined }): Member => {
    const row = input.edges[owner(member)]!, value = typeof member === 'number' ? { ...row.presentation, ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}) } : { ...member.metadata }
    const subject: Subject = { owner: owner(member), metadata: { ...value, ...('label' in changes ? { label: changes.label } : {}) }, points: changes.points, label: 'labelPosition' in changes ? changes.labelPosition : label(member) }
    return subject
  }
  const shape = input.nodeShape
  const id = (at: number) => input.nodes[at]!.source.id
  const group = liveBoxViews(input.geometry, input.groups, (row, frame) => ({ ...frame, id: row.id, headerHeight: row.headerHeight, labelBlock: row.labelBlock, concurrencyRegion: row.concurrencyRegion,
    ...('nodeIds' in row ? { nodeIds: row.nodeIds } : {}), ...('sideHeader' in row ? { sideHeader: row.sideHeader } : {}) }))
  const children = (at: number) => input.groups[at]!.children
  const terminals = assignTerminalRoster<Member>(edges, metadata)
  const caption = { nodes, edges, groups, id, shape, edge: captionMetadata, points, label, group, children, ownsInputs: input.ownsInputs, setLabel: (edge: Member, point: Point | undefined) => producer.setLabel(owner(edge), point) }
  const conflicts = (members: Member[], near: number[], involved: ReadonlySet<number>) => measureLabelGeometryConflicts({ ...caption, nodes: near, edges: members, groups: [], ownsInputs: () => ownsLayoutRouteInputs(members, input.style) }, input.style, involved)
  const rect = (edge: Member) => labelRectangle(route(edge), input.style)
  const recertify = (edge: number, saved: RouteCertificate | undefined, source?: number, target?: number) => {
    recertifyReroutedGeometry<number, number>({ points, port: (node, point) => portAt(shape(node), point), constructed: input.hasConstructed,
      setClaim(at, claim) { if (claim === undefined) producer.clearRouteCertificate(at); else producer.setRouteCertificate(at, claim) },
    }, edge, saved, source, target)
  }
  const settle = (edge: number, preferred?: Point) => seatCaptionGeometry(caption, edge, input.style, preferred)
  {
    // Only routes and anchors change in the obstacle pass. Its probes
    // borrow one set of node frames, even across a rejected route. The
    // crossing counter follows the very same trial and restoration writes.
    const fixed = input.ownsInputs() && !chargeWork ? nodes.map(shape) : undefined
    const frames = () => fixed ?? nodes.map(shape)
    const rerouted = rerouteObstacleGeometry<number, number, number>({ nodes, edges, groups, direction: input.direction, style: input.style, chargeWork,
      id, shape: fixed ? at => fixed[at]! : shape, edge: metadata, points, pointsReference, group, children, shares: terminals.shares,
      crossings: involved => fixed ? state.counters.crossings(involved) : countEdgeCrossings(edges.map(at => ({ style: metadata(at).style, points: points(at) })), involved),
      clearNodes: (route, skip) => routeClearOfNodes(route, frames(), skip, chargeWork),
      clearSegment: (a, b, skip, clearance) => segmentClearOfNodes(a, b, frames(), skip, clearance, chargeWork),
      setPoints: producer.setRoute,
      publish(edge, route, source, target) {
        const saved = input.edges[edge]!.presentation.routeCertificate
        producer.setRoute(edge, route)
        recertify(edge, saved, source(), target()); settle(edge)
      },
      publishCurrent(edge, source, target) { const saved = input.edges[edge]!.presentation.routeCertificate; recertify(edge, saved, source(), target()); settle(edge) },
    })
    repairMarkerTerminalGeometry<number, number>({ edges, edge: metadata, points,
      clearance: edge => graphEdgeTerminalClearance(metadata(edge), input.style), extend: (edge, clearance) => extendTerminalRuns(points(edge), clearance),
      base() {
        const base = createRouteBaseLanes(state)
        return { source: edge => base.node(metadata(edge).source), target: edge => base.node(metadata(edge).target),
          invalidApproaches: (_edge, route, source, target) => invalidEndpointApproaches({ points: route }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)),
          addsCrossings: base.addsCrossings, markersClear: (edge, route) => !base.markerBlocker(edge, route),
          blocked: (edge, a, b, axis) => base.blocked(edge, a[axis.cross], Math.min(a[axis.main], b[axis.main]), Math.max(a[axis.main], b[axis.main]), axis, false),
        }
      },
      caption: (edge, route) => captionKeptOffMovedTurnGeometry({ edges, points, label, rectangle: rect, padding: edge => labelHaloPadding(metadata(edge), input.style),
        paintClear: (pill, padding, edge) => labelGeometryPaintClearance(caption, input.style).clearPaintRectangle(pill, padding, edge),
      }, edge, route),
      publish(edge, route, position, source, target) {
        producer.setRoute(edge, route)
        if (position) producer.setLabel(edge, position)
        recertify(edge, input.edges[edge]!.presentation.routeCertificate, source, target)
      },
    })
    const inwardRepairs = repairInwardApproachGeometry<number, Member, number>({ nodes, edges, groups, style: input.style, chargeWork, mergeEdges: input.mergeEdges,
      id, shape, edge: metadata, points, label, pointsReference, anchorReference, group, children, key: edge => typeof edge === 'number' ? input.edges[edge]! : edge,
      skip: edge => input.isBundled(owner(edge)), shares: terminals.shares,
      invalid: (edge, route, source, target) => invalidEndpointApproaches({ points: route ?? points(edge) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)),
      steep: (edge, route, source, target) => steepArrivals({ ...metadata(edge), points: [...route] }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)),
      clearNodes: (route, near, except) => routeClearOfNodes(route, near.map(shape), except),
      ownBorder: (route, source, target) => runsAlongOwnBorder(route, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)),
      hook: (edge, end) => terminalHookLength(input.style, metadata(edge), end),
      captionTrial(edge, route, preferred) { const trial = copy(edge, { points: route, labelPosition: preferred ?? calculatePathMidpoint(route) }); return rest => conflicts([trial, ...rest], nodes, TRIAL_ROUTE).labelLabel },
      approachTrial(edge, route) { const trial = copy(edge, { points: route }); return (source, target) => invalidEndpointApproaches({ points: points(trial) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)) },
      pill(edge) { return labelRectangle({ ...captionMetadata(edge), labelPosition: label(edge) ?? calculatePathMidpoint(points(edge)) }, input.style) },
      pairCrossings: (edge, route, other) => countEdgeCrossings([{ ...metadata(edge), points: [...route] }, { ...metadata(other), points: points(other) }]),
      captionFindingsTrial(edge, route) { const moved = copy(edge, { points: route, label: undefined, labelPosition: undefined }); return rest => conflicts([moved, ...rest], [], TRIAL_ROUTE).total },
      farFaults: (edge, first, last, far) => invalidEndpointApproaches({ points: [first, last] }, undefined, shape(far)) + steepArrivals({ ...metadata(edge), points: [first, last] }, undefined, shape(far)),
      moved(kind) { endpointRepairMoves[kind]++ },
      publish(edge, route, source, target, preferred) { const at = owner(edge), saved = input.edges[at]!.presentation.routeCertificate; producer.setRoute(at, route); recertify(at, saved, source, target); settle(at, preferred) },
    })
    if (state.setup.sketch) reserveSketchClearance(state, state.setup.sketch,
      () => measureLabelGeometryConflicts(caption, input.style),
      (at, source, target) => recertify(at, metadata(at).routeCertificate, source, target), chargeWork)
    exchangeReturnTails(state, recertify, (first, second, turns) => {
      const involved = new Set([first, second])
      const clearance = labelGeometryPaintClearance(caption, input.style)
      if (!clearance.clearPaintRectangle(turns, 0, first)) return false
      for (const at of involved) {
        const pill = rect(at), seat = label(at)!, path = points(at)
        const along = path[2]!.x === path[3]!.x ? 'y' : 'x'
        if (!pill) return false
        const halo = labelHaloPadding(metadata(at), input.style)
        const half = (along === 'x' ? pill.width : pill.height) / 2 + halo
        if (seat[along] - half < Math.min(path[2]![along], path[3]![along])
          || seat[along] + half > Math.max(path[2]![along], path[3]![along])
          || !clearance.clearPaintRectangle(pill, halo, at) || captionGeometryMasksLine(caption, at, seat, input.style)) return false
      }
      return measureLabelGeometryConflicts(caption, input.style, involved).total === 0
    }, chargeWork)
    return { ...rerouted, inwardRepairs }
  }
}
