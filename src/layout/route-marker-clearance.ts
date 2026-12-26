import { graphEdgeMarkerPaintRegions, type GraphRouteInput } from '../graph-connectors.ts'
import { routeScratch, withRouteScratch } from './route-scratch.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import type { Point, PositionedEdge, RouteBlocker } from '../types.ts'
import { recordRevision, sameRevision, type RecordRevision } from '../shared/record-revision.ts'
import type { LabelMetricsStyle, LaneContext } from './route-geometry.ts'
import { terminalAssignment, type TerminalAssignment, type TerminalPresentation } from './terminal-assignment.ts'

type MarkerRegion = ReturnType<typeof graphEdgeMarkerPaintRegions>[number]

function markerView(edge: GraphRouteInput, style: LabelMetricsStyle, includeHull = true): { regions: MarkerRegion[]; points: Point[]; directional: boolean } {
  const points = edge.points.map(point => ({ x: Number(formatSvgNumber(point.x)), y: Number(formatSvgNumber(point.y)) }))
  const multiple = edge.style === 'thick' ? 2 : 1
  const lineWidth = Number(formatSvgNumber((style.lineWidth ?? 1) * multiple)) / multiple
  const writtenStyle = { ...style, lineWidth }
  const directional = !edge.curve && !(style.edgeBendRadius && style.edgeBendRadius > 0)
  if (directional) return { regions: graphEdgeMarkerPaintRegions({ ...edge, points }, writtenStyle, includeHull), points, directional }
  // A rounded/cubic control can round independently of its endpoint. Keep an
  // orientation-independent complete envelope rather than infer its served
  // tangent from the raw polyline. This is only a rejection guard.
  const regions = graphEdgeMarkerPaintRegions(edge, writtenStyle, includeHull).map(region => {
    const anchor = region.position === 'start' ? points[0]! : points.at(-1)!
    const box = region.bounds
    if (!box) return { ...region, anchor }
    const radius = Math.max(...[box.x, box.right].flatMap(x => [box.y, box.bottom].map(y => Math.hypot(x - region.anchor.x, y - region.anchor.y))))
    return { ...region, anchor, bounds: rectangleFromEdges(anchor.x - radius, anchor.y - radius, anchor.x + radius, anchor.y + radius) }
  })
  return { regions, points, directional }
}

/** Complete written marker supports for optional placement admission. Share
 * the same width/endpoint projection and curved orientation envelope used by
 * route preference guards, rather than preparing a second marker view. */
export function routeMarkerPaintRegions(edge: GraphRouteInput, style: LabelMetricsStyle): MarkerRegion[] | undefined {
  if (edge.style === 'invisible' || !edge.hasArrowStart && !edge.hasArrowEnd) return []
  if (!mappingKnown(edge, style)) return undefined
  const { regions } = markerView(edge, style)
  return regions.length === Number(Boolean(edge.hasArrowStart)) + Number(Boolean(edge.hasArrowEnd)) && regions.every(measured) ? regions : undefined
}

function mappingKnown(edge: GraphRouteInput, style: LabelMetricsStyle): boolean {
  if (!edge.points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) return false
  if (style.edgeBendRadius !== undefined && !(Number.isFinite(style.edgeBendRadius) && style.edgeBendRadius >= 0)) return false
  // Authored widths select fixed user-space marker resources. Otherwise SVG
  // markerUnits scales both geometry and stroke by the actual carrier width.
  const width = (style.lineWidth ?? 1) * (edge.style === 'thick' ? 2 : 1)
  return !!edge.inlineStyle?.['stroke-width'] || Number.isFinite(width) && width > 0
}

function measured(marker: MarkerRegion): boolean {
  const box = marker.bounds
  return !!box && [box.x, box.y, box.right, box.bottom].every(Number.isFinite) && box.x <= box.right && box.y <= box.bottom
}

