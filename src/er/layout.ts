import { erInkIndex } from './ink-index.ts'
import { erCardinalityEnvelope, erCardinalityInk, erLabelPillInk, type ErGeometryWork } from './cardinality-geometry.ts'
import { ErRouteWorkLimitError, ErRouteGeometryError } from './errors.ts'
export { ErRouteWorkLimitError, ErRouteGeometryError } from './errors.ts'
import { resolveLabelContent, type DisplayTextInput } from '../shared/display-text.ts'
import { DIAGRAM_WORK_LIMITS } from '../shared/diagram-limits.ts'
import { assertErDiagramWork } from '../shared/family-work-limits.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { createMeasuredTextTable, measuredText, type MeasuredTextTable } from '../shared/measured-text.ts'
import { projectRoundedConnectorPath } from '../scene/rounded-connector-path.ts'
import { visitTypedPathSegments } from '../scene/bounds.ts'
/**
 * ER measured layout adapters.
 *
 * Each entity box has:
 *   1. Header (entity name)
 *   2. Attribute rows (type, name, keys)
 */

import type { ElkNode, ElkExtendedEdge } from 'elkjs'
import type { ErAttribute, ErDiagram, ErEntity, PositionedErDiagram, PositionedErEntity, PositionedErRelationship } from './types.ts'
import type { RenderOptions, Point, Direction, PositionedNode, PositionedEdge } from '../types.ts'
import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterScalar } from '../mermaid-source.ts'
import { FONT_SIZES, FONT_WEIGHTS, STROKE_WIDTHS, resolveRenderStyle, diagramTitleBand, positionDiagramTitle, titleOnlyCanvas } from '../styles.ts'
import type { RenderStyleDefaults, ResolvedRenderStyle } from '../styles.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import { alignElkRoundoff } from '../layout/elk-roundoff.ts'
import { directionToElk } from '../layout/backend.ts'
import { runElkGraphBackend } from '../layout/backend.ts'
import { checkedAuthoredStyle } from '../shared/style-props.ts'
import { configSpacing } from '../shared/config-spacing.ts'
import { erCommentText } from './text.ts'
import { rerouteEdgesThroughNodes } from '../layout/passes/obstacle-routing.ts'
import { segmentThroughShape } from '../shape-footprint-crossing.ts'
import { generatedIds } from '../shared/generated-identity.ts'
import { simplifyPolyline } from '../route-contracts.ts'
import { calculatePathMidpoint } from '../layout/geometry.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
import { erCandidateCaptionClear, erRelationshipBlock, erRelationshipStyle, finalizeErRelationshipLabels, retainedErRelationshipLabels, separateRelationshipLabels } from './label-layout.ts'
export { erRelationshipBlock } from './label-layout.ts'
export { erCommentText } from './text.ts'

/** Layout constants for ER diagrams */
const ER = {
  padding: 40,
  boxPadX: 14,
  headerHeight: 34,
  rowHeight: 22,
  minWidth: 140,
  attrFontSize: 11,
  attrFontWeight: 400,
  nodeSpacing: 70,
  layerSpacing: 90,
} as const

/** Shared by layout (sizing) and renderer (drawing) — keep it single-sourced. */
export const ER_STYLE_DEFAULTS: RenderStyleDefaults = {
  nodeLabelFontSize: FONT_SIZES.nodeLabel,
  edgeLabelFontSize: FONT_SIZES.edgeLabel,
  groupHeaderFontSize: FONT_SIZES.groupHeader,
  nodeLabelFontWeight: 700, // entity headers are drawn bold; measure them bold too
  edgeLabelFontWeight: FONT_WEIGHTS.edgeLabel,
  groupHeaderFontWeight: FONT_WEIGHTS.groupHeader,
  nodePaddingX: ER.boxPadX,
  nodePaddingY: 8,
  nodeCornerRadius: 0,
  nodeLineWidth: STROKE_WIDTHS.outerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: ER.boxPadX,
  groupPaddingY: 8,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

/**
 * Fold the typed `er` frontmatter config section into the layout inputs
 * (wire-or-warn, P4): layoutDirection + nodeSpacing/rankSpacing are the wired
 * keys. Precedence: an in-body `direction` statement > er.layoutDirection >
 * the LR default; explicit RenderOptions spacing > er.nodeSpacing/rankSpacing.
 * The documented-but-unwired keys are named by verify's INEFFECTIVE_CONFIG
 * lint (the family's config.noopKeys in src/agent/families.ts).
 */
export function applyErFrontmatterConfig(
  diagram: ErDiagram,
  frontmatter: MermaidFrontmatterMap | undefined,
  options: RenderOptions,
): { diagram: ErDiagram; options: RenderOptions } {
  return {
    diagram: applyErFrontmatterDirection(diagram, frontmatter),
    options: resolveErRenderOptions(frontmatter, options),
  }
}

/** Resolve only the source-owned direction. Request-boundary option
 * normalization is intentionally separate so layout never rewrites options. */
export function applyErFrontmatterDirection(
  diagram: ErDiagram,
  frontmatter: MermaidFrontmatterMap | undefined,
): ErDiagram {
  if (!frontmatter) return diagram
  const rawDirection = getFrontmatterScalar<string>(frontmatter, ['er', 'layoutDirection'])
  const layoutDirection = typeof rawDirection === 'string' && /^(TB|TD|BT|LR|RL)$/i.test(rawDirection)
    ? rawDirection.toUpperCase() as Direction
    : undefined
  return diagram.direction === undefined && layoutDirection !== undefined
    ? { ...diagram, direction: layoutDirection }
    : diagram
}

/** Fold ER spacing into the canonical request once. */
export function resolveErRenderOptions(
  frontmatter: MermaidFrontmatterMap | undefined,
  options: RenderOptions,
): RenderOptions {
  if (!frontmatter) return options
  const nodeSpacing = configSpacing(frontmatter, 'er', 'nodeSpacing')
  const rankSpacing = configSpacing(frontmatter, 'er', 'rankSpacing')
  return nodeSpacing === undefined && rankSpacing === undefined
    ? options
    : { ...options, nodeSpacing: options.nodeSpacing ?? nodeSpacing, layerSpacing: options.layerSpacing ?? rankSpacing }
}

export function erHeaderBlock(table: MeasuredTextTable, text: DisplayTextInput, style: ResolvedRenderStyle): PixelTextBlock {
  return measuredText(table, text, { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing })
}

export function erGroupBlock(table: MeasuredTextTable, text: DisplayTextInput, style: ResolvedRenderStyle): PixelTextBlock {
  return measuredText(table, text, { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing })
}



export function erAttributeBlocks(table: MeasuredTextTable, attr: ErAttribute) {
  const mono = { display: 'literal' as const, fontSize: ER.attrFontSize, fontWeight: ER.attrFontWeight, monospace: true }
  return {
    type: measuredText(table, attr.type, mono), name: measuredText(table, attr.name, mono),
    keys: measuredText(table, attr.keys.join(','), { display: 'literal', fontSize: 9, fontWeight: 600 }),
    ...(attr.comment ? { comment: erCommentBlock(table, attr) } : {}),
  }
}

function erCommentBlock(table: MeasuredTextTable, attr: ErAttribute): PixelTextBlock {
  return measuredText(table, erCommentText(attr.comment!, attr.commentContent), { display: 'literal', fontSize: ER.attrFontSize, fontWeight: 400 })
}

export function erEmptyAttributeBlock(table: MeasuredTextTable): PixelTextBlock {
  return measuredText(table, '<i>(no attributes)</i>', { fontSize: ER.attrFontSize, fontWeight: ER.attrFontWeight })
}

function prepareErText(positioned: PositionedErDiagram, style: ResolvedRenderStyle, text: MeasuredTextTable, styleFace?: Readonly<InternalStyleFace>): PositionedErDiagram {
  for (const entity of positioned.entities) {
    entity.labelBlock = erHeaderBlock(text, resolveLabelContent(entity.label, entity.labelContent), style)
    entity.attributeBlocks = entity.attributes.map(attr => erAttributeBlocks(text, attr))
    if (entity.attributes.length === 0) entity.emptyAttributeBlock = erEmptyAttributeBlock(text)
  }
  for (const group of positioned.groups) group.labelBlock ??= erGroupBlock(text, resolveLabelContent(group.label, group.labelContent), style)
  for (const rel of positioned.relationships) rel.labelBlock ??= erRelationshipBlock(text, rel, style, styleFace)
  return positioned
}

type EntitySizeMap = Map<string, { width: number; height: number; headerHeight: number }>

/** An ancestor endpoint meets its descendant from the same bottom face, in
 * reserved interior space rather than through the descendant's contents. */
function erInteriorCorridors(diagram: ErDiagram, blocks: readonly PixelTextBlock[]) {
  const groupParents = new Map(diagram.groups.map(group => [group.id, group.parentId]))
  const parents = new Map([...diagram.entities.map(entity => [entity.id, entity.groupId] as const), ...groupParents])
  const isAncestor = (id: string, descendant: string) => {
    for (let parent = parents.get(descendant), depth = 0; parent !== undefined && groupParents.has(parent) && depth < DIAGRAM_WORK_LIMITS.nesting; parent = groupParents.get(parent), depth++) if (parent === id) return true
    return false
  }
  const padding = new Map<string, number>(), exits = new Map<string, number>(), ancestors = new Map<string, number[]>()
  for (const [index, rel] of diagram.relationships.entries()) {
    const ancestor = isAncestor(rel.entity1, rel.entity2) ? rel.entity1 : isAncestor(rel.entity2, rel.entity1) ? rel.entity2 : undefined
    if (!ancestor) continue
    // Actual label halo, two 18px cardinality zones and clearance on each side.
    padding.set(ancestor, (padding.get(ancestor) ?? 0) + blocks[index]!.height + 56)
    const descendant = ancestor === rel.entity1 ? rel.entity2 : rel.entity1
    exits.set(descendant, Math.max(exits.get(descendant) ?? 0, blocks[index]!.height + 40))
    const indices = ancestors.get(ancestor) ?? []
    indices.push(index); ancestors.set(ancestor, indices)
  }
  // A frame's relationship to a card inside another group enters that group
  // through its wall and runs in a reserved lane below the members to the
  // card's open face, instead of skirting the group outside its frame.
  for (const [index, rel] of diagram.relationships.entries()) {
    for (const [frame, member] of [[rel.entity1, rel.entity2], [rel.entity2, rel.entity1]] as const) {
      if (!groupParents.has(frame) || groupParents.has(member) || isAncestor(frame, member)) continue
      for (let parent = parents.get(member), depth = 0; parent !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; parent = groupParents.get(parent), depth++) {
        if (isAncestor(parent, frame)) break
        padding.set(parent, Math.max(padding.get(parent) ?? 0, blocks[index]!.height + 40))
      }
    }
  }
  const lanes = new Map<number, number>()
  for (const indices of ancestors.values()) indices.forEach((index, lane) => lanes.set(index, (lane + 1) / (indices.length + 1)))
  return { padding, exits, lanes }
}

function erInteriorRoute(from: { x: number; y: number; width: number; height: number }, to: { x: number; y: number; width: number; height: number }, fraction: number): Point[] {
  const x = Math.max(from.x, to.x) + (Math.min(from.x + from.width, to.x + to.width) - Math.max(from.x, to.x)) * fraction
  return [{ x, y: from.y + from.height }, { x, y: to.y + to.height }]
}

type ErFace = 'N' | 'E' | 'S' | 'W'
type ErLoop = { index: number; lineWidth: number; radius: number; depth: number; cross: number; caption?: { width: number; height: number } }
type ErLoopRoute = Pick<PositionedErRelationship, 'entity1' | 'entity2' | 'points'>
const ER_OPPOSITE: Record<ErFace, ErFace> = { N: 'S', S: 'N', E: 'W', W: 'E' }

function erOverlaps(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
}
/** How far a card's planned arches reach beyond each of its sides. */
type ErReach = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** Each entity's self-relationships with their glyph and caption metrics. */
function erSelfLoops(entityIds: ReadonlySet<string>, relationships: readonly Pick<PositionedErRelationship, 'entity1' | 'entity2' | 'cardinality1' | 'cardinality2' | 'label' | 'identifying'>[], blocks: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): Map<string, ErLoop[]> {
  const loops = new Map<string, ErLoop[]>()
  for (const [index, rel] of relationships.entries()) {
    erCharge(work)
    if (rel.entity1 !== rel.entity2 || !entityIds.has(rel.entity1)) continue
    const role = erRelationshipStyle(rel, styleFace)
    const bounds = [erCardinalityEnvelope(rel.cardinality1, style.lineWidth), erCardinalityEnvelope(rel.cardinality2, style.lineWidth)]
    erCharge(work, 24)
    if (!bounds[0] || !bounds[1]) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    loops.set(rel.entity1, [...(loops.get(rel.entity1) ?? []), { index, lineWidth: role?.lineWidth ?? style.lineWidth, radius: role?.bendRadius ?? style.edgeBendRadius,
      depth: Math.max(bounds[0].right, bounds[1].right), cross: Math.max(0, ...bounds.flatMap(bound => [-bound!.y, bound!.bottom])),
      // The finished caption audit reserves the block plus 8px per side.
      ...(rel.label ? { caption: { width: blocks[index]!.width + 16, height: blocks[index]!.height + 16 } } : {}) }])
  }
  return loops
}

/** The usable faces for an entity's arches, from the face whose space the
 * producer reserved for its loops; faces holding another relationship's
 * terminal stay with it. */
function erArchFaces(id: string, box: { x: number; y: number; width: number; height: number }, loops: readonly ErLoop[], routes: readonly ErLoopRoute[], work: ErGeometryWork): { preferred: ErFace; faces: ErFace[] } {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2
  const nearest = (point: Point): ErFace => ([['N', Math.abs(point.y - box.y)], ['S', Math.abs(point.y - box.y - box.height)], ['W', Math.abs(point.x - box.x)], ['E', Math.abs(point.x - box.x - box.width)]] as Array<[ErFace, number]>)
    .reduce((best, next) => next[1] < best[1] ? next : best)[0]
  const taken = new Set<ErFace>()
  for (const rel of routes) {
    erCharge(work)
    if (rel.entity1 === rel.entity2 || rel.points.length < 2) continue
    if (rel.entity1 === id) taken.add(nearest(rel.points[0]!))
    if (rel.entity2 === id) taken.add(nearest(rel.points.at(-1)!))
  }
  const interior = routes[loops[0]!.index]?.points.slice(1, -1) ?? []
  erCharge(work, interior.length)
  const reference = interior.length ? { x: interior.reduce((sum, p) => sum + p.x, 0) / interior.length, y: interior.reduce((sum, p) => sum + p.y, 0) / interior.length } : { x: cx, y: box.y - 1 }
  const relX = (reference.x - cx) / Math.max(box.width / 2, 1), relY = (reference.y - cy) / Math.max(box.height / 2, 1)
  const preferred: ErFace = Math.abs(relX) > Math.abs(relY) ? (relX < 0 ? 'W' : 'E') : relY > 0 ? 'S' : 'N'
  const faces = [preferred, ER_OPPOSITE[preferred], ...(['N', 'E', 'S', 'W'] as const).filter(face => face !== preferred && face !== ER_OPPOSITE[preferred])]
  return { preferred, faces: faces.filter(face => !taken.has(face)) }
}

/** Plan one entity's arches. Arches on one face nest by caption width,
 * narrowest innermost. Glyphs on neighbouring legs stay a stroke gap apart,
 * each outer leg passes beyond the inner caption band and each outer apex
 * clears it with its rounded corners. Apexes widen beyond their own captions
 * only when the whole stack still fits on the face. Loops spread over the
 * producer's loop face and its opposite, nesting there before reaching
 * sideways toward the faces between neighbours. `clear` judges a stack's
 * shaft envelopes (`body`) and its glyph leads and captions (`exposed`). The
 * result's `content` bounds the card and every planned arch envelope. */
function planErArches(box: { x: number; y: number; width: number; height: number }, loops: readonly ErLoop[], preferred: ErFace, faces: readonly ErFace[], style: ResolvedRenderStyle, work: ErGeometryWork, clear: (body: readonly Rectangle[], exposed: readonly Rectangle[]) => boolean): { arches: Array<{ index: number; points: Point[]; apex: Point }>; content: Rectangle } | undefined {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2, gap = style.lineWidth + .25
  const corner = Math.min(style.cornerRadius ?? 0, box.width / 2, box.height / 2)
  const stack = (face: ErFace, assigned: readonly ErLoop[]) => {
    const horizontal = face === 'N' || face === 'S'
    const along = (loop: ErLoop) => loop.caption ? (horizontal ? loop.caption.width : loop.caption.height) / 2 : 0
    const normal = (loop: ErLoop) => loop.caption ? (horizontal ? loop.caption.height : loop.caption.width) / 2 : 0
    const nested = [...assigned].sort((a, b) => along(a) - along(b) || a.index - b.index)
    erCharge(work, nested.length * 4)
    const spans = (widen: (loop: ErLoop, minimum: number, last: boolean) => number) => nested.reduce<number[]>((all, loop, k) => {
      const inner = nested[k - 1], s = all[k - 1]
      const minimum = inner === undefined || s === undefined ? Math.max(loop.cross + gap, loop.radius + loop.lineWidth, 12)
        : Math.max(s + inner.cross + loop.cross + loop.lineWidth + 2 * gap, along(inner) + loop.lineWidth / 2 + 1 + gap)
      return [...all, widen(loop, minimum, k === nested.length - 1)]
    }, [])
    const limit = (loop: ErLoop) => (horizontal ? box.width : box.height) / 2 - corner - loop.cross - gap
    const fits = (s: readonly number[]) => s.every((value, k) => value <= limit(nested[k]!))
    const target = (loop: ErLoop, minimum: number) => Math.max(minimum, Math.min(limit(loop), along(loop) + 2 * gap))
    const s = [spans(target), spans((loop, minimum, last) => last ? target(loop, minimum) : minimum)].find(fits)
    if (!s) return undefined
    // Every caption clears the legacy endpoint zone and every glyph on the face.
    const keepOut = Math.max(18, ...nested.map(loop => loop.depth + loop.lineWidth)) + 1
    const heights = nested.reduce<Array<{ h: number; top: number }>>((all, loop, k) => {
      const lead = loop.depth + loop.radius + loop.lineWidth + gap, below = all[k - 1]
      const h = Math.max(lead, loop.caption ? keepOut + normal(loop) : 0, below ? below.top + loop.lineWidth / 2 + 1 + gap + Math.max(normal(loop), loop.radius) : 0)
      return [...all, { h, top: h + (loop.caption ? normal(loop) : loop.lineWidth / 2) }]
    }, [])
    const area = (a0: number, a1: number, n0: number, n1: number): Rectangle => face === 'N' ? rectangleFromEdges(cx + a0, box.y - n1, cx + a1, box.y - n0)
      : face === 'S' ? rectangleFromEdges(cx + a0, box.y + box.height + n0, cx + a1, box.y + box.height + n1)
        : face === 'W' ? rectangleFromEdges(box.x - n1, cy + a0, box.x - n0, cy + a1) : rectangleFromEdges(box.x + box.width + n0, cy + a0, box.x + box.width + n1, cy + a1)
    // Shafts keep the repair's rounded-envelope clearance from foreign cards,
    // frames, glyphs and captions; glyph leads and captions also clear
    // foreign shafts.
    const margin = Math.max(...nested.map(loop => loop.radius + 2 * loop.lineWidth)) + gap + 1
    const body = nested.flatMap((loop, k) => {
      const span = s[k]!, { h } = heights[k]!
      return [area(-span - margin, -span + margin, 0, h + margin), area(span - margin, span + margin, 0, h + margin), area(-span - margin, span + margin, h - margin, h + margin)]
    })
    const exposed = nested.flatMap((loop, k) => {
      const span = s[k]!, { h } = heights[k]!, lead = Math.max(18, loop.depth + loop.radius + loop.lineWidth + gap) + gap, half = loop.cross + gap
      return [area(-span - half, -span + half, 0, lead), area(span - half, span + half, 0, lead), ...(loop.caption ? [area(-along(loop), along(loop), h - normal(loop), h + normal(loop))] : [])]
    })
    if (!clear(body, exposed)) return undefined
    const at = (a: number, n: number): Point => face === 'N' ? { x: cx + a, y: box.y - n }
      : face === 'S' ? { x: cx + a, y: box.y + box.height + n }
        : face === 'W' ? { x: box.x - n, y: cy + a } : { x: box.x + box.width + n, y: cy + a }
    return { envelope: [...body, ...exposed], arches: nested.map((loop, k) => {
      const span = s[k]!, { h } = heights[k]!
      return { index: loop.index, points: [at(-span, 0), at(-span, h), at(span, h), at(span, 0)], apex: at(0, h) }
    }) }
  }
  const side = (face: ErFace) => face === preferred || face === ER_OPPOSITE[preferred] ? 0 : 1
  const assigned = new Map<ErFace, ErLoop[]>()
  const complete = loops.every(loop => {
    const face = [...faces].sort((a, b) => side(a) - side(b) || (assigned.get(a)?.length ?? 0) - (assigned.get(b)?.length ?? 0))
      .find(candidate => stack(candidate, [...(assigned.get(candidate) ?? []), loop]))
    if (face) assigned.set(face, [...(assigned.get(face) ?? []), loop])
    return face !== undefined
  })
  if (!complete) return undefined
  let left = box.x, top = box.y, right = box.x + box.width, bottom = box.y + box.height
  const arches = [...assigned].flatMap(([face, nested]) => {
    const planned = stack(face, nested)!
    for (const part of planned.envelope) { left = Math.min(left, part.x); top = Math.min(top, part.y); right = Math.max(right, part.right); bottom = Math.max(bottom, part.bottom) }
    return planned.arches
  })
  return { arches, content: rectangleFromEdges(left, top, right, bottom) }
}

/** Measured placement reserves card boxes; frames and sibling packing must
 * also hold each card's self-relationship arches. Plan them before any frame
 * exists, on the routes the cards' other relationships will take: a retained
 * producer route, an exterior route rebuilt between moved ends or toward a
 * frame's members, or an ancestor's bottom corridor. Return what each arch
 * envelope adds beyond its card on every side. */
function erSelfLoopReach(entities: readonly PositionedErEntity[], diagram: ErDiagram, routes: ReadonlyMap<number, Point[]>, original: ReadonlyMap<string, { x: number; y: number }>, blocks: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): Map<string, ErReach> {
  const byId = new Map(entities.map(entity => [entity.id, entity]))
  const loops = erSelfLoops(new Set(byId.keys()), diagram.relationships, blocks, style, styleFace, work)
  const reach = new Map<string, ErReach>()
  if (!loops.size) return reach
  const parents = new Map<string, string | undefined>([...diagram.entities.map(entity => [entity.id, entity.groupId] as const), ...diagram.groups.map(group => [group.id, group.parentId] as const)])
  const within = (group: string, id: string) => {
    for (let parent = parents.get(id), depth = 0; parent !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; parent = parents.get(parent), depth++) { erCharge(work); if (parent === group) return true }
    return false
  }
  const frame = (group: string) => {
    const members = entities.filter(entity => within(group, entity.id))
    erCharge(work, entities.length)
    if (!members.length) return undefined
    const x = Math.min(...members.map(member => member.x)), y = Math.min(...members.map(member => member.y))
    return { x, y, width: Math.max(...members.map(member => member.x + member.width)) - x, height: Math.max(...members.map(member => member.y + member.height)) - y }
  }
  const anticipated = diagram.relationships.map((rel, index): ErLoopRoute => {
    const from = byId.get(rel.entity1), to = byId.get(rel.entity2), none = { entity1: rel.entity1, entity2: rel.entity2, points: [] }
    if (!loops.has(rel.entity1) && !loops.has(rel.entity2)) return none
    if (from && to) {
      const route = routes.get(index), a = original.get(from.id), b = original.get(to.id)
      const dx = a ? from.x - a.x : NaN, dy = a ? from.y - a.y : NaN
      return { ...none, points: route?.length && b && to.x - b.x === dx && to.y - b.y === dy ? route.map(point => ({ x: point.x + dx, y: point.y + dy })) : erExteriorRoute(from, to) }
    }
    const card = from ?? to, group = from ? rel.entity2 : rel.entity1
    if (!card) return none
    if (within(group, card.id)) {
      const bottom = { x: card.x + card.width / 2, y: card.y + card.height }
      return { ...none, points: [bottom, bottom] }
    }
    const box = frame(group)
    return { ...none, points: !box ? [] : from ? erExteriorRoute(card, box) : erExteriorRoute(box, card) }
  })
  for (const [id, members] of loops) {
    const box = byId.get(id)!, { preferred, faces } = erArchFaces(id, box, members, anticipated, work)
    const plan = planErArches(box, members, preferred, faces, style, work, () => true)
    if (plan) reach.set(id, { left: box.x - plan.content.x, top: box.y - plan.content.y, right: plan.content.right - box.x - box.width, bottom: plan.content.bottom - box.y - box.height })
  }
  return reach
}

/** A card's box together with its planned self-relationship arches. */
function erOccupied(entity: PositionedErEntity, reach: ReadonlyMap<string, ErReach>): Rectangle {
  const extra = reach.get(entity.id)
  return extra ? rectangleFromSize(entity.x - extra.left, entity.y - extra.top, entity.width + extra.left + extra.right, entity.height + extra.top + extra.bottom) : rectangleFromSize(entity.x, entity.y, entity.width, entity.height)
}

/** The frames, innermost first, that hold `content` with each frame's own
 * padding and header, as deriveErGroups would place them; undefined fields
 * mean the frame already holds it. */
function erGrownFrames(content: Rectangle, chain: readonly PositionedErDiagram['groups'][number][], framePadding: ReadonlyMap<string, number>, bottomPadding: ReadonlyMap<string, number>): Array<{ group: PositionedErDiagram['groups'][number]; frame: { x: number; y: number; width: number; height: number } }> {
  let need = content
  return chain.map(group => {
    const pad = framePadding.get(group.id) ?? 20
    const x0 = Math.min(group.x, need.x - pad), y0 = Math.min(group.y, need.y - pad - group.headerHeight)
    const x1 = Math.max(group.x + group.width, need.right + pad), y1 = Math.max(group.y + group.height, need.bottom + Math.max(pad, bottomPadding.get(group.id) ?? 0))
    need = rectangleFromEdges(x0, y0, x1, y1)
    return { group, frame: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } }
  })
}

