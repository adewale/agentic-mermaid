/** er paint on Basalt: entity tables (header, attribute rows with type,
 * name, keys and comment columns), frames, relationship carriers, crow's-foot
 * cardinality marks and caption pills, drawn from a finished Basalt layout for
 * any drawing factory (the direct writer or the Scene). Moved from
 * src/er/renderer.ts. */
import { erCardinalityPieces, erLabelPillGeometry } from '../../../er/cardinality-geometry.ts'
import { finalErCaption } from '../../../er/caption.ts'
import { erCommentText } from '../../../er/text.ts'
import type { Cardinality, ErAttribute, PositionedErDiagram, PositionedErEntity, PositionedErGroup, PositionedErRelationship } from '../../../er/types.ts'
import { inkOnNodeFill } from '../../../color-resolver.ts'
import { breakLineTags, escapeAttr, escapeDisplayAttr, escapeXml as escapeXmlUtil } from '../../../multiline-utils.ts'
import type { DrawingDocument, DrawingFactory } from '../../../scene/drawing.ts'
import type { MarkAttributes, MarkPaint, SceneOwner } from '../../../scene/ir.ts'
import { projectRoundedConnectorPath } from '../../../scene/rounded-connector-path.ts'
import { topRoundedRectPath } from '../../../scene/rounded-rect-paths.ts'
import { hashId } from '../../../scene/seed.ts'
import { type InternalStyleFace, resolveRoleStyle } from '../../../scene/style-registry.ts'
import { prepareDisplayText, resolveLabelContent } from '../../../shared/display-text.ts'
import { generatedIds } from '../../../shared/generated-identity.ts'
import { escapeRelationshipKeyPart } from '../../../shared/relationship-key.ts'
import { buildAccessibilityAttrs } from '../../../shared/svg-a11y.ts'
import { sanitizeDisplayLines } from '../../../shared/text-controls.ts'
import { diagramTitleFields, FONT_SIZES, FONT_WEIGHTS, resolveRenderStyle, type ResolvedRenderStyle, STROKE_WIDTHS } from '../../../styles.ts'
import { buildShadowDefs, buildStyleBlock, type DiagramColors, svgOpenTag } from '../../../theme.ts'
import type { Point, RenderContext } from '../../../types.ts'
import { erRelationshipMidpoint as midpoint, erRelationshipBlock } from './labels.ts'
import { ER_STYLE } from './model.ts'
import { erAttributeBlocks, erCommentColumnWidth, erEmptyAttributeBlock, erGroupBlock, erHeaderBlock } from './place.ts'

/** What the drawing reads from the request besides the layout. */
export type ErPaintContext = Omit<RenderContext<PositionedErDiagram>, 'positioned'>

/** Font sizes specific to ER diagrams (weights belong to the prepared
 * attribute blocks). */
/** The id of one of the drawing's parts, distinct from every authored name. */
type PartIds = ReturnType<typeof generatedIds>

const ER_FONT = {
  attrSize: 11,
  keySize: 9,
} as const

/**
 * Lower a positioned ER diagram to the SceneGraph IR in canonical mark order.
 */
