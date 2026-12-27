// One evaluator for every coordinate rule, shared by the extractor (which
// keeps the first rule that reproduces a drawn value) and the regenerator
// (which writes the value from the rule alone).
import { shapeRoutingProfile } from '../../../shape-outline.ts'
import { pointOnRoutingBoundary } from '../../../shape-boundary-contact.ts'
import type { Axis, Box, CoordRule, PlanFrame, PlanOwner, PlanWall } from './tables.ts'

/** The fixed clearances a wall rule may use: none, half a node stroke, and
 * multiples of the 12 px terminal hook and edge spacing, with or without that
 * half stroke; the 10 px feedback and port gaps; the 16 px end clearance.
 * The vocabulary is closed: a value off it is a residual. */
export const WALL_OFFSETS: readonly number[] = (() => {
  const values = new Set<number>([0, 0.375, 10, 20, 16, 6, 8])
  for (let k = 1; k <= 4; k++) for (const bias of [0, 0.375, -0.375]) values.add(12 * k + bias)
  // A jog level (6 px) beyond the hook stack, outside a group's frame.
  for (let k = 0; k <= 3; k++) values.add(12 * k + 6.375)
  return [...values].sort((a, b) => a - b)
})()
/** Pitches between neighbouring pieces: ELK's edge-node (10) and edge-edge
 * (12) spacing, and twice that. */
export const NEXT_PITCHES: readonly number[] = [10, 12, 20, 24]
export const SLOT_PITCHES: readonly number[] = [10, 12, 20]
/** Caption offsets across its run: on the line, or the 1.3 em text box's
 * optical lift on a horizontal run. */
export const SEAT_ACROSS: readonly number[] = [0, -0.84375]

export function ownerBox(frame: PlanFrame, owner: PlanOwner): Box {
  return owner.kind === 'node' ? frame.nodes[owner.index]!.box : frame.groups[owner.index]!.box
}
export function wallValue(frame: PlanFrame, wall: PlanWall, axis: Axis): number {
  const box = ownerBox(frame, wall.owner)
  if (wall.face === 'title') return box[1] + frame.groups[wall.owner.index]!.header
  return wall.face === 'start' ? box[axis] : box[axis] + box[axis + 2]!
}
export function sideValue(box: Box, side: 'N' | 'E' | 'S' | 'W'): number {
  return side === 'N' ? box[1] : side === 'S' ? box[1] + box[3] : side === 'W' ? box[0] : box[0] + box[2]
}

/** The rule's value on `axis`, or undefined when it does not apply. */
export function evaluateRule(frame: PlanFrame, rule: CoordRule, axis: Axis, values: readonly (number | undefined)[]): number | undefined {
  switch (rule.kind) {
    case 'face': return sideValue(ownerBox(frame, rule.owner), rule.side)
    case 'outline': {
      const along = values[rule.along]
      if (along === undefined) return undefined
      const hit = pointOnRoutingBoundary(shapeRoutingProfile(frame.nodes[rule.owner]!.shape).boundary, rule.side, along, rule.front)
      return hit ? axis === 0 ? hit.x : hit.y : undefined
    }
    case 'center': { const box = ownerBox(frame, rule.owner); return box[axis] + box[axis + 2]! / 2 }
    case 'divide': {
      const box = ownerBox(frame, rule.owner), value = box[axis] + box[axis + 2]! * (rule.slot + 1) / (rule.slots + 1)
      return rule.snap === 0 ? value : Math.round(value * rule.snap) / rule.snap
    }
    case 'pitch': { const box = ownerBox(frame, rule.owner); return box[axis] + box[axis + 2]! / 2 + (rule.slot - (rule.slots - 1) / 2) * rule.pitch }
    case 'mid': { const a = values[rule.a], b = values[rule.b]; return a === undefined || b === undefined ? undefined : (a + b) / 2 }
    case 'overlap': {
      const a = ownerBox(frame, rule.a), b = ownerBox(frame, rule.b)
      return (Math.max(a[axis], b[axis]) + Math.min(a[axis] + a[axis + 2]!, b[axis] + b[axis + 2]!)) / 2
    }
    case 'wall': {
      const label = rule.caption ? frame.edges[rule.caption.edge]!.label : undefined
      return wallValue(frame, rule.wall, axis) + rule.offset + (rule.caption && label ? rule.caption.sign * label[axis] / 2 : 0)
    }
    case 'between': return (wallValue(frame, rule.lo, axis) + wallValue(frame, rule.hi, axis)) / 2
    case 'origin': return frame.padding
    case 'same': return values[rule.coord]
    case 'next': { const base = values[rule.coord]; return base === undefined ? undefined : base + rule.offset }
    case 'residual': return rule.value
  }
}
export function ruleInputs(rule: CoordRule): readonly number[] {
  return rule.kind === 'outline' ? [rule.along] : rule.kind === 'mid' ? [rule.a, rule.b] : rule.kind === 'same' || rule.kind === 'next' ? [rule.coord] : []
}

/** The nearest wall on each side of `value` on `axis`, among the boxes and
 * title bands whose extent on the other axis meets the open span. */
export function channelWalls(frame: PlanFrame, axis: Axis, value: number, span: readonly [number, number]): { lo?: PlanWall; hi?: PlanWall } {
  const other = (1 - axis) as Axis, s1 = Math.min(span[0], span[1]), s2 = Math.max(span[0], span[1])
  const meets = (box: Box) => { const b1 = box[other], b2 = box[other] + box[other + 2]!; return s1 === s2 ? b1 <= s1 && b2 >= s1 : b1 < s2 && b2 > s1 }
  let lo: { wall: PlanWall; at: number } | undefined, hi: { wall: PlanWall; at: number } | undefined
  const offer = (wall: PlanWall) => {
    const at = wallValue(frame, wall, axis)
    if (at <= value && (!lo || at > lo.at)) lo = { wall, at }
    if (at >= value && (!hi || at < hi.at)) hi = { wall, at }
  }
  frame.nodes.forEach((node, index) => { if (meets(node.box)) for (const face of ['start', 'end'] as const) offer({ owner: { kind: 'node', index }, face }) })
  frame.groups.forEach((group, index) => {
    if (!meets(group.box)) return
    for (const face of ['start', 'end'] as const) offer({ owner: { kind: 'group', index }, face })
    if (axis === 1 && group.header > 0) offer({ owner: { kind: 'group', index }, face: 'title' })
  })
  return { ...(lo ? { lo: lo.wall } : {}), ...(hi ? { hi: hi.wall } : {}) }
}