function sameEndpointRay(before: readonly Point[], after: readonly Point[], position: MarkerRegion['position']): boolean {
  if (position === 'mid') return false
  const anchor = (points: readonly Point[]) => position === 'start' ? points[0] : points.at(-1)
  const a = anchor(before), b = anchor(after)
  if (!a || !b || a.x !== b.x || a.y !== b.y) return false
  const neighbor = (points: readonly Point[]): Point | undefined => {
    for (let i = 1; i < points.length; i++) {
      const p = points[position === 'start' ? i : points.length - i - 1]!
      if (p.x !== a.x || p.y !== a.y) return p
    }
    return undefined
  }
  const p = neighbor(before), q = neighbor(after)
  if (!p || !q) return false
  if (p.x === q.x && p.y === q.y) return true
  if (a.x !== p.x && a.y !== p.y || a.x !== q.x && a.y !== q.y) return false
  return Math.sign(p.x - a.x) === Math.sign(q.x - a.x) && Math.sign(p.y - a.y) === Math.sign(q.y - a.y)
}

/** Read the two written terminal rays without materializing marker resources,
 * hulls or the interior of either polyline. Cardinal equal rays paint the same
 * resource at the same angle; unknown or curved mappings keep the full proof. */
function sameWrittenEndpointRay(before: readonly Point[], after: readonly Point[], start: boolean): boolean {
  const terminal = (points: readonly Point[]) => {
    const anchor = points[start ? 0 : points.length - 1]
    if (!anchor) return undefined
    const x = Number(formatSvgNumber(anchor.x)), y = Number(formatSvgNumber(anchor.y))
    for (let i = 1; i < points.length; i++) {
      const point = points[start ? i : points.length - i - 1]!
      const dx = Number(formatSvgNumber(point.x)) - x, dy = Number(formatSvgNumber(point.y)) - y
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(Math.hypot(dx, dy))) return undefined
      if (dx || dy) return { x, y, dx, dy }
    }
    return undefined
  }
  const a = terminal(before), b = terminal(after)
  return !!a && !!b && a.x === b.x && a.y === b.y && !(a.dx && a.dy) && !(b.dx && b.dy)
    && Math.sign(a.dx) === Math.sign(b.dx) && Math.sign(a.dy) === Math.sign(b.dy)
}

/** A rounded orthogonal route paints its endpoint marker along its final
 * straight segment; the corners before it never reach the marker's tangent. */
function sameTerminalSegment(before: readonly Point[], after: readonly Point[], position: MarkerRegion['position']): boolean {
  if (position === 'mid' || before.length < 2 || after.length < 2) return false
  const pick = (points: readonly Point[]): readonly [Point, Point] => position === 'start' ? [points[0]!, points[1]!] : [points.at(-1)!, points.at(-2)!]
  const [a, b] = pick(before), [c, d] = pick(after)
  return a.x === c.x && a.y === c.y && b.x === d.x && b.y === d.y
}

function separated(a: MarkerRegion, b: MarkerRegion): boolean {
  const x = a.bounds, y = b.bounds
  if (!x || !y || !measured(a) || !measured(b)) return false
  const values = [x.x, x.y, x.right, x.bottom, y.x, y.y, y.right, y.bottom]
  if (!values.every(Number.isFinite)) return false
  // Reject close arithmetic/serialization uncertainty; never enlarge a clear
  // gap. These are conservative complete stroke/cap/viewport envelopes.
  const error = values.reduce((sum, value) => sum + Math.abs(value), 0) * 1e-10 + 1e-9
  return Number.isFinite(error) && (x.right + error < y.x || y.right + error < x.x || x.bottom + error < y.y || y.bottom + error < x.y)
}

/** Visible occurrence pairs the final drawing cannot tell apart: a repeated
 * occurrence drawn exactly on its twin, or one arrowhead standing for arrivals
 * the terminal assignment does not let share it. */
export function indistinctOccurrencePairs(edges: readonly PositionedEdge[]): Array<{ a: PositionedEdge; b: PositionedEdge; reason: 'twin' | 'arrowhead' }> {
  return indistinctGeometryPairs(edges, edge => edge, edge => edge.points, terminalAssignment(edges))
}

