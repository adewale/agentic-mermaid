/** er routing and finishing on Basalt's slab: the solve's cards and routes, the
 * repair check, the canvas translation, the title band, contact
 * canonicalisation, port seats and caption seats. Subgraph frames are in
 * frames.ts, self-relationship arches in arches.ts, detours in detours.ts. Every stage
 * reads the card and frame boxes, routes and caption centres from the layout's
 * slab rows (positioned.ts) and writes its result back to them; the faces hold
 * only authored fields. */
import { erCardinalityInk, erLabelPillInk, type ErGeometryWork } from '../../../er/cardinality-geometry.ts'
import { ErLabelWorkLimitError, ErRouteGeometryError } from '../../../er/errors.ts'
import type { ErEntity, PositionedErRelationship } from '../../../er/types.ts'
import { simplifyPolyline } from '../../../route-contracts.ts'
import { visitTypedPathSegments } from '../../../scene/bounds.ts'
import { projectRoundedConnectorPath } from '../../../scene/rounded-connector-path.ts'
import { segmentThroughShape } from '../../../shape-footprint-crossing.ts'
import { DIAGRAM_WORK_LIMITS } from '../../../shared/diagram-limits.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { chargeComparisons, createInkIndex } from '../../../shared/ink-index.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import { diagramTitleBand, positionDiagramTitle, titleOnlyCanvas } from '../../../styles.ts'
import type { Point } from '../../../types.ts'
import { erSelfLoopArches } from './arches.ts'
import { detourErRoute } from './detours.ts'
import { deriveErFrames } from './frames.ts'
import { entityBox, erExteriorRoute, erPreferredLabelBounds, erSelfLoop, erSimpleRoute, groupBox, subjectBox } from './geometry.ts'
import { erBorderWidth, erCardInk, erFrameInk } from './ink.ts'
import { type ErCaptionScene, erCaptionInk, erCharge, erRelationshipBlock, erRelationshipStyle, placeRelationshipLabels } from './labels.ts'
import { ER_METRICS as M } from './model.ts'
import { erGroupBlock, type EntitySizeMap, type ErKernelPlacement, pathPoints } from './place.ts'
import { addEntity, addRelationship, anchorOf, boxAt, canvasOf, type ErBox, type ErLayout, moveBox, routeOf, placeBox, setAnchor, setCanvas, setRouteOf } from './positioned.ts'

/** Frame headers and captions not prepared when their rows were added. */
export function prepareErText(layout: ErLayout): void {
  const { style, styleFace } = layout.model
  for (const group of layout.groups) group.labelBlock ??= erGroupBlock(resolveLabelContent(group.label, group.labelContent), style)
  for (const rel of layout.relationships) rel.labelBlock ??= erRelationshipBlock(rel, style, styleFace)
}

/** Put every route end exactly on its box's face. Returns whether they all
 * already were. */
function canonicalErContacts(layout: ErLayout, work: ErGeometryWork): boolean {
  let settled = true
  const { entities, groups, relationships } = layout
  const groupIds = new Set(groups.map(group => group.id))
  const charge = (count = 1) => erCharge(work, count)
  const parents = new Map([...entities.map(entity => [entity.id, entity.groupId] as const), ...groups.map(group => [group.id, group.parentId] as const)])
  const ancestor = (owner: string, child: string): boolean => {
    for (let parent = parents.get(child), depth = 0; parent !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; parent = parents.get(parent), depth++) {
      charge()
      if (parent === owner) return true
    }
    return false
  }
  for (const [index, rel] of relationships.entries()) {
    const points = routeOf(layout, index)
    const put = (point: Point, axis: 'x' | 'y', value: number) => { if (!Object.is(point[axis], value)) { point[axis] = value; settled = false } }
    for (const end of [false, true]) {
      const id = end ? rel.entity2 : rel.entity1, other = end ? rel.entity1 : rel.entity2, box = subjectBox(layout, id)
      const point = end ? points.at(-1) : points[0]
      if (!box || !point) continue
      const next = (end ? [...points].reverse() : points).find(q => q.x !== point.x || q.y !== point.y)
      charge(points.length)
      if (!next) continue
      // The family owns clipping: select the existing owned ray, then construct
      // its plane from the final retained rectangle. Never compare with epsilon
      // or the SVG number formatter. An ancestor's inward contact stays on S.
      if (groupIds.has(id) && ancestor(id, other)) {
        if (next.x !== point.x) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
        put(point, 'y', box.y + box.height)
      } else {
        // An exact retained face also identifies the terminal axis when producer
        // arithmetic gave its neighboring corner a different last bit. Rebuild
        // that corner from the endpoint's one authoritative cross coordinate.
        const horizontal = next.y === point.y && next.x !== point.x || (point.x === box.x || point.x === box.x + box.width) && next.x !== point.x
        const vertical = next.x === point.x && next.y !== point.y || (point.y === box.y || point.y === box.y + box.height) && next.y !== point.y
        if (horizontal) { put(point, 'x', next.x > point.x ? box.x + box.width : box.x); put(next, 'y', point.y) }
        else if (vertical) { put(point, 'y', next.y > point.y ? box.y + box.height : box.y); put(next, 'x', point.x) }
      }
    }
    setRouteOf(layout, index, points)
  }
  return settled
}

/** Keep every relationship whose route clears unrelated cards and group
 * headers and has room for its glyphs, and detour the others. Returns whether
 * nothing moved, contacts included. */
