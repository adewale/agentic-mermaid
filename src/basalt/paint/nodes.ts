// Basalt's node paint operations: one program per node body (rectangle,
// diamond, classic and semantic numeric outlines, semantic paths, and the
// image and icon media bodies), its label and its semantic wrapper, over the
// writer's frame references. The shared kernels (shape outlines, label rooms,
// media placement, icon artwork, text ink) are called on Basalt's own source
// rows; nothing here reads a positioned graph or the old node painters.
import { FLOWCHART_V11_SHAPES } from '../../flowchart-shapes.ts'
import { flowchartImagePlacement } from '../../flowchart-image.ts'
import { resolveInlineNodeTextColor, toneOnFill } from '../../color-resolver.ts'
import { authoredStrokeDasharray } from '../../graph-shape-style.ts'
import { graphTextBlock } from '../../graph-text.ts'
import { resolveMindmapIcon, resolveMindmapIconArtwork } from '../../mindmap/icons.ts'
import { semanticChildId, type SvgSemanticIdentity } from '../../scene/identity.ts'
import type { MarkPaint, SceneOwner, SceneRole, SemanticChannels } from '../../scene/ir.ts'
import { drawPathArtworkProgram, visitGroupMarkFields, type MarkFieldWrite } from '../../scene/marks.ts'
import { visitPathGeometryFields } from '../../scene/path-geometry-fields.ts'
import type { DrawingFactory, GraphDiamondGeometryProgram, GraphDiamondNodeFactory, GraphGroupFieldProgram, GraphIconFallbackNodeFactory, GraphImageChildFields, GraphImageNodeFactory, GraphKnownIconNodeFactory, GraphNodeGroupRecipe, GraphNumericNodeFactory, GraphNumericNodeRecipe, GraphRectangleGeometryProgram, GraphRectangleNodeFactory, GraphSemanticPathNodeFactory } from '../../scene/drawing.ts'
import { labelOutsideShape, rectangleLabelCenter, shapeLabelCenter } from '../../shape-label-room.ts'
import { applyShapeStrokeDash, diamondDrawingVertices, isSemanticPathShape, paintsNodeFill, rectangleDrawingRadii, rectangleShapeRadius, semanticNodePathOutline, shapeOutline, shapeSurfacePaint, type ShapeRoutingInput } from '../../shape-outline.ts'
import { resolveLabelContent } from '../../shared/display-text.ts'
import { iconFallbackToken } from '../../shared/icon-fallback.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import type { DiagramColors } from '../../theme.ts'
import type { PositionedNode } from '../../types.ts'
import { refuse } from '../svg/graph-presentation.ts'
import type { BasaltMarks } from './marks.ts'
import { nodeRole } from '../graph/node-role.ts'
import { writerStrokeWidth } from '../../shared/css-pixel-length.ts'

/** A node's source declarations, without coordinates: the frame is the writer's. */
export type NodePaintSource = Pick<PositionedNode, 'id' | 'label' | 'labelContent' | 'labelBlock' | 'shape' | 'semanticShape' | 'borders' | 'inlineStyle' | 'href' | 'floatingNoteId' | 'icon' | 'iconFallbackBlock' | 'image' | 'imageFrame'> & { readonly classNames?: readonly string[] }
type Frame = Readonly<{ x: number; y: number; width: number; height: number }>
type Body = Pick<NodePaintSource, 'shape' | 'semanticShape' | 'borders'>
type Media = Pick<NodePaintSource, 'icon' | 'image' | 'imageFrame'>

/** The writer's factories for each node body, over numeric frame references. */
export interface NodePaintFactories<T> {
  readonly rectangles: GraphRectangleNodeFactory<T, number>
  readonly diamonds: GraphDiamondNodeFactory<T, number>
  readonly numerics: GraphNumericNodeFactory<T, number>
  readonly paths: GraphSemanticPathNodeFactory<T, number>
  readonly images: GraphImageNodeFactory<T, number>
  readonly icons: GraphIconFallbackNodeFactory<T, number>
  readonly knownIcons: GraphKnownIconNodeFactory<T, number>
}

