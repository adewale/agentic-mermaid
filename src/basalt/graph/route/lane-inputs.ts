import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import type { Direction, MermaidGraph, Point, PositionedGroup, RouteCertificate, RouteClass } from '../../../types.ts'
import { liveBoxViews, routeNodeShape } from './data.ts'
import type { ShapeRoutingInput } from '../../../shape-outline.ts'
import { classifyRoutes } from '../../../layout/route-classification.ts'
import type { LabelMetricsStyle } from '../../../layout/route-geometry.ts'
import { type PixelTextBlock } from '../../../shared/prepared-text.ts'
import type { RouteCheckpoint, RouteEdge, RouteGroup, RouteLayoutEdge, RouteLayoutInputs, RouteLayoutNode, RouteNode } from './model.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'

import type { BundleRouteGeometry } from '../../../layout/bundle-routes.ts'

/** Operations on the request-owned route data. */
export interface RouteProducerAccess {
  /** Bound to the constructor's genuine working contraction; no caller flag. */
  publishJunctionExpansion(): void
  setRoute(at: number, values: readonly Point[]): void
  setLabel(at: number, value: Point | undefined): void
  setRouteCertificate(at: number, certificate: RouteCertificate): void
  clearRouteCertificate(at: number): void
  bundleBeforeRewrite(at: number): BundleRouteGeometry | undefined
  retainBundleAfterRewrite(at: number, before: BundleRouteGeometry | undefined): void
  beginSourceValueCopy(): { publish(pointsChanged: (at: number) => boolean, labelChanged: (at: number) => boolean): void }
  captureSourceAnchorDecisions(): () => void
  /** Source12/13's points-only private copy, read with its caller's input
   * eligibility. Nothing is published outside this synchronous scope,
   * including on failure. */
  withPointCopy<T>(run: () => T, stage?: () => void): T
  checkpoint(): RouteCheckpoint
  commit(frame: RouteCheckpoint): void
  rollback(frame: RouteCheckpoint): void
}

export interface RouteLaneGroup {
  readonly owner: number
  readonly box: number
  readonly id: string
  readonly headerHeight: number
  readonly labelBlock: PixelTextBlock
  readonly concurrencyRegion?: true
  readonly children: readonly number[]
  /** Actual pre-pipeline metadata projection, including inherited data/absence. */
  readonly nodeIds?: readonly string[]
  readonly sideHeader?: PositionedGroup['sideHeader']
  readonly inlineStyle?: Readonly<Record<string, string>>
}
export interface RouteLaneNode extends RouteLayoutNode { readonly labelBlock?: PixelTextBlock }
export interface RouteLaneEdge extends RouteLayoutEdge { readonly presentation: Readonly<RouteEdge['presentation']> }
/** Authenticated facts for the actual lane producer/auditor. Geometry and
 * claims stay live; these rows contain only metadata and primitive handles. */
export interface RouteLaneInputs extends Omit<RouteLayoutInputs, 'edges' | 'nodes'> {
  readonly nodes: readonly RouteLaneNode[]
  readonly edges: readonly RouteLaneEdge[]
  readonly groups: readonly RouteLaneGroup[]
  readonly groupRoots: readonly number[]
  /** Live routing shapes of the node rows, and of the group rows as route ends. */
  nodeShape(at: number): ReturnType<typeof routeNodeShape>
  groupShape(at: number): ShapeRoutingInput
  readonly style: Readonly<LabelMetricsStyle & Partial<Pick<ResolvedRenderStyle, 'nodeFillColor' | 'nodeBorderColor' | 'groupLineWidth' | 'cornerRadius'>> & { groupLabelPaddingX?: number }>
  readonly direction: Direction
  readonly mergeEdges: boolean
  roster(): ReturnType<typeof indexRoster>
  /** Actual semantic classifier result; the audit uses final claims instead. */
  readonly producerClasses: readonly RouteClass[]
  point(at: number): Readonly<Point>
  pathPoints(path: number): readonly Readonly<Point>[]
  sourceReferences(at: number): Readonly<{ points: object; vertices: readonly object[]; label?: object }>
  hasConstructed(at: number): boolean
  isBundled(at: number): boolean
  ownsInputs(): boolean
}
interface LaneInput {
  readonly base: RouteLayoutInputs
  readonly graph: MermaidGraph
  readonly nodes: readonly RouteNode[]
  readonly edges: readonly RouteEdge[]
  readonly groups: readonly RouteGroup[]
  readonly roots: readonly number[]
  readonly style: RouteLaneInputs['style']
  readonly direction: Direction
  readonly mergeEdges: boolean
  readonly point: RouteLaneInputs['point']
  readonly pathPoints: RouteLaneInputs['pathPoints']
  readonly sourceReferences: RouteLaneInputs['sourceReferences']
  readonly hasConstructed: RouteLaneInputs['hasConstructed']
  readonly isBundled: RouteLaneInputs['isBundled']
  readonly ownsInputs: RouteLaneInputs['ownsInputs']
}

