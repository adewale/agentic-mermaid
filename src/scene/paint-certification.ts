import { buildInkTree, type InkTree } from '../shared/ink-index.ts'
import { observeWork } from '../performance-observations.ts'
import type { RenderedLayout } from '../agent/types.ts'
import { expandSceneBounds, paintedStrokeExtent, unionSceneBounds, transformedBounds, type TypedPathSegment } from './bounds.ts'
import { convexPolygonsOverlap, type Point2D } from '../shared/transformed-bounds.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { createInlineColorAttributeResolver, resolveInlineColorAttribute } from '../theme.ts'
import { tryParseCssColor } from '../shared/color-math.ts'
import { inspectScenePaintGeometry, paintFindingNames, paintPrimitiveReadSource, scenePaintSketched, scenePrimitiveMatrix, scenePrimitiveSketchInk, scenePrimitiveTurnedOutline, sceneGroupOpacity, type ScenePaintGeometryInspection, type ConnectorPaintRead, type PaintPathRead, type ScenePaintGeometry as ScenePaintPrimitive } from './inspection.ts'
import type { SceneDoc, SceneOwner, ScenePoint, SceneTransform } from './ir.ts'
import { composeMatrices, inverseMatrix, transformMatrix, transformPoint } from './transforms.ts'
import { type MarkerPaintPiece } from './marker-paint-pieces.ts'
import { stagedCheckerOperations, stagedPaint } from './staged-paint.ts'
import { createPaintWork, directEmissionWorkOf, hasDirectEmissionOccurrence, MAX_OCCLUSION_OPERATIONS } from './direct-paint-emission.ts'
import { leastStretch, MIN_DEVICE_SCALE, skippableSegment } from './stroke-joins.ts'
import { paintViewport, PAINT_ARITHMETIC_NOISE as ARITHMETIC_NOISE, type PaintViewport } from './paint-viewport.ts'
import { CLIPPED_MARKER_PAINT, CLIPPED_RETAINED_PAINT, FIXED_VIEWPORT_PAINT, MAX_ISSUES, MAX_OCCLUSION_PAIRS, TOLERANCE, box, boxCorners, compareMarkerPaintSeparation, compareMarkerStrokeInk, contains, emittedEndpointMarker, lineCrossesInterior, markerHasInk, markerInkWitnesses, markerMayHaveOpaqueFill, markerPaintIdentity, openPolylineReach, orderedPaintQuery, outsideFilledBody, outsideMarkerPolygon, overlaps, paintPathSegments, pointBounds, possibleShapeFill, prepareReadMarkerPolygonInk, roundedCover, separatedCubicStroke, separatedStraightStroke, solidInteriors, tree, viewportBox, type DirectPaintHeader, type MarkerPolygonProof, type Surface, type Tree } from './paint-kernels.ts'
export { MAX_OCCLUSION_PAIRS, MAX_ISSUES, TOLERANCE, contains, readPaintPathRing, paintPathRings, markerInkWitnesses, markerHasInk, prepareMarkerPolygonInk, compareMarkerStrokeInk } from './paint-kernels.ts'
export type { DirectPaintHeader, PaintPathRingSegments, MarkerPolygonProof } from './paint-kernels.ts'
export { MAX_OCCLUSION_OPERATIONS } from './direct-paint-emission.ts'

export type { PaintViewport } from './paint-viewport.ts'
export interface PaintCertificationIssue {
  readonly code: 'UNMEASURED_PAINT' | 'UNPREPARED_TEXT' | 'CONDITIONAL_PAINT' | 'LABEL_CONTAINMENT' | 'TEXT_OCCLUDED' | 'CHECK_BUDGET' | 'OUTPUT_SCOPE' | 'POTENTIAL_OCCLUSION' | 'MARKER_OCCLUDED' | 'CONNECTOR_CARD_CROSSING' | 'DEVICE_SCALE'
  readonly id?: string
  readonly by?: string
  readonly message: string
}
export interface PaintLayoutCertification {
  readonly version: 1
  readonly unit: 'px'
  readonly scope: 'builtin-scene'
  readonly status: 'passed' | 'failed' | 'unverified'
  /** Digest of the final secured SVG this proof was issued with. Its shape,
   * text and connector elements are written from the fields the proof reads;
   * the document passes after the backend resolve colour variables, fit
   * uncalibrated host fonts, namespace ids and scope styles, and the security
   * policy may remove content it does not admit. */
  readonly outputDigest?: string
  readonly viewport: PaintViewport
  readonly attempts: 1 | 2
  readonly repairs: readonly 'expand-viewport'[]
  readonly coverage: { readonly measured: number; readonly unmeasured: number; readonly preparedText: number; readonly fallbackText: number; readonly conditional: number }
  readonly checks: { readonly primitives: number; readonly labels: number; readonly occlusionPairs: number; readonly maxOcclusionPairs: number; readonly operations: number; readonly maxOperations: number; readonly markers: number }
  readonly issues: readonly PaintCertificationIssue[]
  readonly limitations: readonly string[]
  /** The smallest device scale (device pixels per user unit) at which the
   * stroke-join proofs hold: below it, renderers may skip segments the proof
   * counts as drawn. A raster drawn smaller than this is outside the proof. */
  readonly minimumDeviceScale: number
  /** Present when report layout safety drew geometry that failed layout
   * certification: the candidate drawn and the checks it fails. `status`
   * remains the paint proof's own verdict. */
  readonly geometry?: import('../layout/uncertified-layout.ts').UncertifiedLayoutReceipt
  /** Present when the graph exceeded a layout cost threshold: its estimate,
   * the ELK options relaxed and the bounded candidate search. */
  readonly layoutCost?: import('../layout/layout-cost.ts').LayoutCostReceipt
}

/** A certificate whose proof leaves `issues` open: passed becomes
 * unverified, and the issues are added unless the proof failed or its issues
 * are at the cap; `limitations` are added. Frozen through, as every
 * certificate is where it is made: the output cache shares one with every
 * later receipt. */
export function leaveUnverified(certification: PaintLayoutCertification, issues: readonly PaintCertificationIssue[], limitations: readonly string[] = []): PaintLayoutCertification {
  const room = certification.status === 'failed' ? 0 : Math.max(0, MAX_ISSUES - certification.issues.length)
  return Object.freeze({
    ...certification,
    status: certification.status === 'passed' ? 'unverified' : certification.status,
    issues: room && issues.length ? Object.freeze([...certification.issues, ...issues.slice(0, room).map(issue => Object.freeze(issue))]) : certification.issues,
    ...(limitations.length ? { limitations: Object.freeze([...certification.limitations, ...limitations]) } : {}),
  })
}

/** The certificate a raster drawn at `scale` device pixels per user unit
 * carries: below the certificate's minimumDeviceScale its stroke-join proofs
 * do not hold, so a `passed` proof becomes `unverified` (DEVICE_SCALE). */
export function paintCertificationAtDeviceScale(certification: PaintLayoutCertification, scale: number): PaintLayoutCertification {
  if (scale >= certification.minimumDeviceScale) return certification
  return Object.freeze({
    ...certification,
    status: certification.status === 'passed' ? 'unverified' : certification.status,
    issues: Object.freeze([...certification.issues, Object.freeze({ code: 'DEVICE_SCALE' as const, message: `Rasterized at ${scale} device pixels per user unit, below the ${certification.minimumDeviceScale} its stroke-join proofs hold at` })]),
  })
}

const renderedCertificates = new WeakMap<RenderedLayout, PaintLayoutCertification | (() => PaintLayoutCertification)>()
/** Retain a layout's certificate, or how to compute it on its first read
 * (plan decision 45). */
