import type { Point, RouteCertificate, RouteClass } from '../../../types.ts'
import { axisFor, CLEARANCE, routeGeometrySideUse, allocateGeometryRoutePorts, type Axis } from '../../../layout/route-geometry.ts'
import { countGeometryRouteCrossings, directLaneGeometryBlockers, hasDirectLaneGeometryBlocker, diamondSpreadGeometryAssignment, diamondSpreadGeometryTargetPortConstraint, satisfiesGeometryDiamondSpreadTargetPortConstraint, searchLabelGeometrySlot, sharedTrunkGeometryConflict, tryStraightenGeometry, routeThroughNodeGeometry, type LaneProofRead } from '../../../layout/route-lanes.ts'
import { assignTerminalRoster, MIN_ARRIVAL_SLOT_PITCH } from '../../../layout/terminal-assignment.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers } from '../../../layout/route-marker-clearance.ts'
import { countOpposingRouteOverlaps } from '../../../shared/edge-overlaps.ts'
import { ROUTE_CONTACT_RADIUS } from '../../../shared/edge-crossings.ts'
import { rectangleFromEdges } from '../../../shared/rectangle.ts'
import { positionedEdgeWarningIds } from '../../../shared/edge-selectors.ts'
import { customTextMeasurementActive } from '../../../text-measurement-profile.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { readRouteLaneInputs, readRouteProducerAccess } from './model.ts'
import type { RouteLaneInputs, RouteProducerAccess } from './lane-inputs.ts'

type Subject = Readonly<{ owner: number }>
type Member = number | Subject
type QueryMetadata = RouteLaneInputs['edges'][number]['presentation'] & { readonly labelBlock?: RouteLaneInputs['edges'][number]['labelBlock'] }
type Scratch = { points: Point[]; label: Point | undefined; metadata: QueryMetadata }
const PAD = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS, MIN_ARRIVAL_SLOT_PITCH) + 1
export function routeClaimDataField(value: object, key: string): unknown {
  let at: object | null = value
  const seen = new Set<object>()
  while (at) {
    if (seen.has(at)) throw new TypeError('Cyclic route claim prototype')
    seen.add(at)
    const field = Object.getOwnPropertyDescriptor(at, key)
    if (field) { if (!('value' in field)) throw new TypeError('Route claim accessors are not lane facts'); return field.value }
    at = Object.getPrototypeOf(at)
  }
  return undefined
}

/** One fresh numeric lane authority, shared by the base and final-audit
 * recipes. Single-subject probes own scratch only, never a shadow graph. */
