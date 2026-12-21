import { nodeBodiesOverlap, onShapeOutline, rubricSegmentIsDiagonal, labelRouteRelation, hasUnexplainedRouteBends } from '../../layout-rubric.ts'
import { invalidEndpointApproaches } from '../../layout/route-geometry.ts'
import type { LayoutCertificationViolation } from '../../layout/uncertified-layout.ts'
import { positionedEdgeWarningIds } from '../../shared/edge-selectors.ts'
import { routeBounds, routeMissesShapeBox, segmentThroughShape } from '../../shape-footprint-crossing.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { indistinctGeometryPairs } from '../../layout/route-marker-clearance.ts'
import { assignTerminalRoster } from '../../layout/terminal-assignment.ts'
import { readRouteLaneInputs, readRouteLayoutInputs } from '../graph/route/model.ts'

export interface GraphLayoutCheck {
  readonly status: 'failed' | 'unverified'
  readonly geometry: Readonly<{ identity: symbol; revision: number }>
  readonly violations: readonly LayoutCertificationViolation[]
  /** Only these actual hard predicates were inspected, never a whole rubric. */
  readonly metrics: Readonly<{ nodeOverlaps: number; offOutlineEndpoints: number; endpointApproaches: number; edgeThroughNode: number; diagonalSegments: number; labelOffRoute: number; unexplainedBends: number; indistinctOccurrences: number }>
  readonly checks: Readonly<{ operations: number; maxOperations: number; nodePairs: number; endpoints: number; routeNodeCandidates: number; segments: number; diagonalChecks: number; labels: number; unverifiedLabels: number; claimChecks: number; unverifiedClaims: number; occurrences: 'complete' | 'unverified'; exhausted: boolean }>
  readonly limitations: readonly string[]
}

/** Numeric final-geometry slice. Source shape/occurrence custody comes only
 * from the actual RouteStorage constructor; geometry is read from live slabs.
 * It cannot certify the complete layout, paint, SVG or terminal output.
 */
