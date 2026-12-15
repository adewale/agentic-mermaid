import type { PositionedGraph, PositionedNode, PositionedGroup, PositionedEdge, RenderOptions, TextTransform } from '../types.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import type { C4Body, C4Diagnostic } from './types.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { resolveRenderStyle, positionDiagramTitle, DIAGRAM_TITLE_FONT_SIZE, DIAGRAM_TITLE_FONT_WEIGHT, DIAGRAM_TITLE_GAP } from '../styles.ts'
import { resolveC4Config, c4Appearance, effectiveC4Shape, type C4Config, type C4ConfigInput } from './config.ts'
import { projectC4Graph, c4ElementText, c4BoundaryText, c4RelationshipText } from './projection.ts'
import { placeC4Boxes, type C4Box } from './placement.ts'
import { translateRoute } from '../layout/route-values.ts'
import { calculatePathMidpoint } from '../layout/geometry.ts'
import { routeC4Pixels, certifyC4Routes, c4StraightPairs, c4BoundaryTitleSpan, c4Face, C4_PORT_LEAD } from './routing.ts'
import { compactC4Drawing } from './compaction.ts'
import { graphEdgeTerminalClearance } from '../graph-connectors.ts'
import { c4LegendEntries, type C4LegendEntry } from './legend.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { planC4Identity } from './identity.ts'
import { c4LabelBox, c4MarkerRectangles, placeC4PixelLabels, c4PixelVisibilityDiagnostics } from './pixel-labels.ts'
import { assertC4DiagramWork } from '../shared/diagram-limits.ts'
import { C4_RELATIONSHIP_LIMIT, C4RouteWorkLimitError } from './errors.ts'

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
  const edges: PositionedEdge[] = graph.edges.map((edge, index) => ({ ...edge, points: [], labelBlock: preparePixelText(c4RelationshipText(body, body.relationships[index]!), { display: 'literal', fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, transform: style.edgeTextTransform, ...(config.maxWidth === undefined ? {} : { maxWidth: wrapWidth() }) }), inlineStyle: graph.linkStyles.get(index), edgeIndex: index }))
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
  let placement = placeC4Boxes(body, sizes, { ...placementOptions, corridors: edges.map(edge => corridor(edge)) })
  if ([...pairCounts.values()].some(count => count > 1)) {
    const straight = c4StraightPairs(placement.boxes, edges), stepping = (edge: PositionedEdge) => pairCounts.get(pairKey(edge))! > 1 && !straight.has(pairKey(edge))
    if (edges.some(stepping)) placement = placeC4Boxes(body, sizes, { ...placementOptions, corridors: edges.map(edge => corridor(edge, stepping(edge) ? pairCounts.get(pairKey(edge))! + 1 : 1)) })
  }
  for (const node of nodes) Object.assign(node, placement.boxes.get(node.id))
  const roots: PositionedGroup[] = []
  for (const item of body.boundaries) { const group = groups.get(item.id)!; Object.assign(group, placement.boxes.get(item.id), { labelBlock: headerBlocks.get(item.id) ?? group.labelBlock, children: [] }) }
  for (const item of body.boundaries) { const group = groups.get(item.id)!, parent = item.parentId && groups.get(item.parentId); if (parent) parent.children.push(group); else roots.push(group) }
  const positioned = { nodes, groups: roots, edges }, identities = planC4Identity(body)
  const titleSpan = (id: string) => c4BoundaryTitleSpan(groups.get(id)!, groups.get(id)!.labelBlock!.width, boundaryItems.get(id)!.alignment, config.padding)
  const authored = new Map(body.relationships.map(item => [item.id, { x: Number(item.style?.offsetX), y: Number(item.style?.offsetY) }]))
  // The drawing is constructed in a fixed number of phases, none repeated.
  // Placement reserves a corridor in every gap a relationship crosses, so
  // every route is searched with room for its caption (once, and again only
  // in the trials of free faces, within the route work), and every caption
  // is seated on its route. That roomy drawing meets C4's contracts but
  // spends room no caption took, so it is then compacted once
  // (compactC4Drawing): each gap closes to what the routes, captions and
  // arrowheads actually in it need, with every order kept, and a caption
  // holding the longer side open may move to another run of its route. The
  // compaction is checked, not trusted: if it hides a caption or arrowhead
  // the routed drawing showed, the routed drawing is drawn instead.
  routeC4Pixels(placement.boxes, positioned, graph, style, identities, new Map(body.boundaries.map(item => [item.id, titleSpan(item.id)])))
  placeC4PixelLabels(positioned, style.lineWidth, body)
  const hidden = () => new Set(c4PixelVisibilityDiagnostics(body, positioned, style.lineWidth).map(item => `${item.code}\0${item.statementId}`))
  const routed = { hidden: hidden(), boxes: [...nodes, ...groups.values()].map(box => ({ box, x: box.x, y: box.y, width: box.width, height: box.height })), edges: edges.map(edge => ({ points: edge.points, labelPosition: edge.labelPosition, routeCertificate: edge.routeCertificate })) }
  const drawnBoxes = () => new Map([...nodes, ...groups.values()].map(box => [box.id, box]))
  compactC4Drawing(positioned, {
    gap: { x: config.gap, y: config.rowGap }, padding: config.boundaryPadding, titlePadding: config.padding, minimumWidth: config.minimumWidth, lineWidth: style.lineWidth,
    parents, lines: placement.lines, order: placement.order, title: frame => titleSpan(frame.id), endAnchored: new Set(body.boundaries.filter(item => item.alignment === 'right').map(item => item.id)),
    face: (id, side) => { const box = placement.boxes.get(id), card = box && !box.container ? nodes.find(node => node.id === id) : undefined; return card && c4Face({ ...box!, x: card.x, y: card.y }, side) },
    offset: edge => { const at = authored.get(edge.id!); return { x: at && Number.isFinite(at.x) ? at.x : 0, y: at && Number.isFinite(at.y) ? at.y : 0 } },
    lead: (edge, end) => { const length = graphEdgeTerminalClearance(edge, style)[end]; return Math.max(C4_PORT_LEAD, length ? length + (style.edgeBendRadius ?? 0) : 0) },
  })
  // A relationship without a caption keeps its label anchor on its route.
  for (const edge of edges) if (edge.labelPosition && !c4LabelBox(edge) && edge.points.length > 1) edge.labelPosition = calculatePathMidpoint(edge.points)
  certifyC4Routes(drawnBoxes(), edges, graph)
  if ([...hidden()].some(key => !routed.hidden.has(key))) {
    for (const { box, ...at } of routed.boxes) Object.assign(box, at)
    edges.forEach((edge, index) => Object.assign(edge, routed.edges[index]))
  }
  const paintBoxes = (): PositionedNode[] => [
    ...edges.flatMap(edge => { const box = c4LabelBox(edge); return box ? [{ ...box, id: edge.id!, label: '', shape: 'rectangle' as const }] : [] }),
    ...edges.flatMap(edge => c4MarkerRectangles(edge, style.lineWidth).map(box => ({ ...box, id: edge.id!, label: '', shape: 'rectangle' as const }))),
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
  const diagnostics = [...placement.diagnostics, ...c4PixelVisibilityDiagnostics(body, positioned, style.lineWidth, { width, height })]
  if (config.maxWidth !== undefined && width > config.maxWidth + .01) diagnostics.push({ code: 'C4_WIDTH_EXCEEDED', severity: 'warning', message: `The requested C4 width ${config.maxWidth}px cannot contain the ${Math.ceil(width)}px artifact without shrinking or clipping content; minimum card widths, nesting, explicit direction constraints and authored offsets retain precedence.` })
  return { width, height, ...(legend ? { legend } : {}), nodes, groups: roots, edges, ...(title ? { title: positionDiagramTitle(title, width, config.marginY) } : {}), body, config, diagnostics, identities,
    textContext: { node: style.nodeTextTransform, edge: style.edgeTextTransform, group: style.groupTextTransform, legendHeading: styleFace?.text?.textTransform, title: titleText } }
}
