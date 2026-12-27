import { liveBoxViews } from './data.ts'
import type { Point, RouteBlocker, RouteCertificate, RouteClass } from '../../../types.ts'
import type { ShapeRoutingInput } from '../../../shape-outline.ts'
import { axisFor, CLEARANCE, routeGeometrySideUse, allocateGeometryRoutePorts, type Axis } from '../../../layout/route-geometry.ts'
import { countGeometryRouteCrossings, directLaneGeometryBlockers, hasDirectLaneGeometryBlocker, diamondSpreadGeometryAssignment, diamondSpreadGeometryTargetPortConstraint, satisfiesGeometryDiamondSpreadTargetPortConstraint, searchLabelGeometrySlot, sharedTrunkGeometryConflict, tryStraightenGeometry, routeThroughNodeGeometry, type LaneProofRead } from '../../../layout/route-lanes.ts'
import { assignTerminalRoster, MIN_ARRIVAL_SLOT_PITCH } from '../../../layout/terminal-assignment.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers, type GeometryMarkerRetention, type GeometryMarkerSources } from '../../../layout/route-marker-clearance.ts'
import { countOpposingRouteOverlaps } from '../../../shared/edge-overlaps.ts'
import { ROUTE_CONTACT_RADIUS } from '../../../shared/edge-crossings.ts'
import { rectangleFromEdges } from '../../../shared/rectangle.ts'
import { positionedEdgeWarningIds } from '../../../shared/edge-selectors.ts'
import { customTextMeasurementActive } from '../../../text-measurement-profile.ts'
import { LABEL_PILL_PADDING, labelRectangle } from '../../../shared/edge-label-geometry.ts'

import type { RouteStorage } from './model.ts'
import type { RouteLaneInputs, RouteProducerAccess } from './lane-inputs.ts'

type Subject = Scratch & { owner: number }
type Member = number | Subject
type QueryMetadata = RouteLaneInputs['edges'][number]['presentation'] & { readonly labelBlock?: RouteLaneInputs['edges'][number]['labelBlock'] }
type Scratch = { points: readonly Point[]; label: Point | undefined; metadata: QueryMetadata }
const PAD = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS, MIN_ARRIVAL_SLOT_PITCH) + 1


/** One producer owns the classes, text measurements, terminal assignment
 * and group hierarchy. After a move, requery the original strip (including
 * all label pills). The exact answer remains valid only if the ordered set
 * of candidates and their geometry are unchanged. Requerying detects both
 * vacated space and arrivals that were never in the original set. Slab
 * paths and anchors are immutable values, replaced whole on an edit.
 * Scratch probes with independent routes are outside this dependency set. */
function laneDependencies(input: RouteLaneInputs, read: LaneProofRead<number, Member, number>): NonNullable<typeof read.reuseBlockers> {
  type Entry = {
    main: Axis['main']; cross: number; lo: number; hi: number; flags: number
    epoch: number; frames: number; route: readonly Point[] | undefined
    peers: readonly Member[]; paths: Array<readonly Point[]>; anchors: Array<Point | undefined>
    result: boolean | RouteBlocker[]
  }
  const table: Entry[][] = []
  const { geometry } = input
  return (member, cross, lo, hi, axis, first, carry, scan) => {
    const probe = typeof member !== 'number'
    if (probe && (member.points.length || member.metadata.label !== undefined)) return scan()
    const at = probe ? member.owner : member
    const entries = table[at] ??= []
    const flags = Number(first) + 2 * Number(carry) + 4 * Number(probe)
    // Only the header check consults the subject route. Empty probes
    // always use the proposed lane ends in that check.
    const route = read.groups.length && !probe ? read.points(member) : undefined
    const epoch = geometry.revision, frames = geometry.boxRevision
    let slot = entries.length
    let peers: readonly Member[] | undefined
    for (let j = entries.length - 1; j >= 0; j--) {
      const prior = entries[j]!
      if (prior.cross !== cross || prior.lo !== lo || prior.hi !== hi || prior.main !== axis.main || prior.flags !== flags) continue
      slot = j
      if (prior.frames !== frames || prior.route !== route) break
      if (prior.epoch === epoch) return prior.result
      peers = read.lanePeers!(axis, cross, lo, hi)
      if (prior.peers.length !== peers.length) break
      let same = true
      for (let i = 0; i < peers.length; i++) {
        const peer = peers[i]!
        if (prior.peers[i] !== peer || prior.paths[i] !== read.points(peer) || prior.anchors[i] !== read.label(peer)) { same = false; break }
      }
      if (!same) break
      prior.epoch = epoch
      return prior.result
    }
    // Bound memory and per-owner linear search even on a long detour.
    if (slot >= 32) return scan(peers)
    peers ??= read.lanePeers!(axis, cross, lo, hi)
    const result = scan(peers)
    entries[slot] = { main: axis.main, cross, lo, hi, flags, epoch, frames, route, peers, paths: peers.map(read.points), anchors: peers.map(read.label), result }
    return result
  }
}

