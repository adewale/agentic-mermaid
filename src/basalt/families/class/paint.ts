/** Class paint from Basalt's placement: the drawing the class family paints,
 * read from the slab, the identity table and the measured-text table, in the
 * positioned renderer's mark order (src/class/renderer.ts). Marks go through
 * the shared drawing factory, so one producer serves the direct writer and
 * the Scene. */
import { inkOnNodeFill } from '../../../color-resolver.ts'
import { classRelationshipLineStyle } from '../../../class/parser.ts'
import { classMarkerResources, classRelationshipTerminalClearance, getMarkerDefId, RELATION_LABEL_HALO_WIDTH, RELATION_LABEL_OFFSET_Y } from '../../../class/relationship-paint.ts'
import { memberToString, showClassText } from '../../../class/text.ts'
import type { ClassMember, ClassNode, PositionedClassDiagram } from '../../../class/types.ts'
import { escapeAttr, escapeDisplayAttr, escapeXml } from '../../../multiline-utils.ts'
import { noteOutline } from '../../../note-outline.ts'
import type { DrawingDocument, DrawingFactory } from '../../../scene/drawing.ts'
import type { ConnectorDirection, MarkAttributes, MarkerDescriptor, TextMark } from '../../../scene/ir.ts'
import { serializeMarkerResources } from '../../../scene/marker-resources.ts'
import { projectRoundedConnectorPath } from '../../../scene/rounded-connector-path.ts'
import { topRoundedRectPath } from '../../../scene/rounded-rect-paths.ts'
import { hashId } from '../../../scene/seed.ts'
import { prepareDisplayText, resolveLabelContent } from '../../../shared/display-text.ts'
import { graphClassNames } from '../../../shared/graph-classes.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { arrowheadDirection } from '../../../shared/relation-direction.ts'
import { escapeClassRelationshipKeyPart } from '../../../shared/relationship-key.ts'
import { mergeStyleProps } from '../../../shared/style-props.ts'
import { buildAccessibilityAttrs } from '../../../shared/svg-a11y.ts'
import { sanitizeDisplayLines } from '../../../shared/text-controls.ts'
import { diagramTitleFields, type ResolvedRenderStyle, STROKE_WIDTHS } from '../../../styles.ts'
import { buildShadowDefs, buildStyleBlock, type DiagramColors, svgOpenTag } from '../../../theme.ts'
import type { Point, RenderContext } from '../../../types.ts'
import { type ClassModel, type ClassRelationText, roleText } from './model.ts'
import { classNoteId, classPartIds } from './part-ids.ts'
import { boxOf, type ClassPlacement, type ClassRoute, pointOf, routePoints } from './place.ts'

const MEMBER_FONT_SIZE = 11
const ANNOTATION_FONT_SIZE = 10
const MEMBER_ROW = 20
type Child<T> = { node: T; indent: number }
type Relationship = ClassModel['diagram']['relationships'][number]
type HighlightRun = NonNullable<TextMark['spans']>[number]

/** The colours and options of one render request. */
export type ClassPaintContext = Pick<RenderContext<PositionedClassDiagram>, 'colors' | 'resolved'>

/** The id of one of the drawing's parts, distinct from every authored name. */
type PartIds = ReturnType<typeof classPartIds>

/** Card paint: default classDef, the card's assigned classes, then inline style. */
export function cardPaint(model: ClassModel, cls: ClassNode): Record<string, string> | undefined {
  const defs = model.diagram.classDefs
  if (!defs.size && !cls.inlineStyle) return undefined
  const defaults = cls.isInterface ? undefined : defs.get('default')
  let named = cls.className ? defs.get(cls.className) : undefined
  if (cls.className && !named && /\s/.test(cls.className)) {
    for (const name of graphClassNames(cls.className)) {
      const next = defs.get(name)
      if (next) named = named ? mergeStyleProps(named, next) : next
    }
  }
  if (!defaults && !named && !cls.inlineStyle) return undefined
  return { ...defaults, ...named, ...cls.inlineStyle }
}