/** Stable for one extracted roster. Movement, trial copies and rollback may
 * replace geometry, claims and presentation objects, never the source/target
 * relation or the row handles. Expansion creates a new roster. Keep only
 * ordinals here. Every geometric decision still reads the live row. */
function indexRoster(input: LaneInput) {
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at)
  const nodeByBox = new Map<number, number>(), edgeByPath = new Map<number, number>()
  const nodeById = new Map<string, number>()
  const incident = new Map<string, number[]>(), incoming = new Map<string, number[]>(), outgoing = new Map<string, number[]>()
  const add = (map: Map<string, number[]>, id: string, at: number) => {
    const members = map.get(id)
    if (members) members.push(at)
    else map.set(id, [at])
  }
  const nextArrival: number[] = []
  let boxesAscend = true, pathsAscend = true, hasArrivals = false
  for (const at of nodes) {
    const node = input.nodes[at]!
    nodeByBox.set(node.box, at)
    nodeById.set(node.source.id, at)
    if (at && node.box <= input.nodes[at - 1]!.box) boxesAscend = false
  }
  for (const at of edges) {
    const { path, data: { source, target } } = input.edges[at]!
    edgeByPath.set(path, at)
    if (at && path <= input.edges[at - 1]!.path) pathsAscend = false
    const previous = incoming.get(target)?.at(-1)
    if (previous !== undefined) { nextArrival[previous] = at; hasArrivals = true }
    add(incoming, target, at)
    add(outgoing, source, at)
    add(incident, source, at)
    if (source !== target) add(incident, target, at)
  }
  const terminals = assignTerminalRoster(edges, at => input.edges[at]!.data)
  return { nodes, edges, nodeByBox, edgeByPath, boxesAscend, pathsAscend, nodeById,
    incident, incoming, outgoing, nextArrival, hasArrivals, terminals }
}

/** The route source's group phase supplies headers and children, not the
 * authored membership list. Final correspondence reads that from graph. */
export function createRouteLaneInputs(input: LaneInput): RouteLaneInputs {
  const groups = input.groups.map(row => ({ owner: row.owner, box: row.box, id: row.source.id, headerHeight: row.headerHeight,
    labelBlock: row.labelBlock, children: row.children,
    ...(row.source.concurrencyRegion !== undefined ? { concurrencyRegion: row.source.concurrencyRegion } : {}),
    ...(row.inlineStyle ? { inlineStyle: row.inlineStyle } : {}),
  }))
  let indexed: ReturnType<typeof indexRoster> | undefined
  return { ...input.base, roster: () => indexed ??= indexRoster(input), nodes: input.nodes, edges: input.edges, groups, groupRoots: input.roots,
    nodeShape: liveBoxViews(input.base.geometry, input.nodes, routeNodeShape),
    groupShape: liveBoxViews(input.base.geometry, groups, (_row, frame) => ({ ...frame, shape: 'rectangle' as const })),
    style: input.style, direction: input.direction,
    mergeEdges: input.mergeEdges, producerClasses: classifyRoutes(input.graph), point: input.point, pathPoints: input.pathPoints,
    sourceReferences: input.sourceReferences, hasConstructed: input.hasConstructed, isBundled: input.isBundled, ownsInputs: input.ownsInputs,
  }
}
