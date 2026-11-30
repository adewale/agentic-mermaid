import type { PositionedGraph, PositionedNode, PositionedGroup, PositionedEdge, RenderOptions, TextTransform } from '../types.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import type { C4Body, C4Diagnostic } from './types.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { resolveRenderStyle, positionDiagramTitle, DIAGRAM_TITLE_FONT_SIZE, DIAGRAM_TITLE_FONT_WEIGHT, DIAGRAM_TITLE_GAP } from '../styles.ts'
import { resolveC4Config, c4Appearance, effectiveC4Shape, type C4Config, type C4ConfigInput } from './config.ts'
import { projectC4Graph, c4ElementText, c4BoundaryText, c4RelationshipText } from './projection.ts'
import { placeC4Boxes, type C4Box } from './placement.ts'
import { translateRoute } from '../layout/route-values.ts'
import { routeC4Pixels, c4StraightPairs, c4BoundaryTitleSpan, C4RouteBudgetError } from './routing.ts'
import { c4LegendEntries, type C4LegendEntry } from './legend.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { planC4Identity } from './identity.ts'
import { c4LabelRect, c4MarkerRects, placeC4PixelLabels, c4PixelVisibilityDiagnostics } from './pixel-labels.ts'
import { assertC4DiagramWork } from '../shared/diagram-limits.ts'
import { countEdgeCrossings } from '../layout-rubric.ts'
import { C4_RELATIONSHIP_LIMIT, C4_LAYOUT_ROUTE_WORK, C4RouteWorkLimitError } from './errors.ts'

/** How many times a C4 drawing is redone to fit its gaps to the captions
 * seated in them. */
const SEAT_PASSES = 6
/** A redo may take this many times the first drawing's route work, within
 * what is left of the layout's (C4_LAYOUT_ROUTE_WORK). */
const REDO_WORK = 4
/** Room a gap keeps beside the captions seated in it, past their halos. */
const SEAT_CLEARANCE = 48
/** Room a gap gives each other route running beside a caption seated in it. */
const SEAT_RUN = 16
/** One C4 drawing as the seat redo judges it: the relationships it leaves
 * without a route their rules allow, the captions and arrowheads it hides
 * (C4 visibility diagnostics, by code and statement), and its hidden paint,
 * crossings and bends. */
export interface C4DrawingScore { unrouted: ReadonlySet<string>; hidden: ReadonlySet<string>; cost: readonly [number, number, number] }
/** A redo stands only if it leaves unrouted no relationship the first
 * drawing routed, hides nothing the first drawing showed, and is no worse
 * than the best drawing so far in hidden paint, then crossings, then bends
 * (the layout objective's order). */