/** Self-relationships are ER-owned arches. A layered producer nests an
 * entity's loops on one face with legs shorter than a cardinality and no
 * caption band between them; repairing each loop alone then leaves an inner
 * caption, or glyph, enclosed by its sibling. Each arch instead leaves and
 * re-enters one face clear of the entity's other terminals (see
 * planErArches). Foreign routes may cross an arch's middle, never its glyphs
 * or caption. An entity whose arches would meet a foreign card, frame, glyph
 * or caption keeps the producer's routes for the existing repair. */
function erSelfLoopArches(entities: readonly PositionedErEntity[], groups: PositionedErDiagram['groups'], relationships: PositionedErRelationship[], blocks: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork, framePadding: ReadonlyMap<string, number> = new Map(), bottomPadding: ReadonlyMap<string, number> = new Map()): Set<number> {
  const parents = new Map<string, string | undefined>([...entities.map(entity => [entity.id, entity.groupId] as const), ...groups.map(group => [group.id, group.parentId] as const)])
  const byId = new Map(entities.map(entity => [entity.id, entity]))
  const loops = erSelfLoops(new Set(byId.keys()), relationships, blocks, style, styleFace, work)
  const arched = new Set<number>()
  if (!loops.size) return arched
  const charge = (count = 1) => erCharge(work, count)
  const gap = style.lineWidth + .25
  // A route's shafts, and its glyphs with the caption audit's legacy endpoint
  // zone plus any reserved caption.
  const ink = (index: number): { shafts: Rectangle[]; solid: Rectangle[] } => {
    const rel = relationships[index]!, half = (erRelationshipStyle(rel, styleFace)?.lineWidth ?? style.lineWidth) / 2
    if (rel.points.length < 2) return { shafts: [], solid: [] }
    charge(rel.points.length + 12)
    const ends = [[rel.points[0]!, rel.points[1]!, rel.cardinality1], [rel.points.at(-1)!, rel.points.at(-2)!, rel.cardinality2]] as const
    const at = rel.labelPosition, block = blocks[index]!
    return {
      shafts: rel.points.slice(1).map((b, i) => {
        const a = rel.points[i]!
        return rectangleFromEdges(Math.min(a.x, b.x) - half, Math.min(a.y, b.y) - half, Math.max(a.x, b.x) + half, Math.max(a.y, b.y) + half)
      }),
      solid: [...ends.flatMap(([point, toward, cardinality]) => [rectangleFromEdges(point.x - 18, point.y - 18, point.x + 18, point.y + 18), ...erCardinalityInk(point, toward, cardinality, style.lineWidth) ?? []]),
        ...(rel.label && at ? [rectangleFromEdges(at.x - block.width / 2 - 8, at.y - block.height / 2 - 8, at.x + block.width / 2 + 8, at.y + block.height / 2 + 8)] : [])],
    }
  }
  const cards = new Map(entities.map(entity => {
    const authored = Number.parseFloat(entity.inlineStyle?.['stroke-width'] ?? '')
    const half = (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2
    return [entity.id, rectangleFromEdges(entity.x - half, entity.y - half, entity.x + entity.width + half, entity.y + entity.height + half)] as const
  }))
  // Fixed ink is indexed once; each entity's settled loops join it afterwards.
  const fixed = relationships.map((rel, index) => rel.entity1 === rel.entity2 && loops.has(rel.entity1) ? { shafts: [], solid: [] } : ink(index))
  const strips = (group: { x: number; y: number; width: number; height: number; headerHeight: number }): Rectangle[] => [
    rectangleFromEdges(group.x - .75, group.y - .75, group.x + group.width + .75, group.y + group.headerHeight),
    rectangleFromEdges(group.x - .75, group.y - .75, group.x + .75, group.y + group.height + .75),
    rectangleFromEdges(group.x + group.width - .75, group.y - .75, group.x + group.width + .75, group.y + group.height + .75),
    rectangleFromEdges(group.x - .75, group.y + group.height - .75, group.x + group.width + .75, group.y + group.height + .75),
  ]
  const frameInk = new Map(groups.map(group => [group.id, strips(group)]))
  const fixedSolid: Rectangle[] = [...cards.values(), ...[...frameInk.values()].flat(), ...fixed.flatMap(entry => entry.solid)]
  const solidQuery = erInkIndex(fixedSolid, box => box, charge, loops.size), shaftQuery = erInkIndex(fixed.flatMap(entry => entry.shafts), box => box, charge, loops.size)
  const settledSolid: Rectangle[] = [], settledShafts: Rectangle[] = [], stale = new Set<Rectangle>()
  const groupById = new Map(groups.map(group => [group.id, group]))
  const ancestors = (id: string | undefined): string[] => {
    const chain: string[] = []
    for (let group = id === undefined ? undefined : groupById.get(id); group && chain.length < DIAGRAM_WORK_LIMITS.nesting; group = group.parentId === undefined ? undefined : groupById.get(group.parentId)) chain.push(group.id)
    return chain
  }
  for (const [id, members] of loops) {
    const box = byId.get(id)!, { preferred, faces } = erArchFaces(id, box, members, relationships, work)
    // Broad phase: no stack of these arches can reach beyond this bound.
    const reach = members.reduce((sum, loop) => sum + loop.depth + 2 * loop.radius + 4 * loop.lineWidth + 4 * gap + 20 + (loop.caption ? loop.caption.width + loop.caption.height : 0), 0)
    const near = rectangleFromEdges(box.x - reach, box.y - reach, box.x + box.width + reach, box.y + box.height + reach)
    charge(settledSolid.length + settledShafts.length)
    const ownCard = cards.get(id)
    const solid = [...solidQuery(near).filter(part => part !== ownCard && !stale.has(part)), ...settledSolid.filter(part => erOverlaps(part, near))]
    const shafts = [...shaftQuery(near), ...settledShafts.filter(part => erOverlaps(part, near))]
    const clearOf = (blocking: readonly Rectangle[]) => (body: readonly Rectangle[], exposed: readonly Rectangle[]) => {
      charge((body.length + exposed.length) * (blocking.length + shafts.length))
      return !body.some(part => blocking.some(other => erOverlaps(part, other))) && !exposed.some(part => blocking.some(other => erOverlaps(part, other)) || shafts.some(other => erOverlaps(part, other)))
    }
    let plan = planErArches(box, members, preferred, faces, style, work, clearOf(solid))
    // Frames were derived from planned reach on anticipated routes. When the
    // final routes took a planned face, grow the card's own frames around the
    // arches instead, if every grown frame keeps clear of foreign cards,
    // frames, glyphs and captions and of the routes attached to it.
    const chain = ancestors(byId.get(id)!.groupId)
    if (!plan && chain.length) {
      const own = new Set(chain.flatMap(group => frameInk.get(group)!))
      const grown = planErArches(box, members, preferred, faces, style, work, clearOf(solid.filter(part => !own.has(part))))
      const frames = grown && erGrownFrames(grown.content, chain.map(group => groupById.get(group)!), framePadding, bottomPadding)
      if (grown && frames && frames.every(({ group, frame }) => {
        const inside = (other: string) => other === group.id || ancestors(parents.get(other)).includes(group.id)
        const outer = ancestors(group.id)
        const area = rectangleFromEdges(frame.x, frame.y, frame.x + frame.width, frame.y + frame.height)
        charge(cards.size + groups.length + relationships.length)
        if ([...cards].some(([other, card]) => !inside(other) && erOverlaps(card, area))) return false
        if (groups.some(other => !inside(other.id) && !outer.includes(other.id) && erOverlaps(rectangleFromEdges(other.x, other.y, other.x + other.width, other.y + other.height), area))) return false
        // Attached routes keep their outward terminal leg beyond the frame.
        if (relationships.some(rel => ([[rel.entity1, rel.points[0], rel.points[1]], [rel.entity2, rel.points.at(-1), rel.points.at(-2)]] as const).some(([end, at, next]) => end === group.id && at && next
          && !(ancestors(parents.get(rel.entity1 === group.id ? rel.entity2 : rel.entity1)).includes(group.id))
          && next.x > area.x && next.x < area.right && next.y > area.y && next.y < area.bottom))) return false
        const attached = new Set(relationships.flatMap((rel, index) => rel.entity1 === group.id || rel.entity2 === group.id ? [index] : []))
        const border = strips({ ...frame, headerHeight: group.headerHeight })
        const foreign = [...fixed.filter((_, index) => !attached.has(index)).flatMap(entry => entry.solid), ...settledSolid]
        charge(border.length * (foreign.length + shafts.length))
        return !border.some(part => foreign.some(other => erOverlaps(part, other))) && !shafts.some(other => erOverlaps(border[0]!, other))
      })) {
        plan = grown
        for (const { group, frame } of frames) {
          for (const part of frameInk.get(group.id)!) stale.add(part)
          Object.assign(group, frame)
          frameInk.set(group.id, strips(group))
          settledSolid.push(...frameInk.get(group.id)!)
        }
      }
    }
    for (const { index, points, apex } of plan?.arches ?? []) {
      const rel = relationships[index]!
      arched.add(index)
      rel.points = points
      if (rel.label) rel.labelPosition = apex
      else delete rel.labelPosition
    }
    for (const { index } of members) {
      const settled = ink(index)
      settledSolid.push(...settled.solid); settledShafts.push(...settled.shafts)
    }
  }
  return arched
}

function erPreferredLabelBounds(relationships: readonly PositionedErRelationship[], blocks: readonly PixelTextBlock[]) {
  return relationships.flatMap((rel, index) => {
    if (!rel.label || rel.points.length < 2) return []
    const mid = rel.labelPosition ?? calculatePathMidpoint(rel.points), block = blocks[index]!
    return [{ x0: mid.x - block.width / 2 - 8, x1: mid.x + block.width / 2 + 8, y0: mid.y - block.height / 2 - 8, y1: mid.y + block.height / 2 + 8 }]
  })
}





function erCharge(work: ErGeometryWork, count = 1): void {
  work.operations += count
  if (work.operations > 400_000) throw new ErRouteWorkLimitError()
}

function erSimpleRoute(points: readonly Point[], work: ErGeometryWork): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, vertical = a.x === b.x
    erCharge(work)
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite) || a.x !== b.x && a.y !== b.y || a.x === b.x && a.y === b.y) return false
    for (let j = 1; j < i; j++) {
      erCharge(work)
      const c = points[j - 1]!, d = points[j]!, otherVertical = c.x === d.x
      if (vertical === otherVertical) {
        const fixed = vertical ? 'x' : 'y', axis = vertical ? 'y' : 'x'
        if (a[fixed] !== c[fixed]) continue
        const low = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]))
        const high = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))
        if (j === i - 1 ? low < high : low <= high) return false
      } else if (j !== i - 1) {
        const x = vertical ? a.x : c.x, y = vertical ? c.y : a.y
        if (x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)
          && x >= Math.min(c.x, d.x) && x <= Math.max(c.x, d.x) && y >= Math.min(c.y, d.y) && y <= Math.max(c.y, d.y)) return false
      }
    }
  }
  return true
}