/** One fresh numeric lane authority, shared by the base and final-audit
 * recipes. Single-subject probes own scratch only, never a shadow graph. */
function contractLaneRead(input: RouteLaneInputs, mode: 'base' | 'caption' | 'audit' | 'producer', preserveLabels = false, producer?: RouteProducerAccess, dependencies = false) {
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), axis = axisFor(input.direction)
  const final = mode === 'caption' || mode === 'audit' || mode === 'producer' && preserveLabels
  const owner = (at: Member) => typeof at === 'number' ? at : at.owner
  const claim = (at: number): RouteCertificate | undefined => {
    const value = input.edges[at]!.presentation.routeCertificate
    if (value === undefined) return undefined
    return value
  }
  const data = (at: Member): QueryMetadata => typeof at === 'number' ? input.edges[at]!.data : at.metadata
  const copyMetadata = (at: number, withoutLabel = false): QueryMetadata => {
    const row = input.edges[at]!
    return { ...row.presentation, ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}), ...(withoutLabel ? { label: undefined } : {}) }
  }
  const points = (at: Member): readonly Point[] => typeof at === 'number' ? input.pathPoints(input.edges[at]!.path) : at.points
  const label = (at: Member): Point | undefined => { if (typeof at !== 'number') return at.label; const row = input.edges[at]!.label; return row === undefined ? undefined : input.point(row) }
  const shape = (at: number): ShapeRoutingInput => at < nodes.length ? input.nodeShape(at) : input.groupShape(at - nodes.length)
  const id = (at: number) => at < nodes.length ? input.nodes[at]!.source.id : input.groups[at - nodes.length]!.id
  const claimedClasses: RouteClass[] = []
  if (mode === 'audit') for (const at of edges) { const edge = data(at), value = claim(at); if (edge.edgeIndex !== undefined && value) claimedClasses[edge.edgeIndex] = value.routeClass }
  const classes = mode === 'audit' ? claimedClasses : mode === 'producer' ? input.producerClasses : undefined
  const bundleExempt = (at: number): boolean => mode === 'producer' ? input.isBundled(at) && input.hasConstructed(at) : claim(at)?.invariant === 'bundle' && input.hasConstructed(at)
  const measureSideUse = () => routeGeometrySideUse({ nodes, edges, id, shape, edge: data, points }, input.direction, classes!, bundleExempt, axis)
  // A write-free audit reads side use only for a hitch candidate, so it is
  // measured on first read, from the geometry and claims it was created over.
  const sideUse = !classes ? undefined : mode === 'audit' && !producer ? deferredSideUse(measureSideUse) : measureSideUse()
  const terminals = assignTerminalRoster<Member>(edges, data), nodeByBox = new Map(nodes.map(at => [input.nodes[at]!.box, at])), edgeByPath = new Map(edges.map(at => [input.edges[at]!.path, at]))
  const boxesAscend = nodes.every(at => at === 0 || input.nodes[at]!.box > input.nodes[at - 1]!.box)
  const pathsAscend = edges.every(at => at === 0 || input.edges[at]!.path > input.edges[at - 1]!.path)
  const nearEdges = (x: number, y: number, right: number, bottom: number): readonly number[] => {
    if (![x, y, right, bottom].every(Number.isFinite)) return edges
    const paths = input.index.pathsTouching(rectangleFromEdges(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)))
    // Hits come in path-row order, which is roster order when edge paths ascend.
    let hits: number[] = []
    if (pathsAscend) for (const path of paths) { const at = edgeByPath.get(path); if (at !== undefined) hits.push(at) }
    else { const found = new Set<number>(); for (const path of paths) { const at = edgeByPath.get(path); if (at !== undefined) found.add(at) }; hits = [...found].sort((a, b) => a - b) }
    // Empty paths have no bounds, so they never repeat a query hit.
    let empty = false
    for (const path of input.index.emptyPaths()) { const at = edgeByPath.get(path); if (at !== undefined) { hits.push(at); empty = true } }
    return empty ? hits.sort((a, b) => a - b) : hits
  }
  const labelled = edges.filter(at => Boolean(data(at).label))
  // A caption can block a lane only through its pill grown by CLEARANCE (see
  // collectLaneGeometryBlockers), so a lane proof need not visit one whose
  // anchor lies beyond that reach plus a pixel. Unmeasured blocks, coordinates
  // outside the exact-arithmetic domain and NaN stay candidates.
  const labelMayBlock = (at: number, axis: Axis, cross: number, lo: number, hi: number): boolean => {
    const anchor = label(at), block = data(at).labelBlock
    if (!anchor) return false
    if (!block) return true
    const along = (axis.main === 'x' ? block.width : block.height) / 2 + LABEL_PILL_PADDING + CLEARANCE + 1
    const across = (axis.main === 'x' ? block.height : block.width) / 2 + LABEL_PILL_PADDING + CLEARANCE + 1
    const main = anchor[axis.main], side = anchor[axis.cross]
    if (!(Math.max(Math.abs(main), Math.abs(side), Math.abs(cross), Math.abs(lo), Math.abs(hi), along, across) <= 2 ** 32)) return true
    return Math.abs(side - cross) < across && main > Math.min(lo, hi) - along && main < Math.max(lo, hi) + along
  }
  const read: LaneProofRead<number, Member, number> = {
    nodes, edges, groups: input.groupRoots, id, shape, edge: data, points, label, style: input.style, classes, sideUse,
    finalLabelClearance: mode === 'base' ? undefined : final,
    fixedLabels: mode === 'caption' ? true : mode === 'producer' ? preserveLabels : undefined,
    group: liveBoxViews(input.geometry, input.groups, (group, frame) => ({ ...frame, id: group.id, headerHeight: group.headerHeight, labelBlock: group.labelBlock, concurrencyRegion: group.concurrencyRegion })),
    children: at => input.groups[at]!.children, terminals: () => terminals,
    nodeCandidates(axis, cross) {
      if (!nodes.length) return nodes
      if (!Number.isFinite(cross) || !input.index.boxesRoundTrip('node')) return nodes
      const band = axis.main === 'x' ? rectangleFromEdges(-Infinity, cross - CLEARANCE - 1, Infinity, cross + CLEARANCE + 1) : rectangleFromEdges(cross - CLEARANCE - 1, -Infinity, cross + CLEARANCE + 1, Infinity)
      const boxes = input.index.boxesTouching(band, 'node')
      // Hits come in box-row order, which is roster order when node boxes ascend.
      if (boxesAscend) { const hits: number[] = []; for (const box of boxes) { const at = nodeByBox.get(box); if (at !== undefined) hits.push(at) } return hits }
      const hits = new Set<number>()
      for (const box of boxes) { const at = nodeByBox.get(box); if (at !== undefined) hits.add(at) }
      return [...hits].sort((a, b) => a - b)
    },
    lanePeers(axis, cross, lo, hi) {
      const near = axis.main === 'x' ? nearEdges(lo - PAD, cross - PAD, hi + PAD, cross + PAD) : nearEdges(cross - PAD, lo - PAD, cross + PAD, hi + PAD)
      // Both rosters ascend; merge them without duplicates.
      const hits: number[] = []
      let next = 0
      for (const at of labelled) {
        if (!labelMayBlock(at, axis, cross, lo, hi)) continue
        while (next < near.length && near[next]! < at) hits.push(near[next++]!)
        if (near[next] === at) next++
        hits.push(at)
      }
      while (next < near.length) hits.push(near[next++]!)
      return hits
    },
    routePeers(route) {
      if (!route.length) return edges
      let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
      for (const point of route) { x = Math.min(x, point.x); y = Math.min(y, point.y); right = Math.max(right, point.x); bottom = Math.max(bottom, point.y) }
      return nearEdges(x - PAD, y - PAD, right + PAD, bottom + PAD)
    },
    spreadLane: (at, source, axis) => diamondSpreadGeometryAssignment(read, at, source, axis)?.sourceLane,
    cacheCrossings: () => (mode === 'audit' || mode === 'producer') && !customTextMeasurementActive(),
  }
  if (dependencies) read.reuseBlockers = laneDependencies(input, read)
  let markerRevision = -1, markerPeers: ReturnType<typeof geometryMarkerPeers<Member>> | undefined
  const markerViews: GeometryMarkerRetention<Member> = { entries: [] }
  // The store replaces an edge's metadata and route arrays whole (setRoute
  // owns the complete array), so an unchanged pair of objects is an unchanged
  // peer, and a refresh builds geometry only for the routes written since.
  const markerSources: GeometryMarkerSources<Member> = { data, points }
  const markers = () => { if (!markerPeers || markerRevision !== input.geometry.revision) { markerRevision = input.geometry.revision; markerPeers = geometryMarkerPeers<Member>(edges, at => ({ ...data(at), points: points(at) }), input.style, input.ownsInputs, terminals, markerViews, markerSources) }; return markerPeers }
  // Warning IDs read only authored endpoints, IDs and source order, which no
  // route write changes, so they are built when a hitch first names one.
  let warnings: string[] | undefined
  const warning = (at: number): string => {
    if (!warnings) { const inputs = input.edges.map(edge => edge.presentation), ids = positionedEdgeWarningIds(inputs); warnings = inputs.map(edge => ids.get(edge)!) }
    return warnings[at]!
  }
  const nodeMap = new Map(nodes.map(at => [id(at), at]))
  return { read, axis, sideUse, edges, node: (name: string) => nodeMap.get(name), shape, edge: (at: number) => data(at), points: (at: number) => points(at), claim, bundleExempt,
    warning,
    label: (at: number) => label(at),
    unlabelled(at: number): Subject {
      const subject: Subject = { owner: at, points: [], label: label(at), metadata: copyMetadata(at, true) }
      return subject
    },
    copy(at: number, changes: { points?: readonly Point[]; labelPosition?: Point | undefined }): Subject {

      const metadata = copyMetadata(at), currentPoints = points(at), currentLabel = label(at)
      const subject: Subject = { owner: at, metadata, points: changes.points ?? currentPoints, label: Object.hasOwn(changes, 'labelPosition') ? changes.labelPosition : currentLabel }
      return subject
    },
    withoutLabel(at: number): Subject {

      const metadata = copyMetadata(at, true), currentPoints = points(at), currentLabel = label(at)
      const subject: Subject = { owner: at, metadata, points: currentPoints, label: currentLabel }
      return subject
    },
    allocatePorts: classes ? () => allocateGeometryRoutePorts({ nodes, edges, id, shape, edge: data, points }, input.direction, classes) : undefined,
    blocked: (at: Member, coordinate: number, lo: number, hi: number, axis: Axis, carriesLabel?: boolean) => hasDirectLaneGeometryBlocker(read, at, coordinate, lo, hi, axis, carriesLabel),
    hopBlockers(at: number, coordinate: number, lo: number, hi: number, axis: Axis) {

      const subject: Subject = { owner: at, points: [], label: label(at), metadata: copyMetadata(at, true) }
      return directLaneGeometryBlockers(read, subject, coordinate, lo, hi, axis)
    },
    sharedTrunk: (at: number) => sharedTrunkGeometryConflict<Member>(at, edges, data, points, input.style, label(at)) !== null,
    pill: (at: number) => labelRectangle({ ...data(at), labelPosition: label(at) }, input.style),
    crossings: (at: number, proposed: readonly Point[], limit?: number) => countGeometryRouteCrossings(read, proposed, at, limit),
    addsCrossings(at: number, proposed: readonly Point[]) { const prior = countGeometryRouteCrossings(read, points(at), at); return countGeometryRouteCrossings(read, proposed, at, prior) > prior },
    markerBlocker: (at: Member, proposed: readonly Point[], peerOwner: Member = at) => geometryCandidateMarkerBlocker<Member>(at, { ...data(at), points: points(at) }, proposed, markers(), input.style, peerOwner),
    findLabelSlot: (at: Member, start: Point, end: Point) => searchLabelGeometrySlot(read, at, start, end),
    labelSlots(at: number) {
      const fixed = input.ownsInputs() ? { obstacles: undefined } : undefined
      return (start: Point, end: Point) => searchLabelGeometrySlot(read, at, start, end, fixed)
    },
    throughNode: (at: number) => routeThroughNodeGeometry(read, at),
    spreadConstraint: (at: number, source: number, target: number, axis: Axis) => diamondSpreadGeometryTargetPortConstraint(read, at, source, target, axis),
    straighten: producer ? (at: number, source: number, target: number, axis: Axis, lane?: number) => tryStraightenGeometry({ ...read,
      markerBlocker: (member, route, peerOwner) => geometryCandidateMarkerBlocker(member, { ...data(member), points: points(member) }, route, markers(), input.style, peerOwner),
      reducesOpposingInk(member, proposed, current) {
        const others = read.edges.filter(other => other !== member).map(other => ({ style: data(other).style, points: points(other) }))
        return countOpposingRouteOverlaps([{ style: data(member).style, points: proposed }, ...others]) < countOpposingRouteOverlaps([{ style: data(member).style, points: current }, ...others])
      },
      setPoints(member, route) { producer.setRoute(owner(member), route) },
      setLabel(member, position) { producer.setLabel(owner(member), position) },
    }, at, source, target, axis, lane) : undefined,
    spreadSatisfied(at: number, source: number, target: number, axis: Axis) {
      const constraint = diamondSpreadGeometryTargetPortConstraint(read, at, source, target, axis)
      return !!constraint && satisfiesGeometryDiamondSpreadTargetPortConstraint(() => points(at), shape(source), shape(target), constraint)
    },
    probe(at: number, source: number, target: number, simplified: readonly Point[], axis: Axis, vertexLane?: number): boolean {

      const subject: Subject = { owner: at, points: simplified.map(point => ({ ...point })), label: label(at), metadata: copyMetadata(at) }
      return tryStraightenGeometry({ ...read,
        markerBlocker: (member, route, peerOwner) => geometryCandidateMarkerBlocker(member, { ...data(member), points: points(member) }, route, markers(), input.style, peerOwner),
        reducesOpposingInk(member, proposed, current) {
          const others = read.edges.filter(other => other !== member).map(other => ({ style: data(other).style, points: points(other) }))
          return countOpposingRouteOverlaps([{ style: data(member).style, points: proposed }, ...others]) < countOpposingRouteOverlaps([{ style: data(member).style, points: current }, ...others])
        },
        setPoints(member, route) { subject.points = route },
        setLabel(member, position) { subject.label = position },
      }, subject, source, target, axis, vertexLane, at).applied
    },
  }
}
/** Side use measured when first read. The audit that defers it has no
 * producer, so the geometry it measures is the geometry it was created over. */
