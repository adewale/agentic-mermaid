import { sceneLowering, visitGraphMarkerDefinitionsParts, type DrawingFactory, type DrawingDocument } from '../../../scene/drawing.ts'
import type { RenderContext, PositionedNode, PositionedGroup, PositionedEdge } from '../../../types.ts'
import type { PositionedC4Diagram } from './layout.ts'
import type { C4Boundary, C4Element } from '../../../c4/types.ts'
import type { ConnectorLabelDescriptor, Geometry, MarkAttributes, MarkerDescriptor, MarkPaint } from '../../../scene/ir.ts'
import * as typedMarks from '../../../scene/marks.ts'
import { escapeAttr } from '../../../multiline-utils.ts'
import { C4_ELEMENT_DASH, c4Appearance, c4ElementDashed, effectiveC4Shape } from '../../../c4/config.ts'
import { FLOWCHART_DOTTED_DASH, diagramTitleFields, resolveRenderStyle, type ResolvedRenderStyle } from '../../../styles.ts'
import { toneOnFill, resolveInlineNodeTextColor } from '../../../color-resolver.ts'
import { isSafeActionHref } from '../../../output-security.ts'
import { allocateGeneratedId } from '../../../shared/generated-identity.ts'
import { topRoundedRectPath } from '../../../scene/rounded-rect-paths.ts'
import { resolveRoleStyle } from '../../../scene/style-registry.ts'
import { sanitizeDisplayLines } from '../../../shared/text-controls.ts'
import { prepareDisplayText, resolveLabelContent } from '../../../shared/display-text.ts'
import { arrowheadDirection } from '../../../shared/relation-direction.ts'
import { calculatePathMidpoint } from '../../../layout/geometry.ts'
import { connectorPolylineGeometry } from '../../../scene/connector-path-projection.ts'
import { serializeMarkerResources } from '../../../scene/marker-resources.ts'
import { buildShadowDefs, buildStyleBlock, svgOpenTag } from '../../../theme.ts'
import { flowchartMarkerResources, graphEdgePathProjection, markerIdPrefix, markerSuffix } from '../../../graph-connectors.ts'
import { c4LabelBox } from './labels.ts'
import { c4SourceLine } from '../../../c4/projection.ts'
import { c4BoundaryTitleAnchor } from './route.ts'

/** The C4 paint program on Basalt, for any drawing factory (the direct
 * writer or the Scene). Moved from src/c4/renderer.ts with the part of the
 * shared graph lowering C4 used (document header, marker resources, title,
 * routed connectors), so it does not import src/renderer.ts. Draw order:
 * header, marker definitions, title, boundary frames, relationships, their
 * captions, cards, legend. C4 cards and frames are typed Scene shapes. */