export interface IndistinctPair<Edge> { a: Edge; b: Edge; reason: 'twin' | 'arrowhead' }
/** Optional bounded-audit visits; completed is called only after the whole
 * pair decision. A throwing work observer never publishes a partial pair. */
export interface IndistinctAudit<Edge> { work?: () => void; completed?: (pair: IndistinctPair<Edge>) => void }

/** The existing occurrence predicate over explicit roster handles. */
export function indistinctGeometryPairs<Edge>(edges: readonly Edge[], data: (edge: Edge) => TerminalPresentation, points: (edge: Edge) => readonly Point[], terminals: TerminalAssignment<Edge>, audit?: IndistinctAudit<Edge>): Array<IndistinctPair<Edge>> {
  const byTarget = new Map<string, Edge[]>()
  for (const edge of edges) {
    audit?.work?.()
    const value = data(edge)
    if (value.style === 'invisible' || value.source === value.target || points(edge).length < 2) continue
    const group = byTarget.get(value.target)
    if (group) group.push(edge)
    else byTarget.set(value.target, [edge])
  }
  const near = (p: Point, q: Point) => Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5
  const pairs: Array<IndistinctPair<Edge>> = []
  const complete = (a: Edge, b: Edge, reason: IndistinctPair<Edge>['reason']): void => {
    const pair = { a, b, reason }; pairs.push(pair); audit?.completed?.(pair)
  }
  for (const group of byTarget.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
    audit?.work?.()
    const a = group[i]!, b = group[j]!, ap = points(a), bp = points(b)
    if (data(a).source === data(b).source && ap.length === bp.length && ap.every((point, k) => { audit?.work?.(); return near(point, bp[k]!) })) complete(a, b, 'twin')
    else if (data(a).hasArrowEnd && data(b).hasArrowEnd && near(ap.at(-1)!, bp.at(-1)!) && !terminals.shares(a, b, 'end')) complete(a, b, 'arrowhead')
  }
  return pairs
}

type MarkerView = ReturnType<typeof markerView>
interface MarkerIndexEntry { known: boolean; view: MarkerView; first: number; order: number }
interface MarkerPeerIndex<Entry> { replace(entry: Entry): void; query(bounds: Rectangle): Entry[] }
interface PeerView { peer: PositionedEdge; view: MarkerView; known: boolean; order: number }
// The projection used by graphEdgeMarkerPaintRegions and mappingKnown.
// Keep the actual coordinates too: a shallow-frozen array can still contain
// mutable points. Terminal-sharing and blocker identity are read live below.
function markerRevision(edge: PositionedEdge) {
  const xy: number[] = []
  for (const p of edge.points) xy.push(p.x, p.y)
  return { xy, style: edge.style, curve: edge.curve, start: edge.hasArrowStart, end: edge.hasArrowEnd,
    startMarker: edge.startMarker, endMarker: edge.endMarker, stroke: edge.inlineStyle?.stroke, width: edge.inlineStyle?.['stroke-width'] }
}
function sameMarker(revision: ReturnType<typeof markerRevision>, edge: PositionedEdge): boolean {
  if (revision.style !== edge.style || revision.curve !== edge.curve || revision.start !== edge.hasArrowStart
    || revision.end !== edge.hasArrowEnd || revision.startMarker !== edge.startMarker || revision.endMarker !== edge.endMarker
    || revision.stroke !== edge.inlineStyle?.stroke || revision.width !== edge.inlineStyle?.['stroke-width']
    || revision.xy.length !== edge.points.length * 2) return false
  for (let i = 0; i < edge.points.length; i++) {
    const p = edge.points[i]!
    if (!Object.is(revision.xy[2 * i], p.x) || !Object.is(revision.xy[2 * i + 1], p.y)) return false
  }
  return true
}
interface RetainedPeer extends PeerView { revision: ReturnType<typeof markerRevision>; first: number }
interface MarkerPeers {
  entries: RetainedPeer[]
  index?: MarkerPeerIndex<RetainedPeer>
  layoutStyle?: LabelMetricsStyle
  style?: RecordRevision
}
let markerExecutions: WeakMap<object, MarkerPeers> | undefined