export function drawBasaltEr<T>(
  marks: DrawingFactory<T>,
  diagram: PositionedErDiagram,
  ctx: ErPaintContext,
): DrawingDocument<T> {
  const { colors, resolved } = ctx
  const options = resolved.renderOptions
  const font = colors.font ?? 'Inter'
  const transparent = options.transparent ?? false
  const parts: T[] = []
  const style = resolveRenderStyle(options, ER_STYLE, resolved.styleFace)
  const uid = `er-${hashId(diagram.width, diagram.height, diagram.entities.length, diagram.relationships.length)}`
  const titleId = `${uid}-title`
  const descId = `${uid}-desc`
  const rootAttrs = buildAccessibilityAttrs(diagram.accessibilityTitle, diagram.accessibilityDescription, titleId, descId)

  // SVG root with CSS variables + style block (with mono font) + defs
  parts.push(marks.documentOpen(
    {
      id: 'prelude',
      width: diagram.width,
      height: diagram.height,
      colors,
      transparent,
      font,
      hasMonoFont: true,
    },
    svgOpenTag(diagram.width, diagram.height, colors, transparent, rootAttrs) + '\n' +
    buildStyleBlock(font, true, colors.shadow, colors.embedFontImport),
  ))
  const defsParts: string[] = []
  defsParts.push('<defs>')
  const shadowDefs = buildShadowDefs(colors)
  if (shadowDefs) defsParts.push(shadowDefs)
  defsParts.push('</defs>')
  parts.push(marks.definitions({ id: 'defs' }, defsParts.join('\n')))

  if (diagram.accessibilityTitle) {
    parts.push(marks.documentContent({ id: 'acc-title', role: 'chrome', nonPaint: 'accessibility' },
      `<title id="${titleId}">${escapeXml(diagram.accessibilityTitle)}</title>`))
  }
  if (diagram.accessibilityDescription) {
    parts.push(marks.documentContent({ id: 'acc-desc', role: 'chrome', nonPaint: 'accessibility' },
      `<desc id="${descId}">${escapeXml(diagram.accessibilityDescription)}</desc>`))
  }

  // Part ids are generated beside the authored names, which keep theirs: an
  // entity named `entity-rect:A` and entity A's box each have their own id.
  const part: PartIds = generatedIds([...diagram.entities.map(entity => entity.id), ...diagram.groups.map(group => group.id)])

  // The diagram's frontmatter title, in the band layout reserved above.
  if (diagram.title) parts.push(marks.text(diagramTitleFields(diagram.title, style, part)))

  // 0. ER subgraph frames, parent-first and behind relationships/entities.
  for (const group of diagram.groups) parts.push(renderErGroup(marks, part, group, style, colors))

  // 1. Relationship lines
  const lineOccurrence = new Map<string, number>()
  const groupIds = new Set(diagram.groups.map(group => group.id))
  const endpointOwner = (id: string): SceneOwner => ({ id, role: groupIds.has(id) ? 'group' : 'entity' })
  for (const rel of diagram.relationships) {
    const pairKey = relationshipPairKey(rel)
    const k = lineOccurrence.get(pairKey) ?? 0
    lineOccurrence.set(pairKey, k + 1)
    parts.push(renderRelationshipLine(marks, part, rel, style, resolved.styleFace, part(`rel:${pairKey}#${k}`), endpointOwner))
  }

  // 2. Entity boxes
  for (const entity of diagram.entities) {
    parts.push(renderEntityBox(marks, part, entity, style, colors))
  }

  // 3. Cardinality markers at relationship endpoints
  const cardOccurrence = new Map<string, number>()
  for (const rel of diagram.relationships) {
    const pairKey = relationshipPairKey(rel)
    const k = cardOccurrence.get(pairKey) ?? 0
    cardOccurrence.set(pairKey, k + 1)
    parts.push(...renderCardinality(marks, part, rel, style, part(`card:${pairKey}#${k}`), part(`rel:${pairKey}#${k}`)))
  }

  // 4. Relationship labels, on the centres the layout separated.
  const labelOccurrence = new Map<string, number>()
  for (const rel of diagram.relationships) {
    const pairKey = relationshipPairKey(rel)
    const k = labelOccurrence.get(pairKey) ?? 0
    labelOccurrence.set(pairKey, k + 1)
    parts.push(...renderRelationshipLabel(marks, part, rel, style, resolved.styleFace, part(`rel-label:${pairKey}#${k}`), part(`rel:${pairKey}#${k}`), finalErCaption(rel.label, rel.points.length, rel.finalLabelPosition)))
  }

  parts.push(marks.documentClose())

  return { family: 'er', width: diagram.width, height: diagram.height, colors, transparent, parts }
}

/** `A-B`, with each name's own delimiters percent-escaped (`%` too), so
 * `"A-B"`/`C` and `A`/`"B-C"` never share a key and plain names keep theirs. */
function relationshipPairKey(rel: PositionedErRelationship): string {
  return `${escapeRelationshipKeyPart(rel.entity1)}-${escapeRelationshipKeyPart(rel.entity2)}`
}