/** Highlight runs stand in for a line the writer emits as plain characters. */
function highlightRuns(block: PixelTextBlock, spans: readonly HighlightRun[]): Pick<TextMark, 'spans'> {
  const line = block.lineBlocks.length === 1 ? block.lineBlocks[0]! : undefined
  const plain = !!line && !line.fragments && block.letterSpacing === 0 && /^[\x20-\x7e]*$/.test(block.text) && line.runs.every(run => !run.bold && !run.italic && !run.underline && !run.strikethrough) && spans.map(span => span.text).join('') === block.text
  return plain ? { spans } : {}
}

const pairKey = (rel: Relationship): string => `${escapeClassRelationshipKeyPart(rel.from)}->${escapeClassRelationshipKeyPart(rel.to)}`
/** Each relationship's `from->to#k` key in diagram order. */
function relationshipKeys(rels: readonly Relationship[]): string[] {
  const seen = new Map<string, number>()
  return rels.map(rel => { const key = pairKey(rel), k = seen.get(key) ?? 0; seen.set(key, k + 1); return `${key}#${k}` })
}
const direction = (rel: Relationship): ConnectorDirection => rel.from === rel.to ? 'self' : arrowheadDirection(rel.markerAt === 'from' || rel.markerAt === 'both', rel.markerAt === 'to' || rel.markerAt === 'both')
const endpoints = (rel: Relationship) => ({ from: rel.from, to: rel.to, start: { owner: { id: rel.from, role: 'class-box' as const } }, end: { owner: { id: rel.to, role: 'class-box' as const } } })
function endMarkers(rel: Relationship, resources: readonly MarkerDescriptor[]): { start?: MarkerDescriptor; end?: MarkerDescriptor } {
  const startType = rel.markerAt === 'from' || rel.markerAt === 'both' ? (rel.fromType ?? rel.type) : undefined
  const endType = rel.markerAt === 'to' || rel.markerAt === 'both' ? (rel.toType ?? rel.type) : undefined
  const startId = startType ? getMarkerDefId(startType) : null, endId = endType ? getMarkerDefId(endType) : null
  const start = startId ? resources.find(marker => marker.id === startId) : undefined, end = endId ? resources.find(marker => marker.id === endId) : undefined
  return { ...(start ? { start } : {}), ...(end ? { end } : {}) }
}
/** The rounded projection of a route; the clearance reads the endpoint markers. */
function rounded(rel: Relationship, points: readonly Point[], style: ResolvedRenderStyle) {
  return projectRoundedConnectorPath(points, style.edgeBendRadius, { metric: 'manhattan', terminalClearance: classRelationshipTerminalClearance(rel, style) })
}