/** Geometry reuse belongs to one synchronous layout, never to caller identity.
 * Nested layouts restore their parent's index even when a producer throws. */
export function withRouteMarkerCache<T>(run: () => T): T {
  return withRouteScratch(() => {
    const previous = markerExecutions
    markerExecutions = new WeakMap()
    try { return run() } finally { markerExecutions = previous }
  })
}

/** Bind genuinely request-owned geometry to this exact live execution.
 * An escaped binding, nested execution or changed style/profile cannot reuse
 * the parent's admission eligibility. Raw calls outside a scope stay false. */
export function bindLayoutRouteEligibility(owner: object, style: LabelMetricsStyle): (currentStyle: LabelMetricsStyle) => boolean {
  const execution = markerExecutions
  execution?.set(owner, { entries: [], layoutStyle: style })
  return currentStyle => execution !== undefined && markerExecutions === execution && currentStyle === style && ownsLayoutRouteOwner(owner, currentStyle)
}

function ownsLayoutRouteOwner(owner: object, style: LabelMetricsStyle): boolean {
  const ownedStyle = markerExecutions?.get(owner)?.layoutStyle
  return ownedStyle !== undefined && ownedStyle === style && !customTextMeasurementActive()
}

/** Geometry consumers can reuse reads only inside their own write-free
 * interval on this roster and style. Host measurements keep live geometry. */
export function ownsLayoutRouteInputs(peers: readonly unknown[], style: LabelMetricsStyle): boolean {
  return ownsLayoutRouteOwner(peers, style)
}

// The broad phase must include the arithmetic uncertainty used by separated().
// Expanding both operands by their own coordinate contribution is conservative.
function markerQueryBounds(bounds: Rectangle): Rectangle | undefined {
  const error = (Math.abs(bounds.x) + Math.abs(bounds.right) + Math.abs(bounds.y) + Math.abs(bounds.bottom)) * 4e-10 + 4e-9
  const expanded = inflateRectangle(bounds, error)
  return [expanded.x, expanded.y, expanded.right, expanded.bottom].every(Number.isFinite) ? expanded : undefined
}

// Each occurrence has its own leaf. Unknown mappings and unmeasured
// occurrences are always candidates, even when their other end is remote.
const UNCERTAIN = rectangleFromEdges(-Infinity, -Infinity, Infinity, Infinity)
function slots(entry: Pick<MarkerIndexEntry, 'known' | 'view'>): number {
  return entry.known ? entry.view.regions.length : 1
}
function markerBounds(entry: Pick<MarkerIndexEntry, 'known' | 'view'>, slot: number): Rectangle {
  const region = entry.view.regions[slot]
  return region && measured(region) ? markerQueryBounds(region.bounds!) ?? UNCERTAIN : UNCERTAIN
}

function markerIndex<Entry extends MarkerIndexEntry>(entries: Entry[]): MarkerPeerIndex<Entry> {
  const owners: number[] = []
  for (const entry of entries) {
    entry.first = owners.length
    for (let j = 0; j < slots(entry); j++) owners.push(entry.order)
  }
  const tree = packedBounds(owners.length, i => {
    const entry = entries[owners[i]!]!
    return markerBounds(entry, i - entry.first)
  }, true)
  const leaves = routeScratch(Uint32Array, owners.length)
  for (let i = 0; i < owners.length; i++) leaves[tree.order[i]!] = owners.length + i
  return {
    replace(entry: Entry) {
      for (let j = 0; j < slots(entry); j++) tree.replace(leaves[entry.first + j]!, markerBounds(entry, j))
    },
    query(bounds: Rectangle): Entry[] {
      const expanded = markerQueryBounds(bounds)
      if (!expanded) return entries
      const found = new Set<Entry>()
      for (const i of tree.query(expanded)) found.add(entries[owners[i]!]!)
      return [...found].sort((a, b) => a.order - b.order)
    },
  }
}