function renderErGroup<T>(marks: DrawingFactory<T>, part: PartIds, group: PositionedErGroup, style: ResolvedRenderStyle, colors: DiagramColors): T {
  const paint = group.inlineStyle, stroke = paint?.stroke ?? style.groupBorderColor ?? 'var(--_node-stroke)'
  const fill = paint?.fill ?? style.groupFillColor ?? 'var(--_group-fill)'
  const headerFill = style.groupHeaderFillColor ?? 'var(--_group-hdr)'
  const text = inkOnNodeFill(paint, colors)(style.groupTextColor ?? 'var(--_text)')
  const { x, y, width, height, headerHeight } = group, frame = { kind: 'rect' as const, x, y, width, height, rx: 6, ry: 6 }
  const border = { stroke, strokeWidth: String(group.borderWidth), ...(paint?.['stroke-dasharray'] === undefined ? {} : { strokeDasharray: paint['stroke-dasharray'] }) }
  // As on a Flowchart subgraph, an authored fill covers the header too, and an
  // authored border is drawn over the header's own fill.
  const outlined = !paint?.fill && ['stroke', 'stroke-width', 'stroke-dasharray'].some(property => paint?.[property] !== undefined)
  const block = group.labelBlock ?? erGroupBlock(resolveLabelContent(group.label, group.labelContent), style)
  return marks.group({
    id: part(`er-group:${group.id}`), role: 'group',
    open: `<g class="er-subgraph" data-id="${escapeAttr(group.id)}" data-label="${escapeDisplayAttr(group.label)}"${group.parentId ? ` data-parent-id="${escapeAttr(group.parentId)}"` : ''}>`,
    close: '</g>', children: [
      { node: marks.shape({ id: part(`er-group:${group.id}:box`), role: 'group', geometry: frame, paint: outlined ? { fill, stroke: 'none' } : { fill, ...border } }), indent: 2 },
      ...(paint?.fill ? [] : [{ node: marks.shape({ id: part(`er-group:${group.id}:header`), role: 'group-header', geometry: { ...frame, height: headerHeight }, paint: { fill: headerFill, stroke: 'none' } }), indent: 2 }]),
      ...(outlined ? [{ node: marks.shape({ id: part(`er-group:${group.id}:outline`), role: 'group', geometry: frame, paint: { fill: 'none', ...border } }), indent: 2 }] : []),
      { node: marks.text({ id: part(`er-group:${group.id}:label`), role: 'label', text: block.text, block, x: group.x + 10, y: group.y + group.headerHeight / 2, fontSize: block.fontSize, anchor: 'start', paint: { fill: text } }), indent: 2 },
    ],
  })
}

// ============================================================================
// Entity box rendering
// ============================================================================

/**
 * Render an entity box with header and attribute rows.
 * Wrapped in <g class="entity"> with semantic data attributes.
 */