export function retainRenderedPaintCertification(layout: RenderedLayout, certification: PaintLayoutCertification | (() => PaintLayoutCertification)): void { renderedCertificates.set(layout, certification) }
/** Whether Basalt retained a certificate for a layout it returned. */
export function hasRetainedPaintCertification(layout: RenderedLayout): boolean { return renderedCertificates.has(layout) }
/** A layout's certificate as it stands: its own `paintCertification` (a debug
 * layout, or one a caller hands back), else the retained one. */
export function renderedPaintCertification(layout: RenderedLayout): PaintLayoutCertification | undefined {
  return layout.paintCertification ?? retainedPaintCertification(layout)
}
/** The certificate Basalt retained for a layout it returned, never the
 * layout's own `paintCertification`, which its caller can write: a receipt
 * reads this, so a write before its first read cannot forge it (review
 * R28-2). */
export function retainedPaintCertification(layout: RenderedLayout): PaintLayoutCertification | undefined {
  const retained = renderedCertificates.get(layout)
  if (typeof retained !== 'function') return retained
  const certification = retained()
  renderedCertificates.set(layout, certification)
  return certification
}


const CARD_ROLES = new Set(['node', 'service', 'class-box', 'entity'])
const ENDPOINT_ROLES = new Set([...CARD_ROLES, 'group', 'note', 'actor', 'junction'])
const SEMANTIC_ROLES = new Set(['edge', 'relationship'])

/** One linear envelope pass, at most one viewport repair, then final checking.
 * The certificate covers retained built-in geometry, not every antialiased pixel
 * or arbitrary CSS/backend changes. It never treats path-hull overlap as proof.
 */
export function certifyScenePaint(scene: SceneDoc, projection?: Pick<RenderedLayout, 'nodes' | 'labels'>, options: { outputSupported?: boolean } = {}): PaintLayoutCertification {
  return certifyDirectPaint(scene, inspectScenePaintGeometry(scene), paintLabelRows(projection), options)
}


type PaintLabelRegion = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export type PaintLabelVisitor = (visit: (id: string, bounds: PaintLabelRegion | undefined, container?: PaintLabelRegion) => void) => void
/** `outputSupported: false` says the inspected paint is not what the output
 * draws. `outputGaps` names drawing the inspected paint does not describe;
 * each leaves the proof unverified. `fixedViewport` says the output keeps its
 * canvas (a sketch backend does not repair it): paint measured past the
 * canvas is then unverified, as its bounds may overstate the ink, instead of
 * repaired. */
export interface PaintCertificationOptions {
  readonly outputSupported?: boolean
  readonly outputGaps?: readonly { readonly id: string; readonly message: string }[]
  readonly fixedViewport?: boolean
  /** The writer has already chosen and emitted this viewport. Check it in
   * place; certification must not calculate another repair after emission. */
  readonly emittedViewport?: { readonly expanded: boolean; readonly viewport: PaintViewport }
}

/** A label the paint check reads: its id, its bounds and the frame it must
 * stay in. */
export type PaintLabelRow = readonly [id: string, bounds: PaintLabelRegion | undefined, container: PaintLabelRegion | undefined]

/** The labels a projection shows, in its declaration order, as rows of the
 * check's own: a projection handed to a caller may be edited before a late
 * certificate reads them (review R72-5). */
export function paintLabelRows(projection: Pick<RenderedLayout, 'nodes' | 'labels'> | undefined): readonly PaintLabelRow[] | undefined {
  if (!projection) return undefined
  const region = (value: PaintLabelRegion | undefined): PaintLabelRegion | undefined => value && { x: value.x, y: value.y, w: value.w, h: value.h }
  const rows: PaintLabelRow[] = []
  for (const node of projection.nodes) if (node.label?.trim() && node.labelVisibility !== 'hidden' && node.labelVisibility !== 'semantic') rows.push([String(node.id), region(node.labelBounds), region(node.labelContainer)])
  for (const value of projection.labels ?? []) if (value.text.trim() && value.visibility !== 'hidden' && value.visibility !== 'semantic') rows.push([value.id, region(value.bounds), region(value.container)])
  return rows
}

/** The checker needs only the retained allocation and available region; it
 * does not require a RenderedLayout or a positioned graph projection. */
export function certifyDirectPaint(scene: DirectPaintHeader, inspection: ScenePaintGeometryInspection, labels?: readonly PaintLabelRow[], options: PaintCertificationOptions = {}): PaintLayoutCertification {
  return certifyPaintReads(scene, inspection, labels ? visit => { for (const [id, bounds, container] of labels) visit(id, bounds, container) } : undefined, options)
}

/** The full existing predicate/receipt controller. Its input remains subject
 * to the same emission binding; a scalar label visitor is not paint evidence. */
