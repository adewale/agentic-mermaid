import { sceneLowering, type DrawingFactory, type DrawingDocument } from '../scene/drawing.ts'
import type { RenderContext } from '../types.ts'
import { resolveRenderStyle, diagramTitleFields } from '../styles.ts'
import type { PositionedMindmapDiagram, PositionedMindmapNode } from './types.ts'
import { MINDMAP_BRANCH_STROKE_WIDTH, MINDMAP_NODE_STROKE_WIDTH, mindmapBangPoints, mindmapCloud, mindmapCloudOutline } from './geometry.ts'
import type { Geometry, MarkPaint } from '../scene/ir.ts'
import { iconFallbackToken } from '../shared/icon-fallback.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { svgOpenTag, buildStyleBlock, buildShadowDefs, resolveColors } from '../theme.ts'
import { ensureContrast, isHexColor, mixHex } from '../shared/color-math.ts'
import { buildAccessibilityAttrs } from '../shared/svg-a11y.ts'
import { semanticChildId, semanticRelationIds } from '../scene/identity.ts'
import { escapeAttr, escapeDisplayAttr } from '../multiline-utils.ts'
import { resolveMindmapIcon } from './icons.ts'
import { categoricalPalette } from '../shared/categorical-palette.ts'
import { projectConnectorPath } from '../scene/connector-path-projection.ts'

const FONT_SIZE = 13

export function renderMindmapSvg(ctx: RenderContext<PositionedMindmapDiagram>): string {
  return DefaultBackend.render(lowerMindmapScene(ctx), { seed: 0 })
}

export function lowerMindmapDrawing<T>(marks: DrawingFactory<T>, ctx: RenderContext<PositionedMindmapDiagram>): DrawingDocument<T> {
  const { positioned: diagram, colors, resolved } = ctx
  const options = resolved.renderOptions
  const font = colors.font ?? 'Inter'
  const transparent = options.transparent ?? false
  const titleId = 'mindmap-title'
  const descId = 'mindmap-desc'
  const attrs = buildAccessibilityAttrs(
    diagram.accessibilityTitle ?? diagram.nodes[0]?.label,
    diagram.accessibilityDescription,
    titleId,
    descId,
    'mindmap',
  )
  const head = [
    svgOpenTag(diagram.width, diagram.height, colors, transparent, { attrs }),
    buildStyleBlock(font, false, colors.shadow, colors.embedFontImport),
  ]
  const shadow = buildShadowDefs(colors)
  if (shadow) head.push(`<defs>${shadow}</defs>`)
  const branchByNode = mindmapBranchIndices(diagram)
  const branchCount = new Set(branchByNode.values()).size
  const accent = isHexColor(colors.accent ?? '') ? colors.accent! : '#3b82f6'
  const bg = isHexColor(colors.bg) ? colors.bg : '#ffffff'
  const branchPalette = categoricalPalette(
    branchCount,
    branchCount <= 6
      ? { accent, bg }
      : { accent: colors.accent ?? accent, bg: colors.bg },
  )
  const branchPaint = (nodeId: string): string => {
    const index = branchByNode.get(nodeId) ?? 0
    return branchPalette[index] ?? accent
  }
  const parts: T[] = [marks.documentOpen({
    id: 'prelude', width: diagram.width, height: diagram.height, colors,
    transparent, font, hasMonoFont: false,
  }, head.join('\n'))]
  const title = diagram.accessibilityTitle ?? diagram.nodes[0]?.label
  if (title) parts.push(marks.documentText({ id: 'acc-title', element: 'title', domId: titleId, text: title }))
  if (diagram.accessibilityDescription) parts.push(marks.documentText({ id: 'acc-desc', element: 'description', domId: descId, text: diagram.accessibilityDescription }))
  // The diagram's frontmatter title, in the band layout reserved above.
  if (diagram.title) parts.push(marks.text(diagramTitleFields(diagram.title, resolveRenderStyle(options, undefined, resolved.styleFace))))

  const relationId = semanticRelationIds(diagram.nodes.map(node => node.id))
  for (const edge of diagram.edges) {
    const stroke = branchPaint(edge.to)
    const [start, control1, control2, join, end] = edge.points
    if (!start || !control1 || !control2 || !join || !end) {
      throw new Error(`Mindmap edge "${edge.from}" -> "${edge.to}" requires a cubic and a join to its straight run`)
    }
    const projection = projectConnectorPath(edge.d, start, [
      { kind: 'cubic', control1, control2, end: join },
      { kind: 'line', end },
    ])
    parts.push(marks.connector({
      id: relationId(edge.from, edge.to),
      role: 'edge',
      geometry: projection.geometry,
      lineStyle: 'solid',
      paint: { fill: 'none', stroke, strokeWidth: String(MINDMAP_BRANCH_STROKE_WIDTH) },
      endpoints: { from: edge.from, to: edge.to },
      relationship: { kind: 'mindmap-branch', direction: 'forward' },
      route: {
        ownership: 'layout',
        contours: projection.contours,
      },
      // The straight run continues the cubic's end tangent (its second
      // control, the join and the end share the child's centre line), so a
      // round join changes no ink; it lets paint certification bound the
      // branch by its half-width instead of a miter at the join.
      stroke: { lineCap: 'round', lineJoin: 'round' },
      channels: { importance: 1, category: String(branchByNode.get(edge.to) ?? 0) },
      attributes: { className: 'mindmap-edge', data: { 'branch-index': String(branchByNode.get(edge.to) ?? 0) } },
    }))
  }
  for (const node of diagram.nodes) parts.push(renderNode(marks, node, colors, branchByNode.get(node.id), branchPaint(node.id)))
  parts.push(marks.documentClose())
  return { family: 'mindmap', width: diagram.width, height: diagram.height, colors, transparent, parts }
}

