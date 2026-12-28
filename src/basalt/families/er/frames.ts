/** er subgraph frames: each scope's own direction, frames derived around their
 * members, sibling packing, and the corridors and member entries that routes
 * to a frame take. A diagram without a subgraph uses none of this; the lazy
 * browser build loads it on demand (frames.lazy.ts). */
import { erCardinalityEnvelope, erCardinalityInk, erLabelPillInk, type ErGeometryWork } from '../../../er/cardinality-geometry.ts'
import { ErRouteGeometryError } from '../../../er/errors.ts'
import type { ErDiagram, PositionedErGroup } from '../../../er/types.ts'
import { calculatePathMidpoint } from '../../../layout/geometry.ts'
import { simplifyPolyline } from '../../../route-contracts.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { DIAGRAM_WORK_LIMITS } from '../../../shared/diagram-limits.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { graphClassNames } from '../../../shared/graph-classes.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from '../../../shared/rectangle.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { Direction, Point } from '../../../types.ts'
import { type ErReach, erSelfLoopReach } from './arches.ts'
import { entityBox, erExteriorRoute, ER_DIRECT_SPAN, erPreferredLabelBounds, erSelfLoop, type Framed, groupBox, rectBoundaryToward, subjectBox } from './geometry.ts'
import { erCharge, erRelationshipBlock, erRelationshipStyle } from './labels.ts'
import { ER_METRICS as M } from './model.ts'
import { erGroupBlock } from './place.ts'
import { addGroup, addRelationship, boxAt, type ErBox, type ErLayout, moveBox, placeBox, routeOf, setCanvas, setRouteOf } from './positioned.ts'

/** A layout's frames, and the routes that depend on them. */
export interface ErFrames {
  /** Whether packing moved a card or frame off the solve. */
  packed: boolean
  /** Padding by frame id: around the members, and below them. */
  framePadding: ReadonlyMap<string, number>
  bottomPadding: ReadonlyMap<string, number>
  /** An ancestor relationship's route in its reserved bottom corridor. */
  corridor(index: number, from: ErBox, to: ErBox): Point[] | undefined
  /** A frame's route to a card inside another frame. */
  entry(entity1: string, entity2: string): Point[] | undefined
}

/** A frame's authored paint, its classes under its `style`, and its border's
 * width. As in Mermaid, `classDef default` styles cards alone. */
function erGroupPaint(diagram: ErDiagram, group: ErDiagram['groups'][number]): Pick<PositionedErGroup, 'inlineStyle' | 'borderWidth'> {
  const inlineStyle: Record<string, string> = {}
  for (const name of graphClassNames(group.className)) Object.assign(inlineStyle, diagram.classDefs.get(name))
  Object.assign(inlineStyle, group.inlineStyle)
  const width = Number.parseFloat(inlineStyle['stroke-width'] ?? '')
  return { ...(Object.keys(inlineStyle).length > 0 ? { inlineStyle } : {}), borderWidth: width >= 0 ? width : 1.5 }
}

function erGroupFace(diagram: ErDiagram, group: ErDiagram['groups'][number], style: ResolvedRenderStyle) {
  const labelBlock = erGroupBlock(resolveLabelContent(group.label, group.labelContent), style)
  return {
    id: group.id, label: group.label, ...(group.labelContent ? { labelContent: group.labelContent } : {}), labelBlock, ...(group.parentId ? { parentId: group.parentId } : {}),
    headerHeight: style.groupHeaderFontSize + 16 + labelBlock.height - labelBlock.lineHeight, ...erGroupPaint(diagram, group),
  }
}

