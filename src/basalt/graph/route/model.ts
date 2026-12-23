import { drawnStateNoteLeader } from '../../../state-note-connector.ts'
import type { CachedFinalGraphProgram } from '../../../experimental/position-cache.ts'
import { finalGraphProgramFields } from '../../../layout/final-graph-program.ts'
import { createIdentityTable } from '../../core/ids.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import { transferConstructedBundleRoute } from '../../../layout/bundle-routes.ts'
import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import type { RouteTitle } from './title.ts'
import { observeRouteStage } from './observation.ts'
import { expandJunctionRoutes, type JunctionContraction } from '../../../layout/junction-contraction.ts'
import { graphEdgePresentation, joinLayoutSegments, type EdgeSegment } from '../../../layout/passes/elk-edges.ts'
import type { MarginInfo } from '../../../layout/geometry.ts'
import { graphTextBlock } from '../../../graph-text.ts'
import { createRouteLaneInputs, type RouteLaneInputs, type RouteLaneNode, type RouteLaneGroup } from './lane-inputs.ts'
import { createRouteEdgeData, type RouteEdgeData } from './data.ts'
import { createRouteCounters, type RouteCounters } from './counters.ts'
import { retainConstructedGeometryRoutes, hasConstructedGeometryRoute, constructedGeometryBeforeRewrite, retainConstructedGeometryAfterRewrite, checkpointConstructedGeometry, reindexConstructedGeometryRoute, type BundleRouteGeometry } from '../../../layout/bundle-routes.ts'
import { bindLayoutRouteEligibility, ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { routePointBends, routePointStraight } from '../../../layout/route-values.ts'
import type { GraphPlacementInputObservation } from '../../../layout-engine.ts'
import type { MermaidGraph, MermaidNode, MermaidSubgraph, PositionedEdge, PositionedGroup, StateNoteSpec, Point } from '../../../types.ts'
import type { resolveNodeInlineStyle } from '../../../color-resolver.ts'
import { type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { resolveLabelContent, type LabelContent } from '../../../shared/display-text.ts'
import type { LayoutAuthoredGraph } from '../../../layout/certification.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { Rectangle } from '../../../shared/rectangle.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { createSpatialIndex } from '../../core/index.ts'
import type { GeometryView, GeometrySlab, SpatialIndex, GeometryCheckpoint, PointInput } from '../../core/geometry.ts'
import type { DirectPlacement } from '../place/direct.ts'
import type { DensePlacementTopology } from '../place/topology.ts'
import type { IdentityEntry, IdentityTable } from '../../core/tables.ts'
import { nodeRole } from '../node-role.ts'

export type RoutingSetup = GraphPlacementInputObservation['routing']
export interface RouteNode { readonly placed: number; readonly owner: number; readonly box: number; readonly source: Readonly<MermaidNode>; readonly labelBlock: PixelTextBlock; readonly inlineStyle?: ReturnType<typeof resolveNodeInlineStyle>; readonly classNames?: readonly string[]; readonly iconFallbackBlock?: PixelTextBlock }
export interface RouteGroup { readonly placed: number; readonly owner: number; readonly box: number; readonly source: Readonly<MermaidSubgraph>; readonly labelBlock: PixelTextBlock; readonly headerHeight: number; readonly children: readonly number[]; readonly inlineStyle?: ReturnType<typeof resolveNodeInlineStyle> }
export interface RouteEdge {
  readonly sourceIndex: number
  /** Actual source field-write presence; unrelated to anchor geometry. */
  readonly labelPositionPresent: boolean
  readonly owner: number
  readonly from: number
  readonly to: number
  readonly path: number
  readonly label?: number
  readonly presentation: ReturnType<typeof graphEdgePresentation> & Pick<PositionedEdge, 'routeCertificate'>
  data: RouteEdgeData
  readonly labelBlock?: PixelTextBlock
  readonly segments: readonly number[]
}
export type RouteCheckpoint = GeometryCheckpoint
/** Attached notes have their own authored roster; they are not graph edges or
 * participants in the pre-contract graph-route metrics. Coordinates live only
 * in their owned slab rows. Target ownership is a relation, not a parent. */
export interface RouteNote {
  readonly sourceIndex: number
  readonly source: Readonly<StateNoteSpec>
  readonly owner: number
  readonly targetOwner: number
  readonly targetKind: 'node' | 'group'
  readonly box: number
  readonly textBlock: PixelTextBlock
  readonly across?: true
  readonly textAnchor?: number
  readonly leader?: number
}

export interface RouteLayoutNode {
  readonly owner: number
  readonly box: number
  readonly source: Readonly<Pick<MermaidNode, 'id' | 'shape' | 'semanticShape' | 'borders'>>
  readonly inlineStyle?: Readonly<Record<string, string>>
}
export type RouteLayoutEdge = Pick<RouteEdge, 'owner' | 'from' | 'to' | 'path' | 'sourceIndex' | 'presentation' | 'data' | 'labelBlock' | 'label'>

export interface RouteLayoutInputs {
  readonly geometry: GeometryView<'raw-pixel'>
  readonly index: SpatialIndex<'raw-pixel'>
  readonly identities: readonly IdentityEntry[]
  readonly nodes: readonly RouteLayoutNode[]
  readonly edges: readonly RouteLayoutEdge[]
  /** Actual resolved request line width; missing is not defaulted by readers. */
  readonly lineWidth?: number
}
/** Notes are a separate authored relation, not part of graph-route metrics.
 * Rows/handles remain live through the slab write log; no geometry copy
 * or earlier measurement-execution attestation is provided here. */
export interface RouteNoteInputs {
  readonly geometry: GeometryView<'raw-pixel'>
  readonly identities: readonly IdentityEntry[]
  readonly authored: readonly Readonly<{ sourceIndex: number; owner: number; source: Readonly<StateNoteSpec> }>[]
  readonly notes: readonly RouteNote[]
}
/** Actual final-layout metadata, never a glyph/profile or paint attestation. */
export interface RouteFinalNode extends RouteLaneNode {
  readonly source: Readonly<Pick<MermaidNode, 'id' | 'label' | 'labelContent' | 'shape' | 'semanticShape' | 'borders'>>
}
export interface RouteFinalGroup extends RouteLaneGroup {
  readonly label: string
  readonly labelContent?: LabelContent
}
export type RouteFinalStyle = RouteLaneInputs['style'] & Pick<ResolvedRenderStyle, 'nodeTextTransform' | 'groupTextTransform' | 'groupHeaderFontSize' | 'groupLabelPaddingX'>
export interface RouteFinalInputs extends Omit<RouteLaneInputs, 'nodes' | 'groups' | 'style'> {
  readonly nodes: readonly RouteFinalNode[]
  readonly groups: readonly RouteFinalGroup[]
  readonly authored: LayoutAuthoredGraph
  readonly style: Readonly<RouteFinalStyle>
  readonly notes: RouteNoteInputs
}
/** Actual drawing columns/rows and the slab append log. This
 * capability does not grant layout/lane eligibility or final certification. */
export interface RouteDrawingInputs {
  readonly geometry: GeometrySlab<'raw-pixel'>
  readonly identities: IdentityTable
  readonly nodes: readonly (Pick<RouteNode, 'owner' | 'box' | 'labelBlock' | 'inlineStyle' | 'classNames' | 'iconFallbackBlock'> & { readonly source: Readonly<Pick<MermaidNode, 'id' | 'label' | 'labelContent' | 'shape' | 'semanticShape' | 'borders' | 'floatingNoteId' | 'href' | 'icon' | 'image' | 'imageFrame' | 'iconForm'>> })[]
  readonly groups: readonly (Pick<RouteGroup, 'owner' | 'box' | 'children' | 'labelBlock' | 'headerHeight' | 'inlineStyle'> & { readonly source: Readonly<Pick<MermaidSubgraph, 'id' | 'label' | 'labelContent' | 'concurrencyRegion' | 'headerMinHeight' | 'titleOffset'> & Pick<PositionedGroup, 'poolLane' | 'sideHeader'>> })[]
  readonly edges: readonly (Pick<RouteEdge, 'owner' | 'from' | 'to' | 'path' | 'label' | 'labelPositionPresent' | 'labelBlock'> & { readonly presentation: Pick<PositionedEdge, keyof RouteEdge['presentation']> })[]
  readonly notes: readonly Omit<RouteNote, 'sourceIndex'>[]
  point(at: number): { x: number; y: number }
  transferConstruction(at: number, target: object): void
  withJournal<T>(run: () => T): T
}
/** Geometry lives here, never behind PositionedGraph-shaped getters. Metadata
 * keeps source owners and prepared blocks separate from mutable slab rows. */
export interface RouteJunctionInput {
  readonly authored: MermaidGraph
  readonly contraction: JunctionContraction
  readonly owners: readonly number[]
}
/** Authored features the route stages act on (plan §4.2(4)), read once from
 * the edges of the graph the stages route. `edges`: the graph has an edge, so
 * a graph without one has no route for the edge stages to align, clip, seat,
 * contract, reroute, caption or close. `fans`: some node is the source of
 * two edges or the target of two, counting every edge, so a graph without one
 * has no peer group, barycentre hub or fan-out for those stages to move.
 * `rankDistance`: some edge asks for more than one rank. */
export interface RouteFeatures { readonly edges: boolean; readonly fans: boolean; readonly rankDistance: boolean }
export function routeFeatures(graph: Pick<MermaidGraph, 'edges'>): RouteFeatures {
  const sources = new Set<string>(), targets = new Set<string>()
  let fans = false, rankDistance = false
  for (const edge of graph.edges) {
    if (sources.has(edge.source) || targets.has(edge.target)) fans = true
    sources.add(edge.source); targets.add(edge.target)
    if ((edge.length ?? 1) > 1) rankDistance = true
  }
  return { edges: graph.edges.length > 0, fans, rankDistance }
}

export function createRouteStorage(placement: DirectPlacement, topology: DensePlacementTopology, graph: MermaidGraph, setup: RoutingSetup, junction?: RouteJunctionInput) {
  const pendingJunction = junction
  const features = routeFeatures(graph)
  const noteSources = graph.stateNotes ?? []
  const noteOwners = noteSources.map(source => placement.identities.intern({ id: source.id, role: 'note' }))

  const geometry = createGeometrySlab('raw-pixel', placement.identities)
  const old = placement.geometry
  for (let at = 0; at < old.boxes.length; at++) geometry.appendBox({ owner: old.boxes.owner[at]!, role: old.boxes.role[at]!, x: old.boxes.x[at]! / 128, y: old.boxes.y[at]! / 128, width: old.boxes.width[at]! / 128, height: old.boxes.height[at]! / 128, right: old.boxes.right[at]! / 128, bottom: old.boxes.bottom[at]! / 128 })
  const pointValues: Point[] = [], pathValues: (readonly Point[])[] = []
  const remember = geometry.recordUndo
  const appendPoint = (input: PointInput, value: Point = { x: input.x, y: input.y }): number => {
    const at = geometry.appendPoint(input), length = pointValues.length
    remember(() => { pointValues.length = length })
    pointValues[at] = value
    return at
  }
  const retainPoint = (at: number, value: Point): void => {
    const before = pointValues[at]!, length = pointValues.length
    remember(() => { pointValues[at] = before; pointValues.length = length })
    pointValues[at] = value
  }
  const setPoint = (at: number, input: PointInput & { role: 'port' | 'text-anchor' }, value: Point = { x: input.x, y: input.y }): void => {
    geometry.setPoint(at, input)
    retainPoint(at, value)
  }
  const portPoints = placement.ports.map(port => appendPoint({ owner: old.points.owner[port.point]!, role: 'port', x: old.points.x[port.point]! / 128, y: old.points.y[port.point]! / 128 }))
  const index = createSpatialIndex(geometry), groupRoots: number[] = [], notes: RouteNote[] = []
  let nodes: RouteNode[] = [], groups: RouteGroup[] = [], edges: RouteEdge[] = []
  let bundleTokens: object[] = [], bundleMembers = new Set<number>()
  const setupStyle = setup.style
  const lineWidth = setupStyle.lineWidth
  let bends = 0, straight = 0
  // Created at first use; the junction publication drops them with the rows.
  let counters: RouteCounters | undefined
  const addContributions = (visible: boolean, count: number, sign: 1 | -1): void => { if (visible) { bends += sign * routePointBends(count); straight += sign * routePointStraight(count) } }
  // Borrowed source values are replaced only by actual writes/copies. Numeric
  // columns remain authoritative for geometry and the spatial index.
  const retainPath = (path: number, values: readonly Point[]): void => {
    const before = pathValues[path], length = pathValues.length
    remember(() => { pathValues[path] = before!; pathValues.length = length })
    pathValues[path] = values
    const start = geometry.paths.pointStart[path]!
    for (let i = 0; i < values.length; i++) retainPoint(start + i, values[i]!)
  }
  const sourceAnchorVertex = (at: number): number | undefined => {
    const edge = edges[at]!
    if (edge.label === undefined) return undefined
    const vertex = pathValues[edge.path]!.indexOf(pointValues[edge.label]!)
    return vertex < 0 ? undefined : vertex
  }
  const box = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]!, right: geometry.boxes.right[at]!, bottom: geometry.boxes.bottom[at]! })
  const point = (at: number): Readonly<Point> => pointValues[at]!
  const pathPoints = (at: number): readonly Readonly<Point>[] => pathValues[at]!
  const writePath = (owner: number, values: readonly Point[]): number => {
    const pointStart = geometry.points.length
    for (const value of values) appendPoint({ owner, role: 'route', x: value.x, y: value.y }, value)
    const path = geometry.appendPath({ owner, pointStart, pointCount: values.length })
    retainPath(path, values)
    return path
  }
  const replacePath = (path: number, owner: number, values: readonly Point[]): void => {
    geometry.replacePathPoints(path, owner, values)
    retainPath(path, values)
  }
  const bundleJustifiesBends = (at: number): boolean => bundleMembers.has(at) && hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path))
  const bendContribution = (at: number): number => edges[at]!.presentation.style === 'invisible' || bundleJustifiesBends(at) ? 0 : routePointBends(geometry.paths.pointCount[edges[at]!.path]!)
  const eligibility = bindLayoutRouteEligibility(geometry, setup.style)
  // Private copies and the authored expansion each publish a fresh actual
  // unregistered source roster. Eligibility remains a live context query.
  let sourceRoster: readonly number[] | undefined
  const ownsInputs = (style: typeof setup.style): boolean => sourceRoster === undefined ? eligibility(style) : ownsLayoutRouteInputs(sourceRoster, style)
  const sourceReferences = (at: number) => {
    const edge = edges[at]!, points = pathValues[edge.path]!
    return { points, vertices: points, ...(edge.label === undefined ? {} : { label: pointValues[edge.label]! }) }
  }
  const hasConstructed = (at: number): boolean => hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path))
  const appendEdge = (value: Omit<RouteEdge, 'path' | 'label' | 'labelPositionPresent' | 'data'>, points: readonly { x: number; y: number }[], label?: { x: number; y: number }): number => {
    const at = edges.length, pointCount = points.length, path = writePath(value.owner, points)
    const anchor = label ? appendPoint({ owner: value.owner, role: 'text-anchor', ...label }, label) : undefined
    const visible = value.presentation.style !== 'invisible'
    addContributions(visible, pointCount, 1)
    remember(() => { edges.length = at; bundleTokens.length = at; bundleMembers.delete(at); addContributions(visible, pointCount, -1) })
    bundleTokens.push({})
    const row = { ...value, path, labelPositionPresent: true, ...(anchor !== undefined ? { label: anchor } : {}), data: createRouteEdgeData(value.presentation, value.labelBlock) }
    edges.push(row); return at
  }
  const storage = {
    ...inputData(),
    refreshInputs, publishJunctionExpansion, withPointCopy,
    ownsLayoutInputs: (): boolean => ownsInputs(storage.setup.style),
    placement, topology, graph, setup, geometry, index, portPoints,
    /** Of the graph the stages route; junction publication does not renew it. */
    features,
    nodes, groups, groupRoots, edges, notes,
    box, point, pathPoints,
    appendPoint: (input: PointInput) => appendPoint(input),
    // Route vertices are replaced through setRoute, which owns the complete array.
    setAnchorPoint: (at: number, input: PointInput & { role: 'port' | 'text-anchor' }) => setPoint(at, input),
    sourceAnchorVertex,
    /** Coordinate-free identities of the actual source array/anchor values.
     * Publication epochs and geometry revision do not establish these facts. */
    sourceReferences,
    /** Actual source private-copy boundary. Conditional publication keeps the
     * old route-array or old anchor reference independently. */
    beginSourceValueCopy() {
      const before = edges.map(edge => ({ path: edge.path, points: pathValues[edge.path]!, label: edge.label, anchor: edge.label === undefined ? undefined : pointValues[edge.label] }))
      for (const row of before) {
        retainPath(row.path, row.points.map(point => ({ x: point.x, y: point.y })))
        if (row.label !== undefined) retainPoint(row.label, { x: row.anchor!.x, y: row.anchor!.y })
      }
      return { publish(pointsChanged: (at: number) => boolean, labelChanged: (at: number) => boolean) {
        before.forEach((row, at) => {
          if (!pointsChanged(at)) retainPath(row.path, row.points)
          const label = edges[at]!.label
          if (!labelChanged(at) && label !== undefined) retainPoint(label, row.anchor!)
        })
      } }
    },
    /** Replay only actual own-vertex aliases after a source-copy publication. */
    captureSourceAnchorDecisions() {
      const decisions = edges.map((_, at) => sourceAnchorVertex(at))
      return () => {
        decisions.forEach((vertex, at) => {
          const edge = edges[at]!
          if (edge.label !== undefined && vertex !== undefined) retainPoint(edge.label, pathValues[edge.path]![vertex]!)
        })
      }
    },
    get preContractMetrics() { return { bends, straight } },
    /** Port, endpoint-approach and crossing counts of the current routes. */
    get counters(): RouteCounters {
      // Counters made inside a journal frame never saw the frame's earlier
      // writes, so rolling the frame back drops them.
      if (!counters) { counters = createRouteCounters(storage); remember(() => { counters = undefined }) }
      return counters
    },
    addNode(value: RouteNode): void { const at = nodes.length; nodes.push(value); remember(() => { nodes.length = at }) },
    addGroup(value: RouteGroup, parent?: number): number { const at = groups.length; groups.push(value); if (parent === undefined) groupRoots.push(at); return at },
    addNote(sourceIndex: number, targetKind: 'node' | 'group', targetOwner: number, frame: Rectangle, textBlock: PixelTextBlock, across: boolean): number {
      const source = noteSources[sourceIndex]!, owner = noteOwners[sourceIndex]!
      const at = notes.length, box = geometry.appendBox({ owner, role: 'region', ...frame })
      notes.push({ sourceIndex, source, owner, targetOwner, targetKind, box, textBlock, ...(across ? { across: true as const } : {}) })
      remember(() => { notes.length = at })
      return at
    },
    setNoteBox(at: number, frame: Rectangle): void {
      const note = notes[at]
      if (!note) throw new RangeError('Unknown note row')
      geometry.setBox(note.box, { owner: note.owner, role: 'region', ...frame })
    },
    setNoteAnchor(at: number, value: { x: number; y: number }): void {
      const note = notes[at]
      if (!note) throw new RangeError('Unknown note row')
      if (note.textAnchor !== undefined) { setPoint(note.textAnchor, { owner: note.owner, role: 'text-anchor', ...value }); return }
      const textAnchor = appendPoint({ owner: note.owner, role: 'text-anchor', ...value })
      remember(() => { notes[at] = note })
      notes[at] = { ...note, textAnchor }
    },
    setNoteLeader(at: number, values: readonly { x: number; y: number }[] | undefined): void {
      const note = notes[at]
      if (!note) throw new RangeError('Unknown note row')
      if (values?.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) throw new RangeError('Note leader coordinates must be finite')
      if (note.leader !== undefined) {
        replacePath(note.leader, note.owner, values ?? [])
        if (values) return
        const { leader: _leader, ...rest } = note
        remember(() => { notes[at] = note }); notes[at] = rest
        return
      }
      if (!values) return
      const leader = writePath(note.owner, values)
      remember(() => { notes[at] = note }); notes[at] = { ...note, leader }
    },
    addEdge(value: Omit<RouteEdge, 'path' | 'label' | 'labelPositionPresent' | 'data'>, points: readonly { x: number; y: number }[], label?: { x: number; y: number }): number {
      return appendEdge(value, points, label)
    },
    /** Actual initial source-row construction. No caller presentation or
     * immutable-fact input is accepted by this constructor path. */
    extractSourceEdge(sourceIndex: number, row: { owner: number; parts: EdgeSegment[]; handles: number[] }, margins: MarginInfo | undefined, marginEdgeIndex: number): number {
      const presentation = graphEdgePresentation(graph, sourceIndex), route = joinLayoutSegments(row.parts, Boolean(presentation.label), margins, marginEdgeIndex)
      if (route.rerouted) marginEdgeIndex++
      const identity = placement.identities.entries[row.owner]!
      const labelBlock = presentation.label === undefined ? undefined : graphTextBlock(resolveLabelContent(presentation.label, presentation.labelContent), storage.setup.style, 'edge')
      appendEdge({ sourceIndex, owner: row.owner, from: identity.from!, to: identity.to!, presentation, labelBlock, segments: row.handles }, route.points, route.labelPosition)
      return marginEdgeIndex
    },
    /** A claim from the actual route storage. Auditors still prove current
     * geometry; retain the exact object and ordinary field insertion order. */
    setRouteCertificate(at: number, certificate: NonNullable<RouteEdge['presentation']['routeCertificate']>): void {
      const edge = edges[at]!
      if (Object.hasOwn(edge.presentation, 'routeCertificate') && edge.presentation.routeCertificate === certificate) return
      const presentation = { ...edge.presentation, routeCertificate: certificate }
      remember(() => { edges[at] = edge }); edges[at] = { ...edge, presentation, data: createRouteEdgeData(presentation, edge.labelBlock) }
    },
    clearRouteCertificate(at: number): void {
      const edge = edges[at]!
      if (Object.hasOwn(edge.presentation, 'routeCertificate') && edge.presentation.routeCertificate === undefined) return
      const presentation = { ...edge.presentation, routeCertificate: undefined }
      remember(() => { edges[at] = edge }); edges[at] = { ...edge, presentation, data: createRouteEdgeData(presentation, edge.labelBlock) }
    },
    isBundled: (at: number): boolean => bundleMembers.has(at),
    hasConstructedBundle: hasConstructed,
    retainBundles(values: readonly number[]): void {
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
      replacePath(edge.path, edge.owner, values)
      const bendDelta = bendContribution(at) - beforeBends, straightDelta = visible ? routePointStraight(nextCount) - routePointStraight(count) : 0
      if (bendDelta || straightDelta) {
        bends += bendDelta; straight += straightDelta
        remember(() => { bends -= bendDelta; straight -= straightDelta })
      }
      // Pre-certificate bends use the existing member + current construction
      // evidence conjunction. A uniform translation retains it; an interior
      // edit loses it until an explicitly preserving rewrite renews it.
      counters?.routeChanged(at)
    },
    /** Move or resize a node's body. Its source contacts and reserved label
     * frames follow it (placement's kernel pieces stay as placed), and the
     * counters recount the ends of its edges. */
    setNodeBox(at: number, frame: { x: number; y: number; width: number; height: number }): void {
      const node = nodes[at]!, old = box(node.box), dx = frame.x - old.x, dy = frame.y - old.y
      geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(frame.x, frame.y, frame.width, frame.height) })
      for (const portAt of placement.nodes[node.placed]!.ports) {
        const port = placement.ports[portAt]!, row = portPoints[portAt]!, value = point(row)
        storage.translateBox(port.box, dx, dy)
        setPoint(row, { owner: node.owner, role: 'port', x: value.x + dx, y: value.y + dy })
      }
      for (const labelAt of placement.nodes[node.placed]!.labels) storage.translateBox(placement.labels[labelAt]!.box, dx, dy)
      counters?.nodeChanged(at)
    },
    setLabel(at: number, value: { x: number; y: number } | undefined): void {
      const edge = edges[at]!
      if (value && edge.label !== undefined) { setPoint(edge.label, { owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y }, value); return }
      if (value && edge.label === undefined) {
        const label = appendPoint({ owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y }, value)
        remember(() => { edges[at] = edge })
        edges[at] = { ...edge, label, labelPositionPresent: true }; return
      }
      if (!value && edge.label === undefined) {
        if (!edge.labelPositionPresent) { remember(() => { edges[at] = edge }); edges[at] = { ...edge, labelPositionPresent: true } }
        return
      }
      throw new Error('Label removal requires active primitive storage')
    },
    translateBox(at: number, dx: number, dy: number): void {
      const before = box(at)
      geometry.setBox(at, { owner: geometry.boxes.owner[at]!, role: geometry.boxes.role[at]!, ...before, x: before.x + dx, y: before.y + dy, right: before.right + dx, bottom: before.bottom + dy })
    },
    checkpoint: geometry.checkpoint, commit: geometry.commit, rollback: geometry.rollback,
  }
  function inputData(): { layout: RouteLayoutInputs; lanes: RouteLaneInputs; final: RouteFinalInputs; noteInputs: RouteNoteInputs; drawing: RouteDrawingInputs } {
    const layout: RouteLayoutInputs = { geometry, index, identities: placement.identities.entries, nodes, edges, lineWidth }
    const noteInputs: RouteNoteInputs = { geometry, identities: placement.identities.entries, authored: noteSources.map((source, sourceIndex) => ({ sourceIndex, owner: noteOwners[sourceIndex]!, source })), notes }
    const lanes = createRouteLaneInputs({ base: layout, graph, nodes, edges, groups, roots: groupRoots, style: setupStyle, direction: graph.direction, mergeEdges: setup.mergeEdges,
      point, pathPoints, sourceReferences, hasConstructed, isBundled: at => bundleMembers.has(at), ownsInputs: () => ownsInputs(setupStyle) })
    const final: RouteFinalInputs = { ...lanes, nodes, groups: groups.map((row, at) => ({ ...lanes.groups[at]!, label: row.source.label, ...(row.source.labelContent ? { labelContent: row.source.labelContent } : {}) })), style: setupStyle, authored: graph, notes: noteInputs }
    const drawing: RouteDrawingInputs = { geometry, identities: placement.identities, nodes, groups, edges, notes, point,
      transferConstruction(at, target) { if (hasConstructed(at)) transferConstructedBundleRoute(bundleTokens[at]!, target) },
      withJournal<T>(run: () => T): T { const frame = geometry.checkpoint(); try { const result = run(); geometry.commit(frame); return result } catch (error) { geometry.rollback(frame); throw error } },
    }
    return { layout, lanes, final, noteInputs, drawing }
  }
  function refreshInputs(): void { Object.assign(storage, inputData()) }
  // The internal contracted roster is consumed exactly once, after routing
  // and its canvas. Only handles/metadata survive the publication; geometry
  // remains in this slab, with removed route ranges explicitly retired.
  function publishJunctionExpansion(): void {
    const { authored, contraction, owners } = pendingJunction!
    const frame = storage.checkpoint(), before = { graph, nodes, groups, edges, bundleTokens, bundleMembers, bends, straight, counters, sourceRoster, layout: storage.layout, lanes: storage.lanes, final: storage.final, noteInputs: storage.noteInputs, drawing: storage.drawing }
    let closed = false
    remember(() => {
      graph = before.graph; nodes = before.nodes; groups = before.groups; edges = before.edges; bundleTokens = before.bundleTokens; bundleMembers = before.bundleMembers
      bends = before.bends; straight = before.straight; counters = before.counters; sourceRoster = before.sourceRoster
      storage.graph = graph; storage.nodes = nodes; storage.groups = groups; storage.edges = edges
      storage.layout = before.layout; storage.lanes = before.lanes; storage.final = before.final; storage.noteInputs = before.noteInputs; storage.drawing = before.drawing
    })
    try {
      const junctions = new Set(contraction.blocks.map(block => block.junction)), originalGroups = new Map<string, MermaidSubgraph>()
      const visit = (values: readonly MermaidSubgraph[]): void => { for (const group of values) { originalGroups.set(group.id, group); visit(group.children) } }
      visit(authored.subgraphs)
      const oldTokens = new Map(before.edges.map((edge, at) => [edge, before.bundleTokens[at]!])), tokens = new Map<RouteEdge, object>()
      const memberRows = new Set(before.edges.filter((_, at) => before.bundleMembers.has(at))), fans: Array<readonly RouteEdge[]> = []
      const expanded = expandJunctionRoutes<RouteEdge>(contraction, {
        edges: before.edges, index: edge => edge.presentation.edgeIndex, points: edge => pathPoints(edge.path), claim: edge => edge.presentation.routeCertificate,
        kept(edge, at) {
          const token = oldTokens.get(edge)!, witness = constructedGeometryBeforeRewrite(token, edge.presentation, pathPoints(edge.path))
          const presentation = { ...edge.presentation, ...graphEdgePresentation(authored, at), ...(edge.presentation.routeCertificate ? { routeCertificate: { ...edge.presentation.routeCertificate, edgeIndex: at } } : {}) }
          const owner = owners[at]!, identity = placement.identities.entries[owner]!
          const row = { ...edge, owner, from: identity.from!, to: identity.to!, sourceIndex: at, presentation, data: createRouteEdgeData(presentation, edge.labelBlock) }
          tokens.set(row, token)
          if (memberRows.has(edge)) memberRows.add(row)
          const undo = checkpointConstructedGeometry(token); remember(undo)
          reindexConstructedGeometryRoute(token, presentation, witness)
          return row
        },
        joined(at, points) {
          const owner = owners[at]!, identity = placement.identities.entries[owner]!, path = writePath(owner, points)
          const route = contraction.routes[at] as readonly [number, number]
          const collector = before.edges.find(edge => edge.sourceIndex === route[0]), distributor = before.edges.find(edge => edge.sourceIndex === route[1])
          const presentation = graphEdgePresentation(authored, at)
          const row: RouteEdge = { sourceIndex: at, labelPositionPresent: false, owner, from: identity.from!, to: identity.to!, path,
            presentation, data: createRouteEdgeData(presentation, undefined), segments: [...(collector?.segments ?? []), ...(distributor?.segments ?? [])] }
          tokens.set(row, {})
          return row
        },
        setClaim(edge, certificate) {
          const own = Object.hasOwn(edge.presentation, 'routeCertificate'), prior = edge.presentation.routeCertificate, data = edge.data
          remember(() => { if (own) edge.presentation.routeCertificate = prior; else delete edge.presentation.routeCertificate; edge.data = data })
          edge.presentation.routeCertificate = certificate
          edge.data = createRouteEdgeData(edge.presentation, edge.labelBlock)
        },
        source: edge => edge.presentation.source,
        retain(values) { for (const fan of values) if (fan.length >= 2) fans.push(fan) },
      })
      const keptPaths = new Set(expanded.map(edge => edge.path))
      for (const edge of before.edges) if (!keptPaths.has(edge.path)) replacePath(edge.path, edge.owner, [])
      graph = authored
      nodes = before.nodes.filter(row => !junctions.has(row.source.id))
      groups = before.groups.map(row => { const source = originalGroups.get(row.source.id)!; return { ...row, source } })
      edges = expanded
      sourceRoster = edges.map((_, at) => at)
      bundleTokens = expanded.map(row => tokens.get(row)!); bundleMembers = new Set(expanded.flatMap((row, at) => memberRows.has(row) ? [at] : []))
      bends = 0; straight = 0; counters = undefined
      for (const [at, edge] of edges.entries()) { addContributions(edge.presentation.style !== 'invisible', geometry.paths.pointCount[edge.path]!, 1); if (bundleJustifiesBends(at) && edge.presentation.style !== 'invisible') bends -= routePointBends(geometry.paths.pointCount[edge.path]!) }
      const indices = new Map(edges.map((edge, at) => [edge, at]))
      for (const fan of fans) retainBundles(fan.map(row => indices.get(row)!))
      storage.graph = graph; storage.nodes = nodes; storage.groups = groups; storage.edges = edges
      refreshInputs()
      observeRouteStage('expandJunctionLayout', storage)
      storage.commit(frame); closed = true
    } finally { if (!closed) storage.rollback(frame) }
  }
  const retainBundles = storage.retainBundles
  function withPointCopy<T>(run: () => T, stage?: () => void): T {
      const witnesses = edges.map((_, at) => storage.bundleBeforeRewrite(at))
      const frame = storage.checkpoint(), previous = sourceRoster
      try {
        if (stage) stage()
        sourceRoster = edges.map((_, at) => at)
        // This is the source's metadata spread, not another geometry model.
        // Points are copied below through their genuine reference decisions;
        // label values/absence and prepared blocks keep their original refs.
        for (const [at, edge] of edges.entries()) {
          const presentation = { ...edge.presentation }; remember(() => { edges[at] = edge }); edges[at] = { ...edge, presentation, data: createRouteEdgeData(presentation, edge.labelBlock) }
        }
        storage.beginSourceValueCopy().publish(() => true, () => false)
        for (const [at, witness] of witnesses.entries()) storage.retainBundleAfterRewrite(at, witness)
        return run()
      } finally {
        try {
          // A failed producer may leave its private recovery frame open. Only
          // unwind children of this scope; the caller's earlier writes stay.
          while (geometry.currentCheckpoint && geometry.currentCheckpoint !== frame) storage.rollback(geometry.currentCheckpoint)
          if (geometry.currentCheckpoint === frame) storage.rollback(frame)
        } finally { sourceRoster = previous }
      }
  }
  return storage
}
export type RouteStorage = ReturnType<typeof createRouteStorage>