export function certifyPaintReads(scene: DirectPaintHeader, inspection: ScenePaintGeometryInspection, visitLabels?: PaintLabelVisitor, options: PaintCertificationOptions = {}): PaintLayoutCertification {
  observeWork('paint-certification', 1)
  const issues: PaintCertificationIssue[] = []
  let failed = false, unverified = false
  // A finding names each primitive as the written SVG does.
  const named = paintFindingNames(inspection)
  const issue = (value: PaintCertificationIssue, failure = false): void => {
    if (issues.length < MAX_ISSUES) issues.push(Object.freeze(value.id === undefined && value.by === undefined ? value : { ...value, ...(value.id === undefined ? {} : { id: named(value.id) }), ...(value.by === undefined ? {} : { by: named(value.by) }) }))
    if (failure) failed = true
    else unverified = true
  }
  const potentialOcclusion = (id: string, by: string, message: string): void => issue({ code: 'POTENTIAL_OCCLUSION', id, by, message })
  const unmeasuredPaint = (id: string, message: string, failure = false): void => issue({ code: 'UNMEASURED_PAINT', id, message }, failure)
  const outputScope = (message: string): void => issue({ code: 'OUTPUT_SCOPE', message })
  const emissionWork = directEmissionWorkOf(inspection), sketch = scenePaintSketched(inspection)
  if (emissionWork && scene !== emissionWork.header) {
    outputScope('Retained emission is paired with a different document header')
    scene = emissionWork.header
  }
  let conditional = 0
  for (const primitive of inspection.primitives) {
    if (!emissionWork && hasDirectEmissionOccurrence(primitive)) outputScope('Direct paint occurrences have no bound emission context')
    if (primitive.visibility === 'conditional') { conditional++; continue }
    if (primitive.coverage === 'unmeasured') unmeasuredPaint(primitive.id, primitive.reason ?? 'Paint geometry is unavailable')
    if (primitive.text && primitive.coverage !== 'non-painting' && primitive.text.measurement !== 'prepared') issue({ code: 'UNPREPARED_TEXT', id: primitive.id, message: 'Text was not retained from layout preparation' })
  }
  if (conditional) issue({ code: 'CONDITIONAL_PAINT', message: `${conditional} primitives depend on unresolved paint or interaction state` })
  if (options.outputSupported === false || scene.family.startsWith('family:')) outputScope('Selected backend, style or external family has no built-in final-paint proof')
  for (const gap of options.outputGaps ?? []) issue({ code: 'OUTPUT_SCOPE', id: gap.id, message: gap.message })
  const emitted = options.emittedViewport
  const { repaired, viewport } = emitted
    ? { repaired: emitted.expanded, viewport: Object.freeze({ x: emitted.viewport.x, y: emitted.viewport.y, width: emitted.viewport.width, height: emitted.viewport.height }) }
    : paintViewport(scene.width, scene.height, inspection, options.fixedViewport)
  const finalBounds = viewportBox(viewport)
  if (repaired && inspection.primitives.some(primitive => {
    const node = paintPrimitiveReadSource(primitive)
    return node?.kind === 'connector' ? node.stroke.nonScaling : node?.kind === 'shape' || node?.kind === 'text' ? node.paint.vectorEffect === 'non-scaling-stroke' : false
  })) outputScope('Viewport expansion changes the user-unit extent of non-scaling strokes; final painted containment is unverified')
  let labels = 0
  const label = (id: string, bounds: { x: number; y: number; w: number; h: number } | undefined, container?: { x: number; y: number; w: number; h: number }): void => {
    labels++
    if (!bounds || !container) { unmeasuredPaint(id, 'Projected label has no retained occupied or available region'); return }
    let region = box(container)
    if (region.x === 0 && region.y === 0 && region.right === scene.width && region.bottom === scene.height) region = finalBounds
    if (!contains(region, box(bounds), TOLERANCE)) issue({ code: 'LABEL_CONTAINMENT', id, message: 'Retained text extends beyond its declared available region' }, true)
  }
  visitLabels?.(label)
  if (emissionWork?.uncertain) outputScope('Emitted document context or marker resource differs from retained paint evidence')
  let pairs = 0
  // The checker continues from the work the original renderer's capture paid,
  // if it recorded any; a drawing whose emission recorded none (the Basalt
  // writer's, decision 15) starts from zero. A check the shared limits stop
  // is reported as CHECK_BUDGET and never certified. Context and occurrence
  // uncertainty above remains binding either way.
  const budget = createPaintWork(MAX_OCCLUSION_OPERATIONS, emissionWork), work = budget.step
  // The staged writer's only changes here are text bounds and turned
  // outlines. Keep both sets of bounds through each text-dependent query.
  // Share a traversal only if it found the same contacts, in the same
  // order, with the same charges. Otherwise the staged writer checks its
  // own evidence. Shape and marker geometry are identical by construction.
  const staged = stagedPaint.get(inspection)
  const parallel = staged && staged !== inspection ? staged.primitives : undefined
  let agrees = true
  const surfaces = tree(solidInteriors(scene, inspection.primitives), work)
  type TextBatch = { staged?: Rectangle; bounds: Rectangle; order: number; count: number; surfaces?: Surface[] | null }
  const textBatches = new Map<readonly SceneOwner[], TextBatch>(), texts: ScenePaintPrimitive[] = [], connectors: ScenePaintPrimitive[] = []
  // Immutable sibling occurrences can share one conservative lookup without
  // sharing a visibility exemption. Exact paint order and bounds remain per text.
  for (const primitive of inspection.primitives) {
    if (!work()) break
    if (primitive.kind === 'connector') connectors.push(primitive)
    if (primitive.kind !== 'text' || primitive.coverage !== 'measured' || primitive.visibility === 'conditional') continue
    texts.push(primitive)
    if (!primitive.ancestors.length) continue
    const batch = textBatches.get(primitive.ancestors)
    const stagedBand = parallel?.[primitive.order]?.bounds
    if (batch) {
      if (stagedBand) batch.staged = unionSceneBounds(batch.staged, stagedBand)
      batch.bounds = unionSceneBounds(batch.bounds, primitive.bounds)!
      batch.order = Math.min(batch.order, primitive.order)
      batch.count++
    } else textBatches.set(primitive.ancestors, { staged: stagedBand, bounds: primitive.bounds!, order: primitive.order, count: 1 })
  }
  let endpointRoles: Map<string, Set<string>> | undefined
  const ambiguousEndpoint = (id: string): boolean => {
    if (!endpointRoles) {
      endpointRoles = new Map()
      for (const primitive of inspection.primitives) {
        if (budget.exhausted) break
        for (const owner of [primitive.owner, ...primitive.ancestors]) {
          if (!work()) break
          if (!ENDPOINT_ROLES.has(owner.role)) continue
          const roles = endpointRoles.get(owner.id) ?? new Set<string>()
          roles.add(owner.role)
          endpointRoles.set(owner.id, roles)
        }
      }
    }
    return budget.exhausted || (endpointRoles.get(id)?.size ?? 0) > 1
  }
  const endpointRelation = (connector: ConnectorPaintRead, owner: SceneOwner): 'attached' | 'unrelated' | 'ambiguous' => {
    let ambiguous = false
    for (const [id, anchor] of [[connector.endpoints.from, connector.endpoints.start], [connector.endpoints.to, connector.endpoints.end]] as const) {
      if (id !== owner.id) continue
      if (anchor?.owner) {
        if (anchor.owner.id !== id) { ambiguous = true; continue }
        if (anchor.owner.role === owner.role) return 'attached'
      } else if (ambiguousEndpoint(id)) ambiguous = true
      else return 'attached'
    }
    return ambiguous ? 'ambiguous' : 'unrelated'
  }
  const matchingOverlap = (box: Rectangle, bounds: Rectangle, alternate: Rectangle | undefined): boolean => {
    const hit = overlaps(box, bounds)
    if (alternate && bounds !== alternate && overlaps(box, alternate) !== hit) agrees = false
    return hit
  }
  const textSurfaces = (branch: Tree | undefined, bounds: Rectangle, order: number, found: Surface[], alternate: Rectangle | undefined, allowance?: { remaining: number }): void => {
    if (budget.exhausted || allowance && (allowance.remaining-- <= 0 || found.length > 16) || !work() || !branch || branch.lastOrder <= order || !matchingOverlap(branch.bounds, bounds, alternate)) return
    if (!branch.leaves) { textSurfaces(branch.left, bounds, order, found, alternate, allowance); textSurfaces(branch.right, bounds, order, found, alternate, allowance); return }
    for (const surface of branch.leaves) {
      if (allowance && allowance.remaining-- <= 0 || !work()) return
      if (surface.primitive.order > order && matchingOverlap(surface.bounds, bounds, alternate)) { found.push(surface); if (allowance && found.length > 16) return }
    }
  }
  for (const primitive of texts) {
    const batch = textBatches.get(primitive.ancestors)
    let found: Surface[] | undefined
    // A wide container must not turn sparse sibling queries quadratic. Stop
    // dense union candidates early, charging the attempt before local queries.
    if (batch && batch.count > 1 && batch.count <= 8 && batch.surfaces !== null) {
      if (!batch.surfaces) {
        found = []
        const allowance = { remaining: 64 }
        textSurfaces(surfaces, batch.bounds, batch.order, found, batch.staged, allowance)
        batch.surfaces = allowance.remaining >= 0 && found.length <= 16 ? found : null
      }
      found = batch.surfaces ?? undefined
    }
    const alternate = parallel?.[primitive.order]
    if (!found) { found = []; textSurfaces(surfaces, primitive.bounds!, primitive.order, found, alternate?.bounds) }
    const textOutline = scenePrimitiveTurnedOutline(primitive)
    for (const surface of found) {
      if (!work()) break
      if (surface.primitive.order <= primitive.order || !matchingOverlap(surface.bounds, primitive.bounds!, alternate?.bounds)) continue
      // A later solid surface touching changed text needs the full
      // outline and interior checks on its own band.
      if (alternate && alternate !== primitive) agrees = false
      // Turned text or artwork overfills its axis-aligned box; their exact
      // convex outlines prove the pair apart where the boxes only meet.
      const surfaceOutline = scenePrimitiveTurnedOutline(surface.primitive)
      if ((textOutline || surfaceOutline) && !convexPolygonsOverlap(textOutline ?? boxCorners(primitive.bounds!), surfaceOutline ?? boxCorners(surface.bounds))) continue
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
      if (surface.interiors?.some(interior => work() && contains(interior, primitive.bounds!))) issue({ code: 'TEXT_OCCLUDED', id: primitive.id, by: surface.primitive.id, message: `Retained text is fully covered by later opaque artwork owned by ${surface.primitive.owner.id}` }, true)
      // The later shape's exact fill and stroke can lie apart from the text
      // band its painted box only overlaps (a rail broken around a header).
      // Sketched ink is not tested so.
      else if (!(sketch && scenePrimitiveSketchInk(surface.primitive)) && outsideFilledBody(surface, primitive.bounds!, false, textOutline ?? boxCorners(primitive.bounds!), 0, work)) continue
      else potentialOcclusion(primitive.id, surface.primitive.id, 'Later filled artwork overlaps the occupied text band; its exact ink intersection is unverified')
    }
  }
  // A later card with a solid fill hides whatever of an earlier card's ink
  // lies under it. Cards of one owner, a card nested inside another card's
  // owner, and cards of one declared overlap group are drawn so. One later
  // card is enough to leave an earlier one unverified, so a card's search
  // stops at its first.
  const same = (a: SceneOwner, b: SceneOwner): boolean => a.id === b.id && a.role === b.role
  for (const primitive of inspection.primitives) {
    if (budget.exhausted) break
    const node = paintPrimitiveReadSource(primitive), bounds = primitive.bounds
    if (node?.kind !== 'shape' || !CARD_ROLES.has(primitive.role) || primitive.coverage !== 'measured' || primitive.visibility === 'conditional' || !bounds) continue
    const hides = (surface: Surface): boolean => {
      const later = surface.primitive, cover = paintPrimitiveReadSource(later)
      if (cover?.kind !== 'shape' || !CARD_ROLES.has(later.role) || later.order <= primitive.order || !overlaps(surface.bounds, bounds)
        || same(later.owner, primitive.owner) || later.ancestors.some(owner => same(owner, primitive.owner)) || primitive.ancestors.some(owner => same(owner, later.owner))
        || node.overlapGroup !== undefined && node.overlapGroup === cover.overlapGroup) return false
      const pieces = cover.geometry.kind === 'compound' ? cover.geometry.children : [cover.geometry]
      return pieces.some((piece, index) => (surface.partFilled ? surface.partFilled[index] : possibleShapeFill(piece, cover.paint))
        && overlaps(surface.partBounds?.[index] ?? surface.bounds, bounds))
    }
    const first = (branch: Tree | undefined): Surface | undefined => {
      if (budget.exhausted || !work() || !branch || branch.lastOrder <= primitive.order || !overlaps(branch.bounds, bounds)) return undefined
      if (!branch.leaves) return first(branch.left) ?? first(branch.right)
      for (const surface of branch.leaves) {
        if (!work()) return undefined
        if (hides(surface)) return surface
      }
      return undefined
    }
    const cover = first(surfaces)
    if (!cover) continue
    if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
    potentialOcclusion(primitive.id, cover.primitive.id, `Later solid card artwork owned by ${cover.primitive.owner.id} overlaps this card's ink; its exact intersection is unverified`)
  }
  const strokeAlpha = new Map<string, number | undefined>()
  for (const primitive of connectors) {
    if (!work()) break
    const node = paintPrimitiveReadSource(primitive)
    // Semantic relationships must not cross unrelated cards even when their
    // shafts paint above those cards. Missing endpoint ownership leaves an
    // intersection unverified; chrome rails retain their separate semantics.
    if (node?.kind !== 'connector' || !SEMANTIC_ROLES.has(primitive.role) || node.lineStyle === 'invisible' || primitive.visibility === 'conditional' || primitive.coverage !== 'measured') continue
    // A freehand ribbon fills the outline its route traces: nothing proves its
    // region apart from a card, so every card its outline meets stays open.
    const filled = sketch && scenePrimitiveSketchInk(primitive) === 'filled'
    const width = Number.parseFloat(String(node.stroke.width)), opacity = Number(node.stroke.opacity ?? 1)
    if (width === 0 && !filled || opacity === 0 || node.stroke.color === 'none' || node.stroke.color === 'transparent') continue
    if (!strokeAlpha.has(node.stroke.color)) {
      const value = resolveInlineColorAttribute(node.stroke.color, scene.colors)
      strokeAlpha.set(node.stroke.color, value ? tryParseCssColor(value)?.[3] : undefined)
    }
    const alpha = strokeAlpha.get(node.stroke.color)
    if (alpha === 0) continue
    // Known stroke geometry and paint can prove the shaft apart from a card;
    // proving a crossing also needs solid ink and owned endpoints.
    const knownStroke = !filled && options.outputSupported !== false && !scene.family.startsWith('family:') && alpha !== undefined && alpha > 0 && width > 0 && opacity > 0
    const semanticInk = knownStroke && !!node.endpoints?.from && !!node.endpoints.to
    const exactInk = semanticInk && !node.stroke.dash
    const matrix = scenePrimitiveMatrix(primitive)!
    const [a, b, c, d, e, f] = matrix
    const transform: SceneTransform = { kind: 'matrix', a, b, c, d, e, f }
    const extent = paintedStrokeExtent({ stroke: node.stroke.color, strokeWidth: String(node.stroke.width), strokeLinecap: node.stroke.lineCap, strokeLinejoin: node.stroke.lineJoin, strokeMiterlimit: String(node.stroke.miterLimit) }, node.hasJoins())
    if (extent === undefined) { unmeasuredPaint(primitive.id, 'Final connector stroke has no bounded cap/join extent'); continue }
    const visit = (part: TypedPathSegment, ends: number | readonly [number, number] = extent): boolean => {
      if (!work()) return false
      const bounds = node.stroke.nonScaling
        ? expandSceneBounds(transformedBounds(part.bounds, transform)!, extent)
        : transformedBounds(expandSceneBounds(part.bounds, extent), transform)!
      const line = part.line?.map(point => transformPoint(point, matrix)) as [ScenePoint, ScenePoint] | undefined
      const cubic = part.cubic?.map(point => transformPoint(point, matrix)) as [ScenePoint, ScenePoint, ScenePoint, ScenePoint] | undefined
      const walk = (branch: Tree | undefined): void => {
        if (budget.exhausted || !work() || !branch || !overlaps(branch.bounds, bounds)) return
        if (!branch.leaves) { walk(branch.left); walk(branch.right); return }
        for (const surface of branch.leaves) {
          if (!work()) return
          if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); return }
          // Notes participate only for known semantic ink and a proved opaque
          // core. This does not turn lifelines or decorative rails into routes.
          // Dashed ink still meets the note: only a crossing finding needs it
          // solid, and otherwise the intersection stays unverified.
          const noteCore = semanticInk && surface.primitive.role === 'note' && !!surface.interiors?.length
          if ((!CARD_ROLES.has(surface.primitive.role) && !noteCore) || surface.primitive.owner.id === primitive.owner.id && surface.primitive.owner.role === primitive.owner.role || !overlaps(surface.bounds, bounds)) continue
          const relation = endpointRelation(node, surface.primitive.owner)
          if (relation === 'attached') continue
          if (knownStroke && line && separatedStraightStroke(line, surface.bounds, node.stroke, width, ends, matrix, work)) continue
          if (knownStroke && cubic && separatedCubicStroke(cubic, surface, node.stroke, width, extent, matrix, work)) continue
          if (exactInk && relation === 'unrelated' && line && surface.interiors?.some(interior => work() && lineCrossesInterior(line, interior))) issue({ code: 'CONNECTOR_CARD_CROSSING', id: primitive.id, by: surface.primitive.id, message: `Final connector shaft crosses opaque artwork owned by unrelated ${noteCore ? 'note' : 'card'} ${surface.primitive.owner.id}` }, true)
          else potentialOcclusion(primitive.id, surface.primitive.id, noteCore ? 'Final connector envelope intersects unrelated filled note artwork; actual route/note crossing is unverified' : 'Final connector envelope intersects unrelated filled card artwork; actual route/card crossing is unverified')
        }
      }
      walk(surfaces)
      return !budget.exhausted
    }
    const geometry = node.route.geometry
    if (geometry.kind === 'path') {
      if (!paintPathSegments(geometry.path(), visit, work) && !budget.exhausted) unmeasuredPaint(primitive.id, 'Final connector segments could not be measured from typed path geometry')
    } else {
      const points = geometry.kind === 'line' ? [{ x: geometry.x1(), y: geometry.y1() }, { x: geometry.x2(), y: geometry.y2() }] : geometry.points()
      const reach = openPolylineReach(points, node.route.closed === true, width, node.stroke, extent, skippableSegment(leastStretch(matrix)))
      for (let i = 1; i < points.length; i++) {
        const first = points[i - 1]!, last = points[i]!
        if (!visit({ bounds: rectangleFromEdges(Math.min(first.x, last.x), Math.min(first.y, last.y), Math.max(first.x, last.x), Math.max(first.y, last.y)), line: [first, last] }, [reach[i - 1]!, reach[i]!])) break
      }
    }
  }
  // Text over line ink painted before it is legible only where an opaque
  // cover painted between the two hides that ink (a fragment tab over a
  // lifeline, a label pill over its edge), or the text's own opaque halo
  // does. A line proved apart from the occupied band needs neither. A line
  // of the text's own owner (a connector and its labels) is the owner's
  // composition, not a crossing.
  const textInk = buildInkTree(texts.map(primitive => ({ primitive, bounds: primitive.bounds! })), item => item.bounds) as InkTree<{ primitive: ScenePaintPrimitive; bounds: Rectangle }> | undefined
  const stagedInk = parallel ? buildInkTree(texts.map(primitive => ({ primitive, bounds: parallel[primitive.order]!.bounds! })), item => item.bounds) : undefined
  const haloed = new Map<ScenePaintPrimitive, boolean>()
  const hasOpaqueHalo = (primitive: ScenePaintPrimitive): boolean => {
    if (!haloed.has(primitive)) {
      const node = paintPrimitiveReadSource(primitive)
      const paint = node?.kind === 'text' ? node.paint : undefined
      const color = paint?.stroke && paint.stroke !== 'none' ? resolveInlineColorAttribute(paint.stroke, scene.colors) : undefined
      const width = Number.parseFloat(paint?.strokeWidth ?? '0')
      haloed.set(primitive, !!paint && /^\s*stroke\b/.test(paint.paintOrder ?? '') && !!color && tryParseCssColor(color)?.[3] === 1
        && width > 0 && sceneGroupOpacity(paint.opacity) === 1 && sceneGroupOpacity(paint.strokeOpacity) === 1 && primitive.groupOpacity === undefined)
    }
    return haloed.get(primitive)!
  }
  const coveredBetween = (work: () => boolean, band: Rectangle, after: number, before: number, region: readonly Point2D[] = boxCorners(band)): boolean => {
    let found = false
    const walk = (branch: Tree | undefined): void => {
      if (found || budget.exhausted || !work() || !branch || branch.lastOrder <= after || !overlaps(branch.bounds, band)) return
      if (!branch.leaves) { walk(branch.left); walk(branch.right); return }
      for (const surface of branch.leaves) {
        if (!work()) return
        if (surface.primitive.order > after && surface.primitive.order < before && (surface.interiors?.some(interior => contains(interior, band)) || roundedCover(scene, surface, region))) { found = true; return }
      }
    }
    walk(surfaces)
    return found
  }
  const ownedBy = (text: ScenePaintPrimitive, line: ScenePaintPrimitive): boolean =>
    same(text.owner, line.owner) || text.ancestors.some(owner => same(owner, line.owner))
  // Line ink is every connector's stroke and every path a sketch draws as
  // line ink (an outline, a hachure line, a ribbon, a backdrop rule).
  const lineInk = sketch ? connectors.concat(inspection.primitives.filter(primitive => primitive.kind === 'shape' && scenePrimitiveSketchInk(primitive) !== undefined)) : connectors
  for (const primitive of lineInk) {
    if (budget.exhausted) break
    const node = paintPrimitiveReadSource(primitive)
    const sketched = sketch ? scenePrimitiveSketchInk(primitive) : undefined
    if (primitive.visibility === 'conditional' || primitive.coverage !== 'measured' || !primitive.bounds) continue
    const matrix = scenePrimitiveMatrix(primitive)!
    // A segment's ink box: its bounds widened by the stroke, in world space.
    const segmentInk = (bounds: Rectangle, extent: number, nonScaling: boolean): Rectangle | undefined => {
      const transform: SceneTransform = { kind: 'matrix', a: matrix[0]!, b: matrix[1]!, c: matrix[2]!, d: matrix[3]!, e: matrix[4]!, f: matrix[5]! }
      if (!nonScaling) return transformedBounds(expandSceneBounds(bounds, extent), transform)
      const world = transformedBounds(bounds, transform)
      return world && expandSceneBounds(world, extent)
    }
    const pathSegmentsApart = (work: () => boolean, path: PaintPathRead, extent: number, nonScaling: boolean, band: Rectangle): boolean => {
      let clear = true
      const ok = paintPathSegments(path, part => {
        if (!work()) return false
        const ink = segmentInk(part.bounds, extent, nonScaling)
        if (!ink || overlaps(ink, band)) clear = false
        return clear
      }, work)
      return ok && clear
    }
    let apart: (work: () => boolean, band: Rectangle) => boolean
    if (node?.kind === 'connector') {
      if (node.lineStyle === 'invisible') continue
      const width = Number.parseFloat(String(node.stroke.width)), opacity = Number(node.stroke.opacity ?? 1)
      if (width === 0 && sketched !== 'filled' || opacity === 0 || node.stroke.color === 'none' || node.stroke.color === 'transparent') continue
      const color = resolveInlineColorAttribute(node.stroke.color, scene.colors)
      if (color && tryParseCssColor(color)?.[3] === 0) continue
      const extent = paintedStrokeExtent({ stroke: node.stroke.color, strokeWidth: String(node.stroke.width), strokeLinecap: node.stroke.lineCap, strokeLinejoin: node.stroke.lineJoin, strokeMiterlimit: String(node.stroke.miterLimit) }, node.hasJoins())
      const geometry = node.route.geometry
      const points = geometry.kind === 'line' ? [{ x: geometry.x1(), y: geometry.y1() }, { x: geometry.x2(), y: geometry.y2() }] : geometry.kind === 'polyline' ? geometry.points() : undefined
      const reach = points && extent !== undefined && Number.isFinite(width) ? openPolylineReach(points, node.route.closed === true, width, node.stroke, extent, skippableSegment(leastStretch(matrix))) : undefined
      apart = (work: () => boolean, band: Rectangle): boolean => {
        // A ribbon's region is not proved apart from what its outline encloses.
        if (sketched === 'filled' || extent === undefined || !Number.isFinite(width) || !matrix.every(Number.isFinite)) return false
        if (points && reach) {
          for (let i = 1; i < points.length; i++) {
            const line = [transformPoint(points[i - 1]!, matrix), transformPoint(points[i]!, matrix)] as const
            if (!separatedStraightStroke(line, band, node.stroke, width, [reach[i - 1]!, reach[i]!], matrix, work)) return false
          }
          return true
        }
        return geometry.kind === 'path' && pathSegmentsApart(work, geometry.path(), extent, node.stroke.nonScaling, band)
      }
    } else if (node?.kind === 'shape' && sketched) {
      const paint = node.paint, geometry = node.geometry
      const color = sketched === 'filled' ? paint.fill : paint.stroke
      const resolved = color && color !== 'none' ? resolveInlineColorAttribute(color, scene.colors) : undefined
      if (!color || color === 'none' || color === 'transparent' || resolved && tryParseCssColor(resolved)?.[3] === 0
        || sceneGroupOpacity(paint.opacity) === 0 || sceneGroupOpacity(sketched === 'filled' ? paint.fillOpacity : paint.strokeOpacity) === 0) continue
      const extent = paintedStrokeExtent(paint, geometry.kind !== 'line')
      const nonScaling = paint.vectorEffect === 'non-scaling-stroke'
      apart = (work: () => boolean, band: Rectangle): boolean => {
        if (sketched === 'filled' || extent === undefined || !matrix.every(Number.isFinite)) return false
        if (geometry.kind === 'path') return pathSegmentsApart(work, geometry.path(), extent, nonScaling, band)
        if (geometry.kind !== 'line') return false
        const ink = segmentInk(rectangleFromEdges(Math.min(geometry.x1(), geometry.x2()), Math.min(geometry.y1(), geometry.y2()), Math.max(geometry.x1(), geometry.x2()), Math.max(geometry.y1(), geometry.y2())), extent, nonScaling)
        return !!ink && !overlaps(ink, band)
      }
    } else continue
    const underText = (charge: () => boolean, text: ScenePaintPrimitive, band: Rectangle): boolean => {
      if (apart(charge, band)) return false
      // Only the part of the text box the line's ink can reach needs a cover.
      const ink = primitive.bounds!
      const reached = rectangleFromEdges(Math.max(band.x, ink.x), Math.max(band.y, ink.y), Math.min(band.right, ink.right), Math.min(band.bottom, ink.bottom))
      return !coveredBetween(charge, reached, primitive.order, text.order, scenePrimitiveTurnedOutline(text) ?? boxCorners(reached))
    }
    const visitText = (branch: InkTree<{ primitive: ScenePaintPrimitive; bounds: Rectangle }> | undefined, twin: typeof stagedInk): void => {
      // Both trees split by count at the same midpoint. Their shapes
      // match, but a changed axis or sort key can reorder the leaves.
      if (budget.exhausted || !work() || !branch || !matchingOverlap(primitive.bounds!, branch.bounds, twin?.bounds)) return
      if (!branch.leaves) { visitText(branch.left as typeof branch, twin?.left); visitText(branch.right as typeof branch, twin?.right); return }
      let index = 0
      for (const { primitive: text, bounds: band } of branch.leaves) {
        const written = twin?.leaves?.[index++]
        if (written && written.primitive !== text) agrees = false
        if (!work()) return
        // Sketched ink is not the owner's composition: the crisp mark it
        // replaced did not draw there.
        if (text.order <= primitive.order || !matchingOverlap(primitive.bounds!, band, written?.bounds) || !sketched && ownedBy(text, primitive) || hasOpaqueHalo(text)) continue
        if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); return }
        const changed = written && written.bounds !== band && agrees
        const start = changed ? budget.operations : 0
        const under = underText(work, text, band)
        if (changed && !budget.exhausted) {
          // Compare just this contact. Exhausting its original charge
          // disqualifies sharing even when both tests concluded "clear".
          let remaining = budget.operations - start
          const other = parallel![text.order]!
          if (underText(() => --remaining >= 0, other, written.bounds) !== under || remaining !== 0) agrees = false
        }
        if (under) potentialOcclusion(text.id, primitive.id, 'Earlier line ink runs under occupied text with no opaque cover painted between them; the text\'s legibility is unverified')
      }
    }
    visitText(textInk, stagedInk)
  }
  type MarkerTarget = { primitive: ScenePaintPrimitive; position: 'start' | 'mid' | 'end'; clipped?: Rectangle; pieces?: () => readonly MarkerPaintPiece[] | undefined; anchor: ScenePoint; repaint: string; bounds: Rectangle; hull?: readonly ScenePoint[]; padding?: number; symbolBand?: number; witnesses?: readonly ScenePoint[]; actualInk: boolean; strokeProof: () => MarkerPolygonProof | undefined; paintIdentity?: string; semantic: boolean; mayFill: boolean }
  const lastMarkers = new Map<string, MarkerTarget>()
  let markerColor: ReturnType<typeof createInlineColorAttributeResolver> | undefined
  const resolveMarkerColor = (value: string): string | undefined => (markerColor ??= createInlineColorAttributeResolver())(value, scene.colors)
  const supported = options.outputSupported !== false && !scene.family.startsWith('family:')
  for (const primitive of connectors) {
    const node = paintPrimitiveReadSource(primitive)
    if (primitive.kind !== 'connector' || node?.kind !== 'connector' || node.lineStyle === 'invisible' || primitive.coverage === 'non-painting') continue
    const ownInverse = inverseMatrix(transformMatrix(node.transform))
    if (!ownInverse) continue
    const matrix = scenePrimitiveMatrix(primitive)!
    const [a, b, c, d, e, f] = composeMatrices(matrix, ownInverse)
    const parent: SceneTransform = { kind: 'matrix', a, b, c, d, e, f }
    const knownUnitScale = (typeof node.stroke.width === 'number' ? Number.isFinite(node.stroke.width) && node.stroke.width > 0 : /^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(node.stroke.width) && Number.parseFloat(node.stroke.width) > 0)
    const measuredWorld = primitive.coverage === 'measured' && !!inverseMatrix(matrix)
    const exactWorld = primitive.coverage === 'measured' && primitive.visibility !== 'conditional' && (primitive.groupOpacity ?? 1) === 1 && primitive.ancestors.length === 0
      && matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1 && matrix[4] === 0 && matrix[5] === 0
    const ownSemantic = supported && SEMANTIC_ROLES.has(primitive.role) && !!node.endpoints?.from && !!node.endpoints.to
    for (const marker of node.markerRegions(parent)) {
      if (!marker.bounds) { unmeasuredPaint(primitive.id, 'Endpoint marker has no painted footprint'); continue }
      const key = JSON.stringify([primitive.owner.id, primitive.owner.role, marker.position, marker.resource, marker.anchor, marker.repaint])
      const descriptor = marker.position === 'start' ? node.markers.start : marker.position === 'end' ? node.markers.end : node.markers.mid.length === 1 ? node.markers.mid[0] : undefined
      const knownMapping = descriptor?.units === 'userSpaceOnUse' || knownUnitScale
      const semantic = supported && (ownSemantic || lastMarkers.get(key)?.semantic === true)
      const emitted = semantic && exactWorld && knownMapping ? emittedEndpointMarker(node, descriptor, marker, work) : undefined
      const region = emitted?.region ?? marker
      const witnesses = measuredWorld && knownMapping ? markerInkWitnesses(descriptor, region, resolveMarkerColor, work) : undefined
      const actualInk = measuredWorld && knownMapping && descriptor?.paint?.vectorEffect !== 'non-scaling-stroke' && markerHasInk(descriptor, witnesses, resolveMarkerColor, work)
      const mayFill = markerMayHaveOpaqueFill(resolveMarkerColor, descriptor, work)
      const paintIdentity = semantic && (primitive.groupOpacity ?? 1) === 1 && primitive.ancestors.length === 0 && (!node.stroke.mixBlendMode || node.stroke.mixBlendMode === 'normal') ? markerPaintIdentity(descriptor, resolveMarkerColor, work) : undefined
      // The polygon proof decides only contacts with text and other markers;
      // most ends meet neither, so it is prepared on first use.
      let proof: MarkerPolygonProof | undefined | null = semantic && exactWorld ? null : undefined
      const position = marker.position
      const strokeProof = (): MarkerPolygonProof | undefined => proof === null ? proof = prepareReadMarkerPolygonInk(scene, node, descriptor, position, work, resolveMarkerColor) : proof
      lastMarkers.set(key, { primitive, position, clipped: emitted?.clipped, pieces: emitted?.pieces, anchor: region.anchor, repaint: region.repaint, bounds: region.bounds!, hull: region.hull, padding: region.padding, symbolBand: region.symbolBand ?? marker.symbolBand, witnesses, actualInk, strokeProof, paintIdentity, semantic, mayFill })
    }
  }
  const markerCheck = (branch: Tree | undefined, target: MarkerTarget): void => {
    // A matching later conditional repaint may restore this marker, but does
    // not establish final visible ink. The scene's conditional issue stays U.
    if (target.primitive.visibility === 'conditional') return
    if (budget.exhausted || !work() || !branch || branch.lastOrder <= target.primitive.order || !overlaps(branch.bounds, target.bounds)) return
    if (!branch.leaves) { markerCheck(branch.left, target); markerCheck(branch.right, target); return }
    for (const surface of branch.leaves) {
      if (!work()) return
      if (surface.primitive.order <= target.primitive.order || !overlaps(surface.bounds, target.bounds)) continue
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); return }
      if (target.actualInk && (surface.interiors?.some(interior => work() && contains(interior, target.bounds)) || surface.strokeInteriors?.some(interior => work() && contains(interior, target.bounds)))) {
        issue({ code: 'MARKER_OCCLUDED', id: target.primitive.id, by: surface.primitive.id, message: 'Endpoint marker is fully covered by later opaque artwork with no owned repaint' }, true)
        continue
      }
      const connector = paintPrimitiveReadSource(target.primitive)
      const attached = connector?.kind === 'connector' && endpointRelation(connector, surface.primitive.owner) === 'attached'
      if (outsideFilledBody(surface, target.bounds, attached, target.hull, target.padding, work, target.witnesses, target.anchor, false, target.symbolBand)) continue
      if (target.clipped && outsideFilledBody(surface, target.clipped, attached, undefined, 0, work, target.witnesses, target.anchor, true, target.symbolBand)) continue
      // The clipped marker's exact paint pieces, each a convex polygon with
      // no further padding: a miter spike its viewport cuts off is no ink.
      const pieces = target.pieces?.()
      if (pieces?.length && pieces.every(piece => piece.kind === 'polygon' && outsideFilledBody(surface, pointBounds(piece.points), attached, piece.points, 0, work, target.witnesses, target.anchor, true, target.symbolBand))) continue
      potentialOcclusion(target.primitive.id, surface.primitive.id, 'Later filled artwork overlaps an endpoint marker; its exact ink intersection is unverified')
    }
  }
  const markerTargets = Array.from(lastMarkers.values())
  for (let index = 0; index < markerTargets.length; index++) markerCheck(surfaces, markerTargets[index]!)
  // A few marker queries keep the original linear walk: building an index
  // cannot amortize amid a large unrelated primitive roster.
  let semanticMarkers = 0
  for (const target of markerTargets) {
    if (!work()) break
    if (target.semantic && target.primitive.visibility !== 'conditional') semanticMarkers++
  }
  // An upper bound on the text queries: it chooses only the broad phase.
  const textQueries = semanticMarkers
  const indexedText = textQueries > Math.ceil(Math.log2(inspection.primitives.length + 1)) ** 2
  const indexedMarkers = semanticMarkers > Math.ceil(Math.log2(semanticMarkers + 1)) ** 2
  const textItems: Array<{ primitive: ScenePaintPrimitive; bounds: Rectangle; index: number }> = []
  if (indexedText) for (const [index, primitive] of inspection.primitives.entries()) {
    if (!work()) break
    if (primitive.kind === 'text' && primitive.coverage === 'measured' && primitive.visibility !== 'conditional' && primitive.bounds) textItems.push({ primitive, bounds: primitive.bounds, index })
  }
  const textQuery = indexedText ? orderedPaintQuery(textItems, work, textQueries) : undefined
  const markerItems: Array<{ primitive: ScenePaintPrimitive; bounds: Rectangle; target: MarkerTarget; index: number }> = []
  if (indexedMarkers) for (const [index, target] of markerTargets.entries()) {
    if (!work()) break
    if (target.semantic && target.primitive.visibility !== 'conditional') markerItems.push({ primitive: target.primitive, bounds: target.bounds, target, index })
  }
  const markerQuery = indexedMarkers ? orderedPaintQuery(markerItems, work, semanticMarkers) : undefined
  // Prepared text and endpoint markers can hide each other in either paint
  // order. Text bounds already include the actual halo stroke; neither
  // a same owner/color nor a bounds overlap proves glyph-ink separation.
  for (let targetIndex = 0; targetIndex < markerTargets.length; targetIndex++) {
    const target = markerTargets[targetIndex]!
    if (!work()) break
    if (!target.semantic || target.primitive.visibility === 'conditional') continue
    const texts = textQuery ? textQuery(target.bounds).map(item => item.primitive) : inspection.primitives
    for (const primitive of texts) {
      if (!work()) break
      if (primitive.kind !== 'text' || primitive.coverage !== 'measured' || primitive.visibility === 'conditional'
        || !primitive.bounds || !matchingOverlap(target.bounds, primitive.bounds, parallel?.[primitive.order]?.bounds)) continue
      // A marker proved to paint no fill and no stroke hides no text.
      const proof = target.strokeProof()
      if (proof?.fill === 'absent' && proof.stroke === 'absent') break
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
      const markerLater = target.primitive.order > primitive.order
      potentialOcclusion(markerLater ? primitive.id : target.primitive.id, markerLater ? target.primitive.id : primitive.id, markerLater ? 'Later endpoint-marker ink overlaps occupied text; actual text visibility is unverified.' : 'Later occupied text or its halo overlaps an endpoint marker; actual marker ink visibility is unverified.')
    }
  }
  for (let earlierIndex = 0; earlierIndex < markerTargets.length; earlierIndex++) {
    const earlier = markerTargets[earlierIndex]!
    if (budget.exhausted) break
    if (!earlier.semantic || earlier.primitive.visibility === 'conditional') continue
    const laterMarkers = markerQuery ? markerQuery(earlier.bounds).map(item => item.target) : markerTargets
    for (const later of laterMarkers) {
      if (!work()) break
      // One connector paints its start marker before its end marker.
      const afterwards = later.primitive === earlier.primitive ? earlier.position === 'start' && later.position === 'end' : later.primitive.order > earlier.primitive.order
      if (!later.semantic || later.primitive.visibility === 'conditional' || !afterwards || !overlaps(earlier.bounds, later.bounds)) continue
      // The same paint repainted at the same place is one marker.
      if (earlier.paintIdentity !== undefined && earlier.paintIdentity === later.paintIdentity) {
        if (earlier.anchor.x === later.anchor.x && earlier.anchor.y === later.anchor.y && earlier.repaint === later.repaint) continue
        const earlierRepaint = earlier.strokeProof()?.repaint, laterRepaint = later.strokeProof()?.repaint
        if (earlierRepaint && laterRepaint && earlierRepaint.resource === laterRepaint.resource && earlierRepaint.geometry === laterRepaint.geometry && earlierRepaint.anchor.x === laterRepaint.anchor.x && earlierRepaint.anchor.y === laterRepaint.anchor.y) continue
      }
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
      let startWitness = 0, result: 'covered' | 'clear' | 'unknown' = 'unknown'
      while (!budget.exhausted) {
        let proof = later.mayFill
          ? compareMarkerStrokeInk(earlier.strokeProof(), later.strokeProof(), work, startWitness)
          : compareMarkerPaintSeparation(earlier.strokeProof(), later.strokeProof(), work)
        if (proof === 'exhausted') proof = 'unknown'
        if (typeof proof === 'string') { result = proof; break }
        // A still-later primitive might restore this particular stroke point.
        // Continue through the finite evidence under the SAME charged budget;
        // restoring one point does not prove every other stroke point visible.
        let restored = false
        const primitives = inspection.primitives
        for (let primitiveIndex = 0; primitiveIndex < primitives.length; primitiveIndex++) {
          const primitive = primitives[primitiveIndex]!
          if (!work()) break
          const b = primitive.bounds
          if (primitive.order <= later.primitive.order || primitive.coverage === 'non-painting') continue
          if (!b) { restored = true; break }
          // A text band can restore a marker witness. A changed band on
          // this path needs the staged writer's own traversal.
          if (parallel && parallel[primitiveIndex] !== primitive) agrees = false
          if (b.x > proof.x || proof.x > b.right || b.y > proof.y || proof.y > b.bottom) continue
          const source = paintPrimitiveReadSource(primitive)
          if (source?.kind === 'connector' && Number(source.stroke.opacity) === 0) {
            let markerMayRestore = false
            for (let markerIndex = 0; markerIndex < markerTargets.length; markerIndex++) {
              const marker = markerTargets[markerIndex]!
              if (!work()) break
              if (marker.primitive.order !== primitive.order || marker.bounds.x > proof.x || proof.x > marker.bounds.right || marker.bounds.y > proof.y || proof.y > marker.bounds.bottom) continue
              if (!outsideMarkerPolygon(marker.strokeProof(), proof, work)) { markerMayRestore = true; break }
            }
            if (!markerMayRestore && !budget.exhausted) continue
          }
          restored = true; break
        }
        if (!restored && !budget.exhausted) { result = 'covered'; break }
        const witnesses = earlier.strokeProof()!.strokeWitnesses
        let advanced = false
        for (; startWitness < witnesses.length; startWitness++) {
          if (!work()) break
          if (witnesses[startWitness] === proof) { startWitness++; advanced = true; break }
        }
        if (!advanced) break
      }
      if (result === 'covered' && !budget.exhausted) issue({ code: 'MARKER_OCCLUDED', id: earlier.primitive.id, by: later.primitive.id, message: 'Later opaque endpoint-marker fill covers actual stroke ink of a distinct marker.' }, true)
      else if (result === 'unknown') potentialOcclusion(earlier.primitive.id, later.primitive.id, 'Distinct endpoint-marker envelopes overlap; actual marker ink separation is unverified.')
    }
  }
  // The direct checker's completed traversal without its capture prefix.
  // Text-index comparisons can change after rounding even when the same
  // pairs meet. Those requests always run the staged checker themselves.
  if (!budget.exhausted && !indexedText && emissionWork?.operations !== undefined && stagedPaint.has(inspection)) {
    stagedCheckerOperations.set(inspection, budget.operations - emissionWork.operations)
    if (parallel && agrees && staged) {
      const { viewport: other, repaired: expanded } = paintViewport(scene.width, scene.height, staged)
      if (expanded === repaired && other.x === viewport.x && other.y === viewport.y && other.width === viewport.width && other.height === viewport.height &&
        parallel.every((p, i) => p === inspection.primitives[i] || contains(finalBounds, p.bounds!, ARITHMETIC_NOISE) === contains(finalBounds, inspection.primitives[i]!.bounds!, ARITHMETIC_NOISE))) {
        stagedPaint.set(inspection, inspection)
      }
    }
  }
  if (budget.exhausted) issue({ code: 'CHECK_BUDGET', message: `Occlusion checking reached its ${MAX_OCCLUSION_PAIRS}-pair or ${MAX_OCCLUSION_OPERATIONS}-operation limit` })
  // Mandatory final certification of the chosen viewport, including markers.
  const clipped = (id: string, message: string): void => options.fixedViewport ? unmeasuredPaint(id, FIXED_VIEWPORT_PAINT) : unmeasuredPaint(id, message, true)
  for (const primitive of inspection.primitives) if (primitive.bounds && primitive.visibility !== 'conditional' && !contains(finalBounds, primitive.bounds, ARITHMETIC_NOISE)) clipped(primitive.id, CLIPPED_RETAINED_PAINT)
  for (const target of markerTargets) if (target.primitive.visibility !== 'conditional' && !contains(finalBounds, target.bounds, ARITHMETIC_NOISE)) clipped(target.primitive.id, CLIPPED_MARKER_PAINT)
  return Object.freeze({ version: 1, unit: 'px', scope: 'builtin-scene', status: failed ? 'failed' : unverified ? 'unverified' : 'passed', viewport, attempts: repaired ? 2 : 1, repairs: Object.freeze(repaired ? ['expand-viewport' as const] : []), coverage: Object.freeze({ measured: inspection.coverage.measured, unmeasured: inspection.coverage.unmeasured, preparedText: inspection.coverage.preparedText, fallbackText: inspection.coverage.fallbackText, conditional }), checks: Object.freeze({ primitives: inspection.primitives.length, labels, occlusionPairs: Math.min(pairs, MAX_OCCLUSION_PAIRS), maxOcclusionPairs: MAX_OCCLUSION_PAIRS, operations: budget.operations, maxOperations: MAX_OCCLUSION_OPERATIONS, markers: lastMarkers.size }), issues: Object.freeze(issues), minimumDeviceScale: MIN_DEVICE_SCALE, limitations: Object.freeze(['Prepared occupied text regions bound native geometry and the glyph ink of the bundled faces as resvg draws them; another installed face, or an italic a viewer slants, can draw ink outside them.', 'Declared transparency, intentional data-mark overlap and externally modified CSS are outside this proof.', `Stroke joins are proved for drawing at ${MIN_DEVICE_SCALE} device pixels per user unit or more; below it a renderer may skip a segment the proof counts as drawn.`]) })
}