export function c4RedoStands(first: C4DrawingScore, best: C4DrawingScore, redo: C4DrawingScore): boolean {
  if ([...redo.unrouted].some(id => !first.unrouted.has(id)) || [...redo.hidden].some(key => !first.hidden.has(key))) return false
  const order = redo.cost.findIndex((value, at) => value !== best.cost[at])
  return order < 0 || redo.cost[order]! < best.cost[order]!
}
export interface PositionedC4Diagram extends PositionedGraph {
  body: C4Body; config: C4Config; diagnostics: C4Diagnostic[]
  textContext: { node?: TextTransform; edge?: TextTransform; group?: TextTransform; legendHeading?: TextTransform; title?: string }
  identities: ReturnType<typeof planC4Identity>
  legend?: { x: number; y: number; width: number; height: number; heading: PixelTextBlock; entries: Array<C4LegendEntry & { block: PixelTextBlock }> }
}
export function layoutC4Diagram(body: C4Body, options: RenderOptions & { diagramTitle?: string } = {}, styleFace?: InternalStyleFace, c4Config: C4ConfigInput = {}, themeVariables: C4ConfigInput = {}): PositionedC4Diagram {
  assertC4DiagramWork(body)
  if (body.relationships.length > C4_RELATIONSHIP_LIMIT) throw new C4RouteWorkLimitError(body.relationships.length)
  const config = resolveC4Config({ ...(options.padding === undefined ? {} : { diagramMarginX: options.padding, diagramMarginY: options.padding }), ...(options.nodeSpacing === undefined ? {} : { c4ShapeMargin: options.nodeSpacing }), ...(options.layerSpacing === undefined ? {} : { nextLinePaddingX: options.layerSpacing }), ...c4Config }, themeVariables), style = resolveRenderStyle(options, undefined, styleFace)
  const graph = projectC4Graph(body, config), sizes = new Map<string, C4Box>()
  const parents = new Map([...body.elements, ...body.boundaries].map(item => [item.id, item.parentId]))
  const ancestors = (id: string): string[] => { const result: string[] = []; for (let parent = parents.get(id); parent && !result.includes(parent); parent = parents.get(parent)) result.push(parent); return result }
  const pixelPadding = (axis: 'X' | 'Y') => config.input.c4ShapePadding !== undefined ? config.padding : config.compact && styleFace?.node?.[axis === 'X' ? 'paddingX' : 'paddingY'] === undefined ? Math.min(config.padding, style[axis === 'X' ? 'nodePaddingX' : 'nodePaddingY']) : style[axis === 'X' ? 'nodePaddingX' : 'nodePaddingY']
  const wrapWidth = (id?: string) => {
    if (config.wrapWidth === undefined) return undefined
    if (config.maxWidth === undefined) return config.wrapWidth
    const depth = id === undefined ? 0 : ancestors(id).length
    return Math.max(24, config.minimumWidth - pixelPadding('X') * 2 - 20, Math.min(config.wrapWidth, config.maxWidth - (config.marginX + 40) * 2 - depth * config.boundaryPadding * 2 - pixelPadding('X') * 2 - 20))
  }
  const text = (item: typeof body.elements[number] | typeof body.boundaries[number], label: string, group = false, maxWidth = wrapWidth(item.id)) => {
    const appearance = c4Appearance(item, config)
    return preparePixelText(label, { display: 'literal', fontSize: appearance.fontSize ?? (group ? style.groupHeaderFontSize : style.nodeLabelFontSize), fontWeight: appearance.fontWeight ?? (group ? style.groupHeaderFontWeight : style.nodeLabelFontWeight), transform: group ? style.groupTextTransform : style.nodeTextTransform, maxWidth, letterSpacing: group ? style.groupLetterSpacing : style.nodeLetterSpacing, fontFamily: appearance.fontFamily ?? (group ? style.groupFont : undefined) })
  }
  const nodes: PositionedNode[] = body.elements.map(item => {
    const label = c4ElementText(item), labelBlock = text(item, label), shape = effectiveC4Shape(item), glyphHeight = shape === 'person' ? 38 : shape === 'database' ? 16 : 0
    const width = Math.max(config.minimumWidth, labelBlock.width + pixelPadding('X') * 2 + (shape === 'queue' ? 20 : 0)), height = Math.max(config.minimumHeight, labelBlock.height + pixelPadding('Y') * 2 + glyphHeight)
    sizes.set(item.id, { id: item.id, x: 0, y: 0, width, height, ...(shape === 'database' ? { cylinder: true } : {}) })
    return { ...graph.nodes.get(item.id)!, x: 0, y: 0, width, height, labelBlock, inlineStyle: graph.nodeStyles.get(item.id) }
  })
  const groups = new Map<string, PositionedGroup>()
  // A header band holds its title's ink and the padding around it, as graph
  // group headers do: the leading below the last line is not padding.
  const headerHeightOf = (block: PixelTextBlock) => block.height - (block.lineHeight - block.fontSize) + config.padding
  for (const item of body.boundaries) {
    const label = c4BoundaryText(item), labelBlock = text(item, label, true), headerHeight = headerHeightOf(labelBlock)
    const group: PositionedGroup = { id: item.id, label, labelBlock, x: 0, y: 0, width: Math.max(config.minimumWidth, labelBlock.width + config.padding * 2), height: headerHeight + config.boundaryPadding * 2, headerHeight, children: [] }
    groups.set(item.id, group); sizes.set(item.id, { ...group, container: true })
  }
  const freshEdges = (): PositionedEdge[] => graph.edges.map((edge, index) => ({ ...edge, points: [], labelBlock: preparePixelText(c4RelationshipText(body, body.relationships[index]!), { display: 'literal', fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, transform: style.edgeTextTransform, ...(config.maxWidth === undefined ? {} : { maxWidth: wrapWidth() }) }), inlineStyle: graph.linkStyles.get(index), edgeIndex: index }))
  let edges = freshEdges()
  // A relationship to an ancestor needs a real interior lane between the
  // descendant's bottom face and the ancestor's frame. Ordinary box padding
  // can be shorter than the opaque label plus arrowhead and hide the entire
  // relationship while its semantic route still looks valid.
  for (const boundary of body.boundaries) {
    const contained = edges.filter(edge => edge.source === boundary.id && ancestors(edge.target).includes(boundary.id) || edge.target === boundary.id && ancestors(edge.source).includes(boundary.id))
    if (contained.length) sizes.get(boundary.id)!.bottomPadding = Math.max(config.boundaryPadding, ...contained.map(edge => (edge.labelBlock?.height ?? 0) + 48)) * contained.length
  }
  const horizontal = graph.direction === 'LR' || graph.direction === 'RL'
  for (const [id, box] of sizes) {
    const incident = edges.filter(edge => edge.source === id || edge.target === id)
    const height = Math.max(0, ...incident.map(edge => (edge.labelBlock?.height ?? 0) + 28))
    const width = Math.max(0, ...incident.map(edge => (edge.labelBlock?.width ?? 0) + 24))
    // Repeated/reciprocal interactions need independent label corridors.
    // Ordinary fan-out needs distinct physical ports, not one full label band
    // per interaction on every face of an otherwise small card.
    const pairDemand = new Map<string, number>()
    for (const edge of incident) {
      const peer = edge.source === id ? edge.target : edge.source
      pairDemand.set(peer, (pairDemand.get(peer) ?? 0) + 1)
    }
    const parallel = Math.max(0, ...pairDemand.values())
    if (horizontal) box.height = Math.max(box.height, (parallel + 1) * height + (box.headerHeight ?? 0), (incident.length + 1) * 16 + (box.headerHeight ?? 0))
    else box.width = Math.max(box.width, (parallel + 1) * width, (incident.length + 1) * 16)
  }
  const titleText = options.diagramTitle ?? body.title
  const titleBlock = titleText === undefined ? undefined : preparePixelText(titleText, { display: 'literal', fontSize: DIAGRAM_TITLE_FONT_SIZE, fontWeight: DIAGRAM_TITLE_FONT_WEIGHT, transform: style.groupTextTransform, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, ...(config.maxWidth === undefined ? {} : { maxWidth: Math.max(24, config.maxWidth - config.marginX * 2) }) })
  const title = titleBlock ? { text: titleBlock.text, width: titleBlock.width, height: titleBlock.height + DIAGRAM_TITLE_GAP, block: titleBlock } : undefined
  // A centerline shared with another interaction needs room for a full opaque
  // halo on either side. A single label band leaves no clear candidate even
  // when its route, cards and physical ports are individually feasible. Each
  // relationship asks that much of the gaps it crosses only: a gap no label
  // runs through keeps the base spacing.
  const corridor = (edge: PositionedEdge, factor = 1) => ({ from: edge.source, to: edge.target, x: ((edge.labelBlock?.width ?? 0) * 2 + 48) * factor, y: ((edge.labelBlock?.height ?? 0) * 2 + 48) * factor })
  // Repeated interactions between one pair run in parallel corridors. A
  // pair whose runs are all straight, between facing faces carrying nothing
  // else, needs only its labels' gaps (mermaid#7183); a repeated pair that
  // steps between its faces takes a corridor per interaction.
  const pairKey = (edge: PositionedEdge) => JSON.stringify([edge.source, edge.target].sort())
  const pairCounts = new Map<string, number>()
  for (const edge of edges) pairCounts.set(pairKey(edge), (pairCounts.get(pairKey(edge)) ?? 0) + 1)
  // A boundary title wraps at the width its frame takes, not narrower: a
  // frame its children widened keeps the title on as few lines as fit.
  const boundaryItems = new Map(body.boundaries.map(item => [item.id, item])), headerBlocks = new Map<string, PixelTextBlock>()
  const header = (id: string, width: number) => {
    const item = boundaryItems.get(id)!, wrap = wrapWidth(id), block = wrap === undefined ? groups.get(id)!.labelBlock! : text(item, c4BoundaryText(item), true, Math.max(wrap, width - config.padding * 2))
    headerBlocks.set(id, block)
    return headerHeightOf(block)
  }
  const placementOptions = { header, gapX: config.gap, gapY: config.rowGap, padding: config.boundaryPadding, marginX: config.marginX + 40, marginY: config.marginY + 40 + (title?.height ?? 0), shapesPerRow: body.layout.shapesPerRow ?? config.shapesPerRow, boundariesPerRow: body.layout.boundariesPerRow ?? config.boundariesPerRow, direction: graph.direction === 'TD' ? 'TB' : graph.direction, maxWidth: config.maxWidth }
  let corridors = edges.map(edge => corridor(edge)), placement = placeC4Boxes(body, sizes, { ...placementOptions, corridors })
  if ([...pairCounts.values()].some(count => count > 1)) {
    const straight = c4StraightPairs(placement.boxes, edges), stepping = (edge: PositionedEdge) => pairCounts.get(pairKey(edge))! > 1 && !straight.has(pairKey(edge))
    if (edges.some(stepping)) placement = placeC4Boxes(body, sizes, { ...placementOptions, corridors: corridors = edges.map(edge => corridor(edge, stepping(edge) ? pairCounts.get(pairKey(edge))! + 1 : 1)) })
  }
  // Each drawing routes fresh copies of the relationships on one placement.
  const template = edges.map(edge => ({ ...edge }))
  let roots: PositionedGroup[] = [], blocks = new Map(headerBlocks)
  const assign = () => {
    for (const node of nodes) Object.assign(node, placement.boxes.get(node.id))
    roots = []
    for (const item of body.boundaries) { const group = groups.get(item.id)!; Object.assign(group, placement.boxes.get(item.id), { labelBlock: blocks.get(item.id) ?? group.labelBlock, children: [] }) }
    for (const item of body.boundaries) { const group = groups.get(item.id)!, parent = item.parentId && groups.get(item.parentId); if (parent) parent.children.push(group); else roots.push(group) }
  }
  const draw = (budget?: number) => {
    assign()
    const titles = new Map(body.boundaries.map(item => [item.id, c4BoundaryTitleSpan(placement.boxes.get(item.id)!, groups.get(item.id)!.labelBlock!.width, item.alignment, config.padding)]))
    const result = routeC4Pixels(placement.boxes, { nodes, groups: roots, edges }, graph, style, planC4Identity(body), titles, budget)
    placeC4PixelLabels({ nodes, groups: roots, edges }, style.lineWidth, body)
    return result
  }
  const first = draw()
  let spent = first.work
  // A gap is as wide as the captions seated in it need, after routing: the
  // corridors only reserve room before anything is drawn. A gap no caption
  // takes closes to the base spacing, and the drawing is redone; where a
  // caption then moves into a gap narrower than it needs, or collides there,
  // that gap widens and the drawing is redone again. A redo stands once
  // every caption has its room, as c4RedoStands judges it against the first
  // drawing and the best so far; it ends the redos if it runs out of route
  // work (four times the first drawing's, within what is left of the
  // layout's; running out never refuses a layout whose first drawing routed),
  // leaves a relationship the first drawing routed without a route its rules
  // allow, or does not stand. A placement already drawn would draw the same
  // again, so it ends the redos: nothing would change.
  const hidden = () => c4PixelVisibilityDiagnostics(body, { nodes, groups: roots, edges }, style.lineWidth)
  const seated = (gaps: typeof placement.gaps, collided: ReadonlySet<string>, previous?: ReadonlyMap<string, number>) => {
    const held = new Map<string, Array<{ lo: number; hi: number; across: number }>>(), grown = new Map<string, number>()
    edges.forEach((edge, index) => {
      const rect = c4LabelRect(edge)
      // A caption is seated in every gap its halo overlaps, wherever its
      // centre lies, and needs there the part of its halo inside the gap; a
      // halo that only touches a gap's edge is not in it.
      if (rect) for (const gap of gaps) {
        const x0 = Math.max(rect.x, gap.x0), x1 = Math.min(rect.x + rect.width, gap.x1), y0 = Math.max(rect.y, gap.y0), y1 = Math.min(rect.y + rect.height, gap.y1)
        if (x1 <= x0 || y1 <= y0) continue
        const [lo, hi, across] = gap.axis === 'x' ? [y0, y1, x1 - x0] : [x0, x1, y1 - y0]
        // Other routes running along the gap beside the caption pass it a
        // route separation apart. A repeated pair stepping between its faces
        // keeps its corridors; a caption that collides takes room to step
        // aside of what it meets.
        const beside = edges.filter(other => other !== edge && other.points.some((point, at) => {
          const next = other.points[at + 1]
          if (!next) return false
          return gap.axis === 'x'
            ? Math.abs(point.x - next.x) < .5 && point.x > gap.x0 && point.x < gap.x1 && Math.max(point.y, next.y) > lo && Math.min(point.y, next.y) < hi
            : Math.abs(point.y - next.y) < .5 && point.y > gap.y0 && point.y < gap.y1 && Math.max(point.x, next.x) > lo && Math.min(point.x, next.x) < hi
        })).length
        const own = corridors[index]![gap.axis] > corridor(edge)[gap.axis] ? corridors[index]![gap.axis] - SEAT_CLEARANCE : across * (collided.has(edge.id!) ? 2 : 1) + beside * SEAT_RUN
        held.set(gap.key, [...(held.get(gap.key) ?? []), { lo, hi, across: own }])
        // A caption still colliding in a gap that already had its room takes
        // that much more again.
        if (collided.has(edge.id!) && previous?.has(gap.key)) grown.set(gap.key, Math.max(grown.get(gap.key) ?? 0, previous.get(gap.key)! + across))
      }
    })
    // Captions side by side across a gap need their widths together.
    const result = new Map<string, number>()
    for (const [key, labels] of held) result.set(key, Math.max(grown.get(key) ?? 0, Math.max(...labels.map(label => labels.filter(other => other.lo < label.hi && label.lo < other.hi).reduce((sum, other) => sum + other.across, 0))) + SEAT_CLEARANCE))
    return result
  }
  const collisions = (diagnostics: C4Diagnostic[]) => new Set(diagnostics.flatMap(item => item.code === 'C4_LABEL_COLLISION' && item.statementId ? [item.statementId] : []))
  const statementEdges = new Map(body.relationships.map(item => [item.statementId, item.id]))
  const collidedEdges = (diagnostics: C4Diagnostic[]) => new Set([...collisions(diagnostics)].flatMap(id => statementEdges.has(id) ? [statementEdges.get(id)!] : []))
  const same = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) => a.size === b.size && [...a].every(([key, width]) => Math.abs(width - (b.get(key) ?? -1)) < .01)
  const score = (unrouted: ReadonlySet<string>, diagnostics: C4Diagnostic[]): C4DrawingScore => ({ unrouted, hidden: new Set(diagnostics.map(item => `${item.code}\0${item.statementId}`)), cost: [diagnostics.length, countEdgeCrossings(edges), edges.reduce((sum, edge) => sum + Math.max(0, edge.points.length - 2), 0)] })
  const firstHidden = hidden(), firstScore = score(first.unrouted, firstHidden)
  const shape = (boxes: ReadonlyMap<string, C4Box>) => JSON.stringify([...boxes.values()])
  const tried = new Set([shape(placement.boxes)])
  let best = { placement, blocks, edges, score: firstScore }, seats = seated(placement.gaps, collidedEdges(firstHidden))
  for (let pass = 0; pass < SEAT_PASSES; pass++) {
    const next = placeC4Boxes(body, sizes, { ...placementOptions, corridors, seats }), key = shape(next.boxes)
    if (tried.has(key)) break
    tried.add(key)
    placement = next
    blocks = new Map(headerBlocks)
    edges = template.map(edge => ({ ...edge, points: [] }))
    const budget = Math.min(first.work * REDO_WORK, C4_LAYOUT_ROUTE_WORK - spent)
    let redone: ReturnType<typeof draw>
    try { redone = draw(budget) } catch (error) { if (error instanceof C4RouteBudgetError) break; throw error }
    spent += redone.work
    if ([...redone.unrouted].some(id => !first.unrouted.has(id))) break
    const diagnostics = hidden(), measured = seated(placement.gaps, collidedEdges(diagnostics), seats)
    if ([...measured].every(([key, width]) => width <= (seats.get(key) ?? 0) + .01)) {
      const here = score(redone.unrouted, diagnostics)
      if (!c4RedoStands(firstScore, best.score, here)) break
      best = { placement, blocks, edges, score: here }
      // Room kept for a caption that has since moved away is given back.
      if (same(measured, seats)) break
      seats = measured
    } else seats = new Map([...seats, ...[...measured].map(([key, width]) => [key, Math.max(width, seats.get(key) ?? 0)] as const)])
  }
  if (best.edges !== edges) { ({ placement, blocks, edges } = best); assign() }
  const paintBoxes = (): PositionedNode[] => [
    ...edges.flatMap(edge => { const box = c4LabelRect(edge); return box ? [{ ...box, id: edge.id!, label: '', shape: 'rectangle' as const }] : [] }),
    ...edges.flatMap(edge => c4MarkerRects(edge, style.lineWidth).map(box => ({ ...box, id: edge.id!, label: '', shape: 'rectangle' as const }))),
  ]
  // The canvas fits what is drawn, a margin from every side and below the
  // title: the placement's outer allowance for routes round the outside is
  // not kept where no route takes it.
  const drawn = [...nodes, ...groups.values(), ...paintBoxes(), ...edges.flatMap(edge => edge.points.map(point => ({ ...point, width: 0, height: 0 })))]
  const dx = drawn.length ? config.marginX - Math.min(...drawn.map(box => box.x)) : 0, dy = drawn.length ? config.marginY + (title?.height ?? 0) - Math.min(...drawn.map(box => box.y)) : 0
  for (const box of [...nodes, ...groups.values()]) { box.x += dx; box.y += dy }
  for (const edge of edges) translateRoute(edge, dx, dy)
  const allBoxes = [...nodes, ...groups.values(), ...paintBoxes()]
  let width = Math.max(drawn.length ? 0 : placement.width, ...allBoxes.map(box => box.x + box.width + config.marginX), ...edges.flatMap(edge => edge.points.map(p => p.x + config.marginX)), title ? title.width + config.marginX * 2 : 0)
  let height = Math.max(drawn.length ? 0 : placement.height, ...allBoxes.map(box => box.y + box.height + config.marginY), ...edges.flatMap(edge => edge.points.map(p => p.y + config.marginY)))
  const entries = c4LegendEntries(body, config).map(entry => ({ ...entry, block: preparePixelText(entry.label, { display: 'literal', fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, transform: style.edgeTextTransform, ...(config.maxWidth === undefined ? {} : { maxWidth: Math.max(24, config.maxWidth - config.marginX * 2 - 64) }) }) }))
  const legendHeading = preparePixelText('Legend', { display: 'literal', fontSize: styleFace?.text?.fontSize ?? 13, fontWeight: styleFace?.text?.fontWeight ?? 600, letterSpacing: styleFace?.text?.letterSpacing ?? 0, transform: styleFace?.text?.textTransform, ...(config.maxWidth === undefined ? {} : { maxWidth: Math.max(24, config.maxWidth - config.marginX * 2 - 24) }) })
  // A drawing taller than it is wide takes its legend at its side, level with
  // its top, so the canvas grows along its short axis; otherwise below it. A
  // width budget keeps the legend below.
  const beside = config.maxWidth === undefined && height > width
  const legend = entries.length ? { x: beside ? width : config.marginX, y: beside ? Math.min(...allBoxes.map(box => box.y)) : height + 12, width: Math.max(legendHeading.width + 24, ...entries.map(entry => entry.block.width + 64)), height: legendHeading.height + 20 + entries.reduce((sum, entry) => sum + entry.block.height + 10, 0), heading: legendHeading, entries } : undefined
  if (legend) { width = Math.max(width, legend.x + legend.width + config.marginX); height = Math.max(beside ? height : 0, legend.y + legend.height + config.marginY) }
  const diagnostics = [...placement.diagnostics, ...c4PixelVisibilityDiagnostics(body, { nodes, groups: roots, edges }, style.lineWidth, { width, height })]
  if (config.maxWidth !== undefined && width > config.maxWidth + .01) diagnostics.push({ code: 'C4_WIDTH_EXCEEDED', severity: 'warning', message: `The requested C4 width ${config.maxWidth}px cannot contain the ${Math.ceil(width)}px artifact without shrinking or clipping content; minimum card widths, nesting, explicit direction constraints and authored offsets retain precedence.` })
  return { width, height, ...(legend ? { legend } : {}), nodes, groups: roots, edges, ...(title ? { title: positionDiagramTitle(title, width, config.marginY) } : {}), body, config, diagnostics, identities: planC4Identity(body),
    textContext: { node: style.nodeTextTransform, edge: style.edgeTextTransform, group: style.groupTextTransform, legendHeading: styleFace?.text?.textTransform, title: titleText } }
}