/** Draw a placed class diagram with the given drawing factory. */
export function drawBasaltClass<T>(marks: DrawingFactory<T>, placement: ClassPlacement, ctx: ClassPaintContext): DrawingDocument<T> {
  const { model, slab } = placement, diagram = model.diagram, style = model.style
  const { colors, resolved } = ctx, options = resolved.renderOptions
  const font = colors.font ?? 'Inter', transparent = options.transparent ?? false, parts: T[] = []
  const width = placement.width, height = placement.height
  const uid = `class-${hashId(width, height, placement.cards.length, diagram.relationships.length)}`
  const titleId = `${uid}-title`, descId = `${uid}-desc`
  const rootAttrs = buildAccessibilityAttrs(diagram.accessibilityTitle, diagram.accessibilityDescription, titleId, descId)
  parts.push(marks.documentOpen({ id: 'prelude', width, height, colors, transparent, font, hasMonoFont: true }, svgOpenTag(width, height, colors, transparent, rootAttrs) + '\n' + buildStyleBlock(font, true, colors.shadow, colors.embedFontImport)))
  const resources = classMarkerResources(style), shadow = buildShadowDefs(colors)
  parts.push(marks.definitions({ id: 'defs', markerResources: resources }, ['<defs>', serializeMarkerResources(resources), ...(shadow ? [shadow] : []), '</defs>'].join('\n')))
  if (diagram.accessibilityTitle) parts.push(marks.documentContent({ id: 'title', role: 'chrome', nonPaint: 'accessibility' }, `<title id="${titleId}">${escapeXml(diagram.accessibilityTitle)}</title>`))
  if (diagram.accessibilityDescription) parts.push(marks.documentContent({ id: 'desc', role: 'chrome', nonPaint: 'accessibility' }, `<desc id="${descId}">${escapeXml(diagram.accessibilityDescription)}</desc>`))
  const part: PartIds = classPartIds(diagram.classes.map(cls => cls.id), placement.frames.map(frame => frame.path))
  if (placement.title) parts.push(marks.text(diagramTitleFields(placement.title, style, part)))

  for (const frame of placement.frames) parts.push(drawFrame(marks, part, placement, frame))
  const keys = relationshipKeys(diagram.relationships)
  diagram.relationships.forEach((rel, index) => parts.push(drawRelationship(marks, rel, routePoints(slab, placement.routes[index]!.path), pointOf(slab, placement.routes[index]!.label), style, part(`rel:${keys[index]}`), resources)))
  for (const card of placement.cards) parts.push(drawCard(marks, part, placement, card, options.security !== 'strict', colors))
  diagram.relationships.forEach((rel, index) => {
    const overlay = drawMarkerOverlay(marks, part, rel, routePoints(slab, placement.routes[index]!.path), style, index, part(`rel:${keys[index]}`), resources)
    if (overlay != null) parts.push(overlay)
  })
  placement.notes.forEach((_, index) => parts.push(drawNote(marks, part, placement, index)))
  diagram.relationships.forEach((rel, index) => parts.push(...drawRelationshipTexts(marks, part, placement, rel, placement.routes[index]!, keys[index]!, placement.model.relationText[index]!)))
  parts.push(marks.documentClose())
  return { family: 'class', width, height, colors, transparent, parts }
}

function drawFrame<T>(marks: DrawingFactory<T>, part: PartIds, placement: ClassPlacement, frame: ClassPlacement['frames'][number]): T {
  const style = placement.model.style, ns = frame.namespace, b = boxOf(placement.slab, frame.box), label = ns.label ?? ns.name
  const open = `<g class="namespace" data-id="${escapeAttr(frame.path)}" data-label="${escapeDisplayAttr(label)}"${frame.parentPath ? ` data-parent-id="${escapeAttr(frame.parentPath)}"` : ''}>`
  const stroke = style.groupBorderColor ?? 'var(--_node-stroke)', block = frame.labelBlock ?? roleText(style, resolveLabelContent(label, ns.labelContent), 'group', b.width - 2 * style.groupLabelPaddingX)
  const children: Child<T>[] = [
    { indent: 2, node: marks.shape({ id: part(`namespace-rect:${frame.path}`), role: 'group', geometry: { kind: 'rect', x: b.x, y: b.y, width: b.width, height: b.height, rx: style.groupCornerRadius, ry: style.groupCornerRadius }, paint: { fill: style.groupFillColor ?? 'var(--_group-fill)', stroke, strokeWidth: String(style.groupLineWidth) } }) },
    { indent: 2, node: marks.shape({ id: part(`namespace-header:${frame.path}`), role: 'group-header', geometry: { kind: 'path', d: topRoundedRectPath(b.x, b.y, b.width, frame.headerHeight, style.groupCornerRadius) }, paint: { fill: style.groupHeaderFillColor ?? 'var(--_group-hdr)', stroke, strokeWidth: String(style.groupLineWidth) } }) },
    { indent: 2, node: marks.text({ id: part(`namespace-label:${frame.path}`), role: 'group-header', text: block.text, block, x: b.x + style.groupLabelPaddingX, y: b.y + frame.headerHeight / 2, fontSize: style.groupHeaderFontSize, anchor: 'start', paint: { fill: style.groupTextColor ?? 'var(--_text-sec)' } }) },
  ]
  return marks.group({ id: part(`namespace:${frame.path}`), role: 'group', open, close: '</g>', children })
}