function renderNode<T>(
  marks: DrawingFactory<T>,
  node: PositionedMindmapNode,
  colors: RenderContext<PositionedMindmapDiagram>['colors'],
  branchIndex: number | undefined,
  branchColor: string,
): T {
  const concretePalette = isHexColor(colors.bg) && isHexColor(colors.fg)
    && (colors.accent === undefined || isHexColor(colors.accent))
  const rootFill = concretePalette ? resolveColors(colors).arrow : 'var(--_arrow)'
  const branchFill = concretePalette
    ? mixHex(branchColor, colors.bg, node.depth === 1 ? 30 : node.depth === 2 ? 20 : 13)
    : 'var(--_node-fill)'
  const fill = node.depth === 0 ? rootFill : branchFill
  const stroke = node.depth === 0 ? rootFill : branchColor
  const textColor = node.depth === 0
    ? concretePalette ? ensureContrast(colors.bg, rootFill, 4.5, colors.fg) : 'var(--bg)'
    : concretePalette ? ensureContrast(colors.fg, branchFill, 4.5) : 'var(--_text)'
  // A cloud's lobes meet at sharp cusps; round joins keep a miter from
  // spiking into the cloud there.
  const paint: MarkPaint = { fill, stroke, strokeWidth: String(MINDMAP_NODE_STROKE_WIDTH), ...(node.shape === 'cloud' ? { strokeLinejoin: 'round' as const } : {}) }
  const children: Array<{ node: T; indent: number }> = [
    { node: marks.shape({ id: semanticChildId(node.id, 'shape'), role: 'node', identity: false, owner: { id: node.id, role: 'node' }, geometry: nodeGeometry(node), paint }), indent: 2 },
  ]
  if (node.icon) {
    const glyph = resolveMindmapIcon(node.icon)
    if (glyph) {
      const size = 14
      const x = node.x + node.width / 2 - size / 2
      const y = node.y + 4
      const scale = size / 24
      children.push({ node: marks.pathArtwork({ id: semanticChildId(node.id, 'icon'), paths: glyph.paths,
        owner: { id: node.id, role: 'node' },
        open: `<g class="mindmap-icon-glyph" data-icon="${escapeAttr(node.icon)}" data-icon-source="${escapeAttr(glyph.source)}" transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})">`,
        transform: { kind: 'matrix', a: round(scale), b: 0, c: 0, d: round(scale), e: round(x), f: round(y) },
        paint: { fill: textColor, stroke: textColor, strokeWidth: '0.8' },
      }), indent: 2 })
    } else {
      const token = iconFallbackToken(node.icon)
      children.push({ node: marks.text({
        id: semanticChildId(node.id, 'icon'), role: 'icon', owner: { id: node.id, role: 'node' }, text: token,
        block: node.iconFallbackBlock, x: round(node.x + node.width / 2),
        y: round(node.y + 12), fontSize: 9, anchor: 'middle', paint: { fill: textColor }, baselineShift: 0,
        attributes: { className: 'mindmap-icon-fallback', data: { icon: node.icon } },
      }), indent: 2 })
    }
  }
  const labelY = node.y + node.height / 2 + (node.icon ? 5 : 0)
  const fontSize = node.labelBlock?.fontSize ?? FONT_SIZE
  const fontWeight = node.labelBlock?.fontWeight ?? 500
  const letterSpacing = node.labelBlock?.letterSpacing ?? 0
  children.push({ node: marks.text({
    id: semanticChildId(node.id, 'label'), role: 'label', text: node.label, block: node.labelBlock,
    x: node.x + node.width / 2, y: labelY, fontSize, fontWeight, letterSpacing,
    anchor: 'middle', paint: { fill: textColor },
  }), indent: 2 })
  const customClasses = node.className ? ` ${escapeAttr(node.className)}` : ''
  return marks.group({
    id: node.id,
    role: 'node',
    channels: { importance: Math.max(1, 5 - node.depth), ...(branchIndex === undefined ? {} : { category: String(branchIndex) }) },
    open: `<g class="mindmap-node depth-${node.depth}${customClasses}" data-id="${escapeAttr(node.id)}" data-label="${escapeDisplayAttr(node.label)}"${branchIndex === undefined ? '' : ` data-branch-index="${branchIndex}"`}${node.parentId ? ` data-parent-id="${escapeAttr(node.parentId)}"` : ''}>`,
    close: '</g>', children,
  })
}