/** Fresh drawing-only columns from a live original cache operation. This is
 * neither placement nor RouteStorage: it has no route/final/lane reader. */
export function restoreCachedRouteDrawing(operation: CachedFinalGraphProgram, request: ResolvedRenderRequest) {
  const program = operation.program, fields = finalGraphProgramFields(program)
  const required = (at: number, key: string): number => fields.reference(at, key)!
  const result = required(fields.root, 'result'), graph = required(result, 'positioned'), projection = required(fields.root, 'projection')
  const identities = createIdentityTable(request.source.originalText), geometry = createGeometrySlab('raw-pixel', identities)
  const roots: number[] = [], groups: RouteDrawingInputs['groups'][number][] = [], nodes: RouteDrawingInputs['nodes'][number][] = [], edges: RouteDrawingInputs['edges'][number][] = [], notes: RouteDrawingInputs['notes'][number][] = []
  const rootsField = required(graph, 'groups'), nodeFields = fields.list(required(graph, 'nodes')), edgeFields = fields.list(required(graph, 'edges'))
  const projectedNodes = fields.list(required(projection, 'nodes')), nodeParents = new Map(projectedNodes.map(at => [fields.string(at, 'id'), fields.scalar(at, 'parentId')]))
  const groupIds = new Map<string, number>(), nodeIds = new Map<string, number>()
  const frame = (at: number, semanticOwner: number, role: 'node' | 'group' | 'region') => geometry.appendBox({ owner: semanticOwner, role, ...rectangleFromSize(fields.number(at, 'x'), fields.number(at, 'y'), fields.number(at, 'width'), fields.number(at, 'height')) })
  const block = (at: number, key: string, optional = false): PixelTextBlock | undefined => {
    const value = fields.value(at, key) as PixelTextBlock
    if (value === undefined && optional) return undefined
    return value
  }
  const selected = (at: number, keys: readonly string[]) => Object.fromEntries(keys.filter(key => fields.field(at, key) !== undefined).map(key => [key, fields.value(at, key)]))
  const addGroup = (at: number, parent?: number): number => {
    const id = fields.string(at, 'id'), semanticOwner = identities.intern({ id, role: 'group', ...(parent !== undefined ? { parent } : {}) }), reference = groups.length, children: number[] = []
    groupIds.set(id, semanticOwner)
    const source = selected(at, ['id', 'label', 'labelContent', 'concurrencyRegion', 'headerMinHeight', 'titleOffset', 'poolLane', 'sideHeader']) as RouteDrawingInputs['groups'][number]['source']
    groups.push({ owner: semanticOwner, box: frame(at, semanticOwner, 'group'), source, labelBlock: block(at, 'labelBlock')!, headerHeight: fields.number(at, 'headerHeight'), children,
      inlineStyle: fields.value(at, 'inlineStyle') as RouteGroup['inlineStyle'] })
    for (const child of fields.list(required(at, 'children'))) children.push(addGroup(child, semanticOwner))
    children; return reference
  }
  for (const at of fields.list(rootsField)) roots.push(addGroup(at))
  for (const at of nodeFields) {
    const id = fields.string(at, 'id'), parentId = nodeParents.get(id), parent = typeof parentId === 'string' ? groupIds.get(parentId) : undefined
    const classNames = fields.value(at, 'classNames') as string[] | undefined
    const semanticOwner = identities.intern({ id, role: nodeRole({ shape: fields.value(at, 'shape') }), ...(parent !== undefined ? { parent } : {}), ...(classNames ? { classNames } : {}) })
    nodeIds.set(id, semanticOwner)
    nodes.push({ owner: semanticOwner, box: frame(at, semanticOwner, 'node'), source: selected(at, ['id', 'label', 'labelContent', 'shape', 'semanticShape', 'borders', 'floatingNoteId', 'href', 'icon', 'image', 'imageFrame', 'iconForm']) as RouteDrawingInputs['nodes'][number]['source'],
      labelBlock: block(at, 'labelBlock')!, iconFallbackBlock: block(at, 'iconFallbackBlock', true), inlineStyle: fields.value(at, 'inlineStyle') as RouteNode['inlineStyle'], classNames })
  }
  const path = (at: number, semanticOwner: number): number => {
    const points = fields.list(at), start = geometry.points.length
    for (const point of points) geometry.appendPoint({ owner: semanticOwner, role: 'route', x: fields.number(point, 'x'), y: fields.number(point, 'y') })
    return geometry.appendPath({ owner: semanticOwner, pointStart: start, pointCount: points.length })
  }
  const constructions: object[] = []
  for (const at of edgeFields) {
    const source = fields.string(at, 'source'), target = fields.string(at, 'target'), from = (groupIds.get(source) ?? nodeIds.get(source))!, to = (groupIds.get(target) ?? nodeIds.get(target))!
    const index = edges.length, semanticOwner = identities.intern({ id: `final-route:${index}`, role: 'edge', from, to })
    const presentation = selected(at, ['source', 'target', 'id', 'edgeIndex', 'label', 'labelContent', 'style', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker', 'curve', 'animate', 'animation', 'inlineStyle', 'classNames', 'routeCertificate']) as RouteEdge['presentation']
    const anchor = fields.reference(at, 'labelPosition'), label = anchor === undefined ? undefined : geometry.appendPoint({ owner: semanticOwner, role: 'text-anchor', x: fields.number(anchor, 'x'), y: fields.number(anchor, 'y') })
    edges.push({ owner: semanticOwner, from, to, labelPositionPresent: fields.field(at, 'labelPosition') !== undefined, path: path(required(at, 'points'), semanticOwner), ...(label !== undefined ? { label } : {}), presentation, labelBlock: block(at, 'labelBlock', true) })
    const token = {}; transferConstructedBundleRoute(program.witnesses[at]!, token); constructions.push(token)
  }
  const noteFields = fields.reference(graph, 'notes')
  for (const at of noteFields === undefined ? [] : fields.list(noteFields)) {
    const id = fields.string(at, 'id'), target = fields.string(at, 'target'), targetOwner = (nodeIds.get(target) ?? groupIds.get(target))!, targetKind = nodeIds.has(target) ? 'node' : 'group'
    const noteOwner = identities.intern({ id, role: 'note' }), box = frame(at, noteOwner, 'region')
    const source = selected(at, ['id', 'target', 'side', 'text', 'textContent']) as RouteNote['source']
    notes.push({ source, owner: noteOwner, targetOwner, targetKind, box, textBlock: block(at, 'textBlock')!, ...(fields.scalar(at, 'across') === true ? { across: true as const } : {}),
      textAnchor: geometry.appendPoint({ owner: noteOwner, role: 'text-anchor', x: geometry.boxes.x[box]! + geometry.boxes.width[box]! / 2, y: geometry.boxes.y[box]! + geometry.boxes.height[box]! / 2 }) })
  }
  const box = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]! })
  for (const [at, note] of notes.entries()) {
    const target = note.targetKind === 'node' ? nodes.find(row => row.owner === note.targetOwner) : groups.find(row => row.owner === note.targetOwner)
    const targetFrame = target!
    const leader = drawnStateNoteLeader({ ...box(note.box), side: note.source.side, across: note.across }, box(targetFrame.box), visit => {
      for (const node of nodes) if (node.source.id !== note.source.target) visit(box(node.box))
      for (const group of groups) if (group.source.id !== note.source.target) visit(box(group.box))
      for (const other of notes) if (other !== note && other.source.id !== note.source.target) visit(box(other.box))
    })
    if (leader) { const start = geometry.points.length; for (const point of leader) geometry.appendPoint({ owner: note.owner, role: 'route', ...point }); notes[at] = { ...note, leader: geometry.appendPath({ owner: note.owner, pointStart: start, pointCount: leader.length }) } }
  }
  const canvasOwner = identities.intern({ id: 'final-canvas', role: 'chrome' }), canvas = geometry.appendBox({ owner: canvasOwner, role: 'region', ...rectangleFromSize(0, 0, fields.number(graph, 'width'), fields.number(graph, 'height')) })
  let title: RouteTitle | undefined
  const titleField = fields.reference(graph, 'title')
  if (titleField !== undefined) {
    const titleOwner = identities.intern({ id: 'diagram-title', role: 'title' }), anchor = geometry.appendPoint({ owner: titleOwner, role: 'text-anchor', x: fields.number(titleField, 'x'), y: fields.number(titleField, 'y') })
    title = { owner: titleOwner, anchor, canvas, text: fields.string(titleField, 'text'), block: block(titleField, 'block')! }
  }
  nodes; groups; edges; notes; roots
  // The entry authorizes construction, not the lifetime of the consumer.
  // Its private rows/metadata now belong to this fresh slab. Eviction or the
  // request callback ending does not invalidate already-written output.
  const drawing: RouteDrawingInputs = { geometry, identities, nodes, groups, edges, notes,
    point(at) { return { x: geometry.points.x[at]!, y: geometry.points.y[at]! } },
    transferConstruction(at, target) {
      const edge = edges[at]!
      const start = geometry.paths.pointStart[edge.path]!, count = geometry.paths.pointCount[edge.path]!
      if (hasConstructedGeometryRoute(constructions[at]!, edge.presentation, Array.from({ length: count }, (_, index) => drawing.point(start + index)))) transferConstructedBundleRoute(constructions[at]!, target)
    },
    withJournal<T>(run: () => T): T { const checkpoint = geometry.checkpoint(); try { const result = run(); geometry.commit(checkpoint); return result } catch (error) { geometry.rollback(checkpoint); throw error } },
  }
  const owner = { drawing }
  return { owner, canvas, title, groupRoots: roots, hasConstructed(at: number) {
    const edge = edges[at]!
    const start = geometry.paths.pointStart[edge.path]!, count = geometry.paths.pointCount[edge.path]!
    return hasConstructedGeometryRoute(constructions[at]!, edge.presentation, Array.from({ length: count }, (_, index) => drawing.point(start + index)))
  } }
}