/** Failed-paint issue codes whose ink is still emitted inside the final
 * viewport: artwork crosses or covers other artwork. Clipped paint is not. */
export const DRAWABLE_PAINT_FAILURES: ReadonlySet<PaintCertificationIssue['code']> = new Set(['LABEL_CONTAINMENT', 'TEXT_OCCLUDED', 'CONNECTOR_CARD_CROSSING', 'MARKER_OCCLUDED'])
const CLIPPED_PAINT: ReadonlySet<string> = new Set([CLIPPED_RETAINED_PAINT, CLIPPED_MARKER_PAINT])

/** Whether report layout safety still emits a drawing whose paint proof
 * failed: no retained paint lies outside the final viewport, and the bounded
 * issue list is complete, so no clipped paint can hide past it. Covered text
 * and markers are still in the document; verify reports them. Strict safety
 * refuses every failed proof. */
export function paintFailureIsDrawable(certification: PaintLayoutCertification): boolean {
  return certification.status === 'failed' && certification.issues.length < MAX_ISSUES
    && !certification.issues.some(issue => issue.code === 'UNMEASURED_PAINT' && CLIPPED_PAINT.has(issue.message))
}

export class PaintLayoutCertificationError extends Error {
  readonly certification: PaintLayoutCertification
  readonly code = 'PAINT_LAYOUT_CERTIFICATION_FAILED'
  constructor(certification: PaintLayoutCertification) {
    super(`Final paint certification ${certification.status}: ${certification.issues.map(issue => `${issue.id ?? 'scene'}: ${issue.message}`).join('; ')}`)
    this.certification = certification
    this.name = 'PaintLayoutCertificationError'
  }
}
