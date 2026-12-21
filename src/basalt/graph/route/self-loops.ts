import { createSelfLoopGeometryRouter, type SelfLoopRouterRead } from '../../../layout/route-self-loops.ts'
import { labelGeometryShafts } from '../../../layout/graph-paint-support.ts'
import { measureLabelGeometryConflicts } from '../../../layout/label-conflicts.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers, ownsLayoutRouteInputs, routeMarkerPaintRegions } from '../../../layout/route-marker-clearance.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import type { Point, PortSide, RouteBlocker } from '../../../types.ts'
import { readRouteLaneInputs, readRouteProducerAccess, type RouteStorage } from './model.ts'
import type { RouteLaneInputs } from './lane-inputs.ts'

type Metadata = RouteLaneInputs['edges'][number]['presentation'] & { labelBlock?: RouteLaneInputs['edges'][number]['labelBlock'] }
type Subject = Readonly<{ owner: number }>
type Member = number | Subject
interface Query { readonly metadata: Metadata; readonly points: Point[]; readonly label?: Point; readonly labelReference?: object }

/** One real source14 invocation owns this persistent loop lifecycle. Whole
 * trial rollback discards it; a retry creates a new factory, exactly as the
 * source's private-copy invocation does. No certificate is produced here. */
export function createRouteSelfLoopRouter(state: RouteStorage, reserved = new Set<number>(), markerBlockers: RouteBlocker[] = []): (edge: number) => PortSide | null {
  const input = readRouteLaneInputs(state), producer = readRouteProducerAccess(state), queries = new WeakMap<Subject, Query>(), references = new WeakMap<Point[], object>(), anchors = new WeakMap<Point, object>()
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at)
  const query = (member: Subject): Query => queries.get(member) ?? (() => { throw new TypeError('Unknown self-loop query') })()
  const owner = (member: Member): number => typeof member === 'number' ? member : member.owner
  const metadata = (member: Member): Metadata => {
    if (typeof member !== 'number') return query(member).metadata
    const row = input.edges[member]!, edge = row.presentation
    // Live Get semantics include genuinely inherited data; a staged copy
    // below instead retains the source's actual enumerable-copy boundary.
    return { id: edge.id, source: edge.source, target: edge.target, edgeIndex: edge.edgeIndex, style: edge.style,
      label: edge.label, labelContent: edge.labelContent, labelBlock: row.labelBlock, curve: edge.curve,
      animate: edge.animate, animation: edge.animation, inlineStyle: edge.inlineStyle, classNames: edge.classNames,
      hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker }
  }
  const points = (member: Member): Point[] => {
    if (typeof member !== 'number') return query(member).points
    const values = input.pathPoints(input.edges[member]!.path)
    references.set(values, input.sourceReferences(member).points)
    return values
  }
  const label = (member: Member): Point | undefined => {
    if (typeof member !== 'number') return query(member).label
    const row = input.edges[member]!.label
    if (row === undefined) return undefined
    const value = input.point(row), reference = input.sourceReferences(member).label
    if (reference) anchors.set(value, reference)
    return value
  }
  const labelReference = (member: Member): object | undefined => typeof member === 'number' ? input.sourceReferences(member).label : query(member).labelReference
  const claim = (member: Member) => typeof member === 'number' ? input.edges[member]!.routeCertificate : query(member).metadata.routeCertificate
  const hasClaim = (member: Member): boolean => 'routeCertificate' in (typeof member === 'number' ? input.edges[member]!.presentation : query(member).metadata)
  const route = (member: Member) => ({ ...metadata(member), points: points(member), labelPosition: label(member) })
  const box = (at: number) => ({ x: input.geometry.boxes.x[at]!, y: input.geometry.boxes.y[at]!, width: input.geometry.boxes.width[at]!, height: input.geometry.boxes.height[at]! })
  const shape = (at: number) => { const node = input.nodes[at]!; return { ...box(node.box), ...node.source, inlineStyle: node.inlineStyle } }
  const id = (at: number) => input.nodes[at]!.source.id
  const group = (at: number) => { const row = input.groups[at]!; return { ...box(row.box), id: row.id, headerHeight: row.headerHeight, concurrencyRegion: row.concurrencyRegion, inlineStyle: row.inlineStyle, labelBlock: row.labelBlock } }
  const nodeMap = new Map(nodes.map(at => [id(at), at])), groupMap = new Map<string, number>()
  const flatten = (at: number): void => { groupMap.set(input.groups[at]!.id, at); for (const child of input.groups[at]!.children) flatten(child) }
  for (const at of input.groupRoots) flatten(at)
  const groups = [...groupMap.values()]
  const live = (member: Member): number => { if (typeof member !== 'number') throw new TypeError('Self-loop queries cannot publish live geometry'); return member }
  const copy = (member: Member, changes: { points?: Point[]; labelPosition?: Point }): Member => {
    const value = typeof member === 'number' ? { ...input.edges[member]!.presentation, ...(input.edges[member]!.labelBlock ? { labelBlock: input.edges[member]!.labelBlock } : {}) } : { ...query(member).metadata }
    const sourcePoints = points(member), sourceLabel = label(member), target = Object.freeze({ owner: owner(member) })
    queries.set(target, { metadata: Object.freeze(value), points: changes.points ?? sourcePoints,
      label: changes.labelPosition ?? sourceLabel, labelReference: changes.labelPosition ? anchors.get(changes.labelPosition) ?? changes.labelPosition : labelReference(member) })
    return target
  }
  const revisionRecord = (member: Member) => {
    const anchor = label(member)
    return { ...metadata(member), ...(hasClaim(member) ? { routeCertificate: claim(member) } : {}), labelPosition: labelReference(member),
      ...(anchor ? { labelX: anchor.x, labelY: anchor.y } : {}) }
  }
  const read: SelfLoopRouterRead<number, Member, number> = {
    nodes, edges, groups, style: input.style, reserved, id, shape, group, data: metadata, points, label, copy,
    hasNode: name => nodeMap.has(name), node: name => nodeMap.get(name), namedGroup: name => groupMap.get(name), nodeBlock: at => input.nodes[at]!.labelBlock,
    owned: input.ownsInputs, stable: input.metadataStable,
    rectangle: member => labelRectangle(route(member), input.style), markers: member => routeMarkerPaintRegions(route(member), input.style),
    blocker(member, candidate, peers) {
      // The source builds this filtered/staged array here, not with its live
      // extraction owner. Reuse genuine unregistered-roster eligibility.
      const terminals = assignTerminalRoster(peers, metadata), markers = geometryMarkerPeers(peers, route, input.style, () => ownsLayoutRouteInputs(peers, input.style), terminals)
      return geometryCandidateMarkerBlocker(member, route(member), candidate, markers, input.style)
    },
    conflicts(members, involved) {
      return measureLabelGeometryConflicts({ nodes, edges: members, groups: [], id, shape, edge: metadata, points, label, group,
        children: at => input.groups[at]!.children, ownsInputs: () => ownsLayoutRouteInputs(members, input.style) }, input.style, involved).total
    },
    shafts: () => labelGeometryShafts({ read: member => ({ ...route(member), routeCertificate: claim(member) }), owned: input.ownsInputs,
      pointsReference: (_member, values) => references.get(values) ?? values, anchorReference: labelReference, hasCertificate: hasClaim,
      revision: member => recordRevision(revisionRecord(member)), sameRevision: (revision, member) => sameRevision(revision, revisionRecord(member)),
    }, input.style),
    setPoints(member, candidate) { producer.setRoute(live(member), candidate) }, setLabel(member, position) { producer.setLabel(live(member), position) },
    reserve(member) { reserved.add(live(member)) }, markerBlocker(blocker) { markerBlockers.push(blocker) },
  }
  const router = createSelfLoopGeometryRouter(read)
  return edge => { input.verify(); try { return router(edge) } finally { input.verify() } }
}