// ---------------------------------------------------------------------------
// Body programs. Exactly one applies to a node; `nodePaintProgram` chooses it.
// ---------------------------------------------------------------------------

const CLASSIC_NUMERIC_SHAPES: ReadonlySet<string> = new Set(['rectangle', 'rounded', 'diamond', 'stadium', 'circle', 'ellipse', 'doublecircle', 'hexagon', 'cylinder', 'asymmetric', 'trapezoid', 'trapezoid-alt', 'lean-r', 'lean-l', 'subroutine', 'state-start', 'state-end', 'state-fork', 'state-join', 'state-choice', 'state-history'])
/** Semantic shapes whose outline is a numeric primitive (not a path). */
const NUMERIC_SEMANTIC_SHAPES: ReadonlySet<string> = new Set([
  'rect', 'rounded', 'stadium', 'cyl', 'diam', 'hex', 'lean-r', 'lean-l', 'trap-b', 'trap-t', 'circle', 'dbl-circ', 'fr-rect', 'odd',
  'bang', 'notch-rect', 'hourglass', 'bolt', 'datastore', 'h-cyl', 'lin-cyl', 'curv-trap', 'div-rect', 'tri', 'fork', 'win-pane', 'f-circ', 'lin-rect', 'sl-rect', 'fr-circ', 'notch-pent', 'flip-tri', 'st-rect', 'sm-circ', 'cross-circ', 'tag-rect',
])
const noMedia = (node: Media): boolean => node.icon === undefined && node.image === undefined && node.imageFrame === undefined
const allBorders = (node: Body): boolean => node.borders === undefined || ['l', 'r', 't', 'b'].every(side => node.borders!.includes(side))
/** A classic numeric shape with no semantic program; both pipelines classify
 * node bodies with these tables. */
export function isClassicNumericShape(node: Pick<Body, 'shape' | 'semanticShape'>): boolean { return CLASSIC_NUMERIC_SHAPES.has(node.shape) && node.semanticShape === undefined }
const classicBody = (node: Body): boolean => isClassicNumericShape(node) && (node.shape !== 'rectangle' || allBorders(node))
const numericSemanticBody = (node: Body): boolean => node.semanticShape !== undefined
  ? NUMERIC_SEMANTIC_SHAPES.has(node.semanticShape) && FLOWCHART_V11_SHAPES[node.semanticShape]?.geometry === node.shape
  : node.shape === 'rectangle' && !allBorders(node)
const semanticPathBody = (node: Body): boolean => isSemanticPathShape(node.semanticShape) && FLOWCHART_V11_SHAPES[node.semanticShape!]?.geometry === node.shape
/** A media node's body: a numeric or path outline, or the plain media frame. */
const mediaBody = (node: Body): boolean => classicBody(node) || numericSemanticBody(node) || semanticPathBody(node)
  || (node.semanticShape === 'icon' || node.semanticShape === 'image') && ['rectangle', 'rounded', 'circle'].includes(node.shape) && (node.shape !== 'rectangle' || allBorders(node))