function indexedMarkerPeers(peers: readonly PositionedEdge[], style: LabelMetricsStyle): MarkerPeerIndex<RetainedPeer> | undefined {
  if (!ownsLayoutRouteInputs(peers, style)) return undefined
  const retained = markerExecutions!.get(peers)!
  const sameStyle = retained.style !== undefined && sameRevision(retained.style, style)
  if (!sameStyle || retained.entries.length !== peers.length) retained.index = undefined
  const refresh = (order: number) => {
    const peer = peers[order]!
    const prior = retained.entries[order]
    if (sameStyle && prior?.peer === peer && sameMarker(prior.revision, peer)) return
    const visible = peer.style !== 'invisible' && !!(peer.hasArrowStart || peer.hasArrowEnd)
    const known = !visible || mappingKnown(peer, style)
    const view = visible && known ? markerView(peer, style, false) : { regions: [], points: [], directional: false }
    const entry = { peer, order, revision: markerRevision(peer), known, view, first: prior?.first ?? 0 }
    retained.entries[order] = entry
    // A changed occurrence count shifts the following leaf ranges. A
    // replacement at the same ordinal keeps its range after validation.
    if (prior && slots(prior) === slots(entry)) retained.index?.replace(entry)
    else retained.index = undefined
  }
  for (let order = 0; order < peers.length; order++) refresh(order)
  retained.entries.length = peers.length
  retained.index ??= markerIndex(retained.entries)
  if (!sameStyle) retained.style = recordRevision(style)
  return retained.index
}

/** Optional endpoint-centering candidates may not discard reserved marker
 * seats. Refresh peer geometry from live routes; never cache acceptance decisions.
 * Unchanged endpoint occurrences keep their existing proof/status, while a
 * changed one must separate from ALL peers and its staged opposite marker. */
export function laneMarkerBlocker(ctx: LaneContext, edge: PositionedEdge, points: readonly Point[], peerOwner: PositionedEdge = edge): RouteBlocker | undefined {
  return checkMarkers(edge, points, ctx.edges, ctx.style, peerOwner)
}

export function routeCandidateMarkerBlocker(edge: PositionedEdge, points: readonly Point[], peers: readonly PositionedEdge[], style: LabelMetricsStyle, peerOwner: PositionedEdge = edge): RouteBlocker | undefined {
  return checkMarkers(edge, points, peers, style, peerOwner)
}

type MarkerGeometry = GraphRouteInput & Pick<PositionedEdge, 'id' | 'source' | 'target' | 'edgeIndex'>
interface GeometryMarkerPeer<Edge> { peer: Edge; order: number; known: boolean; view?: MarkerView }
export interface GeometryMarkerPeers<Edge> {
  edges: readonly Edge[]
  geometry(edge: Edge): MarkerGeometry
  shares(a: Edge, b: Edge, end: 'start' | 'end'): boolean
  query?(bounds: Rectangle): readonly GeometryMarkerPeer<Edge>[] | undefined
}

function checkMarkers(edge: PositionedEdge, points: readonly Point[], peers: readonly PositionedEdge[], style: LabelMetricsStyle, peerOwner: PositionedEdge): RouteBlocker | undefined {
  let indexed: MarkerPeerIndex<RetainedPeer> | undefined
  return geometryCandidateMarkerBlocker(edge, edge, points, {
    edges: peers, geometry: peer => peer,
    shares: (a, b, end) => terminalAssignment(peers).shares(a, b, end),
    query(bounds) { indexed ??= indexedMarkerPeers(peers, style); return indexed?.query(bounds) },
  }, style, peerOwner)
}

/** Original endpoint-ray, glyph-sharing and complete marker predicate over
 * true route/presentation input and explicit staged peer handles. */