function canonicalErContacts(entities: PositionedErEntity[], groups: PositionedErDiagram['groups'], relationships: PositionedErRelationship[], work: ErGeometryWork): void {
  const subjects = new Map([...entities, ...groups].map(box => [box.id, box]))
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
  for (const rel of relationships) for (const end of [false, true]) {
    const id = end ? rel.entity2 : rel.entity1, other = end ? rel.entity1 : rel.entity2, box = subjects.get(id)
    const point = end ? rel.points.at(-1) : rel.points[0]
    if (!box || !point) continue
    const next = (end ? [...rel.points].reverse() : rel.points).find(q => q.x !== point.x || q.y !== point.y)
    charge(rel.points.length)
    if (!next) continue
    // The family owns clipping: select the existing owned ray, then construct
    // its plane from the final retained rectangle. Never compare with epsilon
    // or the SVG number formatter. An ancestor's inward contact stays on S.
    if (groupIds.has(id) && ancestor(id, other)) {
      if (next.x !== point.x) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      point.y = box.y + box.height
    } else {
      // An exact retained face also identifies the terminal axis when producer
      // arithmetic gave its neighboring corner a different last bit. Rebuild
      // that corner from the endpoint's one authoritative cross coordinate.
      const horizontal = next.y === point.y && next.x !== point.x || (point.x === box.x || point.x === box.x + box.width) && next.x !== point.x
      const vertical = next.x === point.x && next.y !== point.y || (point.y === box.y || point.y === box.y + box.height) && next.y !== point.y
      if (horizontal) { point.x = next.x > point.x ? box.x + box.width : box.x; next.y = point.y }
      else if (vertical) { point.y = next.y > point.y ? box.y + box.height : box.y; next.x = point.x }
    }
  }
}

/** Reroute each relationship whose route crosses an unrelated card or a group
 * header: a route to a group frame, or one rebuilt after separating compounds
 * moved only one of its ends. */