export type NodePaintProgram = 'rectangle' | 'diamond' | 'classic-numeric' | 'numeric-semantic' | 'semantic-path' | 'floating-note' | 'known-icon' | 'unknown-icon' | 'image'
/** The one body program that paints `node`, or undefined when none does. */
export function nodePaintProgram(node: Body & Media): NodePaintProgram | undefined {
  if (noMedia(node)) {
    if (node.shape === 'diamond' && node.semanticShape === undefined) return 'diamond'
    // Agentflow's service body is a rounded rectangle with the theme's radius.
    if ((node.shape === 'rectangle' || node.shape === 'rounded' || node.shape === 'service') && node.semanticShape === undefined && allBorders(node)) return 'rectangle'
    if (classicBody(node)) return 'classic-numeric'
    if (numericSemanticBody(node)) return 'numeric-semantic'
    if (semanticPathBody(node)) return 'semantic-path'
    // A State note declared on its own (`note "text" as N1`) is a node whose
    // outline is the folded note polygon and whose role is the note's.
    if (node.shape === 'state-note' && node.semanticShape === undefined) return 'floating-note'
    return undefined
  }
  // The icon is chosen before the image, as the source declares them.
  if (node.icon) {
    if (node.imageFrame === undefined || !mediaBody(node)) return undefined
    if (resolveMindmapIconArtwork(node.icon)) return 'known-icon'
    return resolveMindmapIcon(node.icon) ? undefined : 'unknown-icon'
  }
  return node.icon === undefined && typeof node.image === 'string' && node.image.length > 0 && node.imageFrame !== undefined && mediaBody(node) ? 'image' : undefined
}

/** The writer's admission of a numeric outline body, media bodies included. */
export function isNumericNodeBody(node: Body): boolean {
  return classicBody(node) || numericSemanticBody(node) || (node.semanticShape === 'icon' || node.semanticShape === 'image') && ['rectangle', 'rounded', 'circle'].includes(node.shape) && (node.shape !== 'rectangle' || allBorders(node))
}
/** The writer's admission of a classic numeric body. */
export function isClassicNumericNodeBody(node: Body): boolean { return classicBody(node) }
/** The writer's admission of a numeric semantic body. */
export function isNumericSemanticNodeBody(node: Body): boolean { return numericSemanticBody(node) }
/** The writer's admission of a semantic path body. */
export function isSemanticPathNodeBody(node: Body): boolean { return semanticPathBody(node) }

/** These bodies draw their first or only rectangle as the whole source frame;
 * the others derive their outline, even where Float64 makes them coincide. */
function usesSourceFrame(node: Pick<NodePaintSource, 'shape' | 'semanticShape'>): boolean {
  if (node.semanticShape === 'icon' || node.semanticShape === 'image') return node.shape === 'rectangle' || node.shape === 'rounded'
  return node.semanticShape === undefined
    ? ['rectangle', 'rounded', 'service', 'stadium', 'state-fork', 'state-join', 'subroutine'].includes(node.shape)
    : ['rect', 'rounded', 'stadium', 'fr-rect', 'div-rect', 'win-pane', 'lin-rect', 'tag-rect'].includes(node.semanticShape)
}
/** Unnamed terminals, bars and choices have no label; history keeps H/H*. */
export function nodeHasLabel(node: Pick<NodePaintSource, 'shape' | 'label'>): boolean {
  return !!node.label || !['state-start', 'state-end', 'state-fork', 'state-join', 'state-choice'].includes(node.shape)
}
/** A floating State note is a node in the graph but a note to its readers. */
export { nodeRole }
export function nodeChildIds(id: string): { shape: string; label: string } {
  return { shape: `node-shape:${id}`, label: `node-label:${id}` }
}

// ---------------------------------------------------------------------------
// Paint, ink and the semantic wrapper.
// ---------------------------------------------------------------------------