export function geometryCandidateMarkerBlocker<Edge>(member: Edge, edge: MarkerGeometry, points: readonly Point[], peers: GeometryMarkerPeers<Edge>, style: LabelMetricsStyle, peerOwner: Edge = member): RouteBlocker | undefined {
  if (!edge.hasArrowStart && !edge.hasArrowEnd || edge.style === 'invisible') return undefined
  const blocker = (owner: Edge, position: string, relation: string): RouteBlocker => { const value = peers.geometry(owner); return { kind: 'port', id: `${relation}:${value.id ?? `${value.source}->${value.target}[${value.edgeIndex ?? peers.edges.indexOf(owner)}]`}:${position}` } }
  if (!mappingKnown({ ...edge, points }, style)) return blocker(peerOwner, 'mapping', 'marker')
  const knownMarker = (kind: PositionedEdge['startMarker']) => kind === undefined || kind === 'arrow' || kind === 'circle' || kind === 'cross'
  if (!edge.curve && !(style.edgeBendRadius && style.edgeBendRadius > 0)
    && knownMarker(edge.startMarker) && knownMarker(edge.endMarker)
    && (!edge.hasArrowStart || sameWrittenEndpointRay(edge.points, points, true))
    && (!edge.hasArrowEnd || sameWrittenEndpointRay(edge.points, points, false))) return undefined
  const oldView = markerView(edge, style, false), newView = markerView({ ...edge, points }, style, false)
  const before = oldView.regions, after = newView.regions
  if (after.length !== Number(Boolean(edge.hasArrowStart)) + Number(Boolean(edge.hasArrowEnd))) return blocker(peerOwner, 'unmeasured', 'marker')
  for (const marker of after) {
    const old = before.find(candidate => candidate.position === marker.position)
    if (old && old.resource === marker.resource && old.repaint === marker.repaint
      && old.anchor.x === marker.anchor.x && old.anchor.y === marker.anchor.y
      && (oldView.directional && newView.directional ? sameEndpointRay(oldView.points, newView.points, marker.position)
        : edge.curve ? edge.points.length === points.length && edge.points.every((point, index) => point.x === points[index]!.x && point.y === points[index]!.y)
          : sameTerminalSegment(edge.points, points, marker.position))) continue
    if (!measured(marker)) return blocker(peerOwner, marker.position, 'marker')
    for (const opposite of after) if (opposite !== marker && !separated(marker, opposite)) return blocker(peerOwner, opposite.position, 'opposite-marker')
    const nearby = peers.query?.(marker.bounds!)
    const candidates = nearby ?? peers.edges.map((peer, order) => ({ peer, order, known: mappingKnown(peers.geometry(peer), style), view: undefined }))
    for (const entry of candidates) {
      const peer = peers.geometry(entry.peer)
      if (entry.peer === peerOwner || peer.style === 'invisible' || !peer.hasArrowStart && !peer.hasArrowEnd) continue
      if (!entry.known) return blocker(entry.peer, 'mapping', 'peer-marker')
      const peerView = entry.view ?? markerView(peer, style, false)
      for (const occurrence of peerView.regions) {
        const ownNode = marker.position === 'start' ? edge.source : edge.target
        const peerNode = occurrence.position === 'start' ? peer.source : peer.target
        // Existing Flowchart convergence may repaint one IDENTICAL glyph at
        // one physical port. Neither target identity nor color alone proves
        // this, and staged opposite occurrences above never get this rule.
        if (newView.directional && peerView.directional && measured(occurrence) && marker.position === occurrence.position
          && ownNode === peerNode && marker.resource === occurrence.resource && marker.repaint === occurrence.repaint
          && marker.anchor.x === occurrence.anchor.x && marker.anchor.y === occurrence.anchor.y
          && sameEndpointRay(newView.points, peerView.points, marker.position) && marker.position !== 'mid' && peers.shares(member, entry.peer, marker.position)) continue
        if (!separated(marker, occurrence)) return blocker(entry.peer, occurrence.position, 'peer-marker')
      }
    }
  }
  return undefined
}

