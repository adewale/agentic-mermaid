/** er self-relationships: the arches that a card's or a frame's relationships
 * to itself take, and the reach a frame has to leave its cards' arches. The
 * lazy browser build loads them on demand (arches.lazy.ts). */
import { erCardinalityEnvelope, erCardinalityInk, type ErGeometryWork } from '../../../er/cardinality-geometry.ts'
import { ErRouteGeometryError } from '../../../er/errors.ts'
import { erInkIndex } from '../../../er/ink-index.ts'
import type { PositionedErRelationship } from '../../../er/types.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { DIAGRAM_WORK_LIMITS } from '../../../shared/diagram-limits.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { Point } from '../../../types.ts'
import { entityBox, erExteriorRoute, groupBox } from './geometry.ts'
import { erCharge, erRelationshipStyle } from './labels.ts'
import { pathPoints } from './place.ts'
import { anchorOf, boxAt, type ErBox, type ErLayout, placeBox, routeOf, setAnchor, setRouteOf } from './positioned.ts'

type ErFace = 'N' | 'E' | 'S' | 'W'

type ErLoop = { index: number; lineWidth: number; radius: number; depth: number; cross: number; caption?: { width: number; height: number } }

const ER_OPPOSITE: Record<ErFace, ErFace> = { N: 'S', S: 'N', E: 'W', W: 'E' }

function erOverlaps(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
}