/** Inline `style` paint overrides the Style, which overrides the theme variables. */
function nodeShapePaint(inlineStyle: NodePaintSource['inlineStyle'], style: ResolvedRenderStyle) {
  const fill = inlineStyle?.fill ?? style.nodeFillColor ?? 'var(--_node-fill)'
  const stroke = inlineStyle?.stroke ?? style.nodeBorderColor ?? 'var(--_node-stroke)'
  const strokeWidth = writerStrokeWidth(inlineStyle?.['stroke-width']) ?? String(style.nodeLineWidth)
  return { fill, stroke, strokeWidth, strokeDasharray: authoredStrokeDasharray(inlineStyle?.['stroke-dasharray']) ?? undefined }
}
function selectedSurfacePaint(inlineStyle: NodePaintSource['inlineStyle'], style: ResolvedRenderStyle): MarkPaint {
  const paint = nodeShapePaint(inlineStyle, style), selected = shapeSurfacePaint(paint)
  if (paint.strokeDasharray !== undefined) applyShapeStrokeDash(selected, paint.strokeDasharray)
  return selected
}
function outlineFields(node: ShapeRoutingInput, id: string, style: ResolvedRenderStyle, paint = nodeShapePaint(node.inlineStyle, style)): GraphNumericNodeRecipe {
  const piece = shapeOutline(node, paint, style.cornerRadius)
  return { id: nodeChildIds(id).shape, role: nodeRole(node), geometry: piece.geometry, paint: piece.paint,
    ...(piece.childPaints ? { childPaints: piece.childPaints } : {}), ...(piece.solid ? { solidFill: true } : {}) }
}
/** The label and media ink: the author's color, else the Style's text color,
 * else the theme text tone inked for the fill it sits on (the page, for a
 * shape that paints no fill or a symbol whose label sits beside it). */
function nodeTextInk(node: Pick<NodePaintSource, 'shape' | 'semanticShape' | 'inlineStyle'>, style: ResolvedRenderStyle, colors: DiagramColors): string {
  const onNode = style.nodeTextColor ?? (node.inlineStyle?.fill || !paintsNodeFill(node) || labelOutsideShape(node)
    ? 'var(--_text)'
    : toneOnFill('var(--_text)', style.nodeFillColor ?? 'var(--_node-fill)', colors))
  return resolveInlineNodeTextColor(node.inlineStyle, onNode)
}
export function groupFieldProgram(id: string, role: SceneRole, identity: SvgSemanticIdentity, channels?: SemanticChannels, owner?: SceneOwner, join = '\n', transform?: Parameters<typeof visitGroupMarkFields>[0]['transform']): GraphGroupFieldProgram {
  const fields = { id, role, channels, ...(transform ? { transform } : {}) }, subject = owner ?? { id: identity.id, role: identity.role }
  const program: GraphGroupFieldProgram = (open, close, children, write) => visitGroupMarkFields(fields, open, close, children, join, identity, subject, undefined, write)
  return Object.assign(program, { paintContext: { ...(transform ? { transform } : {}) } })
}

/** Body, optional media and label inside the node's semantic group. */
function nodeGroup<T>(marks: BasaltMarks<T>, node: NodePaintSource, frame: Frame, shape: T, label: T | null, media: T | undefined, includeInteraction: boolean): T {
  // Authored class names (#81) follow the structural `node` class, reduced to
  // CSS identifier characters.
  const userClasses = (node.classNames ?? []).map(c => c.replace(/[^A-Za-z0-9_-]/g, '')).filter(Boolean)
  const className = ['node', ...(node.shape === 'state-note' ? ['state-note'] : []), ...userClasses].join(' ')
  const channels: SemanticChannels | undefined = node.shape === 'state-start' ? { status: 'start' } : node.shape === 'state-end' ? { status: 'end' } : undefined
  const children: Array<{ node: T; indent: number }> = [{ indent: 2, node: shape }]
  if (media != null) children.push({ indent: 2, node: media })
  if (label != null) children.push({ indent: 2, node: label })
  const semantic = node.semanticShape || undefined, href = includeInteraction && node.href ? node.href : undefined, floatingNoteId = node.floatingNoteId
  const role = nodeRole(node)
  const recipe: GraphNodeGroupRecipe<T> = {
    id: `node:${node.id}`, publicId: node.id, role, className, label: node.label, shape: node.shape,
    ...(semantic ? { semanticShape: semantic } : {}), ...(href ? { href } : {}),
    ...(floatingNoteId !== undefined ? { floatingNoteId } : {}), children, channels,
    ...(label != null && node.label.trim() ? { labelChild: label, frameChild: shape, labelObligation: { id: node.id, frame: 'node', available: { x: frame.x, y: frame.y, width: frame.width, height: frame.height } } } : {}),
  }
  return marks.graphNodeGroup(recipe, groupFieldProgram(recipe.id, role, { id: node.id, role, classNames: className.split(' ') }, channels))
}
/** The main label at `centre` (else the shape's label centre), then the group. */
function labelledNode<T>(marks: BasaltMarks<T>, node: NodePaintSource, frame: Frame, shape: T, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean, centre?: Readonly<{ x: number; y: number }>, media?: (ink: string) => T): T {
  const ink = nodeTextInk(node, style, colors)
  let label: T | null = null
  if (nodeHasLabel(node)) {
    const block = node.labelBlock ?? graphTextBlock(resolveLabelContent(node.label, node.labelContent), style, 'node')
    const at = centre ?? (node.semanticShape === undefined ? rectangleLabelCenter(frame.x, frame.y, frame.width, frame.height) : shapeLabelCenter({ ...frame, semanticShape: node.semanticShape }, block))
    label = marks.text({ id: nodeChildIds(node.id).label, role: 'label', text: block.text, block, x: at.x, y: at.y, fontSize: style.nodeLabelFontSize, anchor: 'middle', paint: { fill: ink } })
  }
  return nodeGroup(marks, node, frame, shape, label, media?.(ink), includeInteraction)
}

