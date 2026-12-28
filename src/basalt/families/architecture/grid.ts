import type { ArchitectureChildRef, ArchitectureDiagram, ArchitectureEndpoint, ArchitectureSide } from '../../../architecture/types.ts'
import type { ArchitectureLayoutMetrics } from '../../../architecture/config.ts'
import { ARCHITECTURE_GROUP_ICON_TITLE_OFFSET } from '../../../architecture/config.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { ArchitectureLayout } from './positioned.ts'
import type { ArchitecturePlacedGroup, ArchitecturePlacedNode, ArchitecturePlacement } from './place.ts'
import { GROUP_EDGE_PAD, EMPTY_GROUP_BODY } from './shared.ts'
import { SPREAD_CONTACT_MARGIN, SPREAD_CONTACT_PITCH } from './route.ts'

type Box = {
  id: string
  x: number
  y: number
  width: number
  height: number
  children?: Box[]
  header?: number
  exit?: number
  exitX?: number
  // Offsets from the top left to descendant ports. An outer edge can
  // align with a member inside an already sized block.
  ports?: Map<string, { x: number; y: number }>
}
interface Arc { to: number; dx: number; dy: number }
interface Link { a: number; b: number; from: ArchitectureEndpoint; to: ArchitectureEndpoint }
const dx: Record<ArchitectureSide, number> = { R: 1, L: -1, T: 0, B: 0 }
const dy: Record<ArchitectureSide, number> = { R: 0, L: 0, T: -1, B: 1 }

function median(values: number[], fallback: number): number {
  if (!values.length) return fallback
  values.sort((a, b) => a - b)
  return values[(values.length - 1) >> 1]!
}

/** Place whole sibling blocks on integer tracks, then expand each track
 * to the measured extents on both sides of the contacts sharing it. */