export function routeCandidateMarkersClear(edge: PositionedEdge, points: readonly Point[], peers: readonly PositionedEdge[], style: LabelMetricsStyle, peerOwner: PositionedEdge = edge): boolean {
  return routeCandidateMarkerBlocker(edge, points, peers, style, peerOwner) === undefined
}

/** Request-local marker broad phase for a write-free staged proposal. Unknown
 * mappings remain candidates. Raw, escaped or nested executions take the full
 * live validation path; no acceptance decision is cached. */
export function geometryMarkerPeers<Edge>(edges: readonly Edge[], geometry: (edge: Edge) => MarkerGeometry, style: LabelMetricsStyle, owns: () => boolean, terminals: TerminalAssignment<Edge>, retained?: GeometryMarkerRetention<Edge>, sources?: GeometryMarkerSources<Edge>): GeometryMarkerPeers<Edge> {
  type Entry = MarkerIndexEntry & { peer: Edge }
  let index: MarkerPeerIndex<Entry> | undefined, revision: RecordRevision | undefined
  return { edges, geometry, shares: (a, b, end) => terminals.shares(a, b, end),
    query(bounds) {
      if (!owns()) return undefined
      if (retained && (!index || !revision || !sameRevision(revision, style))) { index = refreshRetainedMarkerPeers(retained, edges, geometry, style, sources); revision = recordRevision(style) }
      if (!index || !revision || !sameRevision(revision, style)) {
        const entries = edges.map((peer, order): Entry => {
          const value = geometry(peer), visible = value.style !== 'invisible' && !!(value.hasArrowStart || value.hasArrowEnd)
          const known = !visible || mappingKnown(value, style)
          return { peer, order, first: 0, known, view: visible && known ? markerView(value, style, false) : { regions: [], points: [], directional: false } }
        })
        index = markerIndex(entries); revision = recordRevision(style)
      }
      return index.query(bounds)
    },
  }
}

type RetainedGeometryEntry<Edge> = MarkerIndexEntry & { peer: Edge; revision: ReturnType<typeof markerRevision>; data?: object; points?: readonly Point[] }
/** The two values `geometry` is built from, for a store whose writes replace
 * them whole: an edge's metadata object and its route array. While both are
 * the same objects as at the last refresh, the entry is kept without building
 * or comparing the geometry. A store passes these only if it never changes
 * either value in place. */
export interface GeometryMarkerSources<Edge> { data(edge: Edge): object; points(edge: Edge): readonly Point[] }
/** Marker views a caller keeps across successive peer sets over one roster
 * (one per geometry revision). An entry is reused only while its peer and
 * every coordinate and marker field it was measured from are unchanged, as
 * in the layout pass's own retained index; the index is refit in place. */
export interface GeometryMarkerRetention<Edge> { entries: RetainedGeometryEntry<Edge>[]; index?: MarkerPeerIndex<RetainedGeometryEntry<Edge>>; style?: RecordRevision }

function refreshRetainedMarkerPeers<Edge>(retained: GeometryMarkerRetention<Edge>, edges: readonly Edge[], geometry: (edge: Edge) => MarkerGeometry, style: LabelMetricsStyle, sources?: GeometryMarkerSources<Edge>): MarkerPeerIndex<RetainedGeometryEntry<Edge>> {
  const sameStyle = retained.style !== undefined && sameRevision(retained.style, style)
  if (!sameStyle || retained.entries.length !== edges.length) retained.index = undefined
  for (let order = 0; order < edges.length; order++) {
    const peer = edges[order]!, prior = retained.entries[order]
    const data = sources?.data(peer), points = sources?.points(peer)
    const kept = sameStyle && prior?.peer === peer
    if (kept && sources && prior.data === data && prior.points === points) continue
    const value = geometry(peer)
    if (kept && sameMarker(prior.revision, value as PositionedEdge)) { prior.data = data; prior.points = points; continue }
    const visible = value.style !== 'invisible' && !!(value.hasArrowStart || value.hasArrowEnd)
    const known = !visible || mappingKnown(value, style)
    const view = visible && known ? markerView(value, style, false) : { regions: [], points: [], directional: false }
    const entry: RetainedGeometryEntry<Edge> = { peer, order, revision: markerRevision(value as PositionedEdge), known, view, first: prior?.first ?? 0, data, points }
    retained.entries[order] = entry
    if (prior && slots(prior) === slots(entry)) retained.index?.replace(entry)
    else retained.index = undefined
  }
  retained.entries.length = edges.length
  retained.index ??= markerIndex(retained.entries)
  if (!sameStyle) retained.style = recordRevision(style)
  return retained.index
}