function repairErFrameRoutes(layout: ErLayout, blocks: readonly PixelTextBlock[], work: ErGeometryWork, caption?: { indices: ReadonlySet<number>; admit: (index: number, points: Point[]) => boolean }, scope?: (index: number) => boolean): boolean {
  const { style, styleFace } = layout.model, { entities, groups, relationships } = layout
  let settled = canonicalErContacts(layout, work)
  // A relationship's own cards never block it; a card whose id also names a
  // frame is not its end.
  const obstacles = [
    ...entities.map((entity, at) => {
      const half = entity.borderWidth / 2, box = entityBox(layout, at)
      return { card: layout.groupIndex.has(entity.id) ? undefined : entity.id, header: undefined, x: box.x - half, y: box.y - half, width: box.width + 2 * half, height: box.height + 2 * half }
    }),
    ...groups.map((group, at) => { const box = groupBox(layout, at); return { card: undefined, header: group.id, x: box.x, y: box.y, width: box.width, height: group.headerHeight } }),
  ]
  const node = { id: '', label: '', shape: 'rectangle' as const, x: 0, y: 0, width: 0, height: 0 }
  for (const [index, rel] of relationships.entries()) {
    if (caption && !caption.indices.has(index)) continue
    if (scope && !scope(index)) continue
    const points = routeOf(layout, index)
    if (points.length < 2) continue
    const roleStyle = erRelationshipStyle(rel, styleFace)
    // A clear sharp polyline can still cut a card when its corners are rounded.
    // Both producers reserve their actual rendered bend/stroke envelope.
    const clearance = (roleStyle?.bendRadius ?? style.edgeBendRadius) + 2 * (roleStyle?.lineWidth ?? style.lineWidth)
    const crosses = (a: Point, b: Point) => obstacles.some(({ card, header, x, y, width, height }) => {
      if (card !== undefined && (card === rel.entity1 || card === rel.entity2)) return false
      erCharge(work)
      const reach = header !== undefined && (header === rel.entity1 || header === rel.entity2) ? 0 : clearance
      node.x = x - reach; node.y = y - reach; node.width = width + 2 * reach; node.height = height + 2 * reach
      return segmentThroughShape(a, b, node)
    })
    const enoughLead = (at: Point, toward: Point, cardinality: PositionedErRelationship['cardinality1']) => {
      const pieces = erCardinalityInk(at, toward, cardinality, style.lineWidth)
      erCharge(work, 2 + (pieces?.length ?? 0))
      if (!pieces?.length) return false
      const horizontal = at.y === toward.y, sign = Math.sign(horizontal ? toward.x - at.x : toward.y - at.y)
      const depth = Math.max(...pieces.map(piece => sign > 0 ? (horizontal ? piece.right - at.x : piece.bottom - at.y) : (horizontal ? at.x - piece.x : at.y - piece.y)))
      const length = Math.abs(horizontal ? toward.x - at.x : toward.y - at.y), radius = roleStyle?.bendRadius ?? style.edgeBendRadius
      const neighbor = at === points[0] ? points[2] : points.at(-3)
      const nextLength = neighbor ? Math.abs(neighbor.x - toward.x) + Math.abs(neighbor.y - toward.y) : length
      // The following corner's stroke reaches half its width back along this
      // leg, as the final glyph-versus-shaft check measures it.
      const half = points.length > 2 ? (roleStyle?.lineWidth ?? style.lineWidth) / 2 : 0
      const remaining = length - (points.length > 2 ? Math.min(radius, length / 2, nextLength / 2) : 0)
      return remaining - half >= depth
    }
    if (!points.slice(1).some((point, i) => crosses(points[i]!, point)) && erSimpleRoute(points, work)
      && enoughLead(points[0]!, points[1]!, rel.cardinality1)
      && enoughLead(points.at(-1)!, points.at(-2)!, rel.cardinality2) && (!caption || caption.admit(index, points))) continue
    detourErRoute(layout, blocks, work, index, points, caption?.admit)
    settled = false
  }
  return settled
}

/** Repair every route, and arch the relationships of a card or frame to itself.
 * Other routes settle first so arches keep clear of their final ink; only
 * loops left on producer routes then take the generic repair. Returns whether
 * the contacts are canonical as they stand. */
export function settleErRoutes(layout: ErLayout, blocks: readonly PixelTextBlock[], work: ErGeometryWork, framePadding?: ReadonlyMap<string, number>, bottomPadding?: ReadonlyMap<string, number>): boolean {
  const loop = (index: number) => erSelfLoop(layout, layout.relationships[index]!)
  const settled = repairErFrameRoutes(layout, blocks, work, undefined, index => !loop(index))
  if (!layout.relationships.some((_, index) => loop(index))) return settled
  const arched = erSelfLoopArches(layout, blocks, work, framePadding, bottomPadding)
  repairErFrameRoutes(layout, blocks, work, undefined, index => loop(index) && !arched.has(index))
  return true
}

/** Project the ELK solve through the ER-owned geometry rules: the cards on
 * their own rows (the solve's rows keep the solve), frames, compound
 * separation, routes, repairs, arches and the canvas translation. */