export function drawC4OnBasalt<T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedC4Diagram>): DrawingDocument<T> {
  const positioned = ctx.positioned, { body, config, identities } = positioned
  const style = resolveRenderStyle(ctx.resolved.renderOptions, undefined, ctx.resolved.styleFace)
  const font = ctx.colors.font ?? 'Inter', transparent = ctx.resolved.renderOptions.transparent ?? false
  const markerResources = c4MarkerResources(positioned.edges, style)
  const link = (value: string | undefined): string => value && ctx.resolved.renderOptions.security !== 'strict' && isSafeActionHref(value) ? ` data-href="${escapeAttr(value)}" role="link" tabindex="0"` : ''
  const id = (owner: string, feature: string) => allocateGeneratedId(identities.generated, `c4:${owner}:${feature}`, ['c4', owner, feature])
  const shape = (owner: string, feature: string, geometry: Geometry, paint: MarkPaint, group = false) => marks.shape({ id: id(owner, feature), role: group ? 'group' : 'node', geometry, paint })
  /** The ink of a card's label and person figure, on the card's fill. */
  const cardInk = (fill: string, authoredFill: string | undefined, authoredText: string | undefined): string => authoredText ?? resolveInlineNodeTextColor(authoredFill ? { fill: authoredFill } : undefined, style.nodeTextColor ?? toneOnFill('var(--_text)', fill, ctx.colors))
  const metadata = (item: C4Element | C4Boundary) => [
    `data-id="${escapeAttr(item.id)}"`, `data-c4-kind="${escapeAttr(item.kind)}"`, `data-c4-macro="${escapeAttr(item.macro)}"`,
    ...(item.parentId ? [`data-parent-id="${escapeAttr(item.parentId)}"`] : []),
    ...(item.tags.length ? [`data-tags="${escapeAttr(JSON.stringify(item.tags))}"`] : []),
    ...(link(item.effectiveLink ?? item.link) ? [link(item.effectiveLink ?? item.link)] : []),
    ...(item.sprite ? [`data-sprite="${escapeAttr(item.sprite)}"`] : []),
    ...(c4SourceLine(body, item.statementId) !== undefined ? [`data-source-line="${c4SourceLine(body, item.statementId)}"`] : []),
    ...('external' in item ? [`data-external="${item.external}"`, `data-c4-shape="${item.shape}"`, `data-effective-c4-shape="${effectiveC4Shape(item)}"`] : [`data-alignment="${item.alignment ?? 'left'}"`]),
  ].join(' ')
  const card = (item: C4Element, node: PositionedNode): T => {
    const { x, y, width, height } = node, appearance = c4Appearance(item, config), renderedShape = effectiveC4Shape(item)
    const fill = appearance.fill ?? style.nodeFillColor ?? 'var(--_node-fill)', stroke = appearance.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)', color = cardInk(fill, appearance.fill, appearance.text), lineWidth = String(style.nodeLineWidth)
    const paint: MarkPaint = { fill, stroke, strokeWidth: lineWidth, ...(appearance.dashed ? { strokeDasharray: C4_ELEMENT_DASH } : {}) }
    const children: Array<{ node: T; indent: number }> = [], add = (mark: T) => children.push({ node: mark, indent: 2 })
    // The 8px caps match the cylinder ports in routing.ts.
    if (renderedShape === 'database') add(marks.shape({ id: id(item.id, 'surface'), role: 'node', ...c4Cylinder(x, y, width, height, 8, paint, { fill, stroke, strokeWidth: '1' }) }))
    else {
      add(shape(item.id, 'surface', { kind: 'rect', x, y, width, height, rx: style.cornerRadius ?? 0, ry: style.cornerRadius ?? 0 }, paint))
      if (renderedShape === 'queue') for (const [index, lx] of [x + 8, x + width - 8].entries()) add(shape(item.id, `queue-end:${index}`, { kind: 'line', x1: lx, y1: y, x2: lx, y2: y + height }, { stroke, strokeWidth: '1' }))
      if (renderedShape === 'person') {
        // The 38px figure band and label form one measured content block.
        // Config padding alone can disagree with a style's node padding.
        const cx = x + width / 2, labelTop = y + height / 2 + 19 - node.labelBlock!.height / 2, cy = labelTop - 31
        const figure = personFigure(cx, cy, 1), figurePaint = { fill: color, stroke: color, strokeWidth: '1' }
        for (const [feature, piece] of [['person-head', figure.head], ['person-shoulders', figure.shoulders]] as const) add(marks.shape({ id: id(item.id, feature), role: 'node', ...piece, paint: figurePaint }))
      }
    }
    const block = node.labelBlock!, cx = x + width / 2, cy = y + height / 2 + (renderedShape === 'person' ? 19 : renderedShape === 'database' ? 4 : 0)
    // The block is measured in the appearance's font; the writer draws that face.
    add(marks.text({ id: id(item.id, 'text'), role: 'label', text: block.text, block, x: cx, y: cy, fontSize: block.fontSize, fontWeight: block.fontWeight, letterSpacing: block.letterSpacing, anchor: 'middle', paint: { fill: color } }))
    return marks.group({ id: id(item.id, 'card'), role: 'node', open: `<g class="node c4-${item.kind}" ${metadata(item)}>`, close: '</g>', children, channels: { category: `${item.external ? 'external-' : ''}${item.kind}`, ...(item.tags.length ? { status: item.tags.join(',') } : {}) } })
  }
  const byBoundary = new Map(body.boundaries.map(item => [item.id, item]))
  const frame = (group: PositionedGroup): T => {
    const item = byBoundary.get(group.id)!, appearance = c4Appearance(item, config), { x, y, width, height } = group
    const stroke = appearance.stroke ?? style.groupBorderColor ?? 'var(--_node-stroke)', fill = appearance.fill ?? style.groupFillColor ?? 'var(--_group-fill)', headerFill = appearance.fill ?? style.groupHeaderFillColor ?? 'var(--_group-hdr)', color = appearance.text ?? resolveInlineNodeTextColor(appearance.fill ? { fill: appearance.fill } : undefined, style.groupTextColor ?? toneOnFill('var(--_text-sec)', headerFill, ctx.colors)), headerHeight = group.headerHeight ?? 36
    const children: Array<{ node: T; indent: number }> = [], add = (mark: T) => children.push({ node: mark, indent: 2 })
    const dash = item.style.lineStyle === 'solid' ? undefined : item.style.lineStyle === 'dotted' ? '1 3' : item.style.lineStyle === 'dashed' ? '5 3' : item.kind === 'deployment' ? undefined : '6 4'
    add(shape(item.id, 'boundary-frame', { kind: 'rect', x, y, width, height, rx: style.groupCornerRadius, ry: style.groupCornerRadius }, { fill, stroke, strokeWidth: String(style.groupLineWidth), ...(dash ? { strokeDasharray: dash } : {}) }, true))
    const band = topRoundedRectPath(x, y, width, headerHeight, style.groupCornerRadius)
    const bandGeometry = { kind: 'path', d: band } as const, bandPaint = { fill: headerFill, stroke, strokeWidth: String(style.groupLineWidth) }
    add(marks.shape({ id: id(item.id, 'boundary-band'), role: 'group-header', geometry: bandGeometry, paint: bandPaint }))
    const block = group.labelBlock!, { x: cx, anchor } = c4BoundaryTitleAnchor(group, item.alignment, config.padding), cy = y + headerHeight / 2
    // The block is measured in the appearance's font, else the group font; the writer draws that face.
    add(marks.text({ id: id(item.id, 'boundary-text'), role: 'group-header', text: block.text, block, x: cx, y: cy, fontSize: block.fontSize, fontWeight: block.fontWeight, letterSpacing: block.letterSpacing, anchor, paint: { fill: color } }))
    for (const child of group.children) add(frame(child))
    return marks.group({ id: id(item.id, 'frame'), role: 'group', open: `<g class="cluster c4-boundary" ${metadata(item)}>`, close: '</g>', children, channels: { category: item.kind } })
  }
  // A relationship keeps the routed connector's typed fields and takes C4's
  // dash, identity, relationship kind and inspection metadata. A connector
  // whose identity names no relationship (its id is a card's or a frame's)
  // is drawn as the plain routed connector.
  const relationshipById = new Map(body.relationships.map(item => [item.id, item]))
  const connector = (fields: typedMarks.ConnectorFields): T => {
    const part = typedMarks.connector(fields)
    const item = relationshipById.get(part.identity?.id ?? '')
    if (!item) return marks.connector(fields)
    const dash = c4RelationshipDash(item.style.lineStyle)
    const stroke = dash ? { ...part.stroke, dash: { array: dash } } : part.stroke
    // Inspection hooks: the drawn style, arrow presence and markers, the
    // label, and the authored C4 source (macro, endpoints, order, index, tags
    // and a safe link). Identity and relationship come from typed fields.
    const href = ctx.resolved.renderOptions.security === 'strict' ? undefined : item.effectiveLink ?? item.link
    const { markers } = part, label = part.labels[0]
    const attributes: MarkAttributes = {
      className: 'edge',
      data: {
        style: part.lineStyle, 'arrow-start': String(!!markers.start), 'arrow-end': String(!!markers.end),
        ...(markers.start ? { 'marker-start': markers.start.shape } : {}),
        ...(markers.end ? { 'marker-end': markers.end.shape } : {}),
        ...(label ? { label: sanitizeDisplayLines(label.text) } : {}),
        'c4-macro': item.macro, 'authored-from': item.from, 'authored-to': item.to, order: String(item.order),
        ...(item.index !== undefined ? { index: item.index } : {}),
        ...(item.tags.length ? { tags: JSON.stringify(item.tags) } : {}),
        ...(href && isSafeActionHref(href) ? { href } : {}),
      },
      ...(href && isSafeActionHref(href) ? { tabIndex: 0 as const } : {}),
    }
    const replacement: typedMarks.ConnectorFields = { id: id(item.id, 'relationship'), role: 'edge', identity: part.identity, geometry: part.route.geometry, paint: { stroke: stroke.color, strokeWidth: String(stroke.width) }, lineStyle: part.lineStyle, endpoints: part.endpoints, relationship: { ...part.relationship, kind: `c4-${item.macro}` }, route: part.route, stroke, markers: part.markers, hit: part.hit, labels: part.labels.map(label => ({ ...label, visual: { kind: 'companion', markId: id(item.id, 'label-text') }, ...(item.style.textColor ? { paint: { ...label.paint, fill: item.style.textColor } } : {}) })), channels: { category: 'relationship', ...(item.tags.length ? { status: item.tags.join(',') } : {}) }, attributes }
    return marks.connector(replacement)
  }
  const parts: T[] = [
    marks.documentOpen({ id: 'prelude', width: positioned.width, height: positioned.height, colors: ctx.colors, transparent, font, hasMonoFont: false },
      svgOpenTag(positioned.width, positioned.height, ctx.colors, transparent) + '\n' + buildStyleBlock(font, false, ctx.colors.shadow, ctx.colors.embedFontImport)),
    markerDefinitions(marks, markerResources, ctx.colors),
  ]
  if (positioned.title) parts.push(marks.text(diagramTitleFields(positioned.title, style)))
  parts.push(...positioned.groups.map(frame))
  for (const { edge, sceneId, publicId } of c4EdgeOccurrences(positioned)) parts.push(connector(relationshipFields(edge, style, sceneId, publicId, markerResources)))
  const labels = positioned.edges.flatMap(edge => {
    if (!edge.label || !edge.labelBlock || !edge.labelPosition) return []
    const item = relationshipById.get(edge.id!)!, block = edge.labelBlock, { x, y } = edge.labelPosition, color = item.style.textColor ?? item.style.fontColor ?? style.edgeTextColor ?? 'var(--_text-sec)'
    const halo = c4LabelBox(edge)!, haloGeometry = { kind: 'rect', ...halo, rx: 3, ry: 3 } as const, haloPaint = { fill: 'var(--bg)', stroke: 'var(--_inner-stroke)', strokeWidth: '1' }
    return [marks.group({ id: id(item.id, 'relationship-label'), role: 'edge-label', open: `<g class="edge-label" data-id="${escapeAttr(id(item.id, 'label'))}" data-role="edge-label" data-edge-id="${escapeAttr(item.id)}" data-from="${escapeAttr(item.source)}" data-to="${escapeAttr(item.target)}">`, close: '</g>', children: [
      { indent: 2, node: marks.shape({ id: id(item.id, 'label-halo'), role: 'chrome', geometry: haloGeometry, paint: haloPaint }) },
      { indent: 2, node: marks.text({ id: id(item.id, 'label-text'), role: 'label', text: block.text, block, x, y, fontSize: block.fontSize, fontWeight: block.fontWeight, letterSpacing: block.letterSpacing, anchor: 'middle', paint: { fill: color }, pageFill: item.style.textColor ?? item.style.fontColor ?? toneOnFill('var(--_text-sec)', 'var(--bg)', ctx.colors) }) },
    ] })]
  })
  parts.push(...labels, ...positioned.nodes.map(node => card(body.elements.find(item => item.id === node.id)!, node)))
  if (positioned.legend) {
    const legend = positioned.legend, children: Array<{ node: T; indent: number }> = []
    const legendStyle = resolveRoleStyle(ctx.resolved.styleFace, 'legend', {}, { includeFallback: false })
    const textColor = legendStyle?.textColor ?? 'var(--_text)'
    const headingBlock = legend.heading, headingX = legend.x + 12, headingY = legend.y + 8 + headingBlock.height / 2
    const heading = marks.text({ id: id('legend', 'heading'), role: 'legend', text: headingBlock.text, block: headingBlock, x: headingX, y: headingY, fontSize: headingBlock.fontSize, fontWeight: headingBlock.fontWeight, letterSpacing: headingBlock.letterSpacing, anchor: 'start', paint: { fill: textColor } })
    children.push({ node: heading, indent: 2 })
    let y = legend.y + 20 + headingBlock.height
    for (const entry of legend.entries) {
      const { block } = entry, x = legend.x + 38, cy = y + block.height / 2
      // Each swatch is a miniature of the mark it explains, painted as the
      // diagram paints it: a card's fill, border and dash, its solid queue
      // ends, solid top rim and person figure; a relationship's line dash.
      const color = entry.style.borderColor ?? entry.style.lineColor ?? legendStyle?.strokeColor ?? legendStyle?.borderColor ?? (entry.kind === 'relationship' ? style.edgeStrokeColor ?? 'var(--_line)' : style.nodeBorderColor ?? 'var(--_node-stroke)')
      const fill = entry.style.bgColor ?? legendStyle?.fillColor ?? style.nodeFillColor ?? 'var(--_node-fill)', lineWidth = String(legendStyle?.lineWidth ?? 1)
      const dash = entry.kind === 'relationship' ? c4RelationshipDash(entry.style.lineStyle) : c4ElementDashed(entry.style, entry.external) ? C4_ELEMENT_DASH : undefined
      const paint = { fill, stroke: color, strokeWidth: lineWidth, ...(dash ? { strokeDasharray: dash } : {}) }
      const sx = legend.x + 10, sw = 18, sh = block.height
      const swatch = (feature: string, geometry: Geometry, swatchPaint: MarkPaint = paint) => children.push({ indent: 2, node: marks.shape({ id: id(entry.id, feature), role: 'legend', geometry, paint: swatchPaint }) })
      if (entry.kind === 'relationship') swatch('legend-swatch', { kind: 'line', x1: sx, y1: cy, x2: sx + sw, y2: cy })
      else if (entry.shape === 'database') children.push({ indent: 2, node: marks.shape({ id: id(entry.id, 'legend-swatch'), role: 'legend', ...c4Cylinder(sx, y, sw, sh, Math.min(3, sh / 4), paint, { fill, stroke: color, strokeWidth: lineWidth }) }) })
      else {
        swatch('legend-swatch', { kind: 'rect', x: sx, y, width: sw, height: sh })
        if (entry.shape === 'queue') for (const [index, px] of [sx + 3, sx + 15].entries()) swatch(`legend-end:${index}`, { kind: 'line', x1: px, y1: y, x2: px, y2: y + sh }, { stroke: color, strokeWidth: lineWidth })
        if (entry.shape === 'person') {
          // The card's 33px figure, scaled into the swatch's top 70%.
          const scale = (sh * 0.7) / 33, figure = personFigure(sx + sw / 2, y + sh * 0.15 + 7 * scale, scale)
          const ink = cardInk(fill, entry.style.bgColor, entry.style.fontColor ?? entry.style.textColor)
          const figurePaint = { fill: ink, stroke: ink, strokeWidth: String(Math.min(1, Math.round(scale * 200) / 100)) }
          for (const [feature, piece] of [['legend-head', figure.head], ['legend-shoulders', figure.shoulders]] as const) children.push({ indent: 2, node: marks.shape({ id: id(entry.id, feature), role: 'legend', ...piece, paint: figurePaint }) })
        }
      }
      // Legend labels sit on the page; node/tag font colors describe the
      // colored card, while the legend role owns its own text ink.
      const ink = textColor
      children.push({ indent: 2, node: marks.text({ id: id(entry.id, 'legend-text'), role: 'legend', text: block.text, block, x, y: cy, fontSize: block.fontSize, fontWeight: block.fontWeight, letterSpacing: block.letterSpacing, anchor: 'start', paint: { fill: ink } }) })
      y += block.height + 10
    }
    parts.push(marks.group({ id: id('legend', 'container'), role: 'legend', open: '<g class="c4-legend">', close: '</g>', children }))
  }
  parts.push(marks.documentClose())
  return { family: 'c4', width: positioned.width, height: positioned.height, colors: ctx.colors, transparent, parts }
}

