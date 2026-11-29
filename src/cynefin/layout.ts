import { preparePixelText } from '../shared/prepared-text.ts'
import { diagramTitleBand, positionDiagramTitle, resolveRenderStyle } from '../styles.ts'
import type { Point, RenderOptions } from '../types.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { CYNEFIN_DOMAINS, type CynefinBody, type DomainName, type PositionedCynefin, type CynefinPlacedLabel } from './types.ts'

type Boundary = 'top' | 'bottom' | 'left' | 'right'
/** The four domains around the ring share a boundary in the framework's
 * figure. Here confusion is the middle column, so the top and bottom pairs
 * meet just above and below it; the column pairs meet across their row gap. */
const NEIGHBOUR_BOUNDARY: Readonly<Record<string, Boundary>> = { 'complex|complicated': 'top', 'chaotic|clear': 'bottom', 'chaotic|complex': 'left', 'clear|complicated': 'right' }

/** Domains keep their familiar positions. A transition between ring
 * neighbours takes a direct route across their shared boundary; any other
 * transition (and a column-gap transition whose caption would cover another
 * one's carrier) takes a separate exterior track. Carriers and captions never
 * pass through a third domain. */
export function layoutCynefin(body: CynefinBody, options: Readonly<RenderOptions> = {}, styleFace?: InternalStyleFace): PositionedCynefin {
  const style = resolveRenderStyle(options, undefined, styleFace), pad = options.padding ?? 24, gap = Math.max(24, style.groupPaddingX), inset = Math.max(18, style.groupPaddingY)
  const band = diagramTitleBand(body.title, style)
  const measure = (text: string, role: 'node' | 'group' | 'edge' = 'node') => preparePixelText(text, {
    display: 'literal', maxWidth: 220, fontFamily: role === 'group' ? style.groupFont ?? options.font : options.font,
    fontSize: role === 'group' ? style.groupHeaderFontSize : role === 'edge' ? style.edgeLabelFontSize : style.nodeLabelFontSize,
    fontWeight: role === 'group' ? style.groupHeaderFontWeight : role === 'edge' ? style.edgeLabelFontWeight : style.nodeLabelFontWeight,
    letterSpacing: role === 'group' ? style.groupLetterSpacing : role === 'edge' ? style.edgeLetterSpacing : style.nodeLetterSpacing,
    transform: role === 'group' ? style.groupTextTransform : role === 'edge' ? style.edgeTextTransform : style.nodeTextTransform,
  })
  const transitionBlocks = body.transitions.map(transition => transition.label === undefined ? undefined : measure(transition.label, 'edge'))
  const declared = new Map(body.domains.map(domain => [domain.name, domain]))
  const measured = new Map(CYNEFIN_DOMAINS.map(name => {
    const heading = measure(name.charAt(0).toUpperCase() + name.slice(1), 'group'), items = (declared.get(name)?.items ?? []).map(item => measure(item.label))
    return [name, { heading, items, width: Math.max(250, heading.width + inset * 2, ...items.map(item => item.width + inset * 2)), height: Math.max(180, heading.height + inset * 3 + items.reduce((sum, item) => sum + item.height + 12, 0)) }] as const
  }))
  const leftWidth = Math.max(measured.get('complex')!.width, measured.get('chaotic')!.width), middleWidth = measured.get('confusion')!.width, rightWidth = Math.max(measured.get('complicated')!.width, measured.get('clear')!.width)
  // Direct routes, grouped by the boundary they cross. Column-gap carriers are
  // spread across the column; one keeps its direct route only while every
  // caption in its group stays clear of the neighbouring carriers.
  const arrowRoom = 16, rowOf = (index: number) => Math.max(16, (transitionBlocks[index]?.height ?? 0) + 8)
  const groups: Record<Boundary, number[]> = { top: [], bottom: [], left: [], right: [] }
  body.transitions.forEach((transition, index) => {
    const boundary = transition.from === transition.to ? undefined : NEIGHBOUR_BOUNDARY[[transition.from, transition.to].sort().join('|')]
    if (boundary) groups[boundary].push(index)
  })
  for (const side of ['left', 'right'] as const) {
    const group = groups[side], columnWidth = side === 'left' ? leftWidth : rightWidth
    while (group.some(index => (transitionBlocks[index]?.width ?? 0) / 2 + 6 > columnWidth / (group.length + 1))) group.pop()
  }
  const direct = new Set(Object.values(groups).flat()), exterior = body.transitions.map((_, index) => index).filter(index => !direct.has(index))
  const captionRows = (group: readonly number[]) => group.reduce((sum, index) => sum + (transitionBlocks[index] ? rowOf(index) : 0), 0)
  const bridgeBand = (group: readonly number[]) => group.length ? arrowRoom + group.reduce((sum, index) => sum + rowOf(index), 0) : 0
  const trackGap = Math.max(12, style.lineWidth * 4), captionSpan = Math.max(24, ...exterior.map(index => (transitionBlocks[index]?.width ?? 0) + 24)), gutter = exterior.length ? captionSpan + 24 + exterior.length * trackGap * 2 : 0
  let trackY = pad + (band?.height ?? 0)
  const tracks = new Map(exterior.map(index => { const height = Math.max(20, transitionBlocks[index]?.height ?? 0), y = trackY + height / 2; trackY += height + 16; return [index, y] as const }))
  const top = trackY + (exterior.length ? 24 : 0) + bridgeBand(groups.top)
  const rowGap = Math.max(gap, ...(['left', 'right'] as const).filter(side => groups[side].length).map(side => 2 * arrowRoom + captionRows(groups[side])))
  let topHeight = Math.max(measured.get('complex')!.height, measured.get('complicated')!.height), bottomHeight = Math.max(measured.get('chaotic')!.height, measured.get('clear')!.height)
  const deficit = Math.max(0, measured.get('confusion')!.height - topHeight - bottomHeight - rowGap)
  topHeight += deficit / 2; bottomHeight += deficit / 2
  const gridBottom = top + topHeight + rowGap + bottomHeight
  const width = Math.max(pad * 2 + gutter * 2 + leftWidth + middleWidth + rightWidth + 2 * gap, (band?.width ?? 0) + pad * 2), height = gridBottom + bridgeBand(groups.bottom) + pad
  const columns = { left: pad + gutter, middle: pad + gutter + leftWidth + gap, right: pad + gutter + leftWidth + middleWidth + 2 * gap }
  const domains = CYNEFIN_DOMAINS.map(name => {
    const m = measured.get(name)!, bottom = name === 'chaotic' || name === 'clear', center = name === 'confusion', right = name === 'complicated' || name === 'clear'
    const x = center ? columns.middle : right ? columns.right : columns.left, y = top + (bottom ? topHeight + rowGap : 0), w = center ? middleWidth : right ? rightWidth : leftWidth, h = center ? topHeight + bottomHeight + rowGap : bottom ? bottomHeight : topHeight
    let cursor = y + inset + m.heading.height + inset
    const heading: CynefinPlacedLabel = { id: `heading:${name}`, text: m.heading.text, block: m.heading, x: x + w / 2, y: y + inset + m.heading.height / 2 }
    const items = m.items.map((block, index) => { const item = { id: `${name}:${index}`, text: declared.get(name)!.items[index]!.label, block, x: x + w / 2, y: cursor + block.height / 2 }; cursor += block.height + 12; return item })
    return { name, x, y, width: w, height: h, heading, items }
  })
  const byName = new Map(domains.map(domain => [domain.name, domain]))
  const contacts = new Map<string, number>(), totals = new Map<string, number>()
  for (const index of exterior) for (const name of [body.transitions[index]!.from, body.transitions[index]!.to]) totals.set(name, (totals.get(name) ?? 0) + 1)
  const port = (name: string, index: number, target: boolean) => {
    const domain = byName.get(name as typeof CYNEFIN_DOMAINS[number])!, position = (contacts.get(name) ?? 0) + 1
    contacts.set(name, position)
    const fraction = position / ((totals.get(name) ?? 0) + 1)
    if (name === 'confusion') {
      const x = domain.x + domain.width * fraction
      return { point: { x, y: domain.y }, outside: { x, y: tracks.get(index)! } }
    }
    const right = name === 'complicated' || name === 'clear', x = right ? domain.x + domain.width : domain.x, y = domain.y + domain.height * fraction
    const lane = exterior.indexOf(index)
    const outsideX = right ? width - pad - lane * trackGap - (target ? captionSpan : 0) : pad + lane * trackGap + (target ? captionSpan : 0)
    return { point: { x, y }, outside: { x: outsideX, y } }
  }
  // A direct route: the carrier as drawn from the first domain of its pair,
  // reversed when the transition runs the other way, and its caption point.
  const directRoute = (index: number): { points: Point[]; at: Point } => {
    const transition = body.transitions[index]!
    const boundary = NEIGHBOUR_BOUNDARY[[transition.from, transition.to].sort().join('|')]!, group = groups[boundary], k = group.indexOf(index)
    const rowsBefore = group.slice(0, k).reduce((sum, other) => sum + (boundary === 'left' || boundary === 'right' ? (transitionBlocks[other] ? rowOf(other) : 0) : rowOf(other)), 0)
    let first: DomainName, points: Point[], at: Point
    if (boundary === 'left' || boundary === 'right') {
      // Straight across the row gap; captions stack centred in the gap.
      const upper = byName.get(boundary === 'left' ? 'complex' : 'complicated')!, lower = byName.get(boundary === 'left' ? 'chaotic' : 'clear')!
      const x = upper.x + upper.width * (k + 1) / (group.length + 1), gapTop = upper.y + upper.height
      first = upper.name
      points = [{ x, y: gapTop }, { x, y: lower.y }]
      at = { x, y: gapTop + (rowGap - captionRows(group)) / 2 + rowsBefore + rowOf(index) / 2 }
    } else {
      // A bridge just above (below) confusion; the first is innermost, so
      // nested bridges never cross.
      const left = byName.get(boundary === 'top' ? 'complex' : 'chaotic')!, right = byName.get(boundary === 'top' ? 'complicated' : 'clear')!
      const step = Math.min(24, left.width / (group.length + 1), right.width / (group.length + 1))
      const edge = boundary === 'top' ? top : gridBottom, sign = boundary === 'top' ? -1 : 1
      const y = edge + sign * (arrowRoom + rowsBefore + rowOf(index) / 2), xa = left.x + left.width - (k + 1) * step, xb = right.x + (k + 1) * step
      first = left.name
      points = [{ x: xa, y: edge }, { x: xa, y }, { x: xb, y }, { x: xb, y: edge }]
      at = { x: (xa + xb) / 2, y }
    }
    return { points: transition.from === first ? points : points.reverse(), at }
  }
  const transitions = body.transitions.map((transition, index) => {
    const block = transitionBlocks[index]
    let points: Point[], at: Point
    if (direct.has(index)) ({ points, at } = directRoute(index))
    else {
      const from = port(transition.from, index, false), to = port(transition.to, index, true), y = tracks.get(index)!
      points = [from.point, from.outside, { x: from.outside.x, y }, { x: to.outside.x, y }, to.outside, to.point]
        .filter((point, i, all) => !i || point.x !== all[i - 1]!.x || point.y !== all[i - 1]!.y)
      at = { x: (from.outside.x + to.outside.x) / 2, y }
    }
    return { id: `transition:${index}`, from: transition.from, to: transition.to, points, ...(block ? { label: { id: `transition:${index}`, text: transition.label!, block, x: at.x, y: at.y } } : {}) }
  })
  return { width, height, body, domains, transitions, options, ...(band ? { title: positionDiagramTitle(band, width, pad) } : {}) }
}