export function extractErLayout(layout: ErLayout, solve: ErKernelPlacement, entitySizes: EntitySizeMap, relationshipBlocks: readonly PixelTextBlock[], work: ErGeometryWork): void {
  const { diagram, style } = layout.model
  const entityLookup = new Map<string, ErEntity>()
  for (const entity of diagram.entities) entityLookup.set(entity.id, entity)

  const solved = new Map<string, number>()
  const defaultStyle = diagram.classDefs.get('default')
  for (const child of solve.entities) {
    const entity = entityLookup.get(child.id)
    if (entity) {
      const classStyle: Record<string, string> = { ...defaultStyle }
      for (const name of entity.className?.split(/[ \t]+/) ?? []) Object.assign(classStyle, diagram.classDefs.get(name))
      const inlineStyle = Object.keys(classStyle).length > 0 || entity.inlineStyle
        ? { ...classStyle, ...entity.inlineStyle } : undefined
      solved.set(entity.id, child.box)
      const measured = entitySizes.get(entity.id)!
      addEntity(layout, {
        id: entity.id,
        label: entity.label,
        ...(entity.labelContent ? { labelContent: entity.labelContent } : {}),
        attributes: entity.attributes,
        headerHeight: measured.headerHeight,
        rowHeight: M.rowHeight,
        ...(entity.className ? { className: entity.className } : {}),
        ...(inlineStyle ? { inlineStyle } : {}),
        borderWidth: erBorderWidth(inlineStyle, style.nodeLineWidth),
        ...(entity.groupId ? { groupId: entity.groupId } : {}),
        ...measured.text,
      }, boxAt(layout, child.box))
    }
  }

  const original = (id: string): ErBox | undefined => { const at = solved.get(id); return at === undefined ? undefined : boxAt(layout, at) }
  const frames = diagram.groups.length ? deriveErFrames(layout, solve.routes, original, relationshipBlocks, work) : undefined
  for (let i = 0; i < diagram.relationships.length; i++) {
    const rel = diagram.relationships[i]!
    const from = subjectBox(layout, rel.entity1), to = subjectBox(layout, rel.entity2)
    const originalFrom = original(rel.entity1), originalTo = original(rel.entity2)
    const dx = from && originalFrom ? from.x - originalFrom.x : undefined
    const dy = from && originalFrom ? from.y - originalFrom.y : undefined
    // A local direction or compound repair must not replace an unrelated
    // producer route. Whole-component translations preserve its complete shape.
    const solvedPath = solve.routes.get(i)
    const placementRoute = dx !== undefined && dy !== undefined && to && originalTo &&
      Math.abs(to.x - originalTo.x - dx) < 0.001 && Math.abs(to.y - originalTo.y - dy) < 0.001
      && from!.width === originalFrom!.width && from!.height === originalFrom!.height && to.width === originalTo.width && to.height === originalTo.height
      && solvedPath !== undefined ? pathPoints(layout.slab, solvedPath) : undefined
    const points = !from || !to ? [] : frames?.corridor(i, from, to)
      ?? (placementRoute?.length ? placementRoute.map(point => ({ x: point.x + dx!, y: point.y + dy! })) : frames?.entry(rel.entity1, rel.entity2) ?? erExteriorRoute(from, to))
    // The relationship takes over the solve's path row.
    addRelationship(layout, i, points, solvedPath, relationshipBlocks[i])
  }

  if (!settleErRoutes(layout, relationshipBlocks, work, frames?.framePadding, frames?.bottomPadding)) canonicalErContacts(layout, work)

  // Nested group padding can extend left/top of ELK's entity-only canvas, and
  // group endpoints are routed after ELK. Translate the complete geometry as
  // one unit so group frames, endpoint routes, and their labels retain a real
  // canvas margin instead of being clipped at x/y=0.
  const boxes = layout.slab.boxes, points = layout.slab.points, paths = layout.slab.paths, placed = [layout.entityBoxes, layout.groupBoxes]
  let minX = Infinity, minY = Infinity
  for (const rows of placed) for (const at of rows) { minX = Math.min(minX, boxes.x[at]!, boxes.x[at]! + boxes.width[at]!); minY = Math.min(minY, boxes.y[at]!, boxes.y[at]! + boxes.height[at]!) }
  for (const route of layout.routes) for (let i = paths.pointStart[route.path]!, end = i + paths.pointCount[route.path]!; i < end; i++) { minX = Math.min(minX, points.x[i]!); minY = Math.min(minY, points.y[i]!) }
  const labelBounds = erPreferredLabelBounds(layout, relationshipBlocks)
  // Once compound packing has moved groups, ELK's entity-only canvas no
  // longer describes the drawing: a group lined up with the one it follows
  // can leave the band ELK stacked it in empty (official ER #18). The
  // drawing's own bounds set the canvas then, on every side.
  const packed = frames?.packed, floor = packed ? -Infinity : 0
  const dx = Math.max(floor, minX === Infinity ? 0 : M.padding - minX, ...labelBounds.map(box => -box.x0))
  const dy = Math.max(floor, minY === Infinity ? 0 : M.padding - minY, ...labelBounds.map(box => -box.y0))
  if (dx !== 0 || dy !== 0) translateEr(layout, dx, dy)
  let width = packed ? 0 : solve.width + dx, height = packed ? 0 : solve.height + dy
  for (const rows of placed) for (const at of rows) { width = Math.max(width, boxes.x[at]! + boxes.width[at]! + M.padding); height = Math.max(height, boxes.y[at]! + boxes.height[at]! + M.padding) }
  for (const route of layout.routes) for (let i = paths.pointStart[route.path]!, end = i + paths.pointCount[route.path]!; i < end; i++) { width = Math.max(width, points.x[i]! + M.padding); height = Math.max(height, points.y[i]! + M.padding) }
  for (const box of labelBounds) { width = Math.max(width, box.x1 + dx); height = Math.max(height, box.y1 + dy) }
  setCanvas(layout, width, height)
}

/** Move every card, frame, route and preferred caption centre. */
function translateEr(layout: ErLayout, dx: number, dy: number): void {
  for (const at of layout.entityBoxes) moveBox(layout, at, dx, dy)
  for (const at of layout.groupBoxes) moveBox(layout, at, dx, dy)
  for (const index of layout.relationships.keys()) {
    setRouteOf(layout, index, routeOf(layout, index).map(point => ({ x: point.x + dx, y: point.y + dy })))
    const preferred = anchorOf(layout, index, 'preferred')
    if (preferred) setAnchor(layout, index, 'preferred', { x: preferred.x + dx, y: preferred.y + dy })
  }
}

/** The diagram's title takes a band above everything the layout placed. */
export function withErTitle(layout: ErLayout, title: string | undefined): void {
  const { style } = layout.model, band = diagramTitleBand(title, style)
  if (!band) return
  const chrome = layout.slab.boxes.owner[layout.canvas]!, canvas = canvasOf(layout)
  const anchor = (positioned: { text: string; x: number; y: number; block?: PixelTextBlock }) => {
    layout.title = { text: positioned.text, ...(positioned.block ? { block: positioned.block } : {}), anchor: layout.slab.appendPoint({ owner: chrome, role: 'text-anchor', x: positioned.x, y: positioned.y }) }
  }
  if (canvas.width === 0 && canvas.height === 0) {
    const only = titleOnlyCanvas(band, M.padding)
    setCanvas(layout, only.width, only.height)
    anchor(only.title)
    return
  }
  const dy = band.height
  for (const at of [...layout.entityBoxes, ...layout.groupBoxes]) {
    const box = boxAt(layout, at)
    placeBox(layout, at, box.x, box.y + dy, box.width, box.height)
  }
  for (const index of layout.relationships.keys()) {
    setRouteOf(layout, index, routeOf(layout, index).map(point => ({ x: point.x, y: point.y + dy })))
    const preferred = anchorOf(layout, index, 'preferred')
    if (preferred) setAnchor(layout, index, 'preferred', { x: preferred.x, y: preferred.y + dy })
  }
  const width = Math.max(canvas.width, band.width + 2 * M.padding)
  setCanvas(layout, width, canvas.height + dy)
  anchor(positionDiagramTitle(band, width, M.padding))
}

/** The caption search's view of the layout's rows, with an optional
 * candidate route in place of its relationship's. */
function erLayoutCaptionScene(layout: ErLayout, size: { width: number; height: number }, candidate?: { index: number; points: readonly Point[] }): ErCaptionScene {
  const routes = layout.relationships.map((_, index) => index === candidate?.index ? candidate.points : routeOf(layout, index))
  return {
    width: size.width, height: size.height,
    ink: () => erCaptionInk(layout.entities.map((entity, at) => ({ ...entityBox(layout, at), borderWidth: entity.borderWidth })), layout.groups.map((group, at) => ({ ...groupBox(layout, at), headerHeight: group.headerHeight, borderWidth: group.borderWidth }))),
    relationships: layout.relationships,
    points: index => routes[index]!,
    preferred: index => anchorOf(layout, index, 'preferred'),
  }
}

/** Completed ER labels belong to the exact artifact returned by family layout.
 * The producer reservation is only a preference; the final center is resolved
 * after every route/frame/title transform with the request's actual style.
 * Returns the centres by relationship index, and the indices of captions with
 * no clear seat. */