/** A C4 relationship's dash: a dotted line style draws dots, a dashed one
 * the shared dashed-edge pattern. The connector and its legend swatch read
 * this one rule. */
function c4RelationshipDash(lineStyle: string | undefined): string | undefined {
  return lineStyle === 'dotted' ? '1 3' : lineStyle === 'dashed' ? `${FLOWCHART_DOTTED_DASH.dash} ${FLOWCHART_DOTTED_DASH.gap}` : undefined
}

/** A person card's figure (head and shoulders) around head centre `cx, cy`;
 * scale 1 is the card's 33px figure. The figure means by its silhouette, so
 * every look paints both pieces solid, on the card and in the legend. */
function personFigure(cx: number, cy: number, scale: number): Record<'head' | 'shoulders', { geometry: Geometry; solidFill: true }> {
  const left = cx - 16 * scale, right = cx + 16 * scale, top = cy + 11 * scale, bottom = cy + 26 * scale
  return {
    head: { geometry: { kind: 'circle', cx, cy, r: 7 * scale }, solidFill: true },
    shoulders: { geometry: { kind: 'path', d: `M ${left} ${bottom} Q ${left} ${top} ${cx} ${top} Q ${right} ${top} ${right} ${bottom} Z` }, solidFill: true },
  }
}

/** A database cylinder drawn as flowchart cylinders are (shape-outline.ts),
 * back to front: the bottom cap, the unstroked body that hides the cap's far
 * half, the two side walls, then the top cap. Every piece is a rect, line or
 * ellipse, so paint certification can prove an arrowhead that meets a wall or
 * cap clear of the body it is painted under; it cannot measure an
 * elliptical-arc outline path. */
