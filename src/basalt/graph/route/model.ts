import { drawnStateNoteLeader } from '../../../state-note-connector.ts'
import type { CachedFinalGraphProgram } from '../../../experimental/position-cache.ts'
import { finalGraphProgramFields } from '../../../layout/positioned-values.ts'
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
import { retainConstructedGeometryRoutes, hasConstructedGeometryRoute, constructedGeometryBeforeRewrite, retainConstructedGeometryAfterRewrite, checkpointConstructedGeometry, reindexConstructedGeometryRoute, type BundleRouteGeometry } from '../../../layout/bundle-routes.ts'
import { bindLayoutRouteEligibility, ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { routePointBends, routePointStraight } from '../../../layout/route-values.ts'
import type { GraphPlacementInputObservation } from '../../../layout-engine.ts'
import type { MermaidGraph, MermaidNode, MermaidSubgraph, PositionedEdge, PositionedGroup, StateNoteSpec } from '../../../types.ts'
import type { resolveNodeInlineStyle } from '../../../color-resolver.ts'
import { type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { resolveLabelContent, type LabelContent } from '../../../shared/display-text.ts'
import type { LayoutAuthoredGraph } from '../../../layout/certification.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { Rectangle } from '../../../shared/rectangle.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { createSpatialIndex } from '../../core/index.ts'
import type { GeometryView, GeometrySlab, SpatialIndex, GeometryCheckpoint } from '../../core/geometry.ts'
import type { DirectPlacement } from '../place/direct.ts'
import type { DensePlacementTopology } from '../place/topology.ts'
import type { IdentityEntry, IdentityTable } from '../../core/tables.ts'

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
export type RouteLayoutEdge = Pick<RouteEdge, 'owner' | 'from' | 'to' | 'path' | 'sourceIndex' | 'presentation' | 'labelBlock' | 'label'>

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
  readonly edges: readonly Pick<RouteEdge, 'owner' | 'from' | 'to' | 'path' | 'label' | 'labelPositionPresent' | 'presentation' | 'labelBlock'>[]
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
export function createRouteStorage(placement: DirectPlacement, topology: DensePlacementTopology, graph: MermaidGraph, setup: RoutingSetup, junction?: RouteJunctionInput) {
  const pendingJunction = junction
  const noteSources = graph.stateNotes ?? []
  const noteOwners = noteSources.map(source => placement.identities.intern({ id: source.id, role: 'note' }))

  const geometry = createGeometrySlab('raw-pixel', placement.identities)
  const old = placement.geometry
  for (let at = 0; at < old.boxes.length; at++) geometry.appendBox({ owner: old.boxes.owner[at]!, role: old.boxes.role[at]!, x: old.boxes.x[at]! / 128, y: old.boxes.y[at]! / 128, width: old.boxes.width[at]! / 128, height: old.boxes.height[at]! / 128, right: old.boxes.right[at]! / 128, bottom: old.boxes.bottom[at]! / 128 })
  const portPoints = placement.ports.map(port => geometry.appendPoint({ owner: old.points.owner[port.point]!, role: 'port', x: old.points.x[port.point]! / 128, y: old.points.y[port.point]! / 128 }))
  const index = createSpatialIndex(geometry), groupRoots: number[] = [], notes: RouteNote[] = []
  let nodes: RouteNode[] = [], groups: RouteGroup[] = [], edges: RouteEdge[] = []
  let bundleTokens: object[] = [], bundleMembers = new Set<number>()
  const setupStyle = setup.style
  const lineWidth = setupStyle.lineWidth
  let bends = 0, straight = 0
  const addContributions = (visible: boolean, count: number, sign: 1 | -1): void => { if (visible) { bends += sign * routePointBends(count); straight += sign * routePointStraight(count) } }
  const remember = geometry.recordUndo
  // Only the own-anchor/own-vertex relation exists in this producer closure.
  // These tags contain reference decisions, never coordinates or old geometry.
  // A fresh version object on every publication cannot ABA after rollback.
  type SourceVertex = { readonly path: number; version: object; vertex: number }
  type SourcePath = { readonly version: object; readonly vertices: readonly SourceVertex[]; readonly reference: object; readonly pointReferences: readonly object[] }
  const sourcePaths = new Map<number, SourcePath>(), sourceAnchors = new Map<number, SourceVertex>()
  const sourceReads = new WeakMap<object, SourceVertex>()
  const arrayReads = new WeakMap<object, object>(), pointReads = new WeakMap<object, object>(), anchorReferences = new Map<number, object>()
  const reference = (reads: WeakMap<object, object>, value: object): object => {
    let token = reads.get(value)
    if (!token) { token = {}; reads.set(value, token) }
    return token
  }
  const anchorReference = (row: number, token: object | undefined): void => {
    const before = anchorReferences.get(row)
    if (before === token) return
    remember(() => { if (before) anchorReferences.set(row, before); else anchorReferences.delete(row) })
    if (token) anchorReferences.set(row, token); else anchorReferences.delete(row)
  }
  const sourcePath = (path: number, value: SourcePath | undefined): void => {
    const before = sourcePaths.get(path)
    remember(() => { if (before) sourcePaths.set(path, before); else sourcePaths.delete(path) })
    if (value) sourcePaths.set(path, value); else sourcePaths.delete(path)
  }
  const sourceAnchor = (row: number, value: SourceVertex | undefined): void => {
    const before = sourceAnchors.get(row)
    if (before === value) return
    remember(() => { if (before) sourceAnchors.set(row, before); else sourceAnchors.delete(row) })
    if (value) sourceAnchors.set(row, value); else sourceAnchors.delete(row)
  }
  const publishSourcePath = (path: number, values: readonly { x: number; y: number }[]): void => {
    const version = {}
    const vertices = values.map((value, vertex) => {
      const origin = sourceReads.get(value)
      return origin?.path === path ? origin : { path, version, vertex }
    })
    sourcePath(path, { version, vertices, reference: reference(arrayReads, values), pointReferences: values.map(value => reference(pointReads, value)) })
    values.forEach((value, vertex) => {
      const origin = vertices[vertex]!, beforeVersion = origin.version, beforeVertex = origin.vertex
      if (beforeVersion !== version || beforeVertex !== vertex) {
        remember(() => { origin.version = beforeVersion; origin.vertex = beforeVertex })
        origin.version = version; origin.vertex = vertex
      }
      // Fresh scratch tags may survive a discarded proposal weakly: membership
      // in the restored version, not a physical row number, admits a borrow.
      sourceReads.set(value, origin)
    })
  }
  const sourceAnchorVertex = (at: number): number | undefined => {
    const edge = edges[at]!, origin = edge.label === undefined ? undefined : sourceAnchors.get(edge.label), current = sourcePaths.get(edge.path)
    return origin && current && origin.path === edge.path && origin.version === current.version && current.vertices[origin.vertex] === origin ? origin.vertex : undefined
  }
  const box = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]!, right: geometry.boxes.right[at]!, bottom: geometry.boxes.bottom[at]! })
  const point = (at: number) => {
    const value = { x: geometry.points.x[at]!, y: geometry.points.y[at]! }, origin = sourceAnchors.get(at)
    if (origin) sourceReads.set(value, origin)
    const token = anchorReferences.get(at)
    if (token) pointReads.set(value, token)
    return value
  }
  const pathPoints = (at: number) => {
    const start = geometry.paths.pointStart[at]!, count = geometry.paths.pointCount[at]!, source = sourcePaths.get(at)
    const values: ReturnType<typeof point>[] = []
    for (let i = 0; i < count; i++) {
      const value = point(start + i), origin = source?.vertices[i]
      if (origin) sourceReads.set(value, origin)
      const token = source?.pointReferences[i]
      if (token) pointReads.set(value, token)
      values.push(value)
    }
    const token = source?.reference
    if (token) arrayReads.set(values, token)
    return values
  }
  const writePath = (owner: number, values: readonly { x: number; y: number }[]): number => {
    const pointStart = geometry.points.length
    for (const value of values) geometry.appendPoint({ owner, role: 'route', x: value.x, y: value.y })
    const input = { owner, pointStart, pointCount: values.length }
    return geometry.appendPath(input)
  }
  const bundleJustifiesBends = (at: number): boolean => bundleMembers.has(at) && hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path))
  const bendContribution = (at: number): number => edges[at]!.presentation.style === 'invisible' || bundleJustifiesBends(at) ? 0 : routePointBends(geometry.paths.pointCount[edges[at]!.path]!)
  const eligibility = bindLayoutRouteEligibility(geometry, setup.style)
  // Private copies and the authored expansion each publish a fresh actual
  // unregistered source roster. Eligibility remains a live context query.
  let sourceRoster: readonly number[] | undefined
  const ownsInputs = (style: typeof setup.style): boolean => sourceRoster === undefined ? eligibility(style) : ownsLayoutRouteInputs(sourceRoster, style)
  const sourceReferences = (at: number): Readonly<{ points: object; vertices: readonly object[]; label?: object }> => {
    const edge = edges[at]!
    return { points: sourcePaths.get(edge.path)!.reference, vertices: sourcePaths.get(edge.path)!.pointReferences,
      ...(edge.label === undefined ? {} : { label: anchorReferences.get(edge.label) }) }
  }
  const hasConstructed = (at: number): boolean => hasConstructedGeometryRoute(bundleTokens[at]!, edges[at]!.presentation, pathPoints(edges[at]!.path))
  const appendEdge = (value: Omit<RouteEdge, 'path' | 'label' | 'labelPositionPresent'>, points: readonly { x: number; y: number }[], label?: { x: number; y: number }): number => {
    const at = edges.length, pointCount = points.length, path = writePath(value.owner, points)
    const anchor = label ? geometry.appendPoint({ owner: value.owner, role: 'text-anchor', ...label }) : undefined
    publishSourcePath(path, points)
    if (anchor !== undefined && label) { sourceAnchor(anchor, sourceReads.get(label)); anchorReference(anchor, reference(pointReads, label)) }
    const visible = value.presentation.style !== 'invisible'
    addContributions(visible, pointCount, 1)
    remember(() => { edges.length = at; bundleTokens.length = at; bundleMembers.delete(at); addContributions(visible, pointCount, -1) })
    bundleTokens.push({})
    const row = { ...value, path, labelPositionPresent: true, ...(anchor !== undefined ? { label: anchor } : {}) }
    edges.push(row); return at
  }
  const storage = {
    ...inputData(),
    refreshInputs, publishJunctionExpansion, withPointCopy,
    ownsLayoutInputs: (): boolean => ownsInputs(storage.setup.style),
    placement, topology, graph, setup, geometry, index, portPoints,
    nodes, groups, groupRoots, edges, notes,
    box, point, pathPoints,
    sourceAnchorVertex,
    /** Coordinate-free identities of the actual source array/anchor values.
     * Publication epochs and geometry revision do not establish these facts. */
    sourceReferences,
    /** Actual source private-copy boundary. Conditional publication keeps the
     * old route-array or old anchor reference independently. */
    beginSourceValueCopy() {
      const before = edges.map(edge => ({ path: edge.path, route: sourcePaths.get(edge.path)!, label: edge.label, anchor: edge.label === undefined ? undefined : sourceAnchors.get(edge.label), anchorReference: edge.label === undefined ? undefined : anchorReferences.get(edge.label) }))
      for (const row of before) {
        const version = {}
        sourcePath(row.path, { version, vertices: row.route.vertices.map((_, vertex) => ({ path: row.path, version, vertex })), reference: {}, pointReferences: row.route.vertices.map(() => ({})) })
        if (row.label !== undefined) { sourceAnchor(row.label, undefined); anchorReference(row.label, {}) }
      }
      return { publish(pointsChanged: (at: number) => boolean, labelChanged: (at: number) => boolean) {
        before.forEach((row, at) => {
          if (!pointsChanged(at)) sourcePath(row.path, row.route)
          const label = edges[at]!.label
          if (!labelChanged(at) && label !== undefined) { sourceAnchor(label, row.anchor); anchorReference(label, row.anchorReference) }
        })
      } }
    },
    /** Capture only decisions genuinely produced inside a private trial.
     * Replaying a full source candidate owns fresh live reference versions. */
    captureSourceAnchorDecisions() {
      const decisions = edges.map((_, at) => sourceAnchorVertex(at))
      return () => {
        decisions.forEach((vertex, at) => {
          const edge = edges[at]!
          if (edge.label !== undefined) {
            sourceAnchor(edge.label, vertex === undefined ? undefined : sourcePaths.get(edge.path)!.vertices[vertex])
            if (vertex !== undefined) anchorReference(edge.label, sourcePaths.get(edge.path)!.pointReferences[vertex])
          }
        })
      }
    },
    get preContractMetrics() { return { bends, straight } },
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
      if (note.textAnchor !== undefined) { geometry.setPoint(note.textAnchor, { owner: note.owner, role: 'text-anchor', ...value }); return }
      const textAnchor = geometry.appendPoint({ owner: note.owner, role: 'text-anchor', ...value })
      remember(() => { notes[at] = note })
      notes[at] = { ...note, textAnchor }
    },
    setNoteLeader(at: number, values: readonly { x: number; y: number }[] | undefined): void {
      const note = notes[at]
      if (!note) throw new RangeError('Unknown note row')
      if (values?.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) throw new RangeError('Note leader coordinates must be finite')
      if (note.leader !== undefined) {
        geometry.replacePathPoints(note.leader, note.owner, values ?? [])
        if (values) return
        const { leader: _leader, ...rest } = note
        remember(() => { notes[at] = note }); notes[at] = rest
        return
      }
      if (!values) return
      const leader = writePath(note.owner, values)
      remember(() => { notes[at] = note }); notes[at] = { ...note, leader }
    },
    addEdge(value: Omit<RouteEdge, 'path' | 'label' | 'labelPositionPresent'>, points: readonly { x: number; y: number }[], label?: { x: number; y: number }): number {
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
      remember(() => { edges[at] = edge }); edges[at] = { ...edge, presentation: { ...edge.presentation, routeCertificate: certificate } }
    },
    clearRouteCertificate(at: number): void {
      const edge = edges[at]!
      if (Object.hasOwn(edge.presentation, 'routeCertificate') && edge.presentation.routeCertificate === undefined) return
      remember(() => { edges[at] = edge }); edges[at] = { ...edge, presentation: { ...edge.presentation, routeCertificate: undefined } }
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
      geometry.replacePathPoints(edge.path, edge.owner, values)
      publishSourcePath(edge.path, values)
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
      if (value && edge.label !== undefined) { geometry.setPoint(edge.label, { owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y }); sourceAnchor(edge.label, sourceReads.get(value)); anchorReference(edge.label, reference(pointReads, value)); return }
      if (value && edge.label === undefined) {
        const label = geometry.appendPoint({ owner: edge.owner, role: 'text-anchor', x: value.x, y: value.y })
        sourceAnchor(label, sourceReads.get(value)); anchorReference(label, reference(pointReads, value))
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
    const frame = storage.checkpoint(), before = { graph, nodes, groups, edges, bundleTokens, bundleMembers, bends, straight, sourceRoster, layout: storage.layout, lanes: storage.lanes, final: storage.final, noteInputs: storage.noteInputs, drawing: storage.drawing }
    let closed = false
    remember(() => {
      graph = before.graph; nodes = before.nodes; groups = before.groups; edges = before.edges; bundleTokens = before.bundleTokens; bundleMembers = before.bundleMembers
      bends = before.bends; straight = before.straight; sourceRoster = before.sourceRoster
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
          const row = { ...edge, owner, from: identity.from!, to: identity.to!, sourceIndex: at, presentation }
          tokens.set(row, token)
          if (memberRows.has(edge)) memberRows.add(row)
          const undo = checkpointConstructedGeometry(token); remember(undo)
          reindexConstructedGeometryRoute(token, presentation, witness)
          return row
        },
        joined(at, points) {
          const owner = owners[at]!, identity = placement.identities.entries[owner]!, path = writePath(owner, points)
          publishSourcePath(path, points)
          const route = contraction.routes[at] as readonly [number, number]
          const collector = before.edges.find(edge => edge.sourceIndex === route[0]), distributor = before.edges.find(edge => edge.sourceIndex === route[1])
          const row: RouteEdge = { sourceIndex: at, labelPositionPresent: false, owner, from: identity.from!, to: identity.to!, path,
            presentation: graphEdgePresentation(authored, at), segments: [...(collector?.segments ?? []), ...(distributor?.segments ?? [])] }
          tokens.set(row, {})
          return row
        },
        setClaim(edge, certificate) { edge.presentation.routeCertificate = certificate },
        source: edge => edge.presentation.source,
        retain(values) { for (const fan of values) if (fan.length >= 2) fans.push(fan) },
      })
      const keptPaths = new Set(expanded.map(edge => edge.path))
      for (const edge of before.edges) if (!keptPaths.has(edge.path)) geometry.replacePathPoints(edge.path, edge.owner, [])
      graph = authored
      nodes = before.nodes.filter(row => !junctions.has(row.source.id))
      groups = before.groups.map(row => { const source = originalGroups.get(row.source.id)!; return { ...row, source } })
      edges = expanded
      sourceRoster = edges.map((_, at) => at)
      bundleTokens = expanded.map(row => tokens.get(row)!); bundleMembers = new Set(expanded.flatMap((row, at) => memberRows.has(row) ? [at] : []))
      bends = 0; straight = 0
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
          const presentation = { ...edge.presentation }; remember(() => { edges[at] = edge }); edges[at] = { ...edge, presentation }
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
    const semanticOwner = identities.intern({ id, role: 'node', ...(parent !== undefined ? { parent } : {}), ...(classNames ? { classNames } : {}) })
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