/** A fixed roster of route or marker bounds. The tree occupies
 * 2N rows of four doubles. Branch i has children 2i and 2i+1. Leaves N..2N
 * follow spatial order, but their boxes stay in roster order for direct
 * access. Refit touches only the moved leaf's ancestors. */
function packedBounds(n: number, bounds: (index: number) => Rectangle, temporary: boolean, pad?: number) {
  const boxes = routeScratch(Float64Array, 8 * n, temporary)
  const order = routeScratch(Uint32Array, n, temporary)
  function write(row: number, b: Rectangle): void {
    boxes[row] = b.x; boxes[row + 1] = b.y; boxes[row + 2] = b.right; boxes[row + 3] = b.bottom
  }
  function row(i: number): number {
    return 4 * (i < n ? i : n + order[i - n]!)
  }
  function refit(i: number): void {
    const left = row(i * 2), right = row(i * 2 + 1), parent = 4 * i
    boxes[parent] = Math.min(boxes[left]!, boxes[right]!)
    boxes[parent + 1] = Math.min(boxes[left + 1]!, boxes[right + 1]!)
    boxes[parent + 2] = Math.max(boxes[left + 2]!, boxes[right + 2]!)
    boxes[parent + 3] = Math.max(boxes[left + 3]!, boxes[right + 3]!)
  }
  for (let i = 0; i < n; i++) {
    order[i] = i
    write(4 * (n + i), bounds(i))
  }
  // Sort-tile-recursive packing in two dimensions. Sort once per axis,
  // without allocating child arrays or sorting again on a route change.
  const stripe = Math.ceil(Math.sqrt(n))
  order.sort((a, b) => boxes[4 * (n + a)]! - boxes[4 * (n + b)]!)
  for (let i = 0; i < n; i += stripe) {
    order.subarray(i, i + stripe).sort((a, b) => boxes[4 * (n + a) + 1]! - boxes[4 * (n + b) + 1]!)
  }
  for (let i = n - 1; i > 0; i--) refit(i)
  function replace(leaf: number, box: Rectangle): void {
    write(row(leaf), box)
    for (let parent = Math.floor(leaf / 2); parent; parent = Math.floor(parent / 2)) refit(parent)
  }
  function read(leaf: number): Rectangle {
    const offset = row(leaf)
    return rectangleFromEdges(boxes[offset]!, boxes[offset + 1]!, boxes[offset + 2]!, boxes[offset + 3]!)
  }
  function near(offset: number, b: Rectangle): boolean {
    // Marker bounds already include their numerical tolerance. Keep their
    // strict overlap distinct from the inclusive route proximity test.
    if (pad === undefined) return boxes[offset]! < b.right && boxes[offset + 2]! > b.x
      && boxes[offset + 1]! < b.bottom && boxes[offset + 3]! > b.y
    return boxes[offset]! <= b.right + pad && boxes[offset + 2]! + pad >= b.x
      && boxes[offset + 1]! <= b.bottom + pad && boxes[offset + 3]! + pad >= b.y
  }
  function query(before: Rectangle, after?: Rectangle): number[] {
    const hits: number[] = []
    function visit(i: number): void {
      const offset = row(i)
      if (!near(offset, before) && !(after && near(offset, after))) return
      if (i >= n) hits.push(order[i - n]!)
      else { visit(i * 2); visit(i * 2 + 1) }
    }
    if (n) visit(1)
    return hits
  }
  return { order, replace, read, query }
}