function renderEntityBox<T>(marks: DrawingFactory<T>, part: PartIds, entity: PositionedErEntity, style: ResolvedRenderStyle, colors: DiagramColors): T {
  const { id, x, y, width, height, headerHeight, rowHeight, label, attributes } = entity
  const children: Array<{ node: T; indent: number }> = []

  // Semantic wrapper with entity metadata
  const classAttr = entity.className ? ` ${escapeAttr(entity.className)}` : ''
  const dataClass = entity.className ? ` data-class="${escapeAttr(entity.className)}"` : ''
  const open = `<g class="entity${classAttr}" data-id="${escapeAttr(id)}" data-label="${escapeDisplayAttr(label)}"${dataClass}>`

  // classDef then inline style are merged by layout for backend parity.
  const local = entity.inlineStyle ?? {}
  // Name and attribute text sit on the box's fill: the author's, or else the
  // header band's (name) or the node fill (attributes). A Style that sets the
  // text color owns it on its own fills.
  const styleText = style.nodeTextColor !== undefined
  const headerInk = inkOnNodeFill(entity.inlineStyle, colors, styleText ? undefined : style.groupHeaderFillColor ?? 'var(--_group-hdr)')
  const ink = inkOnNodeFill(entity.inlineStyle, colors, styleText ? undefined : style.nodeFillColor ?? 'var(--_node-fill)')
  const rectFill = local.fill ?? style.nodeFillColor ?? 'var(--_node-fill)'
  const rectStroke = local.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)'
  const dasharray = local['stroke-dasharray']
  const authoredDash = dasharray === undefined ? {} : { strokeDasharray: dasharray }
  children.push({
    indent: 2,
    node: marks.shape({
      id: part(`entity-rect:${id}`),
      role: 'entity',
      geometry: { kind: 'rect', x, y, width, height, rx: style.cornerRadius ?? 0, ry: style.cornerRadius ?? 0 },
      paint: { fill: rectFill, stroke: rectStroke, strokeWidth: String(entity.borderWidth), ...authoredDash },
    }),
  })

  // Header background
  const headerFill = local.fill ?? style.groupHeaderFillColor ?? 'var(--_group-hdr)'
  const headerPath = topRoundedRectPath(x, y, width, headerHeight, style.cornerRadius ?? 0)
  children.push({
    indent: 2,
    node: marks.shape({
      id: part(`entity-header:${id}`),
      role: 'group-header',
      geometry: { kind: 'path', d: headerPath },
      paint: { fill: headerFill, stroke: rectStroke, strokeWidth: String(entity.borderWidth), ...authoredDash },
    }),
  })

  // Entity name (supports multi-line via <br> tags)
  const nameColor = headerInk(style.nodeTextColor ?? 'var(--_text)')
  const labelBlock = entity.labelBlock ?? erHeaderBlock(resolveLabelContent(label, entity.labelContent), style)
  const displayLabel = labelBlock.text
  children.push({
    indent: 2,
    node: marks.text({
      id: part(`entity-name:${id}`),
      role: 'label',
      text: displayLabel, block: labelBlock,
      x: x + width / 2,
      y: y + headerHeight / 2,
      fontSize: style.nodeLabelFontSize,
      anchor: 'middle',
      paint: { fill: nameColor },
    }),
  })

  // Divider: part of the entity's own outline, drawn as the box is in every look
  const attrTop = y + headerHeight
  const dividerWidth = Math.min(style.nodeLineWidth, STROKE_WIDTHS.innerBox)
  children.push({
    indent: 2,
    node: marks.shape({
      id: part(`entity-divider:${id}`),
      role: 'entity',
      identity: false,
      owner: { id, role: 'entity' },
      geometry: { kind: 'line', x1: x, y1: attrTop, x2: x + width, y2: attrTop },
      paint: { stroke: rectStroke, strokeWidth: String(dividerWidth), ...authoredDash },
    }),
  })

  // Attribute rows
  const commentColumn = erCommentColumnWidth(attributes)
  for (let i = 0; i < attributes.length; i++) {
    const attr = attributes[i]!
    const rowY = attrTop + i * rowHeight + rowHeight / 2
    for (const node of renderAttribute(marks, part, attr, id, x, rowY, width, style, ink, commentColumn, entity.attributeBlocks?.[i], i)) {
      children.push({ indent: 2, node })
    }
  }

  // Empty row placeholder when no attributes
  if (attributes.length === 0) {
    const emptyColor = ink(style.nodeTextColor ?? 'var(--_text-muted)')
    const block = entity.emptyAttributeBlock ?? erEmptyAttributeBlock()
    children.push({
      indent: 2,
      node: marks.text({
        id: part(`entity-empty:${id}`),
        role: 'attribute',
        text: block.text,
        block,
        x: x + width / 2,
        y: attrTop + rowHeight / 2,
        fontSize: ER_FONT.attrSize,
        anchor: 'middle',
        paint: { fill: emptyColor },
      }),
    })
  }

  return marks.group({
    id: part(`entity:${id}`),
    role: 'entity',
    open,
    close: '</g>',
    children,
  })
}

/**
 * Render a single attribute row with monospace syntax highlighting.
 * Layout: [PK badge]  type  name  (left-aligned in mono, name right-aligned)
 * Uses <tspan> elements for per-part coloring, matching the class diagram style.
 *
 * Key badge uses var(--_key-badge) for background tint.
 * Comments are shown as tooltips via SVG <title> element.
 *
 * Returns the row's scene nodes; when the attribute has a comment they are
 * wrapped in a single <g><title>…</title> group mark for tooltip support.
 */