function c4Cylinder(x: number, y: number, width: number, height: number, ry: number, paint: MarkPaint, rim: MarkPaint): { geometry: Geometry; paint: MarkPaint; childPaints: MarkPaint[] } {
  const cx = x + width / 2, top = y + ry, bottom = y + height - ry
  const wall: MarkPaint = { stroke: paint.stroke, strokeWidth: paint.strokeWidth, ...(paint.strokeDasharray ? { strokeDasharray: paint.strokeDasharray } : {}) }
  return {
    geometry: { kind: 'compound', children: [
      { kind: 'ellipse', cx, cy: bottom, rx: width / 2, ry },
      { kind: 'rect', x, y: top, width, height: bottom - top },
      { kind: 'line', x1: x, y1: top, x2: x, y2: bottom },
      { kind: 'line', x1: x + width, y1: top, x2: x + width, y2: bottom },
      { kind: 'ellipse', cx, cy: top, rx: width / 2, ry },
    ] },
    paint,
    childPaints: [paint, { fill: paint.fill, stroke: 'none' }, wall, wall, rim],
  }
}


/** The arrowhead resources C4 relationships draw: one per stroke colour (the
 * style's edge colour, then each relationship's authored line colour), with a
 * start arrow for bidirectional relationships. C4 relationships carry no
 * circle or cross ends and no fixed stroke width. */