function repairErFrameRoutes(entities: PositionedErEntity[], groups: PositionedErDiagram['groups'], relationships: PositionedErRelationship[], blocks: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace?: Readonly<InternalStyleFace>, work: ErGeometryWork = { operations: 0 }, caption?: { indices: ReadonlySet<number>; admit: (index: number, points: Point[]) => boolean }, scope?: (index: number) => boolean): void {
  canonicalErContacts(entities, groups, relationships, work)
  const glyphLineWidth = style.lineWidth
  const generated = generatedIds([...entities.map(entity => entity.id), ...groups.map(group => group.id)])
  const groupIds = new Set(groups.map(group => group.id)), entityIds = new Map<string, string>(), headerIds = new Map<string, string>()
  const obstacles: PositionedNode[] = [
    ...entities.map(entity => {
      const id = generated(`er-entity:${entity.id}`, ['er', 'entity', entity.id]); entityIds.set(id, entity.id)
      const authored = Number.parseFloat(entity.inlineStyle?.['stroke-width'] ?? '')
      const half = (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2
      return { ...entity, id, x: entity.x - half, y: entity.y - half, width: entity.width + 2 * half, height: entity.height + 2 * half, shape: 'rectangle' as const }
    }),
    ...groups.map(group => { const id = generated(`er-header:${group.id}`, ['er', 'header', group.id]); headerIds.set(id, group.id); return { ...group, id, height: group.headerHeight, shape: 'rectangle' as const } }),
  ]
  const charge = (count: number) => erCharge(work, count)
  for (const [index, rel] of relationships.entries()) {
    if (caption && !caption.indices.has(index)) continue
    if (scope && !scope(index)) continue
    if (rel.points.length < 2) continue
    const [start, end] = [rel.points[0]!, rel.points.at(-1)!]
    const roleStyle = erRelationshipStyle(rel, styleFace)
    // A clear sharp polyline can still cut a card when its corners are rounded.
    // Both producers reserve their actual rendered bend/stroke envelope.
    const clearance = (roleStyle?.bendRadius ?? style.edgeBendRadius) + 2 * (roleStyle?.lineWidth ?? style.lineWidth)
    const physical = obstacles.filter(node => { const id = entityIds.get(node.id); return id === undefined || groupIds.has(id) || id !== rel.entity1 && id !== rel.entity2 })
      .map(node => clearance && headerIds.get(node.id) !== rel.entity1 && headerIds.get(node.id) !== rel.entity2
        ? { ...node, x: node.x - clearance, y: node.y - clearance, width: node.width + 2 * clearance, height: node.height + 2 * clearance } : node)
    const blocked = (points: Point[]) => points.slice(1).some((point, i) => physical.some(node => { charge(1); return segmentThroughShape(points[i]!, point, node) }))
    const enoughLead = (at: Point, toward: Point, cardinality: PositionedErRelationship['cardinality1']) => {
      const pieces = erCardinalityInk(at, toward, cardinality, glyphLineWidth)
      charge(2 + (pieces?.length ?? 0))
      if (!pieces?.length) return false
      const horizontal = at.y === toward.y, sign = Math.sign(horizontal ? toward.x - at.x : toward.y - at.y)
      const depth = Math.max(...pieces.map(piece => sign > 0 ? (horizontal ? piece.right - at.x : piece.bottom - at.y) : (horizontal ? at.x - piece.x : at.y - piece.y)))
      const length = Math.abs(horizontal ? toward.x - at.x : toward.y - at.y), radius = roleStyle?.bendRadius ?? style.edgeBendRadius
      const neighbor = at === start ? rel.points[2] : rel.points.at(-3)
      const nextLength = neighbor ? Math.abs(neighbor.x - toward.x) + Math.abs(neighbor.y - toward.y) : length
      // The following corner's stroke reaches half its width back along this
      // leg, as the final glyph-versus-shaft check measures it.
      const half = rel.points.length > 2 ? (roleStyle?.lineWidth ?? style.lineWidth) / 2 : 0
      const remaining = length - (rel.points.length > 2 ? Math.min(radius, length / 2, nextLength / 2) : 0)
      return remaining - half >= depth
    }
    if (!blocked(rel.points) && erSimpleRoute(rel.points, work)
      && enoughLead(start, rel.points[1]!, rel.cardinality1)
      && enoughLead(end, rel.points.at(-2)!, rel.cardinality2) && (!caption || caption.admit(index, rel.points))) continue
    // A replacement route does not preserve the producer's reserved segment.
    delete rel.labelPosition
    // Keep actual cardinality-bearing face contacts; shared routing owns only
    // the middle beyond each complete emitted glyph and rounded terminal.
    const next = rel.points.find(point => point.x !== start.x || point.y !== start.y)!, previous = [...rel.points].reverse().find(point => point.x !== end.x || point.y !== end.y)!
    const terminalZones: PositionedNode[] = []
    const middleClearance = 1 // routeClearOfNodes' actual clearance
    const glyphStroke = glyphLineWidth + .25
    const stem = (point: Point, toward: Point, id: string, cardinality: PositionedErRelationship['cardinality1']): PositionedNode => {
      const ray = { x: Math.sign(toward.x - point.x), y: Math.sign(toward.y - point.y) }
      const pieces = erCardinalityInk(point, toward, cardinality, glyphLineWidth)
      charge(2 + (pieces?.length ?? 0))
      if (!pieces?.length) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      const depth = Math.max(0, ...pieces.map(piece => ray.x > 0 ? piece.right - point.x : ray.x < 0 ? point.x - piece.x : ray.y > 0 ? piece.bottom - point.y : point.y - piece.y))
      const protectedLength = depth + (roleStyle?.bendRadius ?? style.edgeBendRadius) + glyphStroke
      // A self-loop's middle lies beside its own card. Its caption must fit
      // there as well as its markers; terminal-only clipping cannot reserve
      // this cross-axis footprint for the generic middle router.
      const block = blocks[index]!, captionHalf = (ray.x ? block.width : block.height) / 2 + 8
      const captionLead = rel.entity1 === rel.entity2 && rel.label ? depth + captionHalf + middleClearance + glyphStroke + style.nodeLineWidth / 2 : 0
      const minimumAnchor = Math.max(protectedLength + middleClearance + glyphStroke, captionLead)
      let length = Math.max(20, minimumAnchor)
      for (const node of physical) {
        charge(1)
        if (!(ray.x ? point.y > node.y && point.y < node.y + node.height : point.x > node.x && point.x < node.x + node.width)) continue
        const gap = ray.x > 0 ? node.x - point.x : ray.x < 0 ? point.x - node.x - node.width : ray.y > 0 ? node.y - point.y : point.y - node.y - node.height
        // Leave the middle router's actual clearance beyond its virtual
        // endpoint. Never consume the real glyph-bearing normal stem.
        if (gap >= 0) length = Math.min(length, gap - middleClearance - glyphStroke)
      }
      if (length < minimumAnchor) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      const cross = Math.max(0, ...pieces.map(piece => ray.x ? Math.max(point.y - piece.y, piece.bottom - point.y) : Math.max(point.x - piece.x, piece.right - point.x)))
      const tip = { x: point.x + ray.x * protectedLength, y: point.y + ray.y * protectedLength }
      charge(pieces.length + 2)
      terminalZones.push({ id: generated(`er-terminal:${index}:${terminalZones.length}`, ['er', 'terminal', index, terminalZones.length]), label: '', shape: 'rectangle',
        x: ray.x ? Math.min(point.x, tip.x) : point.x - cross, y: ray.y ? Math.min(point.y, tip.y) : point.y - cross,
        width: ray.x ? protectedLength : cross * 2, height: ray.y ? protectedLength : cross * 2 })
      return { id, label: '', shape: 'rectangle', x: point.x + ray.x * length, y: point.y + ray.y * length, width: 0, height: 0 }
    }
    const from = stem(start, next, rel.entity1, rel.cardinality1), to = stem(end, previous, rel.entity2, rel.cardinality2)
    const middleBlocked = (points: Point[]) => blocked(points) || points.slice(1).some((point, i) => terminalZones.some(node => { charge(1); return segmentThroughShape(points[i]!, point, node) }))
    const block = blocks[index]!, padX = block.width / 2 + 8, padY = block.height / 2 + 8
    const padded = physical.map(node => ({ ...node, x: node.x - padX, y: node.y - padY, width: node.width + padX * 2, height: node.height + padY * 2 }))
    const middleScopes: PositionedNode[][] = [padded]
    charge(physical.length)
    const edge: PositionedEdge = { source: from.id, target: to.id, style: 'solid', hasArrowStart: false, hasArrowEnd: false, points: [{ x: from.x, y: from.y }, ...rel.points.slice(1, -1), { x: to.x, y: to.y }] }
    const direction = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? end.x >= start.x ? 'LR' : 'RL' : end.y >= start.y ? 'TB' : 'BT'
    rerouteEdgesThroughNodes([...padded, ...terminalZones, from, to], [edge], { direction }, charge)
    if (middleBlocked(edge.points)) {
      // A header approach can fit the actual terminal stem without fitting a
      // label along that stem. Keep measured label width in the long aisle,
      // while allowing the physical approach along the flow axis.
      charge(physical.length)
      const crossPadded = physical.map(node => direction === 'TB' || direction === 'BT'
        ? { ...node, x: node.x - padX, width: node.width + padX * 2 }
        : { ...node, y: node.y - padY, height: node.height + padY * 2 })
      middleScopes.push(crossPadded)
      rerouteEdgesThroughNodes([...crossPadded, ...terminalZones, from, to], [edge], { direction }, charge)
    }
    if (middleBlocked(edge.points)) {
      // A wide header can separate vertically attached ports even when their
      // centers differ more in x. Try the other aisle within the same budget.
      const otherDirection = direction === 'LR' || direction === 'RL' ? end.y >= start.y ? 'TB' : 'BT' : end.x >= start.x ? 'LR' : 'RL'
      charge(physical.length)
      const otherPadded = physical.map(node => otherDirection === 'TB' || otherDirection === 'BT'
        ? { ...node, x: node.x - padX, width: node.width + padX * 2 }
        : { ...node, y: node.y - padY, height: node.height + padY * 2 })
      middleScopes.push(otherPadded)
      rerouteEdgesThroughNodes([...otherPadded, ...terminalZones, from, to], [edge], { direction: otherDirection }, charge)
    }
    const composedClear = (middle: Point[]) => {
      if (middleBlocked(middle)) return false
      const points = simplifyPolyline([start, ...middle, end])
      return erSimpleRoute(points, work) && (!caption || caption.admit(index, points))
    }
    if (!composedClear(edge.points)) {
      // The generic bracket tries a fixed 12px hop and obstacle±10 lanes. A
      // narrow legal channel may instead be exactly on a virtual endpoint's
      // axis. Keep that axis in the finite one/two-bend corner roster.
      let found: Point[] | undefined
      // Last, lanes just outside the relationship's own cards: between two
      // cards with nothing else beside them (parallel relationships whose
      // captions cannot share the corridor) the roster above holds only the
      // corridor. A middle never enters those cards' interiors.
      const ownCards = obstacles.filter(node => { const id = entityIds.get(node.id); return id === rel.entity1 || id === rel.entity2 })
      const outside = ownCards.map(node => ({ ...node, x: node.x - clearance, y: node.y - clearance, width: node.width + 2 * clearance, height: node.height + 2 * clearance }))
      for (const [lanes, scope] of [...middleScopes.map(scope => [scope, scope] as const), [physical, physical] as const, [[...physical, ...outside], physical] as const]) {
        const xs = [from.x, to.x], ys = [from.y, to.y]
        for (const node of [...lanes, ...terminalZones]) {
          charge(4)
          xs.push(node.x - glyphStroke, node.x + node.width + glyphStroke)
          ys.push(node.y - glyphStroke, node.y + node.height + glyphStroke)
        }
        xs.sort((a, b) => { charge(1); return Math.abs(a - (from.x + to.x) / 2) - Math.abs(b - (from.x + to.x) / 2) || a - b })
        ys.sort((a, b) => { charge(1); return Math.abs(a - (from.y + to.y) / 2) - Math.abs(b - (from.y + to.y) / 2) || a - b })
        charge((xs.length + ys.length + 2) * 4)
        const candidates = [
          [from, { x: to.x, y: from.y }, to], [from, { x: from.x, y: to.y }, to],
          ...xs.map(x => [from, { x, y: from.y }, { x, y: to.y }, to]),
          ...ys.map(y => [from, { x: from.x, y }, { x: to.x, y }, to]),
        ]
        for (const candidate of candidates) {
          const middle = simplifyPolyline(candidate)
          const blockedScope = middle.slice(1).some((point, i) => [...scope, ...ownCards].some(node => { charge(1); return segmentThroughShape(middle[i]!, point, node) }))
          if (!blockedScope && composedClear(middle)) { found = middle; break }
        }
        if (found) break
      }
      if (!found) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      edge.points = found
    }
    rel.points = simplifyPolyline([start, ...edge.points, end])
    if (blocked(rel.points)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
  }
}

/** Space between an attribute's name and its comment. */
export const ER_COMMENT_GAP = 12

/** Width of an entity's comment column (0 when no attribute has a comment):
 * Mermaid draws each attribute's comment in a column after its name. */
export function erCommentColumnWidth(table: MeasuredTextTable, attributes: readonly ErAttribute[]): number {
  const widths = attributes.map(attr => attr.comment ? erCommentBlock(table, attr).width : 0)
  const widest = Math.max(0, ...widths)
  return widest > 0 ? widest + ER_COMMENT_GAP : 0
}

interface ErPlacement {
  width?: number
  height?: number
  entities: { id: string; x?: number; y?: number; width?: number; height?: number }[]
  routes: Map<number, Point[]>
  labelPositions?: Map<number, Point>
  /** Producer-owned selection metadata, independent of requested backend or surviving anchors. */
  labelPlacement?: 'shaft-aware'
  /** Scoped placement repairs must leave cardinalities outside their cards. */
  preserveTerminalNormals?: true
}

function measureErEntities(diagram: ErDiagram, style: ResolvedRenderStyle, text: MeasuredTextTable): EntitySizeMap {
  const entitySizes: EntitySizeMap = new Map()

  for (const entity of diagram.entities) {
    const labelBlock = erHeaderBlock(text, resolveLabelContent(entity.label, entity.labelContent), style)
    const headerTextW = labelBlock.width
    let maxAttrW = entity.attributes.length === 0 ? erEmptyAttributeBlock(text).width : 0
    const commentColumn = erCommentColumnWidth(text, entity.attributes)
    for (const attr of entity.attributes) {
      const blocks = erAttributeBlocks(text, attr)
      const keySlot = attr.keys.length ? blocks.keys.width + 14 : 0
      const w = blocks.type.width + blocks.name.width + keySlot + ER_COMMENT_GAP + commentColumn
      if (w > maxAttrW) maxAttrW = w
    }
    const width = Math.max(ER.minWidth, headerTextW + style.nodePaddingX * 2, maxAttrW + Math.max(8, style.nodePaddingX) * 2)
    const headerHeight = Math.max(ER.headerHeight, labelBlock.height + style.nodePaddingY * 2)
    const height = headerHeight + Math.max(entity.attributes.length, 1) * ER.rowHeight
    entitySizes.set(entity.id, { width, height, headerHeight })
  }

  return entitySizes
}

/** Construct ELK input only when that backend is selected. */
function buildErElkGraph(
  diagram: ErDiagram,
  options: RenderOptions,
  entitySizes: EntitySizeMap,
  text: MeasuredTextTable,
  styleFace?: Readonly<InternalStyleFace>,
  work: ErGeometryWork = { operations: 0 },
): { elkGraph: ElkNode; entitySizes: EntitySizeMap } {
  const style = resolveRenderStyle(options, ER_STYLE_DEFAULTS, styleFace)
  // ER cardinalities are real endpoint ink, unlike ELK's zero-sized ports.
  // Reserve their normal reach before ELK chooses nearby return channels.
  // Reserve conservative per-card incidence capacity: ELK may
  // place every incidence on one face, including both ends of a self-loop.
  let markerClearance = 0
  const spans = new Map<string, number>()
  for (const rel of diagram.relationships) {
    const role = erRelationshipStyle(rel, styleFace)
    for (const [id, cardinality] of [[rel.entity1, rel.cardinality1], [rel.entity2, rel.cardinality2]] as const) {
      // Canonical cardinalities contain at most four shape bounds; debit
      // their construction, union and this retained capacity record together.
      erCharge(work, 12)
      const bound = erCardinalityEnvelope(cardinality, style.lineWidth)
      if (!bound) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      markerClearance = Math.max(markerClearance, bound.right + (role?.bendRadius ?? style.edgeBendRadius) + (role?.lineWidth ?? style.lineWidth) / 2)
      if (entitySizes.has(id)) spans.set(id, (spans.get(id) ?? 0) + bound.bottom - bound.y + style.lineWidth + .25)
    }
  }

  const elkGraph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      // direction statement (upstream v11.4+) via the shared flowchart
      // mapping; the fork default stays LR (upstream defaults TB).
      'elk.direction': directionToElk(diagram.direction ?? 'LR'),
      'elk.spacing.nodeNode': String(options.nodeSpacing ?? ER.nodeSpacing),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(options.layerSpacing ?? ER.layerSpacing),
      'elk.padding': `[top=${ER.padding},left=${ER.padding},bottom=${ER.padding},right=${ER.padding}]`,
      'elk.edgeRouting': 'ORTHOGONAL',
      // Locked ELK's default is 10px. Preserve it when it already contains
      // all cardinality ink plus the actual carrier half-width/bend margin.
      ...(markerClearance > 10 ? { 'elk.layered.spacing.edgeNodeBetweenLayers': String(markerClearance) } : {}),
      'elk.edgeLabels.placement': 'CENTER',
    },
    children: [],
    edges: [],
  }

  for (const entity of diagram.entities) {
    const size = entitySizes.get(entity.id)!, span = (spans.get(entity.id) ?? 0) + 2 * Math.max(8, style.cornerRadius ?? 0)
    erCharge(work)
    elkGraph.children!.push({ id: entity.id, width: Math.max(size.width, span), height: Math.max(size.height, span) })
  }

  const entityIds = new Set(diagram.entities.map(entity => entity.id))
  for (let i = 0; i < diagram.relationships.length; i++) {
    const rel = diagram.relationships[i]!
    if (!entityIds.has(rel.entity1) || !entityIds.has(rel.entity2)) continue
    const edge: ElkExtendedEdge = { id: `e${i}`, sources: [rel.entity1], targets: [rel.entity2] }
    if (rel.label) {
      const metrics = erRelationshipBlock(text, rel, style, styleFace)
      const label = metrics.text
      edge.labels = [{ text: label, width: metrics.width + 8, height: metrics.height + 6 }]
    }
    elkGraph.edges!.push(edge)
  }

  return { elkGraph, entitySizes }
}