function deferredSideUse(measure: () => Map<string, number>): ReadonlyMap<string, number> {
  let value: Map<string, number> | undefined
  const map = () => value ??= measure()
  return {
    get: key => map().get(key), has: key => map().has(key), get size() { return map().size },
    forEach: (run, self) => map().forEach(run, self), entries: () => map().entries(), keys: () => map().keys(), values: () => map().values(),
    [Symbol.iterator]: () => map()[Symbol.iterator](),
  }
}

/** Exact laneContextFor BASE policy for the source terminal repair. */
export function createRouteBaseLanes(storage: RouteStorage) { return contractLaneRead((storage).lanes, 'base') }
/** Final claimed-class/clearance policy used by the original hitch audit. */
export function createRouteAuditLanes(storage: RouteStorage) {
  const lanes = contractLaneRead((storage).lanes, 'audit')
  return { ...lanes, sideUse: lanes.sideUse! }
}
/** Exact producer-class/occupancy policy of applyRouteContractGeometry. Options are
 * the source's label-preservation request, never an audit proof flag. */
export function createRouteProducerLanes(storage: RouteStorage, options?: { preserveLabels?: boolean }, dependencies = false) {
  const lanes = contractLaneRead((storage).lanes, 'producer', Boolean(options?.preserveLabels), (storage), dependencies)
  return { ...lanes, sideUse: lanes.sideUse!, straighten: lanes.straighten! }
}

/** The actual private-channel/excursion BASE recipe, with fixed/final labels
 * and no certified classes, side occupancy or crossing cache. */
export function createRouteCaptionLanes(storage: RouteStorage) { return contractLaneRead((storage).lanes, 'caption') }

/** One genuine final-claim closing scan owns live writes and its final port
 * allocator. The read-only audit above retains its write-free probe. */
export function createRouteClosingLanes(storage: RouteStorage) {
  const lanes = contractLaneRead((storage).lanes, 'audit', false, (storage))
  return { ...lanes, sideUse: lanes.sideUse!, straighten: lanes.straighten!, allocatePorts: lanes.allocatePorts! }
}