/** How far a card's planned arches reach beyond each of its sides. */
export type ErReach = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** Each subject's self-relationships with their glyph and caption metrics. */
function erSelfLoops(subjects: ReadonlySet<string>, relationships: readonly Pick<PositionedErRelationship, 'entity1' | 'entity2' | 'cardinality1' | 'cardinality2' | 'label' | 'identifying'>[], blocks: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): Map<string, ErLoop[]> {
  const loops = new Map<string, ErLoop[]>()
  for (const [index, rel] of relationships.entries()) {
    erCharge(work)
    if (rel.entity1 !== rel.entity2 || !subjects.has(rel.entity1)) continue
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
function erArchFaces(id: string, box: { x: number; y: number; width: number; height: number }, loops: readonly ErLoop[], relationships: readonly Pick<PositionedErRelationship, 'entity1' | 'entity2'>[], routes: readonly (readonly Point[])[], work: ErGeometryWork): { preferred: ErFace; faces: ErFace[] } {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2
  const nearest = (point: Point): ErFace => ([['N', Math.abs(point.y - box.y)], ['S', Math.abs(point.y - box.y - box.height)], ['W', Math.abs(point.x - box.x)], ['E', Math.abs(point.x - box.x - box.width)]] as Array<[ErFace, number]>)
    .reduce((best, next) => next[1] < best[1] ? next : best)[0]
  const taken = new Set<ErFace>()
  for (const [index, rel] of relationships.entries()) {
    erCharge(work)
    const points = routes[index]!
    if (rel.entity1 === rel.entity2 || points.length < 2) continue
    if (rel.entity1 === id) taken.add(nearest(points[0]!))
    if (rel.entity2 === id) taken.add(nearest(points.at(-1)!))
  }
  const interior = routes[loops[0]!.index]?.slice(1, -1) ?? []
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
export function erSelfLoopReach(layout: ErLayout, solveRoutes: ReadonlyMap<number, number>, original: (id: string) => ErBox | undefined, blocks: readonly PixelTextBlock[], work: ErGeometryWork): Map<string, ErReach> {
  const { diagram, style, styleFace } = layout.model
  const boxes = layout.entityBoxes.map(at => boxAt(layout, at))
  const byId = (id: string): ErBox | undefined => { const at = layout.entityIndex.get(id); return at === undefined ? undefined : boxes[at] }
  const loops = erSelfLoops(new Set(layout.entityIndex.keys()), diagram.relationships, blocks, style, styleFace, work)
  const reach = new Map<string, ErReach>()
  if (!loops.size) return reach
  const parents = new Map<string, string | undefined>([...diagram.entities.map(entity => [entity.id, entity.groupId] as const), ...diagram.groups.map(group => [group.id, group.parentId] as const)])
  const within = (group: string, id: string) => {
    for (let parent = parents.get(id), depth = 0; parent !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; parent = parents.get(parent), depth++) { erCharge(work); if (parent === group) return true }
    return false
  }
  const frame = (group: string) => {
    const members = boxes.filter((_, at) => within(group, layout.entities[at]!.id))
    erCharge(work, boxes.length)
    if (!members.length) return undefined
    const x = Math.min(...members.map(member => member.x)), y = Math.min(...members.map(member => member.y))
    return { x, y, width: Math.max(...members.map(member => member.x + member.width)) - x, height: Math.max(...members.map(member => member.y + member.height)) - y }
  }
  const anticipated = diagram.relationships.map((rel, index): Point[] => {
    const from = byId(rel.entity1), to = byId(rel.entity2)
    if (!loops.has(rel.entity1) && !loops.has(rel.entity2)) return []
    if (from && to) {
      const path = solveRoutes.get(index), route = path === undefined ? undefined : pathPoints(layout.slab, path), a = original(rel.entity1), b = original(rel.entity2)
      const dx = a ? from.x - a.x : NaN, dy = a ? from.y - a.y : NaN
      return route?.length && b && to.x - b.x === dx && to.y - b.y === dy ? route.map(point => ({ x: point.x + dx, y: point.y + dy })) : erExteriorRoute(from, to)
    }
    const card = from ?? to, group = from ? rel.entity2 : rel.entity1
    if (!card) return []
    if (within(group, from ? rel.entity1 : rel.entity2)) {
      const bottom = { x: card.x + card.width / 2, y: card.y + card.height }
      return [bottom, bottom]
    }
    const box = frame(group)
    return !box ? [] : from ? erExteriorRoute(card, box) : erExteriorRoute(box, card)
  })
  for (const [id, members] of loops) {
    const box = byId(id)!, { preferred, faces } = erArchFaces(id, box, members, diagram.relationships, anticipated, work)
    const plan = planErArches(box, members, preferred, faces, style, work, () => true)
    if (plan) reach.set(id, { left: box.x - plan.content.x, top: box.y - plan.content.y, right: plan.content.right - box.x - box.width, bottom: plan.content.bottom - box.y - box.height })
  }
  return reach
}

/** The frames, innermost first, that hold `content` with each frame's own
 * padding and header, as deriveErGroups would place them; undefined fields
 * mean the frame already holds it. */
function erGrownFrames(layout: ErLayout, content: Rectangle, chain: readonly number[], framePadding: ReadonlyMap<string, number>, bottomPadding: ReadonlyMap<string, number>): Array<{ group: number; frame: ErBox }> {
  let need = content
  return chain.map(at => {
    const group = layout.groups[at]!, box = groupBox(layout, at)
    const pad = framePadding.get(group.id) ?? 20
    const x0 = Math.min(box.x, need.x - pad), y0 = Math.min(box.y, need.y - pad - group.headerHeight)
    const x1 = Math.max(box.x + box.width, need.right + pad), y1 = Math.max(box.y + box.height, need.bottom + Math.max(pad, bottomPadding.get(group.id) ?? 0))
    need = rectangleFromEdges(x0, y0, x1, y1)
    return { group: at, frame: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } }
  })
}

/** Self-relationships are ER-owned arches. A layered producer nests an
 * entity's loops on one face with legs shorter than a cardinality and no
 * caption band between them; repairing each loop alone then leaves an inner
 * caption, or glyph, enclosed by its sibling. Each arch instead leaves and
 * re-enters one face clear of the entity's other terminals (see
 * planErArches). Foreign routes may cross an arch's middle, never its glyphs
 * or caption. An entity whose arches would meet a foreign card, frame, glyph
 * or caption keeps the producer's routes for the existing repair. A frame has
 * no producer route to keep, so its relationship is refused instead. */
export function erSelfLoopArches(layout: ErLayout, blocks: readonly PixelTextBlock[], work: ErGeometryWork, framePadding: ReadonlyMap<string, number> = new Map(), bottomPadding: ReadonlyMap<string, number> = new Map()): Set<number> {
  const { style, styleFace } = layout.model, { entities, groups, relationships } = layout
  const parents = new Map<string, string | undefined>([...entities.map(entity => [entity.id, entity.groupId] as const), ...groups.map(group => [group.id, group.parentId] as const)])
  const byId = layout.entityIndex, groupById = layout.groupIndex
  const ancestors = (id: string | undefined): string[] => {
    const chain: string[] = []
    for (let at = id === undefined ? undefined : groupById.get(id); at !== undefined && chain.length < DIAGRAM_WORK_LIMITS.nesting; at = groups[at]!.parentId === undefined ? undefined : groupById.get(groups[at]!.parentId!)) chain.push(groups[at]!.id)
    return chain
  }
  // Cards settle first, then frames from the innermost out, because an arch may
  // grow the frames around it.
  const depth = (id: string) => byId.has(id) ? Number.MAX_SAFE_INTEGER : ancestors(id).length
  const loops = new Map([...erSelfLoops(new Set([...byId.keys(), ...groupById.keys()]), relationships, blocks, style, styleFace, work)]
    .sort(([a], [b]) => depth(b) - depth(a)))
  const arched = new Set<number>()
  if (!loops.size) return arched
  // The current routes; every arch written below is written to both.
  const routes = relationships.map((_, index) => routeOf(layout, index))
  const charge = (count = 1) => erCharge(work, count)
  const gap = style.lineWidth + .25
  // A route's shafts, and its glyphs with the caption audit's legacy endpoint
  // zone plus any reserved caption.
  const ink = (index: number): { shafts: Rectangle[]; solid: Rectangle[] } => {
    const rel = relationships[index]!, points = routes[index]!, half = (erRelationshipStyle(rel, styleFace)?.lineWidth ?? style.lineWidth) / 2
    if (points.length < 2) return { shafts: [], solid: [] }
    charge(points.length + 12)
    const ends = [[points[0]!, points[1]!, rel.cardinality1], [points.at(-1)!, points.at(-2)!, rel.cardinality2]] as const
    const at = anchorOf(layout, index, 'preferred'), block = blocks[index]!
    return {
      shafts: points.slice(1).map((b, i) => {
        const a = points[i]!
        return rectangleFromEdges(Math.min(a.x, b.x) - half, Math.min(a.y, b.y) - half, Math.max(a.x, b.x) + half, Math.max(a.y, b.y) + half)
      }),
      solid: [...ends.flatMap(([point, toward, cardinality]) => [rectangleFromEdges(point.x - 18, point.y - 18, point.x + 18, point.y + 18), ...erCardinalityInk(point, toward, cardinality, style.lineWidth) ?? []]),
        ...(rel.label && at ? [rectangleFromEdges(at.x - block.width / 2 - 8, at.y - block.height / 2 - 8, at.x + block.width / 2 + 8, at.y + block.height / 2 + 8)] : [])],
    }
  }
  const cards = new Map(entities.map((entity, at) => {
    const authored = Number.parseFloat(entity.inlineStyle?.['stroke-width'] ?? '')
    const half = (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2, box = entityBox(layout, at)
    return [entity.id, rectangleFromEdges(box.x - half, box.y - half, box.x + box.width + half, box.y + box.height + half)] as const
  }))
  // Fixed ink is indexed once; each entity's settled loops join it afterwards.
  const fixed = relationships.map((rel, index) => rel.entity1 === rel.entity2 && loops.has(rel.entity1) ? { shafts: [], solid: [] } : ink(index))
  const strips = (group: ErBox, headerHeight: number): Rectangle[] => [
    rectangleFromEdges(group.x - .75, group.y - .75, group.x + group.width + .75, group.y + headerHeight),
    rectangleFromEdges(group.x - .75, group.y - .75, group.x + .75, group.y + group.height + .75),
    rectangleFromEdges(group.x + group.width - .75, group.y - .75, group.x + group.width + .75, group.y + group.height + .75),
    rectangleFromEdges(group.x - .75, group.y + group.height - .75, group.x + group.width + .75, group.y + group.height + .75),
  ]
  const frameInk = new Map(groups.map((group, at) => [group.id, strips(groupBox(layout, at), group.headerHeight)]))
  const fixedSolid: Rectangle[] = [...cards.values(), ...[...frameInk.values()].flat(), ...fixed.flatMap(entry => entry.solid)]
  const solidQuery = erInkIndex(fixedSolid, box => box, charge, loops.size), shaftQuery = erInkIndex(fixed.flatMap(entry => entry.shafts), box => box, charge, loops.size)
  const settledSolid: Rectangle[] = [], settledShafts: Rectangle[] = [], stale = new Set<Rectangle>()
  for (const [id, members] of loops) {
    const card = byId.get(id), box = card === undefined ? groupBox(layout, groupById.get(id)!) : entityBox(layout, card), { preferred, faces } = erArchFaces(id, box, members, relationships, routes, work)
    // Broad phase: no stack of these arches can reach beyond this bound.
    const reach = members.reduce((sum, loop) => sum + loop.depth + 2 * loop.radius + 4 * loop.lineWidth + 4 * gap + 20 + (loop.caption ? loop.caption.width + loop.caption.height : 0), 0)
    const near = rectangleFromEdges(box.x - reach, box.y - reach, box.x + box.width + reach, box.y + box.height + reach)
    charge(settledSolid.length + settledShafts.length)
    const own = new Set(card === undefined ? frameInk.get(id) : [cards.get(id)!])
    const solid = [...solidQuery(near).filter(part => !own.has(part) && !stale.has(part)), ...settledSolid.filter(part => !own.has(part) && erOverlaps(part, near))]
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
    const chain = ancestors(parents.get(id))
    if (!plan && chain.length) {
      const around = new Set(chain.flatMap(group => frameInk.get(group)!))
      const grown = planErArches(box, members, preferred, faces, style, work, clearOf(solid.filter(part => !around.has(part))))
      const frames = grown && erGrownFrames(layout, grown.content, chain.map(group => groupById.get(group)!), framePadding, bottomPadding)
      if (grown && frames && frames.every(({ group: at, frame }) => {
        const group = groups[at]!
        const inside = (other: string) => other === group.id || ancestors(parents.get(other)).includes(group.id)
        const outer = ancestors(group.id)
        const area = rectangleFromEdges(frame.x, frame.y, frame.x + frame.width, frame.y + frame.height)
        charge(cards.size + groups.length + relationships.length)
        if ([...cards].some(([other, card]) => !inside(other) && erOverlaps(card, area))) return false
        if (groups.some((other, at) => {
          if (inside(other.id) || outer.includes(other.id)) return false
          const box = groupBox(layout, at)
          return erOverlaps(rectangleFromEdges(box.x, box.y, box.x + box.width, box.y + box.height), area)
        })) return false
        // Attached routes keep their outward terminal leg beyond the frame.
        if (relationships.some((rel, index) => ([[rel.entity1, routes[index]![0], routes[index]![1]], [rel.entity2, routes[index]!.at(-1), routes[index]!.at(-2)]] as const).some(([end, at, next]) => end === group.id && at && next
          && !(ancestors(parents.get(rel.entity1 === group.id ? rel.entity2 : rel.entity1)).includes(group.id))
          && next.x > area.x && next.x < area.right && next.y > area.y && next.y < area.bottom))) return false
        const attached = new Set(relationships.flatMap((rel, index) => rel.entity1 === group.id || rel.entity2 === group.id ? [index] : []))
        const border = strips(frame, group.headerHeight)
        const foreign = [...fixed.filter((_, index) => !attached.has(index)).flatMap(entry => entry.solid), ...settledSolid]
        charge(border.length * (foreign.length + shafts.length))
        return !border.some(part => foreign.some(other => erOverlaps(part, other))) && !shafts.some(other => erOverlaps(border[0]!, other))
      })) {
        plan = grown
        for (const { group: at, frame } of frames) {
          const group = groups[at]!
          for (const part of frameInk.get(group.id)!) stale.add(part)
          placeBox(layout, layout.groupBoxes[at]!, frame.x, frame.y, frame.width, frame.height)
          frameInk.set(group.id, strips(frame, group.headerHeight))
          settledSolid.push(...frameInk.get(group.id)!)
        }
      }
    }
    if (!plan && card === undefined) throw new ErRouteGeometryError(id, id)
    for (const { index, points, apex } of plan?.arches ?? []) {
      const rel = relationships[index]!
      arched.add(index)
      routes[index] = points
      setRouteOf(layout, index, points)
      setAnchor(layout, index, 'preferred', rel.label ? apex : undefined)
    }
    for (const { index } of members) {
      const settled = ink(index)
      settledSolid.push(...settled.solid); settledShafts.push(...settled.shafts)
    }
  }
  return arched
}
