// Basalt's own paint certifier for the graph kit (W2.3b). It decides from the
// rows Basalt reads off its own writer (paint-read.ts) and from what the graph
// kit fixes by construction, and calls the shared geometry kernels for real
// geometry. It issues the same certificate as the shared controller
// (scene/paint-certification.ts) on every input where neither runs out of
// work; where Basalt's own work budget runs out, a check that did not
// complete is never certified (decision 15). Not selected by default.
import { buildInkTree, type InkTree } from '../../shared/ink-index.ts'
import { expandSceneBounds, paintedStrokeExtent, transformedBounds, unionSceneBounds, type TypedPathSegment } from '../../scene/bounds.ts'
import { convexPolygonsOverlap, type Point2D } from '../../shared/transformed-bounds.ts'
import { rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import { createInlineColorAttributeResolver, resolveInlineColorAttribute } from '../../theme.ts'
import { tryParseCssColor } from '../../shared/color-math.ts'
import { paintPrimitiveReadSource, scenePrimitiveMatrix, scenePrimitiveTurnedOutline, sceneGroupOpacity, type ScenePaintGeometryInspection, type ConnectorPaintRead, type PaintGeometryRead, type PaintPathRead, type ScenePaintGeometry as Row } from '../../scene/inspection.ts'
import type { MarkerDescriptor, MarkPaint, SceneOwner, ScenePoint, SceneTransform } from '../../scene/ir.ts'
import { composeMatrices, inverseMatrix, transformMatrix, transformPoint, type AffineMatrix } from '../../scene/transforms.ts'
import type { MarkerPaintPiece } from '../../scene/marker-paint-pieces.ts'
import { createPaintWork, MAX_OCCLUSION_OPERATIONS } from '../../scene/direct-paint-emission.ts'
import { leastStretch, MIN_DEVICE_SCALE, skippableSegment } from '../../scene/stroke-joins.ts'
import { PAINT_ARITHMETIC_NOISE as ARITHMETIC_NOISE, type PaintViewport } from '../../scene/paint-viewport.ts'
import { CLIPPED_MARKER_PAINT, CLIPPED_RETAINED_PAINT, MAX_ISSUES, MAX_OCCLUSION_PAIRS, TOLERANCE, box, boxCorners, compareMarkerPaintSeparation, compareMarkerStrokeInk, contains, emittedEndpointMarker, lineCrossesInterior, markerHasInk, markerInkWitnesses, markerMayHaveOpaqueFill, markerPaintIdentity, openPolylineReach, orderedPaintQuery, outsideFilledBody, outsideMarkerPolygon, overlaps, paintPathSegments, pointBounds, possibleShapeFill, possibleShapeStroke, prepareReadMarkerPolygonInk, roundedCover, separatedCubicStroke, separatedStraightStroke, tree, viewportBox, type DirectPaintHeader, type MarkerPolygonProof, type Surface, type Tree } from '../../scene/paint-kernels.ts'
import type { PaintCertificationIssue, PaintLabelVisitor, PaintLayoutCertification } from '../../scene/paint-certification.ts'

/** What Basalt's writer supplies besides the rows: its own facts about the
 * document it wrote. */
export interface GraphPaintFacts {
  /** Shadow filters have no paint proof (the backend is unsupported). */
  readonly outputSupported: boolean
  /** Rows the read could not bind, each leaving the proof unverified. */
  readonly gaps: readonly Readonly<{ id: string; message: string }>[]
  /** The viewport the writer chose and emitted. */
  readonly viewport: Readonly<{ expanded: boolean; viewport: PaintViewport }>
  /** The writer's own document context or marker resources are uncertain. */
  readonly uncertain: boolean
  /** Node-label obligations in source order. */
  readonly labels?: PaintLabelVisitor
}
/** Internal: a smaller work or pair allowance, for budget tests only. */
export interface GraphPaintBudget { readonly maxOperations?: number; readonly maxOcclusionPairs?: number }

let selected = false
/** Private default-off selection of this certifier for Basalt's written
 * graph documents. No public option selects it (W2.3c switches it on). */
export function withBasaltGraphPaintCertifier<T>(run: () => T): T {
  const previous = selected
  selected = true
  try { return run() } finally { selected = previous }
}
export function basaltGraphPaintCertifierSelected(): boolean { return selected }

const CARD_ROLES = new Set(['node', 'service', 'class-box', 'entity'])
const ENDPOINT_ROLES = new Set([...CARD_ROLES, 'group', 'note', 'actor', 'junction'])
const SEMANTIC_ROLES = new Set(['edge', 'relationship'])
const LIMITATIONS = ['Prepared occupied text regions bound native geometry and the glyph ink of the bundled faces as resvg draws them; another installed face, or an italic a viewer slants, can draw ink outside them.', 'Declared transparency, intentional data-mark overlap and externally modified CSS are outside this proof.', `Stroke joins are proved for drawing at ${MIN_DEVICE_SCALE} device pixels per user unit or more; below it a renderer may skip a segment the proof counts as drawn.`]
const IDENTITY: SceneTransform = { kind: 'matrix', a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

type MarkerTarget = { row: Row; position: 'start' | 'mid' | 'end'; clipped?: Rectangle; pieces?: () => readonly MarkerPaintPiece[] | undefined; anchor: ScenePoint; repaint: string; bounds: Rectangle; hull?: readonly ScenePoint[]; padding?: number; symbolBand?: number; witnesses?: readonly ScenePoint[]; actualInk: boolean; proof: () => MarkerPolygonProof | undefined; paintIdentity?: string; semantic: boolean; mayFill: boolean }

/** Basalt's graph documents fix, by construction, several inputs the shared
 * controller has to test for:
 * - the writer always emits its own viewport (no repair is computed here) on
 *   a canvas it may expand, so clipped paint fails rather than staying open;
 * - every row is bound to Basalt's own emission, with one header;
 * - no look draws sketched ink (sketch looks decline the writer), so line ink
 *   is connector strokes only and no connector is a filled ribbon;
 * - the family is a built-in one.
 * Everything else is decided from the rows, with the shared kernels. */
export function certifyGraphPaintRows(scene: DirectPaintHeader, inspection: ScenePaintGeometryInspection, facts: GraphPaintFacts, budgetOptions: GraphPaintBudget = {}): PaintLayoutCertification {
  const maxOperations = budgetOptions.maxOperations ?? MAX_OCCLUSION_OPERATIONS, maxPairs = budgetOptions.maxOcclusionPairs ?? MAX_OCCLUSION_PAIRS
  const rows = inspection.primitives
  const issues: PaintCertificationIssue[] = []
  let failed = false, unverified = false
  const issue = (value: PaintCertificationIssue, failure = false): void => {
    if (issues.length < MAX_ISSUES) issues.push(value)
    if (failure) failed = true
    else unverified = true
  }
  const potentialOcclusion = (id: string, by: string, message: string): void => issue({ code: 'POTENTIAL_OCCLUSION', id, by, message })
  const unmeasuredPaint = (id: string, message: string, failure = false): void => issue({ code: 'UNMEASURED_PAINT', id, message }, failure)
  const outputScope = (message: string): void => issue({ code: 'OUTPUT_SCOPE', message })
  const supported = facts.outputSupported && !scene.family.startsWith('family:')

  // D1-D3: coverage, prepared text and conditional paint, from the rows.
  let conditional = 0
  for (const row of rows) {
    if (row.visibility === 'conditional') { conditional++; continue }
    if (row.coverage === 'unmeasured') unmeasuredPaint(row.id, row.reason ?? 'Paint geometry is unavailable')
    if (row.text && row.coverage !== 'non-painting' && row.text.measurement !== 'prepared') issue({ code: 'UNPREPARED_TEXT', id: row.id, message: 'Text was not retained from layout preparation' })
  }
  if (conditional) issue({ code: 'CONDITIONAL_PAINT', message: `${conditional} primitives depend on unresolved paint or interaction state` })
  // D4: output scope.
  if (!supported) outputScope('Selected backend, style or external family has no built-in final-paint proof')
  for (const gap of facts.gaps) issue({ code: 'OUTPUT_SCOPE', id: gap.id, message: gap.message })
  // D5: the writer's emitted viewport, checked in place.
  const repaired = facts.viewport.expanded, source = facts.viewport.viewport
  const viewport: PaintViewport = { x: source.x, y: source.y, width: source.width, height: source.height }
  const finalBounds = viewportBox(viewport)
  if (repaired && rows.some(row => {
    const node = paintPrimitiveReadSource(row)
    return node?.kind === 'connector' ? node.stroke.nonScaling : node?.kind === 'shape' || node?.kind === 'text' ? node.paint.vectorEffect === 'non-scaling-stroke' : false
  })) outputScope('Viewport expansion changes the user-unit extent of non-scaling strokes; final painted containment is unverified')
  // D6: node labels inside their declared available region.
  let labels = 0
  facts.labels?.((id, bounds, container) => {
    labels++
    if (!bounds || !container) { unmeasuredPaint(id, 'Projected label has no retained occupied or available region'); return }
    let region = box(container)
    if (region.x === 0 && region.y === 0 && region.right === scene.width && region.bottom === scene.height) region = finalBounds
    if (!contains(region, box(bounds), TOLERANCE)) issue({ code: 'LABEL_CONTAINMENT', id, message: 'Retained text extends beyond its declared available region' }, true)
  })
  if (facts.uncertain) outputScope('Emitted document context or marker resource differs from retained paint evidence')

  // D12: Basalt's own work counter, from zero.
  let pairs = 0
  const budget = createPaintWork(maxOperations), work = budget.step
  const pair = (): boolean => { if (++pairs > maxPairs) { budget.stop(); return false } return true }
  const surfaces = tree(graphSurfaces(scene, rows), work)
  const texts: Row[] = [], connectors: Row[] = []
  for (const row of rows) {
    if (!work()) break
    if (row.kind === 'connector') connectors.push(row)
    if (row.kind === 'text' && row.coverage === 'measured' && row.visibility !== 'conditional') texts.push(row)
  }
  // Endpoint roles per owner id, from every row's owner and ancestors.
  let endpointRoles: Map<string, Set<string>> | undefined
  const ambiguousEndpoint = (id: string): boolean => {
    if (!endpointRoles) {
      endpointRoles = new Map()
      for (const row of rows) {
        if (budget.exhausted) break
        for (const owner of [row.owner, ...row.ancestors]) {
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

  // D7: text under later opaque artwork.
  const later = (branch: Tree | undefined, bounds: Rectangle, order: number, found: Surface[]): void => {
    if (budget.exhausted || !work() || !branch || branch.lastOrder <= order || !overlaps(branch.bounds, bounds)) return
    if (!branch.leaves) { later(branch.left, bounds, order, found); later(branch.right, bounds, order, found); return }
    for (const surface of branch.leaves) {
      if (!work()) return
      if (surface.primitive.order > order && overlaps(surface.bounds, bounds)) found.push(surface)
    }
  }
  for (const text of texts) {
    if (budget.exhausted) break
    const found: Surface[] = []
    later(surfaces, text.bounds!, text.order, found)
    const textOutline = scenePrimitiveTurnedOutline(text)
    for (const surface of found) {
      if (!work()) break
      const surfaceOutline = scenePrimitiveTurnedOutline(surface.primitive)
      if ((textOutline || surfaceOutline) && !convexPolygonsOverlap(textOutline ?? boxCorners(text.bounds!), surfaceOutline ?? boxCorners(surface.bounds))) continue
      if (!pair()) break
      if (surface.interiors?.some(interior => work() && contains(interior, text.bounds!))) issue({ code: 'TEXT_OCCLUDED', id: text.id, by: surface.primitive.id, message: `Retained text is fully covered by later opaque artwork owned by ${surface.primitive.owner.id}` }, true)
      else if (outsideFilledBody(surface, text.bounds!, false, textOutline ?? boxCorners(text.bounds!), 0, work)) continue
      else potentialOcclusion(text.id, surface.primitive.id, 'Later filled artwork overlaps the occupied text band; its exact ink intersection is unverified')
    }
  }

  // D8: a later solid card over an earlier card's ink. Owner, ancestor and
  // overlap-group exemptions; one later card leaves the earlier one open.
  const same = (a: SceneOwner, b: SceneOwner): boolean => a.id === b.id && a.role === b.role
  for (const row of rows) {
    if (budget.exhausted) break
    const node = paintPrimitiveReadSource(row), bounds = row.bounds
    if (node?.kind !== 'shape' || !CARD_ROLES.has(row.role) || row.coverage !== 'measured' || row.visibility === 'conditional' || !bounds) continue
    const hides = (surface: Surface): boolean => {
      const cover = paintPrimitiveReadSource(surface.primitive), other = surface.primitive
      if (cover?.kind !== 'shape' || !CARD_ROLES.has(other.role) || other.order <= row.order || !overlaps(surface.bounds, bounds)
        || same(other.owner, row.owner) || other.ancestors.some(owner => same(owner, row.owner)) || row.ancestors.some(owner => same(owner, other.owner))
        || node.overlapGroup !== undefined && node.overlapGroup === cover.overlapGroup) return false
      const pieces = cover.geometry.kind === 'compound' ? cover.geometry.children : [cover.geometry]
      return pieces.some((piece, index) => (surface.partFilled ? surface.partFilled[index] : possibleShapeFill(piece, cover.paint))
        && overlaps(surface.partBounds?.[index] ?? surface.bounds, bounds))
    }
    const first = (branch: Tree | undefined): Surface | undefined => {
      if (budget.exhausted || !work() || !branch || branch.lastOrder <= row.order || !overlaps(branch.bounds, bounds)) return undefined
      if (!branch.leaves) return first(branch.left) ?? first(branch.right)
      for (const surface of branch.leaves) {
        if (!work()) return undefined
        if (hides(surface)) return surface
      }
      return undefined
    }
    const cover = first(surfaces)
    if (!cover) continue
    if (!pair()) break
    potentialOcclusion(row.id, cover.primitive.id, `Later solid card artwork owned by ${cover.primitive.owner.id} overlaps this card's ink; its exact intersection is unverified`)
  }

  // D9: semantic connector shafts against unrelated cards and note cores.
  const strokeAlpha = new Map<string, number | undefined>()
  const alphaOf = (color: string): number | undefined => {
    if (!strokeAlpha.has(color)) {
      const value = resolveInlineColorAttribute(color, scene.colors)
      strokeAlpha.set(color, value ? tryParseCssColor(value)?.[3] : undefined)
    }
    return strokeAlpha.get(color)
  }
  const connectorExtent = (node: ConnectorPaintRead): number | undefined => paintedStrokeExtent({ stroke: node.stroke.color, strokeWidth: String(node.stroke.width), strokeLinecap: node.stroke.lineCap, strokeLinejoin: node.stroke.lineJoin, strokeMiterlimit: String(node.stroke.miterLimit) }, node.hasJoins())
  const polylinePoints = (geometry: ConnectorPaintRead['route']['geometry']): readonly ScenePoint[] | undefined =>
    geometry.kind === 'line' ? [{ x: geometry.x1(), y: geometry.y1() }, { x: geometry.x2(), y: geometry.y2() }] : geometry.kind === 'polyline' ? geometry.points() : undefined
  for (const row of connectors) {
    if (!work()) break
    const node = paintPrimitiveReadSource(row)
    if (node?.kind !== 'connector' || !SEMANTIC_ROLES.has(row.role) || node.lineStyle === 'invisible' || row.visibility === 'conditional' || row.coverage !== 'measured') continue
    const width = Number.parseFloat(String(node.stroke.width)), opacity = Number(node.stroke.opacity ?? 1)
    if (width === 0 || opacity === 0 || node.stroke.color === 'none' || node.stroke.color === 'transparent') continue
    const alpha = alphaOf(node.stroke.color)
    if (alpha === 0) continue
    const knownStroke = supported && alpha !== undefined && alpha > 0 && width > 0 && opacity > 0
    const semanticInk = knownStroke && !!node.endpoints?.from && !!node.endpoints.to
    const exactInk = semanticInk && !node.stroke.dash
    const matrix = scenePrimitiveMatrix(row)!
    const [a, b, c, d, e, f] = matrix
    const transform: SceneTransform = { kind: 'matrix', a, b, c, d, e, f }
    const extent = connectorExtent(node)
    if (extent === undefined) { unmeasuredPaint(row.id, 'Final connector stroke has no bounded cap/join extent'); continue }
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
          if (!pair()) return
          const noteCore = semanticInk && surface.primitive.role === 'note' && !!surface.interiors?.length
          if ((!CARD_ROLES.has(surface.primitive.role) && !noteCore) || same(surface.primitive.owner, row.owner) || !overlaps(surface.bounds, bounds)) continue
          const relation = endpointRelation(node, surface.primitive.owner)
          if (relation === 'attached') continue
          if (knownStroke && line && separatedStraightStroke(line, surface.bounds, node.stroke, width, ends, matrix, work)) continue
          if (knownStroke && cubic && separatedCubicStroke(cubic, surface, node.stroke, width, extent, matrix, work)) continue
          if (exactInk && relation === 'unrelated' && line && surface.interiors?.some(interior => work() && lineCrossesInterior(line, interior))) issue({ code: 'CONNECTOR_CARD_CROSSING', id: row.id, by: surface.primitive.id, message: `Final connector shaft crosses opaque artwork owned by unrelated ${noteCore ? 'note' : 'card'} ${surface.primitive.owner.id}` }, true)
          else potentialOcclusion(row.id, surface.primitive.id, noteCore ? 'Final connector envelope intersects unrelated filled note artwork; actual route/note crossing is unverified' : 'Final connector envelope intersects unrelated filled card artwork; actual route/card crossing is unverified')
        }
      }
      walk(surfaces)
      return !budget.exhausted
    }
    const geometry = node.route.geometry
    if (geometry.kind === 'path') {
      if (!paintPathSegments(geometry.path(), visit, work) && !budget.exhausted) unmeasuredPaint(row.id, 'Final connector segments could not be measured from typed path geometry')
    } else {
      const points = polylinePoints(geometry)!
      const reach = openPolylineReach(points, node.route.closed === true, width, node.stroke, extent, skippableSegment(leastStretch(matrix)))
      for (let i = 1; i < points.length; i++) {
        const start = points[i - 1]!, end = points[i]!
        if (!visit({ bounds: rectangleFromEdges(Math.min(start.x, end.x), Math.min(start.y, end.y), Math.max(start.x, end.x), Math.max(start.y, end.y)), line: [start, end] }, [reach[i - 1]!, reach[i]!])) break
      }
    }
  }

  // D10: earlier connector ink under later text, unless the text's own owner
  // drew it, its opaque halo hides it, or an opaque cover lies between.
  const textInk = buildInkTree(texts.map(row => ({ row, bounds: row.bounds! })), item => item.bounds) as InkTree<{ row: Row; bounds: Rectangle }> | undefined
  const haloed = new Map<Row, boolean>()
  const hasOpaqueHalo = (row: Row): boolean => {
    let value = haloed.get(row)
    if (value === undefined) {
      const node = paintPrimitiveReadSource(row)
      const paint = node?.kind === 'text' ? node.paint : undefined
      const color = paint?.stroke && paint.stroke !== 'none' ? resolveInlineColorAttribute(paint.stroke, scene.colors) : undefined
      const width = Number.parseFloat(paint?.strokeWidth ?? '0')
      value = !!paint && /^\s*stroke\b/.test(paint.paintOrder ?? '') && !!color && tryParseCssColor(color)?.[3] === 1
        && width > 0 && sceneGroupOpacity(paint.opacity) === 1 && sceneGroupOpacity(paint.strokeOpacity) === 1 && row.groupOpacity === undefined
      haloed.set(row, value)
    }
    return value
  }
  const coveredBetween = (band: Rectangle, after: number, before: number, region: readonly Point2D[]): boolean => {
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
  const ownedBy = (text: Row, line: Row): boolean => same(text.owner, line.owner) || text.ancestors.some(owner => same(owner, line.owner))
  for (const row of connectors) {
    if (budget.exhausted) break
    const node = paintPrimitiveReadSource(row)
    if (row.visibility === 'conditional' || row.coverage !== 'measured' || !row.bounds || node?.kind !== 'connector' || node.lineStyle === 'invisible') continue
    const matrix = scenePrimitiveMatrix(row)!
    const width = Number.parseFloat(String(node.stroke.width)), opacity = Number(node.stroke.opacity ?? 1)
    if (width === 0 || opacity === 0 || node.stroke.color === 'none' || node.stroke.color === 'transparent') continue
    const color = resolveInlineColorAttribute(node.stroke.color, scene.colors)
    if (color && tryParseCssColor(color)?.[3] === 0) continue
    const extent = connectorExtent(node)
    const geometry = node.route.geometry
    const points = polylinePoints(geometry)
    const reach = points && extent !== undefined && Number.isFinite(width) ? openPolylineReach(points, node.route.closed === true, width, node.stroke, extent, skippableSegment(leastStretch(matrix))) : undefined
    const segmentInk = (bounds: Rectangle, extent: number): Rectangle | undefined => {
      const transform: SceneTransform = { kind: 'matrix', a: matrix[0]!, b: matrix[1]!, c: matrix[2]!, d: matrix[3]!, e: matrix[4]!, f: matrix[5]! }
      if (!node.stroke.nonScaling) return transformedBounds(expandSceneBounds(bounds, extent), transform)
      const world = transformedBounds(bounds, transform)
      return world && expandSceneBounds(world, extent)
    }
    const pathApart = (path: PaintPathRead, extent: number, band: Rectangle): boolean => {
      let clear = true
      const ok = paintPathSegments(path, part => {
        if (!work()) return false
        const ink = segmentInk(part.bounds, extent)
        if (!ink || overlaps(ink, band)) clear = false
        return clear
      }, work)
      return ok && clear
    }
    const apart = (band: Rectangle): boolean => {
      if (extent === undefined || !Number.isFinite(width) || !matrix.every(Number.isFinite)) return false
      if (points && reach) {
        for (let i = 1; i < points.length; i++) {
          const line = [transformPoint(points[i - 1]!, matrix), transformPoint(points[i]!, matrix)] as const
          if (!separatedStraightStroke(line, band, node.stroke, width, [reach[i - 1]!, reach[i]!], matrix, work)) return false
        }
        return true
      }
      return geometry.kind === 'path' && pathApart(geometry.path(), extent, band)
    }
    const ink = row.bounds
    const visitText = (branch: InkTree<{ row: Row; bounds: Rectangle }> | undefined): void => {
      if (budget.exhausted || !work() || !branch || !overlaps(branch.bounds, ink)) return
      if (!branch.leaves) { visitText(branch.left as typeof branch); visitText(branch.right as typeof branch); return }
      for (const { row: text, bounds: band } of branch.leaves) {
        if (!work()) return
        if (text.order <= row.order || !overlaps(band, ink) || ownedBy(text, row) || hasOpaqueHalo(text)) continue
        if (!pair()) return
        if (apart(band)) continue
        // Only the part of the text box the line's ink can reach needs a cover.
        const reached = rectangleFromEdges(Math.max(band.x, ink.x), Math.max(band.y, ink.y), Math.min(band.right, ink.right), Math.min(band.bottom, ink.bottom))
        if (coveredBetween(reached, row.order, text.order, scenePrimitiveTurnedOutline(text) ?? boxCorners(reached))) continue
        potentialOcclusion(text.id, row.id, 'Earlier line ink runs under occupied text with no opaque cover painted between them; the text\'s legibility is unverified')
      }
    }
    visitText(textInk)
  }

  // D11: endpoint markers. The last occurrence of each (owner, end,
  // resource, anchor, repaint) is the one the drawing shows.
  const lastMarkers = new Map<string, MarkerTarget>()
  let markerColor: ReturnType<typeof createInlineColorAttributeResolver> | undefined
  const resolveMarkerColor = (value: string): string | undefined => (markerColor ??= createInlineColorAttributeResolver())(value, scene.colors)
  // A resource's fill and paint identity depend on its definition alone;
  // Basalt's read shares one descriptor per emitted definition.
  const resources = new Map<MarkerDescriptor | undefined, { mayFill?: boolean; identity?: [string | undefined] }>()
  const resource = (descriptor: MarkerDescriptor | undefined) => { let value = resources.get(descriptor); if (!value) resources.set(descriptor, value = {}); return value }
  for (const row of connectors) {
    const node = paintPrimitiveReadSource(row)
    if (node?.kind !== 'connector' || node.lineStyle === 'invisible' || row.coverage === 'non-painting') continue
    const ownInverse = inverseMatrix(transformMatrix(node.transform))
    if (!ownInverse) continue
    const world = scenePrimitiveMatrix(row)!
    const [a, b, c, d, e, f] = composeMatrices(world, ownInverse)
    const parent: SceneTransform = a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0 ? IDENTITY : { kind: 'matrix', a, b, c, d, e, f }
    const knownUnitScale = typeof node.stroke.width === 'number' ? Number.isFinite(node.stroke.width) && node.stroke.width > 0 : /^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(node.stroke.width) && Number.parseFloat(node.stroke.width) > 0
    const measuredWorld = row.coverage === 'measured' && !!inverseMatrix(world)
    const exactWorld = row.coverage === 'measured' && row.visibility !== 'conditional' && (row.groupOpacity ?? 1) === 1 && row.ancestors.length === 0
      && world[0] === 1 && world[1] === 0 && world[2] === 0 && world[3] === 1 && world[4] === 0 && world[5] === 0
    const ownSemantic = supported && SEMANTIC_ROLES.has(row.role) && !!node.endpoints?.from && !!node.endpoints.to
    for (const marker of node.markerRegions(parent)) {
      if (!marker.bounds) { unmeasuredPaint(row.id, 'Endpoint marker has no painted footprint'); continue }
      const key = JSON.stringify([row.owner.id, row.owner.role, marker.position, marker.resource, marker.anchor, marker.repaint])
      const descriptor = marker.position === 'start' ? node.markers.start : marker.position === 'end' ? node.markers.end : node.markers.mid.length === 1 ? node.markers.mid[0] : undefined
      const knownMapping = descriptor?.units === 'userSpaceOnUse' || knownUnitScale
      const semantic = supported && (ownSemantic || lastMarkers.get(key)?.semantic === true)
      const emitted = semantic && exactWorld && knownMapping ? emittedEndpointMarker(node, descriptor, marker, work) : undefined
      const region = emitted?.region ?? marker
      const witnesses = measuredWorld && knownMapping ? markerInkWitnesses(descriptor, region, resolveMarkerColor, work) : undefined
      const actualInk = measuredWorld && knownMapping && descriptor?.paint?.vectorEffect !== 'non-scaling-stroke' && markerHasInk(descriptor, witnesses, resolveMarkerColor, work)
      const mayFill = resource(descriptor).mayFill ??= markerMayHaveOpaqueFill(resolveMarkerColor, descriptor, work)
      const paintIdentity = semantic && (row.groupOpacity ?? 1) === 1 && row.ancestors.length === 0 && (!node.stroke.mixBlendMode || node.stroke.mixBlendMode === 'normal') ? resource(descriptor).identity ??= [markerPaintIdentity(descriptor, resolveMarkerColor, work)] : undefined
      // The polygon proof only decides contacts with text and other markers;
      // most ends meet neither, so it is prepared on first use.
      let strokeProof: MarkerPolygonProof | undefined | null = semantic && exactWorld ? null : undefined
      const position = marker.position
      const proof = (): MarkerPolygonProof | undefined => strokeProof === null ? strokeProof = prepareReadMarkerPolygonInk(scene, node, descriptor, position, work, resolveMarkerColor) : strokeProof
      lastMarkers.set(key, { row, position: marker.position, clipped: emitted?.clipped, pieces: emitted?.pieces, anchor: region.anchor, repaint: region.repaint, bounds: region.bounds!, hull: region.hull, padding: region.padding, symbolBand: region.symbolBand ?? marker.symbolBand, witnesses, actualInk, proof, paintIdentity: paintIdentity?.[0], semantic, mayFill })
    }
  }
  const markerTargets = Array.from(lastMarkers.values())
  // Markers under later surfaces.
  const markerCheck = (branch: Tree | undefined, target: MarkerTarget): void => {
    if (target.row.visibility === 'conditional') return
    if (budget.exhausted || !work() || !branch || branch.lastOrder <= target.row.order || !overlaps(branch.bounds, target.bounds)) return
    if (!branch.leaves) { markerCheck(branch.left, target); markerCheck(branch.right, target); return }
    for (const surface of branch.leaves) {
      if (!work()) return
      if (surface.primitive.order <= target.row.order || !overlaps(surface.bounds, target.bounds)) continue
      if (!pair()) return
      if (target.actualInk && (surface.interiors?.some(interior => work() && contains(interior, target.bounds)) || surface.strokeInteriors?.some(interior => work() && contains(interior, target.bounds)))) {
        issue({ code: 'MARKER_OCCLUDED', id: target.row.id, by: surface.primitive.id, message: 'Endpoint marker is fully covered by later opaque artwork with no owned repaint' }, true)
        continue
      }
      const connector = paintPrimitiveReadSource(target.row)
      const attached = connector?.kind === 'connector' && endpointRelation(connector, surface.primitive.owner) === 'attached'
      if (outsideFilledBody(surface, target.bounds, attached, target.hull, target.padding, work, target.witnesses, target.anchor, false, target.symbolBand)) continue
      if (target.clipped && outsideFilledBody(surface, target.clipped, attached, undefined, 0, work, target.witnesses, target.anchor, true, target.symbolBand)) continue
      const pieces = target.pieces?.()
      if (pieces?.length && pieces.every(piece => piece.kind === 'polygon' && outsideFilledBody(surface, pointBounds(piece.points), attached, piece.points, 0, work, target.witnesses, target.anchor, true, target.symbolBand))) continue
      potentialOcclusion(target.row.id, surface.primitive.id, 'Later filled artwork overlaps an endpoint marker; its exact ink intersection is unverified')
    }
  }
  for (const target of markerTargets) markerCheck(surfaces, target)
  // Markers and text, in either paint order; then distinct markers.
  let semanticMarkers = 0
  for (const target of markerTargets) {
    if (!work()) break
    if (target.semantic && target.row.visibility !== 'conditional') semanticMarkers++
  }
  // An upper bound on the text queries: it only chooses the broad phase.
  const textQueries = semanticMarkers
  const indexedText = textQueries > Math.ceil(Math.log2(rows.length + 1)) ** 2
  const indexedMarkers = semanticMarkers > Math.ceil(Math.log2(semanticMarkers + 1)) ** 2
  const textItems: Array<{ row: Row; bounds: Rectangle; index: number }> = []
  if (indexedText) for (const [index, row] of rows.entries()) {
    if (!work()) break
    if (row.kind === 'text' && row.coverage === 'measured' && row.visibility !== 'conditional' && row.bounds) textItems.push({ row, bounds: row.bounds, index })
  }
  const textQuery = indexedText ? orderedPaintQuery(textItems, work, textQueries) : undefined
  const markerItems: Array<{ bounds: Rectangle; target: MarkerTarget; index: number }> = []
  if (indexedMarkers) for (const [index, target] of markerTargets.entries()) {
    if (!work()) break
    if (target.semantic && target.row.visibility !== 'conditional') markerItems.push({ bounds: target.bounds, target, index })
  }
  const markerQuery = indexedMarkers ? orderedPaintQuery(markerItems, work, semanticMarkers) : undefined
  for (const target of markerTargets) {
    if (!work()) break
    if (!target.semantic || target.row.visibility === 'conditional') continue
    const candidates = textQuery ? textQuery(target.bounds).map(item => item.row) : rows
    for (const text of candidates) {
      if (!work()) break
      if (text.kind !== 'text' || text.coverage !== 'measured' || text.visibility === 'conditional'
        || !text.bounds || !overlaps(text.bounds, target.bounds)) continue
      // A marker proved to paint no fill and no stroke hides no text.
      const proof = target.proof()
      if (proof?.fill === 'absent' && proof.stroke === 'absent') break
      if (!pair()) break
      const markerLater = target.row.order > text.order
      potentialOcclusion(markerLater ? text.id : target.row.id, markerLater ? target.row.id : text.id, markerLater ? 'Later endpoint-marker ink overlaps occupied text; actual text visibility is unverified.' : 'Later occupied text or its halo overlaps an endpoint marker; actual marker ink visibility is unverified.')
    }
  }
  for (const earlier of markerTargets) {
    if (budget.exhausted) break
    if (!earlier.semantic || earlier.row.visibility === 'conditional') continue
    const laterMarkers = markerQuery ? markerQuery(earlier.bounds).map(item => item.target) : markerTargets
    for (const next of laterMarkers) {
      if (!work()) break
      if (!next.semantic || next.row.visibility === 'conditional' || next.row.order <= earlier.row.order || !overlaps(earlier.bounds, next.bounds)) continue
      // The same paint repainted at the same place is one marker.
      if (earlier.paintIdentity !== undefined && earlier.paintIdentity === next.paintIdentity) {
        if (earlier.anchor.x === next.anchor.x && earlier.anchor.y === next.anchor.y && earlier.repaint === next.repaint) continue
        const earlierRepaint = earlier.proof()?.repaint, laterRepaint = next.proof()?.repaint
        if (earlierRepaint && laterRepaint && earlierRepaint.resource === laterRepaint.resource && earlierRepaint.geometry === laterRepaint.geometry && earlierRepaint.anchor.x === laterRepaint.anchor.x && earlierRepaint.anchor.y === laterRepaint.anchor.y) continue
      }
      if (!pair()) break
      const result = markerSeparation(earlier, next)
      if (result === 'covered' && !budget.exhausted) issue({ code: 'MARKER_OCCLUDED', id: earlier.row.id, by: next.row.id, message: 'Later opaque endpoint-marker fill covers actual stroke ink of a distinct marker.' }, true)
      else if (result === 'unknown') potentialOcclusion(earlier.row.id, next.row.id, 'Distinct endpoint-marker envelopes overlap; actual marker ink separation is unverified.')
    }
  }
  /** Whether a later marker's opaque fill covers stroke ink of an earlier
   * one: each witness the comparison finds covered must not be restored by
   * any still-later row, all under the same budget. */
  function markerSeparation(earlier: MarkerTarget, next: MarkerTarget): 'covered' | 'clear' | 'unknown' {
    let startWitness = 0
    while (!budget.exhausted) {
      let proof = next.mayFill
        ? compareMarkerStrokeInk(earlier.proof(), next.proof(), work, startWitness)
        : compareMarkerPaintSeparation(earlier.proof(), next.proof(), work)
      if (proof === 'exhausted') proof = 'unknown'
      if (typeof proof === 'string') return proof
      let restored = false
      for (const row of rows) {
        if (!work()) break
        const b = row.bounds
        if (row.order <= next.row.order || row.coverage === 'non-painting') continue
        if (!b) { restored = true; break }
        if (b.x > proof.x || proof.x > b.right || b.y > proof.y || proof.y > b.bottom) continue
        const source = paintPrimitiveReadSource(row)
        if (source?.kind === 'connector' && Number(source.stroke.opacity) === 0) {
          let markerMayRestore = false
          for (const marker of markerTargets) {
            if (!work()) break
            if (marker.row.order !== row.order || marker.bounds.x > proof.x || proof.x > marker.bounds.right || marker.bounds.y > proof.y || proof.y > marker.bounds.bottom) continue
            if (!outsideMarkerPolygon(marker.proof(), proof, work)) { markerMayRestore = true; break }
          }
          if (!markerMayRestore && !budget.exhausted) continue
        }
        restored = true; break
      }
      if (!restored && !budget.exhausted) return 'covered'
      const witnesses = earlier.proof()!.strokeWitnesses
      let advanced = false
      for (; startWitness < witnesses.length; startWitness++) {
        if (!work()) break
        if (witnesses[startWitness] === proof) { startWitness++; advanced = true; break }
      }
      if (!advanced) break
    }
    return 'unknown'
  }
  if (budget.exhausted) issue({ code: 'CHECK_BUDGET', message: `Occlusion checking reached its ${MAX_OCCLUSION_PAIRS}-pair or ${MAX_OCCLUSION_OPERATIONS}-operation limit` })
  // Final containment of the emitted viewport, markers included. Basalt's
  // writer expands its canvas, so paint past it is clipped.
  for (const row of rows) if (row.bounds && row.visibility !== 'conditional' && !contains(finalBounds, row.bounds, ARITHMETIC_NOISE)) unmeasuredPaint(row.id, CLIPPED_RETAINED_PAINT, true)
  for (const target of markerTargets) if (target.row.visibility !== 'conditional' && !contains(finalBounds, target.bounds, ARITHMETIC_NOISE)) unmeasuredPaint(target.row.id, CLIPPED_MARKER_PAINT, true)
  return { version: 1, unit: 'px', scope: 'builtin-scene', status: failed ? 'failed' : unverified ? 'unverified' : 'passed', viewport, attempts: repaired ? 2 : 1, repairs: repaired ? ['expand-viewport'] : [],
    coverage: { measured: inspection.coverage.measured, unmeasured: inspection.coverage.unmeasured, preparedText: inspection.coverage.preparedText, fallbackText: inspection.coverage.fallbackText, conditional },
    checks: { primitives: rows.length, labels, occlusionPairs: Math.min(pairs, maxPairs), maxOcclusionPairs: maxPairs, operations: budget.operations, maxOperations, markers: lastMarkers.size },
    issues, minimumDeviceScale: MIN_DEVICE_SCALE, limitations: [...LIMITATIONS] }
}

/** The opaque surfaces of Basalt's shape rows, as the shared solidInteriors
 * kernel derives them, read once per row: each piece's paint, outline key
 * and painted box. A border band is credited from the last outline of the
 * same owner, geometry and matrix, when painted at or after the piece. */
function graphSurfaces(scene: DirectPaintHeader, rows: readonly Row[]): Surface[] {
  const resolved = new Map<string, boolean>()
  const opaque = (fill: string): boolean => {
    let result = resolved.get(fill)
    if (result === undefined) {
      const value = resolveInlineColorAttribute(fill, scene.colors)
      resolved.set(fill, result = !!value && tryParseCssColor(value)?.[3] === 1)
    }
    return result
  }
  const outlineWidth = (paint: MarkPaint, dashed = false): number => {
    if (paint.vectorEffect === 'non-scaling-stroke' || !paint.stroke || !opaque(paint.stroke) || Number(paint.opacity ?? 1) !== 1 || Number(paint.strokeOpacity ?? 1) !== 1 || !dashed && paint.strokeDasharray) return 0
    const width = Number(paint.strokeWidth?.replace(/px$/, '') ?? 1)
    return Number.isFinite(width) && width > 0 ? width : 0
  }
  type Outline = { order: number; index: number; width: number }
  type Shape = { row: Row; geometry: PaintGeometryRead; pieces?: readonly PaintGeometryRead[]; paints: readonly MarkPaint[]; keys: readonly string[]; matrix: readonly number[] }
  const borders = new Map<string, Map<string, Outline>>(), contacts = new Map<string, Map<string, Outline>>()
  const remember = (outlines: typeof borders, row: Row, key: string, index: number, width: number): void => {
    let owner = outlines.get(row.owner.id)
    if (!owner) outlines.set(row.owner.id, owner = new Map())
    owner.set(key, { order: row.order, index, width })
  }
  const credited = (outlines: typeof borders, row: Row, key: string | undefined, index: number): number | undefined => {
    const outline = key === undefined ? undefined : outlines.get(row.owner.id)?.get(key)
    return outline && (outline.order > row.order || outline.order === row.order && outline.index >= index) ? outline.width : undefined
  }
  // Outline values compare with ===, so numbers keep their exact spelling
  // and strings are told apart from numbers.
  const outlineKey = (row: Row, matrix: readonly number[], geometry: PaintGeometryRead): string => {
    let key = row.owner.role + '|' + matrix.join(',')
    for (const value of geometry.outline()) key += value === undefined ? '|u' : typeof value === 'number' ? '|n' + value : '|s' + value
    return key
  }
  const shapes: Shape[] = []
  for (const row of rows) {
    const node = paintPrimitiveReadSource(row)
    if (node?.kind !== 'shape' || row.coverage !== 'measured' || row.visibility === 'conditional' || row.groupOpacity !== undefined) continue
    const matrix = scenePrimitiveMatrix(row)!, geometry = node.geometry
    const pieces = geometry.kind === 'compound' ? geometry.children : undefined
    const paints = pieces ? pieces.map((_, index) => node.childPaints?.[index] ?? node.paint) : [node.paint]
    const keys = (pieces ?? [geometry]).map(piece => outlineKey(row, matrix, piece))
    for (let index = 0; index < keys.length; index++) {
      const width = outlineWidth(paints[index]!), contact = outlineWidth(paints[index]!, true)
      if (width > 0) remember(borders, row, keys[index]!, index, width)
      if (contact > 0) remember(contacts, row, keys[index]!, index, contact)
    }
    shapes.push({ row, geometry, ...(pieces ? { pieces } : {}), paints, keys, matrix })
  }
  const surfaces: Surface[] = []
  for (const { row, geometry, pieces, paints, keys, matrix: m } of shapes) {
    const parts = pieces ?? [geometry]
    const filled = parts.map((piece, index) => possibleShapeFill(piece, paints[index]!))
    const stroked = parts.map((piece, index) => possibleShapeStroke(piece, paints[index]!))
    if (!filled.some(Boolean) && !stroked.some(Boolean)) continue
    const [a, b, c, d, e, f] = m
    const transform: SceneTransform = { kind: 'matrix', a: a!, b: b!, c: c!, d: d!, e: e!, f: f! }
    let bounds: Rectangle | undefined
    const partBounds: Array<Rectangle | undefined> = []
    for (let index = 0; index < parts.length; index++) {
      if (!filled[index] && !stroked[index]) continue
      const part = parts[index]!.paintedBounds(paints[index]!, transform) ?? row.bounds!
      partBounds[index] = part
      bounds = unionSceneBounds(bounds, part)
    }
    if (!bounds) continue
    // A compound's own outline is no piece's, so only its parts are credited.
    const candidate: Surface = { primitive: row, bounds, borderWidth: credited(borders, row, pieces ? undefined : keys[0], 0), contactWidth: credited(contacts, row, pieces ? undefined : keys[0], 0), ...(pieces ? {
      partBorderWidths: keys.map((key, index) => credited(borders, row, key, index) ?? 0),
      partContactWidths: keys.map((key, index) => credited(contacts, row, key, index) ?? 0),
      partOwnBorderWidths: paints.map(paint => outlineWidth(paint)),
      partOwnContactWidths: paints.map(paint => outlineWidth(paint, true)),
      partFilled: filled, partBounds,
    } : {}) }
    if (Math.abs(m[1]!) > 1e-12 || Math.abs(m[2]!) > 1e-12) { surfaces.push(candidate); continue }
    const interiors: Rectangle[] = [], strokeInteriors: Rectangle[] = []
    for (let index = 0; index < parts.length; index++) {
      const g = parts[index]!, paint = paints[index]!
      if (g.kind !== 'rect') continue
      if (m[0] === 1 && m[3] === 1 && m[1] === 0 && m[2] === 0 && paint.vectorEffect !== 'non-scaling-stroke' && paint.stroke && opaque(paint.stroke)
        && sceneGroupOpacity(paint.opacity) === 1 && sceneGroupOpacity(paint.strokeOpacity) === 1 && !paint.strokeDasharray
        && paintedStrokeExtent(paint, false) !== undefined) {
        const half = Number.parseFloat(paint.strokeWidth ?? '1') / 2
        const rx = Math.max(0, Math.min(g.width() / 2, g.rx() ?? g.ry() ?? 0)), ry = Math.max(0, Math.min(g.height() / 2, g.ry() ?? g.rx() ?? 0))
        // Straight-edge bands exclude rounded corners and join assumptions.
        if (half > 0) for (const band of [
          rectangleFromEdges(g.x() - half, g.y() + ry, g.x() + half, g.y() + g.height() - ry),
          rectangleFromEdges(g.x() + g.width() - half, g.y() + ry, g.x() + g.width() + half, g.y() + g.height() - ry),
          rectangleFromEdges(g.x() + rx, g.y() - half, g.x() + g.width() - rx, g.y() + half),
          rectangleFromEdges(g.x() + rx, g.y() + g.height() - half, g.x() + g.width() - rx, g.y() + g.height() + half),
        ]) if (band.x < band.right && band.y < band.bottom) strokeInteriors.push(transformedBounds(band, transform)!)
      }
      if (!filled[index] || sceneGroupOpacity(paint.opacity) !== 1 || sceneGroupOpacity(paint.fillOpacity) !== 1 || !paint.fill || !opaque(paint.fill)) continue
      const rx = Math.min(g.width() / 2, g.rx() ?? g.ry() ?? 0), ry = Math.min(g.height() / 2, g.ry() ?? g.rx() ?? 0)
      const p = transformPoint({ x: g.x() + rx, y: g.y() + ry }, m as AffineMatrix), q = transformPoint({ x: g.x() + g.width() - rx, y: g.y() + g.height() - ry }, m as AffineMatrix)
      interiors.push(rectangleFromEdges(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)))
    }
    surfaces.push({ ...candidate, interiors, strokeInteriors })
  }
  return surfaces
}
