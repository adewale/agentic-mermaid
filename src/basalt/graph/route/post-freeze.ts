import { rerouteObstacleGeometry, repairInwardApproachGeometry, endpointRepairMoves } from '../../../layout/passes/obstacle-routing.ts'
import { repairMarkerTerminalGeometry, captionKeptOffMovedTurnGeometry, recertifyReroutedGeometry } from '../../../route-finishing.ts'
import { seatCaptionGeometry, labelGeometryPaintClearance, labelHaloPadding } from '../../../layout/label-seat.ts'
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
import { readRouteLaneInputs, readRouteProducerAccess, type RouteStorage } from './model.ts'
import { createRouteBaseLanes } from './contract-lanes.ts'
import type { Point, RouteCertificate } from '../../../types.ts'
import type { RouteLaneInputs } from './lane-inputs.ts'

type Metadata = RouteLaneInputs['edges'][number]['presentation'] & { labelBlock?: RouteLaneInputs['edges'][number]['labelBlock'] }
type Subject = Readonly<{ owner: number }>
type Member = number | Subject
interface Query { readonly metadata: Metadata; readonly points: Point[]; readonly label?: Point }
const TRIAL_ROUTE: ReadonlySet<number> = new Set([0])

/** Getter-free admission only for fields the existing recertification branch
 * will read. The saved object and its blocker/assignment references remain
 * the actual producer claim, never an independently verified layout fact. */
function recertificationFields(saved: RouteCertificate | undefined, source: number | undefined, target: number | undefined, points: readonly Point[]): void {
  if (!saved) return
  const keys = ['edgeIndex', 'routeClass', 'directLaneClear', 'directLaneBlockedBy',
    ...(source === undefined || !points.length ? ['sourcePort'] : []), ...(target === undefined || !points.length ? ['targetPort'] : []),
    'sourcePortAssignment', 'targetPortAssignment', 'loopSide', ...(points.length === 2 ? [] : ['invariant'])]
  for (const key of keys) {
    let at: object | null = saved
    const visited = new Set<object>()
    while (at) {
      if (visited.has(at)) throw new TypeError('Cyclic route claim prototype')
      visited.add(at)
      const descriptor = Object.getOwnPropertyDescriptor(at, key)
      if (descriptor) { if (!('value' in descriptor)) throw new TypeError('Post-freeze route claims require data fields'); break }
      at = Object.getPrototypeOf(at)
    }
  }
}

/** Whole source15 order. It owns no replacement candidate or global rollback:
 * the enclosing actual candidate/private trial owns its storage journal.
 * Full sequential qualification still requires the genuine source14 producer. */