/** Project either measured placement through the ER-owned geometry rules. */
function extractErLayout(
  result: ErPlacement,
  diagram: ErDiagram,
  entitySizes: EntitySizeMap,
  style: ResolvedRenderStyle,
  text: MeasuredTextTable,
  styleFace?: Readonly<InternalStyleFace>,
  work: ErGeometryWork = { operations: 0 },
): PositionedErDiagram {
  const entityLookup = new Map<string, ErEntity>()
  for (const entity of diagram.entities) entityLookup.set(entity.id, entity)

  const positionedEntities: PositionedErEntity[] = []
  const defaultStyle = checkedAuthoredStyle(diagram.classDefs.get('default'), 'classDef default')
  for (const child of result.entities) {
    const entity = entityLookup.get(child.id)
    if (entity) {
      const classStyle: Record<string, string> = { ...defaultStyle }
      for (const name of entity.className?.split(/[ \t]+/) ?? []) Object.assign(classStyle, checkedAuthoredStyle(diagram.classDefs.get(name), `classDef ${name}`))
      positionedEntities.push({
        id: entity.id,
        label: entity.label,
        ...(entity.labelContent ? { labelContent: entity.labelContent } : {}),
        attributes: entity.attributes,
        x: child.x ?? 0,
        y: child.y ?? 0,
        width: child.width ?? entitySizes.get(entity.id)!.width,
        height: child.height ?? entitySizes.get(entity.id)!.height,
        headerHeight: entitySizes.get(entity.id)!.headerHeight,
        rowHeight: ER.rowHeight,
        ...(entity.className ? { className: entity.className } : {}),
        ...(Object.keys(classStyle).length > 0 || entity.inlineStyle ? {
          inlineStyle: { ...classStyle, ...checkedAuthoredStyle(entity.inlineStyle, `style ${entity.id}`) },
        } : {}),
        ...(entity.groupId ? { groupId: entity.groupId } : {}),
      })
    }
  }

  const originalPositions = new Map(positionedEntities.map(entity => [entity.id, { x: entity.x, y: entity.y, width: entity.width, height: entity.height }]))
  const relationshipBlocks = diagram.relationships.map(rel => erRelationshipBlock(text, rel, style, styleFace))
  const interior = erInteriorCorridors(diagram, relationshipBlocks)
  const framePadding = erFrameInkPadding(diagram, relationshipBlocks, style, styleFace, work)
  // Frames and sibling packing hold each card's self-relationship arches.
  applyErGroupDirections(diagram, positionedEntities, relationshipBlocks, style, styleFace, work)
  const loopReach = diagram.groups.length ? erSelfLoopReach(positionedEntities, diagram, result.routes, originalPositions, relationshipBlocks, style, styleFace, work) : new Map<string, ErReach>()
  const positionedGroups = deriveErGroups(diagram, positionedEntities, style, text, interior.padding, framePadding, loopReach)
  // Reserve a full terminal zone plus the rounded envelopes of both peers.
  // Otherwise an unrelated card can leave no legal cardinality-bearing stem.
  const siblingGap = result.preserveTerminalNormals ? 20 + 2 * Math.max(style.edgeBendRadius, ...diagram.relationships.map(rel => erRelationshipStyle(rel, styleFace)?.bendRadius ?? style.edgeBendRadius)) : 20
  const packed = separateErCompounds(diagram, positionedEntities, positionedGroups, style, text, relationshipBlocks, interior.padding, interior.exits, siblingGap, styleFace, work, framePadding, loopReach)
  const boxes = new Map<string, { x: number; y: number; width: number; height: number }>()
  positionedEntities.forEach(entity => boxes.set(entity.id, entity))
  positionedGroups.forEach(group => boxes.set(group.id, group))
  const edgeById = result.routes
  const relationships: PositionedErRelationship[] = []
  for (let i = 0; i < diagram.relationships.length; i++) {
    const rel = diagram.relationships[i]!
    const from = boxes.get(rel.entity1), to = boxes.get(rel.entity2)
    const originalFrom = originalPositions.get(rel.entity1), originalTo = originalPositions.get(rel.entity2)
    const dx = from && originalFrom ? from.x - originalFrom.x : undefined
    const dy = from && originalFrom ? from.y - originalFrom.y : undefined
    // A local direction or compound repair must not replace an unrelated
    // producer route. Whole-component translations preserve its complete shape.
    const placementRoute = dx !== undefined && dy !== undefined && to && originalTo &&
      Math.abs(to.x - originalTo.x - dx) < 0.001 && Math.abs(to.y - originalTo.y - dy) < 0.001
      && from!.width === originalFrom!.width && from!.height === originalFrom!.height && to.width === originalTo.width && to.height === originalTo.height
      ? edgeById.get(i) : undefined
    const points: Point[] = []
    let labelPosition: Point | undefined
    if (from && to && interior.lanes.has(i)) {
      points.push(...erInteriorRoute(from, to, interior.lanes.get(i)!))
    } else if (placementRoute?.length) {
      points.push(...placementRoute.map(point => ({ x: point.x + dx!, y: point.y + dy! })))
      const reserved = result.labelPositions?.get(i)
      if (reserved) labelPosition = { x: reserved.x + dx!, y: reserved.y + dy! }
    } else {
      if (from && to) {
        points.push(...(erMemberEntryRoute(diagram, positionedEntities, positionedGroups, rel.entity1, rel.entity2) ?? erExteriorRoute(from, to)))
      }
    }
    relationships.push({
      entity1: rel.entity1, entity2: rel.entity2,
      cardinality1: rel.cardinality1, cardinality2: rel.cardinality2,
      label: rel.label, ...(rel.labelContent ? { labelContent: rel.labelContent } : {}), labelBlock: relationshipBlocks[i], identifying: rel.identifying, points,
      ...(labelPosition ? { labelPosition } : {}),
    })
  }

  // Other routes settle first so arches keep clear of their final ink; only
  // loops left on producer routes then take the generic repair.
  const loopIds = new Set(positionedEntities.map(entity => entity.id))
  const loop = (index: number) => relationships[index]!.entity1 === relationships[index]!.entity2 && loopIds.has(relationships[index]!.entity1)
  repairErFrameRoutes(positionedEntities, positionedGroups, relationships, relationshipBlocks, style, styleFace, work, undefined, index => !loop(index))
  const arched = erSelfLoopArches(positionedEntities, positionedGroups, relationships, relationshipBlocks, style, styleFace, work, framePadding, interior.padding)
  repairErFrameRoutes(positionedEntities, positionedGroups, relationships, relationshipBlocks, style, styleFace, work, undefined, index => loop(index) && !arched.has(index))

  // Nested group padding can extend left/top of ELK's entity-only canvas, and
  // group endpoints are routed after ELK. Translate the complete geometry as
  // one unit so group frames, endpoint routes, and their labels retain a real
  // canvas margin instead of being clipped at x/y=0.
  const xs = [
    ...positionedEntities.flatMap(entity => [entity.x, entity.x + entity.width]),
    ...positionedGroups.flatMap(group => [group.x, group.x + group.width]),
    ...relationships.flatMap(relationship => relationship.points.map(point => point.x)),
  ]
  const ys = [
    ...positionedEntities.flatMap(entity => [entity.y, entity.y + entity.height]),
    ...positionedGroups.flatMap(group => [group.y, group.y + group.height]),
    ...relationships.flatMap(relationship => relationship.points.map(point => point.y)),
  ]
  const labelBounds = erPreferredLabelBounds(relationships, relationshipBlocks)
  // Once compound packing has moved groups, ELK's entity-only canvas no
  // longer describes the drawing: a group lined up with the one it follows
  // can leave the band ELK stacked it in empty (official ER #18). The
  // drawing's own bounds set the canvas then, on every side.
  const floor = packed ? -Infinity : 0
  const dx = Math.max(floor, xs.length ? ER.padding - Math.min(...xs) : 0, ...labelBounds.map(box => -box.x0))
  const dy = Math.max(floor, ys.length ? ER.padding - Math.min(...ys) : 0, ...labelBounds.map(box => -box.y0))
  if (dx !== 0 || dy !== 0) {
    for (const entity of positionedEntities) { entity.x += dx; entity.y += dy }
    for (const group of positionedGroups) { group.x += dx; group.y += dy }
    for (const relationship of relationships) {
      for (const point of relationship.points) { point.x += dx; point.y += dy }
      if (relationship.labelPosition) { relationship.labelPosition.x += dx; relationship.labelPosition.y += dy }
    }
  }
  const width = Math.max(
    packed ? 0 : (result.width ?? 600) + dx,
    ...positionedEntities.map(entity => entity.x + entity.width + ER.padding),
    ...positionedGroups.map(group => group.x + group.width + ER.padding),
    ...relationships.flatMap(relationship => relationship.points.map(point => point.x + ER.padding)),
    ...labelBounds.map(box => box.x1 + dx),
  )
  const height = Math.max(
    packed ? 0 : (result.height ?? 400) + dy,
    ...positionedEntities.map(entity => entity.y + entity.height + ER.padding),
    ...positionedGroups.map(group => group.y + group.height + ER.padding),
    ...relationships.flatMap(relationship => relationship.points.map(point => point.y + ER.padding)),
    ...labelBounds.map(box => box.y1 + dy),
  )
  return {
    width, height,
    accessibilityTitle: diagram.accessibilityTitle,
    accessibilityDescription: diagram.accessibilityDescription,
    entities: positionedEntities,
    relationships,
    groups: positionedGroups,
    ...(result.labelPlacement ? { labelPlacement: result.labelPlacement } : {}),
  }
}

function rectBoundaryToward(box: { x: number; y: number; width: number; height: number }, target: Point): { point: Point; horizontal: boolean } {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const dx = target.x - center.x, dy = target.y - center.y
  if (Math.abs(dx) * box.height >= Math.abs(dy) * box.width) {
    return { point: { x: dx >= 0 ? box.x + box.width : box.x, y: center.y + (dy / (Math.abs(dx) || 1)) * box.width / 2 }, horizontal: true }
  }
  return { point: { x: center.x + (dx / (Math.abs(dy) || 1)) * box.height / 2, y: dy >= 0 ? box.y + box.height : box.y }, horizontal: false }
}

/** Rebuilt frame routes leave and enter on the normals of the faces actually
 * selected by clipping. The center-to-center dominant axis does not determine
 * those faces for differently sized frames. Existing obstacle repair owns any
 * blocked middle; retained producer routes and ancestor corridors bypass this. */
function erExteriorRoute(from: { x: number; y: number; width: number; height: number }, to: { x: number; y: number; width: number; height: number }): Point[] {
  const direct = erDirectRoute(from, to)
  if (direct) return direct
  const start = rectBoundaryToward(from, { x: to.x + to.width / 2, y: to.y + to.height / 2 })
  const end = rectBoundaryToward(to, { x: from.x + from.width / 2, y: from.y + from.height / 2 })
  return erRouteBetweenContacts(start.point, end.point, start.horizontal, end.horizontal)
}

/** A frame's relationship to a card inside another group meets the card on
 * a face whose way out to its group's wall passes no sibling card, child
 * frame or header: the nearest such face to the frame, or the clipped face
 * when none is open. The obstacle repair then routes the middle. */
function erMemberEntryRoute(diagram: ErDiagram, entities: readonly PositionedErEntity[], groups: PositionedErDiagram['groups'], entity1: string, entity2: string): Point[] | undefined {
  const groupById = new Map(groups.map(group => [group.id, group]))
  const frameId = groupById.has(entity1) ? entity1 : groupById.has(entity2) ? entity2 : undefined
  const memberId = frameId === entity1 ? entity2 : entity1
  const card = entities.find(entity => entity.id === memberId)
  if (!frameId || !card || groupById.has(memberId)) return undefined
  const home = card.groupId === undefined ? undefined : groupById.get(card.groupId)
  if (!home || home.id === frameId) return undefined
  const ancestors = new Set<string>()
  for (let at: string | undefined = home.parentId, depth = 0; at !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; at = groupById.get(at)?.parentId, depth++) ancestors.add(at)
  if (ancestors.has(frameId)) return undefined
  if (!diagram.groups.some(group => group.id === home.id)) return undefined
  const frame = groupById.get(frameId)!
  const siblings = [
    ...entities.filter(entity => entity.id !== card.id && entity.groupId === home.id),
    ...groups.filter(group => group.parentId === home.id),
    { x: home.x, y: home.y, width: home.width, height: home.headerHeight },
  ]
  const cx = card.x + card.width / 2, cy = card.y + card.height / 2
  const faces = [
    { at: { x: card.x, y: cy }, horizontal: true, lane: { x: home.x, y: card.y, width: card.x - home.x, height: card.height } },
    { at: { x: card.x + card.width, y: cy }, horizontal: true, lane: { x: card.x + card.width, y: card.y, width: home.x + home.width - card.x - card.width, height: card.height } },
    { at: { x: cx, y: card.y }, horizontal: false, lane: { x: card.x, y: home.y, width: card.width, height: card.y - home.y } },
    { at: { x: cx, y: card.y + card.height }, horizontal: false, lane: { x: card.x, y: card.y + card.height, width: card.width, height: home.y + home.height - card.y - card.height } },
  ]
  const open = faces.filter(face => !siblings.some(box => box.x < face.lane.x + face.lane.width && box.x + box.width > face.lane.x && box.y < face.lane.y + face.lane.height && box.y + box.height > face.lane.y))
  const clipped = rectBoundaryToward(card, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 })
  if (!open.length || open.some(face => face.at.x === clipped.point.x || face.at.y === clipped.point.y && face.horizontal === clipped.horizontal)) return undefined
  const target = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
  const face = open.reduce((best, next) => Math.abs(next.at.x - target.x) + Math.abs(next.at.y - target.y) < Math.abs(best.at.x - target.x) + Math.abs(best.at.y - target.y) ? next : best)
  const lane = { x: face.at.x + Math.sign(face.at.x - cx) * 20, y: face.at.y + Math.sign(face.at.y - cy) * 20 }
  // Leave the frame toward the lane when the lane lies beyond one of its
  // faces, so the route does not double back past the frame's other ports.
  const margin = 2 * ER_DIRECT_SPAN
  const start = lane.y >= frame.y + frame.height && frame.width > 2 * margin ? { x: Math.max(frame.x + margin, Math.min(frame.x + frame.width - margin, lane.x)), y: frame.y + frame.height }
    : lane.y <= frame.y && frame.width > 2 * margin ? { x: Math.max(frame.x + margin, Math.min(frame.x + frame.width - margin, lane.x)), y: frame.y }
      : rectBoundaryToward(frame, face.at).point
  // Each end leaves along its face normal; the repair owns the middle.
  const normal = (point: Point, box: { x: number; y: number; width: number; height: number }) => ({
    x: point.x === box.x ? -20 : point.x === box.x + box.width ? 20 : 0,
    y: point.x === box.x || point.x === box.x + box.width ? 0 : point.y === box.y ? -20 : 20,
  })
  const a = normal(start, frame), b = normal(face.at, card)
  const startStem = { x: start.x + a.x, y: start.y + a.y }, endStem = { x: face.at.x + b.x, y: face.at.y + b.y }
  const corner = b.x ? { x: endStem.x, y: startStem.y } : { x: startStem.x, y: endStem.y }
  const points = simplifyPolyline([start, startStem, corner, endStem, { ...face.at }])
  return frameId === entity1 ? points : points.reverse()
}

/** Room a facing pair needs on the shared span for a straight relationship:
 * both cardinality glyphs' cross reach and a stroke on either side. */
const ER_DIRECT_SPAN = 24

/** Two boxes whose facing sides share enough span meet with one straight
 * segment at the middle of that span, rather than two clipped center rays
 * joined by a jog. A group frame's span starts below its header strip when
 * the rest still has room, so the line meets the frame's body. */
function erDirectRoute(from: { x: number; y: number; width: number; height: number }, to: { x: number; y: number; width: number; height: number }): Point[] | undefined {
  const headerOf = (box: object) => 'headerHeight' in box && !('attributes' in box) && typeof box.headerHeight === 'number' ? box.headerHeight : 0
  const span = (a0: number, a1: number, b0: number, b1: number, aHead: number, bHead: number) => {
    const body = [Math.max(a0 + aHead, b0 + bHead), Math.min(a1, b1)] as const
    if (body[1] - body[0] >= ER_DIRECT_SPAN) return (body[0] + body[1]) / 2
    const lo = Math.max(a0, b0), hi = Math.min(a1, b1)
    return hi - lo >= ER_DIRECT_SPAN ? (lo + hi) / 2 : undefined
  }
  if (from.x + from.width <= to.x || to.x + to.width <= from.x) {
    const y = span(from.y, from.y + from.height, to.y, to.y + to.height, headerOf(from), headerOf(to))
    if (y === undefined) return undefined
    const forward = from.x + from.width <= to.x
    return [{ x: forward ? from.x + from.width : from.x, y }, { x: forward ? to.x : to.x + to.width, y }]
  }
  if (from.y + from.height <= to.y || to.y + to.height <= from.y) {
    const x = span(from.x, from.x + from.width, to.x, to.x + to.width, 0, 0)
    if (x === undefined) return undefined
    const forward = from.y + from.height <= to.y
    return [{ x, y: forward ? from.y + from.height : from.y }, { x, y: forward ? to.y : to.y + to.height }]
  }
  return undefined
}

function erRouteBetweenContacts(start: Point, end: Point, startHorizontal: boolean, endHorizontal: boolean): Point[] {
  const points = [start]
  if (start.x !== end.x && start.y !== end.y) {
    if (startHorizontal !== endHorizontal) points.push(startHorizontal ? { x: end.x, y: start.y } : { x: start.x, y: end.y })
    else if (startHorizontal) {
      const x = (start.x + end.x) / 2
      points.push({ x, y: start.y }, { x, y: end.y })
    } else {
      const y = (start.y + end.y) / 2
      points.push({ x: start.x, y }, { x: end.x, y })
    }
  }
  points.push(end)
  return points
}