function drawCard<T>(marks: DrawingFactory<T>, part: PartIds, placement: ClassPlacement, card: ClassPlacement['cards'][number], interaction: boolean, colors: DiagramColors): T {
  const model = placement.model, style = model.style, cls = model.diagram.classes[card.node]!
  const { x, y, width, height } = boxOf(placement.slab, card.box), { headerHeight, attrHeight } = card
  const text = model.classText[card.node]!, labelBlock = text.label
  if (cls.isInterface) {
    return marks.group({
      id: part(`class:${cls.id}`), role: 'class-box', open: `<g class="class-interface" data-id="${escapeAttr(cls.id)}" data-label="${escapeDisplayAttr(cls.label)}" data-interface="true">`, close: '</g>',
      children: [{ indent: 2, node: marks.text({ id: part(`class:${cls.id}:name`), role: 'label', text: labelBlock.text, block: labelBlock, x: x + width / 2, y: y + headerHeight / 2, fontSize: labelBlock.fontSize, anchor: 'middle', paint: { fill: style.nodeTextColor ?? 'var(--_text)' } }) }],
    })
  }
  const annotationAttr = cls.annotation !== undefined ? ` data-annotation="${escapeAttr(cls.annotation)}"` : ''
  const classAttr = cls.className ? ` ${escapeAttr(cls.className)}` : '', dataClass = cls.className ? ` data-class="${escapeAttr(cls.className)}"` : ''
  const href = interaction ? model.classLinks[card.node] : undefined
  const link = href ? ` data-href="${escapeAttr(href)}" role="link" tabindex="0"` : ''
  const open = `<g class="class-node${classAttr}" data-id="${escapeAttr(cls.id)}" data-label="${escapeDisplayAttr(cls.label)}"${annotationAttr}${dataClass}${link}>`
  const children: Child<T>[] = []
  if (href && cls.tooltip !== undefined) children.push({ indent: 2, node: marks.documentContent({ id: part(`class:${cls.id}:tooltip`), role: 'chrome', nonPaint: 'interaction-metadata' }, `<title>${escapeXml(cls.tooltip)}</title>`) })
  const paint = cardPaint(model, cls), local = paint ?? {}
  const styleText = style.nodeTextColor !== undefined
  const headerInk = inkOnNodeFill(paint, colors, styleText ? undefined : (style.groupHeaderFillColor ?? 'var(--_group-hdr)'))
  const ink = inkOnNodeFill(paint, colors, styleText ? undefined : (style.nodeFillColor ?? 'var(--_node-fill)'))
  const boxStroke = local.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)'
  const parsedStrokeWidth = Number.parseFloat(local['stroke-width'] ?? '')
  const boxStrokeWidth = Number.isFinite(parsedStrokeWidth) && parsedStrokeWidth > 0 ? parsedStrokeWidth : style.nodeLineWidth
  const dash = local['stroke-dasharray'] !== undefined ? { strokeDasharray: local['stroke-dasharray'] } : {}
  children.push({ indent: 2, node: marks.shape({ id: part(`class:${cls.id}:box`), role: 'class-box', geometry: { kind: 'rect', x, y, width, height, rx: style.cornerRadius ?? 0, ry: style.cornerRadius ?? 0 }, paint: { fill: local.fill ?? style.nodeFillColor ?? 'var(--_node-fill)', stroke: boxStroke, strokeWidth: String(boxStrokeWidth), ...dash } }) })
  children.push({ indent: 2, node: marks.shape({ id: part(`class:${cls.id}:header`), role: 'group-header', geometry: { kind: 'path', d: topRoundedRectPath(x, y, width, headerHeight, style.cornerRadius ?? 0) }, paint: { fill: local.fill ?? style.groupHeaderFillColor ?? 'var(--_group-hdr)', stroke: boxStroke, strokeWidth: String(boxStrokeWidth), ...dash } }) })
  let nameY = y + headerHeight / 2
  if (cls.annotation !== undefined) {
    children.push({ indent: 2, node: marks.text({ id: part(`class:${cls.id}:annotation`), role: 'label', text: text.annotation!.text, block: text.annotation!, x: x + width / 2, y: y + 12, fontSize: ANNOTATION_FONT_SIZE, fontStyle: 'italic', anchor: 'middle', paint: { fill: headerInk(style.nodeTextColor ?? 'var(--_text-muted)') } }) })
    nameY = y + headerHeight / 2 + 6
  }
  children.push({ indent: 2, node: marks.text({ id: part(`class:${cls.id}:name`), role: 'label', text: labelBlock.text, block: labelBlock, x: x + width / 2, y: nameY, fontSize: style.nodeLabelFontSize, anchor: 'middle', paint: { fill: headerInk(style.nodeTextColor ?? 'var(--_text)') } }) })
  const attrTop = y + headerHeight, methodTop = attrTop + attrHeight
  children.push({ indent: 2, node: drawDivider(marks, part, cls.id, 'attrs', x, attrTop, width, style, local['stroke-dasharray']) })
  cls.attributes.forEach((member, i) => children.push({ indent: 2, node: drawMember(marks, model, member, text.attributes[i]!, x + style.nodePaddingX, attrTop + 4 + i * MEMBER_ROW + MEMBER_ROW / 2, part(`member:${cls.id}:${showClassText(member.name)}`, ['attribute', cls.id, i]), ink) }))
  children.push({ indent: 2, node: drawDivider(marks, part, cls.id, 'methods', x, methodTop, width, style, local['stroke-dasharray']) })
  cls.methods.forEach((member, i) => children.push({ indent: 2, node: drawMember(marks, model, member, text.methods[i]!, x + style.nodePaddingX, methodTop + 4 + i * MEMBER_ROW + MEMBER_ROW / 2, part(`member:${cls.id}:${showClassText(member.name)}`, ['method', cls.id, i]), ink) }))
  return marks.group({ id: part(`class:${cls.id}`), role: 'class-box', open, close: '</g>', children })
}