function finalizeErCaptions(layout: ErLayout, work: ErGeometryWork): { labels: ReadonlyMap<number, Point>; failed: number[] } {
  const failed: number[] = []
  const labels = placeRelationshipLabels(erLayoutCaptionScene(layout, canvasOf(layout)), layout.model.style, layout.model.styleFace, work, failed, 'indexed-prefix')
  for (const index of layout.relationships.keys()) setAnchor(layout, index, 'final', labels.get(index))
  return { labels, failed }
}

/** Exact same caption policy, evaluated before a route candidate commits. */
function erCandidateCaptionClear(layout: ErLayout, index: number, points: Point[], work: ErGeometryWork): boolean {
  const original = layout.relationships[index]!
  if (!original.label) return true
  work.operations += layout.relationships.length + points.length * 2 + 2
  if (work.operations > 400_000) throw new ErLabelWorkLimitError()
  const canvas = canvasOf(layout)
  const width = Math.max(canvas.width, ...points.map(p => p.x + 40)), height = Math.max(canvas.height, ...points.map(p => p.y + 40))
  const failed: number[] = []
  placeRelationshipLabels(erLayoutCaptionScene(layout, { width, height }, { index, points }), layout.model.style, layout.model.styleFace, work, failed)
  return !failed.includes(index)
}

/** The box around a glyph's pieces. */
function pieceBounds(pieces: readonly Rectangle[]): Rectangle {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const piece of pieces) { x = Math.min(x, piece.x); y = Math.min(y, piece.y); right = Math.max(right, piece.right); bottom = Math.max(bottom, piece.bottom) }
  return rectangleFromEdges(x, y, right, bottom)
}

type Curve = readonly [Point, Point, Point, Point]
/** The point at `t` of a cubic curve. */
function cubicPoint([a, b, c, d]: Curve, t: number): Point {
  const u = 1 - t, at = (axis: 'x' | 'y') => u * u * u * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t * t * t * d[axis]
  return { x: at('x'), y: at('y') }
}

/** Actual family ink is separate from generic marker-resource certification:
 * cardinalities are ordinary compound shapes and opaque pills are later ink. */