function pack(boxes: Box[], arcs: Arc[][], links: Link[], spacing: number, lane: number): { width: number; height: number } | undefined {
  if (!boxes.length) return EMPTY_GROUP_BODY
  const count = boxes.length
  const ink = boxes.map(() => ({ x: [] as number[], y: [] as number[] }))
  const ports = boxes.map(() => new Map<ArchitectureSide, number[]>())
  for (const { a, b, from, to } of links) {
    const add = (v: number, other: number, endpoint: ArchitectureEndpoint) => {
      const box = boxes[v]!, { side } = endpoint
      const point = endpoint.boundary === 'item' ? box.ports?.get(endpoint.id) : undefined
      if (point) {
        if (dx[side]) ink[v]!.y.push(point.y)
        else ink[v]!.x.push(point.x)
      }
      const port = ports[v]!, slots = port.get(side)
      if (!slots) port.set(side, [other])
      else if (!slots.includes(other)) slots.push(other)
    }
    if (from.boundary !== 'group' && to.boundary !== 'group') { add(a, b, from); add(b, a, to) }
  }
  let gapX = spacing, gapY = spacing
  // A fan shares one routing corridor. Assign neighbors to tracks around
  // its median before pixel sizing, leaving room for independent elbows.
  for (const { a, b, from, to } of links) {
    const xs = dx[from.side] || -dx[to.side], ys = dy[from.side] || -dy[to.side]
    if (from.boundary === 'group' || to.boundary === 'group') {
      arcs[a]!.push({ to: b, dx: xs, dy: ys })
      arcs[b]!.push({ to: a, dx: -xs, dy: -ys })
      continue
    }
    const ab = ports[a]!.get(from.side)!, ba = ports[b]!.get(to.side)!
    const fan = ab.length >= ba.length ? ab : ba
    const step = fan.indexOf(fan === ab ? b : a) - Math.floor((fan.length - (fan === ba ? 1 : 0)) / 2)
    const across = fan === ab ? step : -step
    if (fan.length > 1 && (boxes[a]!.children || boxes[b]!.children)) {
      if (xs) gapX = Math.max(gapX, lane)
      if (ys) gapY = Math.max(gapY, lane)
    }
    const x = xs || across, y = ys || across
    arcs[a]!.push({ to: b, dx: x, dy: y })
    arcs[b]!.push({ to: a, dx: -x, dy: -y })
  }

  // A facing pair can share its cross-axis track. This forms a bus
  // level for mermaid#5952 while allowing the columns of the six leaves
  // to vary independently. A fan only ties its median neighbor.
  const axis = (field: 'x' | 'y') => {
    const keys = boxes.map((_, index) => index)
    const root = (v: number): number => {
      while (keys[v] !== v) v = keys[v]!
      return v
    }
    const before: [number, number][] = []
    for (const [i, adjacent] of arcs.entries()) for (const arc of adjacent) {
      if (i >= arc.to) continue
      const step = field === 'x' ? arc.dx : arc.dy
      if (!step) keys[root(i)] = root(arc.to)
      else before.push(step > 0 ? [i, arc.to] : [arc.to, i])
    }
    const outgoing: number[][] = boxes.map(() => [])
    const indegree = new Int32Array(count)
    const precede = (a: number, b: number) => {
      outgoing[root(a)]!.push(root(b))
      indegree[root(b)]!++
    }
    for (const [a, b] of before) precede(a, b)
    const solve = () => {
      const waiting = indegree.slice(), ready: number[] = [], tracks = new Int32Array(count)
      for (let i = 0; i < count; i++) if (!waiting[i]) ready.push(i)
      for (let i = 0; i < ready.length; i++) {
        const v = ready[i]!
        for (const next of outgoing[v]!) {
          tracks[next] = Math.max(tracks[next]!, tracks[v]! + 1)
          if (!--waiting[next]!) ready.push(next)
        }
      }
      if (ready.length < count) return false
      for (const [i, box] of boxes.entries()) box[field] = tracks[root(i)]!
      return true
    }
    return { root, precede, solve }
  }
  const columns = axis('x'), rows = axis('y')
  if (!columns.solve() || !rows.solve()) return
  // If two siblings want one cell, separate their independent levels.
  // Each pass permanently orders at least one pair of tied tracks.
  for (let pass = 0; pass < count; pass++) {
    const occupied = new Map<number, number>()
    let collided = false
    for (let v = 0; v < count; v++) {
      const cell = boxes[v]!.y * count + boxes[v]!.x
      const other = occupied.get(cell)
      occupied.set(cell, v)
      if (other === undefined) continue
      const separate = rows.root(v) === rows.root(other) ? columns : rows
      if (separate.root(v) === separate.root(other)) return
      if (separate === rows && (boxes[other]!.exit ?? 0) > (boxes[v]!.exit ?? 0)) separate.precede(v, other)
      else separate.precede(other, v)
      collided = true
    }
    if (!collided) break
    if (pass + 1 === count || !columns.solve() || !rows.solve()) return
  }
  // Move a free sibling to the outer column when it needs a right
  // exit. Its internal constraints are empty and its row stays distinct.
  const last = boxes.reduce((max, box) => Math.max(max, box.x), 0)
  for (const [i, box] of boxes.entries()) {
    if (box.exitX === 1 && !arcs[i]!.length && !boxes.some(other => other.y === box.y && other.x === last)) box.x = last
  }
  for (const { a, b, from, to } of links) {
    const x = boxes[b]!.x - boxes[a]!.x, y = boxes[b]!.y - boxes[a]!.y
    if (x * dx[from.side] + y * dy[from.side] <= 0 || x * dx[to.side] + y * dy[to.side] >= 0) return
  }
  // A group with exclusively left-facing contacts shares its near edge
  // with peers on the track, even when a sibling frame is much wider.
  for (const [i, box] of boxes.entries()) {
    const port = ports[i]!
    if (box.children && port.size === 1 && port.has('L')) ink[i]!.x.push(0)
  }
  const expand = (axis: 'x' | 'y', size: 'width' | 'height', gap: number) => {
    const tracks = new Map<number, { before: number; after: number; at: number }>()
    for (const [i, box] of boxes.entries()) {
      const anchor = median(ink[i]![axis], box[size] / 2)
      const track = tracks.get(box[axis]) ?? { before: 0, after: 0, at: 0 }
      track.before = Math.max(track.before, anchor)
      track.after = Math.max(track.after, box[size] - anchor)
      tracks.set(box[axis], track)
    }
    let cursor = 0
    for (const rank of [...tracks.keys()].sort((a, b) => a - b)) {
      const track = tracks.get(rank)!
      track.at = cursor + track.before
      cursor = track.at + track.after + gap
    }
    for (const [i, box] of boxes.entries()) box[axis] = tracks.get(box[axis])!.at - median(ink[i]![axis], box[size] / 2)
    return cursor - gap
  }
  return { width: expand('x', 'width', gapX), height: expand('y', 'height', gapY) }
}

/** Solve each edge once at its smallest enclosing group. Coordinates stay
 * local until the parent has sized its tracks, including header clearances. */