function drawDivider<T>(marks: DrawingFactory<T>, part: PartIds, id: string, which: 'attrs' | 'methods', x: number, y: number, width: number, style: ResolvedRenderStyle, strokeDasharray?: string): T {
  return marks.shape({
    id: part(`class:${id}:divider:${which}`), role: 'class-box', identity: false, owner: { id, role: 'class-box' },
    geometry: { kind: 'line', x1: x, y1: y, x2: x + width, y2: y },
    paint: { stroke: style.nodeBorderColor ?? 'var(--_node-stroke)', strokeWidth: String(Math.min(style.nodeLineWidth, STROKE_WIDTHS.innerBox)), ...(strokeDasharray !== undefined ? { strokeDasharray } : {}) },
  })
}

/** A member in highlighted runs: visibility, name, separator and type. */
function drawMember<T>(marks: DrawingFactory<T>, model: ClassModel, member: ClassMember, block: PixelTextBlock, x: number, y: number, id: string, ink: (tone: string) => string): T {
  const style = model.style, plain = sanitizeDisplayLines(memberToString(member)), nameInk = ink(style.nodeTextColor ?? 'var(--_text-sec)')
  const spans: HighlightRun[] = []
  if (!member.isMethod && member.sourceText) {
    if (member.visibility && plain.startsWith(member.visibility)) spans.push({ text: member.visibility, fill: ink('var(--_text-faint)') }, { text: plain.slice(1), fill: nameInk })
    else spans.push({ text: plain, fill: nameInk })
  } else {
    if (member.visibility) spans.push({ text: `${member.visibility} `, fill: ink('var(--_text-muted)') })
    spans.push({ text: showClassText(member.isMethod ? `${member.name}(${member.params || ''})` : member.name), fill: nameInk })
    if (member.type) spans.push({ text: ': ', fill: ink('var(--_text-faint)') }, { text: showClassText(member.type), fill: ink('var(--_text-muted)') })
  }
  return marks.text({
    id, role: 'member', text: plain, block, x, y, fontSize: MEMBER_FONT_SIZE, anchor: 'start', paint: { fill: nameInk },
    ...(member.isAbstract ? { fontStyle: 'italic' as const } : {}), ...(member.isStatic ? { textDecoration: 'underline' as const } : {}),
    ...highlightRuns(block, spans), attributes: { className: 'mono' },
  })
}