/** Derive and pack the frames around the solved cards. */
export function deriveErFrames(layout: ErLayout, solveRoutes: ReadonlyMap<number, number>, original: (id: string) => ErBox | undefined, blocks: readonly PixelTextBlock[], work: ErGeometryWork): ErFrames {
  const { diagram, style, styleFace } = layout.model
  const interior = erInteriorCorridors(diagram, blocks)
  const framePadding = erFrameInkPadding(diagram, blocks, style, styleFace, work)
  applyErGroupDirections(layout, blocks, work)
  // Frames and sibling packing hold each card's self-relationship arches.
  let loopReach: ReadonlyMap<string, ErReach> = new Map()
  if (diagram.relationships.some(rel => erSelfLoop(layout, rel))) loopReach = erSelfLoopReach(layout, solveRoutes, original, blocks, work)
  deriveErGroups(layout, interior.padding, framePadding, loopReach)
  const packed = separateErCompounds(layout, blocks, interior.padding, interior.exits, 20, work, framePadding, loopReach)
  return {
    packed, framePadding, bottomPadding: interior.padding,
    corridor: (index, from, to) => { const lane = interior.lanes.get(index); return lane === undefined ? undefined : erInteriorRoute(from, to, lane) },
    entry: (entity1, entity2) => erMemberEntryRoute(layout, entity1, entity2),
  }
}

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

/** A card's box together with its planned self-relationship arches. */
function erOccupied(id: string, entity: ErBox, reach: ReadonlyMap<string, ErReach>): Rectangle {
  const extra = reach.get(id)
  return extra ? rectangleFromSize(entity.x - extra.left, entity.y - extra.top, entity.width + extra.left + extra.right, entity.height + extra.top + extra.bottom) : rectangleFromSize(entity.x, entity.y, entity.width, entity.height)
}

function applyErGroupDirections(layout: ErLayout, relationshipBlocks: readonly PixelTextBlock[], work: ErGeometryWork): void {
  const { diagram, style, styleFace } = layout.model
  for (const group of diagram.groups) {
    if (!group.direction) continue
    const members = group.entityIds.map(id => layout.entityIndex.get(id)).filter((at): at is number => at !== undefined)
    if (members.length < 2) continue
    const horizontal = group.direction === 'LR' || group.direction === 'RL'
    const ordered = group.direction === 'RL' || group.direction === 'BT' ? [...members].reverse() : members
    const ids = new Set(members.map(member => layout.entities[member]!.id))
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
    const originX = Math.min(...members.map(member => entityBox(layout, member).x))
    const originY = Math.min(...members.map(member => entityBox(layout, member).y))
    let cursor = horizontal ? originX : originY
    for (const member of ordered) {
      const row = layout.entityBoxes[member]!, box = boxAt(layout, row)
      if (horizontal) { placeBox(layout, row, cursor, originY, box.width, box.height); cursor += box.width + gap }
      else { placeBox(layout, row, originX, cursor, box.width, box.height); cursor += box.height + gap }
    }
  }
}

/** A child glyph can face any side selected by the producer. Reserve its
 * actual maximum reach plus the enclosing frame stroke, with the old 20px
 * padding as a floor. Group ownership never exempts that foreign frame ink. */