/** A node's outline as one closed geometry with one paint, so a sketch look
 * redraws its stroke and fill as it does a flowchart node's. */
function nodeGeometry(node: PositionedMindmapNode): Geometry {
  const { x, y, width, height } = node
  const point = (pointX: number, pointY: number) => ({ x: round(pointX), y: round(pointY) })
  if (node.shape === 'circle') return { kind: 'circle', cx: round(x + width / 2), cy: round(y + height / 2), r: round(Math.min(width, height) / 2) }
  if (node.shape === 'cloud') {
    const { start, curves } = mindmapCloudOutline(mindmapCloud(node))
    const at = (p: { x: number; y: number }) => `${round(p.x)} ${round(p.y)}`
    return { kind: 'path', d: `M${at(start)}${curves.map(([c1, c2, end]) => `C${at(c1)} ${at(c2)} ${at(end)}`).join('')}Z` }
  }
  if (node.shape === 'hexagon') return { kind: 'polygon', points: [
    point(x + 12, y), point(x + width - 12, y), point(x + width, y + height / 2),
    point(x + width - 12, y + height), point(x + 12, y + height), point(x, y + height / 2),
  ] }
  if (node.shape === 'bang') return { kind: 'polygon', points: mindmapBangPoints(node).map(p => point(p.x, p.y)) }
  return {
    kind: 'rect', x: round(x), y: round(y), width: round(width), height: round(height),
    rx: node.shape === 'rect' ? 0 : node.shape === 'rounded' ? 10 : 16,
    ry: node.shape === 'rect' ? 0 : node.shape === 'rounded' ? 10 : 16,
  }
}

function mindmapBranchIndices(diagram: PositionedMindmapDiagram): Map<string, number> {
  const branchByNode = new Map<string, number>()
  const root = diagram.nodes.find(node => node.depth === 0)
  if (!root) return branchByNode
  let next = 0
  for (const node of [...diagram.nodes].sort((a, b) => a.depth - b.depth)) {
    if (node.depth === 0) continue
    if (node.parentId === root.id) branchByNode.set(node.id, next++)
    else if (node.parentId && branchByNode.has(node.parentId)) branchByNode.set(node.id, branchByNode.get(node.parentId)!)
  }
  return branchByNode
}

function round(value: number): number { return Math.round(value * 1000) / 1000 }

export const lowerMindmapScene = sceneLowering<PositionedMindmapDiagram>(lowerMindmapDrawing)