function renderAttribute<T>(
  marks: DrawingFactory<T>, part: PartIds,
  attr: ErAttribute,
  entityId: string,
  boxX: number,
  y: number,
  boxWidth: number,
  style: ResolvedRenderStyle,
  ink: (tone: string) => string,
  commentColumn: number,
  prepared: ReturnType<typeof erAttributeBlocks> | undefined,
  row: number,
): T[] {
  const rowNodes: T[] = []
  const attrId = part(`attr:${entityId}:${attr.name}`, ['attr', entityId, row])
  const blocks = prepared ?? erAttributeBlocks(attr)
  // Key text sits on its theme-tinted badge; type and name sit on the entity fill.
  const keyTextColor = style.nodeTextColor ?? 'var(--_text-sec)'
  const attrTextColor = ink(keyTextColor)
  const attrTypeColor = ink(style.nodeTextColor ?? 'var(--_text-muted)')

  // Key badges on the left (keep proportional font — they're visual tags, not code)
  let keyWidth = 0
  if (attr.keys.length > 0) {
    const keyText = attr.keys.join(',')
    keyWidth = blocks.keys.width + 8
    const badgeX = boxX + Math.max(6, style.nodePaddingX / 2)
    rowNodes.push(marks.shape({
      id: part(`${attrId}:key-badge`),
      role: 'chrome',
      geometry: { kind: 'rect', x: badgeX, y: y - 7, width: keyWidth, height: 14, rx: 2, ry: 2 },
      paint: { fill: 'var(--_key-badge)' },
    }))
    rowNodes.push(marks.text({
      id: part(`${attrId}:key-text`),
      role: 'attribute',
      text: keyText, block: blocks.keys,
      x: badgeX + keyWidth / 2,
      y,
      fontSize: ER_FONT.keySize,
      anchor: 'middle',
      paint: { fill: keyTextColor },
    }))
  }

  // Type (left-aligned after keys, monospace with syntax highlighting)
  const typeX = boxX + Math.max(8, style.nodePaddingX / 2) + (keyWidth > 0 ? keyWidth + 6 : 0)
  rowNodes.push(marks.text({
    id: part(`${attrId}:type`),
    role: 'attribute',
    text: sanitizeDisplayLines(attr.type), block: blocks.type,
    x: typeX,
    y,
    fontSize: ER_FONT.attrSize,
    anchor: 'start',
    paint: { fill: attrTypeColor },
    attributes: { className: 'mono' },
  }))

  // Name (right-aligned, monospace with syntax highlighting), left of the
  // entity's comment column when any attribute carries a comment.
  const rightEdge = boxX + boxWidth - Math.max(8, style.nodePaddingX / 2)
  const nameX = rightEdge - commentColumn
  rowNodes.push(marks.text({
    id: attrId,
    role: 'attribute',
    text: sanitizeDisplayLines(attr.name), block: blocks.name,
    x: nameX,
    y,
    fontSize: ER_FONT.attrSize,
    anchor: 'end',
    paint: { fill: attrTextColor },
    attributes: { className: 'mono' },
  }))

  // Comment (right-aligned in its column, as Mermaid draws it after the name)
  if (attr.comment) {
    const comment = sanitizeDisplayLines(erCommentText(attr.comment, attr.commentContent))
    rowNodes.push(marks.text({
      id: part(`${attrId}:comment`),
      role: 'attribute',
      text: comment, block: blocks.comment,
      x: rightEdge,
      y,
      fontSize: ER_FONT.attrSize,
      anchor: 'end',
      paint: { fill: attrTypeColor },
    }))
  }

  // Wrap in a group if there's a comment (for tooltip support)
  const hasComment = attr.comment && attr.comment.length > 0
  if (hasComment) {
    // Line breaks become newlines for tooltip display
    const tooltipText = breakLineTags(attr.comment!)
    return [marks.group({
      id: part(`${attrId}:row`),
      role: 'attribute',
      open: `<g><title>${escapeXml(tooltipText)}</title>`,
      close: '</g>',
      children: rowNodes.map(node => ({ node, indent: 0 })),
    })]
  }

  return rowNodes
}

// ============================================================================
// Relationship rendering
// ============================================================================

/**
 * Render a relationship line with semantic data attributes.
 */
