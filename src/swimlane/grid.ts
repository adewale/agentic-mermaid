import type { RouterDirection } from '../layout/orthogonal-router.ts'
import type { Direction, MermaidEdge, MermaidGraph, MermaidSubgraph } from '../types.ts'
import type { ResolvedLayoutHints } from '../layout/layout-hints.ts'
import type { SwimlanePartition } from './model.ts'

/** What Swimlane places along the flow: a task, or a group nested in a lane
 * that holds no task (drawn as a box of its own). A task inside nested groups
 * is a cell of its own lane, so it takes a step on the shared axis; its
 * groups' frames span their members (`LaneGrid.nested`). */
export interface LaneCell { readonly id: string; readonly lane: number; readonly index: number; readonly nodes: readonly string[]; readonly group?: MermaidSubgraph }

/** A group nested in a lane that holds tasks: the band of tracks its frame
 * spans across the lane, from `track` for `tracks`, its nesting depth below
 * the lane (0 for a lane's own group) and every task it holds. */
export interface NestedGroup { readonly group: MermaidSubgraph; readonly lane: number; readonly depth: number; readonly cells: readonly LaneCell[]; readonly track: number; readonly tracks: number }

/** Each cell's step along the authored flow (its rank) and its track across
 * its lane. Every lane is one band of tracks; ranks are shared by all lanes,
 * so a step drawn later in the process is never drawn earlier in another
 * lane. */
export interface LaneGrid {
  readonly cells: readonly LaneCell[]
  readonly cellOf: ReadonlyMap<string, LaneCell>
  readonly rank: ReadonlyMap<LaneCell, number>
  readonly track: ReadonlyMap<LaneCell, number>
  /** Tracks per lane (at least one). */
  readonly tracks: readonly number[]
  readonly ranks: number
  /** Groups nested in lanes that hold tasks, each before the groups inside it. */
  readonly nested: readonly NestedGroup[]
  /** The cells at a lane and rank, in track order. */
  at(lane: number, rank: number): readonly LaneCell[]
  /** The source cell of a straight hand-off crossing this lane at this rank. */
  crossedBy(lane: number, rank: number): LaneCell | undefined
  /** The cells joined to this one by hand-offs straight across lanes at one rank. */
  straight(cell: LaneCell): readonly LaneCell[]
  /** Whether an authored hand-off runs from one cell to the other. */
  linked(from: LaneCell, to: LaneCell): boolean
}

type GroupTree = { group: MermaidSubgraph; lane: number; nodes: string[]; children: GroupTree[] }

/** The groups nested in each lane with the tasks each holds directly, and
 * which groups hold any task. */
function laneGroups(graph: MermaidGraph, lanes: readonly SwimlanePartition[]): { tree: GroupTree[]; holding: Set<string> } {
  const claimed = new Set<string>(), holding = new Set<string>()
  const build = (group: MermaidSubgraph, lane: number): GroupTree => {
    const nodes = group.nodeIds.filter(id => graph.nodes.has(id) && !claimed.has(id))
    nodes.forEach(id => claimed.add(id))
    const children = group.children.map(child => build(child, lane))
    if (nodes.length || children.some(child => holding.has(child.group.id))) holding.add(group.id)
    return { group, lane, nodes, children }
  }
  return { tree: lanes.flatMap((lane, index) => (lane.source?.children ?? []).map(group => build(group, index))), holding }
}

/** Cells in authored order: each task of a lane, wherever it is nested, then
 * each group nested in a lane or a group that holds no task (a box of its
 * own). */
function laneCells(graph: MermaidGraph, lanes: readonly SwimlanePartition[], tree: readonly GroupTree[], holding: ReadonlySet<string>): { cells: LaneCell[]; cellOf: Map<string, LaneCell> } {
  const laneOf = new Map<string, number>()
  lanes.forEach((lane, index) => { for (const id of lane.nodes) laneOf.set(id, index) })
  const cells: LaneCell[] = [], cellOf = new Map<string, LaneCell>()
  const add = (id: string, lane: number, nodes: string[], group?: MermaidSubgraph): void => {
    const cell = { id, lane, index: cells.length, nodes, ...(group ? { group } : {}) }
    cells.push(cell); cellOf.set(id, cell)
  }
  for (const id of graph.nodes.keys()) {
    const lane = laneOf.get(id)
    if (lane !== undefined) add(id, lane, [id])
  }
  const empty = (node: GroupTree): void => { if (holding.has(node.group.id)) node.children.forEach(empty); else add(node.group.id, node.lane, [], node.group) }
  tree.forEach(empty)
  return { cells, cellOf }
}