function c4MarkerResources(edges: readonly PositionedEdge[], style: ResolvedRenderStyle): readonly MarkerDescriptor[] {
  const colors = new Set<string>()
  if (style.edgeStrokeColor) colors.add(style.edgeStrokeColor)
  for (const edge of edges) if (edge.inlineStyle?.stroke) colors.add(edge.inlineStyle.stroke)
  return flowchartMarkerResources(colors, new Set(), false, false)
}

function markerDefinitions<T>(marks: DrawingFactory<T>, markerResources: readonly MarkerDescriptor[], colors: RenderContext<PositionedC4Diagram>['colors']): T {
  const shadow = buildShadowDefs(colors)
  let svg = ''
  visitGraphMarkerDefinitionsParts(serializeMarkerResources(markerResources), shadow || undefined, part => { svg += part }, part => { svg += part }, part => { svg += part })
  return marks.definitions({ id: 'defs', markerResources }, svg)
}

/** Each drawn relationship's Scene id, by its endpoint pair and occurrence in
 * draw order, and its public id: the authored identity, unless a card or
 * boundary has that id too. */
function c4EdgeOccurrences(positioned: PositionedC4Diagram): Array<{ edge: PositionedEdge; sceneId: string; publicId: string }> {
  const taken = new Set(positioned.nodes.map(node => node.id))
  const addGroupIds = (groups: readonly PositionedGroup[]): void => groups.forEach(group => { taken.add(group.id); addGroupIds(group.children) })
  addGroupIds(positioned.groups)
  const occurrence = new Map<string, number>(), result: Array<{ edge: PositionedEdge; sceneId: string; publicId: string }> = []
  for (const edge of positioned.edges) {
    if (edge.points.length < 2) continue
    const pairKey = `${edge.source}->${edge.target}`, k = occurrence.get(pairKey) ?? 0
    occurrence.set(pairKey, k + 1)
    const sceneId = `edge:${pairKey}#${k}`
    result.push({ edge, sceneId, publicId: edge.id !== undefined && !taken.has(edge.id) ? edge.id : sceneId })
  }
  return result
}

