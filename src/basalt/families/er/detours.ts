/** A new er route for a relationship that the solve's or a rebuilt route cannot
 * serve. The lazy browser build loads it on demand (detours.lazy.ts). */
import { erCardinalityInk, type ErGeometryWork } from '../../../er/cardinality-geometry.ts'
import { ErRouteGeometryError } from '../../../er/errors.ts'
import type { PositionedErRelationship } from '../../../er/types.ts'
import { rerouteEdgesThroughNodes } from '../../../layout/passes/obstacle-routing.ts'
import { simplifyPolyline } from '../../../route-contracts.ts'
import { segmentThroughShape } from '../../../shape-footprint-crossing.ts'
import { generatedIds } from '../../../shared/generated-identity.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import type { Point, PositionedEdge, PositionedNode } from '../../../types.ts'
import { entityBox, erSimpleRoute, groupBox } from './geometry.ts'
import { erCharge, erRelationshipStyle } from './labels.ts'
import { type ErLayout, setAnchor, setRouteOf } from './positioned.ts'

/** Replace a relationship's route that crosses an unrelated card or a group
 * header, or leaves a glyph or caption no room: a route to a group frame, or
 * one rebuilt after packing moved only one of its ends. */
export function detourErRoute(layout: ErLayout, blocks: readonly PixelTextBlock[], work: ErGeometryWork, index: number, route: Point[], admit?: (index: number, points: Point[]) => boolean): void {
  const { style, styleFace } = layout.model, { entities, groups, relationships } = layout, rel = relationships[index]!
  let points = route
  const [start, end] = [points[0]!, points.at(-1)!]
  const glyphLineWidth = style.lineWidth
  const generated = generatedIds([...entities.map(entity => entity.id), ...groups.map(group => group.id)])
  const groupIds = new Set(groups.map(group => group.id)), entityIds = new Map<string, string>(), headerIds = new Map<string, string>()
  const obstacles: PositionedNode[] = [
    ...entities.map((entity, at) => {
      const id = generated(`er-entity:${entity.id}`, ['er', 'entity', entity.id]); entityIds.set(id, entity.id)
      const authored = Number.parseFloat(entity.inlineStyle?.['stroke-width'] ?? '')
      const half = (Number.isFinite(authored) && authored > 0 ? authored : style.nodeLineWidth) / 2, box = entityBox(layout, at)
      return { ...entity, id, x: box.x - half, y: box.y - half, width: box.width + 2 * half, height: box.height + 2 * half, shape: 'rectangle' as const }
    }),
    ...groups.map((group, at) => { const id = generated(`er-header:${group.id}`, ['er', 'header', group.id]); headerIds.set(id, group.id); return { ...group, ...groupBox(layout, at), id, height: group.headerHeight, shape: 'rectangle' as const } }),
  ]
  const charge = (count: number) => erCharge(work, count)
  const roleStyle = erRelationshipStyle(rel, styleFace)
  // A clear sharp polyline can still cut a card when its corners are rounded.
  // Both producers reserve their actual rendered bend/stroke envelope.
  const clearance = (roleStyle?.bendRadius ?? style.edgeBendRadius) + 2 * (roleStyle?.lineWidth ?? style.lineWidth)
  const physical = obstacles.filter(node => { const id = entityIds.get(node.id); return id === undefined || groupIds.has(id) || id !== rel.entity1 && id !== rel.entity2 })
    .map(node => clearance && headerIds.get(node.id) !== rel.entity1 && headerIds.get(node.id) !== rel.entity2
      ? { ...node, x: node.x - clearance, y: node.y - clearance, width: node.width + 2 * clearance, height: node.height + 2 * clearance } : node)
  const blocked = (points: Point[]) => points.slice(1).some((point, i) => physical.some(node => { charge(1); return segmentThroughShape(points[i]!, point, node) }))
  // A replacement route does not preserve the producer's reserved segment.
  setAnchor(layout, index, 'preferred', undefined)
  // Keep actual cardinality-bearing face contacts; shared routing owns only
  // the middle beyond each complete emitted glyph and rounded terminal.
  const next = points.find(point => point.x !== start.x || point.y !== start.y)!, previous = [...points].reverse().find(point => point.x !== end.x || point.y !== end.y)!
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
  const edge: PositionedEdge = { source: from.id, target: to.id, style: 'solid', hasArrowStart: false, hasArrowEnd: false, points: [{ x: from.x, y: from.y }, ...points.slice(1, -1), { x: to.x, y: to.y }] }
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
    return erSimpleRoute(points, work) && (!admit || admit(index, points))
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
  points = simplifyPolyline([start, ...edge.points, end])
  setRouteOf(layout, index, points)
  if (blocked(points)) throw new ErRouteGeometryError(rel.entity1, rel.entity2)
}