/** Gives each group nested in a lane a band of tracks of its own. Its members
 * keep their steps; where the steps of two groups, or of a group and a task
 * beside it, overlap, the later (by track, then authored order) takes the
 * first band clear of the earlier, so no frame holds a task or frame it does
 * not own. Lanes without nested groups keep their tracks. */
function nestTracks(tree: readonly GroupTree[], holding: ReadonlySet<string>, cells: readonly LaneCell[], cellOf: ReadonlyMap<string, LaneCell>, rank: ReadonlyMap<LaneCell, number>, track: Map<LaneCell, number>): NestedGroup[] {
  type Unit = { cell?: LaneCell; group?: MermaidSubgraph; children: Unit[]; from: number; to: number; tracks: number; order: number; base: number }
  const leaf = (cell: LaneCell): Unit => ({ cell, children: [], from: rank.get(cell)!, to: rank.get(cell)!, tracks: 1, order: track.get(cell)! * 1e6 + cell.index, base: 0 })
  const arrange = (unit: Unit): Unit => {
    const placed: Unit[] = []
    for (const child of [...unit.children].sort((p, q) => p.order - q.order)) {
      let base = 0
      while (placed.some(other => other.from <= child.to && child.from <= other.to && other.base < base + child.tracks && base < other.base + other.tracks)) base++
      child.base = base
      placed.push(child)
    }
    unit.from = Math.min(...unit.children.map(child => child.from)); unit.to = Math.max(...unit.children.map(child => child.to))
    unit.tracks = Math.max(1, ...unit.children.map(child => child.base + child.tracks)); unit.order = Math.min(...unit.children.map(child => child.order))
    return unit
  }
  const unitOf = (node: GroupTree): Unit | undefined => holding.has(node.group.id)
    ? arrange({ group: node.group, children: [...node.nodes.flatMap(id => cellOf.has(id) ? [leaf(cellOf.get(id)!)] : []), ...node.children.map(child => unitOf(child) ?? leaf(cellOf.get(child.group.id)!))], from: 0, to: 0, tracks: 0, order: 0, base: 0 })
    : undefined
  const byLane = new Map<number, Unit[]>()
  for (const node of tree) { const unit = unitOf(node); if (unit) byLane.set(node.lane, [...byLane.get(node.lane) ?? [], unit]) }
  const nested: NestedGroup[] = []
  for (const [lane, groups] of byLane) {
    const inGroup = new Set<LaneCell>()
    const mark = (unit: Unit): void => { if (unit.cell) inGroup.add(unit.cell); unit.children.forEach(mark) }
    groups.forEach(mark)
    const root = arrange({ children: [...groups, ...cells.filter(cell => cell.lane === lane && !inGroup.has(cell)).map(leaf)], from: 0, to: 0, tracks: 0, order: 0, base: 0 })
    const assign = (unit: Unit, offset: number, depth: number): LaneCell[] => {
      const at = offset + unit.base
      if (unit.cell) { track.set(unit.cell, at); return [unit.cell] }
      const entry = unit.group ? { group: unit.group, lane, depth, cells: [] as LaneCell[], track: at, tracks: unit.tracks } : undefined
      if (entry) nested.push(entry)
      const members = unit.children.flatMap(child => assign(child, at, unit.group ? depth + 1 : depth))
      if (entry) entry.cells.push(...members)
      return members
    }
    assign(root, 0, 0)
  }
  return nested
}

/** Ranks the cells along the flow, lane by lane. A step inside one lane takes
 * the next rank; a hand-off to another lane may stay at the same rank, so it
 * is drawn straight across the lanes between, whose cell at that rank it
 * reserves. A lane holds one task per rank, so independent tasks follow each
 * other along it, except a task that continues its own lane's flow from the
 * previous rank: it may share that rank on a further track, as a branch. */