export function finishErGeometry(layout: ErLayout, work: ErGeometryWork): void {
  const { style, styleFace } = layout.model, relationships = layout.relationships
  if (!relationships.length) return
  const charge = (count = 1) => erCharge(work, count)
  const intersects = (a: Rectangle, b: Rectangle): boolean => {
    charge()
    return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
  }
  // Strokes this far apart read as two; exact touching would visually merge them.
  const gap = style.lineWidth + .25
  const widened = (box: Rectangle): Rectangle => rectangleFromEdges(box.x - gap, box.y - gap, box.right + gap, box.bottom + gap)
  // Cards and frames stay where they are while finishing; only routes and
  // caption centres move. A frame's id names it before a card's.
  const subjects = new Map<string, ErBox & { headerHeight?: number; borderWidth: number }>([
    ...layout.entities.map((entity, at) => [entity.id, { ...entityBox(layout, at), borderWidth: entity.borderWidth }] as const),
    ...layout.groups.map((group, at) => [group.id, { ...groupBox(layout, at), headerHeight: group.headerHeight, borderWidth: group.borderWidth }] as const),
  ])
  const groupIds = new Set(layout.groups.map(group => group.id))
  canonicalErContacts(layout, work)
  // The current routes; every route written below is written to both.
  let routes = relationships.map((_, index) => routeOf(layout, index))
  const reread = () => { routes = relationships.map((_, index) => routeOf(layout, index)) }
  const obstacles: Array<{ id: string; box: Rectangle; border?: boolean; group?: boolean }> = [
    ...layout.entities.map((entity, at) => ({ id: entity.id, box: erCardInk(entityBox(layout, at), entity.borderWidth) })),
    ...layout.groups.flatMap((group, at) => {
      const { header, left, right, top, bottom } = erFrameInk(groupBox(layout, at), group)
      return [{ id: group.id, group: true, box: header }, ...[left, right, top, bottom].map(box => ({ id: group.id, group: true, border: true, box }))]
    }),
  ]
  charge(obstacles.length + subjects.size)
  const glyphs = () => relationships.flatMap((rel, index) => {
    charge()
    const points = routes[index]!
    if (points.length < 2) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    return [0, 1].map(end => {
      const point = end ? points.at(-1)! : points[0]!, toward = end ? points.at(-2)! : points[1]!
      const pieces = erCardinalityInk(point, toward, end ? rel.cardinality2 : rel.cardinality1, style.lineWidth)
      charge(2 + (pieces?.length ?? 0))
      if (!pieces?.length) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      return { index, end, rel, id: end ? rel.entity2 : rel.entity1, point, toward, pieces }
    })
  })
  /** A foreign line's ink for the gap tests. A rounded corner is read along its
   * curve, because the far corner of its box is empty; it turns once, so each
   * sixteenth of it lies in the box of its ends. */
  const inkOf = ({ box, half, curve }: ReturnType<typeof shafts>[number]): readonly Rectangle[] => {
    if (!curve) return [box]
    charge(16)
    return Array.from({ length: 16 }, (_, i) => {
      const a = cubicPoint(curve, i / 16), b = cubicPoint(curve, (i + 1) / 16)
      return rectangleFromEdges(Math.min(a.x, b.x) - half, Math.min(a.y, b.y) - half, Math.max(a.x, b.x) + half, Math.max(a.y, b.y) + half)
    })
  }
  /** Whether a foreign line's ink comes within the stroke gap of a glyph's. A
   * zero cardinality's last piece is its circle, measured as one: the corner of
   * the circle's box is empty. */
  const crowdsGlyph = (glyph: ReturnType<typeof glyphs>[number], foreign: ReturnType<typeof shafts>[number]): boolean => {
    const cardinality = glyph.end ? glyph.rel.cardinality2 : glyph.rel.cardinality1
    const near = (line: Rectangle): boolean => glyph.pieces.some((piece, at) => {
      charge()
      const radius = at === glyph.pieces.length - 1 && cardinality.startsWith('zero-') ? (piece.right - piece.x) / 2 : 0
      const dx = Math.max(line.x - piece.right + radius, piece.x + radius - line.right, 0)
      const dy = Math.max(line.y - piece.bottom + radius, piece.y + radius - line.bottom, 0)
      return Math.hypot(dx, dy) - radius < gap
    })
    // The box holds the curve, so only a near box needs the closer reading.
    return near(foreign.box) && (!foreign.curve || inkOf(foreign).some(near))
  }
  const terminalDepth = (pieces: readonly Rectangle[], point: Point, horizontal: boolean, sign: number): number => Math.max(0, ...pieces.map(piece => {
    charge()
    return sign > 0 ? (horizontal ? piece.right - point.x : piece.bottom - point.y) : (horizontal ? point.x - piece.x : point.y - piece.y)
  }))
  const shafts = () => relationships.flatMap((rel, index) => {
    const points = routes[index]!
    const role = erRelationshipStyle(rel, styleFace)
    const half = (role?.lineWidth ?? style.lineWidth) / 2
    const radius = role?.bendRadius ?? style.edgeBendRadius
    const clipButtCap = (box: Rectangle, a: Point, b: Point, start: boolean): Rectangle => {
      charge()
      if (a.y === b.y) {
        if ((b.x > a.x) === start) return rectangleFromEdges(start ? a.x : b.x, box.y, box.right, box.bottom)
        return rectangleFromEdges(box.x, box.y, start ? a.x : b.x, box.bottom)
      }
      if (a.x === b.x) {
        if ((b.y > a.y) === start) return rectangleFromEdges(box.x, start ? a.y : b.y, box.right, box.bottom)
        return rectangleFromEdges(box.x, box.y, box.right, start ? a.y : b.y)
      }
      return box
    }
    if (radius > 0 && points.length > 2) {
      const geometry = projectRoundedConnectorPath(points, radius, { metric: 'manhattan' }).geometry
      const boxes: Array<{ index: number; box: Rectangle; half: number; curve?: Curve; first: boolean; last: boolean; line?: readonly [Point, Point] }> = []
      let lastLine: readonly [Point, Point] | undefined
      if (geometry.kind !== 'path' || !visitTypedPathSegments(geometry.d, part => {
        charge()
        let box = rectangleFromEdges(part.bounds.x - half, part.bounds.y - half, part.bounds.right + half, part.bounds.bottom + half)
        if (!boxes.length && part.line) box = clipButtCap(box, part.line[0], part.line[1], true)
        lastLine = part.line
        boxes.push({ index, box, half, ...(part.cubic ? { curve: part.cubic } : {}), first: false, last: false, ...(part.line ? { line: part.line } : {}) })
        return true
      }, () => { charge(); return true })) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      // The emitted quadratic corners meet their straight neighbors tangentially.
      // A half-width expansion of each exact curve bound contains that stroke.
      if (boxes.length) {
        boxes[0]!.first = true; boxes.at(-1)!.last = true
        if (lastLine) { const tail = boxes.at(-1)!; tail.box = clipButtCap(tail.box, lastLine[0], lastLine[1], false) }
      }
      return boxes
    }
    return points.slice(1).map((b, i) => {
      charge()
      const a = points[i]!
      if (a.x !== b.x && a.y !== b.y || ![a.x, a.y, b.x, b.y, half].every(Number.isFinite)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      // The renderer uses butt caps and miter joins. Orthogonal 90-degree
      // joins are contained in the union of these half-width rectangles.
      let box = rectangleFromEdges(Math.min(a.x, b.x) - half, Math.min(a.y, b.y) - half, Math.max(a.x, b.x) + half, Math.max(a.y, b.y) + half)
      if (i === 0) box = clipButtCap(box, a, b, true)
      if (i === points.length - 2) box = clipButtCap(box, a, b, false)
      return { index, box, half, curve: undefined, first: i === 0, last: i === points.length - 2, line: [a, b] as const }
    })
  })
  let captions = finalizeErCaptions(layout, work)
  const labelBoxes = (occupied: boolean) => relationships.flatMap((rel, index) => {
    charge()
    const at = captions.labels.get(index)
    if (!rel.label || !at) return []
    const block = rel.labelBlock ?? erRelationshipBlock(rel, style, styleFace)
    const box = occupied ? rectangleFromEdges(at.x - block.width / 2 - 8, at.y - block.height / 2 - 8, at.x + block.width / 2 + 8, at.y + block.height / 2 + 8) : erLabelPillInk(block, at)
    if (!box) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    return [{ index, box }]
  })
  const glyphBox = (glyph: ReturnType<typeof glyphs>[number]): Rectangle => {
    charge(glyph.pieces.length)
    return pieceBounds(glyph.pieces)
  }
  const obstacleQuery = createInkIndex(obstacles, o => o.box, charge, relationships.length * 8)
  // Ink of routes that have not moved is reused.
  const snapshot = () => {
    const currentGlyphs = glyphs(), currentShafts = shafts()
    const bounds = new Map(currentGlyphs.map(g => [g, glyphBox(g)]))
    return { currentGlyphs, currentShafts, bounds, glyphQuery: createInkIndex(currentGlyphs, g => bounds.get(g)!, charge, currentGlyphs.length), shaftQuery: createInkIndex(currentShafts, s => s.box, charge, currentGlyphs.length) }
  }
  let retained = snapshot()
  let changed = false
  // Allocate automatic entity and frame face contacts. The selected face and far
  // contact remain fixed; the actual glyph, caption and foreign shaft ranges
  // determine any required shift along that face, never an arbitrary pitch.
  const faceGroups = new Map<string, Map<string, ReturnType<typeof glyphs>>>()
  for (const terminal of retained.currentGlyphs) {
    charge()
    const horizontal = terminal.point.y === terminal.toward.y
    const face = horizontal ? terminal.toward.x > terminal.point.x ? 'E' : 'W' : terminal.toward.y > terminal.point.y ? 'S' : 'N'
    const owner = faceGroups.get(terminal.id) ?? new Map<string, ReturnType<typeof glyphs>>()
    const peers = owner.get(face) ?? []
    peers.push(terminal); owner.set(face, peers); faceGroups.set(terminal.id, owner)
  }
  const ordered = [...faceGroups.values()].flatMap(owner => [...owner.values()].flatMap(peers => {
    chargeComparisons(peers, (a, b) => {
      const horizontal = a.point.y === a.toward.y
      return (horizontal ? a.point.y - b.point.y : a.point.x - b.point.x) || a.index * 2 + a.end - b.index * 2 - b.end
    }, charge)
    return peers
  }))
  const order = new Map(ordered.map((terminal, index) => [terminal.index * 2 + terminal.end, index]))
  charge(ordered.length * 2)
  for (const terminal of ordered) {
    charge()
    const route = routes[terminal.index]!
    const box = subjects.get(terminal.id)!, p = terminal.end ? route.at(-1)! : route[0]!
    const q = terminal.end ? route.at(-2)! : route[1]!
    const horizontal = q.y === p.y && q.x !== p.x, vertical = q.x === p.x && q.y !== p.y
    const sign = horizontal ? Math.sign(q.x - p.x) : Math.sign(q.y - p.y)
    const onFace = horizontal ? p.x === (sign > 0 ? box.x + box.width : box.x) : p.y === (sign > 0 ? box.y + box.height : box.y)
    // The deliberate bottom corridor of an ancestor points inward. It is not
    // an automatic exterior port and remains owned by that existing producer.
    if ((!horizontal && !vertical) || !onFace) continue
    const current = horizontal ? p.y : p.x
    const corner = groupIds.has(terminal.id) ? 6 : Math.min(style.cornerRadius ?? 0, box.width / 2, box.height / 2)
    let low = (horizontal ? box.y : box.x) + corner, high = (horizontal ? box.y + box.height : box.x + box.width) - corner
    const { currentGlyphs, glyphQuery, shaftQuery } = retained, thisGlyph = currentGlyphs[terminal.index * 2 + terminal.end]!
    const laterOnFace = [...faceGroups.get(terminal.id)!.values()].flat().map(g => currentGlyphs[g.index * 2 + g.end]!).filter(glyph => {
      charge()
      if (glyph.id !== terminal.id || order.get(glyph.index * 2 + glyph.end)! <= order.get(terminal.index * 2 + terminal.end)!) return false
      return horizontal ? glyph.point.x === p.x && glyph.toward.y === glyph.point.y && Math.sign(glyph.toward.x - glyph.point.x) === sign
        : glyph.point.y === p.y && glyph.toward.x === glyph.point.x && Math.sign(glyph.toward.y - glyph.point.y) === sign
    })
    const laterGlyphs = new Set(laterOnFace)
    charge(laterOnFace.length)
    const roleStyle = erRelationshipStyle(terminal.rel, styleFace)
    const half = (roleStyle?.lineWidth ?? style.lineWidth) / 2
    const glyphDepth = terminalDepth(thisGlyph.pieces, p, horizontal, sign)
    // As far as the placement keeps other lines off a card (markerClearance in
    // place.ts): asking for more, one line past the card would block its face.
    const protectedLength = glyphDepth + (roleStyle?.bendRadius ?? style.edgeBendRadius)
    const length = Math.min(Math.abs(horizontal ? q.x - p.x : q.y - p.y), protectedLength)
    const endLead = horizontal ? { x: p.x + sign * length, y: p.y } : { x: p.x, y: p.y + sign * length }
    const leadBox = rectangleFromEdges(Math.min(p.x, endLead.x) - (horizontal ? 0 : half), Math.min(p.y, endLead.y) - (horizontal ? half : 0),
      Math.max(p.x, endLead.x) + (horizontal ? 0 : half), Math.max(p.y, endLead.y) + (horizontal ? half : 0))
    // Only ink that can meet this glyph or its lead anywhere on the owned
    // face can forbid a seat. Distant geometry keeps its final proof below.
    const reach = [...thisGlyph.pieces, leadBox]
    charge(reach.length)
    let windowX0 = Math.min(...reach.map(b => b.x)), windowX1 = Math.max(...reach.map(b => b.right)), windowY0 = Math.min(...reach.map(b => b.y)), windowY1 = Math.max(...reach.map(b => b.bottom))
    if (horizontal) { windowY0 += low - current; windowY1 += high - current }
    else { windowX0 += low - current; windowX1 += high - current }
    // The forbidden intervals also reserve separation between strokes.
    // Include those near misses even when their ink is outside the full face.
    const window = widened(rectangleFromEdges(windowX0, windowY0, windowX1, windowY1))
    const peers: Rectangle[] = [
      ...glyphQuery(window).filter(g => { charge(); return (g.index !== terminal.index || g.end !== terminal.end) && !laterGlyphs.has(g) }).flatMap(g => g.pieces),
    ]
    const foreign = [
      // Caption centers are still movable; finalize them after fixed face slots.
      // They are not immutable obstacles for allocating those slots.
      ...shaftQuery(window).filter(shaft => shaft.index !== terminal.index && !laterOnFace.some(g => { charge(); return g.index === shaft.index && (g.end ? shaft.last : shaft.first) })),
    ]
    const occupied = [...obstacleQuery(window).filter(o => o.id !== terminal.id || !!o.group !== groupIds.has(terminal.id)).map(o => o.box), ...peers]
    const oppositePieces = new Set(currentGlyphs.filter(g => g.index === terminal.index).flatMap(g => g.pieces))
    charge(oppositePieces.size)
    const leadObstacles = [...obstacleQuery(window).filter(o => (o.id !== terminal.id || !!o.group !== groupIds.has(terminal.id)) && !o.border).map(o => o.box), ...peers.filter(piece => !oppositePieces.has(piece))]
    charge(occupied.length + leadObstacles.length + foreign.length)
    if (current >= low && current <= high && !foreign.some(line => intersects(leadBox, line.box) || crowdsGlyph(thisGlyph, line))
      && !leadObstacles.some(other => intersects(leadBox, other)) && !thisGlyph.pieces.some(piece => occupied.some(other => intersects(piece, other)))) continue
    // A foreign line keeps the stroke gap from a glyph on every side; the
    // intervals below add it along the face.
    const pastGlyph = foreign.flatMap(inkOf).map(box => horizontal ? rectangleFromEdges(box.x - gap, box.y, box.right + gap, box.bottom) : rectangleFromEdges(box.x, box.y - gap, box.right, box.bottom + gap))
    const reservations = [...thisGlyph.pieces.map(piece => ({ piece, occupied: [...occupied, ...pastGlyph] })), { piece: leadBox, occupied: [...leadObstacles, ...foreign.map(shaft => shaft.box)] }]
    charge(pastGlyph.length + reservations.length)
    const opposite = currentGlyphs[terminal.index * 2 + 1 - terminal.end]!
    const oppositeHorizontal = opposite.point.y === opposite.toward.y
    if (horizontal !== oppositeHorizontal) {
      const oppositeSign = Math.sign(oppositeHorizontal ? opposite.toward.x - opposite.point.x : opposite.toward.y - opposite.point.y)
      const role = erRelationshipStyle(terminal.rel, styleFace)
      const depth = terminalDepth(opposite.pieces, opposite.point, oppositeHorizontal, oppositeSign) + (role?.lineWidth ?? style.lineWidth) / 2 + style.lineWidth + .25
      const lead = depth + Math.min(role?.bendRadius ?? style.edgeBendRadius, depth)
      const coordinate = oppositeHorizontal ? opposite.point.x : opposite.point.y
      // A mixed-axis one-bend route shares this coordinate with the far normal
      // stem. Sliding a port must not reverse or consume that far glyph lead.
      if (oppositeSign > 0) low = Math.max(low, coordinate + lead)
      else high = Math.min(high, coordinate - lead)
    }
    let candidate = Math.max(low, Math.min(current, high))
    const forbidden: Array<[number, number]> = []
    for (const { piece, occupied } of reservations) for (const other of occupied) {
      charge()
      const mainLo = horizontal ? piece.x : piece.y, mainHi = horizontal ? piece.right : piece.bottom
      const otherLo = horizontal ? other.x : other.y, otherHi = horizontal ? other.right : other.bottom
      if (mainLo >= otherHi || mainHi <= otherLo) continue
      forbidden.push([(horizontal ? other.y : other.x) - ((horizontal ? piece.bottom : piece.right) - current) - gap,
        (horizontal ? other.bottom : other.right) - ((horizontal ? piece.y : piece.x) - current) + gap])
    }
    chargeComparisons(forbidden, (a, b) => a[0] - b[0] || a[1] - b[1], charge)
    for (const [lo, hi] of forbidden) { charge(); if (candidate > lo && candidate < hi) candidate = hi }
    if (candidate > high) {
      // Preserve the existing forward seat priority. A crowded port near the
      // end of its face can still have a free slot on the other side; inspect
      // the same forbidden intervals backwards before declining that face.
      candidate = Math.max(low, Math.min(current, high))
      for (let i = forbidden.length - 1; i >= 0; i--) {
        charge()
        const [lo, hi] = forbidden[i]!
        if (candidate > lo && candidate < hi) candidate = lo
      }
      if (candidate < low) throw new ErRouteGeometryError(terminal.rel.entity1, terminal.rel.entity2)
    }
    if (candidate === current) continue
    if (candidate > high) throw new ErRouteGeometryError(terminal.rel.entity1, terminal.rel.entity2)
    const points = route.map(point => ({ ...point })), step = terminal.end ? -1 : 1, first = terminal.end ? points.length - 1 : 0
    const cross = horizontal ? 'y' : 'x', old = p[cross], delta = candidate - old
    let last = first
    for (let i = first; i >= 0 && i < points.length && points[i]![cross] === old; i += step) { charge(); last = i }
    if (last === (terminal.end ? 0 : points.length - 1)) {
      const start = points[0]!, end = points.at(-1)!
      points[first]![cross] = candidate
      const a = currentGlyphs[terminal.index * 2]!, b = currentGlyphs[terminal.index * 2 + 1]!
      const role = erRelationshipStyle(terminal.rel, styleFace)
      const needed = (glyph: typeof a) => {
        const ray = Math.sign(horizontal ? glyph.toward.x - glyph.point.x : glyph.toward.y - glyph.point.y)
        const depth = terminalDepth(glyph.pieces, glyph.point, horizontal, ray) + (role?.lineWidth ?? style.lineWidth) / 2 + style.lineWidth + .25
        return depth + Math.min(role?.bendRadius ?? style.edgeBendRadius, depth)
      }
      const axis = horizontal ? 'x' : 'y', direction = Math.sign(end[axis] - start[axis]), from = start[axis] + direction * needed(a), to = end[axis] - direction * needed(b)
      if ((to - from) * direction < 0) throw new ErRouteGeometryError(terminal.rel.entity1, terminal.rel.entity2)
      const join = Math.max(Math.min(from, to), Math.min(Math.max(from, to), (start[axis] + end[axis]) / 2))
      routes[terminal.index] = simplifyPolyline(horizontal ? [start, { x: join, y: start.y }, { x: join, y: end.y }, end] : [start, { x: start.x, y: join }, { x: end.x, y: join }, end])
    } else {
      for (let i = first; i !== last + step; i += step) { charge(); points[i]![cross] += delta }
      routes[terminal.index] = simplifyPolyline(points)
    }
    setRouteOf(layout, terminal.index, routes[terminal.index]!)
    if (!erSimpleRoute(routes[terminal.index]!, work)) throw new ErRouteGeometryError(terminal.rel.entity1, terminal.rel.entity2)
    setAnchor(layout, terminal.index, 'final', undefined)
    changed = true
    retained = snapshot()
  }
  if (changed) {
    repairErFrameRoutes(layout, relationships.map(rel => rel.labelBlock ?? erRelationshipBlock(rel, style, styleFace)), work)
    reread()
    captions = finalizeErCaptions(layout, work)
  }
  const rerouted = captions.failed.length > 0
  if (rerouted) {
    charge(relationships.length + captions.failed.length)
    const failed = new Set(captions.failed)
    const indices = new Set(relationships.flatMap((_, index) => failed.has(index) ? [index] : []))
    // A rerouted caption never takes a self-relationship arch's reserved one.
    const archCaptions = relationships.flatMap((rel, index) => {
      const at = anchorOf(layout, index, 'preferred'), block = rel.labelBlock ?? erRelationshipBlock(rel, style, styleFace)
      return rel.entity1 === rel.entity2 && rel.label && at && !failed.has(index)
        ? [{ index, box: { id: '', label: '', shape: 'rectangle' as const, x: at.x - block.width / 2 - 8, y: at.y - block.height / 2 - 8, width: block.width + 16, height: block.height + 16 } }] : []
    })
    const clearOfArchCaptions = (index: number, points: Point[]) => !points.slice(1).some((point, i) => archCaptions.some(caption => { charge(); return caption.index !== index && segmentThroughShape(points[i]!, point, caption.box) }))
    repairErFrameRoutes(layout, relationships.map(rel => rel.labelBlock ?? erRelationshipBlock(rel, style, styleFace)), work,
      { indices, admit: (index, points) => clearOfArchCaptions(index, points) && erCandidateCaptionClear(layout, index, points, work) })
    reread()
    const canvas = canvasOf(layout)
    setCanvas(layout, Math.max(canvas.width, ...routes.flatMap(points => points.map(point => point.x + M.padding))), Math.max(canvas.height, ...routes.flatMap(points => points.map(point => point.y + M.padding))))
    captions = finalizeErCaptions(layout, work)
  }
  const moved = changed || rerouted
  const allGlyphs = moved ? glyphs() : retained.currentGlyphs, allShafts = moved ? shafts() : retained.currentShafts, allLabels = labelBoxes(false)
  for (const [index, rel] of relationships.entries()) if (!erSimpleRoute(routes[index]!, work)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
  // Strict body/header interiors apply to every raw segment, including an
  // incident card revisited later in a route. Legitimate outline contacts are
  // on the open boundary and therefore do not enter these rectangles. The
  // painted obstacle index is conservative; keep the exact interior predicate.
  for (const [index, rel] of relationships.entries()) for (let i = 1; i < routes[index]!.length; i++) {
    const a = routes[index]![i - 1]!, b = routes[index]![i]!
    charge()
    for (const obstacle of obstacleQuery(rectangleFromEdges(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)))) {
      if (obstacle.border) continue
      const box = subjects.get(obstacle.id)!
      const height = obstacle.group ? box.headerHeight! : box.height
      if (obstacle.group && height <= 0) continue
      charge()
      if (segmentThroughShape(a, b, { ...box, height, label: '', shape: 'rectangle' })) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    }
  }
  const terminalBorderContact = (shaft: typeof allShafts[number], id: string, box: { x: number; y: number; width: number; height: number }, borderHalf: number, radius: number, group: boolean): boolean => {
    if (groupIds.has(id) !== group) return false
    const rel = relationships[shaft.index]!, points = routes[shaft.index]!
    const end = shaft.first && rel.entity1 === id ? 0 : shaft.last && rel.entity2 === id ? 1 : undefined
    if (end === undefined) return false
    const p = end ? points.at(-1)! : points[0]!, q = end ? points.at(-2)! : points[1]!
    const flatY = p.y >= box.y + radius && p.y <= box.y + box.height - radius
    const flatX = p.x >= box.x + radius && p.x <= box.x + box.width - radius
    charge()
    // Only this incident outward terminal may overlap its own visible border.
    // The entire emitted part must stay outside the border's inner edge.
    return flatY && q.y === p.y && (p.x === box.x && q.x < p.x && shaft.box.right <= box.x + borderHalf
      || p.x === box.x + box.width && q.x > p.x && shaft.box.x >= box.x + box.width - borderHalf)
      || flatX && q.x === p.x && (p.y === box.y && q.y < p.y && shaft.box.bottom <= box.y + borderHalf
      || p.y === box.y + box.height && q.y > p.y && shaft.box.y >= box.y + box.height - borderHalf)
  }
  for (const shaft of allShafts) {
    const rel = relationships[shaft.index]!
    for (const obstacle of obstacleQuery(shaft.box)) {
      if (obstacle.border) continue
      const box = subjects.get(obstacle.id)!
      if (obstacle.group && box.headerHeight! <= 0) continue
      const half = box.borderWidth / 2
      if (intersects(shaft.box, obstacle.box) && !terminalBorderContact(shaft, obstacle.id, box, half, obstacle.group ? 6 : Math.min(style.cornerRadius ?? 0, box.width / 2, box.height / 2), !!obstacle.group)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    }
  }
  const glyphBounds = new Map(allGlyphs.map(glyph => {
    charge(glyph.pieces.length * 4 + 1)
    return [glyph, moved ? pieceBounds(glyph.pieces) : retained.bounds.get(glyph)!] as const
  }))
  const glyphQuery = createInkIndex(allGlyphs, glyph => glyphBounds.get(glyph)!, charge, allGlyphs.length + allLabels.length)
  const shaftQuery = createInkIndex(allShafts, shaft => shaft.box, charge, allGlyphs.length * 4 + allLabels.length)
  const labelQuery = createInkIndex(allLabels, label => label.box, charge, allLabels.length)
  for (const glyph of allGlyphs) for (const other of glyphQuery(glyphBounds.get(glyph)!)) {
    charge()
    if (other.index * 2 + other.end <= glyph.index * 2 + glyph.end) continue
    for (const piece of glyph.pieces) if (other.pieces.some(p => intersects(piece, p))) throw new ErRouteGeometryError(glyph.rel.entity1, glyph.rel.entity2)
  }
  charge(allGlyphs.length)
  const terminalShaftIndices = new Int32Array(allGlyphs.length)
  for (let index = 0; index < allShafts.length; index++) {
    charge()
    const shaft = allShafts[index]!
    if (shaft.first && terminalShaftIndices[shaft.index * 2] === 0) terminalShaftIndices[shaft.index * 2] = index + 1
    if (shaft.last && terminalShaftIndices[shaft.index * 2 + 1] === 0) terminalShaftIndices[shaft.index * 2 + 1] = index + 1
  }
  for (const glyph of allGlyphs) {
    const dx = glyph.toward.x - glyph.point.x, dy = glyph.toward.y - glyph.point.y
    const horizontal = dy === 0 && dx !== 0, vertical = dx === 0 && dy !== 0
    const sign = Math.sign(horizontal ? dx : dy)
    charge()
    const terminalIndex = terminalShaftIndices[glyph.index * 2 + glyph.end]!
    const terminal = terminalIndex ? allShafts[terminalIndex - 1] : undefined
    const line = terminal?.line, far = line && (glyph.end ? line[0] : line[1]), at = line && (glyph.end ? line[1] : line[0])
    if ((!horizontal && !vertical) || !far || !at || (horizontal ? far.y !== at.y || Math.sign(far.x - at.x) !== sign : far.x !== at.x || Math.sign(far.y - at.y) !== sign)
      || sign * ((horizontal ? far.x : far.y) - (horizontal ? glyph.point.x : glyph.point.y)) < terminalDepth(glyph.pieces, glyph.point, horizontal, sign)) throw new ErRouteGeometryError(glyph.rel.entity1, glyph.rel.entity2)
    for (const piece of glyph.pieces) {
      for (const obstacle of obstacleQuery(piece)) if ((obstacle.id !== glyph.id || !!obstacle.group !== groupIds.has(glyph.id)) && intersects(piece, obstacle.box)) throw new ErRouteGeometryError(glyph.rel.entity1, glyph.rel.entity2)
      for (const shaft of shaftQuery(piece)) if (shaft.index === glyph.index && !(glyph.end ? shaft.last : shaft.first) && intersects(piece, shaft.box)) throw new ErRouteGeometryError(glyph.rel.entity1, glyph.rel.entity2)
    }
  }
  for (const glyph of allGlyphs) for (const shaft of shaftQuery(widened(glyphBounds.get(glyph)!))) {
    if (shaft.index !== glyph.index && crowdsGlyph(glyph, shaft)) throw new ErRouteGeometryError(glyph.rel.entity1, glyph.rel.entity2)
  }
  for (const label of allLabels) {
    const rel = relationships[label.index]!
    for (const obstacle of obstacleQuery(label.box)) if (intersects(label.box, obstacle.box)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    for (const glyph of glyphQuery(label.box)) if (intersects(label.box, glyphBounds.get(glyph)!) && glyph.pieces.some(piece => intersects(label.box, piece))) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    for (const shaft of shaftQuery(label.box)) if (shaft.index !== label.index && intersects(label.box, shaft.box)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    for (const other of labelQuery(label.box)) if (other.index < label.index && intersects(label.box, other.box)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
  }
}