export function repairRoutePostFreeze(state: RouteStorage, chargeWork?: (operations: number) => void): { titleBandRepairs: number; repaired: number; inwardRepairs: number } {
  const input = readRouteLaneInputs(state), producer = readRouteProducerAccess(state), nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), groups = input.groupRoots
  const queries = new WeakMap<Subject, Query>(), pointReferences = new WeakMap<readonly Point[], object>(), anchorReferences = new WeakMap<Point, object>()
  const query = (member: Subject): Query => queries.get(member) ?? (() => { throw new TypeError('Unknown post-freeze query') })()
  const live = (member: Member): number => { if (typeof member !== 'number') throw new TypeError('Post-freeze queries cannot publish'); return member }
  const owner = (member: Member): number => typeof member === 'number' ? member : member.owner
  const metadata = (member: Member): Metadata => {
    if (typeof member !== 'number') return query(member).metadata
    const row = input.edges[member]!, edge = row.presentation
    return { id: edge.id, source: edge.source, target: edge.target, edgeIndex: edge.edgeIndex, style: edge.style,
      label: edge.label, labelContent: edge.labelContent, labelBlock: row.labelBlock, curve: edge.curve,
      animate: edge.animate, animation: edge.animation, inlineStyle: edge.inlineStyle, classNames: edge.classNames,
      hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker }
  }
  const points = (member: Member): Point[] => {
    if (typeof member !== 'number') return query(member).points
    const values = input.pathPoints(input.edges[member]!.path)
    pointReferences.set(values, input.sourceReferences(member).points)
    return values
  }
  const label = (member: Member): Point | undefined => {
    if (typeof member !== 'number') return query(member).label
    const at = input.edges[member]!.label
    if (at === undefined) return undefined
    const value = input.point(at), reference = input.sourceReferences(member).label
    if (reference) anchorReferences.set(value, reference)
    return value
  }
  const pointsReference = (values: readonly Point[]): object => pointReferences.get(values) ?? values
  const anchorReference = (value: Point | undefined): object | undefined => value && (anchorReferences.get(value) ?? value)
  const route = (member: Member) => ({ ...metadata(member), points: points(member), labelPosition: label(member) })
  const copy = (member: Member, changes: { points: Point[]; label?: undefined; labelPosition?: Point | undefined }): Member => {
    const row = input.edges[owner(member)]!, value = typeof member === 'number' ? { ...row.presentation, ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}) } : { ...query(member).metadata }
    const subject = Object.freeze({ owner: owner(member) })
    queries.set(subject, { metadata: Object.freeze({ ...value, ...('label' in changes ? { label: changes.label } : {}) }), points: changes.points, label: 'labelPosition' in changes ? changes.labelPosition : label(member) })
    return subject
  }
  const box = (at: number) => ({ x: input.geometry.boxes.x[at]!, y: input.geometry.boxes.y[at]!, width: input.geometry.boxes.width[at]!, height: input.geometry.boxes.height[at]! })
  const shape = (at: number) => { const row = input.nodes[at]!; return { ...box(row.box), ...row.source, inlineStyle: row.inlineStyle } }
  const id = (at: number) => input.nodes[at]!.source.id
  const group = (at: number) => {
    const row = input.groups[at]!
    // Preserve actual extraction-phase presence and inherited values; these
    // are private metadata-projection facts, never raw authored membership.
    const descriptors = Object.getOwnPropertyDescriptors(row)
    const value = { ...box(row.box), id: row.id, headerHeight: row.headerHeight, labelBlock: row.labelBlock, concurrencyRegion: row.concurrencyRegion }
    const result: typeof value & Pick<typeof row, 'nodeIds' | 'sideHeader'> = Object.create(Object.getPrototypeOf(row), { ...Object.getOwnPropertyDescriptors(value),
      ...(descriptors.nodeIds ? { nodeIds: descriptors.nodeIds } : {}), ...(descriptors.sideHeader ? { sideHeader: descriptors.sideHeader } : {}) })
    return result
  }
  const children = (at: number) => input.groups[at]!.children
  const terminals = assignTerminalRoster<Member>(edges, metadata)
  const caption = { nodes, edges, groups, id, shape, edge: metadata, points, label, group, children, ownsInputs: input.ownsInputs, setLabel: (edge: Member, point: Point | undefined) => producer.setLabel(live(edge), point) }
  const conflicts = (members: Member[], near: number[], involved: ReadonlySet<number>) => measureLabelGeometryConflicts({ ...caption, nodes: near, edges: members, groups: [], ownsInputs: () => ownsLayoutRouteInputs(members, input.style) }, input.style, involved)
  const rect = (edge: Member) => labelRectangle(route(edge), input.style)
  const recertify = (edge: number, saved: RouteCertificate | undefined, source?: number, target?: number) => {
    recertificationFields(saved, source, target, points(edge))
    recertifyReroutedGeometry<number, number>({ points, port: (node, point) => portAt(shape(node), point), constructed: input.hasConstructed,
      setClaim(at, claim) { if (claim === undefined) producer.clearRouteCertificate(at); else producer.setRouteCertificate(at, claim) },
    }, edge, saved, source, target)
  }
  const settle = (edge: number) => seatCaptionGeometry(caption, edge, input.style)
  try {
    const rerouted = rerouteObstacleGeometry<number, number, number>({ nodes, edges, groups, direction: input.direction, style: input.style, chargeWork,
      id, shape, edge: metadata, points, pointsReference, group, children, shares: terminals.shares,
      crossings: involved => countEdgeCrossings(edges.map(at => ({ style: metadata(at).style, points: points(at) })), involved),
      clearNodes: (route, skip) => routeClearOfNodes(route, nodes.map(shape), skip, chargeWork),
      clearSegment: (a, b, skip, clearance) => segmentClearOfNodes(a, b, nodes.map(shape), skip, clearance, chargeWork),
      setPoints: producer.setRoute,
      publish(edge, route, source, target) {
        const saved = input.edges[edge]!.routeCertificate
        producer.setRoute(edge, route)
        recertify(edge, saved, source(), target()); settle(edge)
      },
      publishCurrent(edge, source, target) { const saved = input.edges[edge]!.routeCertificate; recertify(edge, saved, source(), target()); settle(edge) },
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
        recertify(edge, input.edges[edge]!.routeCertificate, source, target)
      },
    })
    const inwardRepairs = repairInwardApproachGeometry<number, Member, number>({ nodes, edges, groups, style: input.style, chargeWork, mergeEdges: input.mergeEdges,
      id, shape, edge: metadata, points, label, pointsReference, anchorReference, group, children, key: edge => typeof edge === 'number' ? input.edges[edge]! : edge,
      skip: edge => input.isBundled(live(edge)), shares: terminals.shares,
      invalid: (edge, route, source, target) => invalidEndpointApproaches({ points: route ?? points(edge) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)),
      steep: (edge, route, source, target) => steepArrivals({ ...metadata(edge), points: [...route] }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)),
      clearNodes: (route, near, except) => routeClearOfNodes(route, near.map(shape), except),
      ownBorder: (route, source, target) => runsAlongOwnBorder(route, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)),
      hook: (edge, end) => terminalHookLength(input.style, metadata(edge), end),
      captionTrial(edge, route) { const trial = copy(edge, { points: route, labelPosition: calculatePathMidpoint(route) }); return rest => conflicts([trial, ...rest], nodes, TRIAL_ROUTE).labelLabel },
      approachTrial(edge, route) { const trial = copy(edge, { points: route }); return (source, target) => invalidEndpointApproaches({ points: points(trial) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)) },
      pill(edge) { return labelRectangle({ ...metadata(edge), labelPosition: label(edge) ?? calculatePathMidpoint(points(edge)) }, input.style) },
      pairCrossings: (edge, route, other) => countEdgeCrossings([{ ...metadata(edge), points: [...route] }, { ...metadata(other), points: points(other) }]),
      captionFindingsTrial(edge, route) { const moved = copy(edge, { points: route, label: undefined, labelPosition: undefined }); return rest => conflicts([moved, ...rest], [], TRIAL_ROUTE).total },
      farFaults: (edge, first, last, far) => invalidEndpointApproaches({ points: [first, last] }, undefined, shape(far)) + steepArrivals({ ...metadata(edge), points: [first, last] }, undefined, shape(far)),
      moved(kind) { endpointRepairMoves[kind]++ },
      publish(edge, route, source, target) { const at = live(edge), saved = input.edges[at]!.routeCertificate; producer.setRoute(at, route); recertify(at, saved, source, target); settle(at) },
    })
    return { ...rerouted, inwardRepairs }
  } finally { input.verify() }
}