export function swimlaneGrid(graph: MermaidGraph, lanes: readonly SwimlanePartition[], hints?: ResolvedLayoutHints): LaneGrid {
  const { tree, holding } = laneGroups(graph, lanes)
  const { cells, cellOf } = laneCells(graph, lanes, tree, holding)
  // Links between distinct cells, in authored order.
  const links: { from: LaneCell; to: LaneCell; edge: MermaidEdge }[] = []
  for (const edge of graph.edges) {
    const from = cellOf.get(edge.source), to = cellOf.get(edge.target)
    if (from && to && from !== to) links.push({ from, to, edge })
  }
  // Break cycles depth first in authored order: a link back to a cell still
  // on the path is ranked as if reversed.
  const out = new Map<LaneCell, typeof links>()
  for (const link of links) { const list = out.get(link.from) ?? []; list.push(link); out.set(link.from, list) }
  const state = new Map<LaneCell, 1 | 2>(), reversed = new Set<(typeof links)[number]>()
  for (const root of cells) {
    if (state.has(root)) continue
    const stack: { cell: LaneCell; next: number }[] = [{ cell: root, next: 0 }]
    state.set(root, 1)
    while (stack.length) {
      const top = stack.at(-1)!, list = out.get(top.cell) ?? []
      if (top.next >= list.length) { state.set(top.cell, 2); stack.pop(); continue }
      const link = list[top.next++]!, seen = state.get(link.to)
      if (seen === 1) reversed.add(link)
      else if (!seen) { state.set(link.to, 1); stack.push({ cell: link.to, next: 0 }) }
    }
  }
  const preds = new Map<LaneCell, { cell: LaneCell; weight: number }[]>(), succs = new Map<LaneCell, LaneCell[]>()
  for (const link of links) {
    const [from, to] = reversed.has(link) ? [link.to, link.from] : [link.from, link.to]
    const length = link.edge.length ?? 1, weight = from.lane === to.lane ? Math.max(1, length) : Math.max(0, length - 1)
    const list = preds.get(to) ?? []; list.push({ cell: from, weight }); preds.set(to, list)
    const next = succs.get(from) ?? []; next.push(to); succs.set(from, next)
  }
  const rank = new Map<LaneCell, number>(), track = new Map<LaneCell, number>(), occupied = new Map<string, LaneCell[]>(), crossed = new Map<string, LaneCell>(), pinned = new Set<string>()
  const straightTo = new Map<LaneCell, LaneCell[]>(), authored = new Set(links.map(link => `${link.from.index}:${link.to.index}`))
  const key = (lane: number, at: number) => `${lane}:${at}`
  const nextFree = lanes.map(() => 0)
  // The grid as placed so far.
  let nested: NestedGroup[] = []
  const gridView = (): LaneGrid => {
    const tracks = lanes.map(() => 1)
    let ranks = 0
    for (const [cell, at] of rank) {
      tracks[cell.lane] = Math.max(tracks[cell.lane]!, track.get(cell)! + 1)
      ranks = Math.max(ranks, at + 1)
    }
    return {
      cells, cellOf, rank, track, tracks, ranks, nested,
      straight: cell => straightTo.get(cell) ?? [],
      linked: (from, to) => authored.has(`${from.index}:${to.index}`),
      at: (lane, at) => occupied.get(key(lane, at)) ?? [],
      crossedBy: (lane, at) => crossed.get(key(lane, at)),
    }
  }
  // Layout hints: a hinted partition places a cell after every cell of a
  // lower partition, and an adjacent list takes consecutive places in the
  // authored order.
  const partition = new Map(cells.map(cell => [cell, Math.max(0, ...[cell.id, ...cell.nodes].map(id => hints?.ranks.get(id) ?? 0))]))
  const order = [...cells]
  for (const list of hints?.adjacent ?? []) {
    const listed = [...new Set(list.flatMap(id => cellOf.get(id) ?? []))]
    if (listed.length < 2) continue
    for (const cell of listed.slice(1)) order.splice(order.indexOf(cell), 1)
    order.splice(order.indexOf(listed[0]!) + 1, 0, ...listed.slice(1))
  }
  const position = new Map(order.map((cell, index) => [cell, index]))
  const earlier = (p: LaneCell, q: LaneCell) => partition.get(p)! - partition.get(q)! || position.get(p)! - position.get(q)!
  // Topological order, earliest (hinted, then authored) cell first among
  // those ready.
  const waiting = new Map(cells.map(cell => [cell, preds.get(cell)?.length ?? 0]))
  const ready = cells.filter(cell => !waiting.get(cell)).sort(earlier)
  while (ready.length) {
    const cell = ready.shift()!
    const before = preds.get(cell) ?? []
    let base = 0
    for (const [other, at] of rank) if (partition.get(other)! < partition.get(cell)!) base = Math.max(base, at + 1)
    for (const { cell: pred, weight } of before) base = Math.max(base, rank.get(pred)! + weight)
    const continued = before.find(({ cell: pred, weight }) => pred.lane === cell.lane && weight >= 1 && rank.get(pred)! + weight === base)?.cell, continues = continued !== undefined
    // The straight hand-offs a rank gives the cell, or undefined where the
    // cell cannot take that rank.
    const admits = (at: number): typeof before | undefined => {
      const here = key(cell.lane, at), taken = occupied.get(here)
      if (crossed.has(here) || (taken && (!continues || pinned.has(here)))) return undefined
      // Hand-offs that would run straight across the lanes between.
      const straight = before.filter(({ cell: pred }) => pred.lane !== cell.lane && rank.get(pred) === at)
      if (straight.length && taken) return undefined
      return straight.every(({ cell: pred }) => {
        if ((occupied.get(key(pred.lane, at))?.length ?? 0) > 1) return false
        const [lo, hi] = pred.lane < cell.lane ? [pred.lane, cell.lane] : [cell.lane, pred.lane]
        for (let lane = lo + 1; lane < hi; lane++) if (occupied.has(key(lane, at)) || crossed.has(key(lane, at))) return false
        return true
      }) ? straight : undefined
    }
    const place = (at: number): void => {
      rank.set(cell, at)
      // A task continuing its lane's flow keeps its predecessor's track where
      // that is free at its rank, else takes the first free track.
      const list = occupied.get(key(cell.lane, at)) ?? [], used = new Set(list.map(other => track.get(other)!))
      let index = continued && !used.has(track.get(continued)!) ? track.get(continued)! : 0
      while (used.has(index)) index++
      track.set(cell, index)
      list.push(cell); list.sort((p, q) => track.get(p)! - track.get(q)!); occupied.set(key(cell.lane, at), list)
    }
    let at = continues ? base : Math.max(base, nextFree[cell.lane]!)
    while (!admits(at)) at++
    // A task entered from other lanes moves on a rank or two where that lets
    // each of those hand-offs run straight, or turn once clear of every other
    // task, instead of winding between the ranks.
    const handoffs = before.filter(({ cell: pred }) => pred.lane !== cell.lane)
    if (!continues && handoffs.length) {
      const clean = (candidate: number): boolean => {
        const straight = admits(candidate)
        if (!straight) return false
        place(candidate)
        const view = gridView()
        const ok = handoffs.every(({ cell: pred }) => straight.some(({ cell: other }) => other === pred) || turnsOnce(view, pred, cell))
        occupied.get(key(cell.lane, candidate))!.splice(occupied.get(key(cell.lane, candidate))!.indexOf(cell), 1)
        if (!occupied.get(key(cell.lane, candidate))!.length) occupied.delete(key(cell.lane, candidate))
        rank.delete(cell); track.delete(cell)
        return ok
      }
      for (let candidate = at; candidate <= at + 2; candidate++) if (clean(candidate)) { at = candidate; break }
    }
    for (const { cell: pred } of admits(at)!) {
      pinned.add(key(pred.lane, at)); pinned.add(key(cell.lane, at)); straightTo.set(cell, [...straightTo.get(cell) ?? [], pred]); straightTo.set(pred, [...straightTo.get(pred) ?? [], cell])
      const [lo, hi] = pred.lane < cell.lane ? [pred.lane, cell.lane] : [cell.lane, pred.lane]
      for (let lane = lo + 1; lane < hi; lane++) crossed.set(key(lane, at), pred)
    }
    place(at)
    nextFree[cell.lane] = Math.max(nextFree[cell.lane]!, at + 1)
    for (const next of succs.get(cell) ?? []) {
      const left = waiting.get(next)! - 1
      waiting.set(next, left)
      if (!left) {
        let index = ready.findIndex(other => earlier(other, next) > 0)
        if (index < 0) index = ready.length
        ready.splice(index, 0, next)
      }
    }
  }
  nested = nestTracks(tree, holding, cells, cellOf, rank, track)
  // Bands move tasks across their lanes: keep each rank's cells in track order.
  if (nested.length) for (const list of occupied.values()) list.sort((p, q) => track.get(p)! - track.get(q)!)
  return gridView()
}

