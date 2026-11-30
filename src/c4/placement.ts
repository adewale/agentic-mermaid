import type { C4Body, C4Direction, C4Diagnostic } from './types.ts'
export interface C4Box { id: string; x: number; y: number; width: number; height: number; headerHeight?: number; container?: boolean; cylinder?: boolean; bottomPadding?: number }
/** A relationship's demand on every gap it runs through: `x` across a gap
 * between columns, `y` across a gap between lines. */
export interface C4Corridor { from: string; to: string; x: number; y: number }
/** `gapX`/`gapY` are each gap's floor. A corridor widens only the gaps its
 * relationship crosses, so one long label does not spread every gap.
 * `header` gives a boundary's header height once its width is known, so a
 * title can take the whole width of a frame its children widened. */
export interface C4PlacementOptions { gapX: number; gapY: number; padding: number; marginX: number; marginY: number; shapesPerRow: number; boundariesPerRow: number; direction: C4Direction; maxWidth?: number; corridors?: readonly C4Corridor[]; header?: (id: string, width: number) => number; seats?: ReadonlyMap<string, number> }
/** A gap between two lines (`across`) or two neighbours in a line, with the
 * region it takes once placed. `seats` gives a gap's width by its key in
 * place of the corridors crossing it: the caller measures where captions
 * actually sit. Corridors still decide which line a child takes. A parent
 * whose children carry direction constraints (a directional relationship
 * or `Lay_*` hint between two of them) has no gaps and ignores `seats`:
 * the constraints, not its lines, place those children. */