// ---------------------------------------------------------------------------
// Media: body, image placeholder, icon artwork and the unresolved icon token.
// ---------------------------------------------------------------------------

function mediaBodyShape<T>(marks: DrawingFactory<T>, factory: Pick<GraphImageNodeFactory<T, number>, 'frame' | 'body' | 'path'>, at: number, node: NodePaintSource, style: ResolvedRenderStyle): { frame: Frame; shape: T } {
  const frame = factory.frame(at), body: ShapeRoutingInput = { ...frame, shape: node.shape, semanticShape: node.semanticShape, inlineStyle: node.inlineStyle, borders: node.borders }
  const paint = nodeShapePaint(node.inlineStyle, style)
  if (semanticPathBody(node)) {
    const selected = semanticNodePathOutline(body, paint, true)
    if (!selected) throw new TypeError('Missing source body path program')
    return { frame, shape: factory.path(marks, at, { id: nodeChildIds(node.id).shape, role: 'node', ...selected }) }
  }
  return { frame, shape: factory.body(marks, at, outlineFields(body, node.id, style, paint), usesSourceFrame(node) ? 'full-frame' : 'derived') }
}
/** A media node's image area and the centre of its main label below it. */
function mediaArea(frame: Frame, node: NodePaintSource) {
  const area = flowchartImagePlacement(frame, node.imageFrame!, node.labelBlock!), size = Math.min(area.image.width, area.image.height)
  return { size, cx: area.image.x + area.image.width / 2, y: area.image.y + (area.image.height - size) / 2, label: { x: frame.x + frame.width / 2, y: area.labelCenterY } }
}
function imagePlaceholder<T>(marks: DrawingFactory<T>, factory: GraphImageNodeFactory<T, number>, at: number, node: NodePaintSource, frame: Frame, ink: string): T {
  const id = node.id, source = node.image!, imageFrame = node.imageFrame!
  const { image: area } = flowchartImagePlacement(frame, imageFrame, node.labelBlock!)
  const glyph = Math.min(area.width, area.height) * 0.6
  const left = area.x + (area.width - glyph) / 2, top = area.y + (area.height - glyph * 0.72) / 2
  const x0 = left + glyph * .08, y0 = top + glyph * .62, x1 = left + glyph * .36, y1 = top + glyph * .34, x2 = left + glyph * .52, y2 = top + glyph * .48, x3 = left + glyph * .7, y3 = top + glyph * .3, x4 = left + glyph * .92
  const sunX = left + glyph * .72, sunY = top + glyph * .14, sunRadius = glyph * .07
  const children = [{ id: `node:${id}:image:frame`, role: 'icon' }, { id: `node:${id}:image:sun`, role: 'icon' }, { id: `node:${id}:image:landscape`, role: 'icon' }] as const
  const owner = { id, role: 'node' as const }, imageId = `node:${id}:image`
  const framePaint = { fill: 'none', stroke: ink, strokeWidth: '1', strokeDasharray: '4 3' }, paint = { fill: 'none', stroke: ink, strokeWidth: '1.2' }
  const child = (identity: typeof children[number], paint: MarkPaint): GraphImageChildFields => geometry => ({ id: identity.id, role: identity.role, owner, geometry, paint })
  const frameGeometry = (write: MarkFieldWrite): void => { write('kind', 'rect'); write('x', area.x); write('y', area.y); write('width', area.width); write('height', area.height); write('rx', 2) }
  const sunGeometry = (write: MarkFieldWrite): void => { write('kind', 'circle'); write('cx', sunX); write('cy', sunY); write('r', sunRadius) }
  return factory.placeholder(marks, at, { id: imageId, children, source, imageFrame, frame: area, sun: { cx: sunX, cy: sunY, r: sunRadius }, landscape: [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }, { x: x4, y: y0 }], ink }, {
    frameGeometry, sunGeometry, landscapeGeometry: visitPathGeometryFields,
    children: [child(children[0], framePaint), child(children[1], paint), child(children[2], paint)],
    group: groupFieldProgram(imageId, 'icon', { id: imageId, role: 'icon', classNames: ['flowchart-image-placeholder'] }, undefined, owner, ''),
  })
}
function iconArtwork<T>(marks: DrawingFactory<T>, factory: GraphKnownIconNodeFactory<T, number>, at: number, node: NodePaintSource, cx: number, y: number, size: number, ink: string): T {
  const programs = resolveMindmapIconArtwork(node.icon!)!.programs, scale = size / 24, id = `node:${node.id}:icon`
  const transform = { kind: 'matrix' as const, a: scale, b: 0, c: 0, d: scale, e: cx - size / 2, f: y }, owner = { id: node.id, role: 'node' as const }, paint = { fill: ink, stroke: ink, strokeWidth: '0.8' }
  return factory.artwork(marks, at, { id, icon: node.icon!, programs, children: programs.map((_program, index) => ({ id: semanticChildId(id, 'path', index), role: 'icon' })), x: cx - size / 2, y, scale, size, ink },
    (source, open, close) => drawPathArtworkProgram(source, { id, paths: programs, open, transform, owner, paint }, close),
    groupFieldProgram(id, 'icon', { id, role: 'icon', classNames: ['flowchart-icon'] }, undefined, owner, '', transform))
}
/** The unresolved icon's token, its line centred in the image area. */
function iconFallbackFields(node: NodePaintSource, cx: number, y: number, size: number, ink: string): Parameters<DrawingFactory<never>['text']>[0] {
  return { id: `node:${node.id}:icon`, role: 'icon', owner: { id: node.id, role: 'node' }, text: iconFallbackToken(node.icon!), block: node.iconFallbackBlock,
    x: cx, y: y + size / 2 + 10 * 0.35, fontSize: 10, anchor: 'middle', paint: { fill: ink }, baselineShift: 0,
    attributes: { className: 'flowchart-icon-fallback', data: { icon: node.icon! } } }
}