function contractLaneRead(input: RouteLaneInputs, mode: 'base' | 'caption' | 'audit' | 'producer', preserveLabels = false, producer?: RouteProducerAccess) {
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), axis = axisFor(input.direction)
  const final = mode === 'caption' || mode === 'audit' || mode === 'producer' && preserveLabels
  const probes = new WeakMap<Subject, Scratch>(), owner = (at: Member) => { if (typeof at === 'number') return at; if (!probes.has(at)) throw new TypeError('Expired route proof subject'); return at.owner }
  let probePoints: Map<number, Point[]> | undefined
  const scratch = (at: Subject): Scratch => probes.get(at) ?? (() => { throw new TypeError('Expired route proof subject') })()
  const claim = (at: number): RouteCertificate | undefined => {
    const value = input.edges[at]!.routeCertificate
    if (value === undefined) return undefined
    if (!value || typeof value !== 'object') throw new TypeError('Route producer claim is not data')
    routeClaimDataField(value, 'routeClass'); routeClaimDataField(value, 'invariant')
    return value
  }
  const data = (at: Member) => {
    const row = input.edges[owner(at)]!, edge = row.presentation
    // The live roster reads declared data through Get; an audit subject is
    // the source's actual {...edge, points} copy and keeps spread semantics.
    if (typeof at !== 'number') return scratch(at).metadata
    return { id: edge.id, source: edge.source, target: edge.target, edgeIndex: edge.edgeIndex,
      style: edge.style, label: edge.label, labelContent: edge.labelContent, labelBlock: row.labelBlock,
      hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker,
      curve: edge.curve, animate: edge.animate, animation: edge.animation, inlineStyle: edge.inlineStyle, classNames: edge.classNames }
  }
  const copyMetadata = (at: number, withoutLabel = false): QueryMetadata => {
    const row = input.edges[at]!
    return Object.freeze({ ...row.presentation, ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}), ...(withoutLabel ? { label: undefined } : {}) })
  }
  const points = (at: Member): Point[] => {
    if (typeof at !== 'number') return scratch(at).points
    if (!probePoints) return input.pathPoints(input.edges[at]!.path)
    let value = probePoints.get(at)
    if (!value) { value = input.pathPoints(input.edges[at]!.path); probePoints.set(at, value) }
    return value
  }
  const label = (at: Member): Point | undefined => { if (typeof at !== 'number') return scratch(at).label; const row = input.edges[at]!.label; return row === undefined ? undefined : input.point(row) }
  const box = (at: number) => ({ x: input.geometry.boxes.x[at]!, y: input.geometry.boxes.y[at]!, width: input.geometry.boxes.width[at]!, height: input.geometry.boxes.height[at]! })
  const shape = (at: number) => { if (at >= nodes.length) return { ...box(input.groups[at - nodes.length]!.box), shape: 'rectangle' as const }; const node = input.nodes[at]!; return { ...box(node.box), ...node.source, inlineStyle: node.inlineStyle } }
  const id = (at: number) => at < nodes.length ? input.nodes[at]!.source.id : input.groups[at - nodes.length]!.id
  const claimedClasses: RouteClass[] = []
  if (mode === 'audit') for (const at of edges) { const edge = data(at), value = claim(at); if (edge.edgeIndex !== undefined && value) claimedClasses[edge.edgeIndex] = value.routeClass }
  const classes = mode === 'audit' ? claimedClasses : mode === 'producer' ? input.producerClasses : undefined
  const bundleExempt = (at: number): boolean => mode === 'producer' ? input.isBundled(at) && input.hasConstructed(at) : claim(at)?.invariant === 'bundle' && input.hasConstructed(at)
  const sideUse = classes ? routeGeometrySideUse({ nodes, edges, id, shape, edge: data, points }, input.direction, classes, bundleExempt, axis) : undefined
  const terminals = assignTerminalRoster<Member>(edges, data), nodeByBox = new Map(nodes.map(at => [input.nodes[at]!.box, at])), edgeByPath = new Map(edges.map(at => [input.edges[at]!.path, at]))
  let safeRevision = -1, safeWorld = false
  const indexed = () => {
    if (safeRevision === input.geometry.revision) return safeWorld
    safeRevision = input.geometry.revision; safeWorld = true
    const safe = (value: number) => Number.isFinite(value) && Math.abs(value) <= 2 ** 32
    const geometry = input.geometry
    for (const column of [geometry.boxes.x, geometry.boxes.y, geometry.boxes.right, geometry.boxes.bottom, geometry.ellipses.cx, geometry.ellipses.cy, geometry.ellipses.rx, geometry.ellipses.ry]) for (let at = 0; at < column.length; at++) if (!safe(column[at]!)) return safeWorld = false
    for (let at = 0; at < geometry.points.owner.length; at++) if (geometry.points.active[at] === 1 && (!safe(geometry.points.x[at]!) || !safe(geometry.points.y[at]!))) return safeWorld = false
    return safeWorld
  }
  const nearEdges = (x: number, y: number, right: number, bottom: number): readonly number[] => {
    if (!indexed() || ![x, y, right, bottom].every(value => Number.isFinite(value) && Math.abs(value) <= 2 ** 32)) return edges
    const hits = new Set<number>()
    for (const ref of input.index.query(rectangleFromEdges(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)), 'touching')) if (ref.kind === 'path') { const at = edgeByPath.get(ref.index); if (at !== undefined) hits.add(at) }
    for (const at of edges) if (input.geometry.paths.pointCount[input.edges[at]!.path] === 0) hits.add(at)
    return edges.filter(at => hits.has(at))
  }
  const read: LaneProofRead<number, Member, number> = {
    nodes, edges, groups: input.groupRoots, id, shape, edge: data, points, label, style: input.style, classes, sideUse,
    finalLabelClearance: mode === 'base' ? undefined : final,
    fixedLabels: mode === 'caption' ? true : mode === 'producer' ? preserveLabels : undefined,
    group: at => { const group = input.groups[at]!; return { ...box(group.box), id: group.id, headerHeight: group.headerHeight, labelBlock: group.labelBlock, concurrencyRegion: group.concurrencyRegion } },
    children: at => input.groups[at]!.children, terminals: () => terminals,
    nodeCandidates(axis, cross) {
      if (!nodes.length) return nodes
      if (!indexed() || !Number.isFinite(cross)) return nodes
      for (const at of nodes) { const row = input.nodes[at]!.box, value = box(row); if (value.x + value.width !== input.geometry.boxes.right[row] || value.y + value.height !== input.geometry.boxes.bottom[row]) return nodes }
      let lo = Infinity, hi = -Infinity
      for (const at of nodes) { const node = shape(at); lo = Math.min(lo, node[axis.main]); hi = Math.max(hi, node[axis.main] + (axis.main === 'x' ? node.width : node.height)) }
      const band = axis.main === 'x' ? rectangleFromEdges(lo, cross - CLEARANCE - 1, hi, cross + CLEARANCE + 1) : rectangleFromEdges(cross - CLEARANCE - 1, lo, cross + CLEARANCE + 1, hi)
      const hits = new Set<number>()
      for (const ref of input.index.query(band, 'touching')) if (ref.kind === 'box') { const at = nodeByBox.get(ref.index); if (at !== undefined) hits.add(at) }
      return nodes.filter(at => hits.has(at))
    },
    lanePeers(axis, cross, lo, hi) {
      const labelled = edges.filter(at => Boolean(data(at).label))
      if (labelled.length * 2 >= edges.length) return edges
      const hits = new Set(axis.main === 'x' ? nearEdges(lo - PAD, cross - PAD, hi + PAD, cross + PAD) : nearEdges(cross - PAD, lo - PAD, cross + PAD, hi + PAD))
      for (const at of labelled) hits.add(at)
      return edges.filter(at => hits.has(at))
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
  let markerRevision = -1, markerPeers: ReturnType<typeof geometryMarkerPeers<Member>> | undefined
  const markers = () => { if (!markerPeers || markerRevision !== input.geometry.revision) { markerRevision = input.geometry.revision; markerPeers = geometryMarkerPeers<Member>(edges, at => ({ ...data(at), points: points(at) }), input.style, input.ownsInputs, terminals) }; return markerPeers }
  const warningInputs = input.edges.map(edge => edge.presentation), warningIds = positionedEdgeWarningIds(warningInputs)
  const warnings = warningInputs.map(edge => warningIds.get(edge)!)
  const nodeMap = new Map(nodes.map(at => [id(at), at]))
  const stablePoints = <T>(run: () => T): T => {
    const previous = probePoints; probePoints = new Map()
    try { return run() } finally { probePoints = previous }
  }
  return { read, axis, sideUse, edges, node: (name: string) => nodeMap.get(name), shape, edge: (at: number) => data(at), points: (at: number) => points(at), claim, bundleExempt,
    warning: (at: number) => warnings[at]!, verify: input.verify,
    label: (at: number) => label(at),
    unlabelled(at: number): Subject {
      const subject: Subject = Object.freeze({ owner: at })
      probes.set(subject, { points: [], label: label(at), metadata: copyMetadata(at, true) })
      return subject
    },
    copy(at: number, changes: { points?: Point[]; labelPosition?: Point | undefined }): Subject {
      input.verify()
      const metadata = copyMetadata(at), currentPoints = points(at), currentLabel = label(at), subject: Subject = Object.freeze({ owner: at })
      probes.set(subject, { metadata, points: changes.points ?? currentPoints, label: Object.hasOwn(changes, 'labelPosition') ? changes.labelPosition : currentLabel })
      return subject
    },
    withoutLabel(at: number): Subject {
      input.verify()
      const metadata = copyMetadata(at, true), currentPoints = points(at), currentLabel = label(at), subject: Subject = Object.freeze({ owner: at })
      probes.set(subject, { metadata, points: currentPoints, label: currentLabel })
      return subject
    },
    allocatePorts: classes ? () => allocateGeometryRoutePorts({ nodes, edges, id, shape, edge: data, points }, input.direction, classes) : undefined,
    blocked: (at: Member, coordinate: number, lo: number, hi: number, axis: Axis, carriesLabel?: boolean) => stablePoints(() => hasDirectLaneGeometryBlocker(read, at, coordinate, lo, hi, axis, carriesLabel)),
    hopBlockers(at: number, coordinate: number, lo: number, hi: number, axis: Axis) {
      input.verify()
      const subject: Subject = Object.freeze({ owner: at })
      probes.set(subject, { points: [], label: label(at), metadata: copyMetadata(at, true) })
      try { return stablePoints(() => directLaneGeometryBlockers(read, subject, coordinate, lo, hi, axis)) }
      finally { probes.delete(subject); input.verify() }
    },
    sharedTrunk: (at: number) => stablePoints(() => Boolean(sharedTrunkGeometryConflict<Member>(at, edges, data, points, input.style, label(at)))),
    pill: (at: number) => labelRectangle({ ...data(at), labelPosition: label(at) }, input.style),
    crossings: (at: number, proposed: Point[], limit?: number) => stablePoints(() => countGeometryRouteCrossings(read, proposed, at, limit)),
    addsCrossings(at: number, proposed: Point[]) { const prior = countGeometryRouteCrossings(read, points(at), at); return countGeometryRouteCrossings(read, proposed, at, prior) > prior },
    markerBlocker: (at: Member, proposed: Point[], peerOwner: Member = at) => geometryCandidateMarkerBlocker<Member>(at, { ...data(at), points: points(at) }, proposed, markers(), input.style, peerOwner),
    findLabelSlot: (at: Member, start: Point, end: Point) => stablePoints(() => searchLabelGeometrySlot(read, at, start, end)),
    labelSlots(at: number) {
      const fixed = input.ownsInputs() ? { obstacles: undefined } : undefined
      return (start: Point, end: Point) => stablePoints(() => searchLabelGeometrySlot(read, at, start, end, fixed))
    },
    throughNode: (at: number) => stablePoints(() => routeThroughNodeGeometry(read, at)),
    spreadConstraint: (at: number, source: number, target: number, axis: Axis) => stablePoints(() => diamondSpreadGeometryTargetPortConstraint(read, at, source, target, axis)),
    straighten: producer ? (at: number, source: number, target: number, axis: Axis, lane?: number) => stablePoints(() => tryStraightenGeometry({ ...read,
      markerBlocker: (member, route, peerOwner) => geometryCandidateMarkerBlocker(member, { ...data(member), points: points(member) }, route, markers(), input.style, peerOwner),
      reducesOpposingInk(member, proposed, current) {
        const others = read.edges.filter(other => other !== member).map(other => ({ style: data(other).style, points: points(other) }))
        return countOpposingRouteOverlaps([{ style: data(member).style, points: proposed }, ...others]) < countOpposingRouteOverlaps([{ style: data(member).style, points: current }, ...others])
      },
      setPoints(member, route) { if (typeof member !== 'number') throw new TypeError('Producer cannot publish a proof subject'); producer.setRoute(member, route); probePoints?.clear() },
      setLabel(member, position) { if (typeof member !== 'number') throw new TypeError('Producer cannot publish a proof subject'); producer.setLabel(member, position) },
    }, at, source, target, axis, lane)) : undefined,
    spreadSatisfied(at: number, source: number, target: number, axis: Axis) {
      const constraint = diamondSpreadGeometryTargetPortConstraint(read, at, source, target, axis)
      return !!constraint && satisfiesGeometryDiamondSpreadTargetPortConstraint(() => points(at), shape(source), shape(target), constraint)
    },
    probe(at: number, source: number, target: number, simplified: readonly Point[], axis: Axis, vertexLane?: number): boolean {
      input.verify()
      const subject: Subject = Object.freeze({ owner: at })
      probes.set(subject, { points: simplified.map(point => ({ ...point })), label: label(at), metadata: copyMetadata(at) })
      // The shared narrow phase deliberately reads a route repeatedly. Read
      // each live slab path once only for this write-free, synchronous probe.
      const previousPoints = probePoints; probePoints = new Map()
      try {
        return tryStraightenGeometry({ ...read,
          markerBlocker: (member, route, peerOwner) => geometryCandidateMarkerBlocker(member, { ...data(member), points: points(member) }, route, markers(), input.style, peerOwner),
          reducesOpposingInk(member, proposed, current) {
            const others = read.edges.filter(other => other !== member).map(other => ({ style: data(other).style, points: points(other) }))
            return countOpposingRouteOverlaps([{ style: data(member).style, points: proposed }, ...others]) < countOpposingRouteOverlaps([{ style: data(member).style, points: current }, ...others])
          },
          setPoints(member, route) { if (typeof member === 'number') throw new TypeError('Audit probe cannot write a live route'); scratch(member).points = route },
          setLabel(member, position) { if (typeof member === 'number') throw new TypeError('Audit probe cannot write a live anchor'); scratch(member).label = position },
        }, subject, source, target, axis, vertexLane, at).applied
      } finally { probePoints = previousPoints; probes.delete(subject); input.verify() }
    },
  }
}
/** Exact laneContextFor BASE policy for the source terminal repair. */
export function createRouteBaseLanes(storage: unknown) { return contractLaneRead(readRouteLaneInputs(storage), 'base') }
/** Final claimed-class/clearance policy used by the original hitch audit. */
export function createRouteAuditLanes(storage: unknown) {
  const lanes = contractLaneRead(readRouteLaneInputs(storage), 'audit')
  return { ...lanes, sideUse: lanes.sideUse! }
}
/** Exact producer-class/occupancy policy of applyRouteContracts. Options are
 * the source's label-preservation request, never an audit proof flag. */
export function createRouteProducerLanes(storage: unknown, options?: { preserveLabels?: boolean }) {
  const lanes = contractLaneRead(readRouteLaneInputs(storage), 'producer', Boolean(options?.preserveLabels), readRouteProducerAccess(storage))
  return { ...lanes, sideUse: lanes.sideUse!, straighten: lanes.straighten! }
}

/** The actual private-channel/excursion BASE recipe, with fixed/final labels
 * and no certified classes, side occupancy or crossing cache. */
export function createRouteCaptionLanes(storage: unknown) { return contractLaneRead(readRouteLaneInputs(storage), 'caption') }

/** One genuine final-claim closing scan owns live writes and its final port
 * allocator. The read-only audit above retains its write-free probe. */
export function createRouteClosingLanes(storage: unknown) {
  const lanes = contractLaneRead(readRouteLaneInputs(storage), 'audit', false, readRouteProducerAccess(storage))
  return { ...lanes, sideUse: lanes.sideUse!, straighten: lanes.straighten!, allocatePorts: lanes.allocatePorts! }
}