/** The faces a hand-off leaves and enters by. Along one lane a route follows
 * the flow, or returns along the lane's leading side. Across lanes a route at
 * one rank runs straight; otherwise it turns once, crossing the lanes at
 * whichever end's rank leaves it clear of every other cell, and else runs
 * between the ranks. */
export function gridPortSides(grid: LaneGrid, source: string, target: string, direction: Direction): { source: RouterDirection; target: RouterDirection } | undefined {
  const s = grid.cellOf.get(source), t = grid.cellOf.get(target)
  if (!s || !t || s === t) return undefined
  const horizontal = direction === 'LR' || direction === 'RL'
  const ahead: RouterDirection = direction === 'RL' ? 'W' : direction === 'BT' ? 'N' : horizontal ? 'E' : 'S'
  const behind = OPPOSITE[ahead]
  const rs = grid.rank.get(s)!, rt = grid.rank.get(t)!
  if (s.lane === t.lane) {
    const ts = grid.track.get(s)!, tt = grid.track.get(t)!
    if (rs === rt) { const down: RouterDirection = horizontal ? 'S' : 'E'; return tt > ts ? { source: down, target: OPPOSITE[down] } : { source: OPPOSITE[down], target: down } }
    if (rt > rs) return { source: ahead, target: behind }
    const lead: RouterDirection = horizontal ? 'N' : 'W'
    return { source: lead, target: lead }
  }
  const toward: RouterDirection = horizontal ? (t.lane > s.lane ? 'S' : 'N') : (t.lane > s.lane ? 'E' : 'W')
  if (rs === rt) return { source: toward, target: OPPOSITE[toward] }
  const forward = rt > rs, turn = turning(grid, s, t)
  if (turn === 'across') return { source: toward, target: forward ? behind : ahead }
  if (turn === 'along') return { source: forward ? ahead : behind, target: OPPOSITE[toward] }
  return forward ? { source: ahead, target: behind } : { source: toward, target: OPPOSITE[toward] }
}

