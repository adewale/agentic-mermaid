import { containerTitleCells } from './container-title.ts'
import type { TerminalBounds } from './terminal-document.ts'
import { TERMINAL_CERTIFICATION_LIMITS as LIMITS } from './terminal-limits.ts'
import { visualWidth } from './width.ts'
import { captionOnlyFootprint, type TerminalBox, type BoxRoute, type BoxText } from './class-like-layout.ts'
interface Frame extends TerminalBox {
  labelLines: string[]
  parentId?: string
}
export const classLinkFooterText = (id: string, href: string): string => `link ${id}: ${href}`
/** The cells of a namespace's header text, where the class renderer paints
 * a plain group's title (container-title.ts). */
export function namespaceHeaderLabel(frame: Frame): TerminalBounds {
  const cells = containerTitleCells('group', frame, frame.labelLines)
  const x = Math.min(...cells.map(cell => cell.x)), y = Math.min(...cells.map(cell => cell.y))
  return { x, y, width: Math.max(...cells.map(cell => cell.x + visualWidth(cell.line))) - x, height: cells.length }
}
const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
/** Validate actual class route geometry before any paint. Only strict
 * perpendicular interior crossings are legal between unrelated authored
 * paths; a namespace's header band (outside its text) and borders are crossed
 * straight through, and only by routes with an endpoint inside it. The
 * members of one bus share its ink and count as one path. */
const proofLimit = Symbol('class route contact proof limit')
function inspectClassRoutes(routes: readonly BoxRoute[], boxes: readonly TerminalBox[], frames: readonly Frame[], parents: ReadonlyMap<string, string>, buses: ReadonlyMap<string, string>): { reason: string; relation: string } | undefined {
  const frameById = new Map(frames.map(frame => [frame.id, frame])),
    headers = new Map(frames.map(frame => [frame.id, namespaceHeaderLabel(frame)])),
    ink = new Map<string, Array<{ path: string; edge: string; mask: number; terminal: boolean }>>(),
    // A bus member's cell, with its directions, was already checked against
    // every card and frame when another member of that bus drew it alike.
    inspected = new Set<string>()
  let work = 0
  const visit = () => {
    if (work >= LIMITS.maxOperations) throw proofLimit
    work++
  }
  const ancestors = (id: string) => {
    const result = new Set<string>()
    let at = parents.get(id)
    while (at) {
      visit()
      if (result.has(at)) throw new Error('Cyclic namespace parent')
      result.add(at)
      at = frameById.get(at)?.parentId
    }
    return result
  }
  // A caption-only card (a lollipop interface) occupies its drawn ink and a
  // cell round it, not its whole packing rectangle.
  const portsOf = new Map<string, Array<BoxRoute['source']>>()
  for (const route of routes) for (const [id, port] of [[route.relation.from, route.source], [route.relation.to, route.target]] as const) portsOf.set(id, [...(portsOf.get(id) ?? []), port])
  const bodies = boxes.map(box => (box.captionOnly ? captionOnlyFootprint(box, portsOf.get(box.id) ?? []) : box))
  for (const route of routes) {
    const relation = route.relation.id,
      bus = buses.get(relation),
      path = bus ?? '\0' + relation,
      permitted = new Set([...ancestors(route.relation.from), ...ancestors(route.relation.to)]),
      seen = new Set<string>()
    for (let index = 0; index < route.points.length; index++) {
      visit()
      const p = route.points[index]!,
        a = route.points[index - 1],
        b = route.points[index + 1],
        key = p.x + ',' + p.y
      if (seen.has(key)) return { reason: 'self-retracing route ' + relation, relation }
      seen.add(key)
      let mask = 0
      for (const q of [a, b]) if (q) mask |= q.x > p.x ? 2 : q.x < p.x ? 8 : q.y > p.y ? 4 : 1
      const terminal = index === 0 || index === route.points.length - 1,
        paths = ink.get(key) ?? []
      let own = paths.find(entry => entry.path === path)
      if (own) {
        own.mask |= mask
        own.terminal ||= terminal
      } else paths.push((own = { path, edge: relation, mask, terminal }))
      ink.set(key, paths)
      const other = paths.filter(entry => entry !== own).at(-1)
      if (other && (paths.length > 2 || own.terminal || other.terminal || !((own.mask === 10 && other.mask === 5) || (own.mask === 5 && other.mask === 10)))) return { reason: 'illegal route contact ' + other.edge + ' / ' + relation, relation }
      if (bus !== undefined) {
        const seenCell = bus + '|' + key + '|' + mask
        if (inspected.has(seenCell)) continue
        inspected.add(seenCell)
      }
      for (const box of bodies) {
        visit()
        if (p.x >= box.x && p.x < box.x + box.width && p.y >= box.y && p.y < box.y + box.height) return { reason: 'card body contact ' + relation, relation }
      }
      for (const frame of frames) {
        visit()
        if (p.x < frame.x || p.x >= frame.x + frame.width || p.y < frame.y || p.y >= frame.y + frame.height) continue
        if (overlap(headers.get(frame.id)!, { x: p.x, y: p.y, width: 1, height: 1 })) return { reason: 'namespace header contact ' + relation, relation }
        const vertical = p.x === frame.x || p.x === frame.x + frame.width - 1,
          horizontal = p.y < frame.y + Math.max(1, frame.labelLines.length) || p.y === frame.y + frame.height - 1
        if (vertical || horizontal) {
          if (!permitted.has(frame.id) || !a || !b || (vertical && horizontal) || (vertical && (a.y !== p.y || b.y !== p.y)) || (horizontal && (a.x !== p.x || b.x !== p.x))) return { reason: 'namespace boundary contact ' + relation, relation }
        }
      }
    }
  }
  // A bus's members share each of its texts, checked once.
  const shared = new Set<BoxText>()
  const labels = routes.flatMap(route => [route.label, route.fromLabel, route.toLabel].filter((text): text is BoxText => !!text && !shared.has(text) && !!shared.add(text)).map(text => ({ text, relation: route.relation.id })))
  for (let i = 0; i < labels.length; i++) {
    const { text: label, relation } = labels[i]!
    for (const box of [...boxes, ...frames.map(frame => ({ x: frame.x, y: frame.y, width: frame.width, height: frame.labelLines.length }))]) {
      visit()
      if (overlap(label, box)) return { reason: 'label geometry contact', relation }
    }
    for (let j = 0; j < i; j++) {
      visit()
      if (overlap(label, labels[j]!.text)) return { reason: 'label overlap', relation }
    }
    for (let y = label.y; y < label.y + label.height; y++)
      for (let x = label.x; x < label.x + label.width; x++) {
        visit()
        if (ink.has(x + ',' + y)) return { reason: 'label shaft contact', relation }
      }
  }
  return undefined
}
export function classRoutesDecision(routes: readonly BoxRoute[], boxes: readonly TerminalBox[], frames: readonly Frame[], parents: ReadonlyMap<string, string>, buses: ReadonlyMap<string, string> = new Map()): { status: 'clear' | 'unknown' } | { status: 'invalid'; reason: string; relation: string } {
  try {
    const issue = inspectClassRoutes(routes, boxes, frames, parents, buses)
    return issue ? { status: 'invalid', ...issue } : { status: 'clear' }
  } catch (error) {
    if (error === proofLimit) return { status: 'unknown' }
    throw error
  }
}