export interface C4Gap { key: string; axis: 'x' | 'y'; x0: number; y0: number; x1: number; y1: number }
/** Shared semantic ordering; callers independently supply pixel or cell extents. */
export function placeC4Boxes(body: C4Body, sizes: ReadonlyMap<string, C4Box>, options: C4PlacementOptions): { boxes: Map<string, C4Box>; width: number; height: number; diagnostics: C4Diagnostic[]; gaps: C4Gap[] } {
  const boxes = new Map([...sizes].map(([id, box]) => [id, { ...box }])), diagnostics: C4Diagnostic[] = []
  const lines: Array<{ parent: string | undefined; along: 'x' | 'y'; rows: string[][] }> = []
  const statementOrder = new Map(body.statements.map((statement, index) => [statement.id, index]))
  const all = [...body.boundaries, ...body.elements].sort((a, b) => (statementOrder.get(a.statementId) ?? 0) - (statementOrder.get(b.statementId) ?? 0)), parents = new Map(all.map(item => [item.id, item.parentId]))
  const hints = [...body.layout.hints, ...body.relationships.filter(item => item.direction).map(item => ({ from: item.from, to: item.to, direction: item.direction!, statementId: item.statementId }))]
  const immediate = (id: string, parent: string | undefined): string | undefined => {
    const seen = new Set<string>()
    while (parents.get(id) !== parent) { if (seen.has(id)) return undefined; seen.add(id); const next = parents.get(id); if (!next) return undefined; id = next }
    return id
  }
  const arrange = (parent: string | undefined, visiting: Set<string>, availableWidth?: number): { width: number; height: number } => {
    const children = all.filter(item => item.parentId === parent && boxes.has(item.id))
    for (const child of children) if (boxes.get(child.id)!.container && !visiting.has(child.id)) {
      const next = new Set(visiting); next.add(child.id)
      const size = arrange(child.id, next, availableWidth === undefined ? undefined : Math.max(1, availableWidth - options.padding * 2)), box = boxes.get(child.id)!
      box.width = Math.max(box.width, size.width + options.padding * 2)
      if (options.header) box.headerHeight = options.header(child.id, box.width)
      box.height = Math.max(box.height, size.height + (box.headerHeight ?? 0) + options.padding + Math.max(options.padding, box.bottomPadding ?? 0))
    }
    const direction = options.direction, horizontal = direction === 'LR' || direction === 'RL'
    // Shapes pack in lines of shapesPerRow, then the child boundaries in lines
    // of boundariesPerRow, each kind starting a line of its own: a boundary
    // among the children no longer puts every shape on a line by itself.
    const bands = [
      { members: children.filter(child => !boxes.get(child.id)!.container), perLine: options.shapesPerRow },
      { members: children.filter(child => boxes.get(child.id)!.container), perLine: options.boundariesPerRow },
    ]
    // Lines break where they did with every gap as wide as the widest
    // corridor, so a narrower gap changes spacing, never which line a child
    // takes.
    const corridors = options.corridors ?? [], wide = { x: Math.max(options.gapX, ...corridors.map(c => c.x)), y: Math.max(options.gapY, ...corridors.map(c => c.y)) }
    const slots = new Map<string, { line: number; column: number }>()
    let cursor = 0, line = 0, count = 0
    for (const { members, perLine } of bands) {
      let maxPerRow = perLine
      if (!horizontal && availableWidth !== undefined) {
        const widest = Math.max(1, ...members.map(child => boxes.get(child.id)!.width))
        const columns = Math.max(1, Math.floor((availableWidth + wide.x) / (widest + wide.x)))
        maxPerRow = Math.max(maxPerRow, Math.ceil(members.length / columns))
      }
      if (count && members.length) { line++; cursor = 0; count = 0 }
      for (const child of members) {
        const box = boxes.get(child.id)!
        if (count && (count >= maxPerRow || horizontal && availableWidth !== undefined && cursor + box.width > availableWidth)) { line++; cursor = 0; count = 0 }
        slots.set(child.id, { line, column: count })
        cursor += horizontal ? box.width + wide.x : box.height + wide.y; count++
      }
    }
    // A relationship between two children crosses the gaps between their
    // lines, and in each of their two lines the gaps between their columns,
    // where its run turns between them.
    const along = horizontal ? 'x' : 'y', across = horizontal ? 'y' : 'x'
    const acrossGaps: number[] = [], alongGaps = new Map<string, number>(), seats = options.seats
    const rows: string[][] = []
    for (const child of bands.flatMap(band => band.members)) (rows[slots.get(child.id)!.line] ??= []).push(child.id)
    for (const corridor of corridors) {
      const a = immediate(corridor.from, parent), b = immediate(corridor.to, parent)
      const sa = a && slots.get(a), sb = b && slots.get(b)
      if (!sa || !sb || a === b) continue
      for (let j = Math.min(sa.line, sb.line); j < Math.max(sa.line, sb.line); j++) acrossGaps[j] = Math.max(acrossGaps[j] ?? 0, corridor[across])
      for (const at of new Set([sa.line, sb.line])) for (let k = Math.min(sa.column, sb.column); k < Math.max(sa.column, sb.column); k++) alongGaps.set(`${at}:${k}`, Math.max(alongGaps.get(`${at}:${k}`) ?? 0, corridor[along]))
    }
    // Explicit directional statements constrain separate axes, so mixed left/up
    // relations do not incorrectly reverse semantic arrows or disappear.
    const constraints: Array<{ before: string; after: string; axis: 'x' | 'y'; statementId: string }> = []
    for (const hint of hints) {
      const from = immediate(hint.from, parent), to = immediate(hint.to, parent)
      if (!from || !to || from === to || !boxes.has(from) || !boxes.has(to)) continue
      const axis = hint.direction === 'LR' || hint.direction === 'RL' ? 'x' : 'y'
      const reverse = hint.direction === 'RL' || hint.direction === 'BT'
      const before = reverse ? to : from, after = reverse ? from : to
      const reachable = (start: string, end: string, seen = new Set<string>()): boolean => start === end || (!seen.has(start) && (seen.add(start), constraints.some(c => c.axis === axis && c.before === start && reachable(c.after, end, seen))))
      if (reachable(after, before)) { diagnostics.push({ code: 'C4_LAYOUT_CONFLICT', severity: 'warning', statementId: hint.statementId, message: `Conflicting C4 ${axis === 'x' ? 'horizontal' : 'vertical'} direction for ${hint.from} and ${hint.to}; the earlier constraint is retained.` }); continue }
      constraints.push({ before, after, axis, statementId: hint.statementId })
    }
    // Constrained children stand where their constraints and the
    // non-overlap pass put them, not in the lines a gap lies between: such a
    // parent keeps the corridors and has no gap a caption is seated in.
    if (!constraints.length) lines.push({ parent, along, rows })
    if (seats && !constraints.length) for (let j = 0; j < rows.length; j++) {
      acrossGaps[j] = seats.get(gapKey(parent, 'across', j)) ?? 0
      for (let k = 0; k + 1 < rows[j]!.length; k++) alongGaps.set(`${j}:${k}`, seats.get(gapKey(parent, 'along', j, k)) ?? 0)
    }
    const floor = { x: options.gapX, y: options.gapY }
    let offset = 0, depth = 0, extent = 0, current = 0
    for (const child of bands.flatMap(band => band.members)) {
      const slot = slots.get(child.id)!, box = boxes.get(child.id)!
      for (; current < slot.line; current++) { depth += extent + Math.max(floor[across], acrossGaps[current] ?? 0); extent = 0; offset = 0 }
      box[along] = offset; box[across] = depth
      offset += (along === 'x' ? box.width : box.height) + Math.max(floor[along], alongGaps.get(`${slot.line}:${slot.column}`) ?? 0)
      extent = Math.max(extent, across === 'x' ? box.width : box.height)
    }
    // Two constrained children are as far apart as the relationships between
    // them need.
    const pairDemand = new Map<string, { x: number; y: number }>()
    for (const corridor of corridors) {
      const a = immediate(corridor.from, parent), b = immediate(corridor.to, parent)
      if (!a || !b || a === b) continue
      const key = JSON.stringify([a, b].sort()), demand = pairDemand.get(key) ?? { x: 0, y: 0 }
      pairDemand.set(key, { x: Math.max(demand.x, corridor.x), y: Math.max(demand.y, corridor.y) })
    }
    const pairGap = (axis: 'x' | 'y', first: string, second: string) => Math.max(floor[axis], pairDemand.get(JSON.stringify([first, second].sort()))?.[axis] ?? 0)
    if (constraints.length) {
      // Remove accidental opposite order from initial packing; constraints alone
      // determine the constrained axes before the non-overlap pass below.
      for (const child of children) { const box = boxes.get(child.id)!; if (constraints.some(c => c.axis === 'x' && (c.before === child.id || c.after === child.id))) box.x = 0; if (constraints.some(c => c.axis === 'y' && (c.before === child.id || c.after === child.id))) box.y = 0 }
      const propagate = () => { for (let pass = 0; pass < children.length; pass++) for (const c of constraints) { const a = boxes.get(c.before)!, b = boxes.get(c.after)!; b[c.axis] = Math.max(b[c.axis], a[c.axis] + (c.axis === 'x' ? a.width : a.height) + pairGap(c.axis, c.before, c.after)) } }
      propagate()
      for (let pass = 0; pass < children.length; pass++) {
        let moved = false
        for (let i = 0; i < children.length; i++) for (let j = i + 1; j < children.length; j++) {
          const a = boxes.get(children[i]!.id)!, b = boxes.get(children[j]!.id)!
          if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) { b.y = a.y + a.height + pairGap('y', children[i]!.id, children[j]!.id); moved = true }
        }
        propagate(); if (!moved) break
      }
    } else if (direction === 'RL' || direction === 'BT') {
      const total = Math.max(0, ...children.map(child => { const box = boxes.get(child.id)!; return direction === 'RL' ? box.x + box.width : box.y + box.height }))
      for (const child of children) { const box = boxes.get(child.id)!; if (direction === 'RL') box.x = total - box.x - box.width; else box.y = total - box.y - box.height }
    }
    return { width: Math.max(0, ...children.map(child => { const b = boxes.get(child.id)!; return b.x + b.width })), height: Math.max(0, ...children.map(child => { const b = boxes.get(child.id)!; return b.y + b.height })) }
  }
  const extent = arrange(undefined, new Set(), options.maxWidth === undefined ? undefined : Math.max(1, options.maxWidth - options.marginX * 2))
  const absolute = (parent: string | undefined, x: number, y: number, seen: Set<string>) => {
    for (const child of all.filter(item => item.parentId === parent)) { const box = boxes.get(child.id); if (!box || seen.has(child.id)) continue; seen.add(child.id); box.x += x; box.y += y; if (box.container) absolute(child.id, box.x + options.padding, box.y + (box.headerHeight ?? 0) + options.padding, seen) }
  }
  absolute(undefined, options.marginX, options.marginY, new Set())
  // Each gap's region: between two lines across the parent's inner width, or
  // between two neighbours across their line's depth.
  const gaps: C4Gap[] = []
  for (const { parent, along, rows } of lines) {
    const across = along === 'x' ? 'y' : 'x', frame = parent === undefined ? undefined : boxes.get(parent)
    const lo = (id: string, axis: 'x' | 'y') => boxes.get(id)![axis], hi = (id: string, axis: 'x' | 'y') => { const box = boxes.get(id)!; return box[axis] + (axis === 'x' ? box.width : box.height) }
    const inner = frame ? [frame[along] + options.padding, frame[along] + (along === 'x' ? frame.width : frame.height) - options.padding] : [-Infinity, Infinity]
    const region = (axis: 'x' | 'y', a0: number, a1: number, b0: number, b1: number) => axis === 'x' ? { x0: a0, x1: a1, y0: b0, y1: b1 } : { y0: a0, y1: a1, x0: b0, x1: b1 }
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j]!, top = Math.min(...row.map(id => lo(id, across))), bottom = Math.max(...row.map(id => hi(id, across)))
      for (let k = 0; k + 1 < row.length; k++) {
        const [first, second] = [row[k]!, row[k + 1]!].sort((a, b) => lo(a, along) - lo(b, along)) as [string, string]
        if (lo(second, along) > hi(first, along)) gaps.push({ key: gapKey(parent, 'along', j, k), axis: along, ...region(along, hi(first, along), lo(second, along), top, bottom) })
      }
      const next = rows[j + 1]
      if (!next) continue
      const nextTop = Math.min(...next.map(id => lo(id, across))), nextBottom = Math.max(...next.map(id => hi(id, across)))
      const [from, to] = nextTop >= bottom ? [bottom, nextTop] : [nextBottom, top]
      if (to > from) gaps.push({ key: gapKey(parent, 'across', j), axis: across, ...region(across, from, to, inner[0]!, inner[1]!) })
    }
  }
  return { boxes, width: extent.width + options.marginX * 2, height: extent.height + options.marginY * 2, diagnostics, gaps }
}
const gapKey = (parent: string | undefined, kind: 'across' | 'along', line: number, column = 0) => JSON.stringify([parent ?? null, kind, line, column])