/** A routed relationship's connector fields as the shared graph lowering
 * wrote them: solid or dotted, an end arrow and an optional start arrow in its
 * stroke colour, its caption as a companion label. */
function relationshipFields(edge: PositionedEdge, style: ResolvedRenderStyle, sceneId: string, identityId: string, markerResources: readonly MarkerDescriptor[]): typedMarks.ConnectorFields {
  const points = edge.points, anchor = edge.labelPosition, lineStyle = edge.style === 'dotted' ? 'dotted' : 'solid'
  const labelSceneId = sceneId.startsWith('edge:') ? `edge-label:${sceneId.slice('edge:'.length)}` : `${sceneId}:label`
  const labels: readonly ConnectorLabelDescriptor[] = edge.label ? [{
    id: `${sceneId}:label`, text: edge.label,
    textContent: { value: edge.label, prepared: prepareDisplayText(resolveLabelContent(edge.label, edge.labelContent)) },
    anchor: anchor ?? calculatePathMidpoint(points), paint: { fill: style.edgeTextColor ?? 'var(--_text-sec)' },
    fontSize: style.edgeLabelFontSize, textAnchor: 'middle', visual: { kind: 'companion', markId: `${labelSceneId}:text` },
  }] : []
  const direction = edge.source === edge.target ? 'self' : arrowheadDirection(edge.hasArrowStart, edge.hasArrowEnd)
  const route = { ownership: 'layout', bendRadius: style.edgeBendRadius, labelAnchors: anchor ? [anchor] : [] } as const
  const color = edge.inlineStyle?.stroke ?? style.edgeStrokeColor
  const resource = (position: 'start' | 'end'): MarkerDescriptor => {
    const id = `${markerIdPrefix((position === 'start' ? edge.startMarker : edge.endMarker) ?? 'arrow')}${position === 'start' ? '-start' : ''}${color ? `-${markerSuffix(color)}` : ''}`
    const marker = markerResources.find(candidate => candidate.id === id)
    if (!marker) throw new Error(`Missing marker resource "${id}"`)
    return marker
  }
  const startMarker = edge.hasArrowStart ? resource('start') : undefined, endMarker = edge.hasArrowEnd ? resource('end') : undefined
  const attributes: MarkAttributes = {
    className: 'edge',
    data: {
      style: edge.style, 'arrow-start': String(edge.hasArrowStart), 'arrow-end': String(edge.hasArrowEnd),
      ...(edge.hasArrowStart ? { 'marker-start': edge.startMarker ?? 'arrow' } : {}),
      ...(edge.hasArrowEnd ? { 'marker-end': edge.endMarker ?? 'arrow' } : {}),
      ...(edge.label ? { label: sanitizeDisplayLines(edge.label) } : {}),
    },
  }
  const fields = (geometry: typedMarks.ConnectorFields['geometry'], contours?: NonNullable<typedMarks.ConnectorFields['route']>['contours']): typedMarks.ConnectorFields => ({
    id: sceneId, role: 'edge', geometry, lineStyle,
    paint: { stroke: color ?? 'var(--_line)', strokeWidth: edge.inlineStyle?.['stroke-width'] ?? String(style.lineWidth), ...(lineStyle === 'dotted' ? { strokeDasharray: `${FLOWCHART_DOTTED_DASH.dash} ${FLOWCHART_DOTTED_DASH.gap}` } : {}) },
    markers: { ...(startMarker ? { start: startMarker } : {}), mid: [], ...(endMarker ? { end: endMarker } : {}) },
    identity: { id: identityId }, endpoints: { from: edge.source, to: edge.target }, relationship: { kind: 'flowchart-edge', direction },
    route: contours ? { ...route, contours } : route, labels, attributes,
  })
  if (style.edgeBendRadius > 0) {
    const projection = graphEdgePathProjection({ points, style: edge.style, inlineStyle: edge.inlineStyle, hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker }, style)
    if (!projection) throw new Error(`Missing path projection for C4 relationship "${sceneId}"`)
    return fields(projection.geometry, projection.contours)
  }
  return fields(connectorPolylineGeometry(points))
}

export const lowerC4OnBasalt = sceneLowering<PositionedC4Diagram>(drawC4OnBasalt)