function drawNote<T>(marks: DrawingFactory<T>, part: PartIds, placement: ClassPlacement, index: number): T {
  const style = placement.model.style, place = placement.notes[index]!, note = placement.model.diagram.notes[place.note]!, slab = placement.slab
  const b = boxOf(slab, place.box), target = pointOf(slab, place.target), anchor = pointOf(slab, place.anchor)
  const stroke = style.groupBorderColor ?? 'var(--_node-stroke)', children: Child<T>[] = []
  if (target) {
    children.push({
      node: marks.connector({
        id: part(`class-note:${index}:connector`), role: 'relationship',
        geometry: { kind: 'line', x1: target.x, y1: target.y, x2: anchor?.x ?? b.x, y2: anchor?.y ?? b.y + b.height / 2 },
        lineStyle: 'dashed', paint: { stroke, strokeWidth: '1', strokeDasharray: '4 3' },
        ...(note.for ? { endpoints: { from: note.for, to: classNoteId(part, index), start: { owner: { id: note.for, role: 'class-box' } }, end: { owner: { id: classNoteId(part, index), role: 'note' } } } } : {}),
        attributes: { className: 'class-note-connector' },
      }),
      indent: 2,
    })
  }
  children.push({ node: marks.shape({ id: part(`class-note:${index}:box`), role: 'note', geometry: { kind: 'polygon', points: noteOutline(b.x, b.y, b.width, b.height) }, paint: { fill: style.groupFillColor ?? 'var(--_group-hdr)', stroke, strokeWidth: '1' } }), indent: 2 })
  children.push({ node: marks.text({ id: part(`class-note:${index}:label`), role: 'label', text: placement.model.noteText[place.note]!.text, block: placement.model.noteText[place.note]!, x: b.x + b.width / 2, y: b.y + b.height / 2, fontSize: 12, anchor: 'middle', paint: { fill: style.groupTextColor ?? 'var(--_text)' } }), indent: 2 })
  return marks.group({ id: classNoteId(part, index), role: 'note', open: `<g class="class-note" data-note-index="${index}"${note.for ? ` data-for="${escapeAttr(note.for)}"` : ''}>`, close: '</g>', children })
}

function drawRelationship<T>(marks: DrawingFactory<T>, rel: Relationship, points: Point[], labelPosition: Point | undefined, style: ResolvedRenderStyle, id: string, resources: readonly MarkerDescriptor[]): T {
  const labels = rel.label ? [{ text: rel.label, textContent: { value: rel.label, prepared: prepareDisplayText(resolveLabelContent(rel.label, rel.labelContent)) }, ...(labelPosition ? { anchor: labelPosition } : {}) }] : []
  if (points.length < 2) return marks.connector({ id, role: 'relationship', geometry: { kind: 'polyline', points }, lineStyle: 'invisible', paint: {}, endpoints: endpoints(rel), relationship: { kind: rel.type, direction: direction(rel) }, labels })
  const dashed = classRelationshipLineStyle(rel) === 'dashed', lineStyle = dashed ? 'dashed' : 'solid'
  const { start, end } = endMarkers(rel, resources)
  const attributes: MarkAttributes = {
    className: 'class-relationship',
    data: {
      type: rel.type, 'relation-type': rel.type, 'marker-at': rel.markerAt,
      ...(rel.label ? { label: sanitizeDisplayLines(rel.label) } : {}),
      ...(rel.fromCardinality ? { 'from-cardinality': rel.fromCardinality } : {}),
      ...(rel.toCardinality ? { 'to-cardinality': rel.toCardinality } : {}),
    },
  }
  const paint = { stroke: style.edgeStrokeColor ?? 'var(--_line)', strokeWidth: String(style.lineWidth), ...(dashed ? { strokeDasharray: '6 4' } : {}) }
  const markers = { ...(start ? { start } : {}), mid: [], ...(end ? { end } : {}) }
  const route = { ownership: 'layout', bendRadius: style.edgeBendRadius, labelAnchors: labelPosition ? [labelPosition] : [] } as const
  const semantics = { endpoints: endpoints(rel), relationship: { kind: rel.type, direction: direction(rel) }, route, labels } as const
  if (style.edgeBendRadius > 0 && points.length > 2) {
    const projection = rounded(rel, points, style)
    return marks.connector({ id, role: 'relationship', geometry: projection.geometry, lineStyle, paint, markers, ...semantics, route: { ...route, contours: projection.contours }, attributes })
  }
  return marks.connector({ id, role: 'relationship', geometry: { kind: 'polyline', points }, lineStyle, paint, markers, ...semantics, attributes })
}

