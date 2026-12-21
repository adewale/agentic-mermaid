import { retainConstructedGeometryRoutes, hasConstructedGeometryRoute, constructedGeometryBeforeRewrite, retainConstructedGeometryAfterRewrite, checkpointConstructedGeometry, type BundleRouteGeometry } from '../../../layout/bundle-routes.ts'
import { bindLayoutRouteEligibility } from '../../../layout/route-marker-clearance.ts'
import { routePointBends, routePointStraight } from '../../../layout-rubric.ts'
import type { GraphPlacementInputObservation } from '../../../layout-engine.ts'
import type { MermaidGraph, MermaidNode, MermaidSubgraph, PositionedEdge } from '../../../types.ts'
import type { resolveNodeInlineStyle } from '../../../color-resolver.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { createSpatialIndex } from '../../core/index.ts'
import type { GeometryCheckpoint } from '../../core/geometry.ts'
import type { DirectPlacement } from '../place/direct.ts'
import type { DensePlacementTopology } from '../place/topology.ts'
import type { graphEdgePresentation } from '../../../layout/passes/elk-edges.ts'

export type RoutingSetup = GraphPlacementInputObservation['routing']
export interface RouteNode { readonly placed: number; readonly owner: number; readonly box: number; readonly source: Readonly<MermaidNode>; readonly labelBlock: PixelTextBlock; readonly inlineStyle?: ReturnType<typeof resolveNodeInlineStyle>; readonly classNames?: readonly string[]; readonly iconFallbackBlock?: PixelTextBlock }
export interface RouteGroup { readonly placed: number; readonly owner: number; readonly box: number; readonly source: Readonly<MermaidSubgraph>; readonly labelBlock: PixelTextBlock; readonly headerHeight: number; readonly children: readonly number[]; readonly inlineStyle?: ReturnType<typeof resolveNodeInlineStyle> }
export interface RouteEdge {
  readonly sourceIndex: number
  readonly owner: number
  readonly from: number
  readonly to: number
  readonly path: number
  readonly label?: number
  readonly presentation: ReturnType<typeof graphEdgePresentation> & Pick<PositionedEdge, 'routeCertificate'>
  readonly labelBlock?: PixelTextBlock
  readonly segments: readonly number[]
}
export interface RouteCheckpoint { readonly geometry: GeometryCheckpoint; readonly start: number }

/** Geometry lives here, never behind PositionedGraph-shaped getters. Metadata
 * keeps source owners and prepared blocks separate from mutable slab rows. */