function applyErGroupDirections(diagram: ErDiagram, entities: PositionedErEntity[], relationshipBlocks: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): Set<string> {
  const moved = new Set<string>()
  for (const group of diagram.groups) {
    if (!group.direction) continue
    const members = group.entityIds.map(id => entities.find(entity => entity.id === id)).filter((entity): entity is PositionedErEntity => Boolean(entity))
    if (members.length < 2) continue
    for (const member of members) moved.add(member.id)
    const horizontal = group.direction === 'LR' || group.direction === 'RL'
    const ordered = group.direction === 'RL' || group.direction === 'BT' ? [...members].reverse() : members
    const ids = new Set(members.map(member => member.id))
    // The scoped adapter replaces producer routes. Retain enough straight corridor
    // for the actual label plus both cardinality glyphs before rerouting.
    const gap = Math.max(48, ...diagram.relationships.flatMap((rel, i) => {
      erCharge(work)
      if (!ids.has(rel.entity1) || !ids.has(rel.entity2)) return []
      const source = erCardinalityEnvelope(rel.cardinality1, style.lineWidth), target = erCardinalityEnvelope(rel.cardinality2, style.lineWidth)
      erCharge(work, 2)
      if (!source || !target) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      const radius = erRelationshipStyle(rel, styleFace)?.bendRadius ?? style.edgeBendRadius
      const terminal = Math.max(18, source.right) + Math.max(18, target.right) + 2 * radius + 2 * (style.lineWidth + .25)
      return [Math.max(rel.label ? relationshipBlocks[i]![horizontal ? 'width' : 'height'] + 56 : 0,
        terminal + (rel.label ? relationshipBlocks[i]![horizontal ? 'width' : 'height'] + 20 : 0))]
    }))
    const originX = Math.min(...members.map(member => member.x))
    const originY = Math.min(...members.map(member => member.y))
    let cursor = horizontal ? originX : originY
    for (const member of ordered) {
      if (horizontal) { member.x = cursor; member.y = originY; cursor += member.width + gap }
      else { member.x = originX; member.y = cursor; cursor += member.height + gap }
    }
  }
  return moved
}

/** A child glyph can face any side selected by the producer. Reserve its
 * actual maximum reach plus the enclosing frame stroke, with the old 20px
 * padding as a floor. Group ownership never exempts that foreign frame ink. */
function erFrameInkPadding(diagram: ErDiagram, relationshipBlocks: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): Map<string, number> {
  const parents = new Map([...diagram.entities.map(entity => [entity.id, entity.groupId] as const), ...diagram.groups.map(group => [group.id, group.parentId] as const)])
  const padding = new Map<string, number>()
  erCharge(work, parents.size)
  for (const [index, rel] of diagram.relationships.entries()) {
    erCharge(work)
    if (rel.label) {
      const block = relationshipBlocks[index]!
      const corridor = block.width + 16 + style.nodeLineWidth + 1.5 + 2 * (style.lineWidth + .25)
      for (const [ancestor, child] of [[rel.entity1, rel.entity2], [rel.entity2, rel.entity1]]) {
        for (let parent = parents.get(child!), depth = 0; parent !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; parent = parents.get(parent), depth++) {
          erCharge(work)
          if (parent === ancestor) { padding.set(parent, Math.max(padding.get(parent) ?? 20, corridor)); break }
        }
      }
    }
    const radius = erRelationshipStyle(rel, styleFace)?.bendRadius ?? style.edgeBendRadius
    for (const [id, kind] of [[rel.entity1, rel.cardinality1], [rel.entity2, rel.cardinality2]] as const) {
      const parent = parents.get(id)
      if (!parent) continue
      const bound = erCardinalityEnvelope(kind, style.lineWidth)
      erCharge(work)
      if (!bound) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      // The parent owns the real glyph-bearing stem and the existing
      // router's virtual endpoint, inflated obstacle, and one-pixel middle
      // clearance. Reserve those exact authorities before deriving the frame.
      const roleWidth = erRelationshipStyle(rel, styleFace)?.lineWidth ?? style.lineWidth
      const guide = bound.right + 2 * radius + 2 * roleWidth + 3 * (style.lineWidth + .25) + 2 + .75
      padding.set(parent, Math.max(padding.get(parent) ?? 20, guide))
    }
  }
  return padding
}

function deriveErGroups(diagram: ErDiagram, entities: PositionedErEntity[], style: ResolvedRenderStyle, text: MeasuredTextTable, bottomPadding: ReadonlyMap<string, number>, framePadding: ReadonlyMap<string, number>, loopReach: ReadonlyMap<string, ErReach> = new Map()): PositionedErDiagram['groups'] {
  const positioned: PositionedErDiagram['groups'] = []
  for (const group of [...diagram.groups].reverse()) {
    const members = [
      ...entities.filter(entity => entity.groupId === group.id).map(entity => erOccupied(entity, loopReach)),
      ...positioned.filter(child => child.parentId === group.id),
    ]
    const pad = framePadding.get(group.id) ?? 20
    const labelBlock = erGroupBlock(text, resolveLabelContent(group.label, group.labelContent), style)
    const headerHeight = style.groupHeaderFontSize + 16 + labelBlock.height - labelBlock.lineHeight
    const minX = members.length ? Math.min(...members.map(member => member.x)) - pad : ER.padding
    const minY = members.length ? Math.min(...members.map(member => member.y)) - pad - headerHeight : ER.padding
    const maxX = Math.max(minX + labelBlock.width + 20, members.length ? Math.max(...members.map(member => member.x + member.width)) + pad : minX + 140)
    const maxY = members.length ? Math.max(...members.map(member => member.y + member.height)) + Math.max(pad, bottomPadding.get(group.id) ?? 0) : minY + 90
    positioned.unshift({
      id: group.id, label: group.label, ...(group.labelContent ? { labelContent: group.labelContent } : {}), labelBlock, ...(group.parentId ? { parentId: group.parentId } : {}),
      x: minX, y: minY, width: maxX - minX, height: maxY - minY, headerHeight,
    })
  }
  return positioned
}

/** Measured placement reserves entity boxes, not their surrounding frames.
 * Pack only colliding sibling compounds/direct entities, bottom-up, moving
 * each compound as one unit so scoped directions and ownership survive.
 * Each collision advances beyond a previously placed item, bounding a local
 * repair by the number of siblings; no convergence/retry loop is needed. */