/** Marker-only carrier painted above the cards, so card fills never cover an
 * endpoint symbol; the connector behind stays the semantic authority. */
function drawMarkerOverlay<T>(marks: DrawingFactory<T>, part: PartIds, rel: Relationship, points: Point[], style: ResolvedRenderStyle, index: number, relationshipId: string, resources: readonly MarkerDescriptor[]): T | null {
  if (points.length < 2) return null
  const { start, end } = endMarkers(rel, resources)
  if (!start && !end) return null
  const fields = {
    id: part(`marker-overlay:${index}`), role: 'chrome' as const, owner: { id: relationshipId, role: 'relationship' as const }, lineStyle: 'solid' as const,
    paint: { fill: 'none', stroke: style.edgeStrokeColor ?? 'var(--_line)', strokeWidth: String(style.lineWidth) }, stroke: { opacity: 0 },
    endpoints: endpoints(rel), relationship: { kind: 'marker-carrier' },
    markers: { ...(start ? { start } : {}), mid: [], ...(end ? { end } : {}) },
    hit: { pointerEvents: 'none' as const }, attributes: { className: 'class-marker-overlay', ariaHidden: true as const },
  }
  if (style.edgeBendRadius > 0 && points.length > 2) {
    const projection = rounded(rel, points, style)
    return marks.connector({ ...fields, geometry: projection.geometry, route: { contours: projection.contours } })
  }
  return marks.connector({ ...fields, geometry: { kind: 'polyline', points } })
}

/** Caption and cardinalities on a page-coloured halo; a relationship with
 * none keeps one empty part. */
function drawRelationshipTexts<T>(marks: DrawingFactory<T>, part: PartIds, placement: ClassPlacement, rel: Relationship, route: ClassRoute, key: string, blocks: ClassRelationText): T[] {
  const model = placement.model, style = model.style, slab = placement.slab, points = routePoints(slab, route.path)
  if ((!rel.label && !rel.fromCardinality && !rel.toCardinality) || points.length < 2) return [marks.documentContent({ id: part(`rel-labels:${key}`), role: 'chrome' }, '')]
  const out: T[] = []
  const paint = { fill: style.edgeTextColor ?? 'var(--_text-muted)', stroke: 'var(--bg)', strokeWidth: String(RELATION_LABEL_HALO_WIDTH), strokeLinejoin: 'round' as const, paintOrder: 'stroke' }
  // The texts are the relationship's (drawn content).
  const owner = { id: part(`rel:${key}`), role: 'relationship' as const }
  if (rel.label) {
    const at = pointOf(slab, route.label) ?? points[Math.floor(points.length / 2)]!, block = blocks.label!
    out.push(marks.text({ id: part(`rel-label:${key}`), role: 'label', owner, text: block.text, block, x: at.x, y: at.y - RELATION_LABEL_OFFSET_Y, fontSize: style.edgeLabelFontSize, anchor: 'middle', paint }))
  }
  for (const side of ['from', 'to'] as const) {
    if (!rel[`${side}Cardinality`]) continue
    // The prepared block's display text, as the label's: it shows a control
    // as the display rule shows one.
    const at = pointOf(slab, route[`${side}Cardinality`]) ?? fallbackCardinality(points, side), block = blocks[side]!
    out.push(marks.text({ id: part(`rel-card:${key}:${side}`), role: 'cardinality', owner, text: block.text, block, x: at.x, y: at.y, fontSize: style.edgeLabelFontSize, anchor: 'middle', paint }))
  }
  return out
}
function fallbackCardinality(points: readonly Point[], side: 'from' | 'to'): Point {
  const p = side === 'from' ? points[0]! : points.at(-1)!, q = side === 'from' ? points[1]! : points.at(-2)!, dx = q.x - p.x, dy = q.y - p.y
  return Math.abs(dx) > Math.abs(dy) ? { x: p.x + (dx > 0 ? 14 : -14), y: p.y - 10 } : { x: p.x - 14, y: p.y + (dy > 0 ? 14 : -14) }
}
