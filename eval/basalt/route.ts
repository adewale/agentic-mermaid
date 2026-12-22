import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { currentAdapter, difference, revision, snapshot, trackedChanges, type Capture, type PassSnapshot, type Value } from './oracle.ts'
import type { PassMetrics } from '../../src/layout/pass.ts'
import type { RouteStorage } from '../../src/basalt/graph/route/model.ts'
import type { GraphPlacementInputObservation } from '../../src/layout-engine.ts'
import type { RenderOptions, PositionedGraph } from '../../src/types.ts'
import { ownedLabelContent } from '../../src/layout/positioned-metadata.ts'

/** Evaluation projection only. Runtime route consumers read slab primitives;
 * this does not create a positioned runtime or run any legacy route pass. */
export function routeGeometry(state: RouteStorage, nodesFrozen = false): Value {
  const { placement } = state
  const rectangle = (at: number) => { const { x, y, width, height } = state.box(at); return { x, y, width, height } }
  const group = (at: number): unknown => {
    const value = state.groups[at]!, source = value.source
    return { id: placement.nodes[value.placed]!.id, label: source.label ?? '', labelBlock: value.labelBlock,
      ...(source.labelContent ? { labelContent: ownedLabelContent(source.labelContent) } : {}), ...rectangle(value.box), children: value.children.map(group),
      ...(source.headerMinHeight !== undefined ? { headerMinHeight: source.headerMinHeight } : {}), ...(source.concurrencyRegion ? { concurrencyRegion: true } : {}),
      ...(value.inlineStyle ? { inlineStyle: value.inlineStyle } : {}), headerHeight: value.headerHeight,
    }
  }
  return snapshot({
    nodes: state.nodes.map(value => { const source = value.source; return { id: placement.nodes[value.placed]!.id, label: source.label,
      ...(source.labelContent ? { labelContent: ownedLabelContent(source.labelContent) } : {}), labelBlock: value.labelBlock, shape: source.shape,
      ...(source.borders !== undefined ? { borders: source.borders } : {}), ...(source.floatingNoteId !== undefined ? { floatingNoteId: source.floatingNoteId } : {}), ...(source.semanticShape !== undefined ? { semanticShape: source.semanticShape } : {}),
      ...rectangle(value.box), inlineStyle: value.inlineStyle, classNames: value.classNames,
      ...(source.icon ? { icon: source.icon } : {}), ...(source.image ? { image: source.image } : {}), ...(source.imageFrame ? { imageFrame: source.imageFrame } : {}), ...(source.iconForm ? { iconForm: source.iconForm } : {}), ...(source.href ? { href: source.href } : {}),
      ...(value.iconFallbackBlock ? { iconFallbackBlock: value.iconFallbackBlock } : {}),
    } }),
    edges: state.edges.map(value => ({ ...value.presentation, points: state.pathPoints(value.path), labelPosition: value.label === undefined ? undefined : state.point(value.label), ...(value.labelBlock ? { labelBlock: value.labelBlock } : {}) })),
    groups: state.groupRoots.map(group), notes: state.notes.map(note => ({ ...note.source, ...(note.across ? { across: true } : {}), textBlock: note.textBlock, ...rectangle(note.box) })), frozen: nodesFrozen,
  })
}

/** At stages1–3 no bundle/certificate producer has run. Count the frozen
 * source artifact independently of the candidate's maintained counters. */
function referenceLayerMetrics(value: Value | undefined): { bends: number; straight: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.edges)) throw new Error('Missing source metric boundary')
  let bends = 0, straight = 0
  for (const edge of value.edges) {
    if (!edge || typeof edge !== 'object' || Array.isArray(edge) || !Array.isArray(edge.points)) throw new Error('Missing source metric route')
    if (edge.routeCertificate !== undefined) throw new Error('Pre-contract metric source unexpectedly has a certificate')
    if (edge.style !== 'invisible') { bends += Math.max(0, edge.points.length - 2); if (edge.points.length === 2) straight++ }
  }
  return { bends, straight }
}