export function createRouteStorage(placement: DirectPlacement, topology: DensePlacementTopology, graph: MermaidGraph, setup: RoutingSetup) {
  const geometry = createGeometrySlab('raw-pixel', placement.identities)
  const old = placement.geometry
  for (let at = 0; at < old.boxes.owner.length; at++) geometry.appendBox({ owner: old.boxes.owner[at]!, role: old.boxes.role[at]!, x: old.boxes.x[at]! / 128, y: old.boxes.y[at]! / 128, width: old.boxes.width[at]! / 128, height: old.boxes.height[at]! / 128, right: old.boxes.right[at]! / 128, bottom: old.boxes.bottom[at]! / 128 })
  const portPoints = Object.freeze(placement.ports.map(port => geometry.appendPoint({ owner: old.points.owner[port.point]!, role: 'port', x: old.points.x[port.point]! / 128, y: old.points.y[port.point]! / 128 })))
  const index = createSpatialIndex(geometry), nodes: RouteNode[] = [], groups: RouteGroup[] = [], groupRoots: number[] = [], edges: RouteEdge[] = []
  const bundleTokens: object[] = [], bundleMembers = new Set<number>()
  const reject = (): never => { throw new TypeError('Route metadata roster is read-only') }
  const roster = <T>(values: T[]): readonly T[] => new Proxy(values, { set: reject, defineProperty: reject, deleteProperty: reject, setPrototypeOf: reject, preventExtensions: reject })
  const journal: Array<() => void> = [], frames: RouteCheckpoint[] = []
  let bends = 0, straight = 0
  const addContributions = (visible: boolean, count: number, sign: 1 | -1): void => { if (visible) { bends += sign * routePointBends(count); straight += sign * routePointStraight(count) } }
  const remember = (undo: () => void): void => { if (frames.length) journal.push(undo) }
  const box = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]!, right: geometry.boxes.right[at]!, bottom: geometry.boxes.bottom[at]! })
  const point = (at: number) => ({ x: geometry.points.x[at]!, y: geometry.points.y[at]! })
  const pathPoints = (at: number) => {
    const start = geometry.paths.pointStart[at]!, count = geometry.paths.pointCount[at]!
    return Array.from({ length: count }, (_, i) => point(start + i))
  }
  const writePath = (owner: number, values: readonly { x: number; y: number }[]): number => {
    const pointStart = geometry.points.owner.length
    for (const value of values) geometry.appendPoint({ owner, role: 'route', x: value.x, y: value.y })
    const input = { owner, pointStart, pointCount: values.length }
    return geometry.appendPath(input)
  }
  const bundleJustifiesBends = (at: number): boolean => bundleMembers.has(at) && hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path))
  const bendContribution = (at: number): number => edges[at]!.presentation.style === 'invisible' || bundleJustifiesBends(at) ? 0 : routePointBends(geometry.paths.pointCount[edges[at]!.path]!)
  const eligibility = bindLayoutRouteEligibility(geometry, setup.style)
  const storage = {
    ownsLayoutInputs: (): boolean => eligibility(storage.setup.style),
    placement, topology, graph, setup, geometry, index, portPoints,
    nodes: roster(nodes), groups: roster(groups), groupRoots: roster(groupRoots), edges: roster(edges),
    box, point, pathPoints,
    get preContractMetrics() { return Object.freeze({ bends, straight }) },
    addNode(value: RouteNode): void { nodes.push(Object.freeze(value)) },
    addGroup(value: RouteGroup, parent?: number): number { const at = groups.length; groups.push(Object.freeze(value)); if (parent === undefined) groupRoots.push(at); return at },
    addEdge(value: Omit<RouteEdge, 'path' | 'label'>, points: readonly { x: number; y: number }[], label?: { x: number; y: number }): number {
      const at = edges.length, pointCount = points.length, path = writePath(value.owner, points)
      const anchor = label ? geometry.appendPoint({ owner: value.owner, role: 'text-anchor', ...label }) : undefined
      const visible = value.presentation.style !== 'invisible'
      addContributions(visible, pointCount, 1)
      remember(() => { edges.length = at; bundleTokens.length = at; bundleMembers.delete(at); addContributions(visible, pointCount, -1) })
      bundleTokens.push(Object.freeze({}))
      edges.push(Object.freeze({ ...value, path, ...(anchor !== undefined ? { label: anchor } : {}) })); return at
    },
    clearRouteCertificate(at: number): void {
      const edge = edges[at]!
      if (Object.hasOwn(edge.presentation, 'routeCertificate') && edge.presentation.routeCertificate === undefined) return
      remember(() => { edges[at] = edge })
      edges[at] = Object.freeze({ ...edge, presentation: Object.freeze({ ...edge.presentation, routeCertificate: undefined }) })
    },
    isBundled: (at: number): boolean => bundleMembers.has(at),
    hasConstructedBundle: (at: number): boolean => hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path)),
    retainBundles(values: readonly number[]): void {
      if (values.some(at => !Number.isSafeInteger(at) || at < 0 || at >= edges.length)) throw new RangeError('Unknown bundle route')
      const unique = [...new Set(values)], records = unique.map(at => checkpointConstructedGeometry(bundleTokens[at]!)), prior = unique.map(at => bundleMembers.has(at)), before = unique.reduce((sum, at) => sum + bendContribution(at), 0)
      retainConstructedGeometryRoutes(values, at => edges[at]!.presentation, at => pathPoints(edges[at]!.path), at => bundleTokens[at]!, bundleMembers)
      const delta = unique.reduce((sum, at) => sum + bendContribution(at), 0) - before
      bends += delta
      remember(() => { for (const undo of records) undo(); for (const [i, at] of unique.entries()) if (prior[i]) bundleMembers.add(at); else bundleMembers.delete(at); bends -= delta })
    },
    bundleBeforeRewrite(at: number): BundleRouteGeometry | undefined { return constructedGeometryBeforeRewrite(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path)) },
    retainBundleAfterRewrite(at: number, before: BundleRouteGeometry | undefined): void {
      const undo = checkpointConstructedGeometry(bundleTokens[at]!), oldBends = bendContribution(at)
      retainConstructedGeometryAfterRewrite(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path), before)
      const delta = bendContribution(at) - oldBends; bends += delta
      remember(() => { undo(); bends -= delta })
    },
    setRoute(at: number, values: readonly { x: number; y: number }[]): void {
      const edge = edges[at]!, count = geometry.paths.pointCount[edge.path]!, nextCount = values.length
      const beforeBends = bendContribution(at), visible = edge.presentation.style !== 'invisible'
      geometry.replacePathPoints(edge.path, edge.owner, values)
      const bendDelta = bendContribution(at) - beforeBends, straightDelta = visible ? routePointStraight(nextCount) - routePointStraight(count) : 0
      if (bendDelta || straightDelta) {
        bends += bendDelta; straight += straightDelta
        remember(() => { bends -= bendDelta; straight -= straightDelta })
      }
      // Pre-certificate bends use the existing member + current construction
      // evidence conjunction. A uniform translation retains it; an interior
      // edit loses it until an explicitly preserving rewrite renews it.
    },
    setLabel(at: number, value: { x: number; y: number } | undefined): void {
      const edge = edges[at]!
      if (value && edge.label !== undefined) { geometry.setPoint(edge.label, { owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y }); return }
      if (value && edge.label === undefined) {
        const label = geometry.appendPoint({ owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y })
        remember(() => { edges[at] = edge })
        edges[at] = Object.freeze({ ...edge, label }); return
      }
      if (!value && edge.label === undefined) return
      throw new Error('Label removal requires active primitive storage')
    },
    translateBox(at: number, dx: number, dy: number): void {
      const before = box(at)
      geometry.setBox(at, { owner: geometry.boxes.owner[at]!, role: geometry.boxes.role[at]!, ...before, x: before.x + dx, y: before.y + dy, right: before.right + dx, bottom: before.bottom + dy })
    },
    checkpoint(): RouteCheckpoint { const frame = { geometry: geometry.checkpoint(), start: journal.length }; frames.push(frame); return frame },
    commit(frame: RouteCheckpoint): void { if (frames.at(-1) !== frame) throw new Error('Route checkpoint must close in LIFO order'); geometry.commit(frame.geometry); frames.pop(); if (!frames.length) journal.length = 0 },
    rollback(frame: RouteCheckpoint): void { if (frames.at(-1) !== frame) throw new Error('Route checkpoint must close in LIFO order'); geometry.rollback(frame.geometry); frames.pop(); for (let at = journal.length - 1; at >= frame.start; at--) journal[at]!(); journal.length = frame.start },
  }
  return storage
}
export type RouteStorage = ReturnType<typeof createRouteStorage>