/** How a hand-off between cells of different lanes and ranks turns once:
 * crossing the lanes at the source's rank, then along the target's track,
 * unless a straight hand-off arrives at the source's face that way (the route
 * would run back along it); else along the source's track, then across at
 * the target's rank; undefined where neither is clear of every other cell. */
function turning(grid: LaneGrid, s: LaneCell, t: LaneCell): 'across' | 'along' | undefined {
  const rs = grid.rank.get(s)!, rt = grid.rank.get(t)!
  const meets = grid.straight(s).some(other => (other.lane > s.lane) === (t.lane > s.lane) && !grid.linked(s, other))
  if (!meets && crosses(grid, s, t, rs) && runs(grid, t, rs, rt)) return 'across'
  if (runs(grid, s, rs, rt) && crosses(grid, s, t, rt, true)) return 'along'
  return undefined
}

function turnsOnce(grid: LaneGrid, s: LaneCell, t: LaneCell): boolean {
  return grid.rank.get(s) !== grid.rank.get(t) && turning(grid, s, t) !== undefined
}

const OPPOSITE: Record<RouterDirection, RouterDirection> = { E: 'W', W: 'E', N: 'S', S: 'N' }

/** Whether a run across the lanes at rank `at`, from cell `s`'s track to cell
 * `t`'s, meets no other cell or straight hand-off. `atTarget` says the run
 * starts on the source's track at the target's rank. */
function crosses(grid: LaneGrid, s: LaneCell, t: LaneCell, at: number, atTarget = false): boolean {
  const down = t.lane > s.lane
  const others = (lane: number, from: number, to: number, except: readonly LaneCell[]) => grid.at(lane, at).some(cell => {
    const index = grid.track.get(cell)!
    return !except.includes(cell) && index >= Math.min(from, to) && index <= Math.max(from, to)
  })
  const ts = grid.track.get(s)!, tt = grid.track.get(t)!
  // In the source lane, from the source's track to the lane's edge.
  if (others(s.lane, ts, down ? grid.tracks[s.lane]! - 1 : 0, atTarget ? [] : [s])) return false
  // In the target lane, from its edge to the target's track.
  if (others(t.lane, down ? 0 : grid.tracks[t.lane]! - 1, tt, atTarget ? [t] : [])) return false
  for (let lane = Math.min(s.lane, t.lane) + 1; lane < Math.max(s.lane, t.lane); lane++) {
    const by = grid.crossedBy(lane, at)
    if (grid.at(lane, at).length || (by && by !== s)) return false
  }
  return true
}

/** Whether cell `c`'s track in its lane is clear strictly between ranks `a` and `b`. */
function runs(grid: LaneGrid, c: LaneCell, a: number, b: number): boolean {
  const index = grid.track.get(c)!
  for (let at = Math.min(a, b) + 1; at < Math.max(a, b); at++) {
    if (grid.at(c.lane, at).some(cell => grid.track.get(cell) === index) || grid.crossedBy(c.lane, at)) return false
  }
  return true
}