function erFrameInkPadding(diagram: ErDiagram, captions: readonly PixelTextBlock[], style: ResolvedRenderStyle, styleFace: Readonly<InternalStyleFace> | undefined, work: ErGeometryWork): Map<string, number> {
  const parents = new Map([...diagram.entities.map(entity => [entity.id, entity.groupId] as const), ...diagram.groups.map(group => [group.id, group.parentId] as const)])
  const borders = new Map(diagram.groups.map(group => [group.id, erGroupPaint(diagram, group).borderWidth]))
  const padding = new Map<string, number>()
  erCharge(work, parents.size)
  for (const [index, rel] of diagram.relationships.entries()) {
    erCharge(work)
    if (rel.label) {
      const block = captions[index]!
      const corridor = block.width + 16 + style.nodeLineWidth + 2 * (style.lineWidth + .25)
      for (const [ancestor, child] of [[rel.entity1, rel.entity2], [rel.entity2, rel.entity1]]) {
        for (let parent = parents.get(child!), depth = 0; parent !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; parent = parents.get(parent), depth++) {
          erCharge(work)
          if (parent === ancestor) { padding.set(parent, Math.max(padding.get(parent) ?? 20, corridor + borders.get(parent)!)); break }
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
      const guide = bound.right + 2 * radius + 2 * roleWidth + 3 * (style.lineWidth + .25) + 2 + borders.get(parent)! / 2
      padding.set(parent, Math.max(padding.get(parent) ?? 20, guide))
    }
  }
  return padding
}

function deriveErGroups(layout: ErLayout, bottomPadding: ReadonlyMap<string, number>, framePadding: ReadonlyMap<string, number>, loopReach: ReadonlyMap<string, ErReach> = new Map()): void {
  const { diagram, style } = layout.model
  const made: Array<{ group: ErLayout['groups'][number]; box: ErBox }> = []
  for (let k = diagram.groups.length - 1; k >= 0; k--) {
    const group = diagram.groups[k]!
    const members = [
      ...layout.entities.flatMap((entity, at) => entity.groupId === group.id ? [erOccupied(entity.id, entityBox(layout, at), loopReach)] : []),
      ...made.slice(k + 1).filter(child => child.group.parentId === group.id).map(child => child.box),
    ]
    const pad = framePadding.get(group.id) ?? 20
    const face = erGroupFace(diagram, group, style), { labelBlock, headerHeight } = face
    const minX = members.length ? Math.min(...members.map(member => member.x)) - pad : M.padding
    const minY = members.length ? Math.min(...members.map(member => member.y)) - pad - headerHeight : M.padding
    const maxX = Math.max(minX + labelBlock.width + 20, members.length ? Math.max(...members.map(member => member.x + member.width)) + pad : minX + 140)
    const maxY = members.length ? Math.max(...members.map(member => member.y + member.height)) + Math.max(pad, bottomPadding.get(group.id) ?? 0) : minY + 90
    made[k] = {
      group: face,
      box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    }
  }
  for (const { group, box } of made) addGroup(layout, group, box)
}

/** Measured placement reserves entity boxes, not their surrounding frames.
 * Pack only colliding sibling compounds/direct entities, bottom-up, moving
 * each compound as one unit so scoped directions and ownership survive.
 * Each collision advances beyond a previously placed item, bounding a local
 * repair by the number of siblings; no convergence/retry loop is needed. */
function separateErCompounds(layout: ErLayout, relationshipBlocks: readonly PixelTextBlock[], bottomPadding: ReadonlyMap<string, number>, exitPadding: ReadonlyMap<string, number>, siblingGap: number, work: ErGeometryWork, framePadding: ReadonlyMap<string, number> = new Map(), loopReach: ReadonlyMap<string, ErReach> = new Map()): boolean {
  const { diagram, style, styleFace } = layout.model, { entities, groups } = layout
  if (groups.length === 0) return false
  // A group item's box is its drawn frame, which ELK never saw: it keeps
  // every non-member at least the sibling gap away, like a card does.
  // `move` translates the item's members and replaces its box.
  type Item = { box: Rectangle; ids: Set<string>; move: (dx: number, dy: number) => void; frame?: true }
  const byId = layout.groupIndex
  const modelById = new Map(diagram.groups.map(group => [group.id, group]))
  // Frame and card indices by parent frame id.
  const children = new Map<string | undefined, number[]>()
  const directEntities = new Map<string | undefined, number[]>()
  for (const [at, group] of groups.entries()) {
    const parent = group.parentId && byId.has(group.parentId) ? group.parentId : undefined
    const siblings = children.get(parent) ?? []
    siblings.push(at)
    children.set(parent, siblings)
  }
  for (const [at, entity] of entities.entries()) {
    const parent = entity.groupId && byId.has(entity.groupId) ? entity.groupId : undefined
    const siblings = directEntities.get(parent) ?? []
    siblings.push(at)
    directEntities.set(parent, siblings)
  }
  const needsSpace = (index: number): boolean => {
    erCharge(work)
    const rel = diagram.relationships[index]!, from = subjectBox(layout, rel.entity1)!, to = subjectBox(layout, rel.entity2)!
    const points = erExteriorRoute(from, to)
    const source = erCardinalityInk(points[0]!, points[1]!, rel.cardinality1, style.lineWidth)
    const target = erCardinalityInk(points.at(-1)!, points.at(-2)!, rel.cardinality2, style.lineWidth)
    if (!source?.length || !target?.length) return true
    const overlaps = (a: Rectangle, b: Rectangle) => { erCharge(work); return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y }
    if (source.some(a => target.some(b => overlaps(a, b)))) return true
    const occupied = (id: string, box: Framed) => rectangleFromEdges(box.x, box.y, box.x + box.width, box.y + (byId.has(id) ? box.header! : box.height))
    if (source.some(piece => overlaps(piece, occupied(rel.entity2, to))) || target.some(piece => overlaps(piece, occupied(rel.entity1, from)))) return true
    if (rel.label) {
      const pill = erLabelPillInk(relationshipBlocks[index]!, calculatePathMidpoint(points))
      if (!pill || overlaps(pill, occupied(rel.entity1, from)) || overlaps(pill, occupied(rel.entity2, to))) return true
    }
    return false
  }
  let changed = false
  const moveGroup = (at: number, dx: number, dy: number): void => {
    const id = groups[at]!.id
    moveBox(layout, layout.groupBoxes[at]!, dx, dy)
    for (const entity of directEntities.get(id) ?? []) moveBox(layout, layout.entityBoxes[entity]!, dx, dy)
    for (const child of children.get(id) ?? []) moveGroup(child, dx, dy)
  }
  const idsWithin = (at: number): Set<string> => new Set([
    groups[at]!.id, ...(directEntities.get(groups[at]!.id) ?? []).map(entity => entities[entity]!.id),
    ...(children.get(groups[at]!.id) ?? []).flatMap(child => [...idsWithin(child)]),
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
        const from = subjectBox(layout, rel.entity1), to = subjectBox(layout, rel.entity2)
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
      const group = byId.get(id)
      if (group !== undefined) return groups[group]!.borderWidth / 2
      const at = layout.entityIndex.get(id)
      return (at === undefined ? style.nodeLineWidth : entities[at]!.borderWidth) / 2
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
    for (const group of childGroups) visit(groups[group]!.id, modelById.get(groups[group]!.id)?.direction ?? direction)
    const members = directEntities.get(parent) ?? []
    const memberById = new Map(members.map(at => [entities[at]!.id, at]))
    const neighbors = new Map(members.map(at => [entities[at]!.id, [] as string[]]))
    for (const rel of diagram.relationships) {
      if (!memberById.has(rel.entity1) || !memberById.has(rel.entity2)) continue
      neighbors.get(rel.entity1)!.push(rel.entity2)
      neighbors.get(rel.entity2)!.push(rel.entity1)
    }
    const seen = new Set<string>()
    const components: Item[] = []
    for (const member of members) {
      const entity = entities[member]!
      if (seen.has(entity.id)) continue
      const component: number[] = []
      const pending = [entity.id]
      while (pending.length) {
        const id = pending.pop()!
        if (seen.has(id)) continue
        seen.add(id)
        component.push(memberById.get(id)!)
        pending.push(...neighbors.get(id)!)
      }
      const occupied = component.map(at => erOccupied(entities[at]!.id, entityBox(layout, at), loopReach))
      const x = Math.min(...occupied.map(member => member.x)), y = Math.min(...occupied.map(member => member.y))
      const item: Item = { box: rectangleFromSize(x, y, Math.max(...occupied.map(member => member.x + member.width)) - x, Math.max(...occupied.map(member => member.y + member.height)) - y), ids: new Set(component.map(at => entities[at]!.id)), move: (dx, dy) => {
        item.box = rectangleFromSize(item.box.x + dx, item.box.y + dy, item.box.width, item.box.height)
        for (const at of component) moveBox(layout, layout.entityBoxes[at]!, dx, dy)
      } }
      components.push(item)
    }
    const items: Item[] = [
      ...components,
      ...childGroups.map(group => {
        const box = groupBox(layout, group)
        const item: Item = { box: rectangleFromSize(box.x, box.y, box.width, box.height), ids: idsWithin(group), move: (dx, dy) => {
          moveGroup(group, dx, dy)
          const moved = groupBox(layout, group)
          item.box = rectangleFromSize(moved.x, moved.y, moved.width, moved.height)
        }, frame: true }
        return item
      }),
    ]
    pack(items, direction)
    if (parent === undefined || items.length === 0) return
    const at = byId.get(parent)!, group = groups[at]!, box = groupBox(layout, at)
    const pad = framePadding.get(group.id) ?? 20
    const minX = Math.min(...items.map(item => item.box.x)) - pad
    const minY = Math.min(...items.map(item => item.box.y)) - pad - group.headerHeight
    const maxX = Math.max(minX + (group.labelBlock?.width ?? erGroupBlock(group.label, style).width) + 20, Math.max(...items.map(item => item.box.x + item.box.width)) + pad)
    const width = maxX - minX
    const height = Math.max(...items.map(item => item.box.y + item.box.height)) + Math.max(pad, bottomPadding.get(group.id) ?? 0) - minY
    if (box.x !== minX || box.y !== minY || box.width !== width || box.height !== height) changed = true
    placeBox(layout, layout.groupBoxes[at]!, minX, minY, width, height)
  }
  visit(undefined, diagram.direction ?? 'LR')
  return changed
}

/** A frame's relationship to a card inside another group meets the card on
 * a face whose way out to its group's wall passes no sibling card, child
 * frame or header: the nearest such face to the frame, or the clipped face
 * when none is open. The obstacle repair then routes the middle. */
function erMemberEntryRoute(layout: ErLayout, entity1: string, entity2: string): Point[] | undefined {
  const { diagram } = layout.model, { entities, groups } = layout
  const groupById = layout.groupIndex
  const frameId = groupById.has(entity1) ? entity1 : groupById.has(entity2) ? entity2 : undefined
  const memberId = frameId === entity1 ? entity2 : entity1
  const cardAt = layout.entityIndex.get(memberId)
  if (!frameId || cardAt === undefined || groupById.has(memberId)) return undefined
  const cardFace = entities[cardAt]!, card = entityBox(layout, cardAt)
  const homeAt = cardFace.groupId === undefined ? undefined : groupById.get(cardFace.groupId)
  if (homeAt === undefined || groups[homeAt]!.id === frameId) return undefined
  const homeFace = groups[homeAt]!, home = groupBox(layout, homeAt)
  const ancestors = new Set<string>()
  for (let at: string | undefined = homeFace.parentId, depth = 0; at !== undefined && depth < DIAGRAM_WORK_LIMITS.nesting; at = groupById.has(at) ? groups[groupById.get(at)!]!.parentId : undefined, depth++) ancestors.add(at)
  if (ancestors.has(frameId)) return undefined
  if (!diagram.groups.some(group => group.id === homeFace.id)) return undefined
  const frame = groupBox(layout, groupById.get(frameId)!)
  const siblings = [
    ...entities.flatMap((entity, at) => entity.id !== cardFace.id && entity.groupId === homeFace.id ? [entityBox(layout, at)] : []),
    ...groups.flatMap((group, at) => group.parentId === homeFace.id ? [groupBox(layout, at)] : []),
    { x: home.x, y: home.y, width: home.width, height: homeFace.headerHeight },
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

/** A diagram of frames alone, which the solve never sees. `settle` is
 * the layout's own route repair. */
export function layoutErGroupsOnly(layout: ErLayout, work: ErGeometryWork, settle: (layout: ErLayout, blocks: readonly PixelTextBlock[], work: ErGeometryWork, framePadding: ReadonlyMap<string, number>, bottomPadding: ReadonlyMap<string, number>) => void): void {
  const { diagram, style, styleFace } = layout.model
  const blocks = diagram.relationships.map(rel => erRelationshipBlock(rel, style, styleFace))
  const interior = erInteriorCorridors(diagram, blocks)
  const framePadding = erFrameInkPadding(diagram, blocks, style, styleFace, work)
  const horizontal = (diagram.direction ?? 'LR') === 'LR' || (diagram.direction ?? 'LR') === 'RL'
  const reverse = diagram.direction === 'RL' || diagram.direction === 'BT'
  const topLevel = diagram.groups.filter(group => !group.parentId)
  const ordered = reverse ? [...topLevel].reverse() : topLevel
  const place = (group: ErDiagram['groups'][number], x: number, y: number): ErBox => {
    const face = erGroupFace(diagram, group, style), { labelBlock, headerHeight } = face
    const row = layout.groupBoxes[addGroup(layout, face, { x, y, width: Math.max(160, labelBlock.width + 20), height: Math.max(100, headerHeight + 20) })]!
    const pad = framePadding.get(group.id) ?? 20
    let cursorX = x + pad
    let cursorY = y + headerHeight + pad
    for (const child of diagram.groups.filter(candidate => candidate.parentId === group.id)) {
      const placed = place(child, cursorX, cursorY), own = boxAt(layout, row)
      placeBox(layout, row, own.x, own.y, Math.max(own.width, placed.x + placed.width - x + pad), Math.max(own.height, placed.y + placed.height - y + Math.max(pad, interior.padding.get(group.id) ?? 0)))
      if (horizontal) cursorX += placed.width + 20
      else cursorY += placed.height + Math.max(20, interior.exits.get(child.id) ?? 0)
    }
    return boxAt(layout, row)
  }
  let cursorX = M.padding
  let cursorY = M.padding
  for (const group of ordered) {
    const placed = place(group, cursorX, cursorY)
    if (horizontal) cursorX += placed.width + 40
    else cursorY += placed.height + 30
  }
  separateErCompounds(layout, blocks, interior.padding, interior.exits, 20, work, framePadding)
  for (const [index, relation] of diagram.relationships.entries()) {
    const from = subjectBox(layout, relation.entity1), to = subjectBox(layout, relation.entity2)
    const points: Point[] = []
    if (from && to && interior.lanes.has(index)) {
      points.push(...erInteriorRoute(from, to, interior.lanes.get(index)!))
    } else if (from && to) {
      points.push(...erExteriorRoute(from, to))
    }
    addRelationship(layout, { entity1: relation.entity1, entity2: relation.entity2, cardinality1: relation.cardinality1, cardinality2: relation.cardinality2, label: relation.label, ...(relation.labelContent ? { labelContent: relation.labelContent } : {}), identifying: relation.identifying }, points)
  }
  settle(layout, blocks, work, framePadding, interior.padding)
  const groups = layout.groupBoxes.map(at => boxAt(layout, at))
  const points = layout.relationships.flatMap((_, index) => routeOf(layout, index))
  const labelBounds = erPreferredLabelBounds(layout, blocks)
  const dx = Math.max(0, M.padding - Math.min(...groups.map(group => group.x), ...points.map(point => point.x)), ...labelBounds.map(box => -box.x0))
  const dy = Math.max(0, M.padding - Math.min(...groups.map(group => group.y), ...points.map(point => point.y)), ...labelBounds.map(box => -box.y0))
  for (const at of layout.groupBoxes) moveBox(layout, at, dx, dy)
  for (const index of layout.relationships.keys()) setRouteOf(layout, index, routeOf(layout, index).map(point => ({ x: point.x + dx, y: point.y + dy })))
  const width = Math.max(...layout.groupBoxes.map(at => layout.slab.boxes.x[at]! + layout.slab.boxes.width[at]! + M.padding), ...points.map(point => point.x + dx + M.padding), ...labelBounds.map(box => box.x1 + dx), 0)
  const height = Math.max(...layout.groupBoxes.map(at => layout.slab.boxes.y[at]! + layout.slab.boxes.height[at]! + M.padding), ...points.map(point => point.y + dy + M.padding), ...labelBounds.map(box => box.y1 + dy), 0)
  setCanvas(layout, width, height)
}