export function placeArchitectureGrid(
  diagram: ArchitectureDiagram, layout: ArchitectureLayout,
  typography: ArchitectureLayoutMetrics, labels: Map<string, PixelTextBlock>, titles: Map<string, PixelTextBlock>,
  spacing: number, lane: number, padding: number, junction: number,
): ArchitecturePlacement | undefined {
  const groups = new Map(diagram.groups.map(group => [group.id, group]))
  const services = new Map(diagram.services.map(service => [service.id, service]))
  const slots = new Map<string, number>()
  const pairs = new Set<string>()
  for (const edge of diagram.edges) {
    const pair = edge.source.id + ':' + edge.target.id
    if (pairs.has(pair)) return
    pairs.add(pair)
    const { id, side } = edge.target, key = id + ':' + side
    slots.set(key, (slots.get(key) ?? 0) + 1)
  }
  // Junction contacts cannot fan out like the ordered service slots.
  // Keep the ordinary placement when a side has multiple arrivals.
  for (const { id } of diagram.junctions) for (const side of ['T', 'B', 'L', 'R']) {
    if ((slots.get(id + ':' + side) ?? 0) > 1) return
  }
  const level = (children: ArchitectureChildRef[], id?: string): Box | undefined => {
    const blocks: Box[] = [], index = new Map<string, number>()
    for (const child of children) {
      const v = blocks.length
      index.set(child.id, v)
      if (child.kind === 'group') {
        const group = groups.get(child.id)!
        const box = level(group.children, child.id)
        if (!box) return
        blocks.push(box)
        for (const key of box.ports!.keys()) index.set(key, v)
      } else if (child.kind === 'junction') {
        blocks.push({ id: child.id, x: 0, y: 0, width: junction, height: junction })
      } else {
        const label = labels.get(child.id)!, icon = services.get(child.id)!.icon
        const extent = (a: ArchitectureSide, b: ArchitectureSide): number => {
          const n = Math.max(slots.get(child.id + ':' + a) ?? 0, slots.get(child.id + ':' + b) ?? 0)
          return n > 1 ? 2 * SPREAD_CONTACT_MARGIN + (n - 1) * SPREAD_CONTACT_PITCH : 0
        }
        const w = label.width + 2 * typography.servicePaddingX, h = label.height + 2 * typography.servicePaddingY
        blocks.push({ id: child.id, x: 0, y: 0,
          width: Math.max(icon ? Math.max(120, w + 34) : Math.max(60, w), extent('T', 'B')),
          height: Math.max(icon ? Math.max(48, h + 6) : Math.max(36, h), extent('L', 'R')),
        })
      }
    }
    const arcs: Arc[][] = blocks.map(() => []), links: Link[] = []
    for (const alignment of diagram.alignments) {
      const ids = alignment.members.map(key => index.get(key)).filter((v): v is number => v !== undefined)
      const x = alignment.axis === 'row' ? 1 : 0, y = 1 - x
      for (let k = 1; k < ids.length; k++) {
        const a = ids[k - 1]!, b = ids[k]!
        if (a === b) continue
        arcs[a]!.push({ to: b, dx: x, dy: y })
        arcs[b]!.push({ to: a, dx: -x, dy: -y })
      }
    }
    for (const { source, target } of diagram.edges) {
      const a = index.get(source.id), b = index.get(target.id)
      if (a !== undefined && b !== undefined && a !== b) links.push({ a, b, from: source, to: target })
      if (a !== undefined && b === undefined && dx[source.side]) blocks[a]!.exitX = dx[source.side]
      if (b !== undefined && a === undefined && dx[target.side]) blocks[b]!.exitX = dx[target.side]
      if (a !== undefined && b === undefined && dy[source.side]) blocks[a]!.exit = dy[source.side]
      if (b !== undefined && a === undefined && dy[target.side]) blocks[b]!.exit = dy[target.side]
    }
    // A collection of unconnected nested frames has no relative track
    // order. Leave that packing choice to the general graph placement.
    if (children.some(k => k.kind === 'group')) {
      const connected = new Set(links.flatMap(link => [link.a, link.b]))
      // A standalone top-level service can sit above an independent
      // subsystem without determining its internal column positions.
      const standalone = !id && blocks.length === 2 && !connected.size && blocks.some(box => !box.children)
      if (!standalone && blocks.length > 1 && connected.size < blocks.length) return
    }
    const packSize = pack(blocks, arcs, links, spacing, lane)
    if (!packSize) return
    const title = id ? titles.get(id) : undefined
    const header = title ? Math.max(28, Math.ceil(title.height + 12)) : 0
    const labelPad = typography.groupLabelPaddingX ?? 12
    const minWidth = title ? (groups.get(id!)!.icon ? ARCHITECTURE_GROUP_ICON_TITLE_OFFSET : labelPad) + title.width + labelPad : 0
    const pad = title ? GROUP_EDGE_PAD : padding
    const width = Math.max(minWidth, packSize.width + pad * 2)
    const top = title ? header + typography.groupPaddingY : pad
    const ports = new Map<string, { x: number; y: number }>()
    for (const box of blocks) {
      box.x += (width - packSize.width) / 2
      box.y += top
      if (box.ports) for (const [key, p] of box.ports) ports.set(key, { x: box.x + p.x, y: box.y + p.y })
      else ports.set(box.id, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
    }
    return { id: id ?? '', x: 0, y: 0, width, height: top + packSize.height + pad, children: blocks, header, ports }
  }
  const root = level(diagram.rootChildren)
  if (!root) return
  const nodes: ArchitecturePlacedNode[] = []
  const emit = (parent: Box, x: number, y: number): ArchitecturePlacedGroup[] => {
    const groups: ArchitecturePlacedGroup[] = []
    for (const item of parent.children!) {
      const role = item.children ? 'group' : 'node'
      const box = layout.slab.appendBox({ owner: layout.owner(item.id, role), role, ...rectangleFromSize(x + item.x, y + item.y, item.width, item.height) })
      if (item.children) groups.push({ id: item.id, box, headerHeight: item.header, children: emit(item, x + item.x, y + item.y) })
      else nodes.push({ id: item.id, box })
    }
    return groups
  }
  return { width: root.width, height: root.height, nodes, groups: emit(root, 0, 0) }
}