// ---------------------------------------------------------------------------
// The node paint operation.
// ---------------------------------------------------------------------------

/** Paint one node with the program `nodePaintProgram` selects; a node no
 * program paints is refused. */
export function paintNode<T>(marks: BasaltMarks<T>, factories: NodePaintFactories<T>, at: number, node: NodePaintSource, style: ResolvedRenderStyle, colors: DiagramColors, includeInteraction: boolean): T {
  switch (nodePaintProgram(node)) {
    case undefined: return refuse()
    case 'rectangle': {
      const frame = factories.rectangles.frame(at), paint = selectedSurfacePaint(node.inlineStyle, style)
      const { rx, ry } = rectangleDrawingRadii(node.inlineStyle, frame.width, frame.height, rectangleShapeRadius(node.shape as 'rectangle' | 'rounded' | 'service', style.cornerRadius))
      const geometry: GraphRectangleGeometryProgram = write => { write('kind', 'rect'); write('x', frame.x); write('y', frame.y); write('width', frame.width); write('height', frame.height); write('rx', rx); write('ry', ry) }
      const shape = factories.rectangles.rectangle(marks, at, { id: nodeChildIds(node.id).shape, role: 'node', rx, ry, paint }, geometry)
      return labelledNode(marks, node, frame, shape, style, colors, includeInteraction)
    }
    case 'diamond': {
      const frame = factories.diamonds.frame(at), centre = rectangleLabelCenter(frame.x, frame.y, frame.width, frame.height)
      const vertices = diamondDrawingVertices(centre.x, centre.y, frame.width, frame.height)
      const geometry: GraphDiamondGeometryProgram = write => { write('kind', 'polygon'); write('points', vertices) }
      const shape = factories.diamonds.diamond(marks, at, { id: nodeChildIds(node.id).shape, role: 'node', vertices, paint: selectedSurfacePaint(node.inlineStyle, style) }, geometry)
      return labelledNode(marks, node, frame, shape, style, colors, includeInteraction)
    }
    case 'classic-numeric':
    case 'numeric-semantic':
    case 'floating-note': {
      const frame = factories.numerics.frame(at)
      const fields = outlineFields({ ...frame, shape: node.shape, ...(node.semanticShape !== undefined ? { semanticShape: node.semanticShape } : {}), borders: node.borders, inlineStyle: node.inlineStyle }, node.id, style)
      const shape = factories.numerics.outline(marks, at, fields, usesSourceFrame(node) ? 'full-frame' : 'derived')
      return labelledNode(marks, node, frame, shape, style, colors, includeInteraction)
    }
    case 'semantic-path': {
      const frame = factories.paths.frame(at)
      const selected = semanticNodePathOutline({ ...frame, shape: node.shape, semanticShape: node.semanticShape, inlineStyle: node.inlineStyle, borders: node.borders }, nodeShapePaint(node.inlineStyle, style), true)
      if (!selected) throw new TypeError('Missing semantic path source program')
      const shape = factories.paths.path(marks, at, { id: nodeChildIds(node.id).shape, role: 'node', ...selected })
      return labelledNode(marks, node, frame, shape, style, colors, includeInteraction)
    }
    case 'image': {
      if (!node.labelBlock) return refuse()
      const { frame, shape } = mediaBodyShape(marks, factories.images, at, node, style), area = mediaArea(frame, node)
      return labelledNode(marks, node, frame, shape, style, colors, includeInteraction, area.label, ink => imagePlaceholder(marks, factories.images, at, node, frame, ink))
    }
    case 'unknown-icon': {
      if (!node.labelBlock || !node.iconFallbackBlock) return refuse()
      const { frame, shape } = mediaBodyShape(marks, factories.icons, at, node, style), area = mediaArea(frame, node)
      return labelledNode(marks, node, frame, shape, style, colors, includeInteraction, area.label, ink => factories.icons.fallback(marks, at, iconFallbackFields(node, area.cx, area.y, area.size, ink)))
    }
    case 'known-icon': {
      if (!node.labelBlock) return refuse()
      const { frame, shape } = mediaBodyShape(marks, factories.knownIcons, at, node, style), area = mediaArea(frame, node)
      return labelledNode(marks, node, frame, shape, style, colors, includeInteraction, area.label, ink => iconArtwork(marks, factories.knownIcons, at, node, area.cx, area.y, area.size, ink))
    }
  }
}