function renderRelationshipLine<T>(
  marks: DrawingFactory<T>, part: PartIds,
  rel: PositionedErRelationship,
  style: ResolvedRenderStyle,
  styleFace: Readonly<InternalStyleFace> | undefined,
  sceneId: string,
  endpointOwner: (id: string) => SceneOwner,
): T {
  const lineStyle = rel.identifying ? 'solid' as const : 'dashed' as const
  const channels = { category: rel.identifying ? 'identifying' : 'non-identifying' }
  const roleStyle = resolveRoleStyle(styleFace, 'relationship', channels, { includeFallback: false })
  const bendRadius = roleStyle?.bendRadius ?? style.edgeBendRadius
  const connectorSemantics = {
    endpoints: { from: rel.entity1, to: rel.entity2, start: { owner: endpointOwner(rel.entity1) }, end: { owner: endpointOwner(rel.entity2) } },
    relationship: { kind: rel.identifying ? 'identifying' : 'non-identifying' },
    route: { ownership: 'layout', bendRadius },
    labels: rel.label ? [{ text: rel.label, textContent: { value: rel.label, prepared: prepareDisplayText(resolveLabelContent(rel.label, rel.labelContent)) } }] : [],
  } as const

  // Degenerate relationships draw nothing (an invisible connector writes '',
  // keeping the part slot).
  if (rel.points.length < 2) {
    return marks.connector({
      id: sceneId,
      role: 'relationship',
      geometry: { kind: 'polyline', points: rel.points },
      lineStyle: 'invisible',
      paint: {},
      channels,
      ...connectorSemantics,
    })
  }

  // Inspection hooks for the relationship; identity (data-from/data-to)
  // comes from the connector's typed endpoints.
  const attributes: MarkAttributes = {
    className: 'er-relationship',
    data: {
      cardinality1: rel.cardinality1,
      cardinality2: rel.cardinality2,
      identifying: String(rel.identifying),
      ...(rel.label ? { label: sanitizeDisplayLines(rel.label) } : {}),
    },
  }

  const strokeColor = roleStyle?.strokeColor ?? style.edgeStrokeColor ?? 'var(--_line)'
  const lineWidth = roleStyle?.lineWidth ?? style.lineWidth
  const paint = {
    stroke: strokeColor,
    strokeWidth: String(lineWidth),
    ...(!rel.identifying ? { strokeDasharray: '6 4' } : {}),
  }

  if (bendRadius > 0 && rel.points.length > 2) {
    const projection = projectRoundedConnectorPath(rel.points, bendRadius, {
      metric: 'manhattan',
    })
    return marks.connector({
      id: sceneId,
      role: 'relationship',
      geometry: projection.geometry,
      lineStyle,
      paint,
      channels,
      ...connectorSemantics,
      route: { ...connectorSemantics.route, contours: projection.contours },
      attributes,
    })
  }

  return marks.connector({
    id: sceneId,
    role: 'relationship',
    geometry: { kind: 'polyline', points: rel.points },
    lineStyle,
    paint,
    channels,
    ...connectorSemantics,
    attributes,
  })
}

/** Render a relationship label at the midpoint (supports multi-line).
 *  Emits the background pill and the text as separate marks (in old part order). */
function renderRelationshipLabel<T>(
  marks: DrawingFactory<T>, part: PartIds,
  rel: PositionedErRelationship,
  style: ResolvedRenderStyle,
  styleFace: Readonly<InternalStyleFace> | undefined,
  sceneId: string,
  relationshipId: string,
  at?: { x: number; y: number },
): T[] {
  if (!rel.label || rel.points.length < 2) {
    return []
  }

  const channels = { category: rel.identifying ? 'identifying' : 'non-identifying' }
  const roleStyle = resolveRoleStyle(styleFace, 'relationship', channels, { includeFallback: false })
  const fontSize = roleStyle?.fontSize ?? style.edgeLabelFontSize
  const mid = at ?? midpoint(rel.points)
  const metrics = rel.labelBlock ?? erRelationshipBlock(rel, style, styleFace)
  const displayLabel = metrics.text

  // The pill and its text sit in one group that names the relationship they
  // label, so each resolves to it through its nearest `data-id`.
  const owner: SceneOwner = { id: sceneId, role: 'label' }
  // Background pill for readability
  const pill = marks.shape({
    id: part(`${sceneId}:bg`),
    role: 'chrome',
    owner,
    geometry: erLabelPillGeometry(metrics, mid),
    paint: { fill: 'var(--bg)', stroke: 'var(--_inner-stroke)', strokeWidth: '0.5' },
    channels,
  })

  const labelColor = roleStyle?.textColor ?? style.edgeTextColor ?? 'var(--_text-muted)'
  const label = marks.text({
    id: sceneId,
    role: 'label',
    owner,
    text: displayLabel, block: metrics,
    x: mid.x,
    y: mid.y,
    fontSize,
    anchor: 'middle',
    paint: { fill: labelColor },
    channels,
  })

  return [marks.group({
    id: part(`${sceneId}:group`),
    role: 'label',
    owner: { id: relationshipId, role: 'relationship' },
    open: `<g data-id="${escapeAttr(sceneId)}" data-owner-id="${escapeAttr(relationshipId)}" data-owner-role="relationship" data-role="label">`,
    close: '</g>',
    channels,
    children: [{ indent: 2, node: pill }, { indent: 2, node: label }],
  })]
}