export function certifyGraphLayout(storage: unknown, options: { readonly maxOperations?: number } = {}): GraphLayoutCheck {
  const input = readRouteLayoutInputs(storage), geometry = input.geometry, revision = geometry.revision
  const maxOperations = options.maxOperations ?? 100_000
  if (!Number.isSafeInteger(maxOperations) || maxOperations < 0) throw new RangeError('Layout check allowance must be a nonnegative safe integer')
  let operations = 0, exhausted = false, nodePairs = 0, endpoints = 0, nodeOverlaps = 0, offOutlineEndpoints = 0, endpointApproaches = 0, edgeThroughNode = 0, routeNodeCandidates = 0, segments = 0, diagonalSegments = 0, diagonalChecks = 0, labelOffRoute = 0, labels = 0, unverifiedLabels = 0, unexplainedBends = 0, claimChecks = 0, unverifiedClaims = 0, indistinctOccurrences = 0
  let occurrences: 'complete' | 'unverified' = 'unverified'
  const violations: LayoutCertificationViolation[] = []
  const work = (): boolean => { if (operations >= maxOperations) { exhausted = true; return false }; operations++; return true }
  const issue = (kind: string, targets: readonly string[], detail: string): void => { violations.push(Object.freeze({ kind, targets: Object.freeze([...targets]), detail })) }
  // Recompute x+width exactly as the old rubric does; authoritative slab right
  // edges are useful for queries but must not change its narrow arithmetic.
  const box = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]! })
  const point = (at: number) => ({ x: geometry.points.x[at]!, y: geometry.points.y[at]! })
  const nodeByBox = new Map(input.nodes.map((node, at) => [node.box, at])), nodeByOwner = new Map(input.nodes.map(node => [node.owner, node]))
  // The rubric recomputes opposite edges; the index preserves supplied six-
  // field rectangles. Either sum may round differently, on different nodes
  // and axes. In that case no direction of indexed queries is a safe filter.
  let pairFallback = false
  for (const node of input.nodes) {
    if (!work()) break
    const a = box(node.box)
    if (a.x + a.width !== geometry.boxes.right[node.box] || a.y + a.height !== geometry.boxes.bottom[node.box]) pairFallback = true
  }
  const inspectPair = (at: number, other: number): void => {
    const a = input.nodes[at]!, b = input.nodes[other]!
    nodePairs++
    if (nodeBodiesOverlap(box(a.box), box(b.box))) {
      nodeOverlaps++
      issue('nodeOverlaps', [a.source.id, b.source.id], `${a.source.id} overlaps ${b.source.id}`)
    }
  }
  if (!exhausted) for (const [at, node] of input.nodes.entries()) {
    if (!work()) break
    if (pairFallback) {
      for (let other = at + 1; other < input.nodes.length; other++) {
        if (!work()) break
        inspectPair(at, other)
      }
    } else {
      const a = box(node.box)
      for (const ref of input.index.query(rectangleFromSize(a.x, a.y, a.width, a.height), 'interior')) {
        if (!work()) break
        const other = ref.kind === 'box' ? nodeByBox.get(ref.index) : undefined
        if (other !== undefined && other > at) inspectPair(at, other)
      }
    }
    if (exhausted) break
  }
  const warnings = positionedEdgeWarningIds(input.edges.map(edge => edge.presentation))
  for (const edge of input.edges) {
    if (!work()) break
    const start = geometry.paths.pointStart[edge.path]!, count = geometry.paths.pointCount[edge.path]!, points: { x: number; y: number }[] = []
    for (let at = start; at < start + count; at++) { if (!work()) break; points.push(point(at)) }
    if (exhausted) break
    const source = nodeByOwner.get(edge.from), target = nodeByOwner.get(edge.to), id = `${edge.presentation.source}->${edge.presentation.target}`, warning = warnings.get(edge.presentation)!
    const shape = (node: NonNullable<typeof source>) => ({ ...box(node.box), shape: node.source.shape, semanticShape: node.source.semanticShape, borders: node.source.borders, inlineStyle: node.inlineStyle })
    // Source hard mismatch uses raw point count, including invisible and
    // collinear paths. A producer claim is metadata, never bundle authority.
    if (!work()) break
    const bends = Math.max(0, points.length - 2)
    if (bends > 0) {
      claimChecks++
      let claim: unknown, available = true
      try { claim = edge.routeCertificate } catch {
        // Optional claim admission can reject a descriptor without invalidating
        // the six geometric predicates. Recheck the SAME private occurrence,
        // all source/storage associations and geometry before accepting unknown.
        const validated = readRouteLayoutInputs(storage)
        void edge.label
        if (validated.geometry !== geometry || validated.geometry.identity !== geometry.identity || geometry.revision !== revision) throw new TypeError('Layout geometry changed during certification')
        available = false
      }
      let known = available && claim === undefined, invariant: 'straight' | undefined
      if (available && claim !== null && typeof claim === 'object') {
        let at: object | null = claim
        const seen = new Set<object>()
        while (at !== null) {
          if (seen.has(at) || !work()) break
          seen.add(at)
          const field = Object.getOwnPropertyDescriptor(at, 'invariant')
          if (field) {
            if ('value' in field) { known = true; invariant = field.value === 'straight' ? 'straight' : undefined }
            break
          }
          if (!work()) break
          at = Object.getPrototypeOf(at)
          if (at === null) known = true
        }
      }
      if (!known) unverifiedClaims++
      else if (hasUnexplainedRouteBends(bends, invariant)) {
        unexplainedBends += bends
        issue('unexplainedBends', [warning], `${id} certified straight with ${bends} bends`)
      }
    }
    if (exhausted) break
    // The hard diagonal rule has no style, shape or certificate exemption.
    // Count every actual consecutive segment, rather than only the first hit.
    for (let segment = 1; segment < points.length; segment++) {
      if (!work()) break
      diagonalChecks++
      if (rubricSegmentIsDiagonal(points[segment - 1]!, points[segment]!)) {
        diagonalSegments++
        issue('diagonalSegments', [warning], `${id} segment ${segment}`)
      }
    }
    if (exhausted) break
    // Old off-outline checks include invisible edges. Only the approach audit
    // excludes them. A group owner is not silently promoted to a node outline.
    for (const [node, end, name] of [[source, points[0], 'source'], [target, points.at(-1), 'target']] as const) {
      if (!node) continue
      if (!work()) break
      endpoints++
      if (!end || !onShapeOutline(shape(node), end)) {
        offOutlineEndpoints++
        issue('offOutlineEndpoints', [warning, node.source.id], end ? `${id} ${name} on ${node.source.id}(${node.source.shape}) at (${end.x.toFixed(1)},${end.y.toFixed(1)})` : `${id} missing ${name} endpoint on ${node.source.id}`)
      }
    }
    if (exhausted) break
    if (edge.presentation.style !== 'invisible' && work()) {
      const invalid = invalidEndpointApproaches({ points }, source && shape(source), target && shape(target))
      if (invalid) { endpointApproaches += invalid; issue('endpointApproaches', [warning], `${id}: ${invalid} inward or tangent exact endpoint shaft(s)`) }
    }
    if (exhausted) break
    if (edge.presentation.label) {
      if (!work()) break
      labels++
      const anchor = edge.label, block = edge.labelBlock, lineWidth = input.lineWidth
      if (anchor === undefined || !block || lineWidth === undefined || points.length < 2) unverifiedLabels++
      else {
        const relation = labelRouteRelation({ source: edge.presentation.source, target: edge.presentation.target, points, labelPosition: point(anchor), style: edge.presentation.style,
          ...(edge.inlineStrokeWidth !== undefined ? { inlineStyle: { 'stroke-width': edge.inlineStrokeWidth } } : {}) }, block, { lineWidth }, work)
        if (!relation) unverifiedLabels++
        else if (relation.best > relation.allow && !relation.beside) {
          labelOffRoute++
          issue('labelOffRoute', [warning], `${id} label ${relation.best.toFixed(1)}px from its route (allowed ${relation.allow.toFixed(1)})`)
        }
      }
    }
    if (exhausted) break
    if (points.length < 2) continue
    const bounds = routeBounds(points), candidates = new Set<number>()
    if (pairFallback) {
      for (let at = 0; at < input.nodes.length; at++) candidates.add(at)
    } else {
      for (const ref of input.index.query(bounds, 'interior')) {
        if (!work()) break
        const at = ref.kind === 'box' ? nodeByBox.get(ref.index) : undefined
        if (at !== undefined) candidates.add(at)
      }
    }
    if (exhausted) break
    // Preserve the old node roster and first-hit segment order, including
    // invisible edges. An ancestor or shared paint owner is not an exemption.
    for (const at of [...candidates].sort((a, b) => a - b)) {
      if (!work()) break
      routeNodeCandidates++
      const node = input.nodes[at]!, body = shape(node)
      if (node.source.id === edge.presentation.source || node.source.id === edge.presentation.target || routeMissesShapeBox(bounds, body)) continue
      for (let segment = 1; segment < points.length; segment++) {
        if (!work()) break
        segments++
        if (segmentThroughShape(points[segment - 1]!, points[segment]!, body)) {
          edgeThroughNode++
          issue('edgeThroughNode', [warning, node.source.id], `${id} segment ${segment} through ${node.source.id}`)
          break
        }
      }
      if (exhausted) break
    }
    if (exhausted) break
  }
  // This separate full-G3 obligation is deliberately absent from source14's
  // withSoftMetrics=false allowance. Complete source presentation custody is
  // required; ordinary endpoint IDs or claims cannot authorize sharing.
  if (!exhausted) {
    let lane: ReturnType<typeof readRouteLaneInputs> | undefined
    try { lane = readRouteLaneInputs(storage) } catch {
      const validated = readRouteLayoutInputs(storage)
      for (const edge of input.edges) void edge.label
      if (validated.geometry !== geometry || geometry.revision !== revision) throw new TypeError('Layout geometry changed during certification')
    }
    if (lane) {
      const completeInput = lane
      const abort = Object.freeze({}), visit = (): void => { if (!work()) throw abort }
      try {
        const members: number[] = []
        for (let at = 0; at < completeInput.edges.length; at++) { visit(); members.push(at) }
        const data = (at: number) => completeInput.edges[at]!.presentation
        const points = (at: number) => {
          const row = completeInput.edges[at]!, start = geometry.paths.pointStart[row.path]!, count = geometry.paths.pointCount[row.path]!, route: { x: number; y: number }[] = []
          for (let offset = 0; offset < count; offset++) { visit(); route.push(point(start + offset)) }
          return route
        }
        // Never reuse a planner whose lazy index may have been interrupted.
        const terminals = assignTerminalRoster(members, data, visit)
        indistinctGeometryPairs(members, data, points, terminals, { work: visit, completed(pair) {
          const a = data(pair.a), b = data(pair.b), name = (edge: typeof a) => `${edge.source}->${edge.target}${edge.label ? ` "${edge.label}"` : ''}`
          indistinctOccurrences++
          issue('indistinctOccurrences', [`${a.source}->${a.target}`, `${b.source}->${b.target}`], `${name(a)} and ${name(b)} ${pair.reason === 'twin' ? 'share one complete route' : 'share one arrowhead that cannot stand for both'}`)
        } })
        occurrences = 'complete'
      } catch (error) { if (error !== abort) throw error }
      finally { completeInput.verify() }
    }
  }
  readRouteLayoutInputs(storage)
  if (geometry.revision !== revision) throw new TypeError('Layout geometry changed during certification')
  return Object.freeze({ status: violations.length ? 'failed' : 'unverified', geometry: Object.freeze({ identity: geometry.identity, revision }), violations: Object.freeze(violations),
    metrics: Object.freeze({ nodeOverlaps, offOutlineEndpoints, endpointApproaches, edgeThroughNode, diagonalSegments, labelOffRoute, unexplainedBends, indistinctOccurrences }), checks: Object.freeze({ operations, maxOperations, nodePairs, endpoints, routeNodeCandidates, segments, diagonalChecks, labels, unverifiedLabels, claimChecks, unverifiedClaims, occurrences, exhausted }),
    limitations: Object.freeze(['Only node body overlap, node outline endpoints, exact endpoint approaches, foreign-node polyline crossings, diagonal segments genuinely prepared label/route relations and raw straight-claim bend mismatches and completed indistinct-occurrence pairs are inspected; no passed whole-layout receipt is available.', 'Constructor, optional-claim custody admission and final private source/identity validation are mandatory outside the geometry-search allowance. The spatial index is broad phase only. Groups, complete correspondence, route/route crossings, full route obligations, labels, viewport, paint and terminal certification remain unverified.', 'Hitch coverage and the complete source14 hard violation-record total are unavailable; label container/ink obligations remain unverified; missing preparation, anchor, style or getter-free claim facts remain unverified. The unchanged source14 allowance excludes indistinct occurrences; the separate full G3 occurrence obligation is inspected only when complete custody and allowance are available.', ...(exhausted ? ['The check allowance was exhausted; unvisited obligations remain unverified.'] : [])]),
  })
}