function separateErCompounds(diagram: ErDiagram, entities: PositionedErEntity[], groups: PositionedErDiagram['groups'], style: ResolvedRenderStyle, text: MeasuredTextTable, relationshipBlocks: readonly PixelTextBlock[], bottomPadding: ReadonlyMap<string, number>, exitPadding: ReadonlyMap<string, number>, siblingGap = 20, styleFace?: Readonly<InternalStyleFace>, work: ErGeometryWork = { operations: 0 }, framePadding: ReadonlyMap<string, number> = new Map(), loopReach: ReadonlyMap<string, ErReach> = new Map()): boolean {
  if (groups.length === 0) return false
  // A group item's box is its drawn frame, which ELK never saw: it keeps
  // every non-member at least the sibling gap away, like a card does.
  // `move` translates the item's members and replaces its box.
  type Item = { box: Rectangle; ids: Set<string>; move: (dx: number, dy: number) => void; frame?: true }
  const byId = new Map(groups.map(group => [group.id, group]))
  const modelById = new Map(diagram.groups.map(group => [group.id, group]))
  const children = new Map<string | undefined, typeof groups>()
  const directEntities = new Map<string | undefined, PositionedErEntity[]>()
  for (const group of groups) {
    const parent = group.parentId && byId.has(group.parentId) ? group.parentId : undefined
    const siblings = children.get(parent) ?? []
    siblings.push(group)
    children.set(parent, siblings)
  }
  for (const entity of entities) {
    const parent = entity.groupId && byId.has(entity.groupId) ? entity.groupId : undefined
    const siblings = directEntities.get(parent) ?? []
    siblings.push(entity)
    directEntities.set(parent, siblings)
  }
  const subjects = new Map([...entities, ...groups].map(box => [box.id, box]))
  const needsSpace = (index: number): boolean => {
    erCharge(work)
    const rel = diagram.relationships[index]!, from = subjects.get(rel.entity1)!, to = subjects.get(rel.entity2)!
    const points = erExteriorRoute(from, to)
    const source = erCardinalityInk(points[0]!, points[1]!, rel.cardinality1, style.lineWidth)
    const target = erCardinalityInk(points.at(-1)!, points.at(-2)!, rel.cardinality2, style.lineWidth)
    if (!source?.length || !target?.length) return true
    const overlaps = (a: Rectangle, b: Rectangle) => { erCharge(work); return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y }
    if (source.some(a => target.some(b => overlaps(a, b)))) return true
    const occupied = (id: string, box: typeof from) => rectangleFromEdges(box.x, box.y, box.x + box.width, box.y + (byId.has(id) ? box.headerHeight : box.height))
    if (source.some(piece => overlaps(piece, occupied(rel.entity2, to))) || target.some(piece => overlaps(piece, occupied(rel.entity1, from)))) return true
    if (rel.label) {
      const pill = erLabelPillInk(relationshipBlocks[index]!, calculatePathMidpoint(points))
      if (!pill || overlaps(pill, occupied(rel.entity1, from)) || overlaps(pill, occupied(rel.entity2, to))) return true
    }
    return false
  }
  let changed = false
  const moveGroup = (group: typeof groups[number], dx: number, dy: number): void => {
    group.x += dx; group.y += dy
    for (const entity of directEntities.get(group.id) ?? []) { entity.x += dx; entity.y += dy }
    for (const child of children.get(group.id) ?? []) moveGroup(child, dx, dy)
  }
  const idsWithin = (group: typeof groups[number]): Set<string> => new Set([
    group.id, ...(directEntities.get(group.id) ?? []).map(entity => entity.id),
    ...(children.get(group.id) ?? []).flatMap(child => [...idsWithin(child)]),
  ])
  const pack = (items: Item[], direction: Direction): void => {
    const horizontal = direction === 'LR' || direction === 'RL'
    const cross = horizontal ? 'y' : 'x'
    const span = horizontal ? 'height' : 'width'
    const main = horizontal ? 'x' : 'y'
    const terminalInk = (item: Item) => {
      const pieces: Array<Rectangle & { overhead: number }> = []
      for (const rel of diagram.relationships) {
        erCharge(work)
        if (!item.ids.has(rel.entity1) && !item.ids.has(rel.entity2)) continue
        const from = subjects.get(rel.entity1), to = subjects.get(rel.entity2)
        if (!from || !to) continue
        const points = erExteriorRoute(from, to)
        const radius = erRelationshipStyle(rel, styleFace)?.bendRadius ?? style.edgeBendRadius
        // Actual glyph + rounded lead, the middle router's 1px clearance on
        // either side, and actual stroke gaps. This is used only after a live
        // glyph/body conflict, never as a global spacing increase.
        const overhead = 2 * radius + 2 * style.lineWidth + 4 * (style.lineWidth + .25) + 2
        for (const [id, at, toward, kind] of [[rel.entity1, points[0]!, points[1]!, rel.cardinality1], [rel.entity2, points.at(-1)!, points.at(-2)!, rel.cardinality2]] as const) {
          if (!item.ids.has(id)) continue
          const ink = erCardinalityInk(at, toward, kind, style.lineWidth)
          erCharge(work, 2 + (ink?.length ?? 0))
          if (!ink) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
          pieces.push(...ink.map(box => ({ ...box, overhead })))
        }
      }
      return pieces
    }
    const itemBorder = (item: Item) => Math.max(0, ...[...item.ids].map(id => {
      erCharge(work)
      if (byId.has(id)) return .75
      const entity = subjects.get(id) as PositionedErEntity | undefined
      const authored = Number.parseFloat(entity?.inlineStyle?.['stroke-width'] ?? '')
      return (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2
    }))
    const owner = new Map<string, Item>()
    const exits = new Map(items.map(item => [item, Math.max(0, ...[...item.ids].map(id => exitPadding.get(id) ?? 0))]))
    const clearances = new Map<Item, Map<Item, { cross: number; main: number; indices: number[] }>>()
    for (const item of items) for (const id of item.ids) owner.set(id, item)
    for (const [i, rel] of diagram.relationships.entries()) {
      erCharge(work)
      const from = owner.get(rel.entity1), to = owner.get(rel.entity2)
      if (!from || !to || from === to) continue
      const source = erCardinalityEnvelope(rel.cardinality1, style.lineWidth), target = erCardinalityEnvelope(rel.cardinality2, style.lineWidth)
      if (!source || !target) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      const radius = erRelationshipStyle(rel, styleFace)?.bendRadius ?? style.edgeBendRadius
      const occupied = (bounds: typeof source) => Math.max(0, bounds.right, -bounds.x, bounds.bottom, -bounds.y) + radius
      const terminals = occupied(source) + occupied(target) + 2 * (style.lineWidth + .25)
      // Retain the established labelled cross-clearance floor; actual glyph
      // ink also constrains the main gap and unlabelled relationships.
      const cross = rel.label ? Math.max(relationshipBlocks[i]![horizontal ? 'height' : 'width'] + 56,
        relationshipBlocks[i]![horizontal ? 'height' : 'width'] + 20 + terminals) : terminals
      // No producer route spans a frame gap: the rebuilt straight route there
      // carries its caption clear of the label audit's 18px endpoint zones.
      const main = terminals + (rel.label ? relationshipBlocks[i]![horizontal ? 'width' : 'height'] + 20 + (from.frame || to.frame ? 2 * 18 : 0) : 0)
      for (const [a, b] of [[from, to], [to, from]] as const) {
        const row = clearances.get(a) ?? new Map<Item, { cross: number; main: number; indices: number[] }>(), previous = row.get(b)
        row.set(b, { cross: Math.max(previous?.cross ?? 0, cross), main: Math.max(previous?.main ?? 0, main), indices: [...(previous?.indices ?? []), i] })
        clearances.set(a, row)
      }
    }
    const next = new Map(items.map(item => [item, new Set<Item>()]))
    for (const rel of diagram.relationships) {
      erCharge(work)
      const from = owner.get(rel.entity1), to = owner.get(rel.entity2)
      if (from && to && from !== to) next.get(from)!.add(to)
    }
    const reaches = (from: Item, goal: Item): boolean => {
      const pending = [from], seen = new Set<Item>()
      while (pending.length) {
        erCharge(work)
        const item = pending.pop()!
        if (item === goal) return true
        if (seen.has(item)) continue
        seen.add(item)
        for (const peer of next.get(item)!) { erCharge(work); pending.push(peer) }
      }
      return false
    }
    const incoming = new Map(items.map(item => [item, [] as Item[]])), outgoing = new Map(items.map(item => [item, [] as Item[]]))
    for (const [from, peers] of next) for (const to of peers) {
      erCharge(work)
      if (reaches(to, from)) continue // a directed cycle cannot all be forward
      incoming.get(to)!.push(from); outgoing.get(from)!.push(to)
    }
    const left = new Map(items.map(item => [item, incoming.get(item)!.length])), ready = items.filter(item => left.get(item) === 0)
    const reverse = direction === 'BT' || direction === 'RL', mainSpan = horizontal ? 'width' : 'height'
    for (let head = 0; head < ready.length; head++) {
      const item = ready[head]!
      let shift = 0, leader: Item | undefined
      for (const previous of incoming.get(item)!) {
        erCharge(work)
        const gap = Math.max(siblingGap, clearances.get(item)?.get(previous)?.main ?? 0)
        const needed = reverse ? previous.box[main] - gap - item.box[main] - item.box[mainSpan]
          : previous.box[main] + previous.box[mainSpan] + gap - item.box[main]
        if (reverse ? needed < shift : needed > shift) { shift = needed; leader = previous }
      }
      // A group moved to follow the group it is linked from lines up with
      // it: their frames share the edge facing the flow's cross start (the
      // top in LR), so equal headers put their members in one row. ELK never
      // saw the group link: the members of official ER #18's three groups
      // were three separate components, which ELK stacks across the flow, so
      // moving each group along the flow alone stepped them diagonally. The
      // cross-axis pass below still separates whatever this brings into
      // contact.
      const across = item.frame && leader?.frame ? leader.box[cross] - item.box[cross] : 0
      if (shift !== 0) { item.move(horizontal ? shift : across, horizontal ? across : shift); changed = true }
      for (const to of outgoing.get(item)!) { erCharge(work); left.set(to, left.get(to)! - 1); if (left.get(to) === 0) ready.push(to) }
    }
    // Stable coordinate order retains ELK's ordering when no collision forces
    // a move. Reverse main flow changes neither cross-axis order nor padding.
    items.sort((a, b) => a.box[cross] - b.box[cross] || a.box[main] - b.box[main])
    const placed: Item[] = []
    for (const item of items) {
      for (let step = 0; step < placed.length; step++) {
        let delta = 0
        for (const other of placed) {
          erCharge(work)
          const reserved = clearances.get(item)?.get(other)
          const itemInk = terminalInk(item), otherInk = terminalInk(other)
          const itemHalf = itemBorder(item), otherHalf = itemBorder(other)
          const entersBox = (piece: typeof itemInk[number], box: Rectangle, half: number) => { erCharge(work); return piece.x < box.x + box.width + half && piece.right > box.x - half && piece.y < box.y + box.height + half && piece.bottom > box.y - half }
          const glyphCollision = itemInk.some(piece => entersBox(piece, other.box, otherHalf)) || otherInk.some(piece => entersBox(piece, item.box, itemHalf))
          const outward = (ink: typeof itemInk, box: Rectangle, high: boolean, foreignBorder: number) => Math.max(0, ...ink.map(piece => {
            erCharge(work)
            const excess = high ? (horizontal ? piece.bottom : piece.right) - box[cross] - box[span] : box[cross] - (horizontal ? piece.y : piece.x)
            return excess > 0 ? excess + piece.overhead + foreignBorder : 0
          }))
          const glyphClearance = glyphCollision ? outward(otherInk, other.box, true, itemHalf) + outward(itemInk, item.box, false, otherHalf) : 0
          const clearance = Math.max(reserved?.cross ?? 0, exits.get(item)!, exits.get(other)!, glyphClearance)
          const mainSpan = horizontal ? 'width' : 'height'
          const mainOverlap = Math.min(item.box[main] + item.box[mainSpan], other.box[main] + other.box[mainSpan]) - Math.max(item.box[main], other.box[main])
          const crossOverlap = Math.min(item.box[cross] + item.box[span], other.box[cross] + other.box[span]) - Math.max(item.box[cross], other.box[cross])
          const frameGap = item.frame || other.frame ? siblingGap : 0
          if ((mainOverlap > 0.5 - frameGap || glyphCollision || reserved && mainOverlap > -reserved.main && reserved.indices.some(needsSpace)) && crossOverlap > -Math.max(clearance, frameGap, siblingGap > 20 ? siblingGap : 0) + 0.5) {
            delta = Math.max(delta, other.box[cross] + other.box[span] + Math.max(siblingGap, clearance) - item.box[cross])
          }
        }
        if (delta === 0) break
        item.move(horizontal ? 0 : delta, horizontal ? delta : 0)
        changed = true
      }
      placed.push(item)
    }
  }
  const visit = (parent: string | undefined, direction: Direction): void => {
    const childGroups = children.get(parent) ?? []
    for (const group of childGroups) visit(group.id, modelById.get(group.id)?.direction ?? direction)
    const members = directEntities.get(parent) ?? []
    const memberById = new Map(members.map(entity => [entity.id, entity]))
    const neighbors = new Map(members.map(entity => [entity.id, [] as string[]]))
    for (const rel of diagram.relationships) {
      if (!memberById.has(rel.entity1) || !memberById.has(rel.entity2)) continue
      neighbors.get(rel.entity1)!.push(rel.entity2)
      neighbors.get(rel.entity2)!.push(rel.entity1)
    }
    const seen = new Set<string>()
    const components: Item[] = []
    for (const entity of members) {
      if (seen.has(entity.id)) continue
      const component: PositionedErEntity[] = []
      const pending = [entity.id]
      while (pending.length) {
        const id = pending.pop()!
        if (seen.has(id)) continue
        seen.add(id)
        component.push(memberById.get(id)!)
        pending.push(...neighbors.get(id)!)
      }
      const occupied = component.map(member => erOccupied(member, loopReach))
      const x = Math.min(...occupied.map(member => member.x)), y = Math.min(...occupied.map(member => member.y))
      const item: Item = { box: rectangleFromSize(x, y, Math.max(...occupied.map(member => member.x + member.width)) - x, Math.max(...occupied.map(member => member.y + member.height)) - y), ids: new Set(component.map(member => member.id)), move: (dx, dy) => {
        item.box = rectangleFromSize(item.box.x + dx, item.box.y + dy, item.box.width, item.box.height)
        for (const member of component) { member.x += dx; member.y += dy }
      } }
      components.push(item)
    }
    const items: Item[] = [
      ...components,
      ...childGroups.map(group => {
        const item: Item = { box: rectangleFromSize(group.x, group.y, group.width, group.height), ids: idsWithin(group), move: (dx, dy) => {
          moveGroup(group, dx, dy)
          item.box = rectangleFromSize(group.x, group.y, group.width, group.height)
        }, frame: true }
        return item
      }),
    ]
    pack(items, direction)
    if (parent === undefined || items.length === 0) return
    const group = byId.get(parent)!
    const pad = framePadding.get(group.id) ?? 20
    const minX = Math.min(...items.map(item => item.box.x)) - pad
    const minY = Math.min(...items.map(item => item.box.y)) - pad - group.headerHeight
    const maxX = Math.max(minX + (group.labelBlock?.width ?? erGroupBlock(text, group.label, style).width) + 20, Math.max(...items.map(item => item.box.x + item.box.width)) + pad)
    const width = maxX - minX
    const height = Math.max(...items.map(item => item.box.y + item.box.height)) + Math.max(pad, bottomPadding.get(group.id) ?? 0) - minY
    if (group.x !== minX || group.y !== minY || group.width !== width || group.height !== height) changed = true
    Object.assign(group, { x: minX, y: minY, width, height })
  }
  visit(undefined, diagram.direction ?? 'LR')
  return changed
}

function layoutErGroupsOnly(diagram: ErDiagram, style: ResolvedRenderStyle, text: MeasuredTextTable, styleFace?: Readonly<InternalStyleFace>, work: ErGeometryWork = { operations: 0 }): PositionedErDiagram {
  const blocks = diagram.relationships.map(rel => erRelationshipBlock(text, rel, style, styleFace))
  const interior = erInteriorCorridors(diagram, blocks)
  const framePadding = erFrameInkPadding(diagram, blocks, style, styleFace, work)
  const horizontal = (diagram.direction ?? 'LR') === 'LR' || (diagram.direction ?? 'LR') === 'RL'
  const reverse = diagram.direction === 'RL' || diagram.direction === 'BT'
  const topLevel = diagram.groups.filter(group => !group.parentId)
  const ordered = reverse ? [...topLevel].reverse() : topLevel
  const groups: PositionedErDiagram['groups'] = []
  const place = (group: ErDiagram['groups'][number], x: number, y: number): PositionedErDiagram['groups'][number] => {
    const labelBlock = erGroupBlock(text, resolveLabelContent(group.label, group.labelContent), style)
    const headerHeight = style.groupHeaderFontSize + 16 + labelBlock.height - labelBlock.lineHeight
    const positioned = { id: group.id, label: group.label, ...(group.labelContent ? { labelContent: group.labelContent } : {}), labelBlock, ...(group.parentId ? { parentId: group.parentId } : {}), x, y, width: Math.max(160, labelBlock.width + 20), height: Math.max(100, headerHeight + 20), headerHeight }
    groups.push(positioned)
    const pad = framePadding.get(group.id) ?? 20
    let cursorX = x + pad
    let cursorY = y + headerHeight + pad
    for (const child of diagram.groups.filter(candidate => candidate.parentId === group.id)) {
      const placed = place(child, cursorX, cursorY)
      positioned.width = Math.max(positioned.width, placed.x + placed.width - x + pad)
      positioned.height = Math.max(positioned.height, placed.y + placed.height - y + Math.max(pad, interior.padding.get(group.id) ?? 0))
      if (horizontal) cursorX += placed.width + 20
      else cursorY += placed.height + Math.max(20, interior.exits.get(child.id) ?? 0)
    }
    return positioned
  }
  let cursorX = ER.padding
  let cursorY = ER.padding
  for (const group of ordered) {
    const placed = place(group, cursorX, cursorY)
    if (horizontal) cursorX += placed.width + 40
    else cursorY += placed.height + 30
  }
  separateErCompounds(diagram, [], groups, style, text, blocks, interior.padding, interior.exits, 20, styleFace, work, framePadding)
  const boxes = new Map(groups.map(group => [group.id, group]))
  const relationships: PositionedErRelationship[] = diagram.relationships.map((relation, index) => {
    const from = boxes.get(relation.entity1), to = boxes.get(relation.entity2)
    const points: Point[] = []
    if (from && to && interior.lanes.has(index)) {
      points.push(...erInteriorRoute(from, to, interior.lanes.get(index)!))
    } else if (from && to) {
      points.push(...erExteriorRoute(from, to))
    }
    return { entity1: relation.entity1, entity2: relation.entity2, cardinality1: relation.cardinality1, cardinality2: relation.cardinality2, label: relation.label, ...(relation.labelContent ? { labelContent: relation.labelContent } : {}), identifying: relation.identifying, points }
  })
  repairErFrameRoutes([], groups, relationships, blocks, style, styleFace, work)
  const points = relationships.flatMap(rel => rel.points)
  const labelBounds = erPreferredLabelBounds(relationships, blocks)
  const dx = Math.max(0, ER.padding - Math.min(...groups.map(group => group.x), ...points.map(point => point.x)), ...labelBounds.map(box => -box.x0))
  const dy = Math.max(0, ER.padding - Math.min(...groups.map(group => group.y), ...points.map(point => point.y)), ...labelBounds.map(box => -box.y0))
  for (const group of groups) { group.x += dx; group.y += dy }
  for (const point of points) { point.x += dx; point.y += dy }
  const width = Math.max(...groups.map(group => group.x + group.width + ER.padding), ...points.map(point => point.x + ER.padding), ...labelBounds.map(box => box.x1 + dx), 0)
  const height = Math.max(...groups.map(group => group.y + group.height + ER.padding), ...points.map(point => point.y + ER.padding), ...labelBounds.map(box => box.y1 + dy), 0)
  return { width, height, accessibilityTitle: diagram.accessibilityTitle, accessibilityDescription: diagram.accessibilityDescription, entities: [], relationships, groups }
}

/**
 * Lay out a parsed ER diagram using ELK.
 */
export function layoutErDiagram(
  diagram: ErDiagram,
  options: RenderOptions = {},
  styleFace?: Readonly<InternalStyleFace>,
): PositionedErDiagram {
  assertErDiagramWork(diagram)
  const style = resolveRenderStyle(options, ER_STYLE_DEFAULTS, styleFace), text = createMeasuredTextTable()
  const work: ErGeometryWork = { operations: 0 }
  if (diagram.entities.length === 0) {
    const empty = (): PositionedErDiagram => withErTitle({ width: 0, height: 0, accessibilityTitle: diagram.accessibilityTitle, accessibilityDescription: diagram.accessibilityDescription, entities: [], relationships: [], groups: [] }, diagram.title, style)
    const frames = () => diagram.groups.length ? finishErGeometry(withErTitle(prepareErText(layoutErGroupsOnly(diagram, style, text, styleFace, work), style, text, styleFace), diagram.title, style), style, text, styleFace, work) : empty()
    return runElkGraphBackend(options, () => { erCharge(work, 0); return frames() })
  }
  const entitySizes = measureErEntities(diagram, style, text)
  const elkPlacement = (): ErPlacement => {
    erCharge(work, 0)
    const { elkGraph } = buildErElkGraph(diagram, options, entitySizes, text, styleFace, work)
    const placed = elkLayoutSync(elkGraph)
    return { width: placed.width, height: placed.height, entities: placed.children ?? [], routes: new Map((placed.edges ?? []).map(edge => {
      const section = edge.sections?.[0]
      return [Number(edge.id.slice(1)), section ? alignElkRoundoff([section.startPoint, ...(section.bendPoints ?? []), section.endPoint]) : []]
    })) }
  }
  const finish = (placement: ErPlacement): PositionedErDiagram => {
    const positioned = withErTitle(prepareErText(extractErLayout(placement, diagram, entitySizes, style, text, styleFace, work), style, text, styleFace), diagram.title, style)
    return finishErGeometry(positioned, style, text, styleFace, work)
  }
  return runElkGraphBackend(options, () => finish(elkPlacement()))
}

/** The diagram's title takes a band above everything the layout placed. */
function withErTitle(positioned: PositionedErDiagram, title: string | undefined, style: ResolvedRenderStyle): PositionedErDiagram {
  const band = diagramTitleBand(title, style)
  if (!band) return positioned
  if (positioned.width === 0 && positioned.height === 0) return { ...positioned, ...titleOnlyCanvas(band, ER.padding) }
  const dy = band.height
  for (const entity of positioned.entities) entity.y += dy
  for (const group of positioned.groups) group.y += dy
  for (const rel of positioned.relationships) {
    for (const point of rel.points) point.y += dy
    if (rel.labelPosition) rel.labelPosition.y += dy
  }
  const width = Math.max(positioned.width, band.width + 2 * ER.padding)
  return { ...positioned, width, height: positioned.height + dy, title: positionDiagramTitle(band, width, ER.padding) }
}

/** Actual family ink is separate from generic marker-resource certification:
 * cardinalities are ordinary compound shapes and opaque pills are later ink. */
function finishErGeometry(positioned: PositionedErDiagram, style: ResolvedRenderStyle, text: MeasuredTextTable, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): PositionedErDiagram {
  const relationships = positioned.relationships
  if (!relationships.length) return positioned
  const charge = (count = 1) => erCharge(work, count)
  const intersects = (a: Rectangle, b: Rectangle): boolean => {
    charge()
    return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
  }
  const subjects = new Map([...positioned.entities, ...positioned.groups].map(box => [box.id, box]))
  const groupIds = new Set(positioned.groups.map(group => group.id))
  canonicalErContacts(positioned.entities, positioned.groups, relationships, work)
  const obstacles: Array<{ id: string; box: Rectangle; border?: boolean; group?: boolean }> = [
    ...positioned.entities.map(entity => {
      const authored = Number.parseFloat(entity.inlineStyle?.['stroke-width'] ?? '')
      const half = (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2
      return { id: entity.id, box: rectangleFromEdges(entity.x - half, entity.y - half, entity.x + entity.width + half, entity.y + entity.height + half) }
    }),
    ...positioned.groups.flatMap(group => {
      const x0 = group.x, y0 = group.y, x1 = x0 + group.width, y1 = y0 + group.height, half = .75
      return [
        { id: group.id, group: true, box: rectangleFromEdges(x0, y0, x1, y0 + group.headerHeight) },
        { id: group.id, group: true, border: true, box: rectangleFromEdges(x0 - half, y0 - half, x0 + half, y1 + half) },
        { id: group.id, group: true, border: true, box: rectangleFromEdges(x1 - half, y0 - half, x1 + half, y1 + half) },
        { id: group.id, group: true, border: true, box: rectangleFromEdges(x0 - half, y0 - half, x1 + half, y0 + half) },
        { id: group.id, group: true, border: true, box: rectangleFromEdges(x0 - half, y1 - half, x1 + half, y1 + half) },
      ]
    }),
  ]
  charge(obstacles.length + subjects.size)
  const glyphs = () => relationships.flatMap((rel, index) => {
    charge()
    if (rel.points.length < 2) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    return [0, 1].map(end => {
      const point = end ? rel.points.at(-1)! : rel.points[0]!, toward = end ? rel.points.at(-2)! : rel.points[1]!
      const pieces = erCardinalityInk(point, toward, end ? rel.cardinality2 : rel.cardinality1, style.lineWidth)
      charge(2 + (pieces?.length ?? 0))
      if (!pieces?.length) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      return { index, end, rel, id: end ? rel.entity2 : rel.entity1, point, toward, pieces }
    })
  })
  const terminalDepth = (pieces: readonly Rectangle[], point: Point, horizontal: boolean, sign: number): number => Math.max(0, ...pieces.map(piece => {
    charge()
    return sign > 0 ? (horizontal ? piece.right - point.x : piece.bottom - point.y) : (horizontal ? point.x - piece.x : point.y - piece.y)
  }))
  const shafts = () => relationships.flatMap((rel, index) => {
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
    if (radius > 0 && rel.points.length > 2) {
      const geometry = projectRoundedConnectorPath(rel.points, radius, { metric: 'manhattan' }).geometry
      const boxes: Array<{ index: number; box: Rectangle; first: boolean; last: boolean; line?: readonly [Point, Point] }> = []
      let lastLine: readonly [Point, Point] | undefined
      if (geometry.kind !== 'path' || !visitTypedPathSegments(geometry.d, part => {
        charge()
        let box = rectangleFromEdges(part.bounds.x - half, part.bounds.y - half, part.bounds.right + half, part.bounds.bottom + half)
        if (!boxes.length && part.line) box = clipButtCap(box, part.line[0], part.line[1], true)
        lastLine = part.line
        boxes.push({ index, box, first: false, last: false, ...(part.line ? { line: part.line } : {}) })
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
    return rel.points.slice(1).map((b, i) => {
      charge()
      const a = rel.points[i]!
      if (a.x !== b.x && a.y !== b.y || ![a.x, a.y, b.x, b.y, half].every(Number.isFinite)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
      // The renderer uses butt caps and miter joins. Orthogonal 90-degree
      // joins are contained in the union of these half-width rectangles.
      let box = rectangleFromEdges(Math.min(a.x, b.x) - half, Math.min(a.y, b.y) - half, Math.max(a.x, b.x) + half, Math.max(a.y, b.y) + half)
      if (i === 0) box = clipButtCap(box, a, b, true)
      if (i === rel.points.length - 2) box = clipButtCap(box, a, b, false)
      return { index, box, first: i === 0, last: i === rel.points.length - 2, line: [a, b] as const }
    })
  })
  let failedCaptions = finalizeErRelationshipLabels(positioned, style, styleFace, work, 'indexed-prefix')
  let labels = retainedErRelationshipLabels(positioned) ?? separateRelationshipLabels(positioned, style, styleFace, work)
  const labelBoxes = (occupied: boolean) => relationships.flatMap((rel, index) => {
    charge()
    const at = labels.get(rel)
    if (!rel.label || !at) return []
    const block = rel.labelBlock ?? erRelationshipBlock(text, rel, style, styleFace)
    const box = occupied ? rectangleFromEdges(at.x - block.width / 2 - 8, at.y - block.height / 2 - 8, at.x + block.width / 2 + 8, at.y + block.height / 2 + 8) : erLabelPillInk(block, at)
    if (!box) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    return [{ index, box }]
  })
  const glyphBox = (glyph: ReturnType<typeof glyphs>[number]): Rectangle => {
    charge(glyph.pieces.length)
    return rectangleFromEdges(Math.min(...glyph.pieces.map(p => p.x)), Math.min(...glyph.pieces.map(p => p.y)), Math.max(...glyph.pieces.map(p => p.right)), Math.max(...glyph.pieces.map(p => p.bottom)))
  }
  const obstacleQuery = erInkIndex(obstacles, o => o.box, charge, relationships.length * 8)
  const snapshot = () => {
    const currentGlyphs = glyphs(), currentShafts = shafts()
    const bounds = new Map(currentGlyphs.map(g => [g, glyphBox(g)]))
    return { currentGlyphs, glyphQuery: erInkIndex(currentGlyphs, g => bounds.get(g)!, charge, currentGlyphs.length), shaftQuery: erInkIndex(currentShafts, s => s.box, charge, currentGlyphs.length) }
  }
  let retained = snapshot()
  let changed = false
  // Allocate automatic entity and frame face contacts. The selected face and far
  // contact remain fixed; the actual glyph, caption and foreign shaft ranges
  // determine any required shift along that face, never an arbitrary pitch.
  const faceGroups = new Map<string, Map<string, ReturnType<typeof glyphs>>>()
  for (const terminal of glyphs()) {
    charge()
    const horizontal = terminal.point.y === terminal.toward.y
    const face = horizontal ? terminal.toward.x > terminal.point.x ? 'E' : 'W' : terminal.toward.y > terminal.point.y ? 'S' : 'N'
    const owner = faceGroups.get(terminal.id) ?? new Map<string, ReturnType<typeof glyphs>>()
    const peers = owner.get(face) ?? []
    peers.push(terminal); owner.set(face, peers); faceGroups.set(terminal.id, owner)
  }
  const ordered = [...faceGroups.values()].flatMap(owner => [...owner.values()].flatMap(peers => peers.sort((a, b) => {
    charge()
    const horizontal = a.point.y === a.toward.y
    return (horizontal ? a.point.y - b.point.y : a.point.x - b.point.x) || a.index * 2 + a.end - b.index * 2 - b.end
  })))
  const order = new Map(ordered.map((terminal, index) => [terminal.index * 2 + terminal.end, index]))
  charge(ordered.length * 2)
  for (const terminal of ordered) {
    charge()
    const box = subjects.get(terminal.id)!, p = terminal.end ? terminal.rel.points.at(-1)! : terminal.rel.points[0]!
    const q = terminal.end ? terminal.rel.points.at(-2)! : terminal.rel.points[1]!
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
    const protectedLength = glyphDepth + (roleStyle?.bendRadius ?? style.edgeBendRadius) + half + style.lineWidth + .25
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
    // The forbidden intervals also reserve separation between glyph strokes.
    // Include those near misses even when their ink is outside the full face.
    const gap = style.lineWidth + .25
    if (horizontal) { windowY0 -= gap; windowY1 += gap }
    else { windowX0 -= gap; windowX1 += gap }
    const window = rectangleFromEdges(windowX0, windowY0, windowX1, windowY1)
    const peers: Rectangle[] = [
      ...glyphQuery(window).filter(g => { charge(); return (g.index !== terminal.index || g.end !== terminal.end) && !laterGlyphs.has(g) }).flatMap(g => g.pieces),
      // Caption centers are still movable; finalize them after fixed face slots.
      // They are not immutable obstacles for allocating those slots.
      ...shaftQuery(window).filter(shaft => shaft.index !== terminal.index && !laterOnFace.some(g => { charge(); return g.index === shaft.index && (g.end ? shaft.last : shaft.first) })).map(shaft => shaft.box),
    ]
    const occupied = [...obstacleQuery(window).filter(o => o.id !== terminal.id || !!o.group !== groupIds.has(terminal.id)).map(o => o.box), ...peers]
    const oppositePieces = new Set(currentGlyphs.filter(g => g.index === terminal.index).flatMap(g => g.pieces))
    charge(oppositePieces.size)
    const leadObstacles = [...obstacleQuery(window).filter(o => (o.id !== terminal.id || !!o.group !== groupIds.has(terminal.id)) && !o.border).map(o => o.box), ...peers.filter(piece => !oppositePieces.has(piece))]
    const reservations = [...thisGlyph.pieces.map(piece => ({ piece, occupied })), { piece: leadBox, occupied: leadObstacles }]
    charge(occupied.length + leadObstacles.length + reservations.length)
    if (current >= low && current <= high && !reservations.some(({piece, occupied}) => occupied.some(other => intersects(piece, other)))) continue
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
      // Separate distinct glyph strokes by one actual cardinality stroke width;
      // exact touching would visually merge their bars and depends on ULPs.
      const gap = style.lineWidth + .25
      forbidden.push([(horizontal ? other.y : other.x) - ((horizontal ? piece.bottom : piece.right) - current) - gap,
        (horizontal ? other.bottom : other.right) - ((horizontal ? piece.y : piece.x) - current) + gap])
    }
    forbidden.sort((a, b) => { charge(); return a[0] - b[0] || a[1] - b[1] })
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
    const points = terminal.rel.points.map(point => ({ ...point })), step = terminal.end ? -1 : 1, first = terminal.end ? points.length - 1 : 0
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
      terminal.rel.points = simplifyPolyline(horizontal ? [start, { x: join, y: start.y }, { x: join, y: end.y }, end] : [start, { x: start.x, y: join }, { x: end.x, y: join }, end])
    } else {
      for (let i = first; i !== last + step; i += step) { charge(); points[i]![cross] += delta }
      terminal.rel.points = simplifyPolyline(points)
    }
    if (!erSimpleRoute(terminal.rel.points, work)) throw new ErRouteGeometryError(terminal.rel.entity1, terminal.rel.entity2)
    delete terminal.rel.finalLabelPosition
    changed = true
    retained = snapshot()
  }
  if (changed) {
    repairErFrameRoutes(positioned.entities, positioned.groups, relationships, relationships.map(rel => rel.labelBlock ?? erRelationshipBlock(text, rel, style, styleFace)), style, styleFace, work)
    failedCaptions = finalizeErRelationshipLabels(positioned, style, styleFace, work, 'indexed-prefix')
    labels = retainedErRelationshipLabels(positioned) ?? separateRelationshipLabels(positioned, style, styleFace, work)
  }
  if (failedCaptions.length) {
    charge(relationships.length + failedCaptions.length)
    const failed = new Set(failedCaptions)
    const indices = new Set(relationships.flatMap((rel, index) => failed.has(rel) ? [index] : []))
    // A rerouted caption never takes a self-relationship arch's reserved one.
    const archCaptions = relationships.flatMap((rel, index) => {
      const at = rel.labelPosition, block = rel.labelBlock ?? erRelationshipBlock(text, rel, style, styleFace)
      return rel.entity1 === rel.entity2 && rel.label && at && !failed.has(rel)
        ? [{ index, box: { id: '', label: '', shape: 'rectangle' as const, x: at.x - block.width / 2 - 8, y: at.y - block.height / 2 - 8, width: block.width + 16, height: block.height + 16 } }] : []
    })
    const clearOfArchCaptions = (index: number, points: Point[]) => !points.slice(1).some((point, i) => archCaptions.some(caption => { charge(); return caption.index !== index && segmentThroughShape(points[i]!, point, caption.box) }))
    repairErFrameRoutes(positioned.entities, positioned.groups, relationships, relationships.map(rel => rel.labelBlock ?? erRelationshipBlock(text, rel, style, styleFace)), style, styleFace, work,
      { indices, admit: (index, points) => clearOfArchCaptions(index, points) && erCandidateCaptionClear(positioned, index, points, style, styleFace, work) })
    positioned.width = Math.max(positioned.width, ...relationships.flatMap(rel => rel.points.map(point => point.x + ER.padding)))
    positioned.height = Math.max(positioned.height, ...relationships.flatMap(rel => rel.points.map(point => point.y + ER.padding)))
    finalizeErRelationshipLabels(positioned, style, styleFace, work, 'indexed-prefix')
    labels = retainedErRelationshipLabels(positioned) ?? separateRelationshipLabels(positioned, style, styleFace, work)
  }
  const allGlyphs = glyphs(), allShafts = shafts(), allLabels = labelBoxes(false)
  for (const rel of relationships) if (!erSimpleRoute(rel.points, work)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
  // Strict body/header interiors apply to every raw segment, including an
  // incident card revisited later in a route. Legitimate outline contacts are
  // on the open boundary and therefore do not enter these rectangles. The
  // painted obstacle index is conservative; keep the exact interior predicate.
  for (const rel of relationships) for (let i = 1; i < rel.points.length; i++) {
    const a = rel.points[i - 1]!, b = rel.points[i]!
    charge()
    for (const obstacle of obstacleQuery(rectangleFromEdges(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)))) {
      if (obstacle.border) continue
      const box = subjects.get(obstacle.id)!
      const height = obstacle.group ? (box as PositionedErDiagram['groups'][number]).headerHeight : box.height
      if (obstacle.group && height <= 0) continue
      charge()
      if (segmentThroughShape(a, b, { ...box, height, label: '', shape: 'rectangle' })) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    }
  }
  const terminalBorderContact = (shaft: typeof allShafts[number], id: string, box: { x: number; y: number; width: number; height: number }, borderHalf: number, radius: number, group: boolean): boolean => {
    if (groupIds.has(id) !== group) return false
    const rel = relationships[shaft.index]!
    const end = shaft.first && rel.entity1 === id ? 0 : shaft.last && rel.entity2 === id ? 1 : undefined
    if (end === undefined) return false
    const p = end ? rel.points.at(-1)! : rel.points[0]!, q = end ? rel.points.at(-2)! : rel.points[1]!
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
      if (obstacle.group && (box as PositionedErDiagram['groups'][number]).headerHeight <= 0) continue
      const authored = obstacle.group ? NaN : Number.parseFloat((box as PositionedErEntity).inlineStyle?.['stroke-width'] ?? '')
      const half = obstacle.group ? .75 : (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2
      if (intersects(shaft.box, obstacle.box) && !terminalBorderContact(shaft, box.id, box, half, obstacle.group ? 6 : Math.min(style.cornerRadius ?? 0, box.width / 2, box.height / 2), !!obstacle.group)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    }
  }
  const glyphBounds = new Map(allGlyphs.map(glyph => {
    charge(glyph.pieces.length * 4 + 1)
    return [glyph, rectangleFromEdges(Math.min(...glyph.pieces.map(p => p.x)), Math.min(...glyph.pieces.map(p => p.y)), Math.max(...glyph.pieces.map(p => p.right)), Math.max(...glyph.pieces.map(p => p.bottom)))] as const
  }))
  const glyphQuery = erInkIndex(allGlyphs, glyph => glyphBounds.get(glyph)!, charge, allGlyphs.length + allLabels.length)
  const shaftQuery = erInkIndex(allShafts, shaft => shaft.box, charge, allGlyphs.length * 4 + allLabels.length)
  const labelQuery = erInkIndex(allLabels, label => label.box, charge, allLabels.length)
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
      for (const shaft of shaftQuery(piece)) if ((shaft.index !== glyph.index || !(glyph.end ? shaft.last : shaft.first)) && intersects(piece, shaft.box)) throw new ErRouteGeometryError(glyph.rel.entity1, glyph.rel.entity2)
    }
  }
  for (const label of allLabels) {
    const rel = relationships[label.index]!
    for (const obstacle of obstacleQuery(label.box)) if (intersects(label.box, obstacle.box)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    for (const glyph of glyphQuery(label.box)) if (intersects(label.box, glyphBounds.get(glyph)!) && glyph.pieces.some(piece => intersects(label.box, piece))) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    for (const shaft of shaftQuery(label.box)) if (shaft.index !== label.index && intersects(label.box, shaft.box)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
    for (const other of labelQuery(label.box)) if (other.index < label.index && intersects(label.box, other.box)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
  }
  return positioned
}