if (import.meta.main) {
  const arg = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] }
  if (!arg('--reference') || !arg('--out') || !arg('--reference-source')) throw new Error('Usage: bun eval/basalt/route.ts --reference schema2-capture --out report.json --reference-source frozen-checkout [--root checkout] [--id substring] [--family flowchart|state]')
  const root = resolve(arg('--root') ?? join(import.meta.dir, '../..')), referenceRoot = resolve(arg('--reference')!)
  const manifest = JSON.parse(readFileSync(join(referenceRoot, 'manifest.json'), 'utf8')) as { schema: number; revision: string; dirty: string[]; adapterTracked: boolean; options: RenderOptions; rows: { id: string; family: string; sourceSha256: string; file: string }[] }
  if (manifest.schema !== 2) throw new Error('Route comparison requires frozen schema2 input')
  const engine = await import(resolve(root, 'src/layout-engine.ts')) as typeof import('../../src/layout-engine.ts')
  const topologyModule = await import(resolve(root, 'src/basalt/graph/place/topology.ts')) as typeof import('../../src/basalt/graph/place/topology.ts')
  const direct = await import(resolve(root, 'src/basalt/graph/place/direct.ts')) as typeof import('../../src/basalt/graph/place/direct.ts')
  const ids = await import(resolve(root, 'src/basalt/core/ids.ts')) as typeof import('../../src/basalt/core/ids.ts')
  const route = await import(resolve(root, 'src/basalt/graph/route/index.ts')) as typeof import('../../src/basalt/graph/route/index.ts')
  const referenceSource = resolve(arg('--reference-source')!), referenceSourceRevision = revision(referenceSource), referenceSourceDirty = trackedChanges(referenceSource)
  if (referenceSourceRevision !== manifest.revision || referenceSourceDirty.length) throw new Error('Frozen metric source must be clean at the reference revision')
  // Measure the retained SOURCE payload using its original, independently
  // frozen rubric. This is evaluation-only; no legacy graph is candidate output.
  const referenceRubric = await import(resolve(referenceSource, 'src/layout-rubric.ts')) as typeof import('../../src/layout-rubric.ts')
  const referenceMetrics = (value: Value | undefined) => {
    const counts = referenceLayerMetrics(value), positioned = value as unknown as PositionedGraph
    if (!Array.isArray(positioned.nodes)) throw new Error('Missing source node metric boundary')
    return { ...counts, portRate: referenceRubric.portEndpointRate(positioned, true), crossings: referenceRubric.countEdgeCrossings(positioned.edges) }
  }
  const referenceBundles = await import(resolve(referenceSource, 'src/layout/bundle-routes.ts')) as typeof import('../../src/layout/bundle-routes.ts')
  let sourceBundles = new Map<string, Value>(), sourceBundleMetrics = new Map<number, { before: { bends: number; straight: number }; after: { bends: number; straight: number } }>(), sourceRankMetrics = new Map<number, { bends: number; straight: number }>()
  let sourceClipMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceClipBefore = new Map<number, PassMetrics>()
  let sourceDuplicateMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceDuplicateBefore = new Map<number, PassMetrics>()
  let sourceParallelMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceParallelBefore = new Map<number, PassMetrics>(), sourceTracksSeated = new Map<number, boolean>()
  let sourceFanoutMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceFanoutBefore = new Map<number, PassMetrics>()
  let sourceSeatMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceSeatBefore = new Map<number, PassMetrics>()
  let sourceExchangeMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceExchangeBefore = new Map<number, PassMetrics>()
  let sourceContractMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceContractBefore = new Map<number, PassMetrics>()
  let sourceFinishMetrics = new Map<number, { before: PassMetrics; after: PassMetrics }>(), sourceFinishBefore = new Map<number, PassMetrics>(), sourceTitleRepairs = new Map<number, number | undefined>()
  const lateStages = ['seatArrivalsOnSourceLanes', 'exchangeCrossedArrivals', 'applyRouteContracts']
  const tailStages = ['rerouteEdgesThroughNodes', 'settleEdgeLabels', 'closeRouteContracts', 'translateGeometryToNonNegativeOrigin', 'placeStateNotes']
  const unmeteredTailStages = tailStages.filter(pass => pass !== 'closeRouteContracts')
  const meteredStages = ['bundleEdgePaths', 'clipEdgeToShape', 'applySymmetricFanoutEmissions', 'applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes', ...lateStages, 'closeRouteContracts']
  const ownershipStages = [...meteredStages, ...unmeteredTailStages]
  // Construction membership and its valid record are decisions, not geometry.
  // Observe the unchanged source producer explicitly; old captures cannot
  // silently stand in for this newly consumed decision boundary.
  const sourceAdapter = await currentAdapter(referenceSource, undefined, (checkpoint, context) => {
    if (checkpoint.pass === 'honorLinkRankDistance' || checkpoint.pass === 'bundleEdgePaths') {
      const measured = referenceRubric.measureRubricMetrics(context.graph, { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }, ['bends', 'straight'], context.style, context.bundled)
      const metrics = { bends: measured.bends!, straight: measured.straight! }
      if (checkpoint.pass === 'honorLinkRankDistance') sourceRankMetrics.set(checkpoint.attempt, metrics)
      else { const before = sourceRankMetrics.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-bundle metric boundary'); sourceBundleMetrics.set(checkpoint.attempt, { before, after: metrics }) }
    }
    if (checkpoint.pass === 'bundleEdgePaths' || checkpoint.pass === 'clipEdgeToShape') {
      const metrics = referenceRubric.measureRubricMetrics(context.graph, { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }, ['portRate', 'endpointApproaches'], context.style, context.bundled)
      if (checkpoint.pass === 'bundleEdgePaths') sourceClipBefore.set(checkpoint.attempt, metrics)
      else { const before = sourceClipBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-clip metric boundary'); sourceClipMetrics.set(checkpoint.attempt, { before, after: metrics }) }
    }
    if (checkpoint.pass === 'clipEdgeToShape' || checkpoint.pass === 'applySymmetricFanoutEmissions') {
      const metrics = referenceRubric.measureRubricMetrics(context.graph, { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }, ['symErr', 'bends'], context.style, context.bundled)
      if (checkpoint.pass === 'clipEdgeToShape') sourceFanoutBefore.set(checkpoint.attempt, metrics)
      else { const before = sourceFanoutBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-fanout metric boundary'); sourceFanoutMetrics.set(checkpoint.attempt, { before, after: metrics }) }
    }
    if (checkpoint.pass === 'applySymmetricFanoutEmissions' || checkpoint.pass === 'applySymmetricParallelEdgeLanes') {
      const metrics = referenceRubric.measureRubricMetrics(context.graph, { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }, ['symErr', 'crossings'], context.style, context.bundled)
      if (checkpoint.pass === 'applySymmetricFanoutEmissions') sourceParallelBefore.set(checkpoint.attempt, metrics)
      else { const before = sourceParallelBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-parallel metric boundary'); sourceParallelMetrics.set(checkpoint.attempt, { before, after: metrics }); sourceTracksSeated.set(checkpoint.attempt, context.tracksSeated === true) }
    }
    if (['applySymmetricFanoutEmissions', 'applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes'].includes(checkpoint.pass)) {
      const metrics = referenceRubric.measureRubricMetrics(context.graph, { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }, ['crossings', 'parallelOverlaps'], context.style, context.bundled)
      if (checkpoint.pass !== 'applyParallelDuplicateLanes') sourceDuplicateBefore.set(checkpoint.attempt, metrics)
      else { const before = sourceDuplicateBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-duplicate metric boundary'); sourceDuplicateMetrics.set(checkpoint.attempt, { before, after: metrics }) }
    }
    if (['applySymmetricFanoutEmissions', 'applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes', ...lateStages].includes(checkpoint.pass)) {
      const measure = (metrics: readonly import('../../src/layout/pass.ts').RubricMetric[]) => referenceRubric.measureRubricMetrics(context.graph, { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }, metrics, context.style, context.bundled)
      if (!lateStages.includes(checkpoint.pass)) sourceSeatBefore.set(checkpoint.attempt, measure(['bends', 'crossings']))
      if (checkpoint.pass === 'seatArrivalsOnSourceLanes') {
        const before = sourceSeatBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-arrival metric boundary')
        sourceSeatMetrics.set(checkpoint.attempt, { before, after: measure(['bends', 'crossings']) }); sourceExchangeBefore.set(checkpoint.attempt, measure(['crossings']))
      }
      if (checkpoint.pass === 'exchangeCrossedArrivals') {
        const before = sourceExchangeBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-exchange metric boundary')
        sourceExchangeMetrics.set(checkpoint.attempt, { before, after: measure(['crossings']) }); sourceContractBefore.set(checkpoint.attempt, measure(['straight', 'hard', 'crossings', 'endpointApproaches', 'bends', 'portRate', 'opposingOverlaps']))
      }
      if (checkpoint.pass === 'applyRouteContracts') {
        const before = sourceContractBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-contract metric boundary')
        sourceContractMetrics.set(checkpoint.attempt, { before, after: measure(['straight', 'hard', 'crossings', 'endpointApproaches', 'bends', 'portRate', 'opposingOverlaps']) })
      }
    }
    if (checkpoint.pass === 'rerouteEdgesThroughNodes') sourceTitleRepairs.set(checkpoint.attempt, context.titleBandRepairs)
    if (checkpoint.pass === 'settleEdgeLabels' || checkpoint.pass === 'closeRouteContracts') {
      const metrics = referenceRubric.measureRubricMetrics(context.graph, { nodes: context.nodes, edges: context.edges, groups: context.groups, width: 0, height: 0 }, ['straight', 'bends'], context.style, context.bundled)
      if (checkpoint.pass === 'settleEdgeLabels') sourceFinishBefore.set(checkpoint.attempt, metrics)
      else { const before = sourceFinishBefore.get(checkpoint.attempt); if (!before) throw new Error('Missing source pre-closing metric boundary'); sourceFinishMetrics.set(checkpoint.attempt, { before, after: metrics }) }
    }
    if (ownershipStages.includes(checkpoint.pass)) sourceBundles.set(`${checkpoint.attempt}:${checkpoint.pass}`, snapshot(context.edges.flatMap((edge, index) => context.bundled.has(edge) ? [{ index, edgeIndex: edge.edgeIndex, constructed: referenceBundles.hasConstructedBundleRoute(edge) }] : [])))
  })
  const sourceRevision = revision(root), dirty = trackedChanges(root), sources = new Map((await realDiagrams(root)).map(diagram => [diagram.id, diagram]))
  const selected = manifest.rows.filter(row => ['flowchart', 'state'].includes(row.family) && (!arg('--family') || row.family === arg('--family')) && (!arg('--id') || row.id.includes(arg('--id')!)))
  if (!selected.length) throw new Error('No flowchart/state reference diagrams selected')
  const stages = ['extractEdgesRecursively', 'alignLayerNodes', 'equalizePeerNodeDimensions', 'alignPortLanes', 'centerPeerBarycenters', 'honorLinkRankDistance', 'bundleEdgePaths', 'clipEdgeToShape', 'applySymmetricFanoutEmissions', 'applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes', ...lateStages, ...tailStages]
  type Execution = { ran: boolean; revisionBefore: number; revisionAfter: number; geometry: Value }
  type Attempt = { stages: Record<string, Value>; metrics: Record<string, { before: PassMetrics; after: PassMetrics }>; error?: string; bundleOwnership: Record<string, Value>; tracksSeated?: boolean; titleBandRepairs?: number; parallel?: Execution; duplicate?: Execution; notes?: Execution; contacts?: { proposed: number; blocked: number; committed: number } }
  let pending: Attempt | undefined, byAttempt = new Map<number, Attempt>(), observed: PassSnapshot[] = [], source = ''
  let admittedGraph: GraphPlacementInputObservation['graph'] | undefined
  let admittedStyle: GraphPlacementInputObservation['routing']['style'] | undefined
  const adapter = await currentAdapter(root, undefined, checkpoint => { if (checkpoint.pass === 'initial' && pending) { byAttempt.set(checkpoint.attempt, pending); pending = undefined } if (stages.includes(checkpoint.pass)) observed.push(checkpoint) })
  const probe = (event: GraphPlacementInputObservation): void => {
    const attempt: Attempt = { stages: {}, metrics: {}, bundleOwnership: {} }; pending = attempt; admittedGraph = event.graph; admittedStyle = event.routing.style
    try {
      // Explicit private source-occurrence owners; no final public draw IDs.
      const identities = ids.createIdentityTable(source), canvas = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
      const groups = (values: typeof event.graph.subgraphs, parent?: number): void => { for (const group of values) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) } }
      groups(event.graph.subgraphs)
      for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
      const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'node') ?? identities.find(edge.source, 'group'), to: identities.find(edge.target, 'node') ?? identities.find(edge.target, 'group') }))
      const { target, topology } = topologyModule.createPlacementTopology(), prepared = event.produce(target), dense = topologyModule.compilePlacementTopology(topology, prepared.elkGraph)
      const placed = direct.placeGraph(dense, { identities, root: canvas, edges }, event.reuse, event.singleNodePadding)
      const result = route.extractDirectRoutes(placed, dense, event.graph, event.routing)
      attempt.stages.extractEdgesRecursively = routeGeometry(result.state); attempt.contacts = result.contacts
      attempt.metrics.alignLayerNodes = route.alignRouteLayers(result.state)
      attempt.stages.alignLayerNodes = routeGeometry(result.state)
      attempt.metrics.equalizePeerNodeDimensions = route.equalizeRoutePeers(result.state)
      attempt.stages.equalizePeerNodeDimensions = routeGeometry(result.state)
      attempt.metrics.alignPortLanes = route.alignRoutePorts(result.state)
      attempt.stages.alignPortLanes = routeGeometry(result.state)
      attempt.metrics.centerPeerBarycenters = route.centerRoutePeers(result.state)
      attempt.stages.centerPeerBarycenters = routeGeometry(result.state)
      route.honorRouteRanks(result.state)
      attempt.stages.honorLinkRankDistance = routeGeometry(result.state)
      const beforeBundle = result.state.preContractMetrics
      route.bundleRoutePaths(result.state)
      attempt.metrics.bundleEdgePaths = { before: beforeBundle, after: result.state.preContractMetrics }
      attempt.bundleOwnership.bundleEdgePaths = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
      attempt.stages.bundleEdgePaths = routeGeometry(result.state)
      attempt.metrics.clipEdgeToShape = route.clipRouteShapes(result.state)
      attempt.bundleOwnership.clipEdgeToShape = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
      attempt.stages.clipEdgeToShape = routeGeometry(result.state)
      attempt.metrics.applySymmetricFanoutEmissions = route.emitRouteFanouts(result.state)
      attempt.bundleOwnership.applySymmetricFanoutEmissions = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
      attempt.stages.applySymmetricFanoutEmissions = routeGeometry(result.state)
      const revisionBefore = result.state.geometry.revision
      const parallel = route.routeParallelLanes(result.state, prepared.tracks)
      attempt.parallel = { ran: parallel.ran, revisionBefore, revisionAfter: result.state.geometry.revision, geometry: routeGeometry(result.state) }
      attempt.tracksSeated = parallel.tracksSeated
      if (parallel.ran) {
        attempt.metrics.applySymmetricParallelEdgeLanes = { before: parallel.before!, after: parallel.after! }
        attempt.bundleOwnership.applySymmetricParallelEdgeLanes = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
        attempt.stages.applySymmetricParallelEdgeLanes = routeGeometry(result.state)
      }
      const duplicateRevisionBefore = result.state.geometry.revision, duplicate = route.routeDuplicateLanes(result.state, parallel)
      attempt.duplicate = { ran: duplicate.ran, revisionBefore: duplicateRevisionBefore, revisionAfter: result.state.geometry.revision, geometry: routeGeometry(result.state) }
      if (duplicate.ran) {
        attempt.metrics.applyParallelDuplicateLanes = { before: duplicate.before!, after: duplicate.after! }
        attempt.bundleOwnership.applyParallelDuplicateLanes = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
        attempt.stages.applyParallelDuplicateLanes = routeGeometry(result.state)
      }
      attempt.metrics.seatArrivalsOnSourceLanes = route.seatRouteSourceLanes(result.state)
      attempt.stages.seatArrivalsOnSourceLanes = routeGeometry(result.state)
      attempt.bundleOwnership.seatArrivalsOnSourceLanes = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
      attempt.metrics.exchangeCrossedArrivals = route.exchangeRouteArrivals(result.state)
      attempt.stages.exchangeCrossedArrivals = routeGeometry(result.state)
      attempt.bundleOwnership.exchangeCrossedArrivals = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
      const contracts = route.runRouteContractStage(result.state, parallel)
      attempt.metrics.applyRouteContracts = { before: contracts.before, after: contracts.after }
      // The source pass runner publishes this phase metadata only after its
      // required contract gate succeeds. It is not a geometry/proof flag.
      attempt.stages.applyRouteContracts = routeGeometry(result.state, true)
      attempt.bundleOwnership.applyRouteContracts = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : []))
      const ownership = (pass: string) => { attempt.bundleOwnership[pass] = snapshot(result.state.edges.flatMap((edge, index) => result.state.isBundled(index) ? [{ index, edgeIndex: edge.presentation.edgeIndex, constructed: result.state.hasConstructedBundle(index) }] : [])) }
      attempt.titleBandRepairs = route.repairRoutePostFreeze(result.state).titleBandRepairs
      attempt.stages.rerouteEdgesThroughNodes = routeGeometry(result.state, true); ownership('rerouteEdgesThroughNodes')
      route.placeRouteCaptions(result.state)
      attempt.stages.settleEdgeLabels = routeGeometry(result.state, true); ownership('settleEdgeLabels')
      const finished = route.runRouteFinishingStage(result.state)
      attempt.metrics.closeRouteContracts = { before: finished.before, after: finished.after }
      attempt.stages.closeRouteContracts = routeGeometry(result.state, true); ownership('closeRouteContracts')
      route.translateRouteOrigin(result.state, event.routing.layoutPadding, event.routing.style)
      attempt.stages.translateGeometryToNonNegativeOrigin = routeGeometry(result.state, true); ownership('translateGeometryToNonNegativeOrigin')
      const noteRevisionBefore = result.state.geometry.revision, notes = route.runRouteStateNoteStage(result.state)
      attempt.notes = { ran: notes.ran, revisionBefore: noteRevisionBefore, revisionAfter: result.state.geometry.revision, geometry: routeGeometry(result.state, true) }
      if (notes.ran) { attempt.stages.placeStateNotes = attempt.notes.geometry; ownership('placeStateNotes') }
    } catch (error) { attempt.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
  }
  const rows = []
  for (const row of selected) {
    const diagram = sources.get(row.id)
    if (!diagram || createHash('sha256').update(diagram.source).digest('hex') !== row.sourceSha256) throw new Error('Reference source differs: ' + row.id)
    source = diagram.source; pending = undefined; byAttempt = new Map(); observed = []; admittedGraph = undefined; admittedStyle = undefined
    sourceBundles = new Map(); sourceBundleMetrics = new Map(); sourceRankMetrics = new Map(); sourceClipMetrics = new Map(); sourceClipBefore = new Map(); sourceFanoutMetrics = new Map(); sourceFanoutBefore = new Map(); sourceParallelMetrics = new Map(); sourceParallelBefore = new Map(); sourceTracksSeated = new Map(); sourceDuplicateMetrics = new Map(); sourceDuplicateBefore = new Map()
    sourceSeatMetrics = new Map(); sourceSeatBefore = new Map(); sourceExchangeMetrics = new Map(); sourceExchangeBefore = new Map(); sourceContractMetrics = new Map(); sourceContractBefore = new Map()
    sourceFinishMetrics = new Map(); sourceFinishBefore = new Map(); sourceTitleRepairs = new Map()
    const sourceCapture = sourceAdapter.capture(diagram, manifest.options)
    const actual = engine.withGraphPlacementInputObserver(probe, () => adapter.capture(diagram, manifest.options)), expected = JSON.parse(readFileSync(join(referenceRoot, row.file), 'utf8')) as Capture
    const sourceExecutionMismatch = difference(snapshot({ passes: expected.passes, final: expected.final, view: expected.view }), snapshot({ passes: sourceCapture.passes, final: sourceCapture.final, view: sourceCapture.view }))
    const legacyMismatch = difference(snapshot({ passes: expected.passes, final: expected.final, view: expected.view }), snapshot({ passes: actual.passes, final: actual.final, view: actual.view }))
    const reference = expected.passes.filter(pass => stages.includes(pass.pass))
    const checkpoints = observed.map((checkpoint, at) => {
      const direct = byAttempt.get(checkpoint.attempt), geometry = direct?.stages[checkpoint.pass], mismatch = geometry === undefined ? undefined : difference(reference[at]?.geometry, geometry)
      const prior = stages[stages.indexOf(checkpoint.pass) - 1], before = expected.passes.find(pass => pass.attempt === reference[at]?.attempt && pass.pass === prior)?.geometry
      const metricSource = checkpoint.pass === 'centerPeerBarycenters' ? (value: Value | undefined) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Missing source centering metric boundary')
        const measured = referenceRubric.measureRubricMetrics(admittedGraph ?? (() => { throw new Error('Missing admitted graph') })(), value as unknown as PositionedGraph, ['symErr'], admittedStyle!)
        return { bends: referenceLayerMetrics(value).bends, symErr: measured.symErr! }
      } : checkpoint.pass === 'alignPortLanes' ? referenceMetrics : referenceLayerMetrics
      const sourceMetrics = checkpoint.pass === 'closeRouteContracts' ? sourceFinishMetrics.get(reference[at]!.attempt) : unmeteredTailStages.includes(checkpoint.pass) ? undefined : checkpoint.pass === 'applyRouteContracts' ? sourceContractMetrics.get(reference[at]!.attempt) : checkpoint.pass === 'exchangeCrossedArrivals' ? sourceExchangeMetrics.get(reference[at]!.attempt) : checkpoint.pass === 'seatArrivalsOnSourceLanes' ? sourceSeatMetrics.get(reference[at]!.attempt) : checkpoint.pass === 'applyParallelDuplicateLanes' ? sourceDuplicateMetrics.get(reference[at]!.attempt) : checkpoint.pass === 'applySymmetricParallelEdgeLanes' ? sourceParallelMetrics.get(reference[at]!.attempt) : checkpoint.pass === 'applySymmetricFanoutEmissions' ? sourceFanoutMetrics.get(reference[at]!.attempt) : checkpoint.pass === 'clipEdgeToShape' ? sourceClipMetrics.get(reference[at]!.attempt) : checkpoint.pass === 'bundleEdgePaths' ? sourceBundleMetrics.get(reference[at]!.attempt) : prior && checkpoint.pass !== 'honorLinkRankDistance' ? { before: metricSource(before), after: metricSource(reference[at]?.geometry) } : undefined
      const metrics = direct?.metrics[checkpoint.pass], metricDifference = sourceMetrics ? difference(snapshot(sourceMetrics), metrics ? snapshot(metrics) : undefined) : meteredStages.includes(checkpoint.pass) ? { path: '$.sourceMetricBoundary' } : undefined
      const hard = (value: Value | undefined) => {
        if (!value || typeof value !== 'object' || Array.isArray(value) || !admittedGraph || !admittedStyle) throw new Error('Missing source hard metric boundary')
        // The original pass runner supplies zero canvas dimensions at this
        // boundary. Project both retained payloads exactly the same way.
        return referenceRubric.measureRubricMetrics(admittedGraph, { ...value, width: 0, height: 0 } as unknown as PositionedGraph, ['hard'], admittedStyle).hard!
      }
      const hardInputs = checkpoint.pass === 'centerPeerBarycenters' && geometry !== undefined ? (() => {
        if (prior === undefined) throw new Error('Missing centering predecessor')
        return {
        source: { before: hard(before), after: hard(reference[at]?.geometry) },
        candidate: { before: hard(direct?.stages[prior]), after: hard(geometry) },
      } })() : undefined
      const bundleOwnership = ownershipStages.includes(checkpoint.pass) ? { source: sourceBundles.get(`${reference[at]!.attempt}:${checkpoint.pass}`), candidate: direct?.bundleOwnership[checkpoint.pass] } : undefined
      const bundleDifference = bundleOwnership ? bundleOwnership.source === undefined || bundleOwnership.candidate === undefined ? { path: '$.bundleOwnership', expected: bundleOwnership.source, actual: bundleOwnership.candidate } : difference(bundleOwnership.source, bundleOwnership.candidate) : undefined
      const tracksSeated = checkpoint.pass === 'applySymmetricParallelEdgeLanes' ? { source: sourceTracksSeated.get(reference[at]!.attempt), candidate: direct?.tracksSeated } : undefined
      const tracksDifference = tracksSeated && (tracksSeated.source === undefined || tracksSeated.source !== tracksSeated.candidate) ? { path: '$.tracksSeated', ...tracksSeated } : undefined
      const hardDifference = hardInputs ? difference(snapshot(hardInputs.source), snapshot(hardInputs.candidate)) : undefined
      const titleBandRepairs = checkpoint.pass === 'rerouteEdgesThroughNodes' ? { source: sourceTitleRepairs.get(checkpoint.attempt), candidate: direct?.titleBandRepairs } : undefined
      const repairDifference = titleBandRepairs && (titleBandRepairs.source === undefined || titleBandRepairs.source !== titleBandRepairs.candidate) ? { path: '$.titleBandRepairs', ...titleBandRepairs } : undefined
      return { attempt: checkpoint.attempt, pass: checkpoint.pass, status: !direct || geometry === undefined || mismatch || metricDifference || hardDifference || bundleDifference || tracksDifference || repairDifference ? 'failed' : 'matched', error: geometry === undefined ? direct?.error : undefined, contacts: checkpoint.pass === 'extractEdgesRecursively' ? direct?.contacts : undefined, ...(mismatch ? { mismatch } : {}), ...(sourceMetrics ? { sourceMetrics, metrics } : {}), ...(metricDifference ? { metricDifference } : {}), ...(hardInputs ? { hardInputs } : {}), ...(hardDifference ? { hardDifference } : {}), ...(bundleOwnership ? { bundleOwnership } : {}), ...(bundleDifference ? { bundleDifference } : {}), ...(tracksSeated ? { tracksSeated } : {}), ...(tracksDifference ? { tracksDifference } : {}), ...(titleBandRepairs ? { titleBandRepairs } : {}), ...(repairDifference ? { repairDifference } : {}) }
    })
    const parallelExecutions = expected.passes.filter(pass => pass.pass === 'applySymmetricFanoutEmissions').map(previous => {
      const source = expected.passes.find(pass => pass.attempt === previous.attempt && pass.pass === 'applySymmetricParallelEdgeLanes')
      const candidate = byAttempt.get(previous.attempt)?.parallel, sourceRan = source !== undefined
      const mismatch = candidate ? difference(source?.geometry ?? previous.geometry, candidate.geometry) : undefined
      const failed = !candidate || candidate.ran !== sourceRan || mismatch !== undefined || !sourceRan && candidate.revisionAfter !== candidate.revisionBefore
      return { attempt: previous.attempt, sourceRan, candidateRan: candidate?.ran, status: failed ? 'failed' : 'matched', ...(candidate ? { revisionBefore: candidate.revisionBefore, revisionAfter: candidate.revisionAfter } : {}), ...(mismatch ? { mismatch } : {}) }
    })
    const duplicateExecutions = expected.passes.filter(pass => pass.pass === 'applySymmetricFanoutEmissions').map(previous => {
      const source = expected.passes.find(pass => pass.attempt === previous.attempt && pass.pass === 'applyParallelDuplicateLanes')
      const prior = expected.passes.find(pass => pass.attempt === previous.attempt && pass.pass === 'applySymmetricParallelEdgeLanes') ?? previous
      const candidate = byAttempt.get(previous.attempt)?.duplicate, sourceRan = source !== undefined
      const mismatch = candidate ? difference(source?.geometry ?? prior.geometry, candidate.geometry) : undefined
      const failed = !candidate || candidate.ran !== sourceRan || mismatch !== undefined || !sourceRan && candidate.revisionAfter !== candidate.revisionBefore
      return { attempt: previous.attempt, sourceRan, candidateRan: candidate?.ran, status: failed ? 'failed' : 'matched', ...(candidate ? { revisionBefore: candidate.revisionBefore, revisionAfter: candidate.revisionAfter } : {}), ...(mismatch ? { mismatch } : {}) }
    })
    const noteExecutions = expected.passes.filter(pass => pass.pass === 'translateGeometryToNonNegativeOrigin').map(previous => {
      const source = expected.passes.find(pass => pass.attempt === previous.attempt && pass.pass === 'placeStateNotes'), candidate = byAttempt.get(previous.attempt)?.notes, sourceRan = source !== undefined
      const mismatch = candidate ? difference(source?.geometry ?? previous.geometry, candidate.geometry) : undefined
      const failed = !candidate || candidate.ran !== sourceRan || mismatch !== undefined || !sourceRan && candidate.revisionAfter !== candidate.revisionBefore
      return { attempt: previous.attempt, sourceRan, candidateRan: candidate?.ran, status: failed ? 'failed' : 'matched', ...(candidate ? { revisionBefore: candidate.revisionBefore, revisionAfter: candidate.revisionAfter } : {}), ...(mismatch ? { mismatch } : {}) }
    })
    const failed = Boolean(expected.error || actual.error || sourceCapture.error || sourceExecutionMismatch || legacyMismatch || checkpoints.length !== reference.length || checkpoints.some(row => row.status === 'failed') || parallelExecutions.some(row => row.status === 'failed') || duplicateExecutions.some(row => row.status === 'failed') || noteExecutions.some(row => row.status === 'failed'))
    rows.push({ id: row.id, family: row.family, status: failed ? 'failed' : reference.length ? 'matched' : 'not-run', checkpoints, parallelExecutions, duplicateExecutions, noteExecutions, ...(legacyMismatch ? { legacyMismatch } : {}), ...(sourceExecutionMismatch ? { sourceExecutionMismatch } : {}), ...(actual.error ? { error: actual.error } : {}) })
  }
  if (sourceRevision !== revision(root) || JSON.stringify(dirty) !== JSON.stringify(trackedChanges(root))) throw new Error('Producer checkout changed during route comparison')
  if (referenceSourceRevision !== revision(referenceSource) || JSON.stringify(referenceSourceDirty) !== JSON.stringify(trackedChanges(referenceSource))) throw new Error('Frozen metric source changed during comparison')
  const report = { referenceSourceRevision, referenceSourceDirty, scope: 'Actual direct stages1–19, original per-pass budgets and source membership/construction, including disabled/no-write note decisions; final candidate selection/canvas/title/writer and direct warm cache remain unqualified; no final G1 claim', referenceRevision: manifest.revision, candidateRevision: sourceRevision, candidateDirty: dirty, qualified: manifest.dirty.length === 0 && manifest.adapterTracked === true && dirty.length === 0,
    matched: rows.filter(row => row.status === 'matched').length, failed: rows.filter(row => row.status === 'failed').length, notRun: rows.filter(row => row.status === 'not-run').length, duplicateExecutionsMatched: rows.flatMap(row => row.duplicateExecutions).filter(row => row.status === 'matched').length, parallelExecutionsMatched: rows.flatMap(row => row.parallelExecutions).filter(row => row.status === 'matched').length, noteExecutionsMatched: rows.flatMap(row => row.noteExecutions).filter(row => row.status === 'matched').length, checkpointsMatched: rows.flatMap(row => row.checkpoints).filter(row => row.status === 'matched').length, rows,
  }
  writeFileSync(arg('--out')!, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, rows: undefined, out: resolve(arg('--out')!) }, null, 2))
  if (!report.qualified || report.failed) process.exitCode = 1
}