/**
 * Render crow's foot cardinality markers at both endpoints of a relationship.
 * One shape mark per endpoint (compound geometry of the glyph's lines/circle).
 *
 * Crow's foot notation (upstream erMarkers reference):
 *   'one':       ─║─   (two ticks: one and only one)
 *   'zero-one':  ─o│─  (circle + ONE tick)
 *   'many':      ─│<─  (one tick + crow's foot: one or more)
 *   'zero-many': ─o<─  (circle + crow's foot)
 */
function renderCardinality<T>(marks: DrawingFactory<T>, part: PartIds, rel: PositionedErRelationship, style: ResolvedRenderStyle, sceneId: string, relationshipId: string): T[] {
  if (rel.points.length < 2) {
    // Old renderer pushed '' for degenerate relationships — keep the empty
    // slot (a compound shape with no children writes '').
    return [marks.shape({
      id: sceneId,
      role: 'cardinality',
      geometry: { kind: 'compound', children: [] },
      paint: {},
    })]
  }

  // Entity1 side (first point, direction toward second point)
  const p1 = rel.points[0]!
  const p2 = rel.points[1]!

  // Entity2 side (last point, direction toward second-to-last point)
  const pN = rel.points[rel.points.length - 1]!
  const pN1 = rel.points[rel.points.length - 2]!

  return [
    crowsFootMark(marks, part, p1, p2, rel.cardinality1, style, part(`${sceneId}:1`), relationshipId, 'start', rel.entity1),
    crowsFootMark(marks, part, pN, pN1, rel.cardinality2, style, part(`${sceneId}:2`), relationshipId, 'end', rel.entity2),
  ]
}

/** Build one crow's foot glyph from its pieces. The glyph is stroked; a
 * zero-minimum circle also fills with the page background, so then each piece
 * carries its own paint. The glyph's identity goes on a group around all of
 * its pieces, which names the relationship and endpoint it belongs to: every
 * line and circle resolves to this glyph through its nearest `data-id`. */
function crowsFootMark<T>(
  marks: DrawingFactory<T>, part: PartIds,
  point: { x: number; y: number },
  toward: { x: number; y: number },
  cardinality: Cardinality,
  style: ResolvedRenderStyle,
  sceneId: string,
  relationshipId: string,
  end: 'start' | 'end',
  endpoint: string,
): T {
  const paint: MarkPaint = {
    stroke: style.edgeStrokeColor ?? 'var(--_line)',
    strokeWidth: String(style.lineWidth + 0.25),
  }
  const pieces = erCardinalityPieces(point, toward, cardinality, paint)
  const glyph: SceneOwner = { id: sceneId, role: 'cardinality' }
  return marks.group({
    id: part(`${sceneId}:glyph`),
    role: 'cardinality',
    owner: { id: relationshipId, role: 'relationship' },
    open: `<g data-id="${escapeAttr(sceneId)}" data-owner-id="${escapeAttr(relationshipId)}" data-owner-role="relationship" data-end="${end}" data-endpoint="${escapeAttr(endpoint)}">`,
    close: '</g>',
    channels: { category: cardinality },
    children: [{ indent: 2, node: marks.shape({
      id: sceneId,
      role: 'cardinality',
      identity: false,
      owner: glyph,
      geometry: { kind: 'compound', children: pieces.map(p => p.geometry) },
      paint,
      ...(pieces.some(p => p.paint !== paint) ? { childPaints: pieces.map(p => p.paint) } : {}),
      channels: { category: cardinality },
    }) }],
  })
}

/**
 * Render a crow's foot marker at a given endpoint.
 * `point` is the endpoint, `toward` gives the direction the line comes from;
 * `stroke` paints the glyph's lines.
 */
/** Compute the arc-length midpoint of a polyline path.
 *  Walks along each segment, finds the point at exactly 50% of total path length.
 *  This ensures the label sits ON the path even for orthogonal routes with bends,
 *  unlike the naive first/last geometric center which floats in space for L/Z shapes. */


// ============================================================================
// Utilities
// ============================================================================

// Use shared escapeXml from multiline-utils
const escapeXml = escapeXmlUtil


/**
 * Escape a string for use as an XML/HTML attribute value.
 */

